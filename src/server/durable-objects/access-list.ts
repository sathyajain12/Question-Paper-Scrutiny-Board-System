/**
 * AccessList — one Durable Object for the whole portal's sign-in list.
 *
 * It replaces the `Access` sheet tab. A deliberate singleton, addressed by
 * `idFromName(ACCESS_LIST_ID)`, so every read and write sees the same rows in
 * the same order — no cache to go stale between an admin granting access and
 * the person trying to sign in.
 *
 * Called over RPC from the Worker only; it is not routable from the internet,
 * so the actor email it is handed has already been through requireSession.
 *
 * Storage is the object's own SQLite:
 *   users       one row per person who may sign in
 *   access_log  append-only: who granted, changed or removed what, and when
 *
 * Configured admins (ADMIN_EMAILS) are NOT stored here. They are merged in by
 * the Worker, so that no write to this object can ever lock the office out.
 */
import { DurableObject } from 'cloudflare:workers';
import type { AccessLogRow, Role } from '@shared/types';
import type { SaveAccess } from '@shared/schemas/access';
import type { Env } from '../env';

export const ACCESS_LIST_ID = 'access-list';

/** What the object stores — AccessEntry minus `builtIn`, which is the Worker's concern. */
export interface StoredAccess {
  email: string;
  name: string;
  role: Role;
  departments: string[];
  addedBy: string;
  addedAt: string;
  updatedBy: string;
  updatedAt: string;
}

type Row = Record<string, SqlStorageValue>;

const HISTORY_LIMIT = 200;

function toStored(row: Row): StoredAccess {
  return {
    email: String(row.email),
    name: String(row.name ?? ''),
    role: String(row.role) as Role,
    departments: JSON.parse(String(row.departments ?? '[]')) as string[],
    addedBy: String(row.added_by),
    addedAt: String(row.added_at),
    updatedBy: String(row.updated_by),
    updatedAt: String(row.updated_at),
  };
}

function grantOf(entry: StoredAccess | null) {
  return entry ? { role: entry.role, departments: entry.departments } : null;
}

export class AccessList extends DurableObject<Env['Bindings']> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env['Bindings']) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    // Idempotent, and synchronous — no request can arrive before it finishes.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        email       TEXT PRIMARY KEY,
        name        TEXT NOT NULL DEFAULT '',
        role        TEXT NOT NULL,
        departments TEXT NOT NULL DEFAULT '[]',
        added_by    TEXT NOT NULL,
        added_at    TEXT NOT NULL,
        updated_by  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS access_log (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        at          TEXT NOT NULL,
        actor       TEXT NOT NULL,
        change      TEXT NOT NULL,
        email       TEXT NOT NULL,
        before_json TEXT,
        after_json  TEXT
      );
    `);
  }

  get(email: string): StoredAccess | null {
    const rows = this.sql
      .exec('SELECT * FROM users WHERE email = ?', email.trim().toLowerCase())
      .toArray();
    return rows[0] ? toStored(rows[0]) : null;
  }

  list(): StoredAccess[] {
    return this.sql
      .exec('SELECT * FROM users ORDER BY role, email')
      .toArray()
      .map(toStored);
  }

  /** Adds or replaces a grant. Returns the stored row. */
  save(input: SaveAccess, actorEmail: string): StoredAccess {
    const before = this.get(input.email);
    const now = new Date().toISOString();

    const entry: StoredAccess = {
      email: input.email,
      // Keep a name typed earlier when this edit left the field blank.
      name: input.name || before?.name || '',
      role: input.role,
      departments: input.departments,
      addedBy: before?.addedBy ?? actorEmail,
      addedAt: before?.addedAt ?? now,
      updatedBy: actorEmail,
      updatedAt: now,
    };

    this.sql.exec(
      `INSERT INTO users (email, name, role, departments, added_by, added_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         name = excluded.name, role = excluded.role, departments = excluded.departments,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      entry.email,
      entry.name,
      entry.role,
      JSON.stringify(entry.departments),
      entry.addedBy,
      entry.addedAt,
      entry.updatedBy,
      entry.updatedAt,
    );

    this.log(actorEmail, before ? 'changed' : 'added', entry.email, before, entry, now);
    return entry;
  }

  /** Returns false when there was nothing to remove. */
  remove(email: string, actorEmail: string): boolean {
    const before = this.get(email);
    if (!before) return false;

    this.sql.exec('DELETE FROM users WHERE email = ?', before.email);
    this.log(actorEmail, 'removed', before.email, before, null, new Date().toISOString());
    return true;
  }

  history(): AccessLogRow[] {
    return this.sql
      .exec('SELECT * FROM access_log ORDER BY id DESC LIMIT ?', HISTORY_LIMIT)
      .toArray()
      .map((row) => ({
        at: String(row.at),
        actorEmail: String(row.actor),
        change: String(row.change) as AccessLogRow['change'],
        email: String(row.email),
        before: row.before_json ? JSON.parse(String(row.before_json)) : null,
        after: row.after_json ? JSON.parse(String(row.after_json)) : null,
      }));
  }

  private log(
    actor: string,
    change: AccessLogRow['change'],
    email: string,
    before: StoredAccess | null,
    after: StoredAccess | null,
    at: string,
  ): void {
    const b = grantOf(before);
    const a = grantOf(after);
    this.sql.exec(
      'INSERT INTO access_log (at, actor, change, email, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)',
      at,
      actor,
      change,
      email,
      b ? JSON.stringify(b) : null,
      a ? JSON.stringify(a) : null,
    );
  }
}

/**
 * BoardStore — one Durable Object holding everything that changes during an
 * exam cycle: each board's progress, faculty overrides, faculty campuses and
 * the audit trail.
 *
 * The course workbook is read-only (see repositories/workbook.ts); this is
 * where the portal writes instead. A deliberate singleton: forty-odd boards
 * fit comfortably in one object, and one object means one serial queue — a
 * board write is a compare-and-swap on `version`, so two admins acting on the
 * same board at once cannot silently overwrite each other (docs §7).
 *
 * The object holds data and guarantees atomicity; the rules (the state
 * machine, who may nominate whom) stay in the Worker's repository, which
 * throws the typed errors the HTTP layer maps. That split matters because an
 * error class does not survive an RPC boundary — only its message does.
 *
 * Called over RPC from the Worker only; it is not routable from the internet.
 */
import { DurableObject } from 'cloudflare:workers';
import type {
  AccessRemoval,
  FinalCopy,
  FolderLock,
  BoardDate,
  BoardStatus,
  FacultyMember,
  FacultyOverride,
} from '@shared/types';
import type { AuditEntry } from '../repositories/types';
import type { Env } from '../env';

export const BOARD_STORE_ID = 'board-store';

/** The part of a board the workflow changes. The rest comes from the workbook. */
export interface BoardState {
  status: BoardStatus;
  chairperson: FacultyMember | null;
  members: FacultyMember[];
  availableDates: BoardDate[];
  sessionTime: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  actionBy: string | null;
  actionAt: string | null;
  rejectionReason: string | null;
  changesRequested: boolean;
  filesCompleteAt: string | null;
  closed: boolean;
  version: number;
  venueCampuses?: string[];
  numberOfDays?: number | null;
  folderLockedAt?: string | null;
  folderLock?: FolderLock | null;
  nightLock?: FolderLock | null;
  accessRemoval?: AccessRemoval | null;
  accessRemovedAt?: string | null;
  accessRestoredAt?: string | null;
  finalCopy?: FinalCopy | null;
}

export function initialBoardState(): BoardState {
  return {
    status: 'NotSubmitted',
    chairperson: null,
    members: [],
    availableDates: [],
    sessionTime: null,
    submittedBy: null,
    submittedAt: null,
    actionBy: null,
    actionAt: null,
    rejectionReason: null,
    changesRequested: false,
    filesCompleteAt: null,
    closed: false,
    version: 0,
  };
}

export interface CampusEntry {
  email: string;
  campus: string;
  updatedBy: string;
  updatedAt: string;
}

const META_OVERRIDES_SEEDED = 'overrides_seeded';
const META_MAIL_CONNECTION = 'mail_connection';

export class BoardStore extends DurableObject<Env['Bindings']> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env['Bindings']) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS board_state (
        board_id TEXT PRIMARY KEY,
        version  INTEGER NOT NULL,
        state    TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS faculty_override (
        department TEXT NOT NULL,
        email      TEXT NOT NULL,
        data       TEXT NOT NULL,
        PRIMARY KEY (department, email)
      );
      CREATE TABLE IF NOT EXISTS faculty_campus (
        email      TEXT PRIMARY KEY,
        campus     TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp   TEXT NOT NULL,
        actor       TEXT NOT NULL,
        action      TEXT NOT NULL,
        board_id    TEXT NOT NULL,
        before_json TEXT NOT NULL,
        after_json  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS audit_log_action ON audit_log (action);
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    // TEMPORARY one-time step (2026-10-07): DUG-QPSB-ELL was reopened for
    // re-constitution with its members kept; the office wants it to start
    // afresh. Empties its member list — only while it is still Not Submitted,
    // so a new selection by the HoD is never touched. Audited; the meta flag
    // stops it ever running twice. Remove this block after it has run.
    if (this.sql.exec("SELECT 1 FROM meta WHERE key = 'clear_members_dug_qpsb_ell'").toArray().length === 0) {
      const [row] = this.sql.exec("SELECT state FROM board_state WHERE board_id = 'dug-qpsb-ell'").toArray();
      const now = new Date().toISOString();
      if (row) {
        const next = JSON.parse(String(row.state)) as BoardState;
        if (next.status === 'NotSubmitted' && !next.closed && next.members.length > 0) {
          next.members = [];
          next.version += 1;
          this.sql.exec(
            'UPDATE board_state SET version = ?, state = ? WHERE board_id = ?',
            next.version,
            JSON.stringify(next),
            'dug-qpsb-ell',
          );
          this.sql.exec(
            'INSERT INTO audit_log (timestamp, actor, action, board_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)',
            now,
            'system@reopen',
            'clearMembers',
            'dug-qpsb-ell',
            String(row.state),
            JSON.stringify(next),
          );
        }
      }
      this.sql.exec("INSERT INTO meta (key, value) VALUES ('clear_members_dug_qpsb_ell', ?)", now);
    }
  }

  // ── Boards ──────────────────────────────────────────────────────────

  /** Every board that has left its initial state, keyed by boardId. */
  boardStates(): Record<string, BoardState> {
    const out: Record<string, BoardState> = {};
    for (const row of this.sql.exec('SELECT board_id, state FROM board_state')) {
      out[String(row.board_id)] = JSON.parse(String(row.state)) as BoardState;
    }
    return out;
  }

  boardState(boardId: string): BoardState {
    const [row] = this.sql
      .exec('SELECT state FROM board_state WHERE board_id = ?', boardId)
      .toArray();
    return row ? (JSON.parse(String(row.state)) as BoardState) : initialBoardState();
  }

  /**
   * Writes `next` only if the stored version is still `expectedVersion`.
   * Returns false when someone else got there first — the caller turns that
   * into a VERSION_CONFLICT. `next.version` must be `expectedVersion + 1`.
   */
  commitBoard(
    boardId: string,
    expectedVersion: number,
    next: BoardState,
    audit: AuditEntry,
  ): boolean {
    if (this.boardState(boardId).version !== expectedVersion) return false;
    if (next.version !== expectedVersion + 1) {
      throw new Error('commitBoard: next.version must be expectedVersion + 1');
    }

    this.sql.exec(
      `INSERT INTO board_state (board_id, version, state) VALUES (?, ?, ?)
       ON CONFLICT(board_id) DO UPDATE SET version = excluded.version, state = excluded.state`,
      boardId,
      next.version,
      JSON.stringify(next),
    );
    this.insertAudit(audit);
    return true;
  }

  // ── Deadline reminders ──────────────────────────────────────────────

  /**
   * Records that `kind` of reminder is going out for this board today, and
   * says whether it is the first time. The daily job asks before sending, so
   * a retried or doubled cron run can never mail a HoD twice in one day.
   */
  claimReminder(boardId: string, day: string, kind: string): boolean {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS reminder_log (
        board_id TEXT NOT NULL,
        day      TEXT NOT NULL,
        kind     TEXT NOT NULL,
        sent_at  TEXT NOT NULL,
        PRIMARY KEY (board_id, day)
      )
    `);
    const cursor = this.sql.exec(
      'INSERT OR IGNORE INTO reminder_log (board_id, day, kind, sent_at) VALUES (?, ?, ?, ?)',
      boardId,
      day,
      kind,
      new Date().toISOString(),
    );
    return cursor.rowsWritten > 0;
  }

  // ── Audit ───────────────────────────────────────────────────────────

  appendAudit(entry: AuditEntry): void {
    this.insertAudit(entry);
  }

  /** Oldest first, filtered by action — the faculty history reads only its own. */
  auditByActions(actions: string[]): AuditEntry[] {
    if (actions.length === 0) return [];
    const marks = actions.map(() => '?').join(', ');
    return this.sql
      .exec(`SELECT * FROM audit_log WHERE action IN (${marks}) ORDER BY id`, ...actions)
      .toArray()
      .map((row) => ({
        timestamp: String(row.timestamp),
        actorEmail: String(row.actor),
        action: String(row.action),
        boardId: String(row.board_id),
        beforeJson: String(row.before_json),
        afterJson: String(row.after_json),
      }));
  }

  private insertAudit(entry: AuditEntry): void {
    this.sql.exec(
      'INSERT INTO audit_log (timestamp, actor, action, board_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)',
      entry.timestamp,
      entry.actorEmail,
      entry.action,
      entry.boardId,
      entry.beforeJson,
      entry.afterJson,
    );
  }

  // ── Faculty overrides ───────────────────────────────────────────────

  overrides(): FacultyOverride[] {
    return this.sql
      .exec('SELECT data FROM faculty_override')
      .toArray()
      .map((row) => JSON.parse(String(row.data)) as FacultyOverride);
  }

  /** Upsert by (department, email). Returns what it replaced, if anything. */
  putOverride(saved: FacultyOverride, audit: AuditEntry): FacultyOverride | null {
    const before = this.overrideFor(saved.department, saved.email);
    this.sql.exec(
      `INSERT INTO faculty_override (department, email, data) VALUES (?, ?, ?)
       ON CONFLICT(department, email) DO UPDATE SET data = excluded.data`,
      saved.department,
      saved.email,
      JSON.stringify(saved),
    );
    this.insertAudit({ ...audit, beforeJson: JSON.stringify(before) });
    return before;
  }

  /** Idempotent. Returns the removed override, or null if there was none. */
  deleteOverride(department: string, email: string, audit: AuditEntry): FacultyOverride | null {
    const before = this.overrideFor(department, email);
    if (!before) return null;
    this.sql.exec(
      'DELETE FROM faculty_override WHERE department = ? AND email = ?',
      department,
      email,
    );
    this.insertAudit({ ...audit, beforeJson: JSON.stringify(before) });
    return before;
  }

  /**
   * One-time starting point from the workbook's Faculty_Overrides tab. Runs
   * at most once per store: after that the app's list is the only list, and
   * re-reading the tab would resurrect overrides an admin has since removed.
   */
  seedOverrides(rows: FacultyOverride[]): boolean {
    const [done] = this.sql
      .exec('SELECT value FROM meta WHERE key = ?', META_OVERRIDES_SEEDED)
      .toArray();
    if (done) return false;

    for (const o of rows) {
      this.sql.exec(
        `INSERT INTO faculty_override (department, email, data) VALUES (?, ?, ?)
         ON CONFLICT(department, email) DO NOTHING`,
        o.department,
        o.email,
        JSON.stringify(o),
      );
    }
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?)',
      META_OVERRIDES_SEEDED,
      new Date().toISOString(),
    );
    return true;
  }

  overridesSeeded(): boolean {
    return (
      this.sql.exec('SELECT 1 FROM meta WHERE key = ?', META_OVERRIDES_SEEDED).toArray()
        .length > 0
    );
  }

  private overrideFor(department: string, email: string): FacultyOverride | null {
    const [row] = this.sql
      .exec(
        'SELECT data FROM faculty_override WHERE department = ? AND email = ?',
        department,
        email,
      )
      .toArray();
    return row ? (JSON.parse(String(row.data)) as FacultyOverride) : null;
  }

  // ── Campuses ────────────────────────────────────────────────────────

  campuses(): Record<string, CampusEntry> {
    const out: Record<string, CampusEntry> = {};
    for (const row of this.sql.exec('SELECT * FROM faculty_campus')) {
      const email = String(row.email);
      out[email] = {
        email,
        campus: String(row.campus),
        updatedBy: String(row.updated_by),
        updatedAt: String(row.updated_at),
      };
    }
    return out;
  }

  /** Sets many at once; a blank campus clears the entry. Returns how many changed. */
  setCampuses(rows: { email: string; campus: string }[], actorEmail: string): number {
    const now = new Date().toISOString();
    let changed = 0;

    for (const { email, campus } of rows) {
      const [current] = this.sql
        .exec('SELECT campus FROM faculty_campus WHERE email = ?', email)
        .toArray();
      const before = current ? String(current.campus) : '';
      if (before === campus) continue;

      if (campus) {
        this.sql.exec(
          `INSERT INTO faculty_campus (email, campus, updated_by, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET campus = excluded.campus,
             updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          email,
          campus,
          actorEmail,
          now,
        );
      } else {
        this.sql.exec('DELETE FROM faculty_campus WHERE email = ?', email);
      }

      this.insertAudit({
        timestamp: now,
        actorEmail,
        action: 'setCampus',
        boardId: '',
        beforeJson: JSON.stringify({ email, campus: before || null }),
        afterJson: JSON.stringify({ email, campus: campus || null }),
      });
      changed += 1;
    }
    return changed;
  }

  // ── Gmail sending connection ────────────────────────────────────────
  // The refresh token lets the Worker send as the office account. It lives
  // here, not in the workbook or a config file, and is never sent to a
  // browser — the status endpoint reports only who connected and when.

  mailConnection(): MailConnection | null {
    const [row] = this.sql
      .exec('SELECT value FROM meta WHERE key = ?', META_MAIL_CONNECTION)
      .toArray();
    return row ? (JSON.parse(String(row.value)) as MailConnection) : null;
  }

  setMailConnection(connection: MailConnection): void {
    this.sql.exec(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      META_MAIL_CONNECTION,
      JSON.stringify(connection),
    );
    this.insertAudit({
      timestamp: connection.connectedAt,
      actorEmail: connection.connectedBy,
      action: 'connectGmail',
      boardId: '',
      beforeJson: 'null',
      afterJson: JSON.stringify({ account: connection.account }),
    });
  }

  clearMailConnection(actorEmail: string): void {
    const before = this.mailConnection();
    this.sql.exec('DELETE FROM meta WHERE key = ?', META_MAIL_CONNECTION);
    if (before) {
      this.insertAudit({
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'disconnectGmail',
        boardId: '',
        beforeJson: JSON.stringify({ account: before.account }),
        afterJson: 'null',
      });
    }
  }
}

export interface MailConnection {
  /** The Gmail account mail is sent from. */
  account: string;
  refreshToken: string;
  connectedBy: string;
  connectedAt: string;
  /** What Google granted — gmail.send, and Drive for the final-submission copy. */
  scopes?: string[];
}

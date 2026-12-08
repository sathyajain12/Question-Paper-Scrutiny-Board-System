/**
 * BoardStore — one Durable Object holding everything the portal writes: the
 * exam sessions, and per session each board's progress, the faculty
 * overrides, reminders and audit trail; plus what every session shares —
 * faculty campuses and the Gmail sending connection.
 *
 * The course workbooks are read-only (see repositories/workbook.ts); this is
 * where the portal writes instead. A deliberate singleton: a few sessions of
 * forty-odd boards fit comfortably in one object, and one object means one
 * serial queue — a board write is a compare-and-swap on `version`, so two
 * admins acting on the same board at once cannot silently overwrite each
 * other (docs §7).
 *
 * Board state is keyed by (session, board). A QPSB code reused by the next
 * session — DUG-QPSB-ECON in November and again in December — is therefore a
 * different board there, starting from Not Submitted.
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
  SimulatedEmail,
  AccessRemoval,
  FinalCopy,
  FolderLock,
  BoardDate,
  BoardStatus,
  ExamSession,
  FacultyMember,
  FacultyOverride,
} from '@shared/types';
import type { AuditEntry } from '../repositories/types';
import type { Env } from '../env';
import { LEGACY_SESSION } from '../sessions/resolve';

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

/** Sessions plus which one HoDs see — read together on every request. */
export interface SessionsSnapshot {
  sessions: ExamSession[];
  currentId: string | null;
}

const META_MAIL_CONNECTION = 'mail_connection';
const META_CURRENT_SESSION = 'current_session';
const META_SESSIONS_MIGRATED = 'sessions_v1';
/** Before sessions, one flag for the whole store; now one per session. */
const LEGACY_OVERRIDES_SEEDED = 'overrides_seeded';
const overridesSeededKey = (sessionId: string) => `overrides_seeded:${sessionId}`;

/** Audit actions that belong to a session even though no board is named. */
const SESSION_SCOPED_ACTIONS = ['saveFacultyOverride', 'deleteFacultyOverride'];

export class BoardStore extends DurableObject<Env['Bindings']> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env['Bindings']) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    // The pre-session tables stay: the migration below copies out of them
    // and leaves them exactly as they were, so nothing is ever lost to it.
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
      CREATE TABLE IF NOT EXISTS reminder_log (
        board_id TEXT NOT NULL,
        day      TEXT NOT NULL,
        kind     TEXT NOT NULL,
        sent_at  TEXT NOT NULL,
        PRIMARY KEY (board_id, day)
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

      CREATE TABLE IF NOT EXISTS exam_session (
        id         TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        data       TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS session_board_state (
        session_id TEXT NOT NULL,
        board_id   TEXT NOT NULL,
        version    INTEGER NOT NULL,
        state      TEXT NOT NULL,
        PRIMARY KEY (session_id, board_id)
      );
      CREATE TABLE IF NOT EXISTS session_faculty_override (
        session_id TEXT NOT NULL,
        department TEXT NOT NULL,
        email      TEXT NOT NULL,
        data       TEXT NOT NULL,
        PRIMARY KEY (session_id, department, email)
      );
      CREATE TABLE IF NOT EXISTS session_reminder_log (
        session_id TEXT NOT NULL,
        board_id   TEXT NOT NULL,
        day        TEXT NOT NULL,
        kind       TEXT NOT NULL,
        sent_at    TEXT NOT NULL,
        PRIMARY KEY (session_id, board_id, day)
      );
    `);

    const auditColumns = this.sql.exec('PRAGMA table_info(audit_log)').toArray().map((r) => String(r.name));
    if (!auditColumns.includes('session_id')) {
      this.sql.exec("ALTER TABLE audit_log ADD COLUMN session_id TEXT NOT NULL DEFAULT ''");
    }

    this.migrateToSessions();
  }

  /**
   * One time: everything written before sessions existed was November 2026
   * ESE. It is copied under that session (LEGACY_SESSION), which becomes the
   * current one; the old tables are left as they were. The meta flag stops
   * it ever running twice, and the whole step is one transaction.
   */
  private migrateToSessions(): void {
    if (this.metaValue(META_SESSIONS_MIGRATED)) return;

    this.ctx.storage.transactionSync(() => {
      const now = new Date().toISOString();
      const id = LEGACY_SESSION.id;
      const legacy: ExamSession = {
        ...LEGACY_SESSION,
        createdAt: now,
        createdBy: 'system@sessions',
        updatedAt: null,
        updatedBy: null,
      };

      this.sql.exec(
        'INSERT OR IGNORE INTO exam_session (id, created_at, data) VALUES (?, ?, ?)',
        id,
        legacy.createdAt,
        JSON.stringify(legacy),
      );
      this.sql.exec(
        `INSERT OR IGNORE INTO session_board_state (session_id, board_id, version, state)
         SELECT ?, board_id, version, state FROM board_state`,
        id,
      );
      this.sql.exec(
        `INSERT OR IGNORE INTO session_faculty_override (session_id, department, email, data)
         SELECT ?, department, email, data FROM faculty_override`,
        id,
      );
      this.sql.exec(
        `INSERT OR IGNORE INTO session_reminder_log (session_id, board_id, day, kind, sent_at)
         SELECT ?, board_id, day, kind, sent_at FROM reminder_log`,
        id,
      );

      // Board actions and override changes were all November's. Campus and
      // Gmail entries stay unscoped — those are shared by every session.
      const marks = SESSION_SCOPED_ACTIONS.map(() => '?').join(', ');
      this.sql.exec(
        `UPDATE audit_log SET session_id = ?
         WHERE session_id = '' AND (board_id != '' OR action IN (${marks}))`,
        id,
        ...SESSION_SCOPED_ACTIONS,
      );

      const seeded = this.metaValue(LEGACY_OVERRIDES_SEEDED);
      if (seeded) this.setMeta(overridesSeededKey(id), seeded);
      if (!this.metaValue(META_CURRENT_SESSION)) this.setMeta(META_CURRENT_SESSION, id);

      this.insertAudit(
        {
          timestamp: now,
          actorEmail: 'system@sessions',
          action: 'migrateToSessions',
          boardId: '',
          beforeJson: 'null',
          afterJson: JSON.stringify({ session: id }),
        },
        id,
      );
      this.setMeta(META_SESSIONS_MIGRATED, now);
    });
  }

  // ── Exam sessions ───────────────────────────────────────────────────

  sessionsSnapshot(): SessionsSnapshot {
    const sessions = this.sql
      .exec('SELECT data FROM exam_session ORDER BY created_at')
      .toArray()
      .map((row) => JSON.parse(String(row.data)) as ExamSession);
    return { sessions, currentId: this.metaValue(META_CURRENT_SESSION) };
  }

  session(id: string): ExamSession | null {
    const [row] = this.sql.exec('SELECT data FROM exam_session WHERE id = ?', id).toArray();
    return row ? (JSON.parse(String(row.data)) as ExamSession) : null;
  }

  /** Adds or replaces a session. `id` and `createdAt` never change once made. */
  saveSession(next: ExamSession, actorEmail: string, makeCurrent: boolean): ExamSession {
    const before = this.session(next.id);
    const saved: ExamSession = before ? { ...next, createdAt: before.createdAt, createdBy: before.createdBy } : next;

    this.sql.exec(
      `INSERT INTO exam_session (id, created_at, data) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      saved.id,
      saved.createdAt,
      JSON.stringify(saved),
    );
    this.insertAudit(
      {
        timestamp: saved.updatedAt ?? saved.createdAt,
        actorEmail,
        action: before ? 'updateSession' : 'createSession',
        boardId: '',
        beforeJson: JSON.stringify(before),
        afterJson: JSON.stringify(saved),
      },
      saved.id,
    );
    if (makeCurrent) this.setCurrentSession(saved.id, actorEmail);
    return saved;
  }

  /** Which session HoDs see. Returns false if there is no such session. */
  setCurrentSession(id: string, actorEmail: string): boolean {
    if (!this.session(id)) return false;
    const before = this.metaValue(META_CURRENT_SESSION);
    if (before === id) return true;
    this.setMeta(META_CURRENT_SESSION, id);
    this.insertAudit(
      {
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'setCurrentSession',
        boardId: '',
        beforeJson: JSON.stringify({ session: before }),
        afterJson: JSON.stringify({ session: id }),
      },
      id,
    );
    return true;
  }

  // ── Boards ──────────────────────────────────────────────────────────

  /** Every board of the session that has left its initial state, keyed by boardId. */
  boardStates(sessionId: string): Record<string, BoardState> {
    const out: Record<string, BoardState> = {};
    for (const row of this.sql.exec(
      'SELECT board_id, state FROM session_board_state WHERE session_id = ?',
      sessionId,
    )) {
      out[String(row.board_id)] = JSON.parse(String(row.state)) as BoardState;
    }
    return out;
  }

  boardState(sessionId: string, boardId: string): BoardState {
    const [row] = this.sql
      .exec('SELECT state FROM session_board_state WHERE session_id = ? AND board_id = ?', sessionId, boardId)
      .toArray();
    return row ? (JSON.parse(String(row.state)) as BoardState) : initialBoardState();
  }

  /**
   * Writes `next` only if the stored version is still `expectedVersion`.
   * Returns false when someone else got there first — the caller turns that
   * into a VERSION_CONFLICT. `next.version` must be `expectedVersion + 1`.
   */
  commitBoard(
    sessionId: string,
    boardId: string,
    expectedVersion: number,
    next: BoardState,
    audit: AuditEntry,
  ): boolean {
    if (this.boardState(sessionId, boardId).version !== expectedVersion) return false;
    if (next.version !== expectedVersion + 1) {
      throw new Error('commitBoard: next.version must be expectedVersion + 1');
    }

    this.sql.exec(
      `INSERT INTO session_board_state (session_id, board_id, version, state) VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id, board_id) DO UPDATE SET version = excluded.version, state = excluded.state`,
      sessionId,
      boardId,
      next.version,
      JSON.stringify(next),
    );
    this.insertAudit(audit, sessionId);
    return true;
  }

  // ── Deadline reminders ──────────────────────────────────────────────

  /**
   * Records that `kind` of reminder is going out for this board today, and
   * says whether it is the first time. The daily job asks before sending, so
   * a retried or doubled cron run can never mail a HoD twice in one day.
   */
  claimReminder(sessionId: string, boardId: string, day: string, kind: string): boolean {
    const cursor = this.sql.exec(
      'INSERT OR IGNORE INTO session_reminder_log (session_id, board_id, day, kind, sent_at) VALUES (?, ?, ?, ?, ?)',
      sessionId,
      boardId,
      day,
      kind,
      new Date().toISOString(),
    );
    return cursor.rowsWritten > 0;
  }

  // ── Audit ───────────────────────────────────────────────────────────

  /** `sessionId` '' for what every session shares (campuses, Gmail). */
  appendAudit(entry: AuditEntry, sessionId: string): void {
    this.insertAudit(entry, sessionId);
  }

  /** Oldest first, filtered by action and session. */
  auditByActions(actions: string[], sessionId: string): AuditEntry[] {
    if (actions.length === 0) return [];
    const marks = actions.map(() => '?').join(', ');
    return this.sql
      .exec(
        `SELECT * FROM audit_log WHERE session_id = ? AND action IN (${marks}) ORDER BY id`,
        sessionId,
        ...actions,
      )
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

  private insertAudit(entry: AuditEntry, sessionId: string): void {
    this.sql.exec(
      'INSERT INTO audit_log (timestamp, actor, action, board_id, before_json, after_json, session_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      entry.timestamp,
      entry.actorEmail,
      entry.action,
      entry.boardId,
      entry.beforeJson,
      entry.afterJson,
      sessionId,
    );
  }

  // ── Faculty overrides (per session) ─────────────────────────────────

  overrides(sessionId: string): FacultyOverride[] {
    return this.sql
      .exec('SELECT data FROM session_faculty_override WHERE session_id = ?', sessionId)
      .toArray()
      .map((row) => JSON.parse(String(row.data)) as FacultyOverride);
  }

  /** Upsert by (department, email). Returns what it replaced, if anything. */
  putOverride(sessionId: string, saved: FacultyOverride, audit: AuditEntry): FacultyOverride | null {
    const before = this.overrideFor(sessionId, saved.department, saved.email);
    this.sql.exec(
      `INSERT INTO session_faculty_override (session_id, department, email, data) VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id, department, email) DO UPDATE SET data = excluded.data`,
      sessionId,
      saved.department,
      saved.email,
      JSON.stringify(saved),
    );
    this.insertAudit({ ...audit, beforeJson: JSON.stringify(before) }, sessionId);
    return before;
  }

  /** Idempotent. Returns the removed override, or null if there was none. */
  deleteOverride(sessionId: string, department: string, email: string, audit: AuditEntry): FacultyOverride | null {
    const before = this.overrideFor(sessionId, department, email);
    if (!before) return null;
    this.sql.exec(
      'DELETE FROM session_faculty_override WHERE session_id = ? AND department = ? AND email = ?',
      sessionId,
      department,
      email,
    );
    this.insertAudit({ ...audit, beforeJson: JSON.stringify(before) }, sessionId);
    return before;
  }

  /**
   * One-time starting point from the session's own Faculty_Overrides tab.
   * Runs at most once per session: after that the app's list is the only
   * list, and re-reading the tab would resurrect overrides an admin has
   * since removed.
   */
  seedOverrides(sessionId: string, rows: FacultyOverride[]): boolean {
    if (this.overridesSeeded(sessionId)) return false;

    for (const o of rows) {
      this.sql.exec(
        `INSERT INTO session_faculty_override (session_id, department, email, data) VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id, department, email) DO NOTHING`,
        sessionId,
        o.department,
        o.email,
        JSON.stringify(o),
      );
    }
    this.setMeta(overridesSeededKey(sessionId), new Date().toISOString());
    return true;
  }

  overridesSeeded(sessionId: string): boolean {
    return this.metaValue(overridesSeededKey(sessionId)) !== null;
  }

  private overrideFor(sessionId: string, department: string, email: string): FacultyOverride | null {
    const [row] = this.sql
      .exec(
        'SELECT data FROM session_faculty_override WHERE session_id = ? AND department = ? AND email = ?',
        sessionId,
        department,
        email,
      )
      .toArray();
    return row ? (JSON.parse(String(row.data)) as FacultyOverride) : null;
  }

  // ── Campuses (shared by every session) ──────────────────────────────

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

      this.insertAudit(
        {
          timestamp: now,
          actorEmail,
          action: 'setCampus',
          boardId: '',
          beforeJson: JSON.stringify({ email, campus: before || null }),
          afterJson: JSON.stringify({ email, campus: campus || null }),
        },
        '',
      );
      changed += 1;
    }
    return changed;
  }

  // ── Gmail sending connection (shared by every session) ──────────────
  // The refresh token lets the Worker send as the office account. It lives
  // here, not in the workbook or a config file, and is never sent to a
  // browser — the status endpoint reports only who connected and when.

  // ── Simulated mail (sample-data test portals only, MAIL_SIMULATE) ─────
  // The table is made on first use, so a store that never simulates — the
  // live portal's — never gets it.

  private ensureOutbox(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS simulated_mail (
        id   INTEGER PRIMARY KEY AUTOINCREMENT,
        data TEXT NOT NULL
      );
    `);
  }

  recordSimulatedMail(mail: Omit<SimulatedEmail, 'id'>): void {
    this.ensureOutbox();
    this.sql.exec('INSERT INTO simulated_mail (data) VALUES (?)', JSON.stringify(mail));
    // Keep the newest 500: a test portal, not an archive.
    this.sql.exec('DELETE FROM simulated_mail WHERE id <= (SELECT MAX(id) - 500 FROM simulated_mail)');
  }

  simulatedMail(): SimulatedEmail[] {
    this.ensureOutbox();
    return this.sql
      .exec('SELECT id, data FROM simulated_mail ORDER BY id DESC')
      .toArray()
      .map((r) => ({ ...(JSON.parse(String(r.data)) as Omit<SimulatedEmail, 'id'>), id: Number(r.id) }));
  }

  clearSimulatedMail(): number {
    this.ensureOutbox();
    const n = Number(this.sql.exec('SELECT COUNT(*) AS n FROM simulated_mail').one().n);
    this.sql.exec('DELETE FROM simulated_mail');
    return n;
  }

  mailConnection(): MailConnection | null {
    const value = this.metaValue(META_MAIL_CONNECTION);
    return value ? (JSON.parse(value) as MailConnection) : null;
  }

  setMailConnection(connection: MailConnection): void {
    this.setMeta(META_MAIL_CONNECTION, JSON.stringify(connection));
    this.insertAudit(
      {
        timestamp: connection.connectedAt,
        actorEmail: connection.connectedBy,
        action: 'connectGmail',
        boardId: '',
        beforeJson: 'null',
        afterJson: JSON.stringify({ account: connection.account }),
      },
      '',
    );
  }

  clearMailConnection(actorEmail: string): void {
    const before = this.mailConnection();
    this.sql.exec('DELETE FROM meta WHERE key = ?', META_MAIL_CONNECTION);
    if (before) {
      this.insertAudit(
        {
          timestamp: new Date().toISOString(),
          actorEmail,
          action: 'disconnectGmail',
          boardId: '',
          beforeJson: JSON.stringify({ account: before.account }),
          afterJson: 'null',
        },
        '',
      );
    }
  }

  // ── meta ────────────────────────────────────────────────────────────

  private metaValue(key: string): string | null {
    const [row] = this.sql.exec('SELECT value FROM meta WHERE key = ?', key).toArray();
    return row ? String(row.value) : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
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

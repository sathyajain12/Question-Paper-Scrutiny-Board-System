/**
 * The repository contract. Everything above this layer speaks in domain
 * types and never learns that the data lives in Google Sheets.
 *
 * Two implementations: `mock-sheets.ts` (in-memory, for development) and
 * the live Sheets client (Phase 2). Swapping them is a factory change.
 */
import type {
  ActiveNomination,
  BoardDetail,
  BoardSummary,
  DashboardCounts,
  FacultyAuditRow,
  FacultyMember,
  FacultyOverride,
  FacultyOverrideAction,
  FolderLock,
  SessionUser,
} from '@shared/types';

/** The folder-sharing fields the portal keeps on a board. */
export type FolderAccessPatch = Partial<
  Pick<
    BoardDetail,
    'folderLock' | 'folderLockedAt' | 'nightLock' | 'accessRemoval' | 'accessRemovedAt' | 'accessRestoredAt' | 'finalCopy'
  >
>;

export interface AuditEntry {
  timestamp: string;
  actorEmail: string;
  action: string;
  /**
   * Board slug, or '' for department-scoped actions such as faculty
   * overrides — those carry the department in before/afterJson instead.
   */
  boardId: string;
  beforeJson: string;
  afterJson: string;
}

export interface SaveFacultyOverrideInput {
  department: string;
  email: string;
  name: string;
  campus: string;
  action: FacultyOverrideAction;
  reason?: string;
}

/** One person on the campus page: every department they examine for. */
export interface FacultyDirectoryEntry {
  email: string;
  name: string;
  departments: string[];
  /** Blank until an admin sets it. */
  campus: string;
  /** A campus already known from an override, offered but not yet saved. */
  suggestedCampus: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface BoardRepo {
  // ── reads ──────────────────────────────────────────────────────────
  findUserAccess(email: string): Promise<SessionUser | null>;

  /** Scoped to what the user may see: admins get everything. */
  listBoards(user: SessionUser): Promise<BoardSummary[]>;
  countByStatus(user: SessionUser): Promise<DashboardCounts>;
  getBoard(boardId: string): Promise<BoardDetail | null>;
  /** Every board in full — for admin jobs that need more than the summary (board folders). */
  listBoardDetails(): Promise<BoardDetail[]>;

  /**
   * What a HoD may nominate: the department's Faculty rows minus exclusions,
   * plus admin-added members. Overrides are applied here — never in the UI —
   * so a crafted request cannot nominate an excluded faculty member.
   */
  listFaculty(department: string): Promise<FacultyMember[]>;

  /** The unfiltered Faculty rows, for the admin overrides screen only. */
  listBaseFaculty(department: string): Promise<FacultyMember[]>;
  listFacultyOverrides(department: string): Promise<FacultyOverride[]>;

  /** Every department with faculty — populates the overrides screen selector. */
  listDepartments(): Promise<string[]>;

  /**
   * Best-effort campus lookup across all departments, so the admin does not
   * retype it when adding faculty who already appear elsewhere.
   */
  findCampus(query: { name?: string; email?: string }): Promise<string | null>;

  /**
   * Boards in this department, other than Not Submitted, where this email
   * currently appears among the nominated members — surfaced as a heads-up
   * before an admin excludes someone, not a hard block.
   */
  findActiveNominations(
    department: string,
    email: string,
  ): Promise<ActiveNomination[]>;

  /**
   * Every override change for this department, including ones later
   * removed — the Overrides table only shows what's currently in force,
   * this is the full history behind it.
   */
  listFacultyAuditLog(department: string): Promise<FacultyAuditRow[]>;

  /** Everyone who can be nominated anywhere, with their campus — the campus page. */
  listFacultyDirectory(): Promise<FacultyDirectoryEntry[]>;

  // ── writes ─────────────────────────────────────────────────────────

  /**
   * Rewrites the workbook's QPSB_Folder tab from the portal's boards now,
   * rather than at the next board change. Throws if it cannot. Returns the
   * number of board rows written.
   */
  rewriteQpsbFolderSheet(): Promise<number>;

  /** Sets campuses by email; a blank campus clears it. Returns how many changed. */
  setFacultyCampuses(
    rows: { email: string; campus: string }[],
    actor: SessionUser,
  ): Promise<number>;

  // Each takes the actor and the expected version; implementations must
  // reject a stale version rather than clobber (docs §7).
  submitConstitution(
    boardId: string,
    actor: SessionUser,
    facultyEmails: string[],
    expectedVersion: number,
  ): Promise<BoardDetail>;

  approve(
    boardId: string,
    actor: SessionUser,
    expectedVersion: number,
  ): Promise<BoardDetail>;

  reject(
    boardId: string,
    actor: SessionUser,
    reason: string,
    expectedVersion: number,
  ): Promise<BoardDetail>;

  offerDates(
    boardId: string,
    actor: SessionUser,
    dates: string[],
    expectedVersion: number,
  ): Promise<BoardDetail>;

  confirmSchedule(
    boardId: string,
    actor: SessionUser,
    dates: string[],
    time: string,
    expectedVersion: number,
    /** 1, 2 or 3 — how many days the session runs. */
    numberOfDays: number,
  ): Promise<BoardDetail>;

  /** Admin flags the post-QPSB files for correction; only valid once Locked. */
  requestChanges(
    boardId: string,
    actor: SessionUser,
    expectedVersion: number,
  ): Promise<BoardDetail>;

  /**
   * HoD confirms the post-QPSB files are complete, stopping the overdue
   * clock. Idempotent — pressing it twice keeps the first timestamp, since
   * the question it answers is "when was this finished", not "how often was
   * the button pressed".
   */
  markFilesComplete(boardId: string, actor: SessionUser): Promise<BoardDetail>;

  /**
   * Records a folder lock (who was turned from editor to viewer), or with
   * `null` that the folder was unlocked again.
   */
  markFolderLocked(boardId: string, actor: SessionUser, lock: FolderLock | null): Promise<BoardDetail>;

  /** Audit entries with these actions, oldest first. */
  auditByActions(actions: string[]): Promise<AuditEntry[]>;

  /**
   * Records what the portal did to the folder's sharing — the nightly
   * view-only lock, the overdue removal, or their undoing. Audited as `action`.
   */
  updateFolderAccess(
    boardId: string,
    actor: SessionUser,
    action: string,
    patch: FolderAccessPatch,
  ): Promise<BoardDetail>;

  /** HoD confirms the flagged corrections are done, clearing the flag. */
  acknowledgeChanges(
    boardId: string,
    actor: SessionUser,
    expectedVersion: number,
  ): Promise<BoardDetail>;

  /**
   * Admin closes the board once the QPSB session is done, revoking Drive
   * access. Irreversible — rejects a board that is already closed.
   */
  /**
   * Admin records a board agreed outside the portal: the given chairperson
   * (a HoD of this department), members, date(s) and time, saved as Locked.
   * Sends nothing; audited as entered on the HoD's behalf.
   */
  setBoardDetails(
    boardId: string,
    actor: SessionUser,
    details: {
      chairperson: { email: string; name: string };
      facultyEmails: string[];
      dates: string[];
      time: string;
      numberOfDays: number;
      /** Campus(es) whose Director is copied on the appointment letter. */
      campuses: string[];
    },
    expectedVersion: number,
  ): Promise<BoardDetail>;

  /**
   * Admin changes only the board's members (e.g. removes one already
   * approved). Status, chairperson, dates and time are left as they are.
   */
  setMembers(
    boardId: string,
    actor: SessionUser,
    facultyEmails: string[],
    expectedVersion: number,
  ): Promise<BoardDetail>;

  /**
   * Admin reopens the board for the HoD to constitute again: back to Not
   * Submitted, with the member list emptied and approval,
   * dates, time and "files complete" cleared. Folder access is untouched.
   */
  reopenForReconstitution(boardId: string, actor: SessionUser, expectedVersion: number): Promise<BoardDetail>;

  /** Campus → Director email, from the workbook's App_Config (DIRECTOR_<campus>). */
  directorEmails(): Promise<Record<string, string>>;

  closeBoard(
    boardId: string,
    actor: SessionUser,
    expectedVersion: number,
  ): Promise<BoardDetail>;

  /**
   * Upsert by (department, email): re-saving the same person replaces their
   * override rather than stacking a second row.
   */
  saveFacultyOverride(
    input: SaveFacultyOverrideInput,
    actor: SessionUser,
  ): Promise<FacultyOverride>;

  /** Idempotent — removing an override that is already gone is not an error. */
  deleteFacultyOverride(
    department: string,
    email: string,
    actor: SessionUser,
  ): Promise<void>;

  /** Append-only audit trail — never overwrite (docs §11 item 5). */
  appendAuditLog(entry: AuditEntry): Promise<void>;
}

/**
 * Types shared by the React client and the Cloudflare Worker.
 * Keep this file free of any runtime imports so both bundles stay small.
 */
import type { SUPPORT_CATEGORIES } from './constants/support';

export type Role = 'admin' | 'hod' | 'viewer';

/** An email the test portal recorded instead of sending (MAIL_SIMULATE). */
export interface SimulatedEmail {
  id: number;
  /** ISO time it would have gone out. */
  at: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  html: string | null;
}

export type BoardStatus =
  | 'NotSubmitted'
  | 'Submitted'
  | 'Approved'
  | 'Rejected'
  | 'Locked';

export interface SessionUser {
  email: string;
  name: string;
  role: Role;
  /** Departments this user may act on. Empty for admin (implicitly all). */
  departments: string[];
}

export interface FacultyMember {
  email: string;
  name: string;
  campus: string;
  department: string;
}

/**
 * An admin adjustment to the faculty list a HoD picks from, scoped to one
 * department. `exclude` hides a Faculty-tab row (visiting staff, ward
 * conflicts); `add` surfaces someone who has no Faculty-tab row at all.
 */
export type FacultyOverrideAction = 'exclude' | 'add';

export interface FacultyOverride {
  department: string;
  /** Lower-cased — the identity of an override within a department. */
  email: string;
  name: string;
  campus: string;
  action: FacultyOverrideAction;
  /** Why the override was made — visiting staff, ward conflict, etc. Optional. */
  reason: string | null;
  createdBy: string;
  createdAt: string;
}

/**
 * One row of a department's override history — includes overrides that were
 * later removed, which is the whole point: the Overrides table only ever
 * shows what's *currently* in force.
 */
export interface FacultyAuditRow {
  timestamp: string;
  actorEmail: string;
  changeType: 'added' | 'removed';
  overrideAction: FacultyOverrideAction;
  name: string;
  email: string;
  campus: string;
  reason: string | null;
}

// ── Access list ──────────────────────────────────────────────────────
// Who may sign in, and as what. Managed from the Users & Access page and
// stored in the AccessList Durable Object — not in the workbook.

export interface AccessEntry {
  /** Lower-cased — the identity of the grant. */
  email: string;
  /** Blank when the admin did not type one; the Google name is used then. */
  name: string;
  role: Role;
  departments: string[];
  /**
   * Set in configuration (ADMIN_EMAILS) rather than on the page. These can't
   * be edited or removed from the UI, which is what guarantees someone can
   * always sign in to manage everyone else.
   */
  builtIn: boolean;
  addedBy: string | null;
  addedAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface AccessLogRow {
  at: string;
  actorEmail: string;
  change: 'added' | 'changed' | 'removed';
  email: string;
  before: { role: Role; departments: string[] } | null;
  after: { role: Role; departments: string[] } | null;
}

/** A board this faculty member currently appears on as a nominated member. */
export interface ActiveNomination {
  boardId: string;
  programme: string;
  status: BoardStatus;
}

export interface Course {
  courseCode: string;
  /**
   * Other codes that share this question paper (the workbook's `Common CC`
   * column), e.g. UECO-701 is set jointly with UMEC-701 and PECO-301. Shown
   * with the code as "UECO-701 / UMEC-701 / PECO-301". Optional so older
   * cached catalogues and the fixtures still type-check.
   */
  commonCodes?: string[];
  courseTitle: string;
  semester: string;
  driveFolderId: string;
}

export interface BoardDate {
  /** ISO yyyy-mm-dd. Formatting to dd-mm-yyyy is a presentation concern. */
  date: string;
  isSelected: boolean;
}

export interface BoardSummary {
  boardId: string;
  degree: string;
  degreeShort: string;
  department: string;
  programme: string;
  status: BoardStatus;
  courseCount: number;
  submittedBy: string | null;
  submittedAt: string | null;
  /**
   * Carried on the list so the admin table and action queue can render a
   * whole page from one request. Without these the admin screen fetched
   * every board's detail individually — one request per row.
   */
  members: FacultyMember[];
  availableDates: BoardDate[];
  sessionTime: string | null;
  /** Set when the admin flags the post-QPSB files for correction. */
  changesRequested: boolean;
  /**
   * When the HoD confirmed the post-QPSB files are complete — ISO timestamp,
   * or null if they have not. This is what stops the overdue clock that
   * starts at the session date (see domain/board-overdue.ts); before it
   * existed the "Notify admin" button only wrote a log line, so nothing
   * downstream could tell a finished board from a forgotten one.
   */
  filesCompleteAt: string | null;
  /** Set once the admin closes the board after the session. Irreversible. */
  closed: boolean;
  /**
   * How many days the board has — 1, 2 or 3 — chosen by the HoD with the
   * date and time (or by the office in "Set board details"). The files are
   * due by the end of the last of those days, counted from the session start
   * (see domain/board-overdue.ts), and it is printed as "No. of days" on the
   * appointment letter. Null on boards scheduled before it existed, which
   * fall back to the number of dates picked.
   */
  numberOfDays?: number | null;
  /**
   * When an admin locked the board's Drive folder to view-only ("Lock
   * folder"), or null. Editors became viewers; nobody lost access.
   */
  folderLockedAt?: string | null;
  /**
   * When the portal removed everyone's access to the folder because the files
   * were overdue, or null. Cleared when an admin restores it.
   */
  accessRemovedAt?: string | null;
  /**
   * When an admin gave back access the overdue rule removed. While set, the
   * portal does not remove it again on its own.
   */
  accessRestoredAt?: string | null;
  /** The folder is view-only for the night (6 PM – 9 AM), set by the portal. */
  nightLocked?: boolean;
  /**
   * The copy of the board's "5) Final Submission" folder into the office's
   * folder, made when the HoD submits. Null until the first submission.
   */
  finalCopy?: FinalCopy | null;
  /** Optimistic-concurrency token — echo back on every mutation. See §7. */
  version: number;
}

export interface BoardDetail extends BoardSummary {
  /**
   * Every programme the board's courses belong to — `programme` is only a
   * short label. Absent on a catalogue cached before it existed.
   */
  programmes?: string[];
  chairperson: FacultyMember | null;
  courses: Course[];
  actionBy: string | null;
  actionAt: string | null;
  rejectionReason: string | null;
  /**
   * Campus(es) whose Director is copied on the appointment letter, chosen by
   * the office in "Set board details". Empty means: use the members' campuses.
   */
  venueCampuses?: string[];
  /**
   * While the folder is locked: which folder, and exactly whose edit access
   * the lock turned into view — unlocking restores those, and nobody else.
   */
  folderLock?: FolderLock | null;
  /** The nightly view-only lock — what 9 AM restores. Separate from the admin's. */
  nightLock?: FolderLock | null;
  /** While access is removed for being overdue: exactly what was removed. */
  accessRemoval?: AccessRemoval | null;
}

export interface FolderLock {
  folderId: string;
  editors: { permissionId: string; who: string }[];
}

/** Where the final-submission copy of a board stands. */
export interface FinalCopy {
  status: 'pending' | 'running' | 'done' | 'failed';
  /** When it was asked for (the HoD's submission, or an admin's "Copy again"). */
  requestedAt: string;
  /** When the current attempt started — a stale "running" is retried. */
  startedAt?: string | null;
  doneAt?: string | null;
  /** The board's folder inside the office's folder, once copied. */
  folderId?: string | null;
  files?: number;
  folders?: number;
  error?: string | null;
}

/** A closed board with what closing did — for the De-shared Boards page. */
export interface ClosedBoardRecord {
  board: BoardSummary;
  closedAt: string | null;
  closedBy: string | null;
  /** The latest de-share of its folder, or null if none is recorded. */
  deshare: {
    at: string;
    folderName: string;
    removed: string[];
    failed: { who: string; reason: string }[];
  } | null;
  /**
   * The acknowledgement emails. `sent` is null for boards closed before the
   * portal recorded each recipient — it then only knows they were triggered.
   */
  emails: {
    at: string;
    sent: { email: string; name: string }[] | null;
    failed: { email: string; reason: string }[];
  } | null;
}

/** One sharing entry the portal removed, with enough to create it again. */
export interface RemovedPermission {
  type: string;
  role: string;
  emailAddress?: string;
  domain?: string;
  who: string;
}

export interface AccessRemoval {
  folderId: string;
  removed: RemovedPermission[];
}

export interface DashboardCounts {
  total: number;
  notSubmitted: number;
  submitted: number;
  approved: number;
  rejected: number;
  locked: number;
}

// ── Support desk ─────────────────────────────────────────────────────
// Live HoD ↔ administrator chat, for the case the FAQ does not cover.
// One conversation per HoD, identified by their lower-cased email — a HoD
// has one running thread with the office, not one per board, because the
// questions that reach a person are rarely about a single board.

export type SupportConversationStatus = 'open' | 'resolved';

/**
 * An image attached to a message. The bytes live under their own storage key
 * and are fetched on demand — a transcript of 200 messages must not drag
 * every picture ever sent along with it.
 */
export interface SupportImage {
  id: string;
  width: number;
  height: number;
}

export interface SupportMessage {
  id: string;
  conversationId: string;
  authorEmail: string;
  authorName: string;
  authorRole: Role;
  text: string;
  image?: SupportImage;
  /** ISO timestamp, set by the server — never trust a client clock. */
  sentAt: string;
}

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export interface SupportConversation {
  /**
   * Opaque and per-thread — deliberately **not** the HoD's email any more.
   *
   * Keying by email gave each HoD exactly one thread, so two unrelated
   * problems (a wrong faculty list and a failing upload) interleaved in one
   * transcript that could only be resolved as a whole. This is the one place
   * the chat model genuinely broke down, and an id per thread is the fix.
   */
  conversationId: string;
  /** Short, quotable on the phone: QPSB-104. */
  reference: string;
  /** Taken from the opening message — a title without asking for one. */
  subject: string;
  /** Set by the administrator when resolving. Drives the themes report. */
  category: SupportCategory | null;
  resolvedAt: string | null;
  hodEmail: string;
  hodName: string;
  departments: string[];
  status: SupportConversationStatus;
  createdAt: string;
  lastMessageAt: string;
  lastMessagePreview: string;
  /** Messages from the HoD no administrator has opened yet. */
  unreadForAdmin: number;
  /** Replies from an administrator this HoD has not seen yet. */
  unreadForHod: number;

  /**
   * Receipt watermarks, as ISO timestamps.
   *
   * Rather than a flag per message — which would mean rewriting a whole
   * transcript every time someone opens it — each side records how far it has
   * got. A message counts as delivered when the *recipient's* `DeliveredAt`
   * is at or past its `sentAt`, and read when their `ReadAt` is. Both only
   * move forward, so the comparison is stable.
   */
  hodDeliveredAt: string | null;
  hodReadAt: string | null;
  adminDeliveredAt: string | null;
  adminReadAt: string | null;

  /**
   * The board this thread is about, if the HoD named one.
   *
   * Nearly every conversation starts with the office asking "which
   * programme?" — the portal already knows the HoD's boards, so it can carry
   * the answer instead. The programme is stored alongside the id so the admin
   * screen can label the thread without a second lookup.
   */
  boardId: string | null;
  boardProgramme: string | null;

  /**
   * When the office should be emailed if this is still unanswered. Set when a
   * HoD writes with no administrator connected; cleared once one reads it.
   */
  notifyDueAt: string | null;
  /** Last time an email actually went out, for the cooldown. */
  notifiedAt: string | null;
}

/** A board a HoD may attach to their thread — resolved server-side at connect. */
export interface SupportBoardOption {
  boardId: string;
  programme: string;
}

/** What the sender's ticks show. */
export type SupportReceipt = 'sent' | 'delivered' | 'read';

/**
 * Derived from live socket connections, not from a heartbeat table — an
 * administrator counts as online exactly while a browser tab of theirs is
 * connected to the desk.
 */
export interface SupportPresence {
  adminsOnline: number;
  adminNames: string[];
}

/** Server → client frames. The client never invents these. */
export type SupportServerFrame =
  | {
      type: 'init';
      presence: SupportPresence;
      /**
       * Every thread the viewer may see, newest activity first — all of them
       * for an administrator, only their own for a HoD. Transcripts are
       * fetched per thread on open rather than shipped with the list.
       */
      conversations: SupportConversation[];
      /** Present for a HoD: the boards they may attach to a thread. */
      boards?: SupportBoardOption[];
    }
  /** A thread was deleted by an administrator; drop it everywhere. */
  | { type: 'deleted'; conversationId: string }
  | { type: 'presence'; presence: SupportPresence }
  | { type: 'message'; message: SupportMessage; conversation: SupportConversation }
  | { type: 'conversation'; conversation: SupportConversation }
  | { type: 'history'; conversationId: string; messages: SupportMessage[] }
  /** Image bytes, answered on demand. `dataUrl` is null if it has been pruned. */
  | { type: 'image'; imageId: string; dataUrl: string | null }
  | {
      type: 'typing';
      conversationId: string;
      authorName: string;
      authorRole: Role;
    }
  | { type: 'error'; message: string };

/** One cell of the Pre/Post-QPSB check matrix. */
export interface FolderCheck {
  status: 'found' | 'missing' | 'folderNotFound';
  fileCount: number;
  folderUrl: string | null;
}

export interface CourseCheckRow {
  courseCode: string;
  courseTitle: string;
  /** Keyed by the folder keys in shared/constants/folder-spec.ts */
  folders: Record<string, FolderCheck>;
}

/**
 * A course's blueprint, as the old portal read it: the "qpsbCompletion" cell
 * of its spreadsheet in the Blueprint folder (server/blueprints/status.ts).
 */
export type BlueprintStatus = 'completed' | 'not_completed' | 'not_found' | 'error';

export interface CheckResult {
  boardId: string;
  folderName: string;
  folderUrl: string;
  rows: CourseCheckRow[];
}

/**
 * One QPSB exam session — e.g. "November 2026 ESE" or "December 2026
 * Supplementary". Each has its own course workbook and Drive folders, and the
 * portal keeps each session's board progress and faculty overrides apart, so
 * a QPSB code reused from one session to the next starts afresh.
 *
 * Administrators (and viewers) can open any session; HoDs only ever see the
 * current one. Managed on the Exam Sessions page (server/sessions).
 */
export interface ExamSession {
  /** Stable slug, e.g. "dec-2026-supplementary". Never changes once made. */
  id: string;
  /** What people see, e.g. "December 2026 Supplementary". */
  name: string;
  /** Appended to email subjects, e.g. "December 2026". Blank drops it. */
  examPeriod: string;
  /** The session's course workbook (Course_Master-…). */
  spreadsheetId: string;
  /** Drive folder holding the session's board folders. */
  driveRootFolderId: string;
  /** Office folder that final-submission copies go into. Blank: no copy. */
  finalCopyFolderId: string;
  /** Folder of blueprint spreadsheets. Blank: no Blueprint column. */
  blueprintFolderId: string;
  /**
   * Template folder for creating board folders: the documents copied into
   * every board folder, and a "5) QPSB-Instructions and Guidelines for
   * Reference" subfolder whose files are copied into each board's. Blank or
   * absent (sessions saved before it existed): folders only.
   */
  templateFolderId?: string;
  /** Sheet1 column naming each course's board. Usually "QPSB". */
  qpsbColumn: string;
  /**
   * A supplementary examination: a board with at most three courses gets one
   * day, fixed; larger boards choose (shared/domain/board-days.ts). Absent on
   * sessions saved before the setting existed — read as false.
   */
  supplementary?: boolean;
  /**
   * Closed for good: still viewable by admins, but the 10-minute folder-access
   * check, final copies and reminders no longer run for it.
   */
  archived: boolean;
  createdAt: string;
  createdBy: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** One board in a "Create board folders" run (server/folder-access/board-folders.ts). */
export interface BoardFolderResult {
  department: string;
  folderId: string | null;
  folderName: string | null;
  createdTime: string | null;
  /** The board folder itself was made by this run. */
  created: boolean;
  /** Folders, files and documents this run added inside it. */
  added: number;
  /** What was put right, e.g. a duplicate Final Submission folder. */
  repaired: string[];
  /** Forms 124 / 126 filled in (or checked: nothing was left to fill). */
  formsFilled: number;
  /** Worth knowing but not a failure, e.g. a form left as a Word file. */
  warnings: string[];
  /** Why the board could not be completed; null when it was. */
  problem: string | null;
  /** All of its work is done (or it stopped on a problem). */
  finished: boolean;
}

/** A session's "Create board folders" run, as the Exam Sessions page shows it. */
export interface BoardFolderRun {
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  startedBy: string;
  finishedAt: string | null;
  /** Why the whole run stopped (status failed). */
  error: string | null;
  boards: BoardFolderResult[];
  /** Things the admin should know that are not about one board. */
  notes: string[];
  /** Recording the folders in the workbook's QPSB_Folder tab, once done. */
  sheet: { added: number; filled: number; differing: string[]; error: string | null } | null;
}

export interface BoardFoldersResponse {
  run: BoardFolderRun | null;
  /** The session has a template folder, so documents and guidelines are copied too. */
  templateFolderSet: boolean;
  /** Boards the HoD has chosen a date for — only these get a folder. */
  scheduledBoards: number;
  /** All the session's boards. */
  totalBoards: number;
}

export interface SessionsResponse {
  /** Admins and viewers: every session, newest first. HoDs: the current one only. */
  sessions: ExamSession[];
  /** The session HoDs see, or null before any session exists. */
  currentId: string | null;
  /** The session this request was answered from. */
  activeId: string | null;
}

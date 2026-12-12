/**
 * In-memory BoardRepo for development.
 *
 * Enforces the same rules the live repository will: the state machine, the
 * version check, and role/department scoping. Building the UI against this
 * means the client is written for real behaviour — including 409s — rather
 * than for a happy path that later disappears.
 *
 * State lives in module scope, so it resets whenever the Worker reloads.
 */
import { reopen } from './reopen';
import { assertTransition } from '@shared/domain/board-state';
import type {
  ActiveNomination,
  BoardDetail,
  BoardSummary,
  DashboardCounts,
  FacultyAuditRow,
  FacultyMember,
  FacultyOverride,
  SessionUser,
} from '@shared/types';
import { ConflictError, VersionConflictError } from '../middleware/error';
import {
  FIXTURE_ACCESS,
  FIXTURE_BOARDS,
  FIXTURE_FACULTY,
  FIXTURE_FACULTY_OVERRIDES,
} from './fixtures';
import type {
  AuditEntry,
  BoardRepo,
  FacultyDirectoryEntry,
  SaveFacultyOverrideInput,
} from './types';

/** The session a repo serves when none is named (tests, the old single-session shape). */
export const MOCK_DEFAULT_SESSION = 'default';

/**
 * Each exam session gets its own copy of the fixtures, as the live store keeps
 * each session's boards and overrides apart. Campuses are shared, as live.
 */
interface MockSessionData {
  boards: BoardDetail[];
  facultyOverrides: FacultyOverride[];
  auditLog: AuditEntry[];
}

const mockSessions = new Map<string, MockSessionData>();

// The selected session's data. Every repo method selects its session first
// (createMockRepo); no method awaits, so nothing interleaves in between.
let boards: BoardDetail[] = [];
let facultyOverrides: FacultyOverride[] = [];
let auditLog: AuditEntry[] = [];
/** Campus edits made on the campus page, over the fixtures' own campuses. */
const campusEdits = new Map<string, string>();

/**
 * A board as it stands before its HoD has done anything: Not Submitted, no
 * members, dates, folder history or final copy. Its programme and courses
 * stay — they come from the workbook, not from the workflow.
 */
export function blankBoard(b: BoardDetail): BoardDetail {
  return {
    ...b,
    status: 'NotSubmitted',
    submittedBy: null,
    submittedAt: null,
    members: [],
    chairperson: null,
    availableDates: [],
    sessionTime: null,
    numberOfDays: null,
    changesRequested: false,
    filesCompleteAt: null,
    closed: false,
    folderLockedAt: null,
    accessRemovedAt: null,
    accessRestoredAt: null,
    nightLocked: false,
    finalCopy: null,
    actionBy: null,
    actionAt: null,
    rejectionReason: null,
    venueCampuses: [],
    folderLock: null,
    nightLock: null,
    accessRemoval: null,
    version: 1,
  };
}

function selectSession(sessionId: string, blank = false): void {
  let data = mockSessions.get(sessionId);
  if (!data) {
    // Deep clone so mutations don't leak back into the fixture module.
    const start = structuredClone(FIXTURE_BOARDS);
    data = {
      boards: blank ? start.map(blankBoard) : start,
      facultyOverrides: structuredClone(FIXTURE_FACULTY_OVERRIDES),
      auditLog: [],
    };
    mockSessions.set(sessionId, data);
  }
  boards = data.boards;
  facultyOverrides = data.facultyOverrides;
  auditLog = data.auditLog;
}

/** Test hook — restores fixtures between runs. */
export function resetMockData(): void {
  mockSessions.clear();
  campusEdits.clear();
  selectSession(MOCK_DEFAULT_SESSION);
}

selectSession(MOCK_DEFAULT_SESSION);

function toSummary(b: BoardDetail): BoardSummary {
  const { boardId, degree, degreeShort, department, programme, status, courseCount, submittedBy, submittedAt, members, availableDates, sessionTime, changesRequested, filesCompleteAt, closed, version, numberOfDays, folderLockedAt, accessRemovedAt, accessRestoredAt, nightLock, finalCopy } = b;
  return {
    boardId, degree, degreeShort, department, programme, status, courseCount,
    submittedBy, submittedAt, sessionTime, changesRequested, filesCompleteAt, closed, version,
    numberOfDays: numberOfDays ?? null,
    folderLockedAt: folderLockedAt ?? null,
    accessRemovedAt: accessRemovedAt ?? null,
    accessRestoredAt: accessRestoredAt ?? null,
    nightLocked: Boolean(nightLock),
    finalCopy: finalCopy ?? null,
    // Cloned so a caller mutating the summary cannot reach into the board.
    members: [...members],
    availableDates: availableDates.map((d) => ({ ...d })),
  };
}

function visibleTo(user: SessionUser): BoardDetail[] {
  if (user.role === 'admin' || user.role === 'viewer') return boards;
  return boards.filter((b) => user.departments.includes(b.department));
}

function mustFind(boardId: string): BoardDetail {
  const board = boards.find((b) => b.boardId === boardId);
  if (!board) throw new Error(`Board not found: ${boardId}`);
  return board;
}

function checkVersion(board: BoardDetail, expected: number): void {
  if (board.version !== expected) throw new VersionConflictError();
}

const sameEmail = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

function baseFacultyFor(department: string): FacultyMember[] {
  return FIXTURE_FACULTY.filter((f) => f.department === department);
}

function overridesFor(department: string): FacultyOverride[] {
  return facultyOverrides.filter((o) => o.department === department);
}

/**
 * The faculty a HoD may actually nominate. Applied on every read so the
 * picker, the submit validation and the admin preview cannot disagree.
 */
function effectiveFacultyFor(department: string): FacultyMember[] {
  const scoped = overridesFor(department);
  const excluded = new Set(
    scoped.filter((o) => o.action === 'exclude').map((o) => o.email.toLowerCase()),
  );

  const added: FacultyMember[] = scoped
    .filter((o) => o.action === 'add')
    .map((o) => ({
      email: o.email,
      name: o.name,
      campus: o.campus,
      department: o.department,
    }));

  return [
    ...baseFacultyFor(department).filter(
      (f) => !excluded.has(f.email.toLowerCase()),
    ),
    ...added,
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/** Department-scoped audit entry — no board is involved (see AuditEntry). */
function recordOverride(
  actor: SessionUser,
  action: string,
  before: FacultyOverride | null,
  after: FacultyOverride | null,
): void {
  auditLog.push({
    timestamp: new Date().toISOString(),
    actorEmail: actor.email,
    action,
    boardId: '',
    beforeJson: JSON.stringify(before),
    afterJson: JSON.stringify(after),
  });
}

function record(board: BoardDetail, actor: SessionUser, action: string, before: BoardDetail): void {
  auditLog.push({
    timestamp: new Date().toISOString(),
    actorEmail: actor.email,
    action,
    boardId: board.boardId,
    beforeJson: JSON.stringify({ status: before.status, version: before.version }),
    afterJson: JSON.stringify({ status: board.status, version: board.version }),
  });
}

/** The repo for one exam session's sample data. */
export function createMockRepo(sessionId: string = MOCK_DEFAULT_SESSION, blank = false): BoardRepo {
  const repo = buildMockRepo();
  return Object.fromEntries(
    Object.entries(repo).map(([name, method]) => [
      name,
      (...args: unknown[]) => {
        selectSession(sessionId, blank);
        return (method as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as BoardRepo;
}

function buildMockRepo(): BoardRepo {
  return {
    async findUserAccess(email) {
      const row = FIXTURE_ACCESS.find(
        (a) => a.email.toLowerCase() === email.toLowerCase(),
      );
      return row
        ? { email: row.email, name: row.name, role: row.role, departments: [...row.departments] }
        : null;
    },

    async listBoards(user) {
      return visibleTo(user).map(toSummary);
    },

    async countByStatus(user) {
      const scoped = visibleTo(user);
      return {
        total: scoped.length,
        notSubmitted: scoped.filter((b) => b.status === 'NotSubmitted').length,
        submitted: scoped.filter((b) => b.status === 'Submitted').length,
        approved: scoped.filter((b) => b.status === 'Approved').length,
        rejected: scoped.filter((b) => b.status === 'Rejected').length,
        locked: scoped.filter((b) => b.status === 'Locked').length,
      } satisfies DashboardCounts;
    },

    async getBoard(boardId) {
      return boards.find((b) => b.boardId === boardId) ?? null;
    },

    async listBoardDetails() {
      return boards.map((b) => structuredClone(b));
    },

    async listFaculty(department) {
      return effectiveFacultyFor(department);
    },

    async listBaseFaculty(department) {
      return baseFacultyFor(department);
    },

    async listFacultyOverrides(department) {
      return overridesFor(department).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
    },

    async listDepartments() {
      return [
        ...new Set([
          ...FIXTURE_FACULTY.map((f) => f.department),
          ...facultyOverrides.map((o) => o.department),
        ]),
      ].sort();
    },

    async findCampus({ name, email }) {
      const match = FIXTURE_FACULTY.find(
        (f) =>
          (email && sameEmail(f.email, email)) ||
          (name && f.name.toLowerCase() === name.trim().toLowerCase()),
      );
      // Fall back to an existing override, so re-adding someone the admin
      // already added elsewhere still fills the campus in.
      const fromOverride = facultyOverrides.find(
        (o) =>
          (email && sameEmail(o.email, email)) ||
          (name && o.name.toLowerCase() === name.trim().toLowerCase()),
      );
      return match?.campus ?? fromOverride?.campus ?? null;
    },

    async findActiveNominations(department, email): Promise<ActiveNomination[]> {
      return boards
        .filter(
          (b) =>
            b.department === department &&
            b.status !== 'NotSubmitted' &&
            b.members.some((m) => sameEmail(m.email, email)),
        )
        .map((b) => ({ boardId: b.boardId, programme: b.programme, status: b.status }));
    },

    async listFacultyAuditLog(department): Promise<FacultyAuditRow[]> {
      const rows: FacultyAuditRow[] = [];

      for (const entry of auditLog) {
        if (entry.action !== 'saveFacultyOverride' && entry.action !== 'deleteFacultyOverride') {
          continue;
        }

        // saveFacultyOverride: the state it was set to is in afterJson.
        // deleteFacultyOverride: the state it had before removal is in beforeJson.
        const json = entry.action === 'saveFacultyOverride' ? entry.afterJson : entry.beforeJson;
        const override = JSON.parse(json) as FacultyOverride | null;
        if (!override || override.department !== department) continue;

        rows.push({
          timestamp: entry.timestamp,
          actorEmail: entry.actorEmail,
          changeType: entry.action === 'saveFacultyOverride' ? 'added' : 'removed',
          overrideAction: override.action,
          name: override.name,
          email: override.email,
          campus: override.campus,
          reason: override.reason ?? null,
        });
      }

      // `auditLog` is already in chronological (oldest-first) order because
      // entries are pushed as they happen; reversing — not re-sorting by
      // timestamp string — is what's reliable when two changes land in the
      // same millisecond, which happens constantly in tests.
      return rows.reverse();
    },

    async listFacultyDirectory(): Promise<FacultyDirectoryEntry[]> {
      const people = new Map<string, FacultyDirectoryEntry>();
      for (const f of FIXTURE_FACULTY) {
        const key = f.email.toLowerCase();
        const entry = people.get(key) ?? {
          email: key,
          name: f.name,
          departments: [],
          campus: campusEdits.get(key) ?? f.campus,
          suggestedCampus: '',
          updatedBy: null,
          updatedAt: null,
        };
        if (!entry.departments.includes(f.department)) entry.departments.push(f.department);
        people.set(key, entry);
      }
      return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
    },

    // Sample data has no workbook to write to.
    async rewriteQpsbFolderSheet() {
      return 0;
    },

    async setFacultyCampuses(rows) {
      let changed = 0;
      for (const { email, campus } of rows) {
        const key = email.toLowerCase();
        if ((campusEdits.get(key) ?? '') === campus) continue;
        campusEdits.set(key, campus);
        changed += 1;
      }
      return changed;
    },

    async saveFacultyOverride(input: SaveFacultyOverrideInput, actor) {
      const inBaseList = baseFacultyFor(input.department).some((f) =>
        sameEmail(f.email, input.email),
      );

      if (input.action === 'exclude' && !inBaseList) {
        throw new ConflictError(
          `${input.name} has no Faculty record in ${input.department} — remove the “add” override instead of excluding them.`,
        );
      }

      if (input.action === 'add' && inBaseList) {
        throw new ConflictError(
          `${input.name} already appears in ${input.department}. Nothing to add.`,
        );
      }

      const existingIndex = facultyOverrides.findIndex(
        (o) => o.department === input.department && sameEmail(o.email, input.email),
      );
      const before =
        existingIndex >= 0 ? structuredClone(facultyOverrides[existingIndex]!) : null;

      const saved: FacultyOverride = {
        ...input,
        email: input.email.toLowerCase(),
        reason: input.reason?.trim() || null,
        createdBy: actor.email,
        createdAt: new Date().toISOString(),
      };

      // Upsert: one override per person per department.
      if (existingIndex >= 0) facultyOverrides[existingIndex] = saved;
      else facultyOverrides.push(saved);

      recordOverride(actor, 'saveFacultyOverride', before, saved);
      return saved;
    },

    async deleteFacultyOverride(department, email, actor) {
      const index = facultyOverrides.findIndex(
        (o) => o.department === department && sameEmail(o.email, email),
      );
      if (index < 0) return; // Idempotent.

      const [removed] = facultyOverrides.splice(index, 1);
      recordOverride(actor, 'deleteFacultyOverride', removed ?? null, null);
    },

    async submitConstitution(boardId, actor, facultyEmails, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('submitConstitution', board.status, actor.role);

      // Resolved against the department's *effective* list, so an excluded
      // faculty member cannot be nominated by a crafted request — and an
      // admin-added one can.
      const selectable = effectiveFacultyFor(board.department);
      board.members = facultyEmails.map((email) => {
        const f = selectable.find((x) => sameEmail(x.email, email));
        if (!f) {
          throw new ConflictError(
            `${email} is not available for nomination in ${board.department}.`,
          );
        }
        return f;
      });
      board.chairperson =
        FIXTURE_FACULTY.find((f) => f.name === actor.name) ?? board.chairperson;
      board.submittedBy = actor.email;
      board.submittedAt = new Date().toISOString();
      board.rejectionReason = null;
      board.version += 1;

      record(board, actor, 'submitConstitution', before);
      return board;
    },

    async approve(boardId, actor, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('approve', board.status, actor.role);
      board.actionBy = actor.email;
      board.actionAt = new Date().toISOString();
      board.version += 1;

      record(board, actor, 'approve', before);
      return board;
    },

    async reject(boardId, actor, reason, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('reject', board.status, actor.role);
      board.rejectionReason = reason;
      board.actionBy = actor.email;
      board.actionAt = new Date().toISOString();
      board.version += 1;

      record(board, actor, 'reject', before);
      return board;
    },

    async offerDates(boardId, actor, dates, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('offerDates', board.status, actor.role);
      board.availableDates = dates.map((date) => ({ date, isSelected: false }));
      board.version += 1;

      record(board, actor, 'offerDates', before);
      return board;
    },

    async confirmSchedule(boardId, actor, dates, time, expectedVersion, numberOfDays) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('confirmSchedule', board.status, actor.role);
      board.availableDates = board.availableDates.map((d) => ({
        ...d,
        isSelected: dates.includes(d.date),
      }));
      board.sessionTime = time;
      board.numberOfDays = numberOfDays;
      board.version += 1;

      record(board, actor, 'confirmSchedule', before);
      return board;
    },

    async requestChanges(boardId, actor, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('requestChanges', board.status, actor.role);
      board.changesRequested = true;
      board.version += 1;

      record(board, actor, 'requestChanges', before);
      return board;
    },

    async markFolderLocked(boardId, actor, lock) {
      const board = mustFind(boardId);
      const before = structuredClone(board);
      board.folderLockedAt = lock ? new Date().toISOString() : null;
      board.folderLock = lock;
      board.version += 1;
      record(board, actor, lock ? 'lockFolder' : 'unlockFolder', before);
      return board;
    },

    async auditByActions(actions) {
      return auditLog.filter((e) => actions.includes(e.action));
    },

    async updateFolderAccess(boardId, actor, action, patch) {
      const board = mustFind(boardId);
      const before = structuredClone(board);
      Object.assign(board, patch);
      board.version += 1;
      record(board, actor, action, before);
      return board;
    },

    async markFilesComplete(boardId, actor) {
      const board = mustFind(boardId);

      // Idempotent and unversioned on purpose: this records that the files
      // were finished, and a second press is the same fact. Failing it on a
      // stale version would mean a HoD with a tab open gets an error for
      // telling the truth.
      if (board.filesCompleteAt) return board;

      const before = structuredClone(board);
      board.filesCompleteAt = new Date().toISOString();
      board.version += 1;

      record(board, actor, 'markFilesComplete', before);
      return board;
    },

    async acknowledgeChanges(boardId, actor, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      const before = structuredClone(board);

      board.status = assertTransition('acknowledgeChanges', board.status, actor.role);
      board.changesRequested = false;
      board.version += 1;

      record(board, actor, 'acknowledgeChanges', before);
      return board;
    },

    async setBoardDetails(boardId, actor, details, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      if (board.closed) throw new ConflictError(`${board.department} is closed and can no longer be changed.`);
      const before = structuredClone(board);

      const selectable = effectiveFacultyFor(board.department);
      board.members = details.facultyEmails.map((email) => {
        const f = selectable.find((x) => sameEmail(x.email, email));
        if (!f) throw new ConflictError(`${email} is not in ${board.department}'s faculty list.`);
        return f;
      });
      board.chairperson = { email: details.chairperson.email, name: details.chairperson.name, campus: '', department: board.department };
      const now = new Date().toISOString();
      board.status = 'Locked';
      board.submittedBy = details.chairperson.email;
      board.submittedAt = board.submittedAt ?? now;
      board.actionBy = actor.email;
      board.actionAt = now;
      board.rejectionReason = null;
      board.availableDates = details.dates.map((date) => ({ date, isSelected: true }));
      board.sessionTime = details.time;
      board.venueCampuses = details.campuses;
      board.numberOfDays = details.numberOfDays;
      board.version += 1;

      record(board, actor, 'setBoardDetails', before);
      return board;
    },

    async reopenForReconstitution(boardId, actor, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      if (board.closed) throw new ConflictError(`${board.department} is closed and can no longer be reopened.`);
      const before = structuredClone(board);
      reopen(board);
      board.version += 1;
      record(board, actor, 'reopenBoard', before);
      return board;
    },

    async setMembers(boardId, actor, facultyEmails, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);
      if (board.closed) throw new ConflictError(`${board.department} is closed and can no longer be changed.`);
      const before = structuredClone(board);
      const selectable = [...board.members, ...effectiveFacultyFor(board.department)];
      board.members = facultyEmails.map((email) => {
        const f = selectable.find((x) => sameEmail(x.email, email));
        if (!f) throw new ConflictError(`${email} is not in ${board.department}'s faculty list.`);
        return f;
      });
      board.version += 1;
      record(board, actor, 'setMembers', before);
      return board;
    },

    async directorEmails() {
      return {};
    },

    async closeBoard(boardId, actor, expectedVersion) {
      const board = mustFind(boardId);
      checkVersion(board, expectedVersion);

      if (board.closed) {
        throw new ConflictError(`${board.department} is already closed.`);
      }

      const before = structuredClone(board);

      board.status = assertTransition('closeBoard', board.status, actor.role);
      board.closed = true;
      board.version += 1;

      record(board, actor, 'closeBoard', before);
      return board;
    },

    async appendAuditLog(entry) {
      auditLog.push(entry);
    },
  };
}

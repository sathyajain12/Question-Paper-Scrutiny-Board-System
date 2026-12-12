/**
 * The live BoardRepo — the course workbook for what boards and courses exist,
 * the BoardStore Durable Object for everything that happens to them.
 *
 * The workbook is only ever read (repositories/workbook.ts). Board progress,
 * faculty overrides, campuses and the audit trail are written to the store,
 * which serialises writes and compare-and-swaps each board's `version`.
 *
 * The rules mirror mock-sheets.ts, which the UI was built against: the state
 * machine, the version check, role/department scoping, and overrides applied
 * on the read path so the picker and the submit validation cannot disagree.
 */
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
import type { Env } from '../env';
import { batchGet, readRange, updateRange } from '../google/sheets-client';
import {
  QPSB_FOLDER_TAB,
  mergeQpsbFolderRows,
  padToClear,
  type BoardFolder,
} from './qpsb-folder-sheet';
import { ConflictError, VersionConflictError } from '../middleware/error';
import {
  BOARD_STORE_ID,
  initialBoardState,
  type BoardState,
} from '../durable-objects/board-store';
import {
  WORKBOOK_TABS,
  parseCatalog,
  parseLegacyOverrides,
  type Catalog,
  type CatalogBoard,
} from './workbook';
import type { AuditEntry, BoardRepo, FacultyDirectoryEntry } from './types';
import { reopen } from './reopen';

/**
 * How long a read of the workbook is reused. Short, because the office edits
 * Sheet1 during the cycle and expects the portal to follow within minutes.
 */
export const CATALOG_TTL_SECONDS = 5 * 60;
// Bumped when the catalogue's shape changes, so a cached copy without the new
// fields is not served for the rest of its TTL. v2: courses carry commonCodes.
// Keyed by spreadsheet too, so pointing SPREADSHEET_ID at a new workbook is
// picked up at once rather than after the old copy expires.
// The board column too, since a session can name a different one (QPSB_OLD).
const catalogCacheKey = (spreadsheetId: string, qpsbColumn: string) =>
  `workbook:catalog:v2:${spreadsheetId}:${qpsbColumn}`;

const OVERRIDE_ACTIONS = ['saveFacultyOverride', 'deleteFacultyOverride'];

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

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
    members: [...members],
    availableDates: availableDates.map((d) => ({ ...d })),
  };
}

function compose(board: CatalogBoard, state: BoardState): BoardDetail {
  return {
    ...board,
    courseCount: board.courses.length,
    ...structuredClone(state),
  };
}

function stateOf(board: BoardDetail): BoardState {
  const {
    status, chairperson, members, availableDates, sessionTime, submittedBy, submittedAt,
    actionBy, actionAt, rejectionReason, changesRequested, filesCompleteAt, closed, version,
    venueCampuses, numberOfDays, folderLockedAt, folderLock,
    nightLock, accessRemoval, accessRemovedAt, accessRestoredAt, finalCopy,
  } = board;
  return {
    status, chairperson, members, availableDates, sessionTime, submittedBy, submittedAt,
    actionBy, actionAt, rejectionReason, changesRequested, filesCompleteAt, closed, version,
    venueCampuses: venueCampuses ?? [],
    numberOfDays: numberOfDays ?? null,
    folderLockedAt: folderLockedAt ?? null,
    folderLock: folderLock ?? null,
    nightLock: nightLock ?? null,
    accessRemoval: accessRemoval ?? null,
    accessRemovedAt: accessRemovedAt ?? null,
    accessRestoredAt: accessRestoredAt ?? null,
    finalCopy: finalCopy ?? null,
  };
}

export function createSheetsRepo(
  env: Env['Bindings'],
  accessToken: string,
): BoardRepo {
  const store = env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
  // Every board, override and audit row is filed under the request's exam
  // session (server/sessions). Without one there is nothing to read.
  const sessionId = env.QPSB_SESSION_ID ?? '';
  if (!sessionId) throw new Error('No exam session is selected.');
  const qpsbColumn = env.QPSB_COLUMN?.trim() || 'QPSB';
  let catalogPromise: Promise<Catalog> | null = null;

  /** One workbook read per request at most, and one per TTL across requests. */
  function catalog(): Promise<Catalog> {
    catalogPromise ??= (async () => {
      const cached = await env.CACHE.get<Catalog>(catalogCacheKey(env.SPREADSHEET_ID, qpsbColumn), 'json');
      if (cached) return cached;

      const ranges = await batchGet(env.SPREADSHEET_ID, accessToken, [WORKBOOK_TABS.courses]);
      const parsed = parseCatalog(ranges[WORKBOOK_TABS.courses] ?? [], qpsbColumn);
      await env.CACHE.put(catalogCacheKey(env.SPREADSHEET_ID, qpsbColumn), JSON.stringify(parsed), {
        expirationTtl: CATALOG_TTL_SECONDS,
      });
      return parsed;
    })();
    return catalogPromise;
  }

  /**
   * Gives the app's override list its starting point from the workbook's
   * Faculty_Overrides tab — read, never written — the first time it is
   * needed. After that the store refuses to seed again.
   */
  async function ensureOverridesSeeded(): Promise<void> {
    if (await store.overridesSeeded(sessionId)) return;

    let rows: FacultyOverride[] = [];
    try {
      const ranges = await batchGet(env.SPREADSHEET_ID, accessToken, [
        WORKBOOK_TABS.facultyOverrides,
      ]);
      const now = new Date().toISOString();
      rows = parseLegacyOverrides(ranges[WORKBOOK_TABS.facultyOverrides] ?? []).map((o) => ({
        ...o,
        reason: 'Carried over from the old portal.',
        createdBy: 'Faculty_Overrides tab',
        createdAt: now,
      }));
    } catch (error) {
      // No such tab is a normal state for a new cycle's workbook.
      console.warn('[Sheets] Faculty_Overrides not read:', error);
    }
    await store.seedOverrides(sessionId, rows);
  }

  async function campusByEmail(): Promise<Map<string, string>> {
    const entries = await store.campuses();
    return new Map(Object.values(entries).map((e) => [e.email, e.campus]));
  }

  function withCampus(member: FacultyMember, campuses: Map<string, string>): FacultyMember {
    return { ...member, campus: campuses.get(member.email.toLowerCase()) || member.campus };
  }

  async function baseFacultyFor(department: string): Promise<FacultyMember[]> {
    const [cat, campuses] = await Promise.all([catalog(), campusByEmail()]);
    return (cat.examiners[department] ?? []).map((f) => withCampus(f, campuses));
  }

  async function overridesFor(department: string): Promise<FacultyOverride[]> {
    await ensureOverridesSeeded();
    return (await store.overrides(sessionId)).filter((o) => o.department === department);
  }

  async function effectiveFacultyFor(department: string): Promise<FacultyMember[]> {
    const [base, scoped] = await Promise.all([
      baseFacultyFor(department),
      overridesFor(department),
    ]);
    const excluded = new Set(
      scoped.filter((o) => o.action === 'exclude').map((o) => o.email.toLowerCase()),
    );
    const inBase = new Set(base.map((f) => f.email.toLowerCase()));

    const added: FacultyMember[] = scoped
      .filter((o) => o.action === 'add' && !inBase.has(o.email.toLowerCase()))
      .map((o) => ({ email: o.email, name: o.name, campus: o.campus, department: o.department }));

    return [...base.filter((f) => !excluded.has(f.email.toLowerCase())), ...added].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  async function allBoards(): Promise<BoardDetail[]> {
    const [cat, states] = await Promise.all([catalog(), store.boardStates(sessionId)]);
    return cat.boards.map((b) => compose(b, states[b.boardId] ?? initialBoardState()));
  }

  async function visibleTo(user: SessionUser): Promise<BoardDetail[]> {
    const boards = await allBoards();
    if (user.role === 'admin' || user.role === 'viewer') return boards;
    return boards.filter((b) => user.departments.includes(b.department));
  }

  async function loadBoard(boardId: string): Promise<BoardDetail> {
    const cat = await catalog();
    const entry = cat.boards.find((b) => b.boardId === boardId);
    if (!entry) throw new Error(`Board not found: ${boardId}`);
    return compose(entry, await store.boardState(sessionId, boardId));
  }

  /**
   * Load, change, and commit one board. `expectedVersion` null means the
   * action is unversioned (see markFilesComplete); the commit is still a
   * compare-and-swap against what was loaded.
   */
  async function mutate(
    boardId: string,
    actor: SessionUser,
    action: string,
    expectedVersion: number | null,
    change: (board: BoardDetail) => void | Promise<void>,
    options: { sync?: boolean } = {},
  ): Promise<BoardDetail> {
    const board = await loadBoard(boardId);
    if (expectedVersion !== null && board.version !== expectedVersion) {
      throw new VersionConflictError();
    }

    const loadedVersion = board.version;
    const beforeStatus = board.status;
    await change(board);
    board.version = loadedVersion + 1;

    const committed = await store.commitBoard(sessionId, boardId, loadedVersion, stateOf(board), {
      timestamp: new Date().toISOString(),
      actorEmail: actor.email,
      action,
      boardId,
      beforeJson: JSON.stringify({ status: beforeStatus, version: loadedVersion }),
      afterJson: JSON.stringify({ status: board.status, version: board.version }),
    });
    if (!committed) throw new VersionConflictError();
    if (options.sync !== false) await syncQpsbFolderSheet();
    return board;
  }

  /**
   * Rewrites the workbook's QPSB_Folder tab from the portal's current state
   * (see qpsb-folder-sheet.ts). Runs after every board change. It is a copy:
   * a failure is logged and never undoes or blocks the change itself.
   */
  async function syncQpsbFolderSheet(): Promise<void> {
    try {
      await writeQpsbFolderSheet();
    } catch (error) {
      console.error('[QPSB_Folder] Sync failed:', error);
    }
  }

  /** The rewrite itself; throws, so an admin asking for it hears why it failed. Returns rows written. */
  async function writeQpsbFolderSheet(): Promise<number> {
    const [boards, audit] = await Promise.all([
      allBoards(),
      store.auditByActions(['confirmSchedule', 'setBoardDetails'], sessionId),
    ]);

    // Board folders by QPSB name, for the folder columns.
    const folders = new Map<string, BoardFolder>();
    try {
      const url = new URL('https://www.googleapis.com/drive/v3/files');
      url.searchParams.set(
        'q',
        `'${env.DRIVE_ROOT_FOLDER_ID}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
      );
      url.searchParams.set('fields', 'files(id,name,createdTime)');
      url.searchParams.set('pageSize', '1000');
      url.searchParams.set('supportsAllDrives', 'true');
      url.searchParams.set('includeItemsFromAllDrives', 'true');
      const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (res.ok) {
        const body = (await res.json()) as { files?: BoardFolder[] };
        for (const f of body.files ?? []) folders.set(f.name.trim(), f);
      }
    } catch (error) {
      console.warn('[QPSB_Folder] Drive folders not read:', error);
    }

    // Latest schedule confirmation per board, for "Date Confirmed Time".
    const confirmedAt = new Map<string, string>();
    for (const entry of audit) confirmedAt.set(entry.boardId, entry.timestamp);

    // Merge with what is there — the folder columns belong to the office's
    // folder-creation step and are never overwritten (qpsb-folder-sheet.ts).
    const existing = await readRange(env.SPREADSHEET_ID, accessToken, `${QPSB_FOLDER_TAB}!A2:Q`);
    const rows = mergeQpsbFolderRows(existing, boards, folders, confirmedAt);
    const toWrite = padToClear(rows, existing.length);
    if (toWrite.length === 0) return 0;
    await updateRange(
      env.SPREADSHEET_ID,
      accessToken,
      `${QPSB_FOLDER_TAB}!A2:Q${toWrite.length + 1}`,
      toWrite,
      'USER_ENTERED',
    );
    return rows.length;
  }

  return {
    // Sign-in is decided by the access list (server/access), not the workbook.
    async findUserAccess() {
      return null;
    },

    async listBoards(user) {
      return (await visibleTo(user)).map(toSummary);
    },

    async countByStatus(user) {
      const scoped = await visibleTo(user);
      return {
        total: scoped.length,
        notSubmitted: scoped.filter((b) => b.status === 'NotSubmitted').length,
        submitted: scoped.filter((b) => b.status === 'Submitted').length,
        approved: scoped.filter((b) => b.status === 'Approved').length,
        rejected: scoped.filter((b) => b.status === 'Rejected').length,
        locked: scoped.filter((b) => b.status === 'Locked').length,
      } satisfies DashboardCounts;
    },

    listBoardDetails: allBoards,

    async getBoard(boardId) {
      try {
        return await loadBoard(boardId);
      } catch {
        return null;
      }
    },

    listFaculty: effectiveFacultyFor,
    listBaseFaculty: baseFacultyFor,

    async listFacultyOverrides(department) {
      return (await overridesFor(department)).sort((a, b) => a.name.localeCompare(b.name));
    },

    async listDepartments() {
      await ensureOverridesSeeded();
      const [cat, overrides] = await Promise.all([catalog(), store.overrides(sessionId)]);
      return [
        ...new Set([
          ...cat.boards.map((b) => b.department),
          ...Object.keys(cat.examiners),
          ...overrides.map((o) => o.department),
        ]),
      ].sort();
    },

    async findCampus({ name, email }) {
      const [cat, campuses, overrides] = await Promise.all([
        catalog(),
        campusByEmail(),
        store.overrides(sessionId),
      ]);

      const wanted = name?.trim().toLowerCase();
      const known = Object.values(cat.examiners)
        .flat()
        .find((f) => (email && sameEmail(f.email, email)) || (wanted && f.name.toLowerCase() === wanted));

      const byEmail = email ? campuses.get(email.toLowerCase()) : undefined;
      const byKnown = known ? campuses.get(known.email) : undefined;
      const fromOverride = overrides.find(
        (o) => (email && sameEmail(o.email, email)) || (wanted && o.name.toLowerCase() === wanted),
      )?.campus;

      return byEmail || byKnown || fromOverride || null;
    },

    async findActiveNominations(department, email): Promise<ActiveNomination[]> {
      return (await allBoards())
        .filter(
          (b) =>
            b.department === department &&
            b.status !== 'NotSubmitted' &&
            b.members.some((m) => sameEmail(m.email, email)),
        )
        // Named by board (QPSB name), as everywhere else on screen.
        .map((b) => ({ boardId: b.boardId, programme: b.department, status: b.status }));
    },

    async listFacultyAuditLog(department): Promise<FacultyAuditRow[]> {
      const rows: FacultyAuditRow[] = [];
      for (const entry of await store.auditByActions(OVERRIDE_ACTIONS, sessionId)) {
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
      return rows.reverse();
    },

    async listFacultyDirectory(): Promise<FacultyDirectoryEntry[]> {
      await ensureOverridesSeeded();
      const [cat, campuses, overrides] = await Promise.all([
        catalog(),
        store.campuses(),
        store.overrides(sessionId),
      ]);

      const people = new Map<string, FacultyDirectoryEntry>();
      const add = (email: string, name: string, department: string, fallbackCampus = '') => {
        const key = email.toLowerCase();
        const entry = people.get(key) ?? {
          email: key,
          name,
          departments: [],
          campus: campuses[key]?.campus ?? '',
          suggestedCampus: fallbackCampus,
          updatedBy: campuses[key]?.updatedBy ?? null,
          updatedAt: campuses[key]?.updatedAt ?? null,
        };
        if (!entry.departments.includes(department)) entry.departments.push(department);
        if (!entry.suggestedCampus && fallbackCampus) entry.suggestedCampus = fallbackCampus;
        people.set(key, entry);
      };

      for (const [dept, list] of Object.entries(cat.examiners)) {
        for (const f of list) add(f.email, f.name, dept);
      }
      // Admin-added faculty belong in the directory too; their override
      // already carries a campus, offered as the suggestion.
      for (const o of overrides) {
        if (o.action === 'add') add(o.email, o.name, o.department, o.campus);
      }

      return [...people.values()]
        .map((p) => ({ ...p, departments: p.departments.sort() }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async rewriteQpsbFolderSheet() {
      return writeQpsbFolderSheet();
    },

    async setFacultyCampuses(rows, actor) {
      return store.setCampuses(rows, actor.email);
    },

    async saveFacultyOverride(input, actor) {
      const base = await baseFacultyFor(input.department);
      const inBaseList = base.some((f) => sameEmail(f.email, input.email));

      if (input.action === 'exclude' && !inBaseList) {
        throw new ConflictError(
          `${input.name} is not an examiner in ${input.department} — remove the “add” override instead of excluding them.`,
        );
      }
      if (input.action === 'add' && inBaseList) {
        throw new ConflictError(`${input.name} already appears in ${input.department}. Nothing to add.`);
      }

      await ensureOverridesSeeded();
      const saved: FacultyOverride = {
        ...input,
        email: input.email.toLowerCase(),
        reason: input.reason?.trim() || null,
        createdBy: actor.email,
        createdAt: new Date().toISOString(),
      };

      await store.putOverride(sessionId, saved, {
        timestamp: saved.createdAt,
        actorEmail: actor.email,
        action: 'saveFacultyOverride',
        boardId: '',
        beforeJson: 'null',
        afterJson: JSON.stringify(saved),
      });
      return saved;
    },

    async deleteFacultyOverride(department, email, actor) {
      await ensureOverridesSeeded();
      await store.deleteOverride(sessionId, department, email.toLowerCase(), {
        timestamp: new Date().toISOString(),
        actorEmail: actor.email,
        action: 'deleteFacultyOverride',
        boardId: '',
        beforeJson: 'null',
        afterJson: 'null',
      });
    },

    submitConstitution(boardId, actor, facultyEmails, expectedVersion) {
      return mutate(boardId, actor, 'submitConstitution', expectedVersion, async (board) => {
        board.status = assertTransition('submitConstitution', board.status, actor.role);

        const selectable = await effectiveFacultyFor(board.department);
        board.members = facultyEmails.map((email) => {
          const f = selectable.find((x) => sameEmail(x.email, email));
          if (!f) {
            throw new ConflictError(`${email} is not available for nomination in ${board.department}.`);
          }
          return f;
        });

        // The HoD chairs the board they constitute — the appointment letter
        // is addressed to them alongside the members.
        const campuses = await campusByEmail();
        board.chairperson =
          selectable.find((f) => sameEmail(f.email, actor.email)) ?? {
            email: actor.email,
            name: actor.name,
            campus: campuses.get(actor.email.toLowerCase()) ?? '',
            department: board.department,
          };
        board.submittedBy = actor.email;
        board.submittedAt = new Date().toISOString();
        board.rejectionReason = null;
      });
    },

    approve(boardId, actor, expectedVersion) {
      return mutate(boardId, actor, 'approve', expectedVersion, (board) => {
        board.status = assertTransition('approve', board.status, actor.role);
        board.actionBy = actor.email;
        board.actionAt = new Date().toISOString();
      });
    },

    reject(boardId, actor, reason, expectedVersion) {
      return mutate(boardId, actor, 'reject', expectedVersion, (board) => {
        board.status = assertTransition('reject', board.status, actor.role);
        board.rejectionReason = reason;
        board.actionBy = actor.email;
        board.actionAt = new Date().toISOString();
      });
    },

    offerDates(boardId, actor, dates, expectedVersion) {
      return mutate(boardId, actor, 'offerDates', expectedVersion, (board) => {
        board.status = assertTransition('offerDates', board.status, actor.role);
        board.availableDates = dates.map((date) => ({ date, isSelected: false }));
      });
    },

    confirmSchedule(boardId, actor, dates, time, expectedVersion, numberOfDays) {
      return mutate(boardId, actor, 'confirmSchedule', expectedVersion, (board) => {
        board.status = assertTransition('confirmSchedule', board.status, actor.role);
        board.availableDates = board.availableDates.map((d) => ({
          ...d,
          isSelected: dates.includes(d.date),
        }));
        board.sessionTime = time;
        board.numberOfDays = numberOfDays;
      });
    },

    requestChanges(boardId, actor, expectedVersion) {
      return mutate(boardId, actor, 'requestChanges', expectedVersion, (board) => {
        board.status = assertTransition('requestChanges', board.status, actor.role);
        board.changesRequested = true;
      });
    },

    markFolderLocked(boardId, actor, lock) {
      return mutate(boardId, actor, lock ? 'lockFolder' : 'unlockFolder', null, (board) => {
        board.folderLockedAt = lock ? new Date().toISOString() : null;
        board.folderLock = lock;
      });
    },

    async auditByActions(actions) {
      return store.auditByActions(actions, sessionId);
    },

    // Not copied to QPSB_Folder (nothing there shows access), so no sheet sync
    // — the scheduled job may touch many boards in one run.
    updateFolderAccess(boardId, actor, action, patch) {
      return mutate(boardId, actor, action, null, (board) => void Object.assign(board, patch), { sync: false });
    },

    async markFilesComplete(boardId, actor) {
      // Idempotent and unversioned, as in the mock: a second press is the
      // same fact. One retry covers losing a race to an unrelated edit.
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await loadBoard(boardId);
        if (current.filesCompleteAt) return current;
        try {
          return await mutate(boardId, actor, 'markFilesComplete', null, (board) => {
            board.filesCompleteAt = new Date().toISOString();
          });
        } catch (error) {
          if (!(error instanceof VersionConflictError) || attempt === 1) throw error;
        }
      }
      return loadBoard(boardId);
    },

    acknowledgeChanges(boardId, actor, expectedVersion) {
      return mutate(boardId, actor, 'acknowledgeChanges', expectedVersion, (board) => {
        board.status = assertTransition('acknowledgeChanges', board.status, actor.role);
        board.changesRequested = false;
      });
    },

    setBoardDetails(boardId, actor, details, expectedVersion) {
      return mutate(boardId, actor, 'setBoardDetails', expectedVersion, async (board) => {
        if (board.closed) throw new ConflictError(`${board.department} is closed and can no longer be changed.`);

        const selectable = await effectiveFacultyFor(board.department);
        board.members = details.facultyEmails.map((email) => {
          const f = selectable.find((x) => sameEmail(x.email, email));
          if (!f) throw new ConflictError(`${email} is not in ${board.department}'s faculty list.`);
          return f;
        });

        const campuses = await campusByEmail();
        const chairEmail = details.chairperson.email.toLowerCase();
        board.chairperson = {
          email: chairEmail,
          name: details.chairperson.name,
          campus: campuses.get(chairEmail) ?? '',
          department: board.department,
        };

        const now = new Date().toISOString();
        board.status = 'Locked';
        board.submittedBy = chairEmail;
        board.submittedAt = board.submittedAt ?? now;
        board.actionBy = actor.email;
        board.actionAt = now;
        board.rejectionReason = null;
        board.availableDates = details.dates.map((date) => ({ date, isSelected: true }));
        board.sessionTime = details.time;
        board.venueCampuses = details.campuses;
        board.numberOfDays = details.numberOfDays;
      });
    },

    setMembers(boardId, actor, facultyEmails, expectedVersion) {
      return mutate(boardId, actor, 'setMembers', expectedVersion, async (board) => {
        if (board.closed) throw new ConflictError(`${board.department} is closed and can no longer be changed.`);
        // Anyone already on the board stays selectable even if no longer in the
        // faculty list, so removing one member never blocks on another.
        const selectable = [...board.members, ...(await effectiveFacultyFor(board.department))];
        board.members = facultyEmails.map((email) => {
          const f = selectable.find((x) => sameEmail(x.email, email));
          if (!f) throw new ConflictError(`${email} is not in ${board.department}'s faculty list.`);
          return f;
        });
      });
    },

    reopenForReconstitution(boardId, actor, expectedVersion) {
      return mutate(boardId, actor, 'reopenBoard', expectedVersion, (board) => {
        if (board.closed) throw new ConflictError(`${board.department} is closed and can no longer be reopened.`);
        reopen(board);
      });
    },

    closeBoard(boardId, actor, expectedVersion) {
      return mutate(boardId, actor, 'closeBoard', expectedVersion, (board) => {
        if (board.closed) throw new ConflictError(`${board.department} is already closed.`);
        board.status = assertTransition('closeBoard', board.status, actor.role);
        board.closed = true;
      });
    },

    async directorEmails() {
      const cacheKey = `workbook:directors:${env.SPREADSHEET_ID}`;
      const cached = await env.CACHE.get<Record<string, string>>(cacheKey, 'json');
      if (cached) return cached;
      let rows: string[][] = [];
      try {
        rows = (await batchGet(env.SPREADSHEET_ID, accessToken, ['App_Config']))['App_Config'] ?? [];
      } catch (error) {
        console.warn('[Sheets] App_Config not read:', error);
      }
      const out: Record<string, string> = {};
      for (const [key, value] of rows.slice(1)) {
        const m = /^DIRECTOR_(.+)$/i.exec((key ?? '').trim());
        const email = (value ?? '').trim();
        if (m && email.includes('@')) out[m[1]!.trim()] = email;
      }
      await env.CACHE.put(cacheKey, JSON.stringify(out), { expirationTtl: CATALOG_TTL_SECONDS });
      return out;
    },

    async appendAuditLog(entry: AuditEntry) {
      await store.appendAudit(entry, sessionId);
    },
  };
}

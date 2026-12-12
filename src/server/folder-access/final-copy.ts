/**
 * The final-submission copy: when a HoD submits ("Work Done — Notify Admin"
 * or "Changes Fixed"), the board's "5) Final Submission - Folder for online
 * QPSB" folder — its subfolders and every file in them — is copied into the
 * office's own folder (FINAL_COPY_FOLDER_ID), under a folder named after the
 * board:
 *
 *   <office folder>/
 *     DUG-QPSB-ECON/
 *       5) Final Submission - Folder for online QPSB/
 *         Word track/ … Word Master/ … PDF Master/ … Final Synopsis/ …
 *
 * The copy is made AS the connected office account (eddrsmaster@, the same
 * connection that sends mail, with Drive allowed), so the admin owns every
 * copied folder and file. A resubmission replaces the earlier copy: the old
 * board folder goes to that account's Drive trash and a fresh one is made.
 *
 * The board records where the copy stands (`finalCopy`). It is started right
 * after the submission; if that run is cut short, the 10-minute check runs
 * it again — always from scratch, so a half-made copy never survives.
 */
import type { BoardDetail, FinalCopy, SessionUser } from '@shared/types';
import { POST_QPSB_PARENT_FOLDER } from '@shared/constants/folder-spec';
import type { Env } from '../env';
import type { BoardRepo } from '../repositories';
import { getDriveRepo } from '../repositories';
import { matchFolder } from '../repositories/drive';
import { officeDriveToken } from '../notifications/gmail';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** A run still "running" after this long was cut short; it is started again. */
const STALE_MS = 20 * 60 * 1000;

const SYSTEM: SessionUser = { email: 'system@final-copy', name: 'Final copy', role: 'admin', departments: [] };

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  createdTime?: string;
  /** For a shortcut: the file it points to. */
  targetId?: string;
}

/** The handful of Drive calls the copy needs — a fake stands in for tests. */
export interface CopyDrive {
  list(folderId: string): Promise<DriveItem[]>;
  createFolder(name: string, parentId: string): Promise<string>;
  copyFile(fileId: string, name: string, parentId: string): Promise<void>;
  trash(id: string): Promise<void>;
}

/** What creating board folders needs on top (board-folders.ts). */
export interface BuildDrive extends CopyDrive {
  rename(id: string, name: string): Promise<void>;
  /** A new, empty Google Doc. */
  createDoc(name: string, parentId: string): Promise<void>;
  /** A copy made as a Google Doc (a Word file is converted); returns its id. */
  copyAsDoc(fileId: string, name: string, parentId: string): Promise<string>;
}

/** A refused Drive call, with Google's status — 429 and 5xx are worth retrying. */
export class DriveCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Drive as the office account (eddrsmaster@): everything it creates, it owns. */
export function officeDrive(token: string): BuildDrive {
  const headers = { Authorization: `Bearer ${token}` };
  async function call<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { ...init, headers: { ...headers, ...(init?.headers ?? {}) } });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new DriveCallError(body.error?.message ?? `Google Drive answered ${res.status}`, res.status);
    }
    return (await res.json().catch(() => ({}))) as T;
  }
  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  return {
    async list(folderId) {
      const items: DriveItem[] = [];
      let pageToken: string | undefined;
      do {
        const url = new URL(DRIVE_API);
        url.searchParams.set('q', `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`);
        url.searchParams.set('fields', 'files(id,name,mimeType,createdTime,shortcutDetails(targetId)),nextPageToken');
        url.searchParams.set('pageSize', '1000');
        url.searchParams.set('supportsAllDrives', 'true');
        url.searchParams.set('includeItemsFromAllDrives', 'true');
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const page = await call<{
          files?: (DriveItem & { shortcutDetails?: { targetId?: string } })[];
          nextPageToken?: string;
        }>(url.toString());
        for (const { shortcutDetails, ...item } of page.files ?? []) {
          items.push(shortcutDetails?.targetId ? { ...item, targetId: shortcutDetails.targetId } : item);
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      return items;
    },
    async rename(id, name) {
      await call(`${DRIVE_API}/${id}?supportsAllDrives=true&fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    },
    async copyAsDoc(fileId, name, parentId) {
      const made = await call<{ id: string }>(
        `${DRIVE_API}/${fileId}/copy?supportsAllDrives=true&fields=id`,
        json({ name, mimeType: 'application/vnd.google-apps.document', parents: [parentId] }),
      );
      return made.id;
    },
    async createDoc(name, parentId) {
      await call(
        `${DRIVE_API}?supportsAllDrives=true&fields=id`,
        json({ name, mimeType: 'application/vnd.google-apps.document', parents: [parentId] }),
      );
    },
    async createFolder(name, parentId) {
      const made = await call<{ id: string }>(
        `${DRIVE_API}?supportsAllDrives=true&fields=id`,
        json({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
      );
      return made.id;
    },
    async copyFile(fileId, name, parentId) {
      await call(`${DRIVE_API}/${fileId}/copy?supportsAllDrives=true&fields=id`, json({ name, parents: [parentId] }));
    },
    async trash(id) {
      await call(`${DRIVE_API}/${id}?supportsAllDrives=true&fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
    },
  };
}

/** One piece of remaining work. */
export type CopyTask =
  | { t: 'list'; from: string; to: string }
  | { t: 'copy'; id: string; name: string; to: string };

/** Where a copy has got to — saved between batches. */
export interface CopyState {
  setupDone: boolean;
  /** The board's new folder inside the office folder. */
  boardCopyId: string | null;
  queue: CopyTask[];
  files: number;
  folders: number;
}

export const newCopyState = (): CopyState => ({ setupDone: false, boardCopyId: null, queue: [], files: 0, folders: 0 });

/**
 * Google calls per batch. The Workers Free plan allows 50 outside requests
 * per run; the rest of the headroom covers the token, the board lookup and
 * recording progress.
 */
export const BATCH_CALLS = 30;
/** Copies sent at once within a batch — Drive rate-limits a single account. */
const PARALLEL = 4;

/**
 * Does one batch of the copy — at most `budget` Drive calls — and returns
 * where it got to. Repeated until `done`. The first batch finds the
 * "5) Final Submission" folder, trashes an earlier copy of this board and
 * makes the new folders; later ones copy files and walk subfolders.
 */
export async function copyStep(
  drive: CopyDrive,
  state: CopyState,
  job: { boardFolderId: string; officeFolderId: string; boardName: string },
  budget: number = BATCH_CALLS,
): Promise<{ state: CopyState; done: boolean }> {
  const s: CopyState = { ...state, queue: [...state.queue] };
  let used = 0;

  if (!s.setupDone) {
    const inBoard = (await drive.list(job.boardFolderId)).filter((i) => i.mimeType === FOLDER_MIME);
    used += 1;
    const source = matchFolder(inBoard, POST_QPSB_PARENT_FOLDER);
    if (!source) {
      throw new Error(`No "${POST_QPSB_PARENT_FOLDER}" folder was found in the ${job.boardName} board folder.`);
    }
    // Replace: an earlier copy of this board goes to the trash first.
    const existing = (await drive.list(job.officeFolderId)).filter(
      (i) => i.mimeType === FOLDER_MIME && i.name === job.boardName,
    );
    used += 1;
    for (const old of existing) {
      await drive.trash(old.id);
      used += 1;
    }
    s.boardCopyId = await drive.createFolder(job.boardName, job.officeFolderId);
    const sourceCopy = await drive.createFolder(source.name, s.boardCopyId);
    used += 2;
    s.folders = 2;
    s.queue = [{ t: 'list', from: source.id, to: sourceCopy }];
    s.setupDone = true;
  }

  while (s.queue.length && used < budget) {
    const next = s.queue[0]!;
    if (next.t === 'copy') {
      // A few copies at once, never past the batch's budget.
      const room = Math.min(PARALLEL, budget - used);
      const batch: Extract<CopyTask, { t: 'copy' }>[] = [];
      while (batch.length < room && s.queue[0]?.t === 'copy') {
        batch.push(s.queue.shift() as Extract<CopyTask, { t: 'copy' }>);
      }
      await Promise.all(batch.map((c) => drive.copyFile(c.id, c.name, c.to)));
      used += batch.length;
      s.files += batch.length;
      continue;
    }
    s.queue.shift();
    const items = await drive.list(next.from);
    used += 1;
    const copies: CopyTask[] = items
      .filter((i) => i.mimeType !== FOLDER_MIME)
      .map((i) => ({ t: 'copy', id: i.id, name: i.name, to: next.to }));
    const subLists: CopyTask[] = [];
    for (const sub of items.filter((i) => i.mimeType === FOLDER_MIME)) {
      const made = await drive.createFolder(sub.name, next.to);
      used += 1;
      s.folders += 1;
      subLists.push({ t: 'list', from: sub.id, to: made });
    }
    s.queue.unshift(...copies);
    s.queue.push(...subLists);
  }

  return { state: s, done: s.setupDone && s.queue.length === 0 };
}

/** The whole copy in one go — batch after batch. Used by the tests. */
export async function copyFinalSubmission(
  drive: CopyDrive,
  boardFolderId: string,
  officeFolderId: string,
  boardName: string,
  budget: number = BATCH_CALLS,
): Promise<{ folderId: string; files: number; folders: number; batches: number }> {
  let state = newCopyState();
  let batches = 0;
  for (;;) {
    batches += 1;
    const r = await copyStep(drive, state, { boardFolderId, officeFolderId, boardName }, budget);
    state = r.state;
    if (r.done) return { folderId: state.boardCopyId!, files: state.files, folders: state.folders, batches };
  }
}

/**
 * Marks the board's copy as wanted — the run itself follows (runFinalCopy).
 * Nothing is recorded while no office folder is set: the copy is off.
 */
export async function requestFinalCopy(
  env: Env['Bindings'],
  repo: BoardRepo,
  boardId: string,
  actor: SessionUser,
): Promise<void> {
  if (!(env.FINAL_COPY_FOLDER_ID ?? '').trim()) return;
  const finalCopy: FinalCopy = { status: 'pending', requestedAt: new Date().toISOString() };
  await repo.updateFolderAccess(boardId, actor, 'finalCopyRequested', { finalCopy });
}

/** Whether a board's copy should be run now: asked for, or a run that was cut short. */
export function finalCopyDue(copy: FinalCopy | null | undefined, now: Date = new Date()): boolean {
  if (!copy) return false;
  if (copy.status === 'pending') return true;
  return copy.status === 'running' && now.getTime() - Date.parse(copy.startedAt ?? copy.requestedAt) > STALE_MS;
}

/**
 * Runs the board's copy and records the outcome on the board. Never throws:
 * a failure is recorded (and shown to the admin) instead.
 */
export async function runFinalCopy(env: Env['Bindings'], repo: BoardRepo, boardId: string): Promise<void> {
  const board = await repo.getBoard(boardId);
  if (!board?.finalCopy) return;
  const base = board.finalCopy;
  const record = (finalCopy: FinalCopy) => repo.updateFolderAccess(boardId, SYSTEM, 'finalCopy', { finalCopy });

  const officeFolder = (env.FINAL_COPY_FOLDER_ID ?? '').trim().replace(/^.*\/folders\/([\w-]+).*$/, '$1');
  if (!officeFolder) {
    await record({ ...base, status: 'failed', error: 'No office folder is set for the final-submission copy yet.' });
    return;
  }

  const running: FinalCopy = { ...base, status: 'running', startedAt: new Date().toISOString(), error: null };
  await record(running);
  try {
    // Checked now, so a missing Drive permission shows up at once.
    await officeDriveToken(env);
    const source = await (await getDriveRepo(env)).boardFolder(boardId);
    // The copy itself runs in batches in the FinalCopyJob, which records
    // the outcome (done / failed) on the board when it finishes.
    // One job per board per session: the same QPSB code in two sessions is
    // two boards, and each must be able to copy without replacing the other.
    const sessionId = env.QPSB_SESSION_ID ?? '';
    await env.FINAL_COPY_JOB.get(env.FINAL_COPY_JOB.idFromName(`${sessionId}:${boardId}`)).start({
      sessionId,
      boardId,
      boardName: board.department,
      boardFolderId: source.id,
      officeFolderId: officeFolder,
      base: running,
    });
  } catch (error) {
    console.error(`[FinalCopy] ${board.department} failed:`, error);
    await record({ ...base, status: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
}

/** The 10-minute check: runs every copy that is due. */
export async function runDueFinalCopies(env: Env['Bindings'], repo: BoardRepo, boards: BoardDetail[] | { boardId: string; finalCopy?: FinalCopy | null }[]) {
  for (const b of boards) {
    if (finalCopyDue(b.finalCopy)) await runFinalCopy(env, repo, b.boardId);
  }
}

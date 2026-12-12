/**
 * Creating each board's Drive folder — what the office's Folder_generator
 * Apps Script did, now from Exam Sessions → "Create board folders".
 *
 * For every scheduled board in the session (the HoD has chosen a date —
 * scheduledBoards; the others wait until they are), inside the session's board
 * folder (driveRootFolderId), it makes sure of the layout in
 * shared/constants/folder-spec.ts:
 *
 *   <QPSB code>/
 *     1) Raw QP   2) Formatted QP   3) Raw Synopsis
 *     4) Final Submission - Folder for online QPSB/
 *        Word track   Word Master   PDF Master   Final Synopsis
 *     5) QPSB-Instructions and Guidelines for Reference/  ← the template
 *        folder's guidelines, copied
 *     the template folder's documents, copied (the Blueprint one not for Pre-PhD)
 *     Form 124 and Form 126 as Google Docs, filled in (board-forms.ts) —
 *       a form already there (the Apps Script's) has only what is left filled
 *     7) Change Required  ← a blank Google Doc
 *
 * Only what is missing is made: an existing folder is matched ignoring its
 * number and case (matchFolder), an existing file by its name. So running it
 * again is safe and finishes a run that was cut short.
 *
 * It also puts right what the Apps Script got wrong: it made the Final
 * Submission folder twice ("4) …" empty, "6) …" holding the four subfolders).
 * When a board has more than one, each is searched for files; the ones with
 * none go to the Drive trash and the one kept is renamed "4) …". If more than
 * one holds files, nothing is touched and the board is reported instead.
 *
 * Nothing is shared and nothing is emailed. The calls are made as the office
 * account (officeDrive), so the office owns every folder and file it makes.
 *
 * The work is a queue of small tasks run in batches (BoardFolderJob), because
 * a Worker may make only 50 outside calls per run.
 */
import type { BoardDate, BoardFolderResult } from '@shared/types';
import {
  BOARD_SUBFOLDERS,
  CHANGE_REQUIRED_DOC,
  FINAL_SUBMISSION_FOLDER,
  GUIDELINES_FOLDER,
  POST_QPSB_FOLDERS,
} from '@shared/constants/folder-spec';
import { matchFolder } from '../repositories/drive';
import { DriveCallError, type BuildDrive, type DriveItem } from './final-copy';
import { DocsCallError, docsApiOff, fillForm, type DocsApi, type FormFields } from './board-forms';

/** Everything a run does in Google — Drive and Docs, as the office account. */
export type BuildApi = BuildDrive & DocsApi;
const GOOGLE_DOC = 'application/vnd.google-apps.document';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const isFolder = (i: DriveItem) => i.mimeType === FOLDER_MIME;

/** Drive calls per batch — the same headroom as the final copy's. */
export const BUILD_BATCH_CALLS = 30;
/** A refused call that is worth repeating (rate limit, Google hiccup) is tried this often. */
const MAX_RETRIES = 4;

const norm = (s: string) => s.trim().toLowerCase();
const unnumbered = (s: string) => norm(s).replace(/^\d+\)\s*/, '');
const withoutExtension = (s: string) => s.replace(/\.[a-z0-9]{2,5}$/i, '');

export type TemplateKind = 'report' | 'covering' | 'change' | 'blueprint' | 'plain';

/** What a template file is, from its name — as the Apps Script decided it. */
export function templateKind(name: string): TemplateKind {
  const n = name.toLowerCase();
  if (n.includes('scrutiny report') || n.includes('124')) return 'report';
  if (n.includes('covering letter') || n.includes('126')) return 'covering';
  if (n.includes('change required')) return 'change';
  if (n.includes('blueprint')) return 'blueprint';
  return 'plain';
}

/** The boards that get a folder: those whose HoD has chosen a date. */
export function scheduledBoards<T extends { availableDates: BoardDate[] }>(boards: T[]): T[] {
  return boards.filter((b) => b.availableDates.some((d) => d.isSelected));
}

export interface BuildBoard {
  department: string;
  degreeShort: string;
  /** What goes into Forms 124 and 126. Absent: the forms are copied as they are. */
  form?: FormFields;
}

export interface BuildJob {
  rootFolderId: string;
  /** Blank: no templates or guidelines are copied. */
  templateFolderId: string;
}

/** A Final Submission folder being searched for files. */
export interface Candidate {
  id: string;
  name: string;
  files: number;
  subfolders: number;
  /** Folders inside it still to be listed. */
  pending: string[];
}

export type BuildTask = (
  | { t: 'setup' }
  | { t: 'board'; dept: string; degree: string }
  | { t: 'mkdir'; dept: string; name: string; parent: string; then?: 'final' | 'guides' }
  | { t: 'final'; dept: string; folderId: string }
  | { t: 'scan'; dept: string; candidates: Candidate[] }
  | { t: 'dedupe'; dept: string; candidates: Candidate[] }
  | { t: 'guides'; dept: string; folderId: string }
  | { t: 'copy'; dept: string; fileId: string; name: string; parent: string }
  | { t: 'doc'; dept: string; name: string; parent: string }
  | { t: 'form'; dept: string; kind: FormKind; templateId: string; name: string; parent: string }
  | { t: 'fill'; dept: string; kind: FormKind; docId: string }
) & { retries?: number };

type FormKind = 'report' | 'covering';
const FORM_NAME: Record<FormKind, string> = { report: 'Form 124', covering: 'Form 126' };

export interface BuildState {
  queue: BuildTask[];
  /** The folders in the session's board folder, read once. */
  rootFolders: { id: string; name: string; createdTime?: string }[];
  templates: { id: string; name: string; kind: TemplateKind }[];
  /** Per board: what goes into its forms. */
  forms: Record<string, FormFields>;
  guides: { id: string; name: string }[];
  boards: Record<string, BoardFolderResult>;
  /** For the admin: things that are not about one board. */
  notes: string[];
}

export function newBuildState(boards: BuildBoard[]): BuildState {
  const sorted = [...boards].sort((a, b) => a.department.localeCompare(b.department));
  return {
    queue: [{ t: 'setup' }, ...sorted.map((b): BuildTask => ({ t: 'board', dept: b.department, degree: b.degreeShort }))],
    rootFolders: [],
    templates: [],
    forms: Object.fromEntries(sorted.flatMap((b) => (b.form ? [[b.department, b.form]] : []))),
    guides: [],
    boards: Object.fromEntries(
      sorted.map((b) => [
        b.department,
        {
          department: b.department,
          folderId: null,
          folderName: null,
          createdTime: null,
          created: false,
          added: 0,
          repaired: [],
          formsFilled: 0,
          warnings: [],
          problem: null,
          finished: false,
        } satisfies BoardFolderResult,
      ]),
    ),
    notes: [],
  };
}

/** Whether a failed call is worth trying again a little later. */
export function retryable(error: unknown): boolean {
  if (!(error instanceof DriveCallError) && !(error instanceof DocsCallError)) return false;
  if (error.status === 429 || error.status >= 500) return true;
  return error.status === 403 && /rate|quota|limit/i.test(error.message);
}

/** Each board's result, with `finished` worked out from what is still queued. */
export function boardResults(state: BuildState): BoardFolderResult[] {
  const waiting = new Set(state.queue.flatMap((t) => ('dept' in t ? [t.dept] : [])));
  return Object.values(state.boards).map((b) => ({
    ...b,
    finished: b.problem !== null || (b.folderId !== null && !waiting.has(b.department)),
  }));
}

/**
 * Does one batch — at most about `budget` Drive calls — and returns where it
 * got to. `retry` asks the caller to wait a little before the next batch
 * (Google said "slow down"). Throws only when the run cannot go on at all
 * (the board folder or template folder cannot be read).
 */
export async function buildStep(
  realDrive: BuildApi,
  state: BuildState,
  job: BuildJob,
  budget: number = BUILD_BATCH_CALLS,
): Promise<{ state: BuildState; done: boolean; retry: boolean }> {
  const s: BuildState = structuredClone(state);
  let used = 0;
  const drive = counting(realDrive, () => (used += 1));

  while (s.queue.length && used < budget) {
    const task = s.queue.shift()!;
    try {
      await run(task, s, drive, job);
    } catch (error) {
      if (retryable(error) && (task.retries ?? 0) < MAX_RETRIES) {
        s.queue.unshift({ ...task, retries: (task.retries ?? 0) + 1 });
        return { state: s, done: false, retry: true };
      }
      if (task.t === 'setup') throw error;
      if (docsApiOff(error)) {
        // Every form would fail the same way: stop, keep what is done.
        s.queue.unshift(task);
        throw new Error(
          'The Google Docs API is not turned on for the portal — enable it in Google Cloud (APIs & Services → Library → Google Docs API), then run this again.',
          { cause: error },
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      const board = s.boards[task.dept];
      if (board) board.problem = `${describe(task)} failed: ${message}`;
      // The rest of this board's work would fail the same way.
      s.queue = s.queue.filter((t) => !('dept' in t) || t.dept !== task.dept);
    }
  }
  return { state: s, done: s.queue.length === 0, retry: false };
}

function describe(task: Exclude<BuildTask, { t: 'setup' }>): string {
  switch (task.t) {
    case 'board':
      return 'Opening the board folder';
    case 'mkdir':
      return `Creating “${task.name}”`;
    case 'final':
      return 'Creating the Final Submission subfolders';
    case 'scan':
    case 'dedupe':
      return 'Repairing the duplicate Final Submission folders';
    case 'guides':
      return 'Copying the guidelines';
    case 'copy':
      return `Copying “${task.name}”`;
    case 'doc':
      return `Creating “${task.name}”`;
    case 'form':
      return `Copying ${FORM_NAME[task.kind]}`;
    case 'fill':
      return `Filling in ${FORM_NAME[task.kind]}`;
  }
}

function counting(drive: BuildApi, tick: () => void): BuildApi {
  return {
    copyAsDoc: (id, name, parent) => (tick(), drive.copyAsDoc(id, name, parent)),
    getDoc: (id) => (tick(), drive.getDoc(id)),
    updateDoc: (id, requests) => (requests.length ? tick() : undefined, drive.updateDoc(id, requests)),
    list: (id) => (tick(), drive.list(id)),
    createFolder: (name, parent) => (tick(), drive.createFolder(name, parent)),
    copyFile: (id, name, parent) => (tick(), drive.copyFile(id, name, parent)),
    trash: (id) => (tick(), drive.trash(id)),
    rename: (id, name) => (tick(), drive.rename(id, name)),
    createDoc: (name, parent) => (tick(), drive.createDoc(name, parent)),
  };
}

async function run(task: BuildTask, s: BuildState, drive: BuildApi, job: BuildJob): Promise<void> {
  switch (task.t) {
    case 'setup': {
      s.rootFolders = (await drive.list(job.rootFolderId))
        .filter(isFolder)
        .map(({ id, name, createdTime }) => ({ id, name, createdTime }));
      if (!job.templateFolderId) {
        s.notes.push('No template folder is set for this session, so no templates or guidelines were copied — only folders and the blank Change Required document.');
        return;
      }
      const inTemplates = await drive.list(job.templateFolderId);
      s.templates = inTemplates
        .filter((i) => !isFolder(i))
        .map((i) => ({ id: i.targetId ?? i.id, name: i.name, kind: templateKind(i.name) }))
        // Change Required is made blank, never copied.
        .filter((t) => t.kind !== 'change');
      const guideFolder = matchFolder(inTemplates.filter(isFolder), GUIDELINES_FOLDER);
      if (!guideFolder) {
        s.notes.push(`The template folder has no “${GUIDELINES_FOLDER}” subfolder, so no guidelines were copied.`);
        return;
      }
      s.guides = (await drive.list(guideFolder.id))
        .filter((i) => !isFolder(i))
        .map((i) => ({ id: i.targetId ?? i.id, name: i.name }));
      return;
    }

    case 'board': {
      const board = s.boards[task.dept]!;
      let folderId: string;
      let children: DriveItem[] = [];
      const existing = matchFolder(s.rootFolders, task.dept);
      if (existing) {
        folderId = existing.id;
        board.folderName = existing.name;
        board.createdTime = existing.createdTime ?? null;
        children = await drive.list(folderId);
      } else {
        folderId = await drive.createFolder(task.dept, job.rootFolderId);
        board.created = true;
        board.folderName = task.dept;
        board.createdTime = new Date().toISOString();
        s.rootFolders.push({ id: folderId, name: task.dept, createdTime: board.createdTime });
      }
      board.folderId = folderId;

      const folders = children.filter(isFolder);
      const files = children.filter((i) => !isFolder(i));
      const next: BuildTask[] = [];
      const dept = task.dept;

      for (const name of BOARD_SUBFOLDERS) {
        if (name === FINAL_SUBMISSION_FOLDER) continue;
        const hit = matchFolder(folders, name);
        const then = name === GUIDELINES_FOLDER ? ('guides' as const) : undefined;
        if (!hit) next.push({ t: 'mkdir', dept, name, parent: folderId, then });
        else if (then) next.push({ t: 'guides', dept, folderId: hit.id });
      }

      const finals = folders.filter((f) => unnumbered(f.name) === unnumbered(FINAL_SUBMISSION_FOLDER));
      if (finals.length === 0) {
        next.push({ t: 'mkdir', dept, name: FINAL_SUBMISSION_FOLDER, parent: folderId, then: 'final' });
      } else if (finals.length === 1) {
        next.push({ t: 'final', dept, folderId: finals[0]!.id });
      } else {
        next.push({
          t: 'scan',
          dept,
          candidates: finals.map((f) => ({ id: f.id, name: f.name, files: 0, subfolders: 0, pending: [f.id] })),
        });
      }

      const fileNames = new Set(files.map((f) => norm(f.name)));
      const form = s.forms[dept];
      for (const t of s.templates) {
        // The blueprint steps do not apply to Pre-PhD boards.
        if (t.kind === 'blueprint' && task.degree === 'Pre-PhD') continue;
        if (form && (t.kind === 'report' || t.kind === 'covering')) {
          // Found by what it is, not its exact name: the Apps Script's copies
          // kept ".docx" in a Google Doc's name, the portal's do not.
          const existing = files.find((f) => templateKind(f.name) === t.kind);
          if (!existing) {
            next.push({ t: 'form', dept, kind: t.kind, templateId: t.id, name: withoutExtension(t.name), parent: folderId });
          } else if (existing.mimeType === GOOGLE_DOC) {
            next.push({ t: 'fill', dept, kind: t.kind, docId: existing.id });
          } else {
            board.warnings.push(
              `“${existing.name}” is a Word file, so it was not filled in. Delete it and run this again to get a filled-in copy.`,
            );
          }
          continue;
        }
        if (!fileNames.has(norm(t.name))) next.push({ t: 'copy', dept, fileId: t.id, name: t.name, parent: folderId });
      }

      const hasChangeDoc = files.some((f) => unnumbered(withoutExtension(f.name)) === unnumbered(CHANGE_REQUIRED_DOC));
      if (!hasChangeDoc) next.push({ t: 'doc', dept, name: CHANGE_REQUIRED_DOC, parent: folderId });

      // In front, so each board is finished before the next is started.
      s.queue.unshift(...next);
      return;
    }

    case 'mkdir': {
      const id = await drive.createFolder(task.name, task.parent);
      s.boards[task.dept]!.added += 1;
      if (task.then) s.queue.unshift({ t: task.then, dept: task.dept, folderId: id });
      return;
    }

    case 'final': {
      const inside = (await drive.list(task.folderId)).filter(isFolder);
      for (const spec of POST_QPSB_FOLDERS) {
        if (!matchFolder(inside, spec.folderName)) {
          await drive.createFolder(spec.folderName, task.folderId);
          s.boards[task.dept]!.added += 1;
        }
      }
      return;
    }

    case 'scan': {
      // One folder listed per task, so a deep folder never overruns a batch.
      const candidates = task.candidates.map((c) => ({ ...c, pending: [...c.pending] }));
      const c = candidates.find((x) => x.pending.length > 0)!;
      const folderId = c.pending.shift()!;
      const items = await drive.list(folderId);
      const subfolders = items.filter(isFolder);
      c.files += items.length - subfolders.length;
      if (folderId === c.id) c.subfolders = subfolders.length;
      c.pending.push(...subfolders.map((f) => f.id));
      const more = candidates.some((x) => x.pending.length > 0);
      s.queue.unshift(more ? { t: 'scan', dept: task.dept, candidates } : { t: 'dedupe', dept: task.dept, candidates });
      return;
    }

    case 'dedupe': {
      const board = s.boards[task.dept]!;
      const withFiles = task.candidates.filter((c) => c.files > 0);
      if (withFiles.length > 1) {
        board.problem = `It has ${withFiles.length} Final Submission folders that each hold files (${withFiles
          .map((c) => `“${c.name}”`)
          .join(', ')}). Move the files into one of them and delete the other in Drive, then run this again.`;
        return;
      }
      const keep =
        withFiles[0] ??
        [...task.candidates].sort(
          (a, b) =>
            b.subfolders - a.subfolders ||
            Number(b.name === FINAL_SUBMISSION_FOLDER) - Number(a.name === FINAL_SUBMISSION_FOLDER),
        )[0]!;
      for (const other of task.candidates) {
        if (other.id === keep.id) continue;
        // Searched above: no file anywhere inside it.
        await drive.trash(other.id);
        board.repaired.push(`Moved the empty “${other.name}” folder to the Drive trash`);
      }
      if (keep.name !== FINAL_SUBMISSION_FOLDER) {
        await drive.rename(keep.id, FINAL_SUBMISSION_FOLDER);
        board.repaired.push(`Renamed “${keep.name}” to “${FINAL_SUBMISSION_FOLDER}”`);
      }
      s.queue.unshift({ t: 'final', dept: task.dept, folderId: keep.id });
      return;
    }

    case 'guides': {
      const present = new Set((await drive.list(task.folderId)).map((i) => norm(i.name)));
      const copies: BuildTask[] = s.guides
        .filter((g) => !present.has(norm(g.name)))
        .map((g) => ({ t: 'copy', dept: task.dept, fileId: g.id, name: g.name, parent: task.folderId }));
      s.queue.unshift(...copies);
      return;
    }

    case 'copy': {
      await drive.copyFile(task.fileId, task.name, task.parent);
      s.boards[task.dept]!.added += 1;
      return;
    }

    case 'doc': {
      await drive.createDoc(task.name, task.parent);
      s.boards[task.dept]!.added += 1;
      return;
    }

    case 'form': {
      const id = await drive.copyAsDoc(task.templateId, task.name, task.parent);
      s.boards[task.dept]!.added += 1;
      s.queue.unshift({ t: 'fill', dept: task.dept, kind: task.kind, docId: id });
      return;
    }

    case 'fill': {
      const board = s.boards[task.dept]!;
      const { warnings } = await fillForm(drive, task.docId, task.kind, s.forms[task.dept]!);
      board.formsFilled += 1;
      board.warnings.push(...warnings);
      return;
    }
  }
}

/** The whole run in one go — batch after batch. Used by the tests. */
export async function buildAll(
  drive: BuildApi,
  boards: BuildBoard[],
  job: BuildJob,
  budget: number = BUILD_BATCH_CALLS,
): Promise<{ state: BuildState; batches: number }> {
  let state = newBuildState(boards);
  let batches = 0;
  for (;;) {
    batches += 1;
    const r = await buildStep(drive, state, job, budget);
    state = r.state;
    if (r.done) return { state, batches };
    if (batches > 10_000) throw new Error('runaway');
  }
}

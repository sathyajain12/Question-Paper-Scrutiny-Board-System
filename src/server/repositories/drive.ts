/**
 * The live Google Drive implementation — the ONLY module that knows files
 * live in Drive. Backs the Pre/Post-QPSB check matrices and the ZIP download.
 *
 * It lists and downloads, and never creates, moves or shares. Its one write
 * is de-sharing a board's folder when the board is closed (revokeAccess),
 * as the Apps Script portal's closeBoard() did — that needs the service
 * account to be an Editor on the folders. The
 * folders are made by hand by the office, in the layout the Apps Script
 * portal created (legacy/apps-script/Code.gs, createQPSBFolderStructure):
 *
 *   <DRIVE_ROOT_FOLDER_ID>/
 *     <QPSB code>/                          e.g. DUG-QPSB-ECON
 *       4) Raw QP/  5) Raw Synopsis/  6) Formatted QP/    ← pre-QPSB
 *       7) Final Submission - Folder for online QPSB/
 *         Word track/  Word Master/  PDF Master/  Final Synopsis/  ← post
 *
 * A file belongs to a course when its name starts with the course code — or
 * any code sharing its paper (Common CC) — ignoring case, as the old portal
 * matched. Folder names are matched the old portal's forgiving way too:
 * exact, then ignoring case, then ignoring a leading "4) " number.
 */
import type { CheckResult, Course, CourseCheckRow, FolderCheck } from '@shared/types';
import {
  DRIVE_FANOUT_CONCURRENCY,
  POST_QPSB_PARENT_FOLDER,
  foldersFor,
  type CheckType,
} from '@shared/constants/folder-spec';
import type { Env } from '../env';
import { ConflictError } from '../middleware/error';
import { createZipStream, type ZipEntry } from '../lib/zip';
import type { DeshareResult, DriveFile, DriveRepo, LockResult, RemovalResult, UnlockResult } from './drive-types';
import { batchGet } from '../google/sheets-client';
import type { BoardRepo } from './types';

export type { DriveFile, DriveRepo } from './drive-types';

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';

/** Fields mask — request only what the matrix and archive use. */
export const LIST_FIELDS =
  'files(id,name,mimeType,size,webViewLink,shortcutDetails(targetId,targetMimeType)),nextPageToken';

export function buildChildrenQuery(folderId: string): string {
  return `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`;
}

const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

interface DrivePermission {
  id: string;
  type: string;
  role: string;
  emailAddress?: string;
  domain?: string;
}

/** "a@x.in", "anyone with the link" or "everyone at x.in" — for result lines. */
function permissionLabel(p: DrivePermission): string {
  if (p.type === 'anyone') return 'anyone with the link';
  if (p.type === 'domain') return `everyone at ${p.domain ?? 'the domain'}`;
  return p.emailAddress?.toLowerCase() ?? p.id;
}

/**
 * Finds a subfolder the way the old portal's findSubfolder() did, most exact
 * match first, so "Word Track" finds "Word track" and "Raw QP" finds "4) Raw QP".
 */
export function matchFolder<T extends { name: string }>(folders: T[], wanted: string): T | null {
  const norm = (s: string) => s.trim().toLowerCase();
  const unnumbered = (s: string) => norm(s).replace(/^\d+\)\s*/, '');
  return (
    folders.find((f) => f.name === wanted) ??
    folders.find((f) => norm(f.name) === norm(wanted)) ??
    folders.find((f) => unnumbered(f.name) === unnumbered(wanted)) ??
    null
  );
}

/** Every code a file for this course may start with, lower-cased. */
export function codesFor(course: Pick<Course, 'courseCode' | 'commonCodes'>): string[] {
  return [course.courseCode, ...(course.commonCodes ?? [])]
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);
}

export function filesForCourse<T extends { name: string }>(files: T[], codes: string[]): T[] {
  return files.filter((f) => {
    const name = f.name.trim().toLowerCase();
    return codes.some((code) => name.startsWith(code));
  });
}

/** Runs `work` over `items` with at most `limit` in flight — Drive rate limits. */
async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

/** Google-native documents have no bytes of their own; export them as Office files. */
const EXPORTS: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.document': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: '.docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: '.xlsx',
  },
  'application/vnd.google-apps.presentation': {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: '.pptx',
  },
};

export function createDriveRepo(
  env: Env['Bindings'],
  accessToken: string,
  boards: BoardRepo,
): DriveRepo {
  const auth = { Authorization: `Bearer ${accessToken}` };

  async function listChildren(folderId: string): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(DRIVE_API);
      url.searchParams.set('q', buildChildrenQuery(folderId));
      url.searchParams.set('fields', LIST_FIELDS);
      url.searchParams.set('pageSize', '1000');
      url.searchParams.set('supportsAllDrives', 'true');
      url.searchParams.set('includeItemsFromAllDrives', 'true');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await fetch(url, { headers: auth });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        if (res.status === 404 || res.status === 403) {
          throw new ConflictError(
            'The portal cannot open a Drive folder it needs. Check the QPSB root folder is shared with the portal’s service account.',
          );
        }
        throw new Error(`Drive list failed (${res.status}): ${detail.slice(0, 200)}`);
      }

      const body = (await res.json()) as {
        files?: (DriveFile & { shortcutDetails?: { targetId: string; targetMimeType: string } })[];
        nextPageToken?: string;
      };
      for (const f of body.files ?? []) {
        // A shortcut placed in the folder stands in for its target.
        if (f.mimeType === SHORTCUT_MIME && f.shortcutDetails) {
          files.push({ ...f, id: f.shortcutDetails.targetId, mimeType: f.shortcutDetails.targetMimeType });
        } else {
          files.push(f);
        }
      }
      pageToken = body.nextPageToken;
    } while (pageToken);
    return files;
  }

  async function boardAndFolder(boardId: string) {
    const board = await boards.getBoard(boardId);
    if (!board) throw new Error(`Board not found: ${boardId}`);

    const top = (await listChildren(env.DRIVE_ROOT_FOLDER_ID)).filter((f) => f.mimeType === FOLDER_MIME);
    const folder = matchFolder(top, board.department);
    if (!folder) {
      throw new ConflictError(
        `No Drive folder named “${board.department}” was found in the QPSB root folder yet. Create it there (see the folder layout guide) and check again.`,
      );
    }
    return { board, folder };
  }

  // QPSB_Folder is read once per repo — the scheduled job locks many boards.
  let folderRows: Promise<string[][]> | null = null;

  /**
   * The board's folder as the office recorded it in QPSB_Folder (column D;
   * the real folders live there, not under the root), else the root's — the
   * folder the lock, the overdue removal and the ZIP download act on.
   */
  async function recordedFolder(boardId: string): Promise<{ id: string; name: string }> {
    const board = await boards.getBoard(boardId);
    if (!board) throw new Error(`Board not found: ${boardId}`);

    let folderId: string | null = null;
    try {
      folderRows ??= batchGet(env.SPREADSHEET_ID, accessToken, ['QPSB_Folder!A2:D']).then(
        (r) => r['QPSB_Folder!A2:D'] ?? [],
      );
      const hit = (await folderRows).find((r) => (r[0] ?? '').trim() === board.department && (r[3] ?? '').trim());
      // Column D holds an ID; tolerate a pasted folder URL too.
      folderId = hit ? hit[3]!.trim().replace(/^.*\/folders\/([\w-]+).*$/, '$1') : null;
    } catch (error) {
      folderRows = null;
      console.warn('[Drive] QPSB_Folder not read:', error);
    }
    if (!folderId) folderId = (await boardAndFolder(boardId)).folder.id;

    const meta = await fetch(`${DRIVE_API}/${folderId}?fields=name&supportsAllDrives=true`, { headers: auth });
    if (!meta.ok) {
      throw new ConflictError(
        `The portal cannot open the Drive folder for ${board.department} (${meta.status}). Share it with the portal’s service account as Editor, then try again.`,
      );
    }
    return { id: folderId, name: ((await meta.json()) as { name?: string }).name ?? board.department };
  }

  /** The recorded folder, with who it is shared with — for a lock or removal. */
  async function lockTarget(boardId: string) {
    const { id: folderId, name: folderName } = await recordedFolder(boardId);

    const listUrl = new URL(`${DRIVE_API}/${folderId}/permissions`);
    listUrl.searchParams.set('fields', 'permissions(id,type,role,emailAddress,domain)');
    listUrl.searchParams.set('supportsAllDrives', 'true');
    const listRes = await fetch(listUrl, { headers: auth });
    if (!listRes.ok) {
      throw new ConflictError(
        `The portal could not read who has access to “${folderName}” (${listRes.status}). Give the portal’s service account Editor access on that folder, then try again.`,
      );
    }
    const { permissions = [] } = (await listRes.json()) as { permissions?: DrivePermission[] };
    return { folderId, folderName, permissions };
  }

  return {
    listChildren,

    async runCheck(boardId: string, type: CheckType): Promise<CheckResult> {
      const { board, folder } = await boardAndFolder(boardId);
      const specs = foldersFor(type);

      // Pre-QPSB folders sit in the board folder. Post-QPSB ones may be inside
      // a "Final Submission" folder (the old portal's layout) or directly in
      // the board folder (how the office is making them by hand) — look in
      // Final Submission first, then the board folder, per folder.
      const boardSubfolders = (await listChildren(folder.id)).filter((f) => f.mimeType === FOLDER_MIME);
      let finalSubfolders: DriveFile[] = [];
      if (type === 'post') {
        const finalFolder = matchFolder(boardSubfolders, POST_QPSB_PARENT_FOLDER);
        if (finalFolder) {
          finalSubfolders = (await listChildren(finalFolder.id)).filter((f) => f.mimeType === FOLDER_MIME);
        }
      }

      // Each checked folder is listed once, then every course is matched in
      // memory — the old portal's "build the index once" optimisation.
      const located = specs.map((spec) => ({
        spec,
        folder: matchFolder(finalSubfolders, spec.folderName) ?? matchFolder(boardSubfolders, spec.folderName),
      }));
      const listings = await mapLimited(located, DRIVE_FANOUT_CONCURRENCY, async ({ folder: f }) =>
        f ? (await listChildren(f.id)).filter((x) => x.mimeType !== FOLDER_MIME) : null,
      );

      const rows: CourseCheckRow[] = board.courses.map((course) => {
        const codes = codesFor(course);
        const folders: Record<string, FolderCheck> = {};
        located.forEach(({ spec, folder: f }, i) => {
          const files = listings[i];
          if (!f || !files) {
            folders[spec.key] = { status: 'folderNotFound', fileCount: 0, folderUrl: null };
            return;
          }
          const count = filesForCourse(files, codes).length;
          folders[spec.key] = {
            status: count > 0 ? 'found' : 'missing',
            fileCount: count,
            folderUrl: folderUrl(f.id),
          };
        });
        return { courseCode: course.courseCode, courseTitle: course.courseTitle, folders };
      });

      return { boardId, folderName: folder.name, folderUrl: folderUrl(folder.id), rows };
    },

    /**
     * The whole board folder, as the old portal's downloadFullQPSBFolder did,
     * streamed: one file is fetched at a time and written straight into the
     * archive, so memory holds a single file, never the whole ZIP.
     */
    async streamArchive(boardId: string): Promise<ReadableStream<Uint8Array>> {
      const folder = await recordedFolder(boardId);

      async function download(file: DriveFile): Promise<{ bytes: Uint8Array; ext: string } | null> {
        const exported = EXPORTS[file.mimeType];
        if (!exported && file.mimeType.startsWith('application/vnd.google-apps.')) return null;

        const url = exported
          ? `${DRIVE_API}/${file.id}/export?mimeType=${encodeURIComponent(exported.mime)}`
          : `${DRIVE_API}/${file.id}?alt=media&supportsAllDrives=true`;
        const res = await fetch(url, { headers: auth });
        if (!res.ok) {
          console.warn(`[Drive] Skipping ${file.name}: ${res.status}`);
          return null;
        }
        return { bytes: new Uint8Array(await res.arrayBuffer()), ext: exported?.ext ?? '' };
      }

      async function* walk(folderId: string, path: string): AsyncGenerator<ZipEntry> {
        for (const item of await listChildren(folderId)) {
          if (item.mimeType === FOLDER_MIME) {
            yield* walk(item.id, `${path}${item.name}/`);
            continue;
          }
          const got = await download(item);
          if (!got) continue;
          const name = got.ext && !item.name.toLowerCase().endsWith(got.ext) ? item.name + got.ext : item.name;
          yield { name: `${path}${name}`, data: got.bytes };
        }
      }

      return createZipStream(walk(folder.id, `${folder.name}/`));
    },

    boardFolder: recordedFolder,

    async restrictToView(boardId: string, keep: string[]): Promise<LockResult> {
      const { folderId, folderName, permissions } = await lockTarget(boardId);
      const keepSet = new Set(keep.map((e) => e.trim().toLowerCase()).filter(Boolean));
      const result: LockResult = { folderId, folderName, editors: [], changed: [], failed: [] };

      for (const p of permissions) {
        if (p.role !== 'writer' && p.role !== 'fileOrganizer') continue; // Already view/comment, or owner.
        const email = p.emailAddress?.toLowerCase();
        if (email && keepSet.has(email)) continue;
        const who = permissionLabel(p);

        const res = await fetch(`${DRIVE_API}/${folderId}/permissions/${p.id}?supportsAllDrives=true`, {
          method: 'PATCH',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'reader' }),
        });
        if (res.ok) {
          result.changed.push(who);
          result.editors.push({ permissionId: p.id, who });
        } else {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          result.failed.push({ who, reason: body.error?.message ?? `HTTP ${res.status}` });
        }
      }
      return result;
    },

    async restoreEditors(folderId, editors): Promise<UnlockResult> {
      const result: UnlockResult = { restored: [], failed: [] };
      for (const { permissionId, who } of editors) {
        const res = await fetch(`${DRIVE_API}/${folderId}/permissions/${permissionId}?supportsAllDrives=true`, {
          method: 'PATCH',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'writer' }),
        });
        if (res.ok) {
          result.restored.push(who);
        } else if (res.status === 404) {
          // Their access was removed in Drive since the lock — nothing to restore.
          result.restored.push(`${who} (no longer shared — skipped)`);
        } else {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          result.failed.push({ who, reason: body.error?.message ?? `HTTP ${res.status}` });
        }
      }
      return result;
    },

    async removeAccess(boardId, keep, wasEditor): Promise<RemovalResult> {
      const { folderId, folderName, permissions } = await lockTarget(boardId);
      const keepSet = new Set(keep.map((e) => e.trim().toLowerCase()).filter(Boolean));
      const editorIds = new Set(wasEditor);
      const result: RemovalResult = { folderId, folderName, removed: [], failed: [] };

      for (const p of permissions) {
        if (p.role === 'owner') continue; // The owner cannot be removed.
        const email = p.emailAddress?.toLowerCase();
        if (email && keepSet.has(email)) continue;
        const who = permissionLabel(p);

        const res = await fetch(`${DRIVE_API}/${folderId}/permissions/${p.id}?supportsAllDrives=true`, {
          method: 'DELETE',
          headers: auth,
        });
        if (res.ok || res.status === 404) {
          result.removed.push({
            type: p.type,
            // A viewer only because the portal locked them goes back as an editor.
            role: editorIds.has(p.id) ? 'writer' : p.role,
            ...(p.emailAddress ? { emailAddress: p.emailAddress } : {}),
            ...(p.domain ? { domain: p.domain } : {}),
            who,
          });
        } else {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          result.failed.push({ who, reason: body.error?.message ?? `HTTP ${res.status}` });
        }
      }
      return result;
    },

    async restoreAccess(folderId, removed): Promise<UnlockResult> {
      const result: UnlockResult = { restored: [], failed: [] };
      for (const p of removed) {
        const personal = p.type === 'user' || p.type === 'group';
        const url = new URL(`${DRIVE_API}/${folderId}/permissions`);
        url.searchParams.set('supportsAllDrives', 'true');
        // Never let Google email anyone about getting access back.
        if (personal) url.searchParams.set('sendNotificationEmail', 'false');
        const res = await fetch(url, {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: p.type,
            role: p.role,
            ...(p.emailAddress ? { emailAddress: p.emailAddress } : {}),
            ...(p.domain ? { domain: p.domain } : {}),
          }),
        });
        if (res.ok) {
          result.restored.push(p.who);
        } else {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          result.failed.push({ who: p.who, reason: body.error?.message ?? `HTTP ${res.status}` });
        }
      }
      return result;
    },

    async revokeAccess(boardId: string, keep: string[]): Promise<DeshareResult> {
      const folder = await recordedFolder(boardId);
      const keepSet = new Set(keep.map((e) => e.trim().toLowerCase()).filter(Boolean));
      const base = `${DRIVE_API}/${folder.id}/permissions`;

      const listUrl = new URL(base);
      listUrl.searchParams.set('fields', 'permissions(id,type,role,emailAddress,domain)');
      listUrl.searchParams.set('supportsAllDrives', 'true');
      const listRes = await fetch(listUrl, { headers: auth });
      if (!listRes.ok) {
        throw new ConflictError(
          `The portal could not read who has access to “${folder.name}” (${listRes.status}). Give the portal’s service account Editor access on the QPSB root folder, then try again.`,
        );
      }
      const { permissions = [] } = (await listRes.json()) as {
        permissions?: { id: string; type: string; role: string; emailAddress?: string; domain?: string }[];
      };

      const result: DeshareResult = { folderName: folder.name, removed: [], failed: [] };

      for (const p of permissions) {
        if (p.role === 'owner') continue; // The owner cannot be removed, and keeps the folder.
        const email = p.emailAddress?.toLowerCase();
        if (email && keepSet.has(email)) continue;

        const who =
          p.type === 'anyone'
            ? 'anyone with the link'
            : p.type === 'domain'
              ? `everyone at ${p.domain ?? 'the domain'}`
              : (email ?? p.id);

        const res = await fetch(`${base}/${p.id}?supportsAllDrives=true`, {
          method: 'DELETE',
          headers: auth,
        });
        if (res.ok || res.status === 404) {
          result.removed.push(who);
        } else {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          result.failed.push({ who, reason: body.error?.message ?? `HTTP ${res.status}` });
        }
      }

      return result;
    },
  };
}

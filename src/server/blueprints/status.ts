/**
 * The File Checker's Blueprint column — the old portal's getBlueprintStatusMap
 * (legacy/apps-script/Code.gs), ported as it was:
 *
 *   1. List the Blueprint folder (BLUEPRINT_FOLDER_ID).
 *   2. For each course, take the spreadsheet whose name STARTS WITH the course
 *      code (ignoring case) — its OWN code only, never a Common CC code (that
 *      once showed an elective "Completed" from another elective's file); when
 *      several match, the most recently edited.
 *   3. Read the named range "qpsbCompletion" on its "Blueprint" sheet.
 *   4. "Complete" → completed; anything else → not completed; no file, sheet
 *      or range → not found; Google refusing → error.
 *
 * Read with the portal's service account, which needs Viewer access to the
 * Blueprint folder. Runs as its own request (GET /api/checks/blueprint) so it
 * has its own allowance of outside requests on the Workers Free plan.
 */
import type { BlueprintStatus } from '@shared/types';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
/** Courses read at once. */
const PARALLEL = 4;

export interface BlueprintFile {
  id: string;
  name: string;
  modifiedTime: string;
}

/** The newest spreadsheet whose name starts with the course's own code (ignoring case). */
export function blueprintFileFor(files: BlueprintFile[], code: string): BlueprintFile | null {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  const matches = files
    .filter((f) => f.name.trim().toLowerCase().startsWith(c))
    .sort((a, b) => Date.parse(b.modifiedTime) - Date.parse(a.modifiedTime));
  return matches[0] ?? null;
}

/** A course's result, with the file it was read from (shown as a link). */
export interface BlueprintResult {
  status: BlueprintStatus;
  file: { id: string; name: string } | null;
}

/** "Complete" exactly (spaces trimmed), as the old portal compared it. */
export function statusFromValue(value: string): BlueprintStatus {
  return value.trim() === 'Complete' ? 'completed' : 'not_completed';
}

async function listFolder(folderId: string, token: string): Promise<BlueprintFile[]> {
  const files: BlueprintFile[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(DRIVE_API);
    url.searchParams.set('q', `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false and mimeType = '${SPREADSHEET_MIME}'`);
    url.searchParams.set('fields', 'files(id,name,modifiedTime),nextPageToken');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      throw new Error(
        `The portal cannot open the Blueprint folder (${res.status}). Share it with the portal's service account as Viewer.`,
      );
    }
    const page = (await res.json()) as { files?: BlueprintFile[]; nextPageToken?: string };
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

/** The value of "qpsbCompletion" — workbook-wide name first, then the Blueprint sheet's own. */
async function readCompletion(spreadsheetId: string, token: string): Promise<BlueprintStatus> {
  for (const range of ['qpsbCompletion', 'Blueprint!qpsbCompletion']) {
    const res = await fetch(`${SHEETS_API}/${spreadsheetId}/values/${encodeURIComponent(range)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const body = (await res.json()) as { values?: string[][] };
      return statusFromValue(String(body.values?.[0]?.[0] ?? ''));
    }
    if (res.status !== 400) return 'error'; // 400 = no such range: try the next form
  }
  return 'not_found';
}

/** Blueprint result per course code. */
export async function blueprintStatuses(
  folderId: string,
  token: string,
  codes: string[],
): Promise<Record<string, BlueprintResult>> {
  const files = await listFolder(folderId, token);
  const out: Record<string, BlueprintResult> = {};
  let next = 0;
  async function lane() {
    while (next < codes.length) {
      const code = codes[next++]!;
      const file = blueprintFileFor(files, code);
      out[code] = file
        ? { status: await readCompletion(file.id, token).catch(() => 'error' as const), file: { id: file.id, name: file.name } }
        : { status: 'not_found', file: null };
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, codes.length) }, lane));
  return out;
}

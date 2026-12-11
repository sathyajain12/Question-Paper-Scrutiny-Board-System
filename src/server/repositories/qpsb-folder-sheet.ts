/**
 * An automatic copy of every board's progress into the workbook's
 * `QPSB_Folder` tab, in the layout the Apps Script portal used — so reports
 * and anything else that read that tab keep working.
 *
 * The tab is shared: the office's folder-creation step writes each board's
 * Folder Name / ID / URL / Date Created there. So this MERGES, never wipes:
 *   - folder columns (C–F) already on a board's rows are always kept; the
 *     portal only fills them when they are blank;
 *   - a board the portal has progress for (anything past Not Submitted) gets
 *     its rows refreshed — one per nominated member, as before;
 *   - a board the portal has no progress for keeps its existing rows exactly;
 *   - existing row order is kept, new boards are added at the end;
 *   - rows with no Department (leftovers of a hand-cleared tab) are dropped.
 * Needs the service account to be an Editor on the workbook.
 *
 * Layout (one row per nominated member, board fields repeated):
 *   A Department   B Degree   C Folder Name   D Folder ID   E Folder URL
 *   F Date Created G Faculty Name  H Faculty Email  I Selected By
 *   J Submission Time  K Status  L Action By  M Action Time
 *   N Rejection Reason O Available Dates  P Selected Date
 *   Q Date Confirmed Time
 */
import type { BoardDetail } from '@shared/types';

export const QPSB_FOLDER_TAB = 'QPSB_Folder';
const COLUMNS = 17; // A..Q

export interface BoardFolder {
  id: string;
  name: string;
  createdTime?: string;
}

/** "2026-09-29 14:05:09" in India time — how the sheet shows timestamps. */
export function istTimestamp(iso: string | null | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms + 330 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

/** Status words the old tab used. A board not yet submitted is not the portal's to write. */
const STATUS_TEXT: Partial<Record<BoardDetail['status'], string>> = {
  Submitted: 'Submitted',
  Approved: 'Approved',
  Rejected: 'Rejected',
  Locked: 'Locked',
};

/** Keeps text that starts like a formula as plain text when written "as typed". */
const asText = (value: string) => (/^[=+-@]/.test(value) ? `'${value}` : value);

const pad = (row: string[]) =>
  Array.from({ length: COLUMNS }, (_, i) => (row[i] ?? '').toString());

/**
 * The tab's new contents (below the header), merged from what is there now
 * and the portal's boards.
 */
export function mergeQpsbFolderRows(
  existing: string[][],
  boards: BoardDetail[],
  driveFolders: Map<string, BoardFolder>,
  /** When the schedule was confirmed, per boardId — from the audit trail. */
  confirmedAt: Map<string, string> = new Map(),
): string[][] {
  const dept = (r: string[]) => (r[0] ?? '').trim();
  // A row with no Department is no board's row — typically what is left when
  // someone clears the tab's first columns by hand. Dropped (and blanked by
  // padToClear), so leftovers never push the real boards further down.
  const current = existing.map(pad).filter((r) => dept(r) !== '');

  // Folder columns already recorded, per department — never overwritten.
  const recordedFolder = new Map<string, string[]>();
  for (const r of current) {
    if (r.slice(2, 6).some((c) => c.trim()) && !recordedFolder.has(dept(r))) {
      recordedFolder.set(dept(r), r.slice(2, 6));
    }
  }

  // Rows the portal writes, per department.
  const portalRows = new Map<string, string[][]>();
  for (const board of boards) {
    const status = STATUS_TEXT[board.status];
    if (!status) continue;

    const drive = driveFolders.get(board.department);
    const folderCols =
      recordedFolder.get(board.department) ??
      (drive
        ? [drive.name, drive.id, `https://drive.google.com/drive/folders/${drive.id}`, istTimestamp(drive.createdTime)]
        : ['', '', '', '']);

    const offered = board.availableDates.map((d) => d.date).join(';');
    const selected = board.availableDates
      .filter((d) => d.isSelected)
      .map((d) => `${d.date} | ${board.sessionTime ?? ''}`.trim())
      .join(';');

    const people = board.members.length > 0 ? board.members : [{ name: '', email: '' }];
    portalRows.set(
      board.department,
      people.map((person) => [
        // (Values are written as if typed; asText stops a reason or a name
        // that happens to start with "=" from becoming a formula.)
        board.department,
        board.degreeShort,
        ...folderCols,
        asText(person.name),
        person.email,
        board.submittedBy ?? '',
        istTimestamp(board.submittedAt),
        status,
        board.actionBy ?? '',
        istTimestamp(board.actionAt),
        asText(board.rejectionReason ?? ''),
        offered,
        selected,
        selected ? istTimestamp(confirmedAt.get(board.boardId)) : '',
      ]),
    );
  }

  // Walk the existing tab in order: replace a portal board's block where it
  // first appears, keep everything else untouched.
  const out: string[][] = [];
  const written = new Set<string>();
  for (const r of current) {
    const d = dept(r);
    const mine = portalRows.get(d);
    if (!mine) {
      out.push(r);
      continue;
    }
    if (!written.has(d)) {
      out.push(...mine);
      written.add(d);
    }
  }
  // Boards the tab did not have yet go at the end, alphabetically.
  for (const d of [...portalRows.keys()].sort()) {
    if (!written.has(d)) out.push(...portalRows.get(d)!);
  }
  return out;
}

/** A board folder made or found by "Create board folders" (folder-access/board-folders.ts). */
export interface CreatedBoardFolder {
  department: string;
  degreeShort: string;
  id: string;
  name: string;
  createdTime: string | null;
}

/** Column D holds an id; a pasted folder link counts as its id. */
const folderIdOf = (cell: string) => cell.trim().replace(/^.*\/folders\/([\w-]+).*$/, '$1');

/**
 * Records board folders in the tab, as the Apps Script did — but never over
 * anything already there:
 *   - a board's rows with blank folder columns (C–F) get them filled;
 *   - a board with no row at all gets one (Department, Degree, folder columns);
 *   - folder columns already filled are kept. If they name a different
 *     folder, the board is listed in `differing` for the admin to look at.
 * Everything else in the tab is kept as it is.
 */
export function withBoardFolderRows(
  existing: string[][],
  folders: CreatedBoardFolder[],
): { rows: string[][]; added: number; filled: number; differing: string[] } {
  const dept = (r: string[]) => (r[0] ?? '').trim();
  const rows = existing.map(pad).filter((r) => dept(r) !== '');
  const byDept = new Map(folders.map((f) => [f.department, f]));
  const columns = (f: CreatedBoardFolder) => [
    f.name,
    f.id,
    `https://drive.google.com/drive/folders/${f.id}`,
    istTimestamp(f.createdTime),
  ];

  const seen = new Set<string>();
  const filled = new Set<string>();
  const differing = new Set<string>();
  for (const r of rows) {
    const f = byDept.get(dept(r));
    if (!f) continue;
    seen.add(f.department);
    if (r.slice(2, 6).every((c) => !c.trim())) {
      r.splice(2, 4, ...columns(f));
      filled.add(f.department);
    } else if (folderIdOf(r[3] ?? '') !== f.id) {
      differing.add(f.department);
    }
  }

  const missing = folders.filter((f) => !seen.has(f.department)).sort((a, b) => a.department.localeCompare(b.department));
  for (const f of missing) rows.push(pad([f.department, f.degreeShort, ...columns(f)]));

  return { rows, added: missing.length, filled: filled.size, differing: [...differing].sort() };
}

/**
 * Rows to write over A2:Q so the tab ends up holding exactly `rows`: the new
 * rows, then blank rows covering whatever was there before, so nothing stale
 * is left below them.
 */
export function padToClear(rows: string[][], previousRowCount: number): string[][] {
  const blanks = Math.max(0, previousRowCount - rows.length);
  return [...rows, ...Array.from({ length: blanks }, () => Array<string>(COLUMNS).fill(''))];
}

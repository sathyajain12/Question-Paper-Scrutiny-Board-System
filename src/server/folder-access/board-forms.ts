/**
 * Filling in a board's Form 124 (QP Scrutiny Report) and Form 126 (Scrutiny
 * Board Covering Letter) — the second half of "Create board folders"
 * (board-folders.ts), replacing what the Folder_generator Apps Script did.
 *
 * The forms are Google Docs (the Word templates are converted as they are
 * copied) and are edited through the Google Docs API, as the office account.
 * Only placeholders still in the document are touched, so the same fill runs
 * on a fresh copy and on a form the Apps Script half-filled, and running it
 * twice changes nothing:
 *
 *   Form 124  <Programme_name>  <date>  <chairperson>  <Member_1> … <Member_11>
 *             member rows nobody fills are removed (blanked if Docs refuses);
 *             on the "UG / PG / PRO / Pre-PhD / SWAYAM" line every degree but
 *             the board's own is struck through.
 *   Form 126  <Programme_name>  <date>  <Month_Year>  and the course table:
 *             one <course_code> / <course_title> row per course — rows left
 *             over are removed, rows short are added.
 *
 * The programme comes from the workbook's HoD_Mapping tab, column
 * "Programe_name" (hodProgrammes) — not from Sheet1. The date is the board's
 * first scheduled day; the exam period is the session's.
 */
import type { BoardDetail } from '@shared/types';
import { withoutChairperson } from '../notifications/board-notifications';
import { normaliseKey, type SheetRows } from '../google/sheets-client';

// ── What goes into the forms ─────────────────────────────────────────

export interface FormFields {
  /** From HoD_Mapping's "Programe_name". Blank: <Programme_name> is left as is, and said. */
  programme: string;
  degreeShort: string;
  /** "21 December 2026" — the board's first scheduled day. Blank: left as is. */
  date: string;
  examPeriod: string;
  chairperson: string | null;
  members: string[];
  courses: { code: string; title: string }[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12-21" → "21 December 2026". */
export function longDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** The workbook tab the forms' programme names come from. */
export const HOD_MAPPING_TAB = 'HoD_Mapping';

/** Headings accepted for the programme column — "Programe_name" as the tab spells it. */
const PROGRAMME_HEADINGS = ['programename', 'programmename', 'programname'];

/**
 * Board (QPSB code) → programme name, from the HoD_Mapping tab. Columns are
 * found by heading: the programme column is "Programe_name" (or spelt
 * "Programme_name"), the board column the one whose heading mentions QPSB.
 * A board listed more than once keeps its first programme.
 */
export function hodProgrammes(rows: SheetRows): Map<string, string> {
  const out = new Map<string, string>();
  const header = (rows[0] ?? []).map((h) => normaliseKey(String(h ?? '')));
  const programmeCol = header.findIndex((h) => PROGRAMME_HEADINGS.includes(h));
  const boardCol = header.findIndex((h) => h.includes('qpsb'));
  if (programmeCol < 0 || boardCol < 0) return out;
  for (const row of rows.slice(1)) {
    const board = String(row[boardCol] ?? '').trim();
    const programme = String(row[programmeCol] ?? '').trim();
    if (board && programme && !out.has(board)) out.set(board, programme);
  }
  return out;
}

/** Why the tab gave nothing, for the admin — or null when it has both columns. */
export function hodMappingProblem(rows: SheetRows): string | null {
  const header = (rows[0] ?? []).map((h) => normaliseKey(String(h ?? '')));
  if (header.length === 0) return `The workbook's ${HOD_MAPPING_TAB} tab is empty.`;
  if (!header.some((h) => PROGRAMME_HEADINGS.includes(h))) return `The ${HOD_MAPPING_TAB} tab has no "Programe_name" column.`;
  if (!header.some((h) => h.includes('qpsb'))) return `The ${HOD_MAPPING_TAB} tab has no QPSB column naming each board.`;
  return null;
}

export function formFields(board: BoardDetail, examPeriod: string, programme: string | undefined): FormFields {
  const chair = board.chairperson;
  const first = board.availableDates.filter((d) => d.isSelected).map((d) => d.date).sort()[0];
  return {
    programme: programme?.trim() ?? '',
    degreeShort: board.degreeShort,
    date: longDate(first),
    examPeriod,
    chairperson: chair?.name?.trim() || null,
    members: withoutChairperson(board.members, chair ? [chair] : [])
      .map((m) => m.name.trim())
      .filter(Boolean),
    courses: board.courses.map((c) => ({
      code: [c.courseCode, ...(c.commonCodes ?? [])].join(' / '),
      title: c.courseTitle,
    })),
  };
}

// ── The Google Docs document, as much of it as is needed ─────────────

export interface DocTextRun {
  startIndex: number;
  endIndex: number;
  textRun?: { content: string };
}
export interface DocParagraph {
  elements: DocTextRun[];
}
export interface DocCell {
  startIndex: number;
  endIndex: number;
  content: DocElement[];
}
export interface DocRow {
  startIndex: number;
  tableCells: DocCell[];
}
export interface DocElement {
  startIndex?: number;
  endIndex?: number;
  paragraph?: DocParagraph;
  table?: { tableRows: DocRow[] };
}
export interface Doc {
  body: { content: DocElement[] };
}

/** One Docs API request (documents.batchUpdate). */
export type DocRequest = Record<string, unknown>;

export interface DocsApi {
  getDoc(id: string): Promise<Doc>;
  updateDoc(id: string, requests: DocRequest[]): Promise<void>;
}

/** A stretch of text and where it starts in the document. */
interface Span {
  text: string;
  /** Document index of each character. */
  at: (offset: number) => number;
}

function paragraphSpan(p: DocParagraph): Span {
  const runs = p.elements.filter((e) => e.textRun);
  const text = runs.map((r) => r.textRun!.content).join('');
  return {
    text,
    at(offset) {
      let left = offset;
      for (const r of runs) {
        const len = r.textRun!.content.length;
        if (left < len) return r.startIndex + left;
        left -= len;
      }
      return runs.length ? runs[runs.length - 1]!.endIndex : 0;
    },
  };
}

/** Every paragraph in the body, tables included, in document order. */
function paragraphs(content: DocElement[]): DocParagraph[] {
  return content.flatMap((el) => {
    if (el.paragraph) return [el.paragraph];
    if (el.table) return el.table.tableRows.flatMap((r) => r.tableCells.flatMap((c) => paragraphs(c.content)));
    return [];
  });
}

const cellText = (cell: DocCell) => paragraphs(cell.content).map((p) => paragraphSpan(p).text).join('');
const rowText = (row: DocRow) => row.tableCells.map(cellText).join('\n');

interface TableRef {
  /** Where the table starts — how the Docs API names it. */
  start: number;
  rows: DocRow[];
}

function tables(content: DocElement[]): TableRef[] {
  return content.flatMap((el) => {
    if (!el.table) return [];
    const nested = el.table.tableRows.flatMap((r) => r.tableCells.flatMap((c) => tables(c.content)));
    return [{ start: el.startIndex ?? 0, rows: el.table.tableRows }, ...nested];
  });
}

// ── Planning the edits ───────────────────────────────────────────────

/** An edit, and the document position it acts at — applied from the end backwards, so no position moves. */
interface Edit {
  at: number;
  requests: DocRequest[];
}

const replaceAll = (placeholder: string, value: string): DocRequest => ({
  replaceAllText: { containsText: { text: placeholder, matchCase: false }, replaceText: value },
});

/** Step 1: the simple placeholders, wherever they are. */
export function simpleReplacements(kind: 'report' | 'covering', f: FormFields): DocRequest[] {
  const out: DocRequest[] = [];
  if (f.programme) out.push(replaceAll('<Programme_name>', f.programme));
  if (f.date) out.push(replaceAll('<date>', f.date));
  if (f.examPeriod) out.push(replaceAll('<Month_Year>', f.examPeriod));
  out.push(replaceAll('<degree>', f.degreeShort));
  if (kind === 'report') {
    // "<chairperson>(Chairperson)" in the template — keep a space before the bracket.
    if (f.chairperson) out.push(replaceAll('<chairperson>', `${f.chairperson} `));
    // "<Member_1>" is not part of "<Member_10>": the ">" sees to that.
    f.members.forEach((name, i) => out.push(replaceAll(`<Member_${i + 1}>`, name)));
  }
  return out;
}

const MEMBER = /<Member_\d+>/i;
/** Member rows in the Form 124 template: <Member_1> … <Member_11>. */
const MEMBER_ROWS = 11;

const SERIAL = /^\s*\d+\.?\s*$/;

/** The column of the row's serial-number cell ("3."), or -1. */
const serialColumn = (row: DocRow) => row.tableCells.findIndex((c) => SERIAL.test(cellText(c)));

export interface RowRef {
  table: TableRef;
  rowIndex: number;
  /** Which cell names the row for deleteTableRow — never one merged over several rows. */
  columnIndex: number;
}

/**
 * The signature table's member rows nobody fills: those still holding a
 * member placeholder, and numbered rows after the chairperson's whose name
 * is blank (what an earlier fill left when it could only blank them). The
 * numbered rows end at the first row without a number — the template's
 * spacer before OFFICE NOTE — and nothing after it is touched. Other tables
 * (the "Reasons for changes" one has blank numbered rows too) are left alone.
 */
export function unusedMemberRows(doc: Doc): RowRef[] {
  const out: RowRef[] = [];
  for (const table of tables(doc.body.content)) {
    const chairRow = table.rows.findIndex((r) => /\(Chairperson\)|<chairperson>/i.test(rowText(r)));
    if (chairRow < 0) continue;
    for (let i = chairRow + 1; i < table.rows.length; i++) {
      const row = table.rows[i]!;
      const serial = serialColumn(row);
      const placeholder = MEMBER.test(rowText(row));
      if (serial < 0 && !placeholder) break;
      const blank = row.tableCells.every((c, k) => k === serial || !cellText(c).trim());
      if (placeholder || blank) {
        const columnIndex = serial >= 0 ? serial : row.tableCells.findIndex((c) => MEMBER.test(cellText(c)));
        out.push({ table, rowIndex: i, columnIndex });
      }
    }
  }
  return out;
}

/**
 * Deletes one row. Named by a cell of that row alone: the Docs API deletes
 * every row a merged cell spans, and Form 124's first column ("V.") is one
 * cell merged down most of the signature table.
 */
const deleteRow = ({ table, rowIndex, columnIndex }: RowRef): DocRequest => ({
  deleteTableRow: {
    tableCellLocation: { tableStartLocation: { index: table.start }, rowIndex, columnIndex: Math.max(0, columnIndex) },
  },
});

/**
 * The degree line, "UG / PG / PRO / Pre-PhD / SWAYAM": every degree but the
 * board's own struck through, the board's own not. SWAYAM is optional, as in
 * older templates.
 */
export function degreeStrikethrough(doc: Doc, degree: string): Edit[] {
  const tokens = [
    { label: 'UG', re: 'UG' },
    { label: 'PG', re: 'PG' },
    { label: 'PRO', re: 'PRO' },
    { label: 'Pre-PhD', re: 'Pre-?Ph\\.?D' },
    { label: 'SWAYAM', re: 'SWAYAM' },
  ];
  const sep = '[\\s\\u00A0]*/[\\s\\u00A0]*';
  const line = new RegExp(`${tokens.slice(0, 4).map((t) => t.re).join(sep)}(?:${sep}SWAYAM)?`, 'g');
  const edits: Edit[] = [];
  for (const p of paragraphs(doc.body.content)) {
    const span = paragraphSpan(p);
    for (const hit of span.text.matchAll(line)) {
      let cursor = hit.index!;
      const end = hit.index! + hit[0].length;
      for (const t of tokens) {
        const m = new RegExp(t.re).exec(span.text.slice(cursor, end));
        if (!m) continue;
        const from = cursor + m.index;
        const start = span.at(from);
        edits.push({
          at: start,
          requests: [
            {
              updateTextStyle: {
                range: { startIndex: start, endIndex: span.at(from + m[0].length - 1) + 1 },
                textStyle: { strikethrough: t.label !== degree },
                fields: 'strikethrough',
              },
            },
          ],
        });
        cursor = from + m[0].length;
      }
    }
  }
  return edits;
}

/** Replace one placeholder inside a cell, by position. */
function replaceInCell(cell: DocCell, placeholder: string, value: string): Edit | null {
  for (const p of paragraphs(cell.content)) {
    const span = paragraphSpan(p);
    const i = span.text.toLowerCase().indexOf(placeholder.toLowerCase());
    if (i < 0) continue;
    const start = span.at(i);
    const end = span.at(i + placeholder.length - 1) + 1;
    const requests: DocRequest[] = [{ deleteContentRange: { range: { startIndex: start, endIndex: end } } }];
    if (value) requests.push({ insertText: { location: { index: start }, text: value } });
    return { at: start, requests };
  }
  return null;
}

const COURSE = /<course_(code|title)>/i;

/** The course table, and its placeholder rows in order. */
export function courseRows(doc: Doc): { table: TableRef; rows: number[] } | null {
  for (const table of tables(doc.body.content)) {
    const rows = table.rows.flatMap((row, i) => (COURSE.test(rowText(row)) ? [i] : []));
    if (rows.length) return { table, rows };
  }
  return null;
}

/** Step 2 for Form 126: fill a placeholder row per course; remove the rows left over. */
export function courseEdits(doc: Doc, courses: FormFields['courses']): Edit[] {
  const found = courseRows(doc);
  if (!found) return [];
  const edits: Edit[] = [];
  found.rows.forEach((rowIndex, i) => {
    const row = found.table.rows[rowIndex]!;
    const course = courses[i];
    if (!course) {
      edits.push({ at: row.startIndex, requests: [deleteRow({ table: found.table, rowIndex, columnIndex: serialColumn(row) })] });
      return;
    }
    for (const cell of row.tableCells) {
      const code = replaceInCell(cell, '<course_code>', course.code);
      const title = replaceInCell(cell, '<course_title>', course.title);
      if (code) edits.push(code);
      if (title) edits.push(title);
    }
  });
  return edits;
}

/** Latest position first, so earlier positions stay valid while the batch runs. */
export function ordered(edits: Edit[]): DocRequest[] {
  return [...edits].sort((a, b) => b.at - a.at).flatMap((e) => e.requests);
}

/**
 * Step 3 for Form 126, when there are more courses than placeholder rows:
 * after the rows have been added below the last filled one, the text for the
 * new, empty rows — serial number, code and title.
 */
export function newCourseRowText(table: TableRef, firstNewRow: number, courses: FormFields['courses'], firstNumber: number): DocRequest[] {
  const edits: Edit[] = [];
  courses.forEach((course, i) => {
    const row = table.rows[firstNewRow + i];
    if (!row) return;
    const values = [`${firstNumber + i}.`, course.code, course.title];
    row.tableCells.slice(0, 3).forEach((cell, c) => {
      const p = paragraphs(cell.content)[0];
      const start = p?.elements[0]?.startIndex ?? cell.startIndex + 1;
      if (values[c]) edits.push({ at: start, requests: [{ insertText: { location: { index: start }, text: values[c] } }] });
    });
  });
  return ordered(edits);
}

// ── Running it ───────────────────────────────────────────────────────

export interface FillResult {
  /** Things the admin should know, e.g. "only 11 members fit". */
  warnings: string[];
}

/**
 * Fills one form. At most seven Docs calls. Placeholders that are no longer
 * in the document are simply not found, so this is safe to repeat.
 */
export async function fillForm(api: DocsApi, docId: string, kind: 'report' | 'covering', f: FormFields): Promise<FillResult> {
  const warnings: string[] = [];

  await api.updateDoc(docId, simpleReplacements(kind, f));
  const doc = await api.getDoc(docId);
  const docText = paragraphs(doc.body.content).map((p) => paragraphSpan(p).text).join('');
  if (!f.programme && /<Programme_name>/i.test(docText)) {
    warnings.push(`No programme for this board in the ${HOD_MAPPING_TAB} tab's "Programe_name" column, so ${kind === 'report' ? 'Form 124' : 'Form 126'} still shows <Programme_name> — add it there and run this again.`);
  }

  if (kind === 'report') {
    if (!f.chairperson && /<chairperson>/i.test(docText)) {
      warnings.push('The board has no chairperson set, so Form 124 still shows <chairperson>.');
    }
    if (f.members.length > MEMBER_ROWS) {
      warnings.push(`Form 124 has room for ${MEMBER_ROWS} members; the board has ${f.members.length} — add the rest by hand.`);
    }
    const unused = unusedMemberRows(doc);
    const strike = degreeStrikethrough(doc, f.degreeShort);
    const removeRows = unused.map((ref) => ({ at: ref.table.rows[ref.rowIndex]!.startIndex, requests: [deleteRow(ref)] }));
    try {
      await api.updateDoc(docId, ordered([...strike, ...removeRows]));
    } catch (error) {
      if (unused.length === 0) throw error;
      // Should Docs still refuse to remove the rows, blank the placeholders
      // rather than leave them — and say so, with Google's reason.
      await api.updateDoc(docId, [
        ...ordered(strike),
        ...Array.from({ length: MEMBER_ROWS }, (_, i) => replaceAll(`<Member_${i + 1}>`, '')),
      ]);
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`Form 124’s unused member rows could not be removed, so they were left blank (${reason}).`);
    }
    return { warnings };
  }

  const found = courseRows(doc);
  if (!found) return { warnings };
  const spare = f.courses.length - found.rows.length;
  const filled = Math.min(f.courses.length, found.rows.length);
  await api.updateDoc(docId, ordered(courseEdits(doc, f.courses)));

  if (spare > 0) {
    // More courses than rows: add rows below the last filled one, then write into them.
    const lastRow = found.rows[found.rows.length - 1]!;
    const tableStart = found.table.start;
    await api.updateDoc(
      docId,
      Array.from({ length: spare }, (_, k) => ({
        insertTableRow: {
          tableCellLocation: { tableStartLocation: { index: tableStart }, rowIndex: lastRow + k, columnIndex: 0 },
          insertBelow: true,
        },
      })),
    );
    const after = await api.getDoc(docId);
    const table = tables(after.body.content).find((t) => t.start === tableStart);
    if (table) await api.updateDoc(docId, newCourseRowText(table, lastRow + 1, f.courses.slice(filled), filled + 1));
  }
  return { warnings };
}

// ── The Docs API, as the office account ──────────────────────────────

const DOCS_API = 'https://docs.googleapis.com/v1/documents';

export class DocsCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function officeDocs(token: string): DocsApi {
  async function call<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) } });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new DocsCallError(body.error?.message ?? `Google Docs answered ${res.status}`, res.status);
    }
    return (await res.json().catch(() => ({}))) as T;
  }
  return {
    getDoc: (id) =>
      call<Doc>(
        `${DOCS_API}/${encodeURIComponent(id)}?fields=${encodeURIComponent('body(content)')}`,
      ),
    async updateDoc(id, requests) {
      if (requests.length === 0) return;
      await call(`${DOCS_API}/${encodeURIComponent(id)}:batchUpdate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
      });
    },
  };
}

/** The Docs API is switched off in the Google Cloud project — every form would fail the same way. */
export function docsApiOff(error: unknown): boolean {
  return error instanceof DocsCallError && error.status === 403 && /has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(error.message);
}

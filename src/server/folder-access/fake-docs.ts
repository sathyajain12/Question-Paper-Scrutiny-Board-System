/**
 * TESTS ONLY — an in-memory Google Doc that answers documents.get and
 * documents.batchUpdate the way the Docs API does, for board-forms tests.
 *
 * Indices follow the Docs rules closely enough to matter: the body starts at
 * 1, every paragraph ends in "\n", and a table, each row and each cell take
 * one index of their own before their content. Requests in a batch are
 * applied one after another against the document as it stands at that moment
 * — so a batch whose positions go stale part-way through edits the wrong
 * place here too — and a batch that fails changes nothing.
 */
import type { Doc, DocElement, DocRequest, DocsApi } from './board-forms';

export interface FakePara {
  text: string;
  strike: boolean[];
}
/** Cells merged down one column, rows `from`..`to` inclusive. */
export interface FakeMerge {
  col: number;
  from: number;
  to: number;
}
export type FakeBlock = { p: FakePara } | { table: FakePara[][]; merges?: FakeMerge[] };
type FakeTable = Extract<FakeBlock, { table: FakePara[][] }>;

export const para = (text: string): FakePara => ({ text, strike: Array<boolean>(text.length).fill(false) });

interface Located {
  para: FakePara;
  offset: number;
}

function render(blocks: FakeBlock[]): { doc: Doc; at: Map<number, Located>; tables: Map<number, FakeTable> } {
  const at = new Map<number, Located>();
  const tables = new Map<number, FakeTable>();
  let i = 1;
  const paragraph = (p: FakePara): DocElement => {
    const start = i;
    for (let k = 0; k <= p.text.length; k++) at.set(start + k, { para: p, offset: k });
    i += p.text.length + 1;
    return {
      startIndex: start,
      endIndex: i,
      paragraph: { elements: [{ startIndex: start, endIndex: i, textRun: { content: `${p.text}\n` } }] },
    };
  };
  const content: DocElement[] = blocks.map((b) => {
    if ('p' in b) return paragraph(b.p);
    const start = i;
    tables.set(start, b);
    i += 1;
    const tableRows = b.table.map((row) => {
      const rowStart = i;
      i += 1;
      const tableCells = row.map((cell) => {
        const cellStart = i;
        i += 1;
        const c = [paragraph(cell)];
        return { startIndex: cellStart, endIndex: i, content: c };
      });
      return { startIndex: rowStart, tableCells };
    });
    i += 1;
    return { startIndex: start, endIndex: i, table: { tableRows } };
  });
  return { doc: { body: { content } }, at, tables };
}

const clone = (blocks: FakeBlock[]): FakeBlock[] => structuredClone(blocks);

interface CellLocation {
  tableStartLocation: { index: number };
  rowIndex: number;
  columnIndex: number;
}
interface Range {
  startIndex: number;
  endIndex: number;
}
/** The requests the fill sends, as the Docs API spells them. */
interface KnownRequest {
  replaceAllText?: { containsText: { text: string }; replaceText: string };
  deleteContentRange?: { range: Range };
  insertText?: { location: { index: number }; text: string };
  updateTextStyle?: { range: Range; textStyle: { strikethrough?: boolean } };
  deleteTableRow?: { tableCellLocation: CellLocation };
  insertTableRow?: { tableCellLocation: CellLocation; insertBelow?: boolean };
}

function apply(blocks: FakeBlock[], req: DocRequest, opts: { refuseRowDelete: boolean }): void {
  const { at, tables } = render(blocks);
  const r = req as KnownRequest;
  const where = (index: number) => {
    const hit = at.get(index);
    if (!hit) throw new Error(`no text at index ${index}`);
    return hit;
  };
  const allParas = blocks.flatMap((b) => ('p' in b ? [b.p] : b.table.flat()));

  if (r.replaceAllText) {
    const needle = r.replaceAllText.containsText.text.toLowerCase();
    const value = r.replaceAllText.replaceText;
    for (const p of allParas) {
      for (let k = p.text.toLowerCase().indexOf(needle); k >= 0; k = p.text.toLowerCase().indexOf(needle, k + value.length)) {
        p.text = p.text.slice(0, k) + value + p.text.slice(k + needle.length);
        p.strike.splice(k, needle.length, ...Array<boolean>(value.length).fill(false));
      }
    }
  } else if (r.deleteContentRange) {
    const { startIndex, endIndex } = r.deleteContentRange.range;
    const { para: p, offset } = where(startIndex);
    if (where(endIndex - 1).para !== p) throw new Error('delete spans paragraphs');
    p.text = p.text.slice(0, offset) + p.text.slice(offset + endIndex - startIndex);
    p.strike.splice(offset, endIndex - startIndex);
  } else if (r.insertText) {
    const { para: p, offset } = where(r.insertText.location.index);
    const text = r.insertText.text;
    p.text = p.text.slice(0, offset) + text + p.text.slice(offset);
    p.strike.splice(offset, 0, ...Array<boolean>(text.length).fill(false));
  } else if (r.updateTextStyle) {
    const { startIndex, endIndex } = r.updateTextStyle.range;
    for (let k = startIndex; k < endIndex; k++) {
      const { para: p, offset } = where(k);
      p.strike[offset] = Boolean(r.updateTextStyle.textStyle.strikethrough);
    }
  } else if (r.deleteTableRow || r.insertTableRow) {
    const loc = (r.deleteTableRow ?? r.insertTableRow)!.tableCellLocation;
    const block = tables.get(loc.tableStartLocation.index);
    if (!block) throw new Error(`no table at ${loc.tableStartLocation.index}`);
    const table = block.table;
    if (!table[loc.rowIndex]) throw new Error(`no row ${loc.rowIndex}`);
    if (r.deleteTableRow) {
      if (opts.refuseRowDelete) throw new Error('Invalid requests[0].deleteTableRow: merged cells');
      // As the Docs API does: a cell merged over several rows takes them all.
      const merge = block.merges?.find((m) => m.col === loc.columnIndex && loc.rowIndex >= m.from && loc.rowIndex <= m.to);
      const from = merge?.from ?? loc.rowIndex;
      const to = merge?.to ?? loc.rowIndex;
      table.splice(from, to - from + 1);
      const gone = to - from + 1;
      block.merges = (block.merges ?? [])
        .filter((m) => m !== merge)
        .map((m) => (m.from > to ? { ...m, from: m.from - gone, to: m.to - gone } : m));
    } else {
      table.splice(loc.rowIndex + (r.insertTableRow!.insertBelow ? 1 : 0), 0, table[loc.rowIndex]!.map(() => para('')));
    }
  } else {
    throw new Error(`unsupported request ${Object.keys(r)[0]}`);
  }
}

/** A set of fake Google Docs by id. */
export function fakeDocs(seed: Record<string, FakeBlock[]> = {}, opts = { refuseRowDelete: false }) {
  const docs = new Map(Object.entries(seed).map(([id, b]) => [id, clone(b)]));
  const api: DocsApi & {
    docs: Map<string, FakeBlock[]>;
    calls: number;
    /** The document as plain text; struck-through characters wrapped in ~~. */
    text(id: string): string;
  } = {
    docs,
    calls: 0,
    async getDoc(id) {
      api.calls += 1;
      const blocks = docs.get(id);
      if (!blocks) throw new Error(`no document ${id}`);
      return render(blocks).doc;
    },
    async updateDoc(id, requests) {
      if (requests.length === 0) return;
      api.calls += 1;
      const blocks = docs.get(id);
      if (!blocks) throw new Error(`no document ${id}`);
      const working = clone(blocks);
      for (const req of requests) apply(working, req, opts);
      docs.set(id, working);
    },
    text(id) {
      const show = (p: FakePara) =>
        [...p.text].map((ch, k) => (p.strike[k] && !p.strike[k - 1] ? '~~' : '') + ch + (p.strike[k] && !p.strike[k + 1] ? '~~' : '')).join('');
      return docs
        .get(id)!
        .map((b) => ('p' in b ? show(b.p) : b.table.map((row) => `| ${row.map(show).join(' | ')} |`).join('\n')))
        .join('\n');
    },
  };
  return api;
}

/** The two templates' shape, cut down to what the fill touches. */
export function form124(): FakeBlock[] {
  return [
    { p: para(' Supplementary End Semester Examinations, December 2026 ') },
    { p: para('UG / PG / PRO / Pre-PhD/SWAYAM') },
    { p: para('Subject:  QPSB - <Programme_name>') },
    { p: para('Date:  <date>') },
    {
      table: [
        [para('V.'), para('S. No.'), para('Name(s)'), para('Signature(s)')],
        [para(''), para('1.'), para(' <chairperson>(Chairperson)'), para('')],
        ...Array.from({ length: 11 }, (_, i) => [para(''), para(`${i + 2}.`), para(`<Member_${i + 1}>`), para('')]),
        [para(''), para(''), para(''), para('')],
        [para('OFFICE NOTE'), para(''), para(''), para('')],
      ],
      // As in the real template: "V." is one cell down to <Member_8>'s row.
      merges: [{ col: 0, from: 0, to: 9 }],
    },
    {
      // "Reasons for changes": blank numbered rows the board fills — never removed.
      table: [
        [para('S. No.'), para('Course Code'), para('Reasons')],
        [para('1.'), para(''), para('')],
        [para('2.'), para(''), para('')],
      ],
    },
  ];
}

export function form126(rows = 15): FakeBlock[] {
  return [
    { p: para('<date>') },
    { p: para('The soft copies containing the following question papers in <Programme_name> pertaining to Supplementary End Semester Examinations to be held in <Month_Year> is received for the purpose of scrutiny:') },
    {
      table: [
        [para('S. No.'), para('Course Code'), para('Title of the Course')],
        ...Array.from({ length: rows }, (_, i) => [para(`${i + 1}.`), para('<course_code>'), para('<course_title>')]),
      ],
    },
    { p: para('Signature of the Chairman / Chairperson') },
  ];
}

/**
 * Blueprint Management — the grouping rules, ported unchanged from the Apps
 * Script page ("Blueprint management.gs", getBlueprints).
 *
 * Pure: takes Sheet1's rows (header row first, display values) and the ESE
 * Marks Url links, returns the table the page shows. No bindings, so the
 * tests can pin the rules down exactly.
 */

/** Columns the page shows, in order. */
export const BLUEPRINT_SHOW_COLS = [
  'Programme Short Name',
  'Course Code (CC)',
  'Course Title',
  'Course Type',
  'Semester',
  'Examiner Name',
  'ESE Max',
  'ESE Marks Url',
] as const;

export const BLUEPRINT_REQUIRED_COLS = [
  ...BLUEPRINT_SHOW_COLS,
  'QPSB',
  'Common CC',
  'Examiner Email',
  'Blueprint Edited',
  'Blueprint Certified',
] as const;

export type BlueprintField = 'edited' | 'certified';

export interface BlueprintGroup {
  /** Sheet row numbers (1-based) in this group; the first is the one written to. */
  rowNumbers: number[];
  /** The first course's code, linked to its ESE Marks Url (if it has one). */
  link: { text: string; url: string } | null;
  cells: Record<Exclude<(typeof BLUEPRINT_SHOW_COLS)[number], 'ESE Marks Url'>, string>;
  edited: string;
  certified: string;
}

/** Column index by header name; first occurrence wins, as in the original. */
export function headerIndex(header: string[]): Record<string, number> {
  const col: Record<string, number> = {};
  header.forEach((h, i) => {
    const name = String(h).trim();
    if (!(name in col)) col[name] = i;
  });
  return col;
}

export function missingColumns(col: Record<string, number>): string[] {
  return BLUEPRINT_REQUIRED_COLS.filter((c) => !(c in col));
}

const uniq = (values: unknown[]) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const s = String(v ?? '').trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
};

const normCode = (s: unknown) => String(s ?? '').trim().toUpperCase();
const splitCodes = (s: unknown) =>
  String(s ?? '')
    .split(/[,;\n]+/)
    .map(normCode)
    .filter(Boolean);

/** The QPSB names that have rows, sorted. */
export function qpsbList(values: string[][]): string[] {
  const col = headerIndex(values[0] ?? []);
  const q = col['QPSB'];
  if (q === undefined) return [];
  return uniq(values.slice(1).map((r) => r[q])).sort((a, b) => a.localeCompare(b));
}

/**
 * The page's rows for one QPSB.
 *
 * @param values  Sheet1 display values, header row first.
 * @param links   ESE Marks Url hyperlink per sheet row number, when the cell
 *                holds a link (plain-text URLs are linked as themselves).
 */
export function blueprintGroups(
  values: string[][],
  links: Map<number, string>,
  qpsb: string,
): BlueprintGroup[] {
  const col = headerIndex(values[0] ?? []);
  const at = (r: string[], name: string) => r[col[name]!] ?? '';

  const rows = values
    .slice(1)
    .map((r, i) => ({ r, rowNumber: i + 2 }))
    .filter((o) => String(at(o.r, 'QPSB')).trim() === qpsb.trim());

  // Union-find over course codes, only for rows that have a Common CC entry.
  const parent: Record<string, string> = {};
  const find = (x: string): string => {
    if (parent[x] === undefined) parent[x] = x;
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  for (const o of rows) {
    const common = splitCodes(at(o.r, 'Common CC'));
    if (common.length) {
      const own = normCode(at(o.r, 'Course Code (CC)'));
      find(own);
      common.forEach((x) => union(own, x));
    }
  }

  // Combine only if linked by Common CC AND the Examiner Email is the same;
  // groups keep the order their first row appears in.
  const groups: (typeof rows)[] = [];
  const index = new Map<string, number>();
  for (const o of rows) {
    const hasCommon = splitCodes(at(o.r, 'Common CC')).length > 0;
    const email = String(at(o.r, 'Examiner Email')).trim().toLowerCase();
    const key = hasCommon ? `g:${find(normCode(at(o.r, 'Course Code (CC)')))}|${email}` : `r:${o.rowNumber}`;
    if (!index.has(key)) {
      index.set(key, groups.length);
      groups.push([]);
    }
    groups[index.get(key)!]!.push(o);
  }

  return groups.map((g) => {
    const join = (name: string) => uniq(g.map((o) => at(o.r, name))).join(', ');
    const first = g[0]!;
    const code = String(at(first.r, 'Course Code (CC)')).trim();
    const urlText = String(at(first.r, 'ESE Marks Url')).trim();
    const url = links.get(first.rowNumber) || (/^https?:\/\//i.test(urlText) ? urlText : '');

    return {
      rowNumbers: g.map((o) => o.rowNumber),
      link: url ? { text: code || urlText, url } : null,
      cells: {
        'Programme Short Name': join('Programme Short Name'),
        'Course Code (CC)': join('Course Code (CC)'),
        'Course Title': join('Course Title'),
        'Course Type': join('Course Type'),
        Semester: join('Semester'),
        'Examiner Name': join('Examiner Name'),
        'ESE Max': join('ESE Max'),
      },
      edited: String(at(first.r, 'Blueprint Edited')).trim(),
      certified: String(at(first.r, 'Blueprint Certified')).trim(),
    };
  });
}

/** Allowed values, as in the original: Edited Yes/No, Certified Yes only. */
export function isAllowedValue(field: BlueprintField, value: string): boolean {
  return value === 'Yes' || (field === 'edited' && value === 'No');
}

/** 0-based column index → A1 letters (0 → A, 36 → AK). */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

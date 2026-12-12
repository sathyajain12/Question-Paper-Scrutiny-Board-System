/**
 * The course workbook, parsed into the portal's catalogue.
 *
 * READ-ONLY. Nothing in the portal writes to the workbook — the service
 * account is shared on it as a Viewer, so Google would refuse a write anyway.
 * It is the office's course master for one exam cycle (e.g.
 * "Course_Master-Nov 2026-ESE"), laid out for the old Apps Script portal
 * rather than the normalised §4 schema, so this module is the one place that
 * knows its shape:
 *
 *   Sheet1             one row per course. `QPSB` names the board (and so
 *                      the department); `Examiner Name`/`Examiner Email`
 *                      are the faculty a HoD nominates from.
 *   Faculty_Overrides  the old portal's exclusions/additions. Read once to
 *                      give the app's own override list a starting point;
 *                      the tab itself is left exactly as it is.
 *
 * Everything that changes during a cycle — board progress, overrides,
 * campuses — lives in the BoardStore Durable Object, not in the workbook.
 */
import type { Course, FacultyMember } from '@shared/types';
import { parseCommonCodes } from '@shared/domain/course';
import { normaliseKey, readTab, type SheetRows } from '../google/sheets-client';

export const WORKBOOK_TABS = {
  courses: 'Sheet1',
  facultyOverrides: 'Faculty_Overrides',
} as const;

/** A board as the workbook describes it — no workflow state. */
export interface CatalogBoard {
  boardId: string;
  degree: string;
  degreeShort: string;
  /** The QPSB code, e.g. DUG-QPSB-ECON. HoDs are granted these. */
  department: string;
  programme: string;
  /** Every programme the board's courses belong to, sorted — for the board's forms. */
  programmes: string[];
  courses: Course[];
}

export interface Catalog {
  boards: CatalogBoard[];
  /** QPSB code → examiners, campus not yet applied. */
  examiners: Record<string, FacultyMember[]>;
}

/** Stable URL-safe id: `DPRO-QPSB-MBA(BOARD-A)` → `dpro-qpsb-mba-board-a`. */
export function boardIdFor(qpsbCode: string): string {
  return qpsbCode
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The degree a QPSB code belongs to — the same prefixes the Apps Script
 * portal's getDegreeFromQPSB() used, PRO checked before PG.
 */
export function degreeFor(qpsbCode: string): { degree: string; degreeShort: string } {
  const q = qpsbCode.trim();
  if (q === 'Pre-PhD' || q.startsWith('Pre-PhD-')) return { degree: 'Pre-Ph.D.', degreeShort: 'Pre-PhD' };
  if (q.toUpperCase().includes('SWAYAM')) return { degree: 'SWAYAM', degreeShort: 'SWAYAM' };
  if (q.startsWith('DPRO-')) return { degree: 'Professional', degreeShort: 'PRO' };
  if (q.startsWith('DPG-')) return { degree: 'Postgraduate', degreeShort: 'PG' };
  if (q.startsWith('DUG-')) return { degree: 'Undergraduate', degreeShort: 'UG' };
  return { degree: 'Other', degreeShort: 'Other' };
}

/**
 * Whether a course needs a question paper — the old portal's filter: Theory
 * papers with a positive ESE maximum. Practicals and internally assessed
 * courses have nothing for the board to scrutinise.
 */
function needsQuestionPaper(row: Record<string, string>): boolean {
  const type = (row.coursetype ?? '').trim().toLowerCase();
  const eseMax = Number.parseFloat(row.esemax ?? '');
  return type === 'theory' && Number.isFinite(eseMax) && eseMax > 0;
}

/** At most three names, so a many-programme board still fits on one line. */
function programmeLabel(names: string[]): string {
  if (names.length <= 3) return names.join(' · ');
  return `${names.slice(0, 3).join(' · ')} +${names.length - 3} more`;
}

/**
 * Collapses courses that share one question paper into a single entry.
 *
 * `Common CC` links codes that are set as one paper — UECO-701 is common with
 * UMEC-701 and PECO-301. When two of those codes sit on the same board, the
 * HoD would otherwise see the same paper twice; instead they get one row,
 * "UECO-701 / UMEC-701 / PECO-301", keyed by the code that sorts first.
 * Links are followed transitively, and codes on other boards stay in the
 * label because the paper is still common with them.
 */
export function mergeCommonCourses(courses: Course[]): Course[] {
  const byCode = new Map(courses.map((c) => [c.courseCode, c]));
  const sorted = [...courses].sort((a, b) => a.courseCode.localeCompare(b.courseCode));
  const used = new Set<string>();
  const merged: Course[] = [];

  for (const start of sorted) {
    if (used.has(start.courseCode)) continue;

    // Everything reachable through Common CC links.
    const group: string[] = [];
    const queue = [start.courseCode];
    while (queue.length) {
      const code = queue.shift()!;
      if (group.includes(code)) continue;
      group.push(code);
      const course = byCode.get(code);
      for (const c of course?.commonCodes ?? []) if (!group.includes(c)) queue.push(c);
    }

    group.forEach((code) => byCode.has(code) && used.add(code));
    merged.push({
      ...start,
      // The board's own codes first, then codes that live on other boards.
      commonCodes: [
        ...group.filter((c) => c !== start.courseCode && byCode.has(c)),
        ...group.filter((c) => !byCode.has(c)),
      ],
    });
  }
  return merged;
}

/**
 * `qpsbColumn` is the Sheet1 column naming each course's board — "QPSB"
 * unless the exam session says otherwise (November's moved to QPSB_OLD).
 */
export function parseCatalog(sheet1: SheetRows, qpsbColumn = 'QPSB'): Catalog {
  const tab = readTab(sheet1);
  const boardKey = normaliseKey(qpsbColumn) || 'qpsb';

  const byCode = new Map<
    string,
    { programmes: Set<string>; courses: Map<string, Course> }
  >();
  const examiners = new Map<string, Map<string, FacultyMember>>();

  for (const row of tab.rows) {
    const code = (row[boardKey] ?? '').trim();
    if (!code) continue;

    // Examiners count whatever the course type: a setter for a practical is
    // still department faculty the HoD may want on the board.
    const email = (row.examineremail ?? '').trim().toLowerCase();
    if (email.includes('@')) {
      const people = examiners.get(code) ?? new Map<string, FacultyMember>();
      const name = (row.examinername ?? '').trim();
      const existing = people.get(email);
      if (!existing) {
        people.set(email, { email, name: name || email, campus: '', department: code });
      } else if (existing.name === email && name) {
        existing.name = name;
      }
      examiners.set(code, people);
    }

    if (!needsQuestionPaper(row)) continue;

    const board = byCode.get(code) ?? { programmes: new Set(), courses: new Map() };
    const programme = (row.programmeshortname ?? '').trim();
    if (programme) board.programmes.add(programme);

    const courseCode = (row.coursecodecc ?? '').trim();
    const common = parseCommonCodes(row.commoncc).filter((c) => c !== courseCode);
    // A course shared by two programmes appears once per programme; one row
    // on the board is enough, carrying every common code either row names.
    const existing = board.courses.get(courseCode);
    if (courseCode && !existing) {
      board.courses.set(courseCode, {
        courseCode,
        commonCodes: common,
        courseTitle: (row.coursetitle ?? '').trim(),
        semester: (row.semester ?? '').trim(),
        driveFolderId: '',
      });
    } else if (existing) {
      for (const c of common) {
        if (!existing.commonCodes?.includes(c)) existing.commonCodes = [...(existing.commonCodes ?? []), c];
      }
    }
    byCode.set(code, board);
  }

  const boards: CatalogBoard[] = [...byCode.entries()]
    .map(([code, b]) => ({
      boardId: boardIdFor(code),
      ...degreeFor(code),
      department: code,
      programme: programmeLabel([...b.programmes].sort((x, y) => x.localeCompare(y))) || code,
      programmes: [...b.programmes].sort((x, y) => x.localeCompare(y)),
      courses: mergeCommonCourses([...b.courses.values()]),
    }))
    .sort((a, b) => a.department.localeCompare(b.department));

  return {
    boards,
    examiners: Object.fromEntries(
      [...examiners.entries()].map(([code, people]) => [
        code,
        [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
      ]),
    ),
  };
}

/** A Faculty_Overrides row, as the old portal wrote it. */
export interface LegacyOverride {
  department: string;
  email: string;
  name: string;
  campus: string;
  action: 'exclude' | 'add';
}

export function parseLegacyOverrides(rows: SheetRows): LegacyOverride[] {
  const out: LegacyOverride[] = [];
  for (const row of readTab(rows).rows) {
    const action = (row.action ?? '').trim().toLowerCase();
    const email = (row.email ?? '').trim().toLowerCase();
    const department = (row.department ?? '').trim();
    if (!department || !email.includes('@')) continue;
    if (action !== 'exclude' && action !== 'add') continue;
    out.push({
      department,
      email,
      name: (row.name ?? '').trim() || email,
      campus: (row.campus ?? '').trim(),
      action,
    });
  }
  return out;
}

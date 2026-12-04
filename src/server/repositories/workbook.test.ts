/**
 * Parsing the course workbook. Headers are the real Sheet1 headers, so a
 * rename in the workbook shows up here before it shows up as an empty portal.
 */
import { describe, expect, it } from 'vitest';
import { normaliseCampus } from '@shared/constants/campus';
import { courseCodeLabel } from '@shared/domain/course';
import {
  boardIdFor,
  degreeFor,
  mergeCommonCourses,
  parseCatalog,
  parseLegacyOverrides,
} from './workbook';

const HEADER = [
  'Programme Short Name', 'Course Code (CC)', 'Course Title', 'Course Type', 'Semester',
  'Examiner Name', 'Examiner Email', 'ESE Max', 'QPSB',
];

function row(over: Partial<Record<string, string>>): string[] {
  const base: Record<string, string> = {
    'Programme Short Name': 'B.A. (Hons.) in Eco.',
    'Course Code (CC)': 'UECO-701',
    'Course Title': 'Monetary Theory and Policy',
    'Course Type': 'Theory',
    Semester: 'VII',
    'Examiner Name': 'Dr. A. Rao',
    'Examiner Email': 'arao@sssihl.edu.in',
    'ESE Max': '100',
    QPSB: 'DUG-QPSB-ECON',
    ...over,
  };
  return HEADER.map((h) => base[h] ?? '');
}

describe('boardIdFor', () => {
  it('makes a stable URL-safe id from a QPSB code', () => {
    expect(boardIdFor('DUG-QPSB-ECON')).toBe('dug-qpsb-econ');
    expect(boardIdFor('DPRO-QPSB-MBA(BOARD-A)')).toBe('dpro-qpsb-mba-board-a');
    expect(boardIdFor('DUG-QPSB-MATH&CS')).toBe('dug-qpsb-math-and-cs');
    expect(boardIdFor('DPRO-QPSB-MATH & CS')).toBe('dpro-qpsb-math-and-cs');
  });
});

describe('degreeFor', () => {
  it('reads the degree from the prefix, PRO before PG', () => {
    expect(degreeFor('DUG-QPSB-ECON').degreeShort).toBe('UG');
    expect(degreeFor('DPG-QPSB-BIO').degreeShort).toBe('PG');
    expect(degreeFor('DPRO-QPSB-BED').degreeShort).toBe('PRO');
    expect(degreeFor('Pre-PhD-ELL').degreeShort).toBe('Pre-PhD');
    expect(degreeFor('SWAYAM').degreeShort).toBe('SWAYAM');
  });
});

describe('parseCatalog', () => {
  it('builds one board per QPSB code with its theory courses', () => {
    const cat = parseCatalog([
      HEADER,
      row({}),
      row({ 'Course Code (CC)': 'UECO-702', 'Course Title': 'Econometrics' }),
      row({ 'Course Code (CC)': 'UPHY-101', QPSB: 'DUG-QPSB-PHY', 'Programme Short Name': 'B.Sc. Physics' }),
    ]);
    expect(cat.boards.map((b) => b.department)).toEqual(['DUG-QPSB-ECON', 'DUG-QPSB-PHY']);
    const econ = cat.boards[0]!;
    expect(econ.boardId).toBe('dug-qpsb-econ');
    expect(econ.courses.map((c) => c.courseCode)).toEqual(['UECO-701', 'UECO-702']);
    expect(econ.programme).toBe('B.A. (Hons.) in Eco.');
  });

  it('leaves out courses the board has nothing to scrutinise', () => {
    const cat = parseCatalog([
      HEADER,
      row({ 'Course Code (CC)': 'P1', 'Course Type': 'Practical' }),
      row({ 'Course Code (CC)': 'P2', 'ESE Max': '0' }),
      row({ 'Course Code (CC)': 'P3', 'ESE Max': '' }),
      row({ 'Course Code (CC)': 'OK' }),
    ]);
    expect(cat.boards[0]?.courses.map((c) => c.courseCode)).toEqual(['OK']);
  });

  it('lists a course shared by two programmes once', () => {
    const cat = parseCatalog([HEADER, row({}), row({ 'Programme Short Name': 'B.A. (Hons.) with Research in Eco.' })]);
    expect(cat.boards[0]?.courses).toHaveLength(1);
    expect(cat.boards[0]?.programme).toContain(' · ');
  });

  it('collects each department’s examiners once, lower-cased', () => {
    const cat = parseCatalog([
      HEADER,
      row({}),
      row({ 'Course Code (CC)': 'UECO-702', 'Examiner Email': 'ARao@SSSIHL.edu.in' }),
      // A practical's examiner is still department faculty.
      row({ 'Course Code (CC)': 'UECO-LAB', 'Course Type': 'Practical', 'Examiner Name': 'Dr. B. Iyer', 'Examiner Email': 'biyer@sssihl.edu.in' }),
      row({ 'Course Code (CC)': 'UECO-703', 'Examiner Email': 'not-an-email' }),
    ]);
    expect(cat.examiners['DUG-QPSB-ECON']?.map((f) => f.email)).toEqual([
      'arao@sssihl.edu.in',
      'biyer@sssihl.edu.in',
    ]);
    expect(cat.examiners['DUG-QPSB-ECON']?.[0]?.campus).toBe('');
  });

  it('skips rows with no QPSB code and survives an empty sheet', () => {
    expect(parseCatalog([HEADER, row({ QPSB: '' })]).boards).toEqual([]);
    expect(parseCatalog([]).boards).toEqual([]);
  });
});

describe('Common CC', () => {
  const withCommon = [...HEADER, 'Common CC'];
  const r = (code: string, common: string, qpsb = 'DUG-QPSB-ECON') => [...row({ 'Course Code (CC)': code, QPSB: qpsb }), common];

  it('shows codes that share a paper on one line, joined with " / "', () => {
    const cat = parseCatalog([
      withCommon,
      r('UECO-701', 'UMEC-701, PECO-301'),
      r('UMEC-701', 'UECO-701, PECO-301'),
      r('UECO-702', ''),
    ]);
    const courses = cat.boards[0]!.courses;
    expect(courses.map(courseCodeLabel)).toEqual(['UECO-701 / UMEC-701 / PECO-301', 'UECO-702']);
  });

  it('keeps a code from another board in the label without merging boards', () => {
    const cat = parseCatalog([
      withCommon,
      r('UBBA-103', 'UCOM-101', 'DUG-QPSB-BBA'),
      r('UCOM-101', 'UBBA-103', 'DUG-QPSB-COMM-NQT'),
    ]);
    expect(cat.boards.map((b) => b.courses.map(courseCodeLabel))).toEqual([
      ['UBBA-103 / UCOM-101'],
      ['UCOM-101 / UBBA-103'],
    ]);
  });

  it('follows links transitively and never repeats a code', () => {
    const merged = mergeCommonCourses([
      { courseCode: 'A', commonCodes: ['B'], courseTitle: '', semester: '', driveFolderId: '' },
      { courseCode: 'B', commonCodes: ['C', 'X'], courseTitle: '', semester: '', driveFolderId: '' },
      { courseCode: 'C', commonCodes: ['A'], courseTitle: '', semester: '', driveFolderId: '' },
    ]);
    expect(merged.map(courseCodeLabel)).toEqual(['A / B / C / X']);
  });
});

describe('parseLegacyOverrides', () => {
  it('reads the old portal’s upper-case actions', () => {
    const rows = parseLegacyOverrides([
      ['Department', 'Email', 'Name', 'Campus', 'Action'],
      ['DUG-QPSB-COMM-QT', 'X@sssihl.edu.in', 'Dr X', 'Anantapur', 'EXCLUDE'],
      ['DUG-QPSB-COMM-QT', 'y@sssihl.edu.in', 'Dr Y', 'Brindavan', 'ADD'],
      ['DUG-QPSB-COMM-QT', 'z@sssihl.edu.in', 'Dr Z', '', 'MAYBE'],
    ]);
    expect(rows.map((r) => [r.email, r.action])).toEqual([
      ['x@sssihl.edu.in', 'exclude'],
      ['y@sssihl.edu.in', 'add'],
    ]);
  });
});

describe('normaliseCampus', () => {
  it('accepts full names and short codes, rejects anything else', () => {
    expect(normaliseCampus(' prasanthi nilayam ')).toBe('Prasanthi Nilayam');
    expect(normaliseCampus('PSN')).toBe('Prasanthi Nilayam');
    expect(normaliseCampus('atp')).toBe('Anantapur');
    expect(normaliseCampus('Brindavan')).toBe('Brindavan');
    expect(normaliseCampus('NDG')).toBe('Nandigiri');
    expect(normaliseCampus('Hyderabad')).toBeNull();
    expect(normaliseCampus('')).toBeNull();
  });
});

describe('parseCatalog — board column chosen per session', () => {
  // November's workbook after the cycle: QPSB says COE_Files everywhere and
  // the real board names moved to QPSB_OLD.
  const header = [...HEADER, 'QPSB_OLD'];
  const moved = (code: string, courseCode: string) => [
    ...row({ QPSB: 'COE_Files', 'Course Code (CC)': courseCode }),
    code,
  ];
  const sheet = [header, moved('DUG-QPSB-ECON', 'UECO-701'), moved('DUG-QPSB-ELL', 'UELL-101')];

  it('reads QPSB by default', () => {
    expect(parseCatalog(sheet).boards.map((b) => b.department)).toEqual(['COE_Files']);
  });

  it('reads the named column instead, whatever its spacing or case', () => {
    expect(parseCatalog(sheet, 'QPSB_OLD').boards.map((b) => b.department)).toEqual([
      'DUG-QPSB-ECON',
      'DUG-QPSB-ELL',
    ]);
    expect(parseCatalog(sheet, 'qpsb old').boards).toHaveLength(2);
  });
});

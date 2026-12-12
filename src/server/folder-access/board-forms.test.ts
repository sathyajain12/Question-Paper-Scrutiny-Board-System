/**
 * Filling Forms 124 and 126, against an in-memory Google Doc (fake-docs.ts)
 * that applies each batch request by request, as the Docs API does.
 */
import { describe, expect, it } from 'vitest';
import type { BoardDetail } from '@shared/types';
import { fillForm, formFields, hodMappingProblem, hodProgrammes, longDate, type FormFields } from './board-forms';
import { fakeDocs, form124, form126, para } from './fake-docs';

const FIELDS: FormFields = {
  programme: 'B.Com. (Hons) / B.Com. (Hons) - Finance',
  degreeShort: 'UG',
  date: '21 December 2026',
  examPeriod: 'December 2026',
  chairperson: 'Dr. K. Ramesh Kumar',
  members: ['Dr. A. Rao', 'Prof. S. Iyer', 'Dr. M. Nair'],
  courses: [
    { code: 'UCOM-101', title: 'Financial Accounting' },
    { code: 'UCOM-102 / UECO-102', title: 'Business Economics' },
  ],
};

describe('Form 124', () => {
  it('fills the heading, the chairperson and members, removes the empty member rows and strikes the other degrees', async () => {
    const docs = fakeDocs({ d: form124() });
    const { warnings } = await fillForm(docs, 'd', 'report', FIELDS);
    expect(warnings).toEqual([]);
    expect(docs.text('d')).toBe(
      [
        ' Supplementary End Semester Examinations, December 2026 ',
        'UG / ~~PG~~ / ~~PRO~~ / ~~Pre-PhD~~/~~SWAYAM~~',
        'Subject:  QPSB - B.Com. (Hons) / B.Com. (Hons) - Finance',
        'Date:  21 December 2026',
        '| V. | S. No. | Name(s) | Signature(s) |',
        '|  | 1. |  Dr. K. Ramesh Kumar (Chairperson) |  |',
        '|  | 2. | Dr. A. Rao |  |',
        '|  | 3. | Prof. S. Iyer |  |',
        '|  | 4. | Dr. M. Nair |  |',
        '|  |  |  |  |',
        '| OFFICE NOTE |  |  |  |',
        // The "Reasons for changes" table's blank numbered rows are the board's to fill: kept.
        '| S. No. | Course Code | Reasons |',
        '| 1. |  |  |',
        '| 2. |  |  |',
      ].join('\n'),
    );
  });

  it('removes the blank member rows an earlier fill left, and nothing else', async () => {
    const docs = fakeDocs({ d: form124() });
    // What the first live run left: names in, the unused rows blanked.
    await docs.updateDoc('d', [
      { replaceAllText: { containsText: { text: '<chairperson>', matchCase: false }, replaceText: 'Dr. K. Ramesh Kumar ' } },
      { replaceAllText: { containsText: { text: '<Member_1>', matchCase: false }, replaceText: 'Dr. A. Rao' } },
      ...Array.from({ length: 10 }, (_, i) => ({
        replaceAllText: { containsText: { text: `<Member_${i + 2}>`, matchCase: false }, replaceText: '' },
      })),
    ]);
    const { warnings } = await fillForm(docs, 'd', 'report', { ...FIELDS, members: ['Dr. A. Rao'] });
    expect(warnings).toEqual([]);
    const rows = docs.text('d').split('\n').filter((l) => l.startsWith('|'));
    expect(rows.slice(0, 5)).toEqual([
      '| V. | S. No. | Name(s) | Signature(s) |',
      '|  | 1. |  Dr. K. Ramesh Kumar (Chairperson) |  |',
      '|  | 2. | Dr. A. Rao |  |',
      '|  |  |  |  |',
      '| OFFICE NOTE |  |  |  |',
    ]);
    expect(rows).toContain('| 2. |  |  |');
  });

  it('strikes the right ones for a Pre-PhD board', async () => {
    const docs = fakeDocs({ d: form124() });
    await fillForm(docs, 'd', 'report', { ...FIELDS, degreeShort: 'Pre-PhD' });
    expect(docs.text('d')).toContain('~~UG~~ / ~~PG~~ / ~~PRO~~ / Pre-PhD/~~SWAYAM~~');
  });

  it('fills only what the Apps Script left: the members', async () => {
    // As the script left it: everything filled but the member rows.
    const half = form124();
    const docs = fakeDocs({ d: half });
    await docs.updateDoc('d', [
      { replaceAllText: { containsText: { text: '<Programme_name>', matchCase: false }, replaceText: 'B.Com. (Hons)' } },
      { replaceAllText: { containsText: { text: '<date>', matchCase: false }, replaceText: '01 December 2026' } },
      { replaceAllText: { containsText: { text: '<chairperson>', matchCase: false }, replaceText: 'Dr. Old Name' } },
    ]);
    await fillForm(docs, 'd', 'report', FIELDS);
    const text = docs.text('d');
    expect(text).toContain('QPSB - B.Com. (Hons)\n');
    expect(text).toContain('Date:  01 December 2026');
    expect(text).toContain('Dr. Old Name(Chairperson)');
    expect(text).toContain('| 4. | Dr. M. Nair |');
    expect(text).not.toMatch(/<Member_/);
  });

  it('changes nothing the second time', async () => {
    const docs = fakeDocs({ d: form124() });
    await fillForm(docs, 'd', 'report', FIELDS);
    const once = docs.text('d');
    await fillForm(docs, 'd', 'report', FIELDS);
    expect(docs.text('d')).toBe(once);
  });

  it('blanks the empty member rows, and says why, if Docs still will not remove them', async () => {
    const docs = fakeDocs({ d: form124() }, { refuseRowDelete: true });
    const { warnings } = await fillForm(docs, 'd', 'report', FIELDS);
    expect(warnings[0]).toMatch(/^Form 124’s unused member rows could not be removed, so they were left blank \(Invalid requests/);
    const text = docs.text('d');
    expect(text).toContain('| 4. | Dr. M. Nair |');
    expect(text).toContain('|  | 5. |  |  |');
    expect(text).not.toMatch(/<Member_/);
    expect(text).toContain('UG / ~~PG~~');
  });

  it('says so when the chairperson is missing or there are too many members', async () => {
    const docs = fakeDocs({ d: form124() });
    const many = Array.from({ length: 12 }, (_, i) => `Member ${i + 1}`);
    const { warnings } = await fillForm(docs, 'd', 'report', { ...FIELDS, chairperson: null, members: many });
    expect(warnings).toEqual([
      'The board has no chairperson set, so Form 124 still shows <chairperson>.',
      'Form 124 has room for 11 members; the board has 12 — add the rest by hand.',
    ]);
    expect(docs.text('d')).toContain('| 12. | Member 11 |');
  });
});

describe('Form 126', () => {
  it('fills a row per course and removes the rest', async () => {
    const docs = fakeDocs({ d: form126() });
    await fillForm(docs, 'd', 'covering', FIELDS);
    expect(docs.text('d')).toBe(
      [
        '21 December 2026',
        'The soft copies containing the following question papers in B.Com. (Hons) / B.Com. (Hons) - Finance pertaining to Supplementary End Semester Examinations to be held in December 2026 is received for the purpose of scrutiny:',
        '| S. No. | Course Code | Title of the Course |',
        '| 1. | UCOM-101 | Financial Accounting |',
        '| 2. | UCOM-102 / UECO-102 | Business Economics |',
        'Signature of the Chairman / Chairperson',
      ].join('\n'),
    );
  });

  it('adds numbered rows when there are more courses than the template has', async () => {
    const docs = fakeDocs({ d: form126(2) });
    const courses = Array.from({ length: 5 }, (_, i) => ({ code: `UCOM-10${i + 1}`, title: `Course ${i + 1}` }));
    await fillForm(docs, 'd', 'covering', { ...FIELDS, courses });
    expect(docs.text('d').split('\n').filter((l) => l.startsWith('| ') && !l.includes('S. No.'))).toEqual([
      '| 1. | UCOM-101 | Course 1 |',
      '| 2. | UCOM-102 | Course 2 |',
      '| 3. | UCOM-103 | Course 3 |',
      '| 4. | UCOM-104 | Course 4 |',
      '| 5. | UCOM-105 | Course 5 |',
    ]);
  });

  it('leaves an already-filled letter alone', async () => {
    const docs = fakeDocs({ d: form126() });
    await fillForm(docs, 'd', 'covering', FIELDS);
    const once = docs.text('d');
    const calls = docs.calls;
    await fillForm(docs, 'd', 'covering', { ...FIELDS, courses: [{ code: 'X', title: 'Y' }] });
    expect(docs.text('d')).toBe(once);
    expect(docs.calls - calls).toBe(2); // the placeholder pass and one look — nothing else
  });

  it('keeps text around a placeholder in the same cell', async () => {
    const docs = fakeDocs({
      d: [{ table: [[para('S. No.'), para('Code')], [para('1.'), para('Code: <course_code> (theory)')]] }],
    });
    await fillForm(docs, 'd', 'covering', { ...FIELDS, courses: [{ code: 'UCOM-101', title: 'T' }] });
    expect(docs.text('d')).toContain('| 1. | Code: UCOM-101 (theory) |');
  });
});

describe('formFields', () => {
  const board = {
    programme: 'B.Com. (Hons) · B.Com. (Hons) - Finance',
    degreeShort: 'UG',
    availableDates: [
      { date: '2026-12-22', isSelected: true },
      { date: '2026-12-21', isSelected: true },
      { date: '2026-12-20', isSelected: false },
    ],
    chairperson: { name: 'Dr. K. Ramesh Kumar', email: 'hod@sssihl.edu.in' },
    members: [
      { name: 'Prof. K Ramesh Kumar', email: 'hod@sssihl.edu.in' },
      { name: 'Dr. A. Rao', email: 'arao@sssihl.edu.in' },
    ],
    courses: [{ courseCode: 'UCOM-102', commonCodes: ['UECO-102'], courseTitle: 'Business Economics', semester: 'I', driveFolderId: '' }],
  } as unknown as BoardDetail;

  it('takes the HoD_Mapping programme, the first chosen date and the members without the chairperson', () => {
    expect(formFields(board, 'December 2026', ' Bachelor of Commerce (Honours) ')).toEqual({
      programme: 'Bachelor of Commerce (Honours)',
      degreeShort: 'UG',
      date: '21 December 2026',
      examPeriod: 'December 2026',
      chairperson: 'Dr. K. Ramesh Kumar',
      members: ['Dr. A. Rao'],
      courses: [{ code: 'UCOM-102 / UECO-102', title: 'Business Economics' }],
    });
  });

  it('never falls back to Sheet1’s programme when HoD_Mapping has none', () => {
    expect(formFields(board, '', undefined).programme).toBe('');
  });

  it('writes dates as the forms always have', () => {
    expect(longDate('2026-12-01')).toBe('1 December 2026');
    expect(longDate(null)).toBe('');
  });
});

describe('hodProgrammes', () => {
  it('reads "Programe_name" against each board’s QPSB code, by heading', () => {
    const rows = [
      ['Email', 'Name', 'QPSB', 'Programe_name '],
      ['hod.com@sssihl.edu.in', 'Dr. A', 'DUG-QPSB-COMM', 'Bachelor of Commerce (Honours)'],
      ['other@sssihl.edu.in', 'Dr. B', 'DUG-QPSB-COMM', 'Something else'],
      ['hod.eco@sssihl.edu.in', 'Dr. C', ' DUG-QPSB-ECON ', ' B.A. (Hons) Economics '],
      ['hod.x@sssihl.edu.in', 'Dr. D', 'DPG-QPSB-X', ''],
    ];
    expect([...hodProgrammes(rows)]).toEqual([
      ['DUG-QPSB-COMM', 'Bachelor of Commerce (Honours)'],
      ['DUG-QPSB-ECON', 'B.A. (Hons) Economics'],
    ]);
    expect(hodMappingProblem(rows)).toBeNull();
  });

  it('accepts the column spelt "Programme Name" and the board column under another QPSB heading', () => {
    const rows = [['QPSB Name', 'Programme Name'], ['DUG-QPSB-COMM', 'B.Com.']];
    expect(hodProgrammes(rows).get('DUG-QPSB-COMM')).toBe('B.Com.');
  });

  it('says what is wrong with the tab', () => {
    expect(hodMappingProblem([])).toMatch(/empty/);
    expect(hodMappingProblem([['QPSB', 'Programme']])).toMatch(/no "Programe_name" column/);
    expect(hodMappingProblem([['Board', 'Programe_name']])).toMatch(/no QPSB column/);
    expect(hodProgrammes([['Board', 'Programe_name'], ['X', 'Y']]).size).toBe(0);
  });
});

describe('a board with no programme in HoD_Mapping', () => {
  it('leaves <Programme_name> and says where to add it', async () => {
    const docs = fakeDocs({ a: form124(), b: form126() });
    const r124 = await fillForm(docs, 'a', 'report', { ...FIELDS, programme: '' });
    const r126 = await fillForm(docs, 'b', 'covering', { ...FIELDS, programme: '' });
    expect(docs.text('a')).toContain('QPSB - <Programme_name>');
    expect(r124.warnings[0]).toMatch(/^No programme for this board in the HoD_Mapping tab’s|^No programme for this board in the HoD_Mapping tab's/);
    expect(r126.warnings[0]).toMatch(/Form 126 still shows <Programme_name>/);
  });
});

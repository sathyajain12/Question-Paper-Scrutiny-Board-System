/**
 * Blueprint Management's grouping — must match the Apps Script page exactly.
 * Pure; nothing is read from or written to the sheet.
 */
import { describe, expect, it } from 'vitest';
import { blueprintGroups, columnLetter, isAllowedValue, missingColumns, headerIndex, qpsbList } from './groups';

const HEADER = [
  'Programme Short Name', 'Course Code (CC)', 'Course Title', 'Course Type', 'Semester',
  'Examiner Name', 'Examiner Email', 'ESE Max', 'ESE Marks Url', 'QPSB', 'Common CC',
  'Blueprint Edited', 'Blueprint Certified',
];

function row(o: Partial<Record<string, string>>): string[] {
  const base: Record<string, string> = {
    'Programme Short Name': 'B.A. Eco', 'Course Code (CC)': 'UECO-701', 'Course Title': 'Monetary Theory',
    'Course Type': 'Theory', Semester: 'VII', 'Examiner Name': 'Dr. A', 'Examiner Email': 'a@sssihl.edu.in',
    'ESE Max': '100', 'ESE Marks Url': 'Marks', QPSB: 'DUG-QPSB-ECON', 'Common CC': '',
    'Blueprint Edited': '', 'Blueprint Certified': '', ...o,
  };
  return HEADER.map((h) => base[h] ?? '');
}

describe('blueprintGroups', () => {
  it('combines Common CC codes with the same examiner into one row', () => {
    const values = [
      HEADER,
      row({ 'Course Code (CC)': 'UECO-701', 'Common CC': 'UMEC-701, PECO-301', 'Programme Short Name': 'B.A. Eco' }),
      row({ 'Course Code (CC)': 'UMEC-701', 'Common CC': 'UECO-701', 'Programme Short Name': 'B.S. Eco' }),
      row({ 'Course Code (CC)': 'UECO-702' }),
    ];
    const groups = blueprintGroups(values, new Map(), 'DUG-QPSB-ECON');
    expect(groups).toHaveLength(2);
    expect(groups[0]!.rowNumbers).toEqual([2, 3]);
    expect(groups[0]!.cells['Course Code (CC)']).toBe('UECO-701, UMEC-701');
    expect(groups[0]!.cells['Programme Short Name']).toBe('B.A. Eco, B.S. Eco');
  });

  it('keeps Common CC codes apart when the examiners differ', () => {
    const values = [
      HEADER,
      row({ 'Course Code (CC)': 'UECO-701', 'Common CC': 'UMEC-701' }),
      row({ 'Course Code (CC)': 'UMEC-701', 'Common CC': 'UECO-701', 'Examiner Email': 'b@sssihl.edu.in' }),
    ];
    expect(blueprintGroups(values, new Map(), 'DUG-QPSB-ECON')).toHaveLength(2);
  });

  it('only shows the chosen board', () => {
    const values = [HEADER, row({}), row({ QPSB: 'DUG-QPSB-PHY', 'Course Code (CC)': 'UPHY-101' })];
    expect(blueprintGroups(values, new Map(), 'DUG-QPSB-PHY').map((g) => g.cells['Course Code (CC)'])).toEqual(['UPHY-101']);
  });

  it('links the first course code to its ESE Marks Url', () => {
    const values = [HEADER, row({}), row({ 'Course Code (CC)': 'UECO-702', 'ESE Marks Url': 'https://x.test/plain' })];
    const groups = blueprintGroups(values, new Map([[2, 'https://docs.google.com/x']]), 'DUG-QPSB-ECON');
    expect(groups[0]!.link).toEqual({ text: 'UECO-701', url: 'https://docs.google.com/x' });
    expect(groups[1]!.link).toEqual({ text: 'UECO-702', url: 'https://x.test/plain' }); // plain-text URL
  });

  it('reads Edited / Certified from the group’s first row', () => {
    const values = [HEADER, row({ 'Blueprint Edited': 'Yes', 'Blueprint Certified': 'Yes' })];
    const [g] = blueprintGroups(values, new Map(), 'DUG-QPSB-ECON');
    expect([g!.edited, g!.certified]).toEqual(['Yes', 'Yes']);
  });
});

describe('helpers', () => {
  it('lists boards, sorted and unique', () => {
    expect(qpsbList([HEADER, row({ QPSB: 'B' }), row({ QPSB: 'A' }), row({ QPSB: 'B' })])).toEqual(['A', 'B']);
  });
  it('allows Edited Yes/No and Certified Yes only', () => {
    expect(isAllowedValue('edited', 'No')).toBe(true);
    expect(isAllowedValue('certified', 'No')).toBe(false);
    expect(isAllowedValue('certified', 'Yes')).toBe(true);
  });
  it('turns column indexes into A1 letters', () => {
    expect([columnLetter(0), columnLetter(10), columnLetter(36), columnLetter(37)]).toEqual(['A', 'K', 'AK', 'AL']);
  });
  it('reports missing columns', () => {
    expect(missingColumns(headerIndex(['QPSB']))).toContain('Blueprint Edited');
  });
});

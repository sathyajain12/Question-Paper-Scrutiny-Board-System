/**
 * The QPSB_Folder copy merges into a tab the office also writes to, so these
 * tests are mostly about what it must NOT touch. Nothing is written here.
 */
import { describe, expect, it } from 'vitest';
import type { BoardDetail } from '@shared/types';
import { FIXTURE_BOARDS } from './fixtures';
import { istTimestamp, mergeQpsbFolderRows, padToClear } from './qpsb-folder-sheet';

const folderRow = (dept: string, id: string, extra: string[] = []) =>
  [dept, 'PG', dept, id, `https://drive.google.com/drive/folders/${id}`, '9/28/2026 16:05:06', ...extra];

function board(dept: string, over: Partial<BoardDetail> = {}): BoardDetail {
  return {
    ...structuredClone(FIXTURE_BOARDS[0]!),
    boardId: dept.toLowerCase(),
    department: dept,
    degreeShort: 'PG',
    status: 'Submitted',
    submittedBy: 'hod@sssihl.edu.in',
    submittedAt: '2026-09-29T04:30:00Z',
    members: [
      { email: 'a@sssihl.edu.in', name: 'Dr. A', campus: '', department: dept },
      { email: 'b@sssihl.edu.in', name: 'Dr. B', campus: '', department: dept },
    ],
    availableDates: [],
    sessionTime: null,
    ...over,
  };
}

describe('mergeQpsbFolderRows', () => {
  it('keeps the office’s folder columns and refreshes the board’s rows', () => {
    const out = mergeQpsbFolderRows([folderRow('DPG-QPSB-CHEM', 'F1')], [board('DPG-QPSB-CHEM')], new Map());
    expect(out).toHaveLength(2); // one per member
    expect(out.every((r) => r[3] === 'F1' && r[5] === '9/28/2026 16:05:06')).toBe(true);
    expect(out.map((r) => r[6])).toEqual(['Dr. A', 'Dr. B']);
    expect(out[0]![10]).toBe('Submitted');
    expect(out[0]![9]).toBe('2026-09-29 10:00:00'); // IST
  });

  it('leaves boards the portal has no progress for exactly as they were', () => {
    const untouched = folderRow('DUG-QPSB-POL', 'F9', ['Someone', 's@x.in']);
    const out = mergeQpsbFolderRows(
      [untouched],
      [board('DUG-QPSB-POL', { status: 'NotSubmitted', members: [] })],
      new Map(),
    );
    expect(out).toEqual([[...untouched, ...Array(17 - untouched.length).fill('')]]);
  });

  it('drops leftovers with no Department, so boards start at the top', () => {
    // A tab cleared by hand in A–N only: the old dates in O–Q stay behind.
    const leftover = Array<string>(14).fill('').concat(['2026-09-29', '2026-09-29 | 9:30 AM', '2026-09-28 18:44:50']);
    const out = mergeQpsbFolderRows([leftover, leftover], [board('DUG-QPSB-BBA')], new Map());
    expect(out.map((r) => r[0])).toEqual(['DUG-QPSB-BBA', 'DUG-QPSB-BBA']);
    // …and the rows they occupied are written blank.
    expect(padToClear(out, 2)).toHaveLength(2);
  });

  it('keeps row order and adds new boards at the end', () => {
    const out = mergeQpsbFolderRows(
      [folderRow('DPG-QPSB-MDSC', 'M'), folderRow('DUG-QPSB-DPA', 'D')],
      [board('DPG-QPSB-MDSC'), board('DUG-QPSB-ADS')],
      new Map(),
    );
    expect(out.map((r) => r[0])).toEqual([
      'DPG-QPSB-MDSC', 'DPG-QPSB-MDSC', 'DUG-QPSB-DPA', 'DUG-QPSB-ADS', 'DUG-QPSB-ADS',
    ]);
  });

  it('fills folder columns from Drive only when the tab has none', () => {
    const out = mergeQpsbFolderRows([], [board('DUG-QPSB-ADS')], new Map([
      ['DUG-QPSB-ADS', { id: 'X', name: 'DUG-QPSB-ADS', createdTime: '2026-09-20T00:00:00Z' }],
    ]));
    expect(out[0]!.slice(2, 6)).toEqual(['DUG-QPSB-ADS', 'X', 'https://drive.google.com/drive/folders/X', '2026-09-20 05:30:00']);
  });

  it('writes the old portal’s date formats', () => {
    const out = mergeQpsbFolderRows([], [board('DPG-QPSB-MDSC', {
      status: 'Locked',
      sessionTime: '9:00 AM',
      availableDates: [{ date: '2026-09-29', isSelected: true }, { date: '2026-09-30', isSelected: false }],
    })], new Map(), new Map([['dpg-qpsb-mdsc', '2026-09-28T10:00:00Z']]));
    expect(out[0]![10]).toBe('Locked');
    expect(out[0]![14]).toBe('2026-09-29;2026-09-30');
    expect(out[0]![15]).toBe('2026-09-29 | 9:00 AM');
    expect(out[0]![16]).toBe('2026-09-28 15:30:00');
  });

  it('never lets a name or reason become a formula', () => {
    const out = mergeQpsbFolderRows([], [board('X', {
      status: 'Rejected',
      rejectionReason: '=IMPORTRANGE("x")',
      members: [{ email: 'a@x.in', name: '+Dr. A', campus: '', department: 'X' }],
    })], new Map());
    expect(out[0]![6]).toBe("'+Dr. A");
    expect(out[0]![13]).toBe(`'=IMPORTRANGE("x")`);
  });
});

describe('padToClear / istTimestamp', () => {
  it('blanks the rows below the new contents', () => {
    const padded = padToClear([['a']], 3);
    expect(padded).toHaveLength(3);
    expect(padded[2]!.every((c) => c === '')).toBe(true);
  });
  it('is empty for no timestamp', () => {
    expect(istTimestamp(null)).toBe('');
  });
});

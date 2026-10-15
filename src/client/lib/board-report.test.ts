/** Which table of the Word report a board lands in — pinned to fixed instants (IST). */
import { describe, expect, it } from 'vitest';
import type { BoardStatus, BoardSummary } from '@shared/types';
import { groupFor } from './board-report';

// Session 9 Oct 2026, 9:00 AM IST, 2 days → files due 11 Oct, 9:00 AM IST.
function board(overrides: Partial<BoardSummary> = {}): BoardSummary {
  return {
    boardId: 'dug-qpsb-econ',
    degree: 'Undergraduate',
    degreeShort: 'UG',
    department: 'DUG-QPSB-ECON',
    programme: 'B.A. Economics',
    status: 'Locked' as BoardStatus,
    courseCount: 6,
    submittedBy: 'hod@sssihl.edu.in',
    submittedAt: '2026-10-01T08:30:00Z',
    members: [],
    availableDates: [{ date: '2026-10-09', isSelected: true }],
    sessionTime: '9:00 AM',
    changesRequested: false,
    filesCompleteAt: null,
    closed: false,
    numberOfDays: 2,
    version: 1,
    ...overrides,
  };
}

describe('groupFor', () => {
  it('is upcoming before the session starts', () => {
    expect(groupFor(board(), new Date('2026-10-09T03:29:00Z'))).toBe('upcoming'); // 8:59 AM
  });
  it('is ongoing from the start until the files are due', () => {
    expect(groupFor(board(), new Date('2026-10-09T03:30:00Z'))).toBe('ongoing');
    expect(groupFor(board(), new Date('2026-10-11T03:29:00Z'))).toBe('ongoing');
  });
  it('is over once the files are due, or when the board is closed', () => {
    expect(groupFor(board(), new Date('2026-10-11T03:30:00Z'))).toBe('over');
    expect(groupFor(board({ closed: true }), new Date('2026-10-09T05:00:00Z'))).toBe('over');
  });
  it('leaves out boards with no confirmed date', () => {
    expect(groupFor(board({ status: 'Approved' }), new Date('2026-10-09T05:00:00Z'))).toBeNull();
    expect(groupFor(board({ availableDates: [] }), new Date('2026-10-09T05:00:00Z'))).toBeNull();
  });
});

/**
 * The automatic folder access changes real people's Drive access, so the
 * plan — whose access is removed or given back at a given minute — is pinned
 * here against fixed instants (IST). Pure; nothing touches Drive.
 */
import { describe, expect, it } from 'vitest';
import type { BoardStatus, BoardSummary } from '@shared/types';
import { accessPlan } from './schedule';

// Session 29 Sep 12:30 PM IST, 2 days → files due 1 Oct 12:30 PM IST (07:00 UTC).
function board(overrides: Partial<BoardSummary> = {}): BoardSummary {
  return {
    boardId: 'dpg-qpsb-econ',
    degree: 'Postgraduate',
    degreeShort: 'PG',
    department: 'DPG-QPSB-ECON',
    programme: 'M.A. Economics',
    status: 'Locked' as BoardStatus,
    courseCount: 6,
    submittedBy: 'hod@sssihl.edu.in',
    submittedAt: '2026-09-20T08:30:00Z',
    members: [],
    availableDates: [
      { date: '2026-09-29', isSelected: true },
      { date: '2026-09-30', isSelected: true },
    ],
    sessionTime: '12:30 PM',
    changesRequested: false,
    filesCompleteAt: null,
    closed: false,
    numberOfDays: 2,
    version: 7,
    ...overrides,
  };
}

const at = (iso: string) => new Date(iso);
const SIX_PM = at('2026-09-30T12:30:00Z'); // 30 Sep, 6:00 PM IST — before due
const AFTER_DUE = at('2026-10-01T07:00:00Z'); // 1 Oct, 12:30 PM IST — due
const NIGHT_AFTER_DUE = at('2026-10-01T15:00:00Z'); // 1 Oct, 8:30 PM IST

describe('accessPlan', () => {
  it('no longer makes folders view-only at night', () => {
    expect(accessPlan([board()], SIX_PM)).toEqual({ remove: [], releaseNightLock: [] });
  });

  it('gives edit back to any folder an old night lock left view-only — at any hour', () => {
    expect(accessPlan([board({ nightLocked: true })], SIX_PM).releaseNightLock).toEqual(['dpg-qpsb-econ']);
    expect(accessPlan([board({ nightLocked: true })], at('2026-09-30T06:00:00Z')).releaseNightLock).toEqual([
      'dpg-qpsb-econ',
    ]);
  });

  it('removes all access the moment the files are overdue', () => {
    expect(accessPlan([board()], at('2026-10-01T06:59:00Z')).remove).toEqual([]);
    expect(accessPlan([board()], AFTER_DUE).remove).toEqual(['dpg-qpsb-econ']);
  });

  it('does not remove again while it is still removed', () => {
    expect(accessPlan([board({ accessRemovedAt: '2026-10-01T07:00:00Z' })], AFTER_DUE).remove).toEqual([]);
  });

  it('gives an admin’s restore 24 hours, then removes access again if still not complete', () => {
    const restored = board({ accessRestoredAt: '2026-10-01T08:00:00Z' }); // 1:30 PM IST
    expect(accessPlan([restored], NIGHT_AFTER_DUE).remove).toEqual([]);
    expect(accessPlan([restored], at('2026-10-02T07:59:00Z')).remove).toEqual([]); // 23 h 59 m
    expect(accessPlan([restored], at('2026-10-02T08:00:00Z')).remove).toEqual(['dpg-qpsb-econ']); // 24 h
  });

  it('leaves a restored board alone once the HoD confirms the files', () => {
    const done = board({ accessRestoredAt: '2026-10-01T08:00:00Z', filesCompleteAt: '2026-10-01T20:00:00Z' });
    expect(accessPlan([done], at('2026-10-03T08:00:00Z')).remove).toEqual([]);
  });

  it('leaves boards that are not scheduled, closed, or whose files are complete', () => {
    expect(accessPlan([board({ status: 'Approved' })], AFTER_DUE).remove).toEqual([]);
    expect(accessPlan([board({ closed: true })], AFTER_DUE).remove).toEqual([]);
    expect(accessPlan([board({ filesCompleteAt: '2026-09-30T10:00:00Z' })], AFTER_DUE).remove).toEqual([]);
  });
});

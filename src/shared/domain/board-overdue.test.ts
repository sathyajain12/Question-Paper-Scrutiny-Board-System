/**
 * The overdue rule drives a red row in the admin portal and a reminder email
 * to the HoD, so a false positive is an accusation against a HoD who did
 * nothing wrong. These tests pin the boundary to the exact minute, in IST.
 */
import { describe, expect, it } from 'vitest';
import type { BoardStatus, BoardSummary } from '../types';
import {
  allowedDays,
  daysSinceSession,
  filesDueAt,
  filesDueDate,
  filesDueToday,
  filesOverdue,
  lastSessionDate,
  minutesOfDay,
  overdueLabel,
  sessionStartDate,
  todayInIndia,
} from './board-overdue';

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

/** An IST wall-clock time as an instant: "2026-10-01 12:30" → Date. */
const ist = (s: string) => new Date(`${s.replace(' ', 'T')}:00+05:30`);

describe('minutesOfDay', () => {
  it('reads the portal’s time slots', () => {
    expect(minutesOfDay('9:00 AM')).toBe(540);
    expect(minutesOfDay('12:30 PM')).toBe(750);
    expect(minutesOfDay('4:30 PM')).toBe(990);
    expect(minutesOfDay('12:00 AM')).toBe(0);
    expect(minutesOfDay(null)).toBe(0);
  });
});

describe('filesDueAt', () => {
  it('is the session start plus the allowed days, at the session time', () => {
    // 29 Sep 12:30 PM + 2 days → 1 Oct 12:30 PM.
    expect(filesDueAt(board())!.toISOString()).toBe(ist('2026-10-01 12:30').toISOString());
    expect(filesDueDate(board())).toBe('2026-10-01');
    expect(filesDueAt(board({ numberOfDays: 1 }))!.toISOString()).toBe(ist('2026-09-30 12:30').toISOString());
  });

  it('crosses a month end', () => {
    const b = board({ availableDates: [{ date: '2026-09-30', isSelected: true }], numberOfDays: 3, sessionTime: '4:30 PM' });
    expect(filesDueAt(b)!.toISOString()).toBe(ist('2026-10-03 16:30').toISOString());
  });

  it('falls back to the number of dates picked on older boards', () => {
    expect(allowedDays(board({ numberOfDays: null }))).toBe(2);
  });

  it('is null when nothing is confirmed', () => {
    expect(filesDueAt(board({ availableDates: [] }))).toBeNull();
    expect(sessionStartDate(board({ availableDates: [] }))).toBeNull();
    expect(lastSessionDate(board({ availableDates: [] }))).toBeNull();
  });
});

describe('filesOverdue — turns at the session time, not at midnight', () => {
  it('is not overdue at midnight on the due day', () => {
    expect(filesOverdue(board(), ist('2026-10-01 00:00'))).toBe(false);
    expect(filesOverdue(board(), ist('2026-10-01 12:29'))).toBe(false);
  });

  it('is overdue from the session time on the due day', () => {
    expect(filesOverdue(board(), ist('2026-10-01 12:30'))).toBe(true);
    expect(overdueLabel(board(), ist('2026-10-01 12:30'))).toBe('1 day overdue');
    expect(overdueLabel(board(), ist('2026-10-02 12:29'))).toBe('1 day overdue');
    expect(overdueLabel(board(), ist('2026-10-02 12:30'))).toBe('2 days overdue');
  });

  it('is "due today" in the morning of the due day, before the time', () => {
    expect(filesDueToday(board(), ist('2026-10-01 09:00'))).toBe(true);
    expect(filesDueToday(board(), ist('2026-10-01 13:00'))).toBe(false);
    expect(filesDueToday(board(), ist('2026-09-30 09:00'))).toBe(false);
  });

  it('stops once the HoD confirms the files', () => {
    const done = board({ filesCompleteAt: '2026-09-30T11:00:00Z' });
    expect(filesOverdue(done, ist('2026-10-05 09:00'))).toBe(false);
  });

  it('never flags a closed board, or one not yet scheduled', () => {
    expect(filesOverdue(board({ closed: true }), ist('2026-10-05 09:00'))).toBe(false);
    expect(filesOverdue(board({ status: 'Approved' }), ist('2026-10-05 09:00'))).toBe(false);
  });

  it('keeps counting while corrections are outstanding', () => {
    expect(filesOverdue(board({ changesRequested: true }), ist('2026-10-02 09:00'))).toBe(true);
  });

  it('counts from midnight when there is no session time', () => {
    expect(filesOverdue(board({ sessionTime: null }), ist('2026-10-01 00:00'))).toBe(true);
  });
});

describe('daysSinceSession / todayInIndia', () => {
  it('uses India’s date', () => {
    expect(todayInIndia(new Date('2026-09-29T20:00:00Z'))).toBe('2026-09-30');
    expect(daysSinceSession(board(), ist('2026-10-01 09:00'))).toBe(1);
  });
});

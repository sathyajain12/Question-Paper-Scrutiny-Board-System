/**
 * "Set board details" — the admin records a board agreed outside the portal.
 * Runs against the in-memory repository; nothing here sends email.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { confirmScheduleSchema, editMembersSchema, setBoardDetailsSchema } from '@shared/schemas/board';
import type { SessionUser } from '@shared/types';
import { createMockRepo, resetMockData } from './mock-sheets';
import { FIXTURE_BOARDS, FIXTURE_FACULTY } from './fixtures';

const admin: SessionUser = { email: 'coe@sssihl.edu.in', name: 'CoE', role: 'admin', departments: [] };
const board = FIXTURE_BOARDS.find((b) => b.status === 'NotSubmitted')!;
const faculty = FIXTURE_FACULTY.filter((f) => f.department === board.department);

describe('setMembers (Edit members)', () => {
  beforeEach(() => resetMockData());

  it('removes an approved member and changes nothing else', async () => {
    const approved = FIXTURE_BOARDS.find((b) => b.members.length >= 2 && !b.closed)!;
    const repo = createMockRepo();
    const keep = approved.members.slice(1).map((m) => m.email);
    const saved = await repo.setMembers(approved.boardId, admin, keep, approved.version);
    expect(saved.members.map((m) => m.email)).toEqual(keep);
    expect(saved.status).toBe(approved.status);
    expect(saved.availableDates).toEqual(approved.availableDates);
    expect(saved.sessionTime).toBe(approved.sessionTime);
    expect(saved.chairperson).toEqual(approved.chairperson);
  });

  it('refuses an empty board', () => {
    expect(editMembersSchema.safeParse({ version: 1, facultyEmails: [] }).success).toBe(false);
  });
});

describe('reopenForReconstitution', () => {
  beforeEach(() => resetMockData());

  it('sends a scheduled board back to Not Submitted, with an empty member list', async () => {
    const repo = createMockRepo();
    const scheduled = await repo.setBoardDetails(
      board.boardId,
      admin,
      {
        chairperson: { email: 'hod@sssihl.edu.in', name: 'Dr. HoD' },
        facultyEmails: faculty.slice(0, 2).map((f) => f.email),
        dates: ['2026-10-09'],
        time: '9:00 AM',
        numberOfDays: 1,
        campuses: [],
      },
      board.version,
    );
    const reopened = await repo.reopenForReconstitution(board.boardId, admin, scheduled.version);
    expect(reopened.status).toBe('NotSubmitted');
    expect(reopened.members).toEqual([]);
    expect(reopened.availableDates).toEqual([]);
    expect(reopened.sessionTime).toBeNull();
    expect(reopened.numberOfDays).toBeNull();
    expect(reopened.filesCompleteAt).toBeNull();
  });
});

describe('setBoardDetails', () => {
  beforeEach(() => resetMockData());

  it('saves chairperson, members, date and time and marks the board Scheduled', async () => {
    const repo = createMockRepo();
    const saved = await repo.setBoardDetails(
      board.boardId,
      admin,
      {
        chairperson: { email: 'hod@sssihl.edu.in', name: 'Dr. HoD' },
        facultyEmails: faculty.slice(0, 3).map((f) => f.email),
        dates: ['2026-09-29'],
        time: '9:00 AM',
        numberOfDays: 2,
        campuses: ['Prasanthi Nilayam'],
      },
      board.version,
    );

    expect(saved.status).toBe('Locked');
    expect(saved.chairperson?.name).toBe('Dr. HoD');
    expect(saved.submittedBy).toBe('hod@sssihl.edu.in');
    expect(saved.members).toHaveLength(3);
    expect(saved.availableDates).toEqual([{ date: '2026-09-29', isSelected: true }]);
    expect(saved.sessionTime).toBe('9:00 AM');
    expect(saved.version).toBe(board.version + 1);
    expect(saved.venueCampuses).toEqual(['Prasanthi Nilayam']);
    expect(saved.numberOfDays).toBe(2);
  });

  it('refuses someone outside the department’s faculty list', async () => {
    const repo = createMockRepo();
    await expect(
      repo.setBoardDetails(
        board.boardId,
        admin,
        {
          chairperson: { email: 'hod@sssihl.edu.in', name: 'Dr. HoD' },
          facultyEmails: [faculty[0]!.email, 'stranger@sssihl.edu.in'],
          dates: ['2026-09-29'],
          time: '9:00 AM',
          numberOfDays: 1,
          campuses: [],
        },
        board.version,
      ),
    ).rejects.toThrow(/not in/);
  });

  it('refuses a stale version', async () => {
    const repo = createMockRepo();
    await expect(
      repo.setBoardDetails(
        board.boardId,
        admin,
        {
          chairperson: { email: 'hod@sssihl.edu.in', name: 'Dr. HoD' },
          facultyEmails: faculty.slice(0, 2).map((f) => f.email),
          dates: ['2026-09-29'],
          time: '9:00 AM',
          numberOfDays: 1,
          campuses: [],
        },
        board.version - 1,
      ),
    ).rejects.toThrow();
  });

  it('offers 9:00 AM and needs a date, a time and at least one member', () => {
    const ok = { version: 1, chairpersonEmail: 'hod@sssihl.edu.in', facultyEmails: ['a@x.in', 'b@x.in'], dates: ['2026-09-29'], time: '9:00 AM', numberOfDays: 1 };
    expect(setBoardDetailsSchema.safeParse(ok).success).toBe(true);
    expect(setBoardDetailsSchema.safeParse({ ...ok, dates: [] }).success).toBe(false);
    expect(setBoardDetailsSchema.safeParse({ ...ok, time: '9:15 AM' }).success).toBe(false);
    // 3:00 PM is an office-only slot: allowed here, not in the HoD's list.
    expect(setBoardDetailsSchema.safeParse({ ...ok, time: '3:00 PM' }).success).toBe(true);
    expect(confirmScheduleSchema.safeParse({ version: 1, dates: ['2026-09-29'], time: '3:00 PM', numberOfDays: 1 }).success).toBe(false);
    // The HoD picks exactly one date — the start date.
    const hod = { version: 1, dates: ['2026-09-29'], time: '9:30 AM', numberOfDays: 2 };
    expect(confirmScheduleSchema.safeParse(hod).success).toBe(true);
    expect(confirmScheduleSchema.safeParse({ ...hod, dates: [] }).success).toBe(false);
    expect(confirmScheduleSchema.safeParse({ ...hod, dates: ['2026-09-29', '2026-09-30'] }).success).toBe(false);
    expect(setBoardDetailsSchema.safeParse({ ...ok, facultyEmails: ['a@x.in'] }).success).toBe(true);
    expect(setBoardDetailsSchema.safeParse({ ...ok, facultyEmails: [] }).success).toBe(false);
    expect(setBoardDetailsSchema.safeParse({ ...ok, campuses: ['Hyderabad'] }).success).toBe(false);
    expect(setBoardDetailsSchema.parse(ok).campuses).toEqual([]);
    expect(setBoardDetailsSchema.safeParse({ ...ok, numberOfDays: 4 }).success).toBe(false);
    expect(setBoardDetailsSchema.safeParse({ ...ok, numberOfDays: undefined }).success).toBe(false);
  });
});

describe('sample data per exam session', () => {
  it('keeps each session’s boards apart, as the live store does', async () => {
    resetMockData();
    const nov = createMockRepo('nov');
    const dec = createMockRepo('dec');
    const submitted = FIXTURE_BOARDS.find((b) => b.status === 'Submitted')!;
    const coe: SessionUser = { email: 'coe@sssihl.edu.in', name: 'CoE', role: 'admin', departments: [] };

    await nov.approve(submitted.boardId, coe, submitted.version);

    expect((await nov.getBoard(submitted.boardId))?.status).toBe('Approved');
    expect((await dec.getBoard(submitted.boardId))?.status).toBe('Submitted');
  });
});

describe('blank sample data (FIXTURES_BLANK)', () => {
  beforeEach(() => resetMockData());

  it('starts every board Not Submitted with nothing chosen, courses kept', async () => {
    const boards = await createMockRepo('blank-test', true).listBoards(admin);
    expect(boards).toHaveLength(FIXTURE_BOARDS.length);
    for (const b of boards) {
      expect(b.status).toBe('NotSubmitted');
      expect(b.members).toEqual([]);
      expect(b.availableDates).toEqual([]);
      expect(b.closed).toBe(false);
      expect(b.version).toBe(1);
    }
    const detail = await createMockRepo('blank-test', true).getBoard(FIXTURE_BOARDS[0]!.boardId);
    expect(detail?.courses).toEqual(FIXTURE_BOARDS[0]!.courses);
  });

  it('leaves the normal sample data alone', async () => {
    const boards = await createMockRepo().listBoards(admin);
    expect(boards.some((b) => b.status !== 'NotSubmitted')).toBe(true);
  });
});

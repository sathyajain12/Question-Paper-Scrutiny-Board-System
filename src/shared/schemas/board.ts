/**
 * Request schemas — imported by BOTH the React forms and the Hono routes,
 * so a rule is defined exactly once. See docs/ARCHITECTURE.md §11 item 3:
 * the old portal displayed its board-size rule but enforced it nowhere.
 */
import { z } from 'zod';
import { CAMPUSES } from '../constants/campus';

/**
 * QPSB board size: at least one member besides the chair, no upper limit.
 * One is allowed because some boards (e.g. DUG-QPSB-HISTORY) have only one
 * examiner in their faculty list.
 */
export const MIN_BOARD_MEMBERS = 1;

/** Session start times offered to HoDs when they confirm a date. */
export const SESSION_TIMES = [
  '9:00 AM',
  '9:30 AM',
  '10:30 AM',
  '11:30 AM',
  '12:30 PM',
  '2:30 PM',
  '3:30 PM',
  '4:30 PM',
] as const;

/**
 * Times the office can set in "Set board details" — the HoD list plus slots
 * only the office offers (3:00 PM). HoDs never see these extra ones.
 */
export const ADMIN_SESSION_TIMES = [
  '9:00 AM',
  '9:30 AM',
  '10:30 AM',
  '11:30 AM',
  '12:30 PM',
  '2:30 PM',
  '3:00 PM',
  '3:30 PM',
  '4:30 PM',
] as const;

/** How long a scrutiny session can run. */
export const NUMBER_OF_DAYS = [1, 2, 3] as const;

const numberOfDays = z
  .number()
  .int()
  .refine((n) => (NUMBER_OF_DAYS as readonly number[]).includes(n), 'Choose 1, 2 or 3 days.');

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected an ISO date (yyyy-mm-dd)');

/** Echoed on every mutation for the optimistic-concurrency check (§7). */
const version = z.number().int().nonnegative();

export const submitConstitutionSchema = z.object({
  version,
  facultyEmails: z
    .array(z.string().email())
    .min(MIN_BOARD_MEMBERS, `Select at least ${MIN_BOARD_MEMBERS} faculty members.`)
    .refine((e) => new Set(e).size === e.length, 'Duplicate faculty selected.'),
});

/** Approving needs the office's approval password (checked on the server). */
export const approveBoardSchema = z.object({
  version,
  password: z.string().min(1, 'Enter the approval password.').max(200),
});

export const rejectBoardSchema = z.object({
  version,
  reason: z
    .string()
    .trim()
    .min(10, 'Give the HoD a usable reason (at least 10 characters).')
    .max(1000),
});

export const offerDatesSchema = z.object({
  version,
  dates: z
    .array(isoDate)
    .min(1, 'Offer at least one date.')
    .max(4, 'At most four dates may be offered.') // MAX_OFFERED_DATES; fewer in a supplementary (board-days.ts)
    .refine((d) => new Set(d).size === d.length, 'Duplicate dates.'),
});

export const confirmScheduleSchema = z.object({
  version,
  // One date: the day the board starts. It runs `numberOfDays` from there.
  // Kept as an array so storage and emails are unchanged.
  dates: z.array(isoDate).length(1, 'Select one start date.'),
  time: z.enum(SESSION_TIMES),
  numberOfDays,
});

/**
 * Admin enters a board the HoD agreed with the office outside the portal:
 * chairperson, members, date(s) and time in one go. Saves the board as
 * Locked without sending any notification.
 */
export const setBoardDetailsSchema = z.object({
  version,
  chairpersonEmail: z.string().trim().toLowerCase().email('Choose the chairperson.'),
  facultyEmails: z
    .array(z.string().email())
    .min(MIN_BOARD_MEMBERS, `Select at least ${MIN_BOARD_MEMBERS} faculty members.`)
    .refine((e) => new Set(e).size === e.length, 'Duplicate faculty selected.'),
  dates: z
    .array(isoDate)
    .min(1, 'Enter the session date.')
    .max(4)
    .refine((d) => new Set(d).size === d.length, 'Duplicate dates.'),
  time: z.enum(ADMIN_SESSION_TIMES),
  numberOfDays,
  /** Campus(es) whose Director is copied on the appointment letter. */
  campuses: z.array(z.enum(CAMPUSES)).max(CAMPUSES.length).default([]),
});

/** Admin: change only who is on the board — status, dates and the rest stay. */
export const editMembersSchema = z.object({
  version,
  facultyEmails: z
    .array(z.string().email())
    .min(MIN_BOARD_MEMBERS, `Keep at least ${MIN_BOARD_MEMBERS} member${MIN_BOARD_MEMBERS === 1 ? '' : 's'} on the board.`)
    .refine((e) => new Set(e).size === e.length, 'Duplicate faculty selected.'),
});

/** Admin: send the board back to the HoD to constitute again. */
export const reopenBoardSchema = z.object({ version });

export const requestChangesSchema = z.object({ version });

export const acknowledgeChangesSchema = z.object({ version });

export const closeBoardSchema = z.object({ version });

export type SubmitConstitutionInput = z.infer<typeof submitConstitutionSchema>;
export type RejectBoardInput = z.infer<typeof rejectBoardSchema>;
export type OfferDatesInput = z.infer<typeof offerDatesSchema>;
export type ConfirmScheduleInput = z.infer<typeof confirmScheduleSchema>;
export type SetBoardDetailsInput = z.infer<typeof setBoardDetailsSchema>;

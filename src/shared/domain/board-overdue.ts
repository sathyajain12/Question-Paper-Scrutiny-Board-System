/**
 * When a board's post-QPSB files are due, and whether it is overdue.
 *
 * The HoD chooses the session start (date + time) and how many days the
 * board has — 1, 2 or 3. The board has exactly that many days from its start:
 * a board starting 29 Sep at 12:30 PM with 2 days is due at 1 Oct, 12:30 PM.
 * Only from that moment — not from midnight — is it overdue: the admin table
 * turns it red and the daily reminder (server/notifications) chases it, until
 * the HoD presses "Notify admin — files complete".
 *
 * Boards scheduled before the number of days existed use the number of dates
 * picked instead; a board with no session time counts from midnight.
 *
 * Times are the office's — India Standard Time. Kept out of the components so
 * it can be tested against fixed instants rather than whatever now happens to be.
 */
import type { BoardSummary } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;
/** IST is UTC+5:30, all year. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** The session dates the HoD picked, earliest first. */
function selected(board: BoardSummary): string[] {
  return board.availableDates.filter((d) => d.isSelected).map((d) => d.date).sort();
}

/** The first day the board sits, or null if nothing is confirmed. */
export function sessionStartDate(board: BoardSummary): string | null {
  return selected(board)[0] ?? null;
}

/** The last day the board actually sits, or null if nothing is confirmed. */
export function lastSessionDate(board: BoardSummary): string | null {
  const dates = selected(board);
  return dates[dates.length - 1] ?? null;
}

/** 1, 2 or 3 as chosen; otherwise how many dates were picked (at least 1). */
export function allowedDays(board: BoardSummary): number {
  return board.numberOfDays ?? Math.max(1, selected(board).length);
}

/** "12:30 PM" → minutes after midnight; 0 when there is no usable time. */
export function minutesOfDay(time: string | null | undefined): number {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)\s*$/i.exec(time ?? '');
  if (!m) return 0;
  let hours = Number(m[1]) % 12;
  if (m[3]!.toUpperCase() === 'PM') hours += 12;
  return hours * 60 + Number(m[2]);
}

/** The session start as an instant: first date at the session time, in IST. */
export function sessionStartAt(board: BoardSummary): Date | null {
  const start = sessionStartDate(board);
  if (!start) return null;
  const midnightUtc = Date.parse(`${start}T00:00:00Z`);
  if (Number.isNaN(midnightUtc)) return null;
  return new Date(midnightUtc + minutesOfDay(board.sessionTime) * 60 * 1000 - IST_OFFSET_MS);
}

/** The moment the files are due: session start + the allowed number of days. */
export function filesDueAt(board: BoardSummary): Date | null {
  const start = sessionStartAt(board);
  return start ? new Date(start.getTime() + allowedDays(board) * DAY_MS) : null;
}

/** The IST date (yyyy-mm-dd) of the due moment, or null with no confirmed session. */
export function filesDueDate(board: BoardSummary): string | null {
  const due = filesDueAt(board);
  return due ? todayInIndia(due) : null;
}

/** A date's yyyy-mm-dd in India. */
export function todayInIndia(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (both yyyy-mm-dd); positive when b is later. */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Days elapsed since the last session day, or null with no confirmed session. */
export function daysSinceSession(board: BoardSummary, now: Date = new Date()): number | null {
  const last = lastSessionDate(board);
  return last ? daysBetween(last, todayInIndia(now)) : null;
}

/**
 * Is the board still waiting on its files? Scheduled (`Locked`), not closed,
 * and the HoD has not confirmed them. Deliberately *not* excluded:
 * `changesRequested` — a board sent back for corrections is still waiting.
 */
function awaitingFiles(board: BoardSummary): boolean {
  return board.status === 'Locked' && !board.closed && !board.filesCompleteAt;
}

/** Past the due moment and the HoD has still not confirmed the files. */
export function filesOverdue(board: BoardSummary, now: Date = new Date()): boolean {
  const due = filesDueAt(board);
  return awaitingFiles(board) && due !== null && now.getTime() >= due.getTime();
}

/**
 * How many days overdue, counting the first 24 hours after the due moment as
 * "1 day"; 0 when not overdue.
 */
export function daysOverdue(board: BoardSummary, now: Date = new Date()): number {
  if (!filesOverdue(board, now)) return 0;
  const due = filesDueAt(board)!;
  return Math.floor((now.getTime() - due.getTime()) / DAY_MS) + 1;
}

/** The due moment falls later today (India) and the files are not confirmed yet. */
export function filesDueToday(board: BoardSummary, now: Date = new Date()): boolean {
  const due = filesDueAt(board);
  return (
    awaitingFiles(board) &&
    due !== null &&
    now.getTime() < due.getTime() &&
    todayInIndia(due) === todayInIndia(now)
  );
}

/** How long access an admin gave back lasts before an overdue board loses it again. */
export const RESTORE_GRACE_MS = DAY_MS;

/**
 * When the portal removes this board's folder access (server/folder-access/
 * schedule.ts acts on exactly this): at the files' due moment, or 24 hours
 * after an admin restored it. Null when it will not — not scheduled, closed,
 * files confirmed complete, or already removed.
 */
export function accessRemovalAt(board: BoardSummary): Date | null {
  if (!awaitingFiles(board) || board.accessRemovedAt) return null;
  if (board.accessRestoredAt) {
    const restored = Date.parse(board.accessRestoredAt);
    if (!Number.isNaN(restored)) return new Date(restored + RESTORE_GRACE_MS);
  }
  return filesDueAt(board);
}

/** "1 day overdue" — for the badge. Null when the board is not overdue. */
export function overdueLabel(board: BoardSummary, now: Date = new Date()): string | null {
  const late = daysOverdue(board, now);
  if (late === 0) return null;
  return `${late} ${late === 1 ? 'day' : 'days'} overdue`;
}

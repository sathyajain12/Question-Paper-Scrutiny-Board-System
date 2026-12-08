import { NUMBER_OF_DAYS } from '../schemas/board';

/**
 * How many days a board's scrutiny may run — the one rule both the HoD's
 * date picker and the server apply, so neither can drift from the other.
 *
 * In a supplementary examination a board with at most three courses gets
 * one day, fixed: there is nothing to choose. A larger board chooses 1 or
 * 2 days — never more in a supplementary. Every board in a regular session
 * chooses from NUMBER_OF_DAYS as before.
 */

/** A supplementary board with this many courses or fewer is a one-day board. */
export const ONE_DAY_MAX_COURSES = 3;

/** The most days any board may run in a supplementary examination. */
export const SUPPLEMENTARY_MAX_DAYS = 2;

/** The number-of-days choices a board in this session may pick from. */
export function dayOptions(supplementary: boolean | undefined): readonly number[] {
  return supplementary ? NUMBER_OF_DAYS.filter((n) => n <= SUPPLEMENTARY_MAX_DAYS) : NUMBER_OF_DAYS;
}

/** The most dates the office may offer a board in a regular session. */
export const MAX_OFFERED_DATES = 4;

/**
 * How many dates the office may offer this board: in a supplementary, up to
 * three for a board of up to three courses and two for a larger one; four
 * otherwise. The HoD then chooses one of them as the start date.
 */
export function maxOfferedDates(courseCount: number, supplementary: boolean | undefined): number {
  if (!supplementary) return MAX_OFFERED_DATES;
  return courseCount <= ONE_DAY_MAX_COURSES ? 3 : 2;
}

/**
 * The fixed number of days for this board, or null when the HoD chooses.
 * `courseCount` is the board's courses as the HoD sees them (the "N courses"
 * on its card).
 */
export function fixedNumberOfDays(courseCount: number, supplementary: boolean | undefined): number | null {
  return supplementary && courseCount <= ONE_DAY_MAX_COURSES ? 1 : null;
}

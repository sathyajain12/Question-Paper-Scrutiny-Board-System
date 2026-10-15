import type { Course } from '../types';

/**
 * A course's code as HoDs see it: its own code, then any codes that share the
 * same question paper — "UECO-701 / UMEC-701 / PECO-301".
 */
export function courseCodeLabel(course: Pick<Course, 'courseCode' | 'commonCodes'>): string {
  return [course.courseCode, ...(course.commonCodes ?? [])].join(' / ');
}

/** Splits a `Common CC` cell ("UMEC-701, PECO-301") into codes. */
export function parseCommonCodes(cell: string | undefined): string[] {
  return (cell ?? '')
    .split(/[,;/\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/**
 * Exam-session request schemas — shared by the Exam Sessions page and the
 * Hono routes, so what counts as a valid session is stated once.
 */
import { z } from 'zod';

/**
 * A Google file or folder id, or a link to one — the id is cut out of a
 * pasted URL ("…/spreadsheets/d/<id>/edit", "…/folders/<id>?usp=…"), so
 * either can go into the form.
 */
export function googleId(value: string): string {
  const v = value.trim();
  const m = /\/(?:d|folders)\/([\w-]{10,})/.exec(v) ?? /[?&]id=([\w-]{10,})/.exec(v);
  return m ? m[1]! : v;
}

const requiredId = (what: string) =>
  z
    .string()
    .trim()
    .transform(googleId)
    .pipe(z.string().regex(/^[\w-]{10,}$/, `Enter the ${what} link or id.`));

const optionalId = (what: string) =>
  z
    .string()
    .trim()
    .default('')
    .transform(googleId)
    .pipe(z.string().regex(/^([\w-]{10,})?$/, `That does not look like a ${what} link or id.`));

export const sessionFieldsSchema = z.object({
  name: z.string().trim().min(3, 'Give the session a name.').max(80),
  examPeriod: z.string().trim().max(60).default(''),
  spreadsheetId: requiredId('course workbook'),
  driveRootFolderId: requiredId('Drive folder'),
  finalCopyFolderId: optionalId('Drive folder'),
  blueprintFolderId: optionalId('Drive folder'),
  /** Templates and guidelines copied into every new board folder. */
  templateFolderId: optionalId('Drive folder'),
  qpsbColumn: z.string().trim().min(1).max(40).default('QPSB'),
  /** Supplementary examination — small boards get one day (domain/board-days). */
  supplementary: z.boolean().default(false),
});

export const createSessionSchema = sessionFieldsSchema.extend({
  /** Make it the session HoDs see. */
  makeCurrent: z.boolean().default(true),
});

export const updateSessionSchema = sessionFieldsSchema.extend({
  archived: z.boolean().default(false),
});

export type SessionFieldsInput = z.input<typeof sessionFieldsSchema>;
export type CreateSessionInput = z.input<typeof createSessionSchema>;
export type UpdateSessionInput = z.input<typeof updateSessionSchema>;

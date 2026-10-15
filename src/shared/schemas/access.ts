/**
 * Access-list request schemas — imported by BOTH the Users & Access page and
 * the Hono routes, so "what counts as a valid grant" is stated once.
 *
 * This replaces the `Access` sheet tab. The failure it exists to prevent is
 * the silent one: a trailing space in an email, or "HOD " as a role, costing
 * someone their sign-in with nothing anywhere saying why.
 */
import { z } from 'zod';

/** Roles an administrator can grant from the page. */
export const GRANTABLE_ROLES = ['hod', 'admin'] as const;

export const accessEmail = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(160);

export const saveAccessSchema = z
  .object({
    email: accessEmail,
    /**
     * Required, and what the portal shows everywhere — header, chairperson,
     * emails. Deliberately not taken from the Google profile or the email
     * address: office accounts carry names like "E-Dispatch", and an email's
     * local part ("hoddmacs") is not a person's name.
     */
    name: z.string().trim().min(2, 'Enter the person’s name.').max(120),
    role: z.enum(GRANTABLE_ROLES),
    departments: z
      .array(z.string().trim().min(1).max(80))
      .max(20)
      .default([])
      // Case-insensitive de-duplication, keeping the first spelling given.
      .transform((list) =>
        list.filter(
          (d, i) => list.findIndex((o) => o.toLowerCase() === d.toLowerCase()) === i,
        ),
      ),
  })
  .refine((v) => v.role !== 'hod' || v.departments.length > 0, {
    message: 'A HoD needs at least one department.',
    path: ['departments'],
  })
  // An admin acts on every department, so a list would only mislead.
  .transform((v) => (v.role === 'admin' ? { ...v, departments: [] } : v));

export const removeAccessSchema = z.object({ email: accessEmail });

export type SaveAccessInput = z.input<typeof saveAccessSchema>;
export type SaveAccess = z.output<typeof saveAccessSchema>;

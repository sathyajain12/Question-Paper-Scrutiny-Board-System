/**
 * Pure rules for "who is this person allowed to be?" — no bindings, so the
 * tests can pin down exactly what grants authority and what does not.
 */
import type { AccessEntry, SessionUser } from '@shared/types';
import type { StoredAccess } from '../durable-objects/access-list';

/** Parses ADMIN_EMAILS: comma- or whitespace-separated, case-insensitive. */
export function parseAdminEmails(raw: string | undefined): string[] {
  return [
    ...new Set(
      (raw ?? '')
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes('@')),
    ),
  ];
}

export function builtInEntry(email: string): AccessEntry {
  return {
    email,
    name: '',
    role: 'admin',
    departments: [],
    builtIn: true,
    addedBy: null,
    addedAt: null,
    updatedBy: null,
    updatedAt: null,
  };
}

export function fromStored(stored: StoredAccess): AccessEntry {
  return { ...stored, builtIn: false };
}

/**
 * Configured admins first — they win over any stored row for the same email,
 * so a stray edit can never demote the office — then everyone else.
 */
export function mergeAccessList(
  adminEmails: string[],
  stored: StoredAccess[],
): AccessEntry[] {
  const builtIn = new Set(adminEmails);
  return [
    ...adminEmails.map(builtInEntry),
    ...stored.filter((s) => !builtIn.has(s.email)).map(fromStored),
  ];
}

export function toSessionUser(entry: AccessEntry): SessionUser {
  return {
    email: entry.email,
    // Blank means "use the Google profile name", which the caller supplies;
    // the local part is only the last resort.
    name: entry.name || entry.email.split('@')[0] || entry.email,
    role: entry.role,
    departments: [...entry.departments],
  };
}

/** Whether a session still carries the authority the list grants today. */
export function sameGrant(a: SessionUser, b: SessionUser): boolean {
  return (
    a.role === b.role &&
    a.departments.length === b.departments.length &&
    a.departments.every((d, i) => d === b.departments[i])
  );
}

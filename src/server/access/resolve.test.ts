/**
 * The access list decides authority, so these tests are mostly about what it
 * refuses: a configured admin being demoted by a stored row, a HoD with no
 * department, an address with stray whitespace.
 */
import { describe, expect, it } from 'vitest';
import { saveAccessSchema } from '@shared/schemas/access';
import type { StoredAccess } from '../durable-objects/access-list';
import { mergeAccessList, parseAdminEmails, sameGrant, toSessionUser } from './resolve';

function stored(overrides: Partial<StoredAccess>): StoredAccess {
  return {
    email: 'hod.cs@sssihl.edu.in',
    name: '',
    role: 'hod',
    departments: ['Computer Science'],
    addedBy: 'coe@sssihl.edu.in',
    addedAt: '2026-09-26T00:00:00Z',
    updatedBy: 'coe@sssihl.edu.in',
    updatedAt: '2026-09-26T00:00:00Z',
    ...overrides,
  };
}

describe('parseAdminEmails', () => {
  it('accepts commas, spaces and mixed case, and de-duplicates', () => {
    expect(
      parseAdminEmails(' Controller@sssihl.edu.in, dycontroller@sssihl.edu.in\ncontroller@SSSIHL.edu.in '),
    ).toEqual(['controller@sssihl.edu.in', 'dycontroller@sssihl.edu.in']);
  });

  it('ignores blanks and anything that is not an address', () => {
    expect(parseAdminEmails('')).toEqual([]);
    expect(parseAdminEmails(undefined)).toEqual([]);
    expect(parseAdminEmails('TODO,,')).toEqual([]);
  });
});

describe('mergeAccessList', () => {
  it('lists configured admins first, locked', () => {
    const merged = mergeAccessList(['controller@sssihl.edu.in'], [stored({})]);
    expect(merged.map((e) => [e.email, e.builtIn])).toEqual([
      ['controller@sssihl.edu.in', true],
      ['hod.cs@sssihl.edu.in', false],
    ]);
  });

  it('never lets a stored row demote a configured admin', () => {
    const merged = mergeAccessList(
      ['controller@sssihl.edu.in'],
      [stored({ email: 'controller@sssihl.edu.in', role: 'hod' })],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.role).toBe('admin');
    expect(merged[0]?.builtIn).toBe(true);
  });
});

describe('toSessionUser', () => {
  it('falls back to the email local part when no name was typed', () => {
    const [entry] = mergeAccessList([], [stored({})]);
    expect(toSessionUser(entry!).name).toBe('hod.cs');
  });
});

describe('sameGrant', () => {
  const base = { email: 'a@sssihl.edu.in', name: 'A', role: 'hod' as const, departments: ['X'] };

  it('ignores the display name', () => {
    expect(sameGrant(base, { ...base, name: 'Someone else' })).toBe(true);
  });

  it('notices a role or department change', () => {
    expect(sameGrant(base, { ...base, role: 'admin' })).toBe(false);
    expect(sameGrant(base, { ...base, departments: ['X', 'Y'] })).toBe(false);
    expect(sameGrant(base, { ...base, departments: ['Y'] })).toBe(false);
  });
});

describe('saveAccessSchema', () => {
  it('normalises the email', () => {
    const parsed = saveAccessSchema.parse({
      email: '  HoD.Maths@SSSIHL.edu.in ',
      name: 'Dr. R. Krishnan',
      role: 'hod',
      departments: ['Mathematics'],
    });
    expect(parsed.email).toBe('hod.maths@sssihl.edu.in');
  });

  it('refuses a HoD with no department', () => {
    const result = saveAccessSchema.safeParse({
      email: 'hod@sssihl.edu.in',
      role: 'hod',
      departments: ['   '],
    });
    expect(result.success).toBe(false);
  });

  it('drops departments from an admin', () => {
    const parsed = saveAccessSchema.parse({
      email: 'coe@sssihl.edu.in',
      name: 'Controller',
      role: 'admin',
      departments: ['Physics'],
    });
    expect(parsed.departments).toEqual([]);
  });

  it('removes a department repeated with different case', () => {
    const parsed = saveAccessSchema.parse({
      email: 'hod@sssihl.edu.in',
      name: 'Dr. HoD',
      role: 'hod',
      departments: ['Physics', 'physics', 'Chemistry'],
    });
    expect(parsed.departments).toEqual(['Physics', 'Chemistry']);
  });

  it('requires a typed name', () => {
    const base = { email: 'hod@sssihl.edu.in', role: 'hod', departments: ['Physics'] };
    expect(saveAccessSchema.safeParse(base).success).toBe(false);
    expect(saveAccessSchema.safeParse({ ...base, name: '  ' }).success).toBe(false);
    expect(saveAccessSchema.safeParse({ ...base, name: 'Dr. HoD' }).success).toBe(true);
  });

  it('refuses roles the page cannot grant', () => {
    expect(
      saveAccessSchema.safeParse({ email: 'x@sssihl.edu.in', role: 'principal', departments: [] })
        .success,
    ).toBe(false);
  });
});

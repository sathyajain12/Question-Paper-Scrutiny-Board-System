/**
 * The "access revoked" email: who gets which version, what each says, and
 * that nothing is sent while REVOKE_EMAIL_ENABLED is off. Nothing here sends.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardDetail, FacultyMember } from '@shared/types';
import type { Env } from '../env';
import type { BoardRepo } from '../repositories/types';
import { FIXTURE_BOARDS } from '../repositories/fixtures';
import { notifyAccessRevoked, revokedEmailPlan } from './board-notifications';
import { accessRevokedHod, accessRevokedMembers } from './templates';

const person = (name: string, email: string): FacultyMember => ({
  name,
  email,
  campus: 'Prasanthi Nilayam',
  department: 'DUG-QPSB-PHY',
});

const board: BoardDetail = {
  ...structuredClone(FIXTURE_BOARDS[0]!),
  department: 'DUG-QPSB-PHY',
  submittedBy: null,
  chairperson: person('Dr. K. Ramesh Kumar', 'hod.phy@sssihl.edu.in'),
  members: [
    person('Prof. K Ramesh Kumar', 'kramesh@sssihl.edu.in'), // the HoD again, other address
    person('Dr. A. Rao', 'arao@sssihl.edu.in'),
  ],
};

const ENDED = 'Sunday, 4 October 2026, at 2:30 p.m.';

describe('access revoked — board submitted by the HoD', () => {
  it('tells the HoD it is with the CoE office, under scrutiny, and changes reopen the folder', () => {
    const email = accessRevokedHod(board, 'Dr. K. Ramesh Kumar', ENDED, null, 'submitted');
    expect(email.subject).toBe('QPSB Submitted — Folder Access Revoked — DUG-QPSB-PHY');
    for (const part of [email.text, email.html]) {
      expect(part).toContain('has been submitted to the CoE office and is now under scrutiny by the office.');
      expect(part).toContain('for you and all the members of the board');
      expect(part).toContain('If any changes are required, you will be notified and access to the folder will be given back.');
      expect(part).not.toMatch(/ended on|have not been submitted|contact the Controller/);
    }
  });

  it('tells the members the same, together', () => {
    const email = accessRevokedMembers(board, ENDED, null, 'submitted');
    expect(email.text).toMatch(/^Dear Members,/);
    expect(email.text).toContain('under scrutiny by the office. Your access');
    expect(email.html).toContain('access to the folder will be given back');
  });
});

describe('access revoked — by the office ("Revoke access")', () => {
  it('says only that access is revoked', () => {
    const email = accessRevokedHod(board, 'Dr. K. Ramesh Kumar', ENDED, null, 'byOffice');
    expect(email.subject).toBe('Folder Access Revoked — DUG-QPSB-PHY');
    expect(email.text).toContain(
      'Access to the Google Drive folder of the Question Paper Scrutiny Board DUG-QPSB-PHY has been ' +
        'revoked for you and all the members of the board.',
    );
    for (const part of [email.text, email.html]) {
      expect(part).not.toMatch(/ended on|submitted|under scrutiny|checked by|changes are required/i);
    }
    const members = accessRevokedMembers(board, ENDED, null, 'byOffice');
    expect(members.text).toContain(
      'Your access to the Google Drive folder of the Question Paper Scrutiny Board DUG-QPSB-PHY has been revoked.',
    );
  });
});

describe('access revoked — board time over', () => {
  it('tells the HoD the time ended and the CoE office is checking the folder', () => {
    const email = accessRevokedHod(board, 'Dr. K. Ramesh Kumar', ENDED, null);
    for (const part of [email.text, email.html]) {
      expect(part).toContain('ended on');
      expect(part).toContain('The folder is now being checked by the CoE office.');
      expect(part).not.toMatch(/have not been submitted|contact the Controller|p\.m\.\./);
    }
    expect(email.text).toContain(`ended on ${ENDED} Access`);
  });

  it('tells the members together, with no contact line', () => {
    const email = accessRevokedMembers(board, ENDED, null);
    expect(email.text).toMatch(/^Dear Members,/);
    expect(email.text).toContain("Your access to the Board's");
    expect(email.html).toContain('being checked by the CoE office');
  });
});

describe('access revoked — recipients', () => {
  it('sends the HoD only the HoD version, even when also picked as a member', () => {
    const plan = revokedEmailPlan(board, { email: 'hod.phy@sssihl.edu.in', name: 'Dr. K. Ramesh Kumar' });
    expect(plan.hod.map((p) => p.email)).toEqual(['hod.phy@sssihl.edu.in']);
    expect(plan.members.map((p) => p.email)).toEqual(['arao@sssihl.edu.in']);
  });
});

describe('access revoked — switch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends nothing and records nothing while REVOKE_EMAIL_ENABLED is off', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const appendAuditLog = vi.fn();
    const repo = { appendAuditLog } as unknown as BoardRepo;
    const env = { REVOKE_EMAIL_ENABLED: 'false' } as unknown as Env['Bindings'];

    await notifyAccessRevoked(env, repo, board);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });
});

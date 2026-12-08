/**
 * The test portal's simulated mail: recorded in the outbox, never sent — and
 * never simulated on the live workbook, whatever MAIL_SIMULATE says.
 * Uses a stand-in store; nothing here touches Gmail.
 */
import { describe, expect, it } from 'vitest';
import type { Env } from '../env';
import { mailSimulated, sendEmail } from './mailer';

function fakeEnv(vars: Record<string, string>) {
  const recorded: unknown[] = [];
  const store = {
    recordSimulatedMail: async (mail: unknown) => void recorded.push(mail),
    // No Gmail connection: a live send would only be logged.
    mailConnection: async () => null,
  };
  const env = {
    MAIL_SENDER: 'office@example.invalid',
    BOARD_STORE: { idFromName: () => 'id', get: () => store },
    ...vars,
  } as unknown as Env['Bindings'];
  return { env, recorded };
}

const email = { to: 'hod@example.invalid', cc: ['office@example.invalid'], subject: 'Board approved', text: 'Approved.', html: '<p>Approved.</p>' };

describe('simulated mail', () => {
  it('is on only for sample data with MAIL_SIMULATE "true"', () => {
    expect(mailSimulated(fakeEnv({ DATA_SOURCE: 'fixtures', MAIL_SIMULATE: 'true' }).env)).toBe(true);
    expect(mailSimulated(fakeEnv({ DATA_SOURCE: 'fixtures' }).env)).toBe(false);
    expect(mailSimulated(fakeEnv({ DATA_SOURCE: 'sheets', MAIL_SIMULATE: 'true' }).env)).toBe(false);
  });

  it('records the email exactly as addressed and reports it sent', async () => {
    const { env, recorded } = fakeEnv({ DATA_SOURCE: 'fixtures', MAIL_SIMULATE: 'true' });
    expect(await sendEmail(env, email)).toEqual({ sent: true });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      from: 'office@example.invalid',
      to: ['hod@example.invalid'],
      cc: ['office@example.invalid'],
      subject: 'Board approved',
      html: '<p>Approved.</p>',
    });
  });

  it('never records on the live workbook', async () => {
    const { env, recorded } = fakeEnv({ DATA_SOURCE: 'sheets', MAIL_SIMULATE: 'true' });
    expect(await sendEmail(env, email)).toEqual({ sent: false, reason: 'not-configured' });
    expect(recorded).toHaveLength(0);
  });
});

describe('who sees which simulated email', async () => {
  const { visibleOutbox } = await import('../routes/outbox');
  const mk = (id: number, to: string[], cc: string[] = []) => ({ id, at: '', from: '', to, cc, subject: `#${id}`, text: '', html: null });
  const emails = [
    mk(1, ['hod.cs@sssihl.edu.in'], ['office@example.invalid']),
    mk(2, ['office@example.invalid'], ['HOD.CS@sssihl.edu.in']),
    mk(3, ['hod.maths@sssihl.edu.in']),
  ];

  it('an admin sees every email', () => {
    expect(visibleOutbox(emails, { email: 'coe@sssihl.edu.in', role: 'admin' }).map((e) => e.id)).toEqual([1, 2, 3]);
  });

  it('an HoD sees only emails sent or copied to them', () => {
    expect(visibleOutbox(emails, { email: 'hod.cs@sssihl.edu.in', role: 'hod' }).map((e) => e.id)).toEqual([1, 2]);
    expect(visibleOutbox(emails, { email: 'hod.maths@sssihl.edu.in', role: 'hod' }).map((e) => e.id)).toEqual([3]);
    expect(visibleOutbox(emails, { email: 'hod.physics@sssihl.edu.in', role: 'hod' })).toEqual([]);
  });
});

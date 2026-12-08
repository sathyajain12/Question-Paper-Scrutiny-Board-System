/**
 * The Email Outbox of a test portal (MAIL_SIMULATE): every email the portal
 * would have sent, recorded instead of sent. `enabled: false` everywhere
 * else — the live portal has no outbox, and the page is hidden there.
 *
 * An administrator sees every email; an HoD sees only those addressed to
 * them (To or Cc), as their own inbox would. Only an administrator clears it.
 */
import { Hono } from 'hono';
import type { SessionUser, SimulatedEmail } from '@shared/types';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import { BOARD_STORE_ID } from '../durable-objects/board-store';
import { mailSimulated } from '../notifications/mailer';

const outbox = new Hono<Env>();

function store(env: Env['Bindings']) {
  return env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
}

/** What `user` may see of the outbox: all of it for an admin, else their own mail. */
export function visibleOutbox(
  emails: SimulatedEmail[],
  user: Pick<SessionUser, 'email' | 'role'>,
): SimulatedEmail[] {
  if (user.role === 'admin') return emails;
  const me = user.email.trim().toLowerCase();
  return emails.filter((e) =>
    [...e.to, ...e.cc].some((a) => a.trim().toLowerCase() === me),
  );
}

outbox.get('/', requireRole('admin', 'hod'), async (c) => {
  if (!mailSimulated(c.env)) return c.json({ enabled: false, emails: [] });
  const emails = await store(c.env).simulatedMail();
  return c.json({
    enabled: true,
    emails: visibleOutbox(emails, c.get('user')),
  });
});

outbox.post('/clear', requireRole('admin'), async (c) => {
  if (!mailSimulated(c.env))
    return c.json({ error: 'This portal has no email outbox.' }, 404);
  return c.json({ cleared: await store(c.env).clearSimulatedMail() });
});

export default outbox;

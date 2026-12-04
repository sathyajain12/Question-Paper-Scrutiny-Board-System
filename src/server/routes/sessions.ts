/**
 * Exam sessions — the list everyone's client reads to know which session it
 * is in, and the admin-only writes behind the Exam Sessions page.
 *
 * Saving a session first checks it against Google (in the live data mode):
 * that the portal's service account can open the workbook and the Drive
 * folder, and that the board column actually names some boards. A session
 * the portal cannot read is refused with the reason, rather than saved and
 * left to fail on every page.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { ExamSession, SessionsResponse } from '@shared/types';
import { createSessionSchema, updateSessionSchema } from '@shared/schemas/session';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import { usingFixtures } from '../repositories';
import { getAccessToken } from '../google/sa-token';
import { batchGet } from '../google/sheets-client';
import { WORKBOOK_TABS, parseCatalog } from '../repositories/workbook';
import { loadSessions, sessionStore } from '../sessions';
import { sessionSlug, visibleSessions } from '../sessions/resolve';

const sessions = new Hono<Env>();

async function snapshot(c: Context<Env>): Promise<SessionsResponse> {
  const { sessions: all, currentId } = await loadSessions(c.env);
  const role = c.get('user').role;
  const visible = visibleSessions(role, all, currentId);
  return {
    sessions: visible,
    currentId: role === 'hod' ? (visible[0]?.id ?? null) : currentId,
    activeId: c.get('examSession')?.id ?? null,
  };
}

class SessionCheckError extends Error {}

/**
 * Whether the portal can work with these settings. Returns the number of
 * boards the workbook names; throws SessionCheckError with a message for the
 * admin otherwise. Skipped on sample data, which reads no workbook.
 */
async function checkWithGoogle(
  env: Env['Bindings'],
  input: { spreadsheetId: string; driveRootFolderId: string; qpsbColumn: string },
): Promise<number | null> {
  if (usingFixtures(env)) return null;
  const token = await getAccessToken(env.CACHE, {
    clientEmail: env.GOOGLE_SA_EMAIL,
    privateKey: env.GOOGLE_SA_PRIVATE_KEY,
  });
  const share = `Share it with ${env.GOOGLE_SA_EMAIL} and try again.`;

  let rows;
  try {
    rows = (await batchGet(input.spreadsheetId, token, [WORKBOOK_TABS.courses]))[WORKBOOK_TABS.courses] ?? [];
  } catch {
    throw new SessionCheckError(`The portal cannot open that workbook's ${WORKBOOK_TABS.courses} tab. ${share}`);
  }
  const boards = parseCatalog(rows, input.qpsbColumn).boards.length;
  if (boards === 0) {
    throw new SessionCheckError(
      `No boards found: no Theory course with an ESE maximum names a board in the "${input.qpsbColumn}" column of ${WORKBOOK_TABS.courses}.`,
    );
  }

  const folder = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(input.driveRootFolderId)}?fields=id&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!folder.ok) throw new SessionCheckError(`The portal cannot open that Drive folder. ${share}`);
  return boards;
}

sessions.get('/', async (c) => c.json(await snapshot(c)));

sessions.post('/', requireRole('admin'), zValidator('json', createSessionSchema), async (c) => {
  const { makeCurrent, ...fields } = c.req.valid('json');
  const actor = c.get('user').email;
  let boards: number | null;
  try {
    boards = await checkWithGoogle(c.env, fields);
  } catch (error) {
    if (error instanceof SessionCheckError) return c.json({ error: error.message }, 400);
    throw error;
  }

  const { sessions: all } = await loadSessions(c.env);
  const now = new Date().toISOString();
  const session: ExamSession = {
    ...fields,
    id: sessionSlug(fields.name, all.map((s) => s.id)),
    archived: false,
    createdAt: now,
    createdBy: actor,
    updatedAt: null,
    updatedBy: null,
  };
  const saved = await sessionStore(c.env).saveSession(session, actor, makeCurrent);
  return c.json({ ...(await snapshot(c)), saved: saved.id, boards });
});

sessions.post('/:id', requireRole('admin'), zValidator('json', updateSessionSchema), async (c) => {
  const store = sessionStore(c.env);
  const before = await store.session(c.req.param('id'));
  if (!before) return c.json({ error: 'No such exam session.' }, 404);

  const fields = c.req.valid('json');
  const { currentId } = await loadSessions(c.env);
  if (fields.archived && before.id === currentId) {
    return c.json({ error: 'This is the session HoDs see. Make another session current before archiving it.' }, 409);
  }

  let boards: number | null;
  try {
    boards = await checkWithGoogle(c.env, fields);
  } catch (error) {
    if (error instanceof SessionCheckError) return c.json({ error: error.message }, 400);
    throw error;
  }

  const actor = c.get('user').email;
  await store.saveSession(
    { ...before, ...fields, updatedAt: new Date().toISOString(), updatedBy: actor },
    actor,
    false,
  );
  return c.json({ ...(await snapshot(c)), saved: before.id, boards });
});

/** Make this the session HoDs see. */
sessions.post('/:id/current', requireRole('admin'), async (c) => {
  const store = sessionStore(c.env);
  const target = await store.session(c.req.param('id'));
  if (!target) return c.json({ error: 'No such exam session.' }, 404);
  if (target.archived) {
    return c.json({ error: 'That session is archived. Unarchive it before making it current.' }, 409);
  }
  await store.setCurrentSession(target.id, c.get('user').email);
  return c.json(await snapshot(c));
});

export default sessions;

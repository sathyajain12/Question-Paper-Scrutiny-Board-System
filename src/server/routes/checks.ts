/**
 * Pre/Post-QPSB file checks (docs/ARCHITECTURE.md §9), and the Blueprint
 * column beside them.
 *
 * requireBoardAccess already resolves ?boardId= and 404s anything outside the
 * user's departments, so a HoD cannot check another department's programme.
 */
import { Hono } from 'hono';
import type { Env } from '../env';
import { requireBoardAccess } from '../middleware/auth';
import { getDriveRepo, getRepo, usingFixtures } from '../repositories';
import { blueprintStatuses } from '../blueprints/status';
import { token } from './blueprints';

const checks = new Hono<Env>();

/**
 * The pre-QPSB check is an office activity — it inspects material the board
 * has not yet scrutinised, so HoDs see the post check only. This mirrors the
 * old portal, which hid the toggle from HoDs; here it is actually enforced.
 */
checks.get('/pre', requireBoardAccess, async (c) => {
  if (c.get('user').role === 'hod') {
    return c.json({ error: 'The pre-QPSB check is restricted to the office.' }, 403);
  }

  const drive = await getDriveRepo(c.env);
  return c.json(await drive.runCheck(c.req.query('boardId')!, 'pre'));
});

checks.get('/post', requireBoardAccess, async (c) => {
  const drive = await getDriveRepo(c.env);
  return c.json(await drive.runCheck(c.req.query('boardId')!, 'post'));
});

/**
 * Each course's blueprint, read the old portal's way (blueprints/status.ts):
 * its spreadsheet in the Blueprint folder, "qpsbCompletion" = "Complete".
 * A separate request from the file check, so each has its own allowance of
 * outside requests. `configured: false` while no Blueprint folder is set.
 */
checks.get('/blueprint', requireBoardAccess, async (c) => {
  const folderId = (c.env.BLUEPRINT_FOLDER_ID ?? '').trim().replace(/^.*\/folders\/([\w-]+).*$/, '$1');
  if (!folderId || usingFixtures(c.env)) return c.json({ configured: false, statuses: {} });

  const board = await (await getRepo(c.env)).getBoard(c.req.query('boardId')!);
  if (!board) return c.json({ error: 'Board not found' }, 404);

  // Each course by its own code only, as the old portal did.
  const codes = board.courses.map((course) => course.courseCode);
  return c.json({ configured: true, statuses: await blueprintStatuses(folderId, await token(c.env), codes) });
});

export default checks;

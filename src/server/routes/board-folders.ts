/**
 * Exam Sessions → "Create board folders" (admin only), for the session being
 * worked in. GET reports the last run; POST starts one. The run itself is the
 * BoardFolderJob (folder-access/board-folders.ts). It works in Drive as the
 * office account — creating folders and copying templates — and shares
 * nothing and sends no email.
 */
import { Hono } from 'hono';
import type { BoardFoldersResponse } from '@shared/types';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import { getRepo, usingFixtures } from '../repositories';
import { officeDriveToken } from '../notifications/gmail';

const boardFolders = new Hono<Env>();
boardFolders.use('*', requireRole('admin'));

function job(env: Env['Bindings'], sessionId: string) {
  return env.BOARD_FOLDER_JOB.get(env.BOARD_FOLDER_JOB.idFromName(sessionId));
}

boardFolders.get('/', async (c) => {
  const session = c.get('examSession');
  if (!session) return c.json({ run: null, templateFolderSet: false } satisfies BoardFoldersResponse);
  return c.json({
    run: await job(c.env, session.id).status(),
    templateFolderSet: Boolean(session.templateFolderId),
  } satisfies BoardFoldersResponse);
});

boardFolders.post('/', async (c) => {
  const session = c.get('examSession');
  if (!session) return c.json({ error: 'Add an exam session first.' }, 400);
  if (session.archived) return c.json({ error: 'This session is archived.' }, 409);
  if (usingFixtures(c.env)) {
    return c.json({ error: 'Board folders can only be created with the live workbook — this deployment uses sample data.' }, 400);
  }

  // Checked now, so a missing connection or Drive permission shows at once.
  try {
    await officeDriveToken(c.env);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }

  const user = c.get('user');
  const boards = (await (await getRepo(c.env)).listBoards(user)).map((b) => ({
    department: b.department,
    degreeShort: b.degreeShort,
  }));
  if (boards.length === 0) return c.json({ error: 'The workbook names no boards for this session.' }, 400);

  const { started, run } = await job(c.env, session.id).start({
    sessionId: session.id,
    rootFolderId: session.driveRootFolderId,
    templateFolderId: session.templateFolderId ?? '',
    boards,
    startedBy: user.email,
  });
  if (!started) return c.json({ error: 'Board folders are already being created for this session.' }, 409);
  return c.json({ run, templateFolderSet: Boolean(session.templateFolderId) } satisfies BoardFoldersResponse);
});

export default boardFolders;

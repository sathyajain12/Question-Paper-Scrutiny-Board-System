/**
 * Exam Sessions → "Create board folders" (admin only), for the session being
 * worked in. GET reports the last run; POST starts one. Only boards that are
 * scheduled — the HoD has chosen a date — get a folder; running it again
 * later picks up the boards scheduled since. The run itself is the
 * BoardFolderJob (folder-access/board-folders.ts). It works in Drive and Docs
 * as the office account — creating folders, copying templates, filling in
 * Forms 124 and 126 — and shares nothing and sends no email.
 */
import { Hono } from 'hono';
import type { BoardFoldersResponse, BoardSummary, SessionUser } from '@shared/types';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import { getRepo, usingFixtures } from '../repositories';
import { officeDriveToken } from '../notifications/gmail';
import { scheduledBoards } from '../folder-access/board-folders';
import { HOD_MAPPING_TAB, formFields, hodMappingProblem, hodProgrammes } from '../folder-access/board-forms';
import { getAccessToken } from '../google/sa-token';
import { batchGet } from '../google/sheets-client';

const boardFolders = new Hono<Env>();
boardFolders.use('*', requireRole('admin'));

function job(env: Env['Bindings'], sessionId: string) {
  return env.BOARD_FOLDER_JOB.get(env.BOARD_FOLDER_JOB.idFromName(sessionId));
}

async function sessionBoards(env: Env['Bindings'], user: SessionUser): Promise<BoardSummary[]> {
  return (await getRepo(env)).listBoards(user);
}

boardFolders.get('/', async (c) => {
  const session = c.get('examSession');
  if (!session) {
    return c.json({ run: null, templateFolderSet: false, scheduledBoards: 0, totalBoards: 0 } satisfies BoardFoldersResponse);
  }
  const [run, boards] = await Promise.all([job(c.env, session.id).status(), sessionBoards(c.env, c.get('user'))]);
  return c.json({
    run,
    templateFolderSet: Boolean(session.templateFolderId),
    scheduledBoards: scheduledBoards(boards).length,
    totalBoards: boards.length,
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
  const all = await (await getRepo(c.env)).listBoardDetails();

  // The forms' programme names: the workbook's HoD_Mapping tab. If it cannot
  // be read the folders are still made; the forms keep <Programme_name> and
  // the run says why.
  const notes: string[] = [];
  let programmes = new Map<string, string>();
  try {
    const token = await getAccessToken(c.env.CACHE, {
      clientEmail: c.env.GOOGLE_SA_EMAIL,
      privateKey: c.env.GOOGLE_SA_PRIVATE_KEY,
    });
    const rows = (await batchGet(c.env.SPREADSHEET_ID, token, [HOD_MAPPING_TAB]))[HOD_MAPPING_TAB] ?? [];
    const problem = hodMappingProblem(rows);
    if (problem) notes.push(`${problem} The forms' programme was left as <Programme_name>.`);
    programmes = hodProgrammes(rows);
  } catch (error) {
    console.error('[BoardFolders] HoD_Mapping not read:', error);
    notes.push(`The workbook's ${HOD_MAPPING_TAB} tab could not be read, so the forms' programme was left as <Programme_name>.`);
  }

  // Each board's forms are filled from its details as they stand now.
  const boards = scheduledBoards(all).map((b) => ({
    department: b.department,
    degreeShort: b.degreeShort,
    form: formFields(b, session.examPeriod, programmes.get(b.department)),
  }));
  if (boards.length === 0) {
    return c.json({ error: 'No board is scheduled yet — folders are created once a HoD has chosen a date.' }, 400);
  }

  const { started, run } = await job(c.env, session.id).start({
    sessionId: session.id,
    rootFolderId: session.driveRootFolderId,
    templateFolderId: session.templateFolderId ?? '',
    boards,
    notes,
    startedBy: user.email,
  });
  if (!started) return c.json({ error: 'Board folders are already being created for this session.' }, 409);
  return c.json({
    run,
    templateFolderSet: Boolean(session.templateFolderId),
    scheduledBoards: boards.length,
    totalBoards: all.length,
  } satisfies BoardFoldersResponse);
});

export default boardFolders;

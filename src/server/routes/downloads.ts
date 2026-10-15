/**
 * Streamed ZIP of a board's QPSB folder (docs/ARCHITECTURE.md §9).
 *
 * Deliberately NOT the old base64-in-memory approach: a Worker has ~128 MB
 * and a CPU ceiling. Store-only (no compression) keeps CPU near zero, which
 * costs nothing since PDFs and DOCX are already compressed. See lib/zip.ts.
 */
import { Hono } from 'hono';
import type { Env } from '../env';
import { requireBoardAccess, requireRole } from '../middleware/auth';
import { getDriveRepo, getRepo } from '../repositories';
import { safeFilename } from '../lib/zip';

const downloads = new Hono<Env>();

/**
 * Admin-only, for any scheduled board — open or closed.
 *
 * Admin-only matters: closing a board (or the overdue rule) takes away
 * everyone's Drive access, so handing a HoD a download would undo it. The
 * office needs the papers at any point — to review them before the board is
 * closed, and for its records after.
 */
downloads.get('/qpsb', requireRole('admin'), requireBoardAccess, async (c) => {
  const boardId = c.req.query('boardId')!;

  const repo = await getRepo(c.env);
  const board = await repo.getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);

  if (board.status !== 'Locked') {
    return c.json({ error: 'The folder can be downloaded once the board is scheduled.' }, 409);
  }

  const drive = await getDriveRepo(c.env);
  const archive = await drive.streamArchive(boardId);

  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: c.get('user').email,
    action: 'download_archive',
    boardId,
    beforeJson: '{}',
    afterJson: JSON.stringify({ board: board.department }),
  });

  const filename = safeFilename(board.department);

  return new Response(archive, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}.zip"`,
      // The length is unknown until the last byte, so the browser shows an
      // indeterminate progress bar rather than a wrong one.
      'Cache-Control': 'no-store',
    },
  });
});

export default downloads;

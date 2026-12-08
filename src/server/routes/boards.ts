/**
 * Board lifecycle endpoints (docs/ARCHITECTURE.md §8).
 *
 * Note the shape: the client sends `boardId` only. Department, degree and
 * programme are resolved server-side from the board row, so a HoD cannot
 * act on another department by editing the payload.
 *
 * Phase 3 will route the mutations through the BoardLock Durable Object;
 * today the repository performs the version check directly.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { Env } from '../env';
import { requireRole, requireBoardAccess } from '../middleware/auth';
import { getDriveRepo, getRepo } from '../repositories';
import { findAccess } from '../access';
import {
  notifyBoardApproved,
  notifyBoardClosed,
  notifyBoardRejected,
  notifyBoardSubmitted,
  notifyChangesIncorporated,
  notifyChangesRequested,
  notifyDatesOffered,
  notifyFilesComplete,
  notifyScheduleConfirmed,
  runDeadlineReminders,
  sendAppointmentLetter,
} from '../notifications/board-notifications';
import {
  acknowledgeChangesSchema,
  approveBoardSchema,
  closeBoardSchema,
  confirmScheduleSchema,
  offerDatesSchema,
  rejectBoardSchema,
  requestChangesSchema,
  setBoardDetailsSchema,
  editMembersSchema,
  reopenBoardSchema,
  submitConstitutionSchema,
} from '@shared/schemas/board';
import { filesOverdue } from '@shared/domain/board-overdue';
import { dayOptions, fixedNumberOfDays, maxOfferedDates } from '@shared/domain/board-days';
import type { ClosedBoardRecord } from '@shared/types';
import type { AuditEntry } from '../repositories/types';
import {
  officeAddresses,
  removeBoardAccess,
  restoreBoardAccess,
  restoreForChanges,
  revokeOnSubmit,
} from '../folder-access/schedule';
import { requestFinalCopy, runFinalCopy } from '../folder-access/final-copy';

const boards = new Hono<Env>();

/**
 * Send a notification without making the caller wait for the mail provider.
 *
 * The board has already changed by the time we get here, so the user should
 * get their response now; `waitUntil` keeps the worker alive for the send.
 * The fallback covers runtimes that expose no execution context — the
 * notification helpers swallow their own errors, so a floating promise here
 * cannot produce an unhandled rejection.
 */
/** Compares passwords by their SHA-256 digests, so timing reveals nothing. */
async function samePassword(given: string, expected: string): Promise<boolean> {
  const digest = async (s: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function inBackground(c: Context<Env>, work: Promise<void>): void {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work;
  }
}

/**
 * Admin: which HoDs the daily deadline check would remind today. Never sends —
 * it is how the reminders are checked before (and after) switching them on.
 */
/**
 * Admin: rewrite the workbook's QPSB_Folder tab now, instead of waiting for
 * the next board change — e.g. after the office cleared it for a new
 * session. Writes only that tab and sends nothing.
 */
boards.post('/qpsb-folder-sheet', requireRole('admin'), async (c) => {
  try {
    const rows = await (await getRepo(c.env)).rewriteQpsbFolderSheet();
    return c.json({ rows });
  } catch (error) {
    console.error('[QPSB_Folder] Rewrite failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    return c.json({ error: `The QPSB_Folder tab could not be written: ${message}` }, 502);
  }
});

boards.get('/reminders/preview', requireRole('admin'), async (c) => {
  const repo = await getRepo(c.env);
  return c.json(await runDeadlineReminders(c.env, repo, { dryRun: true }));
});

/** Role-scoped list + dashboard counts, in one round trip. */
/**
 * De-shared Boards: every closed board, with when and by whom it was closed,
 * who lost access to its folder, and who got the acknowledgement email — all
 * read from the audit trail, so boards closed earlier appear too.
 */
boards.get('/closed', requireRole('admin'), async (c) => {
  const repo = await getRepo(c.env);
  const [summaries, audit] = await Promise.all([
    repo.listBoards(c.get('user')),
    repo.auditByActions(['closeBoard', 'deshare_folder', 'notify_hod_board_closed', 'board_closed_emails']),
  ]);

  // Oldest first, so the last entry per board and action wins.
  const latest = new Map<string, AuditEntry>();
  for (const entry of audit) latest.set(`${entry.boardId}|${entry.action}`, entry);
  const get = (boardId: string, action: string) => latest.get(`${boardId}|${action}`);
  const parse = <T,>(json: string): Partial<T> => {
    try {
      return JSON.parse(json) as Partial<T>;
    } catch {
      return {};
    }
  };

  const records: ClosedBoardRecord[] = summaries
    .filter((b) => b.closed)
    .map((board) => {
      const closed = get(board.boardId, 'closeBoard');
      const deshare = get(board.boardId, 'deshare_folder');
      const emails = get(board.boardId, 'board_closed_emails');
      const triggered = get(board.boardId, 'notify_hod_board_closed');
      const d = deshare ? parse<NonNullable<ClosedBoardRecord['deshare']>>(deshare.afterJson) : null;
      const e = emails ? parse<NonNullable<ClosedBoardRecord['emails']>>(emails.afterJson) : null;
      return {
        board,
        closedAt: closed?.timestamp ?? null,
        closedBy: closed?.actorEmail ?? null,
        deshare: deshare
          ? { at: deshare.timestamp, folderName: d?.folderName ?? '', removed: d?.removed ?? [], failed: d?.failed ?? [] }
          : null,
        emails: emails
          ? { at: emails.timestamp, sent: e?.sent ?? [], failed: e?.failed ?? [] }
          : triggered
            ? { at: triggered.timestamp, sent: null, failed: [] }
            : null,
      };
    })
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));

  return c.json({ boards: records });
});

boards.get('/', async (c) => {
  const user = c.get('user');
  const repo = await getRepo(c.env);

  const [items, counts] = await Promise.all([
    repo.listBoards(user),
    repo.countByStatus(user),
  ]);

  return c.json({ boards: items, counts });
});

boards.get('/:boardId', requireBoardAccess, async (c) => {
  const repo = await getRepo(c.env);
  const board = await repo.getBoard(c.req.param('boardId'));
  if (!board) return c.json({ error: 'Board not found' }, 404);

  // The picker needs the department's faculty alongside the board.
  const faculty = await repo.listFaculty(board.department);
  return c.json({ board, faculty });
});

// ── Mutations ────────────────────────────────────────────────────────

boards.post(
  '/:boardId/constitution',
  requireBoardAccess,
  requireRole('hod'),
  zValidator('json', submitConstitutionSchema),
  async (c) => {
    const { facultyEmails, version } = c.req.valid('json');
    const user = c.get('user');
    const repo = await getRepo(c.env);
    const board = await repo.submitConstitution(
      c.req.param('boardId'),
      user,
      facultyEmails,
      version,
    );

    inBackground(c, notifyBoardSubmitted(c.env, board, user));
    return c.json({ board });
  },
);

boards.post(
  '/:boardId/approve',
  requireRole('admin'),
  zValidator('json', approveBoardSchema),
  async (c) => {
    // The approval password (secret APPROVE_PASSWORD) is checked here, so a
    // board cannot be approved without it whatever the browser sends.
    const expected = c.env.APPROVE_PASSWORD ?? '';
    if (!expected || !(await samePassword(c.req.valid('json').password, expected))) {
      return c.json({ error: 'Incorrect approval password.' }, 403);
    }

    const repo = await getRepo(c.env);
    const board = await repo.approve(
      c.req.param('boardId'),
      c.get('user'),
      c.req.valid('json').version,
    );

    inBackground(c, notifyBoardApproved(c.env, repo, board));
    return c.json({ board });
  },
);

boards.post(
  '/:boardId/reject',
  requireRole('admin'),
  zValidator('json', rejectBoardSchema),
  async (c) => {
    const { reason, version } = c.req.valid('json');
    const repo = await getRepo(c.env);
    const board = await repo.reject(
      c.req.param('boardId'),
      c.get('user'),
      reason,
      version,
    );

    inBackground(c, notifyBoardRejected(c.env, repo, board, reason));
    return c.json({ board });
  },
);

boards.post(
  '/:boardId/dates',
  requireRole('admin'),
  zValidator('json', offerDatesSchema),
  async (c) => {
    const { dates, version } = c.req.valid('json');
    const repo = await getRepo(c.env);

    // In a supplementary: up to three dates for a board of up to three
    // courses, two for a larger one (board-days.ts).
    const current = await repo.getBoard(c.req.param('boardId'));
    const max = maxOfferedDates(current?.courses.length ?? 0, c.get('examSession')?.supplementary);
    if (dates.length > max) {
      return c.json(
        { error: `Offer at most ${max} ${max === 1 ? 'date' : 'dates'} for this board.` },
        400,
      );
    }

    const board = await repo.offerDates(
      c.req.param('boardId'),
      c.get('user'),
      dates,
      version,
    );

    inBackground(c, notifyDatesOffered(c.env, repo, board, dates));
    return c.json({ board });
  },
);

boards.post(
  '/:boardId/schedule',
  requireBoardAccess,
  requireRole('hod'),
  zValidator('json', confirmScheduleSchema),
  async (c) => {
    const { dates, time, version } = c.req.valid('json');
    const user = c.get('user');
    const repo = await getRepo(c.env);

    // A small board in a supplementary session runs one day, whatever the
    // request says — the picker offers no choice there either.
    // A larger one may run at most two days there (board-days.ts).
    const supplementary = c.get('examSession')?.supplementary;
    const current = await repo.getBoard(c.req.param('boardId'));
    const numberOfDays =
      fixedNumberOfDays(current?.courses.length ?? 0, supplementary) ??
      c.req.valid('json').numberOfDays;
    if (!dayOptions(supplementary).includes(numberOfDays)) {
      return c.json({ error: `Choose ${dayOptions(supplementary).join(' or ')} days.` }, 400);
    }

    const board = await repo.confirmSchedule(
      c.req.param('boardId'),
      user,
      dates,
      time,
      version,
      numberOfDays,
    );

    inBackground(c, notifyScheduleConfirmed(c.env, board, user, dates, time));
    return c.json({ board });
  },
);

boards.post(
  '/:boardId/notify-admin',
  requireBoardAccess,
  requireRole('hod'),
  async (c) => {
    const boardId = c.req.param('boardId');
    const user = c.get('user');

    const repo = await getRepo(c.env);

    // Recorded on the board, not only in the log: this is what stops the
    // overdue clock the admin portal reads (shared/domain/board-overdue.ts).
    const board = await repo.markFilesComplete(boardId, user);

    inBackground(c, notifyFilesComplete(c.env, board, user));
    // Submitted: the folder goes to the office for scrutiny — access is removed
    // now, with the "submitted — under scrutiny" email — and its "5) Final
    // Submission" folder is copied into the office's folder (recorded first,
    // so the 10-minute check finishes it if this run is cut short).
    await requestFinalCopy(c.env, repo, boardId, user);
    inBackground(c, revokeOnSubmit(c.env, repo, boardId, user).then(() => runFinalCopy(c.env, repo, boardId)));

    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: user.email,
      action: 'notify_admin_files_complete',
      boardId,
      beforeJson: JSON.stringify({ notified: false }),
      afterJson: JSON.stringify({ notified: true }),
    });

    return c.json({ board, success: true, message: 'Admin notified that files are complete.' });
  }
);

/** Admin flags the post-QPSB files for correction — only once the board is Locked. */
boards.post(
  '/:boardId/request-changes',
  requireRole('admin'),
  zValidator('json', requestChangesSchema),
  async (c) => {
    const repo = await getRepo(c.env);
    const boardId = c.req.param('boardId');
    const board = await repo.requestChanges(boardId, c.get('user'), c.req.valid('json').version);

    // The folder is shared again first, so the HoD has it when the email lands.
    inBackground(
      c,
      restoreForChanges(c.env, repo, boardId, c.get('user')).then((reopened) =>
        notifyChangesRequested(c.env, repo, board, reopened),
      ),
    );
    return c.json({ board });
  },
);

/** HoD confirms the flagged corrections are done, clearing the flag and notifying admin. */
boards.post(
  '/:boardId/changes-incorporated',
  requireBoardAccess,
  requireRole('hod'),
  zValidator('json', acknowledgeChangesSchema),
  async (c) => {
    const boardId = c.req.param('boardId');
    const user = c.get('user');
    const repo = await getRepo(c.env);

    const board = await repo.acknowledgeChanges(
      boardId,
      user,
      c.req.valid('json').version,
    );

    inBackground(c, notifyChangesIncorporated(c.env, board, user));
    // Submitted again: back to the office, access removed with the same email,
    // and the final-submission copy made afresh (replacing the earlier one).
    await requestFinalCopy(c.env, repo, boardId, user);
    inBackground(c, revokeOnSubmit(c.env, repo, boardId, user).then(() => runFinalCopy(c.env, repo, boardId)));
    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: user.email,
      action: 'notify_admin_changes_incorporated',
      boardId,
      beforeJson: JSON.stringify({ notified: false }),
      afterJson: JSON.stringify({ notified: true }),
    });

    return c.json({ board });
  },
);

/**
 * Admin closes the board after the QPSB session — revokes Drive access and
 * notifies the HoD. Irreversible; the mock repository rejects a second call.
 *
 * Real Drive permission revocation is not modeled yet (see
 * repositories/drive.ts) — this records the decision so the workflow is
 * wired end-to-end, and the live repository can call Drive's permissions API
 * from this same handler once that lands.
 */
boards.post(
  '/:boardId/close',
  requireRole('admin'),
  zValidator('json', closeBoardSchema),
  async (c) => {
    const boardId = c.req.param('boardId');
    const user = c.get('user');
    const repo = await getRepo(c.env);

    const board = await repo.closeBoard(boardId, user, c.req.valid('json').version);

    // Awaited, not backgrounded: the admin needs to know whether the folder
    // was actually de-shared. A failure here does not undo the close — the
    // "De-share again" action retries it.
    const deshare = await deshareFolder(c, boardId);

    inBackground(c, notifyBoardClosed(c.env, repo, board));
    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: user.email,
      action: 'notify_hod_board_closed',
      boardId,
      beforeJson: JSON.stringify({ notified: false }),
      afterJson: JSON.stringify({ notified: true }),
    });

    return c.json({ board, deshare });
  },
);

/**
 * Admin enters a board the HoD agreed with the office outside the portal.
 * The chairperson must be a HoD of this board's department on the access
 * list — their name comes from there. No notification is sent: everyone has
 * already agreed it, and the appointment letter is sent separately.
 */
boards.post(
  '/:boardId/details',
  requireRole('admin'),
  zValidator('json', setBoardDetailsSchema),
  async (c) => {
    const boardId = c.req.param('boardId');
    const input = c.req.valid('json');
    const repo = await getRepo(c.env);

    const current = await repo.getBoard(boardId);
    if (!current) return c.json({ error: 'Board not found' }, 404);

    const chair = await findAccess(c.env, input.chairpersonEmail);
    if (!chair || chair.role !== 'hod' || !chair.departments.includes(current.department)) {
      return c.json(
        { error: `${input.chairpersonEmail} is not a HoD of ${current.department} on Users & Access.` },
        409,
      );
    }

    const board = await repo.setBoardDetails(
      boardId,
      c.get('user'),
      {
        chairperson: { email: chair.email, name: chair.name || chair.email },
        facultyEmails: input.facultyEmails,
        dates: input.dates,
        time: input.time,
        numberOfDays: input.numberOfDays,
        campuses: input.campuses,
      },
      input.version,
    );
    return c.json({ board });
  },
);

/**
 * Admin: "Copy again" — makes the final-submission copy afresh (replacing an
 * earlier one), e.g. after it failed or the HoD fixed a file by hand.
 */
boards.post('/:boardId/final-copy', requireRole('admin'), async (c) => {
  const boardId = c.req.param('boardId');
  const repo = await getRepo(c.env);
  if (!(await repo.getBoard(boardId))) return c.json({ error: 'Board not found' }, 404);
  if (!(c.env.FINAL_COPY_FOLDER_ID ?? '').trim()) {
    return c.json({ error: 'No office folder is set for the final-submission copy yet.' }, 409);
  }
  await requestFinalCopy(c.env, repo, boardId, c.get('user'));
  inBackground(c, runFinalCopy(c.env, repo, boardId));
  return c.json({ board: await repo.getBoard(boardId) });
});

/**
 * Admin: reopen the board for the HoD to constitute again (any stage before
 * it is closed). Members, approval and schedule are cleared.
 * Sends no email.
 */
boards.post('/:boardId/reopen', requireRole('admin'), zValidator('json', reopenBoardSchema), async (c) => {
  const repo = await getRepo(c.env);
  const board = await repo.reopenForReconstitution(c.req.param('boardId'), c.get('user'), c.req.valid('json').version);
  return c.json({ board });
});

/**
 * Admin: change only who is on the board — remove (or add) a member at any
 * stage before it is closed, without touching its status, dates or time.
 * Sends no email; resend the appointment letter if it already went out.
 */
boards.post('/:boardId/members', requireRole('admin'), zValidator('json', editMembersSchema), async (c) => {
  const input = c.req.valid('json');
  const repo = await getRepo(c.env);
  const board = await repo.setMembers(c.req.param('boardId'), c.get('user'), input.facultyEmails, input.version);
  return c.json({ board });
});

/**
 * "Lock folder": everyone who can edit the board's Drive folder becomes a
 * viewer — the office and the portal keep editing. Admin-only, manual, sends
 * no email, and audited with exactly who changed.
 */
boards.post('/:boardId/lock-folder', requireRole('admin'), async (c) => {
  const boardId = c.req.param('boardId');
  const repo = await getRepo(c.env);
  const before = await repo.getBoard(boardId);
  if (!before) return c.json({ error: 'Board not found' }, 404);

  const drive = await getDriveRepo(c.env);
  // Past due: access is removed altogether, not just made view-only.
  if (filesOverdue(before)) {
    const { board, removal } = await removeBoardAccess(c.env, repo, drive, boardId, c.get('user'));
    return c.json({ board, removal });
  }

  const result = await drive.restrictToView(boardId, officeAddresses(c.env));

  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: c.get('user').email,
    action: 'lock_folder',
    boardId,
    beforeJson: '{}',
    afterJson: JSON.stringify(result),
  });
  // Recorded as locked only when every editor was switched; otherwise the
  // admin sees who failed and can try again.
  // Locking again (someone was given edit back by hand) adds to the list,
  // so a later unlock still restores everyone the portal ever locked.
  // At night the nightly lock already made most of them viewers: the
  // admin's lock takes them over, so 9 AM leaves the folder locked.
  const night = before.nightLock?.folderId === result.folderId ? before.nightLock.editors : [];
  const earlier = [
    ...(before.folderLock?.folderId === result.folderId ? before.folderLock.editors : []),
    ...night,
  ];
  const editors = [
    ...earlier,
    ...result.editors.filter((e) => !earlier.some((x) => x.permissionId === e.permissionId)),
  ];
  const board =
    result.failed.length === 0
      ? await repo.updateFolderAccess(boardId, c.get('user'), 'lockFolder', {
          folderLock: { folderId: result.folderId, editors },
          folderLockedAt: new Date().toISOString(),
          nightLock: null,
        })
      : await repo.getBoard(boardId);
  return c.json({ board, lock: result });
});

/**
 * Unlock: everyone the lock turned into a viewer becomes an editor again —
 * exactly those people, nobody else. Admin-only, sends no email, audited.
 */
boards.post('/:boardId/unlock-folder', requireRole('admin'), async (c) => {
  const boardId = c.req.param('boardId');
  const repo = await getRepo(c.env);
  const board = await repo.getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);

  const drive = await getDriveRepo(c.env);
  // Access removed for being overdue: share it again with exactly those people.
  if (board.accessRemoval) {
    return c.json(await restoreBoardAccess(repo, drive, boardId, c.get('user')));
  }
  if (!board.folderLock) return c.json({ error: 'This folder is not locked by the portal.' }, 409);

  const result = await drive.restoreEditors(board.folderLock.folderId, board.folderLock.editors);

  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: c.get('user').email,
    action: 'unlock_folder',
    boardId,
    beforeJson: JSON.stringify(board.folderLock),
    afterJson: JSON.stringify(result),
  });
  // Stays locked if anyone could not be restored, so unlocking can be retried.
  const updated =
    result.failed.length === 0 ? await repo.markFolderLocked(boardId, c.get('user'), null) : board;
  return c.json({ board: updated, unlock: result });
});

/**
 * "Revoke access": removes everyone's access to the board's folder now (the
 * office keeps it), whatever the deadline — recorded exactly, so "Restore
 * access" gives it back. Admin-only; emails the HoD and members (removeBoardAccess); audited.
 */
boards.post('/:boardId/revoke-access', requireRole('admin'), async (c) => {
  const boardId = c.req.param('boardId');
  const repo = await getRepo(c.env);
  const board = await repo.getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);
  // Allowed when already revoked too: it catches anyone shared in by hand
  // since, adding them to what "Restore access" gives back. No email either way.

  const drive = await getDriveRepo(c.env);
  const { board: updated, removal } = await removeBoardAccess(c.env, repo, drive, boardId, c.get('user'), 'manual');
  return c.json({ board: updated, removal });
});

/**
 * De-share a closed board's folder again — for a close whose de-share failed
 * (before the service account had Editor access, say), or for access someone
 * re-added by hand afterwards.
 */
boards.post('/:boardId/deshare', requireRole('admin'), async (c) => {
  const boardId = c.req.param('boardId');
  const repo = await getRepo(c.env);
  const board = await repo.getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);
  if (!board.closed) {
    return c.json({ error: 'Close the board first — de-sharing is part of closing it.' }, 409);
  }
  return c.json({ board, deshare: await deshareFolder(c, boardId) });
});

/**
 * Removes everyone from the board's Drive folder except the office and the
 * portal's own account, and records who lost access in the audit trail.
 */
async function deshareFolder(c: Context<Env>, boardId: string) {
  const keep = [
    c.env.GOOGLE_SA_EMAIL,
    c.env.MAIL_SENDER,
    ...(c.env.ADMIN_EMAILS ?? '').split(','),
  ];
  try {
    const drive = await getDriveRepo(c.env);
    const result = await drive.revokeAccess(boardId, keep);
    const repo = await getRepo(c.env);
    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: c.get('user').email,
      action: 'deshare_folder',
      boardId,
      beforeJson: '{}',
      afterJson: JSON.stringify(result),
    });
    return { ok: true as const, ...result };
  } catch (error) {
    console.error(`[Drive] De-sharing ${boardId} failed`, error);
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : 'De-sharing the folder failed.',
    };
  }
}

/**
 * Send the appointment letter to the chairperson and members.
 *
 * Deliberately not fire-and-forget: pressing this button has no effect other
 * than the email, so the admin has to be told whether it actually went. The
 * board must be Locked — the letter states the date, and a board without a
 * confirmed schedule has none to state.
 */
boards.post('/:boardId/appointment-email', requireRole('admin'), async (c) => {
  const repo = await getRepo(c.env);
  const board = await repo.getBoard(c.req.param('boardId'));
  if (!board) return c.json({ error: 'Board not found' }, 404);

  if (board.status !== 'Locked') {
    return c.json(
      {
        error: `The appointment letter can only be sent once the board is Locked. This board is ${board.status}.`,
      },
      409,
    );
  }

  // "Check letter": every condition, plus the Gmail connection, with no send.
  if (c.req.query('check') === '1') {
    const check = await sendAppointmentLetter(c.env, repo, board, { dryRun: true });
    return c.json({
      sent: false,
      checked: true,
      ready: Boolean(check.ready),
      recipients: check.recipients,
      preview: check.preview ?? null,
      message: check.ready
        ? `Ready — the letter would go to ${check.recipients.length} recipient(s), with the office copied` +
          (check.directors?.length
            ? ` and the Director(s) ${check.directors.join(', ')}.`
            : '. No Director would be copied — tick the campus in Set board details.') +
          ' Nothing was sent.'
        : `Would not send: ${check.reason}`,
    });
  }

  // "Send edited letter": the subject and body the office changed in the
  // preview. Recipients are always worked out here, never taken from the body.
  const body = (await c.req.json().catch(() => ({}))) as { subject?: unknown; html?: unknown };
  const edited =
    typeof body.subject === 'string' && body.subject.trim() && typeof body.html === 'string' && body.html.trim()
      ? { subject: body.subject.trim().slice(0, 300), html: body.html.slice(0, 200_000) }
      : undefined;

  const result = await sendAppointmentLetter(c.env, repo, board, { edited });

  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: c.get('user').email,
    action: 'send_appointment_email',
    boardId: board.boardId,
    beforeJson: JSON.stringify({ sent: false }),
    // The reason is kept so a failed send can be diagnosed from the audit
    // trail, without anyone pressing the button again.
    afterJson: JSON.stringify({ sent: result.sent, recipients: result.recipients, reason: result.reason ?? null }),
  });

  if (!result.sent) {
    return c.json({ sent: false, recipients: result.recipients, message: result.reason }, 200);
  }

  return c.json({
    sent: true,
    recipients: result.recipients,
    message: `Appointment letter sent to ${result.recipients.length} recipient(s).`,
  });
});

export default boards;


/**
 * Automatic folder access for scheduled boards, run by the cron every
 * 10 minutes (wrangler.jsonc "triggers"):
 *
 *   Overdue — once the files are past due (domain/board-overdue.ts), everyone
 *     except the office loses access to the board's folder, editors and
 *     viewers alike, and is emailed (notifyAccessRevoked). An admin can give
 *     it back ("Restore access") for 24 hours: if the files are still not
 *     confirmed complete by then, access is removed and the email sent again.
 *
 * The nightly view-only lock (6 PM – 9 AM) has been withdrawn. Any folder a
 * night lock left view-only gets edit access back on the next run, and no
 * new night locks are made. An admin's own "Lock folder" is never undone.
 *
 * Each run applies whatever has not happened yet, so a missed or failed run
 * is caught up by the next one. Off unless FOLDER_ACCESS_SCHEDULE is "true".
 */
import type { BoardSummary, SessionUser } from '@shared/types';
import { accessRemovalAt } from '@shared/domain/board-overdue';
import type { Env } from '../env';
import type { BoardRepo, DriveRepo } from '../repositories';
import { getDriveRepo } from '../repositories';
import { notifyAccessRevoked } from '../notifications/board-notifications';
import type * as templates from '../notifications/templates';

const SYSTEM: SessionUser = { email: 'system@folder-access', name: 'Folder access', role: 'admin', departments: [] };

export interface AccessPlan {
  /** Overdue: remove all access. */
  remove: string[];
  /** Left view-only by the withdrawn night lock: give edit back. */
  releaseNightLock: string[];
}

/** What this run should do, from the boards and the time alone. */
export function accessPlan(boards: BoardSummary[], now: Date): AccessPlan {
  const plan: AccessPlan = { remove: [], releaseNightLock: [] };

  for (const b of boards) {
    // At the due moment, or 24 hours after an admin's restore — the same
    // moment the Overdue Boards page shows (accessRemovalAt).
    const removeAt = accessRemovalAt(b);
    if (removeAt && now.getTime() >= removeAt.getTime()) {
      plan.remove.push(b.boardId);
      continue;
    }
    if (b.nightLocked) plan.releaseNightLock.push(b.boardId);
  }
  return plan;
}

/** Who always keeps access: the office and the portal's own accounts. */
export function officeAddresses(env: Env['Bindings']): string[] {
  return [env.GOOGLE_SA_EMAIL, env.MAIL_SENDER, ...(env.ADMIN_EMAILS ?? '').split(',')]
    .map((e) => (e ?? '').trim())
    .filter(Boolean);
}

/**
 * Why a folder's access is removed — it decides which email goes out:
 *   timeOver  — the board's time ran out (the 10-minute check);
 *   submitted — the HoD submitted the board ("Work Done" / "Changes Fixed");
 *   manual    — an admin pressed "Revoke access" / "Revoke again" (emailed;
 *               the plain "access revoked" version).
 */
type RevokeReason = templates.RevokeReason | 'manual';

/** Removes everyone's access but the office's, and records exactly what. */
export async function removeBoardAccess(
  env: Env['Bindings'],
  repo: BoardRepo,
  drive: DriveRepo,
  boardId: string,
  actor: SessionUser,
  reason: RevokeReason = 'timeOver',
) {
  const board = await repo.getBoard(boardId);
  if (!board) throw new Error(`Board not found: ${boardId}`);

  // Viewers only because a portal lock made them so go back as editors.
  const wasEditor = [...(board.folderLock?.editors ?? []), ...(board.nightLock?.editors ?? [])].map(
    (e) => e.permissionId,
  );
  const removal = await drive.removeAccess(boardId, officeAddresses(env), wasEditor);

  // Removing again (someone was re-shared by hand) adds to what is recorded.
  const earlier = board.accessRemoval?.folderId === removal.folderId ? board.accessRemoval.removed : [];
  const removed = [...earlier, ...removal.removed.filter((r) => !earlier.some((e) => e.who === r.who))];

  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: actor.email,
    action: 'remove_folder_access',
    boardId,
    beforeJson: '{}',
    afterJson: JSON.stringify(removal),
  });
  const updated = await repo.updateFolderAccess(boardId, actor, 'removeFolderAccess', {
    accessRemoval: { folderId: removal.folderId, removed },
    accessRemovedAt: new Date().toISOString(),
    accessRestoredAt: null,
    // Their edit access is in `removed` now; nothing is left for these to restore.
    folderLock: null,
    folderLockedAt: null,
    nightLock: null,
  });
  // Emailed on each automatic removal — including the one 24 hours after an
  // admin's restore — but not when the 10-minute check removes again while
  // still removed. An admin's "Revoke access" / "Revoke again" always emails.
  // An admin's revoke says only that access is revoked ("byOffice").
  if (reason === 'manual') {
    await notifyAccessRevoked(env, repo, updated, 'byOffice');
  } else if (!board.accessRemovedAt) {
    await notifyAccessRevoked(env, repo, updated, reason);
  }
  return { board: updated, removal };
}

/**
 * The HoD submitted the board ("Work Done — Notify Admin", or "Changes Fixed"
 * after corrections): access to the folder goes at once, with the "submitted —
 * under scrutiny" email. Runs after the response; failures are logged, never
 * shown to the HoD, whose submission is already recorded.
 */
export async function revokeOnSubmit(env: Env['Bindings'], repo: BoardRepo, boardId: string, actor: SessionUser) {
  if (env.FOLDER_ACCESS_SCHEDULE !== 'true') return;
  try {
    const board = await repo.getBoard(boardId);
    if (!board || board.status !== 'Locked' || board.closed || board.accessRemovedAt) return;
    await removeBoardAccess(env, repo, await getDriveRepo(env), boardId, actor, 'submitted');
  } catch (error) {
    console.error(`[FolderAccess] Removing access on submit failed for ${boardId}:`, error);
  }
}

/**
 * The office asks for changes: the folder is shared again, as it was, so the
 * HoD and members can make them. No 24-hour limit applies — the board's files
 * are confirmed, so nothing removes it until the HoD submits again.
 */
export async function restoreForChanges(
  env: Env['Bindings'],
  repo: BoardRepo,
  boardId: string,
  actor: SessionUser,
): Promise<boolean> {
  if (env.FOLDER_ACCESS_SCHEDULE !== 'true') return false;
  try {
    const board = await repo.getBoard(boardId);
    if (!board?.accessRemoval) return false;
    const { unlock } = await restoreBoardAccess(repo, await getDriveRepo(env), boardId, actor);
    // Told "given back" only when everyone actually got it back.
    return unlock.failed.length === 0;
  } catch (error) {
    console.error(`[FolderAccess] Restoring access for changes failed for ${boardId}:`, error);
    return false;
  }
}

/** Admin: shares the folder again with exactly what the overdue rule removed. */
export async function restoreBoardAccess(repo: BoardRepo, drive: DriveRepo, boardId: string, actor: SessionUser) {
  const board = await repo.getBoard(boardId);
  if (!board?.accessRemoval) throw new Error(`Access to ${boardId} was not removed by the portal.`);

  const result = await drive.restoreAccess(board.accessRemoval.folderId, board.accessRemoval.removed);
  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: actor.email,
    action: 'restore_folder_access',
    boardId,
    beforeJson: JSON.stringify(board.accessRemoval),
    afterJson: JSON.stringify(result),
  });

  // Whoever could not be restored stays on the list, so pressing again retries them.
  const failed = new Set(result.failed.map((f) => f.who));
  const left = board.accessRemoval.removed.filter((r) => failed.has(r.who));
  const updated = await repo.updateFolderAccess(
    boardId,
    actor,
    'restoreFolderAccess',
    left.length === 0
      ? { accessRemoval: null, accessRemovedAt: null, accessRestoredAt: new Date().toISOString() }
      : { accessRemoval: { ...board.accessRemoval, removed: left } },
  );
  return { board: updated, unlock: result };
}

/** Gives edit back to everyone a (withdrawn) night lock made a viewer. */
async function releaseNightLock(repo: BoardRepo, drive: DriveRepo, boardId: string) {
  const board = await repo.getBoard(boardId);
  const lock = board?.nightLock;
  if (!board || !lock) return;

  // An admin locked the folder during the night: it stays locked, and their
  // Unlock restores these people too.
  if (board.folderLock) {
    const editors = [
      ...board.folderLock.editors,
      ...lock.editors.filter((e) => !board.folderLock!.editors.some((x) => x.permissionId === e.permissionId)),
    ];
    await repo.updateFolderAccess(boardId, SYSTEM, 'nightUnlockFolder', {
      folderLock: { ...board.folderLock, editors },
      nightLock: null,
    });
    return;
  }

  const result = await drive.restoreEditors(lock.folderId, lock.editors);
  await repo.appendAuditLog({
    timestamp: new Date().toISOString(),
    actorEmail: SYSTEM.email,
    action: 'night_unlock_folder',
    boardId,
    beforeJson: JSON.stringify(lock),
    afterJson: JSON.stringify(result),
  });
  // Kept when anyone failed, so the next run tries again.
  if (result.failed.length === 0) {
    await repo.updateFolderAccess(boardId, SYSTEM, 'nightUnlockFolder', { nightLock: null });
  }
}

/** One cron run. Returns the plan it worked through, for the log. */
export async function runFolderAccessSchedule(
  env: Env['Bindings'],
  repo: BoardRepo,
  now: Date = new Date(),
): Promise<AccessPlan | null> {
  if (env.FOLDER_ACCESS_SCHEDULE !== 'true') return null;

  const plan = accessPlan(await repo.listBoards(SYSTEM), now);
  if (!plan.remove.length && !plan.releaseNightLock.length) return plan;

  const drive = await getDriveRepo(env);
  // One board failing (a folder the portal cannot open, say) never stops the rest.
  async function each(ids: string[], label: string, work: (id: string) => Promise<unknown>) {
    for (const id of ids) {
      try {
        await work(id);
      } catch (error) {
        console.error(`[FolderAccess] ${label} failed for ${id}:`, error);
      }
    }
  }
  await each(plan.remove, 'remove', (id) => removeBoardAccess(env, repo, drive, id, SYSTEM));
  await each(plan.releaseNightLock, 'night-lock release', (id) => releaseNightLock(repo, drive, id));

  console.log(
    `[FolderAccess] removed: ${plan.remove.join(', ') || '—'}; ` +
      `night lock released: ${plan.releaseNightLock.join(', ') || '—'}`,
  );
  return plan;
}

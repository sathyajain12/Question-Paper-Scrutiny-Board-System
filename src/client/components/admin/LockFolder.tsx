import { useState } from 'react';
import { Lock, LockOpen, Moon, UserX } from 'lucide-react';
import type { BoardSummary } from '@shared/types';
import { filesOverdue } from '@shared/domain/board-overdue';
import { formatDateLong } from '@/lib/format';
import { useLockFolder, useRevokeAccess, useUnlockFolder } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

/**
 * One button that toggles the board's Drive folder:
 *   Lock   — everyone who can edit becomes a viewer (the office and the
 *            portal keep editing); the portal remembers exactly who. On an
 *            overdue board it removes everyone's access instead.
 *   Unlock — exactly those people get their access back, nobody else.
 * Manual, with a confirmation step each way, and it sends no email.
 *
 * The portal also does this by itself (server/folder-access/schedule.ts):
 * all access removed once overdue (and given back only by an admin).
 */
export function LockFolder({ board }: { board: BoardSummary }) {
  const lock = useLockFolder(board.boardId);
  const unlock = useUnlockFolder(board.boardId);
  const [confirming, setConfirming] = useState(false);

  const removed = Boolean(board.accessRemovedAt);
  const locked = Boolean(board.folderLockedAt);
  const overdue = filesOverdue(board);
  // Pressing the button gives access back when it is locked or removed.
  const restoring = removed || locked;
  const busy = lock.isPending || unlock.isPending;
  // Show the outcome of whichever was pressed last.
  const lastWasUnlock = (unlock.submittedAt ?? 0) > (lock.submittedAt ?? 0);
  const lockResult = !lastWasUnlock ? lock.data?.lock : undefined;
  const removalResult = !lastWasUnlock ? lock.data?.removal : undefined;
  const unlockResult = lastWasUnlock ? unlock.data?.unlock : undefined;
  const error = lastWasUnlock ? unlock.error : lock.error;

  function confirm() {
    const done = { onSettled: () => setConfirming(false) };
    if (restoring) unlock.mutate(undefined, done);
    else lock.mutate(undefined, done);
  }

  const pill = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold';

  return (
    <div className="space-y-2">
      {removed && (
        <p className={`${pill} bg-red-100 text-red-800`}>
          <UserX className="h-3.5 w-3.5" aria-hidden="true" />
          Folder access revoked · {formatDateLong(board.accessRemovedAt!.slice(0, 10))}
        </p>
      )}
      {locked && (
        <p className={`${pill} bg-slate-100 text-slate-700`}>
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Folder locked (view only) · {formatDateLong(board.folderLockedAt!.slice(0, 10))}
        </p>
      )}
      {board.nightLocked && !removed && !locked && (
        <p className={`${pill} bg-indigo-50 text-indigo-800`}>
          <Moon className="h-3.5 w-3.5" aria-hidden="true" />
          View only (old night lock) — edit access is being restored
        </p>
      )}

      {confirming ? (
        <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">
          <p>
            {removed ? (
              <>
                Everyone whose access was removed will get it back on the {board.department} folder, as
                it was, for <strong>24 hours</strong>. If the files are still not marked complete by
                then, access is removed again and the revoked email is sent again. No email is sent now.
              </>
            ) : locked ? (
              <>
                Everyone the lock changed to view only will get <strong>edit</strong> access to the{' '}
                {board.department} folder back. No email is sent.
              </>
            ) : overdue ? (
              <>
                This board is overdue: everyone except the office will <strong>lose all access</strong>{' '}
                to the {board.department} folder. The portal remembers who, so it can be restored. The
                HoD and members are emailed.
              </>
            ) : (
              <>
                Everyone who can <strong>edit</strong> the {board.department} folder will be changed to{' '}
                <strong>view only</strong>. The office keeps editing. No email is sent.
              </>
            )}
          </p>
          <div className="mt-2 flex gap-2">
            <Button variant={restoring ? 'primary' : 'danger'} loading={busy} onClick={confirm}>
              {removed ? 'Restore access' : locked ? 'Unlock folder' : overdue ? 'Remove access' : 'Lock folder'}
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          {restoring ? (
            <>
              <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
              {removed ? 'Restore access' : 'Unlock folder (restore editors)'}
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              {overdue ? 'Remove access (overdue)' : 'Lock folder (view only)'}
            </>
          )}
        </Button>
      )}

      {/* Overdue boards already offer "Remove access" above. Once revoked,
          "Revoke again" catches anyone shared in by hand since. */}
      {(removed || !overdue) && !confirming && <RevokeAccess board={board} again={removed} />}

      {error && <ErrorState error={error} />}

      {lockResult && (
        <div role="status" className="rounded-md bg-white px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
          {lockResult.changed.length > 0 ? (
            <p>
              “{lockResult.folderName}” locked — changed to view only: {lockResult.changed.join(', ')}.
            </p>
          ) : (
            lockResult.failed.length === 0 && (
              <p>“{lockResult.folderName}” locked — it had no other editors to change.</p>
            )
          )}
          {lockResult.failed.length > 0 && (
            <p className="mt-1 text-amber-800">
              Could not change {lockResult.failed.map((f) => `${f.who} (${f.reason})`).join('; ')}.
            </p>
          )}
        </div>
      )}

      {removalResult && (
        <div role="status" className="rounded-md bg-white px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
          {removalResult.removed.length > 0 ? (
            <p>
              Access to “{removalResult.folderName}” removed for:{' '}
              {removalResult.removed.map((r) => r.who).join(', ')}.
            </p>
          ) : (
            removalResult.failed.length === 0 && (
              <p>“{removalResult.folderName}” had nobody else to remove.</p>
            )
          )}
          {removalResult.failed.length > 0 && (
            <p className="mt-1 text-amber-800">
              Could not remove {removalResult.failed.map((f) => `${f.who} (${f.reason})`).join('; ')}.
            </p>
          )}
        </div>
      )}

      {unlockResult && (
        <div role="status" className="rounded-md bg-white px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
          {unlockResult.restored.length > 0 ? (
            <p>Access restored for: {unlockResult.restored.join(', ')}.</p>
          ) : (
            unlockResult.failed.length === 0 && <p>Done — there was nobody to restore.</p>
          )}
          {unlockResult.failed.length > 0 && (
            <p className="mt-1 text-amber-800">
              Could not restore {unlockResult.failed.map((f) => `${f.who} (${f.reason})`).join('; ')}.
              Press the button again to retry.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * "Revoke access": everyone but the office loses access to the folder now,
 * whatever the deadline. The portal records exactly who, so "Restore access"
 * gives it back. Confirmed first; the HoD and members are emailed.
 */
function RevokeAccess({ board, again = false }: { board: BoardSummary; again?: boolean }) {
  const revoke = useRevokeAccess(board.boardId);
  const [confirming, setConfirming] = useState(false);
  const result = revoke.data?.removal;

  return (
    <div className="space-y-2">
      {confirming ? (
        <div className="rounded-lg bg-red-50 p-3 text-xs text-red-900 ring-1 ring-red-200">
          <p>
            {again && <>Anyone given access by hand since it was revoked will lose it too. </>}
            Everyone except the office will <strong>lose all access</strong> to the {board.department}{' '}
            folder now. The portal remembers who, so it can be restored. The HoD and members are emailed.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="danger"
              loading={revoke.isPending}
              onClick={() => revoke.mutate(undefined, { onSettled: () => setConfirming(false) })}
            >
              {again ? 'Revoke again' : 'Revoke access'}
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          <UserX className="h-3.5 w-3.5" aria-hidden="true" />
          {again ? 'Revoke again' : 'Revoke access'}
        </Button>
      )}

      {revoke.error && <ErrorState error={revoke.error} />}

      {result && (
        <div role="status" className="rounded-md bg-white px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
          {result.removed.length > 0 ? (
            <p>
              Access to “{result.folderName}” revoked for: {result.removed.map((r) => r.who).join(', ')}.
            </p>
          ) : (
            result.failed.length === 0 && <p>“{result.folderName}” had nobody else to remove.</p>
          )}
          {result.failed.length > 0 && (
            <p className="mt-1 text-amber-800">
              Could not remove {result.failed.map((f) => `${f.who} (${f.reason})`).join('; ')}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

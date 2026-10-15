import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { BoardSummary } from '@shared/types';
import { useReopenBoard } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

/**
 * Admin: "Reopen for re-constitution" — the board goes back to Not Submitted
 * so its HoD can constitute it again from an empty member list.
 * Confirmed first; sends no email; folder access is not changed.
 */
export function ReopenBoard({ board }: { board: BoardSummary }) {
  const reopen = useReopenBoard(board.boardId);
  const [confirming, setConfirming] = useState(false);

  if (board.closed || board.status === 'NotSubmitted') return null;

  return (
    <div className="space-y-2">
      {confirming ? (
        <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">
          <p>
            {board.department} goes back to <strong>Not Submitted</strong> so the HoD can constitute it
            again from scratch. The member list is emptied, and approval, dates, time and &ldquo;files complete&rdquo; are
            cleared. Folder access is not changed and no email is sent &mdash; let the HoD know.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="danger"
              loading={reopen.isPending}
              onClick={() => reopen.mutate({ version: board.version }, { onSettled: () => setConfirming(false) })}
            >
              Reopen for re-constitution
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Reopen for re-constitution
        </Button>
      )}
      {reopen.error && <ErrorState error={reopen.error} />}
    </div>
  );
}

import { CheckCircle2, Copy, FolderOpen, Loader2, XCircle } from 'lucide-react';
import type { BoardSummary } from '@shared/types';
import { useCopyFinalSubmission } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

/** "8 Oct, 3:42 pm" in India time. */
function when(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Admin: where the board's final-submission copy stands — the "5) Final
 * Submission" folder copied into the office's folder when the HoD submits —
 * with "Copy now" / "Copy again". Shown on every scheduled board that is
 * not closed, so a copy can also be made by hand (e.g. for a board submitted
 * before the copy existed).
 */
export function FinalCopyStatus({ board }: { board: BoardSummary }) {
  const copy = useCopyFinalSubmission(board.boardId);
  const fc = board.finalCopy;
  if (board.status !== 'Locked' || board.closed) return null;

  const line = 'flex items-start gap-1.5 text-xs';
  return (
    <div className="space-y-2 rounded-lg bg-white p-3 ring-1 ring-slate-200">
      <p className="text-xs font-bold tracking-wide text-slate-500 uppercase">Final submission copy</p>

      {fc?.status === 'done' && (
        <p className={`${line} text-emerald-800`}>
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Copied {when(fc.doneAt)} — {fc.files ?? 0} {fc.files === 1 ? 'file' : 'files'} in {fc.folders ?? 0}{' '}
            folders, owned by the office.{' '}
            {fc.folderId && (
              <a
                href={`https://drive.google.com/drive/folders/${fc.folderId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Open copy
              </a>
            )}
          </span>
        </p>
      )}
      {(fc?.status === 'pending' || fc?.status === 'running') && (
        <p className={`${line} text-slate-700`}>
          <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          Copying… (asked {when(fc.requestedAt)}). Refresh in a minute to see the result.
        </p>
      )}
      {!fc && (
        <p className="text-xs text-slate-600">
          Not copied yet. It is copied automatically when the HoD clicks &ldquo;Work Done &mdash; Notify
          Admin&rdquo;, or now with the button below.
        </p>
      )}
      {fc?.status === 'failed' && (
        <p className={`${line} text-red-800`}>
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Copy failed: {fc.error ?? 'unknown error'}</span>
        </p>
      )}

      <Button variant="secondary" loading={copy.isPending} onClick={() => copy.mutate()}>
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        {fc ? 'Copy again' : 'Copy now'}
      </Button>
      {copy.error && <ErrorState error={copy.error} />}
    </div>
  );
}

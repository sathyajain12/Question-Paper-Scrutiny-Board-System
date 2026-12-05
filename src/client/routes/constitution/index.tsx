/**
 * Tab 1 — QPSB Constitution (HoD).
 *
 * Per board: select 2–3 faculty and submit; view rejection feedback and
 * resubmit; once approved, pick session date(s) + one start time to lock.
 */
import { AlertTriangle } from 'lucide-react';
import { BoardCard } from '@/components/board/BoardCard';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { useBoards, useSession } from '@/lib/hooks';

export default function ConstitutionPage() {
  const { data, isPending, error } = useBoards();
  const { data: user } = useSession();

  // An administrator reaches this page to see what a HoD sees — typically
  // while they have one on the phone. The server scopes the list for them
  // already (every department, not one), and refuses the HoD's actions, so
  // the page renders those as read-only rather than offering them.
  const viewingAsAdmin = user?.role === 'admin';

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">QPSB Constitution</h2>

      {viewingAsAdmin ? (
        <p className="mt-3 rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-semibold">Viewing as administrator.</span> This
          is the Head of Department’s screen, across every department. It is
          read-only — nominating faculty and confirming session dates remain
          with the HoD. Open “Faculty the HoD can choose from” on a board to
          see the exact list in their picker.
        </p>
      ) : (
        // Amber, with an icon and role="note", so the conflict-of-interest rule
        // reads as a warning rather than as more of the page's blue guidance.
        <p
          role="note"
          className="mt-3 flex gap-2.5 rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            Heads of Departments must not nominate any faculty member who has
            relatives (wards) currently enrolled as students in the same academic
            programme for which the QPSB is being constituted.
          </span>
        </p>
      )}

      <div className="mt-6 space-y-4">
        {isPending && (
          <LoadingState
            label={viewingAsAdmin ? 'Loading boards…' : 'Loading your boards…'}
          />
        )}
        {error && <ErrorState error={error} />}

        {data?.boards.length === 0 && (
          <EmptyState
            title="No programmes found"
            hint={
              viewingAsAdmin
                ? 'No academic programmes have been set up yet.'
                : 'No academic programmes are assigned to your department(s).'
            }
          />
        )}

        {data?.boards.map((summary) => (
          <BoardCard
            key={summary.boardId}
            summary={summary}
            readOnly={viewingAsAdmin}
          />
        ))}
      </div>
    </div>
  );
}

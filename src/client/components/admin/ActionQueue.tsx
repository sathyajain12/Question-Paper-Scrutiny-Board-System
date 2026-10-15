import { useCallback } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, FileCheck2, Users } from 'lucide-react';
import { filesOverdue, overdueLabel } from '@shared/domain/board-overdue';
import type { BoardSummary } from '@shared/types';
import { formatDateLong } from '@/lib/format';
import { useExitList } from '@/lib/motion';
import { StatusBadge } from '../ui/StatusBadge';
import { BoardActions } from './BoardActions';
import { LockFolder } from './LockFolder';

/**
 * The boards whose next move belongs to the office.
 *
 * Three cases: a board awaiting approval, an approved board with no dates
 * offered yet, and a board whose HoD has confirmed the post-QPSB files are
 * complete ("Notify admin") and which the office has not closed yet. Everything else on this screen is waiting on a
 * Head of Department, which is exactly why it belongs in the table below
 * rather than here.
 *
 * Putting the action UI on cards instead of in table cells is what lets the
 * table stay dense: a rejection textarea and four date inputs need room, and
 * giving them room inside a `<td>` is what made rows three times taller than
 * their neighbours.
 */
export function needsAction(board: BoardSummary): boolean {
  if (board.status === 'Submitted') return true;
  if (filesReady(board)) return true;
  // Past its deadline with files unconfirmed: the office may want to chase
  // the HoD or lock the folder.
  if (filesOverdue(board)) return true;
  return board.status === 'Approved' && board.availableDates.length === 0;
}

/** The HoD pressed "Notify admin" and the board is still open. */
export function filesReady(board: BoardSummary): boolean {
  return Boolean(board.filesCompleteAt) && !board.closed;
}

/** Days since submission — the only ageing signal the list payload can support. */
function waitedFor(board: BoardSummary): string | null {
  if (!board.submittedAt) return null;
  const submitted = new Date(board.submittedAt);
  if (Number.isNaN(submitted.getTime())) return null;

  const days = Math.floor((Date.now() - submitted.getTime()) / 86_400_000);
  if (days <= 0) return 'submitted today';
  return `waiting ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function ActionQueue({ boards }: { boards: BoardSummary[] }) {
  // Approving a board simply stops it matching `needsAction`, so without this
  // the card vanishes mid-blink and the click feels like it did nothing.
  const keyOf = useCallback((board: BoardSummary) => board.boardId, []);
  const entries = useExitList(boards, keyOf);

  return (
    <section className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold tracking-wide text-slate-700 uppercase">
          Needs you
        </h3>
        <p className="text-xs text-slate-500">
          Everything else is waiting on a Head of Department
        </p>
      </div>

      {entries.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-white px-4 py-6 text-sm text-slate-600 ring-1 ring-slate-200">
          <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
          Nothing waiting on the office right now.
        </p>
      ) : (
        <ul className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {entries.map(({ item: board, key, exiting }) => (
            <li
              key={key}
              // A departing card is inert: it is on its way out, and a second
              // click on a button that no longer applies would only 409.
              aria-hidden={exiting}
              className={`flex flex-col gap-3 rounded-xl p-4 shadow-sm ring-1 motion-safe:transition motion-safe:duration-200 motion-safe:ease-out ${
                filesOverdue(board) ? 'bg-red-50 ring-red-300' : 'bg-white ring-slate-200'
              } ${
                exiting
                  ? 'pointer-events-none scale-95 opacity-0'
                  : 'scale-100 opacity-100'
              }`}
            >
              <div>
                <p className="text-base leading-snug font-bold text-brand-600">
                  {board.department}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {board.courseCount} courses
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={board.status} />
                {filesOverdue(board) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    Files not confirmed · {overdueLabel(board)}
                  </span>
                )}
                <span className="text-xs text-slate-400">
                  {filesOverdue(board)
                    ? ''
                    : filesReady(board)
                    ? `HoD confirmed files complete · ${formatDateLong(board.filesCompleteAt!.slice(0, 10))}`
                    : board.status === 'Approved'
                      ? 'no dates offered yet'
                      : waitedFor(board)}
                </span>
              </div>

              {board.members.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  {board.members.map((m) => (
                    <span
                      key={m.email}
                      className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700"
                    >
                      {m.name}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-auto">
                {filesOverdue(board) ? (
                  <LockFolder board={board} />
                ) : filesReady(board) ? (
                  <Link
                    to="/checker"
                    className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                  >
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Review files in File Checker
                  </Link>
                ) : (
                  <BoardActions board={board} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

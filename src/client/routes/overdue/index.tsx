/**
 * Overdue Boards (admin) — every board past its deadline whose HoD has not yet
 * pressed "Work Done — Notify Admin", most delayed first.
 *
 * A board is due at its session start (date + time) plus its number of days
 * (shared/domain/board-overdue.ts); that is the same rule that turns a row red
 * in the Admin Portal, so the two never disagree. Read-only, sends nothing.
 */
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import type { BoardSummary } from '@shared/types';
import {
  accessRemovalAt,
  daysOverdue,
  filesDueAt,
  filesOverdue,
  todayInIndia,
} from '@shared/domain/board-overdue';
import { BoardDrawer } from '@/components/admin/BoardDrawer';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateDMY } from '@/lib/format';
import { useBoards } from '@/lib/hooks';

/** "Thu, 1 Oct 2026, 12:30 PM" in India time. */
function formatDue(due: Date): string {
  return due.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** How long past the deadline, in days and hours — "2 days 4 hrs". */
function delayText(due: Date, now: Date): string {
  const hours = Math.max(0, Math.floor((now.getTime() - due.getTime()) / 3_600_000));
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  const d = days > 0 ? `${days} ${days === 1 ? 'day' : 'days'}` : '';
  const h = rest > 0 || days === 0 ? `${rest} ${rest === 1 ? 'hr' : 'hrs'}` : '';
  return [d, h].filter(Boolean).join(' ');
}

function sessionLabel(board: BoardSummary): string {
  const dates = board.availableDates.filter((d) => d.isSelected).map((d) => formatDateDMY(d.date));
  return `${dates.join(' · ')}${board.sessionTime ? `, ${board.sessionTime}` : ''}`;
}

export default function OverduePage() {
  const { data, isPending, error } = useBoards();
  const [openId, setOpenId] = useState<string | null>(null);
  const now = new Date();

  // Most delayed first; ties go to whichever fell due earlier.
  const overdue = (data?.boards ?? [])
    .filter((b) => filesOverdue(b, now))
    .sort((a, b) => filesDueAt(a)!.getTime() - filesDueAt(b)!.getTime());
  // Folder access the portal removes later today or tomorrow (India), soonest first.
  const today = todayInIndia(now);
  const tomorrow = todayInIndia(new Date(now.getTime() + 24 * 3_600_000));
  const upcoming = (data?.boards ?? [])
    .map((b) => ({ board: b, at: accessRemovalAt(b) }))
    .filter((u): u is { board: BoardSummary; at: Date } => {
      if (!u.at || u.at.getTime() <= now.getTime()) return false;
      const day = todayInIndia(u.at);
      return day === today || day === tomorrow;
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  const openBoard = (data?.boards ?? []).find((b) => b.boardId === openId);

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">Overdue Boards</h2>
      <p className="mt-1 text-sm text-slate-500">
        Boards past their deadline — session start plus the number of days — whose HoD has not yet
        clicked “Work Done — Notify Admin”. Most delayed first.
      </p>

      {data && (
        <section className="mt-5 rounded-lg bg-amber-50 p-4 ring-1 ring-amber-200">
          <h3 className="flex items-center gap-2 text-sm font-bold text-amber-900">
            <Clock className="h-4 w-4" aria-hidden="true" />
            Access removal — today &amp; tomorrow
          </h3>
          <p className="mt-0.5 text-xs text-amber-800">
            Folder access the portal will remove automatically (with the revoked email) unless the
            HoD clicks “Work Done — Notify Admin” first.
          </p>
          {upcoming.length === 0 ? (
            <p className="mt-3 text-sm text-amber-900">No board’s access is due to be removed today or tomorrow.</p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-md bg-white ring-1 ring-amber-200">
              <table className="w-full min-w-2xl border-collapse text-sm">
                <thead>
                  <tr className="text-left text-xs tracking-wide text-slate-600 uppercase">
                    <th scope="col" className="px-3 py-2">Board</th>
                    <th scope="col" className="px-3 py-2">Access removed at</th>
                    <th scope="col" className="px-3 py-2">Why</th>
                    <th scope="col" className="px-3 py-2">HoD</th>
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {upcoming.map(({ board: b, at }) => (
                    <tr key={b.boardId}>
                      <td className="px-3 py-2 font-semibold text-brand-600">{b.department}</td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap text-slate-800">
                        <span className="mr-1.5 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">
                          {todayInIndia(at) === today ? 'Today' : 'Tomorrow'}
                        </span>
                        {formatDue(at)}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600">
                        {b.accessRestoredAt ? '24 hours after access was restored' : 'Files due'}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600">{b.submittedBy ?? '—'}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setOpenId(b.boardId)}
                          className="rounded-md px-2.5 py-1 text-xs font-semibold text-brand-600 ring-1 ring-brand-200 ring-inset hover:bg-brand-50"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <div className="mt-5">
        {isPending && <LoadingState label="Loading boards…" />}
        {error && <ErrorState error={error} />}

        {data && overdue.length === 0 && (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-4 py-6 text-sm text-emerald-900 ring-1 ring-emerald-200">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            No board is overdue right now.
          </div>
        )}

        {overdue.length > 0 && (
          <>
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-red-800">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              {overdue.length} {overdue.length === 1 ? 'board is' : 'boards are'} overdue
            </p>
            <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
              <table className="w-full min-w-3xl border-collapse bg-white text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs tracking-wide text-slate-600 uppercase">
                    <th scope="col" className="px-3 py-2.5">Board</th>
                    <th scope="col" className="px-3 py-2.5">Delayed by</th>
                    <th scope="col" className="px-3 py-2.5">Was due</th>
                    <th scope="col" className="px-3 py-2.5">Session</th>
                    <th scope="col" className="px-3 py-2.5">HoD</th>
                    <th scope="col" className="px-3 py-2.5">Members</th>
                    <th scope="col" className="px-3 py-2.5">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overdue.map((b) => {
                    const due = filesDueAt(b)!;
                    const days = daysOverdue(b, now);
                    return (
                      <tr key={b.boardId} className="bg-red-50/40 align-middle">
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-brand-600">{b.department}</p>
                          <p className="text-xs text-slate-500">
                            {b.degreeShort}
                            {b.changesRequested && ' · changes requested'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="inline-flex rounded-full bg-red-600 px-2.5 py-1 text-xs font-bold whitespace-nowrap text-white">
                            {days} {days === 1 ? 'day' : 'days'}
                          </span>
                          <span className="mt-1 block text-xs text-slate-500">{delayText(due, now)}</span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-700">{formatDue(due)}</td>
                        <td className="px-3 py-2.5 text-xs text-slate-600">
                          {sessionLabel(b)}
                          {b.numberOfDays && (
                            <span className="block text-slate-400">
                              {b.numberOfDays} {b.numberOfDays === 1 ? 'day' : 'days'} allowed
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-600">{b.submittedBy ?? '—'}</td>
                        <td className="px-3 py-2.5 text-xs text-slate-600">
                          {b.members.map((m) => m.name).join(', ') || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setOpenId(b.boardId)}
                            className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-brand-600 ring-1 ring-brand-200 ring-inset hover:bg-brand-50"
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {data && data.boards.length === 0 && (
          <EmptyState title="No boards yet" hint="Boards appear here once they are scheduled." />
        )}
      </div>

      {openBoard && <BoardDrawer board={openBoard} onClose={() => setOpenId(null)} />}
    </div>
  );
}

/**
 * Board Schedule (admin) — on which date which board sits. Every scheduled
 * board is listed under each date it chose, soonest first; today is
 * highlighted and past dates fold away. Built from the same board list as the
 * Admin Portal, so it is always current. Read-only, sends nothing.
 */
import { useState } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, Clock, FileDown } from 'lucide-react';
import type { BoardSummary } from '@shared/types';
import { filesDueAt, minutesOfDay, todayInIndia } from '@shared/domain/board-overdue';
import { BoardDrawer } from '@/components/admin/BoardDrawer';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { useBoards } from '@/lib/hooks';
import { downloadBoardReport } from '@/lib/board-report';

interface Sitting {
  date: string;
  board: BoardSummary;
  /** Which of the board's dates this is — "Day 2 of 3". */
  day: number;
  of: number;
}

/** "Thursday, 8 October 2026" */
function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "Thu, 8 Oct, 12:30 pm" in India time. */
function shortDue(due: Date): string {
  return due.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Days from today to `iso`, for "Today", "Tomorrow", "In 5 days". */
function relative(iso: string, today: string): string {
  const days = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `In ${days} days` : `${-days} days ago`;
}

export default function SchedulePage() {
  const { data, isPending, error } = useBoards();
  const [openId, setOpenId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const today = todayInIndia();

  // One entry per board per chosen date.
  const sittings: Sitting[] = [];
  for (const board of data?.boards ?? []) {
    if (board.status !== 'Locked') continue;
    const dates = board.availableDates.filter((d) => d.isSelected).map((d) => d.date).sort();
    dates.forEach((date, i) => sittings.push({ date, board, day: i + 1, of: dates.length }));
  }

  // Grouped by date; within a date, by start time.
  const byDate = new Map<string, Sitting[]>();
  for (const s of sittings.sort((a, b) => a.date.localeCompare(b.date))) {
    byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => minutesOfDay(a.board.sessionTime) - minutesOfDay(b.board.sessionTime));
  }
  const upcoming = [...byDate].filter(([d]) => d >= today);
  const past = [...byDate].filter(([d]) => d < today).reverse(); // most recent first

  const allBoards = data?.boards ?? [];
  const openBoard = allBoards.find((b) => b.boardId === openId);
  const unscheduled = allBoards.filter((b) => b.status === 'Approved').length;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-brand-600">Board Schedule</h2>
        {data && (
          <button
            type="button"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              setExportError(null);
              try {
                await downloadBoardReport(data.boards);
              } catch (e) {
                setExportError(e instanceof Error ? e.message : 'The report could not be made.');
              } finally {
                setExporting(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-wait disabled:opacity-60"
          >
            <FileDown className="h-4 w-4" aria-hidden="true" />
            {exporting ? 'Preparing…' : 'Download report (Word)'}
          </button>
        )}
      </div>
      {exportError && <p className="mt-2 text-sm text-red-700">{exportError}</p>}
      <p className="mt-1 text-sm text-slate-500">
        On which date which board sits — every scheduled board, soonest first.
        {unscheduled > 0 && ` ${unscheduled} approved ${unscheduled === 1 ? 'board has' : 'boards have'} no date yet.`}
      </p>

      <div className="mt-5 space-y-4">
        {isPending && <LoadingState label="Loading boards…" />}
        {error && <ErrorState error={error} />}
        {data && sittings.length === 0 && (
          <EmptyState title="No board is scheduled yet" hint="Boards appear here once their date is confirmed." />
        )}

        {data && sittings.length > 0 && upcoming.length === 0 && (
          <p className="rounded-lg bg-slate-50 px-4 py-4 text-sm text-slate-600 ring-1 ring-slate-200">
            No board sits today or later. Past dates are below.
          </p>
        )}

        {upcoming.map(([date, list]) => (
          <DateBlock key={date} date={date} list={list} today={today} onOpen={setOpenId} />
        ))}

        {past.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowPast((v) => !v)}
              className="inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-brand-600"
            >
              {showPast ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
              Past dates ({past.length})
            </button>
            {showPast && (
              <div className="mt-3 space-y-4 opacity-80">
                {past.map(([date, list]) => (
                  <DateBlock key={date} date={date} list={list} today={today} onOpen={setOpenId} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {openBoard && <BoardDrawer board={openBoard} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function DateBlock({
  date,
  list,
  today,
  onOpen,
}: {
  date: string;
  list: Sitting[];
  today: string;
  onOpen: (boardId: string) => void;
}) {
  const isToday = date === today;
  return (
    <section
      className={`overflow-hidden rounded-lg bg-white ring-1 ${isToday ? 'ring-2 ring-brand-500' : 'ring-slate-200'}`}
    >
      <header
        className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 ${isToday ? 'bg-brand-600 text-white' : 'bg-slate-50 text-slate-800'}`}
      >
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
        <h3 className="text-sm font-bold">{longDate(date)}</h3>
        <span className={`text-xs font-semibold ${isToday ? 'text-white/90' : 'text-slate-500'}`}>
          {relative(date, today)}
        </span>
        <span className={`ml-auto text-xs ${isToday ? 'text-white/90' : 'text-slate-500'}`}>
          {list.length} {list.length === 1 ? 'board' : 'boards'}
        </span>
      </header>
      <ul className="divide-y divide-slate-100">
        {list.map(({ board, day, of }) => {
          const due = filesDueAt(board);
          const days = board.numberOfDays ?? of;
          return (
            <li key={board.boardId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <span className="inline-flex w-24 shrink-0 items-center gap-1 text-sm font-semibold text-slate-800">
                <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {board.sessionTime ?? '—'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-brand-600">
                  {board.department}
                  <span className="ml-2 text-xs font-normal text-slate-500">
                    {board.degreeShort} · {days} {days === 1 ? 'day' : 'days'}
                    {of > 1 && ` · day ${day} of ${of}`}
                  </span>
                </p>
                <p className="truncate text-xs text-slate-600">
                  {board.members.map((m) => m.name).join(', ') || 'No members listed'}
                </p>
              </div>
              <div className="text-right text-xs">
                {board.filesCompleteAt ? (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">Files complete</span>
                ) : (
                  due && <span className="text-slate-500">Files due {shortDue(due)}</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onOpen(board.boardId)}
                className="rounded-md px-2.5 py-1 text-xs font-semibold text-brand-600 ring-1 ring-brand-200 ring-inset hover:bg-brand-50"
              >
                Review
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

import { useState } from 'react';
import { BellRing, ChevronDown, ChevronUp } from 'lucide-react';
import { formatDateLong } from '@/lib/format';
import { useReminderPreview } from '@/lib/hooks';
import { ErrorState } from '../ui/states';

/**
 * Today's deadline reminders — who the 09:00 IST check reminds, or would if
 * reminders were switched on. Read-only: opening this never sends anything.
 */
export function DeadlineReminders() {
  const [open, setOpen] = useState(false);
  const preview = useReminderPreview();
  const data = preview.data;
  const count = data?.items.length ?? 0;

  return (
    <section className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-2 text-left"
      >
        <BellRing className="h-4 w-4 text-slate-500" aria-hidden="true" />
        <span className="text-sm font-bold tracking-wide text-slate-700 uppercase">
          Deadline reminders
        </span>
        {data && (
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
              data.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {data.enabled ? 'On — sent daily at 9:00 AM' : 'Off — nothing is sent'}
          </span>
        )}
        <span className="text-xs text-slate-500">
          {preview.isPending ? 'Checking…' : `${count} ${count === 1 ? 'board' : 'boards'} due today or overdue`}
        </span>
        <span className="ml-auto text-slate-400">
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-2">
          {preview.error && <ErrorState error={preview.error} />}
          {data && count === 0 && (
            <p className="text-sm text-slate-500">No board is due today or overdue.</p>
          )}
          {data && count > 0 && (
            <ul className="divide-y divide-slate-100 rounded-md ring-1 ring-slate-200">
              {data.items.map((i) => (
                <li key={i.boardId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span className="font-semibold text-brand-600">{i.department}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      i.kind === 'overdue' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {i.kind === 'overdue'
                      ? `${i.daysOverdue} ${i.daysOverdue === 1 ? 'day' : 'days'} overdue`
                      : 'Due today'}
                  </span>
                  <span className="text-xs text-slate-500">
                    due by {i.dueDate ? formatDateLong(i.dueDate) : '—'}
                  </span>
                  <span className="ml-auto text-xs text-slate-600">
                    {i.hodEmail ? `→ ${i.hodName ?? ''} (${i.hodEmail})` : 'No HoD address found'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate-500">
            The HoD is reminded on the last allowed day, then every morning after it until they
            confirm the files or the board is closed. The office is copied.
          </p>
        </div>
      )}
    </section>
  );
}

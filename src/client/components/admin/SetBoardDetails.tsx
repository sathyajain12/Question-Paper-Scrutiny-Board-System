import { useState } from 'react';
import { PencilLine, Plus, X } from 'lucide-react';
import type { BoardDetail, FacultyMember } from '@shared/types';
import {
  MIN_BOARD_MEMBERS,
  ADMIN_SESSION_TIMES,
  setBoardDetailsSchema,
} from '@shared/schemas/board';
import { CAMPUSES } from '@shared/constants/campus';
import { dayOptions, fixedNumberOfDays } from '@shared/domain/board-days';
import { useAccessList, useActiveExamSession, useSetBoardDetails } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

const FIELD =
  'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none';

/**
 * Admin: enter a board the HoD agreed with the office outside the portal —
 * chairperson, members, date(s) and time — and save it as Scheduled in one
 * step. Sends no email; the appointment letter is sent afterwards as usual.
 */
export function SetBoardDetails({
  board,
  faculty,
}: {
  board: BoardDetail;
  faculty: FacultyMember[];
}) {
  const [open, setOpen] = useState(false);
  const access = useAccessList();
  const save = useSetBoardDetails(board.boardId);
  // A small supplementary board starts at its one fixed day; the office may still change it.
  const supplementary = useActiveExamSession()?.supplementary;
  const fixedDays = fixedNumberOfDays(board.courses.length, supplementary);

  const hods = (access.data?.users ?? []).filter(
    (u) => u.role === 'hod' && u.departments.includes(board.department),
  );

  const selectedDates = board.availableDates.filter((d) => d.isSelected).map((d) => d.date);
  const [chair, setChair] = useState(board.chairperson?.email ?? '');
  // Pre-tick only members still in the faculty list. Anyone else — a test
  // address since removed from the sheet, say — has no checkbox to untick,
  // and would make the save fail with no way to fix it from the form.
  const [members, setMembers] = useState<string[]>(() => {
    const listed = new Set(faculty.map((f) => f.email.toLowerCase()));
    return board.members.map((m) => m.email).filter((e) => listed.has(e.toLowerCase()));
  });
  const [dates, setDates] = useState<string[]>(selectedDates.length ? selectedDates : ['']);
  const [time, setTime] = useState<string>(board.sessionTime ?? '');
  const [campuses, setCampuses] = useState<string[]>(board.venueCampuses ?? []);
  const [days, setDays] = useState<string>(
    board.numberOfDays ? String(board.numberOfDays) : fixedDays ? String(fixedDays) : '',
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (board.closed) return null;

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => { setOpen(true); setDone(false); }}>
        <PencilLine className="h-4 w-4" aria-hidden="true" />
        Set board details
      </Button>
    );
  }

  function toggle(email: string) {
    setMembers((prev) => (prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]));
  }

  function submit() {
    const input = {
      version: board.version,
      chairpersonEmail: chair,
      facultyEmails: members,
      dates: dates.filter(Boolean),
      time,
      numberOfDays: days ? Number(days) : undefined,
      campuses,
    };
    const parsed = setBoardDetailsSchema.safeParse(input);
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Check the details and try again.');
      return;
    }
    setProblem(null);
    save.mutate(parsed.data, {
      onSuccess: () => {
        setOpen(false);
        setDone(true);
      },
    });
  }

  return (
    <div className="space-y-4 rounded-lg bg-white p-4 ring-1 ring-slate-200">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-800">Set board details</p>
          <p className="text-xs text-slate-500">
            For a board agreed with the HoD outside the portal. Saving marks it
            Scheduled and sends no email.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Cancel"
          className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <label className="block text-xs font-semibold text-slate-600">
        Chairperson (HoD)
        <select value={chair} onChange={(e) => setChair(e.target.value)} className={FIELD}>
          <option value="">— Choose the HoD —</option>
          {hods.map((h) => (
            <option key={h.email} value={h.email}>
              {h.name || h.email} ({h.email})
            </option>
          ))}
        </select>
        {access.data && hods.length === 0 && (
          <span className="mt-1 block font-normal text-amber-700">
            No HoD has {board.department} on Users &amp; Access yet — add them there first.
          </span>
        )}
      </label>

      <fieldset>
        <legend className="text-xs font-semibold text-slate-600">
          Members ({members.length} selected, at least {MIN_BOARD_MEMBERS})
        </legend>
        <ul className="mt-1 max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-md ring-1 ring-slate-200">
          {faculty.map((f) => (
            <li key={f.email}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={members.includes(f.email)}
                  onChange={() => toggle(f.email)}
                  className="h-4 w-4 accent-brand-600"
                />
                <span className="text-slate-800">{f.name}</span>
                <span className="ml-auto text-xs text-slate-400">{f.campus}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="text-xs font-semibold text-slate-600">
          Session date(s)
          {dates.map((d, i) => (
            <div key={i} className="mt-1 flex gap-1">
              <input
                type="date"
                value={d}
                onChange={(e) => setDates(dates.map((x, j) => (j === i ? e.target.value : x)))}
                className={FIELD.replace('mt-1 ', '')}
              />
              {dates.length > 1 && (
                <button
                  type="button"
                  onClick={() => setDates(dates.filter((_, j) => j !== i))}
                  aria-label="Remove this date"
                  className="rounded-md px-2 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          {dates.length < 4 && (
            <button
              type="button"
              onClick={() => setDates([...dates, ''])}
              className="mt-1 inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add a day
            </button>
          )}
        </div>

        <label className="text-xs font-semibold text-slate-600">
          Number of days
          <select value={days} onChange={(e) => setDays(e.target.value)} className={FIELD}>
            <option value="">— Choose —</option>
            {dayOptions(supplementary).map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? 'day' : 'days'}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-slate-600">
          Time
          <select value={time} onChange={(e) => setTime(e.target.value)} className={FIELD}>
            <option value="">— Choose —</option>
            {ADMIN_SESSION_TIMES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset>
        <legend className="text-xs font-semibold text-slate-600">
          Campus — its Director is copied on the appointment letter
        </legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {CAMPUSES.map((c) => (
            <label
              key={c}
              className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs ring-1 ring-inset ${
                campuses.includes(c)
                  ? 'bg-brand-600 font-semibold text-white ring-brand-600'
                  : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={campuses.includes(c)}
                onChange={() =>
                  setCampuses((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]))
                }
              />
              {c}
            </label>
          ))}
        </div>
      </fieldset>

      {(problem || save.error) && (
        <ErrorState error={problem ? new Error(problem) : save.error} />
      )}

      <div className="flex gap-2">
        <Button loading={save.isPending} onClick={submit}>
          Save as scheduled
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>

      {done && <p className="text-xs text-emerald-700">Saved. You can now send the appointment letter.</p>}
    </div>
  );
}

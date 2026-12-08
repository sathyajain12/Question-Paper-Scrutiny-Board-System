import { useState } from 'react';
import type { BoardDate } from '@shared/types';
import { NUMBER_OF_DAYS, SESSION_TIMES } from '@shared/schemas/board';
import { formatDateLong } from '@/lib/format';
import { Button } from '../ui/Button';

/**
 * The HoD picks ONE of the dates the admin offered — the day the board
 * starts — plus a start time and how many days it runs from there. The
 * server refuses more than one date (confirmScheduleSchema).
 *
 * `fixedDays` (shared/domain/board-days.ts): a small board in a supplementary
 * session runs one day, so the number of days is stated, not asked.
 */
export function SessionPicker({
  availableDates,
  fixedDays = null,
  dayChoices = NUMBER_OF_DAYS,
  submitting,
  onConfirm,
}: {
  availableDates: BoardDate[];
  fixedDays?: number | null;
  /** Days the HoD may pick from — 1–2 in a supplementary (board-days.ts). */
  dayChoices?: readonly number[];
  submitting: boolean;
  onConfirm: (dates: string[], time: string, numberOfDays: number) => void;
}) {
  const [startDate, setStartDate] = useState<string>('');
  const [time, setTime] = useState<string>('');
  const [chosenDays, setDays] = useState<number | null>(null);
  const days = fixedDays ?? chosenDays;

  const valid = startDate !== '' && time !== '' && days !== null;

  return (
    <div className="mt-4 space-y-5">
      <fieldset>
        <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Start date
        </legend>
        <p className="mt-1 text-xs text-slate-500">
          {startDate === ''
            ? 'Choose one date — the day the board begins.'
            : 'The other dates are disabled. To change your choice, click the selected date again.'}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {availableDates.map(({ date }) => {
            const checked = startDate === date;
            // Once a start date is chosen the rest are locked out; clicking
            // the chosen one again clears it and frees them.
            const disabled = startDate !== '' && !checked;
            return (
              <label
                key={date}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold ring-1 transition ${
                  checked
                    ? 'cursor-pointer bg-brand-600 text-white ring-brand-600'
                    : disabled
                      ? 'cursor-not-allowed bg-slate-100 text-slate-400 ring-slate-200'
                      : 'cursor-pointer bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  name="session-start-date"
                  className="sr-only"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => setStartDate(checked ? '' : date)}
                />
                {formatDateLong(date)}
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Commencement time
        </legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {SESSION_TIMES.map((t) => (
            <label
              key={t}
              className={`flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-sm ring-1 transition ${
                time === t
                  ? 'bg-brand-600 font-semibold text-white ring-brand-600'
                  : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="session-time"
                className="sr-only"
                checked={time === t}
                onChange={() => setTime(t)}
              />
              {t}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Number of days
        </legend>
        {fixedDays !== null ? (
          <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700">
            {fixedDays} {fixedDays === 1 ? 'day' : 'days'}
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-2">
            {dayChoices.map((n) => (
              <label
                key={n}
                className={`flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-sm ring-1 transition ${
                  days === n
                    ? 'bg-brand-600 font-semibold text-white ring-brand-600'
                    : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="session-days"
                  className="sr-only"
                  checked={days === n}
                  onChange={() => setDays(n)}
                />
                {n} {n === 1 ? 'day' : 'days'}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <Button
        onClick={() => days !== null && onConfirm([startDate], time, days)}
        disabled={!valid}
        loading={submitting}
      >
        Confirm start date, time &amp; duration
      </Button>
    </div>
  );
}

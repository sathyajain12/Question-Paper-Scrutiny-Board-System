/**
 * Blueprint Management — the Apps Script "Blueprints of ESE" page, rebuilt in
 * the portal. Pick a QPSB, see its courses (codes sharing a paper and an
 * examiner on one row), open each course's ESE marks sheet, and mark the
 * blueprint Edited (Yes/No) and Certified (Yes). Each click is saved straight
 * to the course workbook's "Blueprint Edited" / "Blueprint Certified" columns.
 *
 * HoDs see their own boards; admins see all. `?qpsb=` preselects a board, so
 * the File Checker can link straight to the one being checked.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import {
  useBlueprintQpsbs,
  useBlueprints,
  useSaveBlueprint,
  useSessionHasBlueprints,
  type BlueprintRow,
} from '@/lib/hooks';

const COLS = [
  'Programme Short Name',
  'Course Code (CC)',
  'Course Title',
  'Course Type',
  'Semester',
  'Examiner Name',
  'ESE Max',
] as const;

/**
 * A session without blueprints (a supplementary exam, for one) has no page
 * here — its tab is hidden, and an old bookmark lands on this note instead
 * of a list the server would refuse.
 */
export default function BlueprintsPage() {
  const hasBlueprints = useSessionHasBlueprints();
  if (hasBlueprints === undefined) return <LoadingState />;
  if (!hasBlueprints) {
    return (
      <EmptyState
        title="No blueprints in this exam session"
        hint="Blueprint Management is only used in sessions that have blueprints."
      />
    );
  }
  return <BlueprintWorkspace />;
}

function BlueprintWorkspace() {
  const [params, setParams] = useSearchParams();
  const qpsbs = useBlueprintQpsbs();
  const [qpsb, setQpsb] = useState(params.get('qpsb') ?? '');
  const table = useBlueprints(qpsb || null);
  const fromNotify = params.get('verify') === '1';

  // Only HoDs with a single board: open it straight away.
  useEffect(() => {
    const list = qpsbs.data?.qpsbs ?? [];
    if (!qpsb && list.length === 1) setQpsb(list[0]!);
  }, [qpsbs.data, qpsb]);

  function choose(next: string) {
    setQpsb(next);
    const p = new URLSearchParams(params);
    if (next) p.set('qpsb', next);
    else p.delete('qpsb');
    p.delete('verify');
    setParams(p, { replace: true });
  }

  const rows = table.data?.rows ?? [];

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">Blueprint Management</h2>
      <p className="mt-1 text-sm text-slate-500">
        Check each course’s blueprint, then mark it Edited and Certified. Your choice is saved
        straight away.
      </p>

      {fromNotify && (
        <p
          role="alert"
          className="mt-4 rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        >
          Please verify the blueprint for each course below, then go back to the File Checker and
          click “Work Done — Notify Admin”.
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-end gap-4 rounded-lg bg-slate-50 p-4">
        <label className="text-xs font-semibold text-slate-600">
          QPSB
          <select
            value={qpsb}
            onChange={(e) => choose(e.target.value)}
            disabled={qpsbs.isPending}
            className="mt-1 block w-72 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
          >
            <option value="">{qpsbs.isPending ? 'Loading…' : '— Select QPSB —'}</option>
            {qpsbs.data?.qpsbs.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </label>
        {table.data && (
          <p className="pb-2 text-sm text-slate-600">
            {rows.length} {rows.length === 1 ? 'row' : 'rows'}
          </p>
        )}
      </div>

      <div className="mt-5">
        {qpsbs.error && <ErrorState error={qpsbs.error} />}
        {!qpsb && !qpsbs.isPending && (
          <EmptyState title="Select a QPSB" hint="Choose a board above to see its blueprints." />
        )}
        {qpsb && table.isPending && <LoadingState label="Loading blueprints…" />}
        {table.error && <ErrorState error={table.error} />}

        {table.data && rows.length === 0 && <EmptyState title="No rows for this QPSB." />}

        {rows.length > 0 && (
          <div className="max-h-[calc(100vh-18rem)] overflow-auto rounded-lg ring-1 ring-slate-200">
            <table className="w-full min-w-5xl border-collapse bg-white text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="bg-brand-700 text-left text-xs tracking-wide text-white uppercase">
                  {COLS.map((c) => (
                    <th key={c} scope="col" className="px-3 py-2.5 whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2.5 whitespace-nowrap">ESE Marks Url</th>
                  <th scope="col" className="px-3 py-2.5 whitespace-nowrap">Blueprint Edited</th>
                  <th scope="col" className="px-3 py-2.5 whitespace-nowrap">Blueprint Certified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {rows.map((row) => (
                  <tr key={row.rowNumbers.join('-')}>
                    {COLS.map((c) => (
                      <td key={c} className="px-3 py-2.5 text-slate-700">
                        {row.cells[c]}
                      </td>
                    ))}
                    <td className="px-3 py-2.5">
                      {row.link ? (
                        <a
                          href={row.link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold break-all text-brand-600 hover:underline"
                        >
                          {row.link.text}
                        </a>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Choice qpsb={qpsb} row={row} field="edited" options={['Yes', 'No']} value={row.edited} />
                    </td>
                    <td className="px-3 py-2.5">
                      <Choice qpsb={qpsb} row={row} field="certified" options={['Yes']} value={row.certified} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/** Yes/No buttons with the saved value underneath — as on the original page. */
function Choice({
  qpsb,
  row,
  field,
  options,
  value,
}: {
  qpsb: string;
  row: BlueprintRow;
  field: 'edited' | 'certified';
  options: ('Yes' | 'No')[];
  value: string;
}) {
  const save = useSaveBlueprint(qpsb);
  const busy = save.isPending;

  return (
    <div className="min-w-36">
      <div className="flex gap-1.5">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            disabled={busy}
            onClick={() => save.mutate({ qpsb, rowNumber: row.rowNumbers[0]!, field, value: opt })}
            className={`rounded-md px-3 py-1 text-xs font-semibold ring-1 transition disabled:cursor-wait disabled:opacity-50 ${
              value === opt
                ? 'bg-brand-600 text-white ring-brand-600'
                : 'bg-white text-brand-600 ring-brand-200 hover:bg-brand-50'
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
      {value && (
        <p className={`mt-1.5 text-xs font-bold ${/^no/i.test(value) ? 'text-red-700' : 'text-emerald-700'}`}>
          {value}
        </p>
      )}
      {save.error && <p className="mt-1 text-xs text-red-700">{(save.error as Error).message}</p>}
    </div>
  );
}

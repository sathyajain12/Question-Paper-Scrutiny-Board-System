/**
 * Faculty Campuses (admin).
 *
 * The course workbook lists each course's examiner but not where they work,
 * so campus is kept in the app and set here — one dropdown per person, or all
 * at once by downloading the list, filling the Campus column in Excel or
 * Sheets, and uploading it back. Campus shows in the HoD's faculty picker and
 * in the appointment letter.
 */
import { useMemo, useRef, useState } from 'react';
import { Download, MapPin, Search, Upload } from 'lucide-react';
import { CAMPUSES, normaliseCampus, type Campus } from '@shared/constants/campus';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { downloadCsv, parseCsv } from '@/lib/csv';
import {
  useFacultyCampuses,
  useSetCampuses,
  type FacultyDirectoryEntry,
} from '@/lib/hooks';

const CSV_HEADER = ['Name', 'Email', 'Departments', 'Campus'];

interface UploadReport {
  changed: number;
  read: number;
  problems: string[];
}

export default function CampusesPage() {
  const directory = useFacultyCampuses();
  const setCampuses = useSetCampuses();
  const fileInput = useRef<HTMLInputElement>(null);

  const [filter, setFilter] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [report, setReport] = useState<UploadReport | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const people = directory.data?.people ?? [];
  const missing = people.filter((p) => !p.campus).length;

  const needle = filter.trim().toLowerCase();
  const shown = useMemo(
    () =>
      people.filter(
        (p) =>
          (!missingOnly || !p.campus) &&
          (!needle ||
            p.name.toLowerCase().includes(needle) ||
            p.departments.some((d) => d.toLowerCase().includes(needle))),
      ),
    [people, missingOnly, needle],
  );

  function setOne(email: string, campus: Campus | '') {
    setReport(null);
    setCampuses.mutate({ rows: [{ email, campus }] });
  }

  function download() {
    downloadCsv('faculty-campuses.csv', [
      CSV_HEADER,
      ...people.map((p) => [p.name, p.email, p.departments.join('; '), p.campus || p.suggestedCampus]),
    ]);
  }

  async function upload(file: File) {
    setReport(null);
    setUploadError(null);

    const rows = parseCsv(await file.text());
    const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
    const emailCol = header.findIndex((h) => h.replace(/[^a-z]/g, '') === 'email');
    const campusCol = header.findIndex((h) => h === 'campus');
    if (emailCol < 0 || campusCol < 0) {
      setUploadError('The file needs an “Email” column and a “Campus” column in its first row. Download the list above to get the right layout.');
      return;
    }

    const known = new Set(people.map((p) => p.email));
    const problems: string[] = [];
    const updates: { email: string; campus: Campus }[] = [];

    rows.slice(1).forEach((row, i) => {
      const line = i + 2;
      const email = (row[emailCol] ?? '').trim().toLowerCase();
      const rawCampus = (row[campusCol] ?? '').trim();
      if (!email || !rawCampus) return; // Blank campus in a file means "leave as is".

      const campus = normaliseCampus(rawCampus);
      if (!campus) {
        problems.push(`Row ${line}: “${rawCampus}” is not a campus (${email}).`);
      } else if (!known.has(email)) {
        problems.push(`Row ${line}: ${email} is not in the faculty list.`);
      } else {
        updates.push({ email, campus });
      }
    });

    if (updates.length === 0) {
      setReport({ changed: 0, read: 0, problems });
      return;
    }

    setCampuses.mutate(
      { rows: updates },
      { onSuccess: ({ changed }) => setReport({ changed, read: updates.length, problems }) },
    );
  }

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">Faculty Campuses</h2>
      <p className="mt-1 text-sm text-slate-500">
        The course workbook doesn’t record where each examiner works, so set it
        here. Campus appears in the HoD’s faculty picker and on appointment letters.
      </p>

      {directory.isPending && (
        <div className="mt-5">
          <LoadingState label="Loading faculty…" />
        </div>
      )}
      {directory.error && (
        <div className="mt-5">
          <ErrorState error={directory.error} />
        </div>
      )}

      {directory.data && (
        <div className="mt-5 space-y-6">
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-4">
            <p className="flex items-center gap-2 text-sm text-slate-700">
              <MapPin className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <span className="font-semibold">{people.length - missing}</span> of {people.length} have a campus
              {missing > 0 && <span className="text-amber-700">· {missing} still to set</span>}
            </p>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button variant="secondary" onClick={download} disabled={people.length === 0}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download list
              </Button>
              <Button
                variant="secondary"
                loading={setCampuses.isPending && (setCampuses.variables?.rows.length ?? 0) > 1}
                onClick={() => fileInput.current?.click()}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload filled list
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void upload(file);
                }}
              />
            </div>
            <p className="w-full text-xs text-slate-500">
              To set many at once: download the list, fill the Campus column
              ({CAMPUSES.join(', ')}), save it as CSV, and upload it. Rows with a
              blank campus are left unchanged.
            </p>
          </div>

          {uploadError && <ErrorState error={new Error(uploadError)} />}
          {setCampuses.error && <ErrorState error={setCampuses.error} />}
          {report && <UploadSummary report={report} />}

          <div className="flex flex-wrap items-end gap-4">
            <label className="text-xs font-semibold text-slate-600">
              Search
              <div className="relative mt-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Name or department"
                  className="block w-72 rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
                />
              </div>
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={missingOnly}
                onChange={(e) => setMissingOnly(e.target.checked)}
                className="h-4 w-4 accent-brand-600"
              />
              Only people without a campus
            </label>
          </div>

          <CampusTable
            people={shown}
            savingEmail={
              setCampuses.isPending && setCampuses.variables?.rows.length === 1
                ? setCampuses.variables.rows[0]?.email
                : undefined
            }
            onSet={setOne}
          />
        </div>
      )}
    </div>
  );
}

function UploadSummary({ report }: { report: UploadReport }) {
  return (
    <div
      role="status"
      className="rounded-lg border-l-4 border-emerald-500 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
    >
      <p>
        {report.read === 0
          ? 'Nothing in the file could be applied.'
          : `Read ${report.read} campus${report.read === 1 ? '' : 'es'} from the file — ${report.changed} changed.`}
      </p>
      {report.problems.length > 0 && (
        <details className="mt-2 text-amber-900">
          <summary className="cursor-pointer font-semibold">
            {report.problems.length} row{report.problems.length === 1 ? '' : 's'} skipped
          </summary>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {report.problems.slice(0, 50).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function CampusTable({
  people,
  savingEmail,
  onSet,
}: {
  people: FacultyDirectoryEntry[];
  savingEmail: string | undefined;
  onSet: (email: string, campus: Campus | '') => void;
}) {
  if (people.length === 0) {
    return <EmptyState title="No faculty match" hint="Try clearing the search or the filter." />;
  }

  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
      <table className="w-full min-w-3xl border-collapse bg-white text-sm">
        <thead>
          <tr className="bg-slate-50 text-left text-xs tracking-wide text-slate-600 uppercase">
            <th scope="col" className="px-3 py-2.5">Name</th>
            <th scope="col" className="px-3 py-2.5">Departments</th>
            <th scope="col" className="px-3 py-2.5">Campus</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {people.map((p) => (
            <tr key={p.email} className={p.campus ? '' : 'bg-amber-50/40'}>
              <td className="px-3 py-2.5 font-medium text-slate-800">{p.name}</td>
              <td className="px-3 py-2.5 text-xs text-slate-600">{p.departments.join(', ')}</td>
              <td className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={p.campus}
                    disabled={savingEmail === p.email}
                    onChange={(e) => onSet(p.email, e.target.value as Campus | '')}
                    aria-label={`Campus for ${p.name}`}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
                  >
                    <option value="">— Not set —</option>
                    {CAMPUSES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  {!p.campus && p.suggestedCampus && (
                    <button
                      type="button"
                      onClick={() => {
                        const campus = normaliseCampus(p.suggestedCampus);
                        if (campus) onSet(p.email, campus);
                      }}
                      className="text-xs font-semibold text-brand-600 hover:underline"
                    >
                      Use {p.suggestedCampus}
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

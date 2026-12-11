/**
 * Exam Sessions (admin) — one row per QPSB session, e.g. "November 2026 ESE"
 * and "December 2026 Supplementary".
 *
 * Each session has its own course workbook and Drive folders, and the portal
 * keeps each session's boards and faculty overrides apart. Administrators can
 * work in any session (the switcher in the header); HoDs only ever see the
 * one marked current here. Archiving a session stops the automatic jobs for
 * it — folder access, final copies, reminders — but keeps it viewable.
 *
 * Saving checks the settings with Google first, so a workbook the portal
 * cannot open is refused with the reason instead of failing on every page.
 */
import { useState } from 'react';
import { CheckCircle2, ExternalLink, Pencil, Star } from 'lucide-react';
import type { ExamSession } from '@shared/types';
import {
  createSessionSchema,
  updateSessionSchema,
  type SessionFieldsInput,
} from '@shared/schemas/session';
import { ONE_DAY_MAX_COURSES, SUPPLEMENTARY_MAX_DAYS } from '@shared/domain/board-days';
import { Button } from '@/components/ui/Button';
import { BoardFolders } from '@/components/admin/BoardFolders';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateLong } from '@/lib/format';
import {
  useCreateSession,
  useExamSessions,
  useMakeSessionCurrent,
  useRewriteQpsbFolderSheet,
  useSwitchSession,
  useUpdateSession,
} from '@/lib/hooks';

const INPUT =
  'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none';

const EMPTY: SessionFieldsInput = {
  name: '',
  examPeriod: '',
  spreadsheetId: '',
  driveRootFolderId: '',
  finalCopyFolderId: '',
  blueprintFolderId: '',
  templateFolderId: '',
  qpsbColumn: 'QPSB',
  supplementary: false,
};

const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;

export default function SessionsPage() {
  const list = useExamSessions();
  const makeCurrent = useMakeSessionCurrent();
  const rewriteSheet = useRewriteQpsbFolderSheet();
  const switchTo = useSwitchSession();
  const [editing, setEditing] = useState<ExamSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const data = list.data;

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">Exam Sessions</h2>
      <p className="mt-1 max-w-3xl text-sm text-slate-500">
        Each QPSB session has its own course workbook and Drive folders, and its own boards and
        faculty overrides. Administrators can work in any session from the switcher at the top;
        Heads of Department see only the <strong>current</strong> session.
      </p>

      {list.isPending && (
        <div className="mt-5">
          <LoadingState label="Loading exam sessions…" />
        </div>
      )}
      {list.error && (
        <div className="mt-5">
          <ErrorState error={list.error} />
        </div>
      )}

      {notice && (
        <p className="mt-5 flex items-center gap-2 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {notice}
        </p>
      )}

      {data && (
        <div className="mt-5 space-y-8">
          <section>
            <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Sessions</h3>
            {(makeCurrent.error || rewriteSheet.error) && (
              <div className="mt-2">
                <ErrorState error={makeCurrent.error ?? rewriteSheet.error} />
              </div>
            )}
            {data.sessions.length === 0 ? (
              <div className="mt-3">
                <EmptyState title="No exam sessions yet" hint="Add the first one below." />
              </div>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-2.5">Session</th>
                      <th className="px-4 py-2.5">Workbook &amp; folders</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sessions.map((s) => {
                      const isCurrent = s.id === data.currentId;
                      const isActive = s.id === data.activeId;
                      return (
                        <tr key={s.id} className={isActive ? 'bg-brand-50/40' : undefined}>
                          <td className="px-4 py-3 align-top">
                            <p className="font-semibold text-slate-800">{s.name}</p>
                            <p className="text-xs text-slate-500">
                              {s.examPeriod ? `Emails say “${s.examPeriod}”` : 'No period in email subjects'}
                              {' · '}added {formatDateLong(s.createdAt.slice(0, 10))}
                            </p>
                          </td>
                          <td className="px-4 py-3 align-top text-xs">
                            <ul className="space-y-0.5">
                              <LinkItem href={sheetUrl(s.spreadsheetId)} label="Course workbook" />
                              <LinkItem href={folderUrl(s.driveRootFolderId)} label="Board folders" />
                              {s.finalCopyFolderId ? (
                                <LinkItem href={folderUrl(s.finalCopyFolderId)} label="Final-copy folder" />
                              ) : (
                                <li className="text-slate-400">No final copies</li>
                              )}
                              {s.blueprintFolderId ? (
                                <LinkItem href={folderUrl(s.blueprintFolderId)} label="Blueprint folder" />
                              ) : (
                                <li className="text-slate-400">No blueprints</li>
                              )}
                              {s.templateFolderId ? (
                                <LinkItem href={folderUrl(s.templateFolderId)} label="Template folder" />
                              ) : (
                                <li className="text-slate-400">No template folder</li>
                              )}
                              {s.supplementary && (
                                <li className="text-slate-500">
                                  Supplementary — boards of up to {ONE_DAY_MAX_COURSES} courses get 1 day, the rest at most {SUPPLEMENTARY_MAX_DAYS}
                                </li>
                              )}
                              {s.qpsbColumn !== 'QPSB' && (
                                <li className="text-slate-500">Boards read from column “{s.qpsbColumn}”</li>
                              )}
                            </ul>
                          </td>
                          <td className="px-4 py-3 align-top">
                            {isCurrent ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                                <Star className="h-3 w-3" aria-hidden="true" />
                                Current — HoDs see this
                              </span>
                            ) : s.archived ? (
                              <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                                Archived
                              </span>
                            ) : (
                              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                                Live — admins only
                              </span>
                            )}
                            {isActive && <p className="mt-1 text-xs text-slate-500">You are working here</p>}
                          </td>
                          <td className="px-4 py-3 text-right align-top">
                            <div className="flex flex-wrap justify-end gap-2">
                              {!isActive && (
                                <Button variant="secondary" onClick={() => switchTo(isCurrent ? null : s.id)}>
                                  Open
                                </Button>
                              )}
                              {!isCurrent && !s.archived && (
                                <Button
                                  variant="secondary"
                                  loading={makeCurrent.isPending && makeCurrent.variables === s.id}
                                  onClick={() =>
                                    makeCurrent.mutate(s.id, {
                                      onSuccess: () => setNotice(`${s.name} is now the session HoDs see.`),
                                    })
                                  }
                                >
                                  Make current
                                </Button>
                              )}
                              {isActive && (
                                // Runs in the session being worked in, so only offered on its row.
                                <Button
                                  variant="secondary"
                                  title="Write every board's progress into this workbook's QPSB_Folder tab now"
                                  loading={rewriteSheet.isPending}
                                  onClick={() =>
                                    rewriteSheet.mutate(undefined, {
                                      onSuccess: ({ rows }) =>
                                        setNotice(
                                          rows === 0
                                            ? `${s.name}: QPSB_Folder tab rewritten — no board has progress yet, so it holds only the office's folder rows.`
                                            : `${s.name}: QPSB_Folder tab rewritten — ${rows} ${rows === 1 ? 'row' : 'rows'}.`,
                                        ),
                                    })
                                  }
                                >
                                  Update QPSB_Folder sheet
                                </Button>
                              )}
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  setEditing(s);
                                  setNotice(null);
                                  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {(() => {
            // Board folders are made in the session being worked in.
            const active = data.sessions.find((s) => s.id === data.activeId);
            return active && !active.archived ? <BoardFolders session={active} /> : null;
          })()}

          <SessionForm
            key={editing?.id ?? 'new'}
            editing={editing}
            isCurrent={editing?.id === data.currentId}
            onDone={(message) => {
              setEditing(null);
              setNotice(message);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}
    </div>
  );
}

function LinkItem({ href, label }: { href: string; label: string }) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-brand-600 hover:underline"
      >
        {label}
        <ExternalLink className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    </li>
  );
}

function SessionForm({
  editing,
  isCurrent,
  onDone,
  onCancel,
}: {
  editing: ExamSession | null;
  isCurrent: boolean;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const create = useCreateSession();
  const update = useUpdateSession();
  const [fields, setFields] = useState<SessionFieldsInput>(
    editing ? { ...editing, templateFolderId: editing.templateFolderId ?? '' } : EMPTY,
  );
  const [makeCurrent, setMakeCurrent] = useState(true);
  const [archived, setArchived] = useState(editing?.archived ?? false);
  // Checked here first, with the same schema the server uses, so a mistake
  // reads as a sentence rather than as the server's validation report.
  const [problem, setProblem] = useState<string | null>(null);

  const saving = create.isPending || update.isPending;
  const error = create.error ?? update.error;
  const set = (key: keyof SessionFieldsInput) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setFields((f) => ({ ...f, [key]: e.target.value }));

  function found(boards: number | null) {
    return boards === null ? '' : ` ${boards} board${boards === 1 ? '' : 's'} found in the workbook.`;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = editing
      ? updateSessionSchema.safeParse({ ...fields, archived })
      : createSessionSchema.safeParse({ ...fields, makeCurrent });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Check the details and try again.');
      return;
    }
    setProblem(null);
    if (editing) {
      update.mutate(
        { id: editing.id, ...fields, archived },
        { onSuccess: (r) => onDone(`Saved ${fields.name}.${found(r.boards)}`) },
      );
    } else {
      create.mutate(
        { ...fields, makeCurrent },
        {
          onSuccess: (r) =>
            onDone(
              `Added ${fields.name}${makeCurrent ? ' — HoDs now see it' : ''}.${found(r.boards)}`,
            ),
        },
      );
    }
  }

  return (
    <section>
      <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {editing ? `Edit ${editing.name}` : 'Add a session'}
      </h3>
      <p className="mt-1 mb-3 max-w-3xl text-sm text-slate-500">
        Paste links or ids. The workbook needs the same Sheet1 layout as before, and the portal’s
        service account must be able to open it (Editor, for the QPSB_Folder copy) and the Drive
        folders. Board folders can be created from this page once the session is saved.
      </p>

      <form onSubmit={submit} className="grid max-w-3xl gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-600">
          Name
          <input className={INPUT} value={fields.name} onChange={set('name')} placeholder="December 2026 Supplementary" required />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Exam period in email subjects
          <input className={INPUT} value={fields.examPeriod} onChange={set('examPeriod')} placeholder="December 2026" />
        </label>
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
          Course workbook
          <input className={INPUT} value={fields.spreadsheetId} onChange={set('spreadsheetId')} placeholder="https://docs.google.com/spreadsheets/d/…" required />
        </label>
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
          Drive folder holding the board folders
          <input className={INPUT} value={fields.driveRootFolderId} onChange={set('driveRootFolderId')} placeholder="https://drive.google.com/drive/folders/…" required />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Final-copy folder <span className="font-normal text-slate-400">(optional — blank: no copies)</span>
          <input className={INPUT} value={fields.finalCopyFolderId} onChange={set('finalCopyFolderId')} placeholder="A new folder for this session" />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Blueprint folder{' '}
          <span className="font-normal text-slate-400">
            (blank: no blueprints — Blueprint Management is hidden, e.g. supplementary)
          </span>
          <input className={INPUT} value={fields.blueprintFolderId} onChange={set('blueprintFolderId')} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Template folder{' '}
          <span className="font-normal text-slate-400">
            (for Create board folders — templates, and a “5) QPSB-Instructions…” subfolder of guidelines)
          </span>
          <input className={INPUT} value={fields.templateFolderId} onChange={set('templateFolderId')} placeholder="https://drive.google.com/drive/folders/…" />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Sheet1 column naming each board
          <input className={INPUT} value={fields.qpsbColumn} onChange={set('qpsbColumn')} required />
        </label>

        <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={fields.supplementary ?? false}
            onChange={(e) => setFields((f) => ({ ...f, supplementary: e.target.checked }))}
          />
          <span>
            <span className="font-semibold">Supplementary examination</span>
            <span className="block text-xs text-slate-500">
              A board with up to {ONE_DAY_MAX_COURSES} courses gets 1 day, fixed. A larger board
              chooses 1 to {SUPPLEMENTARY_MAX_DAYS} days.
            </span>
          </span>
        </label>

        <div className="flex flex-col justify-end gap-2 text-sm text-slate-700">
          {editing ? (
            <label className="flex items-center gap-2" title={isCurrent ? 'Make another session current first' : undefined}>
              <input type="checkbox" checked={archived} disabled={isCurrent} onChange={(e) => setArchived(e.target.checked)} />
              Archived — automatic jobs stop; still viewable
            </label>
          ) : (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={makeCurrent} onChange={(e) => setMakeCurrent(e.target.checked)} />
              Make it current — HoDs see this session
            </label>
          )}
        </div>

        {problem && <p className="text-sm font-semibold text-red-700 sm:col-span-2">{problem}</p>}
        {error && !problem && (
          <div className="sm:col-span-2">
            <ErrorState error={error} />
          </div>
        )}

        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" loading={saving}>
            {editing ? 'Save changes' : 'Add session'}
          </Button>
          {editing && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}

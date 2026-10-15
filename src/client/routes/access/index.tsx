/**
 * Users & Access (admin) — who may sign in, and as what.
 *
 * Replaces the `Access` sheet tab. Changes apply to people already signed in
 * within about a minute: the server re-checks the list on every request, so
 * removing someone does not wait for their session to run out.
 *
 * Configured administrators (ADMIN_EMAILS) are listed but locked — they are
 * what guarantees someone can always sign in to fix a mistake made here.
 */
import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  History,
  Lock,
  Pencil,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import type { AccessEntry, AccessLogRow } from '@shared/types';
import { saveAccessSchema, type SaveAccessInput } from '@shared/schemas/access';
import { GmailConnection } from '@/components/admin/GmailConnection';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatChatTime, formatDateLong } from '@/lib/format';
import {
  useAccessHistory,
  useAccessList,
  useRemoveAccess,
  useSaveAccess,
  useSession,
} from '@/lib/hooks';

const INPUT =
  'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500';

export default function AccessPage() {
  const list = useAccessList();
  const save = useSaveAccess();
  const remove = useRemoveAccess();
  const { data: me } = useSession();

  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<AccessEntry | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useAccessHistory(historyOpen);

  const data = list.data;
  const needle = filter.trim().toLowerCase();
  const users = useMemo(
    () =>
      (data?.users ?? []).filter(
        (u) =>
          !needle ||
          u.email.includes(needle) ||
          u.name.toLowerCase().includes(needle) ||
          u.departments.some((d) => d.toLowerCase().includes(needle)),
      ),
    [data, needle],
  );

  const admins = users.filter((u) => u.role === 'admin');
  const hods = users.filter((u) => u.role !== 'admin');

  function removeUser(email: string) {
    remove.mutate(email, { onSettled: () => setConfirmRemove(null) });
  }

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">Users &amp; Access</h2>
      <p className="mt-1 text-sm text-slate-500">
        Who can sign in to the portal, and what they can do. Changes apply to
        people already signed in within about a minute.
      </p>

      {list.isPending && (
        <div className="mt-5">
          <LoadingState label="Loading the access list…" />
        </div>
      )}
      {list.error && (
        <div className="mt-5">
          <ErrorState error={list.error} />
        </div>
      )}

      {data && (
        <div className="mt-5 space-y-8">
          <GmailConnection />

          <Section
            title={editing ? `Edit ${editing.email}` : 'Give someone access'}
            description={`Only @${data.domain} Google accounts can sign in.`}
          >
            <AccessForm
              // Remount when switching between people, so the form starts
              // from the chosen row rather than from the last one's edits.
              key={editing?.email ?? 'new'}
              editing={editing}
              domain={data.domain}
              departments={data.departments}
              saving={save.isPending}
              error={save.error}
              onCancel={() => {
                setEditing(null);
                save.reset();
              }}
              onSave={(input) =>
                save.mutate(input, {
                  onSuccess: () => setEditing(null),
                })
              }
            />
          </Section>

          {remove.error && <ErrorState error={remove.error} />}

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
                  placeholder="Name, email or department"
                  className="block w-72 rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
                />
              </div>
            </label>
            <p className="pb-2 text-sm text-slate-600">
              {data.users.filter((u) => u.role === 'admin').length} administrators ·{' '}
              {data.users.filter((u) => u.role !== 'admin').length} HoDs
            </p>
          </div>

          <Section
            title="Heads of Department"
            description="Each HoD sees and acts on the boards of their own departments only."
          >
            <UserTable
              users={hods}
              emptyTitle={needle ? 'No HoDs match that search' : 'No HoDs yet'}
              emptyHint={needle ? undefined : 'Use the form above to give a HoD access.'}
              selfEmail={me?.email}
              confirmRemove={confirmRemove}
              removing={remove.isPending ? remove.variables : undefined}
              onEdit={(u) => {
                setEditing(u);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onAskRemove={setConfirmRemove}
              onRemove={removeUser}
            />
          </Section>

          <Section
            title="Administrators"
            description="Administrators see every board and manage this list. Locked rows are set in the portal’s configuration."
          >
            <UserTable
              users={admins}
              emptyTitle="No administrators match that search"
              selfEmail={me?.email}
              confirmRemove={confirmRemove}
              removing={remove.isPending ? remove.variables : undefined}
              onEdit={(u) => {
                setEditing(u);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onAskRemove={setConfirmRemove}
              onRemove={removeUser}
            />
          </Section>

          <section>
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-expanded={historyOpen}
              className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-500 uppercase hover:text-slate-700"
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              Change history
              {historyOpen ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            {historyOpen && (
              <div className="mt-3">
                {history.isPending && <LoadingState label="Loading history…" />}
                {history.error && <ErrorState error={history.error} />}
                {history.data && <HistoryTable rows={history.data.history} />}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

// ── Form ──────────────────────────────────────────────────────────────

function AccessForm({
  editing,
  domain,
  departments,
  saving,
  error,
  onCancel,
  onSave,
}: {
  editing: AccessEntry | null;
  domain: string;
  departments: string[];
  saving: boolean;
  error: unknown;
  onCancel: () => void;
  onSave: (input: SaveAccessInput) => void;
}) {
  const [email, setEmail] = useState(editing?.email ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [role, setRole] = useState<'hod' | 'admin'>(
    editing?.role === 'admin' ? 'admin' : 'hod',
  );
  const [chosen, setChosen] = useState<string[]>(editing?.departments ?? []);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function addDepartment(value: string) {
    const d = value.trim();
    if (d && !chosen.some((c) => c.toLowerCase() === d.toLowerCase())) {
      setChosen([...chosen, d]);
    }
    setDraft('');
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    // A department typed but not yet added with Enter still counts.
    const pending = draft.trim();
    const all =
      pending && !chosen.some((c) => c.toLowerCase() === pending.toLowerCase())
        ? [...chosen, pending]
        : chosen;

    const input: SaveAccessInput = {
      email,
      name,
      role,
      departments: role === 'hod' ? all : [],
    };

    // The same schema the server applies — this is only for a faster answer.
    const parsed = saveAccessSchema.safeParse(input);
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Check the details and try again.');
      return;
    }
    if (!parsed.data.email.endsWith(`@${domain}`)) {
      setProblem(`Only @${domain} addresses can sign in.`);
      return;
    }

    setProblem(null);
    setChosen(all);
    setDraft('');
    onSave(input);
  }

  const available = departments.filter(
    (d) => !chosen.some((c) => c.toLowerCase() === d.toLowerCase()),
  );

  return (
    <form
      onSubmit={submit}
      className="grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      <label className="text-xs font-semibold text-slate-600">
        Email
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={Boolean(editing)}
          placeholder={`name@${domain}`}
          required
          className={INPUT}
        />
      </label>

      <label className="text-xs font-semibold text-slate-600">
        Name
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Dr. A. Rao"
          required
          className={INPUT}
        />
      </label>

      <fieldset className="text-xs font-semibold text-slate-600">
        <legend>Role</legend>
        <div className="mt-1 flex gap-2">
          {(['hod', 'admin'] as const).map((r) => (
            <label
              key={r}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md px-3 py-2 text-sm ring-1 ring-inset ${
                role === r
                  ? 'bg-brand-600 text-white ring-brand-600'
                  : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-100'
              }`}
            >
              <input
                type="radio"
                name="role"
                value={r}
                checked={role === r}
                onChange={() => setRole(r)}
                className="sr-only"
              />
              {r === 'hod' ? 'HoD' : 'Administrator'}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="text-xs font-semibold text-slate-600">
        <label htmlFor="access-department">Departments</label>
        {role === 'admin' ? (
          <p className="mt-1 py-2 text-sm font-normal text-slate-500">
            All departments.
          </p>
        ) : (
          <>
            <input
              id="access-department"
              type="text"
              list="access-department-options"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addDepartment(draft);
                }
              }}
              onBlur={() => draft && addDepartment(draft)}
              placeholder="Pick or type, then Enter"
              className={INPUT}
            />
            <datalist id="access-department-options">
              {available.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
            {chosen.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {chosen.map((d) => (
                  <li
                    key={d}
                    className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-0.5 pr-1 pl-2.5 text-xs font-semibold text-brand-600"
                  >
                    {d}
                    <button
                      type="button"
                      onClick={() => setChosen(chosen.filter((c) => c !== d))}
                      aria-label={`Remove ${d}`}
                      className="rounded-full p-0.5 hover:bg-brand-100"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" loading={saving}>
          <UserCog className="h-4 w-4" aria-hidden="true" />
          {editing ? 'Save changes' : 'Give access'}
        </Button>
        {editing && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>

      {(problem || Boolean(error)) && (
        <div className="sm:col-span-2 lg:col-span-4">
          <ErrorState error={problem ? new Error(problem) : error} />
        </div>
      )}
    </form>
  );
}

// ── Tables ────────────────────────────────────────────────────────────

function UserTable({
  users,
  emptyTitle,
  emptyHint,
  selfEmail,
  confirmRemove,
  removing,
  onEdit,
  onAskRemove,
  onRemove,
}: {
  users: AccessEntry[];
  emptyTitle: string;
  emptyHint?: string;
  selfEmail: string | undefined;
  confirmRemove: string | null;
  removing: string | undefined;
  onEdit: (user: AccessEntry) => void;
  onAskRemove: (email: string | null) => void;
  onRemove: (email: string) => void;
}) {
  if (users.length === 0) return <EmptyState title={emptyTitle} hint={emptyHint} />;

  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
      <table className="w-full min-w-3xl border-collapse bg-white text-sm">
        <thead>
          <tr className="bg-slate-50 text-left text-xs tracking-wide text-slate-600 uppercase">
            <th scope="col" className="px-3 py-2.5">Name</th>
            <th scope="col" className="px-3 py-2.5">Email</th>
            <th scope="col" className="px-3 py-2.5">Departments</th>
            <th scope="col" className="px-3 py-2.5">Added</th>
            <th scope="col" className="px-3 py-2.5">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {users.map((user) => {
            const isSelf = user.email === selfEmail?.toLowerCase();
            const locked = user.builtIn || isSelf;

            return (
              <tr key={user.email}>
                <td className="px-3 py-2.5 font-medium text-slate-800">
                  {user.name || <span className="font-normal text-slate-400">—</span>}
                  {isSelf && (
                    <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-600">{user.email}</td>
                <td className="px-3 py-2.5 text-xs text-slate-600">
                  {user.role === 'admin' ? 'All' : user.departments.join(', ')}
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-500">
                  {user.builtIn ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Configured
                    </span>
                  ) : user.addedAt ? (
                    <>
                      {user.addedBy}
                      <span className="block">{formatDateLong(user.addedAt.slice(0, 10))}</span>
                    </>
                  ) : (
                    'Sample account'
                  )}
                </td>
                <td className="px-3 py-2.5">
                  {locked ? (
                    <span
                      className="inline-flex items-center gap-1 text-xs text-slate-400"
                      title={
                        user.builtIn
                          ? 'Set in the portal’s configuration'
                          : 'You can’t change your own access'
                      }
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      Locked
                    </span>
                  ) : confirmRemove === user.email ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-600">Remove access?</span>
                      <Button
                        variant="danger"
                        loading={removing === user.email}
                        onClick={() => onRemove(user.email)}
                      >
                        Remove
                      </Button>
                      <Button variant="secondary" onClick={() => onAskRemove(null)}>
                        Keep
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => onEdit(user)}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </Button>
                      <Button variant="secondary" onClick={() => onAskRemove(user.email)}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function describeGrant(grant: AccessLogRow['before']): string {
  if (!grant) return '—';
  return grant.role === 'admin'
    ? 'Administrator'
    : `HoD · ${grant.departments.join(', ')}`;
}

function HistoryTable({ rows }: { rows: AccessLogRow[] }) {
  if (rows.length === 0) {
    return <EmptyState title="No changes yet" hint="Every grant, edit and removal is recorded here." />;
  }

  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
      <table className="w-full min-w-3xl border-collapse bg-white text-sm">
        <thead>
          <tr className="bg-slate-50 text-left text-xs tracking-wide text-slate-600 uppercase">
            <th scope="col" className="px-3 py-2.5">When</th>
            <th scope="col" className="px-3 py-2.5">By</th>
            <th scope="col" className="px-3 py-2.5">Change</th>
            <th scope="col" className="px-3 py-2.5">Person</th>
            <th scope="col" className="px-3 py-2.5">Before</th>
            <th scope="col" className="px-3 py-2.5">After</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-xs text-slate-600">
          {rows.map((row, i) => (
            <tr key={`${row.at}-${i}`}>
              <td className="px-3 py-2.5 whitespace-nowrap">
                {formatDateLong(row.at.slice(0, 10))}
                <span className="block text-slate-400">{formatChatTime(row.at)}</span>
              </td>
              <td className="px-3 py-2.5">{row.actorEmail}</td>
              <td className="px-3 py-2.5 font-semibold capitalize text-slate-700">{row.change}</td>
              <td className="px-3 py-2.5">{row.email}</td>
              <td className="px-3 py-2.5">{describeGrant(row.before)}</td>
              <td className="px-3 py-2.5">{describeGrant(row.after)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {title}
      </h3>
      <p className="mt-1 mb-3 text-sm text-slate-500">{description}</p>
      {children}
    </section>
  );
}

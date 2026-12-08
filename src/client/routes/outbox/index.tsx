/**
 * Email Outbox (test portals only) — every email the portal would have sent,
 * recorded instead of sent (MAIL_SIMULATE on a sample-data portal). An admin
 * sees all of it and can clear it; an HoD sees only the emails addressed to
 * them, as their own inbox would.
 *
 * The list is the outbox, newest first; the pane shows one email exactly as
 * it would have arrived: sender, recipients, subject and the formatted body
 * (or its plain-text part). Nothing here ever reaches Gmail. On the live
 * portal the server reports the outbox disabled and this page says so.
 */
import { useMemo, useState } from 'react';
import { Mail, Search, Trash2 } from 'lucide-react';
import type { SimulatedEmail } from '@shared/types';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { useClearMailOutbox, useMailOutbox, useSession } from '@/lib/hooks';

/** "8 Dec, 3:42:10 pm" in India time — seconds, because a flow sends several at once. */
function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

function matches(email: SimulatedEmail, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [email.subject, ...email.to, ...email.cc].some((v) =>
    v.toLowerCase().includes(q),
  );
}

export default function OutboxPage() {
  const { data, isPending, error } = useMailOutbox();
  const isAdmin = useSession().data?.role === 'admin';
  const clear = useClearMailOutbox();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const emails = useMemo(
    () => (data?.emails ?? []).filter((e) => matches(e, query)),
    [data, query],
  );
  const selected = emails.find((e) => e.id === selectedId) ?? emails[0] ?? null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-brand-700">Email Outbox</h1>
        <p className="mt-1 text-sm text-slate-600">
          {isAdmin
            ? 'Every email this test portal would have sent, newest first.'
            : 'Every email this test portal would have sent to you (To or Cc), newest first.'}
        </p>
      </div>

      {isPending && <LoadingState />}
      {error && <ErrorState error={error} />}

      {data && !data.enabled && (
        <EmptyState
          title="This portal sends real email"
          hint="The Email Outbox exists only on the test portal, where emails are recorded instead of sent."
        />
      )}

      {data?.enabled && (
        <>
          <div
            role="note"
            className="rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <p className="font-semibold">Simulated — nothing here was sent.</p>
            <p className="mt-0.5">
              On the test portal every email is recorded on this page instead of
              going out through Gmail. No inbox receives any of them.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search subject or recipient"
                aria-label="Search emails"
                className="w-72 rounded-md border border-slate-300 py-1.5 pr-3 pl-8 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
              />
            </div>
            <span className="text-sm text-slate-600">
              {data.emails.length}{' '}
              {data.emails.length === 1 ? 'email' : 'emails'}
              {query && ` · ${emails.length} shown`}
            </span>

            {isAdmin && (
              <div className="ml-auto flex items-center gap-2">
                {confirmClear ? (
                  <>
                    <span className="text-sm text-slate-700">
                      Delete every recorded email?
                    </span>
                    <Button
                      variant="secondary"
                      onClick={() => setConfirmClear(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="danger"
                      loading={clear.isPending}
                      onClick={() =>
                        clear.mutate(undefined, {
                          onSuccess: () => {
                            setConfirmClear(false);
                            setSelectedId(null);
                          },
                        })
                      }
                    >
                      Clear outbox
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={data.emails.length === 0}
                    onClick={() => setConfirmClear(true)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Clear outbox
                  </Button>
                )}
              </div>
            )}
          </div>
          {clear.error && <ErrorState error={clear.error} />}

          {data.emails.length === 0 ? (
            <EmptyState
              title="No emails yet"
              hint={
                isAdmin
                  ? 'Take a step in the workflow — submit, approve, offer dates — and the email it sends appears here within a few seconds.'
                  : 'When the portal emails you — your board submitted, approved, dates offered — it appears here within a few seconds.'
              }
            />
          ) : emails.length === 0 ? (
            <EmptyState title="No email matches the search" />
          ) : (
            <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
              <ul className="max-h-[75vh] divide-y divide-slate-100 overflow-y-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
                {emails.map((email) => {
                  const active = selected?.id === email.id;
                  return (
                    <li key={email.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(email.id)}
                        aria-current={active}
                        className={`block w-full px-4 py-3 text-left transition ${
                          active ? 'bg-brand-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-xs text-slate-500">
                          {formatWhen(email.at)}
                        </p>
                        <p className="mt-0.5 text-sm font-semibold text-slate-800">
                          {email.subject}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-600">
                          To: {email.to.join(', ')}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {selected && <EmailView email={selected} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EmailView({ email }: { email: SimulatedEmail }) {
  const [plain, setPlain] = useState(false);
  const showPlain = plain || !email.html;

  return (
    <article className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <header className="space-y-1 border-b border-slate-200 px-5 py-4 text-sm">
        <h2 className="flex items-start gap-2 text-base font-bold text-slate-900">
          <Mail
            className="mt-0.5 h-4 w-4 shrink-0 text-brand-600"
            aria-hidden="true"
          />
          {email.subject}
        </h2>
        <dl className="grid grid-cols-[4rem_1fr] gap-x-2 gap-y-0.5 text-slate-700">
          <dt className="text-slate-500">From</dt>
          <dd>{email.from || '—'}</dd>
          <dt className="text-slate-500">To</dt>
          <dd className="break-words">{email.to.join(', ')}</dd>
          {email.cc.length > 0 && (
            <>
              <dt className="text-slate-500">Cc</dt>
              <dd className="break-words">{email.cc.join(', ')}</dd>
            </>
          )}
          <dt className="text-slate-500">When</dt>
          <dd>{formatWhen(email.at)} (not sent)</dd>
        </dl>
        {email.html && (
          <div className="flex gap-1 pt-2">
            {(['Formatted', 'Plain text'] as const).map((label) => {
              const on = (label === 'Plain text') === plain;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => setPlain(label === 'Plain text')}
                  aria-pressed={on}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    on
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {showPlain ? (
        <pre className="max-h-[65vh] overflow-auto px-5 py-4 font-sans text-sm whitespace-pre-wrap text-slate-800">
          {email.text}
        </pre>
      ) : (
        // An empty sandbox: the email's HTML is shown, never run, and its
        // links cannot navigate the portal.
        <iframe
          title={`Email: ${email.subject}`}
          sandbox=""
          srcDoc={email.html ?? ''}
          className="h-[65vh] w-full rounded-b-xl"
        />
      )}
    </article>
  );
}

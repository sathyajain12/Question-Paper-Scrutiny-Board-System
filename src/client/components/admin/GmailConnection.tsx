import { useState } from 'react';
import { Mail, MailCheck } from 'lucide-react';
import { formatDateLong } from '@/lib/format';
import { useDisconnectMail, useMailStatus } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

/** What came back from Google, from the `?gmail=` the callback redirects with. */
function outcomeMessage(outcome: string, sender: string): { ok: boolean; text: string } | null {
  if (outcome === 'connected') return { ok: true, text: `Connected. Notifications now go out from ${sender}.` };
  if (outcome === 'cancelled') return { ok: false, text: 'Connecting was cancelled on the Google screen.' };
  if (outcome === 'expired') return { ok: false, text: 'That attempt expired. Press Connect Gmail again.' };
  if (outcome === 'no-permission') return { ok: false, text: 'Google did not grant permission to send email. Tick the “Send email on your behalf” box when asked.' };
  if (outcome === 'no-refresh-token') return { ok: false, text: 'Google did not return a lasting connection. Remove the portal’s access at myaccount.google.com → Security → Third-party access, then connect again.' };
  if (outcome.startsWith('wrong-account:')) {
    return { ok: false, text: `You chose ${outcome.slice(14)}. Sign in as ${sender} on the Google screen — only that account can send.` };
  }
  if (outcome === 'failed') return { ok: false, text: 'Connecting failed. Try again, and check that the Gmail API is enabled in Google Cloud.' };
  return null;
}

/**
 * Admin panel for the Gmail account notifications are sent from. Connecting
 * is a top-level navigation to Google, so it is a plain link to the Worker
 * rather than a fetch.
 */
export function GmailConnection() {
  const status = useMailStatus();
  const disconnect = useDisconnectMail();
  const [outcome] = useState(() => new URLSearchParams(window.location.search).get('gmail'));
  const [confirming, setConfirming] = useState(false);

  const data = status.data;
  const message = data && outcome ? outcomeMessage(outcome, data.sender) : null;

  return (
    <section className="rounded-lg bg-slate-50 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
        {data?.connected ? (
          <MailCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
        ) : (
          <Mail className="h-4 w-4 text-slate-500" aria-hidden="true" />
        )}
        Email notifications
      </h3>

      {status.error && <ErrorState error={status.error} />}

      {data && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          {data.connected ? (
            <p className="text-slate-700">
              Sending from <span className="font-semibold">{data.account}</span>
              {data.connectedAt && (
                <span className="text-slate-500">
                  {' '}· connected {formatDateLong(data.connectedAt.slice(0, 10))}
                  {data.connectedBy ? ` by ${data.connectedBy}` : ''}
                </span>
              )}
            </p>
          ) : (
            <p className="text-amber-800">
              Not sending yet — notifications are only logged until{' '}
              <span className="font-semibold">{data.sender}</span> is connected.
            </p>
          )}

          <div className="ml-auto flex gap-2">
            <a
              href="/api/mail/connect"
              className="inline-flex items-center gap-2 rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
            >
              {data.connected ? 'Reconnect' : 'Connect Gmail'}
            </a>
            {data.connected &&
              (confirming ? (
                <>
                  <Button variant="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onSettled: () => setConfirming(false) })}>
                    Stop sending
                  </Button>
                  <Button variant="secondary" onClick={() => setConfirming(false)}>
                    Keep
                  </Button>
                </>
              ) : (
                <Button variant="secondary" onClick={() => setConfirming(true)}>
                  Disconnect
                </Button>
              ))}
          </div>

          {data.connected && !data.drive && (
            <p className="w-full rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <strong>Google Drive is not allowed yet.</strong> The final-submission copy is made as{' '}
              {data.account} so the office owns it — press <strong>Reconnect</strong>, sign in as {data.account}{' '}
              and allow Drive as well as email.
            </p>
          )}

          {!data.connected && (
            <p className="w-full text-xs text-slate-500">
              On the Google screen, sign in as {data.sender} and allow “Send email on your behalf” and Google Drive.
              Emails then go out from that account and appear in its Sent folder.
            </p>
          )}
        </div>
      )}

      {message && (
        <p
          role="status"
          className={`mt-3 rounded-md px-3 py-2 text-sm ${message.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}
        >
          {message.text}
        </p>
      )}
      {disconnect.error && <ErrorState error={disconnect.error} />}
    </section>
  );
}

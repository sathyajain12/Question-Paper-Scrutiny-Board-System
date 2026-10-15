/**
 * Sending through the office's own Gmail account (Gmail API, `gmail.send`).
 *
 * An administrator connects the account once from the portal (routes/mail.ts);
 * that stores a refresh token in the BoardStore. Each send trades it for a
 * short-lived access token — cached in KV so a burst of notifications costs
 * one token exchange — and posts a raw MIME message. Mail therefore comes
 * from the real address and lands in its Sent folder like any other.
 */
import type { Env } from '../env';
import { BOARD_STORE_ID, type MailConnection } from '../durable-objects/board-store';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
/** Google access tokens live an hour; stop reusing one well before that. */
const ACCESS_TOKEN_TTL_SECONDS = 50 * 60;

const accessTokenKey = (account: string) => `gmail:access-token:${account}`;

function store(env: Env['Bindings']) {
  return env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
}

export async function gmailConnection(env: Env['Bindings']): Promise<MailConnection | null> {
  return store(env).mailConnection();
}

/**
 * Whether sending would work right now, without sending anything: a Gmail
 * account is connected and Google still accepts its saved connection.
 */
export async function checkGmailReady(env: Env['Bindings']): Promise<string | null> {
  const connection = await gmailConnection(env);
  if (!connection) return 'No Gmail account is connected — connect it under Users & Access.';
  try {
    await accessToken(env, connection);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'The Gmail connection was refused.';
  }
}

/**
 * An access token for the connected office account, for Google Drive — the
 * final-submission copy is made as that account so the admin owns it. Throws
 * with a message for the admin when nothing is connected or Drive was not
 * granted (a connection made before the copy existed must be reconnected).
 */
export async function officeDriveToken(env: Env['Bindings']): Promise<{ token: string; account: string }> {
  const connection = await gmailConnection(env);
  if (!connection) throw new Error('The office Google account is not connected — connect it under Users & Access.');
  if (!connection.scopes?.includes('https://www.googleapis.com/auth/drive')) {
    throw new Error(
      `${connection.account} has not allowed Google Drive yet — press Reconnect under Users & Access and allow Drive.`,
    );
  }
  return { token: await accessToken(env, connection), account: connection.account };
}

async function accessToken(env: Env['Bindings'], connection: MailConnection): Promise<string> {
  const cached = await env.CACHE.get(accessTokenKey(connection.account));
  if (cached) return cached;

  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: connection.refreshToken,
      client_id: env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !body.access_token) {
    // invalid_grant = access revoked, password changed, or the connection
    // otherwise went stale. Someone has to reconnect from the portal.
    throw new Error(
      `Gmail refused the saved connection for ${connection.account} (${body.error ?? res.status}). Reconnect it from Users & Access.`,
    );
  }

  await env.CACHE.put(accessTokenKey(connection.account), body.access_token, {
    expirationTtl: ACCESS_TOKEN_TTL_SECONDS,
  });
  return body.access_token;
}

// ── MIME ─────────────────────────────────────────────────────────────

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const utf8 = (text: string) => new TextEncoder().encode(text);

/** RFC 2047 encoded-word, so non-ASCII subjects ("—", "·") survive. */
function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7F]*$/.test(value) ? value : `=?UTF-8?B?${base64(utf8(value))}?=`;
}

/** Base64 body wrapped at 76 characters, as RFC 2045 requires. */
function encodeBody(text: string): string {
  return base64(utf8(text)).replace(/.{1,76}/g, '$&\r\n');
}

export function buildMimeMessage(message: {
  from: string;
  fromName: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  html?: string;
}): string {
  const headers = [
    `From: ${encodeHeader(message.fromName)} <${message.from}>`,
    `To: ${message.to.join(', ')}`,
    ...(message.cc.length ? [`Cc: ${message.cc.join(', ')}`] : []),
    `Subject: ${encodeHeader(message.subject)}`,
    'MIME-Version: 1.0',
  ];

  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(message.text),
  ].join('\r\n');

  if (!message.html) {
    return [...headers, textPart].join('\r\n');
  }

  const boundary = `qpsb-${crypto.randomUUID()}`;
  return [
    ...headers,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    textPart,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(message.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

// ── Send ─────────────────────────────────────────────────────────────

export async function sendViaGmail(
  env: Env['Bindings'],
  connection: MailConnection,
  message: { to: string[]; cc: string[]; subject: string; text: string; html?: string },
): Promise<void> {
  const token = await accessToken(env, connection);
  const raw = base64(
    utf8(
      buildMimeMessage({
        ...message,
        from: connection.account,
        fromName: 'QPSB Portal — SSSIHL',
      }),
    ),
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch(SEND_ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    // A 401 can mean the cached token was revoked early; drop it so the next
    // send exchanges afresh instead of failing for the rest of the hour.
    if (res.status === 401) await env.CACHE.delete(accessTokenKey(connection.account));
    throw new Error(`Gmail ${res.status}: ${detail.slice(0, 300)}`);
  }
}

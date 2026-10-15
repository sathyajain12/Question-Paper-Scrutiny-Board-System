/**
 * Connecting the office Gmail account that notifications are sent from.
 *
 * An administrator starts it here (admin-only, under requireSession); Google
 * asks the MAIL_SENDER account to allow "send email on your behalf", and the
 * browser comes back through /api/auth/callback — the redirect URI already
 * registered for sign-in — which hands off to `completeMailConnection` when
 * it sees this flow's own state cookie. The refresh token goes straight into
 * the BoardStore; nothing about it ever reaches the browser.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import {
  DRIVE_SCOPE,
  GMAIL_SEND_SCOPE,
  buildAuthorizationUrl,
  codeChallengeFor,
  exchangeCodeForTokens,
  randomToken,
  verifyIdToken,
} from '../auth/google-oidc';
import { BOARD_STORE_ID } from '../durable-objects/board-store';

export const MAIL_STATE_COOKIE = 'qpsb_mail_state';
const MAIL_VERIFIER_COOKIE = 'qpsb_mail_verifier';
const MAIL_ACTOR_COOKIE = 'qpsb_mail_actor';
const FLOW_TTL_SECONDS = 10 * 60;

const mail = new Hono<Env>();
mail.use('*', requireRole('admin'));

function store(env: Env['Bindings']) {
  return env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
}

function sender(env: Env['Bindings']): string {
  return (env.MAIL_SENDER ?? '').trim().toLowerCase();
}

const callbackUrl = (requestUrl: string) => new URL('/api/auth/callback', requestUrl).toString();

mail.get('/status', async (c) => {
  const connection = await store(c.env).mailConnection();
  return c.json({
    sender: sender(c.env),
    connected: Boolean(connection),
    account: connection?.account ?? null,
    connectedBy: connection?.connectedBy ?? null,
    connectedAt: connection?.connectedAt ?? null,
    // Drive is granted on connections made since the final-submission copy;
    // an older one has to be reconnected once.
    drive: Boolean(connection?.scopes?.includes(DRIVE_SCOPE)),
  });
});

/** A top-level navigation from the Connect button — redirects to Google. */
mail.get('/connect', async (c) => {
  if (!sender(c.env)) {
    return c.text('MAIL_SENDER is not configured on this deployment.', 500);
  }

  const state = randomToken();
  const verifier = randomToken();
  const options = {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax' as const,
    path: '/',
    maxAge: FLOW_TTL_SECONDS,
  };
  setCookie(c, MAIL_STATE_COOKIE, state, options);
  setCookie(c, MAIL_VERIFIER_COOKIE, verifier, options);
  // Who pressed Connect, for the audit trail — Google tells us only who granted.
  setCookie(c, MAIL_ACTOR_COOKIE, c.get('user').email, options);

  return c.redirect(
    buildAuthorizationUrl({
      clientId: c.env.GOOGLE_OAUTH_CLIENT_ID,
      redirectUri: callbackUrl(c.req.url),
      state,
      codeChallenge: await codeChallengeFor(verifier),
      hostedDomain: c.env.GOOGLE_WORKSPACE_DOMAIN,
      gmailSend: { loginHint: sender(c.env) },
    }),
  );
});

mail.post('/disconnect', async (c) => {
  await store(c.env).clearMailConnection(c.get('user').email);
  return c.json({ connected: false });
});

/**
 * Finishes the flow. Called from /api/auth/callback when the mail state
 * cookie is present; returns where to send the browser next.
 */
export async function completeMailConnection(c: Context<Env>): Promise<string> {
  const expected = getCookie(c, MAIL_STATE_COOKIE);
  const verifier = getCookie(c, MAIL_VERIFIER_COOKIE);
  const actor = getCookie(c, MAIL_ACTOR_COOKIE) ?? '';
  for (const name of [MAIL_STATE_COOKIE, MAIL_VERIFIER_COOKIE, MAIL_ACTOR_COOKIE]) {
    deleteCookie(c, name, { path: '/' });
  }

  const back = (result: string) => `/access?gmail=${encodeURIComponent(result)}`;

  if (c.req.query('error')) return back('cancelled');
  const code = c.req.query('code');
  if (!code || !verifier || !expected || c.req.query('state') !== expected) {
    return back('expired');
  }

  try {
    const tokens = await exchangeCodeForTokens({
      code,
      codeVerifier: verifier,
      clientId: c.env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: c.env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirectUri: callbackUrl(c.req.url),
    });
    const identity = await verifyIdToken(
      tokens.idToken,
      c.env.GOOGLE_OAUTH_CLIENT_ID,
      c.env.GOOGLE_WORKSPACE_DOMAIN,
    );

    // Only the configured office account may become the sender — otherwise
    // an admin could route every notification through their own mailbox.
    if (identity.email !== sender(c.env)) return back(`wrong-account:${identity.email}`);
    if (!tokens.scopes.includes(GMAIL_SEND_SCOPE)) return back('no-permission');
    if (!tokens.refreshToken) return back('no-refresh-token');

    await store(c.env).setMailConnection({
      account: identity.email,
      refreshToken: tokens.refreshToken,
      connectedBy: actor || identity.email,
      connectedAt: new Date().toISOString(),
      scopes: tokens.scopes,
    });
    // A token cached for an earlier connection must not outlive it.
    await c.env.CACHE.delete(`gmail:access-token:${identity.email}`);
    return back('connected');
  } catch (error) {
    console.error('[Mail] Connecting Gmail failed', error);
    return back('failed');
  }
}

export default mail;

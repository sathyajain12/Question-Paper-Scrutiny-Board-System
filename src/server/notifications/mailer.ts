/**
 * Outbound email.
 *
 * One seam, so the rest of the server never learns which provider is behind
 * it — the same reasoning as `repositories/`. Today there is exactly one
 * caller (the support desk telling the office a HoD is waiting); the
 * appointment letters in Phase 5 are the next one, and they should come
 * through here rather than growing a second path.
 *
 * Mail goes out through the office Gmail account an administrator connects
 * from the portal (see gmail.ts). Until one is connected, or when the
 * recipient is unset, this logs the message instead of sending it. That means
 * the workflow is wired end to end before sending is switched on — the
 * alternative, throwing, would make every board action fail.
 */
import type { Env } from '../env';
import type { MailConnection } from '../durable-objects/board-store';
import { BOARD_STORE_ID } from '../durable-objects/board-store';
import { gmailConnection, sendViaGmail } from './gmail';

export interface OutboundEmail {
  to: string | string[];
  subject: string;
  /** Plain text. Keep it short — these are prompts to go and look, not reports. */
  text: string;
  /**
   * Optional HTML alternative. Every board notification sends both: the text
   * part is what lands in a plain-text client and in the dev-mode log, so it
   * has to carry the same facts rather than say "see the HTML version".
   */
  html?: string;
  cc?: string | string[];
}

/** An addressee plus the people copied — what the notification layer resolves to. */
export interface RenderedEmailRecipients {
  /** One address, or several on a single email (the board's members). */
  to: string | string[];
  cc: string[];
}

export type MailResult =
  | { sent: true }
  | {
      sent: false;
      reason: 'not-configured' | 'no-recipient' | 'failed';
      detail?: string;
    };

/**
 * A configured address is one someone will actually receive. The seeded
 * placeholders read `TODO_...`, and sending to those is worse than dropping
 * the mail — it looks delivered and isn't.
 */
export function isRealAddress(address: string | undefined | null): boolean {
  if (!address) return false;
  const trimmed = address.trim();
  return trimmed.length > 0 && !trimmed.startsWith('TODO') && trimmed.includes('@');
}

function recipients(value: string | string[] | undefined): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  // Dedupe case-insensitively: the HoD is usually also a board member, and a
  // duplicated address is noise in every inbox it reaches.
  const seen = new Set<string>();
  return list
    .map((address) => address.trim())
    .filter((address) => {
      if (!isRealAddress(address)) return false;
      const key = address.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * True on a sample-data test portal with MAIL_SIMULATE on: every email is
 * recorded in the Email Outbox instead of being sent. Never on the live
 * workbook, whatever MAIL_SIMULATE says — real notifications must go out.
 */
export function mailSimulated(env: Env['Bindings']): boolean {
  return env.MAIL_SIMULATE === 'true' && env.DATA_SOURCE !== 'sheets';
}

export async function sendEmail(
  env: Env['Bindings'],
  email: OutboundEmail,
): Promise<MailResult> {
  const to = recipients(email.to);
  const cc = recipients(email.cc).filter(
    (address) => !to.some((t) => t.toLowerCase() === address.toLowerCase()),
  );

  if (to.length === 0) {
    console.warn(`[Mail] No usable recipient — dropped "${email.subject}".`);
    return { sent: false, reason: 'no-recipient' };
  }

  // Test portal: record it, exactly as it would have gone out, and report it
  // sent so the workflow behaves as it does live. Nothing reaches Gmail.
  if (mailSimulated(env)) {
    try {
      const store = env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
      await store.recordSimulatedMail({
        at: new Date().toISOString(),
        from: (env.MAIL_SENDER ?? '').trim(),
        to,
        cc,
        subject: email.subject,
        text: email.text,
        html: email.html ?? null,
      });
      return { sent: true };
    } catch (error) {
      console.error(`[Mail·simulated] Could not record "${email.subject}"`, error);
      return { sent: false, reason: 'failed', detail: error instanceof Error ? error.message : undefined };
    }
  }

  let connection: MailConnection | null;
  try {
    connection = await gmailConnection(env);
  } catch (error) {
    console.error('[Mail] Could not read the Gmail connection', error);
    connection = null;
  }

  // No connected account is the normal state in development and until an
  // admin connects Gmail, so log the whole message rather than a one-line
  // warning — this is how the workflow gets reviewed before sending is on.
  if (!connection) {
    console.log(
      `[Mail·unsent] to=${to.join(', ')}` +
        (cc.length ? ` cc=${cc.join(', ')}` : '') +
        `\nsubject=${email.subject}\n${email.text}`,
    );
    return { sent: false, reason: 'not-configured' };
  }

  try {
    await sendViaGmail(env, connection, {
      to,
      cc,
      subject: email.subject,
      text: email.text,
      ...(email.html ? { html: email.html } : {}),
    });
    return { sent: true };
  } catch (error) {
    // A notification is best-effort: never let it take down the caller.
    console.error(`[Mail] Failed sending "${email.subject}"`, error);
    return {
      sent: false,
      reason: 'failed',
      detail: error instanceof Error ? error.message : undefined,
    };
  }
}

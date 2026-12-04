/**
 * Board lifecycle notifications.
 *
 * Every function here is **fire-and-forget**: it catches its own failures and
 * returns. A dead mailbox must never fail the approval it was attached to —
 * the decision is already recorded in the sheet by the time we get here, and
 * throwing would hand the user a 500 for a board that did change. This is the
 * same forgiving pattern the Apps Script portal used, and the reason each
 * caller in `routes/boards.ts` ignores the result.
 *
 * Recipients are resolved here rather than passed in, so a route cannot be
 * tricked into mailing an address from the request body.
 */
import type { Env } from '../env';
import type { BoardRepo } from '../repositories/types';
import type { BoardDetail, FacultyMember, SessionUser } from '@shared/types';
import { findAccess } from '../access';
import { BOARD_STORE_ID } from '../durable-objects/board-store';
import {
  daysOverdue,
  filesDueAt,
  filesDueDate,
  filesDueToday,
  filesOverdue,
  todayInIndia,
} from '@shared/domain/board-overdue';
import { checkGmailReady } from './gmail';
import { htmlToText, sanitiseLetterHtml } from './letter-edit';
import { sendEmail, type RenderedEmailRecipients } from './mailer';
import * as templates from './templates';

/**
 * Who in the office hears about board activity. Comma-separated; the first is
 * the addressee and the rest are copied, which is how the Apps Script version
 * treated its three-entry ADMIN_EMAILS list.
 */
function officeAddresses(env: Env['Bindings']): { to: string; cc: string[] } {
  const parsed = (env.ADMIN_NOTIFY_EMAILS ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);

  // Fall back to the support desk address: it is the one office mailbox this
  // deployment is already known to have, so a half-configured environment
  // still reaches a person rather than silently dropping the mail.
  const fallback = env.SUPPORT_NOTIFY_EMAIL ?? '';
  const [first = fallback, ...rest] = parsed;
  return { to: first, cc: rest };
}

/**
 * Null when unset or still a placeholder — the templates then omit the link
 * rather than print `TODO_SET_PORTAL_URL` into somebody's inbox.
 */
function portalUrl(env: Env['Bindings']): string | null {
  const value = (env.PORTAL_URL ?? '').trim();
  if (!value || value.startsWith('TODO')) return null;
  return value;
}

/** e.g. "April 2026". Unset simply drops it from subject lines. */
function examPeriod(env: Env['Bindings']): string | null {
  const value = (env.EXAM_PERIOD ?? '').trim();
  return value && !value.startsWith('TODO') ? value : null;
}

/** Swallows everything. See the note at the top of the file. */
async function notify(
  label: string,
  send: () => Promise<unknown>,
): Promise<void> {
  try {
    await send();
  } catch (error) {
    console.error(`[Notify] ${label} failed`, error);
  }
}

/**
 * A display name for an address, from the people already on the board.
 *
 * The submitter is not always in the `Access` tab — a HoD may hold a Faculty
 * row under a departmental address and sign in under another — and greeting
 * someone "Dear phy1@sssihl.edu.in" is worse than not greeting them at all.
 * The board carries the names, so use them before giving up.
 */
function nameFromBoard(board: BoardDetail, email: string): string | null {
  const key = email.toLowerCase();
  if (board.chairperson && board.chairperson.email.toLowerCase() === key) {
    return board.chairperson.name;
  }
  return board.members.find((m) => m.email.toLowerCase() === key)?.name ?? null;
}

/**
 * The HoD to write to about this board: whoever submitted it. Falls back to
 * the chairperson, which matters for a board an admin acted on before any
 * submission was recorded.
 */
async function hodContact(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
): Promise<{ email: string; name: string } | null> {
  if (board.submittedBy) {
    // A blank name on the access list means "use their Google name", which
    // only exists at sign-in — fall through to the other records then.
    const entry = await findAccess(env, board.submittedBy).catch(() => null);
    if (entry?.name) return { email: entry.email, name: entry.name };

    const user = await repo.findUserAccess(board.submittedBy).catch(() => null);
    if (user) return { email: user.email, name: user.name };

    const name = nameFromBoard(board, board.submittedBy);
    if (name) return { email: board.submittedBy, name };

    // Nothing anywhere knows this address. Write to it, but address the
    // message to the role rather than echoing the mailbox back at them.
    console.warn(`[Notify] No display name for ${board.submittedBy}`);
    return { email: board.submittedBy, name: 'Sir / Madam' };
  }

  if (board.chairperson) {
    return { email: board.chairperson.email, name: board.chairperson.name };
  }

  console.warn(`[Notify] No HoD contact for board ${board.boardId}`);
  return null;
}

function dispatch(
  env: Env['Bindings'],
  rendered: templates.RenderedEmail,
  addresses: RenderedEmailRecipients,
) {
  return sendEmail(env, {
    to: addresses.to,
    cc: addresses.cc,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  });
}

// ── Senders ──────────────────────────────────────────────────────────

export function notifyBoardSubmitted(
  env: Env['Bindings'],
  board: BoardDetail,
  submitter: SessionUser,
): Promise<void> {
  return notify('board-submitted', async () => {
    const office = officeAddresses(env);
    const rendered = templates.boardSubmitted(
      board,
      submitter.name,
      portalUrl(env),
      examPeriod(env),
    );
    await dispatch(env, rendered, office);
  });
}

export function notifyBoardApproved(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
): Promise<void> {
  return notify('board-approved', async () => {
    const hod = await hodContact(env, repo, board);
    if (!hod) return;

    const office = officeAddresses(env);
    const rendered = templates.boardApproved(board, hod.name, examPeriod(env));
    await dispatch(env, rendered, { to: hod.email, cc: office.cc });
  });
}

export function notifyBoardRejected(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
  reason: string,
): Promise<void> {
  return notify('board-rejected', async () => {
    const hod = await hodContact(env, repo, board);
    if (!hod) return;

    const office = officeAddresses(env);
    const rendered = templates.boardRejected(
      board,
      hod.name,
      reason,
      portalUrl(env),
      examPeriod(env),
    );
    await dispatch(env, rendered, { to: hod.email, cc: office.cc });
  });
}

export function notifyDatesOffered(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
  dates: string[],
): Promise<void> {
  return notify('dates-offered', async () => {
    const hod = await hodContact(env, repo, board);
    if (!hod) return;

    const office = officeAddresses(env);
    const rendered = templates.datesOffered(
      board,
      hod.name,
      dates,
      portalUrl(env),
      examPeriod(env),
    );
    await dispatch(env, rendered, { to: hod.email, cc: office.cc });
  });
}

export function notifyScheduleConfirmed(
  env: Env['Bindings'],
  board: BoardDetail,
  actor: SessionUser,
  dates: string[],
  time: string,
): Promise<void> {
  return notify('schedule-confirmed', async () => {
    const office = officeAddresses(env);
    const rendered = templates.scheduleConfirmed(
      board,
      actor.name,
      dates,
      time,
      portalUrl(env),
      examPeriod(env),
      filesDueAt(board),
    );
    // The HoD is copied: the email ends with their deadline and what happens if it is missed.
    await dispatch(env, rendered, { to: office.to, cc: [...office.cc, actor.email] });
  });
}


/** "Dr. K. Ramesh Kumar" → "k ramesh kumar": titles, case and punctuation ignored. */
export function personKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !['dr', 'prof', 'mr', 'mrs', 'ms', 'sri', 'smt', 'shri'].includes(w))
    .join(' ');
}

/** Members, minus anyone who is the chairperson — matched by address or by name. */
export function withoutChairperson(
  members: FacultyMember[],
  chair: { email: string; name: string }[],
): FacultyMember[] {
  const emails = new Set(chair.map((c) => c.email.trim().toLowerCase()).filter(Boolean));
  const names = new Set(chair.map((c) => personKey(c.name)).filter(Boolean));
  return members.filter(
    (m) => !emails.has(m.email.trim().toLowerCase()) && !names.has(personKey(m.name)),
  );
}

/**
 * The appointment letter. Unlike the rest, this one reports what happened:
 * the admin pressed a button whose only effect is the email, so "sent" or
 * "not sent, because X" has to reach the UI.
 */
export async function sendAppointmentLetter(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
  /** Run every check and report who would receive it, but send nothing. */
  options: {
    dryRun?: boolean;
    /** The office's edited version from "Check letter → Edit letter". Same recipients. */
    edited?: { subject: string; html: string };
  } = {},
): Promise<{
  sent: boolean;
  recipients: string[];
  reason?: string;
  ready?: boolean;
  directors?: string[];
  preview?: { to: string; cc: string[]; subject: string; html: string };
}> {
  const dates = templates.selectedDates(board);
  if (dates.length === 0) {
    return { sent: false, recipients: [], reason: 'No session date has been confirmed yet.' };
  }
  if (!board.sessionTime) {
    return { sent: false, recipients: [], reason: 'No session time has been confirmed yet.' };
  }

  const hod = await hodContact(env, repo, board);
  const chairperson = board.chairperson;
  const chairName = chairperson?.name ?? hod?.name ?? 'Chairperson';
  const chairEmail = chairperson?.email ?? hod?.email ?? '';

  if (!chairEmail) {
    return { sent: false, recipients: [], reason: 'No chairperson address for this board.' };
  }

  // The chairperson is addressed; members are copied. The chairperson (the
  // HoD) appears only as Chairperson — never again as a Member — even when
  // their faculty row is under another address than the one they sign in with.
  const members: FacultyMember[] = withoutChairperson(board.members, [
    { email: chairEmail, name: chairName },
    ...(hod ? [{ email: hod.email, name: hod.name }] : []),
  ]);

  // Directors: of the campus(es) the office chose for this board, or else —
  // as the Apps Script portal did — of every campus the board's people are
  // from. Addresses come from the workbook's App_Config (DIRECTOR_<campus>).
  const directors = await repo.directorEmails().catch(() => ({}) as Record<string, string>);
  const campuses = board.venueCampuses?.length
    ? board.venueCampuses
    : [...new Set([chairperson, ...members].map((p) => p?.campus ?? '').filter(Boolean))];
  const directorCc = [...new Set(campuses.map((c) => directors[c]).filter((e): e is string => Boolean(e)))];

  const office = officeAddresses(env);
  const generated = templates.appointmentLetter(
    board,
    chairName,
    members,
    dates,
    board.sessionTime,
    examPeriod(env),
  );
  // An edited letter replaces the subject and body; the plain-text part is
  // rebuilt from it so both versions of the email say the same thing.
  const rendered = options.edited
    ? {
        subject: options.edited.subject,
        html: sanitiseLetterHtml(options.edited.html),
        text: htmlToText(options.edited.html),
      }
    : generated;

  const cc = [...members.map((m) => m.email), ...directorCc, ...office.cc, office.to];

  if (options.dryRun) {
    const notReady = await checkGmailReady(env);
    return {
      sent: false,
      ready: !notReady,
      recipients: [chairEmail, ...members.map((m) => m.email)],
      directors: directorCc,
      reason: notReady ?? undefined,
      // Exactly what would be sent, for the "Check letter" preview.
      preview: {
        to: chairEmail,
        cc: [...new Set(cc.filter((e) => e && e.toLowerCase() !== chairEmail.toLowerCase()))],
        subject: rendered.subject,
        html: rendered.html,
      },
    };
  }

  const result = await sendEmail(env, {
    to: chairEmail,
    cc,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  });

  const recipients = [chairEmail, ...members.map((m) => m.email)];

  if (result.sent) return { sent: true, recipients };
  return {
    sent: false,
    recipients,
    reason:
      result.reason === 'not-configured'
        ? 'Email sending is not switched on — connect the office Gmail account under Users & Access. The letter was not sent.'
        : result.reason === 'no-recipient'
          ? 'No usable recipient address on this board.'
          : (result.detail ?? 'The mail provider rejected the message.'),
  };
}

export function notifyChangesRequested(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
  /** The folder's access was just given back for these changes. */
  folderReopened = false,
): Promise<void> {
  return notify('changes-requested', async () => {
    const hod = await hodContact(env, repo, board);
    if (!hod) return;

    const office = officeAddresses(env);
    const rendered = templates.changesRequested(
      board,
      hod.name,
      portalUrl(env),
      examPeriod(env),
      folderReopened,
    );
    await dispatch(env, rendered, { to: hod.email, cc: office.cc });
  });
}

export function notifyChangesIncorporated(
  env: Env['Bindings'],
  board: BoardDetail,
  actor: SessionUser,
): Promise<void> {
  return notify('changes-incorporated', async () => {
    const office = officeAddresses(env);
    const rendered = templates.changesIncorporated(
      board,
      actor.name,
      portalUrl(env),
      examPeriod(env),
    );
    await dispatch(env, rendered, office);
  });
}

export function notifyFilesComplete(
  env: Env['Bindings'],
  board: BoardDetail,
  actor: SessionUser,
): Promise<void> {
  return notify('files-complete', async () => {
    const office = officeAddresses(env);
    const rendered = templates.filesComplete(
      board,
      actor.name,
      portalUrl(env),
      examPeriod(env),
    );
    await dispatch(env, rendered, office);
  });
}

/**
 * Board closed. Sent individually rather than as one message with everyone
 * copied: each recipient has to send their *own* destruction acknowledgement,
 * and a group thread invites one reply on behalf of all.
 */
export function notifyBoardClosed(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
): Promise<void> {
  return notify('board-closed', async () => {
    const office = officeAddresses(env);
    const hod = await hodContact(env, repo, board);

    const people = new Map<string, string>();
    if (hod) people.set(hod.email.toLowerCase(), hod.name);
    if (board.chairperson) {
      people.set(board.chairperson.email.toLowerCase(), board.chairperson.name);
    }
    for (const member of board.members) {
      people.set(member.email.toLowerCase(), member.name);
    }

    // Who was actually written to — the Closed Boards page shows it.
    const outcome: { sent: { email: string; name: string }[]; failed: { email: string; reason: string }[] } = {
      sent: [],
      failed: [],
    };
    for (const [email, name] of people) {
      // The acknowledgement goes to the office mailbox only — the CoE and
      // Dy. CoE are not copied on the replies.
      const rendered = templates.boardClosed(board, name, office.to, [], examPeriod(env));
      const result = await dispatch(env, rendered, { to: email, cc: office.cc });
      if (result.sent) outcome.sent.push({ email, name });
      else outcome.failed.push({ email, reason: result.detail ?? result.reason });
    }
    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: 'system@notifications',
      action: 'board_closed_emails',
      boardId: board.boardId,
      beforeJson: '{}',
      afterJson: JSON.stringify(outcome),
    });
  });
}

// ── Access revoked (files overdue) ───────────────────────────────────

export interface RevokedEmailPlan {
  hod: { email: string; name: string }[];
  members: { email: string; name: string }[];
}

/**
 * Who gets which version: the HoD and the chairperson the HoD version, each
 * by name; every other member is on the one members' email. Each address
 * once. A HoD also picked as a member (under any address) gets only the HoD
 * version.
 */
export function revokedEmailPlan(
  board: BoardDetail,
  hod: { email: string; name: string } | null,
): RevokedEmailPlan {
  const chair = [
    ...(hod ? [hod] : []),
    ...(board.chairperson ? [{ email: board.chairperson.email, name: board.chairperson.name }] : []),
  ];
  const seen = new Set<string>();
  const once = (p: { email: string; name: string }) => {
    const key = p.email.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  return {
    hod: chair.filter(once),
    members: withoutChairperson(board.members, chair)
      .map((m) => ({ email: m.email, name: m.name }))
      .filter(once),
  };
}

/**
 * Folder access removed → a notice to everyone who lost it, office copied:
 * either the board was submitted and is under the office's scrutiny, or its
 * time is over and the office is checking the folder. Off unless
 * REVOKE_EMAIL_ENABLED is "true": while off it only logs who it would have
 * written to. Never throws.
 */
export function notifyAccessRevoked(
  env: Env['Bindings'],
  repo: BoardRepo,
  board: BoardDetail,
  reason: templates.RevokeReason = 'timeOver',
): Promise<void> {
  return notify('access-revoked', async () => {
    const plan = revokedEmailPlan(board, await hodContact(env, repo, board));
    const everyone = [...plan.hod, ...plan.members];

    if (env.REVOKE_EMAIL_ENABLED !== 'true') {
      console.log(
        `[Revoked] ${board.department} — emails disabled (REVOKE_EMAIL_ENABLED is not "true"); ` +
          `would email: ${everyone.map((p) => p.email).join(', ') || 'nobody'}`,
      );
      return;
    }

    // When the board's time ended, written out in full ("Sunday, 4 October 2026, at 2:30 p.m.").
    const dueAt = filesDueAt(board);
    const due = dueAt ? templates.formatDeadline(dueAt) : null;
    const office = officeAddresses(env);
    const period = examPeriod(env);

    const outcome: { sent: { email: string; name: string }[]; failed: { email: string; reason: string }[] } = {
      sent: [],
      failed: [],
    };
    const cc = [office.to, ...office.cc];
    const record = (people: { email: string; name: string }[], result: Awaited<ReturnType<typeof dispatch>>) => {
      for (const p of people) {
        if (result.sent) outcome.sent.push(p);
        else outcome.failed.push({ email: p.email, reason: result.detail ?? result.reason });
      }
    };
    // The HoD: their own email, by name.
    for (const p of plan.hod) {
      record([p], await dispatch(env, templates.accessRevokedHod(board, p.name, due, period, reason), { to: p.email, cc }));
    }
    // The members: one email, all of them in To.
    if (plan.members.length > 0) {
      record(
        plan.members,
        await dispatch(env, templates.accessRevokedMembers(board, due, period, reason), {
          to: plan.members.map((p) => p.email),
          cc,
        }),
      );
    }

    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: 'system@notifications',
      action: 'access_revoked_emails',
      boardId: board.boardId,
      beforeJson: '{}',
      afterJson: JSON.stringify(outcome),
    });
  });
}

// ── Deadline reminders ───────────────────────────────────────────────

export interface ReminderPlanItem {
  boardId: string;
  department: string;
  kind: 'due-today' | 'overdue';
  dueDate: string;
  daysOverdue: number;
  hodEmail: string | null;
  hodName: string | null;
  /** What happened: sent, would-send (preview/disabled), already-sent-today, no-hod, failed. */
  outcome: 'sent' | 'would-send' | 'already-sent-today' | 'no-hod' | 'failed';
}

/**
 * The daily deadline check (09:00 IST, see wrangler.jsonc "triggers").
 *
 * For every scheduled board whose files are not confirmed: on the last
 * allowed day the HoD gets a "due today" note; on every day after, an
 * "overdue" note — until they press "Notify admin — files complete" or the
 * board is closed. The office is copied on both.
 *
 * Off unless REMINDERS_ENABLED is "true", and `dryRun` never sends: both
 * return the plan so it can be checked first. A board is claimed per day in
 * the BoardStore before its mail goes out, so a doubled run cannot send twice.
 */
export async function runDeadlineReminders(
  env: Env['Bindings'],
  repo: BoardRepo,
  options: { dryRun?: boolean; now?: Date } = {},
): Promise<{ enabled: boolean; day: string; items: ReminderPlanItem[] }> {
  const now = options.now ?? new Date();
  const enabled = env.REMINDERS_ENABLED === 'true';
  const send = enabled && !options.dryRun;
  const day = todayInIndia(now);

  const office: SessionUser = { email: 'system@reminders', name: 'Reminders', role: 'admin', departments: [] };
  const store = env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
  const items: ReminderPlanItem[] = [];

  for (const summary of await repo.listBoards(office)) {
    const kind = filesDueToday(summary, now) ? 'due-today' : filesOverdue(summary, now) ? 'overdue' : null;
    if (!kind) continue;

    const board = await repo.getBoard(summary.boardId);
    if (!board) continue;

    const dueDate = filesDueDate(board) ?? '';
    const late = daysOverdue(board, now);
    const hod = await hodContact(env, repo, board);
    const item: ReminderPlanItem = {
      boardId: board.boardId,
      department: board.department,
      kind,
      dueDate,
      daysOverdue: late,
      hodEmail: hod?.email ?? null,
      hodName: hod?.name ?? null,
      outcome: 'would-send',
    };
    items.push(item);

    if (!hod) {
      item.outcome = 'no-hod';
      continue;
    }
    if (!send) continue;

    if (!(await store.claimReminder(env.QPSB_SESSION_ID ?? '', board.boardId, day, kind))) {
      item.outcome = 'already-sent-today';
      continue;
    }

    const rendered =
      kind === 'due-today'
        ? templates.filesDueTodayReminder(board, hod.name, dueDate, portalUrl(env), examPeriod(env))
        : templates.filesOverdueReminder(board, hod.name, dueDate, late, portalUrl(env), examPeriod(env));
    const officeAddr = officeAddresses(env);
    const result = await dispatch(env, rendered, { to: hod.email, cc: [officeAddr.to, ...officeAddr.cc] });
    item.outcome = result.sent ? 'sent' : 'failed';

    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: 'system@reminders',
      action: `reminder_${kind}`,
      boardId: board.boardId,
      beforeJson: '{}',
      afterJson: JSON.stringify({ to: hod.email, dueDate, daysOverdue: late, sent: result.sent }),
    });
  }

  console.log(
    `[Reminders] ${day} — ${enabled ? (options.dryRun ? 'preview' : 'sending') : 'disabled (REMINDERS_ENABLED is not "true")'}: ` +
      (items.map((i) => `${i.department}:${i.kind}:${i.outcome}`).join(', ') || 'nothing due'),
  );
  return { enabled, day, items };
}

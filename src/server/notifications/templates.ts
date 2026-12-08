/**
 * Email rendering for board notifications.
 *
 * Ported from the Apps Script portal's `emailHtmlWrapper` / `emailButton` /
 * `emailInfoBox` trio, keeping the visual language people already recognise:
 * the #0c5196 institute blue, a white card on a pale ground, and a coloured
 * left rule on the box that carries the decision.
 *
 * Two rules worth keeping:
 *
 * 1. **Every style is inline.** Mail clients drop `<style>` blocks, so there
 *    is no stylesheet to share and no point extracting one.
 * 2. **The text part is not a stub.** The old templates sometimes said "click
 *    the button in the HTML version", which is useless to anyone whose client
 *    renders text. Each builder below returns a `text` that stands alone.
 *
 * The header is set as type rather than the institute logo: the Apps Script
 * version inlined a base64 PNG through `getHeaderBase64()`, and dragging a
 * ~40 KB image into every message needs a decision about hosting it (see
 * docs/STATIC-ASSETS.md) that this port does not settle.
 */
import type { BoardDetail, FacultyMember } from '@shared/types';

const ACCENT = '#0c5196';
const GREEN = '#2e7d32';
const AMBER = '#b45309';
const RED = '#b91c1c';
const BLUE = '#1565c0';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

// ── Primitives ───────────────────────────────────────────────────────

export function escapeHtml(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * ISO `yyyy-mm-dd` to the `dd-mm-yyyy` the institute writes. Anything that is
 * not a plain ISO date is passed through untouched rather than guessed at —
 * the old `formatDateDMY` fell through to `new Date(...)`, which quietly
 * reinterprets ambiguous strings in the runtime's timezone.
 */
export function formatDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value.trim();
}

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** "07-03-2026 (Saturday)". The day name is dropped if the date won't parse. */
export function formatDateWithDay(value: string): string {
  const display = formatDate(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return display;

  // Built as UTC so the weekday cannot shift with the worker's timezone.
  const parsed = new Date(`${match[0]}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return display;
  return `${display} (${DAY_NAMES[parsed.getUTCDay()]})`;
}

export function button(url: string, label: string): string {
  return (
    `<a href="${url}" style="display:inline-block; padding:11px 28px; ` +
    `background-color:${ACCENT}; color:#ffffff; text-decoration:none; border-radius:5px; ` +
    `font-family:Arial,sans-serif; font-size:14px; font-weight:bold; letter-spacing:0.02em;">` +
    `${escapeHtml(label)}</a>`
  );
}

export function infoBox(contentHtml: string, color: string = ACCENT): string {
  const background =
    color === GREEN
      ? '#e8f5e9'
      : color === AMBER
        ? '#fff8e1'
        : color === RED
          ? '#fdecea'
          : '#e3f2fd';

  return (
    `<div style="background:${background}; border-left:4px solid ${color}; ` +
    `padding:12px 16px; margin:16px 0; border-radius:4px; font-size:14px;">` +
    `${contentHtml}</div>`
  );
}

/**
 * The card the body sits in. `confidential` stamps the header the way the
 * appointment letter does — that one carries the board's composition before
 * the session, so it is the one message that must not be forwarded casually.
 */
export function layout(bodyHtml: string, confidential = false): string {
  return (
    // Text colour set here, not inherited: a dark-mode mail app (or page) would
    // otherwise paint light text onto this white card.
    '<div style="background:#f0f4fa; padding:32px 16px; font-family:Arial,sans-serif; color:#222222;">' +
    '<div style="max-width:580px; margin:0 auto;">' +
    '<div style="background:#ffffff; border-radius:8px 8px 0 0; padding:22px 32px 14px; ' +
    'text-align:center; border:1px solid #d0dce8; border-bottom:none;">' +
    `<div style="color:#333; font-size:17px; font-weight:bold; line-height:1.35;">` +
    'Sri Sathya Sai Institute of Higher Learning</div>' +
    `<div style="color:${ACCENT}; font-size:12px; letter-spacing:0.08em; ` +
    'text-transform:uppercase; margin-top:4px;">Question Paper Scrutiny Board</div>' +
    (confidential
      ? '<div style="margin-top:10px; display:inline-block; font-size:11px; font-weight:bold; ' +
        'letter-spacing:0.12em; color:#000000; border:1px solid #b00020; border-radius:3px; ' +
        'padding:2px 10px;">CONFIDENTIAL</div>'
      : '') +
    '</div>' +
    '<div style="background:#ffffff; border-radius:0 0 8px 8px; padding:32px; ' +
    'border:1px solid #d0dce8; border-top:none;">' +
    bodyHtml +
    '<div style="margin-top:32px; padding-top:18px; border-top:1px solid #e8eef6; ' +
    'font-size:11px; color:#999; text-align:center;">' +
    'This is an automated message from the QPSB Portal.<br>Please do not reply to this email.' +
    '</div></div></div></div>'
  );
}

// ── Shared bits ──────────────────────────────────────────────────────

const SIGN_OFF = 'QPSB Portal';

function signOffHtml(): string {
  return `<p style="margin:24px 0 0;">Regards,<br><strong>${SIGN_OFF}</strong></p>`;
}

/** " | April 2026" when the exam period is configured, otherwise nothing. */
function periodSuffix(examPeriod: string | null): string {
  return examPeriod ? ` | ${examPeriod}` : '';
}

/**
 * The portal link, or nothing at all.
 *
 * An unconfigured deployment has a `TODO_...` placeholder in `PORTAL_URL`,
 * and a button pointing at that is worse than no button: it looks like a
 * link and goes nowhere. Both helpers collapse to an empty string, so the
 * surrounding message still reads correctly without them.
 */
function linkButton(url: string | null, label: string): string {
  if (!url) return '';
  return `<p style="margin:20px 0 8px; text-align:center;">${button(url, label)}</p>`;
}

function linkLine(url: string | null): string {
  return url ? `${url}\n\n` : '';
}

/**
 * How emails name a board: its QPSB name (e.g. DPG-QPSB-ECON). A board can
 * span several programmes, and listing them all made subject lines and
 * sentences run on — the portal names boards the same way.
 */
function boardLabel(board: BoardDetail): string {
  return board.department;
}

/** Dates the HoD actually picked, in the order the board carries them. */
/** "1 day", "2 days", "3 days". */
export function daysLabel(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export function selectedDates(board: BoardDetail): string[] {
  return board.availableDates.filter((d) => d.isSelected).map((d) => d.date);
}

// ── Board lifecycle emails ───────────────────────────────────────────

/** HoD submits a constitution → the office. */
export function boardSubmitted(
  board: BoardDetail,
  submitterName: string,
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `QPSB Constitution Submitted - ${board.department}${periodSuffix(examPeriod)}`;

  const memberList = board.members.map((m) => m.name).join(', ') || '(none listed)';

  const text =
    `${submitterName} has submitted the QPSB Constitution for ${boardLabel(board)}.\n\n` +
    `Nominated members: ${memberList}\n\n` +
    `It is now awaiting review.\n\n${linkLine(portalUrl)}Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 16px;"><strong>${escapeHtml(submitterName)}</strong> has submitted the ` +
      `QPSB Constitution for <strong>${escapeHtml(boardLabel(board))}</strong>, and it is now ` +
      'awaiting your review.</p>' +
      infoBox(
        `<strong>Nominated members:</strong><br>${board.members
          .map((m) => escapeHtml(m.name))
          .join('<br>') || '(none listed)'}`,
      ) +
      linkButton(portalUrl, 'Review Submission') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/** Admin approves → the HoD who submitted. */
export function boardApproved(
  board: BoardDetail,
  hodName: string,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `QPSB Constitution Approved - ${board.department}${periodSuffix(examPeriod)}`;

  const text =
    `Dear ${hodName},\n\n` +
    `The Constitution of QPSB for ${boardLabel(board)} has been approved.\n\n` +
    'The available session dates will be communicated to you shortly.\n\n' +
    `Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;">The Constitution of QPSB for ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong> has been reviewed and ` +
      `<strong style="color:${GREEN};">approved</strong>.</p>` +
      infoBox(
        `<strong>Status:</strong> Approved&nbsp;&nbsp;|&nbsp;&nbsp;<strong>Board:</strong> ${escapeHtml(board.department)}`,
        GREEN,
      ) +
      '<p style="margin:16px 0 0;">The available session dates for conducting the QPSB ' +
      'proceedings will be communicated to you shortly.</p>' +
      signOffHtml(),
  );

  return { subject, text, html };
}

/** Admin rejects → the HoD, with the reason. */
export function boardRejected(
  board: BoardDetail,
  hodName: string,
  reason: string,
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `QPSB Constitution Returned for Revision - ${board.department}${periodSuffix(examPeriod)}`;

  const text =
    `Dear ${hodName},\n\n` +
    `The QPSB Constitution for ${boardLabel(board)} has been returned for revision.\n\n` +
    `Reason:\n${reason}\n\n` +
    `Please make the necessary changes and resubmit.\n\n${linkLine(portalUrl)}` +
    `Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;">The QPSB Constitution for ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong> has been returned for revision. ` +
      'Please review the observation below and resubmit.</p>' +
      '<div style="font-size:12px; font-weight:bold; text-transform:uppercase; ' +
      'letter-spacing:0.05em; color:#888; margin-bottom:6px;">Reason for Return</div>' +
      infoBox(escapeHtml(reason), AMBER) +
      linkButton(portalUrl, 'Revise and Resubmit') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/** Admin offers session dates → the HoD. */
export function datesOffered(
  board: BoardDetail,
  hodName: string,
  dates: string[],
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `QPSB Session Dates Available - ${board.department}${periodSuffix(examPeriod)}`;

  const text =
    `Dear ${hodName},\n\n` +
    `The available session dates for the QPSB for ${boardLabel(board)} have been published:\n\n` +
    dates.map((d) => `  - ${formatDateWithDay(d)}`).join('\n') +
    `\n\nPlease log in and select one start date and the start time.\n\n${linkLine(portalUrl)}` +
    `Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;">The available session dates for conducting the QPSB for ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong> have been published on the portal.</p>` +
      '<div style="font-size:12px; font-weight:bold; text-transform:uppercase; ' +
      'letter-spacing:0.05em; color:#888; margin-bottom:6px;">Available Dates</div>' +
      infoBox(
        '<ul style="margin:8px 0; padding-left:20px;">' +
          dates
            .map(
              (d) =>
                `<li style="margin:4px 0; font-size:14px;">${escapeHtml(formatDateWithDay(d))}</li>`,
            )
            .join('') +
          '</ul>',
      ) +
      '<p style="margin:0 0 20px;">Please log in and select one start date and the ' +
      'start time for convening the QPSB.</p>' +
      linkButton(portalUrl, 'Select Session Date') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/**
 * HoD confirms the schedule → the office, with the HoD copied. Ends with a
 * highlighted note to the HoD: finish within the stipulated time, or the
 * folder access is revoked (server/folder-access/schedule.ts does exactly that).
 */
export function scheduleConfirmed(
  board: BoardDetail,
  hodName: string,
  dates: string[],
  time: string,
  portalUrl: string | null,
  examPeriod: string | null,
  /** When the files are due, as a Date; null if unknown. */
  dueAt: Date | null = null,
): RenderedEmail {
  const subject = `QPSB Session Date Confirmed - ${board.department}${periodSuffix(examPeriod)}`;
  const days = board.numberOfDays ?? dates.length;
  // "within the stipulated time of 2 days, that is, by Wednesday, 11 November 2026, at 9:00 a.m."
  const within =
    `within the stipulated time of ${daysLabel(days)}` +
    (dueAt ? `, that is, by ${formatDeadline(dueAt)}` : '');
  // Ends the sentence — once: "a.m." / "p.m." already carry the full stop.
  const stop = within.endsWith('.') ? '' : '.';
  const revoked = 'Access to the Google Drive folder will be revoked after the deadline.';

  const text =
    `${hodName} has confirmed the QPSB session schedule for ${boardLabel(board)}.\n\n` +
    dates.map((d) => `  - ${formatDateWithDay(d)}`).join('\n') +
    `\n\nTime: ${time}\nNo. of days: ${daysLabel(days)}\n\n` +
    `IMPORTANT: The QPSB for ${board.department} must be completed ${within}${stop} ${revoked}\n\n` +
    `${linkLine(portalUrl)}Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 16px;"><strong>${escapeHtml(hodName)}</strong> has confirmed the QPSB ` +
      `session schedule for <strong>${escapeHtml(boardLabel(board))}</strong>.</p>` +
      infoBox(
        `<strong>${dates.length === 1 ? 'Start Date' : 'Confirmed Date(s)'}:</strong><ul style="margin:6px 0 4px; padding-left:20px;">` +
          dates
            .map((d) => `<li style="margin:4px 0;">${escapeHtml(formatDateWithDay(d))}</li>`)
            .join('') +
          `</ul><strong>Time:</strong> ${escapeHtml(time)}<br>` +
          `<strong>No. of days:</strong> ${escapeHtml(daysLabel(days))}`,
        GREEN,
      ) +
      linkButton(portalUrl, 'Open QPSB Portal') +
      // The highlighted footnote to the HoD.
      '<div style="margin:24px 0 0; padding:14px 16px; background:#fff8e1; ' +
      `border:1px solid #f5c26b; border-left:5px solid ${AMBER}; border-radius:4px; ` +
      'font-size:13px; line-height:1.5; color:#5c3a00;">' +
      `<strong style="color:${AMBER}; letter-spacing:0.04em;">&#9888; IMPORTANT</strong><br>` +
      `The QPSB for <strong>${escapeHtml(board.department)}</strong> must be completed ` +
      `<strong>${escapeHtml(within)}</strong>${stop} ` +
      'Access to the Google Drive folder will be <strong>revoked after the deadline</strong>.</div>' +
      signOffHtml(),
  );

  return { subject, text, html };
}

/**
 * A deadline the way the office writes it, in India time:
 * "Wednesday, 11 November 2026, at 9:00 a.m."
 */
export function formatDeadline(at: Date): string {
  const ist = new Date(at.getTime() + (5 * 60 + 30) * 60 * 1000);
  const weekday = ist.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  const month = ist.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  const h24 = ist.getUTCHours();
  const minutes = String(ist.getUTCMinutes()).padStart(2, '0');
  const h12 = h24 % 12 || 12;
  return (
    `${weekday}, ${ist.getUTCDate()} ${month} ${ist.getUTCFullYear()}, ` +
    `at ${h12}:${minutes} ${h24 < 12 ? 'a.m.' : 'p.m.'}`
  );
}

/**
 * The appointment letter — the formal notice to the chairperson and members
 * that the board is constituted and when it sits.
 *
 * This is the one email that reproduces the institute's own layout closely:
 * two tables, composition then logistics, because it stands in for a signed
 * memo rather than being a nudge to go and look at the portal.
 */
export function appointmentLetter(
  board: BoardDetail,
  chairpersonName: string,
  members: FacultyMember[],
  dates: string[],
  time: string,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `Appointment to QPSB - ${board.department}${periodSuffix(examPeriod)}`;

  const tableStyle =
    'border-collapse:collapse; width:100%; font-size:13px; margin-bottom:20px;';
  const td = 'border:1px solid #ccc; padding:8px 12px; vertical-align:middle;';
  const tdBold = `${td} font-weight:bold;`;

  const compositionRows =
    `<tr>` +
    `<td rowspan="${1 + members.length}" style="${tdBold} text-align:center;">` +
    `${escapeHtml(board.department)}</td>` +
    `<td style="${td}">Chairperson</td>` +
    `<td style="${td}">${escapeHtml(chairpersonName)}</td>` +
    `</tr>` +
    members
      .map(
        (m) =>
          `<tr><td style="${td}">Member</td><td style="${td}">${escapeHtml(m.name)}</td></tr>`,
      )
      .join('');

  const dateCells = dates.map((d) => escapeHtml(formatDateWithDay(d))).join('<br>');
  // As the HoD chose it; older boards fall back to how many dates were picked.
  const days = board.numberOfDays ?? dates.length;

  const logistics =
    `<tr>` +
    `<td style="${tdBold}">Board</td><td style="${td}">${escapeHtml(board.department)}</td>` +
    `<td style="${tdBold}">No. of QPs</td><td style="${td}">${board.courseCount}</td>` +
    `</tr><tr>` +
    `<td style="${tdBold}">Date &amp; Day</td><td style="${td}">${dateCells}</td>` +
    `<td style="${tdBold}">Time</td><td style="${td}">${escapeHtml(time)}</td>` +
    `</tr><tr>` +
    `<td style="${tdBold}">Venue</td>` +
    `<td style="${td}"><strong>Quarantined Room in Respective Campus</strong></td>` +
    `<td style="${tdBold}">No. of days</td><td style="${td}">${daysLabel(days)}</td>` +
    `</tr>`;

  const text =
    'Dear Madam / Sir,\n\n' +
    `I am directed to inform you that the following ${board.degree} Question Paper ` +
    'Scrutiny Board is constituted for the examinations' +
    (examPeriod ? ` (${examPeriod})` : '') +
    '.\n\n' +
    `Department:  ${board.department}\n` +
    `Chairperson: ${chairpersonName}\n` +
    `Members:     ${members.map((m) => m.name).join(', ') || '(none)'}\n\n` +
    `No. of QPs:  ${board.courseCount}\n` +
    `Date(s):     ${dates.map(formatDateWithDay).join('; ')}\n` +
    `Time:        ${time}\n` +
    'Venue:       Quarantined Room in Respective Campus\n' +
    `No. of days: ${daysLabel(days)}\n\n` +
    'I request you kindly to attend the meeting and scrutinise the question paper(s) ' +
    '(Online Mode).\n\n' +
    `Regards,\n${SIGN_OFF}`;

  const html = layout(
    '<p style="margin:0 0 16px;">Dear Madam / Sir,</p>' +
      `<p style="margin:0 0 20px;">I am directed to inform you that the following ` +
      `<strong>${escapeHtml(board.degree)} &lsquo;Question Paper Scrutiny Board&rsquo;</strong> ` +
      'is constituted for the examinations to be held' +
      (examPeriod ? ` in <strong>${escapeHtml(examPeriod)}</strong>` : '') +
      '. The details relating to the Scrutiny Board Meeting are as follows:</p>' +
      `<table style="${tableStyle}">${compositionRows}</table>` +
      `<table style="${tableStyle}">${logistics}</table>` +
      '<p style="margin:20px 0;">I request you kindly to attend the meeting and scrutinise ' +
      'the question paper(s) <strong>(Online Mode)</strong>.</p>' +
      `<p style="margin:0;">Regards,<br><strong>${SIGN_OFF}</strong></p>`,
    true,
  );

  return { subject, text, html };
}

/** Admin flags the post-QPSB files for correction → the HoD. */
export function changesRequested(
  board: BoardDetail,
  hodName: string,
  portalUrl: string | null,
  examPeriod: string | null,
  /** The folder's access was given back with this request (it had been removed on submission). */
  folderReopened = false,
): RenderedEmail {
  const subject = `QPSB - Changes Required - ${board.department}${periodSuffix(examPeriod)}`;
  const reopened =
    'Access to the board’s Google Drive folder has been given back to you and the members ' +
    'so the changes can be made.';

  const text =
    `Dear ${hodName},\n\n` +
    `Changes are required in the post-QPSB files for ${boardLabel(board)}.\n\n` +
    (folderReopened ? `${reopened}\n\n` : '') +
    'Please review the change document in the board folder, incorporate the changes, ' +
    `and confirm through the portal.\n\n${linkLine(portalUrl)}Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;">Changes are required in the post-QPSB files for ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong>.</p>` +
      (folderReopened ? `<p style="margin:0 0 16px;"><strong>${escapeHtml(reopened)}</strong></p>` : '') +
      infoBox(
        `<strong>Board:</strong> ${escapeHtml(board.department)}<br>` +
          'Please check the change document in the board folder for the details.',
        AMBER,
      ) +
      '<p style="margin:16px 0 0;">Once the changes have been incorporated, please confirm ' +
      'through the portal so the office is notified.</p>' +
      linkButton(portalUrl, 'Open QPSB Portal') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/** HoD confirms the corrections are done → the office. */
export function changesIncorporated(
  board: BoardDetail,
  hodName: string,
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `Changes Incorporated - ${board.department}${periodSuffix(examPeriod)}`;

  const text =
    `${hodName} has confirmed that the required changes have been incorporated for ` +
    `${boardLabel(board)}.\n\n${linkLine(portalUrl)}Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 16px;"><strong>${escapeHtml(hodName)}</strong> has confirmed that the ` +
      `required changes have been incorporated for ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong>.</p>` +
      infoBox(`<strong>Board:</strong> ${escapeHtml(board.department)}`, GREEN) +
      linkButton(portalUrl, 'Open QPSB Portal') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/**
 * Morning of the last allowed day → the HoD (office copied): the files are
 * due today. Sent once.
 */
export function filesDueTodayReminder(
  board: BoardDetail,
  hodName: string,
  dueDate: string,
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `Reminder: QPSB files due today - ${board.department}${periodSuffix(examPeriod)}`;
  // The exact due moment: the date and the board's session time.
  const due = `${formatDateWithDay(dueDate)}${board.sessionTime ? `, ${board.sessionTime}` : ''}`;

  const text =
    `Dear ${hodName},\n\n` +
    `The post-QPSB files for the Question Paper Scrutiny Board of ${boardLabel(board)} are due today, by ${due}.\n\n` +
    'Once the post-QPSB files are complete, please confirm through the portal ' +
    `("Notify Admin — Files Complete") so the office is informed.\n\n${linkLine(portalUrl)}Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;">The post-QPSB files are due today for the Question Paper Scrutiny Board of ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong>.</p>` +
      infoBox(
        `<strong>Files due by:</strong> ${escapeHtml(due)}<br>` +
          `<strong>No. of days allowed:</strong> ${escapeHtml(daysLabel(board.numberOfDays ?? 1))}`,
        AMBER,
      ) +
      '<p style="margin:16px 0 0;">Once the post-QPSB files are complete, please confirm through the ' +
      'portal (<strong>Notify Admin — Files Complete</strong>) so the office is informed.</p>' +
      linkButton(portalUrl, 'Open QPSB Portal') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/**
 * Each morning after the due date, until the HoD confirms or the board is
 * closed → the HoD (office copied).
 */
export function filesOverdueReminder(
  board: BoardDetail,
  hodName: string,
  dueDate: string,
  daysOverdue: number,
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const late = `${daysOverdue} ${daysOverdue === 1 ? 'day' : 'days'}`;
  const subject = `Overdue: QPSB files not yet confirmed - ${board.department}${periodSuffix(examPeriod)}`;
  const due = `${formatDateWithDay(dueDate)}${board.sessionTime ? `, ${board.sessionTime}` : ''}`;

  const text =
    `Dear ${hodName},\n\n` +
    `The post-QPSB files for ${boardLabel(board)} were due by ${due} and have not yet been ` +
    `confirmed as complete — now ${late} overdue.\n\n` +
    'Please complete the files and confirm through the portal ("Notify Admin — Files Complete") ' +
    `at the earliest. This reminder repeats daily until then.\n\n${linkLine(portalUrl)}Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;">The post-QPSB files for <strong>${escapeHtml(boardLabel(board))}</strong> ` +
      'have not yet been confirmed as complete.</p>' +
      infoBox(
        `<strong>Files were due by:</strong> ${escapeHtml(due)}<br>` +
          `<strong>Overdue by:</strong> ${escapeHtml(late)}`,
        RED,
      ) +
      '<p style="margin:16px 0 0;">Please complete the files and confirm through the portal ' +
      '(<strong>Notify Admin — Files Complete</strong>) at the earliest. This reminder repeats ' +
      'daily until then.</p>' +
      linkButton(portalUrl, 'Open QPSB Portal') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/** HoD signals the post-QPSB files are complete → the office. */
export function filesComplete(
  board: BoardDetail,
  hodName: string,
  portalUrl: string | null,
  examPeriod: string | null,
): RenderedEmail {
  const subject = `QPSB Work Completed - ${board.department}${periodSuffix(examPeriod)}`;

  const text =
    `${hodName} has confirmed that all QPSB work has been completed for ` +
    `${boardLabel(board)}. The folder is ready for review.\n\n${linkLine(portalUrl)}` +
    `Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 16px;"><strong>${escapeHtml(hodName)}</strong> has confirmed that all ` +
      `QPSB work has been completed for <strong>${escapeHtml(boardLabel(board))}</strong>. ` +
      'The folder is ready for your review.</p>' +
      infoBox(
        `<strong>Board:</strong> ${escapeHtml(board.department)}<br>` +
          `<strong>Degree:</strong> ${escapeHtml(board.degree)}`,
        GREEN,
      ) +
      linkButton(portalUrl, 'Open QPSB Portal') +
      signOffHtml(),
  );

  return { subject, text, html };
}

/**
 * Board closed → the chairperson and every member.
 *
 * Carries a `mailto:` that pre-fills the destruction acknowledgement, which
 * is the one thing the recipient has to send back. The portal cannot send it
 * for them: the acknowledgement has to come from their own mailbox to mean
 * anything, so the link opens their client with the wording already in place.
 */
export function boardClosed(
  board: BoardDetail,
  recipientName: string,
  acknowledgementTo: string,
  acknowledgementCc: string[],
  examPeriod: string | null,
): RenderedEmail {
  const subject =
    'Confirmation of Destruction of Materials and Deletion of Files - ' +
    `${board.department}${periodSuffix(examPeriod)}`;

  const ackBody =
    'Dear Sir,\n\n' +
    `With reference to the Question Paper Scrutiny Board for ${board.department}` +
    (examPeriod ? ` (${examPeriod})` : '') +
    ':\n\n' +
    '1. All the review printouts / rough materials / all the waste materials relating to ' +
    'the above board are completely destroyed.\n\n' +
    '2. All the files pertaining to the above board and downloaded off the QPSB system are ' +
    'permanently deleted, including from the Recycle Bin.\n\n' +
    'Regards,';

  // Addresses go in as written — never percent-encoded. Gmail and several
  // other clients leave "%40" undecoded in the address, so an encoded To
  // arrived empty (only the CCs got the acknowledgement). An address has
  // nothing that needs escaping; only the subject and body do.
  const address = (a: string) => a.trim().replace(/[^\w.+@-]/g, '');
  const ccList = acknowledgementCc.map(address).filter(Boolean);
  const mailto =
    `mailto:${address(acknowledgementTo)}` +
    `?subject=${encodeURIComponent(subject)}` +
    (ccList.length ? `&cc=${ccList.join(',')}` : '') +
    `&body=${encodeURIComponent(ackBody)}`;

  const text =
    `Dear ${recipientName},\n\n` +
    `The QPSB proceedings for ${boardLabel(board)} are complete and access to the board ` +
    'folder has been withdrawn.\n\n' +
    'Kindly send your acknowledgement of destruction and deletion by replying to ' +
    `${acknowledgementTo}` +
    (acknowledgementCc.length ? ` (copy to ${acknowledgementCc.join(', ')})` : '') +
    ' with the following:\n\n' +
    ackBody +
    '\n\nIf you have already sent this acknowledgement, kindly ignore this email.\n\n' +
    `Regards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(recipientName)}</strong>,</p>` +
      `<p style="margin:0 0 20px;">The QPSB proceedings for ` +
      `<strong>${escapeHtml(boardLabel(board))}</strong> are complete and access to the board ` +
      'folder has been withdrawn. Kindly send your acknowledgement for the destruction of ' +
      'materials and deletion of files by clicking below.</p>' +
      `<p style="margin:0 0 8px; text-align:center;">` +
      `<a href="${mailto}" style="display:inline-block; padding:11px 28px; ` +
      `background-color:${BLUE}; color:#ffffff; text-decoration:none; border-radius:5px; ` +
      'font-family:Arial,sans-serif; font-size:14px; font-weight:bold;">' +
      'Send Acknowledgement</a></p>' +
      '<p style="margin:8px 0 0; font-size:11px; color:#888; text-align:center;">' +
      'This opens your email client with all the details pre-filled.</p>' +
      '<p style="margin:16px 0 0; font-size:12px; color:#888; font-style:italic; ' +
      'text-align:center;">If you have already sent the acknowledgement, kindly ignore this ' +
      'email.</p>' +
      signOffHtml(),
    true,
  );

  return { subject, text, html };
}

// ── Access revoked (board submitted, or its time over) ───────────────

const COE_OFFICE = 'Office of the Controller of Examinations';

/**
 * Why the folder access went:
 *   submitted — the HoD submitted the board ("Work Done" / "Changes Fixed");
 *   timeOver  — the board's allotted time ran out;
 *   byOffice  — the office revoked it ("Revoke access") before either.
 */
export type RevokeReason = 'timeOver' | 'submitted' | 'byOffice';

function revokedSubject(board: BoardDetail, examPeriod: string | null, reason: RevokeReason): string {
  if (reason === 'submitted') {
    return `QPSB Submitted — Folder Access Revoked — ${board.department}${periodSuffix(examPeriod)}`;
  }
  if (reason === 'byOffice') return `Folder Access Revoked — ${board.department}${periodSuffix(examPeriod)}`;
  return `URGENT: Access Revoked — ${board.department} QPSB Folder${periodSuffix(examPeriod)}`;
}

/** The submitted version's opening: with the CoE office, under scrutiny. */
function submittedTo(board: BoardDetail, html: boolean): string {
  const name = html ? `<strong>${escapeHtml(board.department)}</strong>` : board.department;
  return `The QPSB for ${name} has been submitted to the CoE office and is now under scrutiny by the office.`;
}

/** The submitted version's last line: changes come back with the folder. */
const IF_CHANGES =
  'If any changes are required, you will be notified and access to the folder will be given back.';

/**
 * The paragraphs of either version, in plain text or HTML. "byOffice" (an
 * admin's "Revoke access") says only that access is revoked — nothing about
 * submission, scrutiny or deadlines.
 */
function revokedBody(
  board: BoardDetail,
  endText: string | null,
  reason: RevokeReason,
  audience: 'hod' | 'members',
  html: boolean,
): string[] {
  const revoked = html ? `<strong style="color:${RED};">revoked</strong>` : 'revoked';
  const whom = audience === 'hod' ? ' for you and all the members of the board' : '';
  const access = audience === 'hod' ? 'Access' : 'Your access';
  const drive = html ? 'Google Drive folder' : 'Google Drive folder';

  if (reason === 'byOffice') {
    const name = html ? `<strong>${escapeHtml(board.department)}</strong>` : board.department;
    return [`${access} to the ${drive} of the Question Paper Scrutiny Board ${name} has been ${revoked}${whom}.`];
  }
  const opening = reason === 'submitted' ? submittedTo(board, html) : timeOver(board, endText, html);
  const closing = reason === 'submitted' ? IF_CHANGES : 'The folder is now being checked by the CoE office.';
  const apos = html ? '&rsquo;' : "'";
  return [
    // The submitted version reads without "therefore" (the office's wording).
    `${opening} ${access} to the Board${apos}s ${drive} has ${reason === 'submitted' ? '' : 'therefore '}been ${revoked}${whom}.`,
    html ? `<strong>${closing}</strong>` : closing,
  ];
}

/** The sentence opening both versions: the board's time is over (and when). */
function timeOver(board: BoardDetail, endText: string | null, html: boolean): string {
  const name = html ? `<strong>${escapeHtml(board.department)}</strong>` : board.department;
  // "a.m." / "p.m." already end the sentence — never add a second full stop.
  const stop = endText?.endsWith('.') ? '' : '.';
  const when = endText ? ` ended on ${html ? `<strong>${escapeHtml(endText)}</strong>` : endText}${stop}` : ' is over.';
  return `The time allotted for the Question Paper Scrutiny Board ${name}${when}`;
}

function revokedBanner(): string {
  return infoBox(
    `<strong style="color:${RED}; font-size:15px; letter-spacing:0.06em;">ACCESS REVOKED</strong>`,
    RED,
  );
}

function revokedSignOff(): { text: string; html: string } {
  return {
    text: `Regards,\n${COE_OFFICE}\nSSSIHL`,
    html: `<p style="margin:24px 0 0;">Regards,<br><strong>${COE_OFFICE}</strong><br>SSSIHL</p>`,
  };
}

/**
 * The board's time is over → the HoD (the board's chairperson): access to the
 * folder has been revoked for the whole board, and the CoE office is now
 * checking the folder. A routine closing step — the files are normally in.
 */
export function accessRevokedHod(
  board: BoardDetail,
  recipientName: string,
  /** When the board's time ended, e.g. "Sunday, 4 October 2026, at 2:30 p.m."; null if unknown. */
  endText: string | null,
  examPeriod: string | null,
  reason: RevokeReason = 'timeOver',
): RenderedEmail {
  const signOff = revokedSignOff();
  const text =
    `Dear ${recipientName},\n\n` +
    'ACCESS REVOKED\n\n' +
    revokedBody(board, endText, reason, 'hod', false).map((p) => `${p}\n\n`).join('') +
    signOff.text;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(recipientName)}</strong>,</p>` +
      revokedBanner() +
      revokedBody(board, endText, reason, 'hod', true)
        .map((p) => `<p style="margin:0 0 14px;">${p}</p>`)
        .join('') +
      signOff.html,
  );

  return { subject: revokedSubject(board, examPeriod, reason), text, html };
}

/**
 * The board's time is over → all the members together, on one email: their
 * access has been revoked and the CoE office is checking the folder.
 */
export function accessRevokedMembers(
  board: BoardDetail,
  endText: string | null,
  examPeriod: string | null,
  reason: RevokeReason = 'timeOver',
): RenderedEmail {
  const signOff = revokedSignOff();
  const text =
    'Dear Members,\n\n' +
    'ACCESS REVOKED\n\n' +
    revokedBody(board, endText, reason, 'members', false).map((p) => `${p}\n\n`).join('') +
    signOff.text;

  const html = layout(
    '<p style="margin:0 0 12px;">Dear <strong>Members</strong>,</p>' +
      revokedBanner() +
      revokedBody(board, endText, reason, 'members', true)
        .map((p) => `<p style="margin:0 0 14px;">${p}</p>`)
        .join('') +
      signOff.html,
  );

  return { subject: revokedSubject(board, examPeriod, reason), text, html };
}

/**
 * The COE office wrote to a HoD on the support desk → that HoD. Carries the
 * message itself and a Reply button that opens the portal with this very
 * conversation open in the help chat.
 */
export function supportMessageToHod(params: {
  hodName: string;
  adminName: string;
  text: string;
  hasImage: boolean;
  reference: string;
  subject: string;
  replyUrl: string | null;
}): RenderedEmail {
  const { hodName, adminName, text, hasImage, reference, subject, replyUrl } = params;
  const body = text || (hasImage ? '(an image — open the portal to see it)' : '');
  const emailSubject = `QPSB Support: new message from the COE office — ${reference}`;
  // A conversation the office starts takes the first words of its message as
  // its subject — quoting that ("about Sai Ram Ma'am, On completion … from QPS")
  // just repeats the message, cut off. Only a real, separate subject is named.
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const namedSubject =
    subject.trim() && !squash(body).startsWith(squash(subject)) && squash(subject) !== 'image'
      ? subject.trim()
      : null;

  const plain =
    `Dear ${hodName},\n\n` +
    `${adminName} (COE office) sent you a message on the QPSB Portal support desk ` +
    (namedSubject ? `about "${namedSubject}" ` : '') +
    `(${reference}):\n\n` +
    `${body}\n` +
    (hasImage && text ? '\n(An image is attached in the portal.)\n' : '') +
    (replyUrl ? `\nReply here: ${replyUrl}\n` : '\nTo reply, open the QPSB Portal and use the help chat.\n') +
    `\nRegards,\n${SIGN_OFF}`;

  const html = layout(
    `<p style="margin:0 0 12px;">Dear <strong>${escapeHtml(hodName)}</strong>,</p>` +
      `<p style="margin:0 0 16px;"><strong>${escapeHtml(adminName)}</strong> (COE office) sent you a ` +
      'message on the QPSB Portal support desk ' +
      (namedSubject ? `about <strong>${escapeHtml(namedSubject)}</strong> ` : '') +
      `(${escapeHtml(reference)}):</p>` +
      infoBox(
        `<div style="white-space:pre-wrap;">${escapeHtml(body)}</div>` +
          (hasImage && text ? '<p style="margin:8px 0 0;font-size:12px;">An image is attached in the portal.</p>' : ''),
        ACCENT,
      ) +
      linkButton(replyUrl, 'Reply') +
      '<p style="margin:16px 0 0;font-size:13px;color:#56687c;">Reply opens the portal with this ' +
      'conversation open in your help chat.</p>' +
      signOffHtml(),
  );

  return { subject: emailSubject, text: plain, html };
}

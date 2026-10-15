/**
 * The appointment letter's "No. of days" — rendered only, nothing is sent.
 */
import { describe, expect, it } from 'vitest';
import type { BoardDetail } from '@shared/types';
import { FIXTURE_BOARDS } from '../repositories/fixtures';
import {
  appointmentLetter,
  boardClosed,
  daysLabel,
  formatDeadline,
  scheduleConfirmed,
  supportMessageToHod,
} from './templates';

const board: BoardDetail = {
  ...structuredClone(FIXTURE_BOARDS[0]!),
  status: 'Locked',
  availableDates: [{ date: '2026-09-29', isSelected: true }],
  sessionTime: '9:00 AM',
};

describe('support message email to the HoD', () => {
  const base = {
    hodName: 'Dr. HoD',
    adminName: 'E-Dispatch',
    text: 'Please re-upload the <PDF> master.',
    hasImage: false,
    reference: 'QPSB-104',
    subject: 'Missing files',
    replyUrl: 'https://qpsb-portal.sssihl.workers.dev/constitution?chat=abc',
  };

  it('carries the message and a Reply button to the conversation', () => {
    const email = supportMessageToHod(base);
    expect(email.subject).toContain('QPSB-104');
    expect(email.html).toContain('Please re-upload the &lt;PDF&gt; master.');
    expect(email.html).toContain('href="https://qpsb-portal.sssihl.workers.dev/constitution?chat=abc"');
    expect(email.html).toContain('>Reply<');
    expect(email.text).toContain('Reply here: https://qpsb-portal.sssihl.workers.dev/constitution?chat=abc');
  });

  it('does not repeat a subject that is only the start of the message, cut off', () => {
    const text =
      "Sai Ram Ma'am,\nOn completion of board, Kindly click Notify admin button from QPSB portal , " +
      'so that the further automation workflow can be triggered from our side.';
    const email = supportMessageToHod({
      ...base,
      text,
      subject: "Sai Ram Ma'am, On completion of board, Kindly click Notify admin button from QPS",
    });
    expect(email.html).not.toContain('about <strong>');
    expect(email.text).not.toContain('about "');
    expect(email.html).toContain('support desk (QPSB-104):');
    expect(email.html).toContain('so that the further automation workflow');
  });

  it('still names a real subject', () => {
    expect(supportMessageToHod(base).html).toContain('about <strong>Missing files</strong>');
  });

  it('says an image was sent when there is no text', () => {
    expect(supportMessageToHod({ ...base, text: '', hasImage: true }).text).toContain('an image');
  });
});

describe('schedule confirmed — deadline footnote', () => {
  it('warns the HoD to finish in time or lose folder access, in both parts', () => {
    const email = scheduleConfirmed(
      { ...board, numberOfDays: 2 },
      'Dr. HoD',
      ['2026-09-29'],
      '9:00 AM',
      null,
      null,
      new Date('2026-11-11T03:30:00Z'), // 9:00 a.m. IST
    );
    expect(email.text).toContain(
      `The QPSB for ${board.department} must be completed ` +
        'within the stipulated time of 2 days, that is, ' +
        'by Wednesday, 11 November 2026, at 9:00 a.m. Access to the Google Drive folder will be ' +
        'revoked after the deadline.',
    );
    expect(email.text).not.toContain('Otherwise');
    expect(email.text).toContain(
      'must be completed within the stipulated time of 2 days, that is, ' +
        'by Wednesday, 11 November 2026, at 9:00 a.m. Access to the Google Drive folder will be ' +
        'revoked after the deadline.',
    );
    expect(email.html).toContain('within the stipulated time of 2 days, that is, by Wednesday, 11 November 2026, at 9:00 a.m.');
    expect(email.html).toContain('revoked after the deadline');
    expect(email.html).toContain('IMPORTANT');
  });

  it('writes deadlines in full, in India time', () => {
    expect(formatDeadline(new Date('2026-11-11T03:30:00Z'))).toBe('Wednesday, 11 November 2026, at 9:00 a.m.');
    expect(formatDeadline(new Date('2026-10-01T07:00:00Z'))).toBe('Thursday, 1 October 2026, at 12:30 p.m.');
  });
});

describe('board closed — acknowledgement button', () => {
  it('addresses the acknowledgement to the office only — plain "@", no CC', () => {
    const email = boardClosed(board, 'Dr. Member', 'eddrsmaster@sssihl.edu.in', [], null);
    expect(email.html).toContain('href="mailto:eddrsmaster@sssihl.edu.in?subject=');
    expect(email.html).not.toContain('cc=');
    expect(email.html).not.toContain('controller@');
    expect(email.text).not.toContain('copy to');
    expect(email.html).not.toContain('%40');
  });
});

describe('appointment letter — No. of days', () => {
  it('prints the number of days the HoD chose', () => {
    const letter = appointmentLetter({ ...board, numberOfDays: 3 }, 'Dr. HoD', [], ['2026-09-29'], '9:00 AM', null);
    expect(letter.html).toContain('No. of days</td><td style="border:1px solid #ccc; padding:8px 12px; vertical-align:middle;">3 days');
    expect(letter.text).toContain('No. of days: 3 days');
  });

  it('says "1 day", not "1 days"', () => {
    expect(daysLabel(1)).toBe('1 day');
    expect(daysLabel(2)).toBe('2 days');
  });

  it('falls back to the number of dates for boards scheduled before the field existed', () => {
    const letter = appointmentLetter(
      { ...board, numberOfDays: null },
      'Dr. HoD',
      [],
      ['2026-09-29', '2026-09-30'],
      '9:00 AM',
      null,
    );
    expect(letter.text).toContain('No. of days: 2 days');
  });
});

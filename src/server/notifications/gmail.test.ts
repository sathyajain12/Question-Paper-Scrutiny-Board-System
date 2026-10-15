/**
 * The raw message Gmail receives. Nothing is sent here — these only check the
 * MIME text the portal would hand to the Gmail API.
 */
import { describe, expect, it } from 'vitest';
import { buildMimeMessage } from './gmail';

const decode = (b64: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\r\n/g, '')), (c) => c.charCodeAt(0)));

describe('buildMimeMessage', () => {
  const base = {
    from: 'eddrsmaster@sssihl.edu.in',
    fromName: 'QPSB Portal — SSSIHL',
    to: ['hod@sssihl.edu.in'],
    cc: ['controller@sssihl.edu.in', 'dycontroller@sssihl.edu.in'],
    subject: 'Board approved — DUG-QPSB-ECON · November 2026',
    text: 'Your board was approved.',
  };

  it('addresses the message and encodes non-ASCII headers', () => {
    const mime = buildMimeMessage(base);
    expect(mime).toContain('To: hod@sssihl.edu.in');
    expect(mime).toContain('Cc: controller@sssihl.edu.in, dycontroller@sssihl.edu.in');
    expect(mime).toMatch(/^From: =\?UTF-8\?B\?.+\?= <eddrsmaster@sssihl\.edu\.in>/);
    const subject = /Subject: =\?UTF-8\?B\?(.+)\?=/.exec(mime)?.[1];
    expect(decode(subject!)).toBe(base.subject);
  });

  it('sends plain text alone when there is no HTML', () => {
    const mime = buildMimeMessage(base);
    expect(mime).not.toContain('multipart');
    const body = mime.split('\r\n\r\n')[1]!;
    expect(decode(body)).toBe(base.text);
  });

  it('sends text and HTML as alternatives', () => {
    const mime = buildMimeMessage({ ...base, html: '<p>Your board was <b>approved</b>.</p>' });
    expect(mime).toContain('Content-Type: multipart/alternative');
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(mime).toContain('Content-Type: text/html; charset="UTF-8"');
  });

  it('omits Cc when there is nobody to copy', () => {
    expect(buildMimeMessage({ ...base, cc: [] })).not.toContain('Cc:');
  });
});

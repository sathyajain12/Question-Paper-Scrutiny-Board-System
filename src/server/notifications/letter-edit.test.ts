/**
 * An edited appointment letter comes from a browser; these pin what survives.
 * Nothing is sent.
 */
import { describe, expect, it } from 'vitest';
import { htmlToText, sanitiseLetterHtml } from './letter-edit';

describe('sanitiseLetterHtml', () => {
  it('keeps the letter’s own formatting', () => {
    const html = '<p style="margin:0">Dear <strong>Sir</strong>,</p><table><tr><td>Board</td></tr></table>';
    expect(sanitiseLetterHtml(html)).toBe(html);
  });

  it('removes scripts, frames, event handlers and javascript: links', () => {
    const cleaned = sanitiseLetterHtml(
      '<p onclick="steal()">Hi</p><script>alert(1)</script><iframe src="x"></iframe>' +
        '<a href="javascript:alert(1)">x</a>',
    );
    expect(cleaned).not.toMatch(/script|iframe|onclick|javascript:|alert/i);
    expect(cleaned).toContain('<p>Hi</p>');
  });

  it('keeps the letter layout’s own <style> block', () => {
    const html = '<html><head><style>p{margin:0}</style></head><body><p>Hi</p></body></html>';
    expect(sanitiseLetterHtml(html)).toBe(html);
  });
});

describe('htmlToText', () => {
  it('turns the letter into readable plain text', () => {
    const text = htmlToText(
      '<p>Dear Madam / Sir,</p><p>The board meets on <strong>29 Sep</strong>.</p>' +
        '<table><tr><td>Time</td><td>9:00 AM</td></tr></table><p>Regards,<br>QPSB Portal</p>',
    );
    expect(text).toContain('Dear Madam / Sir,');
    expect(text).toContain('The board meets on 29 Sep.');
    expect(text).toContain('Time\t9:00 AM');
    expect(text).toContain('Regards,\nQPSB Portal');
    expect(text).not.toMatch(/<|>/);
  });
});

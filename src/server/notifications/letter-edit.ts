/**
 * Helpers for an appointment letter the office edited in "Check letter →
 * Edit letter" before sending.
 */

/**
 * The edited letter is the office's own text, but it still arrives from a
 * browser, so anything that is not letter content goes: scripts, frames,
 * forms, links to other stylesheets, inline event handlers and
 * `javascript:` links.
 */
export function sanitiseLetterHtml(html: string): string {
  return html
    // Whole elements first, contents and all…
    // (<style> is kept: the letter's own layout uses one, and CSS cannot run.)
    .replace(/<(script|iframe|object|embed|form)\b[\s\S]*?<\/\1\s*>/gi, '')
    // …then any stray or self-closing tag of those kinds left over.
    .replace(/<\/?(script|iframe|object|embed|form|link|meta|base)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"');
}

/** A readable plain-text version of the edited letter, for text-only mail clients. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

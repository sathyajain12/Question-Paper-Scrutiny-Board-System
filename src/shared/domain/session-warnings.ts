/**
 * A session named as a supplementary examination but not marked as one.
 *
 * The supplementary limits (1 fixed day for a small board, at most 2 days,
 * fewer dates offered) apply only when the session's "Supplementary
 * examination" box is ticked. The name alone does nothing, so a December
 * Supplementary session left unticked runs on the regular rules: a HoD can
 * choose 3 days, and did. This is what the Admin Portal warns about.
 */
export function supplementaryUnmarked(
  session:
    | { name: string; examPeriod?: string | null; supplementary?: boolean }
    | undefined,
): boolean {
  if (!session || session.supplementary) return false;
  return /supplementary/i.test(`${session.name} ${session.examPeriod ?? ''}`);
}

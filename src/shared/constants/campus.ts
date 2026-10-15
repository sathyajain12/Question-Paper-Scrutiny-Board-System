/** The institute's campuses — the choices the campus page offers. */
export const CAMPUSES = [
  'Prasanthi Nilayam',
  'Anantapur',
  'Brindavan',
  'Nandigiri',
] as const;

export type Campus = (typeof CAMPUSES)[number];

/**
 * Accepts the ways a campus is commonly written in an uploaded file — the
 * full name in any case, or the short codes the CMF sheet used — and returns
 * the canonical name, or null when it is not recognisably one of ours.
 */
export function normaliseCampus(input: string): Campus | null {
  const v = input.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (!v) return null;
  const aliases: Record<string, Campus> = {
    prasanthinilayam: 'Prasanthi Nilayam',
    puttaparthi: 'Prasanthi Nilayam',
    psn: 'Prasanthi Nilayam',
    pn: 'Prasanthi Nilayam',
    anantapur: 'Anantapur',
    atp: 'Anantapur',
    brindavan: 'Brindavan',
    brn: 'Brindavan',
    nandigiri: 'Nandigiri',
    ndg: 'Nandigiri',
  };
  return aliases[v] ?? null;
}

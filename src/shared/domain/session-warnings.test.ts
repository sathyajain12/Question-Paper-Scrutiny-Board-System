import { describe, expect, it } from 'vitest';
import { supplementaryUnmarked } from './session-warnings';

describe('supplementaryUnmarked', () => {
  it('warns when the name says Supplementary but the box is not ticked', () => {
    expect(
      supplementaryUnmarked({
        name: 'December 2026 Supplementary',
        examPeriod: 'December 2026',
        supplementary: false,
      }),
    ).toBe(true);
    expect(
      supplementaryUnmarked({
        name: 'Dec 2026',
        examPeriod: 'December 2026 supplementary',
      }),
    ).toBe(true);
  });

  it('stays quiet once the session is marked, or for a regular session', () => {
    expect(
      supplementaryUnmarked({
        name: 'December 2026 Supplementary',
        examPeriod: 'December 2026',
        supplementary: true,
      }),
    ).toBe(false);
    expect(
      supplementaryUnmarked({
        name: 'November 2026 ESE',
        examPeriod: 'November 2026',
        supplementary: false,
      }),
    ).toBe(false);
    expect(supplementaryUnmarked(undefined)).toBe(false);
  });
});

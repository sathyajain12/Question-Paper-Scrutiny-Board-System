import { describe, expect, it } from 'vitest';
import { dayOptions, fixedNumberOfDays, maxOfferedDates } from './board-days';

describe('fixedNumberOfDays', () => {
  it('fixes one day for a supplementary board of up to three courses', () => {
    expect(fixedNumberOfDays(1, true)).toBe(1);
    expect(fixedNumberOfDays(3, true)).toBe(1);
  });

  it('lets a larger supplementary board choose', () => {
    expect(fixedNumberOfDays(4, true)).toBeNull();
    expect(fixedNumberOfDays(19, true)).toBeNull();
  });

  it('lets every board choose outside a supplementary session', () => {
    expect(fixedNumberOfDays(2, false)).toBeNull();
    // Sessions saved before the setting existed carry no flag.
    expect(fixedNumberOfDays(2, undefined)).toBeNull();
  });
});

describe('maxOfferedDates', () => {
  it('offers up to three dates to a small supplementary board and two to a larger one', () => {
    expect(maxOfferedDates(2, true)).toBe(3);
    expect(maxOfferedDates(3, true)).toBe(3);
    expect(maxOfferedDates(4, true)).toBe(2);
  });

  it('allows four dates in a regular session', () => {
    expect(maxOfferedDates(2, false)).toBe(4);
    expect(maxOfferedDates(9, undefined)).toBe(4);
  });
});

describe('dayOptions', () => {
  it('caps a supplementary board at two days', () => {
    expect(dayOptions(true)).toEqual([1, 2]);
  });

  it('offers 1–3 days in a regular session', () => {
    expect(dayOptions(false)).toEqual([1, 2, 3]);
    expect(dayOptions(undefined)).toEqual([1, 2, 3]);
  });
});

import { describe, expect, it } from 'vitest';
import { errorText } from './error-text';

describe('errorText', () => {
  it('passes a plain message through', () => {
    expect(errorText('Incorrect approval password.')).toBe('Incorrect approval password.');
  });

  it('reads the first issue out of a form-validation error, not "[object Object]"', () => {
    // Exactly what the server sends for a rejection reason that is too short.
    const zod = {
      name: 'ZodError',
      message: JSON.stringify([
        { code: 'too_small', path: ['reason'], message: 'Give the HoD a usable reason (at least 10 characters).' },
      ]),
    };
    expect(errorText(zod)).toBe('Give the HoD a usable reason (at least 10 characters).');
  });

  it('accepts an issues list too, and gives up on anything else', () => {
    expect(errorText({ issues: [{ message: 'Select one start date.' }] })).toBe('Select one start date.');
    expect(errorText({ message: 'Something failed' })).toBe('Something failed');
    expect(errorText(undefined)).toBeUndefined();
    expect(errorText({})).toBeUndefined();
  });
});

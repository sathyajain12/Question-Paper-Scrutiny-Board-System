/** The File Checker's blueprint rules — the old portal's getBlueprintStatusMap. Pure. */
import { describe, expect, it } from 'vitest';
import { blueprintFileFor, statusFromValue } from './status';

const files = [
  { id: 'a', name: 'UECO-701 Blueprint', modifiedTime: '2026-10-01T10:00:00Z' },
  { id: 'b', name: 'ueco-701 blueprint (copy)', modifiedTime: '2026-10-05T10:00:00Z' },
  { id: 'c', name: 'UECO-702 Blueprint', modifiedTime: '2026-10-02T10:00:00Z' },
  { id: 'd', name: 'Notes about UMEC-701', modifiedTime: '2026-10-09T10:00:00Z' },
];

describe('blueprintFileFor', () => {
  it('takes the file whose name starts with the course code, ignoring case — newest of several', () => {
    expect(blueprintFileFor(files, 'UECO-701')?.id).toBe('b');
    expect(blueprintFileFor(files, 'UECO-702')?.id).toBe('c');
  });
  it('does not match a code in the middle of a name', () => {
    expect(blueprintFileFor(files, 'UMEC-701')).toBeNull();
  });
  it('never borrows another course’s file: an elective with no file of its own is not found', () => {
    const electives = [{ id: 'fm', name: 'MBAG-305(M-FM) Blueprint', modifiedTime: '2026-10-01T00:00:00Z' }];
    expect(blueprintFileFor(electives, 'MBAG-305(M-TM)')).toBeNull();
    expect(blueprintFileFor(electives, 'MBAG-305(M-FM)')?.id).toBe('fm');
  });
});

describe('statusFromValue', () => {
  it('is completed only for "Complete" exactly, as before', () => {
    expect(statusFromValue('Complete')).toBe('completed');
    expect(statusFromValue('  Complete ')).toBe('completed');
    expect(statusFromValue('complete')).toBe('not_completed');
    expect(statusFromValue('Incomplete')).toBe('not_completed');
    expect(statusFromValue('')).toBe('not_completed');
  });
});

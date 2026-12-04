/**
 * Who works in which exam session. The rule that matters most: a HoD is
 * answered from the current session whatever their browser asks for — only
 * administrators (and viewers) move between sessions.
 */
import { describe, expect, it } from 'vitest';
import type { ExamSession } from '@shared/types';
import type { Env } from '../env';
import {
  currentSession,
  liveSessions,
  resolveSession,
  sessionEnv,
  sessionSlug,
  visibleSessions,
} from './resolve';

function session(id: string, createdAt: string, over: Partial<ExamSession> = {}): ExamSession {
  return {
    id,
    name: id,
    examPeriod: '',
    spreadsheetId: `sheet-${id}`,
    driveRootFolderId: `root-${id}`,
    finalCopyFolderId: '',
    blueprintFolderId: '',
    qpsbColumn: 'QPSB',
    archived: false,
    createdAt,
    createdBy: 'coe@sssihl.edu.in',
    updatedAt: null,
    updatedBy: null,
    ...over,
  };
}

const nov = session('nov-2026-ese', '2026-09-01T00:00:00Z', { qpsbColumn: 'QPSB_OLD' });
const dec = session('dec-2026-supp', '2026-12-04T00:00:00Z');
const all = [nov, dec];

describe('resolveSession', () => {
  it('gives a HoD the current session, ignoring what they ask for', () => {
    expect(resolveSession('hod', all, 'dec-2026-supp', 'nov-2026-ese')?.id).toBe('dec-2026-supp');
  });

  it('gives an admin or viewer the session they ask for', () => {
    expect(resolveSession('admin', all, 'dec-2026-supp', 'nov-2026-ese')?.id).toBe('nov-2026-ese');
    expect(resolveSession('viewer', all, 'dec-2026-supp', 'nov-2026-ese')?.id).toBe('nov-2026-ese');
  });

  it('falls back to the current session for an unknown or missing request', () => {
    expect(resolveSession('admin', all, 'nov-2026-ese', 'no-such')?.id).toBe('nov-2026-ese');
    expect(resolveSession('admin', all, 'nov-2026-ese', null)?.id).toBe('nov-2026-ese');
  });

  it('is null only when there are no sessions at all', () => {
    expect(resolveSession('admin', [], null, null)).toBeNull();
  });
});

describe('currentSession', () => {
  it('without a valid current id, takes the newest session that is not archived', () => {
    const archivedDec = { ...dec, archived: true };
    expect(currentSession([nov, archivedDec], null)?.id).toBe('nov-2026-ese');
    expect(currentSession(all, 'gone')?.id).toBe('dec-2026-supp');
  });
});

describe('visibleSessions and liveSessions', () => {
  it('shows a HoD only the current session; admins all of them, newest first', () => {
    expect(visibleSessions('hod', all, 'dec-2026-supp').map((s) => s.id)).toEqual(['dec-2026-supp']);
    expect(visibleSessions('admin', all, 'dec-2026-supp').map((s) => s.id)).toEqual([
      'dec-2026-supp',
      'nov-2026-ese',
    ]);
  });

  it('runs the scheduled jobs for every session that is not archived', () => {
    expect(liveSessions(all).map((s) => s.id)).toEqual(['dec-2026-supp', 'nov-2026-ese']);
    expect(liveSessions([nov, { ...dec, archived: true }]).map((s) => s.id)).toEqual(['nov-2026-ese']);
  });
});

describe('sessionEnv', () => {
  it('replaces exactly the per-session settings and keeps the rest', () => {
    const base = { SPREADSHEET_ID: 'old', ADMIN_EMAILS: 'a@x', EXAM_PERIOD: 'November 2026' } as Env['Bindings'];
    const env = sessionEnv(base, { ...dec, examPeriod: 'December 2026', finalCopyFolderId: 'copy-dec' });
    expect(env).toMatchObject({
      QPSB_SESSION_ID: 'dec-2026-supp',
      QPSB_COLUMN: 'QPSB',
      SPREADSHEET_ID: 'sheet-dec-2026-supp',
      DRIVE_ROOT_FOLDER_ID: 'root-dec-2026-supp',
      FINAL_COPY_FOLDER_ID: 'copy-dec',
      EXAM_PERIOD: 'December 2026',
      ADMIN_EMAILS: 'a@x',
    });
    expect(base.SPREADSHEET_ID).toBe('old');
  });
});

describe('sessionSlug', () => {
  it('makes a readable id, unique among the existing ones', () => {
    expect(sessionSlug('December 2026 Supplementary', [])).toBe('december-2026-supplementary');
    expect(sessionSlug('December 2026 Supplementary', ['december-2026-supplementary'])).toBe(
      'december-2026-supplementary-2',
    );
    expect(sessionSlug('  !!  ', [])).toBe('session');
  });
});

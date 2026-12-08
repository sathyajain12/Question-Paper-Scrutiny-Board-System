/**
 * Pure rules for exam sessions — which one a request is answered from, and
 * the per-session view of the Worker's settings. No bindings, so the tests
 * can pin down exactly who sees what.
 */
import type { ExamSession, Role } from '@shared/types';
import type { Env } from '../env';

/** Header the client sends with the session an admin has picked. */
export const SESSION_HEADER = 'X-QPSB-Session';
/** The same choice on a link the browser follows itself (the ZIP download). */
export const SESSION_QUERY = 'session';

/**
 * The session the portal ran as before sessions existed. Its board progress,
 * overrides and reminders are filed under this id by the one-time migration
 * in BoardStore, with the settings wrangler.jsonc held at the time.
 *
 * Its QPSB column is QPSB_OLD: after the cycle the office moved Sheet1's
 * board names there and set QPSB to "COE_Files" for every row.
 */
export const LEGACY_SESSION: Omit<ExamSession, 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'> = {
  id: 'nov-2026-ese',
  name: 'November 2026 ESE',
  examPeriod: 'November 2026',
  spreadsheetId: '1cltPxgIcL0QGSvr5Ogk-8kZ3NaVBmzf_LxW-S3hWNoQ',
  driveRootFolderId: '1BrgZzi7ymVfFrDCCp_qO-7Rc-9Izz26q',
  finalCopyFolderId: '1p6y2aztUmbuWb643DeFHOKIPiC4_xSuT',
  blueprintFolderId: '1_NDDpbsjearfZaJXnCkNWH3cfI0MvMZH',
  qpsbColumn: 'QPSB_OLD',
  supplementary: false,
  archived: false,
};

/** Newest first — the order the picker and the Sessions page show. */
export function newestFirst(sessions: ExamSession[]): ExamSession[] {
  return [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * The session HoDs see: the one marked current, or — if that is missing —
 * the newest session that is not archived, then the newest of all.
 */
export function currentSession(sessions: ExamSession[], currentId: string | null): ExamSession | null {
  const ordered = newestFirst(sessions);
  return (
    ordered.find((s) => s.id === currentId) ??
    ordered.find((s) => !s.archived) ??
    ordered[0] ??
    null
  );
}

/**
 * The session a request is answered from. HoDs always get the current
 * session, whatever they send. Admins and viewers get the one they asked for
 * when it exists, and the current one otherwise.
 */
export function resolveSession(
  role: Role,
  sessions: ExamSession[],
  currentId: string | null,
  requested: string | null | undefined,
): ExamSession | null {
  const current = currentSession(sessions, currentId);
  if (role === 'hod') return current;
  const asked = requested ? sessions.find((s) => s.id === requested) : undefined;
  return asked ?? current;
}

/** What a role may see of the list: HoDs only the current session. */
export function visibleSessions(role: Role, sessions: ExamSession[], currentId: string | null): ExamSession[] {
  if (role !== 'hod') return newestFirst(sessions);
  const current = currentSession(sessions, currentId);
  return current ? [current] : [];
}

/** Sessions the scheduled jobs run for. */
export function liveSessions(sessions: ExamSession[]): ExamSession[] {
  return newestFirst(sessions).filter((s) => !s.archived);
}

/**
 * The Worker's settings as seen from inside one session. Everything that
 * differs between sessions — workbook, folders, the period in email subjects —
 * comes from the session; everything else is the Worker's own.
 */
export function sessionEnv(env: Env['Bindings'], session: ExamSession): Env['Bindings'] {
  return {
    ...env,
    QPSB_SESSION_ID: session.id,
    QPSB_COLUMN: session.qpsbColumn,
    SPREADSHEET_ID: session.spreadsheetId,
    DRIVE_ROOT_FOLDER_ID: session.driveRootFolderId,
    FINAL_COPY_FOLDER_ID: session.finalCopyFolderId,
    BLUEPRINT_FOLDER_ID: session.blueprintFolderId,
    EXAM_PERIOD: session.examPeriod,
  };
}

/** "December 2026 Supplementary" → "december-2026-supplementary", unique among `taken`. */
export function sessionSlug(name: string, taken: string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'session';
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
}

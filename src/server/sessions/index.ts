/**
 * Exam sessions, bound to the Worker: where they are stored, and the
 * middleware that answers every API request from one of them.
 *
 * The approach is deliberately narrow. Everything that differs between
 * sessions reaches the rest of the server through `c.env` (sessionEnv), so
 * the routes, repositories, notifications and folder-access code read
 * SPREADSHEET_ID or EXAM_PERIOD exactly as they did when there was only one
 * session — they simply get the right session's values.
 */
import { createMiddleware } from 'hono/factory';
import type { Env } from '../env';
import { BOARD_STORE_ID, type SessionsSnapshot } from '../durable-objects/board-store';
import { SESSION_HEADER, SESSION_QUERY, resolveSession, sessionEnv } from './resolve';

export function sessionStore(env: Env['Bindings']) {
  return env.BOARD_STORE.get(env.BOARD_STORE.idFromName(BOARD_STORE_ID));
}

export async function loadSessions(env: Env['Bindings']): Promise<SessionsSnapshot> {
  return sessionStore(env).sessionsSnapshot();
}

/** The Worker's settings inside one named session, or null if there is no such session. */
export async function envForSession(
  env: Env['Bindings'],
  sessionId: string,
): Promise<Env['Bindings'] | null> {
  const session = await sessionStore(env).session(sessionId);
  return session ? sessionEnv(env, session) : null;
}

/**
 * Answers the request from one exam session. Runs after requireSession, so the
 * role is known: HoDs always get the current session; admins and viewers get
 * the one their client asked for (header, or `?session=` on a link the
 * browser follows itself), falling back to the current one.
 */
export const withExamSession = createMiddleware<Env>(async (c, next) => {
  const user = c.get('user');
  const requested = c.req.header(SESSION_HEADER) ?? c.req.query(SESSION_QUERY) ?? null;
  const { sessions, currentId } = await loadSessions(c.env);
  const session = resolveSession(user.role, sessions, currentId, requested);
  if (session) {
    c.env = sessionEnv(c.env, session);
    c.set('examSession', session);
  }
  await next();
});

/**
 * Cloudflare Worker entry point.
 *
 * One Worker serves both the static SPA (via the ASSETS binding) and /api/*,
 * so the client is same-origin: no CORS, and the session cookie just works.
 */
import { Hono } from 'hono';
import type { Env } from './env';
import { errorHandler } from './middleware/error';
import { requireSession } from './middleware/auth';
import { getRepo, usingFixtures } from './repositories';
import { runDeadlineReminders } from './notifications/board-notifications';
import { runFolderAccessSchedule } from './folder-access/schedule';
import { runDueFinalCopies } from './folder-access/final-copy';

import authRoutes from './routes/auth';
import meRoutes from './routes/me';
import boardRoutes from './routes/boards';
import catalogRoutes from './routes/catalog';
import facultyRoutes from './routes/faculty';
import checkRoutes from './routes/checks';
import downloadRoutes from './routes/downloads';
import supportRoutes from './routes/support';
import emailPreviewRoutes from './routes/email-preview';
import demoAuthRoutes from './routes/demo-auth';
import boardFolderRoutes from './routes/board-folders';
import accessRoutes from './routes/access';
import mailRoutes from './routes/mail';
import outboxRoutes from './routes/outbox';
import blueprintRoutes from './routes/blueprints';
import sessionRoutes from './routes/sessions';
import { loadSessions, withExamSession } from './sessions';
import { liveSessions, sessionEnv } from './sessions/resolve';

const app = new Hono<Env>();

app.onError(errorHandler);

/**
 * No API response is cacheable.
 *
 * Every one of them is scoped to whoever is signed in, so a stored copy is
 * either stale or someone else's. This bit us on the sign-in redirect: the
 * browser reused a cached response and showed a signed-out page at a URL
 * whose whole job was to set the session cookie.
 */
app.use('/api/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store, must-revalidate');
});

// Public — the OAuth dance itself cannot require a session.
app.route('/api/auth', authRoutes);

/**
 * Email preview, development only. Mounted ahead of `requireSession` because
 * it renders fixed sample data and touches nothing — and gated on the fixtures
 * data source so it cannot exist on a live deployment, where the templates
 * would leak the office's addresses to anyone who guessed the URL.
 */
app.use('/api/dev/*', async (c, next) => {
  if (!usingFixtures(c.env)) return c.json({ error: 'Not found' }, 404);
  await next();
});
app.route('/api/dev/emails', emailPreviewRoutes);

/**
 * Temporary demo sign-in — fixtures only, and key-gated on top of that.
 * See routes/demo-auth.ts; delete both once Google sign-in is configured.
 */
app.use('/api/auth/demo/*', async (c, next) => {
  if (!usingFixtures(c.env)) return c.json({ error: 'Not found' }, 404);
  await next();
});
app.route('/api/auth/demo', demoAuthRoutes);

// Everything else requires a valid session cookie.
app.use('/api/*', requireSession);
// …and is answered from one exam session (server/sessions).
app.use('/api/*', withExamSession);

app.route('/api/sessions', sessionRoutes);

app.route('/api/me', meRoutes);
app.route('/api/boards', boardRoutes);
app.route('/api/catalog', catalogRoutes);
app.route('/api/faculty', facultyRoutes);
app.route('/api/checks', checkRoutes);
app.route('/api/downloads', downloadRoutes);
app.route('/api/support', supportRoutes);
app.route('/api/access', accessRoutes);
app.route('/api/mail', mailRoutes);
app.route('/api/outbox', outboxRoutes);
app.route('/api/blueprints', blueprintRoutes);
app.route('/api/board-folders', boardFolderRoutes);

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// Anything not /api/* is the SPA or a static asset (logo.png, favicon, JS, CSS).
// `not_found_handling: single-page-application` in wrangler.jsonc handles
// client-side routes such as /admin by falling back to index.html.
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));

/** 9:00 AM in India — 03:30 UTC. */
function isNineAmIst(when: Date): boolean {
  return when.getUTCHours() === 3 && when.getUTCMinutes() === 30;
}

/**
 * The Worker: HTTP through Hono, plus the cron in wrangler.jsonc, every 10
 * minutes: the automatic folder access (folder-access/schedule.ts, off unless
 * FOLDER_ACCESS_SCHEDULE is "true"), and at 9:00 AM IST the daily deadline
 * check, which sends nothing unless REMINDERS_ENABLED is "true"
 * (notifications/board-notifications.ts, runDeadlineReminders).
 */
export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env['Bindings'], ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        const when = new Date(event.scheduledTime);
        // Every session that is not archived: November can be wrapped up while
        // December runs. Each session runs on its own, so one failing does not
        // stop the next.
        let sessions;
        try {
          sessions = liveSessions((await loadSessions(env)).sessions);
        } catch (error) {
          console.error('[Sessions] Not read; scheduled run skipped', error);
          return;
        }
        for (const session of sessions) {
          const senv = sessionEnv(env, session);
          const tag = `[${session.id}]`;
          let repo;
          try {
            repo = await getRepo(senv);
          } catch (error) {
            console.error(`${tag} Repository unavailable`, error);
            continue;
          }
          try {
            await runFolderAccessSchedule(senv, repo, when);
          } catch (error) {
            console.error(`${tag} [FolderAccess] Run failed`, error);
          }
          // Final-submission copies asked for but not finished (a cut-short run).
          try {
            const office = { email: 'system@final-copy', name: 'Final copy', role: 'admin' as const, departments: [] };
            await runDueFinalCopies(senv, repo, await repo.listBoards(office));
          } catch (error) {
            console.error(`${tag} [FinalCopy] Run failed`, error);
          }
          if (!isNineAmIst(when)) continue;
          try {
            await runDeadlineReminders(senv, repo);
          } catch (error) {
            console.error(`${tag} [Reminders] Daily check failed`, error);
          }
        }
      })(),
    );
  },
} satisfies ExportedHandler<Env['Bindings']>;

export { BoardLock } from './durable-objects/board-lock';
export { SupportChat } from './durable-objects/support-chat';
export { AccessList } from './durable-objects/access-list';
export { BoardStore } from './durable-objects/board-store';
export { FinalCopyJob } from './durable-objects/final-copy-job';
export { BoardFolderJob } from './durable-objects/board-folder-job';

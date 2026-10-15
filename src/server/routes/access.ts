/**
 * Users & Access — the admin-only screen that decides who may sign in.
 *
 * Replaces the `Access` sheet tab. Every write returns the whole list, like
 * the faculty-override routes, so the page never has to reconcile a partial
 * response with what it already shows.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import { getRepo } from '../repositories';
import { removeAccessSchema, saveAccessSchema } from '@shared/schemas/access';
import {
  accessHistory,
  findAccess,
  isBuiltInAdmin,
  listAccess,
  removeAccess,
  saveAccess,
} from '../access';

const access = new Hono<Env>();

access.use('*', requireRole('admin'));

/**
 * Department suggestions for the picker: whatever the board data knows, plus
 * anything already granted. Suggestions only — until boards are read from
 * the workbook there is no authoritative list to hold a grant against.
 */
async function departmentSuggestions(c: Context<Env>, granted: string[]): Promise<string[]> {
  let known: string[] = [];
  try {
    known = await (await getRepo(c.env)).listDepartments();
  } catch {
    // Not implemented against Sheets yet; the granted list still helps.
  }
  return [...new Set([...known, ...granted])].sort((a, b) => a.localeCompare(b));
}

async function snapshot(c: Context<Env>) {
  const users = await listAccess(c.env);
  return {
    users,
    departments: await departmentSuggestions(
      c,
      users.flatMap((u) => u.departments),
    ),
    domain: c.env.GOOGLE_WORKSPACE_DOMAIN,
  };
}

access.get('/', async (c) => c.json(await snapshot(c)));

access.post('/', zValidator('json', saveAccessSchema), async (c) => {
  const input = c.req.valid('json');
  const actor = c.get('user');
  const domain = c.env.GOOGLE_WORKSPACE_DOMAIN?.toLowerCase();

  // Sign-in is pinned to the institute domain, so any other address could
  // be saved but never used — say so now rather than at their first login.
  if (domain && !input.email.endsWith(`@${domain}`)) {
    return c.json({ error: `Only @${domain} addresses can sign in.` }, 400);
  }

  if (isBuiltInAdmin(c.env, input.email)) {
    return c.json(
      { error: `${input.email} is a configured administrator and can’t be changed here.` },
      409,
    );
  }

  // Demoting yourself is the one edit that locks you out of undoing it.
  if (input.email === actor.email.toLowerCase() && input.role !== 'admin') {
    return c.json({ error: 'You can’t remove your own administrator access.' }, 409);
  }

  await saveAccess(c.env, input, actor.email);
  return c.json(await snapshot(c));
});

access.delete('/', zValidator('query', removeAccessSchema), async (c) => {
  const { email } = c.req.valid('query');
  const actor = c.get('user');

  if (isBuiltInAdmin(c.env, email)) {
    return c.json(
      { error: `${email} is a configured administrator and can’t be removed here.` },
      409,
    );
  }
  if (email === actor.email.toLowerCase()) {
    return c.json({ error: 'You can’t remove your own access.' }, 409);
  }

  if (!(await removeAccess(c.env, email, actor.email))) {
    // A fixture account on a demo deployment lives in code, not in the list.
    const stillHere = await findAccess(c.env, email);
    return c.json(
      {
        error: stillHere
          ? `${email} is a sample account on this demo deployment and can’t be removed.`
          : `${email} is not on the access list.`,
      },
      404,
    );
  }

  return c.json(await snapshot(c));
});

access.get('/history', async (c) => c.json({ history: await accessHistory(c.env) }));

export default access;

/**
 * The access list, as the rest of the Worker sees it.
 *
 * Three sources, in order of authority:
 *   1. ADMIN_EMAILS — configured admins, always admins, never editable here;
 *   2. the AccessList Durable Object — what the Users & Access page manages;
 *   3. on a fixtures deployment only, the fixture accounts — so the demo
 *      HoDs, whose departments match the sample boards, keep working.
 *
 * Lookups are cached per isolate for a short time, because requireSession
 * re-checks the list on every request. A write clears this isolate's cache
 * at once; other isolates catch up within ACCESS_CACHE_MS.
 */
import type { AccessEntry, AccessLogRow } from '@shared/types';
import type { SaveAccess } from '@shared/schemas/access';
import type { Env } from '../env';
import { ACCESS_LIST_ID } from '../durable-objects/access-list';
import { getRepo, usingFixtures } from '../repositories';
import { builtInEntry, fromStored, mergeAccessList, parseAdminEmails } from './resolve';

type Bindings = Env['Bindings'];

export const ACCESS_CACHE_MS = 30_000;

const cache = new Map<string, { entry: AccessEntry | null; expires: number }>();

function stub(env: Bindings) {
  return env.ACCESS_LIST.get(env.ACCESS_LIST.idFromName(ACCESS_LIST_ID));
}

export function adminEmails(env: Bindings): string[] {
  return parseAdminEmails(env.ADMIN_EMAILS);
}

export function isBuiltInAdmin(env: Bindings, email: string): boolean {
  return adminEmails(env).includes(email.trim().toLowerCase());
}

/** The grant for one person, or null when they may not sign in. */
export async function findAccess(env: Bindings, rawEmail: string): Promise<AccessEntry | null> {
  const email = rawEmail.trim().toLowerCase();
  if (isBuiltInAdmin(env, email)) return builtInEntry(email);

  const hit = cache.get(email);
  if (hit && hit.expires > Date.now()) return hit.entry;

  let entry: AccessEntry | null = null;
  const stored = await stub(env).get(email);
  if (stored) {
    entry = fromStored(stored);
  } else if (usingFixtures(env)) {
    const fixture = await (await getRepo(env)).findUserAccess(email);
    if (fixture) {
      entry = {
        ...fixture,
        builtIn: false,
        addedBy: null,
        addedAt: null,
        updatedBy: null,
        updatedAt: null,
      };
    }
  }

  cache.set(email, { entry, expires: Date.now() + ACCESS_CACHE_MS });
  return entry;
}

export async function listAccess(env: Bindings): Promise<AccessEntry[]> {
  return mergeAccessList(adminEmails(env), await stub(env).list());
}

export async function saveAccess(
  env: Bindings,
  input: SaveAccess,
  actorEmail: string,
): Promise<void> {
  await stub(env).save(input, actorEmail);
  cache.delete(input.email);
}

export async function removeAccess(
  env: Bindings,
  email: string,
  actorEmail: string,
): Promise<boolean> {
  const removed = await stub(env).remove(email, actorEmail);
  cache.delete(email);
  return removed;
}

export async function accessHistory(env: Bindings): Promise<AccessLogRow[]> {
  return stub(env).history();
}

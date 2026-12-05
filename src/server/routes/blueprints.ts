/**
 * Blueprint Management — the Apps Script "Blueprints of ESE" page, inside the
 * portal. Reads Sheet1 of the course workbook fresh on every request (the
 * office edits it constantly) and writes only the two blueprint columns.
 *
 *   GET  /api/blueprints/qpsbs        boards this user may open
 *   GET  /api/blueprints?qpsb=…       that board's rows, grouped
 *   POST /api/blueprints              { qpsb, rowNumber, field, value }
 *
 * HoDs see and change only their own boards; admins see all. Grouping and the
 * allowed values are exactly the original's (server/blueprints/groups.ts).
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { Env } from '../env';
import { requireRole } from '../middleware/auth';
import { getAccessToken } from '../google/sa-token';
import { batchGet, updateRange } from '../google/sheets-client';
import { getRepo } from '../repositories';
import {
  blueprintGroups,
  columnLetter,
  headerIndex,
  isAllowedValue,
  missingColumns,
  qpsbList,
} from '../blueprints/groups';

const SHEET = 'Sheet1';

const blueprints = new Hono<Env>();
blueprints.use('*', requireRole('admin', 'hod'));
// A session given no Blueprint folder has no blueprints (a supplementary exam,
// for one): the page is hidden there, and its API answers the same way.
blueprints.use('*', async (c, next) => {
  if (!(c.env.BLUEPRINT_FOLDER_ID ?? '').trim()) {
    return c.json({ error: 'This exam session has no blueprints.' }, 404);
  }
  await next();
});

export async function token(env: Env['Bindings']): Promise<string> {
  return getAccessToken(env.CACHE, {
    clientEmail: env.GOOGLE_SA_EMAIL,
    privateKey: env.GOOGLE_SA_PRIVATE_KEY,
  });
}

/** Sheet1's display values, with the required columns checked. */
export async function readSheet(env: Env['Bindings'], accessToken: string) {
  const values = (await batchGet(env.SPREADSHEET_ID, accessToken, [SHEET]))[SHEET] ?? [];
  const col = headerIndex(values[0] ?? []);
  const missing = missingColumns(col);
  if (missing.length) throw new Error(`Sheet1 is missing column(s): ${missing.join(', ')}`);
  return { values, col };
}

/**
 * The hyperlinks behind the ESE Marks Url cells, by sheet row number — the
 * values call returns only their text. Covers a link on the whole cell and a
 * link on part of the text, as the original's rich-text reading did.
 */
async function readLinks(
  env: Env['Bindings'],
  accessToken: string,
  urlColumn: number,
): Promise<Map<number, string>> {
  const letter = columnLetter(urlColumn);
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.SPREADSHEET_ID)}`);
  url.searchParams.set('ranges', `${SHEET}!${letter}2:${letter}`);
  url.searchParams.set(
    'fields',
    'sheets(data(startRow,rowData(values(hyperlink,textFormatRuns(format(link(uri)))))))',
  );
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  const links = new Map<number, string>();
  if (!res.ok) return links; // The table still shows; only the links are missing.

  const body = (await res.json()) as {
    sheets?: {
      data?: {
        startRow?: number;
        rowData?: {
          values?: { hyperlink?: string; textFormatRuns?: { format?: { link?: { uri?: string } } }[] }[];
        }[];
      }[];
    }[];
  };
  const data = body.sheets?.[0]?.data?.[0];
  const start = data?.startRow ?? 1; // 0-based → row 2
  (data?.rowData ?? []).forEach((row, i) => {
    const cell = row.values?.[0];
    const link = cell?.hyperlink ?? cell?.textFormatRuns?.find((r) => r.format?.link?.uri)?.format?.link?.uri;
    if (link) links.set(start + i + 1, link);
  });
  return links;
}

/** Whether this user may open this board. */
function mayOpen(c: Context<Env>, qpsb: string): boolean {
  const user = c.get('user');
  return user.role === 'admin' || user.departments.includes(qpsb);
}

blueprints.get('/qpsbs', async (c) => {
  const { values } = await readSheet(c.env, await token(c.env));
  const all = qpsbList(values);
  return c.json({ qpsbs: all.filter((q) => mayOpen(c, q)) });
});

blueprints.get('/', zValidator('query', z.object({ qpsb: z.string().trim().min(1) })), async (c) => {
  const { qpsb } = c.req.valid('query');
  if (!mayOpen(c, qpsb)) return c.json({ error: 'Board not found' }, 404);

  const accessToken = await token(c.env);
  const { values, col } = await readSheet(c.env, accessToken);
  const links = await readLinks(c.env, accessToken, col['ESE Marks Url']!);
  return c.json({ qpsb, rows: blueprintGroups(values, links, qpsb) });
});

blueprints.post(
  '/',
  zValidator(
    'json',
    z.object({
      qpsb: z.string().trim().min(1),
      rowNumber: z.number().int().min(2),
      field: z.enum(['edited', 'certified']),
      value: z.enum(['Yes', 'No']),
    }),
  ),
  async (c) => {
    const { qpsb, rowNumber, field, value } = c.req.valid('json');
    if (!mayOpen(c, qpsb)) return c.json({ error: 'Board not found' }, 404);
    if (!isAllowedValue(field, value)) return c.json({ error: 'Certified can only be set to Yes.' }, 400);

    const accessToken = await token(c.env);
    const { values, col } = await readSheet(c.env, accessToken);

    // The row must still belong to this board — the sheet may have changed
    // since the page loaded, and a stale row number must not write elsewhere.
    const row = values[rowNumber - 1];
    if (!row || String(row[col['QPSB']!] ?? '').trim() !== qpsb) {
      return c.json({ error: 'The sheet has changed since this page loaded. Reload and try again.' }, 409);
    }

    const target = col[field === 'edited' ? 'Blueprint Edited' : 'Blueprint Certified']!;
    await updateRange(c.env.SPREADSHEET_ID, accessToken, `${SHEET}!${columnLetter(target)}${rowNumber}`, [[value]]);

    const repo = await getRepo(c.env);
    await repo.appendAuditLog({
      timestamp: new Date().toISOString(),
      actorEmail: c.get('user').email,
      action: `blueprint_${field}`,
      boardId: '',
      beforeJson: JSON.stringify({ qpsb, rowNumber, value: String(row[target] ?? '') }),
      afterJson: JSON.stringify({ qpsb, rowNumber, value }),
    });

    return c.json({ value });
  },
);

export default blueprints;

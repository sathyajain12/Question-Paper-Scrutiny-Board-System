/**
 * Runs a session's "Create board folders" (folder-access/board-folders.ts)
 * in batches. A Worker may make only 50 outside calls per run, and a whole
 * session needs several hundred, so each batch runs as its own alarm — a
 * fresh run with a fresh allowance — saves its place and sets the next alarm.
 *
 * One instance per exam session (idFromName(sessionId)). The last run's
 * outcome stays here for the Exam Sessions page until the next run replaces it.
 * When every board is done, the folders are recorded in the workbook's
 * QPSB_Folder tab (withBoardFolderRows) — filling blanks only.
 */
import { DurableObject } from 'cloudflare:workers';
import type { BoardFolderRun } from '@shared/types';
import type { Env } from '../env';
import { envForSession } from '../sessions';
import { officeDriveToken } from '../notifications/gmail';
import { officeDrive } from '../folder-access/final-copy';
import { officeDocs } from '../folder-access/board-forms';
import {
  boardResults,
  buildStep,
  newBuildState,
  type BuildBoard,
  type BuildState,
} from '../folder-access/board-folders';
import { getAccessToken } from '../google/sa-token';
import { readRange, updateRange } from '../google/sheets-client';
import { QPSB_FOLDER_TAB, padToClear, withBoardFolderRows } from '../repositories/qpsb-folder-sheet';

export interface BoardFolderJobInput {
  sessionId: string;
  rootFolderId: string;
  templateFolderId: string;
  boards: BuildBoard[];
  /** Said before the run starts, e.g. that HoD_Mapping could not be read. */
  notes?: string[];
  startedBy: string;
}

interface Saved {
  input: BoardFolderJobInput;
  state: BuildState;
  status: BoardFolderRun['status'];
  startedAt: string;
  finishedAt: string | null;
  /** Last time a batch ran — a "running" job silent for long was cut short. */
  touchedAt: string;
  error: string | null;
  sheet: BoardFolderRun['sheet'];
}

/** A running job not heard from in this long may be started again. */
const STALE_MS = 10 * 60 * 1000;
/** Wait after Google asks the portal to slow down. */
const RETRY_DELAY_MS = 5000;

export class BoardFolderJob extends DurableObject<Env['Bindings']> {
  /** Starts a run; refuses while one is genuinely in progress. */
  async start(input: BoardFolderJobInput): Promise<{ started: boolean; run: BoardFolderRun | null }> {
    const current = await this.ctx.storage.get<Saved>('job');
    if (current?.status === 'running' && Date.now() - Date.parse(current.touchedAt) < STALE_MS) {
      return { started: false, run: view(current) };
    }
    const now = new Date().toISOString();
    const saved: Saved = {
      // The form details live in the state; kept once, not twice.
      input: { ...input, boards: input.boards.map(({ department, degreeShort }) => ({ department, degreeShort })) },
      state: { ...newBuildState(input.boards), notes: [...(input.notes ?? [])] },
      status: 'running',
      startedAt: now,
      finishedAt: null,
      touchedAt: now,
      error: null,
      sheet: null,
    };
    await this.ctx.storage.put('job', saved);
    await this.ctx.storage.setAlarm(Date.now());
    return { started: true, run: view(saved) };
  }

  async status(): Promise<BoardFolderRun | null> {
    const saved = await this.ctx.storage.get<Saved>('job');
    return saved ? view(saved) : null;
  }

  async alarm(): Promise<void> {
    const saved = await this.ctx.storage.get<Saved>('job');
    if (!saved || saved.status !== 'running') return;

    try {
      const { token } = await officeDriveToken(this.env);
      const { state, done, retry } = await buildStep({ ...officeDrive(token), ...officeDocs(token) }, saved.state, {
        rootFolderId: saved.input.rootFolderId,
        templateFolderId: saved.input.templateFolderId,
      });
      const next: Saved = { ...saved, state, touchedAt: new Date().toISOString() };

      if (!done) {
        await this.ctx.storage.put('job', next);
        await this.ctx.storage.setAlarm(Date.now() + (retry ? RETRY_DELAY_MS : 200));
        return;
      }

      next.sheet = await this.recordInSheet(next);
      next.status = 'done';
      next.finishedAt = new Date().toISOString();
      await this.ctx.storage.put('job', next);
    } catch (error) {
      console.error('[BoardFolders] Run stopped:', error);
      await this.ctx.storage.put('job', {
        ...saved,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        touchedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      } satisfies Saved);
    }
  }

  /** Writes the folders into QPSB_Folder. A failure is reported, never fatal: the folders exist either way. */
  private async recordInSheet(saved: Saved): Promise<NonNullable<BoardFolderRun['sheet']>> {
    try {
      const env = await envForSession(this.env, saved.input.sessionId);
      if (!env) throw new Error('The exam session no longer exists.');
      const degreeOf = new Map(saved.input.boards.map((b) => [b.department, b.degreeShort]));
      const folders = boardResults(saved.state)
        .filter((b) => b.folderId)
        .map((b) => ({
          department: b.department,
          degreeShort: degreeOf.get(b.department) ?? '',
          id: b.folderId!,
          name: b.folderName ?? b.department,
          createdTime: b.createdTime,
        }));

      const token = await getAccessToken(env.CACHE, {
        clientEmail: env.GOOGLE_SA_EMAIL,
        privateKey: env.GOOGLE_SA_PRIVATE_KEY,
      });
      const existing = await readRange(env.SPREADSHEET_ID, token, `${QPSB_FOLDER_TAB}!A2:Q`);
      const { rows, added, filled, differing } = withBoardFolderRows(existing, folders);
      if (added > 0 || filled > 0) {
        const toWrite = padToClear(rows, existing.length);
        await updateRange(env.SPREADSHEET_ID, token, `${QPSB_FOLDER_TAB}!A2:Q${toWrite.length + 1}`, toWrite, 'USER_ENTERED');
      }
      return { added, filled, differing, error: null };
    } catch (error) {
      console.error('[BoardFolders] QPSB_Folder not written:', error);
      return {
        added: 0,
        filled: 0,
        differing: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

function view(saved: Saved): BoardFolderRun {
  return {
    status: saved.status,
    startedAt: saved.startedAt,
    startedBy: saved.input.startedBy,
    finishedAt: saved.finishedAt,
    error: saved.error,
    boards: boardResults(saved.state),
    notes: saved.state.notes,
    sheet: saved.sheet,
  };
}

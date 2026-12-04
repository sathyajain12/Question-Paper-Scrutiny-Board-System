/**
 * Runs one board's final-submission copy in batches (folder-access/
 * final-copy.ts, copyStep). The Workers Free plan allows 50 outside requests
 * per run and a copy needs one per file, so a big folder cannot be copied in
 * one go: each batch here runs as its own alarm — a fresh run with a fresh
 * allowance — saves its place, and sets the next alarm straight away.
 *
 * One instance per board per session (idFromName(`<session>:<boardId>`)). Starting it again replaces
 * any job in progress, so "Copy again" always begins from scratch.
 */
import { DurableObject } from 'cloudflare:workers';
import type { FinalCopy, SessionUser } from '@shared/types';
import type { Env } from '../env';
import { getRepo } from '../repositories';
import { envForSession } from '../sessions';
import { LEGACY_SESSION } from '../sessions/resolve';
import { officeDriveToken } from '../notifications/gmail';
import { copyStep, newCopyState, officeDrive, type CopyState } from '../folder-access/final-copy';

const SYSTEM: SessionUser = { email: 'system@final-copy', name: 'Final copy', role: 'admin', departments: [] };

export interface FinalCopyJobInput {
  /** The exam session the board belongs to — the outcome is recorded there. */
  sessionId: string;
  boardId: string;
  boardName: string;
  boardFolderId: string;
  officeFolderId: string;
  /** The board's copy record as it stood when started (requestedAt etc.). */
  base: FinalCopy;
}

interface Saved extends FinalCopyJobInput {
  state: CopyState;
  batches: number;
}

export class FinalCopyJob extends DurableObject<Env['Bindings']> {
  /** Begins (or restarts) the copy; the first batch runs right away. */
  async start(input: FinalCopyJobInput): Promise<void> {
    const saved: Saved = { ...input, state: newCopyState(), batches: 0 };
    await this.ctx.storage.put('job', saved);
    await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm(): Promise<void> {
    const saved = await this.ctx.storage.get<Saved>('job');
    if (!saved) return;

    try {
      const { token } = await officeDriveToken(this.env);
      const { state, done } = await copyStep(officeDrive(token), saved.state, {
        boardFolderId: saved.boardFolderId,
        officeFolderId: saved.officeFolderId,
        boardName: saved.boardName,
      });

      if (!done) {
        await this.ctx.storage.put('job', { ...saved, state, batches: saved.batches + 1 });
        await this.ctx.storage.setAlarm(Date.now() + 200);
        return;
      }

      await this.record(saved, {
        ...saved.base,
        status: 'done',
        doneAt: new Date().toISOString(),
        folderId: state.boardCopyId,
        files: state.files,
        folders: state.folders,
        error: null,
      });
      await this.ctx.storage.delete('job');
    } catch (error) {
      console.error(`[FinalCopy] ${saved.boardName} failed:`, error);
      await this.record(saved, {
        ...saved.base,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
      await this.ctx.storage.delete('job');
    }
  }

  private async record(saved: Saved, finalCopy: FinalCopy): Promise<void> {
    // A job started before sessions existed carries none: it was November's.
    const sessionId = saved.sessionId ?? LEGACY_SESSION.id;
    const env = await envForSession(this.env, sessionId);
    if (!env) throw new Error(`Exam session ${sessionId} no longer exists.`);
    const repo = await getRepo(env);
    await repo.updateFolderAccess(saved.boardId, SYSTEM, 'finalCopy', { finalCopy });
  }
}

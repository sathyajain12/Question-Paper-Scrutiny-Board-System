/**
 * Exam Sessions → Board folders: creates the Drive folder of every scheduled
 * board (the HoD has chosen a date) in the session being worked in (server/folder-access/board-folders.ts), and shows
 * how the last run went. Replaces the office's Folder_generator Apps Script.
 */
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, FolderPlus, Wrench } from 'lucide-react';
import type { BoardFolderResult, BoardFolderRun, ExamSession } from '@shared/types';
import { BOARD_SUBFOLDERS, CHANGE_REQUIRED_DOC, POST_QPSB_FOLDERS } from '@shared/constants/folder-spec';
import { useBoardFolders, useStartBoardFolders } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState, LoadingState } from '../ui/states';

const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
}

export function BoardFolders({ session }: { session: ExamSession }) {
  const status = useBoardFolders();
  const start = useStartBoardFolders();
  const [confirming, setConfirming] = useState(false);

  const data = status.data;
  const run = data?.run ?? null;
  const running = run?.status === 'running';

  return (
    <section>
      <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Board folders — {session.name}</h3>
      <div className="mt-2 max-w-3xl rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-700">
        <p>
          Creates the folder of every <strong>scheduled</strong> board — one whose HoD has chosen a date — in this
          session’s{' '}
          <a href={folderUrl(session.driveRootFolderId)} target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline">
            board folders
          </a>
          , as the office account, with:
        </p>
        <ul className="mt-1 list-disc pl-5 text-slate-600">
          {BOARD_SUBFOLDERS.map((name) => (
            <li key={name}>
              {name}
              {name.includes('Final Submission') && ` — ${POST_QPSB_FOLDERS.map((f) => f.folderName).join(', ')}`}
              {name.includes('Guidelines') && data?.templateFolderSet && ' — the guideline files copied in'}
            </li>
          ))}
          {data?.templateFolderSet && (
            <li>
              Form 124 and Form 126 as Google Docs, filled in — programme, the board’s first date, chairperson,
              members, courses and exam period; the Blueprint steps copied as they are
            </li>
          )}
          <li>a blank “{CHANGE_REQUIRED_DOC}” document</li>
        </ul>
        <p className="mt-2 text-slate-600">
          Boards without a date are left until they are scheduled: run it again later to add theirs. Anything
          already there is kept — running it again only adds what is missing. A board with two Final
          Submission folders is put right: the empty one goes to the Drive trash. Nothing is shared and no email is
          sent.
        </p>

        {data && !data.templateFolderSet && (
          <p className="mt-3 flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            No template folder is set for this session, so only folders and the blank document would be made. Add it
            with Edit below.
          </p>
        )}

        {status.isPending && <LoadingState label="Checking the last run…" />}
        {status.error && <ErrorState error={status.error} />}
        {start.error && <ErrorState error={start.error} />}

        {data && (
          <p className="mt-3 font-semibold">
            {data.scheduledBoards} of {data.totalBoards} board{data.totalBoards === 1 ? '' : 's'} scheduled
            {data.scheduledBoards === 0 && ' — nothing to create yet'}
          </p>
        )}

        {data && !running && data.scheduledBoards > 0 && (
          <div className="mt-3">
            {confirming ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  Create the folders for the {data.scheduledBoards} scheduled board{data.scheduledBoards === 1 ? '' : 's'}?
                </span>
                <Button
                  loading={start.isPending}
                  onClick={() => start.mutate(undefined, { onSettled: () => setConfirming(false) })}
                >
                  Yes, create them
                </Button>
                <Button variant="secondary" onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button onClick={() => setConfirming(true)}>
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
                {run ? 'Create board folders again' : 'Create board folders'}
              </Button>
            )}
          </div>
        )}

        {run && <RunReport run={run} />}
      </div>
    </section>
  );
}

function RunReport({ run }: { run: BoardFolderRun }) {
  const total = run.boards.length;
  const finished = run.boards.filter((b) => b.finished).length;
  const created = run.boards.filter((b) => b.created).length;
  const added = run.boards.reduce((n, b) => n + b.added, 0);
  const repaired = run.boards.filter((b) => b.repaired.length > 0);
  const forms = run.boards.reduce((n, b) => n + (b.formsFilled ?? 0), 0);
  const warned = run.boards.filter((b) => (b.warnings ?? []).length > 0);
  const problems = run.boards.filter((b) => b.problem);

  return (
    <div className="mt-5 border-t border-slate-100 pt-4">
      <p className="text-xs text-slate-500">
        {run.status === 'running' ? 'Started' : 'Last run'} {when(run.startedAt)} by {run.startedBy}
        {run.finishedAt && run.status !== 'running' && ` · finished ${when(run.finishedAt)}`}
      </p>

      {run.status === 'running' && (
        <div className="mt-2">
          <p className="font-semibold">
            Working… {finished} of {total} scheduled boards done
          </p>
          <div className="mt-1 h-2 w-full max-w-md overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={finished}>
            <div className="h-full bg-brand-600 transition-all" style={{ width: `${total ? (finished / total) * 100 : 0}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500">You can leave this page — it carries on in the background.</p>
        </div>
      )}

      {run.status === 'failed' && (
        <p className="mt-2 flex items-start gap-2 rounded-md bg-red-50 px-3 py-2 text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Stopped: {run.error} — {finished} of {total} boards were done. Fix this and run it again; finished boards are
          skipped.
        </p>
      )}

      {run.status === 'done' && (
        <p className="mt-2 flex items-start gap-2 rounded-md bg-emerald-50 px-3 py-2 text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Done — {total - problems.length} of {total} scheduled boards ready. {created} board folder{created === 1 ? '' : 's'} created;{' '}
          {added} folder{added === 1 ? '' : 's'} and file{added === 1 ? '' : 's'} added inside; {forms} form
          {forms === 1 ? '' : 's'} filled in.
        </p>
      )}

      {run.notes.map((note) => (
        <p key={note} className="mt-2 text-amber-800">
          {note}
        </p>
      ))}

      {run.sheet && (
        <p className={`mt-2 text-xs ${run.sheet.error ? 'text-red-700' : 'text-slate-600'}`}>
          {run.sheet.error
            ? `The QPSB_Folder tab could not be updated: ${run.sheet.error}`
            : `QPSB_Folder tab: ${run.sheet.added} board${run.sheet.added === 1 ? '' : 's'} added, ${run.sheet.filled} filled in.`}
          {run.sheet.differing.length > 0 &&
            ` It already lists a different folder for ${run.sheet.differing.join(', ')} — left as it was; check which is right.`}
        </p>
      )}

      {problems.length > 0 && (
        <BoardList title="Need you" icon="problem" boards={problems} detail={(b) => b.problem!} />
      )}
      {warned.length > 0 && (
        <BoardList title="Worth a look" icon="problem" boards={warned} detail={(b) => b.warnings.join(' ')} />
      )}
      {repaired.length > 0 && (
        <BoardList title="Put right" icon="repaired" boards={repaired} detail={(b) => b.repaired.join('; ')} />
      )}
    </div>
  );
}

function BoardList({
  title,
  icon,
  boards,
  detail,
}: {
  title: string;
  icon: 'problem' | 'repaired';
  boards: BoardFolderResult[];
  detail: (b: BoardFolderResult) => string;
}) {
  return (
    <div className="mt-4">
      <h4 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {icon === 'problem' ? (
          <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
        ) : (
          <Wrench className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
        )}
        {title} ({boards.length})
      </h4>
      <ul className="mt-1 space-y-1">
        {boards.map((b) => (
          <li key={b.department} className="text-sm">
            {b.folderId ? (
              <a href={folderUrl(b.folderId)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline">
                {b.department}
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            ) : (
              <span className="font-semibold">{b.department}</span>
            )}
            <span className="text-slate-600"> — {detail(b)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

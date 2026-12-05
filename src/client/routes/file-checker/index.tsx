/**
 * Tab 2 — QPSB File Checker.
 *
 * The old portal made admins walk three cascading dropdowns (degree →
 * department → programme) to identify a board. Since the API is now
 * boardId-centric, one grouped select does the same job in a single choice,
 * and HoDs see only their own programmes because the list endpoint is
 * already role-scoped.
 *
 * HoDs get the post-QPSB check only; the server enforces that too.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ExternalLink } from 'lucide-react';
import type { CheckType } from '@shared/constants/folder-spec';
import type { BoardSummary } from '@shared/types';
import { CheckMatrix } from '@/components/check/CheckMatrix';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import {
  useBoard,
  useBoards,
  useCheck,
  useSession,
  useNotifyAdmin,
  useAcknowledgeChanges,
  useCloseBoard,
  useDeshareFolder,
  useSessionHasBlueprints,
  type DeshareOutcome,
} from '@/lib/hooks';

/** The portal's Blueprint Management page, opened on this board. */
const blueprintsFor = (department: string | undefined, verify = false) =>
  `/blueprints?${new URLSearchParams({ ...(department ? { qpsb: department } : {}), ...(verify ? { verify: '1' } : {}) })}`;

/** "Have you verified the Blueprint?" — asked before notifying the admin. */
function BlueprintQuestion({ onAnswer }: { onAnswer: (verified: boolean) => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="blueprint-question"
        className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl"
      >
        <h3 id="blueprint-question" className="text-base font-bold text-slate-800">
          Have you verified the Blueprint?
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          Please confirm before the admin is notified that the work is done.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onAnswer(false)}
            className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
          >
            No
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => onAnswer(true)}
            className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600"
          >
            Yes
          </button>
        </div>
      </div>
    </div>
  );
}

export default function FileCheckerPage() {
  const { data: user } = useSession();
  const { data: boardData, isPending: boardsPending } = useBoards();

  const isAdmin = user?.role === 'admin';
  const [boardId, setBoardId] = useState<string>('');
  const [type, setType] = useState<CheckType>(isAdmin ? 'pre' : 'post');
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [workNotified, setWorkNotified] = useState(false);
  const [changesNotified, setChangesNotified] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);

  const { data: result, isFetching, error } = useCheck(boardId || null, type);
  // Detail carries version plus the HoD's "changes requested" flag and the
  // admin's "closed" flag — cheap enough to fetch for either role.
  const { data: boardDetail } = useBoard(boardId || null);
  const board = boardDetail?.board;

  const notifyWorkDone = useNotifyAdmin(boardId);
  const acknowledgeChanges = useAcknowledgeChanges(boardId);
  const closeBoard = useCloseBoard(boardId);
  const deshare = useDeshareFolder(boardId);
  // Whichever ran last — the close itself, or a retry.
  const deshareOutcome = deshare.data?.deshare ?? closeBoard.data?.deshare;

  const handleBoardIdChange = (id: string) => {
    setBoardId(id);
    setWorkNotified(false);
    setChangesNotified(false);
    setConfirmingClose(false);
    notifyWorkDone.reset();
    acknowledgeChanges.reset();
    closeBoard.reset();
    deshare.reset();
  };

  const handleNotifyWorkDone = () => {
    notifyWorkDone.mutate(undefined, {
      onSuccess: () => setWorkNotified(true),
    });
  };

  // "Work Done — Notify Admin" first asks whether the blueprint was verified.
  // Yes notifies the admin; No sends the HoD to Blueprint Management.
  const [askBlueprint, setAskBlueprint] = useState(false);
  const navigate = useNavigate();
  const [verifyBlueprintHint, setVerifyBlueprintHint] = useState(false);
  // No blueprints in this session (a supplementary exam): no question to ask.
  const hasBlueprints = useSessionHasBlueprints() !== false;

  const answerBlueprint = (verified: boolean) => {
    setAskBlueprint(false);
    if (verified) {
      setVerifyBlueprintHint(false);
      handleNotifyWorkDone();
    } else {
      // Straight to Blueprint Management on this board, with a note saying why.
      navigate(blueprintsFor(board?.department, true));
    }
  };

  const handleNotifyChangesFixed = () => {
    if (!board) return;
    acknowledgeChanges.mutate(
      { version: board.version },
      { onSuccess: () => setChangesNotified(true) },
    );
  };

  const handleCloseBoard = () => {
    if (!board) return;
    closeBoard.mutate(
      { version: board.version },
      { onSuccess: () => setConfirmingClose(false) },
    );
  };

  // Boards are listed by their QPSB name (e.g. DUG-QPSB-ECON), as the old
  // portal's checker did — a board's programme list can run to several
  // programmes, but its QPSB name is short and unique. Grouped by degree so
  // a long list stays scannable.
  const grouped = Object.entries(
    [...(boardData?.boards ?? [])]
      .sort((a, b) => a.department.localeCompare(b.department))
      .reduce<Record<string, BoardSummary[]>>((acc, b) => {
        (acc[b.degree] ??= []).push(b);
        return acc;
      }, {}),
  );

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">QPSB File Checker</h2>
      <p className="mt-1 text-sm text-slate-500">
        Verify that every course folder holds the files the Board expects.
      </p>

      <div className="mt-5 flex flex-wrap items-end gap-4 rounded-lg bg-slate-50 p-4">
        <label className="text-xs font-semibold text-slate-600">
          Board
          <select
            value={boardId}
            onChange={(e) => handleBoardIdChange(e.target.value)}
            disabled={boardsPending}
            className="mt-1 block w-72 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
          >
            <option value="">— Select a board —</option>
            {grouped.map(([degree, boards]) => (
              <optgroup key={degree} label={degree}>
                {boards.map((b) => (
                  <option key={b.boardId} value={b.boardId} title={b.programme}>
                    {b.department}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        {isAdmin && (
          <fieldset>
            <legend className="text-xs font-semibold text-slate-600">
              Check type
            </legend>
            <div className="mt-1 flex gap-2">
              {(['pre', 'post'] as const).map((t) => (
                <label
                  key={t}
                  className={`cursor-pointer rounded-full px-4 py-2 text-sm ring-1 transition ${
                    type === t
                      ? 'bg-brand-600 font-semibold text-white ring-brand-600'
                      : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="check-type"
                    className="sr-only"
                    checked={type === t}
                    onChange={() => setType(t)}
                  />
                  {t === 'pre' ? 'Pre-QPSB' : 'Post-QPSB'}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {result && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={problemsOnly}
              onChange={(e) => setProblemsOnly(e.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
            Show only courses with problems
          </label>
        )}
      </div>

      <div className="mt-5">
        {!boardId && (
          <EmptyState
            title="Select a board"
            hint="Choose a board above to run the file check."
          />
        )}

        {boardId && isFetching && <LoadingState label="Checking Drive folders…" />}
        {error && <ErrorState error={error} />}

        {result && !isFetching && (
          <>
            {!isAdmin && board?.changesRequested && !changesNotified && (
              <div className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
                The admin has requested corrections to these files. Fix them, then click{' '}
                <strong>Changes Fixed — Notify Admin</strong> below.
              </div>
            )}
            {workNotified && (
              <div className="mb-4 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200">
                Admin has been notified that the QPSB files for {result.folderName} are ready.
              </div>
            )}
            {changesNotified && (
              <div className="mb-4 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200">
                Admin has been notified that the requested corrections are done.
              </div>
            )}
            {notifyWorkDone.error && (
              <div className="mb-4">
                <ErrorState error={notifyWorkDone.error} />
              </div>
            )}
            {acknowledgeChanges.error && (
              <div className="mb-4">
                <ErrorState error={acknowledgeChanges.error} />
              </div>
            )}
            {isAdmin && board?.closed && (
              <div className="mb-4 rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700 ring-1 ring-slate-300">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p>🔒 Board closed — the HoD has been notified.</p>
                  <button
                    type="button"
                    onClick={() => deshare.mutate()}
                    disabled={deshare.isPending}
                    className="inline-flex items-center justify-center rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {deshare.isPending ? 'De-sharing…' : 'De-share folder again'}
                  </button>
                </div>
                {deshareOutcome && <DeshareReport outcome={deshareOutcome} />}
              </div>
            )}
            {deshare.error && (
              <div className="mb-4">
                <ErrorState error={deshare.error} />
              </div>
            )}
            {closeBoard.error && (
              <div className="mb-4">
                <ErrorState error={closeBoard.error} />
              </div>
            )}

            <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
              <a
                href={result.folderUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline"
              >
                {result.folderName}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>

              {isAdmin && type === 'post' && !board?.closed && (
                <div className="flex items-start gap-2">
                  {confirmingClose ? (
                    <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
                      <p className="max-w-xs">
                        This removes everyone except the office from this board's Drive folder and notifies the
                        HoD. This cannot be undone.
                      </p>
                      <div className="mt-2 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmingClose(false)}
                          className="inline-flex items-center justify-center rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleCloseBoard}
                          disabled={closeBoard.isPending}
                          className="inline-flex items-center justify-center rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                        >
                          {closeBoard.isPending ? 'Closing…' : 'Confirm close'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingClose(true)}
                      className="inline-flex items-center justify-center rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-red-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                    >
                      🔒 Close Board — De-Share Folder
                    </button>
                  )}
                </div>
              )}

              {!isAdmin && hasBlueprints && (
                // Full width, so it sits on its own line above the buttons.
                <div className="basis-full space-y-2">
                  <Link
                    to={blueprintsFor(board?.department)}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline"
                  >
                    Blueprint Management →
                  </Link>
                  {verifyBlueprintHint && (
                    <p
                      role="alert"
                      className="rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900"
                    >
                      Please verify the blueprint using the Blueprint Management portal (opened in a new
                      tab), then come back and click “Work Done — Notify Admin”.
                    </p>
                  )}
                </div>
              )}

              {!isAdmin && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => (hasBlueprints ? setAskBlueprint(true) : handleNotifyWorkDone())}
                    disabled={notifyWorkDone.isPending}
                    className="inline-flex items-center justify-center rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50"
                  >
                    {notifyWorkDone.isPending ? 'Notifying…' : 'Work Done — Notify Admin'}
                  </button>

                  <button
                    type="button"
                    onClick={handleNotifyChangesFixed}
                    disabled={!board?.changesRequested || acknowledgeChanges.isPending}
                    title={
                      board?.changesRequested
                        ? undefined
                        : 'Enabled once the admin requests corrections'
                    }
                    className="inline-flex items-center justify-center rounded-md bg-orange-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {acknowledgeChanges.isPending ? 'Notifying…' : 'Changes Fixed — Notify Admin'}
                  </button>
                </div>
              )}
            </div>

            <CheckMatrix result={result} type={type} problemsOnly={problemsOnly} />
          </>
        )}
      </div>
      {askBlueprint && <BlueprintQuestion onAnswer={answerBlueprint} />}
    </div>
  );
}

/** What de-sharing the folder did, in words — or why it could not. */
function DeshareReport({ outcome }: { outcome: DeshareOutcome }) {
  if (!outcome.ok) {
    return (
      <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-amber-900">
        The folder was not de-shared: {outcome.error}
      </p>
    );
  }
  return (
    <div role="status" className="mt-2 rounded-md bg-white px-3 py-2 text-slate-700 ring-1 ring-slate-200">
      {outcome.removed.length === 0 && outcome.failed.length === 0 ? (
        <p>“{outcome.folderName}” was already private — nobody else had access.</p>
      ) : (
        outcome.removed.length > 0 && (
          <p>
            Removed from “{outcome.folderName}”: {outcome.removed.join(', ')}.
          </p>
        )
      )}
      {outcome.failed.length > 0 && (
        <p className="mt-1 text-amber-800">
          Could not remove {outcome.failed.map((f) => `${f.who} (${f.reason})`).join('; ')}. Access
          given on a parent folder has to be removed there.
        </p>
      )}
    </div>
  );
}

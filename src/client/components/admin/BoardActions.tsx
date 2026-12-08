import { useRef, useState } from 'react';
import type { BoardSummary } from '@shared/types';
import { MAX_OFFERED_DATES, maxOfferedDates } from '@shared/domain/board-days';
import { LockFolder } from './LockFolder';
import { ReopenBoard } from './ReopenBoard';
import {
  useApproveBoard,
  useOfferDates,
  useActiveExamSession,
  useRejectBoard,
  useRequestChanges,
  useCheckAppointmentEmail,
  useSendAppointmentEmail,
} from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

/**
 * Inline actions for one board row. The status-specific controls follow the
 * transition table in shared/domain/board-state; "changes required" sits
 * below them on every row, because the office can need a correction at any
 * point in the workflow, not only once the board is scheduled.
 */
export function BoardActions({ board }: { board: BoardSummary }) {
  return (
    <div className="space-y-2">
      {board.status === 'Submitted' && <ApproveOrReject board={board} />}
      {board.status === 'Approved' && <OfferDates board={board} />}
      {board.status === 'Locked' && <AppointmentEmail board={board} />}
      {board.status === 'Locked' && !board.closed && <LockFolder board={board} />}

      <RequestChanges board={board} />
      <ReopenBoard board={board} />
    </div>
  );
}

/**
 * The appointment letter to the chairperson and members.
 *
 * Re-sending is allowed — a member added late, or a bounced address, both
 * mean the office needs to send it again — so the button stays live and the
 * result line reports what happened rather than latching to "done".
 */
function AppointmentEmail({ board }: { board: BoardSummary }) {
  const send = useSendAppointmentEmail(board.boardId);
  const check = useCheckAppointmentEmail(board.boardId);
  // The office's edited letter, kept once they press "Done editing" — the
  // send button then sends exactly that. Cleared by a fresh "Check letter".
  const [edited, setEdited] = useState<{ subject: string; html: string } | null>(null);
  // Whichever was pressed last.
  const result =
    (send.submittedAt ?? 0) >= (check.submittedAt ?? 0) ? send.data : check.data;
  const error =
    (send.submittedAt ?? 0) >= (check.submittedAt ?? 0) ? send.error : check.error;

  return (
    <div className="space-y-2">
      {error && <ErrorState error={error} />}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          loading={send.isPending}
          onClick={() => send.mutate(edited ?? undefined)}
        >
          {edited
            ? 'Send edited letter'
            : send.data?.sent
              ? 'Re-send appointment email'
              : 'Send appointment email'}
        </Button>
        {/* Safe to press: runs every check and sends nothing. */}
        <Button
          variant="secondary"
          loading={check.isPending}
          onClick={() => {
            setEdited(null);
            check.mutate();
          }}
        >
          Check letter
        </Button>
      </div>

      {result && (
        <p
          className={`text-xs ${result.sent || result.ready ? 'text-emerald-700' : 'text-amber-600'}`}
        >
          {result.message}
          {(result.sent || result.ready) && result.recipients.length > 0 && !result.preview && (
            <span className="block text-slate-500">
              {result.recipients.join(', ')}
            </span>
          )}
        </p>
      )}

      {check.data?.preview && (
        <LetterPreview
          // Remount on each check so the editor starts from the fresh letter.
          key={check.submittedAt}
          preview={check.data.preview}
          sending={send.isPending}
          edited={edited}
          onEdited={setEdited}
          onSendEdited={(letter) => send.mutate(letter)}
        />
      )}
    </div>
  );
}

/** Flips the flag that enables the HoD's "Changes Fixed — Notify Admin". */
function RequestChanges({ board }: { board: BoardSummary }) {
  const requestChanges = useRequestChanges(board.boardId);

  if (board.changesRequested) {
    return (
      <p className="text-xs font-semibold text-amber-600">
        Changes requested — awaiting the HoD.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {requestChanges.error && <ErrorState error={requestChanges.error} />}

      <Button
        variant="secondary"
        loading={requestChanges.isPending}
        onClick={() => requestChanges.mutate({ version: board.version })}
      >
        Notify HoD — changes required
      </Button>
    </div>
  );
}

function ApproveOrReject({ board }: { board: BoardSummary }) {
  const approve = useApproveBoard(board.boardId);
  const reject = useRejectBoard(board.boardId);
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  // "Approve" first asks for the approval password; the server checks it.
  const [approving, setApproving] = useState(false);
  const [password, setPassword] = useState('');

  // Matches the Zod rule, so the button state and the server agree.
  const reasonValid = reason.trim().length >= 10;

  return (
    <div className="space-y-2">
      {(approve.error || reject.error) && (
        <ErrorState error={approve.error ?? reject.error} />
      )}

      {approving ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!password) return;
            approve.mutate(
              { version: board.version, password },
              {
                onSuccess: () => {
                  setApproving(false);
                  setPassword('');
                },
              },
            );
          }}
        >
          <label className="block text-xs font-semibold text-slate-600">
            Approval password
            <input
              id={`approve-password-${board.boardId}`}
              type="password"
              autoFocus
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm font-normal focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
            />
          </label>
          <div className="flex gap-2">
            <Button type="submit" variant="success" disabled={!password} loading={approve.isPending}>
              Confirm approval
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setApproving(false);
                setPassword('');
                approve.reset();
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : !rejecting ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="success" onClick={() => setApproving(true)}>
            Approve
          </Button>
          <Button variant="secondary" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-600">
            Reason for rejection
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Explain what the HoD needs to change…"
              className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm font-normal focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
            />
          </label>
          {!reasonValid && reason.length > 0 && (
            <p className="text-xs text-slate-500">
              At least 10 characters — the HoD needs something actionable.
            </p>
          )}
          <div className="flex gap-2">
            <Button
              variant="danger"
              disabled={!reasonValid}
              loading={reject.isPending}
              onClick={() =>
                reject.mutate({ reason: reason.trim(), version: board.version })
              }
            >
              Confirm rejection
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setRejecting(false);
                setReason('');
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function OfferDates({ board }: { board: BoardSummary }) {
  const offer = useOfferDates(board.boardId);
  const supplementary = useActiveExamSession()?.supplementary;
  // Three slots for a small supplementary board, two for a larger one, else four.
  const slots = maxOfferedDates(board.courseCount, supplementary);
  const [dates, setDates] = useState<string[]>(() => Array<string>(MAX_OFFERED_DATES).fill(''));

  const chosen = dates.slice(0, slots).filter(Boolean);
  const alreadyOffered = board.availableDates.length > 0;

  return (
    <div className="space-y-2">
      {offer.error && <ErrorState error={offer.error} />}

      {alreadyOffered && (
        <p className="text-xs text-slate-600">
          Offered:{' '}
          <span className="font-semibold">
            {board.availableDates.map((d) => d.date).join(', ')}
          </span>
          {' — awaiting the HoD’s choice.'}
        </p>
      )}

      <fieldset>
        <legend className="text-xs font-semibold text-slate-600">
          {alreadyOffered
            ? slots === 1 ? 'Replace offered date' : 'Replace offered dates'
            : slots === 1 ? 'Offer session date' : 'Offer session dates'}
        </legend>
        {supplementary && (
          <p className="mt-0.5 text-[11px] text-slate-500">
            Supplementary — {slots === 1 ? 'one date' : `up to ${slots} dates`} for a board of{' '}
            {board.courseCount} {board.courseCount === 1 ? 'course' : 'courses'}.
          </p>
        )}
        <div className="mt-1 grid gap-1.5">
          {dates.slice(0, slots).map((value, i) => (
            <input
              // Fixed-length slot list, so the index is a stable identity here.
              key={i}
              type="date"
              value={value}
              aria-label={`Date ${i + 1}`}
              onChange={(e) =>
                setDates((prev) =>
                  prev.map((v, j) => (j === i ? e.target.value : v)),
                )
              }
              className="rounded-md border border-slate-300 px-2 py-1 text-xs focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
            />
          ))}
        </div>
      </fieldset>

      <Button
        disabled={chosen.length === 0}
        loading={offer.isPending}
        onClick={() => offer.mutate({ dates: chosen, version: board.version })}
      >
        Save &amp; notify HoD
      </Button>
    </div>
  );
}

/**
 * The appointment letter exactly as it would go out — addresses, subject and
 * the formatted body — with an "Edit letter" mode: the subject becomes a text
 * box and the letter itself editable in place, and "Send edited letter" sends
 * precisely what is on screen. Recipients cannot be changed here.
 *
 * The frame allows same-origin access (so the portal can switch on editing
 * and read the result back) but never scripts, so nothing in the letter runs.
 */
function LetterPreview({
  preview,
  sending,
  edited,
  onEdited,
  onSendEdited,
}: {
  preview: { to: string; cc: string[]; subject: string; html: string };
  sending: boolean;
  /** The saved edit, if any — shown instead of the generated letter. */
  edited: { subject: string; html: string } | null;
  onEdited: (edited: { subject: string; html: string } | null) => void;
  onSendEdited: (edited: { subject: string; html: string }) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(edited?.subject ?? preview.subject);

  /** The letter as it is on screen now. */
  function current(): { subject: string; html: string } | null {
    const doc = frameRef.current?.contentDocument;
    return doc ? { subject, html: '<!doctype html>' + doc.documentElement.outerHTML } : null;
  }

  /** "Done editing": keep the edit (so it is what gets sent) and stop editing. */
  function finishEditing() {
    const letter = current();
    if (letter) onEdited(letter);
    setEditable(false);
  }

  function discardEdits() {
    onEdited(null);
    setSubject(preview.subject);
    setEditable(false);
  }

  function setEditable(on: boolean) {
    const doc = frameRef.current?.contentDocument;
    if (doc) doc.designMode = on ? 'on' : 'off';
    setEditing(on);
    if (on) frameRef.current?.contentWindow?.focus();
  }

  function sendEdited() {
    const letter = current();
    if (!letter) return;
    onEdited(letter);
    onSendEdited(letter);
  }

  // Row deletion. Removing a row by script is not on the editor's own undo
  // (Ctrl+Z), so each delete keeps a snapshot for "Undo delete".
  const undoStack = useRef<string[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [rowHint, setRowHint] = useState<string | null>(null);

  function deleteRow() {
    const doc = frameRef.current?.contentDocument;
    const anchor = doc?.getSelection()?.anchorNode ?? null;
    const el = anchor && (anchor.nodeType === 1 ? (anchor as Element) : anchor.parentElement);
    const tr = el?.closest('tr') as HTMLTableRowElement | null;
    if (!doc || !tr) {
      setRowHint('Click inside the table row you want to delete first.');
      return;
    }
    undoStack.current.push(doc.body.innerHTML);
    setCanUndo(true);
    setRowHint(null);
    removeTableRow(tr);
  }

  function undoDelete() {
    const doc = frameRef.current?.contentDocument;
    const previous = undoStack.current.pop();
    if (doc && previous !== undefined) doc.body.innerHTML = previous;
    setCanUndo(undoStack.current.length > 0);
  }

  return (
    <div className="space-y-2 rounded-lg bg-white p-3 text-xs ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-slate-700">
          {editing
            ? 'Editing the letter — click into it to change the text'
            : edited
              ? 'Your edited letter — not sent yet'
              : 'Letter preview — not sent'}
        </p>
        {!editing ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setEditable(true)}>
              Edit letter
            </Button>
            {edited && (
              <>
                <Button loading={sending} onClick={() => onSendEdited(edited)}>
                  Send edited letter
                </Button>
                <Button variant="secondary" onClick={discardEdits}>
                  Discard edits
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              // Keep the click from moving the cursor out of the letter.
              onMouseDown={(e) => e.preventDefault()}
              onClick={deleteRow}
            >
              Delete row
            </Button>
            {canUndo && (
              <Button variant="secondary" onClick={undoDelete}>
                Undo delete
              </Button>
            )}
            <Button loading={sending} disabled={!subject.trim()} onClick={sendEdited}>
              Send edited letter
            </Button>
            <Button variant="secondary" onClick={finishEditing}>
              Done editing
            </Button>
          </div>
        )}
      </div>
      {editing && rowHint && <p className="text-amber-700">{rowHint}</p>}
      <dl className="grid grid-cols-[4.5rem_1fr] items-center gap-x-2 gap-y-1 text-slate-600">
        <dt className="font-semibold">To</dt>
        <dd className="break-all">{preview.to}</dd>
        <dt className="font-semibold">CC</dt>
        <dd className="break-all">{preview.cc.join(', ') || '—'}</dd>
        <dt className="font-semibold">Subject</dt>
        <dd>
          {editing ? (
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={300}
              className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
            />
          ) : (
            subject
          )}
        </dd>
      </dl>
      <iframe
        ref={frameRef}
        title="Appointment letter preview"
        sandbox="allow-same-origin"
        // The saved edit when there is one, so "Done editing" never snaps back.
        srcDoc={edited?.html ?? preview.html}
        className={`h-[32rem] w-full rounded-md bg-white ring-1 ${editing ? 'ring-2 ring-brand-500' : 'ring-slate-200'}`}
      />
      {editing && (
        <p className="text-slate-500">
          To, CC and the portal’s records stay as they are — only the subject and the letter text change.
        </p>
      )}
    </div>
  );
}

/**
 * Removes one row from a table, keeping cells that span several rows intact.
 *
 * The letter's composition table puts the board name in one cell spanning
 * the chairperson and member rows. Deleting a member row shortens that cell;
 * deleting the row that holds it moves the cell down to the next row, so the
 * table never ends up misaligned.
 */
function removeTableRow(tr: HTMLTableRowElement): void {
  const table = tr.closest('table');
  if (!table) return;
  const rows = Array.from(table.rows);
  const index = rows.indexOf(tr);
  const next = rows[index + 1];

  // Cells in earlier rows that reach down into this one lose a row.
  for (let i = 0; i < index; i++) {
    for (const cell of Array.from(rows[i]!.cells)) {
      if (i + cell.rowSpan > index) cell.rowSpan -= 1;
    }
  }

  // Cells in this row that span further down move to the next row.
  for (const cell of Array.from(tr.cells)) {
    if (cell.rowSpan > 1 && next) {
      const position = cell.cellIndex;
      cell.rowSpan -= 1;
      next.insertBefore(cell, next.cells[position] ?? null);
    }
  }

  tr.remove();
  if (table.rows.length === 0) table.remove();
}

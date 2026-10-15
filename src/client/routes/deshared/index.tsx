/**
 * De-shared Boards (admin) — every closed board: its Drive folder de-shared
 * and the acknowledgement email sent to the HoD, chairperson and members
 * (each asked to confirm they destroyed their copies). Most recent first.
 *
 * Read from the audit trail (GET /api/boards/closed), so boards closed before
 * this page existed appear too. Read-only, sends nothing.
 */
import { useState } from 'react';
import { CheckCircle2, FolderX, MailCheck, MailWarning } from 'lucide-react';
import type { ClosedBoardRecord } from '@shared/types';
import { BoardDrawer } from '@/components/admin/BoardDrawer';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { useClosedBoards } from '@/lib/hooks';

/** "1 Oct 2026, 3:50 PM" in India time. */
function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function Deshare({ record }: { record: ClosedBoardRecord }) {
  const d = record.deshare;
  if (!d) return <span className="text-amber-700">Not recorded</span>;
  return (
    <div className="space-y-1">
      <p className="flex items-center gap-1.5 font-semibold text-slate-800">
        <FolderX className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
        {d.removed.length > 0
          ? `${d.removed.length} ${d.removed.length === 1 ? 'person' : 'people'} removed`
          : 'Nobody else had access'}
      </p>
      {d.removed.length > 0 && <p className="text-slate-500">{d.removed.join(', ')}</p>}
      {d.failed.length > 0 && (
        <p className="text-amber-800">
          Could not remove: {d.failed.map((f) => `${f.who} (${f.reason})`).join('; ')}
        </p>
      )}
      <p className="text-slate-400">{formatWhen(d.at)}</p>
    </div>
  );
}

function Emails({ record }: { record: ClosedBoardRecord }) {
  const e = record.emails;
  if (!e) return <span className="text-amber-700">Not recorded</span>;
  if (e.sent === null) {
    return (
      <div className="space-y-1">
        <p className="flex items-center gap-1.5 font-semibold text-slate-800">
          <MailCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
          Triggered
        </p>
        <p className="text-slate-500">Recipients were not recorded for this board.</p>
        <p className="text-slate-400">{formatWhen(e.at)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      {e.sent.length > 0 && (
        <>
          <p className="flex items-center gap-1.5 font-semibold text-slate-800">
            <MailCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            Sent to {e.sent.length}
          </p>
          <p className="text-slate-500">{e.sent.map((s) => s.name || s.email).join(', ')}</p>
        </>
      )}
      {e.failed.length > 0 && (
        <p className="flex items-start gap-1.5 text-red-700">
          <MailWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Not sent: {e.failed.map((f) => `${f.email} (${f.reason})`).join('; ')}
        </p>
      )}
      {e.sent.length === 0 && e.failed.length === 0 && <p className="text-slate-500">Nobody to write to.</p>}
      <p className="text-slate-400">{formatWhen(e.at)}</p>
    </div>
  );
}

export default function DesharedPage() {
  const { data, isPending, error } = useClosedBoards();
  const [openId, setOpenId] = useState<string | null>(null);

  const records = data?.boards ?? [];
  const openBoard = records.find((r) => r.board.boardId === openId)?.board;

  return (
    <div>
      <h2 className="text-lg font-bold text-brand-600">De-shared Boards</h2>
      <p className="mt-1 text-sm text-slate-500">
        Closed boards: the Drive folder has been de-shared and the acknowledgement email sent to the
        HoD, chairperson and members. Most recent first.
      </p>

      <div className="mt-5">
        {isPending && <LoadingState label="Loading boards…" />}
        {error && <ErrorState error={error} />}

        {data && records.length === 0 && (
          <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-4 py-6 text-sm text-slate-700 ring-1 ring-slate-200">
            <CheckCircle2 className="h-5 w-5 text-slate-400" aria-hidden="true" />
            No board has been closed yet. Boards appear here once they are closed from the File Checker.
          </div>
        )}

        {records.length > 0 && (
          <>
            <p className="mb-3 text-sm font-semibold text-slate-700">
              {records.length} {records.length === 1 ? 'board' : 'boards'} de-shared
            </p>
            <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
              <table className="w-full min-w-4xl border-collapse bg-white text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs tracking-wide text-slate-600 uppercase">
                    <th scope="col" className="px-3 py-2.5">Board</th>
                    <th scope="col" className="px-3 py-2.5">Closed</th>
                    <th scope="col" className="px-3 py-2.5">Drive access</th>
                    <th scope="col" className="px-3 py-2.5">Acknowledgement email</th>
                    <th scope="col" className="px-3 py-2.5">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top text-xs">
                  {records.map((r) => (
                    <tr key={r.board.boardId}>
                      <td className="px-3 py-2.5">
                        <p className="text-sm font-semibold text-brand-600">{r.board.department}</p>
                        <p className="text-slate-500">{r.board.degreeShort}</p>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {r.closedAt ? formatWhen(r.closedAt) : '—'}
                        {r.closedBy && <span className="block text-slate-400">by {r.closedBy}</span>}
                      </td>
                      <td className="max-w-xs px-3 py-2.5">
                        <Deshare record={r} />
                      </td>
                      <td className="max-w-xs px-3 py-2.5">
                        <Emails record={r} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setOpenId(r.board.boardId)}
                          className="rounded-md px-2.5 py-1.5 font-semibold text-brand-600 ring-1 ring-brand-200 ring-inset hover:bg-brand-50"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {openBoard && <BoardDrawer board={openBoard} onClose={() => setOpenId(null)} />}
    </div>
  );
}

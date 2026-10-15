import { useState } from 'react';
import { UsersRound, X } from 'lucide-react';
import type { BoardDetail, FacultyMember } from '@shared/types';
import { editMembersSchema, MIN_BOARD_MEMBERS } from '@shared/schemas/board';
import { useEditMembers } from '@/lib/hooks';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/states';

/**
 * Admin: change only who is on the board — typically to remove a member who
 * was already approved. The board keeps its status, chairperson, dates and
 * time; nothing is emailed. Current members are listed first and stay
 * selectable even if they have since left the faculty list.
 */
export function EditMembers({ board, faculty }: { board: BoardDetail; faculty: FacultyMember[] }) {
  const [open, setOpen] = useState(false);
  const save = useEditMembers(board.boardId);
  const [members, setMembers] = useState<string[]>(() => board.members.map((m) => m.email));
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (board.closed || board.members.length === 0) return null;

  // Current members first, then the rest of the faculty list.
  const current = new Set(board.members.map((m) => m.email.toLowerCase()));
  const people = [
    ...board.members,
    ...faculty.filter((f) => !current.has(f.email.toLowerCase())),
  ];

  if (!open) {
    return (
      <div className="space-y-1">
        <Button variant="secondary" onClick={() => { setOpen(true); setDone(false); }}>
          <UsersRound className="h-4 w-4" aria-hidden="true" />
          Edit members
        </Button>
        {done && (
          <p className="text-xs text-emerald-700">
            Members saved. If the appointment letter was already sent, send it again.
          </p>
        )}
      </div>
    );
  }

  function toggle(email: string) {
    setMembers((prev) => (prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]));
  }

  function submit() {
    const parsed = editMembersSchema.safeParse({ version: board.version, facultyEmails: members });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Check the members and try again.');
      return;
    }
    setProblem(null);
    save.mutate(parsed.data, {
      onSuccess: () => {
        setOpen(false);
        setDone(true);
      },
    });
  }

  const removing = board.members.filter((m) => !members.includes(m.email));

  return (
    <div className="space-y-3 rounded-lg bg-white p-4 ring-1 ring-slate-200">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-800">Edit members</p>
          <p className="text-xs text-slate-500">
            Untick a member to remove them from the board. Nothing else changes and no email is sent.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Cancel"
          className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <fieldset>
        <legend className="text-xs font-semibold text-slate-600">
          Members ({members.length} selected, at least {MIN_BOARD_MEMBERS})
        </legend>
        <ul className="mt-1 max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-md ring-1 ring-slate-200">
          {people.map((f) => (
            <li key={f.email}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={members.includes(f.email)}
                  onChange={() => toggle(f.email)}
                  className="h-4 w-4 accent-brand-600"
                />
                <span className="text-slate-800">{f.name}</span>
                {current.has(f.email.toLowerCase()) && (
                  <span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-500">on the board</span>
                )}
                <span className="ml-auto text-xs text-slate-400">{f.campus}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      {removing.length > 0 && (
        <p className="text-xs text-amber-800">
          Removing: <strong>{removing.map((m) => m.name).join(', ')}</strong>
        </p>
      )}

      {(problem || save.error) && <ErrorState error={problem ? new Error(problem) : save.error} />}

      <div className="flex gap-2">
        <Button loading={save.isPending} onClick={submit}>
          Save members
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

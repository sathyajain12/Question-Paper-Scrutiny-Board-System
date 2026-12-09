/**
 * Admin Portal warning: the session's name says Supplementary, but its
 * "Supplementary examination" box is not ticked, so the supplementary limits
 * are not applied (shared/domain/session-warnings.ts). Hidden once ticked.
 */
import { Link } from 'react-router';
import { AlertTriangle } from 'lucide-react';
import { supplementaryUnmarked } from '@shared/domain/session-warnings';
import { useActiveExamSession } from '@/lib/hooks';

export function SupplementaryWarning() {
  const session = useActiveExamSession();
  if (!supplementaryUnmarked(session)) return null;

  return (
    <div
      role="alert"
      className="mt-4 flex gap-3 rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <AlertTriangle
        className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
        aria-hidden="true"
      />
      <div>
        <p className="font-semibold">
          “{session!.name}” is not marked as a supplementary examination.
        </p>
        <p className="mt-0.5">
          Until it is, the regular rules apply: HoDs can choose up to 3 days and
          up to 4 dates can be offered. In a supplementary session a board of up
          to 3 courses gets 1 day, fixed, and a larger board at most 2 days.
        </p>
        <p className="mt-1.5">
          <Link
            to="/sessions"
            className="font-semibold underline underline-offset-2 hover:text-amber-950"
          >
            Open Exam Sessions
          </Link>{' '}
          → <strong>Edit</strong> on this session → tick{' '}
          <strong>Supplementary examination</strong> →{' '}
          <strong>Save changes</strong>.
        </p>
      </div>
    </div>
  );
}

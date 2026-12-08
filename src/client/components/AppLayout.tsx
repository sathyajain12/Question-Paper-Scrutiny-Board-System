/**
 * Shell: logo header + role-aware nav + <Outlet />.
 *
 * The logo is a plain static asset served from the edge — no getLogoBase64()
 * round trip, so it renders on first paint (docs §10, "Static assets").
 *
 * The support socket is opened here rather than inside the help widget or the
 * Support Desk page, because an administrator counts as available to HoDs
 * while they have the portal open — not only while they are sitting on the
 * desk screen. See lib/support.tsx.
 */
import { NavLink, Outlet } from 'react-router';
import { CalendarRange, ExternalLink } from 'lucide-react';
import type { Role, SessionUser } from '@shared/types';
import {
  useBoards,
  useExamSessions,
  useSession,
  useSessionHasBlueprints,
  useMailOutbox,
  useSwitchSession,
} from '@/lib/hooks';
import { filesOverdue } from '@shared/domain/board-overdue';
import { SupportProvider, useAdminUnreadCount } from '@/lib/support';
import { HelpChatWidget } from './help-chat/HelpChatWidget';
import { SignInScreen } from './SignInScreen';
import { LoadingState } from './ui/states';

interface NavEntry {
  to: string;
  label: string;
  roles: Role[];
  /** An address outside the portal — opens in a new tab so the portal stays open. */
  external?: boolean;
  /** A count shown on the tab: unread support threads, or overdue boards. */
  badge?: 'supportUnread' | 'overdue';
  /** Only in a session that has blueprints (one given a Blueprint folder). */
  needsBlueprints?: true;
  /** Only on a test portal that records emails instead of sending them. */
  needsOutbox?: true;
}

const NAV: NavEntry[] = [
  { to: '/admin', label: 'Admin Portal', roles: ['admin'] },
  { to: '/schedule', label: 'Board Schedule', roles: ['admin'] },
  { to: '/overdue', label: 'Overdue Boards', roles: ['admin'], badge: 'overdue' },
  { to: '/deshared', label: 'De-shared Boards', roles: ['admin'] },
  { to: '/faculty', label: 'Faculty Overrides', roles: ['admin'] },
  // Campuses is switched off for now (the page and its API stay in place);
  // restore this line and the route in App.tsx to bring it back.
  // { to: '/campuses', label: 'Campuses', roles: ['admin'] },
  {
    to: '/support',
    label: 'Support Desk',
    roles: ['admin'],
    badge: 'supportUnread',
  },
  { to: '/access', label: 'Users & Access', roles: ['admin'] },
  { to: '/sessions', label: 'Exam Sessions', roles: ['admin'] },
  // Admin sees this read-only, to follow what a HoD is looking at.
  {
    to: '/constitution',
    label: 'QPSB Constitution',
    roles: ['hod', 'viewer', 'admin'],
  },
  { to: '/checker', label: 'File Checker', roles: ['admin', 'hod', 'viewer'] },
  { to: '/outbox', label: 'Email Outbox (test)', roles: ['admin', 'hod'], needsOutbox: true },
  {
    // The office's programme resources page (a separate Apps Script site).
    to: 'https://script.google.com/a/macros/sssihl.edu.in/s/AKfycbx6djLM0kT-VbBxjWzGI_iYpfBAEHqBLQddFVHHq3DRqCjYxwsAlrrPZV8JDRZtd6CiqQ/exec',
    label: 'Programme Resources',
    roles: ['hod', 'viewer', 'admin'],
    external: true,
  },
  // Blueprint verification — the portal's own page (it replaced the Apps
  // Script site HoDs used to open).
  // Hidden in a session without blueprints (e.g. a supplementary exam).
  { to: '/blueprints', label: 'Blueprint Management', roles: ['hod', 'admin'], needsBlueprints: true },
];

export function AppLayout() {
  const { data: user, isPending } = useSession();

  // `null` means signed out and `undefined` means still loading; the support
  // provider only distinguishes "have a user" from "don't", so both collapse.
  return (
    <SupportProvider user={user ?? undefined}>
      <div className="min-h-full">
        {/* Sticky and compact: the logo used to sit centred at h-28 on a row of
            its own, spending ~180px of every screen before any content. */}
        <header className="sticky top-0 z-30 border-b-4 border-brand-600 bg-white">
          <div className="mx-auto flex max-w-7xl flex-wrap items-end gap-x-8 gap-y-1 px-4">
            {/* logo.png is a 967×111 lockup: the emblem and both lines of the
                institute's name are part of the image. Nothing is set beside
                it, because anything we wrote would repeat what it already
                says — which is exactly how this header ended up crowded. */}
            <img
              src="/logo.png"
              alt="Sri Sathya Sai Institute of Higher Learning — QPSB Management System"
              className="my-2.5 h-8 w-auto shrink-0 self-center sm:h-10"
              // Until public/logo.png is added, hide rather than show a broken
              // image icon. Harmless once the real asset is in place.
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />

            {user && <NavBar user={user} />}
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 py-6">
          {user && <NotCurrentSessionBanner user={user} />}
          {isPending ? (
            <LoadingState label="Checking access…" />
          ) : user ? (
            <Outlet />
          ) : (
            // Signed out is a state the app renders, not one it redirects
            // out of — see SignInScreen.
            <SignInScreen />
          )}
        </main>

        {user?.role === 'hod' && <HelpChatWidget />}
      </div>
    </SupportProvider>
  );
}

function NavBar({ user }: { user: SessionUser }) {
  const supportUnread = useAdminUnreadCount();
  // Hidden until known, so a session without blueprints never flashes the tab.
  const hasBlueprints = useSessionHasBlueprints() === true;
  // Hidden until the server says this portal simulates email (never live).
  const hasOutbox = useMailOutbox(user.role === 'admin' || user.role === 'hod').data?.enabled === true;
  // Same list every page already loads, so the count costs no extra request.
  const { data: boardData } = useBoards();
  const overdueCount =
    user.role === 'admin' ? (boardData?.boards ?? []).filter((b) => filesOverdue(b)).length : 0;

  return (
    <div className="flex flex-1 flex-wrap items-end justify-between gap-3">
      <nav className="flex flex-wrap gap-1">
        {NAV.filter(
          (entry) =>
            entry.roles.includes(user.role) &&
            (!entry.needsBlueprints || hasBlueprints) &&
            (!entry.needsOutbox || hasOutbox),
        ).map((entry) =>
          entry.external ? (
            <a
              key={entry.to}
              href={entry.to}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-t-md bg-brand-50 px-5 py-3 text-sm font-bold text-brand-600 transition hover:bg-brand-100"
            >
              {entry.label}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            <NavLink
              key={entry.to}
              to={entry.to}
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-t-md px-5 py-3 text-sm font-bold transition ${
                  isActive
                    ? 'bg-brand-600 text-white'
                    : 'bg-brand-50 text-brand-600 hover:bg-brand-100'
                }`
              }
            >
              {entry.label}
              {entry.badge === 'supportUnread' && supportUnread > 0 && (
                <span
                  aria-label={`${supportUnread} unread ${supportUnread === 1 ? 'message' : 'messages'}`}
                  className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white"
                >
                  {supportUnread > 9 ? '9+' : supportUnread}
                </span>
              )}
              {entry.badge === 'overdue' && overdueCount > 0 && (
                <span
                  aria-label={`${overdueCount} overdue ${overdueCount === 1 ? 'board' : 'boards'}`}
                  className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white"
                >
                  {overdueCount}
                </span>
              )}
            </NavLink>
          ),
        )}
      </nav>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2">
      <SessionSwitcher user={user} />
      <p className="text-xs text-slate-500">
        <span className="font-semibold text-slate-700">{user.name}</span>
        {' · '}
        {user.role === 'admin' ? 'Administrator' : 'Head of Department'}
        {user.departments.length > 0 && ` · ${user.departments.join(', ')}`}
      </p>
      </div>
    </div>
  );
}

/**
 * Which exam session the portal is showing. Admins (and viewers) can move
 * between sessions; HoDs only ever see the current one, so for them this is
 * a label. Picking the current session follows it — if the office makes a
 * new session current later, an admin who had not chosen another moves with it.
 */
function SessionSwitcher({ user }: { user: SessionUser }) {
  const { data } = useExamSessions();
  const switchTo = useSwitchSession();
  if (!data || data.sessions.length === 0) return null;

  const active = data.sessions.find((s) => s.id === data.activeId);
  if (user.role === 'hod' || data.sessions.length === 1) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-slate-600">
        <CalendarRange className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
        <span className="font-semibold text-slate-700">{active?.name ?? data.sessions[0]!.name}</span>
      </p>
    );
  }

  return (
    <label className="flex items-center gap-1.5 text-xs text-slate-600">
      <CalendarRange className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
      <span className="sr-only">Exam session</span>
      <select
        value={data.activeId ?? ''}
        onChange={(e) => switchTo(e.target.value === data.currentId ? null : e.target.value)}
        className="rounded-md border border-slate-300 bg-white py-1 pr-7 pl-2 text-xs font-semibold text-slate-700 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
      >
        {data.sessions.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.id === data.currentId ? ' (current)' : s.archived ? ' (archived)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * An admin working in a session HoDs cannot see is told so on every page —
 * approving a November board while thinking it is December's is exactly the
 * mistake two live sessions invite.
 */
function NotCurrentSessionBanner({ user }: { user: SessionUser }) {
  const { data } = useExamSessions(user.role !== 'hod');
  const switchTo = useSwitchSession();
  if (!data || user.role === 'hod' || !data.activeId || data.activeId === data.currentId) return null;

  const active = data.sessions.find((s) => s.id === data.activeId);
  const current = data.sessions.find((s) => s.id === data.currentId);
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p>
        You are working in <strong>{active?.name ?? data.activeId}</strong>
        {active?.archived ? ' (archived)' : ''}.
        {current && (
          <>
            {' '}
            HoDs see <strong>{current.name}</strong>.
          </>
        )}
      </p>
      {current && (
        <button
          type="button"
          onClick={() => switchTo(null)}
          className="rounded-md border border-amber-600 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
        >
          Go to {current.name}
        </button>
      )}
    </div>
  );
}

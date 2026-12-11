/**
 * Server-state hooks. Every mutation invalidates the affected board plus the
 * list, so the admin dashboard counts stay honest after an approval.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AccessEntry,
  AccessLogRow,
  ActiveNomination,
  BoardDetail,
  BoardFoldersResponse,
  BlueprintStatus,
  BoardSummary,
  CheckResult,
  ClosedBoardRecord,
  DashboardCounts,
  FacultyAuditRow,
  FacultyMember,
  FacultyOverride,
  SessionUser,
  ExamSession,
  SessionsResponse,
  SimulatedEmail,
} from '@shared/types';
import type { CheckType } from '@shared/constants/folder-spec';
import type { SaveFacultyOverrideInput, SetCampusesInput } from '@shared/schemas/faculty';
import type { SaveAccessInput } from '@shared/schemas/access';
import type { SetBoardDetailsInput } from '@shared/schemas/board';
import type { CreateSessionInput, UpdateSessionInput } from '@shared/schemas/session';
import { api, setChosenSession } from './api';
import { queryKeys } from './query-keys';

interface BoardListResponse {
  boards: BoardSummary[];
  counts: DashboardCounts;
}

interface BoardDetailResponse {
  board: BoardDetail;
  faculty: FacultyMember[];
}

/** One department's override picture — see server/routes/faculty.ts. */
export interface FacultyOverridesResponse {
  department: string;
  /** Straight from the Faculty tab, overrides not applied. */
  baseFaculty: FacultyMember[];
  overrides: FacultyOverride[];
  /** What HoDs in this department currently see in their picker. */
  effective: FacultyMember[];
}

/**
 * The current session, or `null` when nobody is signed in.
 *
 * `null` is a real answer here, not an error — it is what the app renders the
 * sign-in screen from. Only a genuine failure (network, 500) rejects.
 */
export function useSession() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api.getSession<SessionUser>('/me'),
    staleTime: Infinity,
    retry: false,
  });
}

export function useBoards() {
  return useQuery({
    queryKey: queryKeys.boards,
    queryFn: () => api.get<BoardListResponse>('/boards'),
  });
}

/** Admin: closed boards, with their de-share and acknowledgement emails. */
export function useClosedBoards() {
  return useQuery({
    queryKey: queryKeys.closedBoards,
    queryFn: () => api.get<{ boards: ClosedBoardRecord[] }>('/boards/closed'),
  });
}

export function useBoard(boardId: string | null) {
  return useQuery({
    queryKey: queryKeys.board(boardId ?? ''),
    queryFn: () => api.get<BoardDetailResponse>(`/boards/${boardId}`),
    enabled: Boolean(boardId),
  });
}

/**
 * Drive checks are slow even against real Drive, so they run only when the
 * user asks — `enabled` stays false until a board is chosen.
 */
export function useCheck(boardId: string | null, type: CheckType) {
  return useQuery({
    queryKey: queryKeys.check(boardId ?? '', type),
    queryFn: () =>
      api.get<CheckResult>(`/checks/${type}?boardId=${encodeURIComponent(boardId!)}`),
    enabled: Boolean(boardId),
    staleTime: 60_000,
  });
}

// ── Faculty overrides (admin) ────────────────────────────────────────

export function useFacultyDepartments() {
  return useQuery({
    queryKey: queryKeys.faculty.departments,
    queryFn: () => api.get<{ departments: string[] }>('/faculty/departments'),
    staleTime: 15 * 60_000, // Near-static, same as the catalogue cache.
  });
}

export function useFacultyOverrides(department: string | null) {
  return useQuery({
    queryKey: queryKeys.faculty.overrides(department ?? ''),
    queryFn: () =>
      api.get<FacultyOverridesResponse>(
        `/faculty/overrides?department=${encodeURIComponent(department!)}`,
      ),
    enabled: Boolean(department),
  });
}

/**
 * Campus autofill for the add-faculty form. Disabled until the caller has
 * something to look up, so typing doesn't fire a request per keystroke.
 */
export function useCampusLookup(name: string, email: string) {
  return useQuery({
    queryKey: queryKeys.faculty.campus(name, email),
    queryFn: () => {
      const params = new URLSearchParams();
      if (name) params.set('name', name);
      if (email) params.set('email', email);
      return api.get<{ campus: string | null }>(`/faculty/campus?${params}`);
    },
    enabled: Boolean(name || email),
    staleTime: Infinity,
  });
}

/**
 * Both override mutations return the fresh department snapshot, so we seed the
 * cache with it instead of refetching. Board queries are invalidated too:
 * `listFaculty` applies overrides, so a HoD's picker changes as a result.
 */
function useOverrideMutation<TInput>(
  mutationFn: (input: TInput) => Promise<FacultyOverridesResponse>,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,
    onSuccess: (snapshot) => {
      queryClient.setQueryData(
        queryKeys.faculty.overrides(snapshot.department),
        snapshot,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

export const useSaveFacultyOverride = () =>
  useOverrideMutation((input: SaveFacultyOverrideInput) =>
    api.post<FacultyOverridesResponse>('/faculty/overrides', input),
  );

/**
 * A department's override history, including overrides later removed —
 * fetched only once the History panel is actually opened (`enabled`), since
 * most admin visits never need it.
 */
export function useFacultyAuditLog(department: string | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.faculty.audit(department ?? ''),
    queryFn: () =>
      api.get<{ history: FacultyAuditRow[] }>(
        `/faculty/audit?department=${encodeURIComponent(department!)}`,
      ),
    enabled: Boolean(department) && enabled,
  });
}

/**
 * Heads-up check fired right when an admin clicks Exclude — not an eager
 * per-row query, since most faculty are never mid-exclude at once.
 */
export function checkActiveNominations(department: string, email: string) {
  return api.get<{ nominations: ActiveNomination[] }>(
    `/faculty/nominations?department=${encodeURIComponent(department)}&email=${encodeURIComponent(email)}`,
  );
}

export const useDeleteFacultyOverride = () =>
  useOverrideMutation((input: { department: string; email: string }) =>
    api.del<FacultyOverridesResponse>(
      `/faculty/overrides?department=${encodeURIComponent(input.department)}&email=${encodeURIComponent(input.email)}`,
    ),
  );

// ── Faculty campuses ──────────────────────────────────────────────────

/** One person on the campus page — see server/routes/faculty.ts. */
export interface FacultyDirectoryEntry {
  email: string;
  name: string;
  departments: string[];
  campus: string;
  suggestedCampus: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

export function useFacultyCampuses() {
  return useQuery({
    queryKey: queryKeys.faculty.campuses,
    queryFn: () => api.get<{ people: FacultyDirectoryEntry[] }>('/faculty/campuses'),
  });
}

export function useSetCampuses() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: SetCampusesInput) =>
      api.post<{ changed: number; people: FacultyDirectoryEntry[] }>('/faculty/campuses', input),
    onSuccess: ({ people }) => {
      queryClient.setQueryData(queryKeys.faculty.campuses, { people });
      // Campuses show in the HoD's picker and the override tables.
      void queryClient.invalidateQueries({ queryKey: ['faculty', 'overrides'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

// ── Gmail sending ─────────────────────────────────────────────────────

export interface MailStatus {
  sender: string;
  connected: boolean;
  account: string | null;
  connectedBy: string | null;
  connectedAt: string | null;
  /** Drive allowed too — needed for the final-submission copy. */
  drive?: boolean;
}

export function useMailStatus() {
  return useQuery({
    queryKey: ['mail', 'status'],
    queryFn: () => api.get<MailStatus>('/mail/status'),
  });
}

/**
 * The test portal's Email Outbox (MAIL_SIMULATE). `enabled` is false on the
 * live portal, which has no outbox. An HoD gets only the emails addressed
 * to them. Refreshes every few seconds so an email
 * appears soon after the action that sent it.
 */
export function useMailOutbox(enabled = true) {
  return useQuery({
    queryKey: ['mail', 'outbox'],
    queryFn: () => api.get<{ enabled: boolean; emails: SimulatedEmail[] }>('/outbox'),
    enabled,
    refetchInterval: (query) => (query.state.data?.enabled ? 5000 : false),
  });
}

export function useClearMailOutbox() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ cleared: number }>('/outbox/clear'),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['mail', 'outbox'] }),
  });
}

export function useDisconnectMail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ connected: false }>('/mail/disconnect'),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['mail', 'status'] }),
  });
}

// ── Users & Access ────────────────────────────────────────────────────

/** The whole sign-in list — see server/routes/access.ts. */
export interface AccessListResponse {
  users: AccessEntry[];
  /** Suggestions for the department picker, not an exhaustive list. */
  departments: string[];
  /** The institute Google domain; only its addresses can sign in. */
  domain: string;
}

export function useAccessList() {
  return useQuery({
    queryKey: queryKeys.access.list,
    queryFn: () => api.get<AccessListResponse>('/access'),
  });
}

/** Fetched only once the History panel is opened. */
export function useAccessHistory(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.access.history,
    queryFn: () => api.get<{ history: AccessLogRow[] }>('/access/history'),
    enabled,
  });
}

function useAccessMutation<TInput>(
  mutationFn: (input: TInput) => Promise<AccessListResponse>,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn,
    onSuccess: (snapshot) => {
      queryClient.setQueryData(queryKeys.access.list, snapshot);
      void queryClient.invalidateQueries({ queryKey: queryKeys.access.history });
    },
  });
}

export const useSaveAccess = () =>
  useAccessMutation((input: SaveAccessInput) =>
    api.post<AccessListResponse>('/access', input),
  );

export const useRemoveAccess = () =>
  useAccessMutation((email: string) =>
    api.del<AccessListResponse>(`/access?email=${encodeURIComponent(email)}`),
  );

/**
 * Shared mutation wiring. On success we refresh both the detail and the list;
 * on a 409 the caller surfaces "someone else changed this" and the refetch
 * hands the user the current version (docs §7).
 */
function useBoardMutation<TInput>(
  boardId: string,
  path: string,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: TInput) =>
      api.post<{ board: BoardDetail }>(`/boards/${boardId}/${path}`, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

export const useSubmitConstitution = (boardId: string) =>
  useBoardMutation<{ facultyEmails: string[]; version: number }>(
    boardId,
    'constitution',
  );

export const useApproveBoard = (boardId: string) =>
  useBoardMutation<{ version: number; password: string }>(boardId, 'approve');

export const useRejectBoard = (boardId: string) =>
  useBoardMutation<{ reason: string; version: number }>(boardId, 'reject');

export const useOfferDates = (boardId: string) =>
  useBoardMutation<{ dates: string[]; version: number }>(boardId, 'dates');

export const useConfirmSchedule = (boardId: string) =>
  useBoardMutation<{ dates: string[]; time: string; numberOfDays: number; version: number }>(
    boardId,
    'schedule',
  );

export function useNotifyAdmin(boardId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      api.post<{ success: boolean; message: string }>(`/boards/${boardId}/notify-admin`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/** Admin: flag the post-QPSB files for correction (board must be Locked). */
export const useRequestChanges = (boardId: string) =>
  useBoardMutation<{ version: number }>(boardId, 'request-changes');

/** HoD: confirm the flagged corrections are done, notifying admin. */
export const useAcknowledgeChanges = (boardId: string) =>
  useBoardMutation<{ version: number }>(boardId, 'changes-incorporated');

/** Admin: close the board after the QPSB session — revokes Drive access. Irreversible. */
/** What de-sharing a closed board's Drive folder did — see routes/boards.ts. */
export type DeshareOutcome =
  | { ok: true; folderName: string; removed: string[]; failed: { who: string; reason: string }[] }
  | { ok: false; error: string };

export function useCloseBoard(boardId: string) {
  return useDeshareMutation<{ version: number }>(boardId, 'close');
}

/** Retries de-sharing a closed board's folder. */
export function useDeshareFolder(boardId: string) {
  return useDeshareMutation<void>(boardId, 'deshare');
}

function useDeshareMutation<TInput>(boardId: string, path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) =>
      api.post<{ board: BoardDetail; deshare: DeshareOutcome }>(`/boards/${boardId}/${path}`, input ?? {}),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/**
 * Admin: send the appointment letter to the chairperson and members.
 *
 * Changes no board state, so nothing is invalidated. It resolves with
 * `sent: false` and a reason rather than throwing when the mail could not go
 * out — in development that is the normal path, and it is information, not an
 * error.
 */
export interface AppointmentEmailResult {
  sent: boolean;
  recipients: string[];
  message: string;
  /** Present on a "Check letter" dry run: nothing was sent. */
  checked?: boolean;
  ready?: boolean;
  /** The letter exactly as it would be sent — shown by "Check letter". */
  preview?: { to: string; cc: string[]; subject: string; html: string } | null;
}

/**
 * Admin: "Lock folder" — the board's Drive folder becomes view-only for its
 * editors; on an overdue board, everyone's access is removed instead.
 */
export function useLockFolder(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{
        board: BoardDetail;
        lock?: { folderName: string; changed: string[]; failed: { who: string; reason: string }[] };
        removal?: { folderName: string; removed: { who: string }[]; failed: { who: string; reason: string }[] };
      }>(`/boards/${boardId}/lock-folder`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/** Admin: "Revoke access" — everyone but the office loses access to the folder now. No email. */
export function useRevokeAccess(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{
        board: BoardDetail;
        removal: { folderName: string; removed: { who: string }[]; failed: { who: string; reason: string }[] };
      }>(`/boards/${boardId}/revoke-access`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/**
 * Admin: unlock — restores edit access to exactly those the lock changed, or
 * shares the folder again with exactly those the overdue rule removed.
 */
export function useUnlockFolder(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{
        board: BoardDetail;
        unlock: { restored: string[]; failed: { who: string; reason: string }[] };
      }>(`/boards/${boardId}/unlock-folder`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

// ── Blueprint Management ──────────────────────────────────────────────

export interface BlueprintRow {
  rowNumbers: number[];
  link: { text: string; url: string } | null;
  cells: Record<string, string>;
  edited: string;
  certified: string;
}

export function useBlueprintQpsbs() {
  return useQuery({
    queryKey: ['blueprints', 'qpsbs'],
    queryFn: () => api.get<{ qpsbs: string[] }>('/blueprints/qpsbs'),
  });
}

export function useBlueprints(qpsb: string | null) {
  return useQuery({
    queryKey: ['blueprints', 'rows', qpsb ?? ''],
    queryFn: () =>
      api.get<{ qpsb: string; rows: BlueprintRow[] }>(`/blueprints?qpsb=${encodeURIComponent(qpsb!)}`),
    enabled: Boolean(qpsb),
  });
}

/** Saves Edited / Certified to the sheet and updates the row in place. */
export function useSaveBlueprint(qpsb: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { qpsb: string; rowNumber: number; field: 'edited' | 'certified'; value: 'Yes' | 'No' }) =>
      api.post<{ value: string }>('/blueprints', input),
    onSuccess: ({ value }, input) => {
      queryClient.setQueryData<{ qpsb: string; rows: BlueprintRow[] }>(
        ['blueprints', 'rows', qpsb],
        (old) =>
          old && {
            ...old,
            rows: old.rows.map((r) =>
              r.rowNumbers[0] === input.rowNumber ? { ...r, [input.field]: value } : r,
            ),
          },
      );
    },
  });
}

/** Admin: saves a board agreed outside the portal as Scheduled. Sends no email. */
export function useSetBoardDetails(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SetBoardDetailsInput) =>
      api.post<{ board: BoardDetail }>(`/boards/${boardId}/details`, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/**
 * The File Checker's Blueprint column: each course's blueprint status, read
 * from the Blueprint folder as the old portal did. Its own request.
 */
export function useBlueprintStatus(boardId: string) {
  return useQuery({
    queryKey: ['check', boardId, 'blueprint'],
    queryFn: () =>
      api.get<{ configured: boolean; statuses: Record<string, BlueprintStatus> }>(
        `/checks/blueprint?boardId=${encodeURIComponent(boardId)}`,
      ),
  });
}

/** Admin: make the final-submission copy afresh (replacing an earlier one). */
export function useCopyFinalSubmission(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ board: BoardDetail }>(`/boards/${boardId}/final-copy`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/** Admin: reopen the board for the HoD to constitute again. No email. */
export function useReopenBoard(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { version: number }) =>
      api.post<{ board: BoardDetail }>(`/boards/${boardId}/reopen`, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

/** Admin: change only the board's members — status, dates and time stay. No email. */
export function useEditMembers(boardId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { version: number; facultyEmails: string[] }) =>
      api.post<{ board: BoardDetail }>(`/boards/${boardId}/members`, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards });
    },
  });
}

export interface ReminderPreview {
  enabled: boolean;
  day: string;
  items: {
    boardId: string;
    department: string;
    kind: 'due-today' | 'overdue';
    dueDate: string;
    daysOverdue: number;
    hodEmail: string | null;
    hodName: string | null;
    outcome: string;
  }[];
}

/** Admin: who today's deadline check would remind. Never sends. */
export function useReminderPreview() {
  return useQuery({
    queryKey: ['reminders', 'preview'],
    queryFn: () => api.get<ReminderPreview>('/boards/reminders/preview'),
  });
}

/** Runs every appointment-letter check without sending anything. */
export function useCheckAppointmentEmail(boardId: string) {
  return useMutation({
    mutationFn: () =>
      api.post<AppointmentEmailResult>(`/boards/${boardId}/appointment-email?check=1`),
  });
}

/** Sends the letter — as generated, or the office's edited subject and body. */
export function useSendAppointmentEmail(boardId: string) {
  return useMutation({
    mutationFn: (edited?: { subject: string; html: string }) =>
      api.post<AppointmentEmailResult>(`/boards/${boardId}/appointment-email`, edited ?? {}),
  });
}


// ── Exam sessions ─────────────────────────────────────────────────────

/** Which sessions this person can see, which one HoDs see, and which one they are in. */
export function useExamSessions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.sessions,
    queryFn: () => api.get<SessionsResponse>('/sessions'),
    staleTime: 60_000,
    enabled,
  });
}

/**
 * Whether the session the portal is showing has blueprints — it does when it
 * was given a Blueprint folder (a supplementary exam, for one, has none).
 * `undefined` while the sessions are still loading.
 */
export function useSessionHasBlueprints(): boolean | undefined {
  const { data } = useExamSessions();
  if (!data) return undefined;
  return Boolean(activeSession(data)?.blueprintFolderId);
}

/** The exam session the portal is showing; `undefined` while loading or if there is none. */
export function useActiveExamSession(): ExamSession | undefined {
  const { data } = useExamSessions();
  return data ? activeSession(data) : undefined;
}

function activeSession(data: SessionsResponse): ExamSession | undefined {
  return data.sessions.find((s) => s.id === data.activeId);
}

/**
 * Everything but who is signed in belongs to one session, so a change of
 * session drops it all and refetches — never shows one session's boards
 * under another's name while the new ones load.
 */
function useResetSessionData() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.resetQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.me[0] });
}

/** Admins: work in another session. `null` follows the current one. */
export function useSwitchSession() {
  const reset = useResetSessionData();
  return (id: string | null) => {
    setChosenSession(id);
    void reset();
  };
}

function useSessionMutation<TInput, TResult extends SessionsResponse>(
  mutationFn: (input: TInput) => Promise<TResult>,
) {
  const reset = useResetSessionData();
  return useMutation({ mutationFn, onSuccess: () => void reset() });
}

export const useCreateSession = () =>
  useSessionMutation((input: CreateSessionInput) =>
    api.post<SessionsResponse & { saved: string; boards: number | null }>('/sessions', input),
  );

export const useUpdateSession = () =>
  useSessionMutation(({ id, ...input }: UpdateSessionInput & { id: string }) =>
    api.post<SessionsResponse & { saved: string; boards: number | null }>(
      `/sessions/${encodeURIComponent(id)}`,
      input,
    ),
  );

/** Admin: rewrite the active session's QPSB_Folder tab now. Changes no board. */
export function useRewriteQpsbFolderSheet() {
  return useMutation({
    mutationFn: () => api.post<{ rows: number }>('/boards/qpsb-folder-sheet'),
  });
}

export const useMakeSessionCurrent = () =>
  useSessionMutation((id: string) =>
    api.post<SessionsResponse>(`/sessions/${encodeURIComponent(id)}/current`),
  );

/**
 * Admin: the active session's "Create board folders" run. Polled while it is
 * running, so the progress moves without a reload.
 */
export function useBoardFolders() {
  return useQuery({
    queryKey: ['board-folders'],
    queryFn: () => api.get<BoardFoldersResponse>('/board-folders'),
    refetchInterval: (query) => (query.state.data?.run?.status === 'running' ? 2000 : false),
  });
}

/** Admin: start creating the active session's board folders in Drive. Shares nothing, emails no one. */
export function useStartBoardFolders() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<BoardFoldersResponse>('/board-folders'),
    onSuccess: (data) => queryClient.setQueryData(['board-folders'], data),
  });
}

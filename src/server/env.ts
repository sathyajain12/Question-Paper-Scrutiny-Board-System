import type { ExamSession, SessionUser } from '@shared/types';
import type { AccessList } from './durable-objects/access-list';
import type { BoardStore } from './durable-objects/board-store';
import type { FinalCopyJob } from './durable-objects/final-copy-job';
import type { BoardFolderJob } from './durable-objects/board-folder-job';

/** Bindings declared in wrangler.jsonc, plus per-request context. */
export interface Env {
  Bindings: {
    ASSETS: Fetcher;
    CACHE: KVNamespace;
    BOARD_LOCK: DurableObjectNamespace;
    /** Singleton support desk — live HoD ↔ admin chat and presence. */
    SUPPORT_CHAT: DurableObjectNamespace;
    /** Singleton sign-in list, managed from the Users & Access page. */
    ACCESS_LIST: DurableObjectNamespace<AccessList>;
    /** Board progress, overrides, campuses and audit — the workbook stays read-only. */
    BOARD_STORE: DurableObjectNamespace<BoardStore>;
    /** One per board: its final-submission copy, run in batches. */
    FINAL_COPY_JOB: DurableObjectNamespace<FinalCopyJob>;
    /** One per exam session: "Create board folders", run in batches. */
    BOARD_FOLDER_JOB: DurableObjectNamespace<BoardFolderJob>;

    // vars
    /**
     * Configured administrators — comma-separated. Always admins, and not
     * editable from the portal, so the office can never be locked out.
     */
    ADMIN_EMAILS: string;
    /**
     * "true" turns on the daily deadline reminder emails. Anything else keeps
     * them off — the daily job then only logs what it would have sent.
     */
    REMINDERS_ENABLED: string;
    /**
     * "true" turns on the automatic folder access: all access removed once a
     * scheduled board's files are overdue (server/folder-access/schedule.ts).
     * Anything else: off.
     */
    FOLDER_ACCESS_SCHEDULE: string;
    /**
     * "true" emails the HoD and members when their folder access is removed
     * for being overdue (notifyAccessRevoked). Anything else: only logged.
     */
    REVOKE_EMAIL_ENABLED: string;
    /**
     * The office's Drive folder that each board's "5) Final Submission" folder is
     * copied into when the HoD submits (folder ID or URL). Empty: no copy.
     */
    FINAL_COPY_FOLDER_ID: string;
    /**
     * Secret (`wrangler secret put APPROVE_PASSWORD`): the password an admin
     * must enter to approve a constitution. Unset: approving is refused.
     */
    APPROVE_PASSWORD?: string;
    /**
     * The Drive folder of blueprint spreadsheets (one per course, named from
     * its course code) that the File Checker's Blueprint column reads.
     * Folder ID or URL; empty: the column is not shown.
     */
    BLUEPRINT_FOLDER_ID: string;
    /** The Gmail account notifications are sent from, once connected in the portal. */
    MAIL_SENDER: string;
    /**
     * Where board data comes from: `"sheets"` (live workbook) or
     * `"fixtures"` (in-memory sample data).
     *
     * This controls the **data source only**. Authentication is always real
     * Google OIDC — the flag it replaced, DEV_MODE, also switched off auth,
     * which meant one wrong variable exposed an admin console.
     */
    DATA_SOURCE: 'sheets' | 'fixtures' | string;
    /**
     * Fixtures only: "true" starts every sample board blank — Not Submitted,
     * no members, dates or history — for testing the workflow end to end.
     * Ignored on the live workbook.
     */
    FIXTURES_BLANK?: string;
    /**
     * Fixtures only: "true" records every email in the portal's Email Outbox
     * (admin page) instead of sending it — nothing reaches Gmail. Ignored on
     * the live workbook, so it can never swallow real notifications.
     */
    MAIL_SIMULATE?: string;
    GOOGLE_WORKSPACE_DOMAIN: string;

    // ── Per exam session ──────────────────────────────────────────────
    // Not set in wrangler.jsonc. Each request (and each scheduled run) is
    // answered from one exam session, and server/sessions fills these from
    // it — so the code below this seam reads them exactly as it always has.
    // SPREADSHEET_ID, DRIVE_ROOT_FOLDER_ID, FINAL_COPY_FOLDER_ID,
    // BLUEPRINT_FOLDER_ID and EXAM_PERIOD are filled the same way.

    /** The exam session this request belongs to. Board progress is filed under it. */
    QPSB_SESSION_ID?: string;
    /** Sheet1 column naming each course's board — "QPSB" unless the session says otherwise. */
    QPSB_COLUMN?: string;
    SPREADSHEET_ID: string;
    DRIVE_ROOT_FOLDER_ID: string;
    /** Where the support desk emails unanswered threads. Placeholder until set. */
    SUPPORT_NOTIFY_EMAIL: string;
    /**
     * Who in the office hears about board activity — comma-separated. The
     * first address is written to, the rest are copied. Falls back to
     * SUPPORT_NOTIFY_EMAIL when unset.
     */
    ADMIN_NOTIFY_EMAILS: string;
    /** Absolute base URL used for the "open the portal" links in emails. */
    PORTAL_URL: string;
    /** e.g. "April 2026" — appended to email subjects. Optional. */
    EXAM_PERIOD: string;

    // secrets — `wrangler secret put`
    /**
     * Unlocks the temporary demo sign-in at /api/auth/demo. Only honoured
     * while DATA_SOURCE is fixtures; unset means the route does not exist.
     * Remove once Google sign-in is configured.
     */
    DEMO_ACCESS_KEY: string;

    // secrets — `wrangler secret put`
    GOOGLE_OAUTH_CLIENT_ID: string;
    GOOGLE_OAUTH_CLIENT_SECRET: string;
    GOOGLE_SA_EMAIL: string;
    GOOGLE_SA_PRIVATE_KEY: string;
    SESSION_SIGNING_KEY: string;
    RESEND_API_KEY: string;
  };
  Variables: {
    /** Set by requireSession. Authority comes from here — never from the body. */
    user: SessionUser;
    /** Set by withExamSession: the exam session this request is answered from. */
    examSession?: ExamSession;
  };
}

/**
 * Drive folder conventions, in one place.
 *
 * These names were magic strings scattered through the old HTML, and the UI
 * label drifted from the folder name in at least one case ("Scrutinized
 * Synopsis" was rendered for the folder actually named "Final Synopsis").
 * Verify each `folderName` against real Drive folders before Phase 4.
 */

export interface FolderSpec {
  /** Stable key used in API payloads and as the React column key. */
  key: string;
  /** Exact folder name in Google Drive. */
  folderName: string;
  /** Column heading shown to users. */
  label: string;
  /**
   * Informational folders are counted but never marked missing;
   * required folders drive the red/green status.
   */
  required: boolean;
}

/**
 * Tab 2 — Pre-QPSB check.
 *
 * Syllabus, QP Pattern and Model QP were dropped on request. They were
 * always the odd ones out here: reference material the department supplies
 * once, not a per-course deliverable, which is why the Apps Script portal
 * counted every file in them rather than matching on course code. Showing
 * them in a per-course matrix invited the reading that each course was
 * missing its own copy.
 *
 * Their Drive folders are untouched — this only removes them from the check.
 */
export const PRE_QPSB_FOLDERS: FolderSpec[] = [
  { key: 'rawQp', folderName: '4) Raw QP', label: 'Raw QP', required: true },
  { key: 'rawSynopsis', folderName: '5) Raw Synopsis', label: 'Raw Synopsis', required: true },
  { key: 'formattedQp', folderName: '6) Formatted QP', label: 'Formatted QP', required: true },
];

/**
 * The folder the post-QPSB subfolders live in, inside each board's folder.
 * Matched ignoring the leading "7) " the Apps Script portal numbered it with.
 */
export const POST_QPSB_PARENT_FOLDER = 'Final Submission - Folder for online QPSB';

/** Tab 2 — Post-QPSB check. All four are required. */
export const POST_QPSB_FOLDERS: FolderSpec[] = [
  { key: 'wordTrack', folderName: 'Word track', label: 'Word Track', required: true },
  { key: 'finalSynopsis', folderName: 'Final Synopsis', label: 'Scrutinised Synopsis', required: true },
  { key: 'wordMaster', folderName: 'Word Master', label: 'Word Master', required: true },
  { key: 'pdfMaster', folderName: 'PDF Master', label: 'PDF Master', required: true },
];

/*
 * A board folder as the portal creates it (Exam Sessions → Create board
 * folders; server/folder-access/board-folders.ts):
 *
 *   DUG-QPSB-ECON/
 *     1) Raw QP   2) Formatted QP   3) Raw Synopsis
 *     4) Final Submission - Folder for online QPSB/  (the four POST_QPSB_FOLDERS)
 *     5) QPSB-Instructions and Guidelines for Reference/  (copied guidelines)
 *     the session's template documents, and a blank "7) Change Required"
 *
 * Existing folders are matched ignoring the number and case, like every other
 * lookup, so a folder numbered differently is kept rather than duplicated.
 */
export const FINAL_SUBMISSION_FOLDER = `4) ${POST_QPSB_PARENT_FOLDER}`;
export const GUIDELINES_FOLDER = '5) QPSB-Instructions and Guidelines for Reference';
export const BOARD_SUBFOLDERS = [
  '1) Raw QP',
  '2) Formatted QP',
  '3) Raw Synopsis',
  FINAL_SUBMISSION_FOLDER,
  GUIDELINES_FOLDER,
];
export const CHANGE_REQUIRED_DOC = '7) Change Required';

export type CheckType = 'pre' | 'post';

export function foldersFor(type: CheckType): FolderSpec[] {
  return type === 'pre' ? PRE_QPSB_FOLDERS : POST_QPSB_FOLDERS;
}

/** Max concurrent Drive requests when fanning out across courses (§9). */
export const DRIVE_FANOUT_CONCURRENCY = 8;

/** The Drive contract, kept separate so mock and live share one interface. */
import type { CheckResult, RemovedPermission } from '@shared/types';
import type { CheckType } from '@shared/constants/folder-spec';

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  webViewLink?: string;
}

export interface DriveRepo {
  /** Children of a folder, one files.list call with a tight `fields` mask. */
  listChildren(folderId: string): Promise<DriveFile[]>;

  /** Fans out across every course in the board, capped concurrency. */
  runCheck(boardId: string, type: CheckType): Promise<CheckResult>;

  /**
   * Store-only streamed ZIP (docs §9). Never buffer the archive in memory —
   * a Worker has ~128 MB and the old base64 approach cannot be ported.
   */
  streamArchive(boardId: string): Promise<ReadableStream<Uint8Array>>;

  /**
   * De-shares the board's folder once the board is closed: removes every
   * person, group and link that can open it, except the addresses in `keep`
   * (the office and the portal's own account) and the folder's owner.
   */
  revokeAccess(boardId: string, keep: string[]): Promise<DeshareResult>;

  /**
   * "Lock folder": everyone who can EDIT the board's folder becomes a viewer,
   * except the addresses in `keep` and the owner. Nobody loses access.
   */
  restrictToView(boardId: string, keep: string[]): Promise<LockResult>;

  /** The board's folder as recorded in QPSB_Folder (column D), else the root's. */
  boardFolder(boardId: string): Promise<{ id: string; name: string }>;

  /** Unlock: turns exactly these permissions back into editors. */
  restoreEditors(folderId: string, editors: { permissionId: string; who: string }[]): Promise<UnlockResult>;

  /**
   * Overdue: removes everyone's access to the board's folder — editors and
   * viewers alike — except `keep` and the owner. `wasEditor` lists the
   * permissions a portal lock turned into viewers, recorded as editors so a
   * restore gives them edit back.
   */
  removeAccess(boardId: string, keep: string[], wasEditor: string[]): Promise<RemovalResult>;

  /** Shares the folder again with exactly what was removed. Sends no email. */
  restoreAccess(folderId: string, removed: RemovedPermission[]): Promise<UnlockResult>;
}

export interface RemovalResult {
  folderId: string;
  folderName: string;
  removed: RemovedPermission[];
  failed: { who: string; reason: string }[];
}

export interface UnlockResult {
  /** Who got edit access back. */
  restored: string[];
  failed: { who: string; reason: string }[];
}

export interface LockResult {
  folderId: string;
  folderName: string;
  /** The permissions the lock changed — what unlocking restores. */
  editors: { permissionId: string; who: string }[];
  /** Who went from editor to viewer. */
  changed: string[];
  failed: { who: string; reason: string }[];
}

export interface DeshareResult {
  folderName: string;
  /** Who lost access — emails, or "anyone with the link" / "everyone at <domain>". */
  removed: string[];
  /** Who could not be removed, and why (usually access inherited from a parent folder). */
  failed: { who: string; reason: string }[];
}

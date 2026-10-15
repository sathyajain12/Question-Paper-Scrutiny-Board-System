/**
 * Reopening a board for re-constitution, stated once — used by both
 * repositories and the one-time reopen in the BoardStore.
 *
 * Back to Not Submitted, so the HoD constitutes the board afresh: the member
 * list is emptied (the picker opens with nobody ticked). Kept: the
 * chairperson, the campuses and every folder-access record (who was locked
 * out or removed — reopening never changes Drive). Cleared: members,
 * approval, offered and chosen dates, time, number of days, "files complete"
 * and "changes requested".
 */
import type { BoardDate, BoardStatus, FacultyMember } from '@shared/types';

interface Reopenable {
  status: BoardStatus;
  members: FacultyMember[];
  availableDates: BoardDate[];
  sessionTime: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  actionBy: string | null;
  actionAt: string | null;
  rejectionReason: string | null;
  changesRequested: boolean;
  filesCompleteAt: string | null;
  numberOfDays?: number | null;
}

export function reopen(board: Reopenable): void {
  board.status = 'NotSubmitted';
  board.members = [];
  board.availableDates = [];
  board.sessionTime = null;
  board.submittedBy = null;
  board.submittedAt = null;
  board.actionBy = null;
  board.actionAt = null;
  board.rejectionReason = null;
  board.changesRequested = false;
  board.filesCompleteAt = null;
  board.numberOfDays = null;
}

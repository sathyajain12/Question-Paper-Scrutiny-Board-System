/**
 * The final-submission copy, run against an in-memory Drive — nothing real
 * is read, copied or trashed.
 */
import { describe, expect, it } from 'vitest';
import { copyFinalSubmission, copyStep, finalCopyDue, newCopyState, type CopyDrive, type DriveItem } from './final-copy';

const FOLDER = 'application/vnd.google-apps.folder';

/** A tiny Drive: items by id, each with a parent; records what was trashed. */
function fakeDrive(seed: { id: string; name: string; parent: string; folder?: boolean }[]) {
  const items = new Map(seed.map((s) => [s.id, { ...s, trashed: false }]));
  let next = 1;
  const drive: CopyDrive & { tree(id: string, depth?: number): string[] } = {
    async list(folderId) {
      return [...items.values()]
        .filter((i) => i.parent === folderId && !i.trashed)
        .map((i): DriveItem => ({ id: i.id, name: i.name, mimeType: i.folder ? FOLDER : 'application/pdf' }));
    },
    async createFolder(name, parentId) {
      const id = `new-${next++}`;
      items.set(id, { id, name, parent: parentId, folder: true, trashed: false });
      return id;
    },
    async copyFile(fileId, name, parentId) {
      if (!items.has(fileId)) throw new Error('missing source');
      const id = `new-${next++}`;
      items.set(id, { id, name, parent: parentId, folder: false, trashed: false });
    },
    async trash(id) {
      items.get(id)!.trashed = true;
    },
    // "Name/" for folders, indented by depth — the layout as text.
    tree(id, depth = 0) {
      return [...items.values()]
        .filter((i) => i.parent === id && !i.trashed)
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((i) => [
          `${'  '.repeat(depth)}${i.name}${i.folder ? '/' : ''}`,
          ...(i.folder ? drive.tree(i.id, depth + 1) : []),
        ]);
    },
  };
  return { drive, items };
}

const BOARD_FOLDER = [
  { id: 'raw', name: '4) Raw QP', parent: 'board', folder: true },
  { id: 'raw1', name: 'UECO-701 raw.docx', parent: 'raw' },
  { id: 'final', name: '5) Final Submission - Folder for online QPSB', parent: 'board', folder: true },
  { id: 'wt', name: 'Word track', parent: 'final', folder: true },
  { id: 'wm', name: 'Word Master', parent: 'final', folder: true },
  { id: 'pm', name: 'PDF Master', parent: 'final', folder: true },
  { id: 'fs', name: 'Final Synopsis', parent: 'final', folder: true },
  { id: 'f1', name: 'UECO-701 track.docx', parent: 'wt' },
  { id: 'f2', name: 'UECO-701 master.docx', parent: 'wm' },
  { id: 'f3', name: 'UECO-701.pdf', parent: 'pm' },
  { id: 'f4', name: 'UECO-702.pdf', parent: 'pm' },
  { id: 'f5', name: 'UECO-701 synopsis.docx', parent: 'fs' },
];

describe('copyFinalSubmission', () => {
  it('copies the "5) Final Submission" folder — subfolders and files — under a folder named after the board', async () => {
    const { drive } = fakeDrive(BOARD_FOLDER);
    const result = await copyFinalSubmission(drive, 'board', 'office', 'DUG-QPSB-ECON');

    expect(drive.tree('office')).toEqual([
      'DUG-QPSB-ECON/',
      '  5) Final Submission - Folder for online QPSB/',
      '    Final Synopsis/',
      '      UECO-701 synopsis.docx',
      '    PDF Master/',
      '      UECO-701.pdf',
      '      UECO-702.pdf',
      '    Word Master/',
      '      UECO-701 master.docx',
      '    Word track/',
      '      UECO-701 track.docx',
    ]);
    expect(result.files).toBe(5);
    expect(result.folders).toBe(6); // board folder, Final Submission, and its 4 subfolders
    // Nothing outside "5) Final Submission" is copied.
    expect(drive.tree('office').join('\n')).not.toContain('Raw QP');
  });

  it('replaces an earlier copy of the same board, and leaves other boards alone', async () => {
    const { drive } = fakeDrive([
      ...BOARD_FOLDER,
      { id: 'old', name: 'DUG-QPSB-ECON', parent: 'office', folder: true },
      { id: 'oldfile', name: 'stale.pdf', parent: 'old' },
      { id: 'other', name: 'DUG-QPSB-PHY', parent: 'office', folder: true },
    ]);
    await copyFinalSubmission(drive, 'board', 'office', 'DUG-QPSB-ECON');
    const top = drive.tree('office').filter((l) => !l.startsWith(' '));
    expect(top).toEqual(['DUG-QPSB-ECON/', 'DUG-QPSB-PHY/']);
    expect(drive.tree('office').join('\n')).not.toContain('stale.pdf');
  });

  it('says so clearly when the board has no "5) Final Submission" folder', async () => {
    const { drive } = fakeDrive(BOARD_FOLDER.filter((i) => i.parent !== 'final' && i.id !== 'final'));
    await expect(copyFinalSubmission(drive, 'board', 'office', 'DUG-QPSB-ECON')).rejects.toThrow(
      /No "5\) Final Submission - Folder for online QPSB" folder was found in the DUG-QPSB-ECON board folder/,
    );
  });
});

describe('copyStep — batches for the Workers Free plan', () => {
  it('copies a big folder in batches, never going over the calls allowed per batch', async () => {
    // 4 subfolders × 30 files = 120 files.
    const big = [
      { id: 'final', name: '5) Final Submission - Folder for online QPSB', parent: 'board', folder: true },
      ...['Word track', 'Word Master', 'PDF Master', 'Final Synopsis'].flatMap((name, s) => [
        { id: `sub${s}`, name, parent: 'final', folder: true },
        ...Array.from({ length: 30 }, (_, i) => ({ id: `f${s}-${i}`, name: `file ${i}.pdf`, parent: `sub${s}` })),
      ]),
    ];
    const { drive } = fakeDrive(big);
    let calls = 0;
    let most = 0;
    const counted: CopyDrive = {
      list: (id) => (calls++, drive.list(id)),
      createFolder: (n, p) => (calls++, drive.createFolder(n, p)),
      copyFile: (id, n, p) => (calls++, drive.copyFile(id, n, p)),
      trash: (id) => (calls++, drive.trash(id)),
    };

    let state = newCopyState();
    let batches = 0;
    for (;;) {
      calls = 0;
      const r = await copyStep(counted, state, { boardFolderId: 'board', officeFolderId: 'office', boardName: 'DUG-QPSB-ECON' }, 30);
      most = Math.max(most, calls);
      batches += 1;
      state = r.state;
      if (r.done) break;
    }

    expect(state.files).toBe(120);
    expect(drive.tree('office').filter((l) => l.endsWith('.pdf'))).toHaveLength(120);
    expect(most).toBeLessThanOrEqual(30 + 4); // a batch may finish its last list's folders
    expect(batches).toBeGreaterThan(3);
  });
});

describe('finalCopyDue', () => {
  const now = new Date('2026-10-08T10:00:00Z');
  it('runs a copy that was asked for, or one cut short over 20 minutes ago', () => {
    expect(finalCopyDue(null, now)).toBe(false);
    expect(finalCopyDue({ status: 'pending', requestedAt: '2026-10-08T09:59:00Z' }, now)).toBe(true);
    expect(finalCopyDue({ status: 'running', requestedAt: 'x', startedAt: '2026-10-08T09:55:00Z' }, now)).toBe(false);
    expect(finalCopyDue({ status: 'running', requestedAt: 'x', startedAt: '2026-10-08T09:30:00Z' }, now)).toBe(true);
    expect(finalCopyDue({ status: 'done', requestedAt: 'x' }, now)).toBe(false);
    expect(finalCopyDue({ status: 'failed', requestedAt: 'x' }, now)).toBe(false);
  });
});

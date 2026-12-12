/**
 * Creating board folders, run against an in-memory Drive — nothing real is
 * created, copied, renamed or trashed.
 */
import { describe, expect, it } from 'vitest';
import { buildAll, buildStep, newBuildState, scheduledBoards, templateKind, type BuildApi, type BuildJob } from './board-folders';
import { DriveCallError, type DriveItem } from './final-copy';
import { DocsCallError, type FormFields } from './board-forms';
import { fakeDocs, form124, form126, type FakeBlock } from './fake-docs';

const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';

interface Item {
  id: string;
  name: string;
  parent: string;
  folder?: boolean;
  doc?: boolean;
  trashed?: boolean;
}

function fakeDrive(seed: Item[], docSeed: Record<string, FakeBlock[]> = { t124: form124(), t126: form126() }) {
  const items = new Map(seed.map((s) => [s.id, { ...s, trashed: false }]));
  let next = 1;
  const log: string[] = [];
  const docs = fakeDocs(docSeed);
  const drive: BuildApi & { tree(id: string, depth?: number): string[] } = {
    getDoc: (id) => docs.getDoc(id),
    updateDoc: (id, requests) => docs.updateDoc(id, requests),
    async copyAsDoc(fileId, name, parent) {
      if (!items.has(fileId)) throw new Error('missing source');
      const id = `new-${next++}`;
      items.set(id, { id, name, parent, doc: true, trashed: false });
      docs.docs.set(id, structuredClone(docs.docs.get(fileId)!));
      log.push(`convert ${name}`);
      return id;
    },
    async list(folderId) {
      if (!items.has(folderId) && !['root', 'tpl'].includes(folderId)) throw new Error(`no folder ${folderId}`);
      return [...items.values()]
        .filter((i) => i.parent === folderId && !i.trashed)
        .map((i): DriveItem => ({ id: i.id, name: i.name, mimeType: i.folder ? FOLDER : i.doc ? DOC : 'application/pdf' }));
    },
    async createFolder(name, parent) {
      const id = `new-${next++}`;
      items.set(id, { id, name, parent, folder: true, trashed: false });
      log.push(`mkdir ${name}`);
      return id;
    },
    async copyFile(fileId, name, parent) {
      if (!items.has(fileId)) throw new Error('missing source');
      const id = `new-${next++}`;
      items.set(id, { id, name, parent, trashed: false });
      log.push(`copy ${name}`);
    },
    async trash(id) {
      items.get(id)!.trashed = true;
      log.push(`trash ${items.get(id)!.name}`);
    },
    async rename(id, name) {
      log.push(`rename ${items.get(id)!.name} -> ${name}`);
      items.get(id)!.name = name;
    },
    async createDoc(name, parent) {
      const id = `new-${next++}`;
      items.set(id, { id, name, parent, doc: true, trashed: false });
      log.push(`doc ${name}`);
    },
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
  return { drive, items, log, docs };
}

const TEMPLATES: Item[] = [
  { id: 't124', name: '8) QP Scrutiny Report (Form No. 124).docx', parent: 'tpl' },
  { id: 't126', name: '9) Scrutiny Board Covering Letter (Form No. 126).docx', parent: 'tpl' },
  { id: 'tbp', name: '6) Blueprint Steps to be followed by Chairperson', parent: 'tpl' },
  { id: 'tcr', name: '7) Change Required', parent: 'tpl' },
  { id: 'tg', name: '5) QPSB-Instructions and Guidelines for Reference', parent: 'tpl', folder: true },
  { id: 'g1', name: 'Guidelines.pdf', parent: 'tg' },
  { id: 'g2', name: 'Instructions.pdf', parent: 'tg' },
];

const JOB: BuildJob = { rootFolderId: 'root', templateFolderId: 'tpl' };

const FULL_LAYOUT = [
  '1) Raw QP/',
  '2) Formatted QP/',
  '3) Raw Synopsis/',
  '4) Final Submission - Folder for online QPSB/',
  '  Final Synopsis/',
  '  PDF Master/',
  '  Word Master/',
  '  Word track/',
  '5) QPSB-Instructions and Guidelines for Reference/',
  '  Guidelines.pdf',
  '  Instructions.pdf',
  '6) Blueprint Steps to be followed by Chairperson',
  '7) Change Required',
  '8) QP Scrutiny Report (Form No. 124).docx',
  '9) Scrutiny Board Covering Letter (Form No. 126).docx',
];

const FORM: FormFields = {
  programme: 'B.A. (Hons) Economics',
  degreeShort: 'UG',
  date: '21 December 2026',
  examPeriod: 'December 2026',
  chairperson: 'Dr. K. Ramesh Kumar',
  members: ['Dr. A. Rao'],
  courses: [{ code: 'UECO-101', title: 'Microeconomics' }],
};
const ECON = { department: 'DUG-QPSB-ECON', degreeShort: 'UG', form: FORM };
const fileIn = (items: Map<string, Item>, parent: string, pattern: RegExp) =>
  [...items.values()].find((i) => i.parent === parent && !i.trashed && pattern.test(i.name))!;

/** The script's mistake: an empty "4)" and a "6)" holding the four subfolders. */
function scriptBoard(filesIn6: boolean, filesIn4 = false): Item[] {
  return [
    { id: 'econ', name: 'DUG-QPSB-ECON', parent: 'root', folder: true },
    { id: 'f4', name: '4) Final Submission - Folder for online QPSB', parent: 'econ', folder: true },
    ...(filesIn4 ? [{ id: 'x4', name: 'UECO-701.pdf', parent: 'f4' }] : []),
    { id: 'f6', name: '6) Final Submission - Folder for online QPSB', parent: 'econ', folder: true },
    { id: 'wt', name: 'Word track', parent: 'f6', folder: true },
    { id: 'wm', name: 'Word Master', parent: 'f6', folder: true },
    { id: 'pm', name: 'PDF Master', parent: 'f6', folder: true },
    { id: 'fs', name: 'Final Synopsis', parent: 'f6', folder: true },
    ...(filesIn6 ? [{ id: 'x6', name: 'UECO-701 master.docx', parent: 'wm' }] : []),
  ];
}

const folderOf = (items: Map<string, Item>, name: string) =>
  [...items.values()].find((i) => i.name === name && i.parent === 'root')!.id;

describe('buildAll', () => {
  it('creates every board folder and its layout from scratch, a few calls at a time', async () => {
    const { drive, items } = fakeDrive(TEMPLATES);
    const { state, batches } = await buildAll(
      drive,
      [
        { department: 'DUG-QPSB-ECON', degreeShort: 'UG' },
        { department: 'Pre-PhD-ELL', degreeShort: 'Pre-PhD' },
      ],
      JOB,
      5,
    );

    expect(batches).toBeGreaterThan(5);
    expect(drive.tree(folderOf(items, 'DUG-QPSB-ECON'))).toEqual(FULL_LAYOUT);
    // The blueprint steps do not apply to Pre-PhD.
    expect(drive.tree(folderOf(items, 'Pre-PhD-ELL'))).toEqual(
      FULL_LAYOUT.filter((l) => !l.includes('Blueprint')),
    );
    // The template "Change Required" is not copied — a blank doc is made instead.
    expect([...items.values()].filter((i) => i.name === '7) Change Required' && i.doc)).toHaveLength(2);

    const econ = state.boards['DUG-QPSB-ECON']!;
    expect(econ).toMatchObject({ created: true, problem: null, repaired: [] });
    expect(econ.added).toBe(15);
    expect(state.notes).toEqual([]);
  });

  it('adds nothing on a second run', async () => {
    const { drive, log } = fakeDrive(TEMPLATES);
    const boards = [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }];
    await buildAll(drive, boards, JOB);
    log.length = 0;
    const { state } = await buildAll(drive, boards, JOB);
    expect(log).toEqual([]);
    expect(state.boards['DUG-QPSB-ECON']).toMatchObject({ created: false, added: 0 });
  });

  it('keeps folders numbered differently instead of adding new ones', async () => {
    const { drive, items, log } = fakeDrive([
      ...TEMPLATES,
      { id: 'econ', name: 'DUG-QPSB-ECON', parent: 'root', folder: true },
      { id: 'r', name: '4) Raw QP', parent: 'econ', folder: true },
      { id: 'f', name: '7) Final Submission - Folder for online QPSB', parent: 'econ', folder: true },
      { id: 'wt', name: 'word track', parent: 'f', folder: true },
    ]);
    await buildAll(drive, [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }], JOB);
    expect(log).not.toContain('mkdir 1) Raw QP');
    expect(log).not.toContain('mkdir Word track');
    expect(log).not.toContain('mkdir 4) Final Submission - Folder for online QPSB');
    // A single Final Submission folder is left with its own name.
    expect(items.get('f')!.name).toBe('7) Final Submission - Folder for online QPSB');
  });

  it('repairs the script’s duplicate: trashes the empty “4)” and renames “6)” to “4)”', async () => {
    const { drive, items } = fakeDrive([...TEMPLATES, ...scriptBoard(true)]);
    const { state } = await buildAll(drive, [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }], JOB);

    expect(items.get('f4')!.trashed).toBe(true);
    expect(items.get('f6')!.name).toBe('4) Final Submission - Folder for online QPSB');
    expect(items.get('x6')!.trashed).toBe(false);
    expect(drive.tree('econ')).toContain('  Word Master/');
    expect(state.boards['DUG-QPSB-ECON']!.repaired).toEqual([
      'Moved the empty “4) Final Submission - Folder for online QPSB” folder to the Drive trash',
      'Renamed “6) Final Submission - Folder for online QPSB” to “4) Final Submission - Folder for online QPSB”',
    ]);
  });

  it('when neither has files, keeps the one holding the subfolders', async () => {
    const { drive, items } = fakeDrive([...TEMPLATES, ...scriptBoard(false)]);
    await buildAll(drive, [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }], JOB);
    expect(items.get('f4')!.trashed).toBe(true);
    expect(items.get('f6')!).toMatchObject({ trashed: false, name: '4) Final Submission - Folder for online QPSB' });
  });

  it('keeps the “4)” a HoD already put files in, and trashes the empty “6)”', async () => {
    const { drive, items } = fakeDrive([...TEMPLATES, ...scriptBoard(false, true)]);
    await buildAll(drive, [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }], JOB);
    expect(items.get('f6')!.trashed).toBe(true);
    expect(items.get('f4')!).toMatchObject({ trashed: false, name: '4) Final Submission - Folder for online QPSB' });
    // The four subfolders are made again inside the one kept.
    expect(drive.tree('f4')).toEqual(['Final Synopsis/', 'PDF Master/', 'UECO-701.pdf', 'Word Master/', 'Word track/']);
  });

  it('touches neither when both hold files, and says so', async () => {
    const { drive, items, log } = fakeDrive([...TEMPLATES, ...scriptBoard(true, true)]);
    const { state } = await buildAll(drive, [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }], JOB);
    expect(items.get('f4')!.trashed).toBe(false);
    expect(items.get('f6')!.trashed).toBe(false);
    expect(log.some((l) => l.startsWith('trash') || l.startsWith('rename'))).toBe(false);
    expect(state.boards['DUG-QPSB-ECON']!.problem).toMatch(/2 Final Submission folders that each hold files/);
  });

  it('without a template folder, makes the folders and the blank document only', async () => {
    const { drive, items } = fakeDrive([]);
    const { state } = await buildAll(drive, [{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }], {
      rootFolderId: 'root',
      templateFolderId: '',
    });
    expect(drive.tree(folderOf(items, 'DUG-QPSB-ECON'))).toEqual(
      FULL_LAYOUT.filter((l) => !/\.pdf|Blueprint|124|126/.test(l)),
    );
    expect(state.notes[0]).toMatch(/No template folder/);
  });

  it('records a board that fails and carries on with the others', async () => {
    const { drive, items } = fakeDrive(TEMPLATES);
    const failing: BuildApi = {
      ...drive,
      async createFolder(name, parent) {
        if (name === 'DUG-QPSB-BAD') throw new DriveCallError('Insufficient permissions', 403);
        return drive.createFolder(name, parent);
      },
    };
    const { state } = await buildAll(
      failing,
      [
        { department: 'DUG-QPSB-BAD', degreeShort: 'UG' },
        { department: 'DUG-QPSB-ECON', degreeShort: 'UG' },
      ],
      JOB,
    );
    expect(state.boards['DUG-QPSB-BAD']!.problem).toBe('Opening the board folder failed: Insufficient permissions');
    expect(drive.tree(folderOf(items, 'DUG-QPSB-ECON'))).toEqual(FULL_LAYOUT);
  });
});

describe('forms', () => {
  it('makes Forms 124 and 126 as Google Docs and fills them in', async () => {
    const { drive, items, docs, log } = fakeDrive(TEMPLATES);
    const { state } = await buildAll(drive, [ECON], JOB);
    const econ = folderOf(items, 'DUG-QPSB-ECON');
    expect(log).toContain('convert 8) QP Scrutiny Report (Form No. 124)');
    expect(log).toContain('convert 9) Scrutiny Board Covering Letter (Form No. 126)');
    const f124 = fileIn(items, econ, /124/);
    const f126 = fileIn(items, econ, /126/);
    expect(f124).toMatchObject({ name: '8) QP Scrutiny Report (Form No. 124)', doc: true });
    expect(docs.text(f124.id)).toContain('Dr. K. Ramesh Kumar (Chairperson)');
    expect(docs.text(f124.id)).toContain('| 2. | Dr. A. Rao |');
    expect(docs.text(f126.id)).toContain('| 1. | UECO-101 | Microeconomics |');
    expect(state.boards['DUG-QPSB-ECON']).toMatchObject({ formsFilled: 2, warnings: [], problem: null });
  });

  it('fills what the Apps Script left in its own copy instead of making another', async () => {
    const { drive, items, docs, log } = fakeDrive(
      [
        ...TEMPLATES,
        { id: 'econ', name: 'DUG-QPSB-ECON', parent: 'root', folder: true },
        { id: 'old124', name: '8) QP Scrutiny Report (Form No. 124).docx', parent: 'econ', doc: true },
      ],
      { t124: form124(), t126: form126(), old124: form124() },
    );
    await buildAll(drive, [ECON], JOB);
    expect(log).not.toContain('convert 8) QP Scrutiny Report (Form No. 124)');
    expect([...items.values()].filter((i) => i.parent === 'econ' && /124/.test(i.name))).toHaveLength(1);
    expect(docs.text('old124')).toContain('| 2. | Dr. A. Rao |');
  });

  it('leaves a Word copy alone and says why', async () => {
    const { drive } = fakeDrive([
      ...TEMPLATES,
      { id: 'econ', name: 'DUG-QPSB-ECON', parent: 'root', folder: true },
      { id: 'w124', name: '8) QP Scrutiny Report (Form No. 124).docx', parent: 'econ' },
    ]);
    const { state } = await buildAll(drive, [ECON], JOB);
    expect(state.boards['DUG-QPSB-ECON']!.warnings).toEqual([
      '“8) QP Scrutiny Report (Form No. 124).docx” is a Word file, so it was not filled in. Delete it and run this again to get a filled-in copy.',
    ]);
    expect(state.boards['DUG-QPSB-ECON']!.formsFilled).toBe(1);
  });

  it('stops the whole run, keeping its place, when the Docs API is off', async () => {
    const { drive } = fakeDrive(TEMPLATES);
    const off: BuildApi = {
      ...drive,
      async getDoc() {
        throw new DocsCallError('Google Docs API has not been used in project 123 before or it is disabled.', 403);
      },
    };
    let state = newBuildState([ECON]);
    let error: unknown = null;
    for (let i = 0; i < 50 && !error; i++) {
      try {
        state = (await buildStep(off, state, JOB)).state;
      } catch (e) {
        error = e;
      }
    }
    expect(String(error)).toMatch(/Google Docs API is not turned on/);
    // Once it is on, the work carries on from where it stopped and finishes.
    let done = false;
    for (let i = 0; i < 50 && !done; i++) ({ state, done } = await buildStep(drive, state, JOB));
    expect(done).toBe(true);
    expect(state.boards['DUG-QPSB-ECON']).toMatchObject({ formsFilled: 2, problem: null });
  });
});

describe('buildStep', () => {
  it('asks to wait and retries when Google says slow down', async () => {
    const { drive } = fakeDrive(TEMPLATES);
    let refused = 0;
    const slow: BuildApi = {
      ...drive,
      async createFolder(name, parent) {
        if (refused++ === 0) throw new DriveCallError('Rate Limit Exceeded', 429);
        return drive.createFolder(name, parent);
      },
    };
    let state = newBuildState([{ department: 'DUG-QPSB-ECON', degreeShort: 'UG' }]);
    const first = await buildStep(slow, state, JOB);
    expect(first).toMatchObject({ done: false, retry: true });
    state = first.state;
    for (let r = await buildStep(slow, state, JOB); ; r = await buildStep(slow, r.state, JOB)) {
      if (r.done) {
        expect(r.state.boards['DUG-QPSB-ECON']!.problem).toBeNull();
        break;
      }
    }
  });

  it('stops the run when the board folder cannot be read', async () => {
    const { drive } = fakeDrive(TEMPLATES);
    const shut: BuildApi = {
      ...drive,
      async list() {
        throw new DriveCallError('File not found: root', 404);
      },
    };
    await expect(buildStep(shut, newBuildState([]), JOB)).rejects.toThrow('File not found');
  });
});

describe('templateKind', () => {
  it('reads the kind from the name, as the Apps Script did', () => {
    expect(templateKind('8) QP Scrutiny Report (Form No. 124).docx')).toBe('report');
    expect(templateKind('Scrutiny Board Covering Letter (Form No. 126)')).toBe('covering');
    expect(templateKind('7) Change Required')).toBe('change');
    expect(templateKind('6) Blueprint Steps to be followed by Chairperson')).toBe('blueprint');
    expect(templateKind('Notes.pdf')).toBe('plain');
  });
});

describe('scheduledBoards', () => {
  it('keeps only boards whose HoD has chosen a date', () => {
    const board = (department: string, dates: { date: string; isSelected: boolean }[]) => ({ department, availableDates: dates });
    const boards = [
      board('NOT-OFFERED', []),
      board('OFFERED-ONLY', [{ date: '2026-12-20', isSelected: false }, { date: '2026-12-21', isSelected: false }]),
      board('CHOSEN', [{ date: '2026-12-20', isSelected: false }, { date: '2026-12-21', isSelected: true }]),
    ];
    expect(scheduledBoards(boards).map((b) => b.department)).toEqual(['CHOSEN']);
  });
});

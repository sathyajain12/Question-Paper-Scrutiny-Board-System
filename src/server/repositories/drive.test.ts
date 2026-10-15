/**
 * How the file checker decides what is where. No Drive calls — these pin the
 * name matching the office's hand-made folders have to satisfy.
 */
import { describe, expect, it } from 'vitest';
import { buildChildrenQuery, codesFor, filesForCourse, matchFolder } from './drive';

const folders = (...names: string[]) => names.map((name, i) => ({ id: `f${i}`, name }));

describe('matchFolder', () => {
  it('prefers an exact name, then ignores case, then the leading number', () => {
    const list = folders('4) Raw QP', 'Word track', 'DUG-QPSB-ECON', '7) Final Submission - Folder for online QPSB');
    expect(matchFolder(list, 'DUG-QPSB-ECON')?.id).toBe('f2');
    expect(matchFolder(list, 'Word Track')?.id).toBe('f1');
    expect(matchFolder(list, 'Raw QP')?.id).toBe('f0');
    expect(matchFolder(list, '4) Raw QP')?.id).toBe('f0');
    expect(matchFolder(list, 'Final Submission - Folder for online QPSB')?.id).toBe('f3');
  });

  it('returns null when nothing matches', () => {
    expect(matchFolder(folders('PDF Master'), 'Word Master')).toBeNull();
  });
});

describe('filesForCourse', () => {
  const files = folders('UECO-701 QP.docx', 'umec-701_final.pdf', 'UECO-7010 other.pdf', 'Notes UECO-701.pdf');

  it('matches files whose name starts with the course code, ignoring case', () => {
    const codes = codesFor({ courseCode: 'UECO-701' });
    expect(filesForCourse(files, codes).map((f) => f.name)).toEqual([
      'UECO-701 QP.docx',
      'UECO-7010 other.pdf', // A prefix match, as the old portal did.
    ]);
  });

  it('also counts files named with a Common CC code', () => {
    const codes = codesFor({ courseCode: 'UECO-701', commonCodes: ['UMEC-701', 'PECO-301'] });
    expect(filesForCourse(files, codes)).toHaveLength(3);
  });
});

describe('buildChildrenQuery', () => {
  it('escapes a quote in the folder id', () => {
    expect(buildChildrenQuery("a'b")).toBe("'a\\'b' in parents and trashed = false");
  });
});

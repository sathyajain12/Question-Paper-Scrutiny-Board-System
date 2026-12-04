import { describe, expect, it } from 'vitest';
import { createSessionSchema, googleId } from './session';

describe('googleId', () => {
  it('cuts the id out of a pasted link, or keeps a bare id', () => {
    expect(googleId('https://docs.google.com/spreadsheets/d/1b7Nwj7xYYGU4h8Vr_Rcgq9XFiS0xmZQZYoNpXwf-ElY/edit#gid=0')).toBe(
      '1b7Nwj7xYYGU4h8Vr_Rcgq9XFiS0xmZQZYoNpXwf-ElY',
    );
    expect(googleId('https://drive.google.com/drive/folders/1Rlhox4_Ef5ExfJ8JergHtjPojePF4vQd?usp=sharing')).toBe(
      '1Rlhox4_Ef5ExfJ8JergHtjPojePF4vQd',
    );
    expect(googleId(' 1Rlhox4_Ef5ExfJ8JergHtjPojePF4vQd ')).toBe('1Rlhox4_Ef5ExfJ8JergHtjPojePF4vQd');
  });
});

describe('createSessionSchema', () => {
  it('needs a workbook and a folder; the rest has defaults', () => {
    const ok = createSessionSchema.parse({
      name: 'December 2026 Supplementary',
      spreadsheetId: 'https://docs.google.com/spreadsheets/d/1b7Nwj7xYYGU4h8Vr_Rcgq9XFiS0xmZQZYoNpXwf-ElY/edit',
      driveRootFolderId: '1Rlhox4_Ef5ExfJ8JergHtjPojePF4vQd',
    });
    expect(ok).toMatchObject({
      spreadsheetId: '1b7Nwj7xYYGU4h8Vr_Rcgq9XFiS0xmZQZYoNpXwf-ElY',
      finalCopyFolderId: '',
      qpsbColumn: 'QPSB',
      makeCurrent: true,
    });
    expect(createSessionSchema.safeParse({ name: 'Dec', spreadsheetId: '', driveRootFolderId: 'x' }).success).toBe(false);
  });
});

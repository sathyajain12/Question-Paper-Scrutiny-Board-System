/**
 * "Download report (Word)" on the Board Schedule page: every board in five
 * tables, as a real .docx (A4, landscape). Built in the browser from the same
 * board list the page shows; the docx library loads only when pressed.
 *
 * Ongoing        — the session has started and the files are not yet due.
 * Upcoming       — the session has not started.
 * Over           — the files' due time has passed, or the board is closed.
 * Not constituted — not submitted, sent back, or awaiting approval.
 * Dates pending  — approved; the HoD has still to confirm a date.
 */
import type { BoardSummary } from '@shared/types';
import { filesDueAt, sessionStartAt } from '@shared/domain/board-overdue';

type Group = 'ongoing' | 'upcoming' | 'over';

export function groupFor(board: BoardSummary, now: Date): Group | null {
  if (board.status !== 'Locked') return null;
  const start = sessionStartAt(board);
  const due = filesDueAt(board);
  if (!start || !due) return null;
  if (board.closed || now.getTime() >= due.getTime()) return 'over';
  return now.getTime() >= start.getTime() ? 'ongoing' : 'upcoming';
}

function statusFor(board: BoardSummary, group: Group): string {
  if (board.closed) return 'Closed';
  if (board.filesCompleteAt) return 'Files submitted';
  if (group === 'over') return 'Overdue — files not submitted';
  return group === 'ongoing' ? 'In progress' : 'Scheduled';
}

/** "08-10-2026 (Thu)" */
function day(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const [y, m, dd] = iso.split('-');
  return `${dd}-${m}-${y} (${d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })})`;
}

/** "Thu, 8 Oct 2026, 12:30 pm" in India time. */
function dueText(due: Date | null): string {
  return due
    ? due.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';
}

const HEADERS = ['S.No', 'Board', 'Degree', 'Session date(s)', 'Time', 'Days', 'Files due', 'Members', 'HoD', 'Status'];
/** Column widths in twentieths of a point, summing to the landscape A4 text width. */
const WIDTHS = [500, 1900, 650, 1700, 900, 550, 1700, 3000, 1900, 1400];

export async function downloadBoardReport(boards: BoardSummary[], now: Date = new Date()): Promise<void> {
  const docx = await import('docx');
  const {
    AlignmentType,
    Document,
    HeadingLevel,
    Packer,
    PageOrientation,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = docx;

  const groups: Record<Group, BoardSummary[]> = { ongoing: [], upcoming: [], over: [] };
  for (const b of boards) {
    const g = groupFor(b, now);
    if (g) groups[g].push(b);
  }
  const byStart = (a: BoardSummary, b: BoardSummary) =>
    (sessionStartAt(a)?.getTime() ?? 0) - (sessionStartAt(b)?.getTime() ?? 0);
  groups.ongoing.sort(byStart);
  groups.upcoming.sort(byStart);
  groups.over.sort((a, b) => byStart(b, a)); // most recent first

  const cell = (text: string, opts: { header?: boolean; width: number }) =>
    new TableCell({
      width: { size: opts.width, type: WidthType.DXA },
      shading: opts.header ? { type: ShadingType.CLEAR, color: 'auto', fill: '1F4E8C' } : undefined,
      margins: { top: 60, bottom: 60, left: 80, right: 80 },
      children: [
        new Paragraph({
          children: [new TextRun({ text, bold: opts.header, size: 18, color: opts.header ? 'FFFFFF' : '222222' })],
        }),
      ],
    });

  const table = (list: BoardSummary[], group: Group) =>
    new Table({
      width: { size: WIDTHS.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      columnWidths: WIDTHS,
      rows: [
        new TableRow({
          tableHeader: true,
          children: HEADERS.map((h, i) => cell(h, { header: true, width: WIDTHS[i]! })),
        }),
        ...list.map((b, i) => {
          const dates = b.availableDates.filter((d) => d.isSelected).map((d) => d.date).sort();
          const days = b.numberOfDays ?? dates.length;
          const values = [
            String(i + 1),
            b.department,
            b.degreeShort,
            dates.map(day).join('\n'),
            b.sessionTime ?? '—',
            String(days),
            dueText(filesDueAt(b)),
            b.members.map((m) => m.name).join(', ') || '—',
            b.submittedBy ?? '—',
            statusFor(b, group),
          ];
          return new TableRow({
            children: values.map((v, j) =>
              new TableCell({
                width: { size: WIDTHS[j]!, type: WidthType.DXA },
                margins: { top: 60, bottom: 60, left: 80, right: 80 },
                children: v.split('\n').map(
                  (line) => new Paragraph({ children: [new TextRun({ text: line, size: 18 })] }),
                ),
              }),
            ),
          });
        }),
      ],
    });

  const section = (title: string, note: string, list: BoardSummary[], group: Group) => [
    new Paragraph({ text: `${title} (${list.length})`, heading: HeadingLevel.HEADING_2, spacing: { before: 300, after: 80 } }),
    new Paragraph({ children: [new TextRun({ text: note, italics: true, size: 18, color: '555555' })], spacing: { after: 120 } }),
    list.length
      ? table(list, group)
      : new Paragraph({ children: [new TextRun({ text: 'No boards.', size: 20 })] }),
  ];

  // ── Boards with no confirmed date yet ──────────────────────────────
  // Yet to be constituted: not submitted, sent back, or awaiting approval.
  // Dates pending: approved, the HoD has still to choose (or be offered) dates.
  const byName = (a: BoardSummary, b: BoardSummary) => a.department.localeCompare(b.department);
  const notConstituted = boards
    .filter((b) => b.status === 'NotSubmitted' || b.status === 'Rejected' || b.status === 'Submitted')
    .sort(byName);
  const datesPending = boards.filter((b) => b.status === 'Approved').sort(byName);

  const EARLY_HEADERS = ['S.No', 'Board', 'Degree', 'Courses', 'HoD', 'Members', 'Status'];
  const EARLY_WIDTHS = [500, 2200, 700, 800, 2400, 4800, 2800];

  const earlyStatus = (b: BoardSummary): string => {
    if (b.status === 'NotSubmitted') return 'Not submitted by the HoD';
    if (b.status === 'Rejected') return 'Sent back to the HoD for changes';
    if (b.status === 'Submitted') return 'Submitted — awaiting approval';
    const offered = b.availableDates.map((d) => day(d.date));
    return offered.length
      ? `Dates offered, awaiting the HoD's choice:\n${offered.join('\n')}`
      : 'Approved — no dates offered yet';
  };

  const earlyTable = (list: BoardSummary[]) =>
    new Table({
      width: { size: EARLY_WIDTHS.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      columnWidths: EARLY_WIDTHS,
      rows: [
        new TableRow({
          tableHeader: true,
          children: EARLY_HEADERS.map((h, i) => cell(h, { header: true, width: EARLY_WIDTHS[i]! })),
        }),
        ...list.map((b, i) => {
          const values = [
            String(i + 1),
            b.department,
            b.degreeShort,
            String(b.courseCount),
            b.submittedBy ?? '—',
            b.members.map((m) => m.name).join(', ') || '—',
            earlyStatus(b),
          ];
          return new TableRow({
            children: values.map((v, j) =>
              new TableCell({
                width: { size: EARLY_WIDTHS[j]!, type: WidthType.DXA },
                margins: { top: 60, bottom: 60, left: 80, right: 80 },
                children: v.split('\n').map((line) => new Paragraph({ children: [new TextRun({ text: line, size: 18 })] })),
              }),
            ),
          });
        }),
      ],
    });

  const earlySection = (title: string, note: string, list: BoardSummary[]) => [
    new Paragraph({ text: `${title} (${list.length})`, heading: HeadingLevel.HEADING_2, spacing: { before: 300, after: 80 } }),
    new Paragraph({ children: [new TextRun({ text: note, italics: true, size: 18, color: '555555' })], spacing: { after: 120 } }),
    list.length ? earlyTable(list) : new Paragraph({ children: [new TextRun({ text: 'No boards.', size: 20 })] }),
  ];

  const stamp = now.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  const doc = new Document({
    creator: 'QPSB Portal',
    title: 'QPSB Board Report',
    styles: { default: { document: { run: { font: 'Calibri' } } } },
    sections: [
      {
        properties: {
          page: {
            size: { orientation: PageOrientation.LANDSCAPE },
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: 'Sri Sathya Sai Institute of Higher Learning', bold: true, size: 28 })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: 'Question Paper Scrutiny Boards — Status Report', bold: true, size: 26, color: '1F4E8C' })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 200 },
            children: [new TextRun({ text: `As on ${stamp}`, size: 20, color: '555555' })],
          }),
          ...section('Ongoing boards', 'Session has started; the files are not yet due.', groups.ongoing, 'ongoing'),
          ...section('Upcoming boards', 'Scheduled; the session has not started yet.', groups.upcoming, 'upcoming'),
          ...section('Boards that are over', 'The files’ due time has passed, or the board is closed. Most recent first.', groups.over, 'over'),
          ...earlySection(
            'Boards yet to be constituted',
            'Not yet submitted by the HoD, sent back for changes, or submitted and awaiting approval.',
            notConstituted,
          ),
          ...earlySection(
            'Boards where the HoD has still to select dates',
            'Approved; the session date is not yet confirmed.',
            datesPending,
          ),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `QPSB Board Report ${now.toISOString().slice(0, 10)}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

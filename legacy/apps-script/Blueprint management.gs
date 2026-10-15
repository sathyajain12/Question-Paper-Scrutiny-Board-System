/**
 * Blueprints of ESE - server side.
 * Keep your existing getHeaderBase64() function in this project (not repeated here).
 */

// Leave SHEET_ID empty if the script is bound to the spreadsheet.
const SHEET_ID = '1cltPxgIcL0QGSvr5Ogk-8kZ3NaVBmzf_LxW-S3hWNoQ';
// Leave SHEET_NAME empty to use the first sheet.
const SHEET_NAME = 'Sheet1';

const SHOW_COLS = [
  'Programme Short Name', 'Course Code (CC)', 'Course Title', 'Course Type',
  'Semester', 'Examiner Name', 'ESE Max', 'ESE Marks Url'
];
const REQUIRED_COLS = SHOW_COLS.concat(['QPSB', 'Common CC', 'Examiner Email', 'Blueprint Edited', 'Blueprint Certified']);

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Blueprints of ESE')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- helpers ---------- */

function getSheet_() {
  const ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  const sh = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
  if (!sh) throw new Error('Sheet not found');
  return sh;
}

function readData_() {
  const sh = getSheet_();
  const values = sh.getDataRange().getDisplayValues();
  const headers = values[0].map(h => String(h).trim());
  const col = {};
  headers.forEach((h, i) => { if (!(h in col)) col[h] = i; });
  const missing = REQUIRED_COLS.filter(c => !(c in col));
  if (missing.length) throw new Error('Missing column(s): ' + missing.join(', '));
  // Rich text (text + hyperlink) of the ESE Marks Url cells
  const urlRich = sh.getRange(1, col['ESE Marks Url'] + 1, values.length, 1).getRichTextValues();
  const rows = values.slice(1).map((r, i) => ({ r: r, rowNumber: i + 2, rich: urlRich[i + 1][0] }));
  return { sh: sh, col: col, rows: rows };
}

// Returns [{text, url}] for the ESE Marks Url cell of a row: the visible text and the link behind it.
function urlParts_(o, urlIdx) {
  const parts = [];
  const runs = o.rich ? o.rich.getRuns() : [];
  runs.forEach(run => {
    const text = run.getText(), url = run.getLinkUrl();
    if (String(text).trim()) parts.push({ text: text.trim(), url: url || '' });
  });
  if (!parts.length) {
    const t = String(o.r[urlIdx] || '').trim();
    if (t) parts.push({ text: t, url: '' });
  }
  // A plain-text URL with no hyperlink: make the text itself the link
  parts.forEach(p => { if (!p.url && /^https?:\/\//i.test(p.text)) p.url = p.text; });
  return parts;
}

function uniq_(arr) {
  const seen = {}, out = [];
  arr.forEach(v => {
    const s = String(v == null ? '' : v).trim();
    if (s && !seen[s]) { seen[s] = true; out.push(s); }
  });
  return out;
}

function normCode_(s) { return String(s || '').trim().toUpperCase(); }

function splitCodes_(s) {
  return String(s || '').split(/[,;\n]+/).map(normCode_).filter(Boolean);
}

/* ---------- API for the page ---------- */

function getQpsbList() {
  const d = readData_();
  return uniq_(d.rows.map(o => o.r[d.col['QPSB']])).sort((a, b) => a.localeCompare(b));
}

function getBlueprints(qpsb) {
  const d = readData_();
  const c = d.col;
  const rows = d.rows.filter(o => String(o.r[c['QPSB']]).trim() === String(qpsb).trim());

  // Union-find over course codes, only for rows that have a Common CC entry
  const parent = {};
  const find = x => {
    if (parent[x] === undefined) parent[x] = x;
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };

  rows.forEach(o => {
    const common = splitCodes_(o.r[c['Common CC']]);
    if (common.length) {
      const own = normCode_(o.r[c['Course Code (CC)']]);
      find(own);
      common.forEach(x => union(own, x));
    }
  });

  // Build groups, preserving first-appearance order
  const groups = [], index = {};
  rows.forEach(o => {
    const hasCommon = splitCodes_(o.r[c['Common CC']]).length > 0;
    // Combine only if linked by Common CC AND the Examiner Email is the same
    const email = String(o.r[c['Examiner Email']] || '').trim().toLowerCase();
    const key = hasCommon ? 'g:' + find(normCode_(o.r[c['Course Code (CC)']])) + '|' + email : 'r:' + o.rowNumber;
    if (index[key] === undefined) { index[key] = groups.length; groups.push([]); }
    groups[index[key]].push(o);
  });

  return groups.map(g => {
    const join = name => uniq_(g.map(o => o.r[c[name]])).join(', ');

    return {
      rowNumbers: g.map(o => o.rowNumber),
      // Link text = first course's code; link target = first course's ESE Marks Url
      links: (function () {
        const p = urlParts_(g[0], c['ESE Marks Url']).filter(x => x.url)[0];
        const code = String(g[0].r[c['Course Code (CC)']] || '').trim();
        return p ? [{ text: code || p.text, url: p.url }] : [];
      })(),
      cells: {
        'Programme Short Name': join('Programme Short Name'),
        'Course Code (CC)': join('Course Code (CC)'),
        'Course Title': join('Course Title'),
        'Course Type': join('Course Type'),
        'Semester': join('Semester'),
        'Examiner Name': join('Examiner Name'),
        'ESE Max': join('ESE Max')
      },
      edited: uniq_([g[0].r[c['Blueprint Edited']]]),
      certified: uniq_([g[0].r[c['Blueprint Certified']]])
    };
  });
}

/**
 * field: 'edited' | 'certified'
 * value: 'Yes' | 'No' (certified accepts only 'Yes')
 * Writes ONLY to the first row of the group (the row whose ESE Marks Url is displayed), as plain
 * 'Yes' / 'No'. The other Common CC rows are handled later by copyBlueprintMappings().
 */
function saveBlueprint(rowNumbers, field, value) {
  if (field !== 'edited' && field !== 'certified') throw new Error('Bad field');
  if (value !== 'Yes' && !(field === 'edited' && value === 'No')) throw new Error('Bad value');
  const rn = (rowNumbers || []).map(Number).filter(n => Number.isInteger(n) && n >= 2)[0];
  if (!rn) throw new Error('No rows');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = readData_();
    const c = d.col;
    const targetCol = (field === 'edited' ? c['Blueprint Edited'] : c['Blueprint Certified']) + 1;
    d.sh.getRange(rn, targetCol).setValue(value);
    SpreadsheetApp.flush();
    return [value];
  } finally {
    lock.releaseLock();
  }
}
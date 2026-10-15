// ============================================
// CONFIGURATION
// ============================================

const CONFIG = {
  SPREADSHEET_ID: '1koa2qPk89v2xpBtuAM6Lf07NpXaicdJadzM_Vjj5ocQ',

  SHEET_NAMES: {
    COURSES:      'Sheet1',
    DEPT_FOLDERS: 'QPSB_Folder'
  },

  ADMIN_EMAILS: [
    'eddrsmaster@sssihl.edu.in',
    'controller@sssihl.edu.in',
    'dycontroller@sssihl.edu.in',
    
  ],



 //HOD_MAPPING: {
  //'saisathyajain@sssihl.edu.in': { departments: ['DPG-QPSB-BIO', 'DPG-QPSB-CHEM'], name: 'Sai Sathya Jain' },
  
//},

  SUBFOLDERS: {
    PRE_QPSB: [
      '1) Syllabus',
      '2) QP - Pattern',
      '3) Model QP',
      '4) Raw QP',
      '5) Raw Synopsis',
      '6) Formatted QP'
    ],
    POST_QPSB: {
      MAIN_FOLDER: 'Final Submission - Folder for online QPSB',
      REQUIRED_SUBFOLDERS: [
        'Word track',
        'Word Master',
        'PDF Master',
        'Final Synopsis'
      ]
    }
  },

  // 0-based column indices for Sheet1
  COLUMNS: {
    PROGRAMME:        0,   // Programme Short Name
    COURSE_CODE:      1,   // Course Code (CC)
    COURSE_TITLE:     2,   // Course Title
    COURSE_TYPE:      3,   // Course Type
    SEMESTER:         4,   // Semester
    SETTER_NAME:      5,   // Setter Name
    SETTER_EMAIL:     6,   // Setter Email
    ESE_MAX:          7,   // ESE Max
    QPSB_DEPT:        30,  // QPSB — department identifier
    COURSE_CODE_COPY: 31
  },

  DEPT_FOLDER_COLUMNS: {
    DEPARTMENT: 0,
    FOLDER_ID:  1
  },

  CACHE_DURATION: 300
};


// ============================================
// MAIN ENTRY POINTS
// ============================================

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('QPSB Management System')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getHoDMapping() {
  var cache    = CacheService.getScriptCache();
  var cacheKey = 'hod_mapping';
  var cached   = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  try {
    var sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('HoD_Mapping');
    if (!sheet) {
      Logger.log('getHoDMapping: HoD_Mapping sheet not found — falling back to CONFIG.HOD_MAPPING');
      return {};
    }

    var data   = sheet.getDataRange().getValues();
    var result = {};

    data.slice(1).forEach(function(row) {
      var email     = row[0] ? row[0].toString().trim().toLowerCase() : '';
      var name      = row[1] ? row[1].toString().trim() : '';
      var qpsb      = row[2] ? row[2].toString().trim() : '';
      var programme = row[3] ? row[3].toString().trim() : '';
      if (!email || !qpsb) return;

      if (!result[email]) {
        result[email] = { departments: [], name: name, programmes: {} };
      }
      result[email].departments.push(qpsb);
      if (programme) {
        result[email].programmes[qpsb] = programme;
      }
    });

    if (!Object.keys(result).length) {
      Logger.log('getHoDMapping: Sheet is empty — falling back to CONFIG.HOD_MAPPING');
      return {};
    }

    Logger.log('getHoDMapping: loaded ' + Object.keys(result).length + ' HoD entries from sheet');
    try { cache.put(cacheKey, JSON.stringify(result), CONFIG.CACHE_DURATION); } catch(e) {}
    return result;
  } catch(e) {
    Logger.log('getHoDMapping error: ' + e.message + ' — falling back to CONFIG.HOD_MAPPING');
    return {};
  }
}

function getUserAccess() {
  const userEmail = Session.getActiveUser().getEmail();

  // ── Developer override ────────────────────────────────────────
  var devOverride = PropertiesService.getScriptProperties().getProperty('DEV_HOD_EMAIL');
  if (devOverride && CONFIG.ADMIN_EMAILS.indexOf(userEmail) !== -1) {
    var hodMapping = getHoDMapping();
    if (hodMapping[devOverride]) {
      Logger.log('DEV MODE: simulating HoD "' + devOverride + '" for admin "' + userEmail + '"');
      return {
        success:     true,
        userType:    'hod',
        email:       devOverride,
        departments: hodMapping[devOverride].departments
      };
    }
  }
  // ── Normal flow ───────────────────────────────────────────────

  if (CONFIG.ADMIN_EMAILS.indexOf(userEmail) !== -1) {
    return { success: true, userType: 'admin', email: userEmail, departments: [] };
  }
  var hodMapping = getHoDMapping();
  if (hodMapping[userEmail]) {
    return { success: true, userType: 'hod', email: userEmail, departments: hodMapping[userEmail].departments };
  }
  return { success: false, userType: 'unauthorized', email: userEmail, departments: [],
           message: 'Access Denied. You are not authorized to use this system.' };
}

function getLogoBase64() {
  try { return getHeaderBase64(); }
  catch(e) { Logger.log('Error loading logo: ' + e.message); return ''; }
}


// ============================================
// DEGREE DERIVATION
// ============================================

/**
 * Derives degree category from the QPSB column value (col 29).
 * PG-PRO- is checked before PG- to avoid misclassification.
 * Returns: 'UG' | 'PG' | 'PRO' | 'Pre-PhD' | 'Unknown'
 */
function getDegreeFromQPSB(qpsbValue) {
  if (!qpsbValue) return 'Unknown';
  var q = qpsbValue.toString().trim();

  if (q === 'Pre-PhD' || q.indexOf('Pre-PhD-') === 0) return 'Pre-PhD';
  if (q.toUpperCase().indexOf('SWAYAM') !== -1) return 'SWAYAM';
  if (q.indexOf('DPRO-') === 0)           return 'PRO';
  if (q.indexOf('DPG-')  === 0)           return 'PG';
  if (q.indexOf('DUG-')  === 0)           return 'UG';

  return 'Unknown';
}


// ============================================
// DATA FETCHING FUNCTIONS
// ============================================

function getSpreadsheetData() {
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName(CONFIG.SHEET_NAMES.COURSES);
    if (!sheet) throw new Error('Sheet "' + CONFIG.SHEET_NAMES.COURSES + '" not found');
    const data = sheet.getDataRange().getValues();
    data.shift();
    return data;
  } catch(e) {
    throw new Error('Unable to access course sheet: ' + e.message);
  }
}

/**
 * Filters: Course Type=Theory, ESE Max>0, not SWAYAM.
 * Exam Mode filter removed — column absent in new sheet.
 */
function filterCourseData(data, degree, department, programme) {
  const filtered   = [];
  const debugStats = { total:0, matchedBasic:0, failedCourseType:0, failedESEMax:0, passed:0 };

  data.forEach(function(row) {
    debugStats.total++;
    var prog = row[CONFIG.COLUMNS.PROGRAMME];
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    if (!prog || !qpsb) return;

    var qpsbStr       = qpsb.toString().trim();
    var derivedDegree = getDegreeFromQPSB(qpsbStr);

    if (derivedDegree          !== degree    ) return;
    if (qpsbStr                !== department) return;
    if (prog.toString().trim() !== programme ) return;

    debugStats.matchedBasic++;

    var courseTypeStr = row[CONFIG.COLUMNS.COURSE_TYPE]
      ? row[CONFIG.COLUMNS.COURSE_TYPE].toString().trim().toLowerCase() : '';
    if (courseTypeStr !== 'theory') { debugStats.failedCourseType++; return; }

    var eseMaxVal = parseFloat(row[CONFIG.COLUMNS.ESE_MAX]);
    if (isNaN(eseMaxVal) || eseMaxVal <= 0) { debugStats.failedESEMax++; return; }

    debugStats.passed++;
    filtered.push({
      code:  row[CONFIG.COLUMNS.COURSE_CODE]  ? row[CONFIG.COLUMNS.COURSE_CODE].toString().trim()  : '',
      title: row[CONFIG.COLUMNS.COURSE_TITLE] ? row[CONFIG.COLUMNS.COURSE_TITLE].toString().trim() : ''
    });
  });

  Logger.log('FILTER STATS — Total:' + debugStats.total + ' | Match:' + debugStats.matchedBasic +
    ' | FailType:' + debugStats.failedCourseType + ' | FailESE:' + debugStats.failedESEMax +
    ' | Passed:' + debugStats.passed);
  return filtered;
}

function getDepartmentFolderMapping() {
  const cache    = CacheService.getUserCache();
  const cacheKey = 'dept_folder_mapping';
  const cached   = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  try {
    var sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
                              .getSheetByName(QPSB_FOLDER_SHEET_NAME);
    if (!sheet) { Logger.log('QPSB_Folder sheet not found.'); return {}; }

    var data    = sheet.getDataRange().getValues();
    var mapping = {};
    // Skip header, deduplicate by department (first occurrence wins)
    data.slice(1).forEach(function(row) {
      var dept     = row[BC.DEPARTMENT];
      var folderId = row[BC.FOLDER_ID];
      if (dept && folderId && !mapping[dept.toString().trim()])
        mapping[dept.toString().trim()] = extractFolderIdFromUrlOrId(folderId.toString().trim());
    });
    try { cache.put(cacheKey, JSON.stringify(mapping), CONFIG.CACHE_DURATION); } catch(e) {}
    return mapping;
  } catch(e) {
    Logger.log('getDepartmentFolderMapping error: ' + e.message);
    return {};
  }
}

function extractFolderIdFromUrlOrId(input) {
  if (!input) return null;
  input = input.toString().trim();
  if (input.indexOf('drive.google.com') !== -1) {
    var match = input.match(/\/folders\/([a-zA-Z0-9_-]+)/);
    if (match && match[1]) return match[1];
  }
  return input;
}

// degree param kept for signature compatibility, not used in lookup
function getQPSBFolderId(department, degree) {
  try {
    const mapping = getDepartmentFolderMapping();
    if (mapping[department]) {
      Logger.log('getQPSBFolderId: Found | ' + department + ' = ' + mapping[department]);
      return mapping[department];
    }
    Logger.log('getQPSBFolderId: "' + department + '" not found in Department_Folders.');
  } catch(e) {
    Logger.log('Folder lookup failed: ' + e.message);
  }
  throw new Error('No folder ID for "' + department + '". Configure it in Department_Folders sheet.');
}

function getDegrees() {
  try {
    const cache  = CacheService.getUserCache();
    const cached = cache.get('degrees_list');
    if (cached) return JSON.parse(cached);

    const data       = getSpreadsheetData();
    const degreesSet = {};
    data.forEach(function(row) {
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!qpsb) return;
      var degree = getDegreeFromQPSB(qpsb.toString().trim());
      if (degree !== 'Unknown') degreesSet[degree] = true;
    });

    var result = { success: true, degrees: Object.keys(degreesSet).sort() };
    try { cache.put('degrees_list', JSON.stringify(result), CONFIG.CACHE_DURATION); } catch(e) {}
    return result;
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getDepartments(degree) {
  try {
    const data  = getSpreadsheetData();
    const depts = {};
    data.forEach(function(row) {
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!qpsb) return;
      var qpsbStr = qpsb.toString().trim();
      if (getDegreeFromQPSB(qpsbStr) === degree) depts[qpsbStr] = true;
    });
    return { success: true, departments: Object.keys(depts).sort() };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getProgrammes(degree, department) {
  try {
    const data  = getSpreadsheetData();
    const progs = {};
    data.forEach(function(row) {
      var prog = row[CONFIG.COLUMNS.PROGRAMME];
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!prog || !qpsb) return;
      var qpsbStr = qpsb.toString().trim();
      if (getDegreeFromQPSB(qpsbStr) === degree && qpsbStr === department) {
        progs[prog.toString().trim()] = true;
      }
    });
    return { success: true, programmes: Object.keys(progs).sort() };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function getHoDProgrammes(departments) {
  try {
    const data  = getSpreadsheetData();
    const progs = {};
    // Build a set for fast lookup
    var deptSet = {};
    departments.forEach(function(d) { deptSet[d] = true; });

    data.forEach(function(row) {
      var prog = row[CONFIG.COLUMNS.PROGRAMME];
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!prog || !qpsb) return;
      var qpsbStr = qpsb.toString().trim();
      if (!deptSet[qpsbStr]) return;
      var degree = getDegreeFromQPSB(qpsbStr);
      if (degree === 'Unknown') return;
      var key = qpsbStr + ' | ' + degree + ' - ' + prog.toString().trim();
      progs[key] = {
        display:    qpsbStr + ' | ' + degree + ' - ' + prog.toString().trim(),
        degree:     degree,
        programme:  prog.toString().trim(),
        department: qpsbStr
      };
    });
    return {
      success:    true,
      programmes: Object.keys(progs).sort().map(function(k) { return progs[k]; })
    };
  } catch(e) {
    return { success: false, message: e.message };
  }
}


// ============================================
// FILE CHECKING FUNCTIONS
// ============================================

function performPreQPSBCheck(degree, department, programme) {
  var qpsbFolder = null, qpsbFolderId = null, folderUrl = '', folderName = '';
  try {
    Logger.log('PRE-QPSB: degree=' + degree + ' dept=' + department + ' prog=' + programme);
    const data    = getSpreadsheetData();
    const courses = filterCourseData(data, degree, department, programme);

    if (courses.length === 0) {
      return { success: false,
        message: 'No courses found for:<br><strong>Degree:</strong> ' + degree +
                 '<br><strong>Department:</strong> ' + department +
                 '<br><strong>Programme:</strong> ' + programme +
                 '<br><br><em>Filters: Course Type=Theory, ESE Max&gt;0, not SWAYAM</em>' };
    }

    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder for <strong>' + department + '</strong><br>ID: <code>' + qpsbFolderId + '</code><br>' + e.message };
    }

    const results = [];
    courses.forEach(function(course) {
      var cr = { courseCode: course.code, courseTitle: course.title, folders: {} };
      CONFIG.SUBFOLDERS.PRE_QPSB.forEach(function(fName) {
        
      });
      results.push(cr);
    });

    return { success: true, checkType: 'pre', results: results, totalCourses: courses.length,
             degree: degree, department: department, programme: programme,
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPreQPSBCheck: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
}

function performPostQPSBCheck(degree, department, programme) {
  var qpsbFolder = null, qpsbFolderId = null, folderUrl = '', folderName = '';
  try {
    Logger.log('POST-QPSB: degree=' + degree + ' dept=' + department + ' prog=' + programme);
    const data    = getSpreadsheetData();
    const courses = filterCourseData(data, degree, department, programme);
    if (courses.length === 0)
      return { success: false, message: 'No courses found for:<br><strong>Degree:</strong> ' + degree +
        '<br><strong>Department:</strong> ' + department + '<br><strong>Programme:</strong> ' + programme };

    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder for <strong>' + department + '</strong>: ' + e.message };
    }

    var finalFolder = findSubfolder(qpsbFolder, CONFIG.SUBFOLDERS.POST_QPSB.MAIN_FOLDER);
    if (!finalFolder)
      return { success: false, message: 'Final Submission folder not found in: ' + folderName };

    // ── Build subfolder file index ONCE ───────────────────────────
    var subfolderIndex = buildPostSubfolderIndex(finalFolder);

    const results = [];
    courses.forEach(function(course) {
      var courseCode = course.code ? course.code.toString().trim().toLowerCase() : '';
      var cr = { courseCode: course.code, courseTitle: course.title, folderExists: true, subfolders: {} };
      CONFIG.SUBFOLDERS.POST_QPSB.REQUIRED_SUBFOLDERS.forEach(function(subName) {
        var names = subfolderIndex[subName];
        if (names === null) {
          cr.subfolders[subName] = { exists: false, fileCount: 0 };
        } else {
          var count = 0;
          for (var i = 0; i < names.length; i++) { if (names[i].indexOf(courseCode) === 0) count++; }
          cr.subfolders[subName] = { exists: count > 0, fileCount: count };
        }
      });
      results.push(cr);
    });

    var courseCodes  = courses.map(function(c) { return c.code ? c.code.toString().trim() : ''; }).filter(Boolean);
    var blueprintMap = getBlueprintStatusMap(courseCodes);
    results.forEach(function(cr) {
      var code = cr.courseCode ? cr.courseCode.toString().trim() : '';
      cr.blueprintConfirmed = blueprintMap[code] || 'not_found';
    });

    return { success: true, checkType: 'post', results: results, totalCourses: courses.length,
             degree: degree, department: department, programme: programme,
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPostQPSBCheck: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
}


function performPostQPSBCheckAll(degree, department) {
  try {
    Logger.log('POST-QPSB ALL: degree=' + degree + ' dept=' + department);

    var progsResult = getProgrammes(degree, department);
    if (!progsResult.success || !progsResult.programmes.length)
      return { success: false, message: 'No programmes found for <strong>' + department + '</strong>.' };

    var qpsbFolderId, qpsbFolder, folderUrl = '', folderName = '';
    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder: ' + e.message };
    }

    var finalFolder = findSubfolder(qpsbFolder, CONFIG.SUBFOLDERS.POST_QPSB.MAIN_FOLDER);
    if (!finalFolder)
      return { success: false, message: 'Final Submission folder not found in: ' + folderName };

    // ── Build subfolder file index ONCE for all programmes ────────
    var subfolderIndex = buildPostSubfolderIndex(finalFolder);

    var data    = getSpreadsheetData();
    var results = [];

    progsResult.programmes.forEach(function(programme) {
      var courses = filterCourseData(data, degree, department, programme);
      courses.forEach(function(course) {
        var courseCode = course.code ? course.code.toString().trim().toLowerCase() : '';
        var cr = { courseCode: course.code, courseTitle: course.title, programme: programme,
                   folderExists: true, subfolders: {} };
        CONFIG.SUBFOLDERS.POST_QPSB.REQUIRED_SUBFOLDERS.forEach(function(subName) {
          var names = subfolderIndex[subName];
          if (names === null) {
            cr.subfolders[subName] = { exists: false, fileCount: 0 };
          } else {
            var count = 0;
            for (var i = 0; i < names.length; i++) { if (names[i].indexOf(courseCode) === 0) count++; }
            cr.subfolders[subName] = { exists: count > 0, fileCount: count };
          }
        });
        results.push(cr);
      });
    });

    if (!results.length)
      return { success: false, message: 'No Theory courses found for <strong>' + department + '</strong>.' };

    var allCodes = results.map(function(cr) {
      return cr.courseCode ? cr.courseCode.toString().trim() : '';
    }).filter(Boolean);
    var blueprintMap = getBlueprintStatusMap(allCodes);
    results.forEach(function(cr) {
      var code = cr.courseCode ? cr.courseCode.toString().trim() : '';
      cr.blueprintConfirmed = blueprintMap[code] || 'not_found';
    });

    return { success: true, checkType: 'post', results: results, totalCourses: results.length,
             degree: degree, department: department, programme: 'All Programmes',
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPostQPSBCheckAll: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
}


function performPreQPSBCheck(degree, department, programme) {
  var qpsbFolder = null, qpsbFolderId = null, folderUrl = '', folderName = '';
  try {
    Logger.log('PRE-QPSB: degree=' + degree + ' dept=' + department + ' prog=' + programme);
    const data    = getSpreadsheetData();
    const courses = filterCourseData(data, degree, department, programme);
    if (courses.length === 0)
      return { success: false, message: 'No courses found for:<br><strong>Degree:</strong> ' + degree +
        '<br><strong>Department:</strong> ' + department + '<br><strong>Programme:</strong> ' + programme +
        '<br><br><em>Filters: Course Type=Theory, ESE Max&gt;0, not SWAYAM</em>' };

    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder for <strong>' + department + '</strong><br>ID: <code>' + qpsbFolderId + '</code><br>' + e.message };
    }

    // ── Build pre-QPSB subfolder index ONCE ───────────────────────
    var preIndex = buildPreSubfolderIndex(qpsbFolder);

    const results = [];
    courses.forEach(function(course) {
      var cr = { courseCode: course.code, courseTitle: course.title, folders: {} };
      CONFIG.SUBFOLDERS.PRE_QPSB.forEach(function(fName) {
        cr.folders[fName] = matchPreSubfolder(preIndex, fName, course.code);
      });
      results.push(cr);
    });

    return { success: true, checkType: 'pre', results: results, totalCourses: courses.length,
             degree: degree, department: department, programme: programme,
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPreQPSBCheck: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
}


function performPreQPSBCheckAll(degree, department) {
  try {
    Logger.log('PRE-QPSB ALL: degree=' + degree + ' dept=' + department);

    var progsResult = getProgrammes(degree, department);
    if (!progsResult.success || !progsResult.programmes.length)
      return { success: false, message: 'No programmes found for <strong>' + department + '</strong>.' };

    var qpsbFolderId, qpsbFolder, folderUrl = '', folderName = '';
    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder: ' + e.message };
    }

    // ── Build pre-QPSB subfolder index ONCE for all programmes ────
    var preIndex = buildPreSubfolderIndex(qpsbFolder);

    var data    = getSpreadsheetData();
    var results = [];

    

    if (!results.length)
      return { success: false, message: 'No Theory courses found for <strong>' + department + '</strong>.' };

    return { success: true, checkType: 'pre', results: results, totalCourses: results.length,
             degree: degree, department: department, programme: 'All Programmes',
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPreQPSBCheckAll: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
} 

function performPreQPSBCheckAll(degree, department) {
  try {
    Logger.log('PRE-QPSB ALL: degree=' + degree + ' dept=' + department);

    var progsResult = getProgrammes(degree, department);
    if (!progsResult.success || !progsResult.programmes.length)
      return { success: false, message: 'No programmes found for <strong>' + department + '</strong>.' };

    var qpsbFolderId, qpsbFolder, folderUrl = '', folderName = '';
    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder: ' + e.message };
    }

    var data    = getSpreadsheetData();
    var results = [];

    progsResult.programmes.forEach(function(programme) {
      var courses = filterCourseData(data, degree, department, programme);
      courses.forEach(function(course) {
        var cr = { courseCode: course.code, courseTitle: course.title, programme: programme, folders: {} };
        CONFIG.SUBFOLDERS.PRE_QPSB.forEach(function(fName) {
          var countAll = (fName === '1) Syllabus' || fName === '2) QP - Pattern' || fName === '3) Model QP');
          cr.folders[fName] = checkCourseInFolder(qpsbFolder, fName, course.code, countAll);
        });
        results.push(cr);
      });
    });

    if (!results.length)
      return { success: false, message: 'No Theory courses found for <strong>' + department + '</strong>.' };

    return { success: true, checkType: 'pre', results: results, totalCourses: results.length,
             degree: degree, department: department, programme: 'All Programmes',
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPreQPSBCheckAll: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
}


function performPostQPSBCheckAll(degree, department) {
  try {
    Logger.log('POST-QPSB ALL: degree=' + degree + ' dept=' + department);

    var progsResult = getProgrammes(degree, department);
    if (!progsResult.success || !progsResult.programmes.length)
      return { success: false, message: 'No programmes found for <strong>' + department + '</strong>.' };

    var qpsbFolderId, qpsbFolder, folderUrl = '', folderName = '';
    try { qpsbFolderId = getQPSBFolderId(department, degree); }
    catch(e) { return { success: false, message: 'Cannot find folder for <strong>' + department + '</strong>: ' + e.message }; }

    try {
      qpsbFolder = DriveApp.getFolderById(qpsbFolderId);
      folderUrl  = qpsbFolder.getUrl();
      folderName = qpsbFolder.getName();
    } catch(e) {
      return { success: false, message: 'Cannot access folder: ' + e.message };
    }

    var finalFolder = findSubfolder(qpsbFolder, CONFIG.SUBFOLDERS.POST_QPSB.MAIN_FOLDER);
    if (!finalFolder)
      return { success: false, message: 'Final Submission folder not found in: ' + folderName };

    var data    = getSpreadsheetData();
    var results = [];

   // ── Build subfolder file index ONCE for all programmes ────────
    var subfolderIndex = buildPostSubfolderIndex(finalFolder);

    progsResult.programmes.forEach(function(programme) {
      var courses = filterCourseData(data, degree, department, programme);
      courses.forEach(function(course) {
        var courseCode = course.code ? course.code.toString().trim().toLowerCase() : '';
        var cr = { courseCode: course.code, courseTitle: course.title, programme: programme,
                  folderExists: true, subfolders: {} };
        CONFIG.SUBFOLDERS.POST_QPSB.REQUIRED_SUBFOLDERS.forEach(function(subName) {
          var names = subfolderIndex[subName];
          if (names === null) {
            cr.subfolders[subName] = { exists: false, fileCount: 0 };
          } else {
            var count = 0;
            for (var i = 0; i < names.length; i++) {
              if (names[i].indexOf(courseCode) === 0) count++;
            }
            cr.subfolders[subName] = { exists: count > 0, fileCount: count };
          }
        });
        results.push(cr);
      });
    });

    if (!results.length)
      return { success: false, message: 'No Theory courses found for <strong>' + department + '</strong>.' };

    // ── Blueprint status ──────────────────────────────────────────
    var allCodes = results.map(function(cr) {
      return cr.courseCode ? cr.courseCode.toString().trim() : '';
    }).filter(Boolean);
    var blueprintMap = getBlueprintStatusMap(allCodes);
    results.forEach(function(cr) {
      var code = cr.courseCode ? cr.courseCode.toString().trim() : '';
      cr.blueprintConfirmed = blueprintMap[code] || 'not_found';
    });

    return { success: true, checkType: 'post', results: results, totalCourses: results.length,
             degree: degree, department: department, programme: 'All Programmes',
             folderUrl: folderUrl, folderName: folderName };
  } catch(e) {
    Logger.log('FATAL in performPostQPSBCheckAll: ' + e.message);
    return { success: false, message: 'Unexpected error: ' + e.message };
  }
}


// ============================================
// HELPER FUNCTIONS
// ============================================

function checkCourseInFolder(parentFolder, subfolderName, courseCode, countAll) {
  var subfolder = findSubfolder(parentFolder, subfolderName);
  if (!subfolder) return { status: 'folder_not_found', files: [], count: 0 };
  var files = subfolder.getFiles(), matchingFiles = [];
  while (files.hasNext()) {
    var file = files.next(), name = file.getName();
    if (countAll || name.indexOf(courseCode) === 0) {
      matchingFiles.push({ name: name, url: file.getUrl(), id: file.getId() });
    }
  }
  return { status: matchingFiles.length > 0 ? 'found' : 'not_found', files: matchingFiles, count: matchingFiles.length };
}

// ── Subfolder index builders ──────────────────────────────────────

/**
 * Reads every file name from each Post-QPSB subfolder ONCE.
 * Returns { subfolderName: [lowercaseFilenames] | null }
 * null means the subfolder itself was not found.
 */
function buildPostSubfolderIndex(finalFolder) {
  var index = {};
  CONFIG.SUBFOLDERS.POST_QPSB.REQUIRED_SUBFOLDERS.forEach(function(subName) {
    var subfolder = findSubfolder(finalFolder, subName);
    if (!subfolder) {
      index[subName] = null;
      Logger.log('buildPostSubfolderIndex: "' + subName + '" not found');
      return;
    }
    var names = [];
    var iter  = subfolder.getFiles();
    while (iter.hasNext()) names.push(iter.next().getName().toLowerCase());
    index[subName] = names;
    Logger.log('buildPostSubfolderIndex: "' + subName + '" — ' + names.length + ' files indexed');
  });
  return index;
}

/**
 * Reads every file (name + url + id) from each Pre-QPSB subfolder ONCE.
 * Returns { subfolderName: { files:[{name,url,id}], countAll:bool } | null }
 */
function buildPreSubfolderIndex(qpsbFolder) {
  var index    = {};
  var countAll = { '1) Syllabus': true, '2) QP - Pattern': true, '3) Model QP': true };
  CONFIG.SUBFOLDERS.PRE_QPSB.forEach(function(fName) {
    var subfolder = findSubfolder(qpsbFolder, fName);
    if (!subfolder) {
      index[fName] = null;
      Logger.log('buildPreSubfolderIndex: "' + fName + '" not found');
      return;
    }
    var files = [], iter = subfolder.getFiles();
    while (iter.hasNext()) {
      var f = iter.next();
      files.push({ name: f.getName(), url: f.getUrl(), id: f.getId() });
    }
    index[fName] = { files: files, countAll: !!countAll[fName] };
    Logger.log('buildPreSubfolderIndex: "' + fName + '" — ' + files.length + ' files indexed');
  });
  return index;
}

/**
 * In-memory match against the pre-built pre-QPSB index.
 * Drop-in replacement for checkCourseInFolder.
 */
function matchPreSubfolder(preIndex, fName, courseCode) {
  var entry = preIndex[fName];
  if (!entry) return { status: 'folder_not_found', files: [], count: 0 };
  var matching = entry.countAll
    ? entry.files
    : entry.files.filter(function(f) { return f.name.indexOf(courseCode) === 0; });
  return { status: matching.length > 0 ? 'found' : 'not_found', files: matching, count: matching.length };
}

function findSubfolder(parentFolder, subfolderName) {
  try {
    var folders    = parentFolder.getFolders();
    var search     = subfolderName.trim();
    var searchLow  = search.toLowerCase();
    var list       = [];
    while (folders.hasNext()) list.push(folders.next());

    for (var i = 0; i < list.length; i++) if (list[i].getName() === search)                               return list[i];
    for (var i = 0; i < list.length; i++) if (list[i].getName().toLowerCase() === searchLow)              return list[i];
    var searchStripped = search.replace(/^\d+\)\s*/,'').trim().toLowerCase();
    for (var i = 0; i < list.length; i++) if (list[i].getName().replace(/^\d+\)\s*/,'').trim().toLowerCase() === searchStripped) return list[i];
    for (var i = 0; i < list.length; i++) if (list[i].getName().trim().toLowerCase() === searchLow)       return list[i];
    if (searchLow.indexOf('final submission') !== -1) {
      for (var i = 0; i < list.length; i++) {
        var n = list[i].getName().toLowerCase();
        if (n.indexOf('final submission') !== -1 && n.indexOf('qpsb') !== -1) return list[i];
      }
    }
    return null;
  } catch(e) { Logger.log('findSubfolder error: ' + e.message); return null; }
}

function clearCache() {
  CacheService.getUserCache().removeAll(['degrees_list', 'dept_folder_mapping']);
  return { success: true, message: 'Cache cleared successfully' };
}

// ============================================
// BLUEPRINT STATUS CHECK
// ============================================

/**
 * Given an array of course codes, opens each matching spreadsheet
 * in the Blueprint folder and reads the named range "qpsbCompletion"
 * on the "Blueprint" sheet.
 *
 * Returns: { courseCode: 'completed' | 'not_completed' | 'not_found' | 'error' }
 */
function getBlueprintStatusMap(courseCodes) {
  var BLUEPRINT_FOLDER_ID = '';
  var result = {};

  try {
    var folder = DriveApp.getFolderById(BLUEPRINT_FOLDER_ID);

    // ── Build filename → latest file entry ───────────────────────
    // For duplicates, keep only the most recently modified file.
    // trim() handles trailing newlines seen in some filenames.
    var fileIndex = {};
    var allFiles  = folder.getFiles();
    while (allFiles.hasNext()) {
      var f        = allFiles.next();
      var nameLow  = f.getName().trim().toLowerCase();
      var lastEdit = f.getLastUpdated().getTime(); // milliseconds

      if (!fileIndex[nameLow] || lastEdit > fileIndex[nameLow].lastEdit) {
        fileIndex[nameLow] = {
          id:       f.getId(),
          name:     f.getName().trim(),
          lastEdit: lastEdit
        };
      }
    }
    Logger.log('getBlueprintStatusMap: indexed ' + Object.keys(fileIndex).length + ' files (latest-edit wins for duplicates)');

    courseCodes.forEach(function(code) {
      if (!code) return;

      var codeLow  = code.trim().toLowerCase();
      var matchKey = null;

      // Find a file whose name STARTS WITH the course code
      for (var key in fileIndex) {
        if (key.indexOf(codeLow) === 0) {
          matchKey = key;
          break;
        }
      }

      if (!matchKey) {
        result[code] = 'not_found';
        Logger.log('Blueprint: no file starting with "' + code + '"');
        return;
      }

      var entry = fileIndex[matchKey];
      Logger.log('Blueprint: "' + code + '" → "' + entry.name + '" (last edited: ' + new Date(entry.lastEdit) + ')');

      try {
        var ss    = SpreadsheetApp.openById(entry.id);
        var sheet = ss.getSheetByName('Blueprint');
        if (!sheet) {
          result[code] = 'not_found';
          Logger.log('Blueprint: no "Blueprint" sheet in "' + entry.name + '"');
          return;
        }

        var range = ss.getRangeByName('qpsbCompletion')           // spreadsheet-scoped
         || ss.getRangeByName('Blueprint!qpsbCompletion'); // sheet-scoped
        if (!range) {
          result[code] = 'not_found';
          Logger.log('Blueprint: named range "qpsbCompletion" not found in "' + entry.name + '"');
          return;
        }

        var value    = range.getValue() ? range.getValue().toString().trim() : '';
        result[code] = (value === 'Complete') ? 'completed' : 'not_completed';
        Logger.log('Blueprint: ' + code + ' → ' + result[code] + ' (raw: "' + value + '")');

      } catch(e) {
        result[code] = 'error';
        Logger.log('Blueprint error for "' + entry.name + '": ' + e.message);
      }
    });

  } catch(e) {
    Logger.log('getBlueprintStatusMap FATAL: ' + e.message);
  }

  return result;
}


// ============================================
// PDF MASTER DOWNLOAD
// ============================================

function downloadPDFMasterFiles(degree, department, programme) {
  try {
    const courses = filterCourseData(getSpreadsheetData(), degree, department, programme);
    if (courses.length === 0) return { success: false, message: 'No courses found.' };

    var qpsbFolder      = DriveApp.getFolderById(getQPSBFolderId(department, degree));
    var finalFolder     = findSubfolder(qpsbFolder, CONFIG.SUBFOLDERS.POST_QPSB.MAIN_FOLDER);
    if (!finalFolder) return { success: false, message: 'Final Submission folder not found.' };

    var pdfFolder = findSubfolder(finalFolder, 'PDF Master');
    if (!pdfFolder) return { success: false, message: '"PDF Master" subfolder not found.' };

    var codeSet = {};
    courses.forEach(function(c) { if (c.code) codeSet[c.code.toString().trim().toLowerCase()] = true; });

    var blobs = [], iter = pdfFolder.getFiles();
    while (iter.hasNext()) {
      var file = iter.next(), nameLow = file.getName().toLowerCase();
      if (Object.keys(codeSet).some(function(c) { return nameLow.indexOf(c) === 0; })) {
        blobs.push(file.getBlob().setName(file.getName()));
      }
    }
    if (blobs.length === 0) return { success: false, message: 'No matching files in PDF Master.' };

    var zipName = programme.replace(/[^a-zA-Z0-9_\-() ]/g,'_') + '_PDF_Master.zip';
    var base64  = Utilities.base64Encode(Utilities.zip(blobs, zipName).getBytes());
    return { success: true, base64: base64, fileName: zipName, fileCount: blobs.length };
  } catch(e) {
    Logger.log('downloadPDFMasterFiles error: ' + e.message);
    return { success: false, message: e.message };
  }
}


// ============================================
// FOLDER STRUCTURE CREATION — RUN ONCE ONLY
// ============================================

function createQPSBFolderStructure() {
  const ROOT_FOLDER_ID      = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';
  const SOURCE_ROOT_ID      = '1PMDPr7XMNaj8mM1sQPiKhDP9zh9WT1yL';
  const TEMPLATE_FOLDER_ID  = '1-6bhfMXV4JcXE5T6RGxXC1O66fnSoG6H';
  const INSTRUCTIONS_FOLDER = '8) QPSB-Instructions and Guidelines for Reference';

  const SUBFOLDERS = [
    '1) Syllabus',
    '2) QP - Pattern',
    '3) Model QP',
    '4) Raw QP',
    '5) Formatted QP',
    '6) Raw Synopsis',
    '7) Final Submission - Folder for online QPSB',
    '8) QPSB-Instructions and Guidelines for Reference'
  ];

  const FINAL_SUBMISSION_SUBS = [
    'Word track',
    'Word Master',
    'PDF Master',
    'Final Synopsis'
  ];

  const DEGREE_PREFIX_MAP = {
    'Undergraduate': 'DUG-QPSB-',
    'Postgraduate':  'DPG-QPSB-',
    'Professional':  'DPRO-QPSB-',
    'Pre-Ph.D.':     null
  };

  const KEYWORD_TO_SUBFOLDER = [
    { keyword: 'SYLLABUS',    dest: '1) Syllabus'     },
    { keyword: 'QP PATTERN',  dest: '2) QP - Pattern' },
    { keyword: 'MODEL QP',    dest: '3) Model QP'     },
    { keyword: 'MODEL PAPER', dest: '3) Model QP'     }
  ];

  // ── Intermediate-folder routing maps (ported from regenerateDeptFolder) ──
  const DLL_PREFIX_MAP = [
    { prefix: 'UTEL', qpsb: 'DUG-QPSB-TELUGU'   },
    { prefix: 'USAN', qpsb: 'DUG-QPSB-SANSKRIT' },
    { prefix: 'UHIN', qpsb: 'DUG-QPSB-HINDI'    },
    { prefix: 'UELL', qpsb: 'DUG-QPSB-ELL'      },
    { prefix: 'UELS', qpsb: 'DUG-QPSB-ELL'      },
    { prefix: 'UENG', qpsb: 'DUG-QPSB-ELL'      },
    { prefix: 'PENG', qpsb: 'DPG-QPSB-ELL'      }
  ];

  const DHSS_PREFIX_MAP = [
    { prefix: 'UPHL', qpsb: 'DUG-QPSB-PHIL'    },
    { prefix: 'UPOL', qpsb: 'DUG-QPSB-POL'     },
    { prefix: 'UHIS', qpsb: 'DUG-QPSB-HISTORY' },
    { prefix: 'UPSY', qpsb: 'DUG-QPSB-PSY'     },
    { prefix: 'PECO', qpsb: 'DPG-QPSB-ECON'    }
  ];

  const DMACS_PREFIX_MAP = [
    { prefix: 'UCSH', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UCSP', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UDSC', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UMAM', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UMAT', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'USTH', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'MDSC', qpsb: 'DPG-QPSB-MDSC'       },
    { prefix: 'MTCS', qpsb: 'DPRO-QPSB-MATH & CS' }
  ];

  const DPHY_PREFIX_MAP = [
    { prefix: 'UPHY', qpsb: 'DUG-QPSB-PHY' },
    { prefix: 'PPHY', qpsb: 'DPG-QPSB-PHY' }
  ];

  const DPMAT_FOLDER_LIST = [
    'PMAT-201',
    'PMAT-202',
    'PMAT-402(AS-ARMF)',
    'PMAT-403(AS-ARMA)',
    'PMAT-404(AM-GT)'
  ];

  const PREPHD_BIO_FOLDER_LIST = [
    'PPHD-101A',
    'PPHD-104(BI-1)',
    'PPHD-105(BI-1)',
    'PPHD-106(BI-1)',
    'PPHD-104(BI-2)',
    'PPHD-105A(BI-2)',
    'PPHD-104A(BI-3)',
    'PPHD-105(BI-3)'
  ];

  const DMC_FOLDER_MAP = {
    'UCOM-202':        'DUG-QPSB-COMM-QT',
    'UCOM-402':        'DUG-QPSB-COMM-QT',
    'UCOM-403(E-1)':   'DUG-QPSB-COMM-QT',
    'UCOM-602(E-10)':  'DUG-QPSB-COMM-QT',
    'UCOM-602(E-13)':  'DUG-QPSB-COMM-QT',
    'UCOM-603(E-10)':  'DUG-QPSB-COMM-QT',
    'UCOM-603(E-13)':  'DUG-QPSB-COMM-QT',
    'UCOM-201':        'DUG-QPSB-COMM-NQT',
    'UCOM-203':        'DUG-QPSB-COMM-NQT',
    'UCOM-401':        'DUG-QPSB-COMM-NQT',
    'UCOM-403(E-2)':   'DUG-QPSB-COMM-NQT',
    'UCOM-403(E-3)':   'DUG-QPSB-COMM-NQT',
    'UCOM-404':        'DUG-QPSB-COMM-NQT',
    'UCOM-601':        'DUG-QPSB-COMM-NQT',
    'UCOM-602(E-11)':  'DUG-QPSB-COMM-NQT',
    'UCOM-602(E-12)':  'DUG-QPSB-COMM-NQT',
    'UCOM-602(E-8)':   'DUG-QPSB-COMM-NQT',
    'UCOM-603(E-11)':  'DUG-QPSB-COMM-NQT',
    'UCOM-603(E-12)':  'DUG-QPSB-COMM-NQT',
    'UCOM-603(E-5)':   'DUG-QPSB-COMM-NQT',
    'UCOM-604':        'DUG-QPSB-COMM-NQT',
    'MBAG-207(M-SMN)':   'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-208(M-CB)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-405(M-CB)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-405(M-RM)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-405(O-WCMLO)': 'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-406(HR-OCD)':  'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-406(M-SMM)':   'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-407(HR-SHRM)': 'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-407(M-BM)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-408(HR-MCCD)': 'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-408(M-IMC)':   'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-205':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-206':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-207(F-SAPM)':  'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-208(F-FSA)':   'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-401':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-402':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-405(F-D)':     'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-405(F-MAR)':   'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-407(M-DSCM)':  'DPRO-QPSB-MBA(BOARD-B)'
  };

  // MBA folders shared by both boards — must be indexed under BOTH targets.
  const MBA_SHARED = [
    'MBAG-201', 'MBAG-403', 'MBAG-404',
    'MBAG-207(M-SMN)', 'MBAG-208(M-CB)',
    'MBAG-405(M-CB)', 'MBAG-405(M-RM)', 'MBAG-405(O-WCMLO)',
    'MBAG-406(HR-OCD)', 'MBAG-406(M-SMM)',
    'MBAG-407(HR-SHRM)', 'MBAG-407(M-BM)',
    'MBAG-408(HR-MCCD)', 'MBAG-408(M-IMC)'
  ];

  try {
    var data = getSpreadsheetData(), depts = {};
    data.forEach(function(row) {
      var q = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!q) return;
      var qs     = q.toString().trim();
      var degree = getDegreeFromQPSB(qs);
      if (degree !== 'Unknown') depts[qs] = degree;
    });

    var keys = Object.keys(depts).sort();
    Logger.log('Departments to process: ' + keys.length);
    if (!keys.length) { Logger.log('No departments found.'); return; }

    var rootFolder = DriveApp.getFolderById(ROOT_FOLDER_ID);
    var sourceRoot = DriveApp.getFolderById(SOURCE_ROOT_ID);
    var now        = new Date();

    // ── Build source file index ONCE upfront ─────────────────────
    Logger.log('Building source file index...');
    var sourceFileIndex = {};

    // Helper: append every file in `folder` to sourceFileIndex[qpsb].
    // Using a bucket-append (not assignment) so multiple source subfolders
    // that map to the same QPSB dept accumulate instead of overwriting.
    function indexFolderFiles(qpsb, folder) {
      if (!qpsb) return;
      if (!sourceFileIndex[qpsb]) sourceFileIndex[qpsb] = [];
      var it = folder.getFiles();
      while (it.hasNext()) {
        var f = it.next();
        sourceFileIndex[qpsb].push({ id: f.getId(), name: f.getName() });
      }
    }

    function matchPrefix(map, subName) {
      var up = subName.toUpperCase();
      for (var p = 0; p < map.length; p++) {
        if (up.indexOf(map[p].prefix) === 0) return map[p].qpsb;
      }
      return null;
    }

    var degreeFolderIter = sourceRoot.getFolders();
    while (degreeFolderIter.hasNext()) {
      var degreeFolder = degreeFolderIter.next();
      var degreeName   = degreeFolder.getName();
      if (!(degreeName in DEGREE_PREFIX_MAP)) continue;

      var prefix         = DEGREE_PREFIX_MAP[degreeName];
      var deptFolderIter = degreeFolder.getFolders();
      while (deptFolderIter.hasNext()) {
        var srcDeptFolder = deptFolderIter.next();
        var srcDeptName   = srcDeptFolder.getName();

        // ── DLL intermediate folder ───────────────────────────────
        if (srcDeptName === 'DLL') {
          var dllIter = srcDeptFolder.getFolders();
          while (dllIter.hasNext()) {
            var dllSub = dllIter.next();
            indexFolderFiles(matchPrefix(DLL_PREFIX_MAP, dllSub.getName()), dllSub);
          }
          continue;
        }

        // ── DEDU intermediate folder ──────────────────────────────
        if (srcDeptName === 'DEDU') {
          var deduIter = srcDeptFolder.getFolders();
          while (deduIter.hasNext()) {
            var deduSub = deduIter.next();
            if (deduSub.getName().indexOf('BEDN') === 0) {
              indexFolderFiles('DPRO-QPSB-BED', deduSub);
            }
          }
          continue;
        }

        // ── DHSS intermediate folder ──────────────────────────────
        if (srcDeptName === 'DHSS') {
          var dhssIter = srcDeptFolder.getFolders();
          while (dhssIter.hasNext()) {
            var dhssSub = dhssIter.next();
            indexFolderFiles(matchPrefix(DHSS_PREFIX_MAP, dhssSub.getName()), dhssSub);
          }
          continue;
        }

        // ── DMC intermediate folder ───────────────────────────────
        if (srcDeptName === 'DMC') {
          var dmcIter = srcDeptFolder.getFolders();
          while (dmcIter.hasNext()) {
            var dmcSub     = dmcIter.next();
            var dmcSubName = dmcSub.getName();
            var dmcQpsb    = DMC_FOLDER_MAP[dmcSubName] || null;
            if (!dmcQpsb && dmcSubName.toUpperCase().indexOf('UBBA') === 0) {
              dmcQpsb = 'DUG-QPSB-BBA';
            }
            if (dmcQpsb) indexFolderFiles(dmcQpsb, dmcSub);
            // Shared MBA folders belong to BOTH boards
            if (MBA_SHARED.indexOf(dmcSubName) !== -1) {
              indexFolderFiles('DPRO-QPSB-MBA(BOARD-A)', dmcSub);
              indexFolderFiles('DPRO-QPSB-MBA(BOARD-B)', dmcSub);
            }
          }
          continue;
        }

        // ── DMACS intermediate folder ─────────────────────────────
        if (srcDeptName === 'DMACS') {
          var dmacsIter = srcDeptFolder.getFolders();
          while (dmacsIter.hasNext()) {
            var dmacsSub     = dmacsIter.next();
            var dmacsSubName = dmacsSub.getName();
            var dmacsQpsb    = (DPMAT_FOLDER_LIST.indexOf(dmacsSubName) !== -1)
              ? 'DPG-QPSB-MATH'
              : matchPrefix(DMACS_PREFIX_MAP, dmacsSubName);
            indexFolderFiles(dmacsQpsb, dmacsSub);
          }
          continue;
        }

        // ── DCHM intermediate folder ──────────────────────────────
        if (srcDeptName === 'DCHM') {
          var dchmIter = srcDeptFolder.getFolders();
          while (dchmIter.hasNext()) {
            var dchmSub = dchmIter.next();
            var up      = dchmSub.getName().toUpperCase();
            var dchmQpsb = up.indexOf('PCHM') === 0 ? 'DPG-QPSB-CHEM'
                         : up.indexOf('UCHM') === 0 ? 'DUG-QPSB-CHEM'
                         : null;
            indexFolderFiles(dchmQpsb, dchmSub);
          }
          continue;
        }

        // ── DPHY intermediate folder ──────────────────────────────
        if (srcDeptName === 'DPHY') {
          var dphyIter = srcDeptFolder.getFolders();
          while (dphyIter.hasNext()) {
            var dphySub = dphyIter.next();
            indexFolderFiles(matchPrefix(DPHY_PREFIX_MAP, dphySub.getName()), dphySub);
          }
          continue;
        }

        // ── Pre-Ph.D. intermediate folder ─────────────────────────
        // Structure: sourceRoot / Pre-Ph.D. (degree) / Pre-Ph.D. (dept) / course folders
        if (degreeName === 'Pre-Ph.D.' && srcDeptName === 'Pre-Ph.D.') {
          var prePhdIter = srcDeptFolder.getFolders();
          while (prePhdIter.hasNext()) {
            var prePhdSub = prePhdIter.next();
            var prePhdQpsb = (PREPHD_BIO_FOLDER_LIST.indexOf(prePhdSub.getName()) !== -1)
              ? 'Pre-PhD-BIO'
              : null;
            // Add more Pre-PhD sub-board exact lists here when needed
            indexFolderFiles(prePhdQpsb, prePhdSub);
          }
          continue;
        }

        // ── SWAYAM Inhouse-Exam intermediate folder ───────────────
        if (srcDeptName === 'SWAYAM Inhouse-Exam') {
          var swayamIter = srcDeptFolder.getFolders();
          while (swayamIter.hasNext()) {
            indexFolderFiles('SWAYAM', swayamIter.next());
          }
          continue;
        }

        // ── Normal direct department matching ─────────────────────
        var qpsbDept;
        if (degreeName === 'Pre-Ph.D.') {
          qpsbDept = 'Pre-PhD';
        } else {
          var fullName     = prefix + srcDeptName;
          var strippedName = prefix + srcDeptName.substring(1);
          if      (depts[fullName])     qpsbDept = fullName;
          else if (depts[strippedName]) qpsbDept = strippedName;
          else {
            Logger.log('Source index: no QPSB match for "' + srcDeptName + '" — tried "' + fullName + '" and "' + strippedName + '"');
            continue;
          }
        }

        var courseFolderIter = srcDeptFolder.getFolders();
        while (courseFolderIter.hasNext()) {
          indexFolderFiles(qpsbDept, courseFolderIter.next());
        }
      }
    }
    Object.keys(sourceFileIndex).forEach(function(k) {
      Logger.log('Source index: ' + k + ' → ' + sourceFileIndex[k].length + ' files');
    });
    Logger.log('Source index built for ' + Object.keys(sourceFileIndex).length + ' departments.');

    // ── Load instruction PDFs from template folder ────────────────
    var templatePDFs   = [];
    var templateFolder;
    try {
      templateFolder           = DriveApp.getFolderById(TEMPLATE_FOLDER_ID);
      var templateInstructions = findSubfolder(templateFolder, INSTRUCTIONS_FOLDER);
      if (templateInstructions) {
        var tFiles = templateInstructions.getFiles();
        while (tFiles.hasNext()) {
          var f = tFiles.next();
          templatePDFs.push({ id: f.getId(), name: f.getName() });
        }
        Logger.log('Template PDFs found: ' + templatePDFs.length);
      } else {
        Logger.log('WARNING: Template instructions subfolder not found.');
      }
    } catch(e) {
      Logger.log('WARNING: Could not load template folder: ' + e.message);
    }

    // ── Load template root files (items 11, 12) ───────────────────
    var templateRootFiles = [];
    try {
      if (templateFolder) {
        var rootFiles = templateFolder.getFiles();
        while (rootFiles.hasNext()) {
          var rf = rootFiles.next();
          templateRootFiles.push({ id: rf.getId(), name: rf.getName() });
        }
        Logger.log('Template root files found: ' + templateRootFiles.length);
      } else {
        Logger.log('WARNING: Skipping root files — template folder not loaded.');
      }
    } catch(e) {
      Logger.log('WARNING: Could not load template root files: ' + e.message);
    }

    // ── Sheet setup ───────────────────────────────────────────────
    var ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName('QPSB_Folder');
    if (!sheet) {
      sheet = ss.insertSheet('QPSB_Folder');
      sheet.getRange(1, 1, 1, 17).setValues([[
        'Department', 'Degree', 'Folder Name', 'Folder ID', 'Folder URL', 'Date Created',
        'Faculty Name', 'Faculty Email', 'Selected By', 'Submission Time', 'Status',
        'Action By', 'Action Time', 'Rejection Reason', 'Available Dates',
        'Selected Date', 'Date Confirmed Time'
      ]]);
    }

    var existingRowIndex = {};
    var sheetData        = sheet.getDataRange().getValues();
    for (var ri = 1; ri < sheetData.length; ri++) {
      var rDept   = sheetData[ri][BC.DEPARTMENT] ? sheetData[ri][BC.DEPARTMENT].toString() : '';
      var rDegree = sheetData[ri][BC.DEGREE]     ? sheetData[ri][BC.DEGREE].toString()     : '';
      if (!rDept || !rDegree) continue;
      var rKey = rDept + '||' + rDegree;
      if (!existingRowIndex[rKey]) existingRowIndex[rKey] = [];
      existingRowIndex[rKey].push(ri + 1);
    }
    Logger.log('Existing sheet rows indexed: ' + Object.keys(existingRowIndex).length);

    // Helper used in the File 11 member step — strips honorifics/spaces.
    function normalizeForFile11(name) {
      return name
        .replace(/^(Dr\.|Dr|Prof\.|Prof|Mr\.|Mr|Mrs\.|Mrs|Ms\.|Ms|Smt\.|Smt)\s+/i, '')
        .replace(/\s+/g, '')
        .toLowerCase();
    }

    // ── Process each department ───────────────────────────────────
    keys.forEach(function(dept, idx) {
      if (idx > 0) Utilities.sleep(2000);
      var degree = depts[dept];
      Logger.log('--- Processing: ' + dept + ' (' + degree + ') ---');

      var existing   = rootFolder.getFoldersByName(dept);
      var deptFolder = existing.hasNext() ? existing.next() : rootFolder.createFolder(dept);
      Logger.log((existing.hasNext() ? 'Found: ' : 'Created: ') + dept);

      SUBFOLDERS.forEach(function(name) {
        var sub = deptFolder.getFoldersByName(name);
        if (!sub.hasNext()) {
          deptFolder.createFolder(name);
          Utilities.sleep(500);
        }
      });

      var finalIter = deptFolder.getFoldersByName('7) Final Submission - Folder for online QPSB');
      if (!finalIter.hasNext()) finalIter = deptFolder.getFoldersByName('Final Submission - Folder for online QPSB');
      if (finalIter.hasNext()) {
        var finalFolder = finalIter.next();
        FINAL_SUBMISSION_SUBS.forEach(function(sub) {
          var subIter = finalFolder.getFoldersByName(sub);
          if (!subIter.hasNext()) {
            finalFolder.createFolder(sub);
            Utilities.sleep(500);
          }
        });
      }

      // ── Populate 1) Syllabus, 2) QP-Pattern, 3) Model QP ─────────
      var srcFiles = sourceFileIndex[dept] || [];
      if (srcFiles.length === 0) {
        Logger.log('  No source files found for: ' + dept);
      } else {
        srcFiles.forEach(function(sf) {
          var nameUpper = sf.name.toUpperCase();
          for (var k = 0; k < KEYWORD_TO_SUBFOLDER.length; k++) {
            if (nameUpper.indexOf(KEYWORD_TO_SUBFOLDER[k].keyword) !== -1) {
              var targetFolder = findSubfolder(deptFolder, KEYWORD_TO_SUBFOLDER[k].dest);
              if (!targetFolder) {
                Logger.log('  SKIP — subfolder not found: ' + KEYWORD_TO_SUBFOLDER[k].dest);
                break;
              }
              var alreadyExists = targetFolder.getFilesByName(sf.name);
              if (alreadyExists.hasNext()) {
                Logger.log('  EXISTS — ' + sf.name);
              } else {
                Drive.Files.create({
                  name:            sf.name,
                  mimeType:        'application/vnd.google-apps.shortcut',
                  shortcutDetails: { targetId: sf.id },
                  parents:         [targetFolder.getId()]
                });
                Logger.log('  SHORTCUT — ' + sf.name + ' → ' + KEYWORD_TO_SUBFOLDER[k].dest);
                Utilities.sleep(300);
              }
              break;
            }
          }
        });
      }

      // ── Instruction PDF shortcuts ─────────────────────────────────
      if (templatePDFs.length > 0) {
        var instrIter = deptFolder.getFoldersByName(INSTRUCTIONS_FOLDER);
        if (instrIter.hasNext()) {
          var instrFolderId = instrIter.next().getId();
          templatePDFs.forEach(function(pdf) {
            try {
              Drive.Files.create({
                name:     pdf.name,
                mimeType: 'application/vnd.google-apps.shortcut',
                shortcutDetails: { targetId: pdf.id },
                parents:  [instrFolderId]
              });
              Utilities.sleep(300);
              Logger.log('  Shortcut: ' + pdf.name);
            } catch(e) {
              Logger.log('  Shortcut failed: ' + pdf.name + ' — ' + e.message);
            }
          });
        }
      }

      // ── Copy/convert template root files (11, 12) ─────────────────
      if (templateRootFiles.length > 0) {
        templateRootFiles.forEach(function(rf) {
          try {
            var isFile11     = rf.name.toLowerCase().indexOf('scrutiny report') !== -1 || rf.name.indexOf('124') !== -1;
            var isFile12     = rf.name.toLowerCase().indexOf('covering letter') !== -1 || rf.name.indexOf('126') !== -1;
            var existingFile = deptFolder.getFilesByName(rf.name);

            if (!existingFile.hasNext()) {
              if (isFile11 || isFile12) {
                var converted = Drive.Files.copy(
                  { name: rf.name, mimeType: 'application/vnd.google-apps.document', parents: [deptFolder.getId()] },
                  rf.id
                );
                Utilities.sleep(1000);

                var doc        = DocumentApp.openById(converted.id);
                var body       = doc.getBody();
                var programmes = getProgrammesForHoD(dept, data);

                if (isFile11) {
                  body.replaceText('(?i)<Programme_name>', programmes.join(' / '));
                  var hodName11 = getHoDNameForDepartment(dept) || '';
                  if (hodName11) body.replaceText('(?i)<chairperson>', hodName11);
                  body.replaceText('(?i)<date>', Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMMM yyyy'));
                  var examPeriod11 = getAppConfig('EXAM_PERIOD_FULL') || 'April 2026';
                  body.replaceText('(?i)<Month_Year>', examPeriod11);
                  applyDegreeStrikethrough(body, degree);   // FIX #3
                  Logger.log('  File 11 done: ' + dept + ' | HoD: ' + hodName11);
                }

                if (isFile12) {
                  var degree12 = getDegreeFromQPSB(dept);
                  body.replaceText('(?i)<programme_name>', programmes.join(' / '));
                  body.replaceText('(?i)<degree>',         degree12);
                  body.replaceText('(?i)<date>',           Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMMM yyyy'));
                  replaceCourseTablePlaceholders(body, dept, data);
                  Logger.log('  File 12 done: ' + dept);
                }

                doc.saveAndClose();
              } else {
                DriveApp.getFileById(rf.id).makeCopy(rf.name, deptFolder);
              }
              Utilities.sleep(300);
              Logger.log('  File done: ' + rf.name);
            } else {
              Logger.log('  Already exists: ' + rf.name);
            }
          } catch(e) {
            Logger.log('  File failed: ' + rf.name + ' — ' + e.message);
          }
        });
      }

      // ── File 10 — create blank Google Doc ────────────────────────
      try {
        var file10Name = '10) Change Required';
        var existing10 = deptFolder.getFilesByName(file10Name);
        if (!existing10.hasNext()) {
          var doc10     = DocumentApp.create(file10Name);
          var doc10File = DriveApp.getFileById(doc10.getId());
          deptFolder.addFile(doc10File);
          DriveApp.getRootFolder().removeFile(doc10File);
          Logger.log('  File 10 created: ' + file10Name);
          Utilities.sleep(300);
        } else {
          Logger.log('  File 10 already exists: ' + file10Name);
        }
      } catch(e) {
        Logger.log('  File 10 creation failed: ' + e.message);
      }

      // ── Write sheet row ───────────────────────────────────────────
      var rowKey       = dept + '||' + degree;
      var existingRows = existingRowIndex[rowKey];

      if (existingRows && existingRows.length > 0) {
        existingRows.forEach(function(rowNum) {
          sheet.getRange(rowNum, BC.FOLDER_NAME  + 1).setValue(deptFolder.getName());
          sheet.getRange(rowNum, BC.FOLDER_ID    + 1).setValue(deptFolder.getId());
          sheet.getRange(rowNum, BC.FOLDER_URL   + 1).setValue(deptFolder.getUrl());
          sheet.getRange(rowNum, BC.DATE_CREATED + 1).setValue(now);
        });
        Logger.log('  Sheet updated: ' + existingRows.length + ' row(s)');
      } else {
        sheet.appendRow([
          dept, degree,
          deptFolder.getName(), deptFolder.getId(), deptFolder.getUrl(), now,
          '', '', '', '', '', '', '', '', '', '', ''
        ]);
        Logger.log('  Sheet row appended: ' + dept);
      }

      // ── Update member names in File 11 if selection already exists ──
      try {
        var boardRows  = getQPSBBoardRows(dept, degree);

        // FIX #2 — exclude the HoD so they don't appear as both
        // Chairperson and Member_1.
        var hodName11x = (getHoDNameForDepartment(dept) || '').split(',')[0].trim();
        var hodEmail11x = (getHoDEmailForDepartment(dept) || '').toLowerCase();
        var hodNorm11x = normalizeForFile11(hodName11x);

        var memberNames = boardRows.filter(function(r) {
          var rEmail = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
          var rName  = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim() : '';
          return rEmail !== hodEmail11x && normalizeForFile11(rName) !== hodNorm11x;
        }).map(function(r) {
          return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
        }).filter(Boolean);

        if (memberNames.length > 0) {
          updateScrutinyReportFile(deptFolder, null, memberNames);
          Logger.log('  File 11 members updated: ' + memberNames.join(', '));
        } else {
          Logger.log('  File 11 members: no selection yet — skipping');
        }
      } catch(e) {
        Logger.log('  File 11 member update failed: ' + e.message);
      }

    }); // end keys.forEach

    Logger.log('createQPSBFolderStructure: DONE. Root: ' + rootFolder.getUrl());

  } catch(e) {
    Logger.log('FATAL: ' + e.message + '\n' + e.stack);
  }
}


// ============================================
// DEBUG
// ============================================

function showActualValues() {
  var data = getSpreadsheetData(), qv = {}, pv = {};
  data.forEach(function(row) {
    var q = row[CONFIG.COLUMNS.QPSB_DEPT], p = row[CONFIG.COLUMNS.PROGRAMME];
    if (q) qv[q] = (qv[q]||0)+1;
    if (p) pv[p] = (pv[p]||0)+1;
  });
  Logger.log('=== QPSB VALUES ===');
  for (var k in qv) Logger.log('"'+k+'": '+qv[k]+' rows | Degree: '+getDegreeFromQPSB(k));
  Logger.log('\n=== PROGRAMME VALUES ===');
  for (var k in pv) Logger.log('"'+k+'": '+pv[k]+' rows');
}

function debugUserEmail() {
  var e = Session.getActiveUser().getEmail();
  Logger.log('Email: "'+e+'" len:'+e.length);
  for (var m in CONFIG.HOD_MAPPING) Logger.log('Config: "'+m+'" match:'+(e===m));
}


// ════════════════════════════════════════════════════════════════
// TAB 1 — QPSB CONSTITUTION
// ════════════════════════════════════════════════════════════════

const QPSB_FOLDER_SHEET_NAME = 'QPSB_Folder';
const APP_CONFIG_SHEET_NAME  = 'App_Config';

const BC = {
  DEPARTMENT:       0,
  DEGREE:           1,
  FOLDER_NAME:      2,
  FOLDER_ID:        3,
  FOLDER_URL:       4,
  DATE_CREATED:     5,
  FACULTY_NAME:     6,
  FACULTY_EMAIL:    7,
  SELECTED_BY:      8,
  SUBMISSION_TIME:  9,
  STATUS:           10,
  ACTION_BY:        11,
  ACTION_TIME:      12,
  REJECTION_REASON: 13,
  AVAILABLE_DATES:  14,
  SELECTED_DATE:    15,
  DATE_CONFIRMED_TIME: 16
};

const STATUS = { SUBMITTED:'Submitted', APPROVED:'Approved', REJECTED:'Rejected', LOCKED:'Locked' };


// ── App Config ───────────────────────────────────────────────────

function getAppConfig(key) {
  try {
    var sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(APP_CONFIG_SHEET_NAME);
    if (!sheet) return null;
    var data = sheet.getDataRange().getValues();
    for (var i=0; i<data.length; i++) if (data[i][0]===key) return data[i][1]?data[i][1].toString():null;
    return null;
  } catch(e) { Logger.log('getAppConfig error: '+e.message); return null; }
}

function setAppConfig(key, value) {
  try {
    var ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName(APP_CONFIG_SHEET_NAME);
    if (!sheet) { sheet = ss.insertSheet(APP_CONFIG_SHEET_NAME); sheet.getRange(1,1,1,2).setValues([['Key','Value']]); }
    var data = sheet.getDataRange().getValues();
    for (var i=1; i<data.length; i++) if (data[i][0]===key) { sheet.getRange(i+1,2).setValue(value); return; }
    sheet.appendRow([key,value]);
  } catch(e) { Logger.log('setAppConfig error: '+e.message); throw e; }
}


function getOrCreateQPSBFolderSheet() {
  var ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  var sheet = ss.getSheetByName(QPSB_FOLDER_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(QPSB_FOLDER_SHEET_NAME);
    sheet.getRange(1, 1, 1, 17).setValues([[
      'Department', 'Degree', 'Folder Name', 'Folder ID', 'Folder URL', 'Date Created',
      'Faculty Name', 'Faculty Email', 'Selected By', 'Submission Time', 'Status',
      'Action By', 'Action Time', 'Rejection Reason', 'Available Dates',
      'Selected Date', 'Date Confirmed Time'
    ]]);
  }
  return sheet;
}

function getQPSBBoardRows(department, degree) {
  try {
    var data = getOrCreateQPSBFolderSheet().getDataRange().getValues();
    if (data.length <= 1) return [];
    return data.slice(1).filter(function(r) {
      return r[BC.DEPARTMENT] === department &&
       (r[BC.DEGREE] === degree ||
        (degree === 'Pre-PhD' && (!r[BC.DEGREE] || r[BC.DEGREE] === '')));
    });
  } catch(e) { Logger.log('getQPSBBoardRows error: ' + e.message); return []; }
}

function deleteQPSBBoardRows(department, degree) {
  var sheet = getOrCreateQPSBFolderSheet();
  var data  = sheet.getDataRange().getValues();
  for (var i = data.length - 1; i >= 1; i--) {
    var rowDegree   = data[i][BC.DEGREE] ? data[i][BC.DEGREE].toString() : '';
    var degreeMatch = rowDegree === degree ||
                      (degree === 'Pre-PhD' && (!rowDegree || rowDegree === ''));
    if (data[i][BC.DEPARTMENT] === department && degreeMatch)
      sheet.deleteRow(i + 1);
  }
}

function updateQPSBBoardRows(department, degree, updateObj) {
  var sheet = getOrCreateQPSBFolderSheet();
  var data  = sheet.getDataRange().getValues();

  for (var i = 1; i < data.length; i++) {
    var rowDept   = data[i][BC.DEPARTMENT] ? data[i][BC.DEPARTMENT].toString().trim() : '';
    var rowDegree = data[i][BC.DEGREE]     ? data[i][BC.DEGREE].toString().trim()     : '';
    var degreeMatch = (rowDegree === degree) ||
                      (degree === 'Pre-PhD' && (!rowDegree || rowDegree === ''));

    if (rowDept === department.trim() && degreeMatch) {
      Object.keys(updateObj).forEach(function(col) {
        if (updateObj[col] !== null && updateObj[col] !== undefined)
          sheet.getRange(i + 1, parseInt(col) + 1).setValue(updateObj[col]);
      });
    }
  }

  SpreadsheetApp.flush();
}
// ════════════════════════════════════════════════════════════════
// CMF-BASED DEPARTMENT ROSTER
// Source of truth for QPSB faculty pool: the CMF teaching team,
// NOT the single paper setter. Returns everyone who teaches any
// course in the department, deduped by email, tagged with campus
// and the course code(s) they teach.
// ════════════════════════════════════════════════════════════════

// ── FILL THESE IN ────────────────────────────────────────────────
var CMF_SPREADSHEET_ID = '1pNnjKYdqRBrBGGev3SAuA7duJPqd1Wg2y6hN-aFvsxs';
var CMF_SHEET_NAME     = 'CMF';
// ─────────────────────────────────────────────────────────────────

// Campus block prefixes → full campus names
var CMF_CAMPUS_BLOCKS = [
  { prefix: 'ATP', campus: 'Anantapur'         },
  { prefix: 'PSN', campus: 'Prasanthi Nilayam' },
  { prefix: 'BRN', campus: 'Brindavan'         },
  { prefix: 'NDG', campus: 'Nandigiri'         }
];

/**
 * Builds courseCode -> QPSB_DEPT from Sheet1.
 * Course code is the bridge between Sheet1 (which knows the dept)
 * and the CMF tab (which knows the teaching team).
 */
function buildCourseToDeptMap() {
  var data = getSpreadsheetData();
  var map  = {};
  data.forEach(function(row) {
    var code = row[CONFIG.COLUMNS.COURSE_CODE];
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    if (!code || !qpsb) return;
    var codeKey = code.toString().trim().toLowerCase();
    if (!map[codeKey]) map[codeKey] = qpsb.toString().trim();
  });
  return map;
}

/**
 * Reads the CMF tab and returns the teaching roster for `department`.
 * Output: array of { name, email, campus, courses: [codes] }
 * Deduped by lowercased email; a person teaching several courses
 * accumulates all their course codes.
 */
function getDepartmentRosterFromCMF(department) {
  try {
    var ss    = SpreadsheetApp.openById(CMF_SPREADSHEET_ID);
    var sheet = ss.getSheetByName(CMF_SHEET_NAME);
    if (!sheet) {
      Logger.log('getDepartmentRosterFromCMF: tab "' + CMF_SHEET_NAME + '" not found.');
      return [];
    }

    var values = sheet.getDataRange().getValues();
    if (values.length < 2) {
      Logger.log('getDepartmentRosterFromCMF: CMF tab has no data rows.');
      return [];
    }

    // ── Map header names -> column indices (survives reordering) ──
    var header   = values[0];
    var colIndex = {};
    header.forEach(function(h, i) {
      if (h) colIndex[h.toString().trim()] = i;
    });

    var ccCol = colIndex['Course Code (CC)'];
    if (ccCol === undefined) {
      Logger.log('getDepartmentRosterFromCMF: "Course Code (CC)" header not found.');
      return [];
    }

    // ── Resolve T1..T4 name/email column indices for each campus ──
    // For each block prefix, find PREFIX-Tn and PREFIX-Tn-Email ID.
    var teacherCols = [];   // { nameIdx, emailIdx, campus }
    CMF_CAMPUS_BLOCKS.forEach(function(block) {
      for (var n = 1; n <= 4; n++) {
        var nameHeader  = block.prefix + '-T' + n;
        var emailHeader = block.prefix + '-T' + n + '-Email ID';
        var nameIdx     = colIndex[nameHeader];
        var emailIdx    = colIndex[emailHeader];
        if (nameIdx !== undefined && emailIdx !== undefined) {
          teacherCols.push({ nameIdx: nameIdx, emailIdx: emailIdx, campus: block.campus });
        }
      }
    });

    if (!teacherCols.length) {
      Logger.log('getDepartmentRosterFromCMF: no teacher columns matched — check header names.');
      return [];
    }

    var courseToDept = buildCourseToDeptMap();
    var target       = department.trim();
    var byEmail      = {};   // email -> { name, email, campus, courses:{} }

    values.slice(1).forEach(function(row) {
      var code = row[ccCol] ? row[ccCol].toString().trim() : '';
      if (!code) return;

      // Which department does this course belong to?
      var dept = courseToDept[code.toLowerCase()];
      if (!dept || dept !== target) return;

      teacherCols.forEach(function(tc) {
        var name  = row[tc.nameIdx]  ? row[tc.nameIdx].toString().trim()  : '';
        var email = row[tc.emailIdx] ? row[tc.emailIdx].toString().trim() : '';
        if (!email) return;   // email is the dedupe key — skip if absent

        var emailKey = email.toLowerCase();
        if (!byEmail[emailKey]) {
          byEmail[emailKey] = {
            name:    name,
            email:   emailKey,
            campus:  tc.campus,
            courses: {}
          };
        }
        // Prefer a non-empty name if an earlier row had it blank
        if (name && !byEmail[emailKey].name) byEmail[emailKey].name = name;
        byEmail[emailKey].courses[code] = true;
      });
    });

    // ── Flatten to array; courses object -> sorted array ─────────
    var result = Object.keys(byEmail).map(function(k) {
      var e = byEmail[k];
      return {
        name:    e.name,
        email:   e.email,
        campus:  e.campus,
        courses: Object.keys(e.courses).sort()
      };
    });

    result.sort(function(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    Logger.log('getDepartmentRosterFromCMF: dept=' + department + ' roster=' + result.length);
    return result;
  } catch(e) {
    Logger.log('getDepartmentRosterFromCMF error: ' + e.message + '\n' + e.stack);
    return [];
  }
}

// ── Teacher Details ──────────────────────────────────────────────

function getTeachersByDepartment(department) {
  try {
    var seen   = {};
    var result = [];

    // ── Step 1: Base list from CMF teaching team ─────────────────
    getDepartmentRosterFromCMF(department).forEach(function(f) {
      var emailKey = f.email.trim().toLowerCase();
      if (seen[emailKey]) return;
      seen[emailKey] = true;
      result.push({ name: f.name, email: emailKey, campus: f.campus, courses: f.courses });
    });

    // ── Step 2: Apply Faculty_Overrides (unchanged) ──────────────
    try {
      var ovSheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
                                  .getSheetByName('Faculty_Overrides');
      if (ovSheet) {
        var ovData = ovSheet.getDataRange().getValues();
        ovData.slice(1).forEach(function(row) {
          var ovDept   = row[0] ? row[0].toString().trim() : '';
          var ovEmail  = row[1] ? row[1].toString().trim().toLowerCase() : '';
          var ovName   = row[2] ? row[2].toString().trim() : '';
          var ovCampus = row[3] ? row[3].toString().trim() : '';
          var ovAction = row[4] ? row[4].toString().trim().toUpperCase() : '';
          if (ovDept !== department) return;

          if (ovAction === 'EXCLUDE') {
            result = result.filter(function(f) { return f.email !== ovEmail; });
            seen[ovEmail] = true;
          } else if (ovAction === 'ADD') {
            if (!seen[ovEmail]) {
              seen[ovEmail] = true;
              result.push({ name: ovName, email: ovEmail, campus: ovCampus, courses: [] });
            }
          }
        });
      }
    } catch(e) {
      Logger.log('getTeachersByDepartment: overrides error — ' + e.message);
    }

    result.sort(function(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    Logger.log('getTeachersByDepartment: dept=' + department + ' final=' + result.length);
    return result;
  } catch(e) {
    Logger.log('getTeachersByDepartment error: ' + e.message);
    return [];
  }
}

// ── Campus Lookup from Teachers Details Spreadsheet ──────────────
function getTeacherCampusMap() {
  var cache    = CacheService.getScriptCache();
  var cacheKey = 'teacher_campus_map';
  var cached   = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  try {
    var sheet = SpreadsheetApp.openById('103OnErTSjhY4lBa7-81LnuBCeBI3k51FIyiKcwTaE_s')
                              .getSheetByName('Teachers Details');
    if (!sheet) {
      Logger.log('getTeacherCampusMap: "Teachers Details" sheet not found.');
      return { byEmail: {}, byName: {} };
    }

    var data    = sheet.getDataRange().getValues();
    var byEmail = {};
    var byName  = {};

    data.slice(1).forEach(function(row) {
      var name   = row[2]; // Teacher Name
      var email  = row[3]; // Teacher Email
      var campus = row[4]; // Campus
      var campusVal = campus ? campus.toString().trim() : '';

      if (email) {
        byEmail[email.toString().trim().toLowerCase()] = campusVal;
      }
      if (name) {
        byName[name.toString().trim().toLowerCase()] = campusVal;
      }
    });

    Logger.log('getTeacherCampusMap: byEmail=' + Object.keys(byEmail).length + ' byName=' + Object.keys(byName).length);
    var result = { byEmail: byEmail, byName: byName };
    try { cache.put(cacheKey, JSON.stringify(result), CONFIG.CACHE_DURATION); } catch(e) {}
    return result;
  } catch(e) {
    Logger.log('getTeacherCampusMap error: ' + e.message);
    return { byEmail: {}, byName: {} };
  }
}

/**
 * Strips honorifics and normalizes a name for fuzzy matching.
 * "Dr. G S Srirangarajan" → "g s srirangarajan"
 * "Prof. B S Vijayakumar" → "b s vijayakumar"
 */
function normalizeName(name) {
  return name
    .replace(/^(Dr\.|Dr|Prof\.|Prof|Mr\.|Mr|Mrs\.|Mrs|Ms\.|Ms|Smt\.|Smt)\s+/i, '')
    .trim()
    .toLowerCase();
}


// ── HoD Helpers ──────────────────────────────────────────────────

function getHoDEmailForDepartment(department) {
  var hodMapping = getHoDMapping();
  for (var e in hodMapping) {
    if (hodMapping[e].departments.indexOf(department) !== -1) return e;
  }
  return null;
}

function getHoDNameForDepartment(department) {
  var hodMapping = getHoDMapping();
  for (var e in hodMapping) {
    if (hodMapping[e].departments.indexOf(department) !== -1) return hodMapping[e].name;
  }
  return null;
}

function getPortalUrl() {
  try {
    return ScriptApp.getService().getUrl();
  } catch(e) {
    Logger.log('getPortalUrl error: ' + e.message);
    return '';
  }
}

// Since QPSB value determines degree 1:1, department always maps to exactly one degree
function getDegreesForDepartment(department) {
  var degree = getDegreeFromQPSB(department);
  return degree !== 'Unknown' ? [degree] : [];
}

function degreeShortForm(degree) { return degree; }  // already short form





/**
 * Returns summary stats + per-department window status for Admin Portal tab.
 */ 
function getAdminPortalData() {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin') {
      return { success: false, message: 'Access denied.' };
    }

    var courseData  = getSpreadsheetData();
    var folderSheet = getOrCreateQPSBFolderSheet();
    var folderRows  = folderSheet.getDataRange().getValues().slice(1);

    // Build department key map from course data
    var keyMap = {};
    courseData.forEach(function(row) {
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!qpsb) return;
      var qs     = qpsb.toString().trim();
      var degree = getDegreeFromQPSB(qs);
      if (degree === 'Unknown') return;
      var key = degree + '||' + qs;
      if (!keyMap[key]) keyMap[key] = { department: qs, degree: degree };
    });

    // Build folder rows index
    var folderIndex = {};
    folderRows.forEach(function(r) {
      var dept   = r[BC.DEPARTMENT] ? r[BC.DEPARTMENT].toString() : '';
      var degree = r[BC.DEGREE]     ? r[BC.DEGREE].toString()     : '';
      if (!dept) return;
      var effectiveDegree = degree || (dept.indexOf('Pre-PhD') === 0 ? 'Pre-PhD' : '');
      if (!effectiveDegree) return;
      var k = effectiveDegree + '||' + dept;
      if (!folderIndex[k]) folderIndex[k] = [];
      folderIndex[k].push(r);
    });

    // Map departments
    var departments = Object.values(keyMap)
      .sort(function(a, b) {
        var ka = a.degree + a.department, kb = b.degree + b.department;
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      })
      .map(function(c) {
        var key  = c.degree + '||' + c.department;
        var rows = folderIndex[key] || [];

        var status       = rows.length > 0 && rows[0][BC.STATUS]        ? rows[0][BC.STATUS].toString()           : 'Not Submitted';
        var selectedBy   = rows.length > 0 && rows[0][BC.SELECTED_BY]   ? rows[0][BC.SELECTED_BY].toString()      : '';
        var selectedDate = rows.length > 0 && rows[0][BC.SELECTED_DATE] ? rows[0][BC.SELECTED_DATE].toString()    : '';
        var folderId     = rows.length > 0 && rows[0][BC.FOLDER_ID]     ? rows[0][BC.FOLDER_ID].toString().trim() : '';

        var dateConfirmedTime = '';
        if (rows.length > 0 && rows[0][BC.DATE_CONFIRMED_TIME]) {
          try {
            dateConfirmedTime = Utilities.formatDate(
              new Date(rows[0][BC.DATE_CONFIRMED_TIME]), 'Asia/Kolkata', 'hh:mm a'
            );
          } catch(e) {
            Logger.log('dateConfirmedTime parse error: ' + e.message);
          }
        }

        var availableDates = rows.length > 0 && rows[0][BC.AVAILABLE_DATES]
          ? rows[0][BC.AVAILABLE_DATES].toString().split(';').filter(function(d) { return d.trim(); })
          : [];


        var selectedFaculty = rows.map(function(r) {
          return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
        }).filter(Boolean);

        return {
          department:        c.department,
          degree:            c.degree,
          status:            status,
          selectedBy:        selectedBy,
          selectedDate:      selectedDate,
          folderId:          folderId,
          availableDates:    availableDates,
          dateConfirmedTime: dateConfirmedTime,
          selectedFaculty:   selectedFaculty
        };
      });

    // Summary
    var summary = { total: 0, notSubmitted: 0, submitted: 0, approved: 0, rejected: 0, locked: 0, everApproved: 0 };
    summary.total = departments.length;
    departments.forEach(function(d) {
      if      (d.status === STATUS.SUBMITTED) summary.submitted++;
      else if (d.status === STATUS.APPROVED)  summary.approved++;
      else if (d.status === STATUS.REJECTED)  summary.rejected++;
      else if (d.status === STATUS.LOCKED)    summary.locked++;
      else                                    summary.notSubmitted++;

      if (d.status === STATUS.APPROVED || d.status === STATUS.LOCKED) summary.everApproved++;
    });

    return { success: true, summary: summary, departments: departments };
  } catch(e) {
    Logger.log('getAdminPortalData error: ' + e.message);
    return { success: false, message: e.message };
  }
}


// ── Tab 1 Entry Point ────────────────────────────────────────────

function getTab1Data() {
  try {
    var access = getUserAccess();
    if (!access.success)             return { success:false, message:'Access denied.' };
    if (access.userType==='admin')   return getTab1AdminData();
    if (access.userType==='hod')     return getTab1HoDData(access.departments, access.email);
    return { success:false, message:'Unknown user type.' };
  } catch(e) { Logger.log('getTab1Data error: '+e.message); return { success:false, message:e.message }; }
}

function getTab1HoDData(departments, hodEmail) {
  try {
    var courseDataMap = buildAllCourseDataMap();
    var combinations = [];
    var allFaculty   = [];
    var seenEmails   = {};

    departments.forEach(function(department) {
      var degrees = getDegreesForDepartment(department);
      var faculty = getTeachersByDepartment(department);

      // Merge faculty across departments, deduplicate by email
      faculty.forEach(function(f) {
        var key = f.email.trim().toLowerCase();
        if (!seenEmails[key]) {
          seenEmails[key] = true;
          allFaculty.push(f);
        }
      });

      degrees.forEach(function(degree) {
        var combo = buildCombinationObject(department, degree, courseDataMap);
        combo.faculty = faculty;  // attach department-specific faculty
        combinations.push(combo);
      });
    });

    // Sort combinations by department + degree
    combinations.sort(function(a, b) {
      var ka = a.department + a.degree, kb = b.department + b.degree;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });

    var hodMapping = getHoDMapping();
    var hodName = hodMapping[hodEmail] ? hodMapping[hodEmail].name : hodEmail;
    var result = {
      success: true, userType: 'hod',
      departments: departments, hodEmail: hodEmail,hodName: hodName,
      combinations: combinations, faculty: allFaculty
    };
    JSON.stringify(result); // serialization check
    Logger.log('getTab1HoDData returning — combinations:' + combinations.length + ' faculty:' + allFaculty.length);
    return result;
  } catch(e) {
    Logger.log('getTab1HoDData FAILED: ' + e.message + '\n' + e.stack);
    return { success: false, message: 'Error loading board data: ' + e.message };
  }
}

function getTab1AdminData() {
  var data = getSpreadsheetData(), keyMap = {};
  data.forEach(function(row) {
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    if (!qpsb) return;
    var qs = qpsb.toString().trim(), degree = getDegreeFromQPSB(qs);
    if (degree==='Unknown') return;
    var key = degree+'||'+qs;
    if (!keyMap[key]) keyMap[key] = { department:qs, degree:degree };
  });

  var fm = {};
  Object.values(keyMap).forEach(function(c) { if (!fm[c.department]) fm[c.department] = getTeachersByDepartment(c.department); });
  var courseDataMap = buildAllCourseDataMap();
  var combinations = Object.values(keyMap)
    .sort(function(a,b) { var ka=a.degree+a.department, kb=b.degree+b.department; return ka<kb?-1:ka>kb?1:0; })
    .map(function(c) { var o=buildCombinationObject(c.department,c.degree,courseDataMap); o.faculty=fm[c.department]||[]; return o; });

  return { success:true, userType:'admin', combinations:combinations };
}

/**
 * Builds a map of QPSB department -> { count, courseCodes }
 * Single sheet read for all departments — used by admin view.
 */
function buildAllCourseDataMap() {
  var data   = getSpreadsheetData();
  var result = {};

  data.forEach(function(row) {
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    var code = row[CONFIG.COLUMNS.COURSE_CODE];
    if (!qpsb || !code) return;

    var qpsbStr = qpsb.toString().trim();
    if (getDegreeFromQPSB(qpsbStr) === 'Unknown') return;

    if (!result[qpsbStr]) result[qpsbStr] = { count: 0, courseCodes: [] };
    result[qpsbStr].count++;
    var title = row[CONFIG.COLUMNS.COURSE_TITLE] ? row[CONFIG.COLUMNS.COURSE_TITLE].toString().trim() : '';
    result[qpsbStr].courseCodes.push({ code: code.toString().trim(), title: title });
  });

  return result;
}

function buildCombinationObject(department, degree, courseDataMap) {
  var rows = getQPSBBoardRows(department, degree);
  var status='Not Submitted', rejectionReason='', availableDates=[], selectedDate='',
      selectedBy='', submissionTime='', actionBy='', actionTime='', selectedFaculty=[];

  if (rows.length>0) {
    status          = rows[0][BC.STATUS]           ? rows[0][BC.STATUS].toString()           : 'Not Submitted';
    rejectionReason = rows[0][BC.REJECTION_REASON] ? rows[0][BC.REJECTION_REASON].toString() : '';
    selectedDate    = rows[0][BC.SELECTED_DATE]    ? rows[0][BC.SELECTED_DATE].toString()    : '';
    selectedBy      = rows[0][BC.SELECTED_BY]      ? rows[0][BC.SELECTED_BY].toString()      : '';
    actionBy        = rows[0][BC.ACTION_BY]        ? rows[0][BC.ACTION_BY].toString()        : '';
    var rd = rows[0][BC.AVAILABLE_DATES];
    availableDates  = rd ? rd.toString().split(';').filter(function(d){return d.trim();}) : [];
    var st = rows[0][BC.SUBMISSION_TIME];
    submissionTime  = st ? new Date(st).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}) : '';
    var at = rows[0][BC.ACTION_TIME];
    actionTime      = at ? new Date(at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}) : '';
    selectedFaculty = rows.map(function(r){return{name:r[BC.FACULTY_NAME]?r[BC.FACULTY_NAME].toString():'',email:r[BC.FACULTY_EMAIL]?r[BC.FACULTY_EMAIL].toString():''};});
} 

  var cd = courseDataMap && courseDataMap[department] ? courseDataMap[department] : {count:0, courseCodes:[]};

  return { department:department, degree:degree, degreeShort:degreeShortForm(degree),
           courseCount: cd.count,
           courseCodes: cd.courseCodes,
           status:status, selectedFaculty:selectedFaculty,
           availableDates:availableDates, selectedDate:selectedDate, rejectionReason:rejectionReason,
           selectedBy:selectedBy, submissionTime:submissionTime, actionBy:actionBy, actionTime:actionTime };
}


// ── HoD Actions ──────────────────────────────────────────────────

function submitBoardSelection(department, degree, selectedEmails) {
  try {
    var access = getUserAccess();
    if (!access.success || (access.userType !== 'hod' && access.userType !== 'admin'))
      return { success: false, message: 'Access denied.' };
    if (access.userType === 'hod' && access.departments.indexOf(department) === -1)
      return { success: false, message: 'You do not have access to department: ' + department };
    if (!selectedEmails || !selectedEmails.length)
      return { success: false, message: 'Please select at least one faculty member.' };

    var rows   = getQPSBBoardRows(department, degree);
    var status = rows.length > 0 ? rows[0][BC.STATUS] : 'Not Submitted';
    if (status === STATUS.SUBMITTED || status === STATUS.APPROVED || status === STATUS.LOCKED)
      return { success: false, message: 'Cannot re-submit — current status: ' + status };

    var emailSet = {};
    selectedEmails.forEach(function(e) { emailSet[e.trim().toLowerCase()] = true; });
    var selected = getTeachersByDepartment(department).filter(function(f) {
      return emailSet[f.email.trim().toLowerCase()];
    });
    if (!selected.length) return { success: false, message: 'No valid faculty found.' };

    // Preserve folder details before deleting rows
    var existingRows = getQPSBBoardRows(department, degree);
    var folderName   = existingRows.length > 0 ? existingRows[0][BC.FOLDER_NAME]  : '';
    var folderId     = existingRows.length > 0 ? existingRows[0][BC.FOLDER_ID]    : '';
    var folderUrl    = existingRows.length > 0 ? existingRows[0][BC.FOLDER_URL]   : '';
    var dateCreated  = existingRows.length > 0 ? existingRows[0][BC.DATE_CREATED] : '';

    deleteQPSBBoardRows(department, degree);
    var sheet = getOrCreateQPSBFolderSheet();
    var now   = new Date();

    selected.forEach(function(f) {
      var row = new Array(17).fill('');
      row[BC.DEPARTMENT]      = department;
      row[BC.DEGREE]          = degree;
      row[BC.FOLDER_NAME]     = folderName;
      row[BC.FOLDER_ID]       = folderId;
      row[BC.FOLDER_URL]      = folderUrl;
      row[BC.DATE_CREATED]    = dateCreated;
      row[BC.FACULTY_NAME]    = f.name;
      row[BC.FACULTY_EMAIL]   = f.email;
      row[BC.SELECTED_BY]     = access.email;
      row[BC.SUBMISSION_TIME] = now;
      row[BC.STATUS]          = STATUS.SUBMITTED;
      sheet.appendRow(row);
    });

    // ── Update member names in File 11 ────────────────────────────
    try {
      if (folderId) {
        var deptFolderForDoc = DriveApp.getFolderById(folderId);
        var memberNames      = selected.map(function(f) { return f.name; });
        updateScrutinyReportFile(deptFolderForDoc, null, memberNames);
      } else {
        Logger.log('submitBoardSelection: skipping File 11 update — folderId is empty for ' + department);
      }
    } catch(e) {
      Logger.log('submitBoardSelection: File 11 member update failed — ' + e.message);
    }

    sendBoardSubmissionEmailToAdmins(department, degree, access.email, now);
    return { success: true, message: 'Selection submitted successfully.' };
  } catch(e) {
    Logger.log('submitBoardSelection error: ' + e.message + '\n' + e.stack);
    return { success: false, message: e.message };
  }
}

function confirmQPSBDate(department, degree, selectedDate) {
  try {
    var access = getUserAccess();
    if (!access.success || (access.userType !== 'hod' && access.userType !== 'admin'))
      return { success: false, message: 'Access denied.' };
    if (access.userType === 'hod' && access.departments.indexOf(department) === -1)
      return { success: false, message: 'You do not have access to department: ' + department };
    if (!selectedDate)
      return { success: false, message: 'Please select a date.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length)
      return { success: false, message: 'No board selection found.' };
    if (rows[0][BC.STATUS] !== STATUS.APPROVED)
      return { success: false, message: 'Date can only be confirmed after approval.' };

    // ── Normalize AVAILABLE_DATES — Sheets auto-converts single dates to Date objects ──
    var avail = [];
    if (rows[0][BC.AVAILABLE_DATES]) {
      var rawAvail = rows[0][BC.AVAILABLE_DATES];
      var availStr = '';

      if (rawAvail instanceof Date) {
        availStr = Utilities.formatDate(rawAvail, Session.getScriptTimeZone(), 'yyyy-MM-dd');
        Logger.log('confirmQPSBDate: AVAILABLE_DATES was Date object — normalized: ' + availStr);
      } else {
        availStr = rawAvail.toString().trim();
      }
      avail = availStr.split(';').map(function(d) { return d.trim(); }).filter(Boolean);
    }

    Logger.log('confirmQPSBDate: avail=' + JSON.stringify(avail) + ' | incoming=' + selectedDate);

    // Validate each selected date-part against available list
    var selectedPairs = selectedDate.split(';').map(function(s) { return s.trim(); }).filter(Boolean);
    for (var i = 0; i < selectedPairs.length; i++) {
      var datePart = selectedPairs[i].split(' | ')[0].trim();
      if (avail.indexOf(datePart) === -1) {
        Logger.log('confirmQPSBDate: VALIDATION FAILED — "' + datePart + '" not in ' + JSON.stringify(avail));
        return { success: false, message: 'Selected date "' + datePart + '" is not in the available list.' };
      }
    }

    // ── Write to sheet ────────────────────────────────────────────
    updateQPSBBoardRows(department, degree, {
      [BC.SELECTED_DATE]:       selectedDate,
      [BC.DATE_CONFIRMED_TIME]: new Date(),
      [BC.STATUS]:              STATUS.LOCKED
    });

    SpreadsheetApp.flush();
    Logger.log('confirmQPSBDate: sheet flushed — STATUS=LOCKED date=' + selectedDate);

    // ── Fire emails ───────────────────────────────────────────────
    sendDateConfirmedEmailToAdmins(department, access.email, selectedDate);
    sendAppointmentEmailToBoard(rows, department, degree, selectedDate);

    Logger.log('confirmQPSBDate: SUCCESS for ' + department);
    return { success: true, message: 'Date confirmed successfully.' };

  } catch(e) {
    Logger.log('confirmQPSBDate error: ' + e.message + '\n' + e.stack);
    return { success: false, message: e.message };
  }
}


// ── Admin Actions ─────────────────────────────────────────────────

function approveBoard(department, degree) {
  try {
    var access=getUserAccess();
    if (!access.success||access.userType!=='admin') return { success:false, message:'Only admins can approve.' };
    var rows=getQPSBBoardRows(department,degree);
    if (!rows.length) return { success:false, message:'No board selection found.' };
    if (rows[0][BC.STATUS]!==STATUS.SUBMITTED) return { success:false, message:'Can only approve "Submitted". Current: '+rows[0][BC.STATUS] };

    updateQPSBBoardRows(department,degree,{[BC.STATUS]:STATUS.APPROVED,[BC.ACTION_BY]:access.email,[BC.ACTION_TIME]:new Date(),[BC.REJECTION_REASON]:''});
    if (rows[0][BC.SELECTED_BY]) sendApprovalEmailToHoD(rows[0][BC.SELECTED_BY],department,degree);
    return { success:true, message:'Board selection approved.' };
  } catch(e) { Logger.log('approveBoard error: '+e.message); return { success:false, message:e.message }; }
}

function rejectBoard(department, degree, reason) {
  try { 
    var access=getUserAccess();
    if (!access.success||access.userType!=='admin') return { success:false, message:'Only admins can reject.' };
    if (!reason||!reason.trim()) return { success:false, message:'Rejection reason required.' };
    var rows=getQPSBBoardRows(department,degree);
    if (!rows.length) return { success:false, message:'No board selection found.' };
    if (rows[0][BC.STATUS]!==STATUS.SUBMITTED) return { success:false, message:'Can only reject "Submitted". Current: '+rows[0][BC.STATUS] };

    updateQPSBBoardRows(department,degree,{[BC.STATUS]:STATUS.REJECTED,[BC.ACTION_BY]:access.email,[BC.ACTION_TIME]:new Date(),[BC.REJECTION_REASON]:reason.trim()});
    if (rows[0][BC.SELECTED_BY]) sendRejectionEmailToHoD(rows[0][BC.SELECTED_BY],department,reason.trim());
    return { success:true, message:'Board selection rejected.' };
  } catch(e) { Logger.log('rejectBoard error: '+e.message); return { success:false, message:e.message }; }
}

function setQPSBDates(department, degree, datesArray) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Only admins can set dates.' };
    if (!datesArray || !datesArray.length)
      return { success: false, message: 'Provide at least one date.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length)
      return { success: false, message: 'No board selection found.' };
    if (rows[0][BC.STATUS] !== STATUS.APPROVED)
      return { success: false, message: 'Dates can only be set after approval. Current: ' + rows[0][BC.STATUS] };

    var datesStr = datesArray.map(function(d) { return d.trim(); }).filter(Boolean).join(';');

    // ── Write as plain text — prevents Sheets auto-converting single dates ──
    var sheet = getOrCreateQPSBFolderSheet();
    var data  = sheet.getDataRange().getValues();
    var wrote = 0;

    for (var i = 1; i < data.length; i++) {
      var rowDept   = data[i][BC.DEPARTMENT] ? data[i][BC.DEPARTMENT].toString().trim() : '';
      var rowDegree = data[i][BC.DEGREE]     ? data[i][BC.DEGREE].toString().trim()     : '';
      var degreeMatch = (rowDegree === degree) ||
                        (degree === 'Pre-PhD' && (!rowDegree || rowDegree === ''));

      if (rowDept === department.trim() && degreeMatch) {
        var cell = sheet.getRange(i + 1, BC.AVAILABLE_DATES + 1);
        cell.setNumberFormat('@STRING@');  // force text — stops single-date auto-conversion
        cell.setValue(datesStr);
        wrote++;
      }
    }

    SpreadsheetApp.flush();
    Logger.log('setQPSBDates: wrote "' + datesStr + '" to ' + wrote + ' row(s) for ' + department);

    setAppConfig('CONDUCT_WINDOW_' + department, 'Open');
    if (rows[0][BC.SELECTED_BY])
      sendDatesAvailableEmailToHoD(rows[0][BC.SELECTED_BY], department, degree, datesArray);

    return { success: true, message: 'Dates saved and HoD notified.' };
  } catch(e) {
    Logger.log('setQPSBDates error: ' + e.message);
    return { success: false, message: e.message };
  }
}


// ════════════════════════════════════════════════════════════════
// EMAIL FUNCTIONS
// ════════════════════════════════════════════════════════════════
var SENDER_NAME = 'QPSB Management System';

function formatDateDMY(dateStr) {
  if (!dateStr) return dateStr;
  var s = dateStr.toString().trim();

  // Handle clean ISO format: YYYY-MM-DD
  var isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return isoMatch[3] + '-' + isoMatch[2] + '-' + isoMatch[1];

  // Handle full Date object string (Google Sheets auto-conversion)
  var d = new Date(s);
  if (!isNaN(d.getTime())) {
    var dd   = ('0' + d.getDate()).slice(-2);
    var mm   = ('0' + (d.getMonth() + 1)).slice(-2);
    var yyyy = d.getFullYear();
    return dd + '-' + mm + '-' + yyyy;
  }

  // Fallback — original split logic
  var parts = s.split('-');
  if (parts.length === 3) return parts[2] + '-' + parts[1] + '-' + parts[0];
  return s;
}

function formatDateTimeDisplay(dateTimeStr) {
  if (!dateTimeStr) return dateTimeStr;
  // Handles "YYYY-MM-DD | HH:MM AM/PM" and semicolon-separated multiples
  return dateTimeStr.split(';').map(function(pair) {
    var parts = pair.trim().split(' | ');
    return (parts.length === 2) ? formatDateDMY(parts[0]) + ' | ' + parts[1] : pair.trim();
  }).join('; ');
} 

function emailButton(url, label) {
  return '<a href="' + url + '" style="display:inline-block; padding:11px 28px; background-color:#0c5196; color:#ffffff; text-decoration:none; border-radius:5px; font-family:Arial,sans-serif; font-size:14px; font-weight:bold; letter-spacing:0.02em;">' + label + '</a>';
}

function emailHtmlWrapper(bodyHtml, accentColor, showConfidential) {
  var accent = accentColor || '#0c5196';
  var logoHtml = '';
  try {
    var base64 = getLogoBase64();
    if (base64 && base64.length > 0) {
      logoHtml = '<img src="data:image/png;base64,' + base64 + '" alt="SSSIHL" style="max-width:100%; height:auto; max-height:140px; display:block; margin:0 auto;">';
    }
  } catch(e) {
    Logger.log('emailHtmlWrapper logo error: ' + e.message);
  }

  return (
    '<div style="background:#f0f4fa; padding:32px 16px; font-family:Arial,sans-serif;">' +
      '<div style="max-width:580px; margin:0 auto;">' +

        '<div style="background:#ffffff; border-radius:8px 8px 0 0; padding:22px 32px 14px; text-align:center; border:1px solid #d0dce8; border-bottom:none;">' +
          (logoHtml ? logoHtml : '<div style="color:#333; font-size:18px; font-weight:bold;">Sri Sathya Sai Institute of Higher Learning</div>') +
          (showConfidential ? '<div style="margin-top:10px; display:inline-block; font-size:11px; font-weight:bold; letter-spacing:0.12em; color:#000000; border:1px solid #b00020; border-radius:3px; padding:2px 10px;">CONFIDENTIAL</div>' : '') +
        '</div>' +

        '<div style="background:#ffffff; border-radius:0 0 8px 8px; padding:32px; border:1px solid #d0dce8; border-top:none;">' +
          bodyHtml +
          '<div style="margin-top:32px; padding-top:18px; border-top:1px solid #e8eef6; font-size:11px; color:#999; text-align:center;">' +
            'This is an automated message from the QPSB Management System.<br>Please do not reply to this email.' +
          '</div>' +
        '</div>' +

      '</div>' +
    '</div>'
  );
}

function emailInfoBox(content, color) {
  var c = color || '#0c5196';
  var bg = color === '#2e7d32' ? '#e8f5e9' : color === '#c62828' ? '#ffebee' : color === '#ffc107' ? '#fff8e1' : '#e3f2fd';
  return '<div style="background:' + bg + '; border-left:4px solid ' + c + '; padding:12px 16px; margin:16px 0; border-radius:4px; font-size:14px;">' + content + '</div>';
}


function sendBoardSubmissionEmailToAdmins(department, degree, hodEmail, submissionTime) {
  try {
    var portalUrl     = getPortalUrl();
    var examPeriod    = getAppConfig('EXAM_PERIOD');
    var submitterName = getHoDNameForDepartment(department) || hodEmail;
    var subject       = 'QPSB Constitution Submitted - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      submitterName + ' (' + department + ') has submitted their QPSB Constitution and it is now awaiting your review.\n\n' +
      'Please log in to review and take action.\n\n' +
      (portalUrl ? portalUrl + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 16px;"><strong>' + escHtml(submitterName) + '</strong> (' + escHtml(department) + ') has submitted their QPSB Constitution and it is now awaiting your review.</p>' +
      '<p style="margin:16px 0;">Please log in to the portal to review the submission and take the appropriate action.</p>' +
      (portalUrl ? '<p style="margin:20px 0 8px; text-align:center;">' + emailButton(portalUrl, 'Review Submission') + '</p>' : '') +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>'
    );

    var toEmail = CONFIG.ADMIN_EMAILS[0];

    if (isDevMode()) {
      Logger.log('DEV MODE: sending to ' + toEmail + ' only — CC suppressed');
      GmailApp.sendEmail(toEmail, '[DEV TEST] ' + subject, body, { htmlBody: htmlBody });
    } else {
      var ccEmails = CONFIG.ADMIN_EMAILS[1] + ',' + CONFIG.ADMIN_EMAILS[2];
      GmailApp.sendEmail(toEmail, subject, body, { htmlBody: htmlBody, cc: ccEmails, name: SENDER_NAME });
    }
  } catch(e) {
    Logger.log('sendBoardSubmissionEmailToAdmins error: ' + e.message);
  }
}


function sendApprovalEmailToHoD(hodEmail, department, degree) {
  try {
    var hodName    = getHoDNameForDepartment(department) || hodEmail;
    var examPeriod = getAppConfig('EXAM_PERIOD');
    var subject    = 'QPSB Constitution Approved - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Dear ' + hodName + ',\n\n' +
      'The Constitution of QPSB for ' + department + ' (' + degree + ') has been approved.\n\n' +
      'The available session dates for conducting the QPSB proceedings will be communicated to you shortly.\n\n' +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Dear <strong>' + hodName + '</strong>,</p>' +
      '<p style="margin:0 0 16px;">We are pleased to inform you that the Constitution of QPSB for <strong>' + department + '</strong> has been reviewed and <strong style="color:#2e7d32;">approved</strong>.</p>' +
      emailInfoBox('✅ <strong>Status:</strong> Approved&nbsp;&nbsp;|&nbsp;&nbsp;<strong>Department:</strong> ' + department, '#2e7d32') +
      '<p style="margin:16px 0 0;">The available session dates for conducting the QPSB proceedings will be communicated to you shortly. Please look out for a follow-up notification.</p>' +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#2e7d32'
    );

    GmailApp.sendEmail(hodEmail, subject, body, { htmlBody: htmlBody, cc: getCCEmails(false), name: SENDER_NAME });
  } catch(e) {
    Logger.log('sendApprovalEmailToHoD error: ' + e.message);
  }
}


function sendRejectionEmailToHoD(hodEmail, department, reason) {
  try {
    var hodName    = getHoDNameForDepartment(department) || hodEmail;
    var examPeriod = getAppConfig('EXAM_PERIOD');
    var portalUrl  = getPortalUrl();
    var subject    = 'QPSB Board Selection Returned for Revision - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Dear ' + hodName + ',\n\n' +
      'Your QPSB Constitution for ' + department + ' has been returned for revision.\n\n' +
      'Reason:\n' + reason + '\n\n' +
      'Please review the above observation(s), make the necessary modifications, and resubmit.\n\n' +
      (portalUrl ? portalUrl + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Dear <strong>' + hodName + '</strong>,</p>' +
      '<p style="margin:0 0 16px;">Your QPSB Constitution for <strong>' + department + '</strong> has been returned for revision. Please review the observation(s) noted below and resubmit after making the necessary modifications.</p>' +
      '<div style="margin:16px 0;">' +
        '<div style="font-size:12px; font-weight:bold; text-transform:uppercase; letter-spacing:0.05em; color:#888; margin-bottom:6px;">Reason for Return</div>' +
        emailInfoBox(reason, '#ffc107') +
      '</div>' +
      (portalUrl ? '<p style="margin:20px 0 8px; text-align:center;">' + emailButton(portalUrl, '✏️ Revise and Resubmit') + '</p>' : '') +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#b45309'
    );

    GmailApp.sendEmail(hodEmail, subject, body, { htmlBody: htmlBody, cc: getCCEmails(false), name: SENDER_NAME });
  } catch(e) {
    Logger.log('sendRejectionEmailToHoD error: ' + e.message);
  }
}


function sendDatesAvailableEmailToHoD(hodEmail, department, degree, datesArray) {
  try {
    var hodName    = getHoDNameForDepartment(department) || hodEmail;
    var examPeriod = getAppConfig('EXAM_PERIOD');
    var portalUrl  = getPortalUrl();
    var subject = 'QPSB Session Dates Available - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Dear ' + hodName + ',\n\n' +
      'The available session dates for the QPSB for ' + department + ' have been published.\n\n' +
      'Please log in and select the most suitable date and time.\n\n' +
      (portalUrl ? portalUrl + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var datesHtml = '<ul style="margin:8px 0; padding-left:20px;">';
    datesArray.forEach(function(d) {
      datesHtml += '<li style="margin:4px 0; font-size:14px;">' + formatDateDMY(d) + '</li>';
    });
    datesHtml += '</ul>';

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Dear <strong>' + hodName + '</strong>,</p>' +
      '<p style="margin:0 0 16px;">The available session dates for conducting the QPSB for <strong>' + department + '</strong> have been published on the portal.</p>' +
      '<div style="margin:16px 0;">' +
        '<div style="font-size:12px; font-weight:bold; text-transform:uppercase; letter-spacing:0.05em; color:#888; margin-bottom:6px;">Available Dates</div>' +
        emailInfoBox(datesHtml) +
      '</div>' +
      '<p style="margin:0 0 20px;">Please log in and select the most suitable date(s) and start time for convening the QPSB.</p>' +
      (portalUrl ? '<p style="margin:0 0 8px; text-align:center;">' + emailButton(portalUrl, 'Select Session Date') + '</p>' : '') +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>'
    );

    GmailApp.sendEmail(hodEmail, subject, body, { htmlBody: htmlBody, cc: getCCEmails(false), name: SENDER_NAME });
  } catch(e) {
    Logger.log('sendDatesAvailableEmailToHoD error: ' + e.message);
  }
}


function sendDateConfirmedEmailToAdmins(department, hodEmail, selectedDate) {
  try {
    var hodName    = getHoDNameForDepartment(department) || hodEmail;
    var examPeriod = getAppConfig('EXAM_PERIOD');
    var portalUrl  = getPortalUrl();
    var subject    = 'QPSB Session Date Confirmed - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Sai Ram,\n\n' +
      hodName + ' has confirmed the QPSB session date for ' + department + '.\n\n' +
      'Confirmed Session Date: ' + selectedDate + '\n\n' +
      (portalUrl ? portalUrl + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Sai Ram,</p>' +
      '<p style="margin:0 0 16px;"><strong>' + hodName + '</strong> has confirmed the QPSB session date for <strong>' + department + '</strong>.</p>' +
      (function() {
        var pairs     = selectedDate.split(';').map(function(s) { return s.trim(); }).filter(Boolean);
        var datesHtml = pairs.map(function(p) {
          return '<li style="margin:4px 0;">' + formatDateDMY(p.split(' | ')[0].trim()) + '</li>';
        }).join('');
        var time = pairs[0] && pairs[0].split(' | ')[1] ? pairs[0].split(' | ')[1].trim() : '';
        return emailInfoBox(
          '<strong>Confirmed Date(s):</strong><ul style="margin:6px 0 4px; padding-left:20px;">' + datesHtml + '</ul>' +
          (time ? '<strong>Time:</strong> ' + time : ''),
          '#2e7d32'
        );
      })() +
      (portalUrl ? '<p style="margin:20px 0 8px; text-align:center;">' + emailButton(portalUrl, 'Open QPSB Portal') + '</p>' : '') +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>'
    );

    var toEmail  = CONFIG.ADMIN_EMAILS[0];
    var ccEmails = CONFIG.ADMIN_EMAILS[1] + ',' + CONFIG.ADMIN_EMAILS[2];
    GmailApp.sendEmail(toEmail, subject, body, { htmlBody: htmlBody, cc: ccEmails, name: SENDER_NAME });
  } catch(e) {
    Logger.log('sendDateConfirmedEmailToAdmins error: ' + e.message);
  }
}

function getProgrammesForDept(department, data) {
  var progs = {}, seen = {};
  data.forEach(function(row) {
    var prog = row[CONFIG.COLUMNS.PROGRAMME];
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    if (!prog || !qpsb) return;
    if (qpsb.toString().trim() !== department) return;
    var p = prog.toString().trim();
    if (!seen[p]) { seen[p] = true; progs[p] = true; }
  });
  return Object.keys(progs).sort();
}

function notifyHoDChangesRequired(department, degree) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Only admins can send this notification.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length || !rows[0][BC.FOLDER_ID])
      return { success: false, message: 'No folder found for ' + department + '.' };

    var folderId   = rows[0][BC.FOLDER_ID].toString().trim();
    var deptFolder = DriveApp.getFolderById(folderId);

    var file10Url  = '';
    var file10Iter = deptFolder.getFilesByName('10) Change Required');
    if (file10Iter.hasNext()) file10Url = file10Iter.next().getUrl();

    var hodEmail   = getHoDEmailForDepartment(department);
    if (!hodEmail) return { success: false, message: 'No HoD email found for ' + department };

    var hodName    = getHoDNameForDepartment(department) || hodEmail;
    var examPeriod = getAppConfig('EXAM_PERIOD') || '';
    var subject    = 'QPSB - Changes Required - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Dear ' + hodName + ',\n\n' +
      'Please review and incorporate the required changes for ' + department + '.\n\n' +
      (file10Url ? 'Changes Document: ' + file10Url + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Dear <strong>' + escHtml(hodName) + '</strong>,</p>' +
      '<p style="margin:0 0 16px;">Please review the required changes for <strong>' + escHtml(department) + '</strong> and incorporate them at the earliest.</p>' +
      emailInfoBox(
        '&#9998; <strong>Department:</strong> ' + escHtml(department) + '<br>' +
        (file10Url ? '<strong>Changes Document:</strong> <a href="' + file10Url + '" style="color:#0c5196;">10) Change Required</a>' : 'Please check the QPSB folder for the changes document.'),
        '#ffc107'
      ) +
      '<p style="margin:16px 0 0;">Once the changes have been incorporated, please use the portal to notify the admin.</p>' +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#ffc107'
    );

    var toEmail  = hodEmail;
    var ccEmails = CONFIG.ADMIN_EMAILS[0] + ',' + CONFIG.ADMIN_EMAILS[1] + ',' + CONFIG.ADMIN_EMAILS[2];
    GmailApp.sendEmail(toEmail, subject, body, { htmlBody: htmlBody, cc: ccEmails, name: SENDER_NAME });

    setAppConfig('CHANGES_REQUESTED_' + department, 'Yes');

    Logger.log('notifyHoDChangesRequired: sent for ' + department);
    return { success: true, message: 'HoD notified successfully.' };
  } catch(e) {
    Logger.log('notifyHoDChangesRequired error: ' + e.message);
    return { success: false, message: e.message };
  }
}


function notifyAdminChangesIncorporated(department, degree) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'hod')
      return { success: false, message: 'Only HoDs can send this notification.' };
    if (access.departments.indexOf(department) === -1)
      return { success: false, message: 'You do not have access to department: ' + department };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length || !rows[0][BC.FOLDER_ID])
      return { success: false, message: 'No folder found for ' + department + '.' };

    var folderId   = rows[0][BC.FOLDER_ID].toString().trim();
    var deptFolder = DriveApp.getFolderById(folderId);

    var file10Url  = '';
    var file10Iter = deptFolder.getFilesByName('10) Change Required');
    if (file10Iter.hasNext()) file10Url = file10Iter.next().getUrl();

    var hodName    = getHoDNameForDepartment(department) || access.email;
    var examPeriod = getAppConfig('EXAM_PERIOD') || '';
    var portalUrl  = getPortalUrl();
    var subject    = 'Changes Incorporated - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Sai Ram,\n\n' +
      hodName + ' has confirmed that the required changes have been incorporated for ' + department + '.\n\n' +
      (file10Url ? 'Changes Document: ' + file10Url + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Sai Ram,</p>' +
      '<p style="margin:0 0 16px;"><strong>' + escHtml(hodName) + '</strong> has confirmed that the required changes have been incorporated in the question paper(s) for <strong>' + escHtml(department) + '</strong>.</p>' +
      emailInfoBox(
        '&#10003; <strong>Department:</strong> ' + escHtml(department) + '<br>' +
        (file10Url ? '<strong>Changes Document:</strong> <a href="' + file10Url + '" style="color:#0c5196;">10) Change Required</a>' : ''),
        '#2e7d32'
      ) +
      (portalUrl ? '<p style="margin:20px 0 8px; text-align:center;">' + emailButton(portalUrl, 'Open QPSB Portal') + '</p>' : '') +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#2e7d32'
    );

    var toEmail  = CONFIG.ADMIN_EMAILS[0];
    var ccEmails = CONFIG.ADMIN_EMAILS[1] + ',' + CONFIG.ADMIN_EMAILS[2];
    GmailApp.sendEmail(toEmail, subject, body, { htmlBody: htmlBody, cc: ccEmails, name: SENDER_NAME });

    setAppConfig('CHANGES_REQUESTED_' + department, 'No');

    Logger.log('notifyAdminChangesIncorporated: sent by ' + access.email + ' for ' + department);
    return { success: true, message: 'Admin has been notified that changes are incorporated.' };
  } catch(e) {
    Logger.log('notifyAdminChangesIncorporated error: ' + e.message);
    return { success: false, message: e.message };
  }
}


function notifyAdminWorkCompleted(department, degree) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'hod')
      return { success: false, message: 'Only HoDs can send this notification.' };
    if (access.departments.indexOf(department) === -1)
      return { success: false, message: 'You do not have access to department: ' + department };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length || !rows[0][BC.FOLDER_ID])
      return { success: false, message: 'No folder found for ' + department + '.' };

    var folderUrl  = rows[0][BC.FOLDER_URL] ? rows[0][BC.FOLDER_URL].toString().trim() : '';
    var hodName    = getHoDNameForDepartment(department) || access.email;
    var examPeriod = getAppConfig('EXAM_PERIOD') || '';
    var portalUrl  = getPortalUrl();
    var subject    = 'QPSB Work Completed - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var body =
      'Sai Ram,\n\n' +
      hodName + ' has confirmed that all QPSB work has been completed for ' + department + '.\n\n' +
      'The folder is ready for your review.\n\n' +
      (folderUrl ? 'QPSB Folder: ' + folderUrl + '\n\n' : '') +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Sai Ram,</p>' +
      '<p style="margin:0 0 16px;"><strong>' + escHtml(hodName) + '</strong> has confirmed that all QPSB work has been completed for <strong>' + escHtml(department) + '</strong>. The folder is ready for your review.</p>' +
      emailInfoBox(
        '&#10003; <strong>Department:</strong> ' + escHtml(department) + '<br>' +
        '<strong>Degree:</strong> ' + escHtml(degree) + '<br>' +
        (folderUrl ? '<strong>QPSB Folder:</strong> <a href="' + folderUrl + '" style="color:#0c5196;">Open Folder</a>' : ''),
        '#2e7d32'
      ) +
      (portalUrl ? '<p style="margin:20px 0 8px; text-align:center;">' + emailButton(portalUrl, 'Open QPSB Portal') + '</p>' : '') +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#2e7d32'
    );

    var toEmail  = CONFIG.ADMIN_EMAILS[0];
    var ccEmails = CONFIG.ADMIN_EMAILS[1] + ',' + CONFIG.ADMIN_EMAILS[2];
    GmailApp.sendEmail(toEmail, subject, body, { htmlBody: htmlBody, cc: ccEmails, name: SENDER_NAME });

    Logger.log('notifyAdminWorkCompleted: sent by ' + access.email + ' for ' + department);
    return { success: true, message: 'Admin has been notified that work is completed.' };
  } catch(e) {
    Logger.log('notifyAdminWorkCompleted error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function getChangesRequestedStatus(department) {
  try {
    var val = getAppConfig('CHANGES_REQUESTED_' + department);
    return { success: true, requested: (val === 'Yes') };
  } catch(e) {
    Logger.log('getChangesRequestedStatus error: ' + e.message);
    return { success: true, requested: false };
  }
}

function sendAppointmentEmailToBoard(rows, department, degree, selectedDate) {
  try {
    Logger.log('sendAppointmentEmailToBoard: START — dept=' + department + ' degree=' + degree + ' rows=' + rows.length + ' date=' + selectedDate);

    var examPeriod  = getAppConfig('EXAM_PERIOD') || '';
    var hodNameRaw  = getHoDNameForDepartment(department) || 'HoD';
    var hodName     = hodNameRaw.split(',')[0].trim();
    var data        = getSpreadsheetData();
    var programmes  = getProgrammesForHoD(department, data);
    Logger.log('sendAppointmentEmailToBoard: examPeriod=' + examPeriod + ' hodName=' + hodName + ' programmes=' + programmes.join(','));

    // ── Course count ──────────────────────────────────────────────
    var courseCount = 0;
    var seen = {};
    data.forEach(function(row) {
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      var code = row[CONFIG.COLUMNS.COURSE_CODE];
      var type = row[CONFIG.COLUMNS.COURSE_TYPE];
      var ese  = parseFloat(row[CONFIG.COLUMNS.ESE_MAX]);
      if (!qpsb || !code) return;
      if (qpsb.toString().trim() !== department) return;
      if (!type || type.toString().trim().toLowerCase() !== 'theory') return;
      if (isNaN(ese) || ese <= 0) return;
      var codeStr = code.toString().trim();
      if (!seen[codeStr]) { seen[codeStr] = true; courseCount++; }
    });
    Logger.log('sendAppointmentEmailToBoard: courseCount=' + courseCount);

    // ── Parse selected date(s) ────────────────────────────────────
    var dayNames  = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    var datePairs = selectedDate.split(';').map(function(s) { return s.trim(); }).filter(Boolean);
    var dateCount = datePairs.length;

    var dateDisplay = datePairs.map(function(pair) {
      var parts    = pair.split(' | ');
      var datePart = parts[0] ? parts[0].trim() : '';
      var dispDate = formatDateDMY(datePart);
      var dayName  = '';
      try {
        var d = new Date(datePart);
        if (!isNaN(d)) dayName = dayNames[d.getDay()];
      } catch(ex) {}
      return dispDate + (dayName ? ' (' + dayName + ')' : '');
    }).join('<br>');

    var timeDisplay = (function() {
      var firstPair = datePairs[0] ? datePairs[0].split(' | ') : [];
      return firstPair[1] ? firstPair[1].trim() : '';
    })();

    // ── Recipients ────────────────────────────────────────────────
    var allEmails = rows.map(function(r) {
      return r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim() : '';
    }).filter(Boolean);

    Logger.log('sendAppointmentEmailToBoard: allEmails=' + allEmails.join(', '));

    if (!allEmails.length) {
      Logger.log('sendAppointmentEmailToBoard: ABORT — no valid emails found in rows.');
      return;
    }

    var hodEmail = getHoDEmailForDepartment(department) || allEmails[0];
    var toEmail  = hodEmail;
    var ccEmails = allEmails.join(',');
    var subject  = 'Appointment to QPSB - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    // ── Table styles ──────────────────────────────────────────────
    var tableStyle  = 'border-collapse:collapse; width:100%; font-size:13px; margin-bottom:20px;';
    var tdStyle     = 'border:1px solid #ccc; padding:8px 12px; vertical-align:middle;';
    var tdBoldStyle = 'border:1px solid #ccc; padding:8px 12px; vertical-align:middle; font-weight:bold;';

    // ── Remove HoD from member rows ───────────────────────────────
    var hodEmailLower = hodEmail.toLowerCase();

    function normalizeForCompare(name) {
      return name
        .replace(/^(Dr\.|Dr|Prof\.|Prof|Mr\.|Mr|Mrs\.|Mrs|Ms\.|Ms|Smt\.|Smt)\s+/i, '')
        .replace(/\s+/g, '')
        .toLowerCase();
    }

    var hodNameNormalized = normalizeForCompare(hodName);

    var memberRows = rows.filter(function(r) {
      var memberEmail = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
      var memberName  = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim() : '';
      var emailMatch  = memberEmail && memberEmail === hodEmailLower;
      var nameMatch   = normalizeForCompare(memberName) === hodNameNormalized;
      return !emailMatch && !nameMatch;
    }).map(function(r) {
      return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
    }).filter(Boolean);

    var totalBoardRows = 1 + memberRows.length;

    // ── Table 1: Board Constitution ───────────────────────────────
    var table1 = '<table style="' + tableStyle + '">';
    table1 += '<tr>';
    table1 += '<td rowspan="' + totalBoardRows + '" style="' + tdBoldStyle + ' text-align:center;">' + escHtml(department) + '</td>';
    table1 += '<td style="' + tdStyle + '">Chairperson</td>';
    table1 += '<td style="' + tdStyle + '">' + escHtml(hodName) + '</td>';
    table1 += '</tr>';
    memberRows.forEach(function(name) {
      table1 += '<tr>';
      table1 += '<td style="' + tdStyle + '">Member</td>';
      table1 += '<td style="' + tdStyle + '">' + escHtml(name) + '</td>';
      table1 += '</tr>';
    });
    table1 += '</table>';

    // ── Table 2: Meeting Details ──────────────────────────────────
    var table2 = '<table style="' + tableStyle + '">';
    table2 += '<tr>';
    table2 += '<td style="' + tdBoldStyle + '">Programme</td>';
    table2 += '<td style="' + tdStyle + '">' + escHtml(programmes.join(' / ')) + '</td>';
    table2 += '<td style="' + tdBoldStyle + '">No. of QPs</td>';
    table2 += '<td style="' + tdStyle + '">' + courseCount + '</td>';
    table2 += '</tr>';
    table2 += '<tr>';
    table2 += '<td style="' + tdBoldStyle + '">Date &amp; Day</td>';
    table2 += '<td style="' + tdStyle + '">' + dateDisplay + '</td>';
    table2 += '<td style="' + tdBoldStyle + '">Time</td>';
    table2 += '<td style="' + tdStyle + '">' + escHtml(timeDisplay) + '</td>';
    table2 += '</tr>';
    table2 += '<tr>';
    table2 += '<td style="' + tdBoldStyle + '">Venue</td>';
    table2 += '<td style="' + tdStyle + '"><strong>Quarantined Room in Respective Campus</strong></td>';
    table2 += '<td style="' + tdBoldStyle + '">No. of days</td>';
    table2 += '<td style="' + tdStyle + '">' + dateCount + '</td>';
    table2 += '</tr>';
    table2 += '</table>';

    // ── Plain text fallback ───────────────────────────────────────
    var body =
      'Dear Madam / Sir,\n\n' +
      'I am directed to inform you that the following ' + degree + ' Question Paper Scrutiny Board is constituted ' +
      'for the Supplementary Examinations' + (examPeriod ? ' (' + examPeriod + ')' : '') + '.\n\n' +
      'Department: ' + department + '\n' +
      'Chairperson: ' + hodName + '\n' +
      'Members: ' + memberRows.join(', ') + '\n\n' +
      'Subject: ' + programmes.join(' / ') + '\n' +
      'No. of QPs: ' + courseCount + '\n' +
      'Date & Time: ' + selectedDate + '\n' +
      'Venue: Quarantined Room in Respective Campus\n\n' +
      'I request you kindly to attend the meeting and scrutinise the question paper(s) (Online Mode).\n\n' +
      'Regards,\n' + SENDER_NAME;

    // ── HTML body ─────────────────────────────────────────────────
    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 16px;">Dear Madam / Sir,</p>' +
      '<p style="margin:0 0 20px;">I am directed to inform you that the following <strong>' + escHtml(degree) +
        ' \'Question Paper Scrutiny Board\'</strong> is constituted for the Supplementary Examinations to be held' +
        (examPeriod ? ' in <strong>' + escHtml(examPeriod) + '</strong>' : '') + '. ' +
        'The details relating to the Scrutiny Board Meeting are as follows:</p>' +
      table1 +
      table2 +
      '<p style="margin:20px 0;">I request you kindly to attend the meeting and scrutinise the question paper(s) <strong>(Online Mode)</strong>.</p>' +
      '<p style="margin:0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      null,
      true
    );

    var ccList   = getCCEmails(false);
    var dirEmail = getDirectorEmailsForDepartment(department, rows);
    var allCC    = [ccEmails, ccList, dirEmail].filter(Boolean).join(',');
    var options  = { htmlBody: htmlBody };
    if (allCC) options.cc = allCC;

    Logger.log('sendAppointmentEmailToBoard: sending to=' + toEmail + ' cc=' + allCC);
    GmailApp.sendEmail(toEmail, subject, body, options);
    Logger.log('sendAppointmentEmailToBoard: SUCCESS — sent to ' + allEmails.join(', '));
  } catch(e) {
    Logger.log('sendAppointmentEmailToBoard ERROR: ' + e.message + '\n' + e.stack);
  }
}

function getProgrammesForHoD(dept, data) {
  var hodEmail = getHoDEmailForDepartment(dept);
  if (hodEmail) {
    var hodMapping = getHoDMapping();
    if (hodMapping[hodEmail] &&
        hodMapping[hodEmail].programmes &&
        hodMapping[hodEmail].programmes[dept]) {
      return [hodMapping[hodEmail].programmes[dept]];
    }
  }
  // Fallback — should not normally hit this
  Logger.log('getProgrammesForHoD: no programme found for ' + dept + ' — falling back to all programmes');
  return getProgrammesForDept(dept, data);
}

function replaceCourseTablePlaceholders(body, dept, data) {
  var courses = [], seen = {};
  data.forEach(function(row) {
    var qpsb  = row[CONFIG.COLUMNS.QPSB_DEPT];
    var code  = row[CONFIG.COLUMNS.COURSE_CODE];
    var title = row[CONFIG.COLUMNS.COURSE_TITLE];
    var type  = row[CONFIG.COLUMNS.COURSE_TYPE];
    var ese   = parseFloat(row[CONFIG.COLUMNS.ESE_MAX]);
    if (!qpsb || qpsb.toString().trim() !== dept) return;
    if (!code) return;
    if (!type || type.toString().trim().toLowerCase() !== 'theory') return;
    if (isNaN(ese) || ese <= 0) return;
    var codeStr = code.toString().trim();
    if (seen[codeStr]) return;
    seen[codeStr] = true;
    courses.push({ code: codeStr, title: title ? title.toString().trim() : '' });
  });

  var tables = body.getTables();
  for (var t = 0; t < tables.length; t++) {
    var table        = tables[t];
    var courseIdx    = 0;
    var rowsToDelete = [];
    var lastFilledRow = null;

    for (var r = 0; r < table.getNumRows(); r++) {
      var tableRow = table.getRow(r);
      var rowText  = '';
      for (var c = 0; c < tableRow.getNumCells(); c++) rowText += tableRow.getCell(c).getText();

      if (rowText.indexOf('<course_code>') !== -1 || rowText.indexOf('<course_title>') !== -1) {
        if (courseIdx < courses.length) {
          for (var c = 0; c < tableRow.getNumCells(); c++) {
            var cell = tableRow.getCell(c);
            cell.replaceText('<course_code>',  courses[courseIdx].code);
            cell.replaceText('<course_title>', courses[courseIdx].title);
          }
          lastFilledRow = r;
          courseIdx++;
        } else {
          rowsToDelete.push(r);
        }
      }
    }

    // Delete unfilled placeholder rows in reverse order
    for (var i = rowsToDelete.length - 1; i >= 0; i--) {
      table.removeRow(rowsToDelete[i]);
    }

    // ── Append extra rows if courses exceed placeholder count ─────
    if (courseIdx > 0 && courseIdx < courses.length) {
      // Use the last filled row as a template for new rows
      var templateRow = table.getRow(lastFilledRow);
      var numCells    = templateRow.getNumCells();

      while (courseIdx < courses.length) {
        // appendTableRow copies structure of last row
        var newRow = table.appendTableRow();

        // Copy cell attributes from template row and set values
        for (var c = 0; c < numCells; c++) {
          var templateCell = templateRow.getCell(c);
          var newCell      = newRow.getCell(c);
          var templateText = templateCell.getText();

          // Determine what this cell should contain based on template
          if (templateText.indexOf(courses[courseIdx - 1].code) !== -1) {
            newCell.setText(courses[courseIdx].code);
          } else if (templateText.indexOf(courses[courseIdx - 1].title) !== -1) {
            newCell.setText(courses[courseIdx].title);
          } else {
            // Copy any other cell content (like serial number column) as blank
            newCell.setText('');
          }
        }
        courseIdx++;
      }
      Logger.log('File 12: appended extra rows — total courses: ' + courseIdx + ' for ' + dept);
    }

    if (courseIdx > 0) {
      Logger.log('File 12: replaced ' + courseIdx + ' courses, deleted ' + rowsToDelete.length + ' empty rows for ' + dept);
      break;
    }
  }
}


function downloadFullQPSBFolder(degree, department, programme) {
  try {
    var qpsbFolder = DriveApp.getFolderById(getQPSBFolderId(department, degree));
    var blobs = [];

    function collectFiles(folder, path) {
      var files = folder.getFiles();
      while (files.hasNext()) {
        var file = files.next();
        try {
          blobs.push(file.getBlob().setName(path + file.getName()));
        } catch(e) {
          Logger.log('Skipping file: ' + file.getName() + ' — ' + e.message);
        }
      }
      var subfolders = folder.getFolders();
      while (subfolders.hasNext()) {
        var sub = subfolders.next();
        collectFiles(sub, path + sub.getName() + '/');
      }
    }

    collectFiles(qpsbFolder, '');

    if (blobs.length === 0) return { success: false, message: 'No files found in folder.' };

    var zipName = department.replace(/[^a-zA-Z0-9_\-() ]/g, '_') + '_QPSB_Folder.zip';
    var base64  = Utilities.base64Encode(Utilities.zip(blobs, zipName).getBytes());
    return { success: true, base64: base64, fileName: zipName, fileCount: blobs.length };
  } catch(e) {
    Logger.log('downloadFullQPSBFolder error: ' + e.message);
    return { success: false, message: e.message };
  }
}


function testSubmit() {
  var result = submitBoardSelection(
    'PG-BIO',           // your test department
    'PG',               // degree
    ['saisathyajain@sssihl.edu.in']  // any valid faculty email from that dept
  );
  Logger.log(JSON.stringify(result));
}

function debugCampusLookup() {
  // Step 1: What's actually in the campus map?
  var campusMap = getTeacherCampusMap();
  Logger.log('=== CAMPUS MAP (' + Object.keys(campusMap).length + ' entries) ===');
  Object.keys(campusMap).forEach(function(k) {
    Logger.log('KEY: "' + k + '" → CAMPUS: "' + campusMap[k] + '"');
  });

  // Step 2: What emails are coming from Sheet1 for a test department?
  // Replace 'DPRO-QPSB-BED' with any department you know has faculty
  var data = getSpreadsheetData();
  Logger.log('\n=== EMAILS FROM SHEET1 ===');
  data.forEach(function(row) {
    var qpsb  = row[CONFIG.COLUMNS.QPSB_DEPT];
    var name  = row[CONFIG.COLUMNS.SETTER_NAME];
    var email = row[CONFIG.COLUMNS.SETTER_EMAIL];
    if (!qpsb || !email) return;
    Logger.log('DEPT: "' + qpsb + '" | NAME: "' + name + '" | EMAIL: "' + email.toString().trim().toLowerCase() + '"');
  });
}

function debugCampusByName() {
  // Clear stale cache first
  CacheService.getUserCache().remove('teacher_campus_map');

  var campusMap = getTeacherCampusMap();
  Logger.log('=== byName KEYS ===');
  Object.keys(campusMap.byName).forEach(function(k) {
    Logger.log('KEY: "' + k + '" → "' + campusMap.byName[k] + '"');
  });

  Logger.log('\n=== SHEET1 NAMES (DPG-QPSB-BIO) ===');
  var data = getSpreadsheetData();
  data.forEach(function(row) {
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    var name = row[CONFIG.COLUMNS.SETTER_NAME];
    if (!qpsb || !name) return;
    if (qpsb.toString().trim() !== 'DPG-QPSB-BIO') return;
    Logger.log('NAME: "' + name.toString().trim().toLowerCase() + '"');
  });
}

function escHtml(str) {
  return str ? str.toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;') : '';
}

function adminSendAppointmentEmail(department, degree) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Only admins can send appointment emails.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length)
      return { success: false, message: 'No board selection found for ' + department };

    if (rows[0][BC.STATUS] !== STATUS.LOCKED)
      return { success: false, message: 'Department must be in Locked status. Current: ' + rows[0][BC.STATUS] };

    var selectedDate = rows[0][BC.SELECTED_DATE];
    if (!selectedDate)
      return { success: false, message: 'No confirmed date found for ' + department };

    sendAppointmentEmailToBoard(rows, department, degree, selectedDate);
    return { success: true, message: 'Appointment email sent successfully to board members.' };
  } catch(e) {
    Logger.log('adminSendAppointmentEmail error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function uploadDiscrepancyFile(department, degree, base64Data, fileName, mimeType) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Access denied.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length || !rows[0][BC.FOLDER_ID])
      return { success: false, message: 'No folder found for ' + department + '. Run folder setup first.' };

    var folderId   = rows[0][BC.FOLDER_ID].toString().trim();
    var deptFolder = DriveApp.getFolderById(folderId);

    // Trash any existing file with the same name
    var existing = deptFolder.getFilesByName(fileName);
    if (existing.hasNext()) existing.next().setTrashed(true);

    // Force correct mimeType based on filename — don't trust browser-reported type
    var actualMimeType = fileName.toLowerCase().match(/\.docx?$/)
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : (mimeType || 'application/octet-stream');

    var cleanBase64 = base64Data.toString().replace(/\s/g, '');
    if (cleanBase64.indexOf(',') !== -1) {
      cleanBase64 = cleanBase64.split(',')[1];  // strip data URL prefix if accidentally passed
    }
    var bytes = Utilities.base64Decode(cleanBase64, Utilities.Charset.UTF_8);
    var blob  = Utilities.newBlob(bytes, actualMimeType, fileName);
    deptFolder.createFile(blob);

    Logger.log('uploadDiscrepancyFile: uploaded ' + fileName + ' to ' + department);
    return { success: true, message: 'File uploaded to ' + department + ' folder.' };

  } catch(e) {
    Logger.log('uploadDiscrepancyFile error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function getDirectorEmailsForDepartment(department, boardRows) {
  try {
    var campusMap = getTeacherCampusMap();
    var campusSeen = {};

    boardRows.forEach(function(row) {
      var name  = row[BC.FACULTY_NAME]  ? row[BC.FACULTY_NAME].toString().trim()  : '';
      var email = row[BC.FACULTY_EMAIL] ? row[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';

      var campus = (campusMap.byEmail[email]) || (campusMap.byName[name.toLowerCase()]) || '';
      if (campus) campusSeen[campus] = true;
    });

    var emails = Object.keys(campusSeen).map(function(campus) {
      return getAppConfig('DIRECTOR_' + campus) || '';
    }).filter(Boolean);

    var seen = {};
    emails = emails.filter(function(e) {
      if (seen[e]) return false;
      seen[e] = true;
      return true;
    });

    Logger.log('getDirectorEmailsForDepartment: directors=' + emails.join(', '));
    return emails.join(',');
  } catch(e) {
    Logger.log('getDirectorEmailsForDepartment error: ' + e.message);
    return '';
  }
}


function getCCEmails(includeDirectors) {
  var cc = [
    'controller@sssihl.edu.in',
    'dycontroller@sssihl.edu.in'
  ];

  if (includeDirectors) {
    var directorVal = getAppConfig('DIRECTOR_EMAILS');
    if (directorVal) {
      directorVal.split(';').forEach(function(e) {
        var trimmed = e.trim();
        if (trimmed) cc.push(trimmed);
      });
    }
  }

  return cc.filter(Boolean).join(',');
}

function clearHoDMappingCache() {
  CacheService.getScriptCache().remove('hod_mapping');
}

function clearCampusCache() {
  CacheService.getScriptCache().remove('teacher_campus_map');
}

function debugAppointmentRows() {
  // Replace with a real department + degree that is currently LOCKED
  var department = 'DPG-QPSB-BIO';
  var degree     = 'PG';

  var rows = getQPSBBoardRows(department, degree);
  Logger.log('Row count: ' + rows.length);

  rows.forEach(function(r, i) {
    Logger.log('ROW ' + i + ':');
    Logger.log('  BC.FACULTY_NAME  [' + BC.FACULTY_NAME  + '] = "' + r[BC.FACULTY_NAME]  + '"');
    Logger.log('  BC.FACULTY_EMAIL [' + BC.FACULTY_EMAIL + '] = "' + r[BC.FACULTY_EMAIL] + '"');
    Logger.log('  BC.STATUS        [' + BC.STATUS        + '] = "' + r[BC.STATUS]        + '"');
    Logger.log('  Full row: ' + JSON.stringify(r));
  });
}

function testSendAppointmentEmail() {
  var department  = 'DPG-QPSB-BIO';
  var degree      = 'PG';
  var selectedDate = '2026-03-07 | 10:30 AM';

  var rows = getQPSBBoardRows(department, degree);
  Logger.log('Rows fetched: ' + rows.length);

  sendAppointmentEmailToBoard(rows, department, degree, selectedDate);
  Logger.log('Function returned — check for ERROR or SUCCESS above');
}


function debugPortalView(role, hodEmail) {
  // Usage:
  //   Admin view:  debugPortalView('admin')
  //   HoD view:    debugPortalView('hod', 'hoddmacs@sssihl.edu.in')

  try {
    if (role === 'admin') {
      Logger.log('=== ADMIN PORTAL VIEW ===');
      var result = getAdminPortalData();

      if (!result.success) {
        Logger.log('ERROR: ' + result.message);
        return result;
      }

      Logger.log('Summary: ' + JSON.stringify(result.summary));
      Logger.log('Total departments: ' + result.departments.length);

      result.departments.forEach(function(d, i) {
        Logger.log(
          'DEPT[' + i + '] ' + d.department +
          ' | Degree: '   + d.degree +
          ' | Status: '   + d.status +
          ' | SelectedBy: ' + (d.selectedBy || '—') +
          ' | SelectedDate: ' + (d.selectedDate || '—') +
          ' | Faculty: '  + (d.selectedFaculty.length ? d.selectedFaculty.join(', ') : '—')
        );
      });

      return result;

    } else if (role === 'hod') {
      if (!hodEmail) {
        Logger.log('ERROR: hodEmail is required for HoD view. Usage: debugPortalView("hod", "email@sssihl.edu.in")');
        return { success: false, message: 'hodEmail required.' };
      }

      var email = hodEmail.toString().trim().toLowerCase();
      Logger.log('=== HOD PORTAL VIEW === (' + email + ')');

      var hodMapping = getHoDMapping();
      if (!hodMapping[email]) {
        Logger.log('ERROR: "' + email + '" is not found in HoD mapping.');
        Logger.log('Known HoD emails: ' + Object.keys(hodMapping).join(', '));
        return { success: false, message: 'Email not found in HoD mapping.' };
      }

      var departments = hodMapping[email].departments;
      var name        = hodMapping[email].name;
      Logger.log('HoD Name: ' + name);
      Logger.log('Departments: ' + departments.join(', '));

      var result = getTab1HoDData(departments, email);

      if (!result.success) {
        Logger.log('ERROR: ' + result.message);
        return result;
      }

      Logger.log('Combinations count: ' + result.combinations.length);
      result.combinations.forEach(function(c, i) {
        Logger.log(
          'COMBO[' + i + '] ' + c.department +
          ' | Degree: '      + c.degree +
          ' | Status: '      + c.status +
          ' | Courses: '     + c.courseCount +
          ' | Faculty count: ' + (c.faculty ? c.faculty.length : 0) +
          ' | SelectedFaculty: ' + (c.selectedFaculty && c.selectedFaculty.length
            ? c.selectedFaculty.map(function(f){ return f.name; }).join(', ')
            : '—') +
          ' | AvailDates: '  + (c.availableDates.length ? c.availableDates.join(' | ') : '—') +
          ' | SelectedDate: ' + (c.selectedDate || '—') +
          ' | RejectionReason: ' + (c.rejectionReason || '—')
        );
      });

      Logger.log('Faculty pool: ' + result.faculty.map(function(f){ return f.name + ' (' + f.campus + ')'; }).join(', '));

      return result;

    } else {
      Logger.log('ERROR: Unknown role "' + role + '". Use "admin" or "hod".');
      return { success: false, message: 'Unknown role: ' + role };
    }

  } catch(e) {
    Logger.log('debugPortalView FATAL: ' + e.message + '\n' + e.stack);
    return { success: false, message: e.message };
  }
}

function updateScrutinyReportFile(deptFolder, hodName, memberNames) {
  try {
    var fileIter = deptFolder.getFiles();
    var docFile  = null;
    while (fileIter.hasNext()) {
      var f = fileIter.next();
      var n = f.getName().toLowerCase();
      if (n.indexOf('scrutiny report') !== -1 || n.indexOf('124') !== -1) {
        docFile = f;
        break;
      }
    }

    if (!docFile) {
      Logger.log('updateScrutinyReportFile: File 11 not found in ' + deptFolder.getName());
      return;
    }

    var doc  = DocumentApp.openById(docFile.getId());
    var body = doc.getBody();

    // Stage 1 — Chairperson
    if (hodName) {
      body.replaceText('(?i)<chairperson>', hodName);
      Logger.log('updateScrutinyReportFile: Chairperson filled — ' + hodName);
    }

    // Stage 2 — Members
    if (memberNames && memberNames.length) {
      var tables = body.getTables();

      for (var t = 0; t < tables.length; t++) {
        var table = tables[t];

        for (var i = 1; i <= 4; i++) {
          var placeholder = '<Member_' + i + '>';
          var name        = memberNames[i - 1] || null;

          // Find the row containing this placeholder
          for (var r = table.getNumRows() - 1; r >= 0; r--) {
            var row     = table.getRow(r);
            var rowText = row.getText();

            if (rowText.toUpperCase().indexOf(placeholder.toUpperCase()) !== -1) {
              if (name) {
                // Replace placeholder with actual name
                row.replaceText('(?i)' + placeholder, name);
                Logger.log('updateScrutinyReportFile: Member_' + i + ' = "' + name + '"');
              } else {
                // No member for this slot — delete the entire row
                table.removeRow(r);
                Logger.log('updateScrutinyReportFile: Member_' + i + ' row deleted (no member)');
              }
              break;
            }
          }
        }
      }
    }

    doc.saveAndClose();
    Logger.log('updateScrutinyReportFile: DONE for ' + deptFolder.getName());
  } catch(e) {
    Logger.log('updateScrutinyReportFile error: ' + e.message);
  }
}

function applyDegreeStrikethrough(body, degree) {
  var searchResult = body.findText('UG / PG / PRO / Pre-PhD');
  if (!searchResult) {
    Logger.log('applyDegreeStrikethrough: degree line not found in document');
    return;
  }

  var element  = searchResult.getElement().asText();
  var fullText = element.getText();
  var offset   = fullText.indexOf('UG / PG / PRO / Pre-PhD');
  if (offset === -1) return;

  // Character positions within "UG / PG / PRO / Pre-PhD" — 0-based, end inclusive
  var tokens = [
    { label: 'UG',      start: 0,  end: 1  },
    { label: 'PG',      start: 5,  end: 6  },
    { label: 'PRO',     start: 10, end: 12 },
    { label: 'Pre-PhD', start: 16, end: 22 }
  ];

  tokens.forEach(function(token) {
    element.setStrikethrough(offset + token.start, offset + token.end, token.label !== degree);
  });

  Logger.log('applyDegreeStrikethrough: done for degree=' + degree);
}


function populatePreQPSBFilesOnlyForDept() {
  const TARGET_DEPT    = 'DUG-QPSB-ECON';
  const ROOT_FOLDER_ID = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';
  const SOURCE_ROOT_ID = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';

  const DEGREE_PREFIX_MAP = {
    'Undergraduate': 'DUG-QPSB-',
    'Postgraduate':  'DPG-QPSB-',
    'Professional':  'DPRO-QPSB-',
    'Pre-Ph.D.':     null
  };

  const KEYWORD_TO_SUBFOLDER = [
    { keyword: 'SYLLABUS',    dest: '1) Syllabus'     },
    { keyword: 'QP PATTERN',  dest: '2) QP - Pattern' },
    { keyword: 'MODEL QP',    dest: '3) Model QP'     },
    { keyword: 'MODEL PAPER', dest: '3) Model QP'     }
  ];

  try {
    var data  = getSpreadsheetData();
    var depts = {};
    data.forEach(function(row) {
      var q = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!q) return;
      var qs     = q.toString().trim();
      var degree = getDegreeFromQPSB(qs);
      if (degree !== 'Unknown') depts[qs] = true;
    });

    var rootFolder = DriveApp.getFolderById(ROOT_FOLDER_ID);
    var sourceRoot = DriveApp.getFolderById(SOURCE_ROOT_ID);

    // ── Resolve destination folder once upfront ──────────────────
    var destDeptIter = rootFolder.getFoldersByName(TARGET_DEPT);
    if (!destDeptIter.hasNext()) {
      Logger.log('ABORT — dest folder not found: ' + TARGET_DEPT);
      return;
    }
    var destDeptFolder = destDeptIter.next();
    var copied  = 0;
    var skipped = 0;

    var degreeFolderIter = sourceRoot.getFolders();
    while (degreeFolderIter.hasNext()) {
      var degreeFolder = degreeFolderIter.next();
      var degreeName   = degreeFolder.getName();
      if (!(degreeName in DEGREE_PREFIX_MAP)) continue;

      var prefix         = DEGREE_PREFIX_MAP[degreeName];
      var deptFolderIter = degreeFolder.getFolders();

      while (deptFolderIter.hasNext()) {
        var srcDeptFolder = deptFolderIter.next();
        var srcDeptName   = srcDeptFolder.getName();

        // ── DHSS intermediate folder ──────────────────────────────
        if (srcDeptName === 'DHSS') {
          var dhssSubIter = srcDeptFolder.getFolders();
          while (dhssSubIter.hasNext()) {
            var dhssSub     = dhssSubIter.next();
            var dhssSubName = dhssSub.getName();

            if (dhssSubName.toUpperCase().indexOf('UECO') !== 0) continue;

            Logger.log('  DHSS course folder matched: ' + dhssSubName + ' → ' + TARGET_DEPT);

            var fileIter = dhssSub.getFiles();
            while (fileIter.hasNext()) {
              var file      = fileIter.next();
              var nameUpper = file.getName().toUpperCase();
              for (var k = 0; k < KEYWORD_TO_SUBFOLDER.length; k++) {
                if (nameUpper.indexOf(KEYWORD_TO_SUBFOLDER[k].keyword) !== -1) {
                  var targetFolder = findSubfolder(destDeptFolder, KEYWORD_TO_SUBFOLDER[k].dest);
                  if (!targetFolder) {
                    Logger.log('  SKIP — subfolder not found: ' + KEYWORD_TO_SUBFOLDER[k].dest);
                    break;
                  }
                  var already = targetFolder.getFilesByName(file.getName());
                  if (already.hasNext()) {
                    skipped++;
                    Logger.log('  SKIPPED (exists) — ' + file.getName());
                  } else {
                    Drive.Files.create({
                      name:            file.getName(),
                      mimeType:        'application/vnd.google-apps.shortcut',
                      shortcutDetails: { targetId: file.getId() },
                      parents:         [targetFolder.getId()]
                    });
                    Logger.log('  SHORTCUT — ' + file.getName() + ' → ' + KEYWORD_TO_SUBFOLDER[k].dest);
                    copied++;
                    Utilities.sleep(300);
                  }
                  break;
                }
              }
            }
          }
          continue;
        }

        // ── Normal direct department matching ─────────────────────
        var qpsbDept;
        if (degreeName === 'Pre-Ph.D.') {
          qpsbDept = 'Pre-PhD';
        } else {
          var fullName     = prefix + srcDeptName;
          var strippedName = prefix + srcDeptName.substring(1);
          if      (depts[fullName])     qpsbDept = fullName;
          else if (depts[strippedName]) qpsbDept = strippedName;
          else continue;
        }

        if (qpsbDept !== TARGET_DEPT) continue;

        Logger.log('--- Processing: ' + srcDeptName + ' → ' + qpsbDept + ' ---');

        var courseFolderIter = srcDeptFolder.getFolders();
        while (courseFolderIter.hasNext()) {
          var courseFolder = courseFolderIter.next();
          var fileIter     = courseFolder.getFiles();
          while (fileIter.hasNext()) {
            var file      = fileIter.next();
            var nameUpper = file.getName().toUpperCase();
            for (var k = 0; k < KEYWORD_TO_SUBFOLDER.length; k++) {
              if (nameUpper.indexOf(KEYWORD_TO_SUBFOLDER[k].keyword) !== -1) {
                var targetFolder = findSubfolder(destDeptFolder, KEYWORD_TO_SUBFOLDER[k].dest);
                if (!targetFolder) {
                  Logger.log('  SKIP — subfolder not found: ' + KEYWORD_TO_SUBFOLDER[k].dest);
                  break;
                }
                var already = targetFolder.getFilesByName(file.getName());
                if (already.hasNext()) {
                  skipped++;
                  Logger.log('  SKIPPED (exists) — ' + file.getName());
                } else {
                  Drive.Files.create({
                    name:            file.getName(),
                    mimeType:        'application/vnd.google-apps.shortcut',
                    shortcutDetails: { targetId: file.getId() },
                    parents:         [targetFolder.getId()]
                  });
                  Logger.log('  SHORTCUT — ' + file.getName() + ' → ' + KEYWORD_TO_SUBFOLDER[k].dest);
                  copied++;
                  Utilities.sleep(300);
                }
                break;
              }
            }
          }
        }
      }
    }

    Logger.log('DONE: shortcuts_created=' + copied + ' skipped=' + skipped);
    Logger.log('populatePreQPSBFilesOnlyForDept: COMPLETE');

  } catch(e) {
    Logger.log('populatePreQPSBFilesOnlyForDept FATAL: ' + e.message + '\n' + e.stack);
  }
}

function fixMemberNamesInFile11() {
  var department = 'DUG-QPSB-DPA';
  var degree     = 'UG'; // change if needed

  try {
    // Get rows from sheet
    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length) {
      Logger.log('No rows found for ' + department);
      return;
    }

    // Get folder ID
    var folderId = rows[0][BC.FOLDER_ID] ? rows[0][BC.FOLDER_ID].toString() : '';
    if (!folderId) {
      Logger.log('No folder ID found for ' + department);
      return;
    }

    // Get member names from all rows
    var memberNames = rows.map(function(r) {
      return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
    }).filter(Boolean);

    Logger.log('Members found: ' + memberNames.join(', '));

    // Find File 11 in the folder
    var deptFolder = DriveApp.getFolderById(folderId);
    var fileIter   = deptFolder.getFiles();
    var docFile    = null;
    while (fileIter.hasNext()) {
      var f = fileIter.next();
      var n = f.getName().toLowerCase();
      if (n.indexOf('scrutiny report') !== -1 || n.indexOf('124') !== -1) {
        docFile = f;
        break;
      }
    }

    if (!docFile) {
      Logger.log('File 11 not found in folder: ' + deptFolder.getName());
      return;
    }

    Logger.log('Found File 11: ' + docFile.getName());

    // Replace member placeholders
    var doc  = DocumentApp.openById(docFile.getId());
    var body = doc.getBody();

    for (var i = 1; i <= 4; i++) {
      var name = memberNames[i - 1] || '';
      body.replaceText('(?i)<Member_' + i + '>', name);
      Logger.log('Member_' + i + ' = "' + name + '"');
    }

    doc.saveAndClose();
    Logger.log('fixMemberNamesInFile11: DONE for ' + department);
  } catch(e) {
    Logger.log('fixMemberNamesInFile11 FATAL: ' + e.message + '\n' + e.stack);
  }
}

function regenerateDeptFolder() {
  const TARGET_DEPT        = 'DUG-QPSB-ECON';
  const ROOT_FOLDER_ID     = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';
  const SOURCE_ROOT_ID     = '1PMDPr7XMNaj8mM1sQPiKhDP9zh9WT1yL';
  const TEMPLATE_FOLDER_ID = '1-6bhfMXV4JcXE5T6RGxXC1O66fnSoG6H';
  const INSTRUCTIONS_FOLDER = '8) QPSB-Instructions and Guidelines for Reference';

  const SUBFOLDERS = [
    '1) Syllabus',
    '2) QP - Pattern',
    '3) Model QP',
    '4) Raw QP',
    '5) Formatted QP',
    '6) Raw Synopsis',
    '7) Final Submission - Folder for online QPSB',
    '8) QPSB-Instructions and Guidelines for Reference'
  ];

  const FINAL_SUBMISSION_SUBS = [
    'Word track',
    'Word Master',
    'PDF Master',
    'Final Synopsis'
  ];

  const DEGREE_PREFIX_MAP = {
    'Undergraduate': 'DUG-QPSB-',
    'Postgraduate':  'DPG-QPSB-',
    'Professional':  'DPRO-QPSB-',
    'Pre-Ph.D.':     null
  };

  const KEYWORD_TO_SUBFOLDER = [
    { keyword: 'SYLLABUS',    dest: '1) Syllabus'     },
    { keyword: 'QP PATTERN',  dest: '2) QP - Pattern' },
    { keyword: 'MODEL QP',    dest: '3) Model QP'     },
    { keyword: 'MODEL PAPER', dest: '3) Model QP'     }
  ];

  const DLL_PREFIX_MAP = [
    { prefix: 'UTEL', qpsb: 'DUG-QPSB-TELUGU'  },
    { prefix: 'USAN', qpsb: 'DUG-QPSB-SANSKRIT' },
    { prefix: 'UHIN', qpsb: 'DUG-QPSB-HINDI'    },
    { prefix: 'UELL', qpsb: 'DUG-QPSB-ELL'      },
    { prefix: 'UELS', qpsb: 'DUG-QPSB-ELL'      },
    { prefix: 'UENG', qpsb: 'DUG-QPSB-ELL'      },
    { prefix: 'PENG', qpsb: 'DPG-QPSB-ELL'}
  ];

  const DHSS_PREFIX_MAP = [
    { prefix: 'UPHL', qpsb: 'DUG-QPSB-PHIL'    },
    { prefix: 'UPOL', qpsb: 'DUG-QPSB-POL'     },
    { prefix: 'UHIS', qpsb: 'DUG-QPSB-HISTORY' },
    { prefix: 'UPSY', qpsb: 'DUG-QPSB-PSY'     },
    { prefix: 'PECO', qpsb: 'DPG-QPSB-ECON'    }
  ];

  const DMACS_PREFIX_MAP = [
    { prefix: 'UCSH', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UCSP', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UDSC', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UMAM', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'UMAT', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'USTH', qpsb: 'DUG-QPSB-MATH&CS'    },
    { prefix: 'MDSC', qpsb: 'DPG-QPSB-MDSC'       },
    { prefix: 'MTCS', qpsb: 'DPRO-QPSB-MATH & CS' }
  ];

  const DPMAT_FOLDER_LIST = [
    'PMAT-201',
    'PMAT-202',
    'PMAT-402(AS-ARMF)',
    'PMAT-403(AS-ARMA)',
    'PMAT-404(AM-GT)'
  ];

  // ── Exact folder names for Pre-PhD-BIO ───────────────────────────
  // Source path: Pre-Ph.D. (degree folder) → Pre-Ph.D. (dept folder) → these folders
  const PREPHD_BIO_FOLDER_LIST = [
    'PPHD-101A',
    'PPHD-104(BI-1)',
    'PPHD-105(BI-1)',
    'PPHD-106(BI-1)',
    'PPHD-104(BI-2)',
    'PPHD-105A(BI-2)',
    'PPHD-104A(BI-3)',
    'PPHD-105(BI-3)'
  ];

  const DMC_FOLDER_MAP = {
    'UCOM-202':        'DUG-QPSB-COMM-QT',
    'UCOM-402':        'DUG-QPSB-COMM-QT',
    'UCOM-403(E-1)':   'DUG-QPSB-COMM-QT',
    'UCOM-602(E-10)':  'DUG-QPSB-COMM-QT',
    'UCOM-602(E-13)':  'DUG-QPSB-COMM-QT',
    'UCOM-603(E-10)':  'DUG-QPSB-COMM-QT',
    'UCOM-603(E-13)':  'DUG-QPSB-COMM-QT',
    'UCOM-201':        'DUG-QPSB-COMM-NQT',
    'UCOM-203':        'DUG-QPSB-COMM-NQT',
    'UCOM-401':        'DUG-QPSB-COMM-NQT',
    'UCOM-403(E-2)':   'DUG-QPSB-COMM-NQT',
    'UCOM-403(E-3)':   'DUG-QPSB-COMM-NQT',
    'UCOM-404':        'DUG-QPSB-COMM-NQT',
    'UCOM-601':        'DUG-QPSB-COMM-NQT',
    'UCOM-602(E-11)':  'DUG-QPSB-COMM-NQT',
    'UCOM-602(E-12)':  'DUG-QPSB-COMM-NQT',
    'UCOM-602(E-8)':   'DUG-QPSB-COMM-NQT',
    'UCOM-603(E-11)':  'DUG-QPSB-COMM-NQT',
    'UCOM-603(E-12)':  'DUG-QPSB-COMM-NQT',
    'UCOM-603(E-5)':   'DUG-QPSB-COMM-NQT',
    'UCOM-604':        'DUG-QPSB-COMM-NQT',
    'MBAG-207(M-SMN)':   'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-208(M-CB)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-405(M-CB)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-405(M-RM)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-405(O-WCMLO)': 'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-406(HR-OCD)':  'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-406(M-SMM)':   'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-407(HR-SHRM)': 'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-407(M-BM)':    'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-408(HR-MCCD)': 'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-408(M-IMC)':   'DPRO-QPSB-MBA(BOARD-A)',
    'MBAG-205':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-206':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-207(F-SAPM)':  'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-208(F-FSA)':   'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-401':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-402':          'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-405(F-D)':     'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-405(F-MAR)':   'DPRO-QPSB-MBA(BOARD-B)',
    'MBAG-407(M-DSCM)':  'DPRO-QPSB-MBA(BOARD-B)'
  };

  try {
    Logger.log('=== regenerateDeptFolder START: ' + TARGET_DEPT + ' ===');

    var data = getSpreadsheetData(), depts = {};
    data.forEach(function(row) {
      var q = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!q) return;
      var qs     = q.toString().trim();
      var degree = getDegreeFromQPSB(qs);
      if (degree !== 'Unknown') depts[qs] = degree;
    });

    // ── Pre-PhD sub-boards: getDegreeFromQPSB returns 'Unknown' for them
    
    var degree = depts[TARGET_DEPT];
    if (!degree) {
      Logger.log('ABORT — ' + TARGET_DEPT + ' not found in course data.');
      return;
    }

    var rootFolder = DriveApp.getFolderById(ROOT_FOLDER_ID);
    var sourceRoot = DriveApp.getFolderById(SOURCE_ROOT_ID);
    var now        = new Date();

    var existing   = rootFolder.getFoldersByName(TARGET_DEPT);
    var deptFolder = existing.hasNext() ? existing.next() : rootFolder.createFolder(TARGET_DEPT);
    Logger.log((existing.hasNext() ? 'Found existing folder: ' : 'Created folder: ') + TARGET_DEPT);

    SUBFOLDERS.forEach(function(name) {
      var sub = deptFolder.getFoldersByName(name);
      if (!sub.hasNext()) {
        deptFolder.createFolder(name);
        Logger.log('  Created subfolder: ' + name);
        Utilities.sleep(500);
      }
    });

    var finalIter = deptFolder.getFoldersByName('7) Final Submission - Folder for online QPSB');
    if (!finalIter.hasNext()) finalIter = deptFolder.getFoldersByName('Final Submission - Folder for online QPSB');
    if (finalIter.hasNext()) {
      var finalFolder = finalIter.next();
      FINAL_SUBMISSION_SUBS.forEach(function(sub) {
        var subIter = finalFolder.getFoldersByName(sub);
        if (!subIter.hasNext()) {
          finalFolder.createFolder(sub);
          Logger.log('  Created Final Submission subfolder: ' + sub);
          Utilities.sleep(500);
        }
      });
    }

    Logger.log('Building source file index for ' + TARGET_DEPT + '...');
    var srcFiles         = [];
    var degreeFolderIter = sourceRoot.getFolders();
    while (degreeFolderIter.hasNext()) {
      var degreeFolder = degreeFolderIter.next();
      var degreeName   = degreeFolder.getName();
      if (!(degreeName in DEGREE_PREFIX_MAP)) continue;

      var prefix         = DEGREE_PREFIX_MAP[degreeName];
      var deptFolderIter = degreeFolder.getFolders();
      while (deptFolderIter.hasNext()) {
        var srcDeptFolder = deptFolderIter.next();
        var srcDeptName   = srcDeptFolder.getName();

        // ── DLL intermediate folder ───────────────────────────────
        if (srcDeptName === 'DLL') {
          var dllSubIter = srcDeptFolder.getFolders();
          while (dllSubIter.hasNext()) {
            var dllSub     = dllSubIter.next();
            var dllSubName = dllSub.getName();
            var dllQpsb    = null;
            for (var p = 0; p < DLL_PREFIX_MAP.length; p++) {
              if (dllSubName.toUpperCase().indexOf(DLL_PREFIX_MAP[p].prefix) === 0) {
                dllQpsb = DLL_PREFIX_MAP[p].qpsb;
                break;
              }
            }
            if (!dllQpsb || dllQpsb !== TARGET_DEPT) continue;
            Logger.log('  DLL course folder matched: ' + dllSubName + ' → ' + dllQpsb);
            var fileIter = dllSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DLL/' + dllSubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── DEDU intermediate folder ──────────────────────────────
        if (srcDeptName === 'DEDU') {
          var deduSubIter = srcDeptFolder.getFolders();
          while (deduSubIter.hasNext()) {
            var deduSub     = deduSubIter.next();
            var deduSubName = deduSub.getName();
            if (deduSubName.indexOf('BEDN') !== 0) continue;
            if ('DPRO-QPSB-BED' !== TARGET_DEPT) continue;
            Logger.log('  DEDU subfolder matched: ' + deduSubName + ' → DPRO-QPSB-BED');
            var fileIter = deduSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DEDU/' + deduSubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── DHSS intermediate folder ──────────────────────────────
        if (srcDeptName === 'DHSS') {
          var dhssSubIter = srcDeptFolder.getFolders();
          while (dhssSubIter.hasNext()) {
            var dhssSub     = dhssSubIter.next();
            var dhssSubName = dhssSub.getName();
            var dhssQpsb    = null;
            for (var p = 0; p < DHSS_PREFIX_MAP.length; p++) {
              if (dhssSubName.toUpperCase().indexOf(DHSS_PREFIX_MAP[p].prefix) === 0) {
                dhssQpsb = DHSS_PREFIX_MAP[p].qpsb;
                break;
              }
            }
            if (!dhssQpsb || dhssQpsb !== TARGET_DEPT) continue;
            Logger.log('  DHSS course folder matched: ' + dhssSubName + ' → ' + dhssQpsb);
            var fileIter = dhssSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DHSS/' + dhssSubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── DMC intermediate folder ───────────────────────────────
        if (srcDeptName === 'DMC') {
          var dmcSubIter = srcDeptFolder.getFolders();
          while (dmcSubIter.hasNext()) {
            var dmcSub     = dmcSubIter.next();
            var dmcSubName = dmcSub.getName();
            var dmcQpsb    = DMC_FOLDER_MAP[dmcSubName] || null;
            if (!dmcQpsb && dmcSubName.toUpperCase().indexOf('UBBA') === 0) {
              dmcQpsb = 'DUG-QPSB-BBA';
            }
            var MBA_SHARED = [
              'MBAG-201', 'MBAG-403', 'MBAG-404',
              'MBAG-207(M-SMN)', 'MBAG-208(M-CB)',
              'MBAG-405(M-CB)', 'MBAG-405(M-RM)', 'MBAG-405(O-WCMLO)',
              'MBAG-406(HR-OCD)', 'MBAG-406(M-SMM)',
              'MBAG-407(HR-SHRM)', 'MBAG-407(M-BM)',
              'MBAG-408(HR-MCCD)', 'MBAG-408(M-IMC)'
            ];
            if ((TARGET_DEPT === 'DPRO-QPSB-MBA(BOARD-A)' ||
                 TARGET_DEPT === 'DPRO-QPSB-MBA(BOARD-B)') &&
                MBA_SHARED.indexOf(dmcSubName) !== -1) {
              dmcQpsb = TARGET_DEPT;
            }
            if (!dmcQpsb || dmcQpsb !== TARGET_DEPT) continue;
            Logger.log('  DMC course folder matched: ' + dmcSubName + ' → ' + dmcQpsb);
            var fileIter = dmcSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DMC/' + dmcSubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── DMACS intermediate folder ─────────────────────────────
        if (srcDeptName === 'DMACS') {
          var dmacsSubIter = srcDeptFolder.getFolders();
          while (dmacsSubIter.hasNext()) {
            var dmacsSub     = dmacsSubIter.next();
            var dmacsSubName = dmacsSub.getName();
            var dmacsQpsb    = null;
            if (DPMAT_FOLDER_LIST.indexOf(dmacsSubName) !== -1) {
              dmacsQpsb = 'DPG-QPSB-MATH';
            } else {
              for (var p = 0; p < DMACS_PREFIX_MAP.length; p++) {
                if (dmacsSubName.toUpperCase().indexOf(DMACS_PREFIX_MAP[p].prefix) === 0) {
                  dmacsQpsb = DMACS_PREFIX_MAP[p].qpsb;
                  break;
                }
              }
            }
            if (!dmacsQpsb || dmacsQpsb !== TARGET_DEPT) continue;
            Logger.log('  DMACS course folder matched: ' + dmacsSubName + ' → ' + dmacsQpsb);
            var fileIter = dmacsSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DMACS/' + dmacsSubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── DCHM intermediate folder ──────────────────────────────
        if (srcDeptName === 'DCHM') {
          var dchmSubIter = srcDeptFolder.getFolders();
          while (dchmSubIter.hasNext()) {
            var dchmSub     = dchmSubIter.next();
            var dchmSubName = dchmSub.getName();
            var dchmQpsb    = null;
            if (dchmSubName.toUpperCase().indexOf('PCHM') === 0) dchmQpsb = 'DPG-QPSB-CHEM';
            if (dchmSubName.toUpperCase().indexOf('UCHM') === 0) dchmQpsb = 'DUG-QPSB-CHEM';
            if (!dchmQpsb || dchmQpsb !== TARGET_DEPT) continue;
            Logger.log('  DCHM course folder matched: ' + dchmSubName + ' → ' + dchmQpsb);
            var fileIter = dchmSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DCHM/' + dchmSubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── DPHY intermediate folder ──────────────────────────────
        if (srcDeptName === 'DPHY') {
          var dphyPrefixMap = [
            { prefix: 'UPHY', qpsb: 'DUG-QPSB-PHY' },
            { prefix: 'PPHY', qpsb: 'DPG-QPSB-PHY' }
          ];
          var dphySubIter = srcDeptFolder.getFolders();
          while (dphySubIter.hasNext()) {
            var dphySub     = dphySubIter.next();
            var dphySubName = dphySub.getName();
            var dphyQpsb    = null;
            for (var p = 0; p < dphyPrefixMap.length; p++) {
              if (dphySubName.toUpperCase().indexOf(dphyPrefixMap[p].prefix) === 0) {
                dphyQpsb = dphyPrefixMap[p].qpsb;
                break;
              }
            }
            if (!dphyQpsb || dphyQpsb !== TARGET_DEPT) continue;
            Logger.log('  DPHY course folder matched: ' + dphySubName + ' → ' + dphyQpsb);
            var fileIter = dphySub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from DPHY/' + dphySubName + ': ' + srcFiles.length);
          }
          continue;
        }

        // ── Pre-Ph.D. intermediate folder ─────────────────────────
        // Structure: sourceRoot / Pre-Ph.D. (degree) / Pre-Ph.D. (dept) / course folders
        if (degreeName === 'Pre-Ph.D.' && srcDeptName === 'Pre-Ph.D.') {
          var prePhdSubIter = srcDeptFolder.getFolders();
          while (prePhdSubIter.hasNext()) {
            var prePhdSub     = prePhdSubIter.next();
            var prePhdSubName = prePhdSub.getName();

            var prePhdQpsb = null;
            if (PREPHD_BIO_FOLDER_LIST.indexOf(prePhdSubName) !== -1) {
              prePhdQpsb = 'Pre-PhD-BIO';
            }
            // Add more Pre-PhD sub-board exact lists here when needed

            if (!prePhdQpsb || prePhdQpsb !== TARGET_DEPT) continue;
            Logger.log('  Pre-Ph.D. course folder matched: ' + prePhdSubName + ' → ' + prePhdQpsb);

            var fileIter = prePhdSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  Source files collected from Pre-Ph.D./' + prePhdSubName + ': ' + srcFiles.length);
          }
          continue;
        }

         // ── SWAYAM Inhouse-Exam intermediate folder ───────────────
        if (srcDeptName === 'SWAYAM Inhouse-Exam' && TARGET_DEPT === 'SWAYAM') {
          var swayamSubIter = srcDeptFolder.getFolders();
          while (swayamSubIter.hasNext()) {
            var swayamSub = swayamSubIter.next();
            var fileIter  = swayamSub.getFiles();
            while (fileIter.hasNext()) {
              var f = fileIter.next();
              srcFiles.push({ id: f.getId(), name: f.getName() });
            }
            Logger.log('  SWAYAM files collected from [' + degreeName + '] '
                       + srcDeptName + '/' + swayamSub.getName()
                       + ': running total ' + srcFiles.length);
          }
          continue;
        }

        // ── Normal direct department matching ─────────────────────
        var qpsbDept;
        if (degreeName === 'Pre-Ph.D.') {
          qpsbDept = 'Pre-PhD';
        } else {
          var fullName     = prefix + srcDeptName;
          var strippedName = prefix + srcDeptName.substring(1);
          if      (depts[fullName])     qpsbDept = fullName;
          else if (depts[strippedName]) qpsbDept = strippedName;
          else continue;
        }

        if (qpsbDept !== TARGET_DEPT) continue;

        var courseFolderIter = srcDeptFolder.getFolders();
        while (courseFolderIter.hasNext()) {
          var courseFolder = courseFolderIter.next();
          var fileIter     = courseFolder.getFiles();
          while (fileIter.hasNext()) {
            var f = fileIter.next();
            srcFiles.push({ id: f.getId(), name: f.getName() });
          }
        }
        Logger.log('Source files found: ' + srcFiles.length);
      }
    }

    if (srcFiles.length === 0) {
      Logger.log('WARNING: No source files found for ' + TARGET_DEPT);
    } else {
      srcFiles.forEach(function(sf) {
        var nameUpper = sf.name.toUpperCase();
        for (var k = 0; k < KEYWORD_TO_SUBFOLDER.length; k++) {
          if (nameUpper.indexOf(KEYWORD_TO_SUBFOLDER[k].keyword) !== -1) {

            var targetFolder = null;
            for (var attempt = 0; attempt < 3; attempt++) {
              try {
                targetFolder = findSubfolder(deptFolder, KEYWORD_TO_SUBFOLDER[k].dest);
                if (targetFolder) break;
              } catch(e) {
                Logger.log('  findSubfolder retry ' + (attempt+1) + ': ' + e.message);
              }
              Utilities.sleep(1500);
            }

            if (!targetFolder) {
              Logger.log('  SKIP — subfolder not found after retries: ' + KEYWORD_TO_SUBFOLDER[k].dest);
              break;
            }

            var already = targetFolder.getFilesByName(sf.name);
            if (already.hasNext()) {
              already.next().setTrashed(true);
              Logger.log('  DELETED old: ' + sf.name);
              Utilities.sleep(500);
            }

            for (var attempt = 0; attempt < 3; attempt++) {
              try {
                Drive.Files.create({
                  name:            sf.name,
                  mimeType:        'application/vnd.google-apps.shortcut',
                  shortcutDetails: { targetId: sf.id },
                  parents:         [targetFolder.getId()]
                });
                Logger.log('  SHORTCUT — ' + sf.name + ' → ' + KEYWORD_TO_SUBFOLDER[k].dest);
                break;
              } catch(e) {
                Logger.log('  Drive.create retry ' + (attempt+1) + ' for ' + sf.name + ': ' + e.message);
                Utilities.sleep(2000);
              }
            }

            Utilities.sleep(500);
            break;
          }
        }
      });
    }

    var templatePDFs      = [];
    var templateRootFiles = [];
    var templateFolder;
    try {
      templateFolder           = DriveApp.getFolderById(TEMPLATE_FOLDER_ID);
      var templateInstructions = findSubfolder(templateFolder, INSTRUCTIONS_FOLDER);
      if (templateInstructions) {
        var tFiles = templateInstructions.getFiles();
        while (tFiles.hasNext()) {
          var f = tFiles.next();
          templatePDFs.push({ id: f.getId(), name: f.getName() });
        }
        Logger.log('Template PDFs found: ' + templatePDFs.length);
      }
      if (templateFolder) {
        var rootFiles = templateFolder.getFiles();
        while (rootFiles.hasNext()) {
          var rf = rootFiles.next();
          templateRootFiles.push({ id: rf.getId(), name: rf.getName() });
        }
        Logger.log('Template root files found: ' + templateRootFiles.length);
      }
    } catch(e) {
      Logger.log('WARNING: Could not load template folder: ' + e.message);
    }

    if (templatePDFs.length > 0) {
      var instrIter = deptFolder.getFoldersByName(INSTRUCTIONS_FOLDER);
      if (instrIter.hasNext()) {
        var instrFolder   = instrIter.next();
        var instrFolderId = instrFolder.getId();
        var existingShortcuts = instrFolder.getFiles();
        while (existingShortcuts.hasNext()) {
          existingShortcuts.next().setTrashed(true);
        }
        Logger.log('  Cleared existing shortcuts in ' + INSTRUCTIONS_FOLDER);
        Utilities.sleep(500);
        templatePDFs.forEach(function(pdf) {
          try {
            Drive.Files.create({
              name:     pdf.name,
              mimeType: 'application/vnd.google-apps.shortcut',
              shortcutDetails: { targetId: pdf.id },
              parents:  [instrFolderId]
            });
            Utilities.sleep(300);
            Logger.log('  Shortcut created: ' + pdf.name);
          } catch(e) {
            Logger.log('  Shortcut failed: ' + pdf.name + ' — ' + e.message);
          }
        });
      }
    }

    if (templateRootFiles.length > 0) {
      templateRootFiles.forEach(function(rf) {
        try {
          // Skip Blueprint Steps for Pre-PhD boards
          if (rf.name.indexOf('9)') === 0 && TARGET_DEPT.indexOf('Pre-PhD') === 0) {
            Logger.log('  SKIP — Blueprint Steps not applicable for Pre-PhD: ' + rf.name);
            return;
          }

          var isFile11 = rf.name.toLowerCase().indexOf('scrutiny report') !== -1 || rf.name.indexOf('124') !== -1;
          var isFile12 = rf.name.toLowerCase().indexOf('covering letter') !== -1 || rf.name.indexOf('126') !== -1;

          var existingFile = deptFolder.getFilesByName(rf.name);
          if (existingFile.hasNext()) {
            existingFile.next().setTrashed(true);
            Logger.log('  DELETED old: ' + rf.name);
            Utilities.sleep(500);
          }

          if (isFile11 || isFile12) {
            var converted = Drive.Files.copy(
              { name: rf.name, mimeType: 'application/vnd.google-apps.document', parents: [deptFolder.getId()] },
              rf.id
            );
            Utilities.sleep(1000);

            var doc        = DocumentApp.openById(converted.id);
            var body       = doc.getBody();
            var programmes = getProgrammesForHoD(TARGET_DEPT, data);

            if (isFile11) {
              body.replaceText('(?i)<Programme_name>', programmes.join(' / '));
              var hodName11 = getHoDNameForDepartment(TARGET_DEPT) || '';
              if (hodName11) body.replaceText('(?i)<chairperson>', hodName11);
              body.replaceText('(?i)<date>', Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMMM yyyy'));
              var examPeriod11 = getAppConfig('EXAM_PERIOD_FULL') || 'June 2026';
              body.replaceText('(?i)<Month_Year>', examPeriod11);
              applyDegreeStrikethrough(body, degree);
              Logger.log('  File 11 done | HoD: ' + hodName11);
            }

            if (isFile12) {
              body.replaceText('(?i)<programme_name>', programmes.join(' / '));
              body.replaceText('(?i)<degree>',         degree);
              body.replaceText('(?i)<date>',           Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMMM yyyy'));
              replaceCourseTablePlaceholders(body, TARGET_DEPT, data);
              Logger.log('  File 12 done');
            }

            doc.saveAndClose();
          } else {
            DriveApp.getFileById(rf.id).makeCopy(rf.name, deptFolder);
          }
          Utilities.sleep(300);
          Logger.log('  File done: ' + rf.name);
        } catch(e) {
          Logger.log('  File failed: ' + rf.name + ' — ' + e.message);
        }
      });
    }

    // ── File 10 — create blank Google Doc ────────────────────────
    try {
      var file10Name = '10) Change Required';
      var existing10 = deptFolder.getFilesByName(file10Name);
      if (!existing10.hasNext()) {
        var doc10     = DocumentApp.create(file10Name);
        var doc10File = DriveApp.getFileById(doc10.getId());
        deptFolder.addFile(doc10File);
        DriveApp.getRootFolder().removeFile(doc10File);
        Logger.log('  File 10 created: ' + file10Name);
        Utilities.sleep(300);
      } else {
        Logger.log('  File 10 already exists: ' + file10Name);
      }
    } catch(e) {
      Logger.log('  File 10 creation failed: ' + e.message);
    }

    var sheet     = getOrCreateQPSBFolderSheet();
    var sheetData = sheet.getDataRange().getValues();
    var rowsFound = [];
    for (var ri = 1; ri < sheetData.length; ri++) {
      var rDept   = sheetData[ri][BC.DEPARTMENT] ? sheetData[ri][BC.DEPARTMENT].toString() : '';
      var rDegree = sheetData[ri][BC.DEGREE]     ? sheetData[ri][BC.DEGREE].toString()     : '';
      if (rDept === TARGET_DEPT && rDegree === degree) rowsFound.push(ri + 1);
    }

    if (rowsFound.length > 0) {
      var sheetDegree = (TARGET_DEPT.indexOf('Pre-PhD') === 0) ? 'Pre-PhD' : degree;
      rowsFound.forEach(function(rowNum) {
        sheet.getRange(rowNum, BC.DEGREE       + 1).setValue(sheetDegree);
        sheet.getRange(rowNum, BC.FOLDER_NAME  + 1).setValue(deptFolder.getName());
        sheet.getRange(rowNum, BC.FOLDER_ID    + 1).setValue(deptFolder.getId());
        sheet.getRange(rowNum, BC.FOLDER_URL   + 1).setValue(deptFolder.getUrl());
        sheet.getRange(rowNum, BC.DATE_CREATED + 1).setValue(now);
      });
      Logger.log('Sheet updated: ' + rowsFound.length + ' row(s)');
    } else {
      var sheetDegree = (TARGET_DEPT.indexOf('Pre-PhD') === 0) ? 'Pre-PhD' : degree;
      sheet.appendRow([
        TARGET_DEPT, sheetDegree,
        deptFolder.getName(), deptFolder.getId(), deptFolder.getUrl(), now,
        '', '', '', '', '', '', '', '', '', '', ''
      ]);
      Logger.log('Sheet row appended');
    }

    try {
      var boardRows   = getQPSBBoardRows(TARGET_DEPT, degree);
      var hodNameRaw11   = getHoDNameForDepartment(TARGET_DEPT) || '';
      var hodName11      = hodNameRaw11.split(',')[0].trim();
      var hodEmail11     = (getHoDEmailForDepartment(TARGET_DEPT) || '').toLowerCase();

      function normalizeForFile11(name) {
        return name.replace(/^(Dr\.|Dr|Prof\.|Prof|Mr\.|Mr|Mrs\.|Mrs|Ms\.|Ms|Smt\.|Smt)\s+/i, '').replace(/\s+/g, '').toLowerCase();
      }

      var hodNorm11 = normalizeForFile11(hodName11);

      var memberNames = boardRows.filter(function(r) {
        var rEmail = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
        var rName  = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim() : '';
        return rEmail !== hodEmail11 && normalizeForFile11(rName) !== hodNorm11;
      }).map(function(r) {
        return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
      }).filter(Boolean);

      if (memberNames.length > 0) {
        updateScrutinyReportFile(deptFolder, null, memberNames);
        Logger.log('File 11 members updated: ' + memberNames.join(', '));
      } else {
        Logger.log('File 11 members: no selection yet — skipping');
      }
    } catch(e) {
      Logger.log('File 11 member update failed: ' + e.message);
    }

    Logger.log('=== regenerateDeptFolder DONE: ' + TARGET_DEPT + ' ===');

  } catch(e) {
    Logger.log('FATAL: ' + e.message + '\n' + e.stack);
  }
}

function closeBoard(degree, department, programme) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Only admins can close a board.' };

    var qpsbFolderId = getQPSBFolderId(department, degree);
    var qpsbFolder   = DriveApp.getFolderById(qpsbFolderId);

    // ── De-share from all editors and viewers ─────────────────────
    var editors = qpsbFolder.getEditors();
    editors.forEach(function(user) {
      try {
        qpsbFolder.removeEditor(user);
        Logger.log('closeBoard: removed editor — ' + user.getEmail());
      } catch(e) {
        Logger.log('closeBoard: could not remove editor ' + user.getEmail() + ' — ' + e.message);
      }
    });

    var viewers = qpsbFolder.getViewers();
    viewers.forEach(function(user) {
      try {
        qpsbFolder.removeViewer(user);
        Logger.log('closeBoard: removed viewer — ' + user.getEmail());
      } catch(e) {
        Logger.log('closeBoard: could not remove viewer ' + user.getEmail() + ' — ' + e.message);
      }
    });

    // ── Disable link sharing ──────────────────────────────────────
    try {
      qpsbFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      Logger.log('closeBoard: link sharing disabled for ' + department);
    } catch(e) {
      Logger.log('closeBoard: could not disable link sharing — ' + e.message);
    }

    // ── Email HoD ─────────────────────────────────────────────────
    var hodEmail = getHoDEmailForDepartment(department);
    if (!hodEmail) {
      Logger.log('closeBoard: no HoD email found for ' + department + ' — skipping email.');
      return { success: true, message: 'Folder de-shared successfully. No HoD email found — email not sent.' };
    }

    var hodName    = getHoDNameForDepartment(department) || hodEmail;
    var examPeriod = getAppConfig('EXAM_PERIOD') || '';
    var subject    = 'Confirmation of Destruction of Materials and Deletion of Files - ' + department + (examPeriod ? ' | ' + examPeriod : '');
    var ccEmails   = 'controller@sssihl.edu.in,dycontroller@sssihl.edu.in';

    // ── Mailto construction ───────────────────────────────────────
    var mailtoSubject = 'Confirmation of Destruction of Materials and Deletion of Files - ' + department + (examPeriod ? ' | ' + examPeriod : '');
    var mailtoBody =
      'Dear Sir,\n\n' +
      'With reference to the Question Paper Scrutiny Board for ' + department +
      (examPeriod ? ' (' + examPeriod + ')' : '') + ':\n\n' +
      '1. All the review printouts / rough materials / all the waste materials relating to the above board are completely destroyed.\n\n' +
      '2. All the files pertaining to the above board and downloaded off the QPSB system are permanently deleted, including from the Recycle Bin.\n\n' +
      'Regards,';

    var mailtoUrl =
      'mailto:eddrsmaster@sssihl.edu.in' +
      '?cc=controller%40sssihl.edu.in%2Cdycontroller%40sssihl.edu.in' +
      '&subject=' + encodeURIComponent(mailtoSubject) +
      '&body='    + encodeURIComponent(mailtoBody);

    // ── Send to HoD ───────────────────────────────────────────────
    var hodBody =
      'Dear ' + hodName + ',\n\n' +
      'Kindly send your acknowledgement for the completion of QPSB proceedings for ' + department +
      (examPeriod ? ' (' + examPeriod + ')' : '') + ' by clicking the button in the HTML version of this email.\n\n' +
      'Regards,\n' + SENDER_NAME;

    var hodHtmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Dear <strong>' + escHtml(hodName) + '</strong>,</p>' +
      '<p style="margin:0 0 20px;">Kindly send your acknowledgement for the completion of QPSB proceedings for <strong>' + escHtml(department) + '</strong>' +
      (examPeriod ? ' for the <strong>' + escHtml(examPeriod) + '</strong> examinations' : '') + ' by clicking the button below.</p>' +
      '<p style="margin:0 0 8px; text-align:center;">' +
        '<a href="' + mailtoUrl + '" style="display:inline-block; padding:11px 28px; background-color:#1565c0; color:#ffffff; text-decoration:none; border-radius:5px; font-family:Arial,sans-serif; font-size:14px; font-weight:bold;">Send Acknowledgement</a>' +
      '</p>' +
      '<p style="margin:8px 0 0; font-size:11px; color:#888; text-align:center;">Clicking this will open your email client with all details pre-filled.</p>' +
      '<p style="margin:16px 0 0; font-size:12px; color:#888; font-style:italic; text-align:center;">In case you have already sent the acknowledgement, kindly ignore this email.</p>' +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#1565c0'
    );

    GmailApp.sendEmail(hodEmail, subject, hodBody, { htmlBody: hodHtmlBody, cc: ccEmails, name: SENDER_NAME });
    Logger.log('closeBoard: sent to HoD — ' + hodEmail);

    // ── Send individually to each board member ────────────────────
    var boardRows = getQPSBBoardRows(department, degree);
    boardRows.forEach(function(r) {
      var memberEmail = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim() : '';
      var memberName  = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim()  : 'Madam / Sir';
      if (!memberEmail) return;

      var memberBody =
        'Dear ' + memberName + ',\n\n' +
        'Kindly send your acknowledgement for the completion of QPSB proceedings for ' + department +
        (examPeriod ? ' (' + examPeriod + ')' : '') + ' by clicking the button in the HTML version of this email.\n\n' +
        'Regards,\n' + SENDER_NAME;

      var memberHtmlBody = emailHtmlWrapper(
        '<p style="margin:0 0 12px;">Dear <strong>' + escHtml(memberName) + '</strong>,</p>' +
        '<p style="margin:0 0 20px;">Kindly send your acknowledgement for the completion of QPSB proceedings for <strong>' + escHtml(department) + '</strong>' +
        (examPeriod ? ' for the <strong>' + escHtml(examPeriod) + '</strong> examinations' : '') + ' by clicking the button below.</p>' +
        '<p style="margin:0 0 8px; text-align:center;">' +
          '<a href="' + mailtoUrl + '" style="display:inline-block; padding:11px 28px; background-color:#1565c0; color:#ffffff; text-decoration:none; border-radius:5px; font-family:Arial,sans-serif; font-size:14px; font-weight:bold;">Send Acknowledgement</a>' +
        '</p>' +
        '<p style="margin:8px 0 0; font-size:11px; color:#888; text-align:center;">Clicking this will open your email client with all details pre-filled.</p>' +
        '<p style="margin:16px 0 0; font-size:12px; color:#888; font-style:italic; text-align:center;">In case you have already sent the acknowledgement, kindly ignore this email.</p>' +
        '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
        '#1565c0'
      );

      GmailApp.sendEmail(memberEmail, subject, memberBody, { htmlBody: memberHtmlBody, cc: ccEmails, name: SENDER_NAME });
      Logger.log('closeBoard: sent to member — ' + memberEmail);
    });

    Logger.log('closeBoard: DONE for ' + department);
    return { success: true, message: 'Board closed. Folder de-shared and HoD notified.' };

  } catch(e) {
    Logger.log('closeBoard error: ' + e.message);
    return { success: false, message: e.message };
  }
}



function createFile10ForDPA() {
  const TARGET_DEPT         = 'DUG-QPSB-DPA';
  const ROOT_FOLDER_ID      = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';
  const SOURCE_ROOT_ID      = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';

  const DEGREE_PREFIX_MAP = {
    'Undergraduate': 'DUG-QPSB-',
    'Postgraduate':  'DPG-QPSB-',
    'Professional':  'DPRO-QPSB-',
    'Pre-Ph.D.':     null
  };

  const KEYWORD_TO_SUBFOLDER = [
    { keyword: 'SYLLABUS',    dest: '1) Syllabus'     },
    { keyword: 'QP PATTERN',  dest: '2) QP - Pattern' },
    { keyword: 'MODEL QP',    dest: '3) Model QP'     },
    { keyword: 'MODEL PAPER', dest: '3) Model QP'     }
  ];

  try {
    var rootFolder = DriveApp.getFolderById(ROOT_FOLDER_ID);
    var deptIter   = rootFolder.getFoldersByName(TARGET_DEPT);

    if (!deptIter.hasNext()) {
      Logger.log('ABORT — folder not found: ' + TARGET_DEPT);
      return;
    }

    var deptFolder = deptIter.next();

    // ── File 10 ───────────────────────────────────────────────────
    var file10Name = '10) Change Required';
    var existing10 = deptFolder.getFilesByName(file10Name);
    if (!existing10.hasNext()) {
      var doc10     = DocumentApp.create(file10Name);
      var doc10File = DriveApp.getFileById(doc10.getId());
      deptFolder.addFile(doc10File);
      DriveApp.getRootFolder().removeFile(doc10File);
      Logger.log('File 10 created: ' + file10Name);
    } else {
      Logger.log('File 10 already exists — skipping.');
    }

    // ── Build source file index for TARGET_DEPT only ──────────────
    var data  = getSpreadsheetData();
    var depts = {};
    data.forEach(function(row) {
      var q = row[CONFIG.COLUMNS.QPSB_DEPT];
      if (!q) return;
      var qs = q.toString().trim();
      if (getDegreeFromQPSB(qs) !== 'Unknown') depts[qs] = true;
    });

    var srcFiles         = [];
    var sourceRoot       = DriveApp.getFolderById(SOURCE_ROOT_ID);
    var degreeFolderIter = sourceRoot.getFolders();

    while (degreeFolderIter.hasNext()) {
      var degreeFolder = degreeFolderIter.next();
      var degreeName   = degreeFolder.getName();
      if (!(degreeName in DEGREE_PREFIX_MAP)) continue;

      var prefix         = DEGREE_PREFIX_MAP[degreeName];
      var deptFolderIter = degreeFolder.getFolders();

      while (deptFolderIter.hasNext()) {
        var srcDeptFolder = deptFolderIter.next();
        var srcDeptName   = srcDeptFolder.getName();

        var qpsbDept;
        if (degreeName === 'Pre-Ph.D.') {
          qpsbDept = 'Pre-PhD';
        } else {
          var fullName     = prefix + srcDeptName;
          var strippedName = prefix + srcDeptName.substring(1);
          if      (depts[fullName])     qpsbDept = fullName;
          else if (depts[strippedName]) qpsbDept = strippedName;
          else continue;
        }

        if (qpsbDept !== TARGET_DEPT) continue;

        var courseFolderIter = srcDeptFolder.getFolders();
        while (courseFolderIter.hasNext()) {
          var courseFolder = courseFolderIter.next();
          var fileIter     = courseFolder.getFiles();
          while (fileIter.hasNext()) {
            var f = fileIter.next();
            srcFiles.push({ id: f.getId(), name: f.getName() });
          }
        }
        Logger.log('Source files found for ' + TARGET_DEPT + ': ' + srcFiles.length);
      }
    }

    if (srcFiles.length === 0) {
      Logger.log('WARNING: No source files found — shortcut step skipped.');
      return;
    }

    // ── Replace copied files with shortcuts in folders 1, 2, 3 ───
    var converted = 0, skipped = 0;

    srcFiles.forEach(function(sf) {
      var nameUpper = sf.name.toUpperCase();
      for (var k = 0; k < KEYWORD_TO_SUBFOLDER.length; k++) {
        if (nameUpper.indexOf(KEYWORD_TO_SUBFOLDER[k].keyword) !== -1) {
          var targetFolder = findSubfolder(deptFolder, KEYWORD_TO_SUBFOLDER[k].dest);
          if (!targetFolder) {
            Logger.log('  SKIP — subfolder not found: ' + KEYWORD_TO_SUBFOLDER[k].dest);
            break;
          }

          // Trash existing file (copied or old shortcut) with same name
          var existingFile = targetFolder.getFilesByName(sf.name);
          if (existingFile.hasNext()) {
            existingFile.next().setTrashed(true);
            Logger.log('  TRASHED existing: ' + sf.name);
            Utilities.sleep(200);
          }

          // Create shortcut
          Drive.Files.create({
            name:            sf.name,
            mimeType:        'application/vnd.google-apps.shortcut',
            shortcutDetails: { targetId: sf.id },
            parents:         [targetFolder.getId()]
          });
          Logger.log('  SHORTCUT created: ' + sf.name + ' → ' + KEYWORD_TO_SUBFOLDER[k].dest);
          Utilities.sleep(300);
          converted++;
          break;
        }
      }
    });

    Logger.log('Shortcut conversion done — converted: ' + converted + ' skipped: ' + skipped);
    Logger.log('=== createFile10ForDPA COMPLETE ===');

  } catch(e) {
    Logger.log('createFile10ForDPA FATAL: ' + e.message + '\n' + e.stack);
  }
}

function findQPSBColumn() {
  var data = getSpreadsheetData();
  var row  = data[0]; // first data row
  Logger.log('Total columns: ' + row.length);
  row.forEach(function(val, idx) {
    Logger.log('Col ' + idx + ' (Sheet col ' + (idx+1) + '): "' + val + '"');
  });
}

function runDebugAdmin() { debugPortalView('admin'); }
function runDebugHoD()   { debugPortalView('hod', 'hodbiosciences@sssihl.edu.in'); }
function runShowActualValues() { showActualValues(); }



// ════════════════════════════════════════════════════════════════
// FACULTY OVERRIDES — Tab 4
// ════════════════════════════════════════════════════════════════

function getOrCreateOverridesSheet() {
  var ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  var sheet = ss.getSheetByName('Faculty_Overrides');
  if (!sheet) {
    sheet = ss.insertSheet('Faculty_Overrides');
    sheet.getRange(1, 1, 1, 5).setValues([[
      'Department', 'Email', 'Name', 'Campus', 'Action'
    ]]);
  }
  return sheet;
}

// Raw base list — no overrides applied. Used only by the overrides UI.
function getTeachersByDepartmentRaw(department) {
  try {
    var campusMap = getTeacherCampusMap();
    var data      = getSpreadsheetData();
    var seen      = {};
    var result    = [];
    data.forEach(function(row) {
      var qpsb  = row[CONFIG.COLUMNS.QPSB_DEPT];
      var name  = row[CONFIG.COLUMNS.SETTER_NAME];
      var email = row[CONFIG.COLUMNS.SETTER_EMAIL];
      if (!qpsb || !name || !email) return;
      if (qpsb.toString().trim() !== department.trim()) return;
      var emailKey = email.toString().trim().toLowerCase();
      if (seen[emailKey]) return;
      seen[emailKey] = true;
      var nameTrimmed = name.toString().trim();
      var campus = (campusMap.byName && campusMap.byName[nameTrimmed.toLowerCase()]) || '';
      result.push({ name: nameTrimmed, email: emailKey, campus: campus });
    });
    result.sort(function(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    return result;
  } catch(e) {
    Logger.log('getTeachersByDepartmentRaw error: ' + e.message);
    return [];
  }
}

function getFacultyOverridesData(department) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Access denied.' };

    var sheet    = getOrCreateOverridesSheet();
    var data     = sheet.getDataRange().getValues();
    var overrides = [];

    data.slice(1).forEach(function(row) {
      var dept   = row[0] ? row[0].toString().trim() : '';
      var email  = row[1] ? row[1].toString().trim().toLowerCase() : '';
      var name   = row[2] ? row[2].toString().trim() : '';
      var campus = row[3] ? row[3].toString().trim() : '';
      var action = row[4] ? row[4].toString().trim().toUpperCase() : '';
      if (!dept || !email || !action) return;
      if (dept !== department) return;
      overrides.push({ email: email, name: name, campus: campus, action: action });
    });

    var baseFaculty = getTeachersByDepartmentRaw(department);

    return { success: true, overrides: overrides, baseFaculty: baseFaculty };
  } catch(e) {
    Logger.log('getFacultyOverridesData error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function saveFacultyOverride(department, email, name, campus, action) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Access denied.' };

    if (!department || !email || !action)
      return { success: false, message: 'Department, email and action are required.' };

    action = action.toString().trim().toUpperCase();
    if (action !== 'EXCLUDE' && action !== 'ADD')
      return { success: false, message: 'Action must be EXCLUDE or ADD.' };

    var sheet    = getOrCreateOverridesSheet();
    var data     = sheet.getDataRange().getValues();
    var emailLow = email.toString().trim().toLowerCase();

    // Update existing row if found
    for (var i = 1; i < data.length; i++) {
      if (data[i][0] && data[i][0].toString().trim() === department &&
          data[i][1] && data[i][1].toString().trim().toLowerCase() === emailLow) {
        sheet.getRange(i + 1, 1, 1, 5).setValues([[
          department, emailLow, name || '', campus || '', action
        ]]);
        return { success: true, message: 'Override updated.' };
      }
    }

    // Append new row
    sheet.appendRow([department, emailLow, name || '', campus || '', action]);
    return { success: true, message: 'Override saved.' };
  } catch(e) {
    Logger.log('saveFacultyOverride error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function deleteFacultyOverride(department, email) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Access denied.' };

    var sheet    = getOrCreateOverridesSheet();
    var data     = sheet.getDataRange().getValues();
    var emailLow = email.toString().trim().toLowerCase();
    var deleted  = 0;

    for (var i = data.length - 1; i >= 1; i--) {
      if (data[i][0] && data[i][0].toString().trim() === department &&
          data[i][1] && data[i][1].toString().trim().toLowerCase() === emailLow) {
        sheet.deleteRow(i + 1);
        deleted++;
      }
    }
    return { success: true, message: deleted > 0 ? 'Override removed.' : 'No override found.' };
  } catch(e) {
    Logger.log('deleteFacultyOverride error: ' + e.message);
    return { success: false, message: e.message };
  }
}


function lookupCampusByNameOrEmail(name, email) {
  try {
    var campusMap = getTeacherCampusMap();
    var campus = '';

    // Try email first (more precise)
    if (email) {
      campus = campusMap.byEmail[email.toString().trim().toLowerCase()] || '';
    }
    // Fall back to name if email didn't match
    if (!campus && name) {
      campus = campusMap.byName[name.toString().trim().toLowerCase()] || '';
    }

    return { success: true, campus: campus };
  } catch(e) {
    Logger.log('lookupCampusByNameOrEmail error: ' + e.message);
    return { success: true, campus: '' };
  }
}

function debugDLLContents() {
  const SOURCE_ROOT_ID = '12TVd82SLRiZjSjIxCddFM0w4Nhb1W4BR';
  var sourceRoot = DriveApp.getFolderById(SOURCE_ROOT_ID);
  var degIter = sourceRoot.getFolders();
  while (degIter.hasNext()) {
    var degFolder = degIter.next();
    if (degFolder.getName() !== 'Undergraduate') continue;
    var deptIter = degFolder.getFolders();
    while (deptIter.hasNext()) {
      var deptFolder = deptIter.next();
      if (deptFolder.getName() !== 'DLL') continue;
      Logger.log('Found DLL under Undergraduate — ID: ' + deptFolder.getId());
      Logger.log('Subfolders:');
      var subIter = deptFolder.getFolders();
      var count = 0;
      while (subIter.hasNext()) { count++; Logger.log('  "' + subIter.next().getName() + '"'); }
      if (count === 0) Logger.log('  (none found)');
      Logger.log('Files directly in DLL:');
      var fIter = deptFolder.getFiles();
      var fCount = 0;
      while (fIter.hasNext()) { fCount++; Logger.log('  "' + fIter.next().getName() + '"'); }
      if (fCount === 0) Logger.log('  (none found)');
    }
  }
}

function testCloseBoardEmail() {
  var department = 'DPRO-QPSB-BED';  // ← change to your test department
  var degree     = 'PG';             // ← change to matching degree
  var testEmail  = 'saisathyajain@sssihl.edu.in';  // ← your test email

  try {
    var hodName    = getHoDNameForDepartment(department) || 'Test HoD';
    var examPeriod = getAppConfig('EXAM_PERIOD') || '';
    var subject    = 'Confirmation of Destruction of Materials and Deletion of Files - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var mailtoSubject = 'Confirmation of Destruction of Materials and Deletion of Files - ' + department + (examPeriod ? ' | ' + examPeriod : '');
    var mailtoBody =
      'Dear Sir,\n\n' +
      'With reference to the Question Paper Scrutiny Board for ' + department +
      (examPeriod ? ' (' + examPeriod + ')' : '') + ':\n\n' +
      '1. All the review printouts/rough materials/all the waste materials relating to the above board are completely destroyed.\n\n' +
      '2. All the files pertaining to the above board and downloaded off the QPSB folder are permanently deleted, including from the Recycle Bin.\n\n' +
      'Regards,';

    var mailtoUrl =
      'mailto:results@sssihl.edu.in' +
      '?subject=' + encodeURIComponent(mailtoSubject) +
      '&body='    + encodeURIComponent(mailtoBody);

    var body =
      'Dear ' + hodName + ',\n\n' +
      'Kindly send your acknowledgement for the completion of QPSB proceedings for ' + department +
      (examPeriod ? ' (' + examPeriod + ')' : '') + ' by clicking the button in the HTML version of this email.\n\n' +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 12px;">Dear <strong>' + escHtml(hodName) + '</strong>,</p>' +
      '<p style="margin:0 0 20px;">Kindly send your acknowledgement for the completion of QPSB proceedings for <strong>' + escHtml(department) + '</strong>' +
      (examPeriod ? ' for the <strong>' + escHtml(examPeriod) + '</strong> examinations' : '') + ' by clicking the button below.</p>' +
      '<p style="margin:0 0 8px; text-align:center;">' +
        '<a href="' + mailtoUrl + '" style="display:inline-block; padding:11px 28px; background-color:#1565c0; color:#ffffff; text-decoration:none; border-radius:5px; font-family:Arial,sans-serif; font-size:14px; font-weight:bold;">Send Acknowledgement</a>' +
      '</p>' +
      '<p style="margin:8px 0 0; font-size:11px; color:#888; text-align:center;">Clicking this will open your email client with all details pre-filled.</p>' +
      '<p style="margin:24px 0 0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      '#1565c0'
    );

    GmailApp.sendEmail(testEmail, '[TEST] ' + subject, body, { htmlBody: htmlBody, name: SENDER_NAME });
    Logger.log('testCloseBoardEmail: sent to ' + testEmail);

  } catch(e) {
    Logger.log('testCloseBoardEmail ERROR: ' + e.message + '\n' + e.stack);
  }
}

function runDebugHoDFaculty() {
  var hodEmail = 'hoddhss@sssihl.edu.in'; // replace with actual HoD email
  var result = getTab1HoDData(
    getHoDMapping()[hodEmail].departments,
    hodEmail
  );



  result.combinations.forEach(function(c) {
    Logger.log('=== ' + c.department + ' ===');
    Logger.log('Faculty count: ' + (c.faculty ? c.faculty.length : 0));
    if (c.faculty) {
      c.faculty.forEach(function(f) {
        Logger.log('  ' + f.name + ' | ' + f.email + ' | ' + (f.campus || '—'));
      });
    }
  });
}


function getAddableBoardMembers(department, degree) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Access denied.' };

    var rows = getQPSBBoardRows(department, degree);
    var existingEmails = {};
    rows.forEach(function(r) {
      if (r[BC.FACULTY_EMAIL])
        existingEmails[r[BC.FACULTY_EMAIL].toString().trim().toLowerCase()] = true;
    });

    var addable = getTeachersByDepartment(department).filter(function(f) {
      return !existingEmails[f.email.trim().toLowerCase()];
    });

    return { success: true, faculty: addable };
  } catch(e) {
    Logger.log('getAddableBoardMembers error: ' + e.message);
    return { success: false, message: e.message };
  }
}


function adminAddBoardMember(department, degree, email) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Only admins can add board members.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length)
      return { success: false, message: 'No board found for ' + department };

    var currentStatus = rows[0][BC.STATUS] ? rows[0][BC.STATUS].toString() : '';
    if (currentStatus !== STATUS.APPROVED && currentStatus !== STATUS.LOCKED)
      return { success: false, message: 'Can only add to Approved or Locked boards. Current: ' + currentStatus };

    var emailLow = email.trim().toLowerCase();
    var alreadyMember = rows.some(function(r) {
      return r[BC.FACULTY_EMAIL] &&
             r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() === emailLow;
    });
    if (alreadyMember)
      return { success: false, message: 'This faculty member is already on the board.' };

    var allFaculty = getTeachersByDepartment(department);
    var faculty = null;
    allFaculty.forEach(function(f) {
      if (f.email.trim().toLowerCase() === emailLow) faculty = f;
    });
    if (!faculty)
      return { success: false, message: 'Faculty not found in department: ' + email };

    // Copy all shared column values from the first existing row
    var ref = rows[0];
    var row = new Array(17).fill('');
    row[BC.DEPARTMENT]          = department;
    row[BC.DEGREE]              = degree;
    row[BC.FOLDER_NAME]         = ref[BC.FOLDER_NAME]         || '';
    row[BC.FOLDER_ID]           = ref[BC.FOLDER_ID]           || '';
    row[BC.FOLDER_URL]          = ref[BC.FOLDER_URL]          || '';
    row[BC.DATE_CREATED]        = ref[BC.DATE_CREATED]        || '';
    row[BC.FACULTY_NAME]        = faculty.name;
    row[BC.FACULTY_EMAIL]       = faculty.email;
    row[BC.SELECTED_BY]         = ref[BC.SELECTED_BY]         || '';
    row[BC.SUBMISSION_TIME]     = ref[BC.SUBMISSION_TIME]     || '';
    row[BC.STATUS]              = currentStatus;
    row[BC.ACTION_BY]           = ref[BC.ACTION_BY]           || '';
    row[BC.ACTION_TIME]         = ref[BC.ACTION_TIME]         || '';
    row[BC.REJECTION_REASON]    = '';
    row[BC.AVAILABLE_DATES]     = ref[BC.AVAILABLE_DATES]     || '';
    row[BC.SELECTED_DATE]       = ref[BC.SELECTED_DATE]       || '';
    row[BC.DATE_CONFIRMED_TIME] = ref[BC.DATE_CONFIRMED_TIME] || '';

    getOrCreateQPSBFolderSheet().appendRow(row);
    Logger.log('adminAddBoardMember: added ' + faculty.name + ' to ' + department);

    // Update File 11 — append new member row to Scrutiny Report
    try {
      var folderId = ref[BC.FOLDER_ID] ? ref[BC.FOLDER_ID].toString().trim() : '';
      if (folderId) {
        appendMemberToScrutinyReport(DriveApp.getFolderById(folderId), faculty.name);
      } else {
        Logger.log('adminAddBoardMember: skipping File 11 — no folder ID for ' + department);
      }
    } catch(e) {
      Logger.log('adminAddBoardMember: File 11 update failed — ' + e.message);
    }

    return { success: true, message: faculty.name + ' added to the board.' };
  } catch(e) {
    Logger.log('adminAddBoardMember error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function appendMemberToScrutinyReport(deptFolder, memberName) {
  try {
    // Find File 11
    var fileIter = deptFolder.getFiles();
    var docFile  = null;
    while (fileIter.hasNext()) {
      var f = fileIter.next();
      var n = f.getName().toLowerCase();
      if (n.indexOf('scrutiny report') !== -1 || n.indexOf('124') !== -1) {
        docFile = f;
        break;
      }
    }

    if (!docFile) {
      Logger.log('appendMemberToScrutinyReport: File 11 not found in ' + deptFolder.getName());
      return;
    }

    var doc    = DocumentApp.openById(docFile.getId());
    var body   = doc.getBody();
    var tables = body.getTables();

    for (var t = 0; t < tables.length; t++) {
      var table            = tables[t];
      var lastMemberRowIdx = -1;
      var lastSNo          = 1;

      // Scan for the last row whose role cell (col 1) says "Member"
      for (var r = 0; r < table.getNumRows(); r++) {
        var row = table.getRow(r);
        if (row.getNumCells() < 3) continue;
        var roleText = row.getCell(1).getText().trim().toLowerCase();
        if (roleText === 'member') {
          lastMemberRowIdx = r;
          var parsed = parseInt(row.getCell(0).getText().trim());
          if (!isNaN(parsed)) lastSNo = parsed;
        }
      }

      if (lastMemberRowIdx === -1) continue; // not the board table — try next

      // Insert new row immediately after the last member row
      var newRow = table.insertTableRow(lastMemberRowIdx + 1);
      newRow.appendTableCell((lastSNo + 1).toString()); // S.No.
      newRow.appendTableCell('Member');                  // Role
      newRow.appendTableCell(memberName);                // Name

      doc.saveAndClose();
      Logger.log('appendMemberToScrutinyReport: added "' + memberName + '" at S.No.' + (lastSNo + 1));
      return;
    }

    // If we get here, no member table was found
    Logger.log('appendMemberToScrutinyReport: no member table found in File 11 for ' + deptFolder.getName());
    doc.saveAndClose();
  } catch(e) {
    Logger.log('appendMemberToScrutinyReport error: ' + e.message);
  }
}

function debugBlueprintSingleFile() {
  var fileId = '1Ftp9uZaDgfTw0T9RilwYJv3mgna8sUT0OuTsoZc6ga0'; // BEDN-201 from your earlier log
  var ss     = SpreadsheetApp.openById(fileId);

  // List ALL sheets
  ss.getSheets().forEach(function(s) {
    Logger.log('SHEET: "' + s.getName() + '"');
  });

  // List ALL named ranges
  var named = ss.getNamedRanges();
  Logger.log('Total named ranges: ' + named.length);
  named.forEach(function(nr) {
    Logger.log('  Name: "' + nr.getName() + '" | Value: "' + nr.getRange().getValue() + '"');
  });

  // Try all lookup methods
  Logger.log('getRangeByName("qpsbCompletion"): '          + (ss.getRangeByName('qpsbCompletion')           ? ss.getRangeByName('qpsbCompletion').getValue()           : 'NULL'));
  Logger.log('getRangeByName("Blueprint!qpsbCompletion"): ' + (ss.getRangeByName('Blueprint!qpsbCompletion') ? ss.getRangeByName('Blueprint!qpsbCompletion').getValue() : 'NULL'));
}

function debugCheckSpecificFile() {
  var folder = DriveApp.getFolderById('1_gdVjWMsZAwS2PK-2gEh6VldMt97v6Fx');
  var files  = folder.getFiles();
  var count  = 0;
  while (files.hasNext()) {
    var f = files.next();
    if (f.getName().trim() === 'BEDN-201') {
      count++;
      Logger.log('BEDN-201 #' + count + ' | ID: ' + f.getId() + ' | Created: ' + f.getDateCreated());
    }
  }
  Logger.log('Total BEDN-201 files found: ' + count);
}

function adminReopenAndSetDates(department, degree, datesArray) {
  try {
    var access = getUserAccess();
    if (!access.success || access.userType !== 'admin')
      return { success: false, message: 'Only admins can re-open dates.' };

    if (!datesArray || !datesArray.length)
      return { success: false, message: 'Please provide at least one date.' };

    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length)
      return { success: false, message: 'No board found for ' + department };

    if (rows[0][BC.STATUS] !== STATUS.LOCKED)
      return { success: false, message: 'Can only re-open dates for Locked boards. Current: ' + rows[0][BC.STATUS] };

    var cleanDates = datesArray.map(function(d) { return d.trim(); }).filter(Boolean);

    updateQPSBBoardRows(department, degree, {
      [BC.STATUS]:              STATUS.APPROVED,
      [BC.SELECTED_DATE]:       '',
      [BC.DATE_CONFIRMED_TIME]: '',
      [BC.AVAILABLE_DATES]:     cleanDates.join(';')
    });

    // Notify HoD using the existing email function
    var hodEmail = rows[0][BC.SELECTED_BY] ? rows[0][BC.SELECTED_BY].toString() : '';
    if (hodEmail) {
      sendDatesAvailableEmailToHoD(hodEmail, department, degree, cleanDates);
    } else {
      Logger.log('adminReopenAndSetDates: no HoD email found — skipping notification for ' + department);
    }

    Logger.log('adminReopenAndSetDates: ' + department + ' re-opened with ' + cleanDates.length + ' new date(s)');
    return { success: true, message: 'Dates updated and HoD notified.' };
  } catch(e) {
    Logger.log('adminReopenAndSetDates error: ' + e.message);
    return { success: false, message: e.message };
  }
}

function isDevMode() {
  return !!PropertiesService.getScriptProperties().getProperty('DEV_HOD_EMAIL');
}

function setSimulatedHoD() {
  // ── Change this to whichever HoD you want to simulate ────────
  var HOD_EMAIL = 'hodbiosciences@sssihl.edu.in';
  // ─────────────────────────────────────────────────────────────

  var hodEmail = HOD_EMAIL.trim().toLowerCase();
  var hodMapping = getHoDMapping();

  if (!hodMapping[hodEmail]) {
    Logger.log('ABORT — "' + hodEmail + '" not found in HoD_Mapping sheet.');
    Logger.log('Known HoD emails: ' + Object.keys(hodMapping).join(', '));
    return;
  }

  PropertiesService.getScriptProperties().setProperty('DEV_HOD_EMAIL', hodEmail);

  Logger.log('Simulated HoD set to: ' + hodEmail);
  Logger.log('Name       : ' + hodMapping[hodEmail].name);
  Logger.log('Departments: ' + hodMapping[hodEmail].departments.join(', '));
  Logger.log('');
  Logger.log('Any admin who opens the portal will now see this HoD\'s view.');
  Logger.log('Run devModeOff() to restore normal admin access.');
}

function devModeOff() {
  PropertiesService.getScriptProperties().deleteProperty('DEV_HOD_EMAIL');
  Logger.log('Dev mode OFF — normal access restored');
}


function debugPostQPSBFiles() {
  var department = 'DUG-QPSB-BBA'; // ← change to affected department
  var degree     = 'UG';            // ← change accordingly
  var subName    = 'Word Track';   // ← change to whichever subfolder shows false

  var folderId   = getQPSBBoardRows(department, degree)[0][BC.FOLDER_ID].toString().trim();
  var qpsbFolder = DriveApp.getFolderById(folderId);
  var finalFolder = findSubfolder(qpsbFolder, 'Final Submission - Folder for online QPSB');
  var subfolder   = findSubfolder(finalFolder, subName);

  Logger.log('=== Files in "' + subName + '" ===');
  var files = subfolder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    Logger.log('File: "' + f.getName() + '"');
  }

  Logger.log('=== Course codes being searched ===');
  var data = getSpreadsheetData();
  data.forEach(function(row) {
    var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
    var code = row[CONFIG.COLUMNS.COURSE_CODE];
    if (!qpsb || !code) return;
    if (qpsb.toString().trim() !== department) return;
    Logger.log('Code: "' + code.toString().trim() + '"');
  });
}

function testAppointmentEmailOutput() {
  var department   = 'DPG-QPSB-MATH';
  var degree       = 'PG';
  var selectedDate = '2026-03-26 | 10:30 AM';

  try {
    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length) { Logger.log('ABORT — no board rows found for ' + department); return; }

    var examPeriod    = getAppConfig('EXAM_PERIOD') || '';
    var hodNameRaw    = getHoDNameForDepartment(department) || 'HoD';
    var hodName       = hodNameRaw.split(',')[0].trim();
    var hodEmail      = getHoDEmailForDepartment(department) || '';
    var hodEmailLower = hodEmail.toLowerCase();

    function normalizeForCompare(name) {
      return name
        .replace(/^(Dr\.|Dr|Prof\.|Prof|Mr\.|Mr|Mrs\.|Mrs|Ms\.|Ms|Smt\.|Smt)\s+/i, '')
        .replace(/\s+/g, '')
        .toLowerCase();
    }

    var hodNameNormalized = normalizeForCompare(hodName);

    var data       = getSpreadsheetData();
    var programmes = getProgrammesForHoD(department, data);

    // ── Course count ──────────────────────────────────────────────
    var courseCount = 0, seen = {};
    data.forEach(function(row) {
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      var code = row[CONFIG.COLUMNS.COURSE_CODE];
      var type = row[CONFIG.COLUMNS.COURSE_TYPE];
      var ese  = parseFloat(row[CONFIG.COLUMNS.ESE_MAX]);
      if (!qpsb || !code) return;
      if (qpsb.toString().trim() !== department) return;
      if (!type || type.toString().trim().toLowerCase() !== 'theory') return;
      if (isNaN(ese) || ese <= 0) return;
      var codeStr = code.toString().trim();
      if (!seen[codeStr]) { seen[codeStr] = true; courseCount++; }
    });

    // ── Member rows (same logic as sendAppointmentEmailToBoard) ───
    var memberRows = rows.filter(function(r) {
      var memberEmail = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
      var memberName  = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim() : '';
      var emailMatch  = memberEmail && memberEmail === hodEmailLower;
      var nameMatch   = normalizeForCompare(memberName) === hodNameNormalized;
      return !emailMatch && !nameMatch;
    }).map(function(r) {
      return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
    }).filter(Boolean);

    var allEmails = rows.map(function(r) {
      return r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim() : '';
    }).filter(Boolean);

    var datePairs   = selectedDate.split(';').map(function(s) { return s.trim(); }).filter(Boolean);
    var timeDisplay = datePairs[0] ? (datePairs[0].split(' | ')[1] || '') : '';
    var dayNames    = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    var dateDisplay = datePairs.map(function(pair) {
      var datePart = pair.split(' | ')[0].trim();
      var dispDate = formatDateDMY(datePart);
      var dayName  = '';
      try { var d = new Date(datePart); if (!isNaN(d)) dayName = dayNames[d.getDay()]; } catch(e) {}
      return dispDate + (dayName ? ' (' + dayName + ')' : '');
    }).join(' | ');

    Logger.log('════════════════════════════════════════');
    Logger.log('APPOINTMENT EMAIL — PREVIEW (no email sent)');
    Logger.log('════════════════════════════════════════');
    Logger.log('TO            : ' + hodEmail);
    Logger.log('CC            : ' + allEmails.join(', '));
    Logger.log('SUBJECT       : Appointment to QPSB - ' + department + (examPeriod ? ' | ' + examPeriod : ''));
    Logger.log('────────────────────────────────────────');
    Logger.log('DEPARTMENT    : ' + department);
    Logger.log('CHAIRPERSON   : ' + hodName);
    Logger.log('HOD RAW       : ' + hodNameRaw + '  (before split)');
    Logger.log('HOD NORMALIZED: ' + hodNameNormalized);
    Logger.log('MEMBERS       : ' + (memberRows.length ? memberRows.join(', ') : '(none)'));
    Logger.log('────────────────────────────────────────');
    Logger.log('PROGRAMME     : ' + programmes.join(' / '));
    Logger.log('NO. OF QPs    : ' + courseCount);
    Logger.log('DATE          : ' + dateDisplay);
    Logger.log('TIME          : ' + timeDisplay);
    Logger.log('NO. OF DAYS   : ' + datePairs.length);
    Logger.log('════════════════════════════════════════');
    Logger.log('ALL BOARD ROWS (' + rows.length + '):');
    rows.forEach(function(r, i) {
      var email      = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
      var name       = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim() : '';
      var emailMatch = email === hodEmailLower;
      var nameMatch  = normalizeForCompare(name) === hodNameNormalized;
      var tag        = (emailMatch || nameMatch) ? '  ← HoD (excluded from members)' : '';
      Logger.log('  [' + i + '] ' + name + ' | ' + email + tag);
    });
    Logger.log('════════════════════════════════════════');

  } catch(e) {
    Logger.log('testAppointmentEmailOutput FATAL: ' + e.message + '\n' + e.stack);
  }
}


function manualRecovery() {
  var DEPARTMENT          = 'Pre-PhD-ELL';     // ← exact dept string from sheet
  var DEGREE              = '';                // ← exact degree
  var SELECTED_DATE_FROM_DEAN = '2026-04-10 | 10:30 AM'; // ← ask Dean what they picked

  var sheet = getOrCreateQPSBFolderSheet();
  var data  = sheet.getDataRange().getValues();
  var now   = new Date();
  var rowsUpdated = 0;

  for (var i = 1; i < data.length; i++) {
    var rowDept   = data[i][BC.DEPARTMENT] ? data[i][BC.DEPARTMENT].toString().trim() : '';
    var rowDegree = data[i][BC.DEGREE]     ? data[i][BC.DEGREE].toString().trim()     : '';
    var degreeMatch = (rowDegree === DEGREE) ||
                      (DEGREE === 'Pre-PhD' && (!rowDegree || rowDegree === ''));

    if (rowDept !== DEPARTMENT.trim() || !degreeMatch) continue;

    // Fix AVAILABLE_DATES if stored as Date object
    var availRaw = data[i][BC.AVAILABLE_DATES];
    if (availRaw instanceof Date) {
      var availCell = sheet.getRange(i + 1, BC.AVAILABLE_DATES + 1);
      availCell.setNumberFormat('@STRING@');
      availCell.setValue(Utilities.formatDate(availRaw, Session.getScriptTimeZone(), 'yyyy-MM-dd'));
      Logger.log('Row ' + (i+1) + ': AVAILABLE_DATES fixed from Date object');
    }

    // Write SELECTED_DATE as plain text
    var selCell = sheet.getRange(i + 1, BC.SELECTED_DATE + 1);
    selCell.setNumberFormat('@STRING@');
    selCell.setValue(SELECTED_DATE_FROM_DEAN);

    sheet.getRange(i + 1, BC.DATE_CONFIRMED_TIME + 1).setValue(now);
    sheet.getRange(i + 1, BC.STATUS + 1).setValue(STATUS.LOCKED);
    rowsUpdated++;
  }

  if (!rowsUpdated) {
    Logger.log('ABORT — no rows found. Check DEPARTMENT and DEGREE values.');
    return;
  }

  SpreadsheetApp.flush();
  Logger.log('Sheet updated — ' + rowsUpdated + ' row(s) set to LOCKED');

  var freshRows = getQPSBBoardRows(DEPARTMENT, DEGREE);
  var hodEmail  = freshRows.length && freshRows[0][BC.SELECTED_BY]
    ? freshRows[0][BC.SELECTED_BY].toString().trim() : '';

  if (hodEmail) {
    try { sendDateConfirmedEmailToAdmins(DEPARTMENT, hodEmail, SELECTED_DATE_FROM_DEAN); Logger.log('Admin email: SENT'); }
    catch(e) { Logger.log('Admin email FAILED: ' + e.message); }
  }

  try { sendAppointmentEmailToBoard(freshRows, DEPARTMENT, DEGREE, SELECTED_DATE_FROM_DEAN); Logger.log('Appointment email: SENT'); }
  catch(e) { Logger.log('Appointment email FAILED: ' + e.message + '\n' + e.stack); }

  Logger.log('manualRecovery: DONE for ' + DEPARTMENT);
}
function emergencySendAppointmentEmail() {
  // ── EDIT THESE, THEN SELECT THIS FUNCTION AND CLICK RUN ────────
  var department = 'Pre-PhD-FNS';
  var degree      = 'PhD';
  // ────────────────────────────────────────────────────────────

  try {
    var rows = getQPSBBoardRows(department, degree);
    if (!rows.length) {
      Logger.log('ABORT — no board rows found for ' + department + ' / ' + degree);
      return;
    }

    if (rows[0][BC.STATUS] !== STATUS.LOCKED) {
      Logger.log('ABORT — department must be Locked. Current status: ' + rows[0][BC.STATUS]);
      return;
    }

    var selectedDate = rows[0][BC.SELECTED_DATE];
    if (!selectedDate) {
      Logger.log('ABORT — no confirmed date found for ' + department);
      return;
    }

    Logger.log('emergencySendAppointmentEmail: START — dept=' + department + ' degree=' + degree + ' date=' + selectedDate);

    var examPeriod = getAppConfig('EXAM_PERIOD') || '';
    var hodNameRaw = getHoDNameForDepartment(department) || 'HoD';
    var hodName    = hodNameRaw.split(',')[0].trim();
    var data       = getSpreadsheetData();
    var programmes = getProgrammesForHoD(department, data);

    var courseCount = 0;
    var seenCodes = {};
    data.forEach(function(row) {
      var qpsb = row[CONFIG.COLUMNS.QPSB_DEPT];
      var code = row[CONFIG.COLUMNS.COURSE_CODE];
      var type = row[CONFIG.COLUMNS.COURSE_TYPE];
      var ese  = parseFloat(row[CONFIG.COLUMNS.ESE_MAX]);
      if (!qpsb || !code) return;
      if (qpsb.toString().trim() !== department) return;
      if (!type || type.toString().trim().toLowerCase() !== 'theory') return;
      if (isNaN(ese) || ese <= 0) return;
      var codeStr = code.toString().trim();
      if (!seenCodes[codeStr]) { seenCodes[codeStr] = true; courseCount++; }
    });

    var dayNames  = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    var datePairs = selectedDate.split(';').map(function(s) { return s.trim(); }).filter(Boolean);
    var dateCount = datePairs.length;

    var dateDisplay = datePairs.map(function(pair) {
      var parts    = pair.split(' | ');
      var datePart = parts[0] ? parts[0].trim() : '';
      var dispDate = formatDateDMY(datePart);
      var dayName  = '';
      try {
        var d = new Date(datePart);
        if (!isNaN(d)) dayName = dayNames[d.getDay()];
      } catch(ex) {}
      return dispDate + (dayName ? ' (' + dayName + ')' : '');
    }).join('<br>');

    var timeDisplay = (function() {
      var firstPair = datePairs[0] ? datePairs[0].split(' | ') : [];
      return firstPair[1] ? firstPair[1].trim() : '';
    })();

    var allEmails = rows.map(function(r) {
      return r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim() : '';
    }).filter(Boolean);

    if (!allEmails.length) {
      Logger.log('ABORT — no valid faculty emails found in rows.');
      return;
    }

    var hodEmail = getHoDEmailForDepartment(department) || allEmails[0];
    var toEmail  = hodEmail;
    var ccEmails = allEmails.join(',');
    var subject  = 'Appointment to QPSB - ' + department + (examPeriod ? ' | ' + examPeriod : '');

    var tableStyle  = 'border-collapse:collapse; width:100%; font-size:13px; margin-bottom:20px;';
    var tdStyle     = 'border:1px solid #ccc; padding:8px 12px; vertical-align:middle;';
    var tdBoldStyle = 'border:1px solid #ccc; padding:8px 12px; vertical-align:middle; font-weight:bold;';

    var hodEmailLower = hodEmail.toLowerCase();

    function normalizeForCompare(name) {
      return name
        .replace(/^(Dr\.|Dr|Prof\.|Prof|Mr\.|Mr|Mrs\.|Mrs|Ms\.|Ms|Smt\.|Smt)\s+/i, '')
        .replace(/\s+/g, '')
        .toLowerCase();
    }

    var hodNameNormalized = normalizeForCompare(hodName);

    var memberRows = rows.filter(function(r) {
      var memberEmail = r[BC.FACULTY_EMAIL] ? r[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
      var memberName  = r[BC.FACULTY_NAME]  ? r[BC.FACULTY_NAME].toString().trim() : '';
      var emailMatch  = memberEmail && memberEmail === hodEmailLower;
      var nameMatch   = normalizeForCompare(memberName) === hodNameNormalized;
      return !emailMatch && !nameMatch;
    }).map(function(r) {
      return r[BC.FACULTY_NAME] ? r[BC.FACULTY_NAME].toString() : '';
    }).filter(Boolean);

    var totalBoardRows = 1 + memberRows.length;

    var table1 = '<table style="' + tableStyle + '">';
    table1 += '<tr>';
    table1 += '<td rowspan="' + totalBoardRows + '" style="' + tdBoldStyle + ' text-align:center;">' + escHtml(department) + '</td>';
    table1 += '<td style="' + tdStyle + '">Chairperson</td>';
    table1 += '<td style="' + tdStyle + '">' + escHtml(hodName) + '</td>';
    table1 += '</tr>';
    memberRows.forEach(function(name) {
      table1 += '<tr>';
      table1 += '<td style="' + tdStyle + '">Member</td>';
      table1 += '<td style="' + tdStyle + '">' + escHtml(name) + '</td>';
      table1 += '</tr>';
    });
    table1 += '</table>';

    var table2 = '<table style="' + tableStyle + '">';
    table2 += '<tr>';
    table2 += '<td style="' + tdBoldStyle + '">Programme</td>';
    table2 += '<td style="' + tdStyle + '">' + escHtml(programmes.join(' / ')) + '</td>';
    table2 += '<td style="' + tdBoldStyle + '">No. of QPs</td>';
    table2 += '<td style="' + tdStyle + '">' + courseCount + '</td>';
    table2 += '</tr>';
    table2 += '<tr>';
    table2 += '<td style="' + tdBoldStyle + '">Date &amp; Day</td>';
    table2 += '<td style="' + tdStyle + '">' + dateDisplay + '</td>';
    table2 += '<td style="' + tdBoldStyle + '">Time</td>';
    table2 += '<td style="' + tdStyle + '">' + escHtml(timeDisplay) + '</td>';
    table2 += '</tr>';
    table2 += '<tr>';
    table2 += '<td style="' + tdBoldStyle + '">Venue</td>';
    table2 += '<td style="' + tdStyle + '"><strong>Quarantined Room in Respective Campus</strong></td>';
    table2 += '<td style="' + tdBoldStyle + '">No. of days</td>';
    table2 += '<td style="' + tdStyle + '">' + dateCount + '</td>';
    table2 += '</tr>';
    table2 += '</table>';

    var body =
      'Dear Madam / Sir,\n\n' +
      'I am directed to inform you that the following ' + degree + ' Question Paper Scrutiny Board is constituted ' +
      'for the Supplementary Examinations' + (examPeriod ? ' (' + examPeriod + ')' : '') + '.\n\n' +
      'Department: ' + department + '\n' +
      'Chairperson: ' + hodName + '\n' +
      'Members: ' + memberRows.join(', ') + '\n\n' +
      'Subject: ' + programmes.join(' / ') + '\n' +
      'No. of QPs: ' + courseCount + '\n' +
      'Date & Time: ' + selectedDate + '\n' +
      'Venue: Quarantined Room in Respective Campus\n\n' +
      'I request you kindly to attend the meeting and scrutinise the question paper(s) (Online Mode).\n\n' +
      'Regards,\n' + SENDER_NAME;

    var htmlBody = emailHtmlWrapper(
      '<p style="margin:0 0 16px;">Dear Madam / Sir,</p>' +
      '<p style="margin:0 0 20px;">I am directed to inform you that the following <strong>' + escHtml(degree) +
        ' \'Question Paper Scrutiny Board\'</strong> is constituted for the Supplementary Examinations to be held' +
        (examPeriod ? ' in <strong>' + escHtml(examPeriod) + '</strong>' : '') + '. ' +
        'The details relating to the Scrutiny Board Meeting are as follows:</p>' +
      table1 +
      table2 +
      '<p style="margin:20px 0;">I request you kindly to attend the meeting and scrutinise the question paper(s) <strong>(Online Mode)</strong>.</p>' +
      '<p style="margin:0;">Regards,<br><strong>' + SENDER_NAME + '</strong></p>',
      null,
      true
    );

    // Director CC resolved inline — does not depend on getDirectorEmailsForDepartment
    var campusMap  = getTeacherCampusMap();
    var campusSeen = {};
    rows.forEach(function(row) {
      var name   = row[BC.FACULTY_NAME]  ? row[BC.FACULTY_NAME].toString().trim()  : '';
      var email  = row[BC.FACULTY_EMAIL] ? row[BC.FACULTY_EMAIL].toString().trim().toLowerCase() : '';
      var campus = (campusMap.byEmail[email]) || (campusMap.byName[name.toLowerCase()]) || '';
      if (campus) campusSeen[campus] = true;
    });
    var dirEmails = Object.keys(campusSeen).map(function(campus) {
      return getAppConfig('DIRECTOR_' + campus) || '';
    }).filter(Boolean);
    var seenDir = {};
    dirEmails = dirEmails.filter(function(e) {
      if (seenDir[e]) return false;
      seenDir[e] = true;
      return true;
    });
    var dirEmail = dirEmails.join(',');
    Logger.log('emergencySendAppointmentEmail: resolved director CC = ' + (dirEmail || '(none)'));

    var ccList  = getCCEmails(false);
    var allCC   = [ccEmails, ccList, dirEmail].filter(Boolean).join(',');
    var options = { htmlBody: htmlBody };
    if (allCC) options.cc = allCC;

    Logger.log('emergencySendAppointmentEmail: sending to=' + toEmail + ' cc=' + allCC);
    GmailApp.sendEmail(toEmail, subject, body, options);
    Logger.log('emergencySendAppointmentEmail: SUCCESS — sent for ' + department);

  } catch(e) {
    Logger.log('emergencySendAppointmentEmail FATAL: ' + e.message + '\n' + e.stack);
  }
}
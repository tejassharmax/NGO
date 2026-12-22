/**
 * googleOAuth.js
 * Backend OAuth2 client helper and per-NGO Google Sheets & Docs sync module.
 * Manages the OAuth2 authorization code flow, refresh tokens (persisted by
 * integrationStore.js, which survives a Render deploy), and automated creation &
 * updates of Google Spreadsheets and Google Documents.
 */

const { google } = require('googleapis');
const { Readable } = require('stream');

// Tenant-scoped database access. Reads and writes go to `ngos/{slug}` in
// Firestore, falling back to data/db.json when no service-account key is present.
const { oneAtATime, readTenantArrays, writeTenantChildren } = require('./dataSource');
const { DEFAULT_NGO, sanitizeNgoSlug: tenantSlug, spaceTypeFor } = require('./ngoStore');
const { isFirestoreEnabled, getDb } = require('./firebaseAdmin');
const { sanitizeInsurance } = require('./recordValidation');

// Where the refresh token and the created sheet/doc IDs live. Firestore-backed so
// the Google connection is not lost every time the host restarts.
const { loadIntegration, saveIntegration } = require('./integrationStore');

const {
  REGISTER_HEADERS,
  REPORT_TAB_TITLE,
  REPORT_HEADER_ROW,
  ALL_CHILDREN,
  buildDateRangeFormula,
  buildDateRangeCountFormula,
  BLOOD_DATA_TAB_TITLE,
  BLOOD_DATA_HEADERS,
  BLOOD_SECTION_TITLE,
  bloodDataRows,
  buildBloodCountFormula,
  todayKey,
  currentMonthKey,
  monthTabTitle,
  parseMonthTabTitle,
  buildMonthlyRegister
} = require('./monthlyRegister');

const {
  BLOOD_HEADERS,
  ALL_CHILDREN_HEADERS,
  ALL_CHILDREN_TAB_TITLE,
  CHILD_TAB_HEADER_ROW,
  ALL_RESULTS_TAB_TITLE,
  ALL_RESULTS_HEADERS,
  buildAllResults,
  buildBloodTestRegister,
  OTHER_RESULTS_TITLE,
  OTHER_RESULTS_HEADERS,
  buildOtherResultsByPerson
} = require('./bloodTestRegister');

/**
 * The Google account whose Drive holds every sheet, document and folder created
 * for the main NGO (DEFAULT_NGO). Its Google connection only accepts this account.
 */
const DRIVE_OWNER_EMAIL = (process.env.GOOGLE_DRIVE_OWNER_EMAIL || 'ayushahome@gmail.com').trim().toLowerCase();

/**
 * The account that must own an NGO's Google files, or null when any of that NGO's
 * own admins may connect (every NGO other than the main one).
 * @param {string} ngoSlug
 */
function driveOwnerFor(ngoSlug) {
  return sanitizeNgoSlug(ngoSlug) === sanitizeNgoSlug(DEFAULT_NGO) ? DRIVE_OWNER_EMAIL : null;
}

/** Accounts given editor access to everything in the owner's Drive (the developer / secondary admins). */
const DRIVE_EDITOR_EMAILS = (process.env.GOOGLE_DRIVE_EDITOR_EMAILS || 'tejassachin2010@gmail.com')
  .split(',').map(e => e.trim().toLowerCase()).filter(e => e && e !== DRIVE_OWNER_EMAIL);

/**
 * The developer editors are added to the default home's files only. Other
 * spaces, such as a family's personal records, are shared with their own
 * members and nobody else.
 * @param {string} ngoSlug
 * @returns {string[]}
 */
function driveEditorsFor(ngoSlug) {
  return sanitizeNgoSlug(ngoSlug) === sanitizeNgoSlug(DEFAULT_NGO) ? DRIVE_EDITOR_EMAILS : [];
}

/**
 * Sanitize NGO slug for filename safety
 */
function sanitizeNgoSlug(ngoSlug) {
  return (ngoSlug || 'ayusha-nilayam').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
}

/**
 * Load stored integration data for an NGO.
 *
 * Async because the store is Firestore in a deployed environment. Every caller is
 * already inside an async function.
 *
 * @param {string} ngoSlug
 * @returns {Promise<object>}
 */
async function getNgoIntegration(ngoSlug) {
  return loadIntegration(ngoSlug);
}

/**
 * Save integration data for an NGO.
 * @param {string} ngoSlug
 * @param {object} data
 * @returns {Promise<boolean>}
 */
async function saveNgoIntegration(ngoSlug, data) {
  return saveIntegration(ngoSlug, data);
}

/**
 * Build OAuth2 client instance using environment variables
 */
function buildOAuthClient(req = null) {
  // Environment is loaded once at startup by server.js.
  const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();

  const configured = (process.env.GOOGLE_OAUTH_REDIRECT_URI || '').trim();
  const isLocalUrl = (value) => /localhost|127\.0\.0\.1/.test(value);
  let redirectUri = '';

  // An explicitly configured public URL always wins: Google rejects any redirect
  // that is not listed verbatim, so guessing it from proxy headers is fragile.
  if (configured && !isLocalUrl(configured)) {
    redirectUri = configured;
  } else if (req) {
    // Otherwise derive it from the live request. A public host is assumed to be
    // served over HTTPS; behind some proxies req.protocol reports "http" even
    // though the browser used HTTPS, which produced a mismatching redirect URI.
    // "www." is dropped: only the bare domain is registered with Google.
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().replace(/^www\./i, '');
    if (host && !isLocalUrl(host)) {
      const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      redirectUri = `${forwardedProto || 'https'}://${host}/auth/google/callback`;
    }
  }

  // Local development
  if (!redirectUri) {
    redirectUri = configured || 'http://localhost:3000/auth/google/callback';
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

/**
 * Generate OAuth consent URL for an NGO
 */
/**
 * Generate OAuth consent URL for an NGO.
 * @param {string} ngoSlug
 * @param {object|null} req incoming request, used to detect the live host
 * @param {string|null} state opaque CSRF state; defaults to the slug for
 *        backwards compatibility, but callers should pass a signed nonce.
 */
function getAuthUrl(ngoSlug, req = null, state = null) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  const oauthClient = buildOAuthClient(req);

  return oauthClient.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    // drive.file only: every workbook, folder and upload is created by the app,
    // and drive.file covers the Sheets API on those files. The full
    // `spreadsheets` scope is "sensitive" and made Google show its
    // "Google hasn't verified this app" screen. Checked on 10 Nov 2026: all of
    // Ayusha Nilayam's and Pandya Family's workbooks open with drive.file alone.
    scope: [
      'openid',
      'email',
      'https://www.googleapis.com/auth/drive.file'
    ],
    state: state || safeSlug,
    // Open Google's account chooser on the account that must own the files.
    ...(driveOwnerFor(safeSlug) ? { login_hint: driveOwnerFor(safeSlug) } : {})
  });
}

/**
 * Get authenticated OAuth2Client for an NGO using its stored refresh token.
 * Returns null if the NGO has not connected.
 *
 * Async since the refresh token now comes from Firestore rather than a local file.
 * @param {string} ngoSlug
 * @returns {Promise<import('google-auth-library').OAuth2Client|null>}
 */
async function getClientForNgo(ngoSlug) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  const integration = await getNgoIntegration(safeSlug);
  if (!integration || !integration.refresh_token) {
    return null;
  }

  const client = buildOAuthClient();
  client.setCredentials({
    refresh_token: integration.refresh_token
  });

  return client;
}

/**
 * Sync children records to the NGO's own Google Sheet.
 * Automatically creates the sheet if it doesn't exist yet.
 */
function sanitizeSheetTitle(name) {
  return String(name || 'Child')
    .toUpperCase()
    .trim()
    .replace(/[\\/*?:[\]]/g, '')
    .slice(0, 30) || 'CHILD';
}

function cleanCell(val) {
  if (val === null || val === undefined || val === '' || val === '—') return '';
  const str = String(val).trim();
  if (str.startsWith('=HYPERLINK(')) {
    return str;
  }
  if (str.startsWith('+') || str.startsWith('=')) {
    return "'" + str;
  }
  return str;
}

/**
 * Free text typed by staff (notes, prescriptions) must never run as a formula.
 * Unlike cleanCell this has no HYPERLINK exception, since nothing here is an
 * app-generated link.
 */
function plainTextCell(val) {
  const str = val === null || val === undefined ? '' : String(val).trim();
  return /^[=+\-@]/.test(str) ? "'" + str : str;
}

/**
 * Text pulled back from a spreadsheet anyone with the link can edit. Angle
 * brackets are removed so a cell like `<img onerror=...>` can never become markup
 * when the app renders the imported child record.
 */
function stripMarkup(val) {
  return String(val === null || val === undefined ? '' : val).replace(/[<>]/g, '').trim();
}

function formatCellLink(text, url) {
  if (!text) return '';
  // Only web links become HYPERLINK formulas; javascript:, data: and the rest stay plain text.
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) {
    return cleanCell(text);
  }
  const safeUrl = String(url).replace(/"/g, '%22');
  const safeText = String(text).replace(/"/g, '""');
  return `=HYPERLINK("${safeUrl}", "${safeText}")`;
}

function buildChildSheetData(c, growthList, medicinesList, healthRecList, ngoName, uploadedDocsList = [], clinicHeader = 'DR.BLESSY — GOOD SHEPHERD CLINIC') {
  const childName = (c.name || 'CHILD').toUpperCase();

  const padRow = (r, len = 14) => {
    const copy = Array.isArray(r) ? [...r] : [];
    while (copy.length < len) copy.push('');
    return copy;
  };

  // Row 1: Child Name (Col A), Clinic Header (Col D)
  const row1 = [childName, '', '', clinicHeader];
  const row2 = [];

  // Row 3: Routine Clinical Checkup Table Headers
  const checkupHeader = ['DATE', 'TEMP(F)', 'B/P', 'WEIGHT', 'P/R', 'SPO2', 'COMPLAINT', 'PRESCRIPTION', 'EYE CHECK UP'];

  const checkupRows = [];

  // Real growth / checkup measurements sorted chronologically descending (newest first)
  const sortedGrowth = [...(growthList || [])].sort((a, b) => (new Date(b.date || b.timestamp || 0).getTime()) - (new Date(a.date || a.timestamp || 0).getTime()));

  sortedGrowth.forEach(g => {
    if (g.date || g.weight || g.temperature || g.bp) {
      const matchingDoc = (uploadedDocsList || []).find(d =>
        (d.childId === c.id || (d.childName && d.childName.toLowerCase() === (c.name || '').toLowerCase()) || (d.child && d.child.toLowerCase() === (c.name || '').toLowerCase())) &&
        ((d.date && g.date && d.date.slice(0, 10) === g.date.slice(0, 10)) || d.docType === 'Prescription')
      );
      const docLink = g.fileUrl || g.docUrl || matchingDoc?.fileUrl || matchingDoc?.driveUrl || matchingDoc?.webViewLink || matchingDoc?.image || matchingDoc?.fileData;

      checkupRows.push([
        formatCellLink(g.date, docLink),
        cleanCell(g.temperature || g.temp),
        cleanCell(g.bp || g.bloodPressure),
        cleanCell(g.weight),
        cleanCell(g.pulse || g.pulseRate),
        cleanCell(g.spo2),
        cleanCell(g.complaint || g.symptoms),
        cleanCell(g.prescription || g.medication),
        cleanCell(g.eyeCheckup || g.eyeRemarks)
      ]);
    }
  });

  // Keep 12 empty template rows if fewer checkups exist, so user can type directly into the sheet
  while (checkupRows.length < 12) {
    checkupRows.push(['', '', '', '', '', '', '', '', '']);
  }

  // Row 16: empty spacer
  const spacerRow1 = [];

  // Row 17: Blood Test Report Section Title
  const bloodReportTitleRow = ['BLOOD TEST REPORT'];

  // Row 18: empty spacer
  const spacerRow2 = [];

  // Row 19: Blood Test Report Column Headers
  const bloodReportHeaderRow = [
    'DATE', 'HAEMOGLOBIN', 'WBC', 'PLATELETS', 'RBC', 'PCV',
    'NEUTROPHIL', 'LYMPHOCYTES', 'EOSINOPHILS', 'MONOCYTES', 'BASOPHILS',
    'RBC MORPHOLOGY', 'WBC MORPHOLOGY', 'PLATELETS ADEQUACY'
  ];

  const bloodRows = [];
  const sortedHealth = [...(healthRecList || [])].sort((a, b) => (new Date(b.date || b.timestamp || 0).getTime()) - (new Date(a.date || a.timestamp || 0).getTime()));

  sortedHealth.forEach(hr => {
    if (hr.date || hr.hemoglobin || hr.wbc || hr.platelets) {
      const matchingDoc = (uploadedDocsList || []).find(d =>
        (d.childId === c.id || (d.childName && d.childName.toLowerCase() === (c.name || '').toLowerCase()) || (d.child && d.child.toLowerCase() === (c.name || '').toLowerCase())) &&
        ((d.date && hr.date && d.date.slice(0, 10) === hr.date.slice(0, 10)) || d.healthRecordId === hr.id || d.docType === 'Bi-Annual CBC' || d.docType === 'Medical Report')
      );
      const docLink = hr.fileUrl || hr.docUrl || matchingDoc?.fileUrl || matchingDoc?.driveUrl || matchingDoc?.webViewLink || matchingDoc?.image || matchingDoc?.fileData;

      bloodRows.push([
        formatCellLink(hr.date, docLink),
        cleanCell(hr.hemoglobin || hr.hb),
        cleanCell(hr.wbc),
        cleanCell(hr.platelets),
        cleanCell(hr.rbc),
        cleanCell(hr.pcv),
        cleanCell(hr.neutrophil),
        cleanCell(hr.lymphocytes),
        cleanCell(hr.eosinophils),
        cleanCell(hr.monocytes),
        cleanCell(hr.basophils),
        cleanCell(hr.rbcMorphology),
        cleanCell(hr.wbcMorphology),
        cleanCell(hr.plateletsAdequacy)
      ]);
    }
  });

  // Keep 8 empty template rows if fewer blood tests exist
  while (bloodRows.length < 8) {
    bloodRows.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '']);
  }

  return [
    padRow(row1),
    padRow(row2),
    padRow(checkupHeader),
    ...checkupRows.map(r => padRow(r)),
    padRow(spacerRow1),
    padRow(bloodReportTitleRow),
    padRow(spacerRow2),
    padRow(bloodReportHeaderRow),
    ...bloodRows.map(r => padRow(r))
  ];
}

/**
 * Which column of the master directory holds each field, found by header name
 * (the first header containing any candidate wins). Columns added after the
 * existing ones never change these positions.
 * @param {string[]} headerRow
 * @returns {Record<string, number>} -1 for a field the sheet does not have
 */
function masterColumnIndexes(headerRow) {
  const headers = (headerRow || []).map(h => String(h || '').trim().toLowerCase());
  const getColIdx = (candidates) => headers.findIndex(h => candidates.some(c => h.includes(c)));
  return {
    idCol: getColIdx(['id', 'child id']),
    nameCol: getColIdx(['child name', 'name', 'student name']),
    dobCol: getColIdx(['date of birth', 'dob', 'birth date']),
    ageCol: getColIdx(['age']),
    genderCol: getColIdx(['gender', 'sex']),
    bloodCol: getColIdx(['blood group', 'blood']),
    idNumCol: getColIdx(['aadhaar', 'id number', 'aadhaar id', 'gov id']),
    guardianCol: getColIdx(['guardian', 'father', 'parent', 'mother']),
    phoneCol: getColIdx(['phone', 'contact phone', 'mobile', 'contact']),
    heightCol: getColIdx(['height']),
    weightCol: getColIdx(['weight']),
    medCondCol: getColIdx(['medical conditions', 'medical condition', 'condition', 'diagnosis']),
    allergiesCol: getColIdx(['allergies', 'allergy']),
    statusCol: getColIdx(['status']),
    regDateCol: getColIdx(['registration date', 'registered date', 'reg date', 'date']),
    medsCol: getColIdx(['current medications', 'medications', 'medicine']),
    dentalCol: getColIdx(['dental remarks', 'dental']),
    hygieneCol: getColIdx(['oral hygiene index', 'hygiene index', 'hygiene']),
    relationCol: getColIdx(['relation'])
  };
}

/**
 * Health insurance columns, appended after a directory's existing columns. They
 * are written from the app only; the pull does not read them back, so the
 * insurance entries kept in the app are never changed by edits in the sheet.
 */
const INSURANCE_HEADERS = [
  'Insurance ID', 'Insurer', 'Insurance Valid From', 'Insurance Valid To', 'Insurance Status', 'All Insurance Entries'
];

/** Today's date in India, YYYY-MM-DD, so "current" matches what staff see. */
function todayInIndia() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function insuranceStatusOn(entry, today) {
  if (entry.startDate && entry.startDate > today) return 'Upcoming';
  if (entry.expiryDate && entry.expiryDate < today) return 'Expired';
  return 'Active';
}

/** 0-based column index to its letter(s): 0 -> A, 25 -> Z, 26 -> AA. */
function columnLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/**
 * The six insurance cells for one row: the current policy (active first, then
 * upcoming, then the most recent expired one), a live status formula, and every
 * entry, one per line.
 * @param {object} person
 * @param {number} rowNumber 1-based sheet row of this person
 * @param {number} firstCol 0-based column of "Insurance ID"
 * @param {string} [today]
 */
function insuranceCells(person, rowNumber, firstCol, today = todayInIndia()) {
  const order = { Active: 0, Upcoming: 1, Expired: 2 };
  const entries = sanitizeInsurance(person && person.insurance)
    .map(entry => ({ entry, status: insuranceStatusOn(entry, today) }))
    .sort((a, b) => order[a.status] - order[b.status] || String(b.entry.startDate).localeCompare(String(a.entry.startDate)));
  if (!entries.length) return ['', '', '', '', '', ''];

  const current = entries[0].entry;
  // Status is worked out by Sheets each day, so it never goes stale between syncs.
  const [id, from, to] = [firstCol, firstCol + 2, firstCol + 3].map(c => `${columnLetter(c)}${rowNumber}`);
  const status = `=IF(${id}="","",IF(AND(${to}<>"",${to}<TODAY()),"Expired",IF(AND(${from}<>"",${from}>TODAY()),"Upcoming","Active")))`;
  const all = entries.map(({ entry }) => [
    entry.number,
    entry.insurer || 'Insurer not specified',
    entry.startDate || entry.expiryDate ? `${entry.startDate || '…'} to ${entry.expiryDate || '…'}` : 'dates not set'
  ].join(' · ')).join('\n');

  return [plainTextCell(current.number), plainTextCell(current.insurer), current.startDate, current.expiryDate, status, plainTextCell(all)];
}

/**
 * The master directory (Sheet1): one row per person.
 *
 * A family's columns use names the pull (pullChildrenFromGoogleSheets) reads the
 * same way: "Member ID" is the ID, "Name" the name, and so on. Columns a family
 * does not have (Aadhaar, guardian, dental) are left out, and the pull leaves
 * those fields empty. "Relation" is read back only from a family sheet.
 * @param {object[]} children
 * @param {boolean} family
 * @returns {string[][]}
 */
function masterDirectoryTable(children, family) {
  if (family) {
    const headers = [
      'Member ID', 'Name', 'Relation', 'Date of Birth', 'Age', 'Gender', 'Blood Group',
      'Phone', 'Height (cm)', 'Weight (kg)', 'Medical Conditions', 'Allergies',
      'Current Medications', 'Status', 'Added On'
    ];
    const rows = children.map(c => [
      cleanCell(c.id || ''),
      cleanCell(c.name || ''),
      cleanCell(c.relation || ''),
      cleanCell(c.dob || ''),
      cleanCell(c.age || ''),
      cleanCell(c.gender || ''),
      cleanCell(c.blood || ''),
      cleanCell(c.phone || ''),
      cleanCell(c.height ? `${c.height} cm` : ''),
      cleanCell(c.weight ? `${c.weight} kg` : ''),
      cleanCell(c.medicalConditions || ''),
      cleanCell(c.allergies || ''),
      cleanCell(c.medications || ''),
      cleanCell(c.status || 'Active'),
      cleanCell(c.registeredDate || todayInIndia())
    ]);
    const firstInsuranceCol = headers.length;
    return [
      [...headers, ...INSURANCE_HEADERS],
      ...rows.map((row, i) => [...row, ...insuranceCells(children[i], i + 2, firstInsuranceCol)])
    ];
  }

  const overviewHeaders = [
    'ID', 'Child Name', 'Date of Birth', 'Age', 'Gender', 'Blood Group',
    'Aadhaar ID', 'Guardian', 'Contact Phone', 'Height (cm)', 'Weight (kg)',
    'Medical Conditions', 'Allergies', 'Status', 'Registration Date',
    'Current Medications', 'Dental Remarks', 'Oral Hygiene Index'
  ];

  const overviewRows = children.map(c => [
    cleanCell(c.id || 'CH-0000'),
    cleanCell(c.name || ''),
    cleanCell(c.dob || ''),
    cleanCell(c.age || ''),
    cleanCell(c.gender || ''),
    cleanCell(c.blood || ''),
    cleanCell(c.idNumber || ''),
    cleanCell(c.father || c.guardian || ''),
    cleanCell(c.phone || ''),
    cleanCell(c.height ? `${c.height} cm` : ''),
    cleanCell(c.weight ? `${c.weight} kg` : ''),
    cleanCell(c.medicalConditions || ''),
    cleanCell(c.allergies || ''),
    cleanCell(c.status || 'Active'),
    cleanCell(c.registeredDate || todayInIndia()),
    cleanCell(c.medications || ''),
    cleanCell(c.dentalRemarks || ''),
    cleanCell(c.hygieneIndex || '')
  ]);

  const firstInsuranceCol = overviewHeaders.length;
  return [
    [...overviewHeaders, ...INSURANCE_HEADERS],
    ...overviewRows.map((row, i) => [...row, ...insuranceCells(children[i], i + 2, firstInsuranceCol)])
  ];
}

/** Write the master directory, then clear what is left of a longer or wider old one, so a failure never leaves it empty. */
async function writeMasterDirectory(sheets, spreadsheetId, table) {
  await sheets.spreadsheets.values.update({
    spreadsheetId, range: 'Sheet1!A1', valueInputOption: 'USER_ENTERED', requestBody: { values: table }
  });
  // The list is already saved; Google refuses to clear rows or columns the sheet no longer has.
  await sheets.spreadsheets.values.batchClear({
    spreadsheetId, requestBody: { ranges: [`Sheet1!A${table.length + 1}:Z5000`, `Sheet1!${columnLetter(table[0].length)}1:Z5000`] }
  }).catch(err => console.warn('[Google OAuth] Old cells not cleared:', err.message));
}

/** Active staff of one NGO, from authorized_users (cached for 5 minutes). */
const staffEmailCache = new Map();
async function ngoStaffEmails(ngoSlug) {
  const slug = sanitizeNgoSlug(ngoSlug);
  const cached = staffEmailCache.get(slug);
  if (cached && Date.now() < cached.expiresAt) return cached.emails;
  let emails = [];
  try {
    const db = isFirestoreEnabled() ? getDb() : null;
    if (db) {
      const snap = await db.collection('authorized_users').where('active', '==', true).get();
      emails = snap.docs.map(d => d.data())
        .filter(u => u.email && tenantSlug(u.ngo || DEFAULT_NGO) === slug)
        .map(u => String(u.email).trim().toLowerCase());
    }
  } catch (err) {
    console.warn('[Google OAuth] Staff lookup notice:', err.message);
  }
  staffEmailCache.set(slug, { emails, expiresAt: Date.now() + 5 * 60 * 1000 });
  return emails;
}

/** Files whose sharing has already been checked since this process started. */
const sharingChecked = new Set();

/**
 * Share a spreadsheet, document or folder with exactly the people who should open
 * it: the NGO's authorised staff and the developer editors, as editors, without
 * notification emails. Any "anyone with the link" access is removed, because these
 * files hold children's medical records. Runs once per file and recipient list
 * per process, so it costs nothing on later syncs.
 */
async function ensureSpreadsheetSharing(authClient, spreadsheetId, secondaryEmails = []) {
  if (!spreadsheetId || !authClient) return;
  const targets = [...new Set((Array.isArray(secondaryEmails) ? secondaryEmails : [secondaryEmails])
    .filter(e => typeof e === 'string' && e.includes('@'))
    .map(e => e.trim().toLowerCase()))];
  const checkKey = `${spreadsheetId}|${targets.sort().join(',')}`;
  if (sharingChecked.has(checkKey)) return;
  sharingChecked.add(checkKey);
  const drive = google.drive({ version: 'v3', auth: authClient });

  // 1. No open links: remove "anyone with the link" access left by older versions.
  try {
    const list = await drive.permissions.list({ fileId: spreadsheetId, fields: 'permissions(id,type)' });
    for (const p of (list.data.permissions || []).filter(p => p.type === 'anyone')) {
      await drive.permissions.delete({ fileId: spreadsheetId, permissionId: p.id });
    }
  } catch (err) {
    console.warn('[Google OAuth] Link-sharing cleanup notice:', err.message);
  }

  // 2. The NGO's staff and the developer editors as editors, without notification emails.
  for (const email of targets) {
    if (!email || typeof email !== 'string') continue;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes('@')) continue;
    try {
      await drive.permissions.create({
        fileId: spreadsheetId,
        sendNotificationEmail: false,
        requestBody: {
          role: 'writer',
          type: 'user',
          emailAddress: cleanEmail
        }
      });
    } catch (userPermErr) {
      // Ignore if permission already exists or user is already owner
    }
  }
}

/** Take back one person's access to a space's Google files, when they leave it. */
async function stopSharingWith(ngoSlug, email) {
  const slug = sanitizeNgoSlug(ngoSlug);
  staffEmailCache.delete(slug);
  const client = await getClientForNgo(slug);
  if (!client) return;
  const drive = google.drive({ version: 'v3', auth: client });
  const files = await getNgoIntegration(slug);
  for (const fileId of [files.sheetId, files.clinicalSheetId, files.monthlySheetId, files.bloodSheetId, files.documentsRootFolderId].filter(Boolean)) {
    const { data } = await drive.permissions.list({ fileId, fields: 'permissions(id,emailAddress)' });
    for (const p of (data.permissions || []).filter(p => String(p.emailAddress || '').toLowerCase() === email)) {
      await drive.permissions.delete({ fileId, permissionId: p.id });
    }
    // Added back later, they must be shared with again.
    sharingChecked.forEach(key => { if (key.startsWith(`${fileId}|`)) sharingChecked.delete(key); });
  }
}

/**
 * Formatting, dropdowns and tab position for the Date Range Report tab. Rebuilt on
 * every sync so the child list follows the roster; cell values are not touched.
 * @param {{gid: number, index: number}} tab
 * @param {object[]} children roster, for the child dropdown
 */
function dateRangeReportLayout(tab, children = []) {
  const gid = tab.gid;
  const headerRow = REPORT_HEADER_ROW - 1; // 0-based
  const columns = REGISTER_HEADERS.length;
  const dateCol = columns - 1;
  const names = [...new Set((children || [])
    .map(c => String((c && c.name) || '').trim())
    .filter(Boolean))];
  const range = (r1, r2, c1, c2) => ({ sheetId: gid, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 });
  const format = (r, fields, userEnteredFormat) => ({ repeatCell: { range: r, cell: { userEnteredFormat }, fields } });
  const requests = [];

  if (tab.index !== 0) {
    requests.push({ updateSheetProperties: { properties: { sheetId: gid, index: 0 }, fields: 'index' } });
  }
  requests.push({
    updateSheetProperties: { properties: { sheetId: gid, gridProperties: { frozenRowCount: REPORT_HEADER_ROW } }, fields: 'gridProperties.frozenRowCount' }
  });
  [200, 190, 200, 180, 320, 320, 120].forEach((width, col) => {
    requests.push({
      updateDimensionProperties: {
        range: { sheetId: gid, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
        properties: { pixelSize: width },
        fields: 'pixelSize'
      }
    });
  });
  // Title, labels and headers in bold; hints in small grey italics.
  requests.push(format(range(0, 1, 0, 1), 'userEnteredFormat.textFormat', { textFormat: { bold: true, fontSize: 12 } }));
  requests.push(format(range(1, 4, 0, 1), 'userEnteredFormat.textFormat', { textFormat: { bold: true, fontSize: 10 } }));
  requests.push(format(range(1, 3, 4, 6), 'userEnteredFormat.textFormat', { textFormat: { bold: true, fontSize: 10 } }));
  // The blood test section moves up and down with the number of checkups, so its
  // title and header rows are styled by a rule instead of fixed formatting.
  for (let i = 0; i < (tab.rules || 0); i++) {
    requests.push({ deleteConditionalFormatRule: { sheetId: gid, index: 0 } });
  }
  const first = REPORT_HEADER_ROW + 1;
  requests.push({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [range(headerRow + 1, 5000, 0, 15)],
        booleanRule: {
          condition: {
            type: 'CUSTOM_FORMULA',
            values: [{ userEnteredValue: `=OR($A${first}="${BLOOD_SECTION_TITLE}",AND($A${first}="NAME OF CHILD",$B${first}="DATE"))` }]
          },
          format: { textFormat: { bold: true }, backgroundColor: { red: 0.99, green: 0.91, blue: 0.91 } }
        }
      }
    }
  });
  requests.push(format(range(1, 4, 2, 3), 'userEnteredFormat.textFormat',
    { textFormat: { italic: true, fontSize: 9, foregroundColor: { red: 0.45, green: 0.47, blue: 0.5 } } }));
  requests.push(format(range(headerRow, headerRow + 1, 0, columns), 'userEnteredFormat(textFormat,backgroundColor)',
    { textFormat: { bold: true, fontSize: 10 }, backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 } }));
  // The three cells staff change: highlighted, dates shown as dates.
  requests.push(format(range(1, 4, 1, 2), 'userEnteredFormat(backgroundColor,textFormat)',
    { backgroundColor: { red: 1, green: 0.97, blue: 0.8 }, textFormat: { bold: true, fontSize: 10 } }));
  requests.push(format(range(1, 3, 1, 2), 'userEnteredFormat.numberFormat', { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' } }));
  requests.push({
    setDataValidation: {
      range: range(1, 3, 1, 2),
      rule: { condition: { type: 'DATE_IS_VALID' }, strict: true, inputMessage: 'Double-click to pick a date' }
    }
  });
  requests.push({
    setDataValidation: {
      range: range(3, 4, 1, 2),
      rule: {
        condition: { type: 'ONE_OF_LIST', values: [ALL_CHILDREN, ...names].map(v => ({ userEnteredValue: v })) },
        strict: true,
        showCustomUi: true
      }
    }
  });
  // Results: wrap long prescriptions and notes, show the date column as dates.
  requests.push(format(range(headerRow + 1, 5000, 2, dateCol), 'userEnteredFormat(wrapStrategy,verticalAlignment)',
    { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' }));
  requests.push(format(range(headerRow + 1, 5000, dateCol, dateCol + 1), 'userEnteredFormat.numberFormat',
    { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' } }));
  return requests;
}

/**
 * File 3: the Monthly Checkup Register workbook — one tab per month ("September 2026"),
 * newest first, listing every child's visits that month. Rewritten in full on every
 * sync, like the child tabs, because the app is the source of truth.
 *
 * Failures are contained here so a problem with this workbook never blocks the
 * Master Directory or Student Medical Records sync.
 *
 * @returns {Promise<Record<string, number>>} 'YYYY-MM' -> tab gid
 */
async function syncMonthlyRegisterSheet(sheets, client, integration, safeSlug, displayName, data, shareWith) {
  const register = buildMonthlyRegister(data);
  const thisMonth = currentMonthKey();

  let monthlySheetId = integration.monthlySheetId;
  if (!monthlySheetId) {
    console.log(`[Google OAuth] Creating Monthly Checkup Register Spreadsheet for NGO (${safeSlug})...`);
    const createRes = await sheets.spreadsheets.create({
      requestBody: {
        properties: { title: `${displayName} — Monthly Checkup Register` },
        sheets: [{ properties: { title: monthTabTitle(thisMonth) } }]
      }
    });
    monthlySheetId = createRes.data.spreadsheetId;
    integration.monthlySheetId = monthlySheetId;
    integration.monthlySpreadsheetUrl = createRes.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${monthlySheetId}/edit`;
    await saveNgoIntegration(safeSlug, integration);
    console.log(`[Google OAuth] Created Monthly Checkup Register: ${integration.monthlySpreadsheetUrl}`);
  }
  ensureSpreadsheetSharing(client, monthlySheetId, shareWith).catch(() => {});

  let meta;
  try {
    meta = await sheets.spreadsheets.get({ spreadsheetId: monthlySheetId });
  } catch (err) {
    // Workbook deleted from Drive: forget it and build a fresh one next time round.
    if (err.code === 404 || err.status === 404) {
      delete integration.monthlySheetId;
      delete integration.monthlySpreadsheetUrl;
      delete integration.monthlySheetGids;
      await saveNgoIntegration(safeSlug, integration);
      return syncMonthlyRegisterSheet(sheets, client, integration, safeSlug, displayName, data, shareWith);
    }
    throw err;
  }

  const tabs = new Map(); // title -> { gid, index, rules }
  (meta.data.sheets || []).forEach(s => tabs.set(s.properties.title, {
    gid: s.properties.sheetId, index: s.properties.index, rules: (s.conditionalFormats || []).length
  }));

  // Months to write: every month with visits, the current month (so staff always
  // see this month's tab), and any month tab already in the workbook, which gets
  // rewritten rather than left stale if its last record was deleted.
  const monthKeys = new Set([...register.keys(), thisMonth]);
  tabs.forEach((_, title) => {
    const key = parseMonthTabTitle(title);
    if (key) monthKeys.add(key);
  });
  const orderedMonths = Array.from(monthKeys).sort().reverse(); // newest first

  const addRequests = orderedMonths
    .filter(key => !tabs.has(monthTabTitle(key)))
    .map(key => ({ addSheet: { properties: { title: monthTabTitle(key) } } }));
  // The Date Range Report tab reads the month tabs with a formula; its From/To/Child
  // cells belong to staff, so they are filled in only when the tab is first made.
  const reportIsNew = !tabs.has(REPORT_TAB_TITLE);
  if (reportIsNew) addRequests.push({ addSheet: { properties: { title: REPORT_TAB_TITLE, index: 0 } } });
  if (!tabs.has(BLOOD_DATA_TAB_TITLE)) addRequests.push({ addSheet: { properties: { title: BLOOD_DATA_TAB_TITLE, hidden: true } } });
  if (addRequests.length > 0) {
    const addRes = await sheets.spreadsheets.batchUpdate({
      spreadsheetId: monthlySheetId,
      requestBody: { requests: addRequests }
    });
    (addRes.data.replies || []).forEach(reply => {
      const props = reply.addSheet?.properties;
      if (props) tabs.set(props.title, { gid: props.sheetId, index: props.index });
    });
  }

  const titles = orderedMonths.map(monthTabTitle);
  await sheets.spreadsheets.values.batchClear({
    spreadsheetId: monthlySheetId,
    requestBody: { ranges: [...titles, BLOOD_DATA_TAB_TITLE].map(t => `'${t}'!A1:Z`) }
  });
  const bloodRows = bloodDataRows(buildBloodTestRegister({ children: data.children, healthRecords: data.healthRecords || [] }).allRows);

  const reportRange = cell => `'${REPORT_TAB_TITLE}'!${cell}`;
  const reportData = [
    { range: reportRange('A1'), values: [['CHECKUP REPORT FOR ANY DATE RANGE']] },
    { range: reportRange('A2'), values: [['FROM DATE'], ['TO DATE'], ['CHILD']] },
    {
      range: reportRange('C2'),
      values: [
        ['← double-click to pick a date'],
        ['← double-click to pick a date'],
        ['← pick one child or All children']
      ]
    },
    { range: reportRange('E2'), values: [['CHECKUPS FOUND', buildDateRangeCountFormula()], ['BLOOD TESTS FOUND', buildBloodCountFormula()]] },
    {
      range: `'${BLOOD_DATA_TAB_TITLE}'!A1`,
      values: [BLOOD_DATA_HEADERS, ...bloodRows.map(r => r.map(plainTextCell))]
    },
    { range: reportRange(`A${REPORT_HEADER_ROW}`), values: [REGISTER_HEADERS] },
    { range: reportRange(`A${REPORT_HEADER_ROW + 1}`), values: [[buildDateRangeFormula(titles)]] }
  ];
  if (reportIsNew) {
    reportData.push({ range: reportRange('B2'), values: [[`${thisMonth}-01`], [todayKey()], [ALL_CHILDREN]] });
  }

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: monthlySheetId,
    requestBody: {
      valueInputOption: 'USER_ENTERED',
      data: [
        ...orderedMonths.map(key => {
          const rows = (register.get(key) || []).map(r => r.map(plainTextCell));
          return {
            range: `'${monthTabTitle(key)}'!A1`,
            values: [REGISTER_HEADERS, ...(rows.length ? rows : [['No checkups recorded this month.']])]
          };
        }),
        ...reportData
      ]
    }
  });

  const monthlySheetGids = {};
  const layoutRequests = [];
  orderedMonths.forEach((key, position) => {
    const tab = tabs.get(monthTabTitle(key));
    if (!tab) return;
    const gid = tab.gid;
    monthlySheetGids[key] = gid;

    if (tab.index !== position + 1) {
      layoutRequests.push({ updateSheetProperties: { properties: { sheetId: gid, index: position + 1 }, fields: 'index' } });
    }
    layoutRequests.push({
      updateSheetProperties: { properties: { sheetId: gid, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' }
    });
    [200, 190, 200, 180, 320, 320, 120].forEach((width, col) => {
      layoutRequests.push({
        updateDimensionProperties: {
          range: { sheetId: gid, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
          properties: { pixelSize: width },
          fields: 'pixelSize'
        }
      });
    });
    layoutRequests.push({
      repeatCell: {
        range: { sheetId: gid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: REGISTER_HEADERS.length },
        cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 10 }, backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 } } },
        fields: 'userEnteredFormat(textFormat,backgroundColor)'
      }
    });
    // Wrap long clinic names, prescriptions and notes instead of letting them spill
    // across cells. numberFormat is reset too: these columns sit where the date
    // column was before CLINIC NAME and DOCTOR NAME were added.
    const dateCol = REGISTER_HEADERS.length - 1;
    layoutRequests.push({
      repeatCell: {
        range: { sheetId: gid, startRowIndex: 1, startColumnIndex: 2, endColumnIndex: dateCol },
        cell: { userEnteredFormat: { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' } },
        fields: 'userEnteredFormat(wrapStrategy,verticalAlignment,numberFormat)'
      }
    });
    layoutRequests.push({
      repeatCell: {
        range: { sheetId: gid, startRowIndex: 1, startColumnIndex: dateCol, endColumnIndex: dateCol + 1 },
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' } } },
        fields: 'userEnteredFormat.numberFormat'
      }
    });
  });

  const reportTab = tabs.get(REPORT_TAB_TITLE);
  if (reportTab) {
    monthlySheetGids.report = reportTab.gid;
    layoutRequests.push(...dateRangeReportLayout(reportTab, data.children));
  }
  // The blood test data tab sits hidden after the month tabs.
  const bloodTab = tabs.get(BLOOD_DATA_TAB_TITLE);
  if (bloodTab) {
    layoutRequests.push({
      updateSheetProperties: { properties: { sheetId: bloodTab.gid, index: orderedMonths.length + 1, hidden: true }, fields: 'index,hidden' }
    });
  }

  try {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: monthlySheetId,
      requestBody: { requests: layoutRequests }
    });
  } catch (fmtErr) {
    console.warn('[Google OAuth] Monthly register formatting notice:', fmtErr.message);
  }

  const visitCount = Array.from(register.values()).reduce((n, rows) => n + rows.length, 0);
  console.log(`[Google OAuth] Synced Monthly Checkup Register: ${visitCount} visit(s) across ${orderedMonths.length} month tab(s) (${monthlySheetId})`);
  return monthlySheetGids;
}

/**
 * File 4: the Blood Test Reports workbook — an "All Children" tab with every
 * report and the child's name, an "All Results" tab with every test result
 * under its LOINC code (one row per test), then one tab per child. Rewritten in full on every
 * sync, like the other workbooks, because the app is the source of truth.
 *
 * @returns {Promise<Record<string, number>>} 'all', child id and child name -> tab gid
 */
async function syncBloodTestSheet(sheets, client, integration, safeSlug, displayName, data, shareWith) {
  const { perChild, allRows } = buildBloodTestRegister(data);
  const resultRows = buildAllResults(data);
  const otherByPerson = buildOtherResultsByPerson(data);
  // A family's summary tab lists members rather than children.
  const allTabTitle = data.family ? 'All Members' : ALL_CHILDREN_TAB_TITLE;
  const allHeaders = data.family ? ['NAME', 'MEMBER ID', ...BLOOD_HEADERS] : ALL_CHILDREN_HEADERS;

  let bloodSheetId = integration.bloodSheetId;
  if (!bloodSheetId) {
    console.log(`[Google OAuth] Creating Blood Test Reports Spreadsheet for NGO (${safeSlug})...`);
    const createRes = await sheets.spreadsheets.create({
      requestBody: {
        properties: { title: `${displayName} — Blood Test Reports` },
        sheets: [{ properties: { title: allTabTitle } }]
      }
    });
    bloodSheetId = createRes.data.spreadsheetId;
    integration.bloodSheetId = bloodSheetId;
    integration.bloodSpreadsheetUrl = createRes.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${bloodSheetId}/edit`;
    await saveNgoIntegration(safeSlug, integration);
    console.log(`[Google OAuth] Created Blood Test Reports: ${integration.bloodSpreadsheetUrl}`);
  }
  ensureSpreadsheetSharing(client, bloodSheetId, shareWith).catch(() => {});

  let meta;
  try {
    meta = await sheets.spreadsheets.get({ spreadsheetId: bloodSheetId });
  } catch (err) {
    // Workbook deleted from Drive: forget it and build a fresh one next time round.
    if (err.code === 404 || err.status === 404) {
      delete integration.bloodSheetId;
      delete integration.bloodSpreadsheetUrl;
      delete integration.bloodSheetGids;
      await saveNgoIntegration(safeSlug, integration);
      return syncBloodTestSheet(sheets, client, integration, safeSlug, displayName, data, shareWith);
    }
    throw err;
  }

  const tabs = new Map(); // title -> { gid, index }
  (meta.data.sheets || []).forEach(sh => tabs.set(sh.properties.title, { gid: sh.properties.sheetId, index: sh.properties.index }));

  // One tab per child, named like the Student Medical Records tabs. Two children
  // with the same name get their ID added so neither overwrites the other.
  const used = new Set([allTabTitle.toUpperCase(), ALL_RESULTS_TAB_TITLE.toUpperCase()]);
  const childTabs = perChild.map(({ child, rows }) => {
    let title = sanitizeSheetTitle(child.name);
    if (used.has(title.toUpperCase())) title = sanitizeSheetTitle(`${String(child.name || '').slice(0, 20)} ${child.id || ''}`);
    used.add(title.toUpperCase());
    const other = otherByPerson.get(child) || [];
    // Under the blood count table: a blank row, the section title, then its headers.
    const otherTitleRow = other.length ? CHILD_TAB_HEADER_ROW + Math.max(rows.length, 1) + 1 : -1;
    return { child, rows, other, otherTitleRow, title };
  });
  const titles = [allTabTitle, ALL_RESULTS_TAB_TITLE, ...childTabs.map(t => t.title)];

  const addRequests = titles.filter(t => !tabs.has(t)).map(title => ({ addSheet: { properties: { title } } }));
  if (addRequests.length > 0) {
    const addRes = await sheets.spreadsheets.batchUpdate({
      spreadsheetId: bloodSheetId,
      requestBody: { requests: addRequests }
    });
    (addRes.data.replies || []).forEach(reply => {
      const props = reply.addSheet?.properties;
      if (props) tabs.set(props.title, { gid: props.sheetId, index: props.index });
    });
  }

  await sheets.spreadsheets.values.batchClear({
    spreadsheetId: bloodSheetId,
    requestBody: { ranges: titles.map(t => `'${t}'!A1:Z`) }
  });

  const cells = rows => rows.map(r => r.map(plainTextCell));
  const none = [['No blood test reports recorded yet.']];
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: bloodSheetId,
    requestBody: {
      valueInputOption: 'USER_ENTERED',
      data: [
        { range: `'${allTabTitle}'!A1`, values: [allHeaders, ...(allRows.length ? cells(allRows) : none)] },
        { range: `'${ALL_RESULTS_TAB_TITLE}'!A1`, values: [ALL_RESULTS_HEADERS, ...(resultRows.length ? cells(resultRows) : [['No test results recorded yet.']])] },
        ...childTabs.map(({ child, rows, other, title }) => ({
          range: `'${title}'!A1`,
          values: [
            [plainTextCell(String(child.name || '').toUpperCase()), '', plainTextCell(child.id ? `ID: ${child.id}` : '')],
            [],
            BLOOD_HEADERS,
            ...(rows.length ? cells(rows) : (other.length ? [['No blood count recorded yet.']] : none)),
            ...(other.length ? [[], [OTHER_RESULTS_TITLE], OTHER_RESULTS_HEADERS, ...cells(other)] : [])
          ]
        }))
      ]
    }
  });

  const gids = {};
  const layoutRequests = [];
  const range = (gid, r1, r2, c1, c2) => ({ sheetId: gid, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 });
  const widths = [110, 125, 95, 115, 90, 85, 120, 130, 120, 110, 100, 150, 150, 165];
  const layout = (gid, position, headerRow, dateCol, columnWidths, extraColumns) => {
    const tab = [...tabs.values()].find(t => t.gid === gid);
    if (tab && tab.index !== position) {
      layoutRequests.push({ updateSheetProperties: { properties: { sheetId: gid, index: position }, fields: 'index' } });
    }
    layoutRequests.push({
      updateSheetProperties: { properties: { sheetId: gid, gridProperties: { frozenRowCount: headerRow + 1 } }, fields: 'gridProperties.frozenRowCount' }
    });
    columnWidths.forEach((width, col) => {
      layoutRequests.push({
        updateDimensionProperties: {
          range: { sheetId: gid, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
          properties: { pixelSize: width },
          fields: 'pixelSize'
        }
      });
    });
    layoutRequests.push({
      repeatCell: {
        range: range(gid, headerRow, headerRow + 1, 0, BLOOD_HEADERS.length + extraColumns),
        cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 10 }, backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 } } },
        fields: 'userEnteredFormat(textFormat,backgroundColor)'
      }
    });
    layoutRequests.push({
      repeatCell: {
        range: range(gid, headerRow + 1, 5000, dateCol, dateCol + 1),
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' } } },
        fields: 'userEnteredFormat.numberFormat'
      }
    });
  };

  const allTab = tabs.get(allTabTitle);
  if (allTab) {
    gids.all = allTab.gid;
    layout(allTab.gid, 0, 0, 2, [190, 90, ...widths], 2);
  }
  const resultsTab = tabs.get(ALL_RESULTS_TAB_TITLE);
  if (resultsTab) {
    gids.results = resultsTab.gid;
    if (resultsTab.index !== 1) {
      layoutRequests.push({ updateSheetProperties: { properties: { sheetId: resultsTab.gid, index: 1 }, fields: 'index' } });
    }
    layoutRequests.push({
      updateSheetProperties: { properties: { sheetId: resultsTab.gid, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' }
    });
    [190, 90, 110, 180, 95, 330, 80, 95, 200, 110].forEach((width, col) => {
      layoutRequests.push({
        updateDimensionProperties: {
          range: { sheetId: resultsTab.gid, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
          properties: { pixelSize: width },
          fields: 'pixelSize'
        }
      });
    });
    layoutRequests.push({
      repeatCell: {
        range: range(resultsTab.gid, 0, 1, 0, ALL_RESULTS_HEADERS.length),
        cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 10 }, backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 } } },
        fields: 'userEnteredFormat(textFormat,backgroundColor)'
      }
    });
    layoutRequests.push({
      repeatCell: {
        range: range(resultsTab.gid, 1, 5000, 2, 3),
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' } } },
        fields: 'userEnteredFormat.numberFormat'
      }
    });
  }
  // A person's tab holds the blood count table and, under it, the other tests,
  // so each column is wide enough for whichever of the two needs more.
  const otherWidths = [110, 210, 95, 300, 80, 95, 200, 110];
  const personWidths = widths.map((w, col) => Math.max(w, otherWidths[col] || 0));
  childTabs.forEach(({ child, title, otherTitleRow }, i) => {
    const tab = tabs.get(title);
    if (!tab) return;
    if (child.id) gids[child.id] = tab.gid;
    if (child.name) gids[child.name] = tab.gid;
    layout(tab.gid, i + 2, CHILD_TAB_HEADER_ROW - 1, 0, personWidths, 0);
    // The rewrite clears values, not formatting: reset the bold below the blood
    // count headers, then bold this sync's "Other test results" title and headers.
    layoutRequests.push({
      repeatCell: {
        range: range(tab.gid, CHILD_TAB_HEADER_ROW, 5000, 0, BLOOD_HEADERS.length),
        cell: { userEnteredFormat: { textFormat: { bold: false, fontSize: 10 }, backgroundColor: { red: 1, green: 1, blue: 1 } } },
        fields: 'userEnteredFormat(textFormat,backgroundColor)'
      }
    });
    if (otherTitleRow >= 0) {
      layoutRequests.push({
        repeatCell: {
          range: range(tab.gid, otherTitleRow, otherTitleRow + 1, 0, 1),
          cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 11 } } },
          fields: 'userEnteredFormat.textFormat'
        }
      });
      layoutRequests.push({
        repeatCell: {
          range: range(tab.gid, otherTitleRow + 1, otherTitleRow + 2, 0, OTHER_RESULTS_HEADERS.length),
          cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 10 }, backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 } } },
          fields: 'userEnteredFormat(textFormat,backgroundColor)'
        }
      });
    }
    layoutRequests.push({
      repeatCell: {
        range: range(tab.gid, 0, 1, 0, 3),
        cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 11 } } },
        fields: 'userEnteredFormat.textFormat'
      }
    });
  });

  try {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: bloodSheetId,
      requestBody: { requests: layoutRequests }
    });
  } catch (fmtErr) {
    console.warn('[Google OAuth] Blood Test Reports formatting notice:', fmtErr.message);
  }

  console.log(`[Google OAuth] Synced Blood Test Reports: ${allRows.length} report(s) across ${childTabs.length} child tab(s) (${bloodSheetId})`);
  return gids;
}

/**
 * Sync children records to the NGO's own Google Sheet.
 * Creates Master Overview tab + dedicated individual child tabs matching the NGO clinical format.
 */
async function syncChildrenToGoogleSheetsInternal(children, ngoSlug, ngoName) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  // Records saved after this moment may not be in the sheet this run writes.
  const startedAt = Date.now();
  const client = await getClientForNgo(safeSlug);

  if (!client) {
    return { success: false, message: 'Not connected' };
  }

  const integration = await getNgoIntegration(safeSlug);

  // Pre-validate refresh token to immediately detect expired grant before attempting API calls
  try {
    await client.getAccessToken();
  } catch (tokenErr) {
    console.error(`[Google OAuth] Access token refresh failed for ${safeSlug}:`, tokenErr.message);
    if (tokenErr.message?.includes('invalid_grant') || tokenErr.response?.data?.error === 'invalid_grant') {
      integration.tokenExpired = true;
      await saveNgoIntegration(safeSlug, integration);
      return {
        success: false,
        error: 'invalid_grant',
        tokenExpired: true,
        message: 'Google authorization expired. Please reconnect Google Workspace in Settings.'
      };
    }
    return {
      success: false,
      error: tokenErr.message,
      message: 'Failed to authenticate with Google: ' + tokenErr.message
    };
  }

  const sheets = google.sheets({ version: 'v4', auth: client });
  let sheetId = integration.sheetId;
  const displayName = ngoName || safeSlug.replace(/-/g, ' ');
  const family = (await spaceTypeFor(safeSlug)) === 'family';

  // 1. File 1: Master Directory Spreadsheet ("Ayusha Nilayam — Child Health Records")
  if (!sheetId) {
    console.log(`[Google OAuth] Creating Master Google Spreadsheet for NGO (${safeSlug})...`);
    const createRes = await sheets.spreadsheets.create({
      requestBody: {
        properties: {
          title: `${displayName} — ${family ? 'Family Members' : 'Child Health Records'}`
        }
      }
    });
    sheetId = createRes.data.spreadsheetId;
    integration.sheetId = sheetId;
    integration.spreadsheetUrl = createRes.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
    await saveNgoIntegration(safeSlug, integration);
    console.log(`[Google OAuth] Created Master Spreadsheet: ${integration.spreadsheetUrl}`);
  }

  const cleanChildren = (children || []).filter(Boolean);

  // 2. File 2: Dedicated Student Medical Records Spreadsheet (ONLY Child Tabs: VINAY, KALYAN, etc.)
  let clinicalSheetId = integration.clinicalSheetId;
  if (!clinicalSheetId) {
    console.log(`[Google OAuth] Creating Student Medical Records Spreadsheet for NGO (${safeSlug})...`);
    const firstTabTitle = cleanChildren.length > 0 ? sanitizeSheetTitle(cleanChildren[0].name) : (family ? 'Records' : 'Student Records');
    const createRes = await sheets.spreadsheets.create({
      requestBody: {
        properties: {
          title: `${displayName} — ${family ? 'Medical Records' : 'Student Medical Records'}`
        },
        sheets: [
          {
            properties: {
              title: firstTabTitle
            }
          }
        ]
      }
    });
    clinicalSheetId = createRes.data.spreadsheetId;
    integration.clinicalSheetId = clinicalSheetId;
    integration.clinicalSpreadsheetUrl = createRes.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${clinicalSheetId}/edit`;
    await saveNgoIntegration(safeSlug, integration);
    console.log(`[Google OAuth] Created Student Medical Records Spreadsheet: ${integration.clinicalSpreadsheetUrl}`);
  }

  // Ensure both spreadsheets are shared with link access and secondary admin (tejassachin2010@gmail.com)
  const secondaryList = [...driveEditorsFor(safeSlug), ...(await ngoStaffEmails(safeSlug))];
  if (sheetId) {
    ensureSpreadsheetSharing(client, sheetId, secondaryList).catch(() => {});
  }
  if (clinicalSheetId) {
    ensureSpreadsheetSharing(client, clinicalSheetId, secondaryList).catch(() => {});
  }

  // Load auxiliary data (growth, medicines, health records, uploaded documents)
  // from this NGO's database, not the old global blob.
  const aux = await readTenantArrays(safeSlug, [
    'chm-growth', 'chm-medicines', 'chm-health-records', 'chm-documents', 'chm-appointments'
  ]);
  const allGrowth = aux['chm-growth'];
  const allMedicines = aux['chm-medicines'];
  const allHealthRecords = aux['chm-health-records'];
  const allUploadedDocs = aux['chm-documents'];
  const allAppointments = aux['chm-appointments'];

  // Master Directory header and rows
  const masterTableData = masterDirectoryTable(cleanChildren, family);

  // A. Sync File 1: Master Directory Spreadsheet
  let masterWritten = false;
  try {
    await writeMasterDirectory(sheets, sheetId, masterTableData);
    masterWritten = true;
  } catch (err1) {
    if (err1.message?.includes('invalid_grant') || err1.response?.data?.error === 'invalid_grant') {
      integration.tokenExpired = true;
      await saveNgoIntegration(safeSlug, integration);
      return {
        success: false,
        error: 'invalid_grant',
        tokenExpired: true,
        message: 'Google authorization expired. Please reconnect Google Workspace in Settings.'
      };
    }
    if (err1.code === 404 || err1.status === 404) {
      delete integration.sheetId;
      delete integration.spreadsheetUrl;
      await saveNgoIntegration(safeSlug, integration);
      return syncChildrenToGoogleSheetsInternal(children, ngoSlug, ngoName);
    }
  }

  // B. Sync File 2: Student Medical Records Spreadsheet (ONLY Child Tabs: VINAY, KALYAN, etc.)
  const childSheetGids = {};
  if (clinicalSheetId && cleanChildren.length > 0) {
    try {
      const metaRes = await sheets.spreadsheets.get({ spreadsheetId: clinicalSheetId });
      const existingSheets = metaRes.data.sheets || [];
      const sheetMap = new Map();
      existingSheets.forEach(s => sheetMap.set(s.properties.title, s.properties.sheetId));

      const batchRequests = [];

      // If 'Sheet1' is present, rename it to the first child's name
      const firstChildTabTitle = sanitizeSheetTitle(cleanChildren[0].name);
      if (sheetMap.has('Sheet1') && !sheetMap.has(firstChildTabTitle)) {
        const sheet1Id = sheetMap.get('Sheet1');
        batchRequests.push({
          updateSheetProperties: {
            properties: { sheetId: sheet1Id, title: firstChildTabTitle },
            fields: 'title'
          }
        });
        sheetMap.set(firstChildTabTitle, sheet1Id);
        sheetMap.delete('Sheet1');
      }

      // Add tabs for all remaining children
      cleanChildren.forEach(c => {
        const childTabTitle = sanitizeSheetTitle(c.name);
        if (!sheetMap.has(childTabTitle)) {
          batchRequests.push({
            addSheet: { properties: { title: childTabTitle } }
          });
        }
      });

      if (batchRequests.length > 0) {
        const batchRes = await sheets.spreadsheets.batchUpdate({
          spreadsheetId: clinicalSheetId,
          requestBody: { requests: batchRequests }
        });

        if (batchRes.data.replies) {
          batchRes.data.replies.forEach(reply => {
            if (reply.addSheet?.properties) {
              sheetMap.set(reply.addSheet.properties.title, reply.addSheet.properties.sheetId);
            }
          });
        }
      }

      // Prepare data updates for each child tab
      const clinicalDataUpdates = [];
      cleanChildren.forEach(c => {
        const childTabTitle = sanitizeSheetTitle(c.name);
        const gid = sheetMap.get(childTabTitle);
        if (gid !== undefined) {
          childSheetGids[c.id] = gid;
          childSheetGids[c.name] = gid;
          childSheetGids[childTabTitle] = gid;
        }

        const childGrowth = allGrowth.filter(g =>
          (g.childId && c.id && String(g.childId).trim() === String(c.id).trim()) ||
          (g.childName && c.name && g.childName.trim().toLowerCase() === c.name.trim().toLowerCase())
        );
        const childMeds = allMedicines.filter(m =>
          (m.childId && c.id && String(m.childId).trim() === String(c.id).trim()) ||
          (m.childName && c.name && m.childName.trim().toLowerCase() === c.name.trim().toLowerCase())
        );
        const childHealthRecs = allHealthRecords.filter(h =>
          (h.childId && c.id && String(h.childId).trim() === String(c.id).trim()) ||
          (h.childName && c.name && h.childName.trim().toLowerCase() === c.name.trim().toLowerCase())
        );
        const childDocs = allUploadedDocs.filter(d =>
          (d.childId && c.id && String(d.childId).trim() === String(c.id).trim()) ||
          (d.childName && c.name && d.childName.trim().toLowerCase() === c.name.trim().toLowerCase()) ||
          (d.child && c.name && d.child.trim().toLowerCase() === c.name.trim().toLowerCase())
        );

        const childSheetData = family
          ? buildChildSheetData(c, childGrowth, childMeds, childHealthRecs, displayName, childDocs, `${displayName.toUpperCase()} — HEALTH RECORD`)
          : buildChildSheetData(c, childGrowth, childMeds, childHealthRecs, displayName, childDocs);
        clinicalDataUpdates.push({
          range: `'${childTabTitle}'!A1`,
          values: childSheetData
        });
      });

      if (clinicalDataUpdates.length > 0) {
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId: clinicalSheetId,
          requestBody: {
            valueInputOption: 'USER_ENTERED',
            data: clinicalDataUpdates
          }
        });

        // Apply clean column widths, bold headers, and clean background
        try {
          const formatRequests = [];
          cleanChildren.forEach(c => {
            const childTabTitle = sanitizeSheetTitle(c.name);
            const gid = sheetMap.get(childTabTitle);
            if (gid === undefined) return;

            // Set column widths (Col A - N) matching Blood Test Report columns
            const colWidths = [
              { start: 0, end: 1, width: 110 }, // A: DATE
              { start: 1, end: 2, width: 125 }, // B: HAEMOGLOBIN
              { start: 2, end: 3, width: 95 },  // C: WBC
              { start: 3, end: 4, width: 115 }, // D: PLATELETS
              { start: 4, end: 5, width: 90 },  // E: RBC
              { start: 5, end: 6, width: 85 },  // F: PCV
              { start: 6, end: 7, width: 120 }, // G: NEUTROPHIL
              { start: 7, end: 8, width: 130 }, // H: LYMPHOCYTES
              { start: 8, end: 9, width: 120 }, // I: EOSINOPHILS
              { start: 9, end: 10, width: 110 },// J: MONOCYTES
              { start: 10, end: 11, width: 100 },// K: BASOPHILS
              { start: 11, end: 12, width: 150 },// L: RBC MORPHOLOGY
              { start: 12, end: 13, width: 150 },// M: WBC MORPHOLOGY
              { start: 13, end: 14, width: 165 } // N: PLATELETS ADEQUACY
            ];

            colWidths.forEach(cw => {
              formatRequests.push({
                updateDimensionProperties: {
                  range: {
                    sheetId: gid,
                    dimension: 'COLUMNS',
                    startIndex: cw.start,
                    endIndex: cw.end
                  },
                  properties: { pixelSize: cw.width },
                  fields: 'pixelSize'
                }
              });
            });

            // Bold Row 1 (A1:D1)
            formatRequests.push({
              repeatCell: {
                range: {
                  sheetId: gid,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: 5
                },
                cell: {
                  userEnteredFormat: {
                    textFormat: { bold: true, fontSize: 11 }
                  }
                },
                fields: 'userEnteredFormat.textFormat'
              }
            });

            // Bold Row 3 (A3:I3) with subtle background
            formatRequests.push({
              repeatCell: {
                range: {
                  sheetId: gid,
                  startRowIndex: 2,
                  endRowIndex: 3,
                  startColumnIndex: 0,
                  endColumnIndex: 9
                },
                cell: {
                  userEnteredFormat: {
                    textFormat: { bold: true, fontSize: 10 },
                    backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 }
                  }
                },
                fields: 'userEnteredFormat(textFormat,backgroundColor)'
              }
            });

            // Bold Row 17 (BLOOD TEST REPORT)
            formatRequests.push({
              repeatCell: {
                range: {
                  sheetId: gid,
                  startRowIndex: 16,
                  endRowIndex: 17,
                  startColumnIndex: 0,
                  endColumnIndex: 4
                },
                cell: {
                  userEnteredFormat: {
                    textFormat: { bold: true, fontSize: 11 }
                  }
                },
                fields: 'userEnteredFormat.textFormat'
              }
            });

            // Bold Row 19 (A19:N19) with subtle background
            formatRequests.push({
              repeatCell: {
                range: {
                  sheetId: gid,
                  startRowIndex: 18,
                  endRowIndex: 19,
                  startColumnIndex: 0,
                  endColumnIndex: 14
                },
                cell: {
                  userEnteredFormat: {
                    textFormat: { bold: true, fontSize: 10 },
                    backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 }
                  }
                },
                fields: 'userEnteredFormat(textFormat,backgroundColor)'
              }
            });
          });

          if (formatRequests.length > 0) {
            await sheets.spreadsheets.batchUpdate({
              spreadsheetId: clinicalSheetId,
              requestBody: { requests: formatRequests }
            });
          }
        } catch (fmtErr) {
          console.warn('[Google OAuth] Sheet formatting notice:', fmtErr.message);
        }
      }

      console.log(`[Google OAuth] Successfully synced ${cleanChildren.length} individual child tabs in Student Medical Records (${clinicalSheetId})`);

    } catch (clinErr) {
      console.warn('[Google OAuth] Student Medical Records sync notice:', clinErr.message);
      if (clinErr.message?.includes('invalid_grant') || clinErr.response?.data?.error === 'invalid_grant') {
        integration.tokenExpired = true;
        await saveNgoIntegration(safeSlug, integration);
        return {
          success: false,
          error: 'invalid_grant',
          tokenExpired: true,
          message: 'Google authorization expired. Please reconnect Google Workspace in Settings.'
        };
      }
      if (clinErr.code === 404 || clinErr.status === 404) {
        delete integration.clinicalSheetId;
        delete integration.clinicalSpreadsheetUrl;
        delete integration.childSheetGids;
        await saveNgoIntegration(safeSlug, integration);
        return syncChildrenToGoogleSheetsInternal(children, ngoSlug, ngoName);
      }
    }
  }

  // C. Sync File 3: Monthly Checkup Register (one tab per month, all children).
  // Children's homes only: it is the register the government inspects.
  if (!family) {
    try {
      integration.monthlySheetGids = await syncMonthlyRegisterSheet(sheets, client, integration, safeSlug, displayName, {
        children: cleanChildren,
        appointments: allAppointments,
        growth: allGrowth,
        medicines: allMedicines,
        healthRecords: allHealthRecords
      }, secondaryList);
    } catch (monthlyErr) {
      console.warn('[Google OAuth] Monthly Checkup Register sync notice:', monthlyErr.message);
    }
  }

  // D. Sync File 4: Blood Test Reports (All Children tab + one tab per child)
  try {
    integration.bloodSheetGids = await syncBloodTestSheet(sheets, client, integration, safeSlug, displayName, {
      children: cleanChildren,
      healthRecords: allHealthRecords,
      family
    }, secondaryList);
  } catch (bloodErr) {
    console.warn('[Google OAuth] Blood Test Reports sync notice:', bloodErr.message);
  }

  // Save gid map and URLs to integration config
  integration.childSheetGids = childSheetGids;
  // The pull trusts the master sheet only as of its last complete write.
  if (masterWritten) integration.sheetsSyncedAt = startedAt;
  await saveNgoIntegration(safeSlug, integration);

  return {
    success: masterWritten,
    ...(masterWritten ? {} : { message: 'Google Sheets could not be updated. It will be tried again at the next save.' }),
    sheetId,
    spreadsheetUrl: integration.spreadsheetUrl,
    clinicalSheetId: integration.clinicalSheetId,
    clinicalSpreadsheetUrl: integration.clinicalSpreadsheetUrl,
    monthlySheetId: integration.monthlySheetId || null,
    monthlySpreadsheetUrl: integration.monthlySpreadsheetUrl || null,
    bloodSpreadsheetUrl: integration.bloodSpreadsheetUrl || null,
    bloodSheetGids: integration.bloodSheetGids || {},
    childSheetGids,
    count: cleanChildren.length
  };
}

// Per-NGO sync queue to prevent concurrent overlapping Google Sheets batch updates
const ngoSyncQueues = new Map(); // slug -> { active: boolean, pending: boolean, lastArgs: any, lastResult: any }

/**
 * Public entrypoint for syncing children to Google Sheets.
 * Serializes executions per NGO so concurrent writes never race or overwrite each other.
 */
async function syncChildrenToGoogleSheets(children, ngoSlug, ngoName) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  let queue = ngoSyncQueues.get(safeSlug);
  if (!queue) {
    queue = { active: false, pending: false, lastArgs: null, lastResult: null };
    ngoSyncQueues.set(safeSlug, queue);
  }

  // If another sync is currently running for this NGO, coalesce this request
  if (queue.active) {
    queue.pending = true;
    queue.lastArgs = { children, ngoName };
    // Wait for the active sync (and any coalesced run) to complete
    return new Promise((resolve) => {
      const checkInterval = setInterval(() => {
        if (!queue.active && !queue.pending) {
          clearInterval(checkInterval);
          resolve(queue.lastResult || { success: true });
        }
      }, 300);
    });
  }

  queue.active = true;
  try {
    let result = await syncChildrenToGoogleSheetsInternal(children, safeSlug, ngoName);
    queue.lastResult = result;

    // While we were syncing, did another sync request arrive?
    while (queue.pending) {
      queue.pending = false;
      const { children: pendingChildren, ngoName: pendingNgoName } = queue.lastArgs || {};
      queue.lastArgs = null;
      // Small pause to let any in-flight database writes settle
      await new Promise(r => setTimeout(r, 400));
      result = await syncChildrenToGoogleSheetsInternal(pendingChildren || children, safeSlug, pendingNgoName || ngoName);
      queue.lastResult = result;
    }

    return result;
  } finally {
    queue.active = false;
    queue.pending = false;
  }
}

/**
 * Pull and import children records from the NGO's Google Sheets (Master Directory & Medical Records).
 * If someone adds a student directly in Google Sheets or updates student data,
 * this pulls those rows and synchronizes them into the app database.
 */
async function pullChildrenFromGoogleSheets(ngoSlug, ngoName, { isFamily = false, keepMissing = false } = {}) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  const client = await getClientForNgo(safeSlug);

  if (!client) {
    return { success: false, message: 'Google Sheets is not connected. Please connect Google Workspace in Settings.' };
  }

  const integration = await getNgoIntegration(safeSlug);

  // Pre-validate token
  try {
    await client.getAccessToken();
  } catch (tokenErr) {
    if (tokenErr.message?.includes('invalid_grant') || tokenErr.response?.data?.error === 'invalid_grant') {
      integration.tokenExpired = true;
      await saveNgoIntegration(safeSlug, integration);
      return {
        success: false,
        error: 'invalid_grant',
        tokenExpired: true,
        message: 'Google authorization expired. Please reconnect Google Workspace in Settings.'
      };
    }
  }

  const sheetId = integration.sheetId;

  if (!sheetId) {
    return { success: false, message: 'No Google Sheet found for this organization. Please sync or create one first.' };
  }

  // While the app is writing this space's sheets, the master sheet may not yet
  // list what was just saved; reading it now would undo those saves.
  const pushQueue = ngoSyncQueues.get(safeSlug);
  if (pushQueue && (pushQueue.active || pushQueue.pending)) {
    return { success: true, skipped: true, addedCount: 0, updatedCount: 0, removedCount: 0, message: 'Google Sheets is being updated. Please try again in a moment.' };
  }

  // A record saved in the app after the sheet was last written is newer than the
  // sheet: its row there is stale or missing, so the sheet must not overrule it.
  // Spaces whose sheets were last written before this time was recorded keep the
  // old rule (the sheet wins) until their next Sheets update.
  const sheetsSyncedAt = Number(integration.sheetsSyncedAt) || 0;
  const newerThanSheet = c => sheetsSyncedAt > 0 && (Number(c.updatedAt) || 0) > sheetsSyncedAt;

  const sheets = google.sheets({ version: 'v4', auth: client });

  const IGNORED_NAMES = ['unnamed child', 'child', 'name', 'child name', 'student name', 'sample', 'template'];

  let rawRows = [];
  try {
    rawRows = (await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: 'Sheet1!A1:Z5000' })).data.values || [];
  } catch (readErr) {
    console.warn('[Google OAuth] Master sheet read warning:', readErr.message);
  }

  return oneAtATime(safeSlug, async () => {
    // Load this NGO's existing children from whichever backend is live
    const pulled = await readTenantArrays(safeSlug, ['chm-children', 'chm-deleted']);
    let existingChildren = pulled['chm-children'];

    // Filter out any legacy placeholder entries
    existingChildren = existingChildren.filter(c => c && c.name && !IGNORED_NAMES.includes(c.name.trim().toLowerCase()));

    const existingMap = new Map();
    existingChildren.forEach(c => {
      if (c.id) existingMap.set(c.id.toLowerCase().trim(), c);
      if (c.name) existingMap.set(c.name.toLowerCase().trim(), c);
    });

    // IDs a new row must not get: in use, or of a deleted person (whose deletion would remove the new one too).
    const deletedIds = new Set(pulled['chm-deleted'].filter(t => t && t.key === 'chm-children').map(t => String(t.recordId)));
    const usedIds = new Set([...pulled['chm-children'].map(c => c && c.id), ...deletedIds]);

    let addedCount = 0;
    let updatedCount = 0;
    let removedCount = 0;
    let skippedCount = 0;
    const sheetSeenIds = new Set();
    const sheetSeenNames = new Set();
    const validSheetChildren = [];

    // 1. Master Directory Sheet (Sheet1)
    {
      if (rawRows.length >= 2) {
        const {
          idCol, nameCol, dobCol, ageCol, genderCol, bloodCol, idNumCol, guardianCol, phoneCol,
          heightCol, weightCol, medCondCol, allergiesCol, statusCol, regDateCol, medsCol,
          dentalCol, hygieneCol, relationCol
        } = masterColumnIndexes(rawRows[0]);

        for (let i = 1; i < rawRows.length; i++) {
          const row = rawRows[i];
          let name = (nameCol >= 0 && row[nameCol]) ? stripMarkup(row[nameCol]) : '';
          if (!name || IGNORED_NAMES.includes(name.toLowerCase())) continue;

          // Strip leading clean quote if present
          if (name.startsWith("'")) name = name.slice(1).trim();

          let id = (idCol >= 0 && row[idCol]) ? stripMarkup(row[idCol]) : '';
          if (id.startsWith("'")) id = id.slice(1).trim();
          if (!id || id === '—' || id === 'CH-0000') {
            do { id = `${isFamily ? 'FM' : 'CH'}-${Math.floor(1000 + Math.random() * 9000)}`; } while (usedIds.has(id));
            usedIds.add(id);
          }
          // Deleted in the app: importing the row would only have it deleted again at the next save.
          if (deletedIds.has(id)) { skippedCount++; continue; }

          const cleanVal = (col) => {
            if (col < 0 || !row[col]) return '';
            let v = stripMarkup(row[col]);
            if (v.startsWith("'")) v = v.slice(1).trim();
            return v;
          };

          const rawDob = cleanVal(dobCol);
          const rawAge = cleanVal(ageCol);
          const rawGender = cleanVal(genderCol);
          const rawBlood = cleanVal(bloodCol);
          const rawIdNum = cleanVal(idNumCol);
          const rawGuardian = cleanVal(guardianCol);
          const rawPhone = cleanVal(phoneCol);
          const rawHeight = cleanVal(heightCol).replace(/cm/gi, '').trim();
          const rawWeight = cleanVal(weightCol).replace(/kg/gi, '').trim();
          const rawMedCond = cleanVal(medCondCol);
          const rawAllergies = cleanVal(allergiesCol);
          const rawStatus = cleanVal(statusCol) || 'Active';
          const rawRegDate = cleanVal(regDateCol) || todayInIndia();
          const rawMeds = cleanVal(medsCol);
          const rawDental = cleanVal(dentalCol);
          const rawHygiene = cleanVal(hygieneCol);

          sheetSeenIds.add(id.toLowerCase().trim());
          sheetSeenNames.add(name.toLowerCase().trim());

          const existingMatch = existingMap.get(id.toLowerCase()) || existingMap.get(name.toLowerCase());

          if (existingMatch && newerThanSheet(existingMatch)) {
            validSheetChildren.push(existingMatch);
          } else if (existingMatch) {
            let changed = false;
            if (rawDob !== existingMatch.dob) { existingMatch.dob = rawDob; changed = true; }
            if (rawGender !== existingMatch.gender) { existingMatch.gender = rawGender; changed = true; }
            if (rawBlood !== existingMatch.blood) { existingMatch.blood = rawBlood; changed = true; }
            if (rawIdNum !== existingMatch.idNumber) { existingMatch.idNumber = rawIdNum; changed = true; }
            if (rawGuardian !== existingMatch.father && rawGuardian !== existingMatch.guardian) { existingMatch.father = rawGuardian; existingMatch.guardian = rawGuardian; changed = true; }
            if (rawPhone !== existingMatch.phone) { existingMatch.phone = rawPhone; changed = true; }
            if (rawHeight !== existingMatch.height) { existingMatch.height = rawHeight; changed = true; }
            if (rawWeight !== existingMatch.weight) { existingMatch.weight = rawWeight; changed = true; }
            if (rawMedCond !== existingMatch.medicalConditions && rawMedCond !== 'None') { existingMatch.medicalConditions = rawMedCond; changed = true; }
            if (rawAllergies !== existingMatch.allergies && rawAllergies !== 'None') { existingMatch.allergies = rawAllergies; changed = true; }
            if (rawStatus && rawStatus !== existingMatch.status) { existingMatch.status = rawStatus; changed = true; }
            if (rawMeds !== existingMatch.medications && rawMeds !== 'None') { existingMatch.medications = rawMeds; changed = true; }
            if (rawDental !== existingMatch.dentalRemarks && rawDental !== 'None') { existingMatch.dentalRemarks = rawDental; changed = true; }
            if (rawHygiene !== existingMatch.hygieneIndex && rawHygiene !== 'Not Assessed') { existingMatch.hygieneIndex = rawHygiene; changed = true; }
            if (relationCol >= 0 && cleanVal(relationCol) !== (existingMatch.relation || '')) { existingMatch.relation = cleanVal(relationCol); changed = true; }
            if (changed) updatedCount++;
            validSheetChildren.push(existingMatch);
          } else {
            const newChild = {
              id,
              name,
              dob: rawDob,
              gender: rawGender,
              blood: rawBlood,
              idNumber: rawIdNum,
              father: rawGuardian,
              guardian: rawGuardian,
              phone: rawPhone,
              height: rawHeight,
              weight: rawWeight,
              medicalConditions: rawMedCond === 'None' ? '' : rawMedCond,
              allergies: rawAllergies === 'None' ? '' : rawAllergies,
              status: rawStatus || 'Active',
              registeredDate: rawRegDate,
              medications: rawMeds === 'None' ? '' : rawMeds,
              dentalRemarks: rawDental === 'None' ? '' : rawDental,
              hygieneIndex: rawHygiene === 'Not Assessed' ? '' : rawHygiene,
              ...(relationCol >= 0 ? { relation: cleanVal(relationCol) } : {}),
              source: 'Google Sheets Live Sync'
            };
            validSheetChildren.push(newChild);
            existingMap.set(id.toLowerCase(), newChild);
            existingMap.set(name.toLowerCase(), newChild);
            addedCount++;
          }
        }

        // Check for removed children (present in app database previously, but deleted from Google Sheets)
        existingChildren.forEach(ec => {
          const idKey = (ec.id || '').toLowerCase().trim();
          const nameKey = (ec.name || '').toLowerCase().trim();
          if (!sheetSeenIds.has(idKey) && !sheetSeenNames.has(nameKey)) {
            if (keepMissing || newerThanSheet(ec)) validSheetChildren.push(ec);
            else removedCount++;
          }
        });
      }
    }

    // Deduplicate and filter final children list
    let cleanedChildren = existingChildren;
    if (validSheetChildren.length > 0) {
      const finalMap = new Map();
      validSheetChildren.forEach(c => {
        if (c && c.name && !IGNORED_NAMES.includes(c.name.trim().toLowerCase())) {
          const key = (c.id || c.name).toLowerCase().trim();
          finalMap.set(key, c);
        }
      });
      cleanedChildren = Array.from(finalMap.values());
      await writeTenantChildren(safeSlug, cleanedChildren);
      console.log(`[Google OAuth] Pulled from Child Health Records master sheet: ${addedCount} added, ${updatedCount} updated, ${removedCount} removed.`);
    }

    let statusMsg = 'Synced with Google Sheets: ';
    const parts = [];
    if (addedCount > 0) parts.push(`${addedCount} new record(s) imported`);
    if (updatedCount > 0) parts.push(`${updatedCount} updated`);
    if (removedCount > 0) parts.push(`${removedCount} deleted record(s) removed`);
    if (skippedCount > 0) parts.push(`${skippedCount} row(s) skipped because they were deleted in the app (clear the ID cell to add the person again)`);
    if (parts.length === 0) parts.push('All records up to date');
    statusMsg += parts.join(', ') + '.';

    return {
      success: true,
      addedCount,
      updatedCount,
      removedCount,
      skippedCount,
      totalCount: cleanedChildren.length,
      children: cleanedChildren,
      sheetsSyncedAt,
      message: statusMsg
    };
  });
}

/**
 * Delete a specific child from the database and Google Sheets
 * Safely removes ONLY the targeted child, updates Sheet1, and removes the child's tab in clinicalSheetId
 */
async function deleteChildFromGoogleSheets(childId, ngoSlug, ngoName) {
  if (!childId) return { success: false, message: 'Record ID is required' };

  const safeSlug = sanitizeNgoSlug(ngoSlug);
  const { targetChild, remainingChildren } = await oneAtATime(safeSlug, async () => {
    const loaded = await readTenantArrays(safeSlug, ['chm-children']);
    const currentChildren = loaded['chm-children'];

    const targetChild = currentChildren.find(c => c.id === childId || c.name?.toLowerCase() === childId.toLowerCase());
    const remainingChildren = currentChildren.filter(c => c.id !== childId && c.name?.toLowerCase() !== childId.toLowerCase());

    // Explicitly remove child document and related records from Cloud Firestore if active
    if (isFirestoreEnabled()) {
      try {
        const db = getDb();
        if (db) {
          const root = db.collection('ngos').doc(safeSlug);
          const childrenCol = root.collection('children');
          const idsToDelete = new Set([childId]);
          if (targetChild && targetChild.id) idsToDelete.add(targetChild.id);

          for (const tid of idsToDelete) {
            const safeDocId = String(tid).replace(/\//g, '_').trim();
            await childrenCol.doc(safeDocId).delete().catch(() => {});
          }

          // Clean up child-specific clinical records in Firestore
          const subcollections = ['growth', 'healthRecords', 'appointments', 'documents'];
          for (const sub of subcollections) {
            for (const cid of idsToDelete) {
              const snap = await root.collection(sub).where('childId', '==', cid).get().catch(() => ({ empty: true }));
              if (snap && !snap.empty) {
                const b = db.batch();
                snap.forEach(d => b.delete(d.ref));
                await b.commit().catch(() => {});
              }
            }
          }
        }
      } catch (fsDelErr) {
        console.warn('[Google OAuth] Direct Firestore child deletion notice:', fsDelErr.message);
      }
    }

    // Update this NGO's roster with the remaining children (also removes unreferenced child docs)
    await writeTenantChildren(safeSlug, remainingChildren);
    return { targetChild, remainingChildren };
  });

  // Sync remaining children to Google Sheets Master Directory (Sheet1)
  const client = await getClientForNgo(safeSlug);
  const integration = await getNgoIntegration(safeSlug);

  if (client && integration && integration.sheetId) {
    try {
      const sheets = google.sheets({ version: 'v4', auth: client });

      const family = (await spaceTypeFor(safeSlug)) === 'family';
      const masterTableData = masterDirectoryTable(remainingChildren, family);

      await writeMasterDirectory(sheets, integration.sheetId, masterTableData);
      console.log(`[Google OAuth] Child ${childId} (${targetChild?.name || 'child'}) removed from Google Sheet (${remainingChildren.length} remaining).`);
    } catch (sheetErr) {
      console.warn('[Google OAuth] Error clearing child row in Google Sheet:', sheetErr.message);
    }

    // Also remove the child's tab in clinicalSheetId if present
    if (integration.clinicalSheetId && targetChild && targetChild.name) {
      try {
        const sheets = google.sheets({ version: 'v4', auth: client });
        const metaRes = await sheets.spreadsheets.get({ spreadsheetId: integration.clinicalSheetId });
        const existingSheets = metaRes.data.sheets || [];
        const childTabTitle = sanitizeSheetTitle(targetChild.name);

        const matchingSheet = existingSheets.find(s =>
          s.properties.title === childTabTitle ||
          s.properties.title.toLowerCase() === targetChild.name.toLowerCase()
        );

        if (matchingSheet && existingSheets.length > 1) {
          await sheets.spreadsheets.batchUpdate({
            spreadsheetId: integration.clinicalSheetId,
            requestBody: {
              requests: [
                { deleteSheet: { sheetId: matchingSheet.properties.sheetId } }
              ]
            }
          });
          console.log(`[Google OAuth] Deleted tab "${matchingSheet.properties.title}" for removed child.`);
        }
      } catch (tabErr) {
        console.warn('[Google OAuth] Error deleting child tab in clinical sheet:', tabErr.message);
      }
    }
  }

  return {
    success: true,
    removedChild: targetChild || { id: childId },
    children: remainingChildren,
    remainingCount: remainingChildren.length,
    message: `Successfully removed ${targetChild?.name || childId} from app and Google Sheet.`
  };
}

/**
 * Sync executive health audit report content to the NGO's own Google Doc.
 * Automatically creates the document if it doesn't exist yet.
 */
async function syncExecutiveDocToGoogleDocs(reportContent, ngoSlug, ngoName) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  const client = await getClientForNgo(safeSlug);

  if (!client) {
    return { success: false, message: 'Not connected' };
  }

  const integration = await getNgoIntegration(safeSlug);
  const docs = google.docs({ version: 'v1', auth: client });
  let docId = integration.docId;
  const displayName = ngoName || safeSlug.replace(/-/g, ' ');

  // Create Google Document if not already created
  if (!docId) {
    console.log(`[Google OAuth] Creating Google Document for NGO (${safeSlug})...`);
    const createRes = await docs.documents.create({
      requestBody: {
        title: `${displayName} — Health Executive Summary`
      }
    });
    docId = createRes.data.documentId;
    integration.docId = docId;
    integration.documentUrl = `https://docs.google.com/document/d/${docId}/edit`;
    await saveNgoIntegration(safeSlug, integration);
    console.log(`[Google OAuth] Created Google Doc: ${integration.documentUrl}`);
  }

  const textToInsert = reportContent || `EXECUTIVE CHILD HEALTH AUDIT REPORT — ${displayName.toUpperCase()}\nAuto-Synced Live Document | ${new Date().toLocaleString()}\n`;

  // Inspect existing document length to clear previous content
  try {
    const getRes = await docs.documents.get({ documentId: docId });
    const docObj = getRes.data;
    const contentLength = docObj.body?.content?.reduce((max, element) => Math.max(max, element.endIndex || 0), 0) || 1;

    const requests = [];
    if (contentLength > 2) {
      requests.push({
        deleteContentRange: {
          range: {
            startIndex: 1,
            endIndex: contentLength - 1
          }
        }
      });
    }
    requests.push({
      insertText: {
        location: { index: 1 },
        text: textToInsert
      }
    });

    await docs.documents.batchUpdate({
      documentId: docId,
      requestBody: { requests }
    });
  } catch (err) {
    console.warn('[Google OAuth] Document update fallback:', err.message);
  }

  return {
    success: true,
    docId,
    documentUrl: integration.documentUrl
  };
}

/* ═══════════════════════════════════════════════════════
   GOOGLE DRIVE CLOUD STORAGE FOR CHILD HEALTH DOCUMENTS
   ═══════════════════════════════════════════════════════ */

/**
 * Find or create a folder in Google Drive.
 * @param {import('google-auth-library').OAuth2Client} authClient
 * @param {string} folderName
 * @param {string|null} parentId
 * @returns {Promise<{id: string, webViewLink: string}>}
 */
async function findOrCreateFolder(authClient, folderName, parentId = null) {
  const drive = google.drive({ version: 'v3', auth: authClient });
  const escapedName = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  let q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false`;
  if (parentId) {
    q += ` and '${parentId}' in parents`;
  }

  try {
    const listRes = await drive.files.list({
      q,
      fields: 'files(id, name, webViewLink)',
      spaces: 'drive'
    });

    if (listRes.data.files && listRes.data.files.length > 0) {
      return {
        id: listRes.data.files[0].id,
        webViewLink: listRes.data.files[0].webViewLink
      };
    }
  } catch (searchErr) {
    console.warn('[Google Drive] Folder search notice (%s):', folderName, searchErr.message);
  }

  // Create folder if not found
  const fileMetadata = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
    ...(parentId ? { parents: [parentId] } : {})
  };

  const createRes = await drive.files.create({
    requestBody: fileMetadata,
    fields: 'id, name, webViewLink'
  });

  const folder = createRes.data;

  return {
    id: folder.id,
    webViewLink: folder.webViewLink
  };
}

/**
 * Upload a binary buffer as a file to Google Drive.
 * @param {import('google-auth-library').OAuth2Client} authClient
 * @param {Buffer} fileBuffer
 * @param {string} fileName
 * @param {string} mimeType
 * @param {string|null} folderId
 * @returns {Promise<{fileId: string, webViewLink: string, webContentLink: string}>}
 */
async function uploadFileToDrive(authClient, fileBuffer, fileName, mimeType, folderId = null) {
  const drive = google.drive({ version: 'v3', auth: authClient });
  const escapedName = fileName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  // Check if a file with this name already exists in this folder to prevent duplicates
  if (folderId) {
    try {
      const existingRes = await drive.files.list({
        q: `name = '${escapedName}' and '${folderId}' in parents and trashed = false`,
        fields: 'files(id, name, webViewLink, webContentLink, createdTime)',
        spaces: 'drive'
      });

      if (existingRes.data.files && existingRes.data.files.length > 0) {
        // Sort oldest first as primary
        existingRes.data.files.sort((a, b) => new Date(a.createdTime || 0) - new Date(b.createdTime || 0));
        const primaryFile = existingRes.data.files[0];
        console.log(`[Google Drive] Updating existing file "${fileName}" (${primaryFile.id})`);

        // If duplicate files exist in this folder, clean up the duplicate copies
        if (existingRes.data.files.length > 1) {
          for (let i = 1; i < existingRes.data.files.length; i++) {
            try {
              await drive.files.delete({ fileId: existingRes.data.files[i].id });
              console.log(`[Google Drive] Deleted duplicate copy (${existingRes.data.files[i].id})`);
            } catch (delErr) {}
          }
        }

        const stream = Readable.from(fileBuffer);
        const updateRes = await drive.files.update({
          fileId: primaryFile.id,
          media: {
            mimeType: mimeType || 'application/octet-stream',
            body: stream
          },
          fields: 'id, name, webViewLink, webContentLink'
        });

        return {
          fileId: updateRes.data.id,
          webViewLink: updateRes.data.webViewLink,
          webContentLink: updateRes.data.webContentLink
        };
      }
    } catch (listErr) {
      console.warn('[Google Drive] File search notice:', listErr.message);
    }
  }

  // Create new file if it does not exist
  const stream = Readable.from(fileBuffer);
  const res = await drive.files.create({
    requestBody: {
      name: fileName,
      ...(folderId ? { parents: [folderId] } : {})
    },
    media: {
      mimeType: mimeType || 'application/octet-stream',
      body: stream
    },
    fields: 'id, name, webViewLink, webContentLink'
  });

  return {
    fileId: res.data.id,
    webViewLink: res.data.webViewLink,
    webContentLink: res.data.webContentLink
  };
}

/**
 * Upload a child health document into the NGO's Google Drive organized by child name.
 * Creates: "<root folder>" / "[Child Name]" / "[File]", where the root folder is
 * "Child Health Documents — Ayusha Nilayam" for the default home and
 * "[Space Name] Documents" for every other space.
 * @param {string} ngoSlug
 * @param {string} childName
 * @param {Buffer} fileBuffer
 * @param {string} fileName
 * @param {string} mimeType
 * @param {string|null} [ngoDisplayName]
 * @returns {Promise<object>}
 */
async function uploadDocumentToChildDrive(ngoSlug, childName, fileBuffer, fileName, mimeType, ngoDisplayName = null) {
  const safeSlug = sanitizeNgoSlug(ngoSlug);
  const authClient = await getClientForNgo(safeSlug);
  if (!authClient) {
    throw new Error('Google Workspace is not connected for this NGO. Please connect Google in Settings.');
  }

  const integration = await getNgoIntegration(safeSlug);
  const drive = google.drive({ version: 'v3', auth: authClient });

  let rootFolderId = integration.documentsRootFolderId;
  let rootFolderUrl = integration.documentsRootFolderUrl;

  // 1. Verify existing stored rootFolderId
  if (rootFolderId) {
    try {
      const getRes = await drive.files.get({ fileId: rootFolderId, fields: 'id, trashed, webViewLink' });
      if (getRes.data.trashed) {
        rootFolderId = null;
      } else {
        rootFolderUrl = getRes.data.webViewLink || rootFolderUrl;
      }
    } catch (e) {
      rootFolderId = null;
    }
  }

  const isDefaultHome = safeSlug === sanitizeNgoSlug(DEFAULT_NGO);
  const homeName = ngoDisplayName || (isDefaultHome ? DEFAULT_NGO : safeSlug);
  const rootFolderName = isDefaultHome ? `Child Health Documents — ${homeName}` : `${homeName} Documents`;

  // 2. If no valid rootFolderId, search for an existing root folder
  if (!rootFolderId) {
    try {
      const quotedName = rootFolderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const listRoots = await drive.files.list({
        q: `mimeType = 'application/vnd.google-apps.folder' and (name contains 'Child Health Documents' or name = '${quotedName}') and trashed = false`,
        fields: 'files(id, name, webViewLink, createdTime)',
        spaces: 'drive'
      });
      if (listRoots.data.files && listRoots.data.files.length > 0) {
        listRoots.data.files.sort((a, b) => new Date(a.createdTime || 0) - new Date(b.createdTime || 0));
        rootFolderId = listRoots.data.files[0].id;
        rootFolderUrl = listRoots.data.files[0].webViewLink;

        // If duplicate root folders exist, consolidate subfolders into the primary one
        if (listRoots.data.files.length > 1) {
          for (let i = 1; i < listRoots.data.files.length; i++) {
            const extraRoot = listRoots.data.files[i];
            try {
              const subRes = await drive.files.list({
                q: `'${extraRoot.id}' in parents and trashed = false`,
                fields: 'files(id, name)'
              });
              for (const childItem of (subRes.data.files || [])) {
                await drive.files.update({
                  fileId: childItem.id,
                  addParents: rootFolderId,
                  removeParents: extraRoot.id,
                  fields: 'id, parents'
                });
              }
              await drive.files.update({
                fileId: extraRoot.id,
                requestBody: { trashed: true }
              });
              console.log(`[Google Drive] Merged duplicate root folder ${extraRoot.id} into ${rootFolderId}`);
            } catch (mergeErr) {
              console.warn('[Google Drive] Root merge notice:', mergeErr.message);
            }
          }
        }
      }
    } catch (e) {
      console.warn('[Google Drive] Root folder search notice:', e.message);
    }
  }

  // 3. If still not found, create a single clean root folder
  if (!rootFolderId) {
    const rootFolder = await findOrCreateFolder(authClient, rootFolderName, null);
    rootFolderId = rootFolder.id;
    rootFolderUrl = rootFolder.webViewLink;
  }

  // The editors get the whole documents tree through its root folder.
  // The root folder is shared with the staff; child folders and files inherit it.
  await ensureSpreadsheetSharing(authClient, rootFolderId, [...driveEditorsFor(safeSlug), ...(await ngoStaffEmails(safeSlug))]);

  // Save root folder ID for this NGO
  integration.documentsRootFolderId = rootFolderId;
  integration.documentsRootFolderUrl = rootFolderUrl;
  await saveNgoIntegration(safeSlug, integration);

  // 4. Find or create the child subfolder strictly inside this primary root folder
  const safeChildName = (childName || 'General Documents').trim();
  const childFolder = await findOrCreateFolder(authClient, safeChildName, rootFolderId);

  // 5. Upload or update the file in the child folder (preventing duplicate files)
  const uploadResult = await uploadFileToDrive(authClient, fileBuffer, fileName, mimeType, childFolder.id);

  return {
    success: true,
    driveFileId: uploadResult.fileId,
    driveUrl: uploadResult.webViewLink || uploadResult.webContentLink,
    webContentLink: uploadResult.webContentLink,
    childFolderId: childFolder.id,
    childFolderUrl: childFolder.webViewLink,
    rootFolderId,
    rootFolderUrl
  };
}

module.exports = {
  driveOwnerFor,
  DRIVE_EDITOR_EMAILS,
  driveEditorsFor,
  buildOAuthClient,
  getAuthUrl,
  getClientForNgo,
  getNgoIntegration,
  saveNgoIntegration,
  syncChildrenToGoogleSheets,
  pullChildrenFromGoogleSheets,
  deleteChildFromGoogleSheets,
  syncExecutiveDocToGoogleDocs,
  findOrCreateFolder,
  uploadFileToDrive,
  uploadDocumentToChildDrive,
  stopSharingWith,
  // For the tests
  writeMasterDirectory,
  masterDirectoryTable,
  masterColumnIndexes,
  INSURANCE_HEADERS
};

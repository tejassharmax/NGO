/**
 * spaceBackup.js
 * A full copy of each space's records, saved as a JSON file in the space's OWN
 * Google Drive ("<documents folder>/Ayusha backups"), so a family or home always
 * holds a complete, readable copy of its data even if it leaves Ayusha.
 *
 * - Uses the space's existing drive.file connection (no new OAuth scopes). With
 *   drive.file the app can only see files it created itself, and every backup
 *   file is also tagged with appProperties, so retention can never touch a file
 *   the family made.
 * - Aadhaar and insurance numbers are masked to the last four characters in the
 *   file (the same masking the browser gets). A decrypted ID is never written.
 * - The last KEEP_BACKUPS files are kept; older backup files the app created
 *   are deleted.
 * - lastBackupAt / lastBackupFileId are recorded in the space's integration doc.
 *
 * Deleting a space ("Delete my space") is NOT built here; it is a future item.
 */

const { MASK_CHAR, eachSensitive, mask } = require('./fieldCrypto');

const BACKUP_FOLDER_NAME = 'Ayusha backups';
const KEEP_BACKUPS = 30;
const BACKUP_FORMAT = 'ayusha-space-backup';
const BACKUP_VERSION = 1;
/** appProperties every backup file carries; retention only considers these. */
const APP_TAG = 'ayushaBackup';
const DAY_MS = 24 * 60 * 60 * 1000;

/* ─── Pure helpers (unit-tested in scripts/test-space-backup.mjs) ─── */

/** Mask every sensitive ID anywhere in a parsed value, in place. */
function deepMask(value) {
  if (Array.isArray(value)) { value.forEach(deepMask); return value; }
  if (!value || typeof value !== 'object') return value;
  eachSensitive(value, (get, set) => set(mask(get())));
  Object.keys(value).forEach(k => {
    const v = value[k];
    if (v && typeof v === 'object') deepMask(v);
  });
  return value;
}

/** True when a string looks like an unmasked stored or decrypted ID. */
function looksUnmasked(v) {
  return typeof v === 'string' && v.length > 4 && !v.includes(MASK_CHAR);
}

/**
 * The backup document for one space: every synced key parsed into real JSON,
 * with IDs masked. Throws if any ID would leave unmasked (belt and braces).
 * @param {string} slug
 * @param {string} name
 * @param {Record<string,string|null>} payload readTenant().payload
 * @param {Date} [now]
 */
function buildBackupDocument(slug, name, payload, now = new Date()) {
  const records = {};
  Object.keys(payload || {}).sort().forEach(key => {
    const raw = payload[key];
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch (e) { parsed = raw; }
    }
    records[key] = deepMask(parsed);
  });
  // Verify: no sensitive value may remain unmasked.
  let leak = false;
  (function check(v) {
    if (Array.isArray(v)) return v.forEach(check);
    if (!v || typeof v !== 'object') return;
    eachSensitive(v, get => { if (looksUnmasked(get())) leak = true; });
    Object.values(v).forEach(x => { if (x && typeof x === 'object') check(x); });
  })(records);
  if (leak) throw new Error('Backup refused: an ID was not masked');

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    space: { slug, name: name || slug },
    createdAt: now.toISOString(),
    note: 'Aadhaar and insurance numbers are masked to the last four characters. The full numbers are in your Master Directory sheet.',
    records
  };
}

/** File name for a backup, sortable by time. */
function backupFileName(slug, now = new Date()) {
  const stamp = now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
  return `ayusha-backup-${slug}-${stamp}.json`;
}

/**
 * Which existing files to delete so only the newest `keep` app-made backups of
 * this space remain. Files without the app tag, of another space, or not JSON
 * are never selected.
 * @param {{id:string, name?:string, createdTime?:string, mimeType?:string, appProperties?:object}[]} files
 * @param {{slug:string, keep?:number}} opts
 * @returns {string[]} ids to delete
 */
function selectBackupsToDelete(files, { slug, keep = KEEP_BACKUPS } = {}) {
  const ours = (files || []).filter(f => f && f.id &&
    f.appProperties && f.appProperties[APP_TAG] === '1' && f.appProperties.space === slug &&
    (!f.mimeType || f.mimeType === 'application/json') &&
    typeof f.name === 'string' && f.name.startsWith('ayusha-backup-'));
  const time = f => { const t = Date.parse(f.createdTime || ''); return Number.isFinite(t) ? t : 0; };
  ours.sort((a, b) => time(b) - time(a) || String(b.name).localeCompare(String(a.name)));
  const n = Math.max(1, Math.floor(Number(keep) || KEEP_BACKUPS));
  return ours.slice(n).map(f => f.id);
}

/** True when a space with this integration is due its daily backup. */
function isBackupDue(integration, now = Date.now()) {
  if (!integration || !integration.refresh_token || integration.tokenExpired) return false;
  const last = Date.parse(integration.lastBackupAt || '');
  return !Number.isFinite(last) || now - last >= DAY_MS - 5 * 60 * 1000;
}

/* ─── Drive work ─── */

/** The documents root folder (reused from uploads, else found/created by name). */
async function ensureBackupFolder(drive, integration, slug, name, findOrCreateFolder, authClient) {
  let rootId = integration.documentsRootFolderId || null;
  if (rootId) {
    try {
      const r = await drive.files.get({ fileId: rootId, fields: 'id, trashed' });
      if (!r.data || r.data.trashed) rootId = null;
    } catch (e) { rootId = null; }
  }
  if (!rootId) {
    const { DEFAULT_NGO } = process.env;
    const isDefault = slug === String(DEFAULT_NGO || 'ayusha-nilayam').toLowerCase();
    const rootName = isDefault ? `Child Health Documents — ${name}` : `${name} Documents`;
    rootId = (await findOrCreateFolder(authClient, rootName, null)).id;
  }
  const folder = await findOrCreateFolder(authClient, BACKUP_FOLDER_NAME, rootId);
  return { rootId, folderId: folder.id, folderUrl: folder.webViewLink || null };
}

/**
 * Back up one space now. Never deletes anything except older app-made backups.
 * @param {string} slug
 * @param {string} name
 * @param {object} [deps] injectable for tests: { getClient, drive, readPayload, loadIntegration, saveIntegration, findOrCreateFolder, now }
 * @returns {Promise<{ok:true, fileId:string, fileUrl:string|null, folderUrl:string|null, at:string, deleted:number}>}
 */
async function backupSpace(slug, name, deps = {}) {
  const oauth = deps.getClient ? null : require('./googleOAuth');
  const store = deps.loadIntegration ? null : require('./integrationStore');
  const loadIntegration = deps.loadIntegration || store.loadIntegration;
  const saveIntegration = deps.saveIntegration || store.saveIntegration;
  const getClient = deps.getClient || oauth.getClientForNgo;
  const findOrCreateFolder = deps.findOrCreateFolder || oauth.findOrCreateFolder;
  const readPayload = deps.readPayload || (async s => (await require('./dataSource').readTenant(s)).payload);
  const now = deps.now ? deps.now() : new Date();

  const integration = await loadIntegration(slug);
  if (!integration || !integration.refresh_token) {
    const e = new Error('Google Drive is not connected for this space.'); e.code = 'not-connected'; throw e;
  }
  const authClient = await getClient(slug);
  if (!authClient) { const e = new Error('Google Drive is not connected for this space.'); e.code = 'not-connected'; throw e; }
  const drive = deps.drive || require('googleapis').google.drive({ version: 'v3', auth: authClient });

  const payload = await readPayload(slug);
  const doc = buildBackupDocument(slug, name, payload, now);
  const body = JSON.stringify(doc, null, 2);

  const { rootId, folderId, folderUrl } = await ensureBackupFolder(drive, integration, slug, name || slug, findOrCreateFolder, authClient);

  const { Readable } = require('stream');
  const created = await drive.files.create({
    requestBody: {
      name: backupFileName(slug, now),
      mimeType: 'application/json',
      parents: [folderId],
      appProperties: { [APP_TAG]: '1', space: slug }
    },
    media: { mimeType: 'application/json', body: Readable.from([body]) },
    fields: 'id, webViewLink'
  });
  const fileId = created.data.id;

  // Retention: list only this folder's app-tagged files.
  let deleted = 0;
  try {
    const files = [];
    let pageToken;
    do {
      const res = await drive.files.list({
        q: `'${folderId}' in parents and trashed = false and appProperties has { key='${APP_TAG}' and value='1' }`,
        fields: 'nextPageToken, files(id, name, mimeType, createdTime, appProperties)',
        pageSize: 200,
        spaces: 'drive',
        pageToken
      });
      files.push(...((res.data && res.data.files) || []));
      pageToken = res.data && res.data.nextPageToken;
    } while (pageToken);
    // Never delete the file just written.
    for (const id of selectBackupsToDelete(files, { slug }).filter(id => id !== fileId)) {
      try { await drive.files.delete({ fileId: id }); deleted++; } catch (e) {
        console.warn('[backup] Could not remove an old backup (%s): %s', slug, e.message);
      }
    }
  } catch (e) {
    console.warn('[backup] Retention check notice (%s): %s', slug, e.message);
  }

  // Reload just before saving, so a concurrent Sheets sync is not overwritten.
  const latest = await loadIntegration(slug);
  if (latest && latest.refresh_token) {
    latest.lastBackupAt = doc.createdAt;
    latest.lastBackupFileId = fileId;
    latest.lastBackupFileUrl = created.data.webViewLink || null;
    latest.backupFolderId = folderId;
    latest.backupFolderUrl = folderUrl;
    if (!latest.documentsRootFolderId) latest.documentsRootFolderId = rootId;
    delete latest.lastBackupError;
    await saveIntegration(slug, latest);
  }

  return { ok: true, fileId, fileUrl: created.data.webViewLink || null, folderUrl, at: doc.createdAt, deleted };
}

/* ─── Daily schedule ─── */

/** Slugs of spaces with a Google connection (Firestore integrations, else the local files). */
async function listConnectedSlugs() {
  const { isFirestoreEnabled, getDb } = require('./firebaseAdmin');
  if (isFirestoreEnabled()) {
    const snap = await getDb().collection('integrations').get();
    const out = [];
    snap.forEach(d => { const v = d.data() || {}; if (v.refresh_token && !v.tokenExpired) out.push(d.id); });
    return out;
  }
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '../../data/integrations');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
}

async function spaceName(slug) {
  try {
    const { getDb, isFirestoreEnabled } = require('./firebaseAdmin');
    if (isFirestoreEnabled()) {
      const snap = await getDb().collection('ngos').doc(slug).get();
      const d = snap.exists ? snap.data() || {} : {};
      return d.name || d.displayName || slug;
    }
  } catch (e) { }
  return slug;
}

/** One pass: back up every connected space that is due. Spaces run one at a time. */
async function runDueBackups() {
  const { loadIntegration, saveIntegration } = require('./integrationStore');
  let slugs = [];
  try { slugs = await listConnectedSlugs(); } catch (e) {
    console.warn('[backup] Could not list spaces:', e.message); return;
  }
  for (const slug of slugs) {
    try {
      const integration = await loadIntegration(slug);
      if (!isBackupDue(integration)) continue;
      const result = await backupSpace(slug, await spaceName(slug));
      console.log('[backup] %s saved (%s), %d old removed', slug, result.fileId, result.deleted);
    } catch (e) {
      console.warn('[backup] %s failed: %s', slug, e.message);
      try {
        const latest = await loadIntegration(slug);
        if (latest && latest.refresh_token) {
          latest.lastBackupError = { at: new Date().toISOString(), message: String(e.message).slice(0, 200) };
          await saveIntegration(slug, latest);
        }
      } catch (e2) { }
    }
  }
}

/**
 * Start the daily schedule: a check every hour, so each space is backed up
 * about once a day. On by default in production only; DRIVE_BACKUP_SCHEDULE=on
 * or =off overrides. Local runs stay off so a laptop never writes to real Drives.
 */
function startBackupSchedule({ isProduction = false } = {}) {
  const setting = String(process.env.DRIVE_BACKUP_SCHEDULE || '').toLowerCase();
  const enabled = setting === 'on' || (setting !== 'off' && isProduction);
  if (!enabled) { console.log('[backup] Daily Drive backups are off here.'); return null; }
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runDueBackups().catch(e => console.warn('[backup] Pass failed:', e.message)).finally(() => { running = false; });
  };
  setTimeout(tick, 2 * 60 * 1000).unref();
  const timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref();
  console.log('[backup] Daily Drive backups are on.');
  return timer;
}

module.exports = {
  BACKUP_FOLDER_NAME,
  KEEP_BACKUPS,
  APP_TAG,
  deepMask,
  buildBackupDocument,
  backupFileName,
  selectBackupsToDelete,
  isBackupDue,
  backupSpace,
  runDueBackups,
  startBackupSchedule
};

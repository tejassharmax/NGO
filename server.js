process.on('uncaughtException', (err) => {
  console.error('CRITICAL: Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('CRITICAL: Unhandled Rejection at:', promise, 'reason:', reason);
});

const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
// Load .env from this folder, not the working directory: hosting panels
// (cPanel / Passenger / LiteSpeed) do not always start the app from its root.
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
// The field encryption key may sit in its own file, kept apart from the other settings.
require('dotenv').config({ path: path.join(__dirname, '.env.fieldkey'), quiet: true });
// The "Ask Ayusha" prototype's API key (sandbox only; the assistant stays off unless ASSISTANT_ENABLED=true).
require('dotenv').config({ path: path.join(__dirname, '.env.assistant'), quiet: true });

// Per-NGO OAuth Integration Module
const {
  driveOwnerFor,
  driveEditorsFor,
  buildOAuthClient,
  getAuthUrl,
  getClientForNgo,
  getNgoIntegration,
  saveNgoIntegration,
  syncChildrenToGoogleSheets: oauthSyncSheets,
  pullChildrenFromGoogleSheets: oauthPullSheets,
  deleteChildFromGoogleSheets: oauthDeleteChild,
  syncExecutiveDocToGoogleDocs,
  uploadDocumentToChildDrive,
  stopSharingWith
} = require('./js/server/googleOAuth');

// Server-side authentication (Firebase ID token + email allowlist)
const { requireAuth, requireRole, roleFor, isAuthorizedEmail, IS_PRODUCTION } = require('./js/server/auth');

// Field-level encryption of Aadhaar and insurance IDs (stored encrypted, sent masked)
const { isEncryptionReady, maskPayload, maskForClient, unmaskFromStored, storedValue } = require('./js/server/fieldCrypto');
const { audit } = require('./js/server/auditLog');

// Fail closed: in production, IDs must never be stored unencrypted.
if (IS_PRODUCTION && !isEncryptionReady()) {
  console.error('CRITICAL: FIELD_ENCRYPTION_KEY is missing or invalid. Refusing to start so IDs are never stored unencrypted.');
  process.exit(1);
}

/** Admin-only routes; a refusal is recorded in the audit log. */
const adminOnly = requireRole('Admin', req => audit(req, 'denied', { reason: 'admin-only' }));

const { createRateLimiter } = require('./js/server/rateLimiter');

// Rate Limiters. Every request counts toward siteLimiter, every /api call also
// toward apiLimiter; both count by address, so they leave room for a whole office
// opening the app at once. The limiters below them count each signed-in person.
const siteLimiter = createRateLimiter({ windowMs: 60000, max: 3000, message: 'Too many requests. Please wait a minute.' });
const apiLimiter = createRateLimiter({ windowMs: 60000, max: 1500, message: 'Too many API calls. Please wait a minute.' });
const uploadLimiter = createRateLimiter({ windowMs: 60000, max: 15, message: 'Too many document uploads. Please wait a minute.' });
const assistantLimiter = createRateLimiter({ windowMs: 60000, max: 10, message: 'Too many questions at once. Please wait a minute.' });
// Connecting a Gemini key checks it with Google; a handful of tries is plenty.
const connectLimiter = createRateLimiter({ windowMs: 10 * 60000, max: 10, message: 'Too many tries. Please wait a few minutes.' });
// Full ID numbers: 30 per 10 minutes is far above normal use; more looks like
// someone copying IDs, so it is stopped and written to the audit log.
const revealLimiter = createRateLimiter({
  windowMs: 10 * 60000, max: 30, message: 'Too many IDs revealed in a short time. Please wait a few minutes.',
  onLimit: (req) => audit(req, 'reveal-limit-reached', { limit: 30, windowMinutes: 10 })
});

const app = express();
// Don't advertise the framework (OWASP A02).
app.disable('x-powered-by');

// Render terminates TLS at its edge proxy and forwards over plain HTTP, so without
// this `req.protocol` reports "http" and `req.secure` is false for every request.
// One hop only: trusting the whole chain would let a client forge X-Forwarded-For.
// Note this deliberately does NOT affect authentication — js/server/auth.js keys
// its local-development bypass on the TCP peer address, never on a proxy header.
app.set('trust proxy', 1);

// One address for the site: "www." visitors go to the bare domain, which is the
// address registered with Google for sign-in and the Google Workspace connection.
app.use((req, res, next) => {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (/^www\./i.test(host)) {
    return res.redirect(301, `https://${host.replace(/^www\./i, '')}${req.originalUrl}`);
  }
  next();
});

app.use(siteLimiter);
app.use('/api', apiLimiter);

// Request bodies: 1 MB by default. The bulk routes (a whole space's records) take
// up to 50 MB, and only after the sign-in check, so nobody can make the server
// read a huge body without being signed in (OWASP A10, resource exhaustion).
const LARGE_BODY_ROUTES = new Set(['/api/sync', '/api/import', '/api/sheets/sync', '/api/sheets/pull', '/api/docs/sync']);
const smallJson = express.json({ limit: '1mb' });
const largeJson = express.json({ limit: '50mb' });
app.use((req, res, next) => {
  if (req.method === 'POST' && LARGE_BODY_ROUTES.has(req.path)) {
    return requireAuth(req, res, () => largeJson(req, res, next));
  }
  return smallJson(req, res, next);
});
app.use(express.urlencoded({ limit: '1mb', extended: true }));
const upload = multer({ limits: { fileSize: 15 * 1024 * 1024 } }); // Max 15MB

/**
 * The error text a browser may see. Messages the app writes itself (for example
 * "Not connected") are shown as they are; errors from Google's APIs or the
 * operating system can carry internal details, so they get a plain message.
 */
function publicMessage(err) {
  const internal = !err || err.response || err.config || err.syscall || err.errors || typeof err.code === 'number' || /^\d{3}$/.test(String(err.code || ''));
  return internal ? 'Something went wrong while talking to Google. Please try again.' : String(err.message || 'Something went wrong. Please try again.');
}

// CORS & Security Headers
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ||
  'http://localhost:3000,http://127.0.0.1:3000')
  .split(',').map(o => o.trim()).filter(Boolean);

// The retired Render site copies its browser-only records here via /api/import.
// Requests still need a valid signed-in admin token; CORS only lets the call through.
const MIGRATION_ORIGINS = ['https://ngo-4xde.onrender.com'];
MIGRATION_ORIGINS.forEach(o => { if (!ALLOWED_ORIGINS.includes(o)) ALLOWED_ORIGINS.push(o); });

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // No inline scripts at all: text typed into a record can never run as code
  // (OWASP A05). Google sign-in loads apis.google.com; report reading needs wasm.
  "script-src 'self' 'wasm-unsafe-eval' https://apis.google.com https://www.gstatic.com",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.googleapis.com https://*.google.com https://*.firebaseio.com https://*.firebaseapp.com",
  "frame-src https://*.firebaseapp.com https://accounts.google.com https://*.google.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Browser features the app never uses stay off.
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  // Google sign-in opens a popup that must be able to report back.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (req.secure) {
    // HTTPS only for 180 days. Subdomains are left out: not all of them may serve HTTPS.
    res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  }
  // Enforced Content Security Policy (it ran in report-only mode first).
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

/*
 * Static frontend. ONLY the files the browser needs are served.
 *
 * This used to be `express.static(__dirname)`, which published the whole project
 * folder: data/db.json (every child's medical record), serviceAccountKey.json
 * (Firebase admin key), data/integrations/*.json (Google refresh tokens) and the
 * server source were all downloadable by anyone, without signing in.
 */
const noCacheCode = (res, filePath) => {
  if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
};
const sendPublicFile = (relativePath) => (req, res) => {
  noCacheCode(res, relativePath);
  res.sendFile(path.join(__dirname, relativePath));
};
// Public pages anyone can open (also what Google's OAuth review reads), then the app.
app.get('/', sendPublicFile('public/home.html'));
app.get('/about', sendPublicFile('public/about.html'));
app.get('/privacy', sendPublicFile('public/privacy.html'));
app.get('/terms', sendPublicFile('public/terms.html'));
app.get(['/app', '/index.html'], sendPublicFile('index.html'));
app.get('/js/bundle.js', sendPublicFile('js/bundle.js'));
app.get('/js/preload.js', sendPublicFile('js/preload.js'));
app.get('/home-redirect.js', sendPublicFile('public/home-redirect.js'));
app.get('/google-logo.png', sendPublicFile('assets/icons/google-logo.png'));
app.use('/css', express.static(path.join(__dirname, 'css'), { etag: true, setHeaders: noCacheCode }));
app.use('/assets', express.static(path.join(__dirname, 'assets'), { etag: true }));
// Report-reading libraries (pdf.js, Tesseract), loaded only when a report is read.
app.use('/vendor', express.static(path.join(__dirname, 'vendor'), { etag: true, maxAge: '30d' }));



/* ───────────────────────────────────────────────────────
   DATABASE SYNC API

   Firestore is the primary store, namespaced per NGO at
   `ngos/{ngoSlug}/...`. The tenant is resolved server-side from the verified
   token email, never from anything the client sends.

   data/db.json remains as a fallback for when no Admin service-account key for
   the Firebase project is installed. That file is a single global blob shared by
   every admin and lives on an ephemeral disk, so it is a development
   convenience, not a deployment target.
   ─────────────────────────────────────────────────────── */
const { isFirestoreEnabled, getStatus: firestoreStatus } = require('./js/server/firebaseAdmin');
const { mergeNamespace } = require('./js/server/syncMerge');
const { currentMonthKey } = require('./js/server/monthlyRegister');
const { resolveNgoForEmail, writeSnapshot, spaceTypeFor, spaceInfoFor, renameSpace } = require('./js/server/ngoStore');
const {
  DB_FILE,
  readFileStore,
  writeFileStore,
  oneAtATime,
  readTenant
} = require('./js/server/dataSource');

const DB_DIR = path.dirname(DB_FILE);

// Ensure db directory exists
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

/**
 * The NGO whose data this request may touch. Resolved from the verified email so
 * a client cannot read another tenant's records by passing a different slug.
 * @param {import('express').Request} req
 * @returns {Promise<{slug: string, name: string}>}
 */
async function tenantFor(req) {
  const tenant = await resolveNgoForEmail(req.user && req.user.email);
  if (req && tenant) req.tenantSlug = tenant.slug;
  return tenant;
}

// GET /api/sync - Returns this NGO's entire database
app.get('/api/sync', requireAuth, async (req, res) => {
  try {
    if (!isFirestoreEnabled()) {
      return res.json(maskPayload(readFileStore()));
    }
    const tenant = await tenantFor(req);
    const { payload } = await readTenant(tenant.slug);
    // IDs leave the server masked; the full value only through /api/reveal.
    return res.json(maskPayload(payload));
  } catch (err) {
    console.error('[sync] Read failed:', err);
    return res.status(500).json({ error: 'Failed to read database' });
  }
});

// GET /api/health - Which database backend is live, and for whom
app.get('/api/health', requireAuth, async (req, res) => {
  const firestore = isFirestoreEnabled();
  let tenant = null;
  try {
    tenant = await tenantFor(req);
  } catch (e) { }
  res.json({
    backend: firestore ? 'firestore' : 'file',
    detail: firestoreStatus(),
    ngoSlug: tenant ? tenant.slug : null,
    ngoName: tenant ? tenant.name : null,
    email: req.user ? req.user.email : null
  });
});

/* ═══════════════════════════════════════════════════════
   PER-NGO GOOGLE WORKSPACE OAUTH ROUTES & ENDPOINTS
   ═══════════════════════════════════════════════════════ */

// GET /api/google/connect?ngo=<slug> -> Start OAuth flow
// This is an `<a href>` navigation, so it can't send an auth header. Instead, we
// require the user to be signed in *to the callback*, where we verify the email
// from Google's id_token matches an allowlisted admin before storing the refresh
// token. This stops random visitors from binding their Google account to your NGO.
app.get('/api/google/connect', (req, res) => {
  const ngoSlug = (req.query.ngo || 'ayusha-nilayam').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
  const authUrl = getAuthUrl(ngoSlug, req);
  res.redirect(authUrl);
});

// GET /auth/google/callback -> Exchange authorization code for refresh token
/**
 * Spreadsheets and documents the sync creates live in the Drive of whichever
 * Google account connected. They are remembered per account, so switching the
 * connection to another account and back reuses the same files instead of
 * creating a new set each time.
 */
const ACCOUNT_FILE_FIELDS = {
  sheetId: null, spreadsheetUrl: null,
  clinicalSheetId: null, clinicalSpreadsheetUrl: null, childSheetGids: {},
  monthlySheetId: null, monthlySpreadsheetUrl: null, monthlySheetGids: {},
  bloodSheetId: null, bloodSpreadsheetUrl: null, bloodSheetGids: {},
  docId: null, documentUrl: null
};

/** The connected account's file IDs, or an empty object when it has none yet. */
function accountFiles(integration) {
  const files = {};
  Object.keys(ACCOUNT_FILE_FIELDS).forEach(key => {
    const value = integration[key];
    if (value !== undefined && value !== null && !(typeof value === 'object' && Object.keys(value).length === 0)) files[key] = value;
  });
  return files;
}

/** Store the connected account's file IDs under its email before they are replaced or cleared. */
function rememberAccountFiles(integration) {
  const email = String(integration.adminEmail || '').trim().toLowerCase();
  const files = accountFiles(integration);
  if (!email || Object.keys(files).length === 0) return;
  integration.accountFiles = { ...(integration.accountFiles || {}), [email]: files };
}

app.get('/auth/google/callback', async (req, res) => {
  try {
    const code = req.query.code;
    // Reassigned below once the connecting admin's real NGO is known.
    let ngoSlug = (req.query.state || 'ayusha-nilayam').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
    if (!code) {
      return res.status(400).send('Authorization code missing from callback');
    }

    const oauthClient = buildOAuthClient(req);
    const { tokens } = await oauthClient.getToken(code);

    let adminEmail = 'Admin';
    if (tokens.id_token) {
      try {
        const payload = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64').toString());
        if (payload && payload.email) adminEmail = payload.email;
      } catch (e) { }
    }

    // Only an authorized admin may bind a Google account to this NGO.
    //
    // The allowlist is the only test. Earlier versions also accepted any address
    // merely *containing* "tejas", "sachin" or "ayusha", and accepted everyone
    // when the allowlist was empty. On localhost that was harmless; on a public
    // URL it let a stranger with a lookalike Gmail address bind their own Google
    // account to this NGO, which would then receive every synced medical record.
    const connectingEmail = String(adminEmail || '').trim().toLowerCase();
    const isAuthorized = await isAuthorizedEmail(connectingEmail);

    if (!isAuthorized) {
      console.warn(`[oauth] Refused workspace connect from non-allowlisted account: ${connectingEmail}`);
      return res.redirect('/index.html?google_error=unauthorized#/settings');
    }
    // Connecting Google Workspace is an Admin action.
    if (roleFor(connectingEmail) !== 'Admin') {
      audit({ user: { email: connectingEmail, role: roleFor(connectingEmail) }, ip: req.ip, originalUrl: req.originalUrl }, 'denied', { reason: 'staff-google-connect' });
      return res.redirect('/index.html?google_error=unauthorized#/settings');
    }


    // The NGO comes from the connecting admin's own allowlist record, not from the
    // `state` slug the browser sent, so a crafted connect link cannot file a
    // refresh token under someone else's tenant.
    const tenant = await resolveNgoForEmail(connectingEmail);
    if (tenant.slug !== ngoSlug) {
      console.warn(
        `[oauth] state slug "${ngoSlug}" does not match ${connectingEmail}'s NGO ` +
        `"${tenant.slug}"; using the account's own NGO.`
      );
    }
    ngoSlug = tenant.slug;

    // The main NGO's files live in its main admin's Drive. Another admin's Google
    // account (even an allowlisted one) is not accepted for it, so the files can
    // never end up split across two Drives. Other NGOs connect their own admin.
    const requiredOwner = driveOwnerFor(ngoSlug);
    if (requiredOwner && connectingEmail !== requiredOwner) {
      console.warn(`[oauth] Refused workspace connect from ${connectingEmail}; only ${requiredOwner} may own ${ngoSlug}'s files.`);
      return res.redirect(`/index.html?google_error=wrong_account&expected=${encodeURIComponent(requiredOwner)}#/settings`);
    }

    console.log(`[OAuth Callback] Successfully authenticated connecting admin: ${connectingEmail} for NGO: ${ngoSlug}`);

    const existing = await getNgoIntegration(ngoSlug);
    const connectingAccount = (adminEmail !== 'Admin' ? adminEmail : (connectingEmail || '')).trim().toLowerCase();
    const isSameAccount = String(existing.adminEmail || '').toLowerCase() === connectingAccount;

    // Keep the outgoing account's files, then use the connecting account's own:
    // its current ones when it is reconnecting, the ones remembered from an
    // earlier connection when it is switching back, or none (a fresh set).
    rememberAccountFiles(existing);
    const files = isSameAccount ? accountFiles(existing)
      : ((existing.accountFiles || {})[connectingAccount] || {});

    const updated = {
      ...existing,
      ...ACCOUNT_FILE_FIELDS,
      ...files,
      refresh_token: tokens.refresh_token || existing.refresh_token,
      tokenExpired: false,
      connectedAt: new Date().toISOString(),
      adminEmail: connectingAccount,
      secondaryEmail: driveEditorsFor(ngoSlug)[0] || null
    };
    await saveNgoIntegration(ngoSlug, updated);

    // Immediately create or update Google Spreadsheet in user's Drive and populate records
    try {
      const children = await readChildrenFor(tenant);
      console.log(`[OAuth Callback] Auto-syncing Google Spreadsheet in Drive for ${connectingEmail}...`);
      await oauthSyncSheets(children, ngoSlug, tenant.name);
    } catch (e) {
      console.warn('[OAuth Callback] Google Spreadsheet auto-creation warning:', e.message);
    }

    res.redirect('/index.html?google_connected=true#/settings');
  } catch (err) {
    console.error('OAuth Callback Error:', err);
    res.redirect('/index.html?google_error=true#/settings');
  }
});

// GET & POST /api/google/disconnect -> Clear stored tokens and connection for NGO
// Requires auth: this endpoint used to be open to the internet, so anyone could
// disconnect an NGO's Google Workspace. The NGO is resolved from the verified
// token, not from the query string, so one tenant cannot disconnect another.
app.all('/api/google/disconnect', requireAuth, adminOnly, async (req, res) => {
  try {
    const { slug: ngoSlug } = await tenantFor(req);
    const existing = await getNgoIntegration(ngoSlug);
    rememberAccountFiles(existing);
    delete existing.refresh_token;
    delete existing.connectedAt;
    delete existing.adminEmail;
    delete existing.sheetId;
    delete existing.spreadsheetUrl;
    delete existing.clinicalSheetId;
    delete existing.clinicalSpreadsheetUrl;
    delete existing.childSheetGids;
    delete existing.monthlySheetId;
    delete existing.monthlySpreadsheetUrl;
    delete existing.monthlySheetGids;
    delete existing.bloodSheetId;
    delete existing.bloodSpreadsheetUrl;
    delete existing.bloodSheetGids;
    delete existing.docId;
    delete existing.documentUrl;
    await saveNgoIntegration(ngoSlug, existing);

    console.log(`[Google OAuth] Disconnected Google Workspace for NGO: ${ngoSlug}`);

    if (req.method === 'POST' || req.headers['content-type'] === 'application/json' || req.headers.accept?.includes('application/json')) {
      return res.json({ success: true, message: 'Google Workspace disconnected' });
    }
    return res.redirect('/index.html?google_disconnected=true#/settings');
  } catch (err) {
    console.error('[Google OAuth] Disconnect error:', err);
    if (req.method === 'POST' || req.headers['content-type'] === 'application/json') {
      return res.status(500).json({ error: 'Failed to disconnect Google Workspace' });
    }
    return res.redirect('/index.html?google_error=true#/settings');
  }
});

/**
 * This NGO's children, from whichever backend is live. Used by the Google Sheets
 * routes that need to populate a freshly created spreadsheet.
 * @param {{slug: string}} tenant
 * @returns {Promise<object[]>}
 */
async function readChildrenFor(tenant) {
  // A failed read throws: an empty roster here would be written over the sheets.
  const { payload } = await readTenant(tenant.slug);
  return JSON.parse(payload['chm-children'] || '[]');
}

// GET /api/sheets/config -> connection state for the caller's own NGO
app.get('/api/sheets/config', requireAuth, async (req, res) => {
  const { slug: ngoSlug, name: ngoName } = await tenantFor(req);
  let integration = await getNgoIntegration(ngoSlug);

  let connected = !!(integration && integration.refresh_token);
  let tokenExpired = !!integration?.tokenExpired;

  // Validate the refresh token with Google
  if (connected && !tokenExpired) {
    try {
      const client = buildOAuthClient();
      client.setCredentials({ refresh_token: integration.refresh_token });
      await client.getAccessToken();
    } catch (e) {
      if (e.message?.includes('invalid_grant') || e.response?.data?.error === 'invalid_grant') {
        console.warn(`[Sheets Config] Refresh token expired for ${ngoSlug}`);
        tokenExpired = true;
        connected = false;
        integration.tokenExpired = true;
        await saveNgoIntegration(ngoSlug, integration);
      }
    }
  } else if (tokenExpired) {
    connected = false;
  }

  // A family space has no Monthly Checkup Register (a children's-home register).
  let spaceType, spaceName;
  try {
    ({ type: spaceType, name: spaceName } = await spaceInfoFor(ngoSlug));
  } catch (e) {
    console.warn('[Sheets Config] Space type lookup notice:', e.message);
  }
  const needsMonthly = spaceType !== 'family';

  // Auto-create/sync Student Medical Records sheet if connected but not yet generated
  if (connected && (!integration.clinicalSheetId || !integration.sheetId || (needsMonthly && !integration.monthlySheetId) || !integration.bloodSheetId)) {
    try {
      const children = await readChildrenFor({ slug: ngoSlug });
      await oauthSyncSheets(children, ngoSlug, ngoName);
      integration = await getNgoIntegration(ngoSlug); // Refresh snapshot after auto-sync
    } catch (e) {
      console.warn('[Sheets Config] Auto-sync notice:', e.message);
    }
  }

  res.json({
    connected,
    tokenExpired,
    spaceType,
    spaceName: needsMonthly ? undefined : spaceName,
    driveOwnerEmail: driveOwnerFor(ngoSlug),
    adminEmail: integration.adminEmail || null,
    secondaryEmail: integration.secondaryEmail || null,
    sheetId: integration.sheetId || null,
    spreadsheetUrl: integration.spreadsheetUrl || null,
    clinicalSheetId: integration.clinicalSheetId || null,
    clinicalSpreadsheetUrl: integration.clinicalSpreadsheetUrl || null,
    monthlySpreadsheetUrl: integration.monthlySpreadsheetUrl || null,
    monthlySheetGids: integration.monthlySheetGids || {},
    bloodSpreadsheetUrl: integration.bloodSpreadsheetUrl || null,
    bloodSheetGids: integration.bloodSheetGids || {},
    childSheetGids: integration.childSheetGids || {}
  });
});

/* ─── "Your data": a full copy of the space in its own Google Drive ─── */
const spaceBackup = require('./js/server/spaceBackup');
const backupLimiter = createRateLimiter({
  windowMs: 10 * 60000, max: 3, message: 'A backup was just made. Please wait a few minutes.',
  onLimit: (req) => audit(req, 'backup-limit-reached', { limit: 3, windowMinutes: 10 })
});
const backupsRunning = new Set();

// GET /api/data/backup -> last backup and the Drive folder for this space
app.get('/api/data/backup', requireAuth, async (req, res) => {
  try {
    const { slug } = await tenantFor(req);
    const integration = (await getNgoIntegration(slug)) || {};
    res.json({
      connected: !!integration.refresh_token && !integration.tokenExpired,
      lastBackupAt: integration.lastBackupAt || null,
      lastBackupFileUrl: integration.lastBackupFileUrl || null,
      backupFolderUrl: integration.backupFolderUrl || null,
      documentsFolderUrl: integration.documentsRootFolderUrl || null,
      lastBackupError: integration.lastBackupError ? { at: integration.lastBackupError.at } : null,
      keep: spaceBackup.KEEP_BACKUPS,
      canBackUp: req.user.role === 'Admin'
    });
  } catch (err) {
    console.warn('[backup] Status notice:', err.message);
    res.status(500).json({ error: 'Could not read the backup status.' });
  }
});

// POST /api/data/backup -> Admin: save a full copy to the space's Drive now
app.post('/api/data/backup', requireAuth, adminOnly, backupLimiter, async (req, res) => {
  let slug;
  try {
    const tenant = await tenantFor(req);
    slug = tenant.slug;
    if (backupsRunning.has(slug)) return res.status(409).json({ error: 'A backup is already running.' });
    backupsRunning.add(slug);
    audit(req, 'backup-requested', {});
    const result = await spaceBackup.backupSpace(slug, tenant.name);
    audit(req, 'backup-saved', { fileId: result.fileId, removedOld: result.deleted });
    res.json({ success: true, lastBackupAt: result.at, lastBackupFileUrl: result.fileUrl, backupFolderUrl: result.folderUrl });
  } catch (err) {
    audit(req, 'backup-failed', { reason: err.code || 'error' });
    console.warn('[backup] Manual backup failed (%s): %s', slug, err.message);
    const status = err.code === 'not-connected' ? 400 : 502;
    res.status(status).json({ error: err.code === 'not-connected' ? 'Connect Google Drive first.' : 'The backup could not be saved. Please try again later.' });
  } finally {
    if (slug) backupsRunning.delete(slug);
  }
});

// POST /api/sheets/sync
app.post('/api/sheets/sync', requireAuth, async (req, res) => {
  try {
    const { children } = req.body || {};
    const { slug: ngoSlug, name: ngoName } = await tenantFor(req);
    // The sheet keeps full IDs: replace the browser's masked values with the real ones.
    const stored = await readChildrenFor({ slug: ngoSlug });
    const result = await oauthSyncSheets(unmaskFromStored(Array.isArray(children) ? children : [], stored), ngoSlug, ngoName);
    res.json(result);
  } catch (err) {
    console.warn('Per-NGO Sheets sync notice:', err.message);
    res.json({ success: false, message: publicMessage(err) });
  }
});

// POST /api/sheets/pull
app.post('/api/sheets/pull', requireAuth, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    // A row without an ID gets FM-1234 in a family space, CH-1234 in a children's home.
    const isFamily = (await spaceTypeFor(tenant.slug)) === 'family';
    // Only a family's Admin may remove people, also by deleting their row in the sheet.
    const result = await oauthPullSheets(tenant.slug, tenant.name, { isFamily, keepMissing: isFamily && req.user.role !== 'Admin' });
    if (result && result.removedCount > 0) await endUnlistedAccess(req, tenant, result.children);
    if (result && Array.isArray(result.children)) result.children = result.children.map(maskForClient);
    res.json(result);
  } catch (err) {
    console.warn('Per-NGO Sheets pull notice:', err.message);
    res.json({ success: false, message: publicMessage(err) });
  }
});

// GET /api/docs/config -> Google Docs connection state for the caller's own NGO
app.get('/api/docs/config', requireAuth, async (req, res) => {
  const { slug: ngoSlug } = await tenantFor(req);
  const integration = await getNgoIntegration(ngoSlug);
  const connected = !!(integration && integration.refresh_token);
  res.json({
    connected,
    adminEmail: integration.adminEmail || null,
    docId: integration.docId || null,
    documentUrl: integration.documentUrl || null
  });
});

// POST /api/docs/sync
app.post('/api/docs/sync', requireAuth, async (req, res) => {
  try {
    const { reportContent } = req.body || {};
    const { slug: ngoSlug, name: ngoName } = await tenantFor(req);
    const result = await syncExecutiveDocToGoogleDocs(reportContent, ngoSlug, ngoName);
    res.json(result);
  } catch (err) {
    console.warn('Per-NGO Docs sync notice:', err.message);
    res.json({ success: false, message: publicMessage(err) });
  }
});

// POST /api/drive/upload -> Upload a child health document directly into Google Drive (organized by child name)
app.post('/api/drive/upload', requireAuth, uploadLimiter, upload.single('document'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No document file uploaded' });
    }

    const { childName, childId, docName, docType } = req.body || {};
    const { slug: ngoSlug, name: ngoName } = await tenantFor(req);

    // Ensure valid filename with proper extension
    let fileName = (docName || req.file.originalname || 'Document').trim();
    const originalExt = path.extname(req.file.originalname || '');
    if (!path.extname(fileName)) {
      if (originalExt) {
        fileName += originalExt;
      } else if (req.file.mimetype === 'application/pdf') {
        fileName += '.pdf';
      } else if (req.file.mimetype === 'image/jpeg') {
        fileName += '.jpg';
      } else if (req.file.mimetype === 'image/png') {
        fileName += '.png';
      }
    }

    const result = await uploadDocumentToChildDrive(
      ngoSlug,
      childName || 'General Documents',
      req.file.buffer,
      fileName,
      req.file.mimetype,
      ngoName
    );

    res.json(result);
  } catch (err) {
    console.warn('[API Drive Upload] Error uploading document to Google Drive:', err.message);
    res.status(500).json({ success: false, message: publicMessage(err) });
  }
});

// mergeJSONArrays and the per-key merge rules now live in js/server/syncMerge.js
// so the Firestore store and the legacy file store cannot drift apart.

// DELETE /api/children/:id - Delete a specific child from the DB and Google Sheets
app.delete('/api/children/:id', requireAuth, adminOnly, async (req, res) => {
  try {
    const childId = req.params.id;
    const { slug: ngoSlug, name: ngoName } = await tenantFor(req);
    const result = await oauthDeleteChild(childId, ngoSlug, ngoName);
    audit(req, 'delete-child', { childId, success: !!(result && result.success) });
    res.json(result);
  } catch (err) {
    console.error('[API] Error deleting child:', err);
    res.status(500).json({ success: false, message: publicMessage(err) });
  }
});

// "Ask Ayusha" assistant (prototype). Off unless ASSISTANT_ENABLED=true; answers
// only from the sources the user ticks: this space's own workbooks and
// appointments calendar (js/server/assistant/sources.js).
const assistant = require('./js/server/assistant/agent');
const assistantSources = require('./js/server/assistant/sources');
const assistantChats = require('./js/server/assistant/chatStore');
const assistantConnection = require('./js/server/assistant/connectionStore');
// Old conversations are deleted daily whether or not Ask Ayusha is switched on.
assistantChats.scheduleDailyPurge();

/**
 * Which Gemini key Ask Ayusha uses for the signed-in person's space, and whether
 * that space may connect its own (see agent.accessFor).
 */
async function assistantAccessFor(req) {
  const tenant = await tenantFor(req);
  if (!tenant) return { tenant: null, access: { enabled: false, canConnect: false, key: null, source: null } };
  const isFamily = (await spaceTypeFor(tenant.slug)) === 'family';
  const ownKey = assistant.isAssistantEnabled() ? await assistantConnection.keyFor(tenant.slug) : null;
  return { tenant, isFamily, access: assistant.accessFor({ slug: tenant.slug, isFamily, ownKey }) };
}

// Ask Ayusha answers only where the space has a key to use (its own, or the
// shared key for listed test spaces). The key is kept on the request for the
// call to Gemini and never sent to the browser.
async function assistantGate(req, res, next) {
  try {
    const { access } = await assistantAccessFor(req);
    if (!access.enabled) return res.status(404).json({ error: 'The assistant is not enabled' });
    req.assistantKey = access.key;
    next();
  } catch (err) {
    console.error('[assistant] Gate failed:', err.message);
    res.status(502).json({ error: 'The assistant could not be reached. Please try again.' });
  }
}

app.get('/api/assistant/status', requireAuth, async (req, res) => {
  try {
    const { tenant, access } = await assistantAccessFor(req);
    const connection = access.canConnect ? await assistantConnection.statusFor(tenant.slug) : { connected: false };
    res.json({
      enabled: access.enabled,
      canConnect: access.canConnect,
      connected: connection.connected,
      hint: connection.hint || null,
      usesSharedKey: access.source === 'shared',
      model: access.enabled ? assistant.MODEL : null
    });
  } catch (err) {
    console.error('[assistant] Status failed:', err.message);
    res.json({ enabled: false, canConnect: false, connected: false });
  }
});

// POST /api/assistant/connection -> connect this space's own Gemini key. Admin only.
// Body: { key, consent: true }. The key is checked with Google, stored encrypted
// (connectionStore.js), and never returned: the reply holds its last four characters.
app.post('/api/assistant/connection', requireAuth, connectLimiter, adminOnly, async (req, res) => {
  try {
    const key = typeof (req.body && req.body.key) === 'string' ? req.body.key.trim() : '';
    if (!(req.body && req.body.consent === true)) return res.status(400).json({ error: 'Tick the box to agree before connecting.' });
    if (key.length < 20 || key.length > 200 || /\s/.test(key)) return res.status(400).json({ error: 'That does not look like a Gemini key. Copy the whole key from Google AI Studio.' });
    const { tenant, access } = await assistantAccessFor(req);
    if (!access.canConnect) return res.status(403).json({ error: 'Ask Ayusha is not available for this space.' });
    const check = await assistant.checkKey(key);
    if (!check.ok) {
      return res.status(400).json({
        error: check.reason === 'invalid'
          ? 'Google did not accept this key. Copy it again from Google AI Studio and paste the whole key.'
          : 'Google could not be reached to check the key. Please try again in a minute.'
      });
    }
    await assistantConnection.save(tenant.slug, key, req.user && req.user.email);
    audit(req, 'assistant-key-connected', { hint: assistantConnection.hintOf(key) });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ connected: true, hint: assistantConnection.hintOf(key) });
  } catch (err) {
    console.error('[assistant] Connecting a key failed:', err.message);
    res.status(500).json({ error: 'The key could not be saved. Please try again.' });
  }
});

// DELETE /api/assistant/connection -> forget this space's own Gemini key. Admin only.
app.delete('/api/assistant/connection', requireAuth, adminOnly, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    await assistantConnection.remove(tenant.slug);
    audit(req, 'assistant-key-removed');
    res.json({ connected: false });
  } catch (err) {
    console.error('[assistant] Removing a key failed:', err.message);
    res.status(500).json({ error: 'The key could not be removed. Please try again.' });
  }
});

// GET /api/assistant/sources -> the sources this space offers, for the sources panel.
app.get('/api/assistant/sources', requireAuth, assistantGate, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    const isFamily = (await spaceTypeFor(tenant.slug)) === 'family';
    res.json({ sources: await assistantSources.listSources(tenant.slug, tenant.name || tenant.slug, isFamily) });
  } catch (err) {
    console.error('[assistant] Sources failed:', err.message);
    res.status(502).json({ error: 'Could not load the sources. Please try again.' });
  }
});

// POST /api/assistant -> answer one question. Body: { question, chatId?, sources? }.
// Earlier turns come from the stored conversation, never from the browser, and
// the question and its answer are saved to it (see chatStore.js).
app.post('/api/assistant', requireAuth, assistantLimiter, assistantGate, async (req, res) => {
  try {
    const { question, chatId, sources } = req.body || {};
    const text = typeof question === 'string' ? question.trim().slice(0, 2000) : '';
    if (!text) return res.status(400).json({ error: 'Ask a question' });
    const tenant = await tenantFor(req);
    const email = req.user && req.user.email;
    const isFamily = (await spaceTypeFor(tenant.slug)) === 'family';
    const known = assistantSources.definitions(isFamily).map(d => d.id);
    const chosen = Array.isArray(sources) ? known.filter(id => sources.includes(id)) : known;
    if (!chosen.length) return res.status(400).json({ error: 'Tick at least one source.' });

    let earlier = [];
    let storedId = null;
    if (chatId) {
      try {
        const chat = await assistantChats.getChat(tenant.slug, email, chatId);
        earlier = chat.messages;
        storedId = chat.id;
      } catch (err) {
        if (!(err instanceof assistantChats.ChatNotFound)) throw err;
      }
    }
    const askedAt = Date.now();
    const conversation = [...earlier.slice(-9).map(m => ({ role: m.role, text: m.text })), { role: 'user', text }];

    const spaceName = tenant.name || tenant.slug;
    const { payload } = await readTenant(tenant.slug);
    const loaded = await assistantSources.loadSources(tenant.slug, spaceName, isFamily, payload, chosen);
    const result = await assistant.ask(spaceName, loaded, conversation, req.assistantKey);

    let savedId = storedId;
    try {
      savedId = await assistantChats.appendTurn(tenant.slug, email, storedId, { text, at: askedAt }, { text: result.answer, refs: result.refs });
    } catch (err) {
      console.error('[assistant] Saving the conversation failed:', err.message);
    }
    audit(req, 'assistant-query', { sources: result.sourcesUsed, questionLength: text.length, chatId: savedId });
    return res.json({ ...result, chatId: savedId });
  } catch (err) {
    console.error('[assistant] Failed:', err.message);
    if (err.busy) return res.status(503).json({ error: 'The assistant has reached its usage limit for now. Please try again in a minute.' });
    if (err.slow) return res.status(504).json({ error: 'Gemini is taking too long to answer right now. Please try again in a few minutes.' });
    return res.status(502).json({ error: 'The assistant could not answer right now. Please try again.' });
  }
});

// Crashes in the browser, sent by the app on its own (js/server/clientErrors.js).
const clientErrors = require('./js/server/clientErrors');
const clientErrorLimiter = createRateLimiter({ windowMs: 60000, max: 20, message: 'Too many error reports.' });

app.post('/api/client-errors', requireAuth, clientErrorLimiter, async (req, res) => {
  const entry = clientErrors.cleanError(req.body);
  if (!entry) return res.status(400).json({ error: 'Nothing to record' });
  console.warn(`[client-error] v${entry.version} ${entry.page}: ${entry.message}`);
  try {
    const tenant = await tenantFor(req);
    await clientErrors.recordError(entry, { email: req.user.email, space: tenant.slug });
  } catch (err) {
    console.error('[client-error] Saving failed:', err.message);
  }
  res.json({ ok: true });
});

// The app version this server is serving, so open tabs can offer "Refresh to
// update" after a deploy. Read from index.html's bundle address once.
const SERVED_VERSION = (() => {
  try {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    return (/js\/bundle\.js\?v=([\w.-]+)/.exec(html) || [])[1] || '';
  } catch (err) {
    return '';
  }
})();

app.get('/api/version', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ version: SERVED_VERSION });
});

// Self sign-up with an invite code (js/server/signup.js). Not behind
// requireAuth: the person has no space yet. The Google token is still verified
// here, and the 7-day sign-in limit applies.
const signup = require('./js/server/signup');
const { verifyIdToken, sessionTooOld } = require('./js/server/auth');
const signupLimiter = createRateLimiter({ windowMs: 10 * 60000, max: 8, message: 'Too many tries. Please wait a few minutes.' });

// Codes come from the app's invites too, so sign-up is always open to someone
// holding a valid code.
app.get('/api/signup/status', (req, res) => {
  res.json({ open: true });
});

/** Sign-up's own sign-in check: a valid Google token, but no space needed yet. Sets req.user. */
async function signupUser(req, res, next) {
  const match = (req.headers.authorization || '').match(/^Bearer\s+(\S+)\s*$/i);
  if (!match) return res.status(401).json({ error: 'Please sign in with Google first.' });
  let user;
  try {
    user = await verifyIdToken(match[1]);
  } catch (err) {
    return res.status(401).json({ error: 'Your Google sign-in has expired. Please sign in again.' });
  }
  if (sessionTooOld(user.authTime)) return res.status(401).json({ error: 'Please sign in again.' });
  req.user = { ...user, role: null };
  next();
}

app.post('/api/signup/check', signupUser, signupLimiter, async (req, res) => {
  try {
    const result = await signup.checkCode(req.user, req.body || {});
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[signup] Check failed:', err.message);
    res.status(500).json({ error: 'Please try again.' });
  }
});

app.post('/api/signup', signupUser, signupLimiter, async (req, res) => {
  try {
    const result = await signup.createFamilySpace(req.user, req.body || {});
    audit(req, result.status === 201 ? 'signup' : 'signup-refused', { status: result.status, space: result.body.slug || null, reason: result.body.code || null });
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[signup] Failed:', err.message);
    res.status(500).json({ error: 'Your space could not be created. Please try again.' });
  }
});

// The name a family sees for its space, changed by its Admin (the pencil beside the greeting).
app.post('/api/space/name', requireAuth, adminOnly, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    if ((await spaceTypeFor(tenant.slug)) !== 'family') return res.status(403).json({ error: 'Only a family space can be renamed here.' });
    const name = signup.cleanFamilyName(req.body && req.body.name);
    if (name.length < 2) return res.status(400).json({ error: 'Please enter a name for your family space.' });
    await renameSpace(tenant.slug, name);
    audit(req, 'space-renamed', {});
    res.json({ name });
  } catch (err) {
    console.error('[space] Rename failed:', err.message);
    res.status(500).json({ error: 'The name could not be changed. Please try again.' });
  }
});

/** After a family's list is saved: whoever is no longer on it can no longer open the family or its Google files. */
async function endUnlistedAccess(req, tenant, people) {
  try {
    if ((await spaceTypeFor(tenant.slug)) !== 'family') return;
    for (const email of await signup.endUnlistedAccess(tenant, people)) {
      let files = 'unshared';
      try { await stopSharingWith(tenant.slug, email); } catch (err) { files = 'still shared'; console.warn('[space] Unsharing failed:', err.message); }
      audit(req, 'member-access-ended', { files });
    }
  } catch (err) {
    console.warn('[space] Access check failed:', err.message);
  }
}

// The signed-in person's own Ask Ayusha conversations, kept 90 days.
app.get('/api/assistant/chats', requireAuth, assistantGate, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    res.json({ chats: await assistantChats.listChats(tenant.slug, req.user && req.user.email), retentionDays: assistantChats.RETENTION_DAYS });
  } catch (err) {
    console.error('[assistant] Listing chats failed:', err.message);
    res.status(502).json({ error: 'Your conversations could not be loaded. Please try again.' });
  }
});

app.get('/api/assistant/chats/:id', requireAuth, assistantGate, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    res.json(await assistantChats.getChat(tenant.slug, req.user && req.user.email, req.params.id));
  } catch (err) {
    if (err instanceof assistantChats.ChatNotFound) return res.status(404).json({ error: 'That conversation no longer exists.' });
    console.error('[assistant] Opening a chat failed:', err.message);
    res.status(502).json({ error: 'That conversation could not be opened. Please try again.' });
  }
});

app.delete('/api/assistant/chats/:id', requireAuth, assistantGate, async (req, res) => {
  try {
    const tenant = await tenantFor(req);
    await assistantChats.deleteChat(tenant.slug, req.user && req.user.email, req.params.id);
    audit(req, 'assistant-chat-delete', { chatId: req.params.id });
    res.json({ deleted: true });
  } catch (err) {
    if (err instanceof assistantChats.ChatNotFound) return res.status(404).json({ error: 'That conversation no longer exists.' });
    console.error('[assistant] Deleting a chat failed:', err.message);
    res.status(502).json({ error: 'That conversation could not be deleted. Please try again.' });
  }
});

/* ═══════════════════════════════════════════════════════
   LOINC: which test each line of a lab report is
   Only test names and units come in; never a result or a person.
   ═══════════════════════════════════════════════════════ */

const loinc = require('./js/server/loinc');
const loincAliases = require('./js/server/loincAliasStore');

const MAX_MATCH_ITEMS = 150;
const textField = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

// POST /api/loinc/match -> candidate codes for each printed test. Body: { items: [{ name, unit }] }
app.post('/api/loinc/match', requireAuth, async (req, res) => {
  try {
    const raw = Array.isArray(req.body && req.body.items) ? req.body.items.slice(0, MAX_MATCH_ITEMS) : [];
    const items = raw.map(i => ({ name: textField(i && i.name, 80), unit: textField(i && i.unit, 20) })).filter(i => i.name);
    const tenant = await tenantFor(req);
    let remembered = new Map();
    try {
      remembered = await loincAliases.rememberedFor(tenant.slug);
    } catch (err) {
      console.warn('[loinc] Remembered names could not be read:', err.message);
    }
    res.json({ fullIndex: loinc.hasFullIndex(), results: loinc.match(items, remembered) });
  } catch (err) {
    console.error('[loinc] Match failed:', err.message);
    res.status(500).json({ error: 'The tests could not be matched. Please try again.' });
  }
});

// GET /api/loinc/search?q=vitamin d -> LOINC tests for the "Which test is this?" picker.
app.get('/api/loinc/search', requireAuth, (req, res) => {
  const q = textField(req.query && req.query.q, 80);
  res.json({ fullIndex: loinc.hasFullIndex(), results: q.length >= 2 ? loinc.search(q) : [] });
});

// POST /api/loinc/remember -> staff matched a printed name by hand; match it the same way next time.
// Body: { name, code }. The code must be a real LOINC entry.
app.post('/api/loinc/remember', requireAuth, async (req, res) => {
  try {
    const name = textField(req.body && req.body.name, 80);
    const entry = loinc.lookup(textField(req.body && req.body.code, 10));
    if (!name || !entry) return res.status(400).json({ error: 'Choose a test from the list.' });
    const tenant = await tenantFor(req);
    await loincAliases.remember(tenant.slug, name, entry, req.user && req.user.email);
    audit(req, 'loinc-remember', { code: entry.code });
    res.json({ ok: true });
  } catch (err) {
    console.error('[loinc] Remember failed:', err.message);
    res.status(500).json({ error: 'That choice could not be saved. It still applies to this report.' });
  }
});

// POST /api/reveal -> The full value of one masked ID, for a signed-in staff member.
// Every reveal is recorded in the audit log (who, which child, which field; never
// the value itself). Body: { childId, field: 'idNumber' | 'insurance', entryId? }
app.post('/api/reveal', requireAuth, revealLimiter, async (req, res) => {
  try {
    const { childId, field, entryId } = req.body || {};
    if (typeof childId !== 'string' || !['idNumber', 'insurance'].includes(field) ||
        (field === 'insurance' && typeof entryId !== 'string')) {
      return res.status(400).json({ error: 'childId and field are required' });
    }
    const tenant = await tenantFor(req);
    const children = await readChildrenFor(tenant);
    const child = children.find(c => c && c.id === childId);
    const value = child ? storedValue(child, field, entryId) : undefined;
    if (!value) return res.status(404).json({ error: 'Not found' });
    audit(req, 'reveal-id', { childId, field, entryId: entryId || null });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ value });
  } catch (err) {
    console.error('[reveal] Failed:', err.message);
    return res.status(500).json({ error: 'Could not reveal this value' });
  }
});


// POST /api/import - Add records from another deployment's backup.
// Only records missing here are added (same rules as Settings -> Restore from
// backup): nothing existing is overwritten and deleted records are not revived.
app.post('/api/import', requireAuth, adminOnly, async (req, res) => {
  try {
    const { validateBackup, planRestore } = await import('./js/core/backup.js');
    const backup = req.body || {};
    const problem = validateBackup(backup);
    if (problem) return res.status(400).json({ success: false, message: problem });

    const tenant = await tenantFor(req);
    const { plan, mergedData } = await oneAtATime(tenant.slug, async () => {
      // Full read: the import compares against every stored record, not the newest log entries.
      const { payload: serverData, index } = await readTenant(tenant.slug, { full: true });
      const plan = planRestore(serverData, backup);
      if (plan.totalAdded === 0) {
        return { plan };
      }

      const mergedData = { ...serverData, ...plan.merged };
      if (isFirestoreEnabled()) {
        await writeSnapshot(tenant.slug, mergedData, index || new Map());
      } else {
        writeFileStore(mergedData);
      }
      return { plan, mergedData };
    });
    if (plan.totalAdded === 0) return res.json({ success: true, totalAdded: 0, added: {} });

    try {
      const children = JSON.parse(mergedData['chm-children'] || '[]');
      oauthSyncSheets(children, tenant.slug, tenant.name).catch(err => {
        console.warn('[Import] Google Sheets sync notice:', err.message);
      });
    } catch (e) { }

    console.log(`[Import] ${req.user.email} added ${plan.totalAdded} record(s) from ${backup.source || 'backup'}: ${JSON.stringify(plan.added)}`);
    return res.json({ success: true, totalAdded: plan.totalAdded, added: plan.added });
  } catch (err) {
    console.error('[Import] Failed:', err);
    return res.status(500).json({ success: false, message: 'Import failed' });
  }
});

/** Spaces whose Google Sheets show their latest save, with the month they were written in: each month has its own register tab. */
const sheetsUpToDate = new Map();

// POST /api/sync - Merges and saves this NGO's database
app.post('/api/sync', requireAuth, async (req, res) => {
  try {
    const clientData = { ...(req.body || {}) };
    const tenant = await tenantFor(req);
    const saved = await oneAtATime(tenant.slug, async () => {
      const { payload: serverData, index } = await readTenant(tenant.slug);

      let serverChildren = [];
      try { serverChildren = JSON.parse(serverData['chm-children'] || '[]'); } catch (e) { }
      if (!Array.isArray(serverChildren)) serverChildren = [];

      let clientChildren = null;
      try { clientChildren = clientData['chm-children'] != null ? JSON.parse(clientData['chm-children']) : null; } catch (e) { }
      if (Array.isArray(clientChildren)) {
        // The browser holds IDs masked; put the real values back before merging.
        clientChildren = unmaskFromStored(clientChildren, serverChildren);
        clientData['chm-children'] = JSON.stringify(clientChildren);
      }

      // Only an Admin may remove a person; a Staff deletion is ignored and the person comes back.
      if (req.user.role !== 'Admin') {
        let asked = [];
        try { asked = JSON.parse(clientData['chm-deleted'] || '[]').filter(t => t && t.key === 'chm-children').map(t => String(t.recordId)); } catch (e) { }
        const childIds = serverChildren.filter(c => c && asked.includes(String(c.id))).map(c => c.id);
        if (childIds.length) audit(req, 'denied', { reason: 'staff-delete-child', childIds });
      }
      const isAdmin = req.user.role === 'Admin';
      const familyMember = !isAdmin && (await spaceTypeFor(tenant.slug)) === 'family';
      const mergedData = mergeNamespace(clientData, serverData, { canDeletePeople: isAdmin, familyMember });

      // Records are kept in Firestore only. If the write fails the browser keeps
      // its edits and retries; nothing is saved to this server's disk. The file
      // store is used only when Firestore is not configured (local development).
      let changed = true;
      if (isFirestoreEnabled()) {
        try {
          const { writes, deletes } = await writeSnapshot(tenant.slug, mergedData, index || new Map());
          changed = writes + deletes > 0;
        } catch (fsErr) {
          console.error(`[Sync] Firestore write failed: ${fsErr.message}`);
          res.status(503).json({ success: false, message: 'The database is unavailable. Your changes will be retried.' });
          return null;
        }
      } else {
        writeFileStore(mergedData);
      }
      return { mergedData, changed };
    });
    if (!saved) return;
    const { mergedData, changed } = saved;

    // Update Google Sheets in the background when they do not show the latest save
    const month = currentMonthKey();
    if (changed) sheetsUpToDate.delete(tenant.slug);
    if (sheetsUpToDate.get(tenant.slug) !== month && mergedData['chm-children']) {
      try {
        const children = JSON.parse(mergedData['chm-children']);
        if (Array.isArray(children)) {
          // Access first, so the sheets are not shared again with someone just taken off the list.
          const access = changed ? endUnlistedAccess(req, tenant, children) : Promise.resolve();
          // The tenant comes from the verified token, not the request body.
          access.then(() => oauthSyncSheets(children, tenant.slug, tenant.name)).then(result => {
            if (result && result.success) sheetsUpToDate.set(tenant.slug, month);
          }).catch(err => {
            console.warn('[Sync] Background Google Sheets auto-sync notice:', err.message);
          });
        }
      } catch (e) { }
    }

    return res.json(maskPayload(mergedData));
  } catch (err) {
    console.error('[Sync] Error merging database:', err);
    return res.status(500).json({ error: 'Failed to sync database' });
  }
});

// Central Error Handling Middleware
app.use((err, req, res, next) => {
  // Client mistakes (a body over the size limit, broken JSON) keep their 4xx status.
  const status = Number(err && (err.status || err.statusCode));
  if (status >= 400 && status < 500) {
    return res.status(status).json({ error: status === 413 ? 'This request is too large.' : 'This request could not be read.' });
  }
  console.error('[Express] Unhandled Error [%s %s]:', req.method, req.url, err.stack || err.message || err);
  res.status(500).json({ error: 'Internal Server Error', message: IS_PRODUCTION ? 'An error occurred' : err.message });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`[Server] NGO Platform running on http://localhost:${PORT}`);
  console.log(`[Server] Security & rate limiting middleware active`);
  // Touch the Admin SDK now so the active database is visible in the boot log
  // instead of only appearing on the first sync request.
  console.log(
    `[Server] Database: ${isFirestoreEnabled() ? 'Firestore (per NGO)' : 'data/db.json (fallback)'}` +
    ` — ${firestoreStatus()}`
  );
  // Once a day per connected space: a full copy into the space's own Drive.
  spaceBackup.startBackupSchedule({ isProduction: IS_PRODUCTION });
});

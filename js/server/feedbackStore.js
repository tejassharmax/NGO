/**
 * feedbackStore.js
 * Feedback from people testing the app before launch (Anirudh, 24 Nov 2026).
 * Each entry keeps what the person wrote and the context the app captured: the
 * page, app version, device and the last error. Who sent it and from which
 * space come from the verified sign-in, never from the browser.
 *
 * Stored server-side only, in the top-level "feedback" collection (the
 * Firestore rules deny browsers by default). Read by the accounts whose
 * authorized_users entry has feedbackViewer: true.
 */

const { getDb } = require('./firebaseAdmin');

const TYPES = ['bug', 'idea', 'other'];
const STATUSES = ['new', 'done'];
const MAX_MESSAGE = 2000;
const CONTEXT_FIELDS = ['route', 'version', 'userAgent', 'viewport', 'spaceType', 'online', 'theme', 'lastError', 'lastErrorAt', 'language'];
const MAX_CONTEXT_VALUE = 300;
const MAX_LIST = 200;

const text = (v, max) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim().slice(0, max) : '');

/**
 * What the browser sent, made safe to store, or { error }.
 * @returns {{type: string, message: string, context: Record<string,string>} | {error: string}}
 */
function cleanFeedback(body) {
  const b = body && typeof body === 'object' ? body : {};
  const message = text(b.message, MAX_MESSAGE);
  if (!message) return { error: 'Write what happened or what you would like.' };
  const type = TYPES.includes(b.type) ? b.type : 'other';
  const raw = b.context && typeof b.context === 'object' ? b.context : {};
  const context = {};
  CONTEXT_FIELDS.forEach(k => {
    const v = text(raw[k], MAX_CONTEXT_VALUE);
    if (v) context[k] = v;
  });
  return { type, message, context };
}

async function isViewer(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return false;
  const extra = String(process.env.FEEDBACK_VIEWERS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (extra.includes(e)) return true;
  const db = getDb();
  if (!db) return false;
  const snap = await db.collection('authorized_users').doc(e.replace(/[@.]/g, '_')).get();
  const data = snap.exists ? snap.data() || {} : {};
  return data.active === true && data.feedbackViewer === true;
}

/** @returns {Promise<string>} the new entry's id */
async function saveFeedback(entry, { email, role, spaceSlug, spaceName }) {
  const db = getDb();
  if (!db) throw new Error('Firestore is not available');
  const ref = db.collection('feedback').doc();
  await ref.set({
    id: ref.id,
    type: entry.type,
    message: entry.message,
    context: entry.context,
    email: String(email || ''),
    role: String(role || ''),
    space: String(spaceSlug || ''),
    spaceName: String(spaceName || ''),
    status: 'new',
    createdAt: new Date().toISOString()
  });
  return ref.id;
}

async function listFeedback() {
  const db = getDb();
  if (!db) return [];
  const snap = await db.collection('feedback').orderBy('createdAt', 'desc').limit(MAX_LIST).get();
  return snap.docs.map(d => d.data());
}

async function setStatus(id, status) {
  if (!STATUSES.includes(status)) throw new Error('Unknown status');
  if (!/^[A-Za-z0-9]{10,40}$/.test(String(id || ''))) throw new Error('Unknown entry');
  const ref = getDb().collection('feedback').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new Error('Unknown entry');
  await ref.update({ status, updatedAt: new Date().toISOString() });
}

module.exports = { cleanFeedback, isViewer, saveFeedback, listFeedback, setStatus, TYPES, MAX_MESSAGE };

/**
 * clientErrors.js
 * Crashes in people's browsers, sent by the app on its own (Tejas, 25 Nov 2026),
 * so the team sees bugs even when nobody presses "Report it".
 *
 * The same error on the same app version is one entry with a count, like an
 * error tracker groups them: first and last seen, the pages and devices it
 * happened on, and the spaces affected. Only the error and its context are
 * kept: the browser strips IDs and emails from the message, and no records
 * are ever sent. Stored server-side only (Firestore rules deny browsers).
 */

const crypto = require('crypto');
const { getDb } = require('./firebaseAdmin');

const MAX = { message: 300, page: 80, version: 20, device: 120 };
const MAX_LIST_ITEMS = 10;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** What the browser sent, made safe to store, or null. */
function cleanError(body) {
  const b = body && typeof body === 'object' ? body : {};
  const message = text(b.message, MAX.message);
  if (!message) return null;
  return {
    message,
    page: text(b.page, MAX.page) || '#/',
    version: text(b.version, MAX.version) || 'unknown',
    device: text(b.device, MAX.device)
  };
}

/** One entry per error message and app version. */
function groupId(entry) {
  return crypto.createHash('sha256').update(`${entry.version}\n${entry.message}`).digest('hex').slice(0, 32);
}

const addTo = (list, value) => {
  const items = Array.isArray(list) ? list : [];
  if (!value || items.includes(value)) return items;
  return [...items, value].slice(-MAX_LIST_ITEMS);
};

async function recordError(entry, { email = '', space = '' } = {}) {
  const db = getDb();
  if (!db) return;
  const ref = db.collection('clientErrors').doc(groupId(entry));
  const now = new Date().toISOString();
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const old = snap.exists ? snap.data() : null;
    tx.set(ref, {
      message: entry.message,
      version: entry.version,
      count: (old && old.count || 0) + 1,
      firstSeen: (old && old.firstSeen) || now,
      lastSeen: now,
      pages: addTo(old && old.pages, entry.page),
      devices: addTo(old && old.devices, entry.device),
      spaces: addTo(old && old.spaces, space),
      people: addTo(old && old.people, email)
    });
  });
}

module.exports = { cleanError, groupId, recordError };

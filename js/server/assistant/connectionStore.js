/**
 * assistant/connectionStore.js
 * A space's own Gemini API key, which Ask Ayusha uses for that space so the
 * family pays for (and owns) its own AI use instead of one shared key.
 *
 * Stored at assistantConnections/{space}: a top-level collection that
 * firestore.rules denies to every browser (catch-all rule), kept apart from
 * integrations/{space} because that document is rewritten in full on every
 * Google save and copied to a file on disk. The key is encrypted with the
 * field encryption key (fieldCrypto.js, AES-256-GCM) and never written to disk
 * or sent to a browser: the browser only ever sees its last four characters.
 */

const { getDb } = require('../firebaseAdmin');
const { sanitizeNgoSlug } = require('../ngoStore');
const { encrypt, decrypt, isEncryptionReady } = require('../fieldCrypto');

const COLLECTION = 'assistantConnections';
const CACHE_MS = 60 * 1000;
const cache = new Map(); // slug -> { at, value }

class ConnectionUnavailable extends Error {}

function docFor(slug) {
  const db = getDb();
  if (!db) throw new ConnectionUnavailable('The database is not available');
  return db.collection(COLLECTION).doc(sanitizeNgoSlug(slug));
}

/** Last four characters, the only part of a key ever shown. */
const hintOf = key => String(key).slice(-4);

/**
 * The space's connection, without the key.
 * @returns {Promise<{connected: boolean, hint?: string, by?: string, at?: string}>}
 */
async function statusFor(slug) {
  const d = await read(slug);
  return d ? { connected: true, hint: d.hint, by: d.by, at: d.at } : { connected: false };
}

/** The space's key in plain text, for the call to Gemini only; null when there is none. */
async function keyFor(slug) {
  const d = await read(slug);
  if (!d) return null;
  const key = decrypt(d.key);
  return key && key !== d.key ? key : null; // undecryptable (wrong FIELD_ENCRYPTION_KEY): treat as not connected
}

async function read(slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value = null;
  try {
    const snap = await docFor(slug).get();
    value = snap.exists ? snap.data() : null;
  } catch (err) {
    if (!(err instanceof ConnectionUnavailable)) throw err;
  }
  cache.set(slug, { at: Date.now(), value });
  return value;
}

/**
 * Store a key that has already been checked with Google.
 * @param {string} slug
 * @param {string} key
 * @param {string} email the Admin who connected it
 */
async function save(slug, key, email) {
  if (!isEncryptionReady()) throw new ConnectionUnavailable('Keys cannot be stored without the field encryption key');
  await docFor(slug).set({
    key: encrypt(key),
    hint: hintOf(key),
    by: String(email || '').toLowerCase(),
    at: new Date().toISOString()
  });
  cache.delete(slug);
}

async function remove(slug) {
  await docFor(slug).delete();
  cache.delete(slug);
}

module.exports = { statusFor, keyFor, save, remove, hintOf, ConnectionUnavailable, COLLECTION };

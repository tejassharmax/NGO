/**
 * loincAliasStore.js
 * The test names staff have matched to a LOINC code by hand ("Which test is
 * this?"), kept per space so the same spelling from the same lab matches by
 * itself next time. Stored at ngos/{space}/loincAliases/{id}: one document per
 * printed name, holding only the name and the code, never a result or a person.
 *
 * Only the server writes here. The space loader reads a fixed list of
 * collections (syncMerge.js COLLECTION_KEYS), so these are never sent to the
 * browser with the space's records.
 */

const crypto = require('crypto');
const { getDb } = require('./firebaseAdmin');
const { sanitizeNgoSlug } = require('./ngoStore');
const { norm } = require('./loinc');

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map(); // slug -> { at, map }

function collectionFor(slug) {
  const db = getDb();
  return db ? db.collection('ngos').doc(sanitizeNgoSlug(slug)).collection('loincAliases') : null;
}

const docId = key => crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);

/**
 * The space's remembered names.
 * @returns {Promise<Map<string, {code: string, name: string}>>} keyed by norm(printed name)
 */
async function rememberedFor(slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.map;
  const col = collectionFor(slug);
  const map = new Map();
  if (col) {
    const snap = await col.get();
    snap.forEach(doc => {
      const d = doc.data() || {};
      if (d.key && d.code) map.set(d.key, { code: d.code, name: d.name || '' });
    });
  }
  cache.set(slug, { at: Date.now(), map });
  return map;
}

/**
 * Remember that a printed name means this code in this space.
 * @param {string} slug
 * @param {string} printed the name as printed on the report
 * @param {{code: string, name: string}} entry an official LOINC entry (checked by the caller)
 * @param {string} email who chose it
 */
async function remember(slug, printed, entry, email) {
  const key = norm(printed);
  const col = collectionFor(slug);
  if (!key || !col) return false;
  await col.doc(docId(key)).set({
    key,
    printed: String(printed).slice(0, 80),
    code: entry.code,
    name: entry.name,
    by: String(email || '').toLowerCase(),
    at: new Date().toISOString()
  });
  cache.delete(slug);
  return true;
}

module.exports = { rememberedFor, remember };

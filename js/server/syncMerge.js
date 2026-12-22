/**
 * syncMerge.js
 * The merge rules for /api/sync, extracted so that every storage backend uses
 * byte-identical semantics.
 *
 * These rules were previously inlined in server.js and applied only to the
 * data/db.json file store. Firestore is now the primary backend and the file
 * store the fallback, so the rules had to live somewhere both can call. The
 * behaviour here is deliberately unchanged from the file-store version.
 */

const { sanitizePersonRecord, sanitizeHealthRecords } = require('./recordValidation');

/**
 * Every key the client packs into a sync payload, in the order it is persisted.
 * Keys prefixed `chm-` hold JSON arrays; `sample-org-` keys hold plain strings.
 */
const SYNC_KEYS = [
  'chm-children', 'chm-activity', 'chm-pending-docs', 'chm-documents', 'chm-growth',
  'chm-nutrition', 'chm-medicines', 'chm-appointments', 'chm-emergency',
  'chm-expenses', 'chm-alerts', 'chm-health-records', 'chm-deleted',
  'sample-org-name', 'sample-org-code', 'sample-org-email', 'sample-org-timezone',
  'sample-org-checkup-plan'
];

/**
 * Deletion markers. Union-merged collections cannot express a delete on their own:
 * a record missing from one device's payload looks the same as one it never had,
 * so the server copy would bring it straight back. A tombstone
 * `{ id: '<key>:<recordId>', key, recordId, deletedAt }` in `chm-deleted` says the
 * record is gone for every device.
 */
const TOMBSTONE_KEY = 'chm-deleted';

/**
 * Tombstoned record ids, grouped by collection key.
 * @param {string} tombstonesJSON
 * @returns {Map<string, Set<string>>}
 */
function tombstonesByKey(tombstonesJSON) {
  const byKey = new Map();
  let list = [];
  try { list = JSON.parse(tombstonesJSON || '[]'); } catch (e) { }
  (Array.isArray(list) ? list : []).forEach(t => {
    if (!t || !t.key || t.recordId === undefined || t.recordId === null) return;
    if (!byKey.has(t.key)) byKey.set(t.key, new Set());
    byKey.get(t.key).add(String(t.recordId));
  });
  return byKey;
}

/** Array-valued keys, i.e. everything that becomes a Firestore subcollection. */
const COLLECTION_KEYS = SYNC_KEYS.filter(k => k.startsWith('chm-'));

/** Scalar keys, which collapse into a single `settings/org` document. */
const SCALAR_KEYS = SYNC_KEYS.filter(k => !k.startsWith('chm-'));

/** Append-only logs keep only their newest LOG_CAP entries. */
const LOG_CAP = 100;
const LOG_KEYS = new Set(['chm-activity', 'chm-alerts']);

/**
 * Stable identity for an item inside a synced array.
 *
 * `id` comes first. Keying appointments on child/date/time/type meant editing any
 * of those produced a second copy, and Firestore (which stores by id) then kept
 * whichever copy was written last. The composite key survives only as a fallback
 * for legacy appointments that were saved without an id.
 * @param {object} item
 * @returns {string}
 */
function itemKey(item) {
  if (item.id) return String(item.id);
  if (item.childId && item.date && item.time && item.type) {
    return `APT_${item.childId}_${item.date}_${item.time}_${item.type}`;
  }
  return JSON.stringify(item);
}

/** When a record was last edited (ms). Records saved before this existed count as 0. */
function editedAt(item) {
  return Number(item && item.updatedAt) || 0;
}

function parseArray(raw) {
  try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}

/**
 * Union-merge two JSON arrays. On a key collision the more recently edited copy
 * wins, so a browser still holding an old copy of a record cannot undo an edit
 * made on another device. Copies with no edit time (or the same one) resolve to
 * the client, as they always have.
 * @param {string} clientJSON
 * @param {string} serverJSON
 * @param {number} [cap] keep only this many, newest first (logs)
 * @returns {string} merged JSON array
 */
function mergeJSONArrays(clientJSON, serverJSON, cap = Infinity) {
  const map = new Map();

  // Server copies go in first; a client copy replaces one unless it is older.
  parseArray(serverJSON).concat(parseArray(clientJSON)).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const key = itemKey(item);
    const current = map.get(key);
    if (current && editedAt(current) > editedAt(item)) return;
    map.set(key, item);
  });

  let result = Array.from(map.values());
  if (result.length > cap) {
    result = result.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, cap);
  }

  return JSON.stringify(result);
}

/**
 * People and documents: merged like every other list, but in the browser's order,
 * since rows can be dragged. Records only the server has go on top, where new ones are added.
 */
function mergeOrdered(clientJSON, serverJSON) {
  const order = new Map(parseArray(clientJSON).filter(Boolean).map((item, i) => [itemKey(item), i]));
  const place = item => order.get(itemKey(item)) ?? -1;
  return JSON.stringify(parseArray(mergeJSONArrays(clientJSON, serverJSON)).sort((a, b) => place(a) - place(b)));
}

/** The client's health records with their lab results checked, as JSON; anything unreadable is passed on as is. */
function sanitizedHealthRecords(raw) {
  if (raw === undefined || raw === null) return raw;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? JSON.stringify(sanitizeHealthRecords(arr)) : raw;
  } catch (e) {
    return raw;
  }
}

/**
 * Merge a client sync payload against the current server snapshot.
 *
 * Every `chm-` list is union-merged, so a record missing from the browser is never
 * taken as a deletion: only a tombstone removes one. Scalars take the client value
 * when present.
 *
 * @param {Record<string,string>} clientData raw payload from the browser
 * @param {Record<string,string>} serverData current stored snapshot
 * @param {{canDeletePeople?: boolean, familyMember?: boolean}} [options]
 *   canDeletePeople false (Staff): deletions of people are ignored.
 *   familyMember (not the family's Admin): every deletion is ignored, and so are changes to
 *   people's emails, because an email on the list lets that person sign in (signup.js).
 * @returns {Record<string,string>} the snapshot to persist and return
 */
function mergeNamespace(clientData = {}, serverData = {}, { canDeletePeople = true, familyMember = false } = {}) {
  const merged = {};
  const emails = new Map(parseArray(serverData['chm-children']).filter(Boolean).map(p => [String(p.id), p.email]));
  const keepEmail = p => (familyMember && p ? { ...p, email: emails.get(String(p.id)) || '' } : p);

  SYNC_KEYS.forEach(key => {
    if (key === 'chm-children') {
      merged[key] = mergeOrdered(JSON.stringify(parseArray(clientData[key]).map(sanitizePersonRecord).map(keepEmail)), serverData[key]);
    } else if (key === 'chm-documents') {
      merged[key] = mergeOrdered(clientData[key], serverData[key]);
    } else if (key === TOMBSTONE_KEY && familyMember) {
      merged[key] = mergeJSONArrays('[]', serverData[key]);
    } else if (key === TOMBSTONE_KEY && !canDeletePeople) {
      merged[key] = mergeJSONArrays(JSON.stringify(parseArray(clientData[key]).filter(t => t && t.key !== 'chm-children')), serverData[key]);
    } else if (key === 'chm-health-records') {
      // Lab results are checked here, as they arrive, like the people records above.
      merged[key] = mergeJSONArrays(sanitizedHealthRecords(clientData[key]), serverData[key]);
    } else if (key.startsWith('chm-')) {
      merged[key] = mergeJSONArrays(clientData[key], serverData[key], LOG_KEYS.has(key) ? LOG_CAP : undefined);
    } else if (clientData[key] !== undefined && clientData[key] !== null) {
      merged[key] = clientData[key];
    } else {
      merged[key] = serverData[key] || null;
    }
  });

  // Drop every record that any device has deleted.
  tombstonesByKey(merged[TOMBSTONE_KEY]).forEach((ids, key) => {
    if (!merged[key] || key === TOMBSTONE_KEY) return;
    try {
      const arr = JSON.parse(merged[key]);
      if (!Array.isArray(arr)) return;
      merged[key] = JSON.stringify(arr.filter(item => !(item && item.id !== undefined && ids.has(String(item.id)))));
    } catch (e) { }
  });

  return merged;
}

module.exports = {
  SYNC_KEYS,
  COLLECTION_KEYS,
  SCALAR_KEYS,
  TOMBSTONE_KEY,
  tombstonesByKey,
  mergeJSONArrays,
  mergeNamespace
};

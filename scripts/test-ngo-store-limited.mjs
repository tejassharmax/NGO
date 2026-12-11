// ngoStore: activity is read newest-first and capped; documents that were not
// loaded are never rewritten or deleted. Uses an in-memory fake Firestore.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// ---- fake Firestore -------------------------------------------------------
const store = new Map(); // 'ngos/x/activity/id' -> data
let reads = 0;
const log = { sets: [], deletes: [] };

function col(path) {
  const prefix = path + '/';
  const docsOf = () => [...store.entries()]
    .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
    .map(([p, data]) => ({ id: p.slice(prefix.length), data: () => data, exists: true }));
  const mk = (docs) => { reads += docs.length; return { docs, size: docs.length, empty: docs.length === 0, forEach: f => docs.forEach(f) }; };
  const q = (field, dir, lim) => ({
    get: async () => {
      let d = docsOf().filter(x => x.data()[field] !== undefined);
      d.sort((a, b) => dir === 'desc' ? b.data()[field] - a.data()[field] : a.data()[field] - b.data()[field]);
      return mk(lim ? d.slice(0, lim) : d);
    }
  });
  return {
    get: async () => mk(docsOf()),
    orderBy: (f, dir) => { const base = q(f, dir, 0); return { ...base, limit: n => q(f, dir, n) }; },
    doc: id => docRef(prefix + id)
  };
}
function docRef(path) {
  return {
    path,
    collection: name => col(path + '/' + name),
    get: async () => { const d = store.get(path); reads += d ? 1 : 0; return { exists: !!d, data: () => d }; }
  };
}
const fakeDb = {
  collection: name => ({ doc: id => docRef(name + '/' + id) }),
  batch: () => {
    const ops = [];
    return {
      set: (ref, data, opt) => ops.push(['set', ref, data, opt]),
      delete: ref => ops.push(['delete', ref]),
      commit: async () => ops.forEach(([t, ref, data, opt]) => {
        if (t === 'set') { log.sets.push(ref.path); store.set(ref.path, opt && opt.merge ? { ...(store.get(ref.path) || {}), ...data } : data); }
        else { log.deletes.push(ref.path); store.delete(ref.path); }
      })
    };
  }
};

const admin = require('../js/server/firebaseAdmin.js');
admin.getDb = () => fakeDb;

const ngo = require('../js/server/ngoStore.js');
const { readSnapshot, writeSnapshot, clearSnapshotMemoryCache } = ngo;

// ---- a space shaped like Ayusha Nilayam: 303 activity docs ----------------
const SLUG = 'test-home';
const N = 303;
const BASE = 1_700_000_000_000;
// newest first: position 0 is newest. Docs 0..99 carry fresh _seq, the rest stale low _seq.
for (let i = 0; i < N; i++) {
  const item = { id: 'a' + i, type: 'checkup', subject: 's' + i, description: 'd' + i, timestamp: BASE - i * 1000 };
  store.set(`ngos/${SLUG}/activity/a${i}`, { ...item, _seq: i % 120 });
}
for (let i = 0; i < 69; i++) store.set(`ngos/${SLUG}/alerts/al${i}`, { id: 'al' + i, type: 'x', timestamp: BASE - i, _seq: i });
for (let i = 0; i < 20; i++) store.set(`ngos/${SLUG}/children/c${i}`, { id: 'c' + i, name: 'Kid ' + i, _seq: i });

const activityKeys = () => [...store.keys()].filter(k => k.startsWith(`ngos/${SLUG}/activity/`));

// 1. only the newest 200 activity docs are read
reads = 0;
const { payload, index } = await readSnapshot(SLUG, true);
const loaded = JSON.parse(payload['chm-activity']);
assert.equal(loaded.length, 200, 'activity read is capped at 200');
assert.equal(index.get('chm-activity').size, 200);
assert.ok(loaded.every(a => a.timestamp > BASE - 200 * 1000), 'the loaded docs are the newest 200');
assert.equal(reads, 200 + 69 + 20 + 0, 'reads: 200 activity + all other docs');

// 2. a sync that adds one activity entry must not delete or rewrite unloaded docs
const fresh = { id: 'anew', type: 'checkup', subject: 'new', description: 'new', timestamp: BASE + 5000 };
const { mergeNamespace } = require('../js/server/syncMerge.js');
const merged = mergeNamespace({ 'chm-activity': JSON.stringify([fresh]) }, payload);
log.sets.length = 0; log.deletes.length = 0;
const unloadedBefore = new Map();
for (let i = 200; i < N; i++) unloadedBefore.set(`ngos/${SLUG}/activity/a${i}`, JSON.stringify(store.get(`ngos/${SLUG}/activity/a${i}`)));
await writeSnapshot(SLUG, merged, index);
assert.equal(log.deletes.length, 0, 'no document deleted');
assert.equal(log.sets.filter(p => p.includes('/activity/')).length, 1, 'only the new activity doc is written');
assert.equal(log.sets.length, 2, 'new doc + tenant stamp');
assert.equal(activityKeys().length, N + 1, 'nothing lost, one added');
for (const [path, json] of unloadedBefore) {
  assert.equal(JSON.stringify(store.get(path)), json, path + ' untouched');
  assert.ok(!log.sets.includes(path), path + ' not rewritten');
}

// 3. the cache serves the next load with zero reads
reads = 0;
await readSnapshot(SLUG);
assert.equal(reads, 0, 'cached load costs no reads');

// 4. tombstones still delete a record that was not loaded
clearSnapshotMemoryCache(SLUG);
const r2 = await readSnapshot(SLUG);
const target = 'a250';
const m2 = mergeNamespace({ 'chm-deleted': JSON.stringify([{ id: 'chm-activity:' + target, key: 'chm-activity', recordId: target, deletedAt: 1 }]) }, r2.payload);
log.deletes.length = 0;
await writeSnapshot(SLUG, m2, r2.index);
assert.deepEqual(log.deletes, [`ngos/${SLUG}/activity/${target}`], 'only the tombstoned record is deleted');

// 5. old data with no timestamp field: falls back to the full read, nothing lost
const SLUG2 = 'old-home';
for (let i = 0; i < 10; i++) store.set(`ngos/${SLUG2}/activity/o${i}`, { type: 't', subject: 's' + i, _seq: i });
const old = await readSnapshot(SLUG2, true);
assert.equal(JSON.parse(old.payload['chm-activity']).length, 10, 'fallback reads everything');

// 6. full option reads every document and does not touch the cache
clearSnapshotMemoryCache(SLUG);
const full = await readSnapshot(SLUG, false, { full: true });
assert.equal(JSON.parse(full.payload['chm-activity']).length, N, "304 docs minus the one tombstoned");

console.log('ngoStore limited reads: checks passed');

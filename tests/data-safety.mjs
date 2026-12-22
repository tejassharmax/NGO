// Records must never be lost: the merge rules, the browser's sync and the sign-up limit.
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
const require = createRequire(import.meta.url);
const { mergeNamespace } = require('../js/server/syncMerge.js');
const J = JSON.stringify, P = JSON.parse;
const ids = (data, key = 'chm-children') => P(data[key]).map(x => x.id).join();
const pass = name => console.log(`PASS ${name}`);

const server = {
  'chm-children': J([{ id: 'A', name: 'Asha', weight: '20', updatedAt: 200 }, { id: 'B', name: 'Bina', updatedAt: 100 }]),
  'chm-documents': J([{ id: 'D1' }, { id: 'D2' }])
};
assert.equal(ids(mergeNamespace({ 'chm-children': '[]' }, server)), 'A,B');
pass('an empty roster deletes nobody');
const stale = mergeNamespace({ 'chm-children': J([{ id: 'A', weight: '10', updatedAt: 100 }]), 'chm-documents': J([{ id: 'D2' }]) }, server);
assert.equal(P(stale['chm-children']).find(c => c.id === 'A').weight, '20');
assert.equal(ids(stale).split(',').sort().join(), 'A,B');
assert.equal(ids(stale, 'chm-documents'), 'D1,D2');
pass('an old tab neither deletes nor undoes newer work');
assert.equal(ids(mergeNamespace({ 'chm-children': J([{ id: 'B' }, { id: 'A' }]) }, server)), 'B,A');
pass('dragged rows keep their order');
assert.equal(P(mergeNamespace({ 'chm-growth': J([{ id: 'G', childName: 'Tejas Sharma' }]) }, server)['chm-growth']).length, 1);
pass('no name is filtered out');
const many = Array.from({ length: 130 }, (_, i) => ({ id: `P${i}`, type: 'Checkup', timestamp: i + 1 }));
const capped = mergeNamespace({ 'chm-appointments': J(many), 'chm-activity': J(many) }, server);
assert.equal(P(capped['chm-appointments']).length, 130);
assert.equal(P(capped['chm-activity']).length, 100);
pass('only logs are capped at 100');
const tomb = { 'chm-deleted': J([{ id: 'chm-children:A', key: 'chm-children', recordId: 'A' }]) };
assert.equal(ids(mergeNamespace(tomb, server)), 'B');
assert.equal(ids(mergeNamespace(tomb, server, { canDeletePeople: false })), 'A,B');

// A family member who is not the Admin: edits are kept, deletions and emails (who may sign in) are not.
const fam = { 'chm-children': J([{ id: 'A', email: 'a@x.com', weight: '50' }]), 'chm-documents': J([{ id: 'D1' }]), 'chm-deleted': J([]) };
const asMember = mergeNamespace({
  'chm-children': J([{ id: 'A', email: 'evil@x.com', weight: '51' }, { id: 'N', email: 'evil@x.com' }]),
  'chm-documents': '[]',
  'chm-deleted': J([{ id: 'chm-documents:D1', key: 'chm-documents', recordId: 'D1' }, { id: 'chm-children:A', key: 'chm-children', recordId: 'A' }])
}, fam, { canDeletePeople: false, familyMember: true });
const byId = Object.fromEntries(P(asMember['chm-children']).map(p => [p.id, p]));
assert.deepEqual([byId.A.weight, byId.A.email, byId.N.email], ['51', 'a@x.com', '']);
assert.deepEqual([P(asMember['chm-documents']).length, P(asMember['chm-deleted']).length], [1, 0]);
pass('only an Admin can delete a person');

// A failed database read must stop the action, not look like "no records".
const load = (path, exports) => { require.cache[require.resolve(path)] = { exports, loaded: true, id: path }; };
load('../js/server/firebaseAdmin', { isFirestoreEnabled: () => true, getDb: () => ({ collection: () => { throw new Error('down'); } }), getAuth: () => null });
const { readTenantArrays } = require('../js/server/dataSource.js');
await assert.rejects(readTenantArrays('x', ['chm-children']), /down/);
pass('a failed read throws');

// The limiter counts people, not the office they share.
const { createRateLimiter } = require('../js/server/rateLimiter.js');
const limiter = createRateLimiter({ windowMs: 60000, max: 2 });
const hit = email => new Promise(resolve => {
  const res = { setHeader() {}, append() {}, status: code => ({ json: () => resolve(code) }), headersSent: false };
  limiter({ ip: '10.0.0.1', user: { email }, app: { get: () => false }, headers: {} }, res, () => resolve(200));
});
const warn = console.warn; console.warn = () => {};
assert.deepEqual([await hit('a@x'), await hit('a@x'), await hit('a@x'), await hit('b@x')], [200, 200, 429, 200]);
console.warn = warn;
pass('limits are counted per account');

// The browser: opening the app while the server is down must not upload an empty roster.
const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
Object.assign(globalThis, { sessionStorage: store(), localStorage: store(), window: { location: { host: 'test' } } });
let up = false, db = server;
globalThis.fakeApi = async (path, { method, body } = {}) => {
  if (!up) return { ok: false, status: 503 };
  if (method === 'POST') db = mergeNamespace(P(body), db);
  return { ok: true, status: 200, json: async () => db };
};
const fake = code => ({ url: `data:text/javascript,${code}`, shortCircuit: true });
registerHooks({
  resolve: (spec, ctx, next) => spec.endsWith('/apiClient.js') ? fake('export const apiFetch=(...a)=>fakeApi(...a)')
    : spec.endsWith('/utils.js') ? fake('export const showProgressBar=()=>{},hideProgressBar=()=>{},todayLocal=()=>"2026-12-20"') : next(spec, ctx)
});
const app = await import('../js/core/storage.js');
console.warn = () => {};
assert.equal(await app.hydrateFromServer(), false);
assert.equal(app.getChildren().length, 0);
up = true;
await app.syncWithServer();
assert.equal(ids(db), 'A,B');
pass('a server outage wipes nothing');
await app.hydrateFromServer();
app.deleteChild('B');
app.deleteUploadedDoc('D1');
await app.syncWithServer();
assert.equal(ids(db), 'A');
assert.equal(ids(db, 'chm-documents'), 'D2');
assert.ok(app.usedPersonIds().includes('B'));
pass('deletions still work, and a deleted ID is not reused');
assert.throws(() => app.addUploadedDoc('scan', 'Asha', 'x'.repeat(app.MAX_INLINE_FILE + 1)));
pass('a file too large for the record is refused');
const flags = (appt, hb) => {
  sessionStorage.setItem('chm-appointments', J([{ childId: 'A', status: 'Upcoming', date: appt }]));
  sessionStorage.setItem('chm-health-records', J([{ childId: 'A', date: '2026-01-01', hemoglobin: '13' }, { childId: 'A', date: '2026-12-01', hemoglobin: hb }]));
  return app.healthStatus({ id: 'A' }).flags.join();
};
assert.equal(flags('2026-12-20', '12'), '');
assert.equal(flags('2026-12-19', '10'), 'Anemia risk,Overdue checkup');
pass("today's visit is not overdue; the newest haemoglobin sets the flag");
process.exit(0);

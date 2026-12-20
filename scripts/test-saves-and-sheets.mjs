// Saves in one space run one at a time, and the master sheet is never emptied or
// misread. Runs the real server code against a fake Firestore and a fake Google.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const J = JSON.stringify;
console.log = (log => text => { if (String(text).startsWith('PASS')) log(text); })(console.log);
console.warn = () => {};

const data = new Map(); // path -> document
const wait = () => new Promise(r => setTimeout(r, 2));
const doc = path => ({
  path, collection: name => col(`${path}/${name}`), delete: async () => data.delete(path),
  get: async () => { await wait(); return { exists: data.has(path), data: () => data.get(path) }; }
});
const col = path => {
  const get = async () => {
    await wait();
    const docs = [...data.keys()].filter(k => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'))
      .map(k => ({ id: k.slice(path.length + 1), ref: doc(k), data: () => ({ ...data.get(k) }) }));
    return { docs, empty: !docs.length, forEach: f => docs.forEach(f) };
  };
  return { get, doc: id => doc(`${path}/${id}`), orderBy: () => ({ limit: () => ({ get }) }), where: () => ({ get: async () => ({ empty: true }) }) };
};
const batch = () => {
  const ops = [];
  return {
    set: (ref, value, opt) => ops.push(() => data.set(ref.path, opt && opt.merge ? { ...data.get(ref.path), ...value } : value)),
    delete: ref => ops.push(() => data.delete(ref.path)),
    commit: async () => { await wait(); ops.forEach(op => op()); }
  };
};
const mock = (path, exports) => { require.cache[require.resolve(path)] = { exports, loaded: true }; };
mock('../js/server/firebaseAdmin', { getDb: () => ({ collection: col, batch }), getAuth: () => null, isFirestoreEnabled: () => true });
mock('../js/server/integrationStore', { loadIntegration: async () => ({ refresh_token: 'x', sheetId: 'S' }), saveIntegration: async () => true });

let rows = [], calls = [], clearFails = false;
const values = {
  get: async () => ({ data: { values: rows } }),
  update: async ({ requestBody }) => { calls.push('write'); rows = requestBody.values; },
  batchClear: async ({ requestBody }) => { calls.push(requestBody.ranges); if (clearFails) throw new Error('exceeds grid limits'); }
};
const { google } = require('googleapis');
google.sheets = () => ({ spreadsheets: { values } });
google.auth.OAuth2 = class { setCredentials() {} on() {} async getAccessToken() {} };

const { mergeNamespace } = require('../js/server/syncMerge');
const { writeSnapshot } = require('../js/server/ngoStore');
const { oneAtATime, readTenant } = require('../js/server/dataSource');
const oauth = require('../js/server/googleOAuth');
const save = body => oneAtATime('t', async () => {
  const { payload, index } = await readTenant('t');
  await writeSnapshot('t', mergeNamespace(body, payload), index);
});
const seen = async () => JSON.parse((await readTenant('t')).payload['chm-children']).map(c => c.id).sort().join();

const A = { id: 'CH-1', name: 'Asha' }, B = { id: 'CH-2', name: 'Bina' };
await save({ 'chm-children': J([A]) });
await Promise.all([save({ 'chm-children': J([A, B]) }), save({ 'chm-children': J([A]), 'chm-growth': J([{ id: 'G1' }]) })]);
assert.equal(await seen(), 'CH-1,CH-2');
console.log('PASS two saves at once keep both changes');
await assert.rejects(oneAtATime('t', async () => { throw new Error('x'); }));
await save({});
console.log('PASS a failed save does not block the next one');

const table = oauth.masterDirectoryTable([A, B], false);
clearFails = true;
await oauth.writeMasterDirectory(google.sheets(), 'S', table);
assert.deepEqual(calls, ['write', ['Sheet1!A4:Z5000', 'Sheet1!Y1:Z5000']]);
console.log('PASS the sheet is written before old cells are cleared, and a refused clear is no failure');

await oauth.deleteChildFromGoogleSheets('CH-2', 't', 'T');
await save({ 'chm-deleted': J([{ id: 'chm-children:CH-2', key: 'chm-children', recordId: 'CH-2' }]) });
assert.equal(await seen(), 'CH-1');
rows = table; // someone puts Bina's row back, and adds a person without an ID
rows.push(Object.assign([...table[1]], { 0: '', 1: 'Chitra' }));
const pulled = await oauth.pullChildrenFromGoogleSheets('t', 'T');
assert.equal(pulled.skippedCount, 1);
assert.match(pulled.message, /1 new record\(s\) imported.*deleted in the app/);
await save({});
assert.deepEqual(JSON.parse((await readTenant('t')).payload['chm-children']).map(c => c.name).sort(), ['Asha', 'Chitra']);
console.log('PASS a deleted person is not re-imported from the sheet; new rows are');
process.exit(0);

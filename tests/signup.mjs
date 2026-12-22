// Tests for js/server/signup.js checks that run without a database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const docs = new Map();
const ref = path => ({ path, get: async () => snap(path), listCollections: async () => [...docs.keys()].filter(k => k.startsWith(`${path}/`)), collection: name => col(`${path}/${name}`), update: async data => docs.set(path, { ...docs.get(path), ...data }) });
const snap = path => ({ exists: docs.has(path), data: () => docs.get(path), ref: ref(path) });
const col = path => ({
  doc: id => ref(`${path}/${id}`),
  where: (field, op, value) => {
    const query = { limit: () => query, get: async () => {
      const found = [...docs.keys()].filter(k => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/') && docs.get(k)[field] === value).map(snap);
      return { docs: found, empty: !found.length };
    } };
    return query;
  }
});
let db = { collection: () => ({ doc: () => ({}) }) };
require.cache[require.resolve('../js/server/firebaseAdmin.js')] = { exports: { getDb: () => db, getAuth: () => null }, loaded: true };
const signup = require('../js/server/signup.js');

process.env.SIGNUP_CODES = '';
assert.equal(signup.signupEnabled(), false, 'off with no codes');
let r = await signup.createFamilySpace({ email: 'a@b.c', emailVerified: true }, { familyName: 'Rao Family', code: 'x' });
assert.equal(r.status, 403, 'unknown code refused when no server codes are set');

process.env.SIGNUP_CODES = 'SHAKTI-2027, short ,ABCDEFGH';
assert.equal(signup.signupEnabled(), true);
assert.equal(signup.codeIsValid('SHAKTI-2027'), true);
assert.equal(signup.codeIsValid(' ABCDEFGH '), true);
assert.equal(signup.codeIsValid('short'), false, 'codes under 6 characters are ignored');
assert.equal(signup.codeIsValid('shakti-2027'), false, 'case matters');
assert.equal(signup.codeIsValid(''), false);

r = await signup.createFamilySpace({ email: 'a@b.c', emailVerified: false }, { familyName: 'Rao Family', code: 'SHAKTI-2027' });
assert.equal(r.status, 403, 'unverified email refused');
r = await signup.createFamilySpace({ email: 'a@b.c', emailVerified: true }, { familyName: 'Rao Family', code: 'wrong-code' });
assert.equal(r.body.code, 'bad-code');
r = await signup.createFamilySpace({ email: 'a@b.c', emailVerified: true }, { familyName: ' <> ', code: 'SHAKTI-2027' });
assert.equal(r.status, 400, 'empty name refused');

assert.equal(signup.cleanFamilyName('  Sharma   Family, Pune!! <script>'), 'Sharma Family, Pune script');
assert.equal(signup.cleanFamilyName('x'.repeat(100)).length, 60);
assert.equal(signup.newSlug('Rao Family'), 'rao-family');

// Without a code, a new Google account gets its own family space, named after them.
db = {
  collection: col,
  runTransaction: async work => work({ get: async r => snap(r.path), set: (r, data) => docs.set(r.path, data) })
};
docs.set('ngos/ayusha-nilayam/children/CH-1', {}); // a home, with no root document
docs.set('authorized_users/staff_home_org', { email: 'staff@home.org', ngo: 'Ayusha Nilayam', role: 'Staff', active: true });
docs.set('authorized_users/left_home_org', { email: 'left@home.org', ngo: 'Ayusha Nilayam', active: false });
const join = (email, name) => signup.createFamilySpace({ email, name, emailVerified: true }, {});
r = await join('a1@x.com', 'Asha Rao');
assert.deepEqual([r.status, r.body.name, r.body.slug], [201, 'Asha Rao Family', 'asha-rao-family']);
assert.deepEqual([docs.get('ngos/asha-rao-family').type, docs.get('authorized_users/a1_x_com').role], ['family', 'Admin']);
assert.equal((await join('a2@x.com', 'Asha Rao')).body.slug, 'asha-rao-family-2', 'same name, separate space');
assert.equal((await join('a3@x.com', '')).body.name, 'a3 Family', 'no name: from the email');
const hindi = [];
for (let i = 0; i < 8; i++) hindi.push((await join(`h${i}@x.com`, 'आशा')).body.slug);
assert.equal(new Set(hindi).size, 8, 'names without Latin letters still get separate spaces');
assert.equal((await join('n@x.com', 'Ayusha Nilayam')).body.slug, 'ayusha-nilayam-family', 'never the home itself');
for (const email of ['staff@home.org', 'left@home.org', 'a1@x.com']) {
  const before = JSON.stringify([...docs]);
  assert.equal((await join(email, 'Someone')).body.code, 'exists', `${email} keeps the space it has`);
  assert.equal(JSON.stringify([...docs]), before, 'and nothing is written');
}
r = await signup.createFamilySpace({ email: 'z@x.com', name: 'Z', emailVerified: false }, {});
assert.equal(r.status, 403, 'unverified email gets nothing');

// Someone on a family's list chooses: open that family, or start their own.
docs.set('ngos/pandya-family', { name: 'Pandya Family', displayName: 'The Pandyas', type: 'family' });
docs.set('ngos/pandya-family/children/FM-1', { email: 'asha@x.com' });
docs.set('ngos/pandya-family/children/FM-2', { email: 'staff@home.org' });
docs.set('ngos/ayusha-nilayam/children/CH-2', { email: 'kid@x.com' });
const first = (email, body = {}) => signup.createFamilySpace({ email, name: 'Asha', emailVerified: true }, body);
r = await first('asha@x.com');
assert.deepEqual([r.status, r.body.code, r.body.families], [409, 'listed', [{ name: 'Pandya Family', label: 'The Pandyas' }]]);
assert.equal(docs.has('authorized_users/asha_x_com'), false, 'nothing happens before they choose');
assert.equal((await signup.createFamilySpace({ email: 'asha@x.com', emailVerified: false }, { join: 'Pandya Family' })).status, 403, 'only the verified owner of the email');
assert.equal((await first('stranger@x.com', { join: 'Pandya Family' })).body.code, 'not-listed', 'a name alone opens nothing');
assert.equal((await first('staff@home.org', { join: 'Pandya Family' })).body.code, 'exists', 'home staff stay in their home');
assert.equal((await first('kid@x.com')).body.kind, 'family', "a children's home is never offered");
r = await first('asha@x.com', { join: 'Pandya Family' });
assert.deepEqual([r.status, r.body.slug], [201, 'pandya-family'], 'found by its first name, not the one on screen');
assert.deepEqual([docs.get('authorized_users/asha_x_com').ngo, docs.get('authorized_users/asha_x_com').role], ['Pandya Family', 'Staff']);

// Off the list, out of the family. The Admin and everyone still listed stay.
const family = { slug: 'pandya-family', name: 'Pandya Family' };
docs.set('authorized_users/owner_x_com', { email: 'owner@x.com', ngo: 'Pandya Family', role: 'Admin', active: true, addedBy: 'auto' });
assert.deepEqual(await signup.endUnlistedAccess(family, [{ email: 'Asha@x.com ' }]), []);
assert.deepEqual(await signup.endUnlistedAccess(family, [{ email: '' }, null]), ['asha@x.com']);
assert.deepEqual([docs.get('authorized_users/asha_x_com').active, docs.get('authorized_users/owner_x_com').active], [false, true]);
assert.ok(docs.has('authorized_users/asha_x_com'), 'switched off, not deleted: no entry would mean the default home');
docs.delete('ngos/pandya-family/children/FM-1');
assert.equal((await first('asha@x.com')).body.kind, 'family');
assert.deepEqual([docs.get('authorized_users/asha_x_com').active, docs.get('authorized_users/asha_x_com').role], [true, 'Admin'], 'and free to start their own space');

docs.set('ngos/pandya-family/children/FM-3', { email: 'ravi@x.com' });
assert.equal((await first('ravi@x.com', { own: true })).body.kind, 'family', 'or to choose their own from the start');
console.log('signup: checks passed');

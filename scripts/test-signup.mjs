// Tests for js/server/signup.js checks that run without a database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const docs = new Map();
const ref = path => ({ path, get: async () => snap(path), listCollections: async () => [...docs.keys()].filter(k => k.startsWith(`${path}/`)) });
const snap = path => ({ exists: docs.has(path), data: () => docs.get(path) });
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
  collection: name => ({ doc: id => ref(`${name}/${id}`) }),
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
console.log('signup: checks passed');

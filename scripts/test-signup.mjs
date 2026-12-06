// Tests for js/server/signup.js checks that run without a database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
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
console.log('signup: checks passed');

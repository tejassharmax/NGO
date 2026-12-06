// Tests for js/server/invites.js parts that need no database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const inv = require('../js/server/invites.js');

assert.equal(inv.normalizeCode('k7qm-3xpa'), 'K7QM3XPA');
assert.equal(inv.normalizeCode(' K7QM 3XPA '), 'K7QM3XPA');
assert.equal(inv.normalizeCode('K7QM3XP'), '', 'too short');
assert.equal(inv.normalizeCode('K7QM3XP0'), '', '0 is not in the alphabet');
assert.equal(inv.normalizeCode('SHAKTI-2027'), '', 'server codes are not invite codes');
assert.equal(inv.displayCode('K7QM3XPA'), 'K7QM-3XPA');

const now = Date.parse('2026-12-06T10:00:00Z');
const ok = { kind: 'join', expiresAt: '2026-12-13T10:00:00Z', uses: 0, maxUses: 1, revoked: false };
assert.equal(inv.inviteProblem(ok, now), '');
assert.match(inv.inviteProblem({ ...ok, revoked: true }, now), /cancelled/);
assert.match(inv.inviteProblem({ ...ok, expiresAt: '2026-12-06T09:59:59Z' }, now), /expired/);
assert.match(inv.inviteProblem({ ...ok, uses: 1 }, now), /already been used/);
assert.equal(inv.inviteProblem({ ...ok, kind: 'family', maxUses: 10, uses: 9 }, now), '');
assert.match(inv.inviteProblem(null, now), /not right/);
assert.equal(inv.USES.join, 1);
assert.equal(inv.USES.family, 10);
console.log('invites: checks passed');

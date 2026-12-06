/**
 * invites.js (server)
 * Invite codes made by a family's Admin (Settings → Invite people):
 *   'join'    one person joins this family's space, as Admin or Staff (1 use)
 *   'family'  other families each create their own space (up to 10 uses)
 * Codes last 7 days and can be revoked. They are stored at invites/{CODE},
 * a top-level collection the Firestore rules close to every browser, so only
 * this server reads or writes them.
 */

const crypto = require('crypto');
const { getDb } = require('./firebaseAdmin');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const USES = { join: 1, family: 10 };
const MAX_ACTIVE_PER_SPACE = 20;
const ROLES = ['Admin', 'Staff'];

/** "k7qm 3xpa", "K7QM-3XPA" → "K7QM3XPA"; '' when it cannot be a code. */
function normalizeCode(value) {
  const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 8 && [...code].every(c => ALPHABET.includes(c)) ? code : '';
}

/** "K7QM3XPA" → "K7QM-3XPA", as people see it. */
function displayCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function newCode() {
  const bytes = crypto.randomBytes(8);
  return [...bytes].map(b => ALPHABET[b % ALPHABET.length]).join('');
}

/** Why an invite can no longer be used, or '' when it can. */
function inviteProblem(data, now = Date.now()) {
  if (!data) return 'That invite code is not right.';
  if (data.revoked) return 'This invite was cancelled. Ask for a new one.';
  if (Date.parse(data.expiresAt) <= now) return 'This invite has expired. Ask for a new one.';
  if ((data.uses || 0) >= (data.maxUses || 1)) return 'This invite has already been used. Ask for a new one.';
  return '';
}

function publicView(code, data) {
  return {
    code: displayCode(code),
    kind: data.kind,
    role: data.role || null,
    createdBy: data.createdBy,
    createdAt: data.createdAt,
    expiresAt: data.expiresAt,
    uses: data.uses || 0,
    maxUses: data.maxUses
  };
}

async function createInvite({ kind, role, slug, ngo, createdBy }) {
  if (!USES[kind]) return { status: 400, body: { error: 'Unknown invite type.' } };
  const db = getDb();
  if (!db) return { status: 503, body: { error: 'The database is not available.' } };
  const active = (await listInvites(slug)).length;
  if (active >= MAX_ACTIVE_PER_SPACE) {
    return { status: 429, body: { error: 'This space has many open invites. Cancel some first.' } };
  }
  const now = Date.now();
  const data = {
    kind,
    role: kind === 'join' ? (ROLES.includes(role) ? role : 'Staff') : null,
    space: slug,
    ngo,
    createdBy,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + LIFETIME_MS).toISOString(),
    maxUses: USES[kind],
    uses: 0,
    usedBy: [],
    revoked: false
  };
  for (let tries = 0; tries < 5; tries++) {
    const code = newCode();
    const ref = db.collection('invites').doc(code);
    try {
      await ref.create(data); // fails if the code exists
      return { status: 201, body: publicView(code, data) };
    } catch (err) {
      if (err.code !== 6 && !/already exists/i.test(err.message || '')) throw err;
    }
  }
  return { status: 500, body: { error: 'Please try again.' } };
}

/** This space's invites that can still be used, newest first. */
async function listInvites(slug) {
  const db = getDb();
  if (!db) return [];
  const snap = await db.collection('invites').where('space', '==', slug).get();
  const now = Date.now();
  return snap.docs
    .map(d => ({ code: d.id, data: d.data() }))
    .filter(x => !inviteProblem(x.data, now))
    .sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt)))
    .map(x => publicView(x.code, x.data));
}

async function revokeInvite(slug, rawCode, by) {
  const code = normalizeCode(rawCode);
  const db = getDb();
  if (!code || !db) return { status: 404, body: { error: 'Invite not found.' } };
  const ref = db.collection('invites').doc(code);
  const snap = await ref.get();
  if (!snap.exists || snap.data().space !== slug) return { status: 404, body: { error: 'Invite not found.' } };
  await ref.update({ revoked: true, revokedBy: by, revokedAt: new Date().toISOString() });
  return { status: 200, body: { ok: true } };
}

module.exports = { normalizeCode, displayCode, inviteProblem, createInvite, listInvites, revokeInvite, LIFETIME_MS, USES };

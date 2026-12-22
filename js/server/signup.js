/**
 * signup.js (server)
 * Lets a family create its own space, so 80-90 people can start in January
 * without each space being set up by hand (US-ONB-601, 28 Nov 2026 meeting).
 *
 * WHO CAN SIGN UP
 * Anyone with a Google account (Tejas, 20 Dec 2026): someone who is in no space
 * yet gets their own family space, named after them, at their first sign-in.
 * Someone whose email is on a family's list is asked first: open that family, or
 * start their own (Anirudh, 21 Dec 2026). Being on the list is the only way in, and
 * lasts as long as the email is there (endUnlistedAccess).
 * A code does something more specific: an invite sent before 22 Dec 2026
 * (js/server/invites.js: join that family, or start a new one), or one of
 * the server's own codes below, which start a new family. The codes live in the SIGNUP_CODES
 * environment variable (comma-separated), never in the code or the database,
 * so a code can be handed to one community (for example Empowered Margins) and
 * withdrawn by removing it from the server's .env and restarting.
 *
 * WHAT IT CREATES
 *   ngos/{slug}                      { name, type: 'family', createdBy, createdAt, via: 'signup' }
 *   authorized_users/{email_id}      { email, ngo: name, role: 'Admin', active: true, addedBy: 'signup' }
 * Both in one transaction. An account that already has an authorized_users
 * entry (active or not) is refused, so sign-up can never move someone out of
 * a children's home or re-activate an account an admin switched off.
 * Children's homes are never created this way.
 */

const crypto = require('crypto');
const { getDb } = require('./firebaseAdmin');
const { sanitizeNgoSlug, emailToDocId, invalidateNgoCache, ensureNgoClaim, COLLECTION_NAMES, DEFAULT_NGO } = require('./ngoStore');
const { normalizeCode, inviteProblem } = require('./invites');
const { forgetApproval } = require('./auth');

const MAX_NAME = 60;

/** The invite codes, trimmed. Read on each call so tests can set them. */
function signupCodes() {
  return String(process.env.SIGNUP_CODES || '')
    .split(',')
    .map(c => c.trim())
    .filter(c => c.length >= 6);
}

function signupEnabled() {
  return signupCodes().length > 0;
}

/** Constant-time comparison against every configured code. */
function codeIsValid(code) {
  const given = Buffer.from(String(code || '').trim());
  let ok = false;
  for (const c of signupCodes()) {
    const want = Buffer.from(c);
    if (want.length === given.length && crypto.timingSafeEqual(want, given)) ok = true;
  }
  return ok;
}

/**
 * The family's display name, cleaned: letters, numbers, spaces and a few
 * marks only, at most MAX_NAME characters. Empty when nothing usable is left.
 */
function cleanFamilyName(value) {
  return String(value || '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} .,'&-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

/**
 * The space's slug. The server finds a space from the name in authorized_users
 * (resolveNgoForEmail slugs it), so the slug must be exactly the name's slug;
 * a name whose slug is taken is refused rather than shared.
 */
function newSlug(name) {
  return sanitizeNgoSlug(name);
}

function nameTaken() {
  return { status: 409, body: { error: 'That name is already used. Add something to make it yours, for example your surname and city.', code: 'name-taken' } };
}

const ALREADY_HAS_SPACE = { status: 409, body: { error: 'This Google account already has a space. Sign in again, or ask its admin to switch it back on.', code: 'exists' } };

/**
 * What a code allows: the server's own codes (SIGNUP_CODES) start a new
 * family; an invite made in the app either joins its family or starts a new
 * one. Returns null when the code is unknown or used up.
 * @returns {Promise<null | {kind: 'join'|'family', ref?: object, data?: object, problem?: string}>}
 */
async function resolveCode(code) {
  if (codeIsValid(code)) return { kind: 'family' };
  const inviteCode = normalizeCode(code);
  const db = getDb();
  if (!inviteCode || !db) return null;
  const ref = db.collection('invites').doc(inviteCode);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const data = snap.data();
  return { kind: data.kind, ref, data, problem: inviteProblem(data) };
}

function badCode(problem) {
  return { status: 403, body: { error: problem || 'That invite code is not right.', code: 'bad-code' } };
}

function checkUser(user) {
  if (!user || !user.email || !user.emailVerified) return { status: 403, body: { error: 'A verified Google email is required.' } };
  return null;
}

/**
 * What a code would do, before anything is created, so the dialog can say
 * "Join the Pandya Family" or ask for a family name.
 */
async function checkCode(user, body = {}) {
  const refused = checkUser(user);
  if (refused) return refused;
  const found = await resolveCode(body.code);
  if (!found || found.problem) return badCode(found && found.problem);
  return { status: 200, body: { kind: found.kind, familyName: found.kind === 'join' ? found.data.ngo : null } };
}

/** An account keeps the space it has. One a family took off its list has none. */
function hasSpace(snap) {
  const u = snap.exists ? snap.data() : null;
  return !!u && !(u.addedBy === 'member' && u.active === false);
}

/**
 * Families with this email on their list, as { name, label }: name is what the space is
 * found by, label is what it is called on screen.
 * shortcut: one small query per family, a lookup document once there are hundreds of families.
 */
async function familiesListing(db, email) {
  const families = await db.collection('ngos').where('type', '==', 'family').get();
  const found = await Promise.all(families.docs.map(async f => {
    const hit = await f.ref.collection(COLLECTION_NAMES['chm-children']).where('email', '==', email).limit(1).get();
    return hit.empty ? null : { name: f.data().name, label: f.data().displayName || f.data().name };
  }));
  return found.filter(Boolean);
}

/**
 * Switch off everyone who joined this family by email and is no longer on its list.
 * Their entry is kept, off: an account with no entry would resolve to the default home.
 * @param {{slug: string, name: string}} tenant
 * @param {object[]} people the family's list as just saved
 * @returns {Promise<string[]>} the emails switched off
 */
async function endUnlistedAccess(tenant, people) {
  const listed = new Set(people.map(p => String((p && p.email) || '').trim().toLowerCase()));
  const accounts = await getDb().collection('authorized_users').where('ngo', '==', tenant.name).get();
  const ended = accounts.docs.filter(d => d.data().addedBy === 'member' && d.data().active && !listed.has(d.data().email));
  for (const d of ended) {
    await d.ref.update({ active: false, removedAt: new Date().toISOString() });
    forgetApproval(d.data().email);
    await ensureNgoClaim(d.data().email, null);
  }
  return ended.map(d => d.data().email);
}

/**
 * Sign up: join the inviting family, or create a new family space, named by the
 * person when they have a code and after them when they do not. Everything happens in one transaction, which also re-checks and
 * counts the invite, so a one-use code cannot be used twice.
 * @param {{email: string, emailVerified: boolean}} user from verifyIdToken
 * @param {{familyName?: string, code?: string, join?: string, own?: boolean}} body
 *   join: the name of a family that lists this email; own: start a new space even so
 * @returns {Promise<{status: number, body: object}>}
 */
async function createFamilySpace(user, body = {}) {
  const refused = checkUser(user);
  if (refused) return refused;
  let found = body.code ? await resolveCode(body.code) : { kind: 'family', auto: true };
  if (!found || found.problem) return badCode(found && found.problem);

  const db = getDb();
  if (!db) return { status: 503, body: { error: 'The database is not available. Please try again later.' } };
  const email = String(user.email).trim().toLowerCase();
  const userRef = db.collection('authorized_users').doc(emailToDocId(email));
  const fail = code => { const err = new Error(code); err.code = code; throw err; };

  if (found.auto && !body.own) {
    if (hasSpace(await userRef.get())) return ALREADY_HAS_SPACE;
    const families = await familiesListing(db, email);
    const chosen = families.find(f => f.name === body.join);
    if (chosen) found = { kind: 'join', data: { ngo: chosen.name } };
    else if (body.join) return { status: 403, body: { error: 'This email is not on that family\'s list any more.', code: 'not-listed' } };
    else if (families.length) return { status: 409, body: { error: 'You are on a family\'s list. Choose where to go.', code: 'listed', families } };
  }

  /** Re-read the invite inside the transaction and count this use. */
  const useInvite = async (tx, now) => {
    if (!found.ref) return;
    const snap = await tx.get(found.ref);
    const problem = inviteProblem(snap.exists ? snap.data() : null);
    if (problem) fail('invite:' + problem);
    return () => tx.update(found.ref, { uses: (snap.data().uses || 0) + 1, usedBy: [...(snap.data().usedBy || []), { email, at: now }] });
  };

  if (found.kind === 'join') {
    const name = found.data.ngo;
    try {
      await db.runTransaction(async tx => {
        const now = new Date().toISOString();
        const count = await useInvite(tx, now);
        if (hasSpace(await tx.get(userRef))) fail('exists');
        tx.set(userRef, { email, ngo: name, role: found.data.role === 'Admin' ? 'Admin' : 'Staff', active: true, addedBy: found.ref ? `invite:${found.data.createdBy}` : 'member', addedAt: now });
        if (count) count();
      });
    } catch (err) {
      if (err.code === 'exists') return ALREADY_HAS_SPACE;
      if (String(err.code).startsWith('invite:')) return badCode(err.code.slice(7));
      throw err;
    }
    invalidateNgoCache(email);
    return { status: 201, body: { ok: true, kind: 'join', name, slug: sanitizeNgoSlug(name) } };
  }

  const createNamed = async name => {
    if (name.length < 2) return { status: 400, body: { error: 'Please enter a name for your family space.' } };
    const slug = newSlug(name);
    if (!slug || slug === sanitizeNgoSlug(DEFAULT_NGO)) return nameTaken();
    const spaceRef = db.collection('ngos').doc(slug);

    // A home's records can exist under ngos/{slug} with no root document, which
    // the transaction below would not see. Any data there means the name is taken.
    const existingData = await spaceRef.listCollections();
    if (existingData.length) return nameTaken();

    try {
      await db.runTransaction(async tx => {
        const now = new Date().toISOString();
        const count = await useInvite(tx, now);
        const [existingUser, existingSpace] = await Promise.all([tx.get(userRef), tx.get(spaceRef)]);
        if (hasSpace(existingUser)) fail('exists');
        if (existingSpace.exists) fail('slug');
        const via = found.ref ? `invite:${found.data.createdBy}` : found.auto ? 'auto' : 'signup';
        tx.set(spaceRef, { name, type: 'family', createdBy: email, createdAt: now, via });
        tx.set(userRef, { email, ngo: name, role: 'Admin', active: true, addedBy: via, addedAt: now });
        if (count) count();
      });
    } catch (err) {
      if (err.code === 'exists') return ALREADY_HAS_SPACE;
      if (err.code === 'slug') return nameTaken();
      if (String(err.code).startsWith('invite:')) return badCode(err.code.slice(7));
      throw err;
    }
    invalidateNgoCache(email);
    return { status: 201, body: { ok: true, kind: 'family', name, slug } };
  };

  if (!found.auto) return createNamed(cleanFamilyName(body.familyName));
  // Two people can share a name, and a name in another script has no slug of its own: number them.
  const own = `${cleanFamilyName(user.name || email.split('@')[0]).slice(0, 40)} Family`.trim();
  let result;
  for (let n = 1; n <= 10; n++) {
    result = await createNamed(n === 1 ? own : `${own} ${n < 5 ? n : crypto.randomInt(10000, 1000000)}`);
    if (result.body.code !== 'name-taken') break;
  }
  return result;
}

module.exports = { createFamilySpace, endUnlistedAccess, checkCode, signupEnabled, codeIsValid, cleanFamilyName, newSlug };

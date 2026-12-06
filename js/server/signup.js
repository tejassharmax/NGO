/**
 * signup.js (server)
 * Lets a family create its own space, so 80-90 people can start in January
 * without each space being set up by hand (US-ONB-601, 28 Nov 2026 meeting).
 *
 * WHO CAN SIGN UP
 * Only someone with an invite code. The codes live in the SIGNUP_CODES
 * environment variable (comma-separated), never in the code or the database,
 * so a code can be handed to one community (for example Empowered Margins) and
 * withdrawn by removing it from the server's .env and restarting. With no codes
 * set, sign-up is off.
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
const { sanitizeNgoSlug, emailToDocId, invalidateNgoCache, DEFAULT_NGO } = require('./ngoStore');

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

/**
 * Create a family space for a verified Google account.
 * @param {{email: string, emailVerified: boolean}} user from verifyIdToken
 * @param {{familyName: string, code: string}} body
 * @returns {Promise<{status: number, body: object}>}
 */
async function createFamilySpace(user, body = {}) {
  if (!signupEnabled()) return { status: 403, body: { error: 'Sign-up is not open yet.' } };
  if (!user || !user.email || !user.emailVerified) {
    return { status: 403, body: { error: 'A verified Google email is required.' } };
  }
  if (!codeIsValid(body.code)) return { status: 403, body: { error: 'That invite code is not right.', code: 'bad-code' } };
  const name = cleanFamilyName(body.familyName);
  if (name.length < 2) return { status: 400, body: { error: 'Please enter a name for your family space.' } };

  const db = getDb();
  if (!db) return { status: 503, body: { error: 'The database is not available. Please try again later.' } };

  const email = String(user.email).trim().toLowerCase();
  const userRef = db.collection('authorized_users').doc(emailToDocId(email));
  const slug = newSlug(name);
  if (!slug || slug === sanitizeNgoSlug(DEFAULT_NGO)) return nameTaken();
  const spaceRef = db.collection('ngos').doc(slug);

  // A home's records can exist under ngos/{slug} with no root document, which
  // the transaction below would not see. Any data there means the name is taken.
  const existingData = await spaceRef.listCollections();
  if (existingData.length) return nameTaken();

  try {
    await db.runTransaction(async tx => {
      const [existingUser, existingSpace] = await Promise.all([tx.get(userRef), tx.get(spaceRef)]);
      if (existingUser.exists) {
        const err = new Error('exists'); err.code = 'exists'; throw err;
      }
      if (existingSpace.exists) {
        const err = new Error('slug'); err.code = 'slug'; throw err;
      }
      const now = new Date().toISOString();
      tx.set(spaceRef, { name, type: 'family', createdBy: email, createdAt: now, via: 'signup' });
      tx.set(userRef, { email, ngo: name, role: 'Admin', active: true, addedBy: 'signup', addedAt: now });
    });
  } catch (err) {
    if (err.code === 'exists') {
      return { status: 409, body: { error: 'This Google account already has a space. Sign in again, or ask its admin to switch it back on.', code: 'exists' } };
    }
    if (err.code === 'slug') return nameTaken();
    throw err;
  }
  invalidateNgoCache(email);
  return { status: 201, body: { ok: true, name, slug } };
}

module.exports = { createFamilySpace, signupEnabled, codeIsValid, cleanFamilyName, newSlug };

/**
 * invites.js (server)
 * Invite codes a family's Admin could make until 22 Dec 2026, stored at invites/{CODE}. No new
 * ones are made: family members sign in with the email on their page (signup.js). A code already
 * sent works until it expires, at most 7 days after it was made.
 */

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

/** "k7qm 3xpa", "K7QM-3XPA" → "K7QM3XPA"; '' when it cannot be a code. */
function normalizeCode(value) {
  const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 8 && [...code].every(c => ALPHABET.includes(c)) ? code : '';
}

/** Why an invite can no longer be used, or '' when it can. */
function inviteProblem(data, now = Date.now()) {
  if (!data) return 'That invite code is not right.';
  if (data.revoked) return 'This invite was cancelled. Ask for a new one.';
  if (Date.parse(data.expiresAt) <= now) return 'This invite has expired. Ask for a new one.';
  if ((data.uses || 0) >= (data.maxUses || 1)) return 'This invite has already been used. Ask for a new one.';
  return '';
}

module.exports = { normalizeCode, inviteProblem };

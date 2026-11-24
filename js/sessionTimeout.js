/**
 * sessionTimeout.js
 * Signs a person out when the session has run its course (Anirudh, 24 Nov 2026):
 *   - Idle: 30 minutes with no click, key press, scroll or touch in any tab of
 *     the app. A warning shows for the last minute with "Stay signed in".
 *   - Absolute: 7 days after signing in, however active. The server enforces
 *     the same limit from the sign-in time inside Google's verified token
 *     (js/server/auth.js), so changing the browser's clock or storage does not
 *     extend it.
 * The last activity time is kept in localStorage, so every open tab shares it,
 * and a browser closed for longer than the idle limit is signed out on return.
 */

export const IDLE_LIMIT_MS = 30 * 60 * 1000;
export const WARNING_MS = 60 * 1000;
export const ABSOLUTE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

const ACTIVITY_KEY = 'chm_last_activity';
const CHECK_EVERY_MS = 5000;
const SAVE_ACTIVITY_EVERY_MS = 15000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'];

/**
 * Where a session stands. Pure, for tests.
 * @param {{now: number, lastActivity: number|null, signedInAt: number|null}} times
 * @returns {{state: 'active'|'warning'|'idle'|'expired', msLeft: number}}
 */
export function sessionState({ now, lastActivity, signedInAt }) {
  if (Number.isFinite(signedInAt) && now - signedInAt >= ABSOLUTE_LIMIT_MS) return { state: 'expired', msLeft: 0 };
  if (!Number.isFinite(lastActivity)) return { state: 'active', msLeft: IDLE_LIMIT_MS };
  const msLeft = IDLE_LIMIT_MS - (now - lastActivity);
  if (msLeft <= 0) return { state: 'idle', msLeft: 0 };
  if (msLeft <= WARNING_MS) return { state: 'warning', msLeft };
  return { state: 'active', msLeft };
}

function readNumber(key) {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (e) {
    return null;
  }
}

/** Record activity now (also called right after signing in). */
export function markActive(at = Date.now()) {
  try { localStorage.setItem(ACTIVITY_KEY, String(at)); } catch (e) { /* storage blocked: the server's limit still applies */ }
}

export function forgetActivity() {
  try { localStorage.removeItem(ACTIVITY_KEY); } catch (e) { /* nothing to forget */ }
}

let timer = null;
let lastSaved = 0;
let onEndCallback = null;
let getSignedInAt = () => null;
let ending = false;

function onActivity() {
  const now = Date.now();
  // A warning on screen is answered with its button, not by moving the mouse.
  if (document.querySelector('[data-session-warning]')) return;
  if (now - lastSaved < SAVE_ACTIVITY_EVERY_MS) return;
  lastSaved = now;
  markActive(now);
}

function removeWarning() {
  document.querySelector('[data-session-warning]')?.remove();
}

function showWarning(msLeft) {
  let box = document.querySelector('[data-session-warning]');
  const seconds = Math.max(1, Math.ceil(msLeft / 1000));
  if (!box) {
    box = document.createElement('div');
    box.className = 'session-warning';
    box.setAttribute('data-session-warning', '');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'session-warning-title');
    box.setAttribute('aria-describedby', 'session-warning-text');
    box.innerHTML = `
      <div class="session-warning__panel">
        <h2 id="session-warning-title">Are you still there?</h2>
        <p id="session-warning-text">For your family's privacy, you'll be signed out in <b data-session-seconds></b> seconds.</p>
        <div class="session-warning__actions">
          <button type="button" class="button button--ghost" data-session-signout>Sign out now</button>
          <button type="button" class="button button--primary" data-session-stay>Stay signed in</button>
        </div>
      </div>`;
    box.querySelector('[data-session-stay]').addEventListener('click', () => {
      markActive();
      lastSaved = Date.now();
      removeWarning();
    });
    box.querySelector('[data-session-signout]').addEventListener('click', () => end('signed-out'));
    document.body.appendChild(box);
    box.querySelector('[data-session-stay]').focus();
  }
  box.querySelector('[data-session-seconds]').textContent = String(seconds);
}

function check() {
  const { state, msLeft } = sessionState({ now: Date.now(), lastActivity: readNumber(ACTIVITY_KEY), signedInAt: getSignedInAt() });
  if (state === 'idle' || state === 'expired') { end(state); return; }
  if (state === 'warning') showWarning(msLeft);
  else removeWarning();
}

function end(reason) {
  if (ending) return;
  ending = true;
  stopSessionTimeout();
  forgetActivity();
  Promise.resolve(onEndCallback && onEndCallback(reason)).finally(() => { ending = false; });
}

/**
 * Start watching (safe to call on every page render; it starts once).
 * @param {{onEnd: (reason: 'idle'|'expired'|'signed-out'|'server') => any, signedInAt: () => number|null}} options
 */
export function startSessionTimeout({ onEnd, signedInAt }) {
  onEndCallback = onEnd;
  getSignedInAt = signedInAt;
  if (timer) return;
  if (!readNumber(ACTIVITY_KEY)) markActive();
  ACTIVITY_EVENTS.forEach(type => window.addEventListener(type, onActivity, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', check);
  window.addEventListener('ayusha:session-expired', onServerExpired);
  timer = window.setInterval(check, CHECK_EVERY_MS);
  check();
}

function onServerExpired() {
  end('server');
}

export function stopSessionTimeout() {
  if (timer) window.clearInterval(timer);
  timer = null;
  ACTIVITY_EVENTS.forEach(type => window.removeEventListener(type, onActivity, { capture: true }));
  document.removeEventListener('visibilitychange', check);
  window.removeEventListener('ayusha:session-expired', onServerExpired);
  removeWarning();
}

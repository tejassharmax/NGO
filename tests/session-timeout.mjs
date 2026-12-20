// Session limits (Anirudh, 24 Nov 2026): 30 minutes idle with a 1-minute warning,
// and 7 days per sign-in, enforced in the browser (js/core/sessionTimeout.js) and on
// the server from the token's sign-in time (js/server/auth.js).
import { createRequire } from 'module';
import { sessionState, IDLE_LIMIT_MS, WARNING_MS, ABSOLUTE_LIMIT_MS } from '../js/core/sessionTimeout.js';

const require = createRequire(import.meta.url);
const { sessionTooOld, MAX_SESSION_SECONDS } = require('../js/server/auth.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

const now = Date.UTC(2026, 10, 24, 12, 0, 0);
const min = 60 * 1000;
const day = 24 * 60 * min;
const at = (lastActivity, signedInAt = now - day) => sessionState({ now, lastActivity, signedInAt });

check('limits are 30 minutes idle, 1 minute warning, 7 days', IDLE_LIMIT_MS === 30 * min && WARNING_MS === min && ABSOLUTE_LIMIT_MS === 7 * day);
check('active a moment ago: signed in', at(now - 5 * min).state === 'active');
check('29 min 30 s idle: the warning shows with 30 s left', at(now - 29.5 * min).state === 'warning' && Math.round(at(now - 29.5 * min).msLeft / 1000) === 30);
check('29 min idle: no warning yet', at(now - 29 * min + 1).state === 'active');
check('30 minutes idle: signed out', at(now - 30 * min).state === 'idle');
check('a browser closed overnight: signed out on return', at(now - 10 * 60 * min).state === 'idle');
check('no activity recorded yet: not signed out for it', at(null).state === 'active');
check('7 days after signing in: signed out even if active', at(now - min, now - 7 * day).state === 'expired');
check('6 days 23 hours: still signed in', at(now - min, now - 7 * day + 60 * min).state === 'active');
check('the 7-day limit comes before the idle one', at(now - 40 * min, now - 8 * day).state === 'expired');

const nowSec = Math.floor(now / 1000);
check('server limit is 7 days', MAX_SESSION_SECONDS === 7 * 24 * 60 * 60);
check('server: a sign-in from 7 days and 1 second ago is refused', sessionTooOld(nowSec - MAX_SESSION_SECONDS - 1, nowSec));
check('server: a sign-in from 6 days ago is accepted', !sessionTooOld(nowSec - 6 * 24 * 3600, nowSec));
check('server: a token without a sign-in time is not refused for it', !sessionTooOld(null, nowSec));

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

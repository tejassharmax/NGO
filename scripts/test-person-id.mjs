// Tests for js/personId.js: FM- IDs in family spaces, CH- in children's homes.
import { newPersonId, RESERVED_IDS } from '../js/personId.js';

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

const fm = newPersonId([], { family: true });
check('a family member gets FM-', /^FM-\d{4}$/.test(fm), fm);
const ch = newPersonId([], { family: false });
check("a child in a children's home gets CH-", /^CH-\d{4}$/.test(ch), ch);

// random() of 0.025 gives 1225; feed a sequence to force a clash first.
const seq = values => { let i = 0; return () => values[Math.min(i++, values.length - 1)]; };
check('an ID already in the space is not reused',
  newPersonId(['FM-1000'], { family: true, random: seq([0, 0.5]) }) === 'FM-5500');
check('an old demo ID (removed on load) is never given out',
  newPersonId([], { family: false, random: seq([25 / 9000, 0.5]) }) === 'CH-5500' && RESERVED_IDS.includes('CH-1025'));
const full = Array.from({ length: 9000 }, (_, i) => `FM-${1000 + i}`);
const long = newPersonId(full, { family: true });
check('when four digits run out, a longer unused ID is given', /^FM-\d{7}$/.test(long) && !full.includes(long), long);

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

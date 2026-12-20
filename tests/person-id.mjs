// Tests for js/core/personId.js: FM- IDs in family spaces, CH- in children's homes.
import { createRequire } from 'module';
import { newPersonId, RESERVED_IDS } from '../js/core/personId.js';

const require = createRequire(import.meta.url);
const { mergeNamespace } = require('../js/server/syncMerge.js');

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
check('an old demo ID (removed by old tabs) is never given out',
  newPersonId([], { family: false, random: seq([25 / 9000, 0.5]) }) === 'CH-5500' && RESERVED_IDS.includes('CH-1025'));
const full = Array.from({ length: 9000 }, (_, i) => `FM-${1000 + i}`);
const long = newPersonId(full, { family: true });
check('when four digits run out, a longer unused ID is given', /^FM-\d{7}$/.test(long) && !full.includes(long), long);

// After CH- IDs were renamed to FM- on the server, a browser tab still holding
// the old list must not delete the renamed people or undo the documents.
const now = Date.now();
const server = {
  'chm-children': JSON.stringify([{ id: 'FM-4631', name: 'Anirudh', updatedAt: now }, { id: 'FM-9019', name: 'Anil', updatedAt: now }]),
  'chm-documents': JSON.stringify([{ id: 'DOC-1', childId: 'FM-4631', updatedAt: now }]),
  'chm-deleted': JSON.stringify([{ id: 'chm-children:CH-4631', key: 'chm-children', recordId: 'CH-4631' }, { id: 'chm-children:CH-9019', key: 'chm-children', recordId: 'CH-9019' }])
};
const staleTab = {
  'chm-children': JSON.stringify([{ id: 'CH-4631', name: 'Anirudh' }, { id: 'CH-9019', name: 'Anil' }]),
  'chm-documents': JSON.stringify([{ id: 'DOC-1', childId: 'CH-4631' }]),
  'chm-deleted': '[]'
};
const afterStale = mergeNamespace(staleTab, server);
check('a stale tab keeps the renamed people and drops the old IDs',
  JSON.stringify(JSON.parse(afterStale['chm-children']).map(c => c.id).sort()) === '["FM-4631","FM-9019"]', afterStale['chm-children']);
check('a stale tab does not put the old ID back on documents',
  JSON.parse(afterStale['chm-documents'])[0].childId === 'FM-4631', afterStale['chm-documents']);

// Leaving a person out is never a deletion; a tombstone is.
const withoutOne = { 'chm-children': JSON.stringify([{ id: 'FM-4631', name: 'Anirudh', updatedAt: now }]) };
check('leaving a person out does not delete them', JSON.parse(mergeNamespace(withoutOne, server)['chm-children']).length === 2);
withoutOne['chm-deleted'] = JSON.stringify([{ id: 'chm-children:FM-9019', key: 'chm-children', recordId: 'FM-9019' }]);
check('a tombstone deletes a person',
  JSON.stringify(JSON.parse(mergeNamespace(withoutOne, server)['chm-children']).map(c => c.id)) === '["FM-4631"]');

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

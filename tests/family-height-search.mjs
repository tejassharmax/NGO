// A family's checkup form asks a child's height, not an adult's, and its search finds reports.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
globalThis.localStorage = store();
globalThis.sessionStorage = store();
globalThis.document ??= { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: { classList: { toggle() {}, add() {}, remove() {} } } };
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
const { rememberSpaceType } = await import('../js/core/space.js');
const { renderClinicalSectionsMarkup } = await import('../js/google/googleCalendar.js');
const { getAllSpotlightItems } = await import('../js/ui/search.js');

const asksHeight = person => renderClinicalSectionsMarkup({ person }).includes('name="height"');
const reports = query => getAllSpotlightItems(query).all.filter(i => i.spotlightType === 'report').map(i => i.name);
// Set directly: the app's own save would start a sync.
sessionStorage.setItem('chm-documents', JSON.stringify([{ id: 'DOC-1', name: 'BT 2 Nov 2026 YP', childName: 'Yash Patel', docType: 'Lab Report' }]));

test('a family: height for a child only, and reports in the search', () => {
  rememberSpaceType('family');
  assert.equal(asksHeight({ dob: '2018-05-01', relation: 'Daughter' }), true);
  assert.equal(asksHeight({ dob: '1989-05-01', relation: 'Father' }), false);
  assert.equal(asksHeight({ dob: '', relation: 'Mother' }), false);
  for (const query of ['bt 2', 'yash', 'lab rep']) assert.deepEqual(reports(query), ['BT 2 Nov 2026 YP'], query);
  assert.deepEqual(reports('x-ray'), []);
  assert.deepEqual(reports(''), []);
});

test('a home: neither changes', () => {
  rememberSpaceType('home');
  assert.equal(asksHeight({ dob: '2018-05-01' }), false);
  assert.deepEqual(reports('bt 2'), []);
});

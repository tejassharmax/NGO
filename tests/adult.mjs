// Who counts as an adult in a family: no vaccination tab and no growth chart (js/people/family.js).
import assert from 'node:assert/strict';

globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document ??= { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: { classList: { toggle() {}, add() {}, remove() {} } } };
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
const { isAdult } = await import('../js/people/family.js');

const today = '2026-12-22';
assert.equal(isAdult({ dob: '2008-12-22', relation: 'Son' }, today), true);
assert.equal(isAdult({ dob: '2008-12-23', relation: 'Son' }, today), false);
assert.equal(isAdult({ dob: '', relation: 'Mother' }, today), true);
assert.equal(isAdult({ dob: '', relation: 'Son' }, today), false);
console.log('PASS 18 today is an adult, the day before is not; without a birth date the relation decides');

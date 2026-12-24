// Tests for js/reports/reportPerson.js: patient details read from report headers, and
// matching them to family members. Header lines below are synthetic, written
// in the formats Indian labs print.
import assert from 'node:assert/strict';
import { readPerson, matchMember, cleanName, otherName } from '../js/reports/reportPerson.js';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('name and age/sex on one line', () => {
  const p = readPerson('Patient Name : Mr. ANIRUDH PANDYA        Age/Sex : 45 Y / M\nRef. By : Self');
  assert.deepEqual(p, { name: 'Anirudh Pandya', age: 45, sex: 'Male', dob: '' });
});

t('separate lines, years and Female', () => {
  const p = readPerson('Name: Mrs. Sunita Sharma\nAge : 62 Years\nGender : Female\nSample Collected: 12/10/2026');
  assert.deepEqual(p, { name: 'Sunita Sharma', age: 62, sex: 'Female', dob: '' });
});

t('name stops at the next label', () => {
  assert.equal(readPerson('Patient : RAHUL KUMAR Lab No : 778812').name, 'Rahul Kumar');
  assert.equal(readPerson('Name : Asha Pandya UHID: 4411').name, 'Asha Pandya');
});

t('bracketed age and sex', () => {
  const p = readPerson('Patient : MR RAHUL KUMAR (35Y/M)');
  assert.equal(p.name, 'Rahul Kumar');
  assert.equal(p.age, 35);
  assert.equal(p.sex, 'Male');
});

t('date of birth when printed', () => {
  assert.equal(readPerson('Name : Meera Iyer\nDOB : 12/03/1980').dob, '1980-03-12');
  assert.equal(readPerson('Name : Meera Iyer\nDOB : 31/02/1980').dob, '');
});

t('not a name', () => {
  assert.equal(cleanName('12345'), '');
  assert.equal(cleanName('Self'), '');
  assert.equal(readPerson('Test Name    Result   Unit\nHemoglobin 13.2 g/dL').name, '');
});

t('nothing in the header', () => {
  assert.deepEqual(readPerson(''), { name: '', age: null, sex: '', dob: '' });
});

const family = [
  { id: 'FM-1', name: 'Anirudh Pandya' },
  { id: 'FM-2', name: 'Asha Pandya' },
  { id: 'FM-3', name: 'Ravi' }
];

t('exact match ignores case and honorifics', () => {
  const m = matchMember({ name: 'Mr. ANIRUDH PANDYA' }, family);
  assert.equal(m.member.id, 'FM-1');
  assert.equal(m.how, 'exact');
});

t('close match: words reordered, or a shorter form', () => {
  assert.equal(matchMember({ name: 'Pandya Asha' }, family).member.id, 'FM-2');
  assert.equal(matchMember({ name: 'Ravi Pandya' }, family).member.id, 'FM-3');
  assert.equal(matchMember({ name: 'Ravi Pandya' }, family).how, 'close');
});

t('no match for a different person or an unclear one', () => {
  assert.equal(matchMember({ name: 'Sunita Sharma' }, family), null);
  assert.equal(matchMember({ name: 'Anirudh' }, [...family, { id: 'FM-4', name: 'Anirudh Rao' }]), null);
  assert.equal(matchMember({ name: '' }, family), null);
});

t('a report in another name is noticed, a misread letter or a short form is not', () => {
  const report = 'Patient Name : Mr. ANIRUDH PANDYA    Age/Sex : 45 Y / M';
  assert.equal(otherName(report, 'Asha Pandya'), 'Anirudh Pandya');
  assert.equal(otherName(report, 'Anirudh Pandya'), '');
  assert.equal(otherName(report, 'Anirudh'), '');
  assert.equal(otherName('Patient Name : Mr. ANIRUDN PANDYA', 'Anirudh Pandya'), '');
  assert.equal(otherName('Glucose   98   mg/dL', 'Asha Pandya'), '');
});

console.log(`report person: ${n} tests passed`);

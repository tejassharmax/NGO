// Ask Ayusha year-to-year lab comparison (US-AI-503/504): computed in code, matched by LOINC then name,
// against each report's own range, and free of IDs/phones/emails/addresses. Fixtures only.
// Run: node scripts/test-assistant-compare.mjs
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runTool, toolData, labComparisonText } = require('../js/server/assistant/tools.js');

let failures = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name}\n  expected ${e}\n  got      ${a}`); }
}

const lab = (name, loinc, value, unit, refLow, refHigh, refText, loincName = '') => ({ name, loinc, loincName, value, unit, refLow, refHigh, refText, flag: '' });
const payload = {
  'chm-children': JSON.stringify([
    { id: 'FM-1', name: 'Ramesh Rao', dob: '1960-02-02', phone: '9800011122', email: 'ramesh@hidden.example', address: '12 Hidden Lane', idNumber: '987654321098' },
    { id: 'FM-2', name: 'Latha Rao', dob: '1962-03-03' }
  ]),
  'chm-health-records': JSON.stringify([
    { childId: 'FM-1', date: '2024-03-01', hemoglobin: '12.0', labResults: [
      lab('HbA1c', '4548-4', '7.8', '%', null, null, '4.0 - 5.6', 'Hemoglobin A1c'),
      lab('Total Cholesterol', '2093-3', '210', 'mg/dL', null, 200, ''),
      lab('Vitamin D', '', '18', 'ng/mL', 30, 100, '')
    ] },
    { childId: 'FM-1', date: '2025-03-05', hemoglobin: '13.4', labResults: [
      lab('Glycated Hemoglobin', '4548-4', '6.9', '%', null, null, '4.0 - 5.6', 'Hemoglobin A1c'),
      lab('Total Cholesterol', '2093-3', '180', 'mg/dL', null, 200, ''),
      lab('Vitamin D', '', '35', 'ng/mL', 30, 100, ''),
      lab('TSH', '3016-3', '2.1', 'uIU/mL', null, null, '')
    ] },
    { childId: 'FM-2', date: '2025-03-05', labResults: [lab('TSH', '3016-3', '3.0', 'uIU/mL', 0.4, 4, '')] }
  ])
};
const data = toolData(payload);
const res = runTool(data, 'compare_lab_results', { person: 'Ramesh' });
const by = name => res.tests.find(t => t.test === name);

check('person resolved', res.childId, 'FM-1');
const a1c = res.tests.find(t => t.loinc === '4548-4');
check('LOINC match joins differently named tests', a1c.reports, 2);
check('matched by LOINC', a1c.matchedBy, 'LOINC');
check('HbA1c direction and change in code', [a1c.overall.direction, a1c.overall.change], ['down', -0.9]);
check('HbA1c: range read from printed text, still above, moved towards', a1c.overall.againstOwnRange, 'towards range');
check('cholesterol moved into the report range', by('Total Cholesterol').overall.againstOwnRange, 'moved into range');
check('vitamin D (no LOINC) matched by name', [by('Vitamin D').matchedBy, by('Vitamin D').reports], ['name', 2]);
check('vitamin D value positions', by('Vitamin D').values.map(v => v.againstReportRange), ['below', 'within']);
check('CBC haemoglobin included, no range so not assessed', [by('Haemoglobin').overall.direction, by('Haemoglobin').overall.againstOwnRange], ['up', 'no range on one report']);
check('single-report test has no overall', by('TSH').overall, null);
check('filter by LOINC code', runTool(data, 'compare_lab_results', { person: 'FM-1', test: '2093-3' }).tests.map(t => t.test), ['Total Cholesterol']);
check('date range filter', runTool(data, 'compare_lab_results', { person: 'FM-1', from: '2025-01-01' }).tests.every(t => t.reports === 1), true);
check('other person is separate', runTool(data, 'compare_lab_results', { person: 'Latha' }).tests.length, 1);
check('unknown person gives an error', 'error' in runTool(data, 'compare_lab_results', { person: 'Nobody' }), true);

const text = labComparisonText(data);
check('model text carries the LOINC name (US-AI-504)', text.includes('LOINC 4548-4, Hemoglobin A1c'), true);
check('model text carries computed direction', text.includes('overall down -0.9'), true);
const all = JSON.stringify(res) + text;
for (const v of ['9800011122', 'ramesh@hidden.example', '12 Hidden Lane', '987654321098']) check(`no ${v} in output`, all.includes(v), false);

if (failures) { console.log(`${failures} failing`); process.exit(1); }
console.log('All passing');

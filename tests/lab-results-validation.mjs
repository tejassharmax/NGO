// Tests for the server-side checks on lab results (js/server/recordValidation.js)
// and that /api/sync applies them (js/server/syncMerge.js).
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { sanitizeLabResults, MAX_LAB_RESULTS } = require('../js/server/recordValidation.js');
const { mergeNamespace } = require('../js/server/syncMerge.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

const good = { name: 'Glucose Fasting', loinc: '1558-6', loincName: 'Fasting glucose [Mass/volume] in Serum or Plasma', value: '98', unit: 'mg/dL', refLow: 70, refHigh: 100, refText: '70 - 100', flag: 'within' };

check('a good row is kept as is', JSON.stringify(sanitizeLabResults([good])[0]) === JSON.stringify(good));
check('not an array becomes empty', sanitizeLabResults('x').length === 0 && sanitizeLabResults(null).length === 0);
check('rows without a name or value are dropped', sanitizeLabResults([{ ...good, name: '' }, { ...good, value: '' }]).length === 0);
check('unknown fields are removed', !('extra' in sanitizeLabResults([{ ...good, extra: 'x' }])[0]));
check('a code that is not LOINC-shaped is cleared with its name', (() => {
  const r = sanitizeLabResults([{ ...good, loinc: 'DROP TABLE' }])[0];
  return r.loinc === '' && r.loincName === '';
})());
check('an unknown flag is cleared', sanitizeLabResults([{ ...good, flag: 'critical' }])[0].flag === '');
check('range bounds must be numbers', (() => {
  const r = sanitizeLabResults([{ ...good, refLow: 'abc', refHigh: '120' }])[0];
  return r.refLow === null && r.refHigh === 120;
})());
check('control characters and long text are cut', (() => {
  const r = sanitizeLabResults([{ ...good, name: `Glu\u0000cose${'x'.repeat(200)}` }])[0];
  return !/\u0000/.test(r.name) && r.name.length === 80;
})());
check('at most MAX_LAB_RESULTS rows', sanitizeLabResults(Array.from({ length: MAX_LAB_RESULTS + 20 }, () => good)).length === MAX_LAB_RESULTS);

const record = { id: 'H1', childId: 'C1', date: '2026-11-02', hemoglobin: '13.8', labResults: [good, { ...good, name: 'Bad', loinc: '12', flag: 'x' }] };
const merged = mergeNamespace({ 'chm-health-records': JSON.stringify([record]) }, {});
const saved = JSON.parse(merged['chm-health-records'])[0];
check('sync applies the checks to lab results', saved.labResults.length === 2 && saved.labResults[1].loinc === '' && saved.labResults[1].flag === '', JSON.stringify(saved.labResults));
check('sync keeps the rest of the record', saved.hemoglobin === '13.8' && saved.childId === 'C1');
const old = { id: 'H0', childId: 'C1', date: '2025-01-01', hemoglobin: '12.1' };
check('records without lab results are untouched', JSON.parse(mergeNamespace({ 'chm-health-records': JSON.stringify([old]) }, {})['chm-health-records'])[0].labResults === undefined);

// The All Results tab of the Blood Test Reports workbook.
const { buildAllResults, ALL_RESULTS_HEADERS, BLOOD_COUNT_LOINC } = require('../js/server/bloodTestRegister.js');
const children = [{ id: 'C1', name: 'Asha' }, { id: 'C2', name: 'Ravi' }];
const rows = buildAllResults({
  children,
  healthRecords: [
    { childId: 'C1', date: '2025-05-01', hemoglobin: '11.9', labResults: [] },
    { childId: 'C1', date: '2026-11-02', hemoglobin: '12.8', wbc: '6800', labResults: [good, { ...good, name: 'LDL Cholesterol', loinc: '', loincName: '', flag: '' }] },
    { childId: 'GONE', date: '2026-01-01', hemoglobin: '10' }
  ]
});
check('one row per test, with the header width', rows.length === 5 && rows.every(r => r.length === ALL_RESULTS_HEADERS.length), JSON.stringify(rows));
check('newest report first', rows[0][2] === '2026-11-02' && rows[rows.length - 1][2] === '2025-05-01');
check('blood count values carry their LOINC code', rows.some(r => r[3] === 'Haemoglobin' && r[4] === '718-7' && r[6] === '12.8' && r[7] === 'g/dL'));
check('other tests carry their code, range and status', rows.some(r => r[3] === 'Glucose Fasting' && r[4] === '1558-6' && r[8] === '70 - 100' && r[9] === 'Within range'));
check('an unmatched test is listed without a code', rows.some(r => r[3] === 'LDL Cholesterol' && r[4] === ''));
check('reports of people no longer on the roster are left out', !rows.some(r => r[1] === 'GONE' || r[6] === '10'));
check('every blood count code is LOINC-shaped', BLOOD_COUNT_LOINC.every(t => /^\d{1,7}-\d$/.test(t.loinc)));

// The "Other test results" table on each person's own tab (Anirudh, 19 Nov 2026:
// a report with only other tests showed in All Results but not on his tab).
const { buildOtherResultsByPerson, OTHER_RESULTS_HEADERS } = require('../js/server/bloodTestRegister.js');
const byPerson = buildOtherResultsByPerson({
  children,
  healthRecords: [
    { childId: 'C1', date: '2025-05-01', labResults: [{ ...good, name: 'Vitamin D', loinc: '', loincName: '', flag: '' }] },
    { childId: 'C1', date: '2026-11-02', hemoglobin: '12.8', labResults: [good] },
    { childId: 'C2', date: '2026-03-31', labResults: [{ ...good, name: 'Iron', value: '' }] },
    { childId: 'GONE', date: '2026-01-01', labResults: [good] }
  ]
});
const asha = byPerson.get(children[0]);
check('a report with only other tests reaches the person\'s own table', asha.some(r => r[1] === 'Vitamin D' && r[0] === '2025-05-01'), JSON.stringify(asha));
check('rows match the headers, newest first', asha.length === 2 && asha.every(r => r.length === OTHER_RESULTS_HEADERS.length) && asha[0][0] === '2026-11-02');
check('code, range and status are kept', asha[0][2] === '1558-6' && asha[0][6] === '70 - 100' && asha[0][7] === 'Within range');
check('blood count values are not repeated in this table', !asha.some(r => r[1] === 'Haemoglobin'));
check('a result with no value is left out', byPerson.get(children[1]).length === 0);
check('people no longer on the roster get no table', byPerson.size === 2);

const { BLOOD_COUNT_CODES } = await import('../js/reports/bloodCountLoinc.js');
check('the form and the All Results tab use the same blood count codes',
  BLOOD_COUNT_LOINC.length === Object.keys(BLOOD_COUNT_CODES).length
  && BLOOD_COUNT_LOINC.every(t => BLOOD_COUNT_CODES[t.key]?.loinc === t.loinc && BLOOD_COUNT_CODES[t.key]?.loincName === t.loincName));

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

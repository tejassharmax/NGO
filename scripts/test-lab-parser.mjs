// Tests for js/labReportParser.js: reading every non blood count result row.
// The report text below is written for these tests (not copied from a real
// report). It follows the layout pdf.js and OCR output have: table columns
// apart by runs of spaces, as js/reportReader.js produces them.
import { parseLabResults, pickRange, flagFor, ageOn, decimalSlip } from '../js/labReportParser.js';
import { parseBloodReport, isBloodCountName } from '../js/bloodReportParser.js';

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
const byName = (results, name) => results.find(r => r.name.toLowerCase() === name.toLowerCase());

const fullBody = `
Patient Name   :   Test Person          Age / Sex   :   42 Y / Male
Sample Collected On   :   02/11/2026
Test Name   Result   Unit   Bio. Ref. Interval
BIOCHEMISTRY
Glucose Fasting   98   mg/dL   70 - 100
Glucose Post Prandial   162   H   mg/dL   70 - 140
HbA1c   5.9   %   4.0 - 5.6
Cholesterol Total   212   mg/dL   Desirable: < 200  Borderline: 200 - 239  High: >= 240
Triglycerides   140   mg/dL   < 150
HDL Cholesterol   38   mg/dL   Male: > 40   Female: > 50
SGPT (ALT)   45   U/L   0 - 40
Creatinine   0.9   mg/dL   Male: 0.7 - 1.3   Female: 0.6 - 1.1
TSH   2.15   µIU/mL   0.35 - 4.94
Vitamin B12   180   pg/mL   211 - 911
25 OH Vitamin D   18.4   ng/mL   Deficient: < 20  Insufficient: 20 - 30  Sufficient: 30 - 100
ESR   12   mm/hr   0 - 15
Haemoglobin   13.8   g/dL   13.0 - 17.0
Total WBC Count   7800   /cumm   4000 - 11000
Page 1 of 3
`;

const results = parseLabResults(fullBody, {
  sex: 'Male', dob: '1984-03-10', date: '2026-11-02', skipName: isBloodCountName
});

check('fasting glucose read with its range', (() => {
  const r = byName(results, 'Glucose Fasting');
  return r && r.value === '98' && r.unit === 'mg/dL' && r.refLow === 70 && r.refHigh === 100 && r.flag === 'within';
})(), JSON.stringify(byName(results, 'Glucose Fasting')));

check('high flag next to the value does not hide the unit', (() => {
  const r = byName(results, 'Glucose Post Prandial');
  return r && r.value === '162' && r.unit === 'mg/dL' && r.flag === 'above';
})(), JSON.stringify(byName(results, 'Glucose Post Prandial')));

check('percent unit', (() => {
  const r = byName(results, 'HbA1c');
  return r && r.unit === '%' && r.flag === 'above';
})(), JSON.stringify(byName(results, 'HbA1c')));

check('category ranges use the desirable one', (() => {
  const r = byName(results, 'Cholesterol Total');
  return r && r.refLow === null && r.refHigh === 200 && r.flag === 'above' && /Borderline/.test(r.refText);
})(), JSON.stringify(byName(results, 'Cholesterol Total')));

check('below-limit range (< 150)', (() => {
  const r = byName(results, 'Triglycerides');
  return r && r.refHigh === 150 && r.flag === 'within';
})(), JSON.stringify(byName(results, 'Triglycerides')));

check('sex-specific range picks the male one', (() => {
  const r = byName(results, 'HDL Cholesterol');
  return r && r.refLow === 40 && r.refHigh === null && r.flag === 'below';
})(), JSON.stringify(byName(results, 'HDL Cholesterol')));

check('sex-specific two-sided range', (() => {
  const r = byName(results, 'Creatinine');
  return r && r.refLow === 0.7 && r.refHigh === 1.3 && r.flag === 'within';
})(), JSON.stringify(byName(results, 'Creatinine')));

check('name with brackets and an enzyme unit', (() => {
  const r = byName(results, 'SGPT (ALT)');
  return r && r.unit === 'U/L' && r.flag === 'above';
})(), JSON.stringify(byName(results, 'SGPT (ALT)')));

check('micro units', byName(results, 'TSH')?.unit === 'µIU/mL', JSON.stringify(byName(results, 'TSH')));
check('name starting with a number', (() => {
  const r = byName(results, '25 OH Vitamin D');
  return r && r.value === '18.4' && r.refLow === 30 && r.refHigh === 100 && r.flag === 'below';
})(), JSON.stringify(byName(results, '25 OH Vitamin D')));
check('rate unit', byName(results, 'ESR')?.unit === 'mm/hr');
check('blood count values are left to the blood count reader',
  !byName(results, 'Haemoglobin') && !byName(results, 'Total WBC Count'), results.map(r => r.name).join(', '));
check('patient details, dates and page numbers are not results',
  !results.some(r => /patient|sample|page|age/i.test(r.name)), results.map(r => r.name).join(', '));

// Sex unknown: a sex-specific range is kept as text, with no flag.
const unknownSex = parseLabResults('HDL Cholesterol   38   mg/dL   Male: > 40   Female: > 50', {});
check('unknown sex keeps the text and sets no flag',
  unknownSex[0] && unknownSex[0].refLow === null && unknownSex[0].refHigh === null && unknownSex[0].flag === '' && /Female/.test(unknownSex[0].refText),
  JSON.stringify(unknownSex[0]));

// A line with a number but no unit and no range is not a result.
check('no unit and no range is skipped', parseLabResults('Report ID   20261102\nVisit   3', {}).length === 0);

// Lines without column gaps (some scans).
const tight = parseLabResults('Serum Uric Acid 6.2 mg/dL 3.5 - 7.2', { sex: 'Female' });
check('single-spaced row', tight[0] && tight[0].name === 'Serum Uric Acid' && tight[0].value === '6.2' && tight[0].unit === 'mg/dL' && tight[0].flag === 'within', JSON.stringify(tight[0]));

// Results printed as limits ("< 0.5") are kept but not flagged.
const limit = parseLabResults('CRP Quantitative   < 0.5   mg/dL   0 - 0.5', {});
check('a "< x" result has no flag', limit[0] && limit[0].value === '<0.5' && limit[0].flag === '', JSON.stringify(limit[0]));

// The same name twice: first one kept.
const twice = parseLabResults('Calcium   9.4   mg/dL   8.5 - 10.5\nCalcium   9.4   mg/dL   8.5 - 10.5', {});
check('duplicate rows kept once', twice.length === 1);

// Child or adult ranges.
check('age-specific range, child', pickRange('Child: 3.0 - 7.0  Adult: 2.5 - 4.5', { age: 9 }).high === 7);
check('age-specific range, adult', pickRange('Child: 3.0 - 7.0  Adult: 2.5 - 4.5', { age: 30 }).high === 4.5);
check('age-specific range, age unknown', pickRange('Child: 3.0 - 7.0  Adult: 2.5 - 4.5', {}).high === null);
check('two unlabelled ranges are not guessed', pickRange('10 - 20  30 - 40', {}).low === null);

check('flag edges are inclusive for printed intervals', flagFor('100', { low: 70, high: 100 }) === 'within' && flagFor('70', { low: 70, high: 100 }) === 'within');
check('"< 200" puts 200 above', flagFor('200', pickRange('< 200')) === 'above');
check('"up to 40" keeps 40 within', flagFor('40', pickRange('up to 40')) === 'within');

check('age on the test date, before the birthday', ageOn('2010-12-01', '2026-11-02') === 15);
check('age on the test date, after the birthday', ageOn('2010-03-01', '2026-11-02') === 16);

// The blood count reader still reads its own values from the same report.
const cbc = parseBloodReport(fullBody, { ocr: false });
check('blood count values still read', cbc.values.hemoglobin === '13.8' && cbc.values.wbc === '7800', JSON.stringify(cbc.values));
check('HbA1c is not mistaken for haemoglobin', !isBloodCountName('HbA1c') && !isBloodCountName('Glycated Haemoglobin (HbA1c)'));

// A photo that lost decimal points must not be flagged (seen on a real report, 19 Nov 2026).
const slip = parseLabResults('Red Cell Distribution Width   15.1   116-146   %', {});
check('range that lost its decimals gets no flag', slip[0] && slip[0].flag === '' && decimalSlip(slip[0].value, { low: slip[0].refLow, high: slip[0].refHigh }), JSON.stringify(slip[0]));
check('a unit printed after the range is the unit', slip[0] && slip[0].unit === '%' && !/%/.test(slip[0].refText), JSON.stringify(slip[0]));
check('value that lost its decimal gets no flag', flagFor('151', { low: 11.6, high: 14.6 }) === '');
check('a far-off real value is still flagged (CRP 50 against < 5)', flagFor('50', pickRange('< 5')) === 'above');
check('a high real value is still flagged (glucose 400 against 70 - 100)', flagFor('400', { low: 70, high: 100 }) === 'above');
check('a low real value is still flagged (TSH 0.02 against 0.35 - 4.94)', flagFor('0.02', { low: 0.35, high: 4.94 }) === 'below');

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

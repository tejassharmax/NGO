// Tests for js/reports/labReportParser.js: reading every non blood count result row.
// The report text below is written for these tests (not copied from a real
// report). It follows the layout pdf.js and OCR output have: table columns
// apart by runs of spaces, as js/reports/reportReader.js produces them.
import { parseLabResults, pickRange, flagFor, ageOn, decimalSlip } from '../js/reports/labReportParser.js';
import { parseBloodReport, isBloodCountName } from '../js/reports/bloodReportParser.js';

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

// Layouts from Anirudh's three adult reports (19-20 Nov 2026). The lines follow
// those reports' layout; names, values and ranges are written for these tests.
const layouts = parseLabResults(`
*Blood Urea Nitrogen (BUN)   14   mg/dL   8.9-20.6   Urease
*Glucose-Blood-Fasting   93.0   mg/dL   Normal < 100   Hexokinase
Gamma Glutamyl Transferase   22   U/L   12-64   L-g-g-3-Carboxy-
Albumin/Creatinine Ratio   4.69   mg/g   Refer to below table   Calculated
SGOT/SGPT Ratio   0.70   U/U   >2.0 suggests alcoholic liver
Mean Blood Glucose   128.37   mg/dL   90 - 120 : Excellent Control   Calculated
EOSINOPHILS - ABSOLUTE COUNT   0.55   X 10³ / μL   0.02 - 0.5
SPECIFIC GRAVITY   <1.003   -   1.003-1.030
LEAD   26.26   μg/L   < 150
the month before sampling, 25% in the month before that
130-159 - Borderline High, 160-189 - High, >190 Very High
CHD or CHD Risk Equivalents < 100 mg/dL
Troponin I values are raised 4-6 hrs after cardiac symptom onset
Male: 225 - 535 μg/dl Female: 215 - 535 μg/dl
Rauscher, E., et coll., Fresenius Z. Analyt. Chem. 324 (1986) 304-305.
DESIRABLE   <200   <40
Children (0-4 days): 130-275 mg/dL
Precision %CV :- Intra assay %CV 4.55 %, Inter assay %CV-0.86 %
VITAMIN B-12   296 pg/mL
197 - 771
SODIUM   PHOTOMETRY   138.7   mmol/L
Bio. Ref. Interval. :-
Adults: 136-145 mmol/l
Method :   Ion Selective Electrode
FERRITIN   C.M.I.A   54.3   ng/mL
Bio. Ref. Interval. :
Men: 21.81 - 274.66 ng/ml
Women: 4.63 - 204.00 ng/ml
FASTING BLOOD SUGAR   84.86 mg/dL
VITAMIN A   LC-MS/MS   435.44   ng/mL
Bio. Ref. Interval. :-
1 - 6 Years   200 - 400
7 - 12 Years   260 - 490
FASTING BLOOD SUGAR(GLUCOSE)   HEXOKINASE   84.86   mg/dL
Bio. Ref. Interval. :-
As per ADA Guidelines
Normal   70 to 100 mg/dl
Nucleated Red Blood Cells %   0.01   %   0.0-5.0
Nucleated Red Blood Cells   0.01   X 10³ / μL   0.0-0.5
`, { sex: 'male', dob: '1970-01-01', date: '2026-08-21' });
const L = name => byName(layouts, name);
check('the method column is not part of the range', L('Blood Urea Nitrogen (BUN)')?.refText === '8.9-20.6' && L('Glucose-Blood-Fasting')?.refText === 'Normal < 100', JSON.stringify([L('Blood Urea Nitrogen (BUN)'), L('Glucose-Blood-Fasting')]));
check('a method with a digit in it is not part of the range', L('Gamma Glutamyl Transferase')?.refText === '12-64');
check('a footnote pointer is not a range', L('Albumin/Creatinine Ratio')?.refText === '');
check('a "*" before the name is dropped', !!L('Blood Urea Nitrogen (BUN)'));
check('a note is shown but sets no flag (suggests ...)', L('SGOT/SGPT Ratio')?.flag === '' && /suggests/.test(L('SGOT/SGPT Ratio')?.refText));
check('a control category is not a normal range', L('Mean Blood Glucose')?.flag === '');
check('a unit with spaces and ³ is the unit, not the range', L('EOSINOPHILS - ABSOLUTE COUNT')?.unit === 'X 10³ / μL' && L('EOSINOPHILS - ABSOLUTE COUNT')?.refText === '0.02 - 0.5' && L('EOSINOPHILS - ABSOLUTE COUNT')?.flag === 'above');
check('a stray dash before the range is dropped', L('SPECIFIC GRAVITY')?.refText === '1.003-1.030');
check('an upper limit only (< 150) still flags a plain result', L('LEAD')?.flag === 'within', JSON.stringify(L('LEAD')));
const junk = ['the month before sampling', '130-159', 'CHD', 'Troponin', 'Male', 'Rauscher', 'DESIRABLE', 'Children', 'Precision'];
check('footnotes, notes and category rows are not results', !layouts.some(r => junk.some(j => r.name.startsWith(j))), JSON.stringify(layouts.map(r => r.name)));
check('a range on the next line belongs to the result above', L('VITAMIN B-12')?.refText === '197 - 771' && L('VITAMIN B-12')?.flag === 'within');
check('a range after "Bio. Ref. Interval" belongs to the result above', L('SODIUM')?.refText === 'Adults: 136-145 mmol/l' && L('SODIUM')?.flag === 'within');
check('Men / Women lines pick this person\'s range', L('FERRITIN')?.refLow === 21.81 && L('FERRITIN')?.flag === 'within', JSON.stringify(L('FERRITIN')));
check('an age table for children is not taken as an adult\'s range', L('VITAMIN A')?.refText === '' && L('VITAMIN A')?.flag === '');
check('a guideline line between the label and the range is passed over', /70 to 100/.test(L('FASTING BLOOD SUGAR(GLUCOSE)')?.refText || ''), JSON.stringify(L('FASTING BLOOD SUGAR(GLUCOSE)')));
check('a name wrapped on a summary page is one row with the full name', !L('FASTING BLOOD SUGAR') && layouts.filter(r => /^FASTING BLOOD SUGAR/.test(r.name)).length === 1);
check('two tests with the same value but different units stay two rows', layouts.filter(r => /^Nucleated Red Blood Cells/.test(r.name)).length === 2);
check('an adult range among children\'s ranges is used for an adult', pickRange('Adults : 200-360 mg/dL  Children (0-4 days): 130-275 mg/dL', { age: 40 }).low === 200 && pickRange('Adults : 200-360 mg/dL  Children (0-4 days): 130-275 mg/dL', { age: 8 }).low === null);
check('"Sufficiency : 30-100" is the normal one of the vitamin D categories', pickRange('Deficiency : <20 ng/mL  Insufficiency : 20-30 ng/mL  Sufficiency : 30-100 ng/mL').low === 30);

// "?" is a number OCR could not read with confidence (js/reports/ocrWords.js).
const unread = parseLabResults(`
Urea   ?   mg/dL   17.0 - 43.0
Uric Acid   ? mg/dL   3.5 - 7.2
Calcium   ? H   mg/dL   8.8 - 10.6
TSH   ? - 4.94   uIU/mL
Creatinine   ?   mg/dL   0.67 - 1.17
Creatinine   0.91   mg/dL   0.67 - 1.17
HDL Cholesterol   64 TN   mg/dL   40 - 60
Lab No   ?
`);
const U = name => byName(unread, name);
check('a result that could not be read is a blank row with its unit and range', U('Urea')?.value === '' && U('Urea').unit === 'mg/dL' && U('Urea').refHigh === 43 && U('Urea').flag === '', JSON.stringify(U('Urea')));
check('the unit or a high mark in the same column is not lost', U('Uric Acid')?.unit === 'mg/dL' && U('Calcium')?.unit === 'mg/dL', JSON.stringify([U('Uric Acid'), U('Calcium')]));
check('half a range is not an unread result', !U('TSH') && !unread.some(r => /lab no/i.test(r.name)), JSON.stringify(unread.map(r => r.name)));
check('a result read on a later page fills the blank', U('Creatinine')?.value === '0.91' && U('Creatinine').flag === 'within' && unread.filter(r => r.name === 'Creatinine').length === 1);
check('a garbled high mark beside the number is not its unit', U('HDL Cholesterol')?.value === '64' && U('HDL Cholesterol').unit === 'mg/dL', JSON.stringify(U('HDL Cholesterol')));
check('an empty result has no flag', flagFor('', { low: 3.5, high: 7.2 }) === '' && !decimalSlip('', { low: 3.5, high: 7.2 }));

// Web-made reports centre the result beside a name and its method, which are on two lines.
const centred = parseLabResults(`
BIOCHEMISTRY
Vitamin D 25-OH
(CLIA)   29.8   ng/mL   30.0 - 100.0
Calcium
10.3 H   mg/dL   8.8 - 10.2
(Arsenazo)
Sodium   140   mmol/L
136 - 145
Urea   28.4   mg/dL   17.0 - 43.0
(Urease)
Deficiency
< 20   ng/mL
`);
const C = name => byName(centred, name);
check('a result beside the method, or between it and the name, belongs to the name', C('Vitamin D 25-OH')?.value === '29.8' && C('Vitamin D 25-OH').flag === 'below' && C('Calcium')?.value === '10.3' && C('Calcium').flag === 'above', JSON.stringify(centred));
// The same page photographed at a tilt: brackets misread, specks beside the name, ranges set wide.
const tilted = parseLabResults(`
Vitamin B12   -
(CLA   348   211-911   pg/mL
SGOT (AST
(IFCCY   (AST)   56 H   0-50   U/L
Creatinine   0.68
(Jaffe)   .   0.67 - 1.17   mg/dL
Haemoglobin (Hb
Haemog|   (   )   12.6 L   13.0 - 17.0   g/dL
MCV   :   79.7   fL   83.0   -   101.0
TC/HDL Ratio   3.2   -   3.3 - 4.4
Glucose Tolerance Test
Glucose   95   mg/dL   70 - 100
`);
const T = name => byName(tilted, name);
check('a result on its method\'s line belongs to the name above, with specks and misread brackets', T('Vitamin B12')?.value === '348' && tilted.some(r => /^SGOT/.test(r.name) && r.value === '56') && tilted.some(r => /^Haemoglobin/.test(r.name) && r.value === '12.6'), JSON.stringify(tilted));
check('a range on its method\'s line belongs to the result above', T('Creatinine')?.value === '0.68' && T('Creatinine').refHigh === 1.17, JSON.stringify(T('Creatinine')));
check('a range set wide is one range, and a dash alone is an empty column', T('MCV')?.refLow === 83 && T('MCV').refHigh === 101 && T('TC/HDL Ratio')?.value === '3.2' && T('TC/HDL Ratio').refLow === 3.3, JSON.stringify([T('MCV'), T('TC/HDL Ratio')]));
check('a heading above a test of its own is not its name', T('Glucose')?.value === '95' && !tilted.some(r => /Tolerance/.test(r.name)), JSON.stringify(tilted.map(r => r.name)));

check('the lines around it stay what they were', centred.length === 4 && C('Urea')?.value === '28.4' && C('Sodium')?.refText === '136 - 145', JSON.stringify(centred.map(r => r.name)));

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

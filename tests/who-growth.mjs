// Checks js/health/whoGrowth.js against values printed in WHO's own published tables
// (percentile and z-score xlsx files from who.int; file and row noted per case).
import assert from 'node:assert/strict';
import { assess, lmsAt, valueAtZ, CURVES, zScore, normalCdf, ageInMonths, normalizeSex, growthStandardsCardHTML, LMS } from '../js/health/whoGrowth.js';

let n = 0;
const near = (got, want, tol, label) => { n++; assert.ok(Math.abs(got - want) <= tol, `${label}: got ${got}, want ${want} ±${tol}`); };
const curve = (sex, ind, m, p) => valueAtZ(lmsAt(sex, ind, m), CURVES.find(c => c.p === p).z);

// Published percentile tables (curve values must match WHO's printed numbers).
const pct = [
  // [file, sex, indicator, month, {P: value}, tolerance]
  ['tab_bmi_boys_p_2_5 m36', 'male', 'bmi', 36, { 3: 13.5, 15: 14.4, 50: 15.6, 85: 17, 97: 18.2 }, 0.051],
  ['tab_bmi_girls_p_0_2 m12', 'female', 'bmi', 12, { 3: 13.9, 15: 15, 50: 16.4, 85: 17.9, 97: 19.4 }, 0.051],
  ['bmi-boys-perc-who2007 m120', 'male', 'bmi', 120, { 3: 13.863, 15: 14.875, 50: 16.443, 85: 18.568, 97: 20.985 }, 0.0015],
  ['bmi-boys-perc-who2007 m180', 'male', 'bmi', 180, { 3: 16.186, 50: 19.774, 97: 26.352 }, 0.0015],
  ['lhfa-girls-percentiles day 0', 'female', 'height', 0, { 3: 45.644, 50: 49.148, 97: 52.651 }, 0.0015],
];
for (const [label, sex, ind, m, vals, tol] of pct) {
  for (const [p, v] of Object.entries(vals)) {
    near(curve(sex, ind, m, +p), v, tol, `${label} P${p}`);
    near(assess(sex, ind, m, v).percentile, +p, tol > 0.01 ? 1.5 : 0.1, `${label} percentile of ${v}`);
  }
}

// Published z-score tables (SD lines).
near(zScore('height', 140.196, lmsAt('female', 'height', 150)), -2, 0.001, 'hfa girls m150 -2SD');
near(zScore('height', 167.812, lmsAt('female', 'height', 150)), 2, 0.001, 'hfa girls m150 +2SD');
near(lmsAt('female', 'height', 150).M, 154.004, 0.001, 'hfa girls m150 median');
near(valueAtZ(lmsAt('male', 'weight', 12), -2), 7.7, 0.051, 'wfa boys m12 -2SD');
near(valueAtZ(lmsAt('male', 'weight', 12), 2), 12, 0.051, 'wfa boys m12 +2SD');
near(valueAtZ(lmsAt('male', 'weight', 12), 3), 13.3, 0.051, 'wfa boys m12 +3SD');
near(valueAtZ(lmsAt('male', 'height', 30), 2), 98.7, 0.051, 'lhfa boys m30 +2SD');
near(valueAtZ(lmsAt('male', 'height', 30), -2), 85.1, 0.051, 'lhfa boys m30 -2SD');

// WHO restricted z beyond +3 SD for weight: one extra (SD3 − SD2) step = z 4.
{
  const l = lmsAt('male', 'weight', 12), sd3 = valueAtZ(l, 3), sd2 = valueAtZ(l, 2);
  near(zScore('weight', sd3 + (sd3 - sd2), l), 4, 1e-9, 'restricted z +4');
}

// Table shape and helpers.
for (const s of ['male', 'female']) {
  assert.equal(LMS[s].height.length, 229); assert.equal(LMS[s].bmi.length, 229); assert.equal(LMS[s].weight.length, 121); n += 3;
}
near(normalCdf(0), 0.5, 1e-7, 'cdf 0'); near(normalCdf(1.880794), 0.97, 1e-6, 'cdf 97th'); near(normalCdf(-1.036433), 0.15, 1e-6, 'cdf 15th');
near(ageInMonths('2020-01-01', '2021-01-01'), 12, 0.05, 'age 1y');
assert.equal(lmsAt('male', 'weight', 121), null); assert.equal(assess('male', 'height', 230, 170), null);
assert.equal(normalizeSex('Male'), 'male'); assert.equal(normalizeSex('F'), 'female'); assert.equal(normalizeSex('Other'), null); n += 5;

// Card behaviour.
const today = '2026-12-01';
const kid = { dob: '2018-06-15', gender: 'Female' };
const html = growthStandardsCardHTML(kid, [{ date: '2025-06-15', height: 120, weight: 22 }, { date: '2026-06-15', height: 126, weight: 25 }], today);
assert.match(html, /<svg/); assert.match(html, /percentile/); assert.doesNotMatch(html, /<script|on\w+=/i);
assert.match(growthStandardsCardHTML({ dob: '1990-01-01', gender: 'Male' }, [], today), /under 19/);
assert.match(growthStandardsCardHTML({ dob: '', gender: 'Male' }, [], today), /date of birth/);
assert.match(growthStandardsCardHTML({ dob: '2015-01-01', gender: 'Other' }, [], today), /date of birth and sex/);
assert.match(growthStandardsCardHTML({ dob: '2014-01-01', gender: 'Male' }, [{ date: '2026-01-01', height: 150, weight: 40 }], today), /stop at 10 years/);
n += 7;

console.log(`who-growth: ${n} checks passed`);

// Tests for js/server/loinc.js and scripts/build-loinc-index.mjs.
// scripts/fixtures/loinc-slice.json holds real LOINC entries fetched from the
// NLM LOINC service (see its _source note), so no full LOINC file is needed here.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.LOINC_INDEX_PATH = path.join(ROOT, 'scripts', 'fixtures', 'loinc-slice.json');
const require = createRequire(import.meta.url);
const loinc = require('../js/server/loinc.js');
const { COMMON_TESTS } = require('../js/server/loincCommon.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
const first = (name, unit) => loinc.match([{ name, unit }])[0];
const code = (name, unit) => (first(name, unit).candidates[0] || {}).code;

check('Indian names of common tests', code('FBS', 'mg/dL') === '1558-6' && code('SGPT (ALT)', 'U/L') === '1742-6' && code('Blood Urea', 'mg/dL') === '3091-6');
check('British spelling and brackets', code('Glycated Haemoglobin (HbA1c)', '%') === '4548-4');
check('specimen word in front', code('Serum Creatinine', 'mg/dL') === '2160-0');
check('unit decides mass vs moles: mg/dL', code('Glucose Random', 'mg/dL') === '2345-7');
check('unit decides mass vs moles: mmol/L skips the mg/dL code', code('Glucose', 'mmol/L') === '14749-6', JSON.stringify(first('Glucose', 'mmol/L')));
check('cholesterol in mmol/L is the moles code', code('Cholesterol', 'mmol/L') === '14647-2', JSON.stringify(first('Cholesterol', 'mmol/L')));
// Anirudh's report, 19 Nov 2026: HbA1c printed in mmol/mol was given the % code.
check('mmol/mol is a substance fraction', loinc.propertyForUnit('mmol/mol') === 'SFr');
check('HbA1c in mmol/mol never takes a % code', first('Glycosylated Hemoglobin', 'mmol/mol').candidates.every(c => !['4548-4', '17856-6'].includes(c.code)), JSON.stringify(first('Glycosylated Hemoglobin', 'mmol/mol')));
check('HbA1c in % still matches', code('Glycosylated Hemoglobin', '%') === '4548-4');
// Names from Anirudh's reports, 20 Nov 2026.
check('"Glycosylated" alone (a wrapped name) is HbA1c in %', code('*Glycosylated', '%') === '4548-4' && code('Glycosylated', 'mmol/mol') !== '4548-4');
check('APO-A1 as printed', code('APOLIPOPROTEIN - A1 (APO-A1)', 'mg/dL') === '1869-7');
check('an absolute count in 10³/µL is the count code', code('EOSINOPHILS - ABSOLUTE COUNT', 'X 10³ / μL') === '711-2' && code('Neutrophil-Absolute Count', '10^9/L') === '751-8');
check('a count unit is a count per volume', loinc.propertyForUnit('X 10³ / μL') === 'NCnc' && loinc.propertyForUnit('/cumm') === 'NCnc' && loinc.propertyForUnit('mg/L') === 'MCnc');
check('an absolute count printed in % never takes the count code', code('Eosinophils Absolute', '%') !== '711-2');
check('mean blood glucose is the estimate from HbA1c', code('Mean Blood Glucose', 'mg/dL') === '27353-2');
check('TT3 and TT4 as printed', code('Tri-Iodothyronine Total (TT3)', 'ng/dL') === '3053-6' && code('Thyroxine - Total (TT4)', 'μg/dL') === '3026-2');
check('vitamin B-12 with a hyphen', code('VITAMIN B-12', 'pg/mL') === '2132-9');
check('blood test preferred over urine for a plain name', code('Glucose', 'mg/dL') === '2345-7');
check('urine named on the report picks the urine code', code('Urine Glucose', 'mg/dL') === '2350-7', JSON.stringify(first('Urine Glucose', 'mg/dL')));
check('LDL offers both LOINC codes as similar, for staff to choose', (() => {
  const m = first('LDL Cholesterol', 'mg/dL');
  return m.how === 'similar' &&m.candidates.some(c => c.code === '13457-7') && m.candidates.some(c => c.code === '18262-6');
})(), JSON.stringify(first('LDL Cholesterol', 'mg/dL')));
check('a urine test never takes a blood code from the common list', first('Urine Creatinine', 'mg/dL').candidates.every(c => c.code !== '2160-0') && first('Urine Glucose', 'mg/dL').candidates[0]?.code === '2350-7');
check('a short name in brackets is tried (Mean Cell Volume (MCV) is MCV)', loinc.nameForms('Mean Cell Volume (MCV)').includes('mcv'));
check('unknown test has no candidates', first('Zzz Unknown Marker', 'mg/dL').how === 'none');
check('a name remembered for the space wins', (() => {
  const remembered = new Map([[loinc.norm('S. B12 (CLIA)'), { code: '2132-9', name: 'Cobalamin (Vitamin B12) [Mass/volume] in Serum or Plasma' }]]);
  const m = loinc.match([{ name: 'S. B12 (CLIA)', unit: 'pg/mL' }], remembered)[0];
  return m.how === 'remembered' && m.candidates[0].code === '2132-9';
})());

check('units map to properties', loinc.propertyForUnit('mg/dL') === 'MCnc' && loinc.propertyForUnit('µIU/mL') === 'ACnc' && loinc.propertyForUnit('U/L') === 'CCnc'
  && loinc.propertyForUnit('mmol/L') === 'SCnc' && loinc.propertyForUnit('mEq/L') === 'SCnc' && loinc.propertyForUnit('mm/hr') === 'Vel' && loinc.propertyForUnit('%') === '');

check('search finds by words in any order', loinc.search('hdl cholesterol').some(t => t.code === '2085-9'));
check('search matches the start of words, not inside them (ldl is not vldl)', !loinc.search('ldl').some(t => /VLDL/.test(t.name)) && loinc.search('ldl').some(t => t.code === '13457-7'));
check('search by the start of a word', loinc.search('creat').some(t => t.code === '2160-0'));
check('lookup checks a code', loinc.lookup('2093-3')?.name === 'Cholesterol [Mass/volume] in Serum or Plasma' && loinc.lookup('9999-9') === null);
check('every common test has a valid code and names', COMMON_TESTS.every(t => /^\d{1,7}-\d$/.test(t.code) && t.name && t.names.length));
check('no printed name points at two common tests', (() => {
  const seen = new Map();
  return COMMON_TESTS.every(t => t.names.every(n => { const k = loinc.norm(n); if (seen.has(k) && seen.get(k) !== t.code) return false; seen.set(k, t.code); return true; }));
})());

// Without the full index: common tests still match, search covers them only.
process.env.LOINC_INDEX_PATH = path.join(os.tmpdir(), 'no-such-loinc-index.json');
delete require.cache[require.resolve('../js/server/loinc.js')];
const bare = require('../js/server/loinc.js');
check('no index: common tests still match', bare.match([{ name: 'TSH', unit: 'µIU/mL' }])[0].candidates[0]?.code === '3016-3');
check('no index: search covers the common list', bare.search('vitamin d').some(t => t.code === '62292-8') && !bare.hasFullIndex());

// The index builder reads the CLCI file format (General Name, LOINC Code,
// Fully Specified Name, Long Common Name). Rows below use real codes and names.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loinc-build-'));
const clci = path.join(dir, 'clci.csv');
fs.writeFileSync(clci, [
  'General Name,LOINC Code,Fully Specified Name (FSN),Long Common Name (LCN)',
  'Blood Sugar Fasting,1558-6,Glucose^post CFst:MCnc:Pt:Ser/Plas:Qn,Fasting glucose [Mass/volume] in Serum or Plasma',
  '"Thyroid Stimulating Hormone, TSH",3016-3,Thyrotropin:ACnc:Pt:Ser/Plas:Qn,Thyrotropin [Units/volume] in Serum or Plasma'
].join('\n'));
const out = path.join(ROOT, 'data', 'loinc', 'loinc-lab.json');
const hadIndex = fs.existsSync(out);
const backup = hadIndex ? fs.readFileSync(out) : null;
try {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-loinc-index.mjs'), '--clci', clci, '--loinc-version', 'test'], { stdio: 'pipe' });
  const built = JSON.parse(fs.readFileSync(out, 'utf8'));
  const tsh = built.tests.find(t => t.c === '3016-3');
  check('index builder reads CLCI rows, quoted names and the FSN parts',
    built.tests.length === 2 && tsh && tsh.ind.includes('Thyroid Stimulating Hormone, TSH') && tsh.ind.includes('Thyroid Stimulating Hormone') && tsh.prop === 'ACnc' && tsh.sys === 'Ser/Plas' && tsh.scale === 'Qn' && tsh.in === 1,
    JSON.stringify(built.tests));
} finally {
  if (backup) fs.writeFileSync(out, backup); else fs.rmSync(out, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
}

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

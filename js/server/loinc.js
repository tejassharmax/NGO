/**
 * loinc.js
 * Matches the test names printed on lab reports to LOINC codes, and searches
 * LOINC for the "Which test is this?" picker.
 *
 * Sources, in the order a name is tried:
 *   1. Names staff have matched before in this space (passed in by the caller).
 *   2. loincCommon.js: Indian report spellings of common tests, each code checked.
 *   3. The full LOINC laboratory index, built from the official Loinc.csv by
 *      scripts/build-loinc-index.mjs into data/loinc/loinc-lab.json. It is not
 *      in git and not served (LOINC licence, size). Without it, 1 and 2 still
 *      work and search covers the common list only.
 *
 * Only test names and units come in here: never a person or a result.
 * A value is never converted. Its printed unit picks the LOINC property
 * (mg/dL is mass, mmol/L is moles), and the property is part of the code.
 */

const fs = require('fs');
const path = require('path');
const { COMMON_TESTS } = require('./loincCommon');

const INDEX_PATH = process.env.LOINC_INDEX_PATH || path.join(__dirname, '..', '..', 'data', 'loinc', 'loinc-lab.json');
const MAX_CANDIDATES = 3;
const MAX_SEARCH = 20;

/** Lower-case words only, with British spellings and µ evened out. */
function norm(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[µμ]/g, 'u')
    .replace(/haem/g, 'hem')
    .replace(/\boestr/g, 'estr')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** LOINC systems for blood, serum, plasma and red cells. */
const BLOOD_SYSTEM = /^(?:Bld|Ser|Plas|RBC)/;

const OTHER_SAMPLE = /\b(?:urine|urinary|stool|faecal|fecal|csf|spinal|sputum|semen|fluid|swab|tissue)\b/;

const SPECIMEN_WORDS = /^(?:serum|s|plasma|blood|whole blood|urine)\s+/;

/** The forms of a printed name worth looking up: as printed, without brackets, without a specimen word. */
function nameForms(printed) {
  const forms = new Set();
  const add = t => { const n = norm(t); if (n) { forms.add(n); forms.add(n.replace(SPECIMEN_WORDS, '')); } };
  add(printed);
  add(String(printed || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));
  // A short name in brackets is often the one lists use: "Mean Cell Volume (MCV)".
  (String(printed || '').match(/\(([^)]{2,12})\)/g) || []).forEach(b => add(b.slice(1, -1)));
  return [...forms].filter(Boolean);
}

/**
 * Printed units and the LOINC property each one means. A unit not listed here
 * (%, ratio, fL) does not decide the property.
 */
const UNIT_PROPERTIES = [
  [/^(?:m|u|n|p)?mol\/l$|^meq\/l$/, 'SCnc'], // mmol/L, µmol/L, mEq/L
  [/^(?:u|m)iu\/(?:ml|l)$/, 'ACnc'], // µIU/mL, mIU/L (TSH)
  [/^(?:iu|u)\/l$/, 'CCnc'], // U/L, IU/L (enzymes)
  [/^(?:g|gm|mg|ug|mcg|ng|pg)\/(?:dl|ml|l)$|^(?:g|gm|mg)%$/, 'MCnc'], // mg/dL, ng/mL, gm%
  [/^mm\/(?:hr|h|1sthr)$/, 'Vel'], // mm/hr (ESR)
  [/^mmol\/mol$/, 'SFr'], // HbA1c in IFCC units; the % codes are mass fractions
  // Cell counts: x10³/µL, 10^3/uL, /cumm, cells/µL (absolute counts).
  [/^(?:x?10(?:\^|\*\*?)?[369]|x?10[³⁶⁹])?\/(?:ul|mm3|cumm|cmm|l)$|^cells\/(?:ul|cumm|mm3)$/, 'NCnc']
];

/**
 * A value in % is a fraction of something (mass, volume, number or substance
 * fraction): it never takes a per-volume code such as an absolute count.
 */
function isPercent(unit) {
  return String(unit || '').trim() === '%';
}

/** The LOINC property a printed unit implies, or '' when the unit does not decide it. */
function propertyForUnit(unit) {
  const u = String(unit || '').toLowerCase().replace(/[µμ]/g, 'u').replace(/[×]/g, 'x').replace(/\s+/g, '');
  const hit = UNIT_PROPERTIES.find(([pattern]) => pattern.test(u));
  return hit ? hit[1] : '';
}

let index = null; // { version, tests, exact: Map, hay: string[] } once loaded
let indexState = 'unloaded'; // 'unloaded' | 'loaded' | 'missing'

/**
 * Related names that a great many codes share ("Serum", "Quantitative") say
 * nothing about which test it is; build-loinc-index.mjs leaves them out.
 */
function loadIndex() {
  if (indexState !== 'unloaded') return index;
  try {
    const raw = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
    const tests = Array.isArray(raw.tests) ? raw.tests : [];
    const exact = new Map();
    const put = (key, i) => {
      if (!key) return;
      const list = exact.get(key);
      if (list) { if (!list.includes(i)) list.push(i); } else exact.set(key, [i]);
    };
    const hay = tests.map((t, i) => {
      put(norm(t.comp), i);
      put(norm(String(t.comp || '').split('^')[0]), i);
      put(norm(String(t.n || '').split(' [')[0]), i);
      put(norm(String(t.s || '').split(' ')[0]), i);
      (t.alt || []).forEach(a => put(norm(a), i));
      (t.ind || []).forEach(a => put(norm(a), i));
      // Padded with spaces so whole words can be found with includes(' word ').
      return ` ${norm([t.n, t.s, t.comp, ...(t.alt || []), ...(t.ind || [])].join(' '))} `;
    });
    index = { version: raw.version || '', tests, exact, hay };
    indexState = 'loaded';
    console.log(`[loinc] ${tests.length} laboratory codes loaded (LOINC ${index.version || 'version unknown'})`);
  } catch (err) {
    indexState = 'missing';
    if (err.code !== 'ENOENT') console.warn('[loinc] Could not read the LOINC index:', err.message);
  }
  return index;
}

/** Whether the full LOINC index is in place (search then covers all of LOINC). */
function hasFullIndex() {
  return !!loadIndex();
}

function systemScore(sys, printed) {
  if (/urine/.test(printed)) return /Urine/.test(sys) ? 0 : 3;
  if (sys === 'Ser/Plas') return 0;
  if (sys === 'Bld') return 1;
  if (sys === 'Ser' || sys === 'Plas') return 2;
  return 3;
}

/** 1 for tests on the Common Lab Codes for India list, which Indian labs use. */
const indian = t => (t.in ? 1 : 0);

function asCandidate(t) {
  return { code: t.c, name: t.n };
}

/** Index codes for one printed name, best first. */
function fromIndex(forms, prop, printed, unit = '') {
  const idx = loadIndex();
  if (!idx) return { how: 'none', candidates: [] };
  const hits = new Set();
  forms.forEach(f => (idx.exact.get(f) || []).forEach(i => hits.add(i)));
  let how = 'loinc';
  if (!hits.size) {
    // No name matches exactly ("LDL Cholesterol" is "Cholesterol in LDL" in
    // LOINC): take codes whose names hold every printed word, for staff to check.
    const shortest = forms.reduce((a, b) => (b.length < a.length ? b : a));
    const words = shortest.split(' ').map(w => ` ${w} `);
    idx.hay.forEach((hay, i) => { if (words.every(w => hay.includes(w))) hits.add(i); });
    how = 'similar';
  }
  let list = [...hits].map(i => idx.tests[i]);
  // A name that says urine (or another sample) is never a blood, serum or plasma test.
  if (OTHER_SAMPLE.test(printed)) list = list.filter(t => !BLOOD_SYSTEM.test(t.sys || ''));
  if (!list.length) return { how: 'none', candidates: [] };
  const quantitative = list.filter(t => t.scale === 'Qn');
  if (quantitative.length) list = quantitative;
  if (isPercent(unit)) {
    // Never a per-volume code (counts, mass or moles per volume) for a value in %.
    list = list.filter(t => !/Cnc$/.test(t.prop || ''));
    if (!list.length) return { how: 'none', candidates: [] };
  }
  if (prop) {
    // The printed unit decides the property. No code in that unit means no
    // match: a code for the same test in another unit would be a wrong code
    // (HbA1c in mmol/mol is not the HbA1c % code). Staff pick it instead.
    list = list.filter(t => t.prop === prop);
    if (!list.length) return { how: 'none', candidates: [] };
  }
  const rank = t => (t.r > 0 ? t.r : Number.MAX_SAFE_INTEGER);
  list.sort((a, b) => indian(b) - indian(a) || systemScore(a.sys, printed) - systemScore(b.sys, printed) || rank(a) - rank(b) || a.n.length - b.n.length);
  return { how, candidates: list.slice(0, MAX_CANDIDATES).map(asCandidate) };
}

const commonByName = new Map();
COMMON_TESTS.forEach(t => t.names.forEach(n => commonByName.set(norm(n), t)));

/**
 * Candidate codes for each printed test.
 * @param {{name: string, unit?: string}[]} items
 * @param {Map<string, {code: string, name: string}>} [remembered] earlier staff matches in this space, keyed by norm(name)
 * @returns {{name: string, unit: string, how: string, candidates: {code: string, name: string}[]}[]}
 *   how: 'remembered' | 'common' | 'loinc' (a LOINC name or other name matched) |
 *   'similar' (every printed word is in the LOINC name; staff must check) | 'none'
 */
function match(items, remembered = new Map()) {
  return items.map(({ name, unit = '' }) => {
    const forms = nameForms(name);
    const prop = propertyForUnit(unit);
    const printed = norm(name);
    for (const f of forms) {
      const r = remembered.get(f);
      if (r) return { name, unit, how: 'remembered', candidates: [{ code: r.code, name: r.name }] };
    }
    // The common list holds blood, serum and plasma tests only, so a name that
    // says urine (or another sample) must not match it ("Urine Creatinine").
    const otherSample = OTHER_SAMPLE.test(printed);
    for (const f of otherSample ? [] : forms) {
      const c = commonByName.get(f);
      // A common test in another unit (glucose in mmol/L) is a different code.
      if (c && (!prop || prop === c.prop) && !(isPercent(unit) && !/Fr$/.test(c.prop))) {
        return { name, unit, how: 'common', candidates: [{ code: c.code, name: c.name }] };
      }
    }
    return { name, unit, ...fromIndex(forms, prop, printed, unit) };
  });
}

/**
 * LOINC tests whose names contain every word typed, most common first.
 * @param {string} text
 */
function search(text) {
  const words = norm(text).split(' ').filter(Boolean);
  if (!words.length) return [];
  // Each typed word must start a word in the name: "ldl" finds LDL, not VLDL.
  const has = hay => words.every(w => hay.includes(` ${w}`));
  const idx = loadIndex();
  if (!idx) {
    return COMMON_TESTS
      .filter(t => has(` ${norm([t.name, ...t.names].join(' '))} `))
      .slice(0, MAX_SEARCH)
      .map(t => ({ code: t.code, name: t.name }));
  }
  const out = [];
  for (let i = 0; i < idx.tests.length; i++) {
    if (has(idx.hay[i])) out.push(idx.tests[i]);
  }
  const rank = t => (t.r > 0 ? t.r : Number.MAX_SAFE_INTEGER);
  out.sort((a, b) => indian(b) - indian(a) || rank(a) - rank(b) || systemScore(a.sys, '') - systemScore(b.sys, '') || a.n.length - b.n.length);
  return out.slice(0, MAX_SEARCH).map(asCandidate);
}

/** The official entry for a code, or null (used to check a code staff chose). */
function lookup(code) {
  const c = String(code || '').trim();
  const common = COMMON_TESTS.find(t => t.code === c);
  if (common) return { code: common.code, name: common.name };
  const idx = loadIndex();
  const t = idx && idx.tests.find(x => x.c === c);
  return t ? asCandidate(t) : null;
}

/** Reset the cached index (tests point LOINC_INDEX_PATH at a fixture). */
function _reload() {
  index = null;
  indexState = 'unloaded';
}

module.exports = { match, search, lookup, hasFullIndex, norm, nameForms, propertyForUnit, _reload, INDEX_PATH };

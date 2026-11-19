/**
 * labReportParser.js
 * Finds every test result in a lab report other than the blood count values
 * that bloodReportParser.js fills into the form: sugar, cholesterol, thyroid,
 * liver, kidney, vitamins and the rest. Pure functions only.
 *
 * A result row is a test name followed by a number and at least a unit or a
 * printed reference range ("Glucose Fasting   98   mg/dL   70 - 100"). Rows
 * with neither are skipped, which keeps out ages, page numbers and dates.
 *
 * The reference range is only ever the one printed on the report. When it
 * depends on sex or age, the person's own is used; when it cannot be told
 * apart, the printed text is kept and no flag is set. Nothing here decides
 * which LOINC code a test is: that is js/server/loinc.js, and a person checks
 * every row before anything is saved.
 */

import { NUMBER, RANGE, toLines } from './reportText.js';

/** Words that start lines which are never results: headings, patient and report details. */
const NOT_A_TEST = /^(?:test(?:\s+name)?|investigation|parameter|name|patient|age|sex|gender|d\.?o\.?b|date|time|ref(?:erred|erence)?|bio\.?\s*ref|sample|specimen|collected|collection|received|reported|report|registered|registration|reg|lab(?:oratory)?|page|uhid|id|mobile|phone|tel|dr|doctor|consultant|method|units?|result|value|interval|remarks?|comments?|notes?|interpretation|end\s+of|signature|barcode|bill|address|city|pin|email|website|printed|status|visit|location|client|centre|center|branch)\b/i;

/** A unit as printed: mg/dL, µIU/mL, U/L, %, mm/hr, fL, x10^3/µL, mEq/L, ratio. */
const UNIT = /^(?:%|(?:[a-zµμ]{1,6}|10\^?\d+|x\s*10\^?\d+)(?:\s*\/\s*[a-zµμ0-9.^]{1,8}){1,2}|fl|pg|ratio|index|secs?|seconds|mm\/?hr|g%|gm%|mg%|iu|u|meq\/l)$/i;

/** Words printed beside a result that are flags, not units ("High", "L", "*"). */
const FLAG_WORD = /^(?:h|l|high|low|normal|abnormal|\*+|↑|↓|critical)$/i;

/** Labels before a printed range that tie it to sex, age or a category. */
const SEX_LABEL = /\b(males?|men|m|females?|women|f)\s*[:\-–]?\s*$/i;
const AGE_LABEL = /\b(child(?:ren)?|p(?:a)?ediatric|infants?|new\s*borns?|adults?)\s*[:\-–]?\s*$/i;
const NORMAL_LABEL = /\b(normal|desirable|optimal|sufficient|non[-\s]?diabetic|reference|negative)\s*[:\-–]?\s*$/i;
const OTHER_CATEGORY = /\b(borderline|high|very\s+high|low|deficien\w*|insufficien\w*|pre[-\s]?diabet\w*|diabet\w*|toxic|elevated|near\s+optimal|intermediate|risk)\b/i;

/** A result value as printed: a number, possibly with <, > or a high/low flag stuck to it. */
const VALUE = /^([<>]=?|≤|≥)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d*\.\d+|\d+)\s*([HL]\*?|\*)?$/i;

const LIMIT_ONE = /(<=|>=|≤|≥|<|>|upto|up\s+to|less\s+than|more\s+than|below|above)\s*(\d*\.?\d+)/i;

function num(token) {
  const n = Number(String(token).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Age in whole years on a date, or null. */
export function ageOn(dob, onDate) {
  if (!dob) return null;
  const birth = new Date(`${String(dob).slice(0, 10)}T00:00:00Z`);
  const on = onDate ? new Date(`${String(onDate).slice(0, 10)}T00:00:00Z`) : new Date();
  if (Number.isNaN(birth.getTime()) || Number.isNaN(on.getTime()) || on < birth) return null;
  let years = on.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday = on.getUTCMonth() < birth.getUTCMonth()
    || (on.getUTCMonth() === birth.getUTCMonth() && on.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) years -= 1;
  return years;
}

/** Every range or single limit in a piece of text, with the words just before it. */
function rangesIn(text) {
  const found = [];
  const re = new RegExp(`${RANGE.source}|${LIMIT_ONE.source}`, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(0, m.index);
    if (m[1] !== undefined) {
      const low = num(m[1]);
      const high = num(m[2]);
      if (low !== null && high !== null && low <= high) found.push({ low, high, before, text: m[0] });
    } else {
      const op = m[3].toLowerCase().replace(/\s+/g, ' ');
      const value = num(m[4]);
      if (value === null) continue;
      const below = /^(<|<=|≤|upto|up to|less than|below)$/.test(op);
      const inclusive = /^(<=|≤|>=|≥|upto|up to)$/.test(op);
      found.push(below
        ? { low: null, high: value, highInclusive: inclusive, before, text: m[0] }
        : { low: value, high: null, lowInclusive: inclusive, before, text: m[0] });
    }
  }
  return found;
}

/**
 * The reference range that applies to this person, from the range text
 * printed beside a result. Returns { low, high, text } with null bounds when
 * no single range can be chosen; the printed text is always kept.
 * @param {string} text
 * @param {{sex?: string, age?: number|null}} person
 */
export function pickRange(text, { sex = '', age = null } = {}) {
  const printed = String(text || '').trim();
  const none = { low: null, high: null, text: printed };
  const ranges = rangesIn(printed);
  if (!ranges.length) return none;
  if (ranges.length === 1 && !OTHER_CATEGORY.test(ranges[0].before)) return { ...ranges[0], text: printed };

  const sexOf = r => {
    const m = SEX_LABEL.exec(r.before.slice(-12));
    if (!m) return '';
    return /^f|^wom/i.test(m[1]) ? 'female' : 'male';
  };
  const bySex = ranges.filter(r => sexOf(r));
  if (bySex.length >= 2) {
    const want = /^f/i.test(sex) ? 'female' : /^m/i.test(sex) ? 'male' : '';
    const match = want ? bySex.filter(r => sexOf(r) === want) : [];
    return match.length === 1 ? { ...match[0], text: printed } : none;
  }

  const ageGroupOf = r => {
    const m = AGE_LABEL.exec(r.before.slice(-16));
    if (!m) return '';
    return /^adult/i.test(m[1]) ? 'adult' : 'child';
  };
  const byAge = ranges.filter(r => ageGroupOf(r));
  if (byAge.length >= 2) {
    if (age === null || age === undefined) return none;
    const want = age >= 18 ? 'adult' : 'child';
    const match = byAge.filter(r => ageGroupOf(r) === want);
    return match.length === 1 ? { ...match[0], text: printed } : none;
  }

  // Category ranges (Desirable < 200, Borderline 200-239, High >= 240): the
  // normal one is the reference, when exactly one is labelled that way.
  const normal = ranges.filter(r => NORMAL_LABEL.test(r.before.slice(-20)));
  if (normal.length === 1) return { ...normal[0], text: printed };
  return none;
}

/** below / within / above the range, or '' when it cannot be said. */
export function flagFor(value, range) {
  const v = num(value);
  if (v === null || !range || (range.low === null && range.high === null)) return '';
  if (decimalSlip(value, range)) return '';
  if (range.low !== null && (range.lowInclusive === false ? v <= range.low : v < range.low)) return 'below';
  if (range.high !== null && (range.highInclusive === false ? v >= range.high : v > range.high)) return 'above';
  return 'within';
}

const hasDecimal = n => !Number.isInteger(n);

/**
 * True when the value and its range look like one of them lost a decimal point
 * (photos often do): 15.1 against "116 - 146" (really 11.6 - 14.6), or 151
 * against "11.6 - 14.6". Flagging that pair would be wrong, so no flag is set
 * and the person is asked to check the range. A real far-off value such as
 * CRP 50 against "< 5" is not caught by this: both sides are whole numbers.
 * @param {string|number} value
 * @param {{low: number|null, high: number|null}} range
 */
export function decimalSlip(value, range) {
  const v = num(value);
  if (v === null || !range) return false;
  const bounds = [range.low, range.high].filter(b => b !== null && b !== undefined);
  if (!bounds.length) return false;
  const lo = range.low ?? range.high;
  const hi = range.high ?? range.low;
  const fits = x => x >= lo * 0.5 && x <= hi * 2;
  if (fits(v)) return false;
  if (hasDecimal(v) && bounds.every(b => Number.isInteger(b) && b >= 10)) return fits(v * 10);
  if (Number.isInteger(v) && v >= 10 && bounds.some(hasDecimal)) return fits(v / 10);
  return false;
}

/** Lower-case name with spelling and spacing evened out, for matching and de-duplicating. */
export function normaliseTestName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[,.:;()[\]*#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeName(name) {
  const letters = (name.match(/[a-z]/gi) || []).length;
  if (letters < 2 || name.length > 60) return false;
  if (name.split(/\s+/).length > 8) return false;
  return !NOT_A_TEST.test(name.trim());
}

/**
 * One row as { name, value, unit, rangeText } or null. Columns are runs of two
 * or more spaces (pdf.js and OCR output keep table columns apart that way).
 */
function readRow(line) {
  const cols = line.split(/\s{2,}|\s*\|\s*/).map(c => c.trim()).filter(Boolean);
  if (cols.length >= 2 && looksLikeName(cols[0])) {
    for (let i = 1; i < cols.length; i++) {
      // "98 mg/dL" in one column: split the number from its unit.
      const joined = /^([<>]=?|≤|≥)?\s*(\d[\d,]*\.?\d*|\.\d+)\s*([HL]\*?|\*)?\s+(\S.*)$/i.exec(cols[i]);
      const plain = VALUE.exec(cols[i]);
      if (!plain && !(joined && UNIT.test(joined[4].trim()))) {
        // A method or specimen column between the name and the result is allowed.
        if (/\d/.test(cols[i])) return null;
        continue;
      }
      const value = plain ? `${plain[1] || ''}${plain[2]}` : `${joined[1] || ''}${joined[2]}`;
      const after = cols.slice(i + 1).filter(c => !FLAG_WORD.test(c));
      let unit = joined && !plain ? joined[4].trim() : '';
      if (!unit && after.length && UNIT.test(after[0])) unit = after.shift();
      // Some labs print the unit after the range ("11.6 - 14.6   %").
      if (!unit && after.length > 1 && UNIT.test(after[after.length - 1])) unit = after.pop();
      let rangeText = after.join('  ');
      const trailing = /\s+(\S+)$/.exec(rangeText);
      if (!unit && trailing && UNIT.test(trailing[1]) && /\d/.test(rangeText.slice(0, trailing.index))) {
        unit = trailing[1];
        rangeText = rangeText.slice(0, trailing.index).trim();
      }
      return { name: cols[0], value, unit, rangeText };
    }
    return null;
  }
  // No column gaps (some scans): the name is everything before the first
  // number that has at least two letters in front of it.
  NUMBER.lastIndex = 0;
  let m;
  while ((m = NUMBER.exec(line))) {
    const name = line.slice(0, m.index).replace(/[:\-–=]+\s*$/, '').trim();
    if (!looksLikeName(name)) continue;
    const rest = line.slice(m.index + m[0].length).trim();
    const unitMatch = /^([HL]\*?\s+)?(\S+)/i.exec(rest);
    const unit = unitMatch && UNIT.test(unitMatch[2]) ? unitMatch[2] : '';
    const rangeText = unit ? rest.slice(rest.indexOf(unit) + unit.length).trim() : rest.replace(/^[HL]\*?\s+/i, '');
    return { name, value: m[1], unit, rangeText };
  }
  return null;
}

/**
 * Read every result row of a lab report that is not one of the blood count
 * values handled elsewhere.
 * @param {string} text the report's text, one printed line per line
 * @param {object} [options]
 * @param {string} [options.sex] the person's sex as on their profile
 * @param {string} [options.dob] their date of birth (YYYY-MM-DD)
 * @param {string} [options.date] the report date, for their age on that day
 * @param {(name: string) => boolean} [options.skipName] names read elsewhere (the blood count)
 * @param {string[]} [options.skipLines] lines already read elsewhere
 * @returns {{name: string, value: string, unit: string, refLow: number|null, refHigh: number|null, refText: string, flag: string, line: string}[]}
 */
export function parseLabResults(text, { sex = '', dob = '', date = '', skipName = () => false, skipLines = [] } = {}) {
  const skip = new Set(skipLines);
  const age = ageOn(dob, date);
  const seen = new Set();
  const results = [];
  for (const line of toLines(text)) {
    if (skip.has(line)) continue;
    const row = readRow(line);
    if (!row || (!row.unit && !rangesIn(row.rangeText).length)) continue;
    if (skipName(row.name)) continue;
    const key = normaliseTestName(row.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const range = pickRange(row.rangeText, { sex, age });
    results.push({
      name: row.name.replace(/[:\-–]+$/, '').trim(),
      value: row.value,
      unit: row.unit,
      refLow: range.low,
      refHigh: range.high,
      refText: range.text,
      flag: /^[<>≤≥]/.test(row.value) ? '' : flagFor(row.value, range),
      line
    });
  }
  return results;
}

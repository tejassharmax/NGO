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
const UNIT = /^(?:%|(?:[a-zµμ]{1,6}|10\^?[\d³⁶⁹]+|[x×]\s*10\^?[\d³⁶⁹]+)(?:\s*\/\s*[a-zµμ0-9.^]{1,8}){1,2}|fl|pg|ratio|index|secs?|seconds|mm\/?hr|g%|gm%|mg%|iu|u|meq\/l)$/i;

/** A unit, also when printed with spaces ("X 10³ / µL", "mg / dL"). */
function isUnit(text) {
  const t = String(text || '').trim();
  return UNIT.test(t) || UNIT.test(t.replace(/\s+/g, ''));
}

/** A word column beside a range that says whose range it is; kept with the range. */
const RANGE_LABEL = /^(?:normal|desirable|optimal|reference|males?|females?|men|women|adults?|child(?:ren)?|negative|non[-\s]?diabetic)\s*[:\-–]?$/i;

/**
 * The printed range without the columns around it that are not the range: the
 * method ("Urease", "CHOD PAP", "Calculated"), a stray dash, a footnote pointer
 * ("Refer to below table"). Columns holding a number are the range; a label
 * column ("Normal", "Male") is kept when a number column follows it.
 * @param {string[]} cols the columns after the result and unit
 */
export function rangeColumns(cols) {
  // A column is part of the range when it holds a range or limit, or starts with
  // a number. A method with a digit in it ("L-g-g-3-Carboxy-") does neither.
  const isRange = c => rangesIn(c).length > 0 || /^[<>≤≥]?\s*\d/.test(c);
  const kept = [];
  cols.forEach((c, i) => {
    if (isRange(c)) kept.push(c);
    else if (RANGE_LABEL.test(c) && cols.slice(i + 1).some(isRange)) kept.push(c);
  });
  return kept.join('  ').replace(/^[\s\-–—:,;]+/, '').trim();
}

/** Words printed beside a result that are flags, not units ("High", "L", "*"). */
const FLAG_WORD = /^(?:h|l|high|low|normal|abnormal|\*+|↑|↓|critical)$/i;

/** Labels before a printed range that tie it to sex, age or a category. */
const SEX_LABEL = /\b(males?|men|m|females?|women|f)\s*[:\-–]?\s*$/i;
const AGE_LABEL = /\b(child(?:ren)?|p(?:a)?ediatric|infants?|new\s*borns?|adults?)\s*[:\-–]?\s*$/i;
const NORMAL_LABEL = /\b(normal|desirable|optimal|sufficient|sufficiency|non[-\s]?diabetic|reference|negative)\s*[:\-–]?\s*$/i;
const INTERPRETIVE = /\b(?:suggest\w*|indicat\w*|seen\s+in|consistent\s+with|associated|control|elevated\s+ratio|refer\s+to)\b/i;
const OTHER_CATEGORY = /\b(borderline|high|very\s+high|low|deficien\w*|insufficien\w*|pre[-\s]?diabet\w*|diabet\w*|toxic|elevated|near\s+optimal|intermediate|risk)\b/i;

/** A result value as printed: a number, possibly with <, > or a high/low flag stuck to it. */
const VALUE = /^([<>]=?|≤|≥)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d*\.\d+|\d+)\s*([HL]\*?|\*)?\s*$/i;

/** "?" where the result stands: OCR could not read it with confidence. A unit may follow in the same column. */
const UNREAD = /^[<>≤≥]?\s*\?(?:\s*(?:[HL]\*?|\*))?(?:\s+(\S.*))?$/i;

const LIMIT_ONE = /(<=|>=|≤|≥|<|>|upto|up\s+to|less\s+than|more\s+than|below|above)\s*(\d*\.?\d+)/i;

function num(token) {
  const text = String(token).replace(/,/g, '').trim();
  const n = Number(text);
  return text && Number.isFinite(n) ? n : null;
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
  // A note rather than a normal range: "> 2.0 suggests alcoholic liver",
  // "90 - 120 : Excellent Control". The text is kept; no flag is set.
  if (INTERPRETIVE.test(printed)) return none;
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
  // "Adults : 200-360  Children (0-4 days): 130-275 ...": the one adult range,
  // for an adult. A child's own range is left to the person reading it.
  const adultOnly = byAge.filter(r => ageGroupOf(r) === 'adult');
  if (adultOnly.length === 1 && byAge.length === 1 && age !== null && age !== undefined && age >= 18) {
    return { ...adultOnly[0], text: printed };
  }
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
  // A one-sided limit ("< 150", "> 40") has no bound on its other side: Lead
  // 26.26 against "< 150" is a plain result, not a lost decimal point.
  const lo = range.low ?? 0;
  const hi = range.high ?? Infinity;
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

/** "*Glucose", "#Iron": marks some labs put before a test's name. */
function cleanName(name) {
  return String(name || '').replace(/^[*#•\s]+/, '').replace(/[:\-–]+$/, '').trim();
}

function looksLikeName(name) {
  const letters = (name.match(/[a-z]/gi) || []).length;
  if (letters < 2 || name.length > 60) return false;
  if (name.split(/\s+/).length > 8) return false;
  const t = name.trim();
  // Lines of a footnote or a category table, not results: "the month before
  // sampling, 25%", "130-159 - Borderline High, 160", "CHD Risk Equivalents < 100",
  // "Children (0-4 days)", "Rauscher, E., et coll., ... 324", "reaches a peak after 24".
  if (/[,<>=≤≥(]$/.test(t)) return false;
  if (/^[<>≤≥]|^\d+(?:\.\d+)?\s*[-–]\s*\d/.test(t)) return false;
  if ((t.match(/,/g) || []).length >= 2) return false;
  if ((t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) return false; // "Children (0-4 days)" cut inside the bracket
  if (/^[a-z]/.test(t) && t.split(/\s+/).length >= 3) return false;
  if (CATEGORY_NAME.test(cleanName(t))) return false;
  return !NOT_A_TEST.test(cleanName(t));
}

/** Rows of a category table ("Desirable  <200", "High  >240"), which are not results. */
const CATEGORY_NAME = /^(?:desirable|optimal|near\s+optimal|above\s+optimal|borderline(?:\s+high)?|high|very\s+high|low|normal|abnormal|diabetic|pre[-\s]?diabet\w*|non[-\s]?diabetic|deficien\w*|insufficien\w*|sufficien\w*|toxic(?:ity)?|(?:excellent|good|fair|poor|unsatisfactory)\s+control|males?|females?|men|women|adults?|child(?:ren)?|infants?|new\s*borns?|neonates?)$/i;

/** The number just read is the start of a range ("4 -6 hrs", "225 - 535"), not a result. */
const RANGE_CONTINUES = /^[-–]\s*\d/;

/**
 * One row as { name, value, unit, rangeText } or null. Columns are runs of two
 * or more spaces (pdf.js and OCR output keep table columns apart that way).
 * The value is '' when the row is there but its result could not be read.
 */
function readRow(line) {
  const cols = line.split(/\s{2,}|\s*\|\s*/).map(c => c.trim()).filter(Boolean);
  if (cols.length >= 2 && looksLikeName(cols[0])) {
    for (let i = 1; i < cols.length; i++) {
      // "98 mg/dL" in one column: split the number from its unit.
      const joined = /^([<>]=?|≤|≥)?\s*(\d[\d,]*\.?\d*|\.\d+)\s*([HL]\*?|\*)?\s+(\S.*)$/i.exec(cols[i]);
      // One or two letters after the number that are no unit: a high/low mark OCR garbled ("64 TN").
      const plain = VALUE.exec(joined && /^[a-z]{1,2}\.?$/i.test(joined[4]) && !isUnit(joined[4]) ? cols[i].slice(0, -joined[4].length) : cols[i]);
      const unread = UNREAD.exec(cols[i]);
      if (unread && unread[1] && !isUnit(unread[1])) return null; // "? - 50": a range
      if (!plain && !unread && !(joined && isUnit(joined[4]))) {
        // A method or specimen column between the name and the result is allowed.
        if (/\d/.test(cols[i])) return null;
        continue;
      }
      const value = unread ? '' : plain ? `${plain[1] || ''}${plain[2]}` : `${joined[1] || ''}${joined[2]}`;
      const after = cols.slice(i + 1).filter(c => !FLAG_WORD.test(c));
      if (after.length && (RANGE_CONTINUES.test(after[0]) || /^[,;]/.test(after[0]))) return null;
      let unit = unread ? unread[1] || '' : joined && !plain ? joined[4].trim() : '';
      if (!unit && after.length && isUnit(after[0])) unit = after.shift();
      // Some labs print the unit after the range ("11.6 - 14.6   %").
      if (!unit && after.length > 1 && isUnit(after[after.length - 1])) unit = after.pop();
      // A sentence going on after the unit ("4.55 %, Inter assay %CV ..."): a note.
      if (after.length && /^[,;]/.test(after[0])) return null;
      // A unit run together with the range in one column ("X 10³ / µL 0.02 - 0.5").
      if (!unit && after.length) {
        const lead = /^((?:[x×]\s*)?10\s*\^?\s*[\d³⁶⁹]+\s*\/\s*[a-zµμ0-9]{1,6})\s+(.*\d.*)$/i.exec(after[0]);
        if (lead && isUnit(lead[1])) { unit = lead[1]; after[0] = lead[2]; }
      }
      let rangeText = rangeColumns(after);
      const trailing = /\s+(\S+)$/.exec(rangeText);
      if (!unit && trailing && isUnit(trailing[1]) && /\d/.test(rangeText.slice(0, trailing.index))) {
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
    // A number with no name before it ("25" of "25-OH Vitamin D") is part of
    // the name: look further. A name that is not a test ends the line: reading
    // on would take a later number of the same note ("Male: 225 - 535").
    if ((name.match(/[a-z]/gi) || []).length < 2) continue;
    if (!looksLikeName(name)) return null;
    const rest = line.slice(m.index + m[0].length).trim();
    if (RANGE_CONTINUES.test(rest) || /^[,;]/.test(rest)) return null;
    const unitMatch = /^([HL]\*?\s+)?([^\s,;]+)/i.exec(rest);
    const unit = unitMatch && isUnit(unitMatch[2]) ? unitMatch[2] : '';
    const rangeText = (unit ? rest.slice(rest.indexOf(unit) + unit.length).trim() : rest.replace(/^[HL]\*?\s+/i, '')).trim();
    if (/^[,;]/.test(rangeText)) return null; // "4.55 %, Inter assay ...": a sentence, not a result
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
 *   A row whose result could not be read has the value ''.
 * @returns {{name: string, value: string, unit: string, refLow: number|null, refHigh: number|null, refText: string, flag: string, line: string}[]}
 */
export function parseLabResults(text, { sex = '', dob = '', date = '', skipName = () => false, skipLines = [] } = {}) {
  const skip = new Set(skipLines);
  const age = ageOn(dob, date);
  const byKey = new Map();
  const rows = [];
  // The result a range printed on the following lines belongs to, while those
  // lines continue: "VITAMIN B-12  296 pg/mL" then "197 - 771", or a
  // "Bio. Ref. Interval :-" line then "Men: ..." and "Women: ..." lines.
  let open = null;
  for (const line of toLines(text)) {
    if (skip.has(line)) { open = null; continue; }
    const row = readRow(line);
    if (!row || (!row.unit && !rangesIn(row.rangeText).length)) {
      if (open && REF_LABEL.test(line)) {
        open.labelled = true;
        const rest = line.replace(REF_LABEL, '').trim();
        if (rest && isRangeLine(rest)) open.extra.push(rest);
        continue;
      }
      if (open && !open.rangeText && open.extra.length < 3 && isRangeLine(line)) {
        open.extra.push(line);
        continue;
      }
      // "Bio. Ref. Interval :-" then "As per ADA Guidelines" then "Normal 70 to 100":
      // up to two lines without numbers between the label and the range.
      if (open && open.labelled && !open.extra.length && !/\d/.test(line) && (open.skipped = (open.skipped || 0) + 1) <= 2) continue;
      open = null;
      continue;
    }
    if (skipName(row.name)) { open = null; continue; }
    const key = normaliseTestName(row.name);
    if (!key) { open = null; continue; }
    // A summary page wraps long names onto the next line, so "FASTING BLOOD
    // SUGAR  84.86" there is "FASTING BLOOD SUGAR(GLUCOSE)  84.86" later: one
    // test. The same value and one name starting the other mean the same row,
    // which keeps the full name.
    // The shorter name must be two words or more: "Iron 90" and "Iron Saturation 90" are two tests.
    const sameUnit = u => String(u || '').replace(/\s+/g, '').toLowerCase() === String(row.unit || '').replace(/\s+/g, '').toLowerCase();
    const wrapped = row.value && rows.find(r => r.value === row.value && r.key !== key && sameUnit(r.unit)
      && (key.startsWith(`${r.key} `) || r.key.startsWith(`${key} `))
      && Math.min(r.key.split(' ').length, key.split(' ').length) >= 2);
    if (wrapped) {
      if (key.length > wrapped.key.length) { wrapped.name = cleanName(row.name); byKey.delete(wrapped.key); wrapped.key = key; byKey.set(key, wrapped); }
      if (!wrapped.rangeText && row.rangeText) wrapped.rangeText = row.rangeText;
      open = !wrapped.rangeText ? wrapped : null;
      continue;
    }
    const earlier = byKey.get(key);
    if (earlier) {
      if (!earlier.value && row.value) Object.assign(earlier, { value: row.value, unit: row.unit || earlier.unit, rangeText: row.rangeText || earlier.rangeText, line });
      // The same test again (a summary page, then the detailed page): the
      // first reading stands; a range printed only with the later one fills in.
      open = earlier.value === row.value && !earlier.rangeText && !earlier.extra.length ? earlier : null;
      if (open && row.rangeText) open.rangeText = row.rangeText;
      continue;
    }
    const entry = { key, name: cleanName(row.name), value: row.value, unit: row.unit, rangeText: row.rangeText, extra: [], labelled: false, line };
    byKey.set(key, entry);
    rows.push(entry);
    open = entry;
  }
  return rows.map(r => {
    const range = pickRange(r.rangeText || r.extra.join('  '), { sex, age });
    return {
      name: r.name,
      value: r.value,
      unit: r.unit,
      refLow: range.low,
      refHigh: range.high,
      refText: range.text,
      flag: /^[<>≤≥]/.test(r.value) ? '' : flagFor(r.value, range),
      line: r.line
    };
  });
}

/** "Bio. Ref. Interval. :-", "Reference Range :", printed on a line of its own before the range. */
const REF_LABEL = /^(?:bio\.?\s*ref(?:erence)?\.?\s*(?:interval|range)?|ref(?:erence)?\.?\s*(?:interval|range)|normal\s+range)\s*\.?\s*[:\-–]*\s*/i;

/** Words a range line may hold besides its numbers: whose range it is, and the unit. */
const RANGE_LINE_WORDS = /\b(?:normal|desirable|optimal|reference|males?|females?|men|women|adults?|child(?:ren)?|deficien\w*|insufficien\w*|sufficien\w*|toxicity|toxic|borderline|high|low|very|near|prediabet\w*|diabet\w*|and|to|below|above|upto|up|less|more|than|yrs?|years?|months?|days?)\b/gi;

/** A line that is only a range: numbers, a label such as "Men:" or "Normal:", and units. */
export function isRangeLine(line) {
  const t = String(line || '').trim();
  if (!rangesIn(t).length) return false;
  // A row of an age table ("1 - 6 Years   200 - 400", "< 1 Month  1000 - 3500"):
  // not a range for this person, and the table's other rows may be cut off.
  // A row that also names the sex ("<50 yr : Male: 0-15  Female: 0-20") is kept.
  if (/^[<>≤≥]?\s*\d+(?:\.\d+)?\s*(?:[-–]\s*\d+\s*)?(?:years?|yrs?|months?|m|days?|weeks?)\b/i.test(t) && !/\b(?:male|female|men|women)\b/i.test(t)) return false;
  const left = t
    .split(/\s+/)
    .filter(w => !isUnit(w.replace(/[,;:|]+$/, '')))
    .join(' ')
    .replace(RANGE_LINE_WORDS, ' ')
    .replace(/[\d.,:;|<>=≤≥\-–()%/]+/g, ' ');
  return (left.match(/[a-z]/gi) || []).length <= 3;
}

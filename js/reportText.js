/**
 * reportText.js
 * Reading lines and numbers out of a lab report's text. Shared by the blood
 * count reader (bloodReportParser.js) and the reader for every other test
 * (labReportParser.js). Pure functions only.
 */

/**
 * A number as printed: 13.2, 7,500, 2,50,000 (Indian grouping) or .5, possibly
 * with a high/low flag stuck to it ("12.4L", "11.0H*").
 */
export const NUMBER = /(?<![\w.])(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d*\.\d+|\d+)(?=[HL]?\*?(?!\w))/g;

/** Reference intervals and limits, which must never be read as the result. */
export const RANGE = /(\d*\.?\d+)\s*(?:-|–|—|to)\s*(\d*\.?\d+)/gi;
export const LIMIT = /(?:<|>|≤|≥|<=|>=|upto|up to|less than|more than)\s*\d*\.?\d+/gi;

/** Multipliers printed in units, e.g. x10^3/µL, 10³/cumm, 10*9/L, which are not results. */
// OCR often reads the caret as 7, ' or ° ("x10^3" → "x1073"), so after an "x" those count too.
export const EXPONENT = /(?:[x×*]\s*10\s*(?:\^|\*\*?|e|7|'|°|")?\s*[369³⁶⁹](?!\d)|[x×]\s*10\s*[%^*'°"](?:\s*[369](?!\d))?|\b10\s*(?:\^|\*\*?)\s*[369](?!\d)|\b10[³⁶⁹](?!\d))/gi;

/** Repair common OCR slips inside numbers: O→0, l/I→1, and "13 .2" → "13.2". */
export function repairNumbers(line) {
  return line
    .replace(/(\d)[.,]{2,}(\d)/g, '$1,$2') // "2.,80,000" → "2,80,000"
    .replace(/(?<=\d)[oO](?=[\d.\s]|$)|(?<=\d[.,])[oO]/g, '0')
    .replace(/(?<=\d)[lI](?=\d)|(?<=\s)[lI](?=\d)/g, '1')
    .replace(/(\d)\s+\.\s*(\d)/g, '$1.$2')
    .replace(/(\d)\.\s+(\d)/g, '$1.$2');
}

/** The part of a line after the test's name, with ranges, limits and unit exponents taken out. */
export function valueText(rest) {
  // Blanked to the same length, so positions still match the printed line.
  const blank = s => ' '.repeat(s.length);
  return rest
    .replace(EXPONENT, blank)
    .replace(RANGE, blank)
    .replace(LIMIT, blank)
    .replace(/\(\s*[a-z]{1,8}\s*\)/gi, blank); // "(Hb)", "(PCV)" after the name
}

/** Method and flag columns some labs print between the name and the result. */
const METHOD_WORDS = /^(?:photometr\w*|calculat\w*|impedance|cytometr\w*|flow|microscop\w*|derived|sls|colorimetr\w*|spectrophotometr\w*|electrical|optical|hydrodynamic|focusing|coulter|fluorescen\w*|manual|smear|counter|analy[sz]er|vcs|high|low|normal|abnormal)$/i;

/** Words that may sit between a test's name and its result ("RBC Count 4.5"). */
const LABEL_WORDS = /^(?:count|level|result|value|total|conc|concentration|estimation|automated|whole|blood|cells?|by|method|tests?)$/i;

/**
 * The first number in the text as { n, token, index }, or null. Words other
 * than label words before it mean the name is part of a sentence, not a result.
 */
export function firstNumber(text) {
  NUMBER.lastIndex = 0;
  const m = NUMBER.exec(text);
  if (!m) return null;
  const between = text.slice(0, m.index);
  // "?" is a number OCR could not read with confidence: the result is unknown,
  // and a later number on the line (a range, a previous result) must not stand in.
  if (/(?:^|\s)\?(?=\s|$)/.test(between)) return null;
  const words = between.split(/[\s:|=]+/).filter(w => /^[a-z]{2,}$/i.test(w));
  const unknown = words.filter(w => !LABEL_WORDS.test(w) && !METHOD_WORDS.test(w));
  // A short column (method, flag) set apart by a wide gap is still a table row.
  if (unknown.length && !(/\s{2,}/.test(between) && words.length <= 3)) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? { n, token: m[1], index: m.index } : null;
}

/** Lines of text, tidied: OCR number slips fixed and runs of spaces kept as a column gap. */
export function toLines(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(l => repairNumbers(l.replace(/\t/g, '   ')).trim())
    .filter(Boolean);
}

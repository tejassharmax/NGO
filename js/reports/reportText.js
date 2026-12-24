/**
 * reportText.js
 * Reading lines and numbers out of a lab report's text. Shared by the blood
 * count reader (bloodReportParser.js) and the reader for every other test
 * (labReportParser.js). Pure functions only.
 */

import { editDistance } from '../core/utils.js';

/** A word as OCR sees it: i, l, t, j, f, 1 and | look alike in small print. */
const shapeOf = word => word.toLowerCase().replace(/[^a-z1|]/g, '').replace(/[iltjf1|]/g, 'l');

/**
 * Puts right words that OCR misspelt: "HAEMOGT.OBTN" is one of the known words, HAEMOGLOBIN,
 * with letters taken for others. A long word may also have a letter or two wrong. A word as
 * close to two known ones stays as it is, unless they are one word and its plural.
 */
export function correctWords(text, known) {
  return text.replace(/[a-z][a-z.,|1]{2,}[a-z1|][.,]?/gi, word => {
    if (known.includes(word.toLowerCase().replace(/[^a-z]/g, ''))) return word;
    const shape = shapeOf(word);
    const most = shape.length >= 10 ? 2 : shape.length >= 7 ? 1 : 0;
    const [best, next] = known.map(name => ({ name, off: editDistance(shapeOf(name), shape) })).sort((a, b) => a.off - b.off);
    if (best.off > most || (next.off === best.off && !next.name.startsWith(best.name))) return word;
    if (word === word.toUpperCase()) return best.name.toUpperCase();
    return word[0] === word[0].toUpperCase() ? best.name[0].toUpperCase() + best.name.slice(1) : best.name;
  });
}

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

/** A range set wide, "79.7   fL   83.0   -   101.0", after its result: a dash alone may also be an empty column. */
const WIDE_RANGE = /(?<=\s\d[\d.,]*\s.*(?:\d|\?))\s+[-–—]\s+(?=(?:\d[\d.,]*|\?)(?![\d.,]|\s*[-–—]\s*\d))/g;

/** "SGOT (AST": a short name whose closing bracket was lost before the next column. */
const OPEN_BRACKET = /(\([a-z]{2,6})(?=\s{2,}|$)/gi;

/** What may stand where a name should be: the method, "(CLIA)", also with its bracket misread, and specks taken for signs. */
const METHOD = /^(?:(?:\(\S.*?|[^\w\s<>?]\S{0,3})\s{2,})+/;
const RESULT_CELL = /^(?:[<>]\s*)?(?:\d[\d.,]*|\?)(?:\s?[HL])?\s{2,}[^\s\-–—]/i;
const RANGE_CELL = /^(?:\d[\d.,]*|\?)\s*[-–—]\s*(?:\d|\?)/;

/**
 * A name and its method are on two lines, and the result is centred beside them or, in a tilted
 * photo, on the second: "Vitamin D 25-OH", then "(CLIA)   29.8   ng/mL". Returns the two as one
 * line, or null when the second is a line of its own.
 */
function joined(above, line) {
  // A tilted name may also be read twice, the second time cut short: "Haemoglobin (Hb", "Haemog|   12.6".
  const [again] = /^[a-z]{4,}/i.exec(line) || [];
  if (again && again.length < line.search(/\s{2,}|$/) + 1 && above.startsWith(again) && /[a-z]/i.test(above[again.length] || '')) line = line.slice(line.search(/\s{2,}|$/)).trim();
  const name = above.replace(/(?:\s{2,}[^\s\d?]{1,2})+$/, '');
  const rest = line.replace(METHOD, '');
  if (!/[a-z]{2}/i.test(name) || name.endsWith(':')) return null;
  const cells = name.split(/\s{2,}/);
  const fits = cells.length === 1 ? RESULT_CELL.test(rest) : cells.length === 2 && /^[<>]?\s*\d[\d.,]*(?:\s?[HL])?$/i.test(cells[1]) && RANGE_CELL.test(rest);
  return fits ? `${name}   ${rest}` : null;
}

/** Lines of text, tidied: OCR number slips fixed, runs of spaces kept as a column gap, and each result beside its name. */
export function toLines(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(l => repairNumbers(l.replace(/\t/g, '   ')).trim().replace(WIDE_RANGE, ' - ').replace(OPEN_BRACKET, '$1)'))
    .filter(Boolean)
    .reduce((lines, line) => {
      const one = lines.length && joined(lines[lines.length - 1], line);
      if (one) lines[lines.length - 1] = one;
      else lines.push(line);
      return lines;
    }, []);
}

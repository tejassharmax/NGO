/**
 * ocrWords.js
 * Decides which words from OCR go into a report's text. OCR loses decimal points (14.9 read as
 * 149) and garbles names that small print runs into, so numbers are held against the ink they
 * were read from, and whatever stays doubtful is read a second time on its own (reportReader.js).
 * A misread digit (8000 read as 2000) comes back the same every time, so each digit is also
 * compared with the others on the page, which the same typeface printed.
 * A number still in doubt becomes "?": a misread value is worse than a blank the person fills in.
 * Pure functions: a page is { gray, width, height }, the image OCR read.
 */

import { inkPieces, digitSteps, inkShape, digitPicture } from './imagePrep.js';
import { correctWords } from './reportText.js';

/** Least confidence in a word, and in the least sure digit of a number, set from tests on photographed reports. */
const SURE_WORD = 85;
const SURE_DIGIT = 95;
/** The digit's, when the ink cannot confirm the number. */
const SURE_LONE_DIGIT = 98;
/** The digit's, when two readings and the ink agree. */
const SURE_TWICE = 88;
/** A name read with less than this is read again. */
const SURE_NAME = 80;
/** Below this share of numbers agreeing with their ink, the print is too broken for the ink to count. */
const INK_AGREES = 0.85;
/** How alike (1 is the same) a digit and the page's digits of another kind are when it was misread, and by how much more than its own kind. */
const LOOKALIKE = 0.75;
const MORE_ALIKE = 0.15;

/** A value or a range, whose ink can be checked; and any other word made of digits (a date, "10^3"). */
const VALUE_WORD = /^[^a-z\d/:]*\d[\d.,]*(?:[-–—~]+\d[\d.,]*)?[^a-z\d/:]*[hl]?[^a-z\d/:]*$/i;
/** A number with nothing stuck to it but a bracket, a limit or a high/low mark: "2.8¢" is a 2.86 with its 6 misread. */
const BARE_NUMBER = /^[<>≤≥([]*\d[\d.,–—~-]*[)\]]*[HL*]*$/i;
// "B12" and "T3" are names; "l2.5" is a number with a misread 1.
const NUMBER_WORD = /^(?!.*[a-z]{2})(?![a-hj-km-z]).*\d/i;
/** Ink closer to a number than this many letter heights is part of it: "11" has a gap of 0.41, a space is at least 0.5. */
const TOUCHING = 0.45;
const GAP = 1.2; // a wider gap than this many letter heights starts a new column

const onlyDigits = text => text.replace(/\D/g, '');
const middle = list => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
/** The one most others are close to. */
const commonest = list => list.map(a => [list.filter(b => Math.abs(b - a) < a * 0.08).length, a]).sort((a, b) => b[0] - a[0])[0]?.[1];
const heightOf = w => w.bbox.y1 - w.bbox.y0;
const digitsOf = w => (w.symbols || []).filter(s => /\d/.test(s.text));
const surestDigit = w => Math.min(...digitsOf(w).map(s => s.confidence));

/**
 * Takes the digits standing right beside a number into its box: OCR saw only part of it (324 read
 * as 24 when a crease runs through the 3). Its ink then no longer agrees, and it is read again.
 * Beyond a dash at its end stands another number: "17.0" and "-43.0".
 */
function takeInCutOff(w, page) {
  const height = heightOf(w);
  const [endsLeft, endsRight] = [/^[-–—~]/.test(w.text), /[-–—~]$/.test(w.text)];
  for (let grown = true; grown;) {
    const { x0, x1, y0, y1 } = w.bbox;
    const beside = inkPieces(page, { x0: x0 - height, x1: x1 + height, y0, y1 }).filter(p => {
      const middle = (p.left + p.right) / 2;
      const gap = middle < x0 && !endsLeft ? x0 - p.right : middle > x1 && !endsRight ? p.left - x1 : Infinity;
      return gap < height * TOUCHING && p.bottom - p.top + 1 >= height * 0.75 && p.right - p.left < height;
    });
    grown = beside.length > 0;
    if (grown) w.bbox = { ...w.bbox, x0: Math.min(x0, ...beside.map(p => p.left)), x1: Math.max(x1, ...beside.map(p => p.right)) };
  }
}

/** Every printed line OCR found, as its words. */
export function ocrLines(data) {
  return (data.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => (p.lines || [])
    .map(l => (l.words || []).filter(w => w.text && w.text.trim()))))
    .filter(words => words.length);
}

/**
 * The word's text when its ink agrees, with a lost decimal point put back, or "" when it does
 * not. "_" in the ink is a gap where only the reading can say that a point stood.
 */
function fromInk(text, gaps) {
  const shape = text.replace(/\d/g, '0').replace(/[–—~]/g, '-').replace(/[^0.,-]/g, 'x');
  // A high or low mark, "8.5 H", stands a gap away from its number and is as tall as a digit.
  if (/[HL]$/i.test(text)) gaps = gaps.replace(/_0$/, 'x');
  const ink = [...gaps].map((c, i) => (c === '_' && /[.,]/.test(shape[i]) ? shape[i] : c)).join('');
  if (shape === ink) return text;
  if (ink.replace(/\./g, '') !== shape.replace(/\./g, '') || ink.length < shape.length) return '';
  let at = 0;
  return [...ink].map(c => (c === '.' && text[at] !== '.' ? '.' : text[at++])).join('');
}

/**
 * What each number's digits look like next to the page's other digits: looks is the number as
 * those would have it ("8000" for a misread "2000"), plain is true when every digit clearly
 * looks like what it was read as.
 */
function compareDigits(numbers, page) {
  const kinds = {};
  const digits = numbers.flatMap(word => digitsOf(word).map(s => ({ word, kind: s.text, picture: digitPicture(page, s.bbox) })));
  digits.filter(d => d.picture).forEach(({ kind, picture }) => {
    const k = kinds[kind] = kinds[kind] || { count: 0, sum: new Float32Array(picture.length) };
    k.count++;
    picture.forEach((v, i) => { k.sum[i] += v; });
  });
  numbers.forEach(w => { w.looks = ''; w.plain = true; });
  digits.forEach(({ word, kind, picture }) => {
    const alike = Object.entries(kinds).map(([other, { count, sum }]) => {
      const own = other === kind ? 1 : 0; // compared with the rest of its kind, not with itself
      if (!picture || count - own < 2) return { other, score: -1 };
      const rest = sum.map((v, i) => v - own * picture[i]);
      return { other, score: rest.reduce((t, v, i) => t + v * picture[i], 0) / (Math.hypot(...rest) || 1) };
    }).sort((a, b) => b.score - a.score);
    const mine = alike.find(a => a.other === kind)?.score ?? -1;
    const best = alike.find(a => a.other !== kind) || { score: -1 };
    // -1: the page has too few digits of its kind to say.
    word.looks += mine > -1 && best.score >= LOOKALIKE && best.score - mine >= MORE_ALIKE ? best.other : kind;
    if (mine - best.score < 0.1) word.plain = false;
  });
}

/**
 * Sets each number's text from its reading and its ink, and marks the ones that can be trusted.
 * Returns true when the print is so broken that other results will be missing altogether.
 */
export function checkNumbers(lines, page) {
  const numbers = lines.flat().filter(w => NUMBER_WORD.test(w.text));
  numbers.forEach(w => { w.number = true; w.sure = w.confidence >= SURE_WORD; });
  const values = numbers.filter(w => VALUE_WORD.test(w.text));
  values.forEach(w => takeInCutOff(w, page));
  const inked = values.map(w => inkPieces(page, w.bbox));
  const usual = commonest(inked.flatMap(digitSteps)) || 0.8;
  values.forEach((w, i) => {
    w.ink = inkShape(inked[i], usual);
    w.fixed = fromInk(w.text, w.ink);
  });
  compareDigits(values, page);
  const broken = values.filter(w => w.fixed).length < values.length * INK_AGREES;
  values.forEach(w => {
    w.broken = broken;
    w.sure = w.looks === onlyDigits(w.text) && (!broken || w.plain)
      && (w.fixed ? surestDigit(w) >= SURE_DIGIT : broken && w.sure && BARE_NUMBER.test(w.text) && surestDigit(w) >= SURE_LONE_DIGIT);
    if (w.sure && w.fixed) w.text = w.fixed;
  });
  return broken;
}

/**
 * What to read a second time: { words, box } for each doubtful number, and for each doubtful
 * column of words on a line that has a number. The box holds only the line's own letters.
 */
export function doubts(lines, page) {
  const sure = lines.flat().filter(w => w.sure).map(heightOf);
  if (!sure.length) return [];
  const height = middle(sure);
  const found = [];
  const add = words => {
    const box = { x0: words[0].bbox.x0, x1: words[words.length - 1].bbox.x1, y0: Math.min(...words.map(w => w.bbox.y0)), y1: Math.max(...words.map(w => w.bbox.y1)) };
    // Letters as tall as a digit stand on this line; the small print around it is lower.
    const feet = inkPieces(page, box).filter(p => p.bottom - p.top + 1 >= height * 0.75 && p.bottom - p.top + 1 <= height * 1.4).map(p => p.bottom);
    if (feet.length) {
      const foot = middle(feet);
      box.y0 = Math.round(foot - height * 1.2);
      box.y1 = Math.round(foot + height * 0.35);
    }
    found.push({ words, box });
  };
  lines.filter(words => words.some(w => w.number)).forEach(words => {
    let column = [];
    const close = () => {
      if (column.some(w => w.confidence < SURE_NAME || heightOf(w) > height * 1.5)) add(column);
      column = [];
    };
    words.forEach((w, i) => {
      if (w.number) { close(); if (!w.sure) add([w]); return; }
      if (i && w.bbox.x0 - words[i - 1].bbox.x1 > height * GAP) close();
      column.push(w);
    });
    close();
  });
  return found;
}

/** Takes over the second reading of a doubt where it is the better one. */
export function settle({ words }, again) {
  if (!again.length) return;
  const [first, ...rest] = words;
  const least = list => Math.min(...list.map(w => w.confidence));
  if (first.number) {
    const text = again.map(w => w.text).join('');
    const digit = Math.min(...again.map(surestDigit));
    if (first.ink === undefined) {
      if (least(again) >= SURE_WORD) Object.assign(first, { text, sure: true });
      return;
    }
    const digits = onlyDigits(text);
    const agree = text === first.text;
    // Which digits they are, the page's own digits decide.
    if (digits === first.looks ? first.broken && agree && !first.plain : first.broken || digits.length === first.looks.length) return;
    const fixed = fromInk(text, first.ink);
    if (fixed && digit >= (agree ? SURE_TWICE : SURE_DIGIT)) Object.assign(first, { text: fixed, sure: true });
    // No help from the ink: both readings are the same, or this one is what the page's digits said.
    else if (first.broken && BARE_NUMBER.test(text) && digit >= SURE_DIGIT && (agree ? surestDigit(first) >= SURE_DIGIT : digits !== onlyDigits(first.text))) Object.assign(first, { text, sure: true });
    return;
  }
  if (least(again) <= least(words)) return;
  first.text = again.map(w => w.text).join(' ');
  first.bbox = { ...first.bbox, x1: words[words.length - 1].bbox.x1 };
  rest.forEach(w => { w.text = ''; });
}

/** Words in the names of tests, to put right the ones OCR misspelt. */
const NAME_WORDS = `
  patient haemoglobin hemoglobin haematocrit hematocrit packed volume corpuscular platelet platelets
  neutrophil neutrophils lymphocyte lymphocytes monocyte monocytes eosinophil eosinophils basophil basophils
  leucocyte leucocytes leukocyte leukocytes erythrocyte erythrocytes sedimentation reticulocyte
  glucose fasting random prandial sugar glycated glycosylated cholesterol triglyceride triglycerides lipoprotein
  urea nitrogen uric acid creatinine creatine kinase bilirubin direct indirect total albumin globulin protein
  alkaline phosphatase transferase transaminase aspartate alanine gamma glutamyl amylase lipase
  sodium potassium chloride calcium phosphorus magnesium bicarbonate iron ferritin transferrin vitamin folate
  thyroid stimulating hormone thyroxine triiodothyronine testosterone prolactin cortisol insulin homocysteine
`.trim().split(/\s+/);

/** Short names and units, which have too few letters for that, as OCR misreads them time and again. */
const FIXES = [
  [/\b[HI]{1,2}[bB8][A-Z]{0,2} ?[A4] ?[1lItT|]{1,2} ?[cC]\b/g, 'HbA1c'],
  [/\b25[- ]?[O0]{1,2}H\b/g, '25-OH'],
  [/^S[CGO][O0]T\b/i, 'SGOT'],
  [/^S[CGO]PT\b/i, 'SGPT'],
  [/^L[DO0](?:L\b|[TI][.,])/i, 'LDL'],
  [/^H[DO0](?:L\b|[TI][.,])/i, 'HDL'],
  [/^[RK][BE8]C\b/, 'RBC'],
  [/^MC[I1lT|]{1,2}\b/, 'MCH'],
  [/^\w{1,2}r[il1t]c acid\b/i, 'Uric Acid'],
  // Units, each a word of its own after the number.
  [/(?<=\s)m[a-z9] ?\/ ?(?!day)[da][a-z1|]{0,3}[.,]*(?=\s|$)/gi, 'mg/dL'],
  [/(?<=\s)[ag9] ?\/ ?d[a-z1|]{0,2}[.,]*(?=\s|$)/gi, 'g/dL'],
  [/(?<=\s)[uµp4][Il1][UIl1] ?\/ ?m[a-zL1|][.,]*(?=\s|$)/g, 'uIU/mL'],
  [/(?<=\s)u ?\/ ?[ltim1|][.,]*(?=\s|$)/gi, 'U/L'],
  [/(?<=\/ ?[a-z]{1,4})[.,]+(?=\s|$)/gi, ''],
  // A dash between two numbers.
  [/(?<=[\d?]) *[=~] *(?=[\d?])/g, ' - ']
];

/**
 * The lines as text: a wide gap between words becomes a run of spaces, keeping table columns
 * apart, and a doubtful number becomes "?", which the value finder treats as unreadable.
 */
export function linesText(lines) {
  return lines.map(all => {
    const words = all.filter(w => w.text);
    const height = middle(words.map(heightOf)) || 10;
    let text = '';
    let end = null;
    words.forEach(w => {
      if (end !== null) text += w.bbox.x0 - end > height * GAP ? '   ' : ' ';
      text += w.number && !w.sure ? '?' : w.text;
      end = w.bbox.x1;
    });
    return FIXES.reduce((t, [wrong, right]) => t.replace(wrong, right), correctWords(text, NAME_WORDS));
  }).join('\n');
}

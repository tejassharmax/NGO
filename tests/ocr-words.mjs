/** Cleaning up a photographed report and deciding which of its numbers to trust. Run: node --test tests/ocr-words.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { brightenCreases, evenLight, letterBoxes, pageAngle, removeLines, inkPieces, digitSteps, inkShape } from '../js/reports/imagePrep.js';
import { ocrLines, checkNumbers, doubts, settle, linesText } from '../js/reports/ocrWords.js';

/** A white page on which boxes of ink can be drawn. */
function page(width, height, paper = 255) {
  const gray = new Uint8ClampedArray(width * height).fill(paper);
  const draw = (x, y, w, h, ink = 0) => { for (let j = y; j < y + h; j++) gray.fill(ink, j * width + x, j * width + x + w); };
  return { gray, width, height, draw };
}

/** Which of the seven strokes of a calculator's digit are drawn: top, two left, middle, two right, bottom. */
const STROKES = { 0: 'tabcdz', 1: 'i', 2: 'tcmbz', 3: 'tcmdz', 4: 'amcd', 5: 'tamdz', 6: 'tabmdz', 7: 'tcd', 8: 'tabmcdz', 9: 'tamcdz' };
const STROKE_AT = { t: [0, 0, 20, 5], a: [0, 0, 5, 17], b: [0, 13, 5, 17], m: [0, 13, 20, 5], c: [15, 0, 5, 17], d: [15, 13, 5, 17], z: [0, 25, 20, 5], i: [7, 0, 5, 30] };

/** Prints a number 30 high and returns the word OCR would give for it, read as something else if asked. */
function print(p, x, y, printed, read = printed, confidence = 99) {
  const boxes = [...printed].map(c => {
    const x0 = x;
    if (c === '.') { p.draw(x, y + 25, 5, 5); x += 12; } else if (c === '-') { p.draw(x, y + 14, 12, 4); x += 20; } else { for (const s of STROKES[c]) { const [l, t, w, h] = STROKE_AT[s]; p.draw(x + l, y + t, w, h); } x += 27; }
    return { c, bbox: { x0, y0: y, x1: x0 + 19, y1: y + 29 } };
  });
  const digits = boxes.filter(b => /\d/.test(b.c));
  let at = 0;
  return {
    text: read, confidence, bbox: { x0: boxes[0].bbox.x0, y0: y, x1: x - 7, y1: y + 29 },
    symbols: [...read].map(text => ({ text, confidence, bbox: (/\d/.test(text) && digits[at++] || digits[0]).bbox }))
  };
}
const readable = words => ({ blocks: [{ paragraphs: [{ lines: words.map(w => ({ words: w })) }] }] });
const name = (text, y, confidence = 95) => ({ text, confidence, bbox: { x0: 10, y0: y, x1: 200, y1: y + 29 }, symbols: [] });

test('a fold through a number is brightened away and the number stays; table lines are left alone', () => {
  const p = page(1200, 1200, 200);
  for (let y = 60; y < 1100; y += 80) print(p, 600, y, '324');
  const printed = p.gray.slice();
  const crease = 603; // through the first digit, all the way down
  for (let i = 0; i < p.gray.length; i++) p.gray[i] *= 1 - 0.5 * Math.exp(-(((i % 1200) - crease) ** 2) / 12);
  const out = brightenCreases(p.gray, 1200, 1200);
  const off = (a, b) => Math.max(...[-6, -3, 0, 3, 6].flatMap(d => [...Array(1200).keys()].map(y => Math.abs(a[y * 1200 + crease + d] - b[y * 1200 + crease + d]))));
  assert.ok(off(p.gray, printed) > 90, 'the fold is dark to begin with');
  assert.ok(off(out, printed) <= 8, `as if it had not been folded, off by ${off(out, printed)}`);

  const table = page(1200, 1200, 200);
  for (const x of [100, 400, 700, 1000]) table.draw(x, 20, 3, 1160, 20);
  assert.deepEqual(brightenCreases(table.gray, 1200, 1200), table.gray);
});

test('a shadow and faint print come out as white paper and black ink', () => {
  const p = page(440, 440, 230);
  for (let y = 20; y < 420; y += 30) for (let x = 20; x < 420; x += 20) p.draw(x, y, 6, 12, 120);
  for (let i = 0; i < p.gray.length; i++) if (i % 440 > 220) p.gray[i] *= 0.45; // the right half in shadow
  const out = evenLight(p.gray, 440, 440);
  const at = (x, y) => out[y * 440 + x];
  assert.ok(at(30, 40) > 240 && at(410, 40) > 240, 'paper is white on both sides');
  assert.ok(at(23, 56) < 60 && at(403, 56) < 60, 'ink is black on both sides');
});

test('the tilt of a page and a page on its side are found from its letters', () => {
  const boxes = [];
  for (let row = 0; row < 20; row++) for (let i = 0; i < 40; i++) {
    const x = 200 + i * 40, y = 200 + row * 60 + x * Math.tan(4 * Math.PI / 180);
    boxes.push([x, x + 12, Math.round(y), Math.round(y) + 20]);
  }
  assert.ok(Math.abs(pageAngle(boxes, 2200, 2200) - 4) < 0.3);
  const onItsSide = boxes.map(([l, r, t, b]) => [2199 - b, 2199 - t, l, r]);
  assert.ok(Math.abs(pageAngle(onItsSide, 2200, 2200) - 94) < 0.3);
});

test('table lines go, letters stay', () => {
  const p = page(600, 600);
  p.draw(0, 100, 600, 2);
  p.draw(300, 0, 2, 600);
  p.draw(50, 130, 12, 20);
  const out = removeLines(p.gray, 600, 600);
  assert.equal(out[100 * 600 + 40], 255);
  assert.equal(out[400 * 600 + 300], 255);
  assert.equal(out[140 * 600 + 55], 0);
  assert.equal(letterBoxes(out, 600, 600).length, 1);
});

test('the ink of a number shows its digits, point and dash', () => {
  const p = page(600, 60);
  const usual = 27 / 30; // print() sets digits 27 apart and 30 high
  const shape = (printed, spoil = () => {}) => { p.gray.fill(255); const { bbox } = print(p, 20, 10, printed); spoil(); return inkShape(inkPieces(p, bbox), usual); };
  assert.equal(shape('14.9'), '00.0');
  assert.equal(shape('149'), '000');
  assert.equal(shape('4.0-5.6'), '0.0-0.0');
  const wipePoint = () => { for (let y = 35; y < 40; y++) p.gray.fill(255, y * 600 + 74, y * 600 + 79); };
  assert.equal(shape('14.9', wipePoint), '00_0', 'the gap of a lost point shows');
  assert.equal(shape('14.9', () => { wipePoint(); p.draw(76, 38, 2, 1); }), '00.0', 'a speck in that gap is the point');
  assert.equal(shape('149', () => p.draw(70, 38, 2, 1)), '000', 'a speck between two close digits is dirt');
});

test('bold digits stand wider apart without a point between them', () => {
  const p = page(300, 60);
  const shape = wide => { p.gray.fill(255); [0, 1, 2].forEach(i => p.draw(20 + i * 34 + (i === 2 ? wide : 0), 10, 26, 30)); return inkShape(inkPieces(p, { x0: 20, y0: 10, x1: 125 + wide, y1: 39 }), 27 / 30); };
  assert.equal(shape(0), '000');
  assert.equal(shape(8), '00_0', 'a bold point leaves more white than that');
});

test('a high mark stuck to a number is not taken for a digit', () => {
  const p = page(900, 700);
  const rows = Array.from({ length: 12 }, (_, i) => [name('Urea', 10 + i * 50), print(p, 400, 10 + i * 50, '44.8')]);
  const marked = print(p, 400, 610, '8.5', '85H');
  const x = marked.bbox.x1 + 20;
  p.draw(x, 610, 5, 30); p.draw(x + 15, 610, 5, 30); p.draw(x, 623, 20, 5);
  marked.bbox.x1 = x + 19;
  const lines = ocrLines(readable([...rows, [name('HbA1c', 610), marked]]));
  checkNumbers(lines, p);
  assert.match(linesText(lines), /\nHbA1c   8\.5H$/);
});

test('the usual step between digits leaves out the ones a point stands between', () => {
  const p = page(600, 60);
  assert.deepEqual(digitSteps(inkPieces(p, print(p, 20, 10, '805.36').bbox)).map(s => Math.round(s * 30)), [27, 27, 27]);
});

test('a lost decimal point is put back, and a number the ink contradicts is not used', () => {
  const p = page(900, 700);
  const rows = [['14.9', '149'], ['5.41'], ['47.8'], ['88.4'], ['27.5'], ['31.2'], ['4400'], ['59'], ['27'], ['3'], ['211', '21'], ['4.0-5.6', '40-56']];
  const lines = ocrLines(readable(rows.map(([printed, read], i) => [name('Test', 10 + i * 50), print(p, 400, 10 + i * 50, printed, read)])));
  checkNumbers(lines, p);
  const text = linesText(lines).split('\n').map(l => l.split('   ')[1]);
  assert.deepEqual(text, ['14.9', '5.41', '47.8', '88.4', '27.5', '31.2', '4400', '59', '27', '3', '?', '4.0-5.6']);
});

test('a doubtful number is read again, and used when the second reading fits the ink', () => {
  const p = page(900, 700);
  const rows = Array.from({ length: 12 }, (_, i) => [name('Urea', 10 + i * 50), print(p, 400, 10 + i * 50, '44.8', '44.8', i ? 99 : 60)]);
  const lines = ocrLines(readable(rows));
  checkNumbers(lines, p);
  const found = doubts(lines, p);
  assert.equal(found.length, 1);
  assert.match(linesText(lines), /^Urea   \?\n/);
  const again = (text, confidence) => [{ text, confidence, symbols: [...text].map(t => ({ text: t, confidence })) }];
  settle(found[0], again('4418', 99));
  assert.equal(found[0].words[0].sure, false);
  settle(found[0], again('448', 99));
  assert.match(linesText(lines), /^Urea   44\.8\n/);
});

test('a number OCR saw only part of takes in the digits beside it and is read again', () => {
  const p = page(900, 700);
  const rows = Array.from({ length: 12 }, (_, i) => [name('Urea', 10 + i * 50), print(p, 400, 10 + i * 50, '324')]);
  const [cut] = rows[0].splice(1);
  rows[0].push({ ...cut, text: '24', symbols: cut.symbols.slice(1), bbox: { ...cut.bbox, x0: cut.symbols[1].bbox.x0 } });
  rows[1].push(print(p, 400 + 3 * 27 + 15, 60, '1')); // a column of its own, a space away
  const range = print(p, 600, 110, '17.0-43.0'); // read as two words
  const [before, after] = [range.symbols.slice(0, 4), range.symbols.slice(4)];
  rows[2].push({ ...range, text: '17.0', symbols: before, bbox: { ...range.bbox, x1: before[3].bbox.x1 } }, { ...range, text: '-43.0', symbols: after, bbox: { ...range.bbox, x0: before[3].bbox.x1 + 8 } });
  const lines = ocrLines(readable(rows));
  checkNumbers(lines, p);
  assert.deepEqual(linesText(lines).split('\n').slice(0, 3), ['Urea   ?', 'Urea   324 1', 'Urea   324   17.0 -43.0']);
  const [doubt, ...others] = doubts(lines, p);
  assert.equal(others.length, 0);
  assert.equal(doubt.box.x0, 400);
  settle(doubt, [{ text: '324', confidence: 99, symbols: [...'324'].map(t => ({ text: t, confidence: 99 })) }]);
  assert.match(linesText(lines), /^Urea   324\n/);
});

test('a digit that looks like another digit of the page is not used, unless a second reading says the same', () => {
  const p = page(900, 700);
  const rows = [['14.9'], ['5.41'], ['47.8'], ['88.4'], ['27.5'], ['32.2'], ['4000'], ['59'], ['27'], ['3.80'], ['8000', '2000']];
  const lines = ocrLines(readable(rows.map(([printed, read], i) => [name('Test', 10 + i * 50), print(p, 400, 10 + i * 50, printed, read)])));
  checkNumbers(lines, p);
  const text = () => linesText(lines).split('\n').map(l => l.split('   ')[1]);
  assert.deepEqual(text(), ['14.9', '5.41', '47.8', '88.4', '27.5', '32.2', '4000', '59', '27', '3.80', '?']);
  const [doubt] = doubts(lines, p);
  const again = read => [{ text: read, confidence: 99, symbols: [...read].map(t => ({ text: t, confidence: 99 })) }];
  settle(doubt, again('2000'));
  assert.equal(text()[10], '?');
  settle(doubt, again('8000'));
  assert.equal(text()[10], '8000');
});

test('a garbled name takes the second reading only when that is the surer one', () => {
  const words = [name('poet', 10, 0), name('Acid', 10, 96)];
  settle({ words }, [name('Uric', 10, 50), name('Acid', 10, 40)]);
  assert.deepEqual(words.map(w => w.text), ['Uric Acid', '']);
  settle({ words }, [name('Unc', 10, 0)]);
  assert.equal(words[0].text, 'Uric Acid');
});

test('names misread the same way every time are put right', () => {
  const line = text => linesText([[name(text, 10)]]);
  assert.equal(line('HbAlc'), 'HbA1c');
  assert.equal(line('LOL Cholesterol'), 'LDL Cholesterol');
  assert.equal(line('SCOT (AST)'), 'SGOT (AST)');
  assert.equal(line('Vitamin D 25-0H'), 'Vitamin D 25-OH');
  assert.equal(line('HDL Cholesterol'), 'HDL Cholesterol');
  assert.equal(line('Trigiycerldes'), 'Triglycerides');
  assert.equal(line('Calclum   9.2   mg/di   8.8 = 10.6'), 'Calcium   9.2   mg/dL   8.8 - 10.6');
  assert.equal(line('TSH   2.1   ulU/mL'), 'TSH   2.1   uIU/mL');
  assert.equal(line('Paracetamol 500 mg/day'), 'Paracetamol 500 mg/day');
});

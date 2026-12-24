/**
 * reportReader.js
 * Turns an uploaded report (PDF or photo) into text, in the browser, so the
 * report never leaves the device for this step.
 *
 * Digital PDFs carry their text, which pdf.js reads exactly. Scanned PDFs and
 * photos have none, so they go through Tesseract OCR. Both libraries are
 * served from this site (/vendor, see scripts/copy-vendor.mjs) and loaded only
 * when someone asks for a report to be read.
 */

import { toGray, smooth, brightenCreases, evenLight, letterBoxes, pageAngle, textArea, removeLines } from './imagePrep.js';
import { ocrLines, checkNumbers, doubts, settle, linesText } from './ocrWords.js';

const PDFJS_URL = '/vendor/pdfjs/pdf.min.mjs';
const PDFJS_WORKER_URL = '/vendor/pdfjs/pdf.worker.min.mjs';
const TESSERACT_URL = '/vendor/tesseract/tesseract.min.js';
const TESSERACT_PATHS = {
  workerPath: '/vendor/tesseract/worker.min.js',
  corePath: '/vendor/tesseract/core',
  langPath: '/vendor/tesseract/lang',
  gzip: true
};

/** Pages read from one PDF, and how many of them may be scans: OCR takes seconds a page. */
const MAX_PAGES = 40;
const MAX_SCANNED_PAGES = 6;

/** Fewer characters than this on a PDF page means it is a scan with no text to read. */
const MIN_TEXT_PER_PAGE = 60;

/** Longest a report may take to read: a slow phone, several scanned pages. */
const READ_TIME_LIMIT_MS = 3 * 60 * 1000;

let pdfjsPromise = null;
let tesseractPromise = null;

function loadPdfJs() {
  if (!pdfjsPromise) {
    const url = PDFJS_URL;
    pdfjsPromise = import(/* @vite-ignore */ url).then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      return pdfjs;
    }).catch(err => { pdfjsPromise = null; throw err; });
  }
  return pdfjsPromise;
}

function loadTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      if (window.Tesseract) return resolve(window.Tesseract);
      const script = document.createElement('script');
      script.src = TESSERACT_URL;
      script.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR library did not load')));
      script.onerror = () => reject(new Error('OCR library could not be downloaded'));
      document.head.appendChild(script);
    }).catch(err => { tesseractPromise = null; throw err; });
  }
  return tesseractPromise;
}

/**
 * A PDF page's text as printed lines. pdf.js gives positioned fragments; those
 * at the same height form a line, read left to right, and a wide horizontal
 * gap becomes a run of spaces so table columns stay apart.
 */
export function pageLines(items) {
  const parts = items
    .filter(it => it.str && it.str.trim())
    .map(it => ({ text: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h: Math.abs(it.height || it.transform[3]) || 8 }));
  parts.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  parts.forEach(p => {
    const line = lines.find(l => Math.abs(l.y - p.y) <= Math.max(2, Math.min(l.h, p.h) * 0.5));
    if (line) line.parts.push(p);
    else lines.push({ y: p.y, h: p.h, parts: [p] });
  });

  return lines
    .sort((a, b) => b.y - a.y)
    .map(line => {
      const sorted = line.parts.sort((a, b) => a.x - b.x);
      let text = '';
      let end = null;
      sorted.forEach(p => {
        if (end !== null) {
          const gap = p.x - end;
          if (gap > p.h * 1.2) text += '   ';
          else if (gap > p.h * 0.15 && !/\s$/.test(text) && !/^\s/.test(p.text)) text += ' ';
        }
        text += p.text;
        end = p.x + p.w;
      });
      return text.replace(/\s+$/, '');
    })
    .join('\n');
}

/** Photos less sharp than this are not read (see photoSharpness). */
export const MIN_SHARPNESS = 47;

/** Average confidence below which a page may be upside down; the right way up reads at 80 or more. */
const UPSIDE_DOWN_CONFIDENCE = 60;

/**
 * Long side of the image handed to OCR. Enlarging phone photos to about this
 * size gave the most correct readings in testing; it also stays under the
 * 16.7-megapixel canvas limit of phone browsers.
 */
const OCR_LONG_SIDE = 4400;

/**
 * How sharp a photo is: the strength of the strongest edges (top 1% of the
 * Laplacian) on a copy 1200 px wide. Text in focus has hard edges; a shaken or
 * out-of-focus photo has soft ones, and OCR on it misreads digits. Below
 * MIN_SHARPNESS the photo is not read (calibrated on test photos).
 * @param {CanvasImageSource & {width: number, height: number}} source
 */
export function photoSharpness(source) {
  const width = 1200;
  const height = Math.max(1, Math.round(source.height * width / source.width));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const histogram = new Uint32Array(1021);
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = Math.abs(gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i]);
      histogram[Math.min(1020, Math.round(lap))]++;
      count++;
    }
  }
  // Mean of the strongest 1% of edge responses.
  let need = Math.max(1, Math.round(count * 0.01));
  let sum = 0;
  let taken = 0;
  for (let v = 1020; v >= 0 && taken < need; v--) {
    const n = Math.min(histogram[v], need - taken);
    sum += n * v;
    taken += n;
  }
  return taken ? sum / taken : 0;
}

const WHOLE = { left: -0.5, right: 0.5, top: -0.5, bottom: 0.5 };

/** The image on a canvas, turned back by this many degrees, enlarged to this long side and cut to the area. */
function drawn(bitmap, longSide, degrees = 0, area = null) {
  const scale = longSide / Math.max(bitmap.width, bitmap.height);
  const across = Math.abs(Math.round(degrees / 90)) % 2 ? bitmap.height : bitmap.width;
  const down = bitmap.width + bitmap.height - across;
  const clip = (at, side) => Math.round(Math.max(-side * scale / 2, Math.min(side * scale / 2, at * longSide)));
  const [left, right] = [clip((area || WHOLE).left, across), clip((area || WHOLE).right, across)];
  const [top, bottom] = [clip((area || WHOLE).top, down), clip((area || WHOLE).bottom, down)];
  const canvas = document.createElement('canvas');
  canvas.width = right - left;
  canvas.height = bottom - top;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(-left, -top);
  ctx.rotate(-degrees * Math.PI / 180);
  ctx.drawImage(bitmap, -bitmap.width * scale / 2, -bitmap.height * scale / 2, bitmap.width * scale, bitmap.height * scale);
  return { canvas, ctx, image: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}

/** How far the photographed page is turned, and where on it the text is, measured on a small copy. */
function layoutOf(bitmap) {
  const { canvas: { width, height }, image } = drawn(bitmap, 2200);
  const boxes = letterBoxes(evenLight(toGray(image.data), width, height), width, height);
  const degrees = pageAngle(boxes, width, height);
  return { degrees, area: textArea(boxes, width, height, degrees) };
}

/** The page as OCR reads it best (large, straight, evenly lit and without table lines), on a canvas and as greyscale. */
function preparedPage(bitmap, { degrees, area }) {
  const { canvas, ctx, image } = drawn(bitmap, OCR_LONG_SIDE, degrees, area);
  const { width, height } = canvas;
  const gray = removeLines(evenLight(brightenCreases(smooth(toGray(image.data), width, height), width, height), width, height), width, height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) image.data[p] = image.data[p + 1] = image.data[p + 2] = gray[i];
  ctx.putImageData(image, 0, 0);
  return { canvas, gray, width, height };
}

const recognise = async (worker, canvas) => (await worker.recognize(canvas, {}, { text: true, blocks: true })).data;

/**
 * Doubtful words again, each cut out of the page and set on a line of its own, away from the
 * small print and table around it that spoilt the first reading.
 */
async function secondLook(worker, page, found) {
  const space = 40;
  const strip = document.createElement('canvas');
  strip.width = Math.max(...found.map(({ box }) => box.x1 - box.x0)) + 2 * space;
  strip.height = found.reduce((y, d) => { d.y = y + space; return d.y + d.box.y1 - d.box.y0; }, 0) + space;
  const ctx = strip.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, strip.width, strip.height);
  found.forEach(({ box: { x0, x1, y0, y1 }, y }) => ctx.drawImage(page.canvas, x0, y0, x1 - x0, y1 - y0, space, y, x1 - x0, y1 - y0));
  const lines = ocrLines(await recognise(worker, strip));
  found.forEach(d => {
    const height = d.box.y1 - d.box.y0;
    settle(d, lines.filter(([w]) => Math.abs((w.bbox.y0 + w.bbox.y1) / 2 - d.y - height / 2) < height / 2).flat());
  });
}

/** One page's text, and whether its print is too damaged for all of it to be read. */
async function readPage(worker, bitmap) {
  const layout = layoutOf(bitmap);
  let page = preparedPage(bitmap, layout);
  let data = await recognise(worker, page.canvas);
  // Hardly a word recognised: the page is upside down.
  if (data.confidence < UPSIDE_DOWN_CONFIDENCE) {
    const { degrees, area: { left, right, top, bottom } } = layout;
    const turned = preparedPage(bitmap, { degrees: degrees + 180, area: { left: -right, right: -left, top: -bottom, bottom: -top } });
    const other = await recognise(worker, turned.canvas);
    if (other.confidence > data.confidence) [page, data] = [turned, other];
  }
  const lines = ocrLines(data);
  const unclear = checkNumbers(lines, page);
  const found = doubts(lines, page);
  if (found.length) await secondLook(worker, page, found);
  return { text: linesText(lines), unclear };
}

/** The error for a photo too blurred to read; the caller asks for a sharper one. */
function tooBlurry() {
  const err = new Error('The photo is too blurry to read reliably');
  err.code = 'blurry';
  return err;
}

async function createOcrWorker(onProgress) {
  const Tesseract = await loadTesseract();
  const worker = await Tesseract.createWorker('eng', 1, {
    ...TESSERACT_PATHS,
    logger: m => {
      if (m && m.status === 'recognizing text' && typeof m.progress === 'number') onProgress({ stage: 'ocr', progress: m.progress });
      else if (m && m.status) onProgress({ stage: 'loading', progress: m.progress || 0 });
    }
  });
  return worker;
}

/** The text of these pages, how many of them were left out (blurred, or too many for a slow phone), and whether one was hard to read. */
async function ocrImages(images, onProgress) {
  const worker = await createOcrWorker(onProgress);
  const start = Date.now();
  try {
    const pages = [];
    for (let i = 0; i < images.length; i++) {
      // A page begun after half the time might not finish, and would lose the pages before it.
      if (i && Date.now() - start > READ_TIME_LIMIT_MS / 2) break;
      onProgress({ stage: 'ocr', page: i + 1, pages: images.length, progress: 0 });
      const bitmap = images[i] instanceof HTMLCanvasElement ? images[i] : await createImageBitmap(images[i]);
      if (photoSharpness(bitmap) >= MIN_SHARPNESS) pages.push(await readPage(worker, bitmap));
    }
    if (!pages.length) throw tooBlurry();
    return { text: pages.map(p => p.text).join('\n'), skipped: images.length - pages.length, unclear: pages.some(p => p.unclear) };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

/**
 * True when none of a page's text shows: a scanner app laid its own reading, unchecked, behind
 * the photo. Such a page is read here like any other scan.
 */
async function textIsHidden(pdfjs, page) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const { setTextRenderingMode, showText, save, restore } = pdfjs.OPS;
  const INVISIBLE = 3;
  const outer = [];
  let mode = 0;
  return !fnArray.some((fn, i) => {
    if (fn === save) outer.push(mode);
    if (fn === restore) mode = outer.pop() || 0;
    if (fn === setTextRenderingMode) [mode] = argsArray[i];
    return fn === showText && mode !== INVISIBLE;
  });
}

async function readPdf(file, onProgress) {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  try {
    const count = Math.min(pdf.numPages, MAX_PAGES);
    const texts = [];
    const scanned = [];
    let skipped = pdf.numPages - count;
    let unclear = false;
    let typed = false; // once a page's own text shows, the PDF is not a scanner app's
    for (let n = 1; n <= count; n++) {
      onProgress({ stage: 'pdf', page: n, pages: count });
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const text = pageLines(content.items);
      const hasText = text.replace(/\s/g, '').length >= MIN_TEXT_PER_PAGE;
      typed = typed || (hasText && !(await textIsHidden(pdfjs, page)));
      if (hasText && typed) {
        texts.push(text);
      } else if (scanned.length === MAX_SCANNED_PAGES) {
        skipped++;
      } else {
        const viewport = page.getViewport({ scale: 2.5 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        // "print" draws without waiting for animation frames, which stop while the tab is hidden.
        await page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport, intent: 'print' }).promise;
        scanned.push(canvas);
      }
    }
    if (scanned.length) {
      // A page without text in a digital report may be a cover or a picture: no reason to fail.
      const ocr = await ocrImages(scanned, onProgress).catch(err => { if (texts.length) return { text: '', skipped: scanned.length }; throw err; });
      texts.push(ocr.text);
      skipped += ocr.skipped;
      unclear = !!ocr.unclear;
    }
    return { text: texts.join('\n'), source: scanned.length ? (texts.length > 1 ? 'pdf+ocr' : 'ocr') : 'pdf', skipped, unclear };
  } finally {
    Promise.resolve().then(() => task.destroy()).catch(() => {});
  }
}

/**
 * Read a report's text.
 * @param {File} file PDF, JPG or PNG
 * @param {(p: {stage: string, page?: number, pages?: number, progress?: number}) => void} [onProgress]
 * @returns {Promise<{text: string, source: 'pdf'|'ocr'|'pdf+ocr', skipped: number, unclear: boolean}>}
 *   skipped: pages not read; unclear: a photo so poor that results may be missing
 */
export async function readReportText(file, onProgress = () => {}) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  const isImage = /^image\//.test(file.type) || /\.(jpe?g|png)$/i.test(file.name || '');
  if (!isPdf && !isImage) throw new Error('Only PDF, JPG and PNG reports can be read.');
  const reading = isPdf
    ? readPdf(file, onProgress)
    : ocrImages([file], onProgress).then(ocr => ({ ...ocr, source: 'ocr' }));
  // Never leave the person waiting: past this, the report is saved without values.
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Reading the report took too long')), READ_TIME_LIMIT_MS); });
  try {
    return await Promise.race([reading, limit]);
  } finally {
    clearTimeout(timer);
  }
}

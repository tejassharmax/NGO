/**
 * imagePrep.js
 * Makes a photographed report look like a scan before its text is recognised: evens out
 * shadows, finds how far the page is turned, and takes out the ruled lines of a table
 * (Tesseract reads a line beside a number as part of it, or gives up on the whole table).
 * Works on plain greyscale arrays, one byte a pixel, so it can be tested without a browser.
 */

/** Greyscale of canvas image data (RGBA). */
export function toGray(rgba) {
  const gray = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return gray;
}

/** Each pixel averaged with its eight neighbours (the nearest ones counting more), against camera grain. */
export function smooth(gray, width, height) {
  const across = new Uint8ClampedArray(gray);
  for (let i = 1; i < gray.length - 1; i++) across[i] = (gray[i - 1] + 2 * gray[i] + gray[i + 1]) / 4;
  const out = new Uint8ClampedArray(across);
  for (let i = width; i < gray.length - width; i++) out[i] = (across[i - width] + 2 * across[i] + across[i + width]) / 4;
  return out;
}

/**
 * A folded page has a dark line across it, through whatever is printed there. Along such a crease
 * nearly everything is bare paper, only darker than the paper beside it. Brightened by as much,
 * it is gone and the print on it stays. The page comes cut to its text and a margin: a fold runs
 * on through the margin at both ends, the lines of a table end before it.
 */
export function brightenCreases(gray, width, height) {
  const size = Math.max(width, height);
  const side = Math.round(size / 130); // as far as its shadow reaches
  const half = side >> 1;
  const margin = Math.round(size / 125);
  const nearest = [...Array(half + 1).keys()].flatMap(d => (d ? [-d, d] : [0]));
  const out = gray.slice();
  const pass = (count, length, step, across, strip) => {
    const samples = new Uint8Array(24);
    /** How bright this line of pixels is where nothing is printed; print covers less than three quarters of nearly every line. */
    const paper = (from, stretch, line) => {
      for (let k = 0; k < samples.length; k++) {
        const i = from + Math.floor(k * stretch / samples.length);
        samples[k] = gray[line(i) * across + i * step];
      }
      return samples.sort()[18];
    };
    const beside = (row, n) => [Math.max(...row.slice(n - side, n - half)), Math.max(...row.slice(n + half + 1, n + side + 1))];
    const share = (row, n) => row[n] / Math.min(...beside(row, n));
    const darkSpots = from => {
      const row = Uint8Array.from({ length: count }, (_, n) => paper(from, margin, () => n));
      return [...row.keys()].filter(n => n >= side && n < count - side && row[n] < 0.95 * Math.min(row[n - side], row[n + side])
        && row[n] === Math.min(...row.subarray(n - half, n + half + 1)) && share(row, n) < 0.95).map(n => [n, share(row, n)]);
    };
    const strips = Math.ceil(length / strip);
    const folds = [];
    const starts = darkSpots(0);
    const ends = starts.length ? darkSpots(length - margin) : [];
    starts.forEach(([start, first]) => ends.forEach(([end, last]) => {
      if (Math.abs(end - start) > length * 0.05) return;
      const line = (i, d) => Math.max(0, Math.min(count - 1, Math.round(start + (end - start) * i / length) + d));
      const rowAt = (b, reach, off) => {
        const from = Math.max(0, Math.min(length - 4 * strip, Math.round((b - 1.5) * strip)));
        return Array.from({ length: 2 * reach + 1 }, (_, k) => paper(from, 4 * strip, i => line(i, off + k - reach)));
      };
      // Between the two margins it may bend a little.
      const bends = [];
      let missed = 0;
      let shares = 0;
      for (let b = 0; b < strips; b++) {
        const row = rowAt(b, side + half, 0);
        const bend = nearest.find(d => share(row, side + half + d) < 0.93);
        if (bend === undefined && ++missed > strips * 0.1) return;
        bends.push(bend ?? bends[b - 1] ?? 0);
        shares += share(row, side + half + bends[b]);
      }
      // Any spot in the margin of a grainy photo is a little darker; a fold is at least half as dark there as elsewhere.
      const mean = shares / strips;
      if (mean < 0.88 && Math.max(first, last) < (1 + mean) / 2) folds.push({ start, end, mean, bends, line, rowAt });
    }));
    // The darkest first; what then starts or ends beside one of them was the same fold, less well followed.
    folds.sort((a, b) => a.mean - b.mean).filter((f, i) => !folds.slice(0, i).some(o => Math.abs(o.start - f.start) < 3 * side || Math.abs(o.end - f.end) < 3 * side)).forEach(({ bends, line, rowAt }) => {
      bends.forEach((_, b) => {
        const near = bends.slice(Math.max(0, b - 1), b + 2);
        const off = Math.round(near.reduce((sum, d) => sum + d, 0) / near.length);
        const row = rowAt(b, side, off);
        const [left, right] = beside(row, side);
        for (let d = -side; d <= side; d++) {
          const dark = row[d + side] / (d < 0 ? left : right);
          if (dark >= 1) continue;
          for (let i = b * strip; i < Math.min(length, (b + 1) * strip); i++) out[line(i, off + d) * across + i * step] /= dark;
        }
      });
    });
  };
  pass(width, height, width, 1, Math.round(size / 80));
  pass(height, width, 1, width, Math.round(size / 40));
  return out;
}

/**
 * Paper to white, ink to black, whatever the light and however faint the print. Block by block,
 * the paper is the bright end (ink covers little of it) and the ink the darkest part.
 */
export function evenLight(gray, width, height) {
  const size = Math.max(8, Math.round(Math.max(width, height) / 110));
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const paper = new Float32Array(cols * rows);
  const ink = new Float32Array(cols * rows);
  const grain = new Float32Array(cols * rows);
  const counts = new Uint32Array(256);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      counts.fill(0);
      let n = 0;
      for (let y = r * size; y < Math.min(height, (r + 1) * size); y += 2) {
        for (let x = c * size; x < Math.min(width, (c + 1) * size); x += 2) { counts[gray[y * width + x]]++; n++; }
      }
      let bright = 255;
      for (let above = 0; bright > 0 && (above += counts[bright]) < n * 0.2; bright--);
      let half = bright;
      for (let above = 0; half > 0 && (above += counts[half]) < n * 0.3; half--);
      let dark = 0;
      for (let below = 0; dark < 255 && (below += counts[dark]) < n * 0.01; dark++);
      paper[r * cols + c] = Math.max(bright, 12);
      ink[r * cols + c] = dark;
      grain[r * cols + c] = (bright - half) / Math.max(bright, 12);
    }
  }
  const around = (map, i, share) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const near = [];
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) near.push(map[y * cols + x]);
    near.sort((a, b) => a - b);
    return near[Math.floor(near.length * share)];
  };
  // A block full of ink takes the paper of its neighbours, an empty one their ink.
  // White begins below the paper by a few times its grain: lower, and thin print turns white
  // too; higher, and the grain of a dim photo is left as dirt.
  const white = paper.map((v, i) => around(paper, i, 0.6) * (1 - Math.min(0.13, Math.max(0.03, 4 * around(grain, i, 0.5)))));
  const black = ink.map((v, i) => white[i] * Math.min(0.68, Math.max(0.4, around(ink, i, 0.2) / white[i])));
  const out = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(Math.max(y / size - 0.5, 0), rows - 1);
    const r0 = Math.floor(fy) * cols;
    const r1 = Math.min(Math.floor(fy) + 1, rows - 1) * cols;
    const down = fy - Math.floor(fy);
    for (let x = 0; x < width; x++) {
      const fx = Math.min(Math.max(x / size - 0.5, 0), cols - 1);
      const c0 = Math.floor(fx);
      const c1 = Math.min(c0 + 1, cols - 1);
      const over = fx - c0;
      const between = map => (map[r0 + c0] * (1 - over) + map[r0 + c1] * over) * (1 - down) + (map[r1 + c0] * (1 - over) + map[r1 + c1] * over) * down;
      const w = between(white);
      const k = between(black);
      out[y * width + x] = (gray[y * width + x] - k) * 255 / (w - k);
    }
  }
  return out;
}

const INK = 140;

/**
 * The boxes [left, right, top, bottom] around pieces of ink the size of a letter.
 * @param {Uint8ClampedArray} gray evened out, about 2,200 pixels on the long side
 */
export function letterBoxes(gray, width, height) {
  const size = Math.max(width, height);
  const seen = new Uint8Array(gray.length);
  const stack = [];
  const boxes = [];
  for (let i = 0; i < gray.length; i++) {
    if (seen[i] || gray[i] >= INK) continue;
    seen[i] = 1;
    stack.push(i);
    let [left, right, top, bottom, area] = [width, 0, height, 0, 0];
    while (stack.length) {
      const k = stack.pop();
      const x = k % width;
      const y = (k - x) / width;
      area++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const j = ny * width + nx;
          if (!seen[j] && gray[j] < INK) { seen[j] = 1; stack.push(j); }
        }
      }
    }
    const longest = Math.max(right - left, bottom - top) + 1;
    if (area >= 8 && longest >= size / 200 && longest <= size / 28) boxes.push([left, right, top, bottom]);
  }
  return boxes;
}

/** The slope, in degrees, along which most letters stand on shared lines. */
function lineSlope(feet, size) {
  let best = { score: -1, angle: 0 };
  const attempt = angle => {
    const slope = Math.tan(angle * Math.PI / 180);
    const rows = new Float64Array(size * 2);
    feet.forEach(([x, y]) => { rows[Math.round(y - x * slope + size / 2)]++; });
    let score = 0;
    for (let i = 1; i < rows.length; i++) score += (rows[i] + rows[i - 1]) ** 2;
    if (score > best.score) best = { score, angle };
  };
  for (let a = -10; a <= 10; a += 0.25) attempt(a);
  const near = best.angle;
  for (let a = near - 0.2; a <= near + 0.21; a += 0.05) attempt(a);
  return best.angle;
}

/**
 * How far the page is turned, in degrees clockwise: a tilt of up to 10, plus 90 when it lies
 * on its side, which shows in the letters: upright, most are taller than wide. Upside down
 * looks the same as upright here (see reportReader.js).
 */
export function pageAngle(boxes, width, height) {
  const size = Math.max(width, height);
  const wide = boxes.filter(([l, r, t, b]) => r - l + 1 > (b - t + 1) * 1.15).length;
  const tall = boxes.filter(([l, r, t, b]) => b - t + 1 > (r - l + 1) * 1.15).length;
  return wide > tall
    ? 90 + lineSlope(boxes.map(([l, , t, b]) => [(t + b) / 2, width - 1 - l]), size)
    : lineSlope(boxes.map(([l, r, , b]) => [(l + r) / 2, b]), size);
}

/**
 * The part of the straightened page that holds text, so that the table the page lies on is not
 * read: { left, right, top, bottom } from the page's centre, as shares of its long side.
 * A letter counts when two more stand close beside it; dirt and edges seldom do.
 */
export function textArea(boxes, width, height, degrees) {
  const size = Math.max(width, height);
  const cos = Math.cos(-degrees * Math.PI / 180);
  const sin = Math.sin(-degrees * Math.PI / 180);
  const letters = boxes.map(([l, r, t, b]) => {
    const x = (l + r - width) / 2;
    const y = (t + b - height) / 2;
    return { x: x * cos - y * sin, y: x * sin + y * cos, h: Math.max(r - l, b - t) + 1 };
  }).sort((a, b) => a.y - b.y);
  const inLine = letters.filter((p, i) => {
    let near = 0;
    for (const step of [-1, 1]) {
      for (let j = i + step; letters[j] && Math.abs(letters[j].y - p.y) < p.h * 0.6 && near < 2; j += step) {
        if (Math.abs(letters[j].x - p.x) < p.h * 2) near++;
      }
    }
    return near >= 2;
  });
  if (!inLine.length) return { left: -0.5, right: 0.5, top: -0.5, bottom: 0.5 };
  const margin = 0.025;
  return {
    left: Math.min(...inLine.map(p => p.x)) / size - margin,
    right: Math.max(...inLine.map(p => p.x)) / size + margin,
    top: inLine[0].y / size - margin,
    bottom: inLine[inLine.length - 1].y / size + margin
  };
}

/** Lighter than this is paper, also at the soft edge of a line. */
const PAPER = 215;

/**
 * Whiten the ruled lines of a table: straight, longer than any stroke of a letter, and thin all
 * along (a row of letters whose feet nearly touch is thick wherever a letter stands).
 */
export function removeLines(gray, width, height) {
  const long = Math.round(Math.max(width, height) / 50);
  const thick = Math.max(4, Math.round(Math.max(width, height) / 320));
  const out = gray.slice();
  const pass = (count, length, step, across) => {
    // How thick the ink is across the line here, or 0 on paper; the line may wander by a pixel.
    const from = new Int32Array(length);
    const to = new Int32Array(length);
    const measure = (n, i) => {
      const at = n * across + i * step;
      let mid = 0;
      if (gray[at - across] < gray[at + mid]) mid = -across;
      if (gray[at + across] < gray[at + mid]) mid = across;
      if (!(gray[at + mid] < PAPER - 25)) return 0;
      let a = at + mid;
      let b = at + mid;
      let t = 1;
      while (t <= thick && gray[a - across] < PAPER) { a -= across; t++; }
      while (t <= thick && gray[b + across] < PAPER) { b += across; t++; }
      from[i] = a;
      to[i] = b;
      return t;
    };
    for (let n = 1; n < count - 1; n++) {
      let start = 0;
      let thin = 0;
      for (let i = 0; i <= length; i++) {
        const t = i < length ? measure(n, i) : 0;
        if (t) { if (t <= thick) thin++; else from[i] = -1; continue; }
        if (i - start >= long && thin >= (i - start) * 0.85) {
          let k = start;
          while (from[k] < 0) k++;
          for (; k < i; k++) {
            // Where another line or a letter meets this one, only this line's own width goes.
            if (from[k] < 0) { from[k] = from[k - 1] + step; to[k] = to[k - 1] + step; }
            for (let j = from[k]; j <= to[k]; j += across) out[j] = 255;
            if (gray[from[k] - across] >= PAPER) out[from[k] - across] = 255;
            if (gray[to[k] + across] >= PAPER) out[to[k] + across] = 255;
          }
        }
        start = i + 1;
        thin = 0;
      }
    }
  };
  pass(height, width, 1, width);
  pass(width, height, width, 1);
  return out;
}

/** The separate pieces of ink in a word's box, with a small margin around it. */
export function inkPieces({ gray, width, height }, box) {
  const margin = 6;
  const x0 = Math.max(0, box.x0 - margin);
  const y0 = Math.max(0, box.y0 - margin);
  const w = Math.min(width - 1, box.x1 + margin) - x0 + 1;
  const h = Math.min(height - 1, box.y1 + margin) - y0 + 1;
  const dark = k => gray[(y0 + Math.floor(k / w)) * width + x0 + (k % w)] < INK;
  const seen = new Uint8Array(w * h);
  const pieces = [];
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || !dark(i)) continue;
    seen[i] = 1;
    const stack = [i];
    const p = { left: w, right: 0, top: h, bottom: 0, area: 0 };
    while (stack.length) {
      const k = stack.pop();
      const x = k % w;
      const y = (k - x) / w;
      p.area++;
      p.left = Math.min(p.left, x);
      p.right = Math.max(p.right, x);
      p.top = Math.min(p.top, y);
      p.bottom = Math.max(p.bottom, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const j = ny * w + nx;
          if (!seen[j] && dark(j)) { seen[j] = 1; stack.push(j); }
        }
      }
    }
    pieces.push({ left: x0 + p.left, right: x0 + p.right, top: y0 + p.top, bottom: y0 + p.bottom, area: p.area });
  }
  return pieces;
}

/**
 * Two digits with a decimal point between them, seen or wiped out, are this many times the usual
 * step apart, with this much white between them, in digit heights. Bold digits are only wider.
 */
const POINT_GAP = 1.2;
const POINT_WHITE = 0.33;

/**
 * The pieces of a number from left to right, and which of them are digits. count: how many digits
 * touch in one, going by the step from one digit to the next.
 */
function lineUp(inked, usual = 0.8) {
  // Faint print breaks a digit into parts that stand above each other: one digit.
  const pieces = inked.slice().sort((a, b) => a.left - b.left).reduce((all, p) => {
    const last = all[all.length - 1];
    if (last && Math.min(last.right, p.right) - Math.max(last.left, p.left) >= 0.5 * (Math.min(last.right - last.left, p.right - p.left) + 1)) {
      last.right = Math.max(last.right, p.right);
      last.top = Math.min(last.top, p.top);
      last.bottom = Math.max(last.bottom, p.bottom);
      last.area += p.area;
    } else all.push({ ...p });
    return all;
  }, []);
  const tall = Math.max(...inked.map(p => p.bottom - p.top + 1));
  const digits = pieces.filter(p => p.bottom - p.top + 1 >= tall * 0.7);
  digits.forEach(p => {
    const [w, h] = [p.right - p.left + 1, p.bottom - p.top + 1];
    p.count = w < h * 0.95 ? 1 : Math.round((w / h + 0.1) / usual);
  });
  return { pieces, tall, digits };
}

/** From the middle of a piece's last digit to the middle of the next one's first. */
const stepBetween = (a, b) => (b.left + (b.right - b.left) / (2 * (b.count || 1))) - (a.right - (a.right - a.left) / (2 * (a.count || 1)));

/** How far apart the digits of a number stand where nothing is between them, in digit heights. */
export function digitSteps(inked) {
  const { pieces, tall, digits } = lineUp(inked);
  return pieces.slice(1).flatMap((p, i) => (digits.includes(p) && digits.includes(pieces[i]) ? stepBetween(pieces[i], p) / tall : []));
}

/**
 * What the pieces of a printed number look like: "0" for a digit, "." for a decimal point,
 * "," for a comma, "-" for a dash and "x" for anything else ("14.9" is "00.0"). Digits that
 * touch count by their width. "_" is a gap where a point was, going by the usual step between
 * two digits on this page (see digitSteps), but none is left to see.
 */
export function inkShape(inked, usual) {
  const { pieces, tall, digits } = lineUp(inked, usual);
  const top = Math.min(...inked.map(p => p.top));
  const foot = Math.max(...digits.map(p => p.bottom));
  const apart = (a, b) => stepBetween(a, b) > usual * tall * POINT_GAP && b.left - a.right > tall * POINT_WHITE;
  let shape = '';
  let last = null; // the digit just before, with nothing but specks after it
  let speck = false;
  pieces.forEach((p, i) => {
    const pw = p.right - p.left + 1;
    const ph = p.bottom - p.top + 1;
    if (digits.includes(p)) {
      if (last && apart(last, p)) shape += speck ? '.' : '_';
      shape += '0'.repeat(p.count);
      last = p;
      speck = false;
      return;
    }
    const onFoot = pw <= tall * 0.35 && ph <= tall * 0.42 && p.top > foot - tall * 0.4 && p.bottom >= foot - tall * 0.13;
    if (p.area < tall * tall * 0.004) { // dust, or a point faded to a speck
      speck = speck || onFoot;
      return;
    }
    const [before, after] = [pieces[i - 1], pieces[i + 1]];
    if (onFoot && !(digits.includes(before) && digits.includes(after))) return;
    last = null;
    // A point pushes the digits beside it apart; a broken-off part of a digit does not.
    if (onFoot) shape += !apart(before, after) ? 'x' : p.bottom > foot + tall * 0.1 ? ',' : '.';
    else shape += ph <= tall * 0.3 && p.top > top + tall * 0.25 && p.bottom < foot - tall * 0.13 ? '-' : 'x';
  });
  return shape;
}

const PICTURE = { width: 12, height: 18 };

/**
 * A printed digit as a small picture, for comparing it with others by multiplying them: its ink
 * stretched to 12 by 18, with the average taken out. Null when the box holds no digit.
 */
export function digitPicture({ gray, width, height }, box) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
  const ink = (x, y) => (inside(x, y) ? (255 - gray[y * width + x]) / 255 : 0);
  let [left, right, top, bottom] = [Infinity, -1, Infinity, -1];
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0 - 1; x <= box.x1 + 1; x++) {
      if (ink(x, y) < 0.35) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (bottom - top < 6) return null;
  const across = Math.max(right - left + 1, (bottom - top + 1) * 0.55); // a 1 stays thin
  const start = (left + right - across) / 2;
  const picture = new Float32Array(PICTURE.width * PICTURE.height);
  for (let i = 0; i < picture.length * 9; i++) {
    const [cell, part] = [Math.floor(i / 9), i % 9];
    const x = start + (cell % PICTURE.width + (part % 3 + 0.5) / 3) * across / PICTURE.width;
    const y = top + (Math.floor(cell / PICTURE.width) + (Math.floor(part / 3) + 0.5) / 3) * (bottom - top) / PICTURE.height;
    picture[cell] += ink(Math.round(x), Math.round(y)) / 9;
  }
  const average = picture.reduce((a, b) => a + b) / picture.length;
  const size = Math.hypot(...picture.map(v => v - average)) || 1;
  return picture.map(v => (v - average) / size);
}

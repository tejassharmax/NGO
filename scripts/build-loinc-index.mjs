#!/usr/bin/env node
/**
 * build-loinc-index.mjs
 * Builds data/loinc/loinc-lab.json, the list js/server/loinc.js matches report
 * test names against. Run on a developer's computer, then copy the output to
 * the server's data/loinc/ folder. The output is not committed (LOINC licence, size).
 *
 * Sources (at least one):
 *   --clci  common-lab-codes-for-india.csv   Common Lab Codes for India (NRCeS),
 *           1,473 tests with the names Indian labs print. Free from
 *           https://www.nrces.in/services/national-releases#lab_codes
 *   --loinc Loinc.csv                         the full LOINC table (free loinc.org
 *           account, LOINC table download). Adds every other active laboratory
 *           code, LOINC's other names for each test and its common-test rank.
 *   --loinc-version 2.82                      written into the index
 *
 * Usage:
 *   node scripts/build-loinc-index.mjs --clci D:/anirudh-backups/loinc/common-lab-codes-for-india.csv \
 *     [--loinc D:/anirudh-backups/loinc/Loinc.csv] [--loinc-version 2.82]
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'loinc', 'loinc-lab.json');

/** Other names shared by more codes than this ("Serum", "Quantitative") say nothing about the test. */
const MAX_CODES_PER_NAME = 200;
const MAX_NAME_LENGTH = 40;

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) out[a[i].replace(/^--/, '')] = a[i + 1];
  return out;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(f => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(f => f !== '')) rows.push(row); }
  return rows;
}

/** Rows as objects keyed by lower-case letters-only header names. */
function readTable(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const [header, ...rows] = parseCsv(text);
  const keys = header.map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, ''));
  return rows.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])));
}

/** The first column whose key contains one of the words. */
function pick(row, ...words) {
  const key = Object.keys(row).find(k => words.some(w => k.includes(w)));
  return key ? row[key] : '';
}

/**
 * The forms a report may print a CLCI general name in. CLCI writes
 * "Test (other; names), Sample": "Alanine Aminotransferase (ALT; SGPT), Blood"
 * gives that whole name, "Alanine Aminotransferase", "ALT", "SGPT", and the
 * name with its sample before or after it ("Urine Creatinine").
 */
function clciNames(general) {
  const out = new Set();
  const full = String(general || '').trim();
  if (!full) return [];
  out.add(full);
  const comma = full.lastIndexOf(',');
  const sample = comma > 0 ? full.slice(comma + 1).trim() : '';
  const test = comma > 0 ? full.slice(0, comma).trim() : full;
  const bare = test.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  [test, bare].forEach(n => {
    if (!n) return;
    out.add(n);
    if (sample) { out.add(`${sample} ${n}`); out.add(`${n} ${sample}`); }
  });
  const inBrackets = /\(([^)]*)\)/.exec(test);
  if (inBrackets) inBrackets[1].split(';').map(x => x.trim()).filter(x => x.length >= 2).forEach(x => out.add(x));
  return [...out];
}

/** Component, property, time, system, scale, method from a fully specified name. */
function fromFsn(fsn) {
  const [comp = '', prop = '', , sys = '', scale = ''] = String(fsn).split(':');
  return { comp, prop, sys, scale };
}

const opts = args();
if (!opts.clci && !opts.loinc) {
  console.error('Give --clci and/or --loinc. See the top of this file.');
  process.exit(1);
}

const byCode = new Map();

if (opts.loinc) {
  const rows = readTable(opts.loinc);
  let kept = 0;
  for (const r of rows) {
    if (r.status !== 'ACTIVE' || r.classtype !== '1') continue; // active laboratory codes only
    if (r.externalcopyrightnotice) continue; // third-party content has its own terms
    byCode.set(r.loincnum, {
      c: r.loincnum,
      n: r.longcommonname,
      s: r.shortname,
      comp: r.component,
      prop: r.property,
      sys: r.system,
      scale: r.scaletyp,
      alt: r.relatednames2 ? r.relatednames2.split(';').map(x => x.trim()).filter(Boolean) : [],
      u: r.exampleucumunits || r.exampleunits || '',
      r: Number(r.commontestrank) || 0
    });
    kept++;
  }
  console.log(`Loinc.csv: ${rows.length} rows, ${kept} active laboratory codes kept`);
}

if (opts.clci) {
  const rows = readTable(opts.clci);
  let added = 0;
  let joined = 0;
  for (const r of rows) {
    const code = pick(r, 'loinccode', 'loinc');
    const general = pick(r, 'generalname', 'general');
    if (!/^\d{1,7}-\d$/.test(code)) continue;
    const names = clciNames(general);
    const existing = byCode.get(code);
    if (existing) {
      existing.ind = [...new Set([...(existing.ind || []), ...names])];
      existing.in = 1;
      joined++;
    } else {
      byCode.set(code, {
        c: code,
        n: pick(r, 'longcommonname', 'lcn'),
        s: '',
        ...fromFsn(pick(r, 'fullyspecifiedname', 'fsn')),
        alt: [],
        ind: names,
        u: '',
        r: 0,
        in: 1
      });
      added++;
    }
  }
  console.log(`CLCI: ${rows.length} rows, ${added} added, ${joined} joined to Loinc.csv entries`);
}

// Drop other names so common that they point at hundreds of tests.
const count = new Map();
for (const t of byCode.values()) for (const a of new Set(t.alt.map(x => x.toLowerCase()))) count.set(a, (count.get(a) || 0) + 1);
// CLCI's Indian names (ind) are kept as they are: they are chosen names, not LOINC's long lists.
for (const t of byCode.values()) {
  t.alt = t.alt.filter(a => a.length <= MAX_NAME_LENGTH && count.get(a.toLowerCase()) <= MAX_CODES_PER_NAME);
}

const tests = [...byCode.values()];
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({
  version: opts['loinc-version'] || '',
  built: new Date().toISOString().slice(0, 10),
  sources: [opts.clci && 'Common Lab Codes for India (NRCeS)', opts.loinc && 'LOINC table (Regenstrief Institute)'].filter(Boolean),
  tests
}));
console.log(`Wrote ${tests.length} tests to ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);

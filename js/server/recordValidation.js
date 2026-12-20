/**
 * recordValidation.js
 * Server-side checks on fields of synced records. The browser form enforces the
 * same rules, but /api/sync accepts whatever a signed-in client sends, so the
 * server applies them again before anything is stored.
 */

const MAX_INSURANCE_ENTRIES = 20;
const MAX_TEXT_LENGTH = 120;

/** A real calendar date in YYYY-MM-DD form, as <input type="date"> produces. */
function isISODate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function cleanText(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  // Control characters are never part of an ID or a name.
  return String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_TEXT_LENGTH);
}

/**
 * Health insurance entries on a person's record.
 *   - must be an array of objects; anything else becomes []
 *   - each entry keeps only id, number, insurer, startDate, expiryDate as text
 *   - an entry without its ID (number) is dropped
 *   - a date that is not a real YYYY-MM-DD date is cleared
 *   - an entry that expires before it starts is dropped
 *   - at most MAX_INSURANCE_ENTRIES entries
 * @param {any} entries
 * @returns {Array<{id: string, number: string, insurer: string, startDate: string, expiryDate: string}>}
 */
function sanitizeInsurance(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = {
      id: cleanText(raw.id),
      number: cleanText(raw.number),
      insurer: cleanText(raw.insurer),
      startDate: isISODate(raw.startDate) ? raw.startDate : '',
      expiryDate: isISODate(raw.expiryDate) ? raw.expiryDate : ''
    };
    if (!entry.number) continue;
    if (entry.startDate && entry.expiryDate && entry.expiryDate < entry.startDate) continue;
    if (!entry.id || seen.has(entry.id)) entry.id = `INS-${out.length + 1}-${entry.number}`.slice(0, MAX_TEXT_LENGTH);
    seen.add(entry.id);
    out.push(entry);
    if (out.length === MAX_INSURANCE_ENTRIES) break;
  }
  return out;
}

const MAX_LAB_RESULTS = 150;
const LAB_FLAGS = ['', 'below', 'within', 'above'];

function cleanTo(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * The test results of one blood or lab report other than the blood count
 * fields (see js/reports/labReportParser.js and the blood test form).
 *   - must be an array of objects; anything else becomes []
 *   - each keeps only name, loinc, loincName, value, unit, refLow, refHigh, refText, flag
 *   - a row without a test name or a value is dropped
 *   - loinc must look like a LOINC code (digits, hyphen, check digit) or be empty
 *   - flag is '', 'below', 'within' or 'above'
 *   - at most MAX_LAB_RESULTS rows
 * @param {any} rows
 */
function sanitizeLabResults(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const loinc = cleanTo(raw.loinc, 10);
    const row = {
      name: cleanTo(raw.name, 80),
      loinc: /^\d{1,7}-\d$/.test(loinc) ? loinc : '',
      loincName: cleanTo(raw.loincName, 200),
      value: cleanTo(raw.value, 20),
      unit: cleanTo(raw.unit, 20),
      refLow: finiteOrNull(raw.refLow),
      refHigh: finiteOrNull(raw.refHigh),
      refText: cleanTo(raw.refText, 120),
      flag: LAB_FLAGS.includes(raw.flag) ? raw.flag : ''
    };
    if (!row.loinc) row.loincName = '';
    if (!row.name || !row.value) continue;
    out.push(row);
    if (out.length === MAX_LAB_RESULTS) break;
  }
  return out;
}

/**
 * The health records list as it will be stored: only labResults has rules
 * here, and a record without it is returned unchanged.
 * @param {any} records
 */
function sanitizeHealthRecords(records) {
  if (!Array.isArray(records)) return records;
  return records.map(r => (r && typeof r === 'object' && !Array.isArray(r) && 'labResults' in r
    ? { ...r, labResults: sanitizeLabResults(r.labResults) }
    : r));
}

/**
 * A child or family member record as it will be stored. Only fields with rules
 * here are touched; a record without `insurance` is returned unchanged.
 * @param {any} record
 * @returns {any}
 */
function sanitizePersonRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
  if (!('insurance' in record)) return record;
  return { ...record, insurance: sanitizeInsurance(record.insurance) };
}

module.exports = { isISODate, sanitizeInsurance, sanitizePersonRecord, sanitizeLabResults, sanitizeHealthRecords, MAX_INSURANCE_ENTRIES, MAX_TEXT_LENGTH, MAX_LAB_RESULTS };

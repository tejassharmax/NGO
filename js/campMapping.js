/**
 * campMapping.js
 * Pure rules for the medical camp grid (US-INST-102): one row per child becomes
 * the ordinary growth/checkup record and, when haemoglobin is filled in, the
 * ordinary blood test record. No DOM and no storage here, so a unit test can
 * run it (scripts/test-camp-mapping.mjs). Saving itself is campEntry.js, which
 * hands these records to saveGrowthRecord and saveHealthRecord.
 */

/** Plausible ranges. Outside them the row is flagged and cannot be saved. */
export const LIMITS = {
  height: [30, 220],   // cm
  weight: [2, 150],    // kg
  pulse: [30, 220],    // beats per minute
  systolic: [50, 250],
  diastolic: [30, 150],
  hb: [3, 20]          // g/dL
};

const FIELDS = ['height', 'weight', 'bp', 'pulse', 'dental', 'eye', 'notes', 'hb'];
const MAX_TEXT = 300;

const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

function number(value, [min, max], label, problems) {
  const text = clean(value);
  if (!text) return '';
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) {
    problems.push(`${label} should be between ${min} and ${max}`);
    return '';
  }
  return String(n);
}

function bloodPressure(value, problems) {
  const text = clean(value).replace(/\s+/g, '');
  if (!text) return '';
  const m = /^(\d{2,3})\/(\d{2,3})$/.exec(text);
  const sys = m ? Number(m[1]) : NaN;
  const dia = m ? Number(m[2]) : NaN;
  const ok = m && sys >= LIMITS.systolic[0] && sys <= LIMITS.systolic[1]
    && dia >= LIMITS.diastolic[0] && dia <= LIMITS.diastolic[1] && dia < sys;
  if (!ok) {
    problems.push('BP should look like 110/70');
    return '';
  }
  return `${sys}/${dia}`;
}

/** True when the row has anything typed in it. */
export function rowHasData(row) {
  return FIELDS.some(f => clean(row?.[f]) !== '');
}

/**
 * @param {object} row    {childId, childName, height, weight, bp, pulse, dental, eye, notes, hb}
 * @param {object} shared {date, clinicName, doctorName}
 * @returns {{growth: object|null, health: object|null, problems: string[]}}
 *   growth/health are null when the row has nothing for them; when problems is
 *   not empty the row must not be saved.
 */
export function rowToRecords(row, shared) {
  const problems = [];
  if (!row || !rowHasData(row)) return { growth: null, health: null, problems };

  const height = number(row.height, LIMITS.height, 'Height (cm)', problems);
  const weight = number(row.weight, LIMITS.weight, 'Weight (kg)', problems);
  const pulse = number(row.pulse, LIMITS.pulse, 'Pulse', problems);
  const bp = bloodPressure(row.bp, problems);
  const hb = number(row.hb, LIMITS.hb, 'Hb (g/dL)', problems);
  const dental = clean(row.dental).slice(0, MAX_TEXT);
  const eye = clean(row.eye).slice(0, MAX_TEXT);
  const notes = clean(row.notes).slice(0, MAX_TEXT);

  const base = {
    childId: row.childId,
    childName: row.childName || 'Child',
    date: shared.date
  };

  const hasCheckup = height || weight || pulse || bp || dental || eye || notes;
  const growth = hasCheckup ? {
    ...base,
    height, weight, bp, pulse,
    dentalRemarks: dental,
    eyeCheckup: eye,
    complaint: notes,
    clinicName: clean(shared.clinicName),
    doctorName: clean(shared.doctorName)
  } : null;
  // Do not overwrite the child's saved dental remark with an empty one.
  if (growth && !dental) delete growth.dentalRemarks;

  const health = hb ? {
    ...base,
    recordType: 'Bi-Annual CBC / Blood Test',
    hemoglobin: hb,
    labResults: []
  } : null;

  return { growth, health, problems };
}

/**
 * Every row at once: the records to save and the rows to fix.
 * @returns {{growth: object[], health: object[], rows: number, invalid: {index: number, name: string, problems: string[]}[]}}
 */
export function mapCamp(rows, shared) {
  const out = { growth: [], health: [], rows: 0, invalid: [] };
  rows.forEach((row, index) => {
    if (!rowHasData(row)) return;
    const { growth, health, problems } = rowToRecords(row, shared);
    if (problems.length) { out.invalid.push({ index, name: row.childName || 'Child', problems }); return; }
    out.rows += 1;
    if (growth) out.growth.push(growth);
    if (health) out.health.push(health);
  });
  return out;
}

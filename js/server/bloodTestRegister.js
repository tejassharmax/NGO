/**
 * bloodTestRegister.js
 * Builds the "Blood Test Reports" workbook: an "All Children" tab listing every
 * report with the child's name, and one tab per child with only that child's
 * reports, newest first.
 *
 * Reports come from chm-health-records (the Blood Test Report section of the
 * clinical form). Records of children no longer on the roster are left out, the
 * same rule the Monthly Checkup Register follows.
 *
 * Pure functions only. The Google Sheets I/O lives in googleOAuth.js.
 */

const BLOOD_HEADERS = [
  'DATE', 'HAEMOGLOBIN', 'WBC', 'PLATELETS', 'RBC', 'PCV',
  'NEUTROPHIL', 'LYMPHOCYTES', 'EOSINOPHILS', 'MONOCYTES', 'BASOPHILS',
  'RBC MORPHOLOGY', 'WBC MORPHOLOGY', 'PLATELETS ADEQUACY'
];

/** Headers of the "All Children" tab: who the report belongs to, then the report. */
const ALL_CHILDREN_HEADERS = ['CHILD NAME', 'CHILD ID', ...BLOOD_HEADERS];

const ALL_CHILDREN_TAB_TITLE = 'All Children';

/** Rows above the report table on a child's tab: name/ID line, spacer, then headers. */
const CHILD_TAB_HEADER_ROW = 3;

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

/** 'YYYY-MM-DD' when the date is in that form, otherwise the text as entered. */
function normalizeDate(value) {
  const str = text(value);
  return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : str;
}

/** One report as a row matching BLOOD_HEADERS, or null when it holds no values. */
function reportRow(r) {
  const values = [
    r.hemoglobin || r.hb, r.wbc, r.platelets, r.rbc, r.pcv,
    r.neutrophil, r.lymphocytes, r.eosinophils, r.monocytes, r.basophils,
    r.rbcMorphology, r.wbcMorphology, r.plateletsAdequacy
  ].map(text);
  if (!values.some(Boolean)) return null;
  return [normalizeDate(r.date), ...values];
}

/**
 * @param {{children?: object[], healthRecords?: object[]}} data
 * @returns {{perChild: {child: object, rows: string[][]}[], allRows: string[][]}}
 *   perChild follows roster order; rows are newest first. allRows prefixes each
 *   row with the child's name and ID.
 */
function buildBloodTestRegister({ children = [], healthRecords = [] } = {}) {
  const roster = children.filter(c => c && (c.id || c.name));
  const byId = new Map();
  const byName = new Map();
  roster.forEach(c => {
    if (c.id) byId.set(text(c.id), c);
    if (c.name) byName.set(text(c.name).toLowerCase(), c);
  });
  const resolveChild = (rec) => {
    const id = text(rec.childId);
    if (id && byId.has(id)) return byId.get(id);
    const name = text(rec.childName || rec.child).toLowerCase();
    return (name && byName.get(name)) || null;
  };

  const rowsByChild = new Map(roster.map(c => [c, []]));
  healthRecords.filter(Boolean).forEach(r => {
    const child = resolveChild(r);
    const row = child && reportRow(r);
    if (row) rowsByChild.get(child).push(row);
  });

  const newestFirst = (a, b) => String(b[0]).localeCompare(String(a[0]));
  const perChild = roster.map(child => ({ child, rows: rowsByChild.get(child).sort(newestFirst) }));
  const allRows = perChild.flatMap(({ child, rows }) => rows.map(row => [text(child.name), text(child.id), ...row]));
  return { perChild, allRows };
}

/**
 * LOINC codes for the blood count fields, so the All Results tab lists every
 * value of a report under its code. Checked against LOINC through the NLM
 * LOINC service on 18 Nov 2026. Method-free codes are used where LOINC has
 * one; haematocrit has none, and blood counts come from automated analysers,
 * so it is the automated-count code.
 */
const BLOOD_COUNT_LOINC = [
  { key: 'hemoglobin', alt: 'hb', name: 'Haemoglobin', unit: 'g/dL', loinc: '718-7', loincName: 'Hemoglobin [Mass/volume] in Blood' },
  { key: 'wbc', name: 'WBC', unit: '/cumm', loinc: '26464-8', loincName: 'Leukocytes [#/volume] in Blood' },
  { key: 'platelets', name: 'Platelets', unit: 'lakhs/cumm', loinc: '26515-7', loincName: 'Platelets [#/volume] in Blood' },
  { key: 'rbc', name: 'RBC', unit: 'million/µL', loinc: '26453-1', loincName: 'Erythrocytes [#/volume] in Blood' },
  { key: 'pcv', name: 'PCV', unit: '%', loinc: '4544-3', loincName: 'Hematocrit [Volume Fraction] of Blood by Automated count' },
  { key: 'neutrophil', name: 'Neutrophils', unit: '%', loinc: '26511-6', loincName: 'Neutrophils/Leukocytes in Blood' },
  { key: 'lymphocytes', name: 'Lymphocytes', unit: '%', loinc: '26478-8', loincName: 'Lymphocytes/Leukocytes in Blood' },
  { key: 'eosinophils', name: 'Eosinophils', unit: '%', loinc: '26450-7', loincName: 'Eosinophils/Leukocytes in Blood' },
  { key: 'monocytes', name: 'Monocytes', unit: '%', loinc: '26485-3', loincName: 'Monocytes/Leukocytes in Blood' },
  { key: 'basophils', name: 'Basophils', unit: '%', loinc: '30180-4', loincName: 'Basophils/Leukocytes in Blood' }
];

const ALL_RESULTS_TAB_TITLE = 'All Results';
const ALL_RESULTS_HEADERS = ['NAME', 'ID', 'DATE', 'TEST (AS ON REPORT)', 'LOINC CODE', 'LOINC NAME', 'RESULT', 'UNIT', 'NORMAL RANGE (FROM REPORT)', 'STATUS'];
const STATUS_WORDS = { below: 'Below range', within: 'Within range', above: 'Above range' };

/**
 * Every test result of every report, one row each: the blood count values and
 * the other tests (labResults), each under its LOINC code when it has one.
 * @param {{children?: object[], healthRecords?: object[]}} data
 * @returns {string[][]} rows matching ALL_RESULTS_HEADERS, newest report first
 */
function buildAllResults({ children = [], healthRecords = [] } = {}) {
  const roster = children.filter(c => c && (c.id || c.name));
  const byId = new Map(roster.filter(c => c.id).map(c => [text(c.id), c]));
  const byName = new Map(roster.filter(c => c.name).map(c => [text(c.name).toLowerCase(), c]));
  const rows = [];
  healthRecords.filter(Boolean).forEach(r => {
    const child = byId.get(text(r.childId)) || byName.get(text(r.childName || r.child).toLowerCase());
    if (!child) return;
    const lead = [text(child.name), text(child.id), normalizeDate(r.date)];
    BLOOD_COUNT_LOINC.forEach(t => {
      const value = text(r[t.key] || (t.alt ? r[t.alt] : ''));
      if (value) rows.push([...lead, t.name, t.loinc, t.loincName, value, t.unit, '', '']);
    });
    (Array.isArray(r.labResults) ? r.labResults : []).forEach(l => {
      if (!l || !text(l.name) || !text(l.value)) return;
      rows.push([...lead, text(l.name), text(l.loinc), text(l.loincName), text(l.value), text(l.unit), text(l.refText), STATUS_WORDS[l.flag] || '']);
    });
  });
  return rows.sort((a, b) => String(b[2]).localeCompare(String(a[2])) || a[0].localeCompare(b[0]));
}

/** Headers of the "Other test results" table on a person's own tab. */
const OTHER_RESULTS_TITLE = 'OTHER TEST RESULTS';
const OTHER_RESULTS_HEADERS = ['DATE', 'TEST (AS ON REPORT)', 'LOINC CODE', 'LOINC NAME', 'RESULT', 'UNIT', 'NORMAL RANGE (FROM REPORT)', 'STATUS'];

/**
 * The tests other than the blood count (labResults) for each person, for the
 * table under the blood count on that person's tab. The blood count values are
 * already in the table above it, so they are not repeated.
 * @returns {Map<object, string[][]>} roster entry -> rows matching OTHER_RESULTS_HEADERS, newest first
 */
function buildOtherResultsByPerson({ children = [], healthRecords = [] } = {}) {
  const roster = children.filter(c => c && (c.id || c.name));
  const byId = new Map(roster.filter(c => c.id).map(c => [text(c.id), c]));
  const byName = new Map(roster.filter(c => c.name).map(c => [text(c.name).toLowerCase(), c]));
  const out = new Map(roster.map(c => [c, []]));
  healthRecords.filter(Boolean).forEach(r => {
    const child = byId.get(text(r.childId)) || byName.get(text(r.childName || r.child).toLowerCase());
    if (!child) return;
    (Array.isArray(r.labResults) ? r.labResults : []).forEach(l => {
      if (!l || !text(l.name) || !text(l.value)) return;
      out.get(child).push([normalizeDate(r.date), text(l.name), text(l.loinc), text(l.loincName), text(l.value), text(l.unit), text(l.refText), STATUS_WORDS[l.flag] || '']);
    });
  });
  out.forEach(rows => rows.sort((a, b) => String(b[0]).localeCompare(String(a[0]))));
  return out;
}

module.exports = {
  OTHER_RESULTS_TITLE,
  OTHER_RESULTS_HEADERS,
  buildOtherResultsByPerson,
  BLOOD_COUNT_LOINC,
  ALL_RESULTS_TAB_TITLE,
  ALL_RESULTS_HEADERS,
  buildAllResults,
  BLOOD_HEADERS,
  ALL_CHILDREN_HEADERS,
  ALL_CHILDREN_TAB_TITLE,
  CHILD_TAB_HEADER_ROW,
  buildBloodTestRegister
};

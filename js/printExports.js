/**
 * printExports.js
 * HTML for three print / "save as PDF" documents. Pure functions: data in, markup out,
 * no DOM and no storage, so scripts/test-print-exports.mjs can run them.
 *   - childProfileHTML     full health profile of one person (US-INST-104)
 *   - emergencyCardHTML    one-page Emergency Health Card (US-FAM-204)
 *   - doctorSummaryHTML    "Share with doctor" summary for a period (US-FAM-206)
 * Full Aadhaar and insurance numbers never appear: maskId() keeps the last four characters.
 * Styling lives in css/print.css (class names pe-*). No inline styles, scripts or handlers.
 */

const MASK = '•';

export const esc = (v = '') => String(v ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]);

/** Keep only the last four characters of an ID; everything before is dots. */
export function maskId(value) {
  const s = String(value ?? '').replace(/[\s-]/g, '');
  if (!s) return '';
  if (s.length <= 4) return MASK.repeat(4);
  return MASK.repeat(Math.min(s.length - 4, 12)) + s.slice(-4);
}

export function fmtDate(date) {
  if (!date) return '';
  const d = new Date(String(date).length === 10 ? `${date}T00:00:00` : date);
  if (isNaN(d)) return String(date);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

const val = v => (v === undefined || v === null || String(v).trim() === '' ? '' : String(v).trim());
const dash = v => (val(v) ? esc(val(v)) : '<span class="pe-none">Not recorded</span>');

function ageText(dob, today) {
  if (!dob) return '';
  const b = new Date(`${dob}T00:00:00`); const t = new Date(`${today}T00:00:00`);
  if (isNaN(b) || isNaN(t)) return '';
  let y = t.getFullYear() - b.getFullYear(); let m = t.getMonth() - b.getMonth();
  if (t.getDate() < b.getDate()) m--;
  if (m < 0) { y--; m += 12; }
  return y >= 2 ? `${y} years` : `${y * 12 + m} months`;
}

function brand(title, person, today) {
  return `<header class="pe-head">
    <div class="pe-head__brand">Ayusha Health</div>
    <h1 class="pe-title">${esc(title)}</h1>
    <p class="pe-sub">${esc(person.name || '')}${person.dob ? ` · Born ${esc(fmtDate(person.dob))}${ageText(person.dob, today) ? ` (${esc(ageText(person.dob, today))})` : ''}` : ''}</p>
  </header>`;
}

function foot(today, extra = '') {
  return `<footer class="pe-foot">Printed ${esc(fmtDate(today))} from Ayusha Health. ${extra}Identity and insurance numbers show only their last four characters.</footer>`;
}

function section(title, body) {
  return `<section class="pe-section"><h2 class="pe-h2">${esc(title)}</h2>${body}</section>`;
}

function kv(rows) {
  return `<dl class="pe-kv">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${dash(v)}</dd></div>`).join('')}</dl>`;
}

function table(head, rows, empty) {
  if (!rows.length) return `<p class="pe-none">${esc(empty)}</p>`;
  return `<table class="pe-table"><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

/* ── shared row builders ── */

export function checkupRows(growth) {
  return growth.map(g => [
    fmtDate(g.date),
    [g.height ? `${g.height} cm` : '', g.weight ? `${g.weight} kg` : '', g.bp ? `BP ${g.bp}` : '', g.pulse ? `Pulse ${g.pulse}` : '', g.spo2 ? `SpO2 ${g.spo2}%` : '', g.temperature ? `${g.temperature} °F` : ''].filter(Boolean).join(', '),
    [g.prescription ? `Rx: ${g.prescription}` : '', g.complaint, g.medicalConditions].filter(Boolean).join('. '),
    [g.doctorName, g.clinicName].filter(Boolean).join(', ')
  ]);
}

export function bloodRows(healthRecs) {
  return healthRecs.map(h => [
    fmtDate(h.date),
    [h.hemoglobin ? `Hb ${h.hemoglobin} g/dL` : '', h.wbc ? `WBC ${h.wbc}` : '', h.rbc ? `RBC ${h.rbc}` : '', h.platelets ? `Platelets ${h.platelets}` : ''].filter(Boolean).join(', ') || 'Blood test',
    (Array.isArray(h.labResults) ? h.labResults : []).map(r => `${r.name || r.loincName || ''} ${r.value ?? ''}${r.unit ? ` ${r.unit}` : ''}${r.flag ? ` (${r.flag})` : ''}`.trim()).filter(Boolean).join('; ')
  ]);
}

function insuranceRows(insurance) {
  return (Array.isArray(insurance) ? insurance : []).map(i => [
    i.insurer || 'Insurance', maskId(i.number),
    [i.startDate ? fmtDate(i.startDate) : '', i.expiryDate ? fmtDate(i.expiryDate) : ''].filter(Boolean).join(' to ')
  ]);
}

/* ── 1. Full profile ── */

/**
 * @param {{person:object, growth?:object[], healthRecs?:object[], vaccinations?:object[], medicines?:object[], docs?:object[], today:string}} d
 */
export function childProfileHTML(d) {
  const p = d.person || {}; const today = d.today;
  const meds = (d.medicines || []).map(m => [m.medicineName, m.dosage, m.status || '', m.startDate ? fmtDate(m.startDate) : '']);
  const vax = (d.vaccinations || []).map(v => [v.label || '', v.vaccine || '', v.status === 'done' ? 'Given' : 'Not recorded', v.doneOn ? fmtDate(v.doneOn) : '']);
  const docs = (d.docs || []).map(x => [x.name || x.title || 'Document', x.docType || x.category || 'Medical report', x.uploadDate || fmtDate(x.timestamp) || '']);
  return `<article class="pe-doc pe-doc--profile">
    ${brand('Health profile', p, today)}
    ${section('Details', kv([['Full name', p.name], ['Date of birth', fmtDate(p.dob)], ['Gender', p.gender], ['Blood group', p.blood], ['Father', p.father], ['Mother', p.mother], ['Address', p.address], ['ID number (Aadhaar)', maskId(p.idNumber)], ['Hospital', p.hospitalName], ['Admitted', fmtDate(p.registeredDate)]]))}
    ${section('Health summary', kv([['Medical conditions', p.medicalConditions], ['Allergies', p.allergies], ['Current medicines', p.medications], ['Dental remarks', p.dentalRemarks], ['Emergency contact', [p.emergencyContact, p.emergencyPhone].filter(Boolean).join(', ')]]))}
    ${section('Prescriptions and medicines', table(['Medicine', 'Dose', 'Status', 'Started'], meds, 'No medicines recorded.'))}
    ${section('Checkups', table(['Date', 'Readings', 'Notes', 'Doctor'], checkupRows(d.growth || []), 'No checkups recorded.'))}
    ${section('Growth', table(['Date', 'Height (cm)', 'Weight (kg)', 'BMI'], (d.growth || []).filter(g => g.height || g.weight).map(g => [fmtDate(g.date), g.height || '', g.weight || '', g.bmi || '']), 'No growth measurements recorded.'))}
    ${section('Blood tests', table(['Date', 'Results', 'Other tests'], bloodRows(d.healthRecs || []), 'No blood tests recorded.'))}
    ${section('Vaccinations', table(['Dose', 'Vaccine', 'Status', 'Date given'], vax, 'No vaccination schedule available.'))}
    ${section('Insurance', table(['Insurer', 'Number', 'Valid'], insuranceRows(p.insurance), 'No insurance recorded.'))}
    ${section('Documents on file', table(['Name', 'Type', 'Uploaded'], docs, 'No documents uploaded.'))}
    ${foot(today)}
  </article>`;
}

/* ── 2. Emergency card ── */

/** Contacts from the emergency collection plus the person's own emergency fields, without repeats. */
export function emergencyContacts(person, collection) {
  const out = []; const seen = new Set();
  const add = (name, relation, phone) => {
    const n = val(name); const ph = val(phone);
    if (!n && !ph) return;
    const key = `${n.toLowerCase()}|${ph.replace(/\D/g, '')}`;
    if (seen.has(key)) return;
    seen.add(key); out.push({ name: n, relation: val(relation), phone: ph });
  };
  (collection || []).filter(e => !e.childId && !e.personId || e.childId === person.id || e.personId === person.id)
    .forEach(e => add(e.name || e.contactName || e.contact, e.relation || e.relationship, e.phone || e.number || e.mobile));
  add(person.emergencyContact, 'Emergency contact', person.emergencyPhone);
  return out;
}

export function emergencyCardHTML(d) {
  const p = d.person || {}; const today = d.today;
  const contacts = emergencyContacts(p, d.emergency);
  const meds = val(p.medications) || (d.medicines || []).filter(m => m.status === 'Active').map(m => `${m.medicineName} ${m.dosage || ''}`.trim()).join(', ');
  return `<article class="pe-doc pe-doc--card">
    <header class="pe-card-head"><span>Emergency Health Card</span><span>Ayusha Health</span></header>
    <h1 class="pe-card-name">${esc(p.name || '')}</h1>
    <p class="pe-sub">${p.dob ? `Born ${esc(fmtDate(p.dob))}${ageText(p.dob, today) ? ` · ${esc(ageText(p.dob, today))}` : ''}` : ''}${p.gender ? ` · ${esc(p.gender)}` : ''}</p>
    <div class="pe-card-blood"><span>Blood group</span><b>${dash(p.blood)}</b></div>
    <dl class="pe-card-list">
      <div class="pe-card-allergy"><dt>Allergies</dt><dd>${dash(p.allergies)}</dd></div>
      <div><dt>Current medicines</dt><dd>${dash(meds)}</dd></div>
      <div><dt>Medical conditions</dt><dd>${dash(p.medicalConditions)}</dd></div>
    </dl>
    <h2 class="pe-h2">Call in an emergency</h2>
    ${contacts.length ? `<ul class="pe-contacts">${contacts.map(c => `<li><b>${esc(c.name || 'Contact')}</b>${c.relation ? ` <span>${esc(c.relation)}</span>` : ''}<strong>${esc(c.phone)}</strong></li>`).join('')}</ul>` : '<p class="pe-none">No emergency contact saved.</p>'}
    <p class="pe-card-foot">Printed ${esc(fmtDate(today))}. Check these details are current.</p>
  </article>`;
}

/* ── 3. Share with doctor ── */

/** Keep items whose date falls in [from, to] (YYYY-MM-DD, either may be empty). */
export function inPeriod(items, from, to) {
  return (items || []).filter(i => { const d = String(i.date || '').slice(0, 10); return d && (!from || d >= from) && (!to || d <= to); });
}

export function doctorSummaryHTML(d) {
  const p = d.person || {}; const today = d.today; const from = d.from || ''; const to = d.to || today;
  const checks = inPeriod(d.growth, from, to); const labs = inPeriod(d.healthRecs, from, to);
  const meds = (d.medicines || []).filter(m => {
    const date = String(m.startDate || m.date || '').slice(0, 10);
    return m.status === 'Active' || !date || ((!from || date >= from) && date <= to);
  }).map(m => [m.medicineName, m.dosage, m.status || '', m.startDate ? fmtDate(m.startDate) : '']);
  const rx = checks.filter(c => c.prescription).map(c => [fmtDate(c.date), c.prescription, [c.doctorName, c.clinicName].filter(Boolean).join(', ')]);
  return `<article class="pe-doc pe-doc--summary">
    ${brand('Summary for your doctor', p, today)}
    <p class="pe-period">Period: ${from ? esc(fmtDate(from)) : 'Earliest record'} to ${esc(fmtDate(to))}</p>
    ${section('At a glance', kv([['Blood group', p.blood], ['Allergies', p.allergies], ['Medical conditions', p.medicalConditions], ['Current medicines', p.medications]]))}
    ${section('Checkups', table(['Date', 'Readings', 'Notes', 'Doctor'], checkupRows(checks), 'No checkups in this period.'))}
    ${section('Prescriptions', table(['Date', 'Prescription', 'Doctor'], rx, 'No prescriptions written at checkups in this period.'))}
    ${section('Medicines', table(['Medicine', 'Dose', 'Status', 'Started'], meds, 'No medicines recorded.'))}
    ${section('Lab results', table(['Date', 'Results', 'Other tests'], bloodRows(labs), 'No lab results in this period.'))}
    ${foot(today, 'Prepared by the family, not a medical record from a clinic. ')}
  </article>`;
}

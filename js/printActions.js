/**
 * printActions.js
 * Buttons that print (or save as PDF) three documents from a person's profile:
 *   data-print-export="profile" | "card" | "doctor"  with data-person-id.
 * The page builds the document into #print-sheet, adds body.is-printing and calls
 * window.print(); css/print.css hides everything else. The PDF is made by the
 * browser on the user's device and is never uploaded.
 */
import { getChild, getGrowthRecords, getHealthRecords, getMedicines, getUploadedDocs, getAppointments, records } from './storage.js';
import { computeAppointmentStatus } from './googleCalendar.js';
import { buildSchedule, scheduleApplies } from './vaccineSchedule.js';
import { childProfileHTML, emergencyCardHTML, doctorSummaryHTML } from './printExports.js';
import { toast } from './toast.js';

function localToday(offsetDays = 0) {
  const d = new Date(); d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emergencyCollection() {
  try { return JSON.parse(records.getItem('chm-emergency') || '[]'); } catch { return []; }
}

function docsFor(person) {
  const name = (person.name || '').toLowerCase();
  return getUploadedDocs().filter(d => d.childId === person.id || (d.childName && d.childName.toLowerCase() === name) || (d.child && d.child.toLowerCase() === name));
}

function vaccinationsFor(person, today) {
  if (!person.dob || !scheduleApplies(person.dob, today)) return [];
  const given = getAppointments(person.id)
    .filter(a => String(a.type || '').toLowerCase() === 'vaccination' && computeAppointmentStatus(a) === 'Completed')
    .map(a => ({ vaccineName: a.vaccineName || '', scheduleDoseId: a.scheduleDoseId || '', date: a.date || '' }));
  return buildSchedule(person.dob, given, today).map(r => ({ label: r.dose.label, vaccine: r.dose.vaccine, status: r.status, doneOn: r.doneOn || '' }));
}

function gather(person, today) {
  return {
    person, today,
    growth: getGrowthRecords(person.id),
    healthRecs: getHealthRecords(person.id),
    medicines: getMedicines(person.id),
    docs: docsFor(person),
    vaccinations: vaccinationsFor(person, today),
    emergency: emergencyCollection()
  };
}

function printHTML(html, fileTitle) {
  document.getElementById('print-sheet')?.remove();
  const sheet = document.createElement('div');
  sheet.id = 'print-sheet';
  sheet.innerHTML = html;
  document.body.appendChild(sheet);
  document.body.classList.add('is-printing');
  const oldTitle = document.title;
  document.title = fileTitle;
  const done = () => {
    document.body.classList.remove('is-printing');
    document.title = oldTitle;
    sheet.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

const safe = s => String(s || 'person').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');

const PERIODS = [['3', 'Last 3 months'], ['6', 'Last 6 months'], ['12', 'Last 12 months'], ['all', 'Everything on record']];

function openDoctorDialog(personId) {
  document.getElementById('print-period')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'print-period';
  wrap.className = 'print-period';
  wrap.innerHTML = `<div class="print-period__box" role="dialog" aria-modal="true" aria-labelledby="print-period-title">
    <h2 id="print-period-title">Share with doctor</h2>
    <p>Choose how far back the summary should go.</p>
    <label for="print-period-select">Period</label>
    <select class="select" id="print-period-select">${PERIODS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
    <div class="print-period__actions">
      <button class="button button--ghost" type="button" data-print-cancel>Cancel</button>
      <button class="button button--primary" type="button" data-print-doctor-go data-person-id="${String(personId).replace(/"/g, '')}">Print or save as PDF</button>
    </div></div>`;
  document.body.appendChild(wrap);
  wrap.querySelector('select')?.focus();
}

function runExport(kind, personId, period) {
  const person = getChild(personId);
  if (!person) { toast('Not found', 'This person is not in your records.'); return; }
  const today = localToday();
  const data = gather(person, today);
  if (kind === 'profile') printHTML(childProfileHTML(data), `Health-profile-${safe(person.name)}`);
  else if (kind === 'card') printHTML(emergencyCardHTML(data), `Emergency-card-${safe(person.name)}`);
  else if (kind === 'doctor') {
    const from = period && period !== 'all' ? localToday(-Math.round(Number(period) * 30.44)) : '';
    printHTML(doctorSummaryHTML({ ...data, from, to: today }), `Doctor-summary-${safe(person.name)}`);
  }
}

let ready = false;
export function initPrintActions() {
  if (ready) return;
  ready = true;
  document.addEventListener('click', (event) => {
    const t = event.target;
    if (!t.closest) return;
    const btn = t.closest('[data-print-export]');
    if (btn) {
      const kind = btn.dataset.printExport;
      if (kind === 'doctor') openDoctorDialog(btn.dataset.personId);
      else runExport(kind, btn.dataset.personId);
      return;
    }
    if (t.closest('[data-print-cancel]')) { document.getElementById('print-period')?.remove(); return; }
    const go = t.closest('[data-print-doctor-go]');
    if (go) {
      const period = document.getElementById('print-period-select')?.value || '6';
      document.getElementById('print-period')?.remove();
      runExport('doctor', go.dataset.personId, period);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') document.getElementById('print-period')?.remove();
  });
}

/** The three buttons, for a profile header. isChild adds the full-profile button. */
export function printButtonsHTML(personId, { full = true } = {}) {
  const id = String(personId).replace(/[&<>"']/g, '');
  const b = (kind, label) => `<button class="button button--sm" type="button" data-print-export="${kind}" data-person-id="${id}">${label}</button>`;
  return `<div class="print-buttons" aria-label="Print or save as PDF">${full ? b('profile', 'Print full profile') : ''}${b('card', 'Emergency card')}${b('doctor', 'Share with doctor')}</div>`;
}

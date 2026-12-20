/**
 * Vaccination schedule on a person's profile (US-FAM-203).
 * Draws India's UIP schedule (js/health/vaccineSchedule.js) against the vaccinations already
 * recorded, lets someone mark a dose given, and adds an upcoming dose to Google Calendar.
 *
 * A dose marked given is saved as a normal vaccination appointment (type Vaccination,
 * status Completed) through addAppointment, the same record the calendar creates.
 * The calendar button opens a pre-filled Google Calendar page in a new tab
 * (buildGoogleCalendarUrl), so no new Google permission is asked for.
 */
import { escapeHTML, formatDate } from '../core/utils.js';
import { getChild, getAppointments, addAppointment } from '../core/storage.js';
import { computeAppointmentStatus, buildGoogleCalendarUrl } from '../google/googleCalendar.js';
import { toast } from '../ui/toast.js';
import { modal } from '../ui/modal.js';
import { SCHEDULE_SOURCE, UIP_DOSES, buildSchedule, groupByStatus, scheduleApplies } from './vaccineSchedule.js';

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Vaccination appointments for this person that have happened (the ones that count as given). */
function givenRecords(personId) {
  return getAppointments(personId)
    .filter(a => String(a.type || '').toLowerCase() === 'vaccination' && computeAppointmentStatus(a) === 'Completed')
    .map(a => ({ vaccineName: a.vaccineName || '', scheduleDoseId: a.scheduleDoseId || '', date: a.date || '' }));
}

function whenText(row) {
  const { dose, start, end } = row;
  const from = formatDate(start);
  if (dose.until) return `${from} to ${formatDate(end)}`;
  return from;
}

const STATUS_BADGE = {
  overdue: ['danger', 'Overdue'],
  due: ['warning', 'Due now'],
  upcoming: ['blue', 'Coming up'],
  later: ['neutral', 'Later'],
  local: ['neutral', 'Only in some areas'],
  done: ['success', 'Given']
};

function rowHTML(row, person) {
  const { dose, status } = row;
  const [tone, text] = STATUS_BADGE[status];
  const id = escapeHTML(person.id);
  const mark = status === 'done' ? '' : `<button class="button button--sm" type="button" data-vax-given="${escapeHTML(dose.id)}" data-person-id="${id}">Mark as given</button>`;
  const cal = (status === 'upcoming' || status === 'later' || status === 'due')
    ? `<button class="button button--sm" type="button" data-vax-calendar="${escapeHTML(dose.id)}" data-person-id="${id}">Add to Google Calendar</button>` : '';
  const when = status === 'done'
    ? (row.doneOn ? `Given on ${formatDate(row.doneOn)}` : 'Given')
    : whenText(row);
  const note = dose.localOnly ? '<span class="vax-row__note">The government gives this only in some states or districts. Ask your doctor if your child needs it.</span>' : '';
  return `<li class="vax-row">
    <div class="vax-row__main"><b>${escapeHTML(dose.label)}</b><span>${escapeHTML(dose.vaccine)}</span>${note}</div>
    <div class="vax-row__when">${escapeHTML(when)}</div>
    <div class="vax-row__status"><span class="badge badge--${tone}">${text}</span></div>
    <div class="vax-row__actions">${mark}${cal}</div>
  </li>`;
}

function groupHTML(title, rows, person, open = true) {
  if (!rows.length) return '';
  return `<details class="vax-group" ${open ? 'open' : ''}><summary><h3>${title}</h3><span>${rows.length}</span></summary><ul class="vax-list">${rows.map(r => rowHTML(r, person)).join('')}</ul></details>`;
}

/** The whole "Vaccinations" card for a profile. person needs id, name and dob. */
export function vaccinationPanelHTML(person) {
  const today = localToday();
  const source = `<p class="vax-source">Schedule: <a href="${escapeHTML(SCHEDULE_SOURCE.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(SCHEDULE_SOURCE.name)}</a>, ${escapeHTML(SCHEDULE_SOURCE.publisher)}.</p>
    <p class="vax-disclaimer">This list is a guide, not medical advice. Dates are worked out from the date of birth. Check with your doctor or health centre about what ${escapeHTML(person.name || 'they')} needs.</p>`;
  const head = `<header class="card__header"><div><h2 class="card__title">Vaccinations</h2><p class="card__caption">Doses due for ${escapeHTML(person.name || 'this person')} under India's national schedule</p></div></header>`;

  if (!person.dob) {
    return `<section class="card">${head}<div class="card__body"><p class="vax-empty">Add a date of birth to see which vaccines are due.</p>${source}</div></section>`;
  }
  if (!scheduleApplies(person.dob, today)) {
    return `<section class="card">${head}<div class="card__body"><p class="vax-empty">The national schedule covers children up to 18 years. Ask your doctor which vaccines an adult needs.</p>${source}</div></section>`;
  }

  const rows = buildSchedule(person.dob, givenRecords(person.id), today);
  const g = groupByStatus(rows);
  const core = rows.filter(r => !r.dose.localOnly);
  const summary = `${core.filter(r => r.status === 'done').length} of ${core.length} routine doses given`;
  const nothingPending = !g.overdue.length && !g.due.length && !g.upcoming.length;
  return `<section class="card" data-vax-panel>
    ${head}
    <div class="card__body">
      <p class="vax-summary">${escapeHTML(summary)}. ${g.overdue.length ? `${g.overdue.length} overdue.` : ''} ${g.due.length ? `${g.due.length} due now.` : ''}</p>
      <p class="vax-hint">If a dose was given earlier, choose Mark as given and enter the date it was given.</p>
      ${nothingPending ? '<p class="vax-empty">Nothing is due or coming up soon.</p>' : ''}
      ${groupHTML('Overdue', g.overdue, person)}
      ${groupHTML('Due now', g.due, person)}
      ${groupHTML('Coming up', g.upcoming, person)}
      ${groupHTML('Later', g.later.filter(r => !r.dose.localOnly), person, false)}
      ${groupHTML('Only in some states or districts', [...g.local, ...g.later.filter(r => r.dose.localOnly)], person, false)}
      ${groupHTML('Given', g.done, person, false)}
      ${source}
    </div>
  </section>`;
}

function doseFor(id) {
  return UIP_DOSES.find(d => d.id === id);
}

function markGiven(person, dose) {
  modal({
    title: `Mark ${dose.label} as given`,
    body: `<p style="margin:0 0 12px; font-size:14px;">${escapeHTML(dose.vaccine)} for ${escapeHTML(person.name)}.</p>
      <label class="field"><span class="field__label">Date given</span><input class="input" id="vax-given-date" type="date" value="${localToday()}" max="${localToday()}" required></label>`,
    confirmText: 'Save',
    onConfirm: () => {
      const input = document.querySelector('#vax-given-date');
      const date = input && input.value;
      if (!date || date > localToday()) { input?.focus(); toast('Check the date', 'Choose the day it was given, today or earlier.'); return false; }
      addAppointment({
        childId: person.id,
        childName: person.name,
        type: 'Vaccination',
        vaccineName: dose.label,
        scheduleDoseId: dose.id,
        date,
        time: '',
        doctor: '',
        clinicName: '',
        doctorName: '',
        specialty: '',
        notes: 'Marked as given from the vaccination schedule.',
        status: 'Completed'
      });
      toast('Vaccination saved', `${dose.label} for ${person.name} on ${formatDate(date)}.`);
      window.dispatchEvent(new CustomEvent('ayusha:refresh-page'));
    }
  });
}

function addToCalendar(person, dose) {
  const row = buildSchedule(person.dob, [], localToday()).find(r => r.dose.id === dose.id);
  if (!row) return;
  const date = row.start < localToday() ? localToday() : row.start;
  const url = buildGoogleCalendarUrl({
    childId: person.id,
    childName: person.name,
    type: 'Vaccination',
    vaccineName: dose.label,
    date,
    time: '10:00',
    doctor: '',
    specialty: '',
    notes: `${dose.vaccine} (${dose.source}). From India's national immunization schedule. Check with your doctor before the visit.`
  });
  window.open(url, '_blank', 'noopener');
}

let wired = false;
/** One click listener for every vaccination panel on the page. */
export function initVaccinePanelListeners() {
  if (wired) return;
  wired = true;
  document.addEventListener('click', (event) => {
    const given = event.target.closest('[data-vax-given]');
    const cal = event.target.closest('[data-vax-calendar]');
    const button = given || cal;
    if (!button) return;
    const person = getChild(button.dataset.personId);
    const dose = doseFor(given ? button.dataset.vaxGiven : button.dataset.vaxCalendar);
    if (!person || !dose) return;
    if (given) markGiven(person, dose);
    else addToCalendar(person, dose);
  });
}

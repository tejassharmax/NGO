/**
 * googleCalendar.js
 * Google Calendar-grade interactive appointment management.
 * Features full-width Month View with event chips, Day View timeline grid,
 * view toggling, and interactive modal popup with Google Calendar sync.
 */

import { getAppointments, addAppointment } from '../core/storage.js';
import { getChildren, getGrowthRecords, getHealthRecords, getLastClinicDoctor } from '../core/storage.js';
import { isFamilySpace, term } from '../core/space.js';
import { toast } from '../ui/toast.js';
import { labResultsSectionHTML } from '../reports/labResultsForm.js';
import { bloodCountLoincHTML } from '../reports/bloodCountLoinc.js';
import { icon, initials, todayLocal } from '../core/utils.js';
import { comboboxHTML } from '../ui/combobox.js';
import { modal } from '../ui/modal.js';
import { isAdult } from '../people/family.js';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_LABELS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

const APPOINTMENT_TYPES = [
  ['Doctor visit', 'Doctor Visit'],
  ['Follow-up', 'Follow-up'],
  ['Dental checkup', 'Dental Checkup'],
  ['Deworming', 'Deworming'],
  ['Vaccination', 'Vaccination'],
  ['Monthly checkup', 'Monthly Checkup'],
  ['Oral checkup', 'Oral Checkup']
];
/** What a family is offered: grown-ups too, and tests as well as visits. */
const FAMILY_APPOINTMENT_TYPES = [
  'Doctor visit', 'Follow-up', 'Blood test', 'Scan / X-ray / MRI', 'Health checkup',
  'Dental checkup', 'Eye checkup', 'Vaccination', 'Physiotherapy'
].map(type => [type, type]);

/** The appointment type: a family can type its own, a children's home chooses from the list. */
function typeFieldHTML(type) {
  if (isFamilySpace()) {
    return comboboxHTML({ name: 'type', id: 'appointment-type', options: FAMILY_APPOINTMENT_TYPES, value: type, placeholder: 'Doctor visit, blood test…' });
  }
  return `<select class="select" name="type" id="appointment-type" required>
              ${type ? '' : '<option value="">Choose a type</option>'}
              ${APPOINTMENT_TYPES.map(([value, label]) => `<option value="${value}" ${value.toLowerCase() === (type || '').toLowerCase() ? 'selected' : ''}>${label}</option>`).join('')}
            </select>`;
}

const HOURLY_SLOTS = [
  { label: '08:00 AM', value: '08:00' },
  { label: '09:00 AM', value: '09:00' },
  { label: '10:00 AM', value: '10:00' },
  { label: '11:00 AM', value: '11:00' },
  { label: '12:00 PM', value: '12:00' },
  { label: '01:00 PM', value: '13:00' },
  { label: '02:00 PM', value: '14:00' },
  { label: '03:00 PM', value: '15:00' },
  { label: '04:00 PM', value: '16:00' },
  { label: '05:00 PM', value: '17:00' },
  { label: '06:00 PM', value: '18:00' },
  { label: '07:00 PM', value: '19:00' },
  { label: '08:00 PM', value: '20:00' }
];

export const DOCTOR_SPECIALTIES = [
  'General Pediatrics',
  'Pediatric Dentistry / Dental',
  'Ophthalmology / Eye Specialist',
  'ENT (Ear, Nose, Throat)',
  'Dermatology / Skin Care',
  'Pediatric Orthopedics',
  'Cardiology',
  'Neurology',
  'Nutrition & Dietetics',
  'Child Psychology / Mental Health',
  'General Physician',
  'Other Speciality'
];
const FAMILY_SPECIALTIES = [
  'General Physician', 'Paediatrics (children)', 'Dentistry', 'Ophthalmology / Eye Specialist', 'ENT (Ear, Nose, Throat)',
  'Dermatology / Skin Care', 'Orthopaedics (bones and joints)', 'Cardiology', 'Endocrinology (diabetes, thyroid)',
  'Gastroenterology (stomach, liver)', 'Gynaecology', 'Neurology', 'Nutrition & Dietetics', 'Mental Health', 'Other Speciality'
];

/** The specialities to choose from, with the one already saved whatever list it came from. */
function specialtyOptionsHTML(saved = '') {
  const list = isFamilySpace() ? FAMILY_SPECIALTIES : DOCTOR_SPECIALTIES;
  const chosen = list.find(s => s.toLowerCase() === saved.toLowerCase()) || saved;
  return [...new Set([...list, chosen])].filter(Boolean)
    .map(s => `<option value="${escapeHTML(s)}" ${s === chosen ? 'selected' : ''}>${escapeHTML(s)}</option>`).join('');
}

/**
 * Build Google Calendar TEMPLATE URL for instant synchronization
 */
export function buildGoogleCalendarUrl(appointment, isGroupPlan = false, allChildrenList = []) {
  const base = 'https://calendar.google.com/calendar/render?action=TEMPLATE';

  let titleStr = '';
  let detailsStr = '';

  if (isGroupPlan || appointment.isGroupPlan || appointment.childId === 'ALL' || appointment.childName === 'All Children') {
    const list = allChildrenList && allChildrenList.length > 0 ? allChildrenList : getChildren();
    const groupCount = list.length;
    const titlePrefix = appointment.doctor ? `${appointment.doctor.trim()} — ` : '';
    titleStr = `${titlePrefix}${term('everyone')} (${groupCount}) — ${appointment.type}`;

    const childrenNames = list.map((c, i) => `  ${i + 1}. ${c.name} (ID: ${c.id || 'N/A'})`).join('\n');
    detailsStr =
      `GROUP APPOINTMENT: ${term('everyone')} — ${appointment.type}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Target: All Registered Children (${groupCount} Students)\n` +
      `Doctor / Title: ${appointment.doctor || 'Routine Healthcare Session'}${appointment.specialty ? ` (${appointment.specialty})` : ''}\n` +
      `Date: ${appointment.date}\n` +
      `⏰ Time: ${formatSingleDisplayTime(appointment.time || '10:00')}\n\n` +
      `Children Included in this Plan (${groupCount}):\n${childrenNames}\n\n` +
      `Notes: ${appointment.notes || 'No additional notes'}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      term('calendarFooter');
  } else {
    titleStr = `${appointment.childName} — ${appointment.type}${appointment.vaccineName ? ` (${appointment.vaccineName})` : ''}`;
    detailsStr =
      `Doctor: ${appointment.doctor || 'N/A'}${appointment.specialty ? ` (${appointment.specialty})` : ''}\n` +
      `${term('person')}: ${appointment.childName}\n` +
      `Type: ${appointment.type}\n` +
      (appointment.vaccineName ? `Vaccination: ${appointment.vaccineName}\n` : '') +
      `Notes: ${appointment.notes || 'No notes'}\n\n` +
      term('calendarFooter');
  }

  // A family's entry holds what was filled in, and nothing that says "N/A".
  if (isFamilySpace()) {
    const group = appointment.childId === 'ALL';
    detailsStr = [
      ['For', group ? allChildrenList.map(c => c.name).join(', ') : appointment.childName],
      ['Title', appointment.doctor],
      ['Clinic', appointment.clinicName],
      ['Doctor', [appointment.doctorName, appointment.specialty].filter(Boolean).join(', ')],
      ['Vaccine', appointment.vaccineName],
      ['Notes', appointment.notes]
    ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join('\n') + `\n\n${term('calendarFooter')}`;
  }
  const place = isFamilySpace() && appointment.clinicName ? `&location=${encodeURIComponent(appointment.clinicName)}` : '';

  const title = encodeURIComponent(titleStr);
  const details = encodeURIComponent(detailsStr);

  const dateStr = (appointment.date || todayLocal()).replace(/-/g, '');
  let startTime = '100000';
  let endTime = '110000';

  if (appointment.time) {
    const parsed = parseTime(appointment.time);
    if (parsed) {
      startTime = parsed.start;
      endTime = parsed.end;
    }
  }

  const dates = `${dateStr}T${startTime}/${dateStr}T${endTime}`;
  return `${base}&text=${title}&dates=${dates}&details=${details}${place}&sf=true&output=xml`;
}

export function parseHoursAndMinutes(timeStr) {
  if (!timeStr) return { hours: 10, minutes: 0 };
  const str = String(timeStr).trim();

  // Try 12-hour format e.g. "11:30 AM", "11:30AM", "11:30 PM", "9:00 AM"
  const match12 = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (match12) {
    let hours = parseInt(match12[1], 10);
    const minutes = parseInt(match12[2], 10);
    const ampm = match12[3] ? match12[3].toUpperCase() : null;
    if (ampm === 'PM' && hours !== 12) hours += 12;
    if (ampm === 'AM' && hours === 12) hours = 0;
    return { hours: isNaN(hours) ? 10 : hours, minutes: isNaN(minutes) ? 0 : minutes };
  }

  const parts = str.split(':');
  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  return {
    hours: isNaN(hours) ? 10 : hours,
    minutes: isNaN(minutes) ? 0 : minutes
  };
}

export function formatSingleDisplayTime(timeStr) {
  const { hours, minutes } = parseHoursAndMinutes(timeStr);
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  const minStr = String(minutes).padStart(2, '0');
  return `${h12}:${minStr} ${ampm}`;
}

export function formatDisplayTimeRange(timeStr) {
  const { hours, minutes } = parseHoursAndMinutes(timeStr);
  const ampm = hours >= 12 ? 'pm' : 'am';
  const h12 = hours % 12 || 12;
  const minStr = String(minutes).padStart(2, '0');
  const startFormatted = `${h12}:${minStr}`;

  const endHours = (hours + 1) % 24;
  const endAmpm = endHours >= 12 ? 'pm' : 'am';
  const endH12 = endHours % 12 || 12;
  const endFormatted = `${endH12}:${minStr}${endAmpm}`;

  return `${startFormatted} – ${endFormatted}`;
}

function parseTime(timeStr) {
  if (!timeStr) return null;
  const { hours, minutes } = parseHoursAndMinutes(timeStr);
  const sh = String(hours).padStart(2, '0');
  const sm = String(minutes).padStart(2, '0');
  const eh = String((hours + 1) % 24).padStart(2, '0');
  return { start: `${sh}${sm}00`, end: `${eh}${sm}00` };
}

/** After a booking: Google Calendar only has the appointment once the person presses Save there. */
export function toastBooked(title, text, toCalendar = true) {
  if (isFamilySpace()) toast('Appointment saved', toCalendar ? 'For a reminder in Google Calendar too, press Save in the tab that just opened.' : text);
  else toast(title, `${text} Google Calendar synced.`);
}

export function bookAppointment(data) {
  const appt = addAppointment({
    childId: data.childId,
    childName: data.childName,
    type: data.type,
    specialty: data.specialty || '',
    vaccineName: data.vaccineName || '',
    date: data.date,
    time: data.time || '10:00',
    doctor: data.doctor || '',
    clinicName: data.clinicName || '',
    doctorName: data.doctorName || '',
    notes: data.notes || '',
    ...(data.checkupKind ? { checkupKind: data.checkupKind } : {}),
    status: 'Upcoming'
  });

  if (!data.isBulk) {
    if (data.toCalendar) window.open(buildGoogleCalendarUrl(appt), '_blank');
    toastBooked('Appointment Scheduled', isFamilySpace() ? `${data.childName}: ${data.type}, ${longWhen(appt.date, appt.time)}.` : `${data.childName} — ${data.type} on ${data.date}.`, data.toCalendar);
  }
  return appt;
}

function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate();
}

function firstDayOfWeek(year, month) {
  const d = new Date(year, month, 1).getDay();
  return d === 0 ? 6 : d - 1; // Convert to Monday start
}

export function typeColor(type) {
  if (!type) return 'blue';
  const t = type.toLowerCase();
  if (t.includes('doctor') || t.includes('general') || t.includes('monthly')) return 'blue';
  if (t.includes('follow') || t.includes('vaccin')) return 'green';
  if (t.includes('dental') || t.includes('oral') || t.includes('eye')) return 'amber';
  if (t.includes('deworm') || (isFamilySpace() && /test|scan/.test(t))) return 'violet';
  return 'blue';
}

function escapeHTML(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

/* ═══════════════════════════════════════════════════════
   FULL-WIDTH GOOGLE CALENDAR MONTH GRID WITH EVENT CHIPS
   ═══════════════════════════════════════════════════════ */

export function renderCalendarGrid(year, month, selectedDay = null) {
  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;
  const todayDate = today.getDate();
  const totalDays = daysInMonth(year, month);
  const startDay = firstDayOfWeek(year, month);

  // Previous month trailing days
  const prevMonthTotalDays = daysInMonth(year, month - 1);

  const appointments = getAppointments();
  const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`;
  const apptsByDay = {};
  appointments.forEach(a => {
    if (a.date && a.date.startsWith(monthStr)) {
      const day = parseInt(a.date.split('-')[2]);
      if (!apptsByDay[day]) apptsByDay[day] = [];
      apptsByDay[day].push(a);
    }
  });

  // Header row for weekdays
  let headerHTML = DAY_LABELS.map(d => `<div class="gcal-header-cell">${d}</div>`).join('');

  let cellsHTML = '';

  // Render trailing days from previous month
  for (let i = startDay - 1; i >= 0; i--) {
    const prevDayNum = prevMonthTotalDays - i;
    cellsHTML += `
      <div class="gcal-day-cell gcal-day-cell--outside">
        <div class="gcal-day-top">
          <span class="gcal-day-num">${prevDayNum}</span>
        </div>
      </div>`;
  }

  // Render current month days
  for (let day = 1; day <= totalDays; day++) {
    const isToday = isCurrentMonth && day === todayDate;
    const isSelected = selectedDay === day;
    const dayAppts = apptsByDay[day] || [];

    // Build event chips inside the calendar day cell
    let chipsHTML = '';
    if (dayAppts.length > 0) {
      const visible = dayAppts.slice(0, 2);
      chipsHTML = visible.map(a => `
        <div class="gcal-event-chip gcal-event-chip--${typeColor(a.type)}" data-event-id="${escapeHTML(a.id)}" title="${escapeHTML(a.childName)} - ${escapeHTML(a.type)}">
          <span class="gcal-chip-time">${a.time || '10:00'}</span>
          <span class="gcal-chip-title">${escapeHTML(a.childName)}</span>
        </div>
      `).join('');

      if (dayAppts.length > 2) {
        chipsHTML += `<div class="gcal-more-chip">+${dayAppts.length - 2} more</div>`;
      }
    }

    cellsHTML += `
      <div class="gcal-day-cell ${isToday ? 'gcal-day-cell--today' : ''} ${isSelected ? 'gcal-day-cell--selected' : ''}"
        data-calendar-day="${day}" role="button" tabindex="0" title="Click to open Day schedule for ${day} ${MONTH_NAMES[month]}">
        <div class="gcal-day-top">
          <span class="gcal-day-num ${isToday ? 'gcal-day-num--today' : ''}">${day}</span>
        </div>
        <div class="gcal-day-chips">
          ${chipsHTML}
        </div>
      </div>`;
  }

  // Render leading days for next month to complete grid row (total 35 or 42 cells)
  const renderedCount = startDay + totalDays;
  const totalGridCells = renderedCount > 35 ? 42 : 35;
  const nextMonthDays = totalGridCells - renderedCount;

  for (let day = 1; day <= nextMonthDays; day++) {
    cellsHTML += `
      <div class="gcal-day-cell gcal-day-cell--outside">
        <div class="gcal-day-top">
          <span class="gcal-day-num">${day}</span>
        </div>
      </div>`;
  }

  return `
    <div class="gcal-month-wrap">
      <div class="gcal-month-grid">
        ${headerHTML}
        ${cellsHTML}
      </div>
      <div class="gcal-legend-bar">
        <span class="gcal-legend-tag"><span class="gcal-dot gcal-dot--blue"></span> ${isFamilySpace() ? 'Doctor visit / Checkup' : 'Doctor Visit / Monthly'}</span>
        <span class="gcal-legend-tag"><span class="gcal-dot gcal-dot--green"></span> Follow-up / Vaccine</span>
        <span class="gcal-legend-tag"><span class="gcal-dot gcal-dot--amber"></span> ${isFamilySpace() ? 'Dental / Eye' : 'Dental / Oral'}</span>
        <span class="gcal-legend-tag"><span class="gcal-dot gcal-dot--violet"></span> ${isFamilySpace() ? 'Tests and scans' : 'Deworming'}</span>
      </div>
    </div>`;
}

export function computeAppointmentStatus(appt) {
  if (!appt) return 'Upcoming';
  if (appt.status && appt.status !== 'Upcoming' && appt.status !== 'Pending') {
    return appt.status;
  }
  const todayStr = todayLocal();
  if (appt.date < todayStr) {
    return 'Completed';
  }
  if (appt.date === todayStr) {
    const { hours } = parseHoursAndMinutes(appt.time || '10:00');
    const currentHour = new Date().getHours();
    if (hours < currentHour) {
      return 'Completed';
    }
  }
  return 'Upcoming';
}

/* ═══════════════════════════════════════════════════════
   DAY VIEW HOURLY GRID (Google Calendar Style)
   ═══════════════════════════════════════════════════════ */

export function renderDayView(year, month, day) {
  const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const appointments = getAppointments().filter(a => a.date === dateStr);

  const slotRows = HOURLY_SLOTS.map(slot => {
    const slotHour = parseInt(slot.value.split(':')[0], 10);
    const matchingAppts = appointments.filter(a => {
      if (!a.time) return slot.value === '10:00';
      const { hours } = parseHoursAndMinutes(a.time);
      return hours === slotHour;
    });

    let slotContent = '';
    if (matchingAppts.length > 0) {
      slotContent = matchingAppts.map(a => {
        const currentStatus = computeAppointmentStatus(a);
        return `
          <div class="gcal-event-card gcal-event-card--${typeColor(a.type)}" data-event-id="${escapeHTML(a.id)}">
            <div class="gcal-event-card-main">
              <div class="gcal-event-title-row">
                <span class="gcal-event-name">${escapeHTML(a.childName)}</span>
                <span class="gcal-event-dot">·</span>
                <span class="gcal-event-detail-text">${escapeHTML(a.type)}${a.doctor ? ` (${escapeHTML(a.doctor)})` : ''}</span>
              </div>
              <div class="gcal-event-time-row">${formatSingleDisplayTime(a.time || slot.label)}</div>
            </div>
            <span class="gcal-status-pill gcal-status-pill--${currentStatus === 'Completed' ? 'done' : 'upcoming'}">${currentStatus}</span>
          </div>`;
      }).join('');
    } else {
      slotContent = `<div class="gcal-slot-hint">+ Add appointment at ${slot.label}</div>`;
    }

    return `
      <div class="gcal-timeline-row" data-open-booking-modal data-slot-date="${dateStr}" data-slot-time="${slot.value}">
        <div class="gcal-time-col">${slot.label}</div>
        <div class="gcal-slot-col">${slotContent}</div>
      </div>`;
  }).join('');

  return `
    <div class="gcal-day-view">
      <div class="gcal-timeline-grid">
        ${slotRows}
      </div>
    </div>`;
}

/* ═══════════════════════════════════════════════════════
   APPOINTMENT DIALOGS: book, details, edit, checkup
   ═══════════════════════════════════════════════════════ */

/** More people than this are chosen from a list instead of tapped. */
const MAX_PICKS = 8;

/** "Wednesday, 23 December 2026, 10:00 AM" */
function longWhen(date, time) {
  const day = new Date(`${date}T00:00:00`);
  if (isNaN(day)) return date || '';
  return `${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\w+) /, '$1, ')}${time ? `, ${formatSingleDisplayTime(time)}` : ''}`;
}

/** The line under the date and time of the form: the day in words, and what happens when it has passed. */
export function whenHint(date, time) {
  if (!date) return '';
  return `${longWhen(date, time)}${computeAppointmentStatus({ date, time }) === 'Completed' ? '. This has passed, so it is saved as completed.' : ''}`;
}

/** Clinics or doctors named before, the latest first, offered while typing. */
function usedBefore(key) {
  const all = [...getAppointments(), ...getGrowthRecords()].sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0));
  return [...new Set(all.map(r => (r[key] || '').trim()).filter(Boolean))].slice(0, 8);
}

function whoFieldHTML(chosen, withEveryone) {
  const people = getChildren();
  const family = isFamilySpace();
  if (!family || people.length > MAX_PICKS) {
    return `<label class="field" data-missing="${term('selectPerson')}.">
        <span class="field__label">${family ? 'Who is it for?' : term('person')}</span>
        <select class="select" name="childId" required>
          <option value="">${term('selectPerson')}</option>
          ${withEveryone ? `<option value="ALL">${term('everyone')} (${people.length})</option>` : ''}
          ${people.map(p => `<option value="${escapeHTML(p.id)}" ${p.id === chosen ? 'selected' : ''}>${escapeHTML(p.name)}${family ? '' : ` (${escapeHTML(p.id)})`}</option>`).join('')}
        </select>
      </label>`;
  }
  if (people.length === 1) chosen = people[0].id;
  const pick = (id, name, mark) => `<label class="person-pick"><input type="radio" name="childId" value="${escapeHTML(id)}" required ${id === chosen ? 'checked' : ''}><span><i class="table-avatar" aria-hidden="true">${mark}</i>${escapeHTML(name)}</span></label>`;
  return `<fieldset class="person-picks" data-missing="Choose who it is for.">
      <legend class="field__label">Who is it for?</legend>
      <div class="person-picks__row">
        ${people.map(p => pick(p.id, p.name, escapeHTML(initials(p.name)))).join('')}
        ${withEveryone && people.length > 1 ? pick('ALL', term('everyone'), icon('users')) : ''}
      </div>
    </fieldset>`;
}

/** The form to book an appointment, or to change one that is saved (it then has an id). */
function appointmentFormHTML(appt) {
  const family = isFamilySpace();
  const editing = Boolean(appt.id);
  const value = key => escapeHTML(appt[key] || '');
  const named = (key, label, placeholder) => `<label class="field">
          <span class="field__label">${label}</span>
          <input class="input" type="text" name="${key}" value="${value(key)}" placeholder="${placeholder}" autocomplete="off" list="used-${key}">
          <datalist id="used-${key}">${usedBefore(key).map(v => `<option value="${escapeHTML(v)}"></option>`).join('')}</datalist>
        </label>`;
  const status = computeAppointmentStatus(appt);
  return `
    <form id="${editing ? 'cal-edit-appointment-form' : 'cal-booking-form'}" class="appt-form" novalidate>
      ${editing ? `<input type="hidden" name="id" value="${value('id')}">` : ''}
      ${whoFieldHTML(appt.childId, !editing)}
      <div class="field" data-missing="Say what it is for.">
        <label class="field__label" for="appointment-type">What is it for?</label>
        ${typeFieldHTML(appt.type || '')}
      </div>
      <label class="field" data-vaccine-field ${/^vaccination$/i.test(appt.type || '') ? '' : 'hidden'}>
        <span class="field__label">Which vaccine?</span>
        <input class="input" type="text" name="vaccineName" value="${value('vaccineName')}" placeholder="e.g. MMR, second dose" autocomplete="off">
      </label>
      <div class="appt-form__pair">
        <label class="field" data-missing="Choose a date."><span class="field__label">Date</span><input class="input" type="date" name="date" value="${value('date')}" required></label>
        <label class="field" data-missing="Enter the full time."><span class="field__label">Time</span><input class="input" type="time" name="time" value="${escapeHTML(toInputTime(appt.time))}"></label>
        <p class="field__hint" data-when-hint aria-live="polite">${escapeHTML(whenHint(appt.date, appt.time))}</p>
      </div>
      ${editing ? `<label class="field"><span class="field__label">Status</span><select class="select" name="status">${['Upcoming', 'Completed', 'Cancelled'].map(s => `<option ${s === status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>` : ''}
      <div class="appt-form__pair">
        ${named('clinicName', 'Clinic or hospital', 'Optional')}
        ${named('doctorName', 'Doctor', 'Optional')}
      </div>
      <details class="appt-form__more" ${!family || appt.doctor || appt.specialty || appt.notes ? 'open' : ''}>
        <summary>${icon('chevronDown')}Title, speciality and notes</summary>
        <label class="field"><span class="field__label">Title</span><input class="input" type="text" name="doctor" value="${value('doctor')}" placeholder="${family ? 'e.g. Sugar follow-up' : 'Doctor or title'}" autocomplete="off"></label>
        <label class="field"><span class="field__label">Doctor’s speciality</span><select class="select" name="specialty"><option value="">Not sure</option>${specialtyOptionsHTML(appt.specialty || '')}</select></label>
        <label class="field"><span class="field__label">Notes</span><textarea class="textarea" name="notes" rows="3" placeholder="${family ? 'e.g. Come fasting, bring the last report' : 'Description or notes'}">${value('notes')}</textarea></label>
      </details>
      ${editing || !family ? '' : `<label class="checkbox appt-form__calendar"><input type="checkbox" name="toCalendar" checked><span>Add to Google Calendar too<small>It opens in a new tab. Press Save there to get a reminder.</small></span></label>`}
    </form>`;
}

/** "11:30 AM" or "11:30" as a time field wants it. */
function toInputTime(time) {
  if (!time) return '';
  const { hours, minutes } = parseHoursAndMinutes(time);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

const appointmentById = id => getAppointments().find(a => String(a.id) === String(id));

export function openBookingDialog(date = todayLocal(), time) {
  // No time picked in the calendar: ten o'clock, tomorrow when that has passed today.
  if (!time && isFamilySpace() && date === todayLocal() && computeAppointmentStatus({ date, time: '10:00' }) === 'Completed') {
    date = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  }
  // A home mostly goes to the same clinic; a family is offered the ones it has used instead.
  const visit = isFamilySpace() ? {} : getLastClinicDoctor();
  modal({ title: 'Book appointment', body: appointmentFormHTML({ date, time: time || '10:00', ...visit }), confirmText: isFamilySpace() ? 'Book appointment' : 'Save', formId: 'cal-booking-form' });
}

export function openEditAppointmentDialog(id) {
  const appt = appointmentById(id);
  if (!appt) return;
  modal({ title: 'Edit appointment', body: appointmentFormHTML(appt), confirmText: 'Save changes', formId: 'cal-edit-appointment-form' });
}

const STATUS_BADGE = { Upcoming: 'badge--success', Completed: 'badge--neutral', Cancelled: 'badge--danger' };

export function openAppointmentDialog(id) {
  const appt = appointmentById(id);
  if (!appt) return;
  const family = isFamilySpace();
  const status = computeAppointmentStatus(appt);
  const key = escapeHTML(String(appt.id));
  const link = (text, attribute) => `<button class="link-button" type="button" ${attribute}="${key}">${text}</button>`;
  const recorded = Boolean(appt.childId) && getGrowthRecords(appt.childId).some(g => g.date === appt.date);
  const rows = [
    ['When', `${escapeHTML(longWhen(appt.date, appt.time || (family ? '' : '10:00')))}${link('Add to Google Calendar', 'data-sync-event-id')}`],
    ['Clinic', escapeHTML(appt.clinicName)],
    ['Doctor', escapeHTML([appt.doctorName || (family ? '' : appt.doctor), appt.specialty].filter(Boolean).join(', '))],
    ['Vaccine', escapeHTML(appt.vaccineName)],
    ['Notes', `<div class="appt-notes" data-appt-notes>
        <p data-notes-text>${escapeHTML(appt.notes)}</p>${link(appt.notes ? 'Edit note' : 'Add a note', 'data-toggle-notes-edit')}
        <div data-notes-edit hidden><textarea class="textarea" rows="3" aria-label="Notes">${escapeHTML(appt.notes)}</textarea><div class="appt-notes__actions"><button class="button button--sm" type="button" data-cancel-notes-edit>Cancel</button><button class="button button--primary button--sm" type="button" data-save-notes-inline="${key}">Save note</button></div></div>
      </div>`],
    // Values can be written down once the day has come.
    ['Checkup', recorded || appt.date <= todayLocal() ? `<span>${recorded ? 'Saved for this day' : 'Nothing saved for this day'}</span>${link(recorded ? 'See or change values' : 'Add checkup values', 'data-open-clinical-modal')}` : '']
  ];
  modal({
    title: appt.type || 'Appointment',
    body: `
      <div class="appt-person">
        <span class="table-avatar" aria-hidden="true">${escapeHTML(initials(appt.childName || '?'))}</span>
        <div><b>${escapeHTML(appt.childName)}</b>${family ? (appt.doctor ? `<span>${escapeHTML(appt.doctor)}</span>` : '') : `<span>${escapeHTML(appt.childId || '')}</span>`}</div>
        <span class="badge ${STATUS_BADGE[status] || 'badge--neutral'}">${escapeHTML(status)}</span>
      </div>
      <dl class="appt-facts">${rows.filter(([, html]) => html).map(([label, html]) => `<div><dt>${label}</dt><dd>${html}</dd></div>`).join('')}</dl>`,
    closeText: 'Close',
    confirmText: 'Edit',
    onConfirm: () => { openEditAppointmentDialog(id); return false; },
    aside: `<button class="button button--ghost button--delete" type="button" data-delete-event-id="${key}">${icon('trash')}Delete</button>`
  });
}

/**
 * Render Clinical Vitals & Blood Test Report Data Entry Modal
 * Exactly matches the NGO Google Sheet Child Tab format:
 * - Row 3: DATE, TEMP(F), B/P, WEIGHT, P/R, SPO2, COMPLAINT, PRESCRIPTION, EYE CHECK UP
 * - Row 19: DATE, HAEMOGLOBIN, WBC, PLATELETS, RBC, PCV, NEUTROPHIL, LYMPHOCYTES, EOSINOPHILS, MONOCYTES, BASOPHILS, RBC MORPHOLOGY, WBC MORPHOLOGY, PLATELETS ADEQUACY
 */
export function renderClinicalSectionsMarkup({ existingGrowth = {}, existingBlood = {}, targetDate = '', prefix = '', person = {}, visit = getLastClinicDoctor() } = {}) {
  const dateVal = targetDate || todayLocal();
  // A new checkup starts with the clinic and doctor of its appointment, or of last time; an existing one shows its own.
  const { clinicName: clinicVal = '', doctorName: doctorVal = '' } = existingGrowth.id ? existingGrowth : visit;
  const family = isFamilySpace();
  return `
    <!-- SECTION 1: ROUTINE CLINICAL CHECKUP -->
    <div class="clinical-section-card clinical-section-card--checkup">
      <div class="clinical-section-header">
        <div class="clinical-section-title">
          <span>Checkup</span>
        </div>
      </div>

      <div class="clinical-grid-3">
        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-date">Date${family ? ' *' : ''}</label>
          <input class="clinical-input" id="${prefix}checkup-date" type="date" name="checkup_date" value="${existingGrowth.date || dateVal}" required />
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-temp">Temperature</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}checkup-temp" type="text" name="temperature" placeholder="98.6" value="${escapeHTML(existingGrowth.temperature || existingGrowth.temp || '')}" />
            <span class="clinical-input-unit">°F</span>
          </div>
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-bp">Blood pressure</label>
          <input class="clinical-input" id="${prefix}checkup-bp" type="text" name="bp" placeholder="110/70" value="${escapeHTML(existingGrowth.bp || existingGrowth.bloodPressure || '')}" />
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-weight">Weight</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}checkup-weight" type="number" step="0.1" name="weight" placeholder="32.5" value="${escapeHTML(existingGrowth.weight || '')}" />
            <span class="clinical-input-unit">kg</span>
          </div>
        </div>

        ${family && !isAdult(person) ? `<div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-height">Height</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}checkup-height" type="number" step="0.1" min="0" name="height" placeholder="140" value="${escapeHTML(existingGrowth.height || '')}" />
            <span class="clinical-input-unit">cm</span>
          </div>
        </div>` : ''}

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-pulse">Pulse</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}checkup-pulse" type="number" name="pulse" placeholder="78" value="${escapeHTML(existingGrowth.pulse || existingGrowth.pulseRate || '')}" />
            <span class="clinical-input-unit">bpm</span>
          </div>
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}checkup-spo2">SpO₂</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}checkup-spo2" type="number" name="spo2" placeholder="99" value="${escapeHTML(existingGrowth.spo2 || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
        </div>

        <div class="clinical-grid-full" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px 14px;">
          <div class="clinical-field-group">
            <label class="clinical-field-label" for="${prefix}checkup-clinic">Clinic name</label>
            <input class="clinical-input" id="${prefix}checkup-clinic" type="text" name="clinicName" placeholder="Clinic or hospital visited" value="${escapeHTML(clinicVal)}" autocomplete="off" />
          </div>
          <div class="clinical-field-group">
            <label class="clinical-field-label" for="${prefix}checkup-doctor">Doctor name</label>
            <input class="clinical-input" id="${prefix}checkup-doctor" type="text" name="doctorName" placeholder="${term('doctorPlaceholder')}" value="${escapeHTML(doctorVal)}" autocomplete="off" />
          </div>
        </div>

        <div class="clinical-field-group clinical-grid-full">
          <label class="clinical-field-label" for="${prefix}checkup-eye">Eye check up</label>
          <input class="clinical-input" id="${prefix}checkup-eye" type="text" name="eyeCheckup" placeholder="e.g. Normal 6/6, Clear vision" value="${escapeHTML(existingGrowth.eyeCheckup || existingGrowth.eyeRemarks || '')}" />
        </div>

        <div class="clinical-field-group clinical-grid-full">
          <label class="clinical-field-label" for="${prefix}checkup-complaint">Complaint</label>
          <textarea class="clinical-textarea" id="${prefix}checkup-complaint" name="complaint" rows="2" placeholder="Presenting complaint or symptoms...">${escapeHTML(existingGrowth.complaint || existingGrowth.symptoms || '')}</textarea>
        </div>

        <div class="clinical-field-group clinical-grid-full">
          <label class="clinical-field-label" for="${prefix}checkup-prescription">Prescription</label>
          <textarea class="clinical-textarea" id="${prefix}checkup-prescription" name="prescription" rows="2" placeholder="Prescription, medicines advised, treatment given...">${escapeHTML(existingGrowth.prescription || existingGrowth.medication || '')}</textarea>
        </div>
      </div>
    </div>

    <!-- SECTION 2: BLOOD TEST REPORT -->
    <div class="clinical-section-card clinical-section-card--blood">
      <div class="clinical-section-header">
        <div class="clinical-section-title">
          <span>Blood test</span>
        </div>
      </div>

      <div class="clinical-grid-4">
        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-date">Date${family ? ' *' : ''}</label>
          <input class="clinical-input" id="${prefix}blood-date" type="date" name="blood_date" value="${existingBlood.date || dateVal}" ${family ? 'required' : ''} />
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-hb">Haemoglobin</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-hb" type="text" name="hemoglobin" placeholder="13.2" value="${escapeHTML(existingBlood.hemoglobin || existingBlood.hb || '')}" />
            <span class="clinical-input-unit">g/dL</span>
          </div>
          ${bloodCountLoincHTML('hemoglobin')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-wbc">WBC</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-wbc" type="text" name="wbc" placeholder="7500" value="${escapeHTML(existingBlood.wbc || '')}" />
            <span class="clinical-input-unit">/cumm</span>
          </div>
          ${bloodCountLoincHTML('wbc')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-platelets">Platelets</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-platelets" type="text" name="platelets" placeholder="2.5" value="${escapeHTML(existingBlood.platelets || '')}" />
            <span class="clinical-input-unit">Lakhs</span>
          </div>
          ${bloodCountLoincHTML('platelets')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-rbc">RBC</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-rbc" type="text" name="rbc" placeholder="4.5" value="${escapeHTML(existingBlood.rbc || '')}" />
            <span class="clinical-input-unit">M/µL</span>
          </div>
          ${bloodCountLoincHTML('rbc')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-pcv">PCV</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-pcv" type="text" name="pcv" placeholder="38" value="${escapeHTML(existingBlood.pcv || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
          ${bloodCountLoincHTML('pcv')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-neutrophil">Neutrophil</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-neutrophil" type="text" name="neutrophil" placeholder="62" value="${escapeHTML(existingBlood.neutrophil || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
          ${bloodCountLoincHTML('neutrophil')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-lymphocytes">Lymphocytes</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-lymphocytes" type="text" name="lymphocytes" placeholder="30" value="${escapeHTML(existingBlood.lymphocytes || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
          ${bloodCountLoincHTML('lymphocytes')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-eosinophils">Eosinophils</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-eosinophils" type="text" name="eosinophils" placeholder="4" value="${escapeHTML(existingBlood.eosinophils || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
          ${bloodCountLoincHTML('eosinophils')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-monocytes">Monocytes</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-monocytes" type="text" name="monocytes" placeholder="3" value="${escapeHTML(existingBlood.monocytes || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
          ${bloodCountLoincHTML('monocytes')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-basophils">Basophils</label>
          <div class="clinical-input-unit-wrapper">
            <input class="clinical-input" id="${prefix}blood-basophils" type="text" name="basophils" placeholder="1" value="${escapeHTML(existingBlood.basophils || '')}" />
            <span class="clinical-input-unit">%</span>
          </div>
          ${bloodCountLoincHTML('basophils')}
        </div>

        <div class="clinical-field-group">
          <label class="clinical-field-label" for="${prefix}blood-platelets-adequacy">Platelets adequacy</label>
          <input class="clinical-input" id="${prefix}blood-platelets-adequacy" type="text" name="plateletsAdequacy" placeholder="Adequate on smear" value="${escapeHTML(existingBlood.plateletsAdequacy || '')}" />
        </div>

        <div class="clinical-field-group" style="grid-column: span 2;">
          <label class="clinical-field-label" for="${prefix}blood-rbc-morph">RBC morphology</label>
          <input class="clinical-input" id="${prefix}blood-rbc-morph" type="text" name="rbcMorphology" placeholder="e.g. Normocytic Normochromic" value="${escapeHTML(existingBlood.rbcMorphology || '')}" />
        </div>

        <div class="clinical-field-group" style="grid-column: span 2;">
          <label class="clinical-field-label" for="${prefix}blood-wbc-morph">WBC morphology</label>
          <input class="clinical-input" id="${prefix}blood-wbc-morph" type="text" name="wbcMorphology" placeholder="e.g. Normal in number and morphology" value="${escapeHTML(existingBlood.wbcMorphology || '')}" />
        </div>
      </div>
    </div>

    ${labResultsSectionHTML({ prefix, rows: Array.isArray(existingBlood.labResults) ? existingBlood.labResults : [], person })}
  `;
}

/** Sex, date of birth and relation of a person: which printed reference range applies, and whether height is asked. */
function personFor(childId) {
  const person = childId ? getChildren().find(c => c.id === childId) : null;
  return { sex: person?.gender || '', dob: person?.dob || '', relation: person?.relation || '' };
}

/** Checkup and blood test values: for an appointment, or for a person when there is none. */
export function openCheckupDialog(eventId, childId, childName) {
  const appt = eventId ? appointmentById(eventId) : null;
  if (appt) childId = appt.childId;
  if (!childId && !appt) return;
  const name = appt?.childName || getChildren().find(c => c.id === childId)?.name || childName || 'Child';
  const targetDate = appt?.date || todayLocal();
  // What is already saved for this person on this day is changed, not added again.
  const onDay = list => (childId && list(childId).find(r => r.date === targetDate)) || {};
  const existingGrowth = onDay(getGrowthRecords);
  const existingBlood = onDay(getHealthRecords);
  const about = appt ? `${appt.type || 'Appointment'} on ${longWhen(appt.date)}` : longWhen(targetDate);
  modal({
    title: 'Checkup and blood test',
    body: `
      <form id="clinical-data-form">
        <input type="hidden" name="appointmentId" value="${escapeHTML(String(appt?.id || ''))}">
        <input type="hidden" name="childId" value="${escapeHTML(childId || '')}">
        <input type="hidden" name="childName" value="${escapeHTML(name)}">
        <input type="hidden" name="existingGrowthId" value="${escapeHTML(String(existingGrowth.id || ''))}">
        <input type="hidden" name="existingBloodId" value="${escapeHTML(String(existingBlood.id || ''))}">
        <p class="appt-lead"><b>${escapeHTML(name)}</b>, ${escapeHTML(about)}. Fill in only what you have.</p>
        ${renderClinicalSectionsMarkup({ existingGrowth, existingBlood, targetDate, prefix: 'modal-', person: personFor(childId), ...(appt?.clinicName || appt?.doctorName ? { visit: appt } : {}) })}
      </form>`,
    confirmText: 'Save',
    formId: 'clinical-data-form',
    wide: true
  });
}

/* ═══════════════════════════════════════════════════════
   FULL CALENDAR CONTAINER & VIEW CONTROLLER
   ═══════════════════════════════════════════════════════ */

export function calendarCard(viewMode = 'month', initialYear, initialMonth, initialDay) {
  const now = new Date();
  const year = initialYear !== undefined ? initialYear : now.getFullYear();
  const month = initialMonth !== undefined ? initialMonth : now.getMonth();
  const day = initialDay !== undefined ? initialDay : now.getDate();

  const isMonthView = viewMode === 'month';
  const monthName = MONTH_NAMES[month];
  const dateObj = new Date(year, month, day);
  const dayName = DAY_NAMES[dateObj.getDay()];

  const titleText = isMonthView ? `${monthName} ${year}` : `${dayName}, ${day} ${monthName} ${year}`;
  const dateVal = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return `
    <section class="card cal-card" data-calendar-root data-cal-view-mode="${viewMode}" data-cal-year="${year}" data-cal-month="${month}" data-cal-day="${day}">
      <header class="card__header gcal-header">
        <div class="gcal-header-left">
          <div class="gcal-brand-icon">
            ${icon('calendar')}
          </div>
          <h2 class="gcal-title" data-calendar-title>${titleText}</h2>
        </div>

        <div class="gcal-header-right">
          <button class="gcal-btn gcal-btn--create" type="button" data-open-booking-modal data-slot-date="${dateVal}">
            ${icon('plus')}
            Book appointment
          </button>

          <button class="gcal-btn gcal-btn--secondary" type="button" data-calendar-today>Today</button>
          
          <div class="gcal-nav-group">
            <button class="gcal-nav-btn" type="button" data-calendar-prev title="Previous">&lsaquo;</button>
            <button class="gcal-nav-btn" type="button" data-calendar-next title="Next">&rsaquo;</button>
          </div>

          <div class="gcal-toggle-group">
            <button class="gcal-toggle-btn ${isMonthView ? 'active' : ''}" type="button" data-cal-view="month">Month</button>
            <button class="gcal-toggle-btn ${!isMonthView ? 'active' : ''}" type="button" data-cal-view="day">Day</button>
          </div>
        </div>
      </header>

      <div class="card__body gcal-body">
        <div class="gcal-container" data-calendar-container>
          ${isMonthView ? renderCalendarGrid(year, month, day) : renderDayView(year, month, day)}
        </div>
      </div>
    </section>`;
}

export function updateCalendarView(root, viewMode, year, month, day) {
  if (!root) return;

  const mode = viewMode || 'month';
  const isMonthView = mode === 'month';
  const monthName = MONTH_NAMES[month];
  const dateObj = new Date(year, month, day);
  const dayName = DAY_NAMES[dateObj.getDay()];

  root.setAttribute('data-cal-view-mode', mode);
  root.setAttribute('data-cal-year', String(year));
  root.setAttribute('data-cal-month', String(month));
  root.setAttribute('data-cal-day', String(day));

  const titleEl = root.querySelector('[data-calendar-title]');
  if (titleEl) {
    titleEl.textContent = isMonthView ? `${monthName} ${year}` : `${dayName}, ${day} ${monthName} ${year}`;
  }

  root.querySelectorAll('[data-cal-view]').forEach(btn => {
    if (btn.getAttribute('data-cal-view') === mode) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  const container = root.querySelector('[data-calendar-container]');
  if (container) {
    container.innerHTML = isMonthView ? renderCalendarGrid(year, month, day) : renderDayView(year, month, day);
  }
}

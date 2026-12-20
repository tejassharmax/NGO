/**
 * Yearly checkup plan on the Appointments page (US-INST-105), children's homes only.
 *
 * The admin picks which checkups the home does and how often. "Propose this year's
 * appointments" works out dates from each child's past visits (js/health/checkupPlan.js) and
 * shows them in a list; nothing is created until the admin confirms. Confirmed
 * appointments are saved with bookAppointment, the same save the calendar form uses, and
 * each can then be added to Google Calendar with buildGoogleCalendarUrl (a pre-filled
 * Google Calendar page; no new Google permission is asked for).
 * The plan is stored with the space's settings (storage.js, synced with the records).
 * "This year" shows done, upcoming and overdue checkups per child and in total, and prints
 * through the same print sheet as the profile printouts (css/print.css).
 */
import { escapeHTML, formatDate } from '../core/utils.js';
import { getChildren, getAppointments, getHealthRecords, getCheckupPlan, saveCheckupPlan } from '../core/storage.js';
import { bookAppointment, buildGoogleCalendarUrl } from '../google/googleCalendar.js';
import { isFamilySpace } from '../core/space.js';
import { isAdmin } from '../ui/reveal.js';
import { getSession } from '../core/session.js';
import { toast } from '../ui/toast.js';
import { modal } from '../ui/modal.js';
import { CHECKUP_KINDS, CHECKUP_INTERVALS, kindById, localToday, normalizePlan, proposeYear, yearReport } from './checkupPlan.js';

const currentPlan = () => normalizePlan(getCheckupPlan());

function reportInputs() {
  return {
    year: Number(localToday().slice(0, 4)),
    plan: currentPlan(),
    children: getChildren(),
    appointments: getAppointments(),
    healthRecords: getHealthRecords(),
    today: localToday()
  };
}

function planFormHTML(plan, canEdit) {
  const rows = CHECKUP_KINDS.map(k => {
    const s = plan.kinds[k.id];
    const options = CHECKUP_INTERVALS.map(i => `<option value="${i.months}" ${i.months === s.months ? 'selected' : ''}>${i.label}</option>`).join('');
    return `<div class="checkup-plan__row">
      <label class="checkup-plan__on"><input type="checkbox" data-checkup-on="${k.id}" ${s.on ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> <span>${escapeHTML(k.label)}</span></label>
      <select class="select" data-checkup-months="${k.id}" aria-label="How often: ${escapeHTML(k.label)}" ${canEdit ? '' : 'disabled'}>${options}</select>
    </div>`;
  }).join('');
  const actions = canEdit
    ? `<div class="checkup-plan__actions"><button class="button" type="button" data-checkup-save>Save plan</button><button class="button button--primary" type="button" data-checkup-propose>Propose this year's appointments</button></div>
       <p class="checkup-plan__hint">${plan.saved ? '' : 'Nothing is saved yet. '}Proposed dates come from each child's last checkups. Nothing is booked until you confirm.</p>`
    : '<p class="checkup-plan__hint">Only an admin can change the plan.</p>';
  return `<div class="checkup-plan">${rows}</div>${actions}`;
}

function cellText(c) {
  const parts = [];
  if (c.done) parts.push(`${c.done} done`);
  if (c.overdue) parts.push(`${c.overdue} overdue`);
  if (c.upcoming) parts.push(`${c.upcoming} booked`);
  if (c.toBook) parts.push(`${c.toBook} to book`);
  return parts.join(', ') || '-';
}

function attention(row, plan) {
  return CHECKUP_KINDS.filter(k => plan.kinds[k.id].on && row.cells[k.id] && row.cells[k.id].overdue)
    .map(k => k.label).join(', ');
}

function reportTableHTML(report, plan) {
  if (!report.rows.length) return '<p class="checkup-plan__hint">Add children to see their checkups.</p>';
  const body = report.rows.map(r => `<tr>
    <th scope="row">${escapeHTML(r.childName)}</th>
    <td>${r.done}</td><td>${r.upcoming}</td><td>${r.overdue ? `<span class="badge badge--danger">${r.overdue}</span>` : '0'}</td><td>${r.toBook}</td>
    <td>${escapeHTML(attention(r, plan)) || '-'}</td>
  </tr>`).join('');
  const t = report.totals;
  return `<div class="data-table-wrap"><table class="data-table checkup-report">
    <thead><tr><th scope="col">Child</th><th scope="col">Done</th><th scope="col">Upcoming</th><th scope="col">Overdue</th><th scope="col">To book</th><th scope="col">Overdue checkups</th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr><th scope="row">All children</th><td>${t.done}</td><td>${t.upcoming}</td><td>${t.overdue}</td><td>${t.toBook}</td><td></td></tr></tfoot>
  </table></div>
  <p class="checkup-plan__hint">Done: checkups that took place this year. Upcoming: booked for later. Overdue: a planned checkup that nobody has done and whose time has passed. To book: planned for later this year, not booked yet.</p>`;
}

/** The whole card. Not shown in a family space. */
export function checkupPlanCardHTML() {
  if (isFamilySpace()) return '';
  const input = reportInputs();
  const canEdit = isAdmin();
  const report = yearReport(input);
  return `<section class="card checkup-card" data-checkup-card style="margin-top: 20px;">
    <header class="card__header"><div><h2 class="card__title">Yearly checkup plan</h2><p class="card__caption">Choose the checkups every child gets this year and how often</p></div></header>
    <div class="card__body">
      ${planFormHTML(input.plan, canEdit)}
      <div class="checkup-report__head"><h3>This year (${input.year})</h3><button class="button button--sm" type="button" data-checkup-print>Print report</button></div>
      ${reportTableHTML(report, input.plan)}
    </div>
  </section>`;
}

/* ─── Reading the form ─── */

function planFromForm(card) {
  const kinds = {};
  CHECKUP_KINDS.forEach(k => {
    kinds[k.id] = {
      on: !!card.querySelector(`[data-checkup-on="${k.id}"]`)?.checked,
      months: Number(card.querySelector(`[data-checkup-months="${k.id}"]`)?.value) || k.months
    };
  });
  return { v: 1, kinds };
}

/* ─── Propose, confirm, create ─── */

function proposalRowHTML(p, i) {
  const kind = kindById(p.kind);
  return `<div class="checkup-prop">
    <input type="checkbox" data-prop-on="${i}" checked aria-label="Create: ${escapeHTML(p.childName)}, ${escapeHTML(kind.label)}">
    <div class="checkup-prop__who"><b>${escapeHTML(p.childName)}</b><span>${escapeHTML(kind.label)}${p.catchUp ? ' (overdue, catching up)' : ''}</span></div>
    <input class="input" type="date" data-prop-date="${i}" value="${escapeHTML(p.date)}" aria-label="Date: ${escapeHTML(p.childName)}, ${escapeHTML(kind.label)}">
  </div>`;
}

function propose(card) {
  const input = { ...reportInputs(), plan: planFromForm(card) };
  const proposals = proposeYear(input);
  if (!proposals.length) {
    toast('Nothing to propose', 'Every planned checkup this year is already done or booked, or no checkup is switched on.');
    return;
  }
  modal({
    title: `Appointments for ${input.year}`,
    body: `<p class="checkup-plan__hint" style="margin-top:0;">${proposals.length} appointments are proposed from each child's past checkups. Untick any you do not want and change dates if needed. They are created only when you press Create.</p>
      <div class="checkup-props">${proposals.map(proposalRowHTML).join('')}</div>`,
    confirmText: 'Create appointments',
    onConfirm: () => {
      const root = document.querySelector('#modal-root');
      const chosen = [];
      let bad = false;
      proposals.forEach((p, i) => {
        if (!root.querySelector(`[data-prop-on="${i}"]`)?.checked) return;
        const date = root.querySelector(`[data-prop-date="${i}"]`)?.value;
        if (!date) { bad = true; return; }
        chosen.push({ ...p, date });
      });
      if (bad) { toast('Check the dates', 'Each ticked appointment needs a date.'); return false; }
      if (!chosen.length) { toast('Nothing chosen', 'Tick at least one appointment, or close this window.'); return false; }
      const created = chosen.map(p => {
        const kind = kindById(p.kind);
        return bookAppointment({
          childId: p.childId,
          childName: p.childName,
          type: kind.type,
          specialty: kind.specialty,
          checkupKind: kind.id,
          date: p.date,
          time: '10:00',
          notes: `${kind.label} from the yearly checkup plan.`,
          isBulk: true
        });
      });
      window.dispatchEvent(new CustomEvent('ayusha:refresh-page'));
      showCreated(created);
      return false;
    }
  });
}

function showCreated(created) {
  const rows = created.map(a => `<div class="checkup-prop checkup-prop--done">
    <div class="checkup-prop__who"><b>${escapeHTML(a.childName)}</b><span>${escapeHTML(a.type)}${a.specialty ? `, ${escapeHTML(a.specialty)}` : ''} on ${escapeHTML(formatDate(a.date))}</span></div>
    <button class="button button--sm" type="button" data-checkup-calendar="${escapeHTML(a.id)}">Add to Google Calendar</button>
  </div>`).join('');
  modal({
    title: `${created.length} appointments created`,
    body: `<p class="checkup-plan__hint" style="margin-top:0;">They are saved in your appointments. To put one in Google Calendar, press its button: Google Calendar opens in a new tab with the details filled in, and you choose Save there.</p><div class="checkup-props">${rows}</div>`,
    confirmText: 'Done'
  });
}

/* ─── Printing the report ─── */

function printReport() {
  const input = reportInputs();
  const report = yearReport(input);
  const ngo = getSession()?.ngo || '';
  const kinds = CHECKUP_KINDS.filter(k => input.plan.kinds[k.id].on);
  const head = kinds.map(k => `<th>${escapeHTML(k.label)}</th>`).join('');
  const body = report.rows.map(r => `<tr><td>${escapeHTML(r.childName)}</td>${kinds.map(k => `<td>${escapeHTML(cellText(r.cells[k.id]))}</td>`).join('')}<td>${r.done}</td><td>${r.upcoming}</td><td>${r.overdue}</td><td>${r.toBook}</td></tr>`).join('');
  const t = report.totals;
  const html = `<div class="pe-doc">
    <header class="pe-head"><div class="pe-head__brand">${escapeHTML(ngo || 'Ayusha Health')}</div><h1 class="pe-title">Yearly checkups ${input.year}</h1><p class="pe-sub">Printed ${escapeHTML(formatDate(input.today))}</p></header>
    <table class="pe-table"><thead><tr><th>Child</th>${head}<th>Done</th><th>Upcoming</th><th>Overdue</th><th>To book</th></tr></thead><tbody>${body}</tbody>
    <tfoot><tr><td><b>All children</b></td>${kinds.map(() => '<td></td>').join('')}<td><b>${t.done}</b></td><td><b>${t.upcoming}</b></td><td><b>${t.overdue}</b></td><td><b>${t.toBook}</b></td></tr></tfoot></table>
    <p class="pe-foot">Done: took place this year. Upcoming: booked for later. Overdue: planned, not done, and the time has passed. To book: planned for later this year, not booked yet.</p>
  </div>`;
  document.getElementById('print-sheet')?.remove();
  const sheet = document.createElement('div');
  sheet.id = 'print-sheet';
  sheet.innerHTML = html;
  document.body.appendChild(sheet);
  document.body.classList.add('is-printing');
  const oldTitle = document.title;
  document.title = `Yearly-checkups-${input.year}`;
  const done = () => {
    document.body.classList.remove('is-printing');
    document.title = oldTitle;
    sheet.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

let wired = false;
/** One click listener for the card and for the buttons in its dialogs. */
export function initCheckupPlanListeners() {
  if (wired) return;
  wired = true;
  document.addEventListener('click', (event) => {
    const t = event.target;
    if (!t.closest) return;
    const cal = t.closest('[data-checkup-calendar]');
    if (cal) {
      const appt = getAppointments().find(a => a.id === cal.dataset.checkupCalendar);
      if (appt) window.open(buildGoogleCalendarUrl(appt), '_blank', 'noopener');
      return;
    }
    const card = t.closest('[data-checkup-card]');
    if (!card) return;
    if (t.closest('[data-checkup-print]')) { printReport(); return; }
    if (!isAdmin()) return;
    if (t.closest('[data-checkup-save]')) {
      saveCheckupPlan(planFromForm(card));
      toast('Plan saved', 'The yearly checkup plan is saved for your home.');
      window.dispatchEvent(new CustomEvent('ayusha:refresh-page'));
    } else if (t.closest('[data-checkup-propose]')) {
      propose(card);
    }
  });
}

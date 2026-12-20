/**
 * Yearly checkup plan for a children's home (US-INST-105): the date logic.
 *
 * Pure functions, no DOM and no storage, so they can be tested in Node.
 * The admin picks which checkups the home does and how often. From each child's
 * past checkup dates this proposes the year's appointments (proposeYear) and
 * reports done, upcoming and overdue checkups (yearReport). Nothing here
 * creates anything: js/health/checkupPanel.js creates appointments only after the
 * admin confirms, through the normal appointment save.
 *
 * Dates are 'YYYY-MM-DD' strings in local time.
 */

/** The checkups a home can plan. type and specialty match the appointment form's own lists. */
export const CHECKUP_KINDS = [
  { id: 'general', label: 'General checkup', months: 6, type: 'Doctor visit', specialty: 'General Pediatrics' },
  { id: 'dental', label: 'Dental checkup', months: 12, type: 'Dental checkup', specialty: 'Pediatric Dentistry / Dental' },
  { id: 'eye', label: 'Eye checkup', months: 12, type: 'Doctor visit', specialty: 'Ophthalmology / Eye Specialist' },
  { id: 'blood', label: 'Blood test', months: 12, type: 'Doctor visit', specialty: 'General Pediatrics' }
];

/** How often a checkup can repeat, in months. */
export const CHECKUP_INTERVALS = [
  { months: 3, label: 'Every 3 months' },
  { months: 6, label: 'Every 6 months' },
  { months: 12, label: 'Once a year' }
];

export const kindById = id => CHECKUP_KINDS.find(k => k.id === id);

const pad = n => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return { y, m: m - 1, d }; };

/** Today in local time. */
export function localToday(now = new Date()) {
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}

/** A date plus whole months; a day past the end of the month moves to its last day (31 Aug + 6 months = 28 Feb). */
export function addMonths(dateStr, months) {
  const { y, m, d } = parse(dateStr);
  const total = y * 12 + m + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(ny, nm + 1, 0).getDate();
  return iso(ny, nm, Math.min(d, last));
}

export function addDays(dateStr, days) {
  const { y, m, d } = parse(dateStr);
  const dt = new Date(y, m, d + days);
  return iso(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

/** Clinics are shut on Sundays: a Sunday moves to the Monday after. */
export function skipSunday(dateStr) {
  const { y, m, d } = parse(dateStr);
  return new Date(y, m, d).getDay() === 0 ? addDays(dateStr, 1) : dateStr;
}

/** A default plan: general checkup every 6 months, dental, eye and blood test yearly. */
export function defaultPlan() {
  const kinds = {};
  CHECKUP_KINDS.forEach(k => { kinds[k.id] = { on: true, months: k.months }; });
  return { v: 1, kinds };
}

/** A stored plan with every kind present and valid intervals. */
export function normalizePlan(plan) {
  const base = defaultPlan();
  if (!plan || typeof plan !== 'object' || !plan.kinds) return { ...base, saved: false };
  CHECKUP_KINDS.forEach(k => {
    const s = plan.kinds[k.id];
    if (!s) return;
    const months = Number(s.months);
    base.kinds[k.id] = {
      on: s.on !== false,
      months: CHECKUP_INTERVALS.some(i => i.months === months) ? months : k.months
    };
  });
  return { ...base, saved: true };
}

/**
 * Which planned checkup an appointment is. An appointment made from the plan carries
 * checkupKind; older ones are recognised by their type, speciality and notes.
 */
export function appointmentKind(appt) {
  if (!appt) return null;
  if (appt.checkupKind && kindById(appt.checkupKind)) return appt.checkupKind;
  const type = String(appt.type || '').toLowerCase();
  const spec = String(appt.specialty || '').toLowerCase();
  const text = `${type} ${spec} ${String(appt.notes || '').toLowerCase()}`;
  if (type.includes('vaccin') || type.includes('deworm') || type.includes('follow')) return null;
  if (type.includes('dental') || type.includes('oral') || spec.includes('dental')) return 'dental';
  if (spec.includes('ophthalm') || /\beye\b/.test(text)) return 'eye';
  if (/blood (test|count)|\bcbc\b/.test(text)) return 'blood';
  if (type.includes('monthly') || type.includes('checkup') || spec.includes('pediatric') || spec.includes('general') || type.includes('doctor')) return 'general';
  return null;
}

/** Cancelled visits never count; one dated before today counts as done, like the calendar treats it. */
export function appointmentState(appt, today) {
  const status = String(appt.status || '').toLowerCase();
  if (status === 'cancelled') return 'cancelled';
  if (status === 'completed') return 'done';
  return appt.date && appt.date < today ? 'done' : 'upcoming';
}

/**
 * Dated checkups of one person, as { kind, date, state }. Blood tests also come from
 * saved lab reports (healthRecords), which have a date but no appointment.
 */
export function checkupEvents(personId, appointments = [], healthRecords = [], today) {
  const events = [];
  appointments.forEach(a => {
    if (a.childId !== personId || !a.date) return;
    const kind = appointmentKind(a);
    if (!kind) return;
    const state = appointmentState(a, today);
    if (state === 'cancelled') return;
    events.push({ kind, date: a.date, state });
  });
  healthRecords.forEach(r => {
    if (r.childId === personId && r.date && r.date <= today) events.push({ kind: 'blood', date: r.date, state: 'done' });
  });
  return events;
}

/** The most recent done date for each kind. */
export function lastDoneByKind(events) {
  const last = {};
  events.forEach(e => {
    if (e.state === 'done' && (!last[e.kind] || e.date > last[e.kind])) last[e.kind] = e.date;
  });
  return last;
}

/**
 * The dates to propose for one checkup of one child in a year.
 * Starts from the later of the last done date and the last booked future visit, then steps
 * by the interval. A visit already overdue is proposed a week from today ("catch up"), and
 * the rest follow from there. A child with no history starts at the start of the year
 * (or a week from today, if the year has begun). stagger spreads children over several
 * days so a whole home is not sent to one clinic on one day.
 * @returns {{ date: string, catchUp: boolean }[]}
 */
export function proposeDates({ year, months, events = [], kind, today, stagger = 0 }) {
  const yearStart = iso(year, 0, 1);
  const yearEnd = iso(year, 11, 31);
  const mine = events.filter(e => e.kind === kind);
  const lastDone = lastDoneByKind(mine)[kind] || null;
  const booked = mine.filter(e => e.state === 'upcoming').map(e => e.date).sort();
  const lastBooked = booked.length ? booked[booked.length - 1] : null;
  const base = [lastDone, lastBooked].filter(Boolean).sort().pop() || null;

  const out = [];
  let catchUp = false;
  let cursor = base ? addMonths(base, months) : yearStart;
  if (cursor < today) {
    cursor = addDays(today, 7);
    catchUp = true;
  }
  if (cursor < yearStart) cursor = yearStart;
  cursor = addDays(cursor, stagger);
  while (cursor <= yearEnd) {
    out.push({ date: skipSunday(cursor), catchUp });
    catchUp = false;
    cursor = addMonths(cursor, months);
  }
  return out.filter(p => p.date <= yearEnd);
}

/**
 * The year's proposed appointments for every child and every planned checkup.
 * @returns {{ childId, childName, kind, date, catchUp }[]} sorted by date
 */
export function proposeYear({ year, plan, children, appointments, healthRecords, today }) {
  const p = normalizePlan(plan);
  const out = [];
  children.forEach((child, index) => {
    const events = checkupEvents(child.id, appointments, healthRecords, today);
    CHECKUP_KINDS.forEach(k => {
      const s = p.kinds[k.id];
      if (!s.on) return;
      proposeDates({ year, months: s.months, events, kind: k.id, today, stagger: index % 6 }).forEach(d => {
        out.push({ childId: child.id, childName: child.name, kind: k.id, date: d.date, catchUp: d.catchUp });
      });
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.childName).localeCompare(String(b.childName)));
}

/**
 * The "This year" task report: for each child and planned checkup, how many are done,
 * booked for later (upcoming), overdue, and still to book.
 * A planned checkup repeats 12 / interval times in the year; the year is cut into that many
 * periods and a period whose end has passed with nothing done is overdue.
 */
export function yearReport({ year, plan, children, appointments, healthRecords, today }) {
  const p = normalizePlan(plan);
  const yearStart = iso(year, 0, 1);
  const rows = [];
  const totals = { done: 0, upcoming: 0, overdue: 0, toBook: 0 };
  children.forEach(child => {
    const events = checkupEvents(child.id, appointments, healthRecords, today)
      .filter(e => e.date >= yearStart && e.date <= iso(year, 11, 31));
    const cells = {};
    const sum = { done: 0, upcoming: 0, overdue: 0, toBook: 0 };
    CHECKUP_KINDS.forEach(k => {
      const s = p.kinds[k.id];
      if (!s.on) return;
      const slots = Math.floor(12 / s.months);
      const periodsEnded = Array.from({ length: slots }, (_, i) => addDays(addMonths(yearStart, (i + 1) * s.months), -1))
        .filter(end => end < today).length;
      const mine = events.filter(e => e.kind === k.id);
      const done = Math.min(mine.filter(e => e.state === 'done').length, slots);
      const upcoming = Math.min(mine.filter(e => e.state === 'upcoming').length, slots - done);
      const overdue = Math.max(0, Math.min(periodsEnded - done, slots - done - upcoming));
      const toBook = Math.max(0, slots - done - upcoming - overdue);
      cells[k.id] = { done, upcoming, overdue, toBook };
      Object.keys(sum).forEach(key => { sum[key] += cells[k.id][key]; totals[key] += cells[k.id][key]; });
    });
    rows.push({ childId: child.id, childName: child.name, cells, ...sum });
  });
  return { year, rows, totals };
}

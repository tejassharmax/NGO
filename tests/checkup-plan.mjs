// Tests for js/health/checkupPlan.js: proposing a year of checkup dates from past visits, and the done / upcoming / overdue report.
import { addMonths, addDays, skipSunday, proposeDates, proposeYear, yearReport, appointmentKind, checkupEvents, defaultPlan, normalizePlan } from '../js/health/checkupPlan.js';

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
const dates = list => list.map(p => p.date).join(',');
const TODAY = '2026-06-10';

check('6 months after 31 Aug is 28 Feb', addMonths('2025-08-31', 6) === '2026-02-28');
check('12 months after 29 Feb 2024 is 28 Feb 2025', addMonths('2024-02-29', 12) === '2025-02-28');
check('adding days crosses a year end', addDays('2026-12-30', 3) === '2027-01-02');
check('a Sunday moves to Monday', skipSunday('2026-12-13') === '2026-12-14' && skipSunday('2026-12-14') === '2026-12-14');

// Six-monthly, last done 1 Jan: next 1 Jul (a Wednesday), then 1 Jan 2027 is outside the year.
let p = proposeDates({ year: 2026, months: 6, kind: 'general', today: TODAY, events: [{ kind: 'general', date: '2026-01-05', state: 'done' }] });
check('six-monthly from a January visit gives July only', dates(p) === '2026-07-06' && !p[0].catchUp, dates(p));

// Yearly dental done 2025-03-01: due 2026-03-01 is past, so catch up a week from today.
p = proposeDates({ year: 2026, months: 12, kind: 'dental', today: TODAY, events: [{ kind: 'dental', date: '2025-03-01', state: 'done' }] });
check('an overdue yearly checkup is proposed a week from today', dates(p) === '2026-06-17' && p[0].catchUp, dates(p));

// Six-monthly overdue: catch-up on 17 Jun, then 17 Dec.
p = proposeDates({ year: 2026, months: 6, kind: 'general', today: TODAY, events: [{ kind: 'general', date: '2025-10-01', state: 'done' }] });
check('overdue six-monthly gives catch-up then six months on', dates(p) === '2026-06-17,2026-12-17', dates(p));

// No history, yearly: the year has begun, so a week from today.
p = proposeDates({ year: 2026, months: 12, kind: 'eye', today: TODAY, events: [] });
check('no history proposes a week from today', dates(p) === '2026-06-17', dates(p));

// No history, next year: starts 1 Jan (a Friday) and is staggered by child.
p = proposeDates({ year: 2027, months: 6, kind: 'general', today: TODAY, events: [], stagger: 2 });
check('a future year starts in January, staggered', dates(p) === '2027-01-03'.replace('2027-01-03', '2027-01-04') + ',2027-07-03', dates(p));

// A visit already booked later this year is not proposed twice.
p = proposeDates({ year: 2026, months: 12, kind: 'dental', today: TODAY, events: [{ kind: 'dental', date: '2026-09-01', state: 'upcoming' }] });
check('a booked visit blocks a duplicate proposal', p.length === 0, dates(p));

// A different kind of past visit does not count.
p = proposeDates({ year: 2026, months: 12, kind: 'eye', today: TODAY, events: [{ kind: 'dental', date: '2026-05-01', state: 'done' }] });
check('other kinds are ignored', dates(p) === '2026-06-17', dates(p));

// Recognising old appointments.
check('dental type is dental', appointmentKind({ type: 'Dental checkup' }) === 'dental');
check('eye specialist is eye', appointmentKind({ type: 'Doctor visit', specialty: 'Ophthalmology / Eye Specialist' }) === 'eye');
check('monthly checkup is general', appointmentKind({ type: 'Monthly checkup' }) === 'general');
check('vaccination is not a checkup', appointmentKind({ type: 'Vaccination' }) === null);
check('the tag wins', appointmentKind({ type: 'Doctor visit', checkupKind: 'blood' }) === 'blood');

const children = [{ id: 'C1', name: 'Asha' }, { id: 'C2', name: 'Ravi' }];
const appts = [
  { childId: 'C1', type: 'Dental checkup', date: '2026-02-01', status: 'Completed' },
  { childId: 'C1', type: 'Doctor visit', checkupKind: 'general', date: '2026-09-01', status: 'Upcoming' },
  { childId: 'C1', type: 'Dental checkup', date: '2026-03-01', status: 'Cancelled' },
  { childId: 'C2', type: 'Monthly checkup', date: '2026-01-10', status: 'Completed' }
];
const records = [{ childId: 'C1', date: '2026-04-01' }];
const events = checkupEvents('C1', appts, records, TODAY);
check('cancelled visits are dropped and lab reports count as blood tests', events.length === 3 && events.some(e => e.kind === 'blood'), JSON.stringify(events));

const plan = defaultPlan();
const report = yearReport({ year: 2026, plan, children, appointments: appts, healthRecords: records, today: TODAY });
const c1 = report.rows[0].cells;
check('dental done counts once', c1.dental.done === 1 && c1.dental.overdue === 0);
check('general: one booked, first half-year not over yet so not overdue', c1.general.upcoming === 1 && c1.general.overdue === 0 && c1.general.done === 0, JSON.stringify(c1.general));
check('blood test from a lab report is done', c1.blood.done === 1);
check('eye with nothing is overdue only when its period ended', c1.eye.overdue === 0 && c1.eye.toBook === 1, JSON.stringify(c1.eye));
const c2 = report.rows[1].cells;
check('second child: general done in H1, H2 to book', c2.general.done === 1 && c2.general.toBook === 1 && c2.general.overdue === 0, JSON.stringify(c2.general));
const sumOf = k => report.rows.reduce((n, r) => n + r[k], 0);
check('totals equal the sum of the rows', ['done', 'upcoming', 'overdue', 'toBook'].every(k => report.totals[k] === sumOf(k)));
check('every slot is counted once', report.totals.done + report.totals.upcoming + report.totals.overdue + report.totals.toBook === children.length * (2 + 1 + 1 + 1));

// Report late in the year: yearly checkups with nothing done are overdue.
const late = yearReport({ year: 2026, plan, children: [children[1]], appointments: [], healthRecords: [], today: '2027-01-05' });
check('after the year ends every yearly checkup left undone is overdue', late.rows[0].cells.dental.overdue === 1 && late.rows[0].cells.general.overdue === 2);

const july = yearReport({ year: 2026, plan, children: [children[0]], appointments: appts, healthRecords: records, today: '2026-07-10' });
check('once the first half-year ends with no general visit it is overdue', july.rows[0].cells.general.overdue === 1 && july.rows[0].cells.general.upcoming === 1);

// Plan switched off or changed.
const off = normalizePlan({ kinds: { eye: { on: false, months: 12 }, general: { on: true, months: 3 } } });
check('a switched-off checkup is not proposed', !proposeYear({ year: 2026, plan: off, children, appointments: [], healthRecords: [], today: TODAY }).some(x => x.kind === 'eye'));
check('three-monthly is kept', off.kinds.general.months === 3);
check('a bad interval falls back', normalizePlan({ kinds: { dental: { on: true, months: 5 } } }).kinds.dental.months === 12);

const year = proposeYear({ year: 2026, plan, children, appointments: appts, healthRecords: records, today: TODAY });
check('proposals are in date order and never on a Sunday', year.every((x, i) => i === 0 || year[i - 1].date <= x.date) && year.every(x => new Date(x.date + 'T00:00:00').getDay() !== 0));
check('proposals stay inside the year', year.every(x => x.date.startsWith('2026-')));

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll checkup plan tests passed');

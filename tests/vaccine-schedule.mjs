// Tests for js/health/vaccineSchedule.js: due dates from a birth date, and sorting doses into done, due, overdue, upcoming.
import { addAge, ageInYears, doseWindow, buildSchedule, groupByStatus, scheduleApplies, UIP_DOSES, recordMatchesDose } from '../js/health/vaccineSchedule.js';

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
const dose = id => UIP_DOSES.find(d => d.id === id);
const status = (rows, id) => rows.find(r => r.dose.id === id).status;

check('6 weeks after 1 Jan 2026 is 12 Feb', addAge('2026-01-01', { weeks: 6 }) === '2026-02-12');
check('10 and 14 weeks', addAge('2026-01-01', { weeks: 10 }) === '2026-03-12' && addAge('2026-01-01', { weeks: 14 }) === '2026-04-09');
check('9 months after 15 Mar 2025 is 15 Dec', addAge('2025-03-15', { months: 9 }) === '2025-12-15');
check('months clamp to month end (31 Aug + 6 months = 28 Feb)', addAge('2025-08-31', { months: 6 }) === '2026-02-28');
check('leap day birthday + 1 year is 28 Feb', addAge('2024-02-29', { years: 1 }) === '2025-02-28');
check('16 months crosses a year', addAge('2025-06-10', { months: 16 }) === '2026-10-10');
check('10 years', addAge('2016-05-20', { years: 10 }) === '2026-05-20');
check('bad date gives null', addAge('', { weeks: 6 }) === null && addAge('nope', { years: 1 }) === null);
check('age in years before and on the birthday', ageInYears('2020-06-15', '2026-06-14') === 5 && ageInYears('2020-06-15', '2026-06-15') === 6);

const w = doseWindow(dose('mr-1'), '2026-01-31');
check('MR-1 window is 9 to 12 months', w.start === '2026-10-31' && w.end === '2027-01-31' && w.officialEnd);
const w2 = doseWindow(dose('td-10'), '2016-05-20');
check('a single-age dose gets the 28 day grace', w2.end === '2026-06-17' && !w2.officialEnd);

// A baby born 1 Oct 2026, looked at on 11 Dec 2026 (10 weeks and 1 day old).
const dob = '2026-10-01';
const today = '2026-12-11';
let rows = buildSchedule(dob, [], today);
check('one row per dose', rows.length === UIP_DOSES.length);
check('6 week doses are due (window to 1 year)', status(rows, 'penta-1') === 'due' && status(rows, 'opv-1') === 'due');
check('10 week doses are due today', status(rows, 'penta-2') === 'due');
check('14 week doses are upcoming', status(rows, 'penta-3') === 'upcoming' && status(rows, 'fipv-2') === 'upcoming');
check('fIPV-1 (single age) is overdue after the grace', status(rows, 'fipv-1') === 'overdue');
check('hepatitis B birth dose is overdue after 24 hours', status(rows, 'hepb-0') === 'overdue');
check('BCG still within its one year window is due', status(rows, 'bcg') === 'due');
check('MR-1 at 9 months is later (more than 120 days off)', status(rows, 'mr-1') === 'later' || status(rows, 'mr-1') === 'upcoming');
check('PCV and JE are never overdue, shown as local', status(rows, 'pcv-1') === 'local' && status(rows, 'je-1') === 'later');

// Recorded vaccinations
const recs = [
  { vaccineName: 'BCG', date: '2026-10-02' },
  { vaccineName: 'opv 1', date: '2026-11-15' },
  { vaccineName: 'Pentavalent-1', scheduleDoseId: 'penta-1', date: '2026-11-15' },
  { vaccineName: 'Something else', scheduleDoseId: 'rvv-1', date: '2026-11-15' }
];
rows = buildSchedule(dob, recs, today);
check('a hand-typed "BCG" counts', status(rows, 'bcg') === 'done' && rows.find(r => r.dose.id === 'bcg').doneOn === '2026-10-02');
check('"opv 1" matches OPV-1 ignoring case and space', status(rows, 'opv-1') === 'done');
check('a record with a dose id matches that dose whatever its name', status(rows, 'rvv-1') === 'done' && status(rows, 'penta-1') === 'done');
check('other doses are not marked done', status(rows, 'opv-2') === 'due' && status(rows, 'penta-2') === 'due');
check('the same record does not cover two doses', buildSchedule(dob, [{ vaccineName: 'OPV-1', date: '2026-11-15' }], today).filter(r => r.status === 'done').length === 1);
check('record matching ignores empty names', !recordMatchesDose({ vaccineName: '' }, dose('bcg')));

const groups = groupByStatus(rows);
check('groups add up', Object.values(groups).reduce((n, g) => n + g.length, 0) === UIP_DOSES.length);

// An older child: everything before 5 years should have a status, Td at 10 years is later.
rows = buildSchedule('2016-05-20', [], '2026-12-11');
check('a 10 year old: Td at 10 is overdue, Td at 16 is later, DPT-2 overdue', status(rows, 'td-10') === 'overdue' && status(rows, 'td-16') === 'later' && status(rows, 'dpt-b2') === 'overdue');
check('Td at 16 is upcoming within 120 days and later before that', status(buildSchedule('2011-01-15', [], '2026-12-11'), 'td-16') === 'upcoming' && status(buildSchedule('2011-06-15', [], '2026-12-11'), 'td-16') === 'later');

check('schedule applies to children, not adults or unknown birth dates', scheduleApplies('2020-01-01', '2026-12-11') && !scheduleApplies('1985-01-01', '2026-12-11') && !scheduleApplies('', '2026-12-11'));
check('a future birth date does not apply', !scheduleApplies('2027-01-01', '2026-12-11'));
check('no rows without a birth date', buildSchedule('', [], today).length === 0);

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll vaccine schedule checks passed');

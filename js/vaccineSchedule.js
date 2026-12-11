/**
 * India's Universal Immunization Programme (UIP) schedule for infants and children,
 * and the date maths that sorts each dose into done, due, overdue or upcoming.
 *
 * Pure functions, no DOM and no storage, so scripts/test-vaccine-schedule.mjs can run them.
 *
 * SOURCES (fetched and checked dose by dose on 11 Dec 2026):
 *   Ministry of Health and Family Welfare (MoHFW), National Immunization Schedule (NIS):
 *   "National Immunization Schedule" table and "NIS for Infants, Children and Pregnant
 *   Women (Vaccine-wise)", published on the National Health Mission site:
 *   https://nhm.gov.in/New_Updates_2018/NHM_Components/Immunization/report/National_%20Immunization_Schedule.pdf
 *   MoHFW immunization page: https://mohfw.gov.in/Organisation/Departments-of-Health-and-Family-Welfare/immunization
 *   The PDF carries no date. Schedules are revised, so the screen tells people to check
 *   with their doctor or the local health centre.
 *
 * Not included on purpose:
 *   - Td for pregnant women (depends on pregnancy, which the app does not record).
 *   - Vitamin A (a supplement, not a vaccine, given in rounds with ICDS).
 *   - The IAP (Indian Academy of Pediatrics) schedule: not fetched and verified yet.
 */

export const SCHEDULE_SOURCE = {
  id: 'uip',
  name: "India's Universal Immunization Programme (National Immunization Schedule)",
  publisher: 'Ministry of Health and Family Welfare, Government of India',
  url: 'https://nhm.gov.in/New_Updates_2018/NHM_Components/Immunization/report/National_%20Immunization_Schedule.pdf',
  checkedOn: '2026-12-11'
};

/** Age after which the schedule is not shown (the last UIP dose is at 16 years). */
export const SCHEDULE_MAX_AGE_YEARS = 18;

/**
 * Our own display rule, NOT from the source: a dose that the source gives as a single
 * age (no range, no "can be given till") counts as due for this many days, then overdue.
 */
export const DUE_GRACE_DAYS = 28;

/** How far ahead a dose is listed as "coming up" (our rule), in days. */
export const UPCOMING_DAYS = 120;

const W = n => ({ weeks: n });
const M = n => ({ months: n });
const Y = n => ({ years: n });
const BIRTH = { days: 0 };

/**
 * from: age the dose becomes due. until: the end of the official window, where the source
 * gives one ("9-12 months", "can be given till 5 years of age"); omitted when it gives only
 * one age. localOnly: the source says the dose is given only in some states or districts.
 */
export const UIP_DOSES = [
  { id: 'bcg', vaccine: 'BCG', label: 'BCG', from: BIRTH, until: Y(1), source: 'At birth or as early as possible till one year of age' },
  { id: 'hepb-0', vaccine: 'Hepatitis B', label: 'Hepatitis B birth dose', from: BIRTH, until: { days: 1 }, source: 'At birth or as early as possible within 24 hours' },
  { id: 'opv-0', vaccine: 'Oral polio (OPV)', label: 'OPV-0', from: BIRTH, until: { days: 15 }, source: 'At birth or as early as possible within the first 15 days' },

  { id: 'opv-1', vaccine: 'Oral polio (OPV)', label: 'OPV-1', from: W(6), until: Y(5), source: 'At 6 weeks (OPV can be given till 5 years of age)' },
  { id: 'penta-1', vaccine: 'Pentavalent', label: 'Pentavalent-1', from: W(6), until: Y(1), source: 'At 6 weeks (can be given till one year of age)' },
  { id: 'rvv-1', vaccine: 'Rotavirus', label: 'Rotavirus-1', from: W(6), until: Y(1), source: 'At 6 weeks (can be given till one year of age)' },
  { id: 'fipv-1', vaccine: 'Inactivated polio (fractional IPV)', label: 'fIPV-1', from: W(6), source: 'Fractional dose at 6 weeks' },
  { id: 'pcv-1', vaccine: 'Pneumococcal (PCV)', label: 'PCV-1', from: W(6), localOnly: true, source: 'Primary dose at 6 weeks' },

  { id: 'opv-2', vaccine: 'Oral polio (OPV)', label: 'OPV-2', from: W(10), until: Y(5), source: 'At 10 weeks (OPV can be given till 5 years of age)' },
  { id: 'penta-2', vaccine: 'Pentavalent', label: 'Pentavalent-2', from: W(10), until: Y(1), source: 'At 10 weeks (can be given till one year of age)' },
  { id: 'rvv-2', vaccine: 'Rotavirus', label: 'Rotavirus-2', from: W(10), until: Y(1), source: 'At 10 weeks (can be given till one year of age)' },

  { id: 'opv-3', vaccine: 'Oral polio (OPV)', label: 'OPV-3', from: W(14), until: Y(5), source: 'At 14 weeks (OPV can be given till 5 years of age)' },
  { id: 'penta-3', vaccine: 'Pentavalent', label: 'Pentavalent-3', from: W(14), until: Y(1), source: 'At 14 weeks (can be given till one year of age)' },
  { id: 'rvv-3', vaccine: 'Rotavirus', label: 'Rotavirus-3', from: W(14), until: Y(1), source: 'At 14 weeks (can be given till one year of age)' },
  { id: 'fipv-2', vaccine: 'Inactivated polio (fractional IPV)', label: 'fIPV-2', from: W(14), source: 'Fractional dose at 14 weeks' },
  { id: 'pcv-2', vaccine: 'Pneumococcal (PCV)', label: 'PCV-2', from: W(14), localOnly: true, source: 'Primary dose at 14 weeks' },

  { id: 'mr-1', vaccine: 'Measles and Rubella (MR)', label: 'MR-1', from: M(9), until: M(12), source: '9 completed months to 12 months (measles can be given till 5 years of age)' },
  { id: 'je-1', vaccine: 'Japanese Encephalitis (JE)', label: 'JE-1', from: M(9), until: M(12), localOnly: true, source: '9 completed months to 12 months, in endemic districts only' },
  { id: 'pcv-b', vaccine: 'Pneumococcal (PCV)', label: 'PCV booster', from: M(9), until: M(12), localOnly: true, source: 'Booster at 9 to 12 months' },

  { id: 'mr-2', vaccine: 'Measles and Rubella (MR)', label: 'MR-2', from: M(16), until: M(24), source: '16 to 24 months' },
  { id: 'je-2', vaccine: 'Japanese Encephalitis (JE)', label: 'JE-2', from: M(16), until: M(24), localOnly: true, source: '16 to 24 months, in endemic districts only' },
  { id: 'dpt-b1', vaccine: 'DPT', label: 'DPT booster-1', from: M(16), until: M(24), source: '16 to 24 months' },
  { id: 'opv-b', vaccine: 'Oral polio (OPV)', label: 'OPV booster', from: M(16), until: M(24), source: '16 to 24 months' },

  { id: 'dpt-b2', vaccine: 'DPT', label: 'DPT booster-2', from: Y(5), until: Y(6), source: '5 to 6 years' },
  { id: 'td-10', vaccine: 'Td (tetanus and diphtheria)', label: 'Td at 10 years', from: Y(10), source: '10 years' },
  { id: 'td-16', vaccine: 'Td (tetanus and diphtheria)', label: 'Td at 16 years', from: Y(16), source: '16 years' }
];

/* ─── Dates (all as YYYY-MM-DD, computed in UTC so the time zone never shifts a day) ─── */

function parseISO(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toISO(d) {
  return d.toISOString().slice(0, 10);
}

/** Add an age ({days|weeks|months|years}) to a date. Months clamp to the month end (31 Jan + 1 month = 28 Feb). */
export function addAge(isoDate, age) {
  const d = parseISO(isoDate);
  if (!d) return null;
  if (age.days || age.weeks) {
    d.setUTCDate(d.getUTCDate() + (age.days || 0) + (age.weeks || 0) * 7);
    return toISO(d);
  }
  const months = (age.months || 0) + (age.years || 0) * 12;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return toISO(d);
}

function daysBetween(fromISO, toISOStr) {
  return Math.round((parseISO(toISOStr) - parseISO(fromISO)) / 86400000);
}

/** Whole years between a birth date and a day, or null. */
export function ageInYears(dob, today) {
  const b = parseISO(dob);
  const t = parseISO(today);
  if (!b || !t) return null;
  let years = t.getUTCFullYear() - b.getUTCFullYear();
  if (t.getUTCMonth() < b.getUTCMonth() || (t.getUTCMonth() === b.getUTCMonth() && t.getUTCDate() < b.getUTCDate())) years--;
  return years;
}

/** The dates a dose is due from and, if the source gives a window, until. */
export function doseWindow(dose, dob) {
  const start = addAge(dob, dose.from);
  if (!start) return null;
  const end = dose.until ? addAge(dob, dose.until) : addAge(start, { days: DUE_GRACE_DAYS });
  return { start, end, officialEnd: Boolean(dose.until) };
}

/** Does the schedule apply: a known birth date and under SCHEDULE_MAX_AGE_YEARS + 1. */
export function scheduleApplies(dob, today) {
  const years = ageInYears(dob, today);
  return years !== null && years >= 0 && years <= SCHEDULE_MAX_AGE_YEARS;
}

/* ─── Matching recorded vaccinations ─── */

const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Does a saved vaccination record cover this dose? A record made from this screen carries
 * the dose id. For records typed by hand, the vaccine name must equal the dose label
 * (for example "OPV-1" or "Pentavalent 1"), ignoring case and punctuation.
 */
export function recordMatchesDose(record, dose) {
  if (record.scheduleDoseId) return record.scheduleDoseId === dose.id;
  const name = norm(record.vaccineName);
  if (!name) return false;
  return name === norm(dose.label) || name === norm(dose.id);
}

/**
 * Sort every dose into a status for one person.
 * records: completed vaccination records [{ vaccineName, scheduleDoseId?, date }].
 * Each record covers at most one dose.
 * Returns [{ dose, status, start, end, doneOn }] in schedule order, where status is
 *   done, due, overdue, upcoming (due within UPCOMING_DAYS), later, or local
 *   (the source gives it only in some areas, not yet recorded: never counted as overdue).
 */
export function buildSchedule(dob, records, today, doses = UIP_DOSES) {
  if (!parseISO(dob) || !parseISO(today)) return [];
  const spare = records.slice();
  return doses.map(dose => {
    const win = doseWindow(dose, dob);
    const at = spare.findIndex(r => recordMatchesDose(r, dose));
    if (at !== -1) {
      const [rec] = spare.splice(at, 1);
      return { dose, status: 'done', start: win.start, end: win.end, doneOn: rec.date || '' };
    }
    let status;
    if (today < win.start) status = daysBetween(today, win.start) <= UPCOMING_DAYS ? 'upcoming' : 'later';
    else if (today <= win.end) status = 'due';
    else status = 'overdue';
    if (dose.localOnly && (status === 'due' || status === 'overdue')) status = 'local';
    return { dose, status, start: win.start, end: win.end, doneOn: '' };
  });
}

export function groupByStatus(rows) {
  const groups = { overdue: [], due: [], upcoming: [], later: [], local: [], done: [] };
  rows.forEach(row => groups[row.status].push(row));
  return groups;
}

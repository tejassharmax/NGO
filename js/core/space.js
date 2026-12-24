/**
 * space.js
 * Which kind of space the signed-in account works in, and the words each kind
 * uses on screen.
 *
 * A "home" is a children's home such as Ayusha Nilayam; it is the default and
 * its wording is exactly what the app has always shown. A "family" keeps one
 * family's personal health records. Both store records the same way (a family
 * member is saved like a child record), so only the screens differ.
 *
 * The server sends the type with the Google Sheets config before every render
 * (see fetchSheetsConfig). It is kept for the tab so that anything drawn before
 * that request returns still uses the right words.
 */

import { getSession } from './session.js';

const SPACE_TYPE_KEY = 'space-type';
const SPACE_NAME_KEY = 'space-name';

/**
 * @param {string|undefined} type the type sent by the server
 * @param {string} [name] the family's name on screen, which its admin can change
 */
export function rememberSpaceType(type, name = '') {
  const t = type === 'family' ? 'family' : 'home';
  try {
    sessionStorage.setItem(SPACE_TYPE_KEY, t);
    sessionStorage.setItem(SPACE_NAME_KEY, t === 'family' ? name || '' : '');
    localStorage.setItem('ayusha-space-type', t);
  } catch (e) { }
  // js/ui-loader.js picks the family or home interface before the app starts, from the
  // type remembered last time. If this tab loaded the other one, reload once.
  try {
    const ui = window.__AYUSHA_UI;
    if (ui && ui !== t && !sessionStorage.getItem('ayusha-ui-switched')) {
      sessionStorage.setItem('ayusha-ui-switched', '1');
      location.reload();
    }
  } catch (e) { }
}

export function forgetSpaceType() {
  try {
    sessionStorage.removeItem(SPACE_TYPE_KEY);
    sessionStorage.removeItem(SPACE_NAME_KEY);
  } catch (e) { }
}

/** @returns {'home'|'family'} */
export function spaceType() {
  try {
    return sessionStorage.getItem(SPACE_TYPE_KEY) === 'family' ? 'family' : 'home';
  } catch (e) {
    return 'home';
  }
}

export function isFamilySpace() {
  return spaceType() === 'family';
}

/**
 * The name shown for this space. session.ngo is the name the records are found by and
 * never changes; a renamed family shows the new name from the server instead.
 */
export function spaceName() {
  let name = '';
  try { name = sessionStorage.getItem(SPACE_NAME_KEY) || ''; } catch (e) { }
  return name || getSession()?.ngo || localStorage.getItem('sample-org-name') || 'Ayusha Nilayam';
}

/**
 * Screen wording that differs between the two kinds of space, as
 * [home, family]. The home text must stay exactly as it was.
 */
const TERMS = {
  // Navigation and page titles
  navHealthSection: ['Children & Health', 'Family & Health'],
  navPeople: ['Children', 'Family members'],
  pageProfile: ['Child Health Profile', 'Health profile'],
  pageRegister: ['Register child', 'Add family member'],
  searchLabel: ['Search child records', 'Search family records'],
  searchPlaceholder: ['Search children, health records…', 'Search family, reports…'],
  workspaceBadge: ['Connected NGO', 'Family space'],

  // One person, several people, everyone
  person: ['Child', 'Family member'],
  personLower: ['child', 'family member'],
  everyone: ['All Children', 'Whole family'],
  selectPerson: ['Select child', 'Select family member'],
  viewPeople: ['View Children', 'View Family'],

  // Global search
  searchCmdRegister: ['Register New Student', 'Add a family member'],
  searchCmdRegisterHint: ['Enroll child with Aadhaar, parent details & vitals', 'Add someone in the family with their health details'],
  searchCmdCalendar: ['Google Calendar & Health Camps', 'Appointments'],
  searchEmptyHint: [
    'Try searching by student name, guardian, ID (CH-XXXX), blood group, checkup type, or command.',
    'Try a name, a report, an appointment type or a doctor.'
  ],
  searchInputPlaceholder: [
    'Search students, health records, appointments, or commands…',
    'Search family members, reports and appointments'
  ],

  // Google Sheets and Calendar
  medicalWorkbook: ['Student Medical Records', 'Medical Records'],
  calendarName: ['Child Health Calendar', 'Family Health Calendar'],
  doctorPlaceholder: ['Doctor who examined the child', 'Doctor who examined them'],
  liveSheetLabel: ['Synced to Live NGO Sheet', 'Synced to your Google Sheet'],
  connectingSheet: ['Connecting to your NGO Google Sheet...', 'Connecting to your Google Sheet...'],
  validatingStage: ['1. Validating child details...', '1. Checking the details...'],
  activeSheetLabel: ['Active NGO Sheet', 'Your Google Sheet'],
  calendarFooter: ['Created from Child Health Management App', 'Created from Ayusha Health'],

  // Messages
  savedToast: ['Record saved & synced', 'Saved & synced'],
  removeConfirm: ['Remove child', 'Remove member'],
  removedToast: ['Record removed', 'Family member removed'],
  removeBody: [
    'This removes the child record from this workspace and automatically updates your connected Google Sheet. This action cannot be undone.',
    'This removes this person from your family space, and from your Google Sheet if you connected Google. It cannot be undone.'
  ],
  uploadForPerson: ['Upload Document for Child', 'Upload a report'],
  choosePerson: ['Choose child', 'Choose family member']
};

/** @param {keyof typeof TERMS} key */
export function term(key) {
  const pair = TERMS[key];
  if (!pair) return key;
  return pair[isFamilySpace() ? 1 : 0];
}

/** How a stored person name is shown; group appointments keep the "All Children" marker. */
export function personLabel(name) {
  return name === 'All Children' ? term('everyone') : name;
}

/** Document categories a family picks from when uploading, as [value, label]. */
export const FAMILY_DOCUMENT_CATEGORIES = [
  ['Lab Report', 'Lab report / Blood test'],
  ['Prescription', 'Prescription'],
  ['Scan', 'Scan / X-ray / MRI'],
  ['Discharge Summary', 'Discharge summary'],
  ['Vaccination Record', 'Vaccination record'],
  ['Insurance', 'Insurance / Policy'],
  ['Other', 'Other']
];

/** The family categories as <option> elements. */
export function familyCategoryOptions() {
  return FAMILY_DOCUMENT_CATEGORIES.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
}

/** Ways someone can be related to the account holder, for the family member form. */
export const RELATIONS = ['Self', 'Father', 'Mother', 'Spouse', 'Son', 'Daughter', 'Brother', 'Sister', 'Grandfather', 'Grandmother', 'Other'];

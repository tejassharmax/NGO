/**
 * setupWizard.js
 * The first thing a new family sees on the dashboard (US-ONB-602): a short tour
 * of three steps, each a small screen where a cursor does the step, so it is
 * clear what to do first. Shown while the space has no members and no reports,
 * once per device, or whenever the address has ?tour. Its last step opens the upload or the add-member form.
 */

import { modal, closeModal } from '../ui/modal.js';
import { pagePath } from '../core/utils.js';

const KEY = 'ayusha_setup_wizard_closed';

const cursor = '<svg class="tour__cursor" viewBox="0 0 20 24" aria-hidden="true"><path d="M2 1.5v18.2l4.6-4.4 3 6.8 3.1-1.4-3-6.6h6.4z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const win = (inner, n) => `<div class="tour__screen tour__screen--${n}" aria-hidden="true"><div class="tour__bar"><i></i><i></i><i></i></div>${inner}${cursor}</div>`;

const STEPS = [
  {
    title: 'Add your family',
    text: 'Start with yourself, then parents, a spouse or children. Each person gets their own health record.',
    screen: win(`
      <div class="t1-list"><b>Family members</b><span class="t1-add">+ Add member</span>
        <div class="t1-row"><span class="tour__avatar">MJ</span><div><b>Meera Joshi</b><small>Mother · 64 yrs</small></div></div></div>
      <div class="t1-form"><b>New family member</b><label>Name<span class="tour__field"><span class="t1-type">Meera Joshi</span></span></label>
        <label>Relation<span class="tour__field">Mother</span></label><span class="t1-save">Save</span></div>`, 1)
  },
  {
    title: 'Upload a report',
    text: 'Add a PDF or a phone photo of a lab report. Ayusha reads the values, you check them, and they are saved.',
    screen: win(`
      <div class="t2-drop"><span>Drop reports here</span><div class="t2-bar"><i></i></div></div>
      <span class="t2-file">CBC_report.pdf</span>
      <div class="t2-values"><b>Read from the report</b><p>Haemoglobin <em>11.2 g/dL</em></p><p>WBC <em>7,400 /µL</em></p><p>Platelets <em>1.45 lakh</em></p><span class="t2-save">Save</span></div>
      <span class="tour__toast t2-toast">Saved to Meera's record</span>`, 2)
  },
  {
    title: 'Book a visit',
    text: 'Pick a date for a doctor visit or a test. It goes into your Google Calendar with a reminder.',
    screen: win(`
      <div class="t4-cal"><b>December</b><div class="t4-grid">${Array.from({ length: 21 }, (_, i) => `<span class="${i === 11 ? 't4-day' : ''}">${i + 8}</span>`).join('')}</div></div>
      <div class="t4-chip">Dr. Mehta · 19 Dec, 10:30</div>
      <span class="tour__toast t4-toast">Added to Google Calendar</span>`, 4)
  },
  {
    title: 'Follow the history',
    text: 'Every report and checkup builds up the history, and a copy goes to your own Google Sheet.',
    screen: win(`
      <div class="t3-card"><b>Meera Joshi · Haemoglobin</b>
        <svg viewBox="0 0 200 70"><path class="t3-line" d="M6 52 L56 40 L106 46 L156 26 L194 18"/></svg>
        <span class="t3-open">Open Google Sheet</span></div>
      <div class="t3-sheet"><b>Blood Test Reports</b><p><span>02 Dec</span><span>11.2</span></p><p><span>14 Aug</span><span>10.6</span></p><p><span>03 Mar</span><span>10.1</span></p></div>`, 3)
  }
];

function closedBefore() {
  try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
}

function remember() {
  try { localStorage.setItem(KEY, '1'); } catch (e) { }
}

/**
 * @param {{members: number, reports: number, openUpload: () => void}} state
 */
export function maybeShowSetupWizard({ members, reports, openUpload }) {
  // ?tour in the address shows it again, for demos.
  const asked = /[?&]tour\b/.test(window.location.search);
  // Shown once: the ?tour is taken out of the address so a later dashboard visit does not reopen it.
  if (asked) window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  if (!asked && (members > 0 || reports > 0 || closedBefore())) return;
  if (document.querySelector('.modal')) return;
  remember();
  let step = 0;
  modal({
    title: 'Welcome to Ayusha Health',
    body: '<div class="tour" data-tour></div>',
    confirmText: 'Next',
    onConfirm: () => {
      if (step < STEPS.length - 1) { show(step + 1); return false; }
      closeModal();
      openUpload();
      return false;
    }
  });
  const dialog = document.querySelector('[data-tour]').closest('.modal');
  dialog.classList.add('modal--tour');
  const skip = dialog.querySelector('.modal__footer [data-modal-close]');
  const next = dialog.querySelector('[data-modal-confirm]');
  function show(n) {
    step = n;
    const s = STEPS[n];
    dialog.querySelector('[data-tour]').innerHTML = `${s.screen}
      <div class="tour__copy"><span class="tour__count">Step ${n + 1} of ${STEPS.length}</span><h3>${s.title}</h3><p>${s.text}</p>
      ${n === STEPS.length - 1 ? `<a class="tour__alt" href="${pagePath('register-child')}">Or add a family member first</a>` : ''}</div>
      <div class="tour__dots">${STEPS.map((_, i) => `<i class="${i === n ? 'is-on' : ''}"></i>`).join('')}</div>`;
    dialog.querySelector('.tour__alt')?.addEventListener('click', () => closeModal());
    next.textContent = n === STEPS.length - 1 ? 'Upload reports' : 'Next';
    skip.textContent = n === STEPS.length - 1 ? 'Later' : 'Skip';
  }
  show(0);
}

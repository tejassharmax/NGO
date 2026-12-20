/**
 * setupWizard.js
 * The first thing a new family sees (US-ONB-602): two ways to start, add the
 * family yourself or upload reports and let the app add the people from them.
 *
 * Shown on the family home page while the space has no members and no
 * reports, until it is closed once on this device. The home page's own empty
 * state offers the same two buttons, so closing it loses nothing.
 */

import { modal, closeModal } from '../ui/modal.js';
import { icon, pagePath } from '../core/utils.js';

const KEY = 'ayusha_setup_wizard_closed';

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
  if (members > 0 || reports > 0 || closedBefore()) return;
  if (document.querySelector('.modal')) return;
  remember();
  modal({
    title: 'Welcome to Ayusha Health',
    body: `
      <p style="font-size:14px; color:var(--color-text-muted); margin:0 0 16px;">Keep your family's lab reports, checkups and appointments in one place. How would you like to start?</p>
      <div class="wizard-choices">
        <button type="button" class="wizard-choice" data-wizard-upload>
          <span class="wizard-choice__icon">${icon('upload')}</span>
          <b>Upload reports</b>
          <span>Add several PDFs or photos. The app reads whose they are and adds those people for you to check.</span>
        </button>
        <a class="wizard-choice" href="${pagePath('register-child')}" data-wizard-add>
          <span class="wizard-choice__icon">${icon('users')}</span>
          <b>Add family members</b>
          <span>Start with yourself, then parents, a spouse or children.</span>
        </a>
      </div>`,
    confirmText: 'Later',
    onConfirm: () => true
  });
  const dialog = document.querySelector('.wizard-choices')?.closest('.modal');
  // "Later" is the only way out it needs; Cancel would say the same thing.
  dialog?.querySelector('.modal__footer [data-modal-close]')?.remove();
  dialog?.querySelector('[data-wizard-upload]')?.addEventListener('click', () => {
    closeModal();
    openUpload();
  });
  dialog?.querySelector('[data-wizard-add]')?.addEventListener('click', () => closeModal());
}

import { icon, escapeHTML } from '../core/utils.js';

/**
 * Close the open dialog. It fades out (animations.css) and is removed after;
 * a dialog opened meanwhile replaces it at once, so nothing waits on this.
 */
export function closeModal() {
  const root = document.querySelector('#modal-root');
  if (!root) return;
  document.removeEventListener('keydown', onEscape);
  const open = [...root.children];
  const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !open.length) { root.replaceChildren(); return; }
  open.forEach(node => { node.classList.add('is-closing'); node.setAttribute('aria-hidden', 'true'); });
  window.setTimeout(() => open.forEach(node => node.remove()), 160);
}

function onEscape(event) {
  if (event.key === 'Escape') closeModal();
}

/**
 * formId: the main button submits that form, whose own handler checks, saves and closes the dialog.
 * aside: HTML at the left of the footer, for an action that is not about closing or confirming.
 */
export function modal({ title, body, confirmText = 'Confirm', confirmClass = 'button--primary', closeText = 'Cancel', onConfirm, formId, wide = false, aside = '' }) {
  const root = document.querySelector('#modal-root');
  const safeTitle = escapeHTML(title);
  root.innerHTML = `<div class="modal-backdrop" role="presentation"><section class="modal${formId ? ' modal--form' : ''}${wide ? ' modal--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal__header"><div><h2 id="modal-title" class="modal__title">${safeTitle}</h2></div><button class="icon-button icon-button--small" type="button" aria-label="Close dialog" data-modal-close>${icon('x')}</button></header><div class="modal__body">${body}</div><footer class="modal__footer">${aside}<button class="button" type="button" data-modal-close>${closeText}</button><button class="button ${confirmClass}" ${formId ? `type="submit" form="${formId}"` : 'type="button"'} data-modal-confirm>${confirmText}</button></footer></section></div>`;
  root.querySelectorAll('[data-modal-close]').forEach((button) => button.addEventListener('click', closeModal));
  root.querySelector('.modal-backdrop').addEventListener('click', (event) => { if (event.target === event.currentTarget) closeModal(); });
  // onConfirm returning false keeps the dialog open (a check failed, or work is still running).
  if (!formId) root.querySelector('[data-modal-confirm]').addEventListener('click', () => { if (onConfirm?.() !== false) closeModal(); });
  root.querySelector('[data-modal-close]')?.focus();
  document.removeEventListener('keydown', onEscape);
  document.addEventListener('keydown', onEscape);
}

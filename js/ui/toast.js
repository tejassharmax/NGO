import { icon, escapeHTML } from '../core/utils.js';

export function toast(title, message = 'Your changes have been saved.', type = '') {
  const root = document.querySelector('#toast-root');
  if (!root) return;
  const safeTitle = escapeHTML(title);
  const safeMsg = escapeHTML(message);
  const element = document.createElement('div');
  element.className = type === 'error' ? 'toast toast--error' : 'toast';
  element.innerHTML = `<span class="toast__icon">${icon(type === 'error' ? 'alertCircle' : 'check')}</span><div><div class="toast__title">${safeTitle}</div><div class="toast__message">${safeMsg}</div></div><button class="icon-button icon-button--small" type="button" aria-label="Dismiss notification">${icon('x')}</button>`;
  root.append(element);
  const remove = () => element.remove();
  element.querySelector('button').addEventListener('click', remove);
  window.setTimeout(remove, 4200);
}

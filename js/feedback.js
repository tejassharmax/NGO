/**
 * feedback.js
 * "Send feedback" for people testing the app before launch (Anirudh, 24 Nov 2026),
 * and the inbox where the app team reads it.
 *
 * With each message the app sends the context needed to act on it, so testers
 * are not asked "which page? which phone?": the page, app version, device,
 * screen size, theme and the last error the app hit. Who sent it and from which
 * space the server takes from the verified sign-in. Health records are never
 * attached, and nothing goes into a URL: it is a POST to our own server.
 */
import { apiFetch } from './apiClient.js';
import { modal, closeModal } from './modal.js';
import { toast } from './toast.js';
import { escapeHTML, icon } from './utils.js';
import { isFamilySpace } from './space.js';

const VIEWER_KEY = 'chm-feedback-viewer';
let lastError = null;

/** The version in the bundle's own address (index.html: js/bundle.js?v=3.21.0). */
export function appVersion(doc = document) {
  const src = [...doc.scripts].map(s => s.getAttribute('src') || '').find(s => /bundle\.js/.test(s)) || '';
  return (/[?&]v=([\w.-]+)/.exec(src) || [])[1] || 'unknown';
}

/**
 * The context sent with a message. Pure apart from what it is given, for tests.
 * The route keeps its query names but not their values beyond the first 120
 * characters, and never the page's origin.
 */
export function feedbackContext({ hash = '', version = '', userAgent = '', width = 0, height = 0, spaceType = '', online = true, theme = '', error = null, language = '' } = {}) {
  return {
    route: String(hash || '#/').slice(0, 120),
    version: String(version || 'unknown'),
    userAgent: String(userAgent).slice(0, 300),
    viewport: width && height ? `${width}x${height}` : '',
    spaceType,
    online: online ? 'yes' : 'no',
    theme,
    language: String(language || ''),
    lastError: error ? String(error.message || '').slice(0, 300) : '',
    lastErrorAt: error ? new Date(error.at).toISOString() : ''
  };
}

function currentContext() {
  return feedbackContext({
    hash: window.location.hash,
    version: appVersion(),
    userAgent: navigator.userAgent,
    width: window.innerWidth,
    height: window.innerHeight,
    spaceType: isFamilySpace() ? 'family' : 'home',
    online: navigator.onLine,
    theme: document.body.classList.contains('theme-dark') ? 'dark' : 'light',
    language: navigator.language,
    error: lastError
  });
}

function rememberError(message) {
  if (!message) return;
  lastError = { message: String(message), at: Date.now() };
}

function openFeedbackDialog() {
  const body = `
    <form class="feedback-form" data-feedback-form novalidate>
      <label class="field"><span class="field__label">What is it about?</span>
        <select class="select" name="type">
          <option value="bug">Something isn't working</option>
          <option value="idea">An idea or a wish</option>
          <option value="other">Something else</option>
        </select>
      </label>
      <label class="field"><span class="field__label">Tell us what happened *</span>
        <textarea class="input feedback-form__message" name="message" rows="5" maxlength="2000" required placeholder="What did you do, what did you expect, and what happened instead?"></textarea>
      </label>
      <p class="feedback-form__error" data-feedback-error role="alert" hidden></p>
      <p class="feedback-form__note">${icon('shield')}We also send the page you're on, the app version and your device type, so we can find the problem. No health records are sent.</p>
    </form>`;
  modal({
    title: 'Send feedback',
    body,
    confirmText: 'Send',
    onConfirm: () => {
      send();
      return false;
    }
  });
  document.querySelector('[data-feedback-form] textarea')?.focus();
}

async function send() {
  const form = document.querySelector('[data-feedback-form]');
  if (!form) return;
  const button = document.querySelector('[data-modal-confirm]');
  const error = form.querySelector('[data-feedback-error]');
  const message = form.message.value.trim();
  if (!message) {
    error.textContent = 'Write a few words about what happened.';
    error.hidden = false;
    form.message.focus();
    return;
  }
  error.hidden = true;
  if (button) { button.disabled = true; button.textContent = 'Sending…'; }
  try {
    const res = await apiFetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: form.type.value, message, context: currentContext() })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Your feedback could not be sent. Please try again.');
    closeModal();
    toast('Thank you', 'Your feedback has reached the Ayusha team.');
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    if (button) { button.disabled = false; button.textContent = 'Send'; }
  }
}

/** Whether this account may read feedback (asked once per tab after sign-in). */
export function canViewFeedback() {
  try { return sessionStorage.getItem(VIEWER_KEY) === 'yes'; } catch (e) { return false; }
}

export async function loadFeedbackAccess() {
  try {
    const res = await apiFetch('/api/feedback/access');
    const out = await res.json().catch(() => ({}));
    sessionStorage.setItem(VIEWER_KEY, out.canView ? 'yes' : 'no');
    return !!out.canView;
  } catch (e) {
    return false;
  }
}

const TYPE_LABELS = { bug: 'Not working', idea: 'Idea', other: 'Other' };

function when(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function itemHTML(f) {
  const c = f.context || {};
  const details = [
    ['Page', c.route], ['App version', c.version], ['Space', `${f.spaceName || f.space || ''}${c.spaceType ? ` (${c.spaceType})` : ''}`],
    ['Screen', c.viewport], ['Theme', c.theme], ['Online', c.online], ['Language', c.language], ['Device', c.userAgent],
    ['Last error', c.lastError ? `${c.lastError}${c.lastErrorAt ? ` (${when(c.lastErrorAt)})` : ''}` : '']
  ].filter(([, v]) => v);
  return `<article class="feedback-item ${f.status === 'done' ? 'is-done' : ''}">
    <header class="feedback-item__head">
      <span class="feedback-item__type feedback-item__type--${escapeHTML(f.type || 'other')}">${escapeHTML(TYPE_LABELS[f.type] || 'Other')}</span>
      <span class="feedback-item__who">${escapeHTML(f.email || '')}${f.role ? ` · ${escapeHTML(f.role)}` : ''}</span>
      <time class="feedback-item__when">${escapeHTML(when(f.createdAt))}</time>
      <button type="button" class="button button--sm ${f.status === 'done' ? '' : 'button--ghost'}" data-feedback-status="${escapeHTML(f.id)}" data-next="${f.status === 'done' ? 'new' : 'done'}">${f.status === 'done' ? 'Reopen' : 'Mark done'}</button>
    </header>
    <p class="feedback-item__message">${escapeHTML(f.message || '')}</p>
    <dl class="feedback-item__context">${details.map(([k, v]) => `<div><dt>${escapeHTML(k)}</dt><dd>${escapeHTML(v)}</dd></div>`).join('')}</dl>
  </article>`;
}

/** Fill the inbox page (router.js draws its frame). */
export async function loadFeedbackInbox() {
  const box = document.querySelector('[data-feedback-inbox]');
  if (!box) return;
  box.innerHTML = '<p class="feedback-inbox__empty">Loading feedback…</p>';
  try {
    const res = await apiFetch('/api/feedback');
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Could not load feedback.');
    const items = Array.isArray(out.items) ? out.items : [];
    const open = items.filter(f => f.status !== 'done').length;
    box.innerHTML = items.length
      ? `<p class="feedback-inbox__count">${items.length} message${items.length === 1 ? '' : 's'}, ${open} open</p>${items.map(itemHTML).join('')}`
      : '<p class="feedback-inbox__empty">No feedback yet. Messages sent with "Send feedback" will appear here.</p>';
  } catch (err) {
    box.innerHTML = `<p class="feedback-inbox__empty">${escapeHTML(err.message)}</p>`;
  }
}

let ready = false;

/** Event handlers (call once). */
export function initFeedback() {
  if (ready) return;
  ready = true;
  window.addEventListener('error', e => rememberError(e && (e.message || (e.error && e.error.message))));
  window.addEventListener('unhandledrejection', e => rememberError(e && e.reason && (e.reason.message || String(e.reason))));
  document.addEventListener('click', async event => {
    if (event.target.closest('[data-feedback-open]')) {
      event.preventDefault();
      openFeedbackDialog();
      return;
    }
    const status = event.target.closest('[data-feedback-status]');
    if (status) {
      status.disabled = true;
      const res = await apiFetch(`/api/feedback/${encodeURIComponent(status.dataset.feedbackStatus)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: status.dataset.next })
      }).catch(() => null);
      if (!res || !res.ok) toast('Not changed', 'That change could not be saved. Please try again.');
      loadFeedbackInbox();
    }
  });
}

/**
 * feedback.js
 * Feedback from people testing the app before launch (Anirudh, 24 Nov 2026).
 *
 * "Send feedback" opens the team's Google Form ("Ayusha Health Feedback",
 * responses in a Google Sheet) inside the app, with the context already
 * filled in from the sign-in and the page, so testers only write what
 * happened: email, space, page, app version, device and the last error.
 *
 * When something breaks on a page (an uncaught error), a notice slides in at
 * the top offering to report it, with the error already in the form.
 *
 * The form is embedded, so its address is not in the address bar or browser
 * history; it goes only to Google, which holds the responses. It carries no
 * health data: no member names, and person IDs and query values are removed.
 */
import { getSession } from '../core/session.js';

const FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdywxcizSzYG_HVxAtVDrHozuWYE_CbaaMriO8eJgsKJdGoRw/viewform';
const FIELDS = {
  about: 'entry.259815930',
  page: 'entry.1837478964',
  version: 'entry.653355074',
  device: 'entry.765450810',
  lastError: 'entry.663334118',
  email: 'entry.1716729956',
  space: 'entry.1535148107'
};
const ABOUT_BUG = "Something isn't working";

let lastError = null;

/** The version in the bundle's own address (index.html: js/bundle.js?v=3.23.0). */
export function appVersion(doc = document) {
  const src = [...doc.scripts].map(s => s.getAttribute('src') || '').find(s => /bundle\.js/.test(s)) || '';
  return (/[?&]v=([\w.-]+)/.exec(src) || [])[1] || 'unknown';
}

/** Person IDs (FM-4631, CH-1234, HR-…) and email addresses, removed from text that goes into the form. */
export function scrubForLink(text) {
  return String(text || '')
    .replace(/[^\s@()<>\[\],;:"']+@[^\s@()<>\[\],;:"']+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b(?:FM|CH|HR|GR|AP|DOC)-[\w-]+/gi, '[id]');
}

/** "#/child-profile?id=FM-4631" -> "#/child-profile": the page only. */
export function pageOnly(hash) {
  return scrubForLink(String(hash || '#/').split('?')[0]).slice(0, 80) || '#/';
}

/** "Chrome 156 · Windows · 977x800 · dark", from the user agent and screen. */
export function deviceSummary({ userAgent = '', width = 0, height = 0, theme = '', online = true } = {}) {
  const ua = String(userAgent);
  const browser = (/(Edg|OPR|Firefox|Chrome|Safari)\/(\d+)/.exec(ua) || [])
    .slice(1, 3).join(' ').replace(/^Edg/, 'Edge').replace(/^OPR/, 'Opera');
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os, width && height ? `${width}x${height}` : '', theme, online ? '' : 'offline'].filter(Boolean).join(' · ');
}

/**
 * The pre-filled form address. Pure, for tests.
 * @param {{hash?: string, version?: string, device?: string, error?: {message: string}|null, email?: string, space?: string, bug?: boolean, embedded?: boolean}} context
 */
export function feedbackFormUrl({ hash = '', version = '', device = '', error = null, email = '', space = '', bug = false, embedded = false } = {}) {
  const params = new URLSearchParams({ usp: 'pp_url' });
  if (bug) params.set(FIELDS.about, ABOUT_BUG);
  params.set(FIELDS.page, pageOnly(hash));
  params.set(FIELDS.version, String(version || 'unknown'));
  if (device) params.set(FIELDS.device, device);
  if (error && error.message) params.set(FIELDS.lastError, scrubForLink(error.message).slice(0, 200));
  if (email) params.set(FIELDS.email, String(email).slice(0, 120));
  if (space) params.set(FIELDS.space, String(space).slice(0, 80));
  if (embedded) params.set('embedded', 'true');
  return `${FORM_URL}?${params.toString()}`;
}

/**
 * Errors worth offering a report for. Leaves out noise that is not the app's
 * fault or carries nothing to act on: browser extensions, cross-site scripts
 * ("Script error."), a cancelled request, a dropped connection, ResizeObserver.
 */
export function isReportable({ message = '', filename = '' } = {}, origin = '') {
  const m = String(message || '');
  if (!m || m === 'Script error.' || m === 'Script error') return false;
  if (/ResizeObserver loop|AbortError|The (?:user|operation) aborted|Failed to fetch|NetworkError|Load failed|network error/i.test(m)) return false;
  if (filename && origin && !String(filename).startsWith(origin)) return false; // an extension or another site's script
  return true;
}

function currentContext({ bug = false } = {}) {
  const session = getSession() || {};
  return {
    hash: window.location.hash,
    version: appVersion(),
    device: deviceSummary({
      userAgent: navigator.userAgent,
      width: window.innerWidth,
      height: window.innerHeight,
      theme: document.body.classList.contains('theme-dark') ? 'dark' : 'light',
      online: navigator.onLine
    }),
    error: lastError,
    email: session.email || '',
    space: session.ngo || '',
    bug,
    embedded: true
  };
}

function closeForm() {
  document.querySelector('[data-feedback-frame]')?.remove();
  document.removeEventListener('keydown', onEscape);
}

function onEscape(event) {
  if (event.key === 'Escape') closeForm();
}

/** The form inside the app, over the page. */
export function openFeedbackForm({ bug = false } = {}) {
  closeForm();
  hideErrorNotice();
  const box = document.createElement('div');
  box.className = 'feedback-frame';
  box.setAttribute('data-feedback-frame', '');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', bug ? 'Report a problem' : 'Send feedback');
  box.innerHTML = `
    <div class="feedback-frame__panel">
      <header class="feedback-frame__head">
        <div>
          <h2>${bug ? 'Report a problem' : 'Send feedback'}</h2>
          <p>The page, app version and your device are filled in for us. No health records are sent.</p>
        </div>
        <button type="button" class="icon-button" data-feedback-close aria-label="Close">✕</button>
      </header>
      <iframe class="feedback-frame__form" title="Ayusha Health feedback form" loading="eager" referrerpolicy="no-referrer"></iframe>
    </div>`;
  box.querySelector('iframe').src = feedbackFormUrl(currentContext({ bug }));
  box.addEventListener('click', event => {
    if (event.target === box || event.target.closest('[data-feedback-close]')) closeForm();
  });
  document.body.appendChild(box);
  document.addEventListener('keydown', onEscape);
  box.querySelector('[data-feedback-close]').focus();
}

/* ---------- The "something broke" notice ---------- */

const NOTICE_GAP_MS = 60 * 1000;
let lastNoticeAt = 0;
const noticed = new Set();

function hideErrorNotice() {
  document.querySelector('[data-error-notice]')?.remove();
}

/** Show the notice for an error, at most once a minute and once per message. */
export function offerBugReport(message) {
  const key = String(message || '').slice(0, 160);
  const now = Date.now();
  if (noticed.has(key) || now - lastNoticeAt < NOTICE_GAP_MS) return;
  if (document.querySelector('[data-feedback-frame]')) return;
  noticed.add(key);
  lastNoticeAt = now;
  hideErrorNotice();
  const notice = document.createElement('div');
  notice.className = 'error-notice';
  notice.setAttribute('data-error-notice', '');
  notice.setAttribute('role', 'alert');
  notice.innerHTML = `
    <span class="error-notice__text"><b>Well, that wasn't supposed to happen.</b> Something on this page broke. Tell us in one line and we'll fix it.</span>
    <button type="button" class="button button--primary button--sm" data-error-report>Report it</button>
    <button type="button" class="error-notice__close" data-error-dismiss aria-label="Dismiss">✕</button>`;
  notice.querySelector('[data-error-report]').addEventListener('click', () => openFeedbackForm({ bug: true }));
  notice.querySelector('[data-error-dismiss]').addEventListener('click', hideErrorNotice);
  document.body.appendChild(notice);
  window.setTimeout(() => { if (notice.isConnected) notice.classList.add('is-leaving'); }, 14000);
  window.setTimeout(() => notice.remove(), 14500);
}

/* ---------- Sent on its own, without anyone pressing "Report it" ---------- */

const MAX_LOGGED_PER_PAGE_LOAD = 10;
let sendErrorLog = null; // set by initFeedback: posts an entry to /api/client-errors
const logged = new Set();

/** What the app sends about a crash: the error and where, nothing about anyone's records. Pure, for tests. */
export function errorLogEntry({ message = '', hash = '', version = '', device = '' } = {}) {
  return {
    message: scrubForLink(message).slice(0, 300),
    page: pageOnly(hash),
    version: String(version || 'unknown'),
    device: String(device || '').slice(0, 120)
  };
}

function logError(message) {
  const key = String(message).slice(0, 160);
  if (logged.has(key) || logged.size >= MAX_LOGGED_PER_PAGE_LOAD) return;
  logged.add(key);
  const entry = errorLogEntry({
    message,
    hash: window.location.hash,
    version: appVersion(),
    device: deviceSummary({ userAgent: navigator.userAgent, width: window.innerWidth, height: window.innerHeight, online: navigator.onLine })
  });
  if (!sendErrorLog) return;
  Promise.resolve()
    .then(() => sendErrorLog(entry))
    .catch(() => { /* never let reporting an error cause another */ });
}

function onError(message, filename) {
  if (!message) return;
  lastError = { message: String(message), at: Date.now() };
  if (!isReportable({ message, filename }, window.location.origin)) return;
  logError(message);
  offerBugReport(message);
}

let ready = false;

/**
 * Event handlers (call once).
 * @param {{sendErrorLog?: (entry: object) => Promise<any>}} [options] how crashes reach the server
 */
export function initFeedback({ sendErrorLog: send = null } = {}) {
  if (ready) return;
  ready = true;
  sendErrorLog = send;
  window.addEventListener('error', e => {
    // A failed image or script load is an error event on an element, not code that broke.
    if (!e || e.target !== window && !(e instanceof ErrorEvent)) return;
    onError(e.message || (e.error && e.error.message), e.filename);
  });
  window.addEventListener('unhandledrejection', e => {
    const reason = e && e.reason;
    onError(reason && (reason.message || String(reason)), '');
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-feedback-open]')) return;
    event.preventDefault();
    openFeedbackForm();
  });
}

/**
 * feedback.js
 * "Send feedback" for people testing the app before launch (Anirudh, 24 Nov 2026).
 * Opens the team's Google Form ("Ayusha Health Feedback", responses in a Google
 * Sheet) with the context already filled in, so testers only write what
 * happened: the page, the app version, the device and the last error.
 *
 * What goes into the link is kept free of personal data, because a link can end
 * up in browser history and logs: no email (the form collects the verified
 * Google email itself), no names, and person IDs and query values are removed
 * from the page.
 */
const FORM_URL = 'https://docs.google.com/forms/d/18I8eJWBfEuyXIB3VTviSwVT_RiRqUtCTfpbggBwQSAQ/viewform';
const FIELDS = {
  page: 'entry.1837478964',
  version: 'entry.653355074',
  device: 'entry.765450810',
  lastError: 'entry.663334118'
};

let lastError = null;

/** The version in the bundle's own address (index.html: js/bundle.js?v=3.22.0). */
export function appVersion(doc = document) {
  const src = [...doc.scripts].map(s => s.getAttribute('src') || '').find(s => /bundle\.js/.test(s)) || '';
  return (/[?&]v=([\w.-]+)/.exec(src) || [])[1] || 'unknown';
}

/** Person IDs (FM-4631, CH-1234, HR-…) and email addresses, removed from text that goes into a link. */
export function scrubForLink(text) {
  return String(text || '')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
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

/** The pre-filled form address. Pure, for tests. */
export function feedbackFormUrl({ hash = '', version = '', device = '', error = null } = {}) {
  const params = new URLSearchParams({ usp: 'pp_url' });
  params.set(FIELDS.page, pageOnly(hash));
  params.set(FIELDS.version, String(version || 'unknown'));
  if (device) params.set(FIELDS.device, device);
  if (error && error.message) params.set(FIELDS.lastError, scrubForLink(error.message).slice(0, 200));
  return `${FORM_URL}?${params.toString()}`;
}

function rememberError(message) {
  if (message) lastError = { message: String(message), at: Date.now() };
}

function openFeedbackForm() {
  const url = feedbackFormUrl({
    hash: window.location.hash,
    version: appVersion(),
    device: deviceSummary({
      userAgent: navigator.userAgent,
      width: window.innerWidth,
      height: window.innerHeight,
      theme: document.body.classList.contains('theme-dark') ? 'dark' : 'light',
      online: navigator.onLine
    }),
    error: lastError
  });
  window.open(url, '_blank', 'noopener,noreferrer');
}

let ready = false;

/** Event handlers (call once). */
export function initFeedback() {
  if (ready) return;
  ready = true;
  window.addEventListener('error', e => rememberError(e && (e.message || (e.error && e.error.message))));
  window.addEventListener('unhandledrejection', e => rememberError(e && e.reason && (e.reason.message || String(e.reason))));
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-feedback-open]')) return;
    event.preventDefault();
    openFeedbackForm();
  });
}

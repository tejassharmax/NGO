/**
 * appUpdate.js
 * "A new version is ready" (Tejas, 25 Nov 2026). After a deploy, tabs that are
 * already open keep running the old app until they reload, and may hit bugs
 * that are already fixed. Every few minutes, and when the tab comes back into
 * view, the app asks the server which version it serves (/api/version). When
 * it differs from the one running, a notice offers "Refresh". It never reloads
 * on its own: someone may be halfway through typing a record.
 */
import { appVersion } from '../account/feedback.js';

const CHECK_EVERY_MS = 5 * 60 * 1000;
let timer = null;
let offered = '';

/** True when the server serves a different version than the one running. Pure, for tests. */
export function isNewer(running, served) {
  return !!served && !!running && running !== 'unknown' && served !== running;
}

function offer(version) {
  if (offered === version || document.querySelector('[data-update-notice]')) return;
  offered = version;
  const notice = document.createElement('div');
  notice.className = 'update-notice';
  notice.setAttribute('data-update-notice', '');
  notice.setAttribute('role', 'status');
  notice.innerHTML = `
    <span class="update-notice__text"><b>A new version of Ayusha is ready.</b> Refresh to get the latest fixes. Your saved records stay as they are.</span>
    <button type="button" class="button button--primary button--sm" data-update-refresh>Refresh</button>
    <button type="button" class="update-notice__close" data-update-dismiss aria-label="Later">✕</button>`;
  notice.querySelector('[data-update-refresh]').addEventListener('click', () => window.location.reload());
  notice.querySelector('[data-update-dismiss]').addEventListener('click', () => notice.remove());
  document.body.appendChild(notice);
}

async function check() {
  if (document.hidden) return;
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return;
    const { version } = await res.json();
    if (isNewer(appVersion(), version)) offer(version);
  } catch (e) {
    /* offline: try again next time */
  }
}

export function initUpdateCheck() {
  if (timer) return;
  timer = window.setInterval(check, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}

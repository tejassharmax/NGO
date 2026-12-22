/**
 * yourData.js
 * Settings → "Your data": where this space's records live in its own Google
 * account (Sheets, Drive folder) and the daily full backup saved to that Drive.
 * An Admin can also save a backup now. The server does the work
 * (js/server/spaceBackup.js, /api/data/backup).
 *
 * "Delete my space" is a future item and is not offered here.
 */

import { apiFetch } from '../core/apiClient.js';
import { icon, escapeHTML } from '../core/utils.js';
import { toast } from '../ui/toast.js';
import { isAdmin } from '../ui/reveal.js';

/**
 * @param {{label: string, url: string}[]} sheets the space's workbooks (links that exist)
 */
export function yourDataCardHTML(sheets = []) {
  // A server without the backup API (window.__AYUSHA_LEGACY_SERVER) gets no card.
  if (typeof window !== 'undefined' && window.__AYUSHA_LEGACY_SERVER) return '';
  const links = sheets.filter(s => s && s.url)
    .map(s => `<li><a href="${escapeHTML(s.url)}" target="_blank" rel="noopener">${escapeHTML(s.label)} ↗</a></li>`).join('');
  return `<div class="card gemini-card your-data-card" id="your-data" data-your-data-card>
    <div class="gemini-card__head"><b>${icon('shield')}Your data</b></div>
    <p class="gemini-card__text">Your records stay in your own Google account. Each day a full copy is also saved as a file in your Google Drive, so you always have everything, even if you stop using Ayusha. Aadhaar and insurance numbers in that copy show only the last four digits; the full numbers are in your sheets.</p>
    ${links ? `<ul class="your-data-card__links">${links}<li data-your-data-folder hidden></li></ul>` : '<ul class="your-data-card__links"><li data-your-data-folder hidden></li></ul>'}
    <p class="your-data-card__status" data-your-data-status>Checking the last backup…</p>
    <div class="your-data-card__actions" data-your-data-actions hidden>
      <button type="button" class="button button--sm" data-your-data-backup>${icon('download')}Back up now</button>
    </div>
  </div>`;
}

function whenText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function render(card, s) {
  const status = card.querySelector('[data-your-data-status]');
  const folder = card.querySelector('[data-your-data-folder]');
  const actions = card.querySelector('[data-your-data-actions]');
  const folderUrl = s.backupFolderUrl || s.documentsFolderUrl;
  if (folder && folderUrl) {
    folder.innerHTML = `<a href="${escapeHTML(folderUrl)}" target="_blank" rel="noopener">${s.backupFolderUrl ? 'Backups folder in Google Drive' : 'Documents folder in Google Drive'} ↗</a>`;
    folder.hidden = false;
  }
  if (!s.connected) {
    status.textContent = 'Connect Google above to start daily backups to your Drive.';
    actions.hidden = true;
    return;
  }
  let text = s.lastBackupAt ? `Last backup: ${whenText(s.lastBackupAt)}. The newest ${s.keep || 30} are kept.` : 'No backup yet. The first one is saved within a day.';
  if (s.lastBackupError && (!s.lastBackupAt || s.lastBackupError.at > s.lastBackupAt)) text += ' The last attempt did not finish; it will try again.';
  status.textContent = text;
  if (s.lastBackupFileUrl) {
    status.insertAdjacentHTML('beforeend', ` <a href="${escapeHTML(s.lastBackupFileUrl)}" target="_blank" rel="noopener">Open the file ↗</a>`);
  }
  actions.hidden = !(s.canBackUp && isAdmin());
}

async function load(card) {
  try {
    const r = await apiFetch('/api/data/backup');
    const body = await r.json();
    if (!r.ok) throw new Error(body.error);
    render(card, body);
  } catch (e) {
    card.querySelector('[data-your-data-status]').textContent = 'The backup status could not be loaded. Refresh to try again.';
  }
}

export function initYourDataCard() {
  const card = document.querySelector('[data-your-data-card]');
  if (!card) return;
  load(card);
  card.addEventListener('click', async e => {
    const btn = e.target.closest('[data-your-data-backup]');
    if (!btn) return;
    btn.disabled = true;
    const label = btn.innerHTML;
    btn.textContent = 'Saving…';
    try {
      const r = await apiFetch('/api/data/backup', { method: 'POST' });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || 'Please try again later.');
      toast('Backup saved', 'A full copy is in your Google Drive.', 'success');
      await load(card);
    } catch (err) {
      toast('Backup not saved', err.message || 'Please try again later.');
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  });
}

/**
 * geminiConnect.js
 * The "Ask Ayusha" card in Settings: a family connects its own Gemini, so Ask
 * Ayusha runs on the family's own Google account and free daily allowance
 * instead of one shared key (backlog US-AI-501).
 *
 * Google offers no "sign in and allow this app to use your Gemini" screen for
 * other apps, so the family creates a key in Google AI Studio and pastes it
 * here once. The server checks it with Google, stores it encrypted, and never
 * sends it back: the page only ever shows its last four characters.
 */

import { apiFetch } from '../core/apiClient.js';
import { getSession } from '../core/session.js';
import { escapeHTML, icon } from '../core/utils.js';
import { modal, closeModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';

const AI_STUDIO_KEYS = 'https://aistudio.google.com/apikey';

const isAdmin = () => ((getSession() || {}).role || 'Admin') === 'Admin';

async function status() {
  const res = await apiFetch('/api/assistant/status');
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

function cardHTML(s) {
  const admin = isAdmin();
  if (s.connected) {
    return `
      <div class="gemini-card__head">
        <b>${icon('sparkles')} Ask Ayusha</b>
        <span class="badge badge--success">Gemini connected</span>
      </div>
      <p class="gemini-card__text">Ask Ayusha uses your own Gemini, on the Google account whose key ends in <b>••••${escapeHTML(s.hint || '')}</b>.</p>
      ${admin ? `<button type="button" class="button button--danger-outline button--sm" data-gemini-disconnect>${icon('trash')} Disconnect Gemini</button>` : ''}`;
  }
  return `
    <div class="gemini-card__head">
      <b>${icon('sparkles')} Ask Ayusha</b>
      <span class="badge badge--neutral">${s.usesSharedKey ? 'Test key in use' : 'Not connected'}</span>
    </div>
    <p class="gemini-card__text">Ask questions about your family's records, such as how each test changed since last year. Ask Ayusha runs on your own Gemini from Google, which is free for everyday use.</p>
    ${admin
      ? `<button type="button" class="button button--primary button--sm" data-gemini-connect>${icon('sparkles')} Connect Gemini</button>`
      : '<p class="gemini-card__text gemini-card__text--muted">Your space’s Admin can connect Gemini here.</p>'}`;
}

/** Fill the card on the Settings page (called after the page renders). */
export async function initGeminiCard() {
  const card = document.querySelector('[data-gemini-card]');
  if (!card) return;
  try {
    const s = await status();
    if (!s.canConnect) return; // Not offered for this space (children's homes)
    card.innerHTML = cardHTML(s);
    card.hidden = false;
    // Arrived from Ask Ayusha's "Connect in Settings".
    if (/[?&]section=ask-ayusha\b/.test(window.location.hash)) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (e) {
    card.hidden = true;
  }
}

function dialogHTML() {
  return `
    <div class="modal-backdrop" role="presentation">
      <section class="modal gemini-connect" role="dialog" aria-modal="true" aria-labelledby="gemini-connect-title">
        <header class="modal__header">
          <h2 id="gemini-connect-title" class="modal__title">Connect your Gemini</h2>
          <button class="icon-button icon-button--small" type="button" aria-label="Close" data-gemini-close>${icon('x')}</button>
        </header>
        <div class="modal__body" data-gemini-body>
          <p class="gemini-connect__lead">Ask Ayusha will use your own Gemini from Google. Your family's questions then use your own free daily allowance, not anyone else's.</p>
          <ol class="gemini-steps">
            <li>
              <b>Get your Gemini key from Google</b>
              <span>Open Google AI Studio, sign in with your Google account, and create a key. It is free.</span>
              <a class="button button--ghost button--sm" href="${AI_STUDIO_KEYS}" target="_blank" rel="noopener noreferrer">${icon('external')} Open Google AI Studio</a>
            </li>
            <li>
              <b>Paste the key here</b>
              <div class="gemini-key-row">
                <label class="sr-only" for="gemini-key-input">Gemini key</label>
                <input id="gemini-key-input" class="input" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your key" data-gemini-key />
                <button type="button" class="button button--ghost button--sm" data-gemini-paste>Paste</button>
              </div>
              <span>It is checked with Google and stored locked. Only its last four characters are shown again.</span>
            </li>
            <li>
              <b>Confirm you understand</b>
              <label class="gemini-consent">
                <input type="checkbox" data-gemini-consent />
                <span>On Google's free tier, Google may use what Ask Ayusha sends to improve its products, and people at Google may read it. ID numbers, phone numbers, email addresses and home addresses are removed before anything is sent.</span>
              </label>
            </li>
          </ol>
          <p class="gemini-connect__error" role="alert" data-gemini-error hidden></p>
        </div>
        <footer class="modal__footer" data-gemini-footer>
          <button class="button" type="button" data-gemini-close>Cancel</button>
          <button class="button button--primary" type="button" data-gemini-submit>Connect Gemini</button>
        </footer>
      </section>
    </div>`;
}

function openConnectDialog() {
  const root = document.querySelector('#modal-root');
  root.innerHTML = dialogHTML();
  const dialog = root.querySelector('.gemini-connect');
  const input = dialog.querySelector('[data-gemini-key]');
  const error = dialog.querySelector('[data-gemini-error]');
  const submit = dialog.querySelector('[data-gemini-submit]');
  const showError = text => { error.textContent = text; error.hidden = !text; };

  root.querySelectorAll('[data-gemini-close]').forEach(b => b.addEventListener('click', closeModal));
  root.querySelector('.modal-backdrop').addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });
  input.addEventListener('input', () => showError(''));

  dialog.querySelector('[data-gemini-paste]').addEventListener('click', async () => {
    try {
      input.value = (await navigator.clipboard.readText()).trim();
      showError('');
    } catch (e) {
      input.focus();
      showError('Your browser did not allow pasting from here. Click the box and press Ctrl+V (or long-press and Paste on a phone).');
    }
  });

  submit.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) return showError('Paste your Gemini key first.');
    if (!dialog.querySelector('[data-gemini-consent]').checked) return showError('Tick the box to confirm you understand.');
    submit.disabled = true;
    submit.textContent = 'Checking with Google…';
    showError('');
    try {
      const res = await apiFetch('/api/assistant/connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, consent: true })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'The key could not be connected. Please try again.');
      input.value = '';
      dialog.querySelector('[data-gemini-body]').innerHTML = `
        <div class="gemini-connect__done">
          <span class="gemini-connect__tick" aria-hidden="true">${icon('check')}</span>
          <p><b>Gemini connected</b></p>
          <p>Ask Ayusha now uses your own Gemini (key ending ••••${escapeHTML(data.hint || '')}). Open it from the top of any page.</p>
        </div>`;
      dialog.querySelector('[data-gemini-footer]').innerHTML = '<button class="button button--primary" type="button" data-gemini-done>Done</button>';
      dialog.querySelector('[data-gemini-done]').addEventListener('click', () => window.location.reload());
    } catch (err) {
      submit.disabled = false;
      submit.textContent = 'Connect Gemini';
      showError(err.message);
    }
  });
  input.focus();
}

function confirmDisconnect() {
  modal({
    title: 'Disconnect Gemini?',
    body: '<p>Ask Ayusha will stop working for everyone in this space until Gemini is connected again. Your records and past conversations are not affected.</p>',
    confirmText: 'Disconnect',
    confirmClass: 'button--danger',
    onConfirm: async () => {
      try {
        const res = await apiFetch('/api/assistant/connection', { method: 'DELETE' });
        if (!res.ok) throw new Error();
        window.location.reload();
      } catch (e) {
        toast('Could not disconnect', 'Please try again.');
      }
    }
  });
}

/** Wire up the card's buttons (event delegation; call once). */
export function initGeminiConnectActions() {
  document.addEventListener('click', event => {
    if (event.target.closest('[data-gemini-connect]')) openConnectDialog();
    if (event.target.closest('[data-gemini-disconnect]')) confirmDisconnect();
  });
}

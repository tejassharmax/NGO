/**
 * signup.js
 * A Google account with no space yet gets its own family space while signing in
 * (startFamilySpace, called by auth.js). Two kinds of people are asked first:
 *   on a family's list    open that family, or start their own space
 *   an old invite link    /app?invite=CODE: join that family, or name a new one
 * Also the name a family sees for its space (renameSpace).
 * The server (js/server/signup.js) does every check; this only collects input.
 */

import { modal, closeModal } from '../ui/modal.js';
import { escapeHTML, icon } from '../core/utils.js';
import { toast } from '../ui/toast.js';
import { apiFetch } from '../core/apiClient.js';
import { rememberSpaceType, spaceName } from '../core/space.js';

const INVITE_KEY = 'ayusha_invite_code';

/** Keep ?invite=CODE from an invite link until the person signs in. */
export function rememberInviteFromUrl() {
  try {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('invite');
    if (!code) return;
    sessionStorage.setItem(INVITE_KEY, code.slice(0, 20));
    url.searchParams.delete('invite');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch (e) { }
}

export function rememberedCode() {
  try { return sessionStorage.getItem(INVITE_KEY) || ''; } catch (e) { return ''; }
}

function forgetCode() {
  try { sessionStorage.removeItem(INVITE_KEY); } catch (e) { }
}

async function post(path, token, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

/**
 * Give this account a family space: its own, unless a choice says which family to open.
 * @param {{join?: string, own?: boolean}} [choice]
 * @returns {Promise<{error?: string, families?: {name: string, label: string}[]}>} {} when done;
 *   families when this person is on a list and has to choose first
 */
export async function startFamilySpace(token, choice = {}) {
  const r = await post('/api/signup', token, choice);
  if (r.status === 201) return {};
  if (r.body.code === 'listed') return { families: r.body.families };
  return { error: r.body.error || 'Your family space could not be created. Please try again.' };
}

function errorLine() {
  return '<p data-signup-error role="alert" style="display:none; color:var(--color-danger); font-size:13px; margin:6px 0 0;"></p>';
}

/** Wire a dialog step: run(form, showError) returns a promise; the button waits for it. */
function stepDialog({ title, body, confirmText, run }) {
  modal({
    title,
    body: `<form id="signup-form" class="upload-form" novalidate>${body}${errorLine()}</form>`,
    confirmText,
    onConfirm: () => {
      const form = document.querySelector('#signup-form');
      const error = form.querySelector('[data-signup-error]');
      const field = form.querySelector('input');
      const showError = text => { error.textContent = text; error.style.display = 'block'; if (field) field.setAttribute('aria-invalid', 'true'); };
      const confirm = form.closest('.modal')?.querySelector('[data-modal-confirm]');
      if (confirm) confirm.disabled = true;
      error.style.display = 'none';
      if (field) field.removeAttribute('aria-invalid');
      Promise.resolve(run(form, showError))
        .catch(() => showError('No connection. Please try again.'))
        .finally(() => { if (confirm) confirm.disabled = false; });
      return false;
    }
  });
  const form = document.querySelector('#signup-form');
  form?.addEventListener('submit', e => { e.preventDefault(); form.closest('.modal')?.querySelector('[data-modal-confirm]')?.click(); });
  const input = form?.querySelector('input');
  input?.addEventListener('input', () => input.removeAttribute('aria-invalid'));
  input?.focus();
}

function done(name, kind, signInAgain) {
  forgetCode();
  closeModal();
  toast(kind === 'join' ? `You joined ${name}` : 'Your space is ready', 'Signing you in…', 'success');
  window.setTimeout(signInAgain, 600);
}

const codeField = () => `
  <label class="field">
    <span class="field__label">Invite code</span>
    <input class="input" name="code" maxlength="32" value="${escapeHTML(rememberedCode())}" placeholder="For example K7QM-3XPA" autocomplete="off" autocapitalize="characters" spellcheck="false">
  </label>`;

const nameField = () => `
  <label class="field">
    <span class="field__label">Family name</span>
    <input class="input" name="familyName" maxlength="60" placeholder="For example: Sharma Family, Pune" required autocomplete="off">
  </label>`;

/** The pencil beside the greeting: the name becomes a box right there. Enter or the tick saves, Esc or the X puts it back. */
export function renameSpace(refresh) {
  const title = document.querySelector('[data-rename-space]').closest('h1');
  const form = document.createElement('form');
  form.className = 'space-rename';
  form.innerHTML = `<span>${escapeHTML(title.textContent.split(',')[0])},</span>
    <input name="familyName" maxlength="60" value="${escapeHTML(spaceName())}" aria-label="Family name" autocomplete="off" spellcheck="false">
    <span class="space-rename__buttons">
      <button class="icon-button icon-button--small" type="submit" aria-label="Save name">${icon('check')}</button>
      <button class="icon-button icon-button--small" type="button" aria-label="Keep the old name">${icon('x')}</button>
    </span>
    <p role="alert"></p>`;
  const [input, save, cancel] = form.elements;
  const error = form.querySelector('p');
  const putBack = () => { form.replaceWith(title); title.querySelector('button').focus(); };
  cancel.addEventListener('click', putBack);
  form.addEventListener('keydown', e => { if (e.key === 'Escape') putBack(); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (input.value.trim() === spaceName()) return putBack();
    save.disabled = true;
    error.textContent = '';
    const r = await apiFetch('/api/space/name', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: input.value }) }).catch(() => null);
    const body = await r?.json().catch(() => null);
    if (r?.ok) { rememberSpaceType('family', body.name); return refresh(); }
    error.textContent = body?.error || (r ? 'The name could not be changed. Please try again.' : 'No connection. Please try again.');
    save.disabled = false;
    input.focus();
  });
  title.replaceWith(form);
  input.select();
}

/** Someone on a family's list: open that family, or start their own space. */
function chooseSpaceStep(token, families, signInAgain) {
  const option = (value, title, text, checked = '') => `
    <label class="report-reading__option">
      <input type="radio" name="join" value="${escapeHTML(value)}" ${checked}>
      <span><b>${escapeHTML(title)}</b><small>${text}</small></span>
    </label>`;
  stepDialog({
    title: 'You are part of a family here',
    confirmText: 'Continue',
    body: `<fieldset class="report-reading">
      <legend class="field__label">Your Google account is on a family's list. Where do you want to go?</legend>
      ${families.map((f, i) => option(f.name, `Open ${f.label}`, 'See and add to the records your family keeps.', i ? '' : 'checked')).join('')}
      ${option('', 'Start my own family space', 'New and separate. Nobody in that family sees it.')}
    </fieldset>`,
    run: async (form, showError) => {
      const join = new FormData(form).get('join');
      const { error } = await startFamilySpace(token, join ? { join } : { own: true });
      if (error) return showError(error);
      done(families.find(f => f.name === join)?.label, join ? 'join' : 'family', signInAgain);
    }
  });
}

/**
 * Show the right dialog after a sign-in was refused.
 * @param {{email?: string, signupToken?: string|null, signupError?: string, families?: object[]}} res from loginWithGoogle
 * @param {() => void} signInAgain runs the Google sign-in again
 */
export async function showAccessDenied(res, signInAgain) {
  if (res.signupToken && res.families) return chooseSpaceStep(res.signupToken, res.families, signInAgain);
  if (!res.signupToken || res.signupError) {
    modal({
      title: 'Sign-in not finished',
      body: `<p style="font-size:14px; margin:0;">${escapeHTML(res.signupError || `${res.email || 'This account'} could not be signed in. Please try again.`)}</p>`,
      confirmText: 'Try another account',
      onConfirm: () => { window.location.reload(); }
    });
    return;
  }
  const token = res.signupToken;

  stepDialog({
    title: 'Use your invite code',
    confirmText: 'Continue',
    body: `
      <p style="font-size:13.5px; color:var(--color-text-muted); margin:0 0 14px;">
        <b style="color:var(--color-text);">${escapeHTML(res.email || '')}</b> is not part of a space yet. Continue with your code, or clear it to start your own family space.
      </p>
      ${codeField()}
      <p style="font-size:12px; color:var(--color-text-muted); margin:12px 0 0;">Part of a children's home? Ask your home's admin to add this email instead.</p>`,
    run: async (form, showError) => {
      const code = String(new FormData(form).get('code') || '').trim();
      if (!code) {
        const { error, families } = await startFamilySpace(token);
        if (families) return chooseSpaceStep(token, families, signInAgain);
        return error ? showError(error) : done('', 'family', signInAgain);
      }
      const r = await post('/api/signup/check', token, { code });
      if (r.status !== 200) return showError(r.body.error || 'That invite code is not right.');
      if (r.body.kind === 'join') return joinStep(token, code, r.body.familyName, signInAgain);
      return familyStep(token, code, signInAgain);
    }
  });
}

function joinStep(token, code, familyName, signInAgain) {
  stepDialog({
    title: `Join ${familyName}`,
    confirmText: 'Join family',
    body: `<p style="font-size:14px; margin:0;">You were invited to <b>${escapeHTML(familyName)}</b>. You will see the family's health records, reports and appointments.</p>`,
    run: async (form, showError) => {
      const r = await post('/api/signup', token, { code });
      if (r.status === 201) return done(r.body.name, 'join', signInAgain);
      showError(r.body.error || 'You could not be added. Please try again.');
    }
  });
}

function familyStep(token, code, signInAgain) {
  stepDialog({
    title: 'Name your family',
    confirmText: 'Create space',
    body: `
      <p style="font-size:13.5px; color:var(--color-text-muted); margin:0 0 14px;">This creates your own family space. You will be its admin, and can add family members and reports straight away.</p>
      ${nameField()}`,
    run: async (form, showError) => {
      const familyName = String(new FormData(form).get('familyName') || '').trim();
      if (familyName.length < 2) return showError('Please enter a name for your family space.');
      const r = await post('/api/signup', token, { code, familyName });
      if (r.status === 201) return done(r.body.name, 'family', signInAgain);
      showError(r.body.error || 'Your space could not be created. Please try again.');
    }
  });
}

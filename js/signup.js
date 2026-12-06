/**
 * signup.js
 * What someone sees when their Google account has no space yet: either
 * "Create your family's space" with an invite code (when sign-up is open), or
 * the plain "not authorized" message. The server (js/server/signup.js) does
 * every check; this only collects the family name and code.
 */

import { modal, closeModal } from './modal.js';
import { escapeHTML } from './utils.js';
import { toast } from './toast.js';

async function signupOpen() {
  try {
    const res = await fetch('/api/signup/status', { cache: 'no-store' });
    return res.ok && (await res.json()).open === true;
  } catch (e) {
    return false;
  }
}

function deniedBody(email) {
  return `<div style="text-align:center; padding:12px 8px;">
      <p style="font-size:15px; color:var(--color-text); margin:0 0 10px; font-weight:600;">This Google account does not have access yet.</p>
      <p style="font-size:13px; color:var(--color-text-muted); margin:0 0 12px;">A children's home adds its staff itself. Ask your home's admin to add this email.</p>
      <div style="padding:10px; background:var(--color-bg-alt); border:1px solid var(--color-border); border-radius:6px; font-size:12px;">Signed in as <code>${escapeHTML(email || '')}</code></div>
    </div>`;
}

/**
 * Show the right dialog after a sign-in was refused.
 * @param {{email?: string, signupToken?: string|null}} res from loginWithGoogle
 * @param {() => void} signInAgain runs the Google sign-in again
 */
export async function showAccessDenied(res, signInAgain) {
  const canSignUp = !!res.signupToken && await signupOpen();
  if (!canSignUp) {
    modal({
      title: 'No access yet',
      body: deniedBody(res.email),
      confirmText: 'Try another account',
      onConfirm: () => { window.location.reload(); }
    });
    return;
  }

  modal({
    title: 'Create your family’s space',
    body: `
      <form id="signup-form" class="upload-form" novalidate>
        <p style="font-size:13.5px; color:var(--color-text-muted); margin:0 0 14px;">
          <b style="color:var(--color-text);">${escapeHTML(res.email || '')}</b> has no space yet. With an invite code you can create one for your family now. You will be its admin, and can add family members and reports straight away.
        </p>
        <label class="field">
          <span class="field__label">Family name *</span>
          <input class="input" name="familyName" maxlength="60" placeholder="For example: Sharma Family, Pune" required autocomplete="off">
        </label>
        <label class="field">
          <span class="field__label">Invite code *</span>
          <input class="input" name="code" maxlength="64" required autocomplete="off" spellcheck="false">
        </label>
        <p data-signup-error role="alert" style="display:none; color:var(--color-danger); font-size:13px; margin:4px 0 0;"></p>
        <p style="font-size:12px; color:var(--color-text-muted); margin:12px 0 0;">Part of a children's home? Don't create a space: ask your home's admin to add this email.</p>
      </form>`,
    confirmText: 'Create space',
    onConfirm: () => {
      const form = document.querySelector('#signup-form');
      const error = form.querySelector('[data-signup-error]');
      const showError = text => { error.textContent = text; error.style.display = 'block'; };
      const data = new FormData(form);
      const familyName = String(data.get('familyName') || '').trim();
      const code = String(data.get('code') || '').trim();
      if (familyName.length < 2) { showError('Please enter a name for your family space.'); return false; }
      if (!code) { showError('Please enter your invite code.'); return false; }
      const confirm = form.closest('.modal')?.querySelector('[data-modal-confirm]');
      if (confirm) confirm.disabled = true;
      error.style.display = 'none';
      fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${res.signupToken}` },
        body: JSON.stringify({ familyName, code })
      }).then(async r => {
        const body = await r.json().catch(() => ({}));
        if (confirm) confirm.disabled = false;
        if (r.status === 201) {
          closeModal();
          toast('Your space is ready', `${body.name}: signing you in…`, 'success');
          window.setTimeout(signInAgain, 600);
          return;
        }
        showError(body.error || 'Your space could not be created. Please try again.');
      }).catch(() => {
        if (confirm) confirm.disabled = false;
        showError('No connection. Please try again.');
      });
      return false;
    }
  });
}

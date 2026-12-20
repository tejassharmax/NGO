/**
 * invites.js
 * Settings → "Invite people", for a family's Admin. Two kinds of invite:
 *   Add someone to my family   one person joins this space (Admin or Staff)
 *   Invite another family      up to 10 families each start their own space
 * Each invite is a short code and a link (/app?invite=CODE), valid 7 days,
 * and can be cancelled. The server (js/server/invites.js) makes and checks them.
 */

import { apiFetch } from '../core/apiClient.js';
import { icon, escapeHTML, formatDate } from '../core/utils.js';
import { toast } from '../ui/toast.js';
import { isFamilySpace } from '../core/space.js';
import { isAdmin } from '../ui/reveal.js';

export function invitesCardHTML() {
  if (!isFamilySpace() || !isAdmin()) return '';
  return `<div class="card gemini-card invites-card" id="invite-people" data-invites-card>
    <div class="gemini-card__head"><b>${icon('users')}Invite people</b></div>
    <p class="gemini-card__text">Add someone to this family, so they see the same records, or invite another family to start their own space. Each invite works for 7 days.</p>
    <div class="invites-card__actions">
      <label class="invites-card__role"><span class="sr-only">Their role</span>
        <select class="select" data-invite-role>
          <option value="Staff">Can view and add records</option>
          <option value="Admin">Admin: can also invite and delete</option>
        </select>
      </label>
      <button type="button" class="button button--primary button--sm" data-invite-create="join">${icon('plus')}Add someone to my family</button>
      <button type="button" class="button button--sm" data-invite-create="family">${icon('send')}Invite another family</button>
    </div>
    <div data-invites-list><p class="invites-card__empty">Loading invites…</p></div>
  </div>`;
}

function inviteLink(code) {
  return `${window.location.origin}/app?invite=${encodeURIComponent(code)}`;
}

function rowHTML(inv) {
  const what = inv.kind === 'join'
    ? `Joins this family as ${inv.role === 'Admin' ? 'Admin' : 'a member'}`
    : `Another family starts their own space · ${inv.uses} of ${inv.maxUses} used`;
  return `<li class="invites-card__row">
    <div class="invites-card__code"><b>${escapeHTML(inv.code)}</b><small>${escapeHTML(what)} · until ${escapeHTML(formatDate(inv.expiresAt) || '')}</small></div>
    <div class="invites-card__row-actions">
      <button type="button" class="button button--sm" data-invite-share="${escapeHTML(inv.code)}" data-invite-kind="${inv.kind}">${icon('send')}Share</button>
      <button type="button" class="icon-button icon-button--small tooltip" data-tooltip="Cancel invite" aria-label="Cancel invite ${escapeHTML(inv.code)}" data-invite-revoke="${escapeHTML(inv.code)}">${icon('x')}</button>
    </div>
  </li>`;
}

async function load(card) {
  const list = card.querySelector('[data-invites-list]');
  try {
    const r = await apiFetch('/api/invites');
    const body = await r.json();
    if (!r.ok) throw new Error(body.error);
    list.innerHTML = body.invites.length
      ? `<ul class="invites-card__list">${body.invites.map(rowHTML).join('')}</ul>`
      : '<p class="invites-card__empty">No open invites.</p>';
  } catch (e) {
    list.innerHTML = '<p class="invites-card__empty">Invites could not be loaded. Refresh to try again.</p>';
  }
}

function shareText(code, kind) {
  return kind === 'join'
    ? `Join our family on Ayusha Health, where we keep our health records and reports. Open ${inviteLink(code)} and sign in with Google. Code: ${code}`
    : `Keep your family's health records and lab reports in one place with Ayusha Health. Open ${inviteLink(code)}, sign in with Google and create your family's space. Code: ${code}`;
}

/** Share sheet on phones, copy to clipboard elsewhere. */
async function share(code, kind) {
  const text = shareText(code, kind);
  if (navigator.share) {
    try { await navigator.share({ title: 'Ayusha Health invite', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Invite copied', 'Paste it into WhatsApp, SMS or email.', 'success');
  } catch (e) {
    toast('Your invite code', code);
  }
}

export function initInvitesCard() {
  const card = document.querySelector('[data-invites-card]');
  if (!card) return;
  load(card);
  card.addEventListener('click', async e => {
    const create = e.target.closest('[data-invite-create]');
    const shareBtn = e.target.closest('[data-invite-share]');
    const revoke = e.target.closest('[data-invite-revoke]');
    if (create) {
      create.disabled = true;
      try {
        const kind = create.dataset.inviteCreate;
        const role = card.querySelector('[data-invite-role]').value;
        const r = await apiFetch('/api/invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, role }) });
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || 'The invite could not be made.');
        await load(card);
        await share(body.code, kind);
      } catch (err) {
        toast('Invite not made', err.message || 'Please try again.');
      } finally {
        create.disabled = false;
      }
    } else if (shareBtn) {
      share(shareBtn.dataset.inviteShare, shareBtn.dataset.inviteKind);
    } else if (revoke) {
      revoke.disabled = true;
      const r = await apiFetch(`/api/invites/${encodeURIComponent(revoke.dataset.inviteRevoke)}`, { method: 'DELETE' }).catch(() => null);
      if (r && r.ok) toast('Invite cancelled', 'That code no longer works.');
      else toast('Not cancelled', 'Please try again.');
      load(card);
    }
  });
}

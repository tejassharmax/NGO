/**
 * campEntry.js
 * Medical camp entry for children's homes (US-INST-102): pick the camp date,
 * clinic and doctor once, then fill one row per child. Saving goes through the
 * normal saveGrowthRecord / saveHealthRecord (the same path as the checkup
 * form), only for rows with data, after a confirm summary. Row-to-record
 * rules and range checks live in campMapping.js.
 *
 * Keyboard: Tab moves across a row, Enter and the arrow keys move down the
 * same column. Inputs are 44px tall so the grid works on a tablet.
 */

import { icon, escapeHTML, pagePath } from './utils.js';
import { heading } from './ui.js';
import { getChildren, getLastClinicDoctor, saveGrowthRecord, saveHealthRecord, syncWithServer } from './storage.js';
import { modal } from './modal.js';
import { toast } from './toast.js';
import { mapCamp, rowHasData } from './campMapping.js';

const COLUMNS = [
  { key: 'height', label: 'Height (cm)', mode: 'decimal', width: 92 },
  { key: 'weight', label: 'Weight (kg)', mode: 'decimal', width: 92 },
  { key: 'bp', label: 'BP', mode: 'text', width: 92, placeholder: '110/70' },
  { key: 'pulse', label: 'Pulse', mode: 'numeric', width: 80 },
  { key: 'dental', label: 'Dental', mode: 'text', width: 150 },
  { key: 'eye', label: 'Eye / vision', mode: 'text', width: 150 },
  { key: 'hb', label: 'Hb (g/dL)', mode: 'decimal', width: 84 },
  { key: 'notes', label: 'Notes', mode: 'text', width: 200 }
];

const todayISO = () => new Date().toISOString().slice(0, 10);

export function campEntryContent() {
  const children = getChildren();
  const last = getLastClinicDoctor();
  const rows = children.map((c, i) => `
    <tr data-camp-row="${i}" data-child-id="${escapeHTML(c.id)}" data-child-name="${escapeHTML(c.name || '')}">
      <th scope="row" class="camp-grid__name">${escapeHTML(c.name || 'Unnamed')}</th>
      ${COLUMNS.map(col => `<td><input class="input camp-grid__input" data-camp-col="${col.key}" type="text" inputmode="${col.mode}" autocomplete="off" enterkeyhint="next" aria-label="${escapeHTML(col.label)} for ${escapeHTML(c.name || 'child')}" ${col.placeholder ? `placeholder="${col.placeholder}"` : ''}></td>`).join('')}
      <td class="camp-grid__problem" data-camp-problem role="alert"></td>
    </tr>`).join('');

  const body = children.length
    ? `<section class="card camp" id="camp-entry">
        <div class="camp__shared">
          <label class="field"><span class="field__label">Camp date</span><input class="input" id="camp-date" type="date" value="${todayISO()}" max="${todayISO()}"></label>
          <label class="field"><span class="field__label">Clinic</span><input class="input" id="camp-clinic" type="text" maxlength="120" value="${escapeHTML(last.clinicName)}" autocomplete="off"></label>
          <label class="field"><span class="field__label">Doctor</span><input class="input" id="camp-doctor" type="text" maxlength="120" value="${escapeHTML(last.doctorName)}" autocomplete="off"></label>
        </div>
        <div class="data-table-wrap camp__scroll">
          <table class="data-table camp-grid">
            <thead><tr><th scope="col" class="camp-grid__name">Child</th>${COLUMNS.map(c => `<th scope="col" style="min-width:${c.width}px">${c.label}</th>`).join('')}<th scope="col"><span class="sr-only">Check</span></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <footer class="camp__footer">
          <span class="camp__count" id="camp-count" aria-live="polite">No rows filled in yet</span>
          <button class="button button--primary" type="button" id="camp-review" disabled>${icon('check')}Review and save</button>
        </footer>
      </section>`
    : `<section class="card camp"><p style="margin:0; color:var(--color-text-muted);">Add children first, then enter the camp results here.</p></section>`;

  return `${heading('Medical camp entry', 'Enter the camp results for every child on one screen. Empty rows are skipped.', `<a class="button" href="${pagePath('children')}">Back to children</a>`)}${body}`;
}

/* ─── page behaviour (wired once; acts only while the grid is on screen) ─── */

function readRows() {
  return [...document.querySelectorAll('#camp-entry [data-camp-row]')].map(tr => {
    const row = { childId: tr.dataset.childId, childName: tr.dataset.childName };
    tr.querySelectorAll('[data-camp-col]').forEach(input => { row[input.dataset.campCol] = input.value; });
    return row;
  });
}

function readShared() {
  return {
    date: document.querySelector('#camp-date')?.value || todayISO(),
    clinicName: document.querySelector('#camp-clinic')?.value || '',
    doctorName: document.querySelector('#camp-doctor')?.value || ''
  };
}

function refreshCount() {
  const filled = readRows().filter(rowHasData).length;
  const label = document.querySelector('#camp-count');
  const button = document.querySelector('#camp-review');
  if (label) label.textContent = filled ? `${filled} ${filled === 1 ? 'child' : 'children'} with results` : 'No rows filled in yet';
  if (button) button.disabled = !filled;
}

function showProblems(invalid) {
  document.querySelectorAll('#camp-entry [data-camp-row]').forEach((tr, i) => {
    const hit = invalid.find(x => x.index === i);
    tr.classList.toggle('camp-grid__row--invalid', !!hit);
    const cell = tr.querySelector('[data-camp-problem]');
    if (cell) cell.textContent = hit ? hit.problems.join('. ') : '';
  });
}

async function save(plan, shared) {
  const button = document.querySelector('#camp-review');
  if (button) button.disabled = true;
  try {
    plan.growth.forEach(r => saveGrowthRecord({ ...r }));
    plan.health.forEach(r => saveHealthRecord({ ...r }));
    await syncWithServer();
    toast('Camp saved', `${plan.rows} ${plan.rows === 1 ? 'checkup' : 'checkups'} saved for ${shared.date} and syncing to Google Sheets.`);
    window.location.hash = pagePath('children');
  } catch (error) {
    console.error('Camp save failed', error);
    toast('Could not finish', 'Some rows may be saved on this device. Open the children list to check, then try again.');
    if (button) button.disabled = false;
  }
}

function review() {
  const shared = readShared();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(shared.date)) { toast('Choose the camp date', 'The date is needed before saving.'); return; }
  const plan = mapCamp(readRows(), shared);
  showProblems(plan.invalid);
  if (plan.invalid.length) {
    toast('Fix the highlighted rows', `${plan.invalid.length} ${plan.invalid.length === 1 ? 'row has' : 'rows have'} a value outside the usual range.`);
    document.querySelector('.camp-grid__row--invalid')?.scrollIntoView({ block: 'center' });
    return;
  }
  if (!plan.rows) return;
  const noun = plan.rows === 1 ? 'checkup' : 'checkups';
  modal({
    title: `Save ${plan.rows} ${noun}?`,
    body: `<p style="margin:0 0 8px;">Camp on <b>${escapeHTML(shared.date)}</b>${shared.clinicName ? ` at <b>${escapeHTML(shared.clinicName)}</b>` : ''}${shared.doctorName ? ` with <b>${escapeHTML(shared.doctorName)}</b>` : ''}.</p>
      <ul style="margin:0; padding-left:18px; color:var(--color-text-muted);"><li>${plan.growth.length} checkup and growth ${plan.growth.length === 1 ? 'record' : 'records'}</li><li>${plan.health.length} haemoglobin ${plan.health.length === 1 ? 'record' : 'records'}</li></ul>
      <p style="margin:8px 0 0; font-size:12.5px; color:var(--color-text-muted);">A child who already has a checkup on this date is updated, not duplicated.</p>`,
    confirmText: `Save ${plan.rows} ${noun}`,
    onConfirm: () => { save(plan, shared); }
  });
}

let wired = false;
export function initCampEntry() {
  if (wired) return;
  wired = true;
  document.addEventListener('input', (event) => {
    if (event.target.closest?.('#camp-entry [data-camp-row]')) refreshCount();
  });
  document.addEventListener('click', (event) => {
    if (event.target.closest('#camp-review')) review();
  });
  document.addEventListener('keydown', (event) => {
    const input = event.target.closest?.('.camp-grid__input');
    if (!input) return;
    const down = event.key === 'Enter' || event.key === 'ArrowDown';
    const up = event.key === 'ArrowUp';
    if (!down && !up) return;
    const row = input.closest('[data-camp-row]');
    const next = down ? row.nextElementSibling : row.previousElementSibling;
    const target = next?.querySelector(`[data-camp-col="${input.dataset.campCol}"]`);
    event.preventDefault();
    if (target) { target.focus(); target.select(); }
  });
}

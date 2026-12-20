/**
 * batchUpload.js
 * "Upload reports" for a family: choose several PDFs or photos at once, the
 * app reads whose report each one is, and the person confirms before anything
 * is saved (US-ONB-603, 604, 605; 28 Nov 2026 meeting).
 *
 * Step 1  choose files (up to MAX_FILES) and a category
 * Step 2  each file is read in the browser (reportReader.js); the name, age
 *         and sex in its header are matched to a family member
 *         (reportPerson.js), or offered as a new member
 * Step 3  the person checks every row, then Save creates the new members
 *         once each and saves every file with the normal family upload
 *
 * Nothing is saved before Save. A file that cannot be read is still listed,
 * with the person to choose by hand. Test values are not read here: that
 * stays in the one-report upload, which opens the blood test form to check
 * them.
 */

import { modal, closeModal } from '../ui/modal.js';
import { escapeHTML, icon, todayLocal } from '../core/utils.js';
import { toast } from '../ui/toast.js';
import { getChildren, updateChild, usedPersonIds } from '../core/storage.js';
import { familyCategoryOptions, RELATIONS } from '../core/space.js';
import { fileProblem } from '../ui/filePicker.js';
import { readReportText } from './reportReader.js';
import { readPerson, matchMember, nameKey } from './reportPerson.js';
import { newPersonId } from '../core/personId.js';
import { autoSyncChildToGoogleSheets } from '../google/googleSheetsSync.js';
import { autoSyncToGoogleDocs } from '../google/googleDocsSync.js';

export const MAX_FILES = 20;
const NEW = '__new__';

function titleFromFile(name) {
  return String(name || 'Report').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Report';
}

function personSummary(p) {
  if (!p || (!p.name && p.age === null && !p.sex)) return 'No name found on the report';
  return [p.name, p.age !== null ? `${p.age} yrs` : '', p.sex].filter(Boolean).join(' · ');
}

function memberOptions(members, selected) {
  return members.map(m => `<option value="${escapeHTML(m.id)}" ${m.id === selected ? 'selected' : ''}>${escapeHTML(m.name)}</option>`).join('');
}

function rowHTML(item, i, members) {
  const p = item.person;
  const choice = item.match ? item.match.member.id : (p.name ? NEW : '');
  const matchNote = item.match
    ? `<span class="batch-row__note">${item.match.how === 'exact' ? 'Matched' : 'Looks like'} ${escapeHTML(item.match.member.name)}</span>`
    : '';
  return `
    <div class="batch-row" data-batch-row="${i}">
      <div class="batch-row__head">
        <span class="batch-row__icon" aria-hidden="true">${icon('file')}</span>
        <div class="batch-row__file">
          <b>${escapeHTML(item.file.name)}</b>
          <small>${item.readError ? 'Could not be read. Choose the person below.' : `Read: ${escapeHTML(personSummary(p))}`}</small>
        </div>
      </div>
      <div class="batch-row__fields">
        <label class="field"><span class="field__label">Title</span>
          <input class="input" name="title" value="${escapeHTML(titleFromFile(item.file.name))}" maxlength="80" required></label>
        <label class="field"><span class="field__label">Whose report</span>
          <select class="select" name="who" required>
            <option value="" ${choice ? '' : 'selected'}>Choose…</option>
            ${memberOptions(members, choice)}
            <option value="${NEW}" ${choice === NEW ? 'selected' : ''}>New family member…</option>
          </select>${matchNote}</label>
      </div>
      <div class="batch-row__new" data-new-fields ${choice === NEW ? '' : 'hidden'}>
        <label class="field"><span class="field__label">Full name</span>
          <input class="input" name="newName" value="${escapeHTML(p.name || '')}" maxlength="60"></label>
        <label class="field"><span class="field__label">Relation to you</span>
          <select class="select" name="relation"><option value="">Choose…</option>${RELATIONS.map(r => `<option>${r}</option>`).join('')}</select></label>
        <label class="field"><span class="field__label">Gender</span>
          <select class="select" name="gender"><option value="">Choose…</option>${['Male', 'Female', 'Other'].map(g => `<option ${g === p.sex ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        <label class="field"><span class="field__label">Date of birth${p.dob ? '' : ' (optional)'}</span>
          <input class="input" type="date" name="dob" value="${escapeHTML(p.dob || '')}">
          ${!p.dob && p.age !== null ? `<small class="batch-row__note">The report says ${p.age} years</small>` : ''}</label>
      </div>
    </div>`;
}

function chooseStep() {
  return `
    <form id="batch-upload-form" class="upload-form" novalidate>
      <div class="field file-pick" data-batch-pick>
        <span class="field__label">Reports</span>
        <input class="file-pick__input" type="file" id="batch-files" name="files" accept=".jpg,.jpeg,.png,.pdf" multiple>
        <label class="file-pick__zone" for="batch-files" data-batch-zone>
          <span class="file-pick__icon">${icon('upload')}</span>
          <span class="file-pick__text"><b>Choose reports</b> or drag them here</span>
          <span class="file-pick__hint">Up to ${MAX_FILES} PDFs or photos, 15 MB each</span>
        </label>
        <ul class="batch-chosen" data-batch-chosen></ul>
        <p class="file-pick__error" data-batch-error role="alert" hidden></p>
      </div>
      <label class="field">
        <span class="field__label">Category</span>
        <select class="select" name="docType">${familyCategoryOptions()}</select>
      </label>
      <p style="font-size:12.5px; color:var(--color-text-muted); margin:8px 0 0;">The app reads each report on this device to find whose it is. You check everything before it is saved.</p>
    </form>`;
}

/**
 * Open the dialog.
 * @param {{saveReport: (file: File, meta: object, opts: object) => Promise<boolean>, onDone?: () => void}} deps
 *   saveReport is app.js's family upload (Drive first, then the record).
 */
export function openBatchUpload({ saveReport, onDone = () => window.dispatchEvent(new Event('ayusha:refresh-page')) }) {
  let files = [];
  let items = null; // set after reading
  let busy = false;

  modal({
    title: 'Upload reports',
    body: chooseStep(),
    confirmText: 'Continue',
    onConfirm: () => {
      if (busy) return false;
      if (!items) { readAll(); return false; }
      saveAll();
      return false;
    }
  });

  const dialog = document.querySelector('#batch-upload-form')?.closest('.modal');
  const confirmBtn = dialog?.querySelector('[data-modal-confirm]');
  const form = () => dialog.querySelector('#batch-upload-form');
  const input = dialog.querySelector('#batch-files');
  const zone = dialog.querySelector('[data-batch-zone]');
  const errorBox = dialog.querySelector('[data-batch-error]');

  function setFiles(list) {
    const chosen = Array.from(list || []);
    const problems = [];
    const ok = [];
    chosen.forEach(f => {
      const why = fileProblem(f);
      if (why) problems.push(`${f.name}: ${why}`);
      else if (!files.concat(ok).some(x => x.name === f.name && x.size === f.size)) ok.push(f);
    });
    files = files.concat(ok);
    if (files.length > MAX_FILES) {
      problems.push(`Only ${MAX_FILES} reports at a time. The first ${MAX_FILES} are kept.`);
      files = files.slice(0, MAX_FILES);
    }
    errorBox.textContent = problems.join(' ');
    errorBox.hidden = !problems.length;
    dialog.querySelector('[data-batch-chosen]').innerHTML = files.map((f, i) =>
      `<li><span>${icon('file')}${escapeHTML(f.name)}</span><button type="button" class="file-pick__remove" data-batch-remove="${i}" aria-label="Remove ${escapeHTML(f.name)}">${icon('x')}</button></li>`).join('');
    input.value = '';
  }

  input.addEventListener('change', () => setFiles(input.files));
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('is-dragging'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('is-dragging'); }));
  zone.addEventListener('drop', e => setFiles(e.dataTransfer && e.dataTransfer.files));
  dialog.addEventListener('click', e => {
    const rm = e.target.closest('[data-batch-remove]');
    if (rm) { files.splice(+rm.dataset.batchRemove, 1); setFiles([]); }
  });

  async function readAll() {
    if (!files.length) {
      errorBox.textContent = 'Choose at least one report.';
      errorBox.hidden = false;
      return;
    }
    const docType = new FormData(form()).get('docType');
    busy = true;
    confirmBtn.disabled = true;
    const members = getChildren();
    const found = [];
    for (let i = 0; i < files.length; i++) {
      confirmBtn.textContent = `Reading ${i + 1} of ${files.length}…`;
      const file = files[i];
      let person = { name: '', age: null, sex: '', dob: '' };
      let readError = false;
      try {
        const { text } = await readReportText(file);
        person = readPerson(text);
      } catch (err) {
        readError = true;
      }
      found.push({ file, person, readError, match: matchMember(person, members) });
    }
    items = found;
    busy = false;
    confirmBtn.disabled = false;
    confirmBtn.textContent = `Save ${items.length} report${items.length === 1 ? '' : 's'}`;
    form().innerHTML = `
      <input type="hidden" name="docType" value="${escapeHTML(docType)}">
      <p style="font-size:13px; color:var(--color-text-muted); margin:0 0 12px;">Check whose report each one is. New family members are added once, even if several reports name them.</p>
      <div class="batch-rows">${items.map((it, i) => rowHTML(it, i, members)).join('')}</div>
      <p class="file-pick__error" data-batch-error role="alert" hidden></p>`;
    form().addEventListener('change', e => {
      const sel = e.target.closest('select[name="who"]');
      if (sel) sel.closest('[data-batch-row]').querySelector('[data-new-fields]').hidden = sel.value !== NEW;
    });
  }

  function collectRows() {
    const rows = [];
    const problems = [];
    form().querySelectorAll('[data-batch-row]').forEach(row => {
      const i = +row.dataset.batchRow;
      const get = n => (row.querySelector(`[name="${n}"]`)?.value || '').trim();
      const r = { item: items[i], title: get('title') || titleFromFile(items[i].file.name), who: get('who') };
      if (!r.who) problems.push(`Choose whose report "${items[i].file.name}" is.`);
      if (r.who === NEW) {
        r.newMember = { name: get('newName'), relation: get('relation'), gender: get('gender'), dob: get('dob') };
        if (r.newMember.name.length < 2) problems.push(`Enter the name for "${items[i].file.name}".`);
        else if (!r.newMember.relation || !r.newMember.gender) {
          const missing = [!r.newMember.relation && 'relation', !r.newMember.gender && 'gender'].filter(Boolean).join(' and ');
          problems.push(`Choose the ${missing} of ${r.newMember.name}.`);
        }
      }
      rows.push(r);
    });
    return { rows, problems };
  }

  async function saveAll() {
    const { rows, problems } = collectRows();
    const box = form().querySelector('[data-batch-error]');
    if (problems.length) {
      box.textContent = problems[0];
      box.hidden = false;
      return;
    }
    busy = true;
    confirmBtn.disabled = true;

    // New members, once per name.
    const created = new Map();
    for (const r of rows.filter(x => x.newMember)) {
      const key = nameKey(r.newMember.name);
      if (!created.has(key)) created.set(key, createMember(r.newMember));
      r.member = created.get(key);
    }
    const members = getChildren();
    rows.filter(r => !r.newMember).forEach(r => { r.member = members.find(m => m.id === r.who); });

    let saved = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      confirmBtn.textContent = `Saving ${i + 1} of ${rows.length}…`;
      const docType = form().querySelector('[name="docType"]').value;
      const ok = await saveReport(r.item.file, { title: r.title, childName: r.member.name, childId: r.member.id, docType }, { reload: false, quiet: true })
        .catch(() => false);
      if (ok) saved++;
    }
    busy = false;
    closeModal();
    const added = created.size ? ` ${created.size} new family member${created.size === 1 ? '' : 's'} added.` : '';
    if (saved === rows.length) toast('Reports saved', `${saved} report${saved === 1 ? '' : 's'} saved.${added}`, 'success');
    else toast('Some reports were not saved', `${saved} of ${rows.length} saved.${added} Try the others again in a moment.`);
    window.setTimeout(onDone, 600);
  }
}

/** Add a family member from a report, with the same fields the member form saves. */
function createMember({ name, relation, gender, dob }) {
  const id = newPersonId(usedPersonIds(), { family: true });
  const member = {
    id, name, email: '', gender, blood: '', father: '', mother: '', phone: '', address: '',
    notes: 'Added from an uploaded report.', registeredDate: todayLocal(),
    status: 'Active', dob: dob || '', idNumber: '', height: '', weight: '', medicalConditions: '',
    allergies: '', medications: '', dentalRemarks: '', hygieneIndex: '', emergencyContact: '',
    emergencyPhone: '', hospitalName: '', relation
  };
  updateChild(member);
  try { autoSyncChildToGoogleSheets(member); autoSyncToGoogleDocs(); } catch (e) { }
  return member;
}

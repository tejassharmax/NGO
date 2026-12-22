/**
 * reportReading.js
 * "Read the values from this report": the choice in the upload dialogs, the
 * progress window while a report is read, and filling the person's blood test
 * form with what was found.
 *
 * Nothing is saved from here. The values go into the blood test form on the
 * person's Checkups & tests tab, marked for checking, and are saved only when
 * the person presses Save there: the same path, and the same Google Sheet
 * columns, as values typed by hand.
 */

import { readReportText } from './reportReader.js';
import { parseBloodReport, isBloodCountName } from './bloodReportParser.js';
import { parseLabResults } from './labReportParser.js';
import { setLabRows } from './labResultsForm.js';
import { getChildren } from '../core/storage.js';
import { apiFetch } from '../core/apiClient.js';
import { escapeHTML, pagePath } from '../core/utils.js';
import { closeModal } from '../ui/modal.js';

const PREFILL_KEY = 'chm-report-prefill';

/** Upload categories that hold blood test results. */
export function isBloodReportType(docType) {
  return /lab report|cbc|blood|medical report/i.test(String(docType || ''));
}

/** Form field id (after the "prof-" prefix) for each value the reader finds. */
const FIELD_IDS = {
  hemoglobin: 'blood-hb',
  wbc: 'blood-wbc',
  platelets: 'blood-platelets',
  rbc: 'blood-rbc',
  pcv: 'blood-pcv',
  neutrophil: 'blood-neutrophil',
  lymphocytes: 'blood-lymphocytes',
  eosinophils: 'blood-eosinophils',
  monocytes: 'blood-monocytes',
  basophils: 'blood-basophils',
  plateletsAdequacy: 'blood-platelets-adequacy',
  rbcMorphology: 'blood-rbc-morph',
  wbcMorphology: 'blood-wbc-morph'
};

const FIELD_COUNT = Object.keys(FIELD_IDS).length;

/** The choice shown in the upload dialogs when the category is a blood or lab report. */
export function readingChoiceHTML(docType) {
  const show = isBloodReportType(docType);
  return `
    <fieldset class="report-reading" data-report-reading ${show ? '' : 'hidden'}>
      <legend class="field__label">Blood test values</legend>
      <label class="report-reading__option">
        <input type="radio" name="valuesEntry" value="type" checked>
        <span><b>I'll type the values myself</b><small>Add them later on the Checkups &amp; tests tab.</small></span>
      </label>
      <label class="report-reading__option">
        <input type="radio" name="valuesEntry" value="read">
        <span><b>Read the values from this report</b> <em class="badge badge--blue">Beta</em><small>The values are filled in for you to check before saving. Nothing is saved until you press Save.</small></span>
      </label>
    </fieldset>`;
}

/** Show the choice only for blood and lab report categories. */
export function initReadingChoiceToggle() {
  document.addEventListener('change', event => {
    const select = event.target.closest('#profile-doc-upload-form [name="docType"], #direct-doc-form [name="docType"]');
    if (!select) return;
    const fieldset = select.form && select.form.querySelector('[data-report-reading]');
    if (!fieldset) return;
    const show = isBloodReportType(select.value);
    fieldset.hidden = !show;
    if (!show) fieldset.querySelector('input[value="type"]').checked = true;
  });
}

/** True when the dialog asked for the values to be read. */
export function wantsReading(form) {
  const fieldset = form && form.querySelector('[data-report-reading]');
  return !!(fieldset && !fieldset.hidden && fieldset.querySelector('input[value="read"]')?.checked);
}

function progressWindow(fileName) {
  document.querySelector('#report-reading-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'report-reading-overlay';
  overlay.className = 'report-reading-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'report-reading-title');
  overlay.innerHTML = `
    <div class="card report-reading-overlay__card">
      <h2 id="report-reading-title">Reading the report…</h2>
      <p class="report-reading-overlay__file">${escapeHTML(fileName || '')}</p>
      <div class="progress"><div class="progress__bar" data-reading-bar style="width:5%"></div></div>
      <p class="report-reading-overlay__status" data-reading-status aria-live="polite">Getting ready</p>
      <p class="report-reading-overlay__note">This stays on your device. A photo can take up to a minute.</p>
    </div>`;
  document.body.appendChild(overlay);
  const bar = overlay.querySelector('[data-reading-bar]');
  const status = overlay.querySelector('[data-reading-status]');
  return {
    update({ stage, page, pages, progress }) {
      let pct = 5;
      let text = 'Getting ready';
      if (stage === 'pdf') { pct = 10 + Math.round(((page || 1) / (pages || 1)) * 30); text = `Reading page ${page} of ${pages}`; }
      if (stage === 'loading') { pct = 15; text = 'Loading the text recogniser (first time only)'; }
      if (stage === 'ocr') {
        const done = ((page || 1) - 1 + (progress || 0)) / (pages || 1);
        pct = 20 + Math.round(done * 75);
        text = pages > 1 ? `Recognising text, page ${page} of ${pages}` : 'Recognising text';
      }
      bar.style.width = `${Math.min(pct, 97)}%`;
      status.textContent = text;
    },
    close() { overlay.remove(); }
  };
}

/**
 * The LOINC code for each test read, from the server. Only each test's name and
 * unit are sent: never its result or the person. When matching is not
 * available the rows stay unmatched, and staff match them in the form.
 */
async function matchTests(rows) {
  if (!rows.length) return rows;
  let results = [];
  try {
    const res = await apiFetch('/api/loinc/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: rows.map(r => ({ name: r.name, unit: r.unit })) })
    });
    if (res.ok) results = (await res.json()).results || [];
  } catch (e) {
    console.warn('[Report reading] Test matching unavailable:', e);
  }
  return rows.map((row, i) => {
    const m = results[i];
    const best = m && m.name === row.name && m.candidates && m.candidates[0];
    const { line, ...rest } = row;
    return { ...rest, loinc: best ? best.code : '', loincName: best ? best.name : '', how: best ? m.how : 'none', fromReport: true };
  });
}

/**
 * Read the report and keep the values for the person's blood test form.
 * Never throws.
 * @returns {Promise<{ok: true} | {ok: false, title: string, message: string}>}
 */
export async function readReportForForm(file, { childId, childName, title, date: typedDate }) {
  const progress = progressWindow(file && file.name);
  try {
    const { text, source } = await readReportText(file, p => progress.update(p));
    const { values, found, date: printedDate, lines } = parseBloodReport(text, { ocr: source !== 'pdf' });
    // A family has already typed the day on the report.
    const date = typedDate || printedDate;
    const person = getChildren().find(c => c.id === childId) || {};
    const labResults = await matchTests(parseLabResults(text, {
      sex: person.gender || '',
      dob: person.dob || '',
      date: date || '',
      skipName: isBloodCountName,
      skipLines: Object.values(lines)
    }));
    if (!found.length && !labResults.length) {
      return { ok: false, title: 'No test values found in this file', message: 'It may not be a lab report, or the results are not in a table the app can read.' };
    }
    sessionStorage.setItem(PREFILL_KEY, JSON.stringify({ childId, childName, title, values, labResults, date, lines, source, at: Date.now() }));
    sessionStorage.setItem('chm_active_profile_tab', 'clinical');
    return { ok: true };
  } catch (err) {
    console.warn('[Report reading]', err);
    if (err && err.code === 'blurry') {
      return { ok: false, title: 'This photo is too blurry to read', message: 'Take it again with the page flat, in good light and the phone held steady, or upload the lab’s PDF instead.' };
    }
    return { ok: false, title: 'This report could not be read', message: 'Try the lab’s PDF, or a clearer photo of each page.' };
  } finally {
    progress.close();
  }
}

/**
 * Upload from a dialog that asked for the values to be read. The dialog stays
 * open while the report is read. The file is saved only when reading worked;
 * otherwise nothing is saved and the dialog says why, offering another file or
 * an upload without reading.
 * @param {HTMLFormElement} form the dialog's form
 * @param {File} file
 * @param {{childId: string, childName: string, title: string, date?: string}} who
 * @param {() => void} save saves the file (the normal upload)
 * @returns {false} keeps the dialog open until this finishes
 */
export function uploadWithReading(form, file, who, save) {
  const dialog = form.closest('.modal');
  const confirm = dialog && dialog.querySelector('[data-modal-confirm]');
  form.querySelector('[data-reading-error]')?.remove();
  if (confirm) confirm.disabled = true;
  readReportForForm(file, who).then(result => {
    if (confirm) confirm.disabled = false;
    if (result.ok) {
      closeModal();
      save();
      return;
    }
    const box = document.createElement('div');
    box.className = 'reading-error';
    box.setAttribute('role', 'alert');
    box.dataset.readingError = '';
    box.innerHTML = `
      <b>${escapeHTML(result.title)}</b>
      <p>${escapeHTML(result.message)} Nothing has been saved.</p>
      <div class="reading-error__actions">
        <button type="button" class="button button--ghost button--sm" data-reading-other>Choose another file</button>
        <button type="button" class="button button--ghost button--sm" data-reading-skip>Upload without reading</button>
      </div>`;
    form.appendChild(box);
    box.querySelector('[data-reading-other]').addEventListener('click', () => {
      box.remove();
      const input = form.querySelector('input[type="file"]');
      if (input) { input.value = ''; input.dispatchEvent(new Event('change', { bubbles: true })); input.click(); }
    });
    box.querySelector('[data-reading-skip]').addEventListener('click', () => {
      closeModal();
      save();
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  return false;
}

/**
 * Where the page should go after an upload: the person's profile when values
 * are waiting to be checked, otherwise the page it was on.
 */
export function reloadAfterUpload() {
  const pending = pendingPrefill();
  if (pending && pending.childId) {
    const target = `${pagePath('child-profile')}?id=${encodeURIComponent(pending.childId)}`;
    // Already on that profile: the hash does not change, so draw it again.
    if (window.location.hash === new URL(target, window.location.href).hash) window.dispatchEvent(new Event('ayusha:refresh-page'));
    else window.location.href = target;
    return;
  }
  window.dispatchEvent(new Event('ayusha:refresh-page'));
}

/**
 * The values waiting for the form. They are kept for a few seconds after they
 * are first shown, because the page can be drawn again while it loads.
 */
function pendingPrefill() {
  try {
    const p = JSON.parse(sessionStorage.getItem(PREFILL_KEY) || 'null');
    const now = Date.now();
    // Values not shown within 10 minutes belong to an abandoned upload.
    const fresh = p && now - (p.at || 0) < 10 * 60 * 1000 && (!p.shownAt || now - p.shownAt < 20 * 1000);
    if (fresh) return p;
  } catch (e) { }
  sessionStorage.removeItem(PREFILL_KEY);
  return null;
}

/**
 * On the person's profile, put the values read from their report into the
 * blood test form and mark them for checking. Called after every render.
 */
export function applyReportPrefill() {
  const pending = pendingPrefill();
  if (!pending) return;
  const form = document.querySelector('#profile-clinical-data-form');
  const childId = form && form.querySelector('[name="childId"]')?.value;
  if (!form || childId !== pending.childId) return;
  if (!pending.shownAt) sessionStorage.setItem(PREFILL_KEY, JSON.stringify({ ...pending, shownAt: Date.now() }));
  const forget = () => sessionStorage.removeItem(PREFILL_KEY);

  const filled = [];
  Object.entries(FIELD_IDS).forEach(([key, id]) => {
    const input = form.querySelector(`#prof-${id}`);
    if (!input) return;
    if (pending.values[key] !== undefined) {
      input.value = pending.values[key];
      input.classList.add('clinical-input--read');
      if (pending.lines && pending.lines[key]) input.title = `Read from: ${pending.lines[key]}`;
      filled.push(input);
    } else {
      input.value = '';
    }
  });
  const dateInput = form.querySelector('#prof-blood-date');
  if (dateInput && pending.date) {
    dateInput.value = pending.date;
    dateInput.classList.add('clinical-input--read');
    filled.push(dateInput);
  }
  // A new entry, not an edit of an older one.
  const bloodId = form.querySelector('#prof-blood-id');
  if (bloodId) bloodId.value = '';

  const otherTests = Array.isArray(pending.labResults) ? pending.labResults : [];
  setLabRows(form, otherTests);
  const unmatched = otherTests.filter(r => !r.loinc).length;
  const toCheck = otherTests.filter(r => r.how === 'similar').length;

  const count = Object.keys(pending.values).length;
  const readParts = [
    count ? `${count} of ${FIELD_COUNT} blood count values` : '',
    otherTests.length ? `${otherTests.length} other test${otherTests.length === 1 ? '' : 's'}` : ''
  ].filter(Boolean).join(' and ');
  const matchNote = [
    unmatched ? `${unmatched} test${unmatched === 1 ? '' : 's'} could not be matched: use “Which test is this?”.` : '',
    toCheck ? `${toCheck} match${toCheck === 1 ? '' : 'es'} marked “Check this match” need a look.` : ''
  ].filter(Boolean).join(' ');
  const banner = document.createElement('div');
  banner.className = 'report-read-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `
    <div>
      <b>${readParts} read from “${escapeHTML(pending.title || 'the report')}”${pending.date ? '' : ' (date not found: set it below)'}</b>
      <p>Check each highlighted value against the report and correct anything that is wrong. Hover a value to see the line it was read from. ${escapeHTML(matchNote)} Nothing is saved until you press <b>Save</b>.</p>
    </div>
    <button type="button" class="button button--ghost button--sm" data-clear-report-read>Clear these values</button>`;
  const anchor = form.querySelector('#prof-edit-banner') || form.firstElementChild;
  anchor.parentNode.insertBefore(banner, anchor);

  const clearMarks = () => {
    form.querySelectorAll('.clinical-input--read').forEach(el => { el.classList.remove('clinical-input--read'); el.removeAttribute('title'); });
    banner.remove();
  };
  banner.querySelector('[data-clear-report-read]').addEventListener('click', () => {
    Object.values(FIELD_IDS).forEach(id => { const el = form.querySelector(`#prof-${id}`); if (el) el.value = ''; });
    setLabRows(form, []);
    forget();
    clearMarks();
  });
  form.addEventListener('input', event => { forget(); event.target.classList.remove('clinical-input--read'); });
  form.addEventListener('submit', () => { forget(); clearMarks(); }, { once: true });

  if (!pending.shownAt) (filled[0] || banner).scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/**
 * labResultsForm.js
 * "Other test results" in the blood test form: every test from a lab report
 * other than the blood count fields above it (sugar, cholesterol, thyroid,
 * liver, kidney, vitamins and the rest). Each row is matched to its LOINC code;
 * a row that could not be matched asks "Which test is this?".
 *
 * The rows live in a hidden input (name="labResults") as JSON, so the form's
 * normal Save path (js/app.js) stores them with the blood test record. Nothing
 * here saves anything by itself, apart from remembering a name staff matched
 * by hand (POST /api/loinc/remember), which holds no result.
 */

import { escapeHTML, icon } from '../core/utils.js';
import { apiFetch } from '../core/apiClient.js';
import { pickRange, flagFor, ageOn, decimalSlip } from './labReportParser.js';

const STATUS_TEXT = { below: 'Below range', within: 'Within range', above: 'Above range' };
const SEARCH_DELAY_MS = 250;

/** Rows as they are stored (fields the server keeps; see recordValidation.js). */
function storedRow(row) {
  const { name, loinc, loincName, value, unit, refLow, refHigh, refText, flag } = row;
  return { name, loinc: loinc || '', loincName: loincName || '', value, unit: unit || '', refLow: refLow ?? null, refHigh: refHigh ?? null, refText: refText || '', flag: flag || '' };
}

function encode(rows) {
  return escapeHTML(JSON.stringify(rows || []));
}

/**
 * The section's markup.
 * @param {{prefix: string, rows?: object[], person?: {sex?: string, dob?: string}}} options
 */
export function labResultsSectionHTML({ prefix = '', rows = [], person = {} } = {}) {
  return `
    <div class="clinical-section-card lab-results" data-lab-results data-sex="${escapeHTML(person.sex || '')}" data-dob="${escapeHTML(person.dob || '')}">
      <div class="clinical-section-header">
        <div class="clinical-section-title">
          ${icon('clipboard')}
          <span>Other test results</span>
        </div>
        <button type="button" class="button button--ghost button--sm" data-lab-add>${icon('plus')} Add a test</button>
      </div>
      <p class="lab-results__hint">Sugar, cholesterol, thyroid, liver, kidney, vitamins and other tests. Each one is matched to its standard LOINC name. Check every row against the report before saving.</p>
      <input type="hidden" name="labResults" id="${prefix}lab-results" value="${encode(rows.map(storedRow))}" data-lab-json />
      <div data-lab-rows>${rowsHTML(rows)}</div>
    </div>`;
}

function statusHTML(flag, row = {}) {
  if (row.fromReport && !row.value) return '<span class="lab-status lab-status--check" title="This result was not clear enough to read. Type it in from the report, or leave it out.">Not read</span>';
  if (!flag && decimalSlip(row.value, { low: row.refLow ?? null, high: row.refHigh ?? null })) {
    return '<span class="lab-status lab-status--check" title="The result and the range look like one of them lost a decimal point. Check both against the report.">Check range</span>';
  }
  if (!flag) return '<span class="lab-status lab-status--none">No range</span>';
  return `<span class="lab-status lab-status--${flag}">${STATUS_TEXT[flag]}</span>`;
}

function testCellHTML(row, i) {
  if (!row.loinc) {
    return `
      <div class="lab-test__printed">${escapeHTML(row.name || 'New test')}</div>
      <button type="button" class="lab-test__ask" data-lab-pick="${i}">${icon('search')} Which test is this?</button>`;
  }
  const check = row.how === 'similar' ? '<span class="lab-test__check">Check this match</span>' : '';
  return `
    <div class="lab-test__printed">${escapeHTML(row.name)}</div>
    <div class="lab-test__loinc">${escapeHTML(row.loincName)} <span class="lab-test__code">LOINC ${escapeHTML(row.loinc)}</span></div>
    ${check}
    <button type="button" class="lab-test__change" data-lab-pick="${i}">Change test</button>`;
}

function rowsHTML(rows) {
  if (!rows.length) {
    return '<p class="lab-results__empty">No other tests. Read a report, or add a test by hand.</p>';
  }
  return `
    <div class="data-table-wrap">
      <table class="lab-table">
        <thead>
          <tr><th>Test</th><th>Result</th><th>Unit</th><th>Normal range (from report)</th><th>Status</th><th><span class="sr-only">Remove</span></th></tr>
        </thead>
        <tbody>
          ${rows.map((row, i) => `
            <tr data-lab-row="${i}" class="${row.fromReport ? 'lab-row--read' : ''}">
              <td class="lab-test">${testCellHTML(row, i)}</td>
              <td><input class="clinical-input lab-input--value" aria-label="Result for ${escapeHTML(row.name)}" value="${escapeHTML(row.value || '')}" data-lab-field="value" data-index="${i}" /></td>
              <td><input class="clinical-input lab-input--unit" aria-label="Unit for ${escapeHTML(row.name)}" value="${escapeHTML(row.unit || '')}" data-lab-field="unit" data-index="${i}" /></td>
              <td><input class="clinical-input lab-input--range" aria-label="Normal range for ${escapeHTML(row.name)}" value="${escapeHTML(row.refText || '')}" placeholder="e.g. 70 - 100" data-lab-field="refText" data-index="${i}" /></td>
              <td data-lab-status="${i}">${statusHTML(row.flag, row)}</td>
              <td><button type="button" class="icon-button" aria-label="Remove ${escapeHTML(row.name)}" data-lab-remove="${i}">${icon('trash')}</button></td>
            </tr>
            <tr class="lab-picker-row" data-lab-picker-row="${i}" hidden><td colspan="6"></td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

/** The section's rows, kept on the element so edits survive re-renders. */
function rowsOf(section) {
  if (!section._labRows) {
    try { section._labRows = JSON.parse(section.querySelector('[data-lab-json]').value || '[]'); } catch (e) { section._labRows = []; }
  }
  return section._labRows;
}

function save(section) {
  section.querySelector('[data-lab-json]').value = JSON.stringify(rowsOf(section).filter(r => r.name && r.value).map(storedRow));
}

function render(section) {
  section.querySelector('[data-lab-rows]').innerHTML = rowsHTML(rowsOf(section));
  save(section);
}

/** Replace the rows (after a report is read, or an old entry is loaded). */
export function setLabRows(form, rows) {
  const section = form && form.querySelector('[data-lab-results]');
  if (!section) return;
  section._labRows = (rows || []).map(r => ({ ...r }));
  render(section);
}

function personOf(section) {
  const date = section.closest('form')?.querySelector('[name="blood_date"]')?.value || '';
  return { sex: section.dataset.sex || '', age: ageOn(section.dataset.dob, date) };
}

function recompute(section, i) {
  const row = rowsOf(section)[i];
  const range = pickRange(row.refText, personOf(section));
  row.refLow = range.low;
  row.refHigh = range.high;
  row.flag = /^[<>≤≥]/.test(String(row.value).trim()) ? '' : flagFor(row.value, range);
  const cell = section.querySelector(`[data-lab-status="${i}"]`);
  if (cell) cell.innerHTML = statusHTML(row.flag, row);
  save(section);
}

function pickerHTML(row) {
  return `
    <div class="lab-picker">
      <label class="clinical-field-label" for="lab-picker-input">${row.name ? `Which test is “${escapeHTML(row.name)}”?` : 'Find the test'}</label>
      <input id="lab-picker-input" class="clinical-input" type="search" autocomplete="off" placeholder="Type a test name, e.g. vitamin D" data-lab-search />
      <ul class="lab-picker__results" data-lab-results-list role="listbox" aria-label="Matching tests"></ul>
      <div class="lab-picker__actions">
        ${row.name ? '<button type="button" class="button button--ghost button--sm" data-lab-unmatched>Save without matching</button>' : ''}
        <button type="button" class="button button--ghost button--sm" data-lab-picker-close>Cancel</button>
      </div>
    </div>`;
}

function openPicker(section, i) {
  section.querySelectorAll('[data-lab-picker-row]').forEach(r => { r.hidden = true; r.firstElementChild.innerHTML = ''; });
  const host = section.querySelector(`[data-lab-picker-row="${i}"]`);
  if (!host) return;
  host.hidden = false;
  host.firstElementChild.innerHTML = pickerHTML(rowsOf(section)[i]);
  section._pickerIndex = i;
  const input = host.querySelector('[data-lab-search]');
  input.value = rowsOf(section)[i].name || '';
  input.focus();
  if (input.value.length >= 2) search(section, input.value);
}

function closePicker(section) {
  section.querySelectorAll('[data-lab-picker-row]').forEach(r => { r.hidden = true; r.firstElementChild.innerHTML = ''; });
  section._pickerIndex = undefined;
}

async function search(section, text) {
  const list = section.querySelector('[data-lab-results-list]');
  if (!list) return;
  if (text.trim().length < 2) { list.innerHTML = ''; return; }
  const asked = (section._searchSeq = (section._searchSeq || 0) + 1);
  try {
    const res = await apiFetch(`/api/loinc/search?q=${encodeURIComponent(text.trim())}`);
    const data = await res.json();
    if (asked !== section._searchSeq) return; // a newer search is on its way
    const items = res.ok ? data.results : [];
    list.innerHTML = items.length
      ? items.map(t => `<li><button type="button" role="option" data-lab-choose="${escapeHTML(t.code)}" data-name="${escapeHTML(t.name)}"><span>${escapeHTML(t.name)}</span><small>LOINC ${escapeHTML(t.code)}</small></button></li>`).join('')
      : `<li class="lab-picker__none">No test found.${data.fullIndex ? '' : ' Only common tests can be searched until the full LOINC list is installed.'}</li>`;
  } catch (e) {
    list.innerHTML = '<li class="lab-picker__none">Search is not available right now.</li>';
  }
}

function choose(section, code, name) {
  const i = section._pickerIndex;
  const rows = rowsOf(section);
  if (i === undefined || !rows[i]) return;
  const row = rows[i];
  const printed = row.name;
  row.loinc = code;
  row.loincName = name;
  row.how = 'chosen';
  if (!printed) row.name = name.split(' [')[0];
  closePicker(section);
  render(section);
  // Match the same printed name this way next time, in this space.
  if (printed) apiFetch('/api/loinc/remember', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: printed, code }) }).catch(() => {});
  if (!printed) section.querySelector(`[data-lab-field="value"][data-index="${i}"]`)?.focus();
}

/** Wire up every "Other test results" section on the page (event delegation; call once). */
export function initLabResultsForm() {
  document.addEventListener('click', event => {
    const section = event.target.closest('[data-lab-results]');
    if (!section) return;
    const t = event.target;
    if (t.closest('[data-lab-add]')) {
      rowsOf(section).push({ name: '', loinc: '', loincName: '', value: '', unit: '', refText: '', flag: '' });
      render(section);
      openPicker(section, rowsOf(section).length - 1);
    } else if (t.closest('[data-lab-pick]')) {
      openPicker(section, Number(t.closest('[data-lab-pick]').dataset.labPick));
    } else if (t.closest('[data-lab-remove]')) {
      rowsOf(section).splice(Number(t.closest('[data-lab-remove]').dataset.labRemove), 1);
      render(section);
    } else if (t.closest('[data-lab-choose]')) {
      const btn = t.closest('[data-lab-choose]');
      choose(section, btn.dataset.labChoose, btn.dataset.name);
    } else if (t.closest('[data-lab-unmatched]')) {
      const row = rowsOf(section)[section._pickerIndex];
      if (row) { row.loinc = ''; row.loincName = ''; row.how = 'none'; }
      closePicker(section);
      render(section);
    } else if (t.closest('[data-lab-picker-close]')) {
      const i = section._pickerIndex;
      const row = rowsOf(section)[i];
      closePicker(section);
      // A test added by hand and never chosen is dropped again.
      if (row && !row.name) { rowsOf(section).splice(i, 1); render(section); }
    }
  });

  let timer = null;
  document.addEventListener('input', event => {
    const section = event.target.closest('[data-lab-results]');
    if (!section) return;
    if (event.target.matches('[data-lab-search]')) {
      clearTimeout(timer);
      const text = event.target.value;
      timer = setTimeout(() => search(section, text), SEARCH_DELAY_MS);
      return;
    }
    const field = event.target.dataset.labField;
    if (!field) return;
    const i = Number(event.target.dataset.index);
    const row = rowsOf(section)[i];
    if (!row) return;
    row[field] = event.target.value;
    event.target.closest('tr')?.classList.remove('lab-row--read');
    recompute(section, i);
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.matches('[data-lab-search]')) {
      const section = event.target.closest('[data-lab-results]');
      if (section) closePicker(section);
    }
    // Enter in the search box must not submit the whole form.
    if (event.key === 'Enter' && event.target.matches('[data-lab-search]')) event.preventDefault();
  });
}

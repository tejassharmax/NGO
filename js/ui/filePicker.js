/**
 * filePicker.js
 * The file field in the upload dialogs: a box to click or drop a file on,
 * which then shows the chosen file's name and size with Change and Remove.
 * The real <input type="file"> stays in the form (visually hidden, still
 * focusable), so FormData and the existing handlers work as before.
 */
import { icon, escapeHTML } from '../core/utils.js';

/** The server's upload limit (multer in server.js). */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ACCEPT = '.jpg,.jpeg,.png,.pdf';
const ALLOWED = /\.(?:jpe?g|png|pdf)$/i;

let count = 0;

export function filePickerHTML({ name = 'docFile', id = '', label = 'File' } = {}) {
  const inputId = id || `file-pick-${++count}`;
  return `
    <div class="field file-pick" data-file-pick>
      <span class="field__label" id="${inputId}-label">${escapeHTML(label)} *</span>
      <input class="file-pick__input" type="file" name="${name}" id="${inputId}" accept="${ACCEPT}" aria-required="true" aria-labelledby="${inputId}-label" aria-describedby="${inputId}-hint">
      <label class="file-pick__zone" for="${inputId}" data-file-pick-zone>
        <span class="file-pick__icon">${icon('upload')}</span>
        <span class="file-pick__text"><b>Choose a file</b> or drag it here</span>
        <span class="file-pick__hint" id="${inputId}-hint">PDF, JPG or PNG, up to 15 MB</span>
      </label>
      <div class="file-pick__chosen" data-file-pick-chosen hidden>
        <span class="file-pick__file-icon">${icon('file')}</span>
        <span class="file-pick__meta"><b data-file-pick-name></b><small data-file-pick-size></small></span>
        <label class="button button--ghost button--sm" for="${inputId}">Change</label>
        <button type="button" class="file-pick__remove" data-file-pick-remove aria-label="Remove file">${icon('x')}</button>
      </div>
      <p class="file-pick__error" data-file-pick-error role="alert" hidden></p>
    </div>`;
}

function sizeText(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Why a file cannot be uploaded, or '' when it can. */
export function fileProblem(file) {
  if (!file) return '';
  if (!ALLOWED.test(file.name || '')) return 'This file type cannot be uploaded. Choose a PDF, JPG or PNG.';
  if (file.size > MAX_UPLOAD_BYTES) return `This file is ${sizeText(file.size)}. Files can be up to 15 MB.`;
  if (file.size === 0) return 'This file is empty. Choose another one.';
  return '';
}

function render(picker) {
  const input = picker.querySelector('.file-pick__input');
  const file = input.files && input.files[0];
  const problem = fileProblem(file);
  const error = picker.querySelector('[data-file-pick-error]');
  error.textContent = problem;
  error.hidden = !problem;
  if (problem) input.value = '';
  const chosen = !!(file && !problem);
  picker.querySelector('[data-file-pick-zone]').hidden = chosen;
  picker.querySelector('[data-file-pick-chosen]').hidden = !chosen;
  if (chosen) {
    picker.querySelector('[data-file-pick-name]').textContent = file.name;
    picker.querySelector('[data-file-pick-size]').textContent = sizeText(file.size);
  }
  // A new file means any earlier "could not read" message no longer applies.
  picker.closest('form')?.querySelector('[data-reading-error]')?.remove();
}

let ready = false;

/** Event handlers for every picker on the page (call once). */
export function initFilePickers() {
  if (ready) return;
  ready = true;
  document.addEventListener('change', event => {
    const picker = event.target.closest?.('[data-file-pick]');
    if (picker && event.target.matches('.file-pick__input')) render(picker);
  });
  document.addEventListener('click', event => {
    const remove = event.target.closest('[data-file-pick-remove]');
    if (!remove) return;
    const picker = remove.closest('[data-file-pick]');
    const input = picker.querySelector('.file-pick__input');
    input.value = '';
    render(picker);
    picker.querySelector('.file-pick__input').focus();
  });
  document.addEventListener('dragover', event => {
    const zone = event.target.closest?.('[data-file-pick-zone]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.add('is-dragging');
  });
  document.addEventListener('dragleave', event => {
    const zone = event.target.closest?.('[data-file-pick-zone]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('is-dragging');
  });
  document.addEventListener('drop', event => {
    const zone = event.target.closest?.('[data-file-pick-zone]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove('is-dragging');
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    const picker = zone.closest('[data-file-pick]');
    const input = picker.querySelector('.file-pick__input');
    const list = new DataTransfer();
    list.items.add(file);
    input.files = list.files;
    render(picker);
  });
}

/**
 * The chosen file, or null after showing "Choose a file" in the picker.
 * The dialogs call this instead of relying on the browser's own bubble,
 * which points at the hidden input.
 */
export function chosenFile(form) {
  const picker = form && form.querySelector('[data-file-pick]');
  const input = picker && picker.querySelector('.file-pick__input');
  const file = input && input.files && input.files[0];
  if (file) return file;
  if (picker) {
    const error = picker.querySelector('[data-file-pick-error]');
    error.textContent = 'Choose a file to upload.';
    error.hidden = false;
    picker.querySelector('.file-pick__input').focus();
  }
  return null;
}

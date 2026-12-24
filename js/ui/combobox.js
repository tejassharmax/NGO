/**
 * combobox.js
 * A text field with a list below it: pick from the list, or type.
 *
 * data-combobox="suggest" (comboboxHTML) is for short lists where the typed text usually
 * means one of the options: "la" becomes "Lab Report" on Enter or on leaving the field.
 * Anything not in the list is kept as typed.
 *
 * data-combobox="list" (suggestListHTML) is a text box holding several of them, with commas
 * between. It offers what the last one could be, misspelt too, and never changes it by itself.
 */

import { icon, escapeHTML, editDistance } from '../core/utils.js';

const optionsHTML = (id, options) => options.map(([v, label], i) => `<div class="combobox__option" role="option" id="${id}-${i}" data-combobox-option="${escapeHTML(v)}">${escapeHTML(label)}<span class="combobox__option-check">${icon('check')}</span></div>`).join('');

/**
 * A required "suggest" field. Its form value and its 'change' event are those of a <select>.
 * @param {{name: string, id: string, options: [string, string][], value?: string, placeholder?: string, inputClass?: string}} field
 *   options: [value, label]
 */
export function comboboxHTML({ name, id, options, value = '', placeholder = '', inputClass = 'input' }) {
  return `
    <div class="combobox" data-combobox="suggest">
      <input class="${inputClass}" type="text" name="${name}" id="${id}" value="${escapeHTML(value)}" placeholder="${escapeHTML(placeholder)}" maxlength="60" required autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list" data-combobox-input>
      <span class="combobox__chevron" aria-hidden="true">${icon('chevronDown')}</span>
      <div class="combobox__panel" role="listbox" id="${id}-list" data-combobox-panel>
        ${optionsHTML(id, options)}
        <div class="combobox__empty" data-combobox-empty style="display:none;"><b>Not in the list</b>It is saved the way you typed it</div>
      </div>
    </div>`;
}

/** A text box for several things, such as a person's allergies. */
export function suggestListHTML({ name, id, options, value = '', placeholder = '' }) {
  return `
    <div class="combobox" data-combobox="list">
      <textarea class="textarea" name="${name}" id="${id}" placeholder="${escapeHTML(placeholder)}" autocomplete="off" aria-autocomplete="list" aria-controls="${id}-list" data-combobox-input>${escapeHTML(value)}</textarea>
      <div class="combobox__panel" role="listbox" id="${id}-list" data-combobox-panel>${optionsHTML(id, options.map(o => [o, o]))}</div>
    </div>`;
}

/** "Asthma, diab" is ["Asthma,", "diab"]: what is finished, and what is being typed. */
export function lastItem(text) {
  const at = Math.max(text.lastIndexOf(','), text.lastIndexOf('\n')) + 1;
  return [text.slice(0, at), text.slice(at).trim()];
}

/**
 * True when each typed word starts a word of the name, or nearly does: a letter or two wrong, but
 * not the first. Words of four letters are not guessed at: "cold" is as close to "colitis" as a slip.
 */
export function couldMean(typed, name) {
  const words = name.toLowerCase().split(/[^a-z]+/);
  const nearly = (t, w) => t[0] === w[0]
    && Math.min(...[t.length - 1, t.length, t.length + 1, w.length].map(end => editDistance(t, w.slice(0, end)))) <= (t.length > 6 ? 2 : 1);
  const said = typed.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  return said.length > 0 && said.every(t => words.some(w => w.startsWith(t) || (t.length > 4 && nearly(t, w))));
}

export function initCombobox() {
  const suggests = cb => cb.dataset.combobox === 'suggest';
  const isList = cb => cb.dataset.combobox === 'list';
  const optionsOf = cb => [...cb.querySelectorAll('[data-combobox-option]')];
  const setExpanded = (cb, expanded) => cb.querySelector('[role="combobox"]')?.setAttribute('aria-expanded', expanded);
  /** The option whose value or label starts with the typed text, or one part of its label ("mri" in "Scan / X-ray / MRI"). */
  const meant = (cb, typed) => (typed && suggests(cb)
    ? optionsOf(cb).find(o => [o.dataset.comboboxOption, ...o.textContent.split('/')].some(t => t.trim().toLowerCase().startsWith(typed.toLowerCase())))
    : undefined);

  // The list is not focusable: a press on it must not take the focus, which would close it.
  document.addEventListener('mousedown', (e) => {
    if (e.target.closest?.('[data-combobox-panel]')) e.preventDefault();
  });

  document.addEventListener('focusout', (e) => {
    if (!e.target.matches?.('[data-combobox-input]')) return;
    if (e.target.closest('[data-combobox="list"]')) e.target.value = e.target.value.replace(/[,\s]+$/, '');
    closeAllComboboxes();
  });

  document.addEventListener('click', (e) => {
    const combobox = e.target.closest('[data-combobox]');
    if (combobox && (e.target.closest('[data-combobox-input]') || e.target.closest('.combobox__chevron'))) {
      const isOpen = combobox.classList.contains('combobox--open');
      closeAllComboboxes();
      if (!isOpen) {
        const input = combobox.querySelector('[data-combobox-input]');
        input?.focus();
        if (suggests(combobox)) input.select();
        open(combobox, isList(combobox) ? lastItem(input.value)[1] : '');
      }
      return;
    }
    const option = e.target.closest('[data-combobox-option]');
    if (option) {
      const cb = option.closest('[data-combobox]');
      const value = option.getAttribute('data-combobox-option');
      const input = cb.querySelector('[data-combobox-input]');
      const hidden = cb.querySelector('input[type="hidden"]');
      if (isList(cb)) {
        const [before] = lastItem(input.value);
        input.value = `${before}${before.endsWith(',') ? ' ' : ''}${value}, `;
        closeAllComboboxes();
        return;
      }
      if (input) input.value = value;
      if (hidden) hidden.value = value;
      closeAllComboboxes();
      if (suggests(cb)) input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (!e.target.closest('[data-combobox]')) {
      closeAllComboboxes();
    }
  });

  document.addEventListener('input', (e) => {
    if (!e.target.matches?.('[data-combobox-input]')) return;
    const cb = e.target.closest('[data-combobox]');
    if (!cb) return;
    if (isList(cb)) {
      const [, typed] = lastItem(e.target.value);
      if (!typed) return closeAllComboboxes();
      open(cb, typed);
      highlight(cb, optionsOf(cb).find(o => o.style.display !== 'none'));
      return;
    }
    const query = e.target.value.toLowerCase().trim();
    const hidden = cb.querySelector('input[type="hidden"]');
    if (hidden) hidden.value = e.target.value;
    open(cb, query);
    highlight(cb, meant(cb, query));
  });

  // Leaving the field. In the capture phase, so whatever else listens for the change reads the final value.
  document.addEventListener('change', (e) => {
    const cb = e.target.matches?.('[data-combobox-input]') && e.target.closest('[data-combobox="suggest"]');
    if (!cb) return;
    const typed = e.target.value.trim();
    e.target.value = meant(cb, typed)?.dataset.comboboxOption ?? typed;
  }, true);

  // In the capture phase, so Escape closes the list and not also the dialog around it.
  document.addEventListener('keydown', (e) => {
    if (!e.target.matches?.('[data-combobox-input]')) return;
    const cb = e.target.closest('[data-combobox]');
    if (!cb) return;
    if (e.key === 'Escape' && cb.classList.contains('combobox--open')) {
      e.stopImmediatePropagation();
      closeAllComboboxes();
      return;
    }
    if (e.key === 'Enter') {
      const focused = cb.querySelector('.combobox__option--focused');
      if (isList(cb) && !focused) return; // a new line
      e.preventDefault();
      if (focused) {
        focused.click();
      } else {
        const hidden = cb.querySelector('input[type="hidden"]');
        if (hidden) hidden.value = e.target.value;
        closeAllComboboxes();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!cb.classList.contains('combobox--open')) open(cb);
      const options = optionsOf(cb).filter(o => o.style.display !== 'none');
      const idx = options.indexOf(cb.querySelector('.combobox__option--focused'));
      const next = options[e.key === 'ArrowDown' ? Math.min(idx + 1, options.length - 1) : Math.max(idx - 1, 0)];
      highlight(cb, next);
      next?.scrollIntoView({ block: 'nearest' });
    }
  }, true);

  /** Show the list: every option, or those that contain what was typed. */
  function open(cb, query = '') {
    cb.classList.add('combobox--open');
    setExpanded(cb, true);
    let visibleCount = 0;
    optionsOf(cb).forEach(opt => {
      const match = !query || (isList(cb) ? couldMean(query, opt.textContent) : opt.textContent.toLowerCase().includes(query));
      opt.style.display = match ? '' : 'none';
      if (match) visibleCount++;
    });
    if (isList(cb) && !visibleCount) return closeAllComboboxes();
    const empty = cb.querySelector('[data-combobox-empty]');
    if (empty) empty.style.display = visibleCount === 0 && query ? '' : 'none';
    const hint = cb.querySelector('.combobox__hint');
    if (hint) hint.style.display = query ? 'none' : '';
    const divider = cb.querySelector('.combobox__divider');
    if (divider) divider.style.display = query ? 'none' : '';
    syncComboboxSelected(cb);
    // A box low on the screen opens its list below the edge.
    cb.querySelector('[data-combobox-panel]').scrollIntoView({ block: 'nearest' });
  }

  /** The option Enter would pick. */
  function highlight(cb, option) {
    optionsOf(cb).forEach(o => o.classList.toggle('combobox__option--focused', o === option));
    const input = cb.querySelector('[data-combobox-input]');
    if (option?.id) input.setAttribute('aria-activedescendant', option.id);
    else input.removeAttribute('aria-activedescendant');
  }

  function closeAllComboboxes() {
    document.querySelectorAll('[data-combobox].combobox--open').forEach(cb => {
      cb.classList.remove('combobox--open');
      setExpanded(cb, false);
      highlight(cb, null);
    });
  }

  function syncComboboxSelected(cb) {
    const val = (cb.querySelector('input[type="hidden"]') || cb.querySelector('[data-combobox-input]')).value;
    optionsOf(cb).forEach(opt => {
      const selected = opt.getAttribute('data-combobox-option') === val;
      opt.classList.toggle('combobox__option--selected', selected);
      if (opt.getAttribute('role')) opt.setAttribute('aria-selected', String(selected));
    });
  }
}

/**
 * reportName.js
 * The name a family's report gets by itself: what it is, the day on the report and
 * whose it is, for example "BT 3 Nov 2026 AP" (BT is a blood test).
 */

import { initials } from '../core/utils.js';
import { isBloodReportType } from './reportReading.js';

/** '' until both the category and the day are known. No dots: Drive would read them as a file extension. */
export function reportName(docType, date, person) {
  if (!docType || !date) return '';
  const day = new Date(`${date}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  return [isBloodReportType(docType) ? 'BT' : docType, day, person && initials(person)].filter(Boolean).join(' ');
}

/** "BT 3 Nov 2026 AP (2)" when the person has that name already: Drive replaces a file of the same name. */
export function freeName(name, taken) {
  const used = new Set(taken.map(t => String(t || '').trim().toLowerCase()));
  let free = name.trim();
  for (let n = 2; used.has(free.toLowerCase()); n++) free = `${name.trim()} (${n})`;
  return free;
}

/** In the upload dialog, keep the name in step with the other fields until the person types their own. */
export function initReportName() {
  document.addEventListener('change', event => {
    const form = event.target.closest?.('#direct-doc-form');
    const name = form?.querySelector('[data-report-name]');
    if (!name || (name.value && name.value !== name.dataset.reportName)) return;
    const { docType, docDate, childId } = form.elements;
    name.value = name.dataset.reportName = reportName(docType.value, docDate.value, childId.value && childId.selectedOptions[0].text);
  });
}

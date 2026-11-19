/**
 * bloodCountLoinc.js
 * LOINC codes for the blood count fields of the blood test form, so the form
 * shows each field's code the way the "Other test results" table does.
 * The same codes are in js/server/bloodTestRegister.js (BLOOD_COUNT_LOINC),
 * which writes them to the All Results tab; scripts/test-lab-results-validation.mjs
 * checks the two lists agree. Each code was checked against the NLM LOINC service.
 * The smear fields (platelets adequacy, RBC and WBC morphology) are written
 * notes, not counts, and have no code here.
 */
import { escapeHTML } from './utils.js';

export const BLOOD_COUNT_CODES = {
  hemoglobin: { loinc: '718-7', loincName: 'Hemoglobin [Mass/volume] in Blood' },
  wbc: { loinc: '26464-8', loincName: 'Leukocytes [#/volume] in Blood' },
  platelets: { loinc: '26515-7', loincName: 'Platelets [#/volume] in Blood' },
  rbc: { loinc: '26453-1', loincName: 'Erythrocytes [#/volume] in Blood' },
  pcv: { loinc: '4544-3', loincName: 'Hematocrit [Volume Fraction] of Blood by Automated count' },
  neutrophil: { loinc: '26511-6', loincName: 'Neutrophils/Leukocytes in Blood' },
  lymphocytes: { loinc: '26478-8', loincName: 'Lymphocytes/Leukocytes in Blood' },
  eosinophils: { loinc: '26450-7', loincName: 'Eosinophils/Leukocytes in Blood' },
  monocytes: { loinc: '26485-3', loincName: 'Monocytes/Leukocytes in Blood' },
  basophils: { loinc: '30180-4', loincName: 'Basophils/Leukocytes in Blood' }
};

/** The LOINC line under a blood count field. */
export function bloodCountLoincHTML(key) {
  const c = BLOOD_COUNT_CODES[key];
  if (!c) return '';
  return `<div class="clinical-loinc" title="LOINC ${escapeHTML(c.loinc)}: ${escapeHTML(c.loincName)}"><span class="lab-test__code">LOINC ${escapeHTML(c.loinc)}</span> ${escapeHTML(c.loincName)}</div>`;
}

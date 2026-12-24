import { todayLocal } from '../core/utils.js';
import { updateChild, getChild, getChildren, usedPersonIds } from '../core/storage.js';
import { autoSyncChildToGoogleSheets } from '../google/googleSheetsSync.js';
import { autoSyncToGoogleDocs } from '../google/googleDocsSync.js';
import { toast } from '../ui/toast.js';
import { collectInsurance } from './insurance.js';
import { newPersonId } from '../core/personId.js';
import { isFamilySpace } from '../core/space.js';

export function collectChild(form) {
  const values = Object.fromEntries(new FormData(form));
  let id = values.id;
  let registeredDate = values.registeredDate || todayLocal();
  let status = 'Active';
  let existing = null;

  // If editing, preserve existing registration date and status
  if (id) {
    existing = getChild(id);
    if (existing) {
      registeredDate = existing.registeredDate || registeredDate;
      status = existing.status || status;
    }
  } else {
    // FM-1234 for a family member, CH-1234 for a child in a children's home.
    id = newPersonId(usedPersonIds(), { family: isFamilySpace() });
  }

  const mother = values.mother || '';
  const dob = values.dob || values.birthDate || '';
  const idNumber = values.idNumber || '';
  const fullName = values.name || `${values.firstName || ''} ${values.lastName || ''}`.trim() || 'Unnamed Child';
  // A form without the insurance section leaves the record's entries as they are.
  const insurance = collectInsurance(form) ?? existing?.insurance;

  return {
    id,
    name: fullName,
    // A family member's email is also how they sign in (server: signup.js), so keep it in the form Google sends.
    email: isFamilySpace() ? (values.email || '').trim().toLowerCase() : values.email || '',
    gender: values.gender || '',
    blood: values.blood || '',
    father: values.father || '',
    mother: mother || '',
    phone: values.phone || '',
    address: values.address || '',
    notes: values.notes || '',
    registeredDate,
    status,
    dob,
    idNumber,
    // Health baseline fields
    height: values.height ? String(values.height).replace(/[^0-9.]/g, '').trim() : '',
    weight: values.weight ? String(values.weight).replace(/[^0-9.]/g, '').trim() : '',
    // Choosing from the list leaves ", " behind, ready for the next one.
    medicalConditions: (values.medicalConditions || '').replace(/[\s,]+$/, ''),
    allergies: (values.allergies || '').replace(/[\s,]+$/, ''),
    medications: values.medications || '',
    dentalRemarks: values.dentalRemarks || '',
    hygieneIndex: values.hygieneIndex || '',
    emergencyContact: values.emergencyContact || '',
    emergencyPhone: values.emergencyPhone || '',
    hospitalName: values.hospitalName || '',
    ...(insurance ? { insurance } : {}),
    // Only the family member form has this field; a child record is unchanged.
    ...(values.relation !== undefined ? { relation: values.relation } : {})
  };
}

export function saveChild(form) {
  const values = Object.fromEntries(new FormData(form));
  const fullName = (values.name || `${values.firstName || ''} ${values.lastName || ''}`).trim().toLowerCase();
  const dob = (values.dob || values.birthDate || '').trim();

  // Deduplication Check: Same First Name, Last Name / Full Name AND Date of Birth
  const existingChildren = getChildren() || [];
  const isEditing = !!values.id;

  const duplicate = existingChildren.find(c => {
    if (!c) return false;
    if (values.id && c.id === values.id) return false;

    const cNameClean = (c.name || '').trim().toLowerCase();
    const cDobClean = (c.dob || '').trim();

    // Exact match only. The old substring check merged distinct children: "Anna Lee"
    // matched "Savannah Leeds" because both contained "anna" and "lee" as substrings.
    const nameMatches = cNameClean === fullName;
    const dobMatches = dob && cDobClean && dob === cDobClean;

    return nameMatches && dobMatches;
  });

  if (duplicate && !isEditing) {
    let idInput = form.querySelector('input[name="id"]');
    if (!idInput) {
      idInput = document.createElement('input');
      idInput.type = 'hidden';
      idInput.name = 'id';
      idInput.dataset.tempId = 'true';
      form.appendChild(idInput);
    }
    idInput.value = duplicate.id;
    toast('Duplicate prevented', `Updating existing profile for ${duplicate.name} (${duplicate.id}) instead of creating duplicate.`);
  }

  const child = collectChild(form);
  const updated = updateChild(child);

  // Clean up any temporary hidden ID element from form so subsequent submissions start fresh!
  const tempIdInput = form.querySelector('input[data-temp-id="true"]');
  if (tempIdInput) {
    tempIdInput.remove();
  }

  // Automatically generate / append row to Google Sheets & update Google Docs in user's account
  autoSyncChildToGoogleSheets(child);
  autoSyncToGoogleDocs();
  return updated;
}

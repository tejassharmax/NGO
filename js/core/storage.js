/* ═══════════════════════════════════════════════════════
   CHILD HEALTH MANAGEMENT — DATA LAYER
   The records live in Firestore, behind /api/sync. The open tab keeps a
   short-lived working copy in sessionStorage, which the browser deletes when
   the tab is closed and sign-out clears. Nothing is kept after that.
   ═══════════════════════════════════════════════════════ */

import { apiFetch } from './apiClient.js';
import { getSession } from './session.js';
import { showProgressBar, hideProgressBar, todayLocal } from './utils.js';
import { BACKUP_KEYS, buildBackup } from './backup.js';
import { isFamilySpace } from './space.js';

const CHILDREN_KEY = 'chm-children';
const ACTIVITY_KEY = 'chm-activity';
const PENDING_KEY = 'chm-pending-docs';
const DOCS_KEY = 'chm-documents';
const GROWTH_KEY = 'chm-growth';
const NUTRITION_KEY = 'chm-nutrition';
const MEDICINES_KEY = 'chm-medicines';
const APPOINTMENTS_KEY = 'chm-appointments';
const EMERGENCY_KEY = 'chm-emergency';
const EXPENSES_KEY = 'chm-expenses';
const ALERTS_KEY = 'chm-alerts';
const HEALTH_RECORDS_KEY = 'chm-health-records';
const DELETED_KEY = 'chm-deleted';

/** The space's yearly checkup plan, kept with the home's settings. */
const CHECKUP_PLAN_KEY = 'sample-org-checkup-plan';

/** Record keys start with "chm-";"sample-org-" keys are the home's settings. */
const isRecordKey = key => key.startsWith('chm-');

/**
 * This tab's working copy of the records. Every change schedules a sync, so
 * edits reach Firestore within a couple of seconds.
 */
export const records = {
  getItem: key => sessionStorage.getItem(key),
  setItem(key, value) {
    sessionStorage.setItem(key, value);
    if (isSyncing) {
      // The running sync packed its copy already: send this edit right after it.
      writesDuringSync.add(key);
      syncPending = true;
    } else {
      triggerSync();
    }
  },
  removeItem: key => sessionStorage.removeItem(key)
};

/* ─── Children (was Students) ─── */

export function getChildren() {
  return JSON.parse(records.getItem(CHILDREN_KEY) || '[]');
}

/** IDs a new person must not get: in use, or of a deleted person. */
export function usedPersonIds() {
  const deleted = JSON.parse(records.getItem(DELETED_KEY) || '[]').filter(t => t && t.key === CHILDREN_KEY).map(t => t.recordId);
  return [...getChildren().map(c => c && c.id).filter(Boolean), ...deleted];
}

export function updateChild(child) {
  const children = getChildren();
  const idx = children.findIndex(c => c.id === child.id);
  child.updatedAt = Date.now();
  if (idx !== -1) {
    children[idx] = child;
    logActivity('child_updated', child.name, 'Child record updated');
  } else {
    children.unshift(child);
    logActivity('child_added', child.name, 'New child registered');
  }
  records.setItem(CHILDREN_KEY, JSON.stringify(children));
  return child;
}

export function deleteChild(id) {
  const child = getChildren().find(c => c.id === id);
  records.setItem(CHILDREN_KEY, JSON.stringify(getChildren().filter(c => c.id !== id)));
  if (child) {
    recordDeletions(CHILDREN_KEY, [child]);
    logActivity('child_removed', child.name, 'Child record removed');
  }

  // Clean up child-specific records across the working copy so they don't linger
  ['chm-growth', 'chm-appointments', 'chm-medicines', 'chm-alerts', 'chm-health-records', 'chm-documents'].forEach(key => {
    try {
      const raw = records.getItem(key);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          // Alerts carry no childId: theirs is in the alert ID (e.g. ALR-MISSING-ID-<childId>) or its childName.
          const belongs = item => item && (item.childId === id || (key === ALERTS_KEY &&
            (String(item.id || '').includes(id) || (child && item.childName === child.name))));
          const filtered = arr.filter(item => item && !belongs(item));
          if (filtered.length !== arr.length) {
            recordDeletions(key, arr.filter(belongs));
            records.setItem(key, JSON.stringify(filtered));
          }
        }
      }
    } catch (e) {}
  });
}

/* ─── Deletion tombstones ─── */

/**
 * Remember that records were deleted so the sync server drops them on every
 * device. Without this, union-merging with the server copy brought deleted
 * appointments and checkups straight back. See js/server/syncMerge.js.
 * @param {string} key  collection key, e.g. 'chm-appointments'
 * @param {object[]} items  the records being deleted (records without an id are skipped)
 */
function recordDeletions(key, items) {
  const ids = (items || []).map(i => i && i.id).filter(recordId => recordId !== undefined && recordId !== null && recordId !== '');
  if (ids.length === 0) return;
  let list = [];
  try { list = JSON.parse(records.getItem(DELETED_KEY) || '[]'); } catch (e) { }
  if (!Array.isArray(list)) list = [];
  const known = new Set(list.map(t => t && t.id));
  const deletedAt = new Date().toISOString();
  ids.forEach(recordId => {
    const tombstoneId = `${key}:${recordId}`;
    if (!known.has(tombstoneId)) list.push({ id: tombstoneId, key, recordId: String(recordId), deletedAt });
  });
  records.setItem(DELETED_KEY, JSON.stringify(list));
}

/** Drop tombstoned records from a collection array. */
function withoutDeleted(key, arr, tombstones) {
  const ids = new Set(tombstones.filter(t => t && t.key === key).map(t => String(t.recordId)));
  if (ids.size === 0) return arr;
  return arr.filter(item => !(item && item.id !== undefined && ids.has(String(item.id))));
}

export function getChild(id) {
  if (!id) return null;
  return getChildren().find(c => c.id === id) || null;
}

export function reorderChildren(orderedIds) {
  const children = getChildren();
  const map = new Map(children.map(c => [c.id, c]));
  // Only the rows on screen were rearranged (one page of the table): they swap
  // places among the slots they already held, and everyone else stays put.
  const moved = orderedIds.map(id => map.get(id)).filter(Boolean);
  const onScreen = new Set(moved.map(c => c.id));
  const reordered = children.map(c => (onScreen.has(c.id) ? moved.shift() : c));
  records.setItem(CHILDREN_KEY, JSON.stringify(reordered));
}

/* ─── Activity Log ─── */

export function logActivity(type, subject, description) {
  const activities = getActivities();
  activities.unshift({ type, subject, description, timestamp: Date.now() });
  if (activities.length > 50) activities.length = 50;
  records.setItem(ACTIVITY_KEY, JSON.stringify(activities));
}

export function getActivities() {
  return JSON.parse(records.getItem(ACTIVITY_KEY) || '[]');
}

export function timeAgo(timestamp) {
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} minute${mins !== 1 ? 's' : ''} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours !== 1 ? 's' : ''} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days !== 1 ? 's' : ''} ago`;
}

/* ─── Pending Documents ─── */

/* ─── Uploaded Documents ─── */

export function getUploadedDocs() {
  return JSON.parse(records.getItem(DOCS_KEY) || '[]');
}

/** The server cannot store a longer file inside a record (Firestore's 1 MB limit); it has to go to Drive. */
export const MAX_INLINE_FILE = 900000;

export function addUploadedDoc(docName, childName, fileData, status = 'Verified', docType = 'Medical report', childId = null, driveFileId = null, driveUrl = null) {
  if (fileData && fileData.length > MAX_INLINE_FILE) throw new Error('File too large to keep in the record');
  const docs = getUploadedDocs();
  const newDoc = {
    id: `DOC-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    name: docName,
    child: childName,
    childName: childName,
    childId: childId,
    docType: docType,
    category: docType,
    meta: fileData ? `File · ${Math.round(fileData.length * 0.75 / 1024)} KB` : 'No file',
    status: status,
    image: fileData,
    fileData: fileData,
    driveFileId: driveFileId || null,
    driveUrl: driveUrl || null,
    timestamp: Date.now()
  };
  docs.unshift(newDoc);
  records.setItem(DOCS_KEY, JSON.stringify(docs));
  return newDoc;
}

export function updateUploadedDoc(docId, updates) {
  if (!docId) return null;
  const docs = getUploadedDocs();
  const doc = docs.find(d => d.id === docId);
  if (doc) {
    Object.assign(doc, updates, { updatedAt: Date.now() });
    // Once a family's report is in Google Drive, the record keeps only the
    // Drive link; carrying every file would soon fill the tab's working copy.
    if (updates.driveUrl && isFamilySpace()) {
      delete doc.image;
      delete doc.fileData;
    }
    records.setItem(DOCS_KEY, JSON.stringify(docs));
    return doc;
  }
  return null;
}

export function deleteUploadedDoc(idOrIndex) {
  const docs = getUploadedDocs();
  let deletedDoc = null;
  let updatedDocs;

  if (typeof idOrIndex === 'string' && idOrIndex.trim()) {
    deletedDoc = docs.find(d => (d.id && d.id === idOrIndex) || (d.name && d.name === idOrIndex));
    updatedDocs = docs.filter(d => d.id !== idOrIndex && d.name !== idOrIndex);
  } else if (typeof idOrIndex === 'number' && !isNaN(idOrIndex)) {
    deletedDoc = docs[idOrIndex];
    docs.splice(idOrIndex, 1);
    updatedDocs = docs;
  } else {
    updatedDocs = docs.filter(d => d.id !== idOrIndex);
  }

  recordDeletions(DOCS_KEY, getUploadedDocs().filter(d => !updatedDocs.some(u => u.id === d.id)));
  records.setItem(DOCS_KEY, JSON.stringify(updatedDocs));
  if (deletedDoc) {
    logActivity('doc_deleted', deletedDoc.child || deletedDoc.childName || 'Child', `Deleted document: ${deletedDoc.name || 'Medical Document'}`);
  }
  return updatedDocs;
}

export function getGrowthRecords(childId) {
  const all = JSON.parse(records.getItem(GROWTH_KEY) || '[]');
  all.sort((a, b) => (b.timestamp || new Date(b.date).getTime() || 0) - (a.timestamp || new Date(a.date).getTime() || 0));
  return childId ? all.filter(r => r.childId === childId) : all;
}

export function addGrowthRecord(record) {
  return saveGrowthRecord(record);
}

export function saveGrowthRecord(record) {
  const all = JSON.parse(records.getItem(GROWTH_KEY) || '[]');
  record.id = record.id || `GW-${Date.now()}`;
  record.timestamp = record.timestamp || Date.now();
  record.updatedAt = Date.now();
  record.date = record.date || todayLocal();
  record.height = record.height ? String(record.height).replace(/[^0-9.]/g, '').trim() : '';
  record.weight = record.weight ? String(record.weight).replace(/[^0-9.]/g, '').trim() : '';
  record.bmi = record.weight && record.height
    ? +(Number(record.weight) / ((Number(record.height) / 100) ** 2)).toFixed(1)
    : null;

  // Check if an existing record with the same ID or (same childId AND same date) exists
  const existingIdx = all.findIndex(r => (record.id && r.id === record.id) || (r.childId === record.childId && r.date && r.date === record.date));
  const vitalsSummary = [record.height && `${record.height}cm`, record.weight && `${record.weight}kg`, record.temperature && `${record.temperature}°F`, record.bp && `BP ${record.bp}`].filter(Boolean).join(', ') || 'Clinical checkup';
  if (existingIdx !== -1) {
    all[existingIdx] = { ...all[existingIdx], ...record };
    logActivity('growth_updated', record.childName || 'Child', `Updated vitals for ${record.date}: ${vitalsSummary}`);
  } else {
    all.unshift(record);
    logActivity('growth_logged', record.childName || 'Child', `New vitals for ${record.date}: ${vitalsSummary}`);
  }

  // Sort descending by date
  all.sort((a, b) => (new Date(b.date || b.timestamp).getTime() || 0) - (new Date(a.date || a.timestamp).getTime() || 0));
  records.setItem(GROWTH_KEY, JSON.stringify(all));

  // If this record belongs to a child, update the child's top-level vitals if it's the latest date
  if (record.childId) {
    const children = getChildren();
    const childIdx = children.findIndex(c => c.id === record.childId);
    if (childIdx !== -1) {
      const child = children[childIdx];
      const childRecords = all.filter(r => r.childId === record.childId);
      const newest = childRecords[0];
      if (newest && (newest.id === record.id || newest.date === record.date)) {
        if (record.height) child.height = record.height;
        if (record.weight) child.weight = record.weight;
        if (record.medicalConditions !== undefined) child.medicalConditions = record.medicalConditions;
        if (record.allergies !== undefined) child.allergies = record.allergies;
        if (record.medications !== undefined) child.medications = record.medications;
        if (record.dentalRemarks !== undefined) child.dentalRemarks = record.dentalRemarks;
        if (record.hygieneIndex !== undefined) child.hygieneIndex = record.hygieneIndex;
        if (record.healthStatus !== undefined) child.healthStatus = record.healthStatus;
        updateChild(child);
      }
    }
  }

  return record;
}

/**
 * Delete a checkup/growth record by id. Legacy records without an id are addressed
 * by date, which is only unique per child — so a date match is limited to childId,
 * never applied across every child's records on that day.
 */
export function deleteGrowthRecord(id, childId) {
  const all = JSON.parse(records.getItem(GROWTH_KEY) || '[]');
  const matches = (r) => (r.id && r.id === id) || (!r.id && r.date === id && (!childId || r.childId === childId));
  recordDeletions(GROWTH_KEY, all.filter(matches));
  records.setItem(GROWTH_KEY, JSON.stringify(all.filter(r => !matches(r))));
}

/* ─── Clinic & doctor on checkups ─── */

/**
 * The clinic and doctor entered most recently, used to prefill a new checkup so
 * staff who visit the same clinic every month type the names only once.
 * @returns {{clinicName: string, doctorName: string}}
 */
export function getLastClinicDoctor() {
  const recent = [...getGrowthRecords(), ...getAppointments()]
    .filter(r => r && (r.clinicName || r.doctorName))
    .sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0))[0];
  return { clinicName: recent?.clinicName || '', doctorName: recent?.doctorName || '' };
}

/* ─── Nutrition / Meal Log ─── */

/* ─── Medicine Management ─── */

export function getMedicines(childId) {
  const all = JSON.parse(records.getItem(MEDICINES_KEY) || '[]');
  return childId ? all.filter(m => m.childId === childId) : all;
}

export function addMedicine(med) {
  const all = JSON.parse(records.getItem(MEDICINES_KEY) || '[]');
  med.id = med.id || `MED-${Date.now()}`;
  med.timestamp = Date.now();
  all.unshift(med);
  records.setItem(MEDICINES_KEY, JSON.stringify(all));
  logActivity('medicine_added', med.childName || 'Child', `${med.medicineName} — ${med.dosage}`);
  return med;
}

/* ─── Appointments ─── */

export function getAppointments(childId) {
  const all = JSON.parse(records.getItem(APPOINTMENTS_KEY) || '[]');
  return childId ? all.filter(a => a.childId === childId) : all;
}

export function addAppointment(appt) {
  const all = JSON.parse(records.getItem(APPOINTMENTS_KEY) || '[]');

  // Guard against duplicate creation within 5 seconds for same child, date, time & type
  const isDuplicate = all.some(a =>
    a.childId === appt.childId &&
    a.date === appt.date &&
    (a.time || '10:00') === (appt.time || '10:00') &&
    a.type === appt.type &&
    Math.abs((a.timestamp || 0) - Date.now()) < 5000
  );
  if (isDuplicate) {
    console.warn('[Storage] Duplicate appointment creation prevented for:', appt.childName, appt.date);
    return all.find(a => a.childId === appt.childId && a.date === appt.date && (a.time || '10:00') === (appt.time || '10:00') && a.type === appt.type);
  }

  appt.id = appt.id || `APT-${appt.childId || 'GEN'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  appt.timestamp = Date.now();
  appt.updatedAt = appt.timestamp;
  all.unshift(appt);
  records.setItem(APPOINTMENTS_KEY, JSON.stringify(all));
  logActivity('appointment_added', appt.childName || 'Child', `${appt.type} on ${appt.date}`);
  return appt;
}

export function updateAppointment(appt) {
  const all = JSON.parse(records.getItem(APPOINTMENTS_KEY) || '[]');
  const idx = all.findIndex(a => a.id === appt.id);
  appt.updatedAt = Date.now();
  if (idx !== -1) all[idx] = appt;
  records.setItem(APPOINTMENTS_KEY, JSON.stringify(all));
  return appt;
}

export function deleteAppointment(id) {
  const all = JSON.parse(records.getItem(APPOINTMENTS_KEY) || '[]');
  recordDeletions(APPOINTMENTS_KEY, all.filter(a => String(a.id) === String(id)));
  const filtered = all.filter(a => String(a.id) !== String(id));
  records.setItem(APPOINTMENTS_KEY, JSON.stringify(filtered));
  return true;
}

/* ─── Yearly checkup plan (US-INST-105): a setting of the space, synced with the records ─── */

/** The tab's space name in the form used for the tenant, to tag the stored plan. */
export function checkupPlanSpace() {
  const session = getSession();
  const raw = session && (session.ngoSlug || session.ngo);
  return raw ? String(raw).toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-') : '';
}

/** The saved plan as an object, or null when none was saved for this space. */
export function getCheckupPlan() {
  try {
    const plan = JSON.parse(localStorage.getItem(CHECKUP_PLAN_KEY) || 'null');
    if (!plan || typeof plan !== 'object') return null;
    const space = checkupPlanSpace();
    if (space && plan.space && plan.space !== space) return null;
    return plan;
  } catch (e) { return null; }
}

export function saveCheckupPlan(plan) {
  const saved = { ...plan, space: checkupPlanSpace(), updatedAt: Date.now() };
  localStorage.setItem(CHECKUP_PLAN_KEY, JSON.stringify(saved));
  triggerSync();
  return saved;
}

/* ─── Health Records (Lab results, test reports) ─── */

export function getHealthRecords(childId) {
  const all = JSON.parse(records.getItem(HEALTH_RECORDS_KEY) || '[]');
  return childId ? all.filter(r => r.childId === childId) : all;
}

export function saveHealthRecord(record) {
  const all = JSON.parse(records.getItem(HEALTH_RECORDS_KEY) || '[]');
  record.id = record.id || `HR-${Date.now()}`;
  record.timestamp = record.timestamp || Date.now();
  record.updatedAt = Date.now();
  record.date = record.date || todayLocal();

  // Check if an existing record with same ID or (same childId AND same date) exists
  const existingIdx = all.findIndex(r => (record.id && r.id === record.id) || (r.childId === record.childId && r.date && r.date === record.date));
  if (existingIdx !== -1) {
    all[existingIdx] = { ...all[existingIdx], ...record };
    logActivity('health_record_updated', record.childName || 'Child', `Updated blood test report for ${record.date}`);
  } else {
    all.unshift(record);
    logActivity('health_record_logged', record.childName || 'Child', `New blood test report for ${record.date}`);
  }

  // Sort descending by date
  all.sort((a, b) => (new Date(b.date || b.timestamp).getTime() || 0) - (new Date(a.date || a.timestamp).getTime() || 0));
  records.setItem(HEALTH_RECORDS_KEY, JSON.stringify(all));
  return record;
}

export function deleteHealthRecord(id) {
  const all = JSON.parse(records.getItem(HEALTH_RECORDS_KEY) || '[]');
  const matches = (r) => r.id === id;
  recordDeletions(HEALTH_RECORDS_KEY, all.filter(matches));
  records.setItem(HEALTH_RECORDS_KEY, JSON.stringify(all.filter(r => !matches(r))));
}

/* ─── Alerts ─── */

export function getAlerts() {
  let alerts = JSON.parse(records.getItem(ALERTS_KEY) || '[]');
  const children = getChildren();
  const appointments = getAppointments();
  const medicines = getMedicines();
  const now = Date.now();
  const dynamicAlerts = [];

  // 1. Check for overdue appointments. A family's past visit counts as completed (computeAppointmentStatus).
  if (isFamilySpace()) alerts = alerts.filter(a => !String(a.id).startsWith('ALR-OVERDUE-'));
  else appointments.forEach(appt => {
    if (appt.status === 'Upcoming' && new Date(appt.date).getTime() < now - 24 * 3600 * 1000) {
      const alertId = `ALR-OVERDUE-${appt.id}`;
      if (!alerts.some(a => a.id === alertId)) {
        dynamicAlerts.push({
          id: alertId,
          type: 'warning',
          childName: appt.childName,
          message: `Reminder: Overdue appointment: ${appt.type} with ${appt.doctor} was scheduled for ${appt.date}`,
          timestamp: now,
          dismissed: false
        });
      }
    }
  });

  // 2. Check for missing Aadhaar or ID documents (children's homes only)
  if (!isFamilySpace()) children.forEach(child => {
    if (!child.idNumber || child.idNumber.trim() === '') {
      const alertId = `ALR-MISSING-ID-${child.id}`;
      if (!alerts.some(a => a.id === alertId)) {
        dynamicAlerts.push({
          id: alertId,
          type: 'info',
          childName: child.name,
          message: `Missing records: No ID card/Aadhaar registered for ${child.name}`,
          timestamp: now,
          dismissed: false
        });
      }
    }
  });

  // 3. Check for alarming blood test reports (hemoglobin < 11.0)
  const healthRecords = JSON.parse(records.getItem(HEALTH_RECORDS_KEY) || '[]');
  healthRecords.forEach(record => {
    if (record.hemoglobin && parseFloat(record.hemoglobin) < 11.0) {
      const alertId = `ALR-ANEMIA-${record.childId}-${record.date}`;
      if (!alerts.some(a => a.id === alertId)) {
        dynamicAlerts.push({
          id: alertId,
          type: 'critical',
          childName: record.childName,
          message: `Critical blood values: Low Hemoglobin (${record.hemoglobin} g/dL) detected on ${record.date}`,
          timestamp: now,
          dismissed: false
        });
      }
    }
  });

  // 4. Check for low supplies (medication ending soon)
  medicines.forEach(med => {
    if (med.status === 'Active' && med.endDate) {
      const remainingTime = new Date(med.endDate).getTime() - now;
      if (remainingTime > 0 && remainingTime < 3 * 24 * 3600 * 1000) {
        const alertId = `ALR-MED-LOW-${med.id}`;
        if (!alerts.some(a => a.id === alertId)) {
          dynamicAlerts.push({
            id: alertId,
            type: 'warning',
            childName: med.childName,
            message: `Running low: Medication "${med.medicineName}" supply ending soon (${med.endDate})`,
            timestamp: now,
            dismissed: false
          });
        }
      }
    }
  });

  if (dynamicAlerts.length > 0) {
    alerts = [...dynamicAlerts, ...alerts];
    records.setItem(ALERTS_KEY, JSON.stringify(alerts));
  }

  return alerts;
}

export function dismissAlert(id) {
  const all = getAlerts().map(a => a.id === id ? { ...a, dismissed: true } : a);
  records.setItem(ALERTS_KEY, JSON.stringify(all));
}

/* ─── Utility: Calculate age from DOB ─── */

export function calculateAge(dob) {
  if (!dob) return '';
  const birth = new Date(dob);
  if (isNaN(birth.getTime())) return '';
  const now = new Date();
  let years = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) years--;
  if (years < 1) {
    const months = (now.getFullYear() - birth.getFullYear()) * 12 + now.getMonth() - birth.getMonth();
    return `${months} mo`;
  }
  return `${years} yr`;
}

/* ─── Health Status Calculator ─── */

export function healthStatus(child) {
  const flags = [];
  // Check for anemia (low hemoglobin)
  const records = getHealthRecords(child.id);
  const latest = records.filter(r => r.hemoglobin).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  if (latest && parseFloat(latest.hemoglobin) < 11) flags.push('Anemia risk');
  // Check BMI
  const growth = getGrowthRecords(child.id);
  if (growth.length > 0) {
    const latest = growth[0];
    if (latest.bmi && latest.bmi < 16) flags.push('Undernourished');
  }
  // Check overdue checkups
  const appts = getAppointments(child.id);
  const overdue = appts.filter(a => a.status === 'Upcoming' && a.date < todayLocal());
  if (overdue.length > 0) flags.push('Overdue checkup');

  // Check allergies / medical conditions
  if (child.medicalConditions && child.medicalConditions.trim()) flags.push('Has conditions');

  if (flags.length === 0) return { level: 'good', label: 'Healthy', flags };
  if (flags.some(f => f.includes('Anemia') || f.includes('Undernourished'))) return { level: 'critical', label: 'Needs attention', flags };
  return { level: 'warning', label: 'Review needed', flags };
}

/* ───────────────────────────────────────────────────────
   DATA SYNC WITH SERVER-SIDE DB
   ─────────────────────────────────────────────────────── */
let isSyncing = false;
let serverRejectedSignIn = false;
/** A sync was asked for while another load or sync was running. */
let syncPending = false;
/** Keys edited while a sync was running. Its reply predates those edits, so it must not replace them. */
const writesDuringSync = new Set();

/** Which NGO the records cached in this browser belong to. */
const TENANT_KEY = 'chm-tenant';

/** Every cached collection; together they belong to one NGO at a time. */
const TENANT_DATA_KEYS = [
  CHILDREN_KEY, ACTIVITY_KEY, PENDING_KEY, DOCS_KEY, GROWTH_KEY, NUTRITION_KEY, MEDICINES_KEY,
  APPOINTMENTS_KEY, EMERGENCY_KEY, EXPENSES_KEY, ALERTS_KEY, HEALTH_RECORDS_KEY, DELETED_KEY
];

/**
 * Drop the cached records when the signed-in account belongs to a different NGO
 * than the one they were cached for. Without this, signing in to another NGO in
 * the same browser uploaded the previous NGO's children into it. Those records
 * are already on their own NGO's server; this NGO's records load right after.
 */
function guardTenantCache() {
  const session = getSession();
  const raw = session && (session.ngoSlug || session.ngo);
  if (!raw) return;
  const tenant = String(raw).toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
  const cached = records.getItem(TENANT_KEY);
  // A checkup plan left in this browser by another space must never be sent to this one.
  try {
    const plan = JSON.parse(localStorage.getItem(CHECKUP_PLAN_KEY) || 'null');
    if (plan && plan.space !== tenant) localStorage.removeItem(CHECKUP_PLAN_KEY);
  } catch (e) { localStorage.removeItem(CHECKUP_PLAN_KEY); }
  if (cached === tenant) return;
  if (cached) TENANT_DATA_KEYS.forEach(key => records.removeItem(key));
  writeQuietly(TENANT_KEY, tenant);
}

/**
 * True when the server answered the last load with 401: this browser still looks
 * signed in, but its Google sign-in has expired, so nothing can load or save.
 */
export function signInExpired() {
  return serverRejectedSignIn;
}

/**
 * Hydrate state directly from server on fresh browser open / login
 */
export async function hydrateFromServer() {
  guardTenantCache();
  try {
    isSyncing = true;
    writesDuringSync.clear();
    const res = await apiFetch('/api/sync');
    serverRejectedSignIn = res.status === 401;
    if (res.ok) {
      const serverData = await res.json();
      if (serverData && typeof serverData === 'object') {
        let hasLocalChangesToPush = false;
        // Deletions known to either side, so a stale local copy is not revived below.
        const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
        const tombstones = [...parseList(serverData[DELETED_KEY]), ...parseList(records.getItem(DELETED_KEY))];
        Object.keys(serverData).forEach(k => {
          if (serverData[k] !== null && serverData[k] !== undefined && serverData[k] !== 'null') {
            if (k.startsWith('chm-')) {
              // Safely merge server array with local array so offline/unsynced local entries are never lost
              const localRaw = records.getItem(k);
              if (localRaw) {
                try {
                  const localArr = JSON.parse(localRaw);
                  const serverArr = JSON.parse(serverData[k]);
                  if (Array.isArray(localArr) && Array.isArray(serverArr) && localArr.length > 0) {
                    const itemMap = new Map();
                    // Same identity rule as the server (js/server/syncMerge.js): id first,
                    // so an edited appointment replaces its old copy instead of duplicating.
                    const keyFn = item => {
                      if (!item) return '';
                      if (item.id) return String(item.id);
                      if (item.childId && item.date && item.time && item.type) return `APT_${item.childId}_${item.date}_${item.time}_${item.type}`;
                      if (item.childId && item.date) return `${item.childId}_${item.date}_${item.recordType || ''}`;
                      return JSON.stringify(item);
                    };
                    serverArr.forEach(item => { if (item) itemMap.set(keyFn(item), item); });
                    localArr.forEach(item => {
                      if (!item) return;
                      const id = keyFn(item);
                      const fromServer = itemMap.get(id);
                      if (!fromServer) {
                        hasLocalChangesToPush = true;
                      } else if ((Number(fromServer.updatedAt) || 0) > (Number(item.updatedAt) || 0)) {
                        // Edited on another device after this copy was saved: keep the newer one.
                        return;
                      }
                      itemMap.set(id, item);
                    });
                    const merged = withoutDeleted(k, Array.from(itemMap.values()), tombstones);
                    writeQuietly(k, JSON.stringify(merged));
                    return;
                  }
                } catch (e) { }
              }
            }
            if (writesDuringSync.has(k)) return;
            writeQuietly(k, serverData[k]);
          }
        });
        if (hasLocalChangesToPush) {
          setTimeout(() => { syncWithServer().catch(() => {}); }, 600);
        }
        return true;
      }
    }
  } catch (e) {
    console.warn('[Storage] Hydration notice:', e);
  } finally {
    isSyncing = false;
    if (syncPending) {
      syncPending = false;
      syncWithServer().catch(() => {});
    }
  }
  return false;
}

export async function syncWithServer() {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  guardTenantCache();
  if (isSyncing) {
    syncPending = true;
    return;
  }
  let synced = false;
  try {
    isSyncing = true;
    writesDuringSync.clear();
    showProgressBar(45);
    const keys = [
      CHILDREN_KEY, ACTIVITY_KEY, PENDING_KEY, DOCS_KEY, GROWTH_KEY,
      NUTRITION_KEY, MEDICINES_KEY, APPOINTMENTS_KEY, EMERGENCY_KEY,
      EXPENSES_KEY, ALERTS_KEY, HEALTH_RECORDS_KEY, DELETED_KEY,
      'sample-org-name', 'sample-org-code', 'sample-org-email', 'sample-org-timezone',
      CHECKUP_PLAN_KEY
    ];

    // Pack local state
    const payload = {};
    keys.forEach(k => {
      payload[k] = isRecordKey(k) ? records.getItem(k) : localStorage.getItem(k);
    });

    // POST payload to merge/save on server (relative URL + auth token)
    const res = await apiFetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const serverData = await res.json();
      // Apply merged state from server without scheduling another sync
      Object.keys(serverData).forEach(k => {
        if (writesDuringSync.has(k)) return;
        if (serverData[k] !== null && serverData[k] !== undefined && serverData[k] !== 'null') {
          writeQuietly(k, serverData[k]);
        }
      });
      synced = true;
    } else if (res.status >= 500) {
      retrySyncLater();
    }
  } catch (err) {
    console.warn('Sync failed (offline or server starting):', err);
    retrySyncLater();
  } finally {
    isSyncing = false;
    hideProgressBar();
    if (syncPending) {
      syncPending = false;
      syncWithServer().catch(() => {});
    }
  }
  return synced;
}

/**
 * Finish saving this tab's edits: waits for a save in progress, then sends any
 * edit still waiting to be sent. Resolves false when the edits could not be saved.
 */
export async function saveNow({ always = false } = {}) {
  for (let waited = 0; isSyncing && waited < 15000; waited += 100) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (isSyncing) return false;
  if (always || syncDebounceTimer || syncPending) return syncWithServer();
  return true;
}

/** The server could not save (offline or a database error): try again shortly. */
function retrySyncLater() {
  if (syncDebounceTimer) return;
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    syncWithServer().catch(() => {});
  }, 15000);
}

/**
 * Save any pending edits, then remove this tab's working copy of the records.
 * Used at sign-out. If the save fails, the copy stays until the tab is closed
 * so the edits can still be retried.
 */
export async function clearLocalRecords() {
  const saved = await saveNow({ always: true }).catch(() => false);
  if (!saved) return false;
  [...TENANT_DATA_KEYS, TENANT_KEY].forEach(key => sessionStorage.removeItem(key));
  return true;
}

let syncDebounceTimer = null;

function triggerSync() {
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    syncWithServer().catch(err => console.warn('Background sync failed:', err));
  }, 1500);
}

/**
 * Write a value from the server without scheduling another sync. Records go to
 * this tab's working copy; the home's settings ("sample-org-" keys) stay in
 * localStorage.
 */
function writeQuietly(key, value) {
  if (isRecordKey(key)) sessionStorage.setItem(key, value);
  else localStorage.setItem(key, value);
}

/** Both copies of one record list, without duplicates (the tab's copy wins). */
function unionRecordLists(tabRaw, oldRaw) {
  try {
    const tab = JSON.parse(tabRaw || '[]');
    const old = JSON.parse(oldRaw || '[]');
    if (!Array.isArray(tab) || !Array.isArray(old)) return tabRaw ?? oldRaw;
    const keyOf = item => (item && item.id ? String(item.id) : JSON.stringify(item));
    const seen = new Set(tab.map(keyOf));
    return JSON.stringify([...tab, ...old.filter(item => item && !seen.has(keyOf(item)))]);
  } catch (e) {
    return tabRaw ?? oldRaw;
  }
}

/**
 * Older versions kept the records in localStorage, which outlives the tab.
 * Merge anything left there into this tab's working copy, so unsynced edits
 * still reach the server, and remove it from localStorage.
 */
function moveRecordsOutOfLocalStorage() {
  TENANT_DATA_KEYS.forEach(key => {
    const old = localStorage.getItem(key);
    if (old === null) return;
    sessionStorage.setItem(key, unionRecordLists(sessionStorage.getItem(key), old));
    localStorage.removeItem(key);
  });
  const tenant = localStorage.getItem(TENANT_KEY);
  if (tenant !== null && sessionStorage.getItem(TENANT_KEY) === null) sessionStorage.setItem(TENANT_KEY, tenant);
  // Leftovers from older versions, including an item named "setItem" written by
  // an old attempt to wrap localStorage.setItem.
  [TENANT_KEY, 'sample-alerts', 'sample-students', 'sample-children', 'setItem'].forEach(key => localStorage.removeItem(key));
}
moveRecordsOutOfLocalStorage();

/* ─── Moving records from the retired Render site ─── */

function readBackupKeys() {
  const raw = {};
  BACKUP_KEYS.forEach(key => { raw[key] = isRecordKey(key) ? records.getItem(key) : localStorage.getItem(key); });
  return raw;
}

/** The records this tab holds, packed for /api/import on the live site. */
export function exportBackup() {
  return buildBackup(readBackupKeys(), window.location.host);
}


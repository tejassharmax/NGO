/**
 * family.js
 * The screens of a family space: an overview, the family members, one member's
 * health profile, the add/edit member form, and their reports and documents.
 *
 * A family member is stored like a child record, so these pages read the same
 * collections and use the same actions (data-edit, data-delete, the upload and
 * checkup forms) as the children's home screens. Each function returns the page
 * content; renderPage in router.js wraps it in the app shell.
 */

import { icon, initials, pagePath, escapeHTML, formatDate, todayLocal } from '../core/utils.js';
import { getChildren, getChild, getUploadedDocs, getAppointments, getGrowthRecords, getHealthRecords, calculateAge } from '../core/storage.js';
import { growthStandardsCardHTML, ageInMonths } from '../health/whoGrowth.js';
import { heading, statCard, formatDateForInput, getURLParam, getDynamicGreeting } from '../ui/ui.js';
import { clinicalSectionHTML } from '../health/clinicalSection.js';
import { insuranceCardHTML, insuranceFormSection } from './insurance.js';
import { vaccinationPanelHTML } from '../health/vaccinePanel.js';
import { computeAppointmentStatus, formatSingleDisplayTime } from '../google/googleCalendar.js';
import { personLabel, spaceName, RELATIONS } from '../core/space.js';
import { isAdmin } from '../ui/reveal.js';
import { activePartners } from '../account/partners.js';
import { suggestListHTML } from '../ui/combobox.js';
import { CONDITIONS, ALLERGIES } from '../health/conditions.js';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/* ─── Helpers ─── */

/** A member's documents: matched by ID, or by name for uploads that carry only a name. */
function documentsFor(member) {
  const name = (member.name || '').toLowerCase();
  return getUploadedDocs().filter(d =>
    d.childId === member.id ||
    (d.childName && d.childName.toLowerCase() === name) ||
    (d.child && d.child.toLowerCase() === name)
  );
}

/** "Mother · 58 years" */
function memberSubtitle(member) {
  const age = calculateAge(member.dob);
  return [member.relation, age ? `${age}` : ''].filter(Boolean).join(' · ') || 'Family member';
}

const ADULT_RELATIONS = ['Self', 'Father', 'Mother', 'Spouse', 'Grandfather', 'Grandmother'];

/** 18 or over: no vaccination schedule and no growth chart. Without a birth date, the relation says so. */
export function isAdult(member, today = todayLocal()) {
  if (ageInMonths(member.dob, today) === null) return ADULT_RELATIONS.includes(member.relation);
  return String(member.dob).slice(0, 10) <= `${today.slice(0, 4) - 18}${today.slice(4)}`;
}

/** Appointments that have not happened yet, soonest first. */
function upcomingAppointments() {
  return getAppointments()
    .filter(a => computeAppointmentStatus(a) !== 'Completed')
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

function avatar(name, size = 44) {
  return `<span aria-hidden="true" style="display:grid; place-items:center; flex:0 0 ${size}px; width:${size}px; height:${size}px; border-radius:50%; background:var(--color-primary-soft, #eef4ef); color:var(--color-primary); font-weight: 600; font-size:${Math.round(size * 0.36)}px;">${initials(name)}</span>`;
}

function emptyState(glyph, title, text, action = '') {
  return `<div class="empty-state" style="padding:36px 24px;"><span class="empty-state__icon">${icon(glyph)}</span><h3>${title}</h3><p>${text}</p>${action ? `<div style="margin-top:16px;">${action}</div>` : ''}</div>`;
}

const addMemberButton = (label = 'Add family member') => `<a class="button button--primary" href="${pagePath('register-child')}">${icon('plus')}${label}</a>`;
const uploadButton = `<button class="button" type="button" data-open-upload-modal>${icon('upload')}Upload a report</button>`;

/** One report or document, with its Google Drive link and a delete button. */
function documentCard(doc) {
  const inDrive = !!doc.driveUrl;
  return `
    <article class="card document-card doc-card">
      <div class="doc-card__head">
        <h3>${escapeHTML(doc.name || doc.title || 'Report')}</h3>
        <button class="icon-button icon-button--small tooltip doc-card__delete" data-tooltip="Delete" type="button" aria-label="Delete ${escapeHTML(doc.name || 'report')}" data-delete-doc-id="${escapeHTML(doc.id || '')}">${icon('trash')}</button>
      </div>
      <div class="detail-list detail-list--single">
        <div class="detail-row"><span>Type</span><b>${escapeHTML(doc.docType || doc.category || 'Report')}</b></div>
        ${doc.date ? `<div class="detail-row"><span>Report date</span><b>${escapeHTML(formatDate(doc.date))}</b></div>` : ''}
        <div class="detail-row"><span>Added</span><b>${escapeHTML(doc.uploadDate || formatDate(doc.timestamp) || 'Recently')}</b></div>
      </div>
      <div class="doc-card__foot">
        ${inDrive
          ? `<a class="button button--sm" href="${escapeHTML(doc.driveUrl)}" target="_blank" rel="noopener noreferrer">${icon('external')}Open in Drive</a>`
          : `<span class="doc-card__status">Not in Drive yet</span>`}
        ${!inDrive && (doc.fileData || doc.image) ? `<button class="button button--sm" type="button" data-sync-doc-id="${escapeHTML(doc.id)}">${icon('refresh')}Save to Drive</button>` : ''}
      </div>
    </article>`;
}

function documentGrid(docs) {
  return `<div class="document-grid">${docs.map(documentCard).join('')}</div>`;
}

function appointmentList(appointments) {
  if (appointments.length === 0) {
    return emptyState('calendar', 'Nothing coming up', 'Appointments you book will appear here.', `<a class="button" href="${pagePath('appointments')}">${icon('calendar')}Book an appointment</a>`);
  }
  return `<div class="detail-list detail-list--single">${appointments.map(a => `
    <div class="detail-row">
      <span><b style="color:var(--color-text);">${escapeHTML(personLabel(a.childName) || 'Family member')}</b><br><span style="font-size:12px;">${escapeHTML(a.type || 'Appointment')}${a.doctor ? ` · ${escapeHTML(a.doctor)}` : ''}</span></span>
      <b>${escapeHTML(formatDate(a.date) || a.date || '')}<br><span style="font-size:12px; font-weight:500; color:var(--color-text-muted);">${escapeHTML(formatSingleDisplayTime(a.time || '10:00 AM'))}</span></b>
    </div>`).join('')}</div>`;
}

/** One row of "Recent reports": what it is, whose, when, and a way to open it. */
function recentReportRow(d) {
  const person = personLabel(d.childName || d.child || '');
  const added = d.uploadDate || formatDate(d.timestamp) || '';
  const meta = [person, d.docType || d.category, added].filter(Boolean).map(escapeHTML).join(' · ');
  const action = d.driveUrl
    ? `<a class="button button--sm" href="${escapeHTML(d.driveUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${escapeHTML(d.name || 'report')} in Google Drive">${icon('external')}Open</a>`
    : `<span class="report-list__status">Not in Drive yet</span>`;
  return `
    <li class="report-list__item">
      <span class="report-list__icon" aria-hidden="true">${icon('file')}</span>
      <span class="report-list__text">
        <b class="report-list__name">${escapeHTML(d.name || 'Report')}</b>
        ${meta ? `<span class="report-list__meta">${meta}</span>` : ''}
      </span>
      ${action}
    </li>`;
}

/* ─── Overview ─── */

export function familyOverviewContent() {
  const members = getChildren();
  const docs = getUploadedDocs();
  const upcoming = upcomingAppointments();
  const recentDocs = [...docs].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 6);

  const membersHTML = members.length === 0
    ? emptyState('users', 'Add the people in your family', 'Start with yourself, then your parents, spouse or children. Reports are kept per person.', addMemberButton())
    : `<ul class="member-list">${members.map(m => {
        const reports = documentsFor(m);
        const last = reports.map(d => d.timestamp || Date.parse(d.date || '') || 0).sort((x, y) => y - x)[0];
        return `<li><a class="member-row" href="${pagePath('child-profile')}?id=${encodeURIComponent(m.id)}">
          ${avatar(m.name)}
          <span class="member-row__main"><span class="member-row__name">${escapeHTML(m.name)}</span><span class="member-row__meta">${[memberSubtitle(m), m.blood ? 'Blood group ' + m.blood : ''].filter(Boolean).map(escapeHTML).join(' · ')}</span></span>
          <span class="member-row__stat">${reports.length ? `${reports.length} report${reports.length === 1 ? '' : 's'}${last ? ` · last ${formatDate(last)}` : ''}` : 'No reports yet'}</span>
          ${icon('chevronRight')}
        </a></li>`;
      }).join('')}</ul>`;

  const rename = isAdmin() ? `<button class="icon-button icon-button--small tooltip" type="button" data-rename-space data-tooltip="Rename your family space" aria-label="Rename your family space">${icon('pencil')}</button>` : '';

  return `${heading(`${getDynamicGreeting(spaceName())}${rename}`, new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }), `${members.length ? uploadButton : ''}${addMemberButton('Add member')}`)}
  <div class="stat-grid">
    ${statCard('Members', members.length.toLocaleString(), 'users', 'blue')}
    ${statCard('Reports', docs.length.toLocaleString(), 'file', 'cyan')}
    ${statCard('Upcoming appointments', upcoming.length.toLocaleString(), 'calendar', 'amber')}
  </div>
  <section class="card">
    <header class="card__header"><div><h2 class="card__title">Family members</h2></div>${members.length ? `<a class="button button--sm" href="${pagePath('children')}">Manage</a>` : ''}</header>
    <div class="card__body">${membersHTML}</div>
  </section>
  <div class="card-row card-row--spaced">
    <section class="card">
      <header class="card__header"><div><h2 class="card__title">Recent reports</h2></div><a class="button button--sm" href="${pagePath('documents')}">All reports</a></header>
      <div class="card__body">${recentDocs.length === 0
        ? emptyState('file', 'No reports yet', 'Lab reports, prescriptions and scans are saved to your Google Drive.', members.length ? uploadButton : '')
        : `<ul class="report-list">${recentDocs.map(recentReportRow).join('')}</ul>`}</div>
    </section>
    <section class="card">
      <header class="card__header"><div><h2 class="card__title">Upcoming appointments</h2></div><a class="button button--sm" href="${pagePath('appointments')}">Calendar</a></header>
      <div class="card__body">${appointmentList(upcoming.slice(0, 6))}</div>
    </section>
  </div>
  ${partnerCardsHTML()}`;
}

/** "Book a lab test" cards for live partners only; empty while no partner is enabled with a URL. */
function partnerCardsHTML() {
  const partners = activePartners();
  if (partners.length === 0) return '';
  return `<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:20px; margin-top:20px;">${partners.map(p => `
    <section class="card">
      <div class="card__body" style="padding:16px; display:flex; gap:12px; align-items:center; justify-content:space-between; flex-wrap:wrap;">
        <div style="min-width:0;">
          <h2 class="card__title" style="margin:0 0 4px;">Book a lab test</h2>
          <p style="font-size:12.5px; color:var(--color-text-muted); margin:0;">Partner link. Ayusha may earn a commission.</p>
        </div>
        <a class="button button--sm" href="${escapeHTML(p.url)}" target="_blank" rel="noopener noreferrer sponsored">${escapeHTML(p.name)}</a>
      </div>
    </section>`).join('')}</div>`;
}

/* ─── Family members ─── */

export function familyMembersContent() {
  const members = getChildren();
  const cards = members.map(m => {
    const docsCount = documentsFor(m).length;
    const health = [m.medicalConditions, m.allergies ? `Allergies: ${m.allergies}` : ''].filter(Boolean).join(' · ');
    return `
      <article class="card document-card">
        <div class="document-card__body" style="padding:18px;">
          <div style="display:flex; gap:12px; align-items:center; margin-bottom:12px;">
            ${avatar(m.name, 48)}
            <div style="min-width:0;">
              <h3 style="font-size:16px; font-weight: 600; margin:0;"><a class="member-card__name" href="${pagePath('child-profile')}?id=${encodeURIComponent(m.id)}">${escapeHTML(m.name).replace(/\S+\s*$/, last => `<span>${last}${icon('eye')}</span>`)}</a></h3>
              <p style="font-size:12.5px; color:var(--color-text-muted); margin:2px 0 0;">${escapeHTML(memberSubtitle(m))}</p>
            </div>
            <div class="member-card__tools">
              <button class="icon-button icon-button--small tooltip" data-tooltip="Upload a report" type="button" aria-label="Upload a report for ${escapeHTML(m.name)}" data-open-upload-modal data-person-id="${escapeHTML(m.id)}">${icon('upload')}</button>
            <button class="icon-button icon-button--small tooltip" data-tooltip="Edit" type="button" aria-label="Edit ${escapeHTML(m.name)}" data-edit="${escapeHTML(m.id)}">${icon('pencil')}</button>
            <button class="icon-button icon-button--small tooltip" data-tooltip="Remove" type="button" aria-label="Remove ${escapeHTML(m.name)}" data-delete="${escapeHTML(m.id)}">${icon('trash')}</button>
            </div>
          </div>
          <p class="member-card__facts">${[m.gender, m.blood ? 'Blood group ' + m.blood : '', `${docsCount} report${docsCount === 1 ? '' : 's'}`].filter(Boolean).map(escapeHTML).join(' · ')}</p>
          <p style="font-size:12.5px; color:var(--color-text-muted); margin:0;">${escapeHTML(health) || 'No conditions or allergies noted'}</p>
        </div>
      </article>`;
  }).join('');

  return `${heading('Family members', 'Everyone whose health records you keep here.', addMemberButton())}
  <section class="card">
    <div class="card__body">${members.length === 0
      ? emptyState('users', 'No family members yet', 'Add yourself and the people in your family to keep their health records together.', addMemberButton())
      : `<div class="document-grid member-grid">${cards}</div>`}</div>
  </section>`;
}

/* ─── One member's health profile ─── */

const PROFILE_TABS = ['documents', 'clinical', 'vaccines', 'overview'];

export function familyMemberContent() {
  const member = getChild(getURLParam('id'));
  if (!member) {
    return `<div class="card"><div class="card__body">${emptyState('users', 'This person is not in your family space', 'They may have been removed.', `<a class="button" href="${pagePath('children')}">Family members</a>`)}</div></div>`;
  }

  const age = calculateAge(member.dob);
  const docs = documentsFor(member);
  const growth = getGrowthRecords(member.id);
  const healthRecs = getHealthRecords(member.id);
  const latestCheckup = growth[0] || {};
  const latestBlood = healthRecs[0] || {};
  const saved = sessionStorage.getItem('chm_active_profile_tab');
  const adult = isAdult(member);
  const activeTab = PROFILE_TABS.includes(saved) && !(adult && saved === 'vaccines') ? saved : 'documents';
  const show = tab => (activeTab === tab ? 'display: block;' : 'display: none;');
  const row = (label, value) => (value && String(value).trim() ? `<div class="detail-row"><span>${label}</span><b>${escapeHTML(value)}</b></div>` : '');

  const documentsPanel = `
    <section class="card">
      <header class="card__header" style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
        <div><h2 class="card__title">Medical reports</h2><p class="card__caption">Lab reports, prescriptions and scans for ${escapeHTML(member.name)}, saved to your Google Drive</p></div>
        <button class="button button--primary button--sm" type="button" data-open-upload-modal data-person-id="${escapeHTML(member.id)}">${icon('upload')} Upload a report</button>
      </header>
      <div class="card__body">${docs.length === 0
        ? emptyState('file', 'No reports yet', `Upload ${escapeHTML(member.name)}’s lab reports, prescriptions or scans to keep them in one place.`)
        : documentGrid(docs)}</div>
    </section>`;

  const overviewPanel = `
    <div class="card-row">
      <section class="card">
        <header class="card__header"><div><h2 class="card__title">Details</h2><p class="card__caption">Personal and health information</p></div><button class="icon-button icon-button--small" type="button" data-edit="${escapeHTML(member.id)}" aria-label="Edit details">${icon('pencil')}</button></header>
        <div class="card__body"><div class="detail-list">
          ${row('Date of birth', member.dob ? formatDate(member.dob) : '')}
          ${row('Phone', member.phone)}
          ${row('Email', member.email)}
          ${row('Medical conditions', member.medicalConditions)}
          ${row('Current medicines', member.medications)}
          ${row('Notes', member.notes)}
        </div></div>
      </section>
      ${insuranceCardHTML(member, { stacked: false })}
      <section class="card">
        <header class="card__header"><div><h2 class="card__title">Latest readings</h2><p class="card__caption">From the most recent checkup and blood test</p></div><button class="button button--sm" type="button" data-switch-profile-tab="clinical">${icon('plus')}Add</button></header>
        <div class="card__body"><div class="detail-list">
          ${row('Checkup date', latestCheckup.date ? formatDate(latestCheckup.date) : '')}
          ${row('Blood pressure', latestCheckup.bp)}
          ${row('Weight', latestCheckup.weight ? `${latestCheckup.weight} kg` : '')}
          ${row('Pulse', latestCheckup.pulse ? `${latestCheckup.pulse} bpm` : '')}
          ${row('SpO₂', latestCheckup.spo2 ? `${latestCheckup.spo2} %` : '')}
          ${row('Temperature', latestCheckup.temperature ? `${latestCheckup.temperature} °F` : '')}
          ${row('Blood test date', latestBlood.date ? formatDate(latestBlood.date) : '')}
          ${row('Haemoglobin', latestBlood.hemoglobin ? `${latestBlood.hemoglobin} g/dL` : '')}
          ${row('Platelets', latestBlood.platelets ? `${latestBlood.platelets} Lakhs` : '')}
        </div></div>
      </section>
    </div>`;

  return `
  <section class="card">
    <div class="profile-header">
      ${avatar(member.name, 64)}
      <div class="profile-header__copy">
        <h2>${escapeHTML(member.name)}</h2>
        <p>${[memberSubtitle(member), member.gender, member.blood ? 'Blood group ' + member.blood : ''].filter(Boolean).map(escapeHTML).join(' · ')}</p>
        ${member.allergies ? `<div class="profile-header__meta"><span class="badge badge--warning">Allergies: ${escapeHTML(member.allergies)}</span></div>` : ''}
      </div>
      <div class="profile-header__actions">
        <button class="button button--primary" type="button" data-edit="${escapeHTML(member.id)}">${icon('pencil')}Edit details</button>
        <details class="menu">
          <summary class="icon-button" aria-label="More actions">${icon('more')}</summary>
          <div class="menu__list" role="menu">
            <button class="menu__item" type="button" role="menuitem" data-open-child-sheet="${escapeHTML(member.id)}" data-child-name="${escapeHTML(member.name)}">${icon('googleSheets')}Open Google Sheet</button>
            <button class="menu__item" type="button" role="menuitem" data-print-export="card" data-person-id="${escapeHTML(member.id)}">${icon('printer')}Emergency card</button>
            <button class="menu__item" type="button" role="menuitem" data-print-export="doctor" data-person-id="${escapeHTML(member.id)}">${icon('send')}Share with doctor</button>
          </div>
        </details>
      </div>
    </div>
    <div class="profile-tabs">
      <div class="tabs" role="tablist">
        <button class="tab ${activeTab === 'documents' ? 'tab--active' : ''}" type="button" data-profile-tab="documents">Medical reports (${docs.length})</button>
        <button class="tab ${activeTab === 'clinical' ? 'tab--active' : ''}" type="button" data-profile-tab="clinical">Checkups &amp; tests</button>
        ${adult ? '' : `<button class="tab ${activeTab === 'vaccines' ? 'tab--active' : ''}" type="button" data-profile-tab="vaccines">Vaccinations</button>`}
        <button class="tab ${activeTab === 'overview' ? 'tab--active' : ''}" type="button" data-profile-tab="overview">Details</button>
      </div>
    </div>
  </section>
  <div class="profile-tab-content-container" style="margin-top: 20px;">
    <div data-tab-panel="documents" style="${show('documents')}">${documentsPanel}</div>
    <div data-tab-panel="clinical" style="${show('clinical')}">${adult ? '' : `<div style="margin-bottom:20px;">${growthStandardsCardHTML(member, growth)}</div>`}${clinicalSectionHTML(member, growth, healthRecs)}</div>
    ${adult ? '' : `<div data-tab-panel="vaccines" style="${show('vaccines')}">${vaccinationPanelHTML(member)}</div>`}
    <div data-tab-panel="overview" style="${show('overview')}">${overviewPanel}</div>
  </div>`;
}

/* ─── Add or edit a family member ─── */

export function familyMemberFormContent() {
  const editId = getURLParam('edit');
  const member = editId ? getChild(editId) : null;
  const parts = (member?.name || '').split(/\s+/);
  const value = key => escapeHTML(member?.[key] || '');
  const input = (label, name, val, type = 'text', extra = '') =>
    `<label class="field"><span class="field__label">${label}</span><input class="input" name="${name}" type="${type}" value="${val}" ${extra}></label>`;
  const select = (label, name, options, current, required = false) =>
    `<label class="field"><span class="field__label">${label}</span><select class="input" name="${name}" ${required ? 'required' : ''}><option value="" ${current ? '' : 'selected'} ${required ? 'disabled' : ''}>Select</option>${options.map(o => `<option value="${o}" ${o === current ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
  const textarea = (label, name, placeholder) =>
    `<label class="field form-span-all"><span class="field__label">${label}</span><textarea class="textarea" name="${name}" placeholder="${placeholder}">${value(name)}</textarea></label>`;

  const suggestList = (label, name, options, placeholder) =>
    `<div class="field form-span-all"><label class="field__label" for="member-${name}">${label}</label>${suggestListHTML({ name, id: `member-${name}`, options, value: member?.[name] || '', placeholder })}</div>`;

  const cancelHref = member ? `${pagePath('child-profile')}?id=${encodeURIComponent(member.id)}` : pagePath('children');
  const title = member ? `Edit ${escapeHTML(member.name)}` : 'Add family member';

  return `${heading(title, 'Fields marked with an asterisk are required.', `<a class="button button--ghost" href="${cancelHref}">Cancel</a><button class="button button--primary" form="child-form" type="submit">${member ? 'Save changes' : 'Add to family'}</button>`)}
  <div class="form-layout"><form class="card" id="child-form">${member ? `<input type="hidden" name="id" value="${escapeHTML(member.id)}">` : ''}
    <section class="form-section"><div class="form-section__heading"><h2 class="card__title">About them</h2><p>Who they are and how they are related to you.</p></div>
      <div class="form-grid--two">
        ${input('First name *', 'firstName', escapeHTML(parts[0] || ''), 'text', 'required placeholder="e.g. Asha"')}
        ${input('Last name', 'lastName', escapeHTML(parts.slice(1).join(' ')), 'text', 'placeholder="e.g. Pandya"')}
        ${select('Relation *', 'relation', RELATIONS, member?.relation || '', true)}
        ${input('Date of birth', 'birthDate', member ? formatDateForInput(member.dob) : '', 'date', `max="${todayLocal()}"`)}
        ${select('Gender *', 'gender', ['Male', 'Female', 'Other'], member?.gender || '', true)}
        ${select('Blood group', 'blood', BLOOD_GROUPS, member?.blood || '')}
        ${input('Phone', 'phone', value('phone'), 'tel', 'placeholder="+91 00000 00000"')}
        <label class="field"><span class="field__label">Email</span><input class="input" name="email" type="email" value="${value('email')}" ${isAdmin() ? 'placeholder="name@gmail.com"' : 'readonly'} aria-describedby="email-hint"><span class="field__hint" id="email-hint">${isAdmin() ? 'They can sign in with this Google account and see your whole family\'s records.' : 'Only the person who started this family space can change this.'}</span></label>
      </div>
    </section>
    <section class="form-section"><div class="form-section__heading"><h2 class="card__title">Health</h2><p>Anything a doctor should know.</p></div>
      <div class="form-grid--two">
        ${suggestList('Medical conditions', 'medicalConditions', CONDITIONS, 'Type or choose, e.g. Diabetes, Asthma')}
        ${suggestList('Allergies', 'allergies', ALLERGIES, 'Type or choose, e.g. Penicillin, Peanuts')}
        ${textarea('Current medicines', 'medications', 'e.g. Metformin 500 mg twice a day')}
        ${textarea('Notes', 'notes', 'Anything else worth remembering')}
      </div>
    </section>
    ${insuranceFormSection(member)}
  </form></div>`;
}

/* ─── Reports and documents for the whole family ─── */

export function familyDocumentsContent() {
  const members = getChildren();
  const docs = getUploadedDocs();
  const unsynced = docs.filter(d => !d.driveUrl && (d.fileData || d.image)).length;
  const claimed = new Set(); // IDs of documents shown under a member

  const sections = members.map(m => {
    const own = documentsFor(m);
    own.forEach(d => claimed.add(d.id));
    return `
      <section class="card" style="margin-bottom:20px;">
        <header class="card__header" style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
          <div style="display:flex; gap:12px; align-items:center;">${avatar(m.name, 36)}<div><h2 class="card__title">${escapeHTML(m.name)}</h2><p class="card__caption">${escapeHTML(memberSubtitle(m))} · ${own.length} report${own.length === 1 ? '' : 's'}</p></div></div>
          <button class="button button--sm" type="button" data-open-upload-modal data-person-id="${escapeHTML(m.id)}">${icon('upload')}Upload</button>
        </header>
        <div class="card__body">${own.length === 0 ? `<p style="margin:0; font-size:13px; color:var(--color-text-muted);">No reports for ${escapeHTML(m.name)} yet.</p>` : documentGrid(own)}</div>
      </section>`;
  }).join('');

  const others = docs.filter(d => !claimed.has(d.id));
  const otherSection = others.length === 0 ? '' : `
    <section class="card" style="margin-bottom:20px;">
      <header class="card__header"><div><h2 class="card__title">Other documents</h2><p class="card__caption">Not linked to a family member</p></div></header>
      <div class="card__body">${documentGrid(others)}</div>
    </section>`;

  const actions = `<button class="button button--primary" type="button" data-open-upload-modal>${icon('upload')}Upload a report</button>${unsynced > 0 ? `<button class="button button--ghost" type="button" data-auto-sync-drive style="display:inline-flex; align-items:center; gap:6px;">${icon('refresh')}Save ${unsynced} to Drive</button>` : ''}`;

  if (members.length === 0 && docs.length === 0) {
    return `${heading('Medical reports', 'Reports for everyone in your family, saved to your Google Drive.', actions)}
    <section class="card"><div class="card__body">${emptyState('file', 'Add a family member first', 'Reports are kept per person, so start by adding someone.', addMemberButton())}</div></section>`;
  }
  return `${heading('Medical reports', 'Reports for everyone in your family, saved to your Google Drive.', actions)}${sections}${otherSection}`;
}

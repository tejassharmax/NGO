import { invitesCardHTML } from './invites.js';
import { yourDataCardHTML } from './yourData.js';
import { icon, initials, pagePath, statusBadge, escapeHTML, formatDate } from './utils.js';
import { getChildren, getChild, getActivities, timeAgo, getUploadedDocs, getAppointments, getMedicines, getGrowthRecords, getHealthRecords, getAlerts, healthStatus, calculateAge } from './storage.js';
import { childRows, childTableHeaders } from './table.js';
import { registrationChart } from './chart.js';
import { getSession } from './session.js';
import { getGoogleSheetUrl, getClinicalSheetUrl, getMonthlySheetUrl, getDateRangeReportUrl, getBloodTestSheetUrl, getSheetsConfig, getNgoSlug } from './googleSheetsSync.js';
import { calendarCard, computeAppointmentStatus, formatSingleDisplayTime } from './googleCalendar.js';
import { heading, statCard, field, formatDateForInput, getURLParam, getDynamicGreeting } from './ui.js';
import { isFamilySpace, term, personLabel } from './space.js';
import { familyOverviewContent, familyMembersContent, familyMemberContent, familyMemberFormContent, familyDocumentsContent } from './family.js';
import { clinicalSectionHTML } from './clinicalSection.js';
import { insuranceCardHTML, insuranceFormSection } from './insurance.js';
import { vaccinationPanelHTML } from './vaccinePanel.js';
import { checkupPlanCardHTML } from './checkupPanel.js';
import { printButtonsHTML } from './printActions.js';
import { maskedValueHTML, isMaskedValue } from './reveal.js';
import { growthStandardsCardHTML } from './whoGrowth.js';
import { campEntryContent } from './campEntry.js';

/* ═══════════════════════════════════════════════════════
   NAVIGATION
   ═══════════════════════════════════════════════════════ */

const nav = [
  { section: 'Overview', items: [['dashboard', 'Dashboard', 'grid']] },
  { section: 'Children & Health', items: [['children', 'Children', 'users'], ['appointments', 'Appointments', 'calendar'], ['growth', 'Growth', 'ruler'], ['documents', 'Documents', 'file']] }
];

const pageTitles = {
  dashboard: 'Dashboard',
  children: 'Children',
  appointments: 'Appointments',
  'child-profile': 'Child Health Profile',
  'register-child': 'Register child',
  documents: 'Health records & documents',
  camp: 'Medical camp entry',
  reports: 'Health reports',
  settings: 'Settings'
};

/** A family space has its own menu; the routes are the same, so links work in both. */
const familyNav = [
  { section: 'Overview', items: [['dashboard', 'Overview', 'grid']] },
  { section: 'Family & Health', items: [['children', 'Family members', 'users'], ['documents', 'Reports & documents', 'file'], ['appointments', 'Appointments', 'calendar']] }
];

const familyPageTitles = {
  dashboard: 'Overview',
  children: 'Family members',
  appointments: 'Appointments',
  'child-profile': 'Health profile',
  'register-child': 'Add family member',
  documents: 'Reports & documents',
  settings: 'Settings'
};

function navItem(item, active) {
  const [page, label, glyph] = item;
  return `<a class="nav-item ${page === active ? 'nav-item--active' : ''}" href="${pagePath(page)}" ${page === active ? 'aria-current="page"' : ''}>${icon(glyph)}<span class="nav-item__text">${label}</span></a>`;
}

/* ═══════════════════════════════════════════════════════
   APP SHELL
   ═══════════════════════════════════════════════════════ */

export function shell(page, content) {
  const session = getSession() || {};
  const displayName = session.displayName || 'Authorized User';
  const email = session.email || localStorage.getItem('sample-org-email') || 'admin@organisation.org';
  const ngoName = session.ngo || localStorage.getItem('sample-org-name') || 'Ayusha Nilayam';
  const role = session.role || 'Admin';
  const photoURL = session.photoURL;
  const userInitials = displayName.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase() || 'AD';

  const family = isFamilySpace();
  const navHTML = (family ? familyNav : nav).map(group => group.items.map(item => navItem(item, page)).join('')).join('');
  const titles = family ? familyPageTitles : pageTitles;

  const alerts = getAlerts();
  const unreadAlerts = alerts.filter(a => !a.dismissed);
  const unreadCount = unreadAlerts.length;

  let notifItemsHTML = '';
  if (alerts.length === 0) {
    notifItemsHTML = `
      <div style="padding: 28px 16px; text-align: center; color: var(--color-text-muted);">
        <span style="font-size: 24px; display: block; margin-bottom: 4px;">🔔</span>
        <p style="margin: 0; font-size: 13px; font-weight: 700; color: var(--color-text);">All Caught Up</p>
        <span style="font-size: 12px; opacity: 0.8;">No new health or system alerts.</span>
      </div>
    `;
  } else {
    notifItemsHTML = alerts.slice(0, 8).map(alert => {
      const isCritical = alert.type === 'critical';
      const isWarning = alert.type === 'warning';
      const badgeColor = isCritical ? 'rose' : isWarning ? 'amber' : 'blue';
      const glyph = isCritical ? 'heartPulse' : isWarning ? 'clock' : 'alertCircle';

      return `
        <div class="notif-item" style="padding: 11px 14px; border-bottom: 1px solid var(--color-border); display: flex; gap: 10px; align-items: flex-start; ${alert.dismissed ? 'opacity: 0.6;' : ''}" data-notif-item-id="${alert.id}">
          <span class="stat-card__icon stat-card__icon--${badgeColor}" style="width: 26px; height: 26px; flex: 0 0 26px; border-radius: 7px;">
            ${icon(glyph)}
          </span>
          <div style="flex: 1; min-width: 0;">
            <div style="font-size: 12px; font-weight: 600; color: var(--color-text); line-height: 1.35; margin-bottom: 2px;">
              ${escapeHTML(alert.message)}
            </div>
            <div style="display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--color-text-muted); margin-top: 3px;">
              <span>${timeAgo(alert.timestamp)}</span>
              ${alert.dismissed ? '<span style="font-size: 12px; color:var(--color-text-muted);">Dismissed</span>' : `<button type="button" data-dismiss-alert-id="${alert.id}" style="background: none; border: none; color: var(--color-primary); cursor: pointer; font-size: 12px; padding: 0; font-weight: 600;">Dismiss</button>`}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  return `<div class="app-shell">
    <aside class="sidebar" aria-label="Primary navigation">
      <div class="sidebar__header"><a class="sidebar__brand" href="${pagePath('dashboard')}" aria-label="Home"><span class="brand-mark"><svg viewBox="0 0 266.8 169.1" aria-hidden="true"><use href="/assets/brand/mark.svg?v=1#mark"/></svg></span><span class="brand-name">${escapeHTML(ngoName)}</span></a><button class="sidebar__toggle" type="button" data-collapse-sidebar aria-label="Collapse sidebar">${icon('menu')}</button></div>
      <nav class="sidebar__nav">${navHTML}<a class="nav-item ${page === 'settings' ? 'nav-item--active' : ''}" href="${pagePath('settings')}">${icon('settings')}<span class="nav-item__text">Settings</span></a><button class="nav-item nav-item--button" type="button" data-feedback-open>${icon('send')}<span class="nav-item__text">Send feedback</span></button></nav>
      <div class="sidebar__foot"><div class="workspace-user"><span class="workspace-user__avatar">${userInitials}</span><span class="workspace-user__copy"><span class="workspace-user__name">${escapeHTML(ngoName)}</span><span class="workspace-user__role">${escapeHTML(role)}</span></span></div></div>
    </aside><div class="mobile-backdrop" hidden data-close-sidebar></div>
    <main class="app-main" id="app-main">
      <header class="topbar">
        <button class="icon-button u-mobile-only" type="button" data-open-sidebar aria-label="Open navigation">${icon('menu')}</button>
        ${page === 'dashboard' ? '' : `<button class="icon-button" data-topbar-back aria-label="Go back">${icon('chevronLeft')}</button>`}
        <div class="topbar__crumbs"><span>${escapeHTML(ngoName)}</span><span aria-hidden="true"> / </span><b>${titles[page] || 'Workspace'}</b></div>
        <label class="topbar-search"><span class="sr-only">${term('searchLabel')}</span>${icon('search')}<input type="search" placeholder="${term('searchPlaceholder')}" data-global-search><kbd>⌘ K</kbd></label>
        <div class="topbar__actions">
          <button class="assistant-trigger" data-assistant-open type="button" aria-label="Ask Ayusha" aria-controls="assistant-panel">${icon('sparkles')}<span>Ask Ayusha</span></button>
          <div class="topbar-notif" style="position: relative;">
            <button class="icon-button" data-notifications type="button" aria-label="Notifications" aria-haspopup="true" aria-expanded="false" style="cursor: pointer; position: relative;">
              ${icon('bell')}
              ${unreadCount > 0 ? `<span class="notif-badge-dot" style="position: absolute; top: 7px; right: 7px; width: 8px; height: 8px; border-radius: 50%; background: #ef4444; border: 2px solid var(--color-surface, #fff);"></span>` : ''}
            </button>
            <div class="dropdown notif-dropdown" hidden data-notif-dropdown style="position: absolute; top: calc(100% + 8px); right: 0; width: 330px; max-width: 90vw; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 14px; box-shadow: 0 12px 32px -4px rgba(0,0,0,0.15); z-index: 1000; overflow: hidden;">
              <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--color-border); background: var(--color-bg-alt, #f8fafc);">
                <div style="display: flex; align-items: center; gap: 8px;">
                  <b style="font-size: 13px; color: var(--color-text);">Notifications</b>
                  <span class="badge ${unreadCount > 0 ? 'badge--danger' : 'badge--neutral'}" style="font-size: 12px; padding: 1px 6px;">${unreadCount} new</span>
                </div>
                ${unreadCount > 0 ? `<button type="button" data-clear-all-notifs style="background: none; border: none; font-size: 12px; font-weight: 600; color: var(--color-primary); cursor: pointer; padding: 0;">Mark all as read</button>` : ''}
              </div>
              <div class="notif-dropdown__list" style="max-height: 340px; overflow-y: auto;">
                ${notifItemsHTML}
              </div>
              <div style="padding: 10px 16px; border-top: 1px solid var(--color-border); background: var(--color-bg-alt, #f8fafc); text-align: center;">
                <a href="${pagePath('appointments')}" style="font-size: 12px; font-weight: 600; color: var(--color-primary); text-decoration: none; display: flex; align-items: center; justify-content: center; gap: 6px;">
                  ${icon('calendar')} View All Appointments & Vitals
                </a>
              </div>
            </div>
          </div>
          
          <!-- DASHBOARD HEADER GOOGLE USER PROFILE & NGO WORKSPACE -->
          <div class="topbar-profile" style="display:flex; align-items:center; gap:12px; position: relative;">
            <button class="topbar-profile__trigger" data-profile-menu type="button" aria-haspopup="true" aria-expanded="false" style="display:flex; align-items:center; gap:8px; padding:4px 8px; border-radius:20px; border:1px solid var(--color-border); background:var(--color-bg); cursor: pointer;">
              ${photoURL ? `<img src="${escapeHTML(photoURL)}" style="width:28px; height:28px; border-radius:50%; object-fit:cover;" />` : `<span class="avatar" style="width:28px; height:28px; border-radius:50%; font-size: 12px; font-weight:700;">${userInitials}</span>`}
              <span class="topbar-profile__name" style="font-weight:600; font-size:13px;">${escapeHTML(displayName)}</span>
              ${icon('chevronDown')}
            </button>
            <div class="dropdown" hidden data-profile-dropdown style="position: absolute; top: calc(100% + 8px); right: 0; width: 240px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 14px; box-shadow: 0 12px 32px -4px rgba(0,0,0,0.15); z-index: 1000; overflow: hidden;">
              <div style="padding:12px 14px; border-bottom:1px solid var(--color-border); font-size:12px;">
                <div style="font-weight:700; color:var(--color-text);">${escapeHTML(displayName)}</div>
                <div style="color:var(--color-text-muted); font-size: 12px; margin-top:2px;">${escapeHTML(email)}</div>
                <div style="margin-top:6px; font-size: 12px;"><span class="badge badge--success">${term('workspaceBadge')}: ${escapeHTML(ngoName)}</span></div>
              </div>
              <a class="dropdown__item" href="${pagePath('settings')}">${icon('settings')}Settings</a>
              <div class="divider" style="margin: 4px 0; border-top: 1px solid var(--color-border);"></div>
              <button class="dropdown__item" type="button" data-sign-out style="width: 100%; border: none; background: none; text-align: left; cursor: pointer; padding: 10px 14px; display: flex; align-items: center; gap: 8px; color: var(--color-danger); font-size: 12.5px; font-weight: 600;">${icon('lock')}Sign out</button>
            </div>
          </div>
        </div>
      </header>
      <section class="content page-enter">${oldSiteBanner()}${content}</section>
    </main>
  </div>`;
}

/**
 * The old Render address kept its own copy of the data. Until it is retired, tell
 * anyone using it to move their records to the live site.
 */
function oldSiteBanner() {
  if (!/\.onrender\.com$/i.test(window.location.hostname)) return '';
  return `<div class="card" style="padding: 14px 18px; margin-bottom: 18px; border: 1px solid #f59e0b; background: #fffbeb; color: #92400e; font-size: 13px; line-height: 1.5;">
    <b>This old address is being retired.</b> The live site is <a href="https://ayushahealth.in" style="color: #b45309; font-weight: 700;">ayushahealth.in</a>.
    Records entered here are copied to the live site automatically when this page opens. Please use ayushahealth.in from now on.
  </div>`;
}



/* ═══════════════════════════════════════════════════════
   DASHBOARD — Child Health Platform
   ═══════════════════════════════════════════════════════ */

export function dashboardPage() {
  const children = getChildren();
  const today = new Date().toISOString().slice(0, 10);
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const monthStart = today.slice(0, 8) + '01';
  const profile = id => `${pagePath('child-profile')}?id=${encodeURIComponent(id)}`;

  // Children with a flag, most serious first.
  const flagged = children
    .map(child => ({ child, hs: healthStatus(child) }))
    .filter(x => x.hs.level !== 'good')
    .sort((a, b) => (a.hs.level === 'critical' ? 0 : 1) - (b.hs.level === 'critical' ? 0 : 1));

  const upcoming = getAppointments()
    .filter(a => a.date >= today && a.date <= in14 && a.status !== 'Cancelled' && computeAppointmentStatus(a) !== 'Completed')
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));

  const reportsThisMonth = getHealthRecords().filter(r => (r.date || '') >= monthStart).length;

  const attentionRows = flagged.slice(0, 8).map(({ child, hs }) => `<tr>
      <td><a class="table-person" href="${profile(child.id)}"><span class="table-avatar">${escapeHTML(initials(child.name))}</span><span class="table-person__info"><b class="table-person__name">${escapeHTML(child.name)}</b><span class="table-person__id">${escapeHTML(child.id)}</span></span></a></td>
      <td>${escapeHTML(hs.flags.join(', '))}</td>
      <td class="dash-cell--end">${hs.level === 'critical' ? '<span class="badge badge--danger">Urgent</span>' : '<span class="badge badge--warning">Review</span>'}</td>
    </tr>`).join('');

  const attention = `<section class="card dash-panel">
    <header class="card__header"><div><h2 class="card__title">Needs attention</h2><p class="card__caption">${flagged.length ? `${flagged.length} of ${children.length} ${children.length === 1 ? 'child' : 'children'}` : 'Nothing flagged'}</p></div><a class="button button--compact" href="${pagePath('children')}">View all</a></header>
    ${flagged.length
      ? `<div class="table-wrap"><table class="dash-table"><thead><tr><th>Child</th><th>Reason</th><th class="dash-cell--end">Status</th></tr></thead><tbody>${attentionRows}</tbody></table></div>`
      : `<p class="dash-empty">No child has an overdue checkup, low haemoglobin or low BMI right now.</p>`}
  </section>`;

  const upcomingRows = upcoming.slice(0, 7).map(a => {
    const d = new Date(`${a.date}T00:00:00`);
    const detail = [a.type, a.time ? formatSingleDisplayTime(a.time) : '', a.clinicName || a.doctorName || a.doctor].filter(Boolean).join(' · ');
    return `<li class="dash-appt"><a href="${a.childId ? profile(a.childId) : pagePath('appointments')}">
      <span class="dash-appt__date"><b>${d.getDate()}</b>${d.toLocaleDateString('en-IN', { month: 'short' })}</span>
      <span class="dash-appt__body"><b>${escapeHTML(a.childName || 'Appointment')}</b><span>${escapeHTML(detail)}</span></span>
    </a></li>`;
  }).join('');

  const schedule = `<section class="card dash-panel">
    <header class="card__header"><div><h2 class="card__title">Next 14 days</h2><p class="card__caption">${upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? 'appointment' : 'appointments'}` : 'No appointments booked'}</p></div><a class="button button--compact" href="${pagePath('appointments')}">Calendar</a></header>
    ${upcoming.length ? `<ul class="dash-appts">${upcomingRows}</ul>` : `<p class="dash-empty">Book checkups from the calendar, or plan the whole year under Appointments.</p>`}
  </section>`;

  const activityRows = getActivities().slice().sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 6)
    .map(a => `<li class="dash-activity__row"><span>${escapeHTML(a.title || (a.type ? a.type.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Update'))}${a.subject ? ` <span class="muted">· ${escapeHTML(a.subject)}</span>` : ''}</span><time>${a.timestamp ? escapeHTML(timeAgo(a.timestamp)) : ''}</time></li>`).join('');
  const activity = `<section class="card dash-panel">
    <header class="card__header"><div><h2 class="card__title">Recent activity</h2></div></header>
    ${activityRows ? `<ul class="dash-activity">${activityRows}</ul>` : `<p class="dash-empty">Changes made by your team will show here.</p>`}
  </section>`;

  return shell('dashboard', `${heading('Overview', new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), `<a class="button" href="${pagePath('camp')}">Medical camp entry</a><a class="button button--primary" href="${pagePath('register-child')}">${icon('plus')}Register child</a>`)}
  <div class="stat-grid">
    ${statCard('Children', children.length.toLocaleString(), 'users', 'blue')}
    ${statCard('Need attention', flagged.length.toLocaleString(), 'alert', 'amber')}
    ${statCard('Appointments, next 14 days', upcoming.length.toLocaleString(), 'calendar', 'blue')}
    ${statCard('Lab reports this month', reportsThisMonth.toLocaleString(), 'file', 'blue')}
  </div>
  <div class="dash-grid">${attention}${schedule}</div>
  ${activity}`);
}

/* ═══════════════════════════════════════════════════════
   LOGIN
   ═══════════════════════════════════════════════════════ */

export function loginPage() {
  return `<main class="login-page">
    <div class="login-bg-orbs" aria-hidden="true">
      <span class="login-orb login-orb--1"></span>
      <span class="login-orb login-orb--2"></span>
      <span class="login-orb login-orb--3"></span>
    </div>
    <section class="login-panel">
      <div class="card login-card">
        <div class="login-card__hero" aria-hidden="true">
          <svg class="login-card__logo" viewBox="0 0 266.8 169.1"><use href="/assets/brand/mark.svg?v=1#mark"/></svg>
        </div>
        <h1>Welcome back</h1>
        <p>Sign in to your family's or home's health records</p>

        <button class="button button--primary tooltip" data-tooltip="Sign in with authorized Google Account" data-google-login type="button" style="width:100%; min-height:46px; display:flex; align-items:center; justify-content:center; gap:12px; font-weight:600; font-size:14px; background: #ffffff; color: #3c4043; border: 1px solid #dadce0; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">
          <img src="/google-logo.png" alt="Google Logo" style="width:22px; height:22px; object-fit:contain;" />
          Continue with Google
        </button>

        <div class="login-features" aria-hidden="true">
          <div class="login-feature">${icon('shield')}<span>Secure Access</span></div>
          <div class="login-feature">${icon('activity')}<span>Health Tracking</span></div>
          <div class="login-feature">${icon('heart')}<span>Child Care</span></div>
        </div>

        <nav class="login-links" aria-label="About Ayusha Health">
          <a href="/about">About App</a>
          <span aria-hidden="true">·</span>
          <a href="/privacy">Privacy</a>
        </nav>
      </div>
    </section>
  </main>`;
}

/* ═══════════════════════════════════════════════════════
   CHILDREN LIST
   ═══════════════════════════════════════════════════════ */

export function childrenPage() {
  const children = getChildren();
  const totalItems = children.length;
  const itemsPerPage = 25;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const paginated = children.slice(0, itemsPerPage);

  return shell('children', `${heading('Children', 'Everyone in your care, with their latest status.', `<div style="display:flex; align-items:center; gap:8px;"><button class="button" type="button" data-sync-from-sheets style="display:inline-flex; align-items:center; gap:6px;">${icon('googleSheets')}Sync from Sheets</button><a class="button" href="${pagePath('camp')}">${icon('heartPulse')}Medical camp entry</a><a class="button button--primary" href="${pagePath('register-child')}">${icon('plus')}Register child</a></div>`)}
  <section class="card"><div class="table-toolbar"><label class="input-group table-toolbar__search">${icon('search')}<input class="input" id="child-search" type="search" placeholder="Search name, guardian, phone, ID…" aria-label="Search children"></label><div class="table-toolbar__actions"><button class="button button--sm" type="button" data-filter-toggle>${icon('filter')}Filters</button><button class="icon-button tooltip" data-tooltip="Column visibility" type="button" aria-label="Change visible columns" data-column-visibility-toggle>${icon('settings')}</button></div></div><div class="filter-row" hidden data-filter-row><label class="field"><span class="field__label">Status</span><select class="select" data-filter-status><option value="">All statuses</option><option>Active</option><option>Pending</option><option>Verified</option></select></label><label class="field"><span class="field__label">Blood group</span><select class="select" data-filter-blood><option value="">All groups</option><option>A+</option><option>B+</option><option>O+</option><option>AB+</option><option>A-</option><option>B-</option><option>O-</option><option>AB-</option></select></label><button class="button button--ghost button--sm" type="button" data-clear-filters>Clear filters</button></div><div class="data-table-wrap"><table class="data-table"><thead>${childTableHeaders()}</thead><tbody id="child-table-body">${childRows(paginated)}</tbody></table></div><footer class="pagination"><span id="child-count">${totalItems} children (Page 1 of ${totalPages})</span><div class="pagination__buttons"><button class="button button--sm" id="btn-prev" disabled>${icon('chevronLeft')}Previous</button><button class="button button--sm" id="btn-next" ${totalPages <= 1 ? 'disabled' : ''}>Next${icon('chevronRight')}</button></div></footer></section>`);
}

/* ═══════════════════════════════════════════════════════
   CHILD HEALTH PROFILE
   ═══════════════════════════════════════════════════════ */

export function childProfilePage() {
  const id = getURLParam('id');
  const child = getChild(id);
  if (!child) return shell('child-profile', '<div class="card"><div class="card__body">Child record not found.</div></div>');

  const hs = healthStatus(child);
  const age = calculateAge(child.dob);
  const growth = getGrowthRecords(child.id);
  const latestGrowth = growth[0];
  const meds = getMedicines(child.id).filter(m => m.status === 'Active');
  const allMeds = getMedicines(child.id);
  const docs = getUploadedDocs().filter(d => (d.childName && d.childName.toLowerCase() === child.name.toLowerCase()) || d.childId === child.id || (d.child && d.child.toLowerCase() === child.name.toLowerCase()));
  const healthRecs = getHealthRecords(child.id);
  const activities = getActivities().filter(a => (a.childName && a.childName.toLowerCase() === child.name.toLowerCase()) || (a.detail && a.detail.includes(child.name)));

  // Docs HTML for Documents tab
  let docsHTML = '';
  if (docs.length === 0) {
    docsHTML = `<div class="empty-state" style="padding: 36px 24px;"><span class="empty-state__icon">${icon('file')}</span><h3>No documents uploaded</h3><p>Medical records, Aadhaar cards, and health certificates uploaded for ${escapeHTML(child.name)} will appear here.</p><div style="margin-top:16px;"><button class="button button--primary" type="button" data-upload-profile-doc="${child.id}" data-child-name="${escapeHTML(child.name)}">${icon('upload')} Upload Document for ${escapeHTML(child.name)}</button></div></div>`;
  } else {
    docsHTML = `<div class="document-grid">${docs.map((d, idx) => `
      <article class="card document-card" style="position:relative;">
        <button class="icon-button tooltip" data-tooltip="Delete document" aria-label="Delete ${escapeHTML(d.name || 'document')}" type="button" data-delete-doc-id="${d.id || ''}" data-delete-doc-idx="${idx}" style="position:absolute; top:8px; right:8px; width:26px; height:26px; min-width:26px; padding:0; border-radius:50%; background:rgba(255,255,255,0.9); backdrop-filter:blur(4px); border:1px solid rgba(220,38,38,0.25); color:#dc2626; display:flex; align-items:center; justify-content:center; box-shadow:0 1px 3px rgba(0,0,0,0.1); cursor:pointer; z-index:2;">
          ${icon('trash')}
        </button>
        <div class="document-card__body" style="padding:16px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; padding-right:24px; gap:8px;">
            <h3 style="font-size:14px; font-weight:600; margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(d.name || d.title || 'Medical Document')}</h3>
            <div style="display:flex; gap:6px; align-items:center; flex-shrink:0;">
              ${d.driveUrl ? `<span class="badge" style="background:#e8f0fe; color:#1a73e8; border:1px solid #cce0ff; display:inline-flex; align-items:center; gap:4px; font-size: 12px; padding:2px 8px; border-radius:12px; font-weight:600;"><span style="display:inline-flex; width:13px; height:13px;">${icon('googleDrive')}</span> Drive</span>` : `<span class="badge" style="background:#f1f3f4; color:#5f6368; border:1px solid #dadce0; font-size: 12px; padding:2px 8px; border-radius:12px;">Not in Drive yet</span>`}
              <span class="badge badge--success">${d.status || 'Verified'}</span>
            </div>
          </div>
          <div class="detail-list detail-list--single" style="font-size:13px;">
            <div class="detail-row"><span>Category</span><b>${escapeHTML(d.docType || d.category || 'Medical Report')}</b></div>
            <div class="detail-row"><span>Uploaded</span><b>${d.uploadDate || formatDate(d.timestamp) || 'Recently'}</b></div>
          </div>
          <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap;">
            ${d.driveUrl ? `<a class="button button--sm button--primary" href="${d.driveUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex; align-items:center; gap:6px;">${icon('external')} Open in Drive</a>` : ''}
            ${d.fileData || d.image ? `<a class="button button--sm ${d.driveUrl ? 'button--ghost' : 'button--primary'}" href="${d.fileData || d.image}" target="_blank" download="${escapeHTML(d.name || 'document')}.png" style="display:inline-flex; align-items:center; gap:6px;">${icon('download')} View / Download</a>` : ''}
            ${!d.driveUrl && (d.fileData || d.image) ? `<button class="button button--sm button--ghost" type="button" data-sync-doc-id="${d.id}" style="display:inline-flex; align-items:center; gap:6px;">${icon('refresh')} Sync to Drive</button>` : ''}
          </div>
        </div>
      </article>
    `).join('')}</div>`;
  }

  // Health records / reports HTML
  let reportsHTML = '';
  if (healthRecs.length === 0 && meds.length === 0) {
    reportsHTML = `<div class="empty-state" style="padding: 36px 24px;"><span class="empty-state__icon">${icon('heartPulse')}</span><h3>No lab reports logged</h3><p>Blood test results and clinical lab reports will appear here.</p></div>`;
  } else {
    reportsHTML = `
      <div style="display: flex; flex-direction: column; gap: 20px;">
        ${healthRecs.length > 0 ? `
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Date</th><th>Test Type</th><th>Hemoglobin</th><th>WBC</th><th>RBC</th><th>Platelets</th></tr>
              </thead>
              <tbody>
                ${healthRecs.map(r => `<tr><td>${r.date || 'Today'}</td><td><span class="badge badge--blue">${(r.type || 'CBC').toUpperCase()}</span></td><td><b>${r.hemoglobin ? r.hemoglobin + ' g/dL' : '—'}</b></td><td>${r.wbc || '—'}</td><td>${r.rbc || '—'}</td><td>${r.platelets || '—'}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>` : ''}
        <div class="detail-list">
          <div class="detail-row"><span>Known Medical Conditions</span><b>${escapeHTML(child.medicalConditions || 'None reported')}</b></div>
          <div class="detail-row"><span>Allergies</span><b>${escapeHTML(child.allergies || 'None reported')}</b></div>
          <div class="detail-row"><span>Active Prescriptions</span><b>${meds.length > 0 ? meds.map(m => `${escapeHTML(m.medicineName)} (${escapeHTML(m.dosage)})`).join(', ') : 'None active'}</b></div>
        </div>
      </div>`;
  }

  // Latest values for Growth & Health Summary
  const curHeight = latestGrowth?.height || child.height || '';
  const curWeight = latestGrowth?.weight || child.weight || '';
  const curBmi = latestGrowth?.bmi || (curHeight && curWeight ? +(curWeight / ((curHeight / 100) ** 2)).toFixed(1) : '');
  const curHealthStatus = latestGrowth?.healthStatus || child.healthStatus || (hs.level === 'critical' ? 'Critical' : hs.level === 'warning' ? 'Review needed' : 'Healthy');
  const curConditions = latestGrowth?.medicalConditions !== undefined ? latestGrowth.medicalConditions : (child.medicalConditions || '');
  const curAllergies = latestGrowth?.allergies !== undefined ? latestGrowth.allergies : (child.allergies || '');
  const curMeds = latestGrowth?.medications !== undefined ? latestGrowth.medications : (child.medications || (meds.length > 0 ? meds.map(m => m.medicineName).join(', ') : ''));
  const curDental = latestGrowth?.dentalRemarks !== undefined ? latestGrowth.dentalRemarks : (child.dentalRemarks || '');
  const curHygiene = latestGrowth?.hygieneIndex !== undefined ? latestGrowth.hygieneIndex : (child.hygieneIndex || 'Not Assessed');
  const defaultDate = latestGrowth?.date || new Date().toISOString().slice(0, 10);

  // Growth History Rows HTML
  let historyRowsHTML = '';
  if (growth.length === 0) {
    historyRowsHTML = `<tr><td colspan="7"><div class="empty-state" style="padding: 28px 12px;"><span class="empty-state__icon">${icon('ruler')}</span><p style="margin:0; font-size:13px; color:var(--color-text-muted);">No records logged yet. Fill out the form above to save the first growth measurement.</p></div></td></tr>`;
  } else {
    historyRowsHTML = growth.map(g => {
      const gDate = g.date || (g.timestamp ? formatDate(g.timestamp) : '—');
      const gBmi = g.bmi || (g.height && g.weight ? +(g.weight / ((g.height / 100) ** 2)).toFixed(1) : '—');
      const bmiBadge = gBmi && gBmi !== '—'
        ? (gBmi < 16 ? '<span class="badge badge--danger">Underweight</span>' : gBmi > 25 ? '<span class="badge badge--warning">Overweight</span>' : '<span class="badge badge--success">Normal</span>')
        : '';
      const gStatus = g.healthStatus || 'Healthy';
      const statusColor = gStatus === 'Critical' ? 'danger' : gStatus === 'Review needed' ? 'warning' : 'success';
      const safeGJson = escapeHTML(JSON.stringify(g));

      return `
        <tr>
          <td><b style="color:var(--color-primary);">${formatDate(gDate)}</b></td>
          <td><b>${g.height ? g.height + ' cm' : '—'}</b></td>
          <td><b>${g.weight ? g.weight + ' kg' : '—'}</b></td>
          <td>${gBmi} ${bmiBadge}</td>
          <td><span class="badge badge--${statusColor}">${escapeHTML(gStatus)}</span></td>
          <td style="font-size:12px; color:var(--color-text-muted); max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
            ${escapeHTML([g.medicalConditions, g.dentalRemarks, g.hygieneIndex].filter(Boolean).join(' · ')) || 'None recorded'}
          </td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="button button--sm button--secondary" type="button" data-edit-growth-item='${safeGJson}' style="margin-right:6px;">
              ${icon('pencil')} Edit
            </button>
            <button class="icon-button tooltip" type="button" data-tooltip="Delete measurement" data-delete-growth-id="${escapeHTML(g.id || g.date)}" data-child-id="${escapeHTML(g.childId || '')}" style="color:var(--color-danger);">
              ${icon('trash')}
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  // Growth Tab Content HTML
  let growthHTML = `
    <div style="display: flex; flex-direction: column; gap: 24px;">
      <!-- Health Summary Display Card (The Div) -->
      <section class="card" id="child-health-summary-card">
        <header class="card__header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <div>
            <h2 class="card__title">Health summary</h2>
            <p class="card__caption">Latest vitals and health status (Recorded: <strong style="color:var(--color-primary); font-weight:700;">${formatDate(defaultDate)}</strong>)</p>
          </div>
          <button class="button button--secondary button--sm" type="button" data-new-growth-entry="${child.id}">
            ${icon('plus')} Add / Log Measurement
          </button>
        </header>
        <div class="card__body">
          <div class="detail-list">
            <div class="detail-row"><span>Health status</span><b>${escapeHTML(curHealthStatus)}</b></div>
            <div class="detail-row"><span>Height</span><b>${curHeight ? curHeight + ' cm' : '—'}</b></div>
            <div class="detail-row"><span>Weight</span><b>${curWeight ? curWeight + ' kg' : '—'}</b></div>
            <div class="detail-row"><span>BMI</span><b>${curBmi || '—'} ${curBmi ? (curBmi < 16 ? '<span class="badge badge--danger" style="margin-left:4px;">Underweight</span>' : curBmi > 25 ? '<span class="badge badge--warning" style="margin-left:4px;">Overweight</span>' : '<span class="badge badge--success" style="margin-left:4px;">Normal</span>') : ''}</b></div>
            <div class="detail-row"><span>Medical conditions</span><b>${escapeHTML(curConditions) || 'None reported'}</b></div>
            <div class="detail-row"><span>Allergies</span><b>${escapeHTML(curAllergies) || 'None reported'}</b></div>
            <div class="detail-row"><span>Current medications</span><b>${escapeHTML(curMeds) || 'None'}</b></div>
            <div class="detail-row"><span>Dental remarks</span><b>${escapeHTML(curDental) || 'No remarks recorded'}</b></div>
            <div class="detail-row"><span>Hygiene Index</span><b>${escapeHTML(curHygiene) || 'Not Assessed'}</b></div>
          </div>
        </div>
      </section>

      ${growthStandardsCardHTML(child, growth)}

      <!-- Editable Health Summary & Growth Form -->
      <section class="card" id="child-growth-editor-card">
        <header class="card__header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <div>
            <h2 class="card__title" id="growth-form-title">Health summary & Growth vitals</h2>
            <p class="card__caption" id="growth-form-caption">Edit and save date-referenced vitals and health status</p>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            <button class="button button--secondary button--sm" type="button" data-new-growth-entry="${child.id}">
              ${icon('plus')} New Date Entry
            </button>
          </div>
        </header>
        <div class="card__body">
          <form id="child-growth-form" data-child-id="${child.id}" data-child-name="${escapeHTML(child.name)}">
            <input type="hidden" name="id" id="growth-input-id" value="${latestGrowth?.id || ''}">

            <!-- Date Reference Strip -->
            <div style="background: var(--color-bg-alt, #f8fafc); border: 1px solid var(--color-border); border-radius: 8px; padding: 12px 16px; margin-bottom: 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px;">
              <div style="display: flex; align-items: center; gap: 10px;">
                <span style="display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 6px; background: var(--color-primary-bg, #eff6ff); color: var(--color-primary);">
                  ${icon('calendar')}
                </span>
                <div>
                  <label style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: var(--color-text-muted); display: block; margin-bottom: 2px;">
                    Measurement Date Reference *
                  </label>
                  <input class="input" type="date" name="date" id="growth-input-date" value="${defaultDate}" required style="padding: 4px 8px; font-size: 13px; font-weight: 600; width: 175px;">
                </div>
              </div>
              <div id="growth-date-badge-wrap">
                <span class="badge badge--blue" id="growth-status-badge">
                  ${latestGrowth?.date ? `Record Date: ${formatDate(latestGrowth.date)}` : `New Entry`}
                </span>
              </div>
            </div>

            <!-- 2-Column Form Fields Matching Health Summary -->
            <div class="form-grid--two">
              <!-- Health Status -->
              <label class="field">
                <span class="field__label">Health status</span>
                <select class="select" name="healthStatus" id="growth-input-status">
                  <option value="Healthy" ${curHealthStatus === 'Healthy' || curHealthStatus === 'Optimal' ? 'selected' : ''}>Healthy (Optimal)</option>
                  <option value="Review needed" ${curHealthStatus === 'Review needed' || curHealthStatus === 'Monitor' ? 'selected' : ''}>Review needed (Monitor)</option>
                  <option value="Critical" ${curHealthStatus === 'Critical' || curHealthStatus === 'Needs attention' ? 'selected' : ''}>Critical (Needs attention)</option>
                </select>
              </label>

              <!-- Calculated BMI (live calculation preview) -->
              <div class="field">
                <span class="field__label">Calculated BMI</span>
                <div style="display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 12px; background: var(--color-bg-alt, #f8fafc); border: 1px solid var(--color-border); border-radius: 6px;">
                  <b id="growth-display-bmi" style="font-size: 15px;">${curBmi || '—'}</b>
                  <span id="growth-display-bmi-badge">
                    ${curBmi ? (curBmi < 16 ? '<span class="badge badge--danger">Underweight</span>' : curBmi > 25 ? '<span class="badge badge--warning">Overweight</span>' : '<span class="badge badge--success">Normal</span>') : ''}
                  </span>
                </div>
              </div>

              <!-- Height -->
              <label class="field">
                <span class="field__label">Height (cm) *</span>
                <input class="input" type="number" step="any" min="0" name="height" id="growth-input-height" placeholder="e.g. 140" value="${curHeight}" required>
              </label>

              <!-- Weight -->
              <label class="field">
                <span class="field__label">Weight (kg) *</span>
                <input class="input" type="number" step="any" min="0" name="weight" id="growth-input-weight" placeholder="e.g. 35" value="${curWeight}" required>
              </label>

              <!-- Medical Conditions -->
              <label class="field">
                <span class="field__label">Medical conditions</span>
                <input class="input" type="text" name="medicalConditions" id="growth-input-conditions" placeholder="e.g. Asthma, Diabetes" value="${escapeHTML(curConditions)}">
              </label>

              <!-- Allergies -->
              <label class="field">
                <span class="field__label">Allergies</span>
                <input class="input" type="text" name="allergies" id="growth-input-allergies" placeholder="e.g. Peanuts, Dust, Penicillin" value="${escapeHTML(curAllergies)}">
              </label>

              <!-- Current Medications -->
              <label class="field">
                <span class="field__label">Current medications</span>
                <input class="input" type="text" name="medications" id="growth-input-meds" placeholder="e.g. Paracetamol, Multivitamins" value="${escapeHTML(curMeds)}">
              </label>

              <!-- Dental Remarks -->
              <label class="field">
                <span class="field__label">Dental remarks</span>
                <input class="input" type="text" name="dentalRemarks" id="growth-input-dental" placeholder="e.g. No remarks / Scaling done" value="${escapeHTML(curDental)}">
              </label>

              <!-- Hygiene Index -->
              <label class="field form-span-all">
                <span class="field__label">Oral Hygiene Index</span>
                <select class="select" name="hygieneIndex" id="growth-input-hygiene">
                  <option value="SATISFACTORY" ${curHygiene === 'SATISFACTORY' ? 'selected' : ''}>SATISFACTORY</option>
                  <option value="AVERAGE" ${curHygiene === 'AVERAGE' ? 'selected' : ''}>AVERAGE</option>
                  <option value="POOR" ${curHygiene === 'POOR' ? 'selected' : ''}>POOR</option>
                  <option value="Not Assessed" ${curHygiene === 'Not Assessed' || !curHygiene ? 'selected' : ''}>Not Assessed</option>
                </select>
              </label>
            </div>

            <!-- Submit Buttons -->
            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:24px; padding-top:16px; border-top:1px solid var(--color-border); flex-wrap:wrap; gap:12px;">
              <span style="font-size:12px; color:var(--color-text-muted);">
                Saves to database with date reference and live synchronizes to Google Sheets.
              </span>
              <div style="display:flex; gap:10px;">
                <button class="button button--ghost" type="button" id="growth-cancel-edit-btn" style="display:none;" data-cancel-growth-edit>
                  Cancel
                </button>
                <button class="button button--primary" type="submit" id="growth-submit-btn">
                  ${icon('check')} Save Growth Record
                </button>
              </div>
            </div>
          </form>
        </div>
      </section>

      <!-- History Table by Date -->
      <section class="card">
        <header class="card__header" style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <h2 class="card__title">Growth & Health History by Date</h2>
            <p class="card__caption">All recorded vitals and health progression for ${escapeHTML(child.name)}</p>
          </div>
        </header>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Height</th>
                <th>Weight</th>
                <th>BMI</th>
                <th>Status</th>
                <th>Conditions / Dental</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${historyRowsHTML}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  const latestBlood = healthRecs[0] || {};
  const clinicalHTML = clinicalSectionHTML(child, growth, healthRecs);

  const activeTab = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('chm_active_profile_tab')) || 'overview';

  return shell('child-profile', `${heading('Health profile', '', `<button class="button" type="button" data-open-child-sheet="${child.id}" data-child-name="${escapeHTML(child.name)}" style="display:inline-flex; align-items:center; gap:8px;">${icon('googleSheets')}Open Google Sheet</button><button class="button button--primary" type="button" data-edit="${child.id}">${icon('pencil')}Edit profile</button>`)}
  <section class="card">
    <div class="profile-header">
      <span class="profile-header__avatar">${initials(child.name)}</span>
      <div class="profile-header__copy">
        <h2>${escapeHTML(child.name)}</h2>
        <p>${child.id} · ${age ? age + ' old' : 'Age unknown'}</p>
        <div class="profile-header__meta">
          ${statusBadge(child.status)}
          <span class="badge badge--neutral">${escapeHTML(child.gender || 'Not specified')}</span>
          <span class="badge badge--blue">Blood: ${escapeHTML(child.blood || 'Unknown')}</span>
          ${hs.flags.length ? `<span class="badge badge--warning">${hs.flags.join(', ')}</span>` : ''}
        </div>
        ${printButtonsHTML(child.id)}
      </div>
      <div class="profile-header__actions">
        <button class="icon-button tooltip" type="button" data-tooltip="More actions" aria-label="More actions">${icon('more')}</button>
      </div>
    </div>
    <div class="profile-tabs">
      <div class="tabs" role="tablist">
        <button class="tab ${activeTab === 'overview' ? 'tab--active' : ''}" type="button" data-profile-tab="overview">Overview</button>
        <button class="tab ${activeTab === 'clinical' ? 'tab--active' : ''}" type="button" data-profile-tab="clinical" style="display:inline-flex; align-items:center; gap:6px;">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
          Clinical &amp; Sheet Sync
        </button>
        <button class="tab ${activeTab === 'growth' ? 'tab--active' : ''}" type="button" data-profile-tab="growth">Growth</button>
        <button class="tab ${activeTab === 'vaccines' ? 'tab--active' : ''}" type="button" data-profile-tab="vaccines">Vaccinations</button>
        <button class="tab ${activeTab === 'documents' ? 'tab--active' : ''}" type="button" data-profile-tab="documents">Documents (${docs.length})</button>
      </div>
    </div>
  </section>

  <div class="profile-tab-content-container" style="margin-top: 20px;">
    <!-- OVERVIEW TAB -->
    <div data-tab-panel="overview" style="${activeTab === 'overview' ? 'display: block;' : 'display: none;'}">
      <section class="card">
        <header class="card__header">
          <div><h2 class="card__title">Personal information</h2><p class="card__caption">Core child details</p></div>
          <button class="icon-button icon-button--small" type="button" data-edit="${child.id}" aria-label="Edit details">${icon('pencil')}</button>
        </header>
        <div class="card__body">
          <div class="detail-list">
            <div class="detail-row"><span>Full name</span><b>${escapeHTML(child.name)}</b></div>
            <div class="detail-row"><span>Date of birth</span><b>${child.dob ? formatDate(child.dob) : 'Not specified'}</b></div>
            <div class="detail-row"><span>Age</span><b>${age || 'Not specified'}</b></div>
            <div class="detail-row"><span>Gender</span><b>${escapeHTML(child.gender || 'Not specified')}</b></div>
            <div class="detail-row"><span>Blood group</span><b>${escapeHTML(child.blood || 'Not specified')}</b></div>
            <div class="detail-row"><span>ID number (Aadhaar)</span><b>${child.idNumber ? maskedValueHTML(child.idNumber, child.id, 'idNumber') : 'Not specified'}</b></div>
            <div class="detail-row"><span>Parent / Guardian</span><b>${escapeHTML(child.father || 'Not specified')}</b></div>
            <div class="detail-row"><span>Mother name</span><b>${escapeHTML(child.mother || 'Not specified')}</b></div>
            <div class="detail-row"><span>Contact phone</span><b>${escapeHTML(child.phone || 'Not specified')}</b></div>
            <div class="detail-row"><span>Registration date</span><b>${child.registeredDate ? formatDate(child.registeredDate) : 'Not specified'}</b></div>
          </div>
        </div>
      </section>
      ${insuranceCardHTML(child)}

      <!-- CLINICAL & BLOOD TEST OVERVIEW CARD -->
      <section class="card" style="margin-top: 20px;">
        <header class="card__header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div>
            <h2 class="card__title" style="display:flex; align-items:center; gap:8px;">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#2563eb" stroke-width="2.2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
              Clinical Checkup &amp; Blood Test Sync
            </h2>
            <p class="card__caption">Synced with Google Sheet (Row 3 Routine Checkup &amp; Row 19 Blood Test)</p>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="button button--sm" type="button" data-switch-profile-tab="clinical" style="display:inline-flex; align-items:center; gap:6px;">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              Edit &amp; Auto-Sync
            </button>
            <button class="button button--primary button--sm" type="button" data-open-clinical-modal="" data-child-id="${child.id}" data-child-name="${escapeHTML(child.name)}" style="display:inline-flex; align-items:center; gap:6px;">
              ${icon('googleSheets')}
              Sync Modal
            </button>
          </div>
        </header>
        <div class="card__body">
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap:16px;">
            <!-- Routine Checkup Summary (Row 3) -->
            <div style="background:var(--color-surface-sunken, #f8fafc); border:1px solid var(--color-border); border-radius:8px; padding:16px;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                <span style="font-weight:600; font-size:13px; color:var(--color-text); display:flex; align-items:center; gap:6px;">
                  <span style="width:8px; height:8px; border-radius:50%; background:#2563eb;"></span>
                  Routine Checkup (Row 3)
                </span>
                <span style="font-size:12px; color:var(--color-text-muted);">${latestGrowth ? (latestGrowth.date || 'Recent') : 'No records'}</span>
              </div>
              <div class="detail-list detail-list--single" style="font-size:13px;">
                <div class="detail-row"><span>Temperature</span><b>${latestGrowth?.temperature ? latestGrowth.temperature + ' °F' : '—'}</b></div>
                <div class="detail-row"><span>Blood Pressure</span><b>${latestGrowth?.bp || '—'}</b></div>
                <div class="detail-row"><span>Weight</span><b>${latestGrowth?.weight ? latestGrowth.weight + ' kg' : '—'}</b></div>
                <div class="detail-row"><span>Pulse / Rate</span><b>${latestGrowth?.pulse ? latestGrowth.pulse + ' bpm' : '—'}</b></div>
                <div class="detail-row"><span>SPO2</span><b>${latestGrowth?.spo2 ? latestGrowth.spo2 + ' %' : '—'}</b></div>
                <div class="detail-row"><span>Eye Checkup</span><b>${latestGrowth?.eyeCheckup || '—'}</b></div>
              </div>
            </div>

            <!-- Blood Test Summary (Row 19) -->
            <div style="background:var(--color-surface-sunken, #f8fafc); border:1px solid var(--color-border); border-radius:8px; padding:16px;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                <span style="font-weight:600; font-size:13px; color:var(--color-text); display:flex; align-items:center; gap:6px;">
                  <span style="width:8px; height:8px; border-radius:50%; background:#dc2626;"></span>
                  Blood Test Report (Row 19)
                </span>
                <span style="font-size:12px; color:var(--color-text-muted);">${latestBlood?.date ? latestBlood.date : (latestBlood?.timestamp ? formatDate(latestBlood.timestamp) : 'No records')}</span>
              </div>
              <div class="detail-list detail-list--single" style="font-size:13px;">
                <div class="detail-row"><span>Haemoglobin</span><b>${latestBlood?.hemoglobin ? latestBlood.hemoglobin + ' g/dL' : '—'}</b></div>
                <div class="detail-row"><span>WBC Count</span><b>${latestBlood?.wbc ? latestBlood.wbc + ' /cumm' : '—'}</b></div>
                <div class="detail-row"><span>Platelets</span><b>${latestBlood?.platelets ? latestBlood.platelets + ' Lakhs' : '—'}</b></div>
                <div class="detail-row"><span>RBC Count</span><b>${latestBlood?.rbc ? latestBlood.rbc + ' M/µL' : '—'}</b></div>
                <div class="detail-row"><span>PCV</span><b>${latestBlood?.pcv ? latestBlood.pcv + ' %' : '—'}</b></div>
                <div class="detail-row"><span>Platelets Adequacy</span><b>${latestBlood?.plateletsAdequacy || '—'}</b></div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- CLINICAL & SHEET SYNC TAB -->
    <div data-tab-panel="clinical" style="${activeTab === 'clinical' ? 'display: block;' : 'display: none;'}">
      ${clinicalHTML}
    </div>

    <!-- GROWTH TAB -->
    <div data-tab-panel="growth" style="${activeTab === 'growth' ? 'display: block;' : 'display: none;'}">
      ${growthHTML}
    </div>

    <!-- VACCINATIONS TAB -->
    <div data-tab-panel="vaccines" style="${activeTab === 'vaccines' ? 'display: block;' : 'display: none;'}">
      ${vaccinationPanelHTML(child)}
    </div>

    <!-- DOCUMENTS TAB -->
    <div data-tab-panel="documents" style="display: none;">
      <section class="card">
        <header class="card__header" style="display:flex; justify-content:space-between; align-items:center;">
          <div><h2 class="card__title">Uploaded Documents & Records</h2><p class="card__caption">Aadhaar scans, birth certificates, and medical reports for ${escapeHTML(child.name)}</p></div>
          <button class="button button--primary button--sm" type="button" data-upload-profile-doc="${child.id}" data-child-name="${escapeHTML(child.name)}">${icon('upload')} Upload Document</button>
        </header>
        <div class="card__body">
          ${docsHTML}
        </div>
      </section>
    </div>
  </div>`);
}

/* ═══════════════════════════════════════════════════════
   REGISTER CHILD
   ═══════════════════════════════════════════════════════ */

function steps(active, upload = false) {
  const items = upload ? ['Upload', 'Processing', 'Review & verify', 'Additional details', 'Complete'] : ['Choose method', 'Child details', 'Health & guardian', 'Complete'];
  return `<aside class="card form-aside"><div class="stepper">${items.map((item, index) => `<div class="stepper__item ${index < active ? 'stepper__item--complete' : ''} ${index === active ? 'stepper__item--active' : ''}"><span class="stepper__dot">${index < active ? icon('check') : index + 1}</span><span class="stepper__label">${item}</span></div>`).join('')}</div></aside>`;
}

export function registerChildPage() {
  const editId = getURLParam('edit');
  const child = editId ? getChild(editId) : null;

  let firstName = '', lastName = '', email = '', father = '', phone = '', blood = '';
  if (child) {
    const parts = child.name.split(/\s+/);
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ') || '';
    email = child.email || '';
    father = child.father || '';
    phone = child.phone || '';
    blood = child.blood || '';
  }

  const title = child ? 'Edit child profile' : 'Register child';
  const desc = child ? 'Modify the child record. Required fields are marked with an asterisk.' : 'Create a reliable child health record. Required fields are marked with an asterisk.';
  const submitText = child ? 'Save changes' : 'Save child record';

  const knownMedsPresets = [
    'None',
    'Paracetamol / Crocin',
    'Amoxicillin Syrup',
    'Inhaler / Asthma Medication',
    'Vitamin D3 Drops / Syrup',
    'Multivitamin Syrup',
    'Iron Syrup / Supplement',
    'Albendazole / Deworming',
    'Cetirizine Syrup',
    'ORAL Rehydration Salts (ORS)'
  ];
  const curMed = child ? child.medications : '';
  const isCustomMed = curMed && !knownMedsPresets.includes(curMed);

  return shell('register-child', `${heading(title, desc, `<a class="button button--ghost" href="${child ? `${pagePath('child-profile')}?id=${child.id}` : pagePath('children')}">Cancel</a><button class="button button--primary" form="child-form" type="submit">${submitText}</button>`)}<div class="form-layout"><form class="card" id="child-form">${child ? `<input type="hidden" name="id" value="${child.id}">` : ''}
  <section class="form-section"><div class="form-section__heading"><h2 class="card__title">Child information</h2><p>Use the child's legal name as it appears on official documents.</p></div><div class="form-grid--two">${field('First name *', 'firstName', 'e.g. Naveen', 'text', '', firstName, 'required')}${field('Last name', 'lastName', 'e.g. Roy', 'text', '', lastName)}${field('Date of birth *', 'birthDate', '', 'date', '', child ? formatDateForInput(child.dob) : '', 'required')}<label class="field"><span class="field__label">Gender *</span><select class="input" name="gender" required><option value="" disabled ${!child || !child.gender ? 'selected' : ''}>Select gender</option><option value="Male" ${child && child.gender === 'Male' ? 'selected' : ''}>Male</option><option value="Female" ${child && child.gender === 'Female' ? 'selected' : ''}>Female</option><option value="Other" ${child && child.gender === 'Other' ? 'selected' : ''}>Other</option></select></label>${field('Blood group', 'blood', 'e.g. O+', 'text', '', blood)}${field('ID number (Aadhaar)', 'idNumber', '0000 0000 0000', 'text', child && isMaskedValue(child.idNumber) ? 'Stored securely. Leave as is to keep it, or type the full number to replace it.' : '', child ? child.idNumber : '')}</div></section>
  ${insuranceFormSection(child)}
  <section class="form-section"><div class="form-section__heading"><h2 class="card__title">Health baseline</h2><p>Initial health measurements, medications, and dental records.</p></div><div class="form-grid--two">${field('Height (cm)', 'height', 'e.g. 140', 'number', '', child ? child.height : '', 'step="any" min="0"')}${field('Weight (kg)', 'weight', 'e.g. 35', 'number', '', child ? child.weight : '', 'step="any" min="0"')}<label class="field form-span-all"><span class="field__label">Known medical conditions</span><textarea class="textarea" name="medicalConditions" placeholder="e.g. Asthma, Diabetes, Epilepsy">${child ? escapeHTML(child.medicalConditions) : ''}</textarea></label><label class="field form-span-all"><span class="field__label">Allergies</span><textarea class="textarea" name="allergies" placeholder="e.g. Peanuts, Penicillin, Dust">${child ? escapeHTML(child.allergies) : ''}</textarea></label>
  <div class="field form-span-all">
    <span class="field__label">Current medications</span>
    <div class="combobox" data-combobox>
      <input type="hidden" name="medications" value="${escapeHTML(curMed)}">
      <span class="combobox__icon-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10v7h7Z"/><path d="m8.5 15.5 7-7"/></svg></span>
      <input class="combobox__input" type="text" placeholder="Search or type a medication..." value="${escapeHTML(curMed)}" autocomplete="off" data-combobox-input>
      <span class="combobox__chevron"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></span>
      <div class="combobox__panel" data-combobox-panel>
        <div class="combobox__hint">Common medications</div>
        <div data-combobox-option="None" class="combobox__option">None<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Paracetamol / Crocin" class="combobox__option">Paracetamol / Crocin<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Amoxicillin Syrup" class="combobox__option">Amoxicillin Syrup<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Inhaler / Asthma Medication" class="combobox__option">Inhaler / Asthma Medication<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Vitamin D3 Drops / Syrup" class="combobox__option">Vitamin D3 Drops / Syrup<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Multivitamin Syrup" class="combobox__option">Multivitamin Syrup<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Iron Syrup / Supplement" class="combobox__option">Iron Syrup / Supplement<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Albendazole / Deworming" class="combobox__option">Albendazole / Deworming<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="Cetirizine Syrup" class="combobox__option">Cetirizine Syrup<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="ORAL Rehydration Salts (ORS)" class="combobox__option">ORAL Rehydration Salts (ORS)<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div class="combobox__divider"></div>
        <div class="combobox__empty" data-combobox-empty style="display:none;"><b>No matches found</b>Press Enter to use your custom medication</div>
      </div>
    </div>
    <span class="field__hint">Select a preset or type any custom medicine name directly.</span>
  </div>
  <label class="field form-span-all"><span class="field__label">Dental remarks</span><textarea class="textarea" name="dentalRemarks" placeholder="e.g. RESTORATION, SCALING, ORTHODONTIC TREATMENT">${child ? escapeHTML(child.dentalRemarks || '') : ''}</textarea></label>
  <div class="field form-span-all">
    <span class="field__label">Oral Hygiene Index</span>
    <div class="combobox" data-combobox>
      <input type="hidden" name="hygieneIndex" value="${child ? escapeHTML(child.hygieneIndex || '') : ''}">
      <span class="combobox__icon-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><path d="m9 12 2 2 4-4"/></svg></span>
      <input class="combobox__input" type="text" placeholder="Select hygiene index..." value="${child ? escapeHTML(child.hygieneIndex || '') : ''}" autocomplete="off" data-combobox-input readonly style="cursor:pointer;">
      <span class="combobox__chevron"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></span>
      <div class="combobox__panel" data-combobox-panel>
        <div data-combobox-option="SATISFACTORY" class="combobox__option">SATISFACTORY<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="AVERAGE" class="combobox__option">AVERAGE<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
        <div data-combobox-option="POOR" class="combobox__option">POOR<span class="combobox__option-check"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg></span></div>
      </div>
    </div>
  </div>
  </div></section>
  <section class="form-section"><div class="form-section__heading"><h2 class="card__title">Guardian contact</h2><p>This contact will receive health updates.</p></div><div class="form-grid--two">${field('Parent / guardian name *', 'father', 'e.g. A.N. Roy', 'text', '', father)}${field('Mother name', 'mother', 'e.g. Priya Roy', 'text', '', child ? child.mother : '')}${field('Phone number *', 'phone', '+91 00000 00000', 'tel', '', phone)}${field('Email address', 'email', 'guardian@example.com', 'email', '', email)}</div></section>
  <section class="form-section"><div class="form-section__heading"><h2 class="card__title">Address & notes</h2></div><div class="form-grid--two"><label class="field form-span-all"><span class="field__label">Home address</span><textarea class="textarea" name="address" placeholder="Street address, city, state, postcode">${child ? escapeHTML(child.address) : ''}</textarea></label><label class="field form-span-all"><span class="field__label">Internal notes</span><textarea class="textarea" name="notes" placeholder="Optional notes visible to staff only.">${child ? escapeHTML(child.notes) : ''}</textarea></label></div></section></form>${steps(1)}</div>`);
}

/* ═══════════════════════════════════════════════════════
   GROWTH TRACKING
   ═══════════════════════════════════════════════════════ */

export function growthPage() {
  const children = getChildren();
  const allGrowth = getGrowthRecords();
  const recentGrowth = allGrowth.slice(0, 10);

  let tableHTML = '';
  if (recentGrowth.length === 0) {
    tableHTML = `<tr><td colspan="6"><div class="empty-state" style="padding:30px 12px"><span class="empty-state__icon">${icon('ruler')}</span><h3 style="font-size:13px">No growth records yet</h3><p>Add a growth measurement using the form above.</p></div></td></tr>`;
  } else {
    tableHTML = recentGrowth.map(r => `<tr><td><b>${r.childName || '—'}</b></td><td>${r.date || '—'}</td><td>${r.height} cm</td><td>${r.weight} kg</td><td>${r.bmi || '—'}</td><td>${r.bmi ? (r.bmi < 16 ? '<span class="badge badge--danger">Underweight</span>' : r.bmi > 25 ? '<span class="badge badge--warning">Overweight</span>' : '<span class="badge badge--success">Normal</span>') : '—'}</td></tr>`).join('');
  }

  const childOptions = children.map(c => `<option value="${c.id}">${escapeHTML(c.name)}</option>`).join('');

  return shell('growth', `${heading('Growth tracking', 'Track height, weight, and BMI for every child.', `<button class="button button--primary" type="button" data-add-measurement>${icon('plus')}Add measurement</button>`)}
  <div class="form-layout">
    <div style="display: flex; flex-direction: column; gap: 24px;">
      <div id="growth-forms-container" style="display: flex; flex-direction: column; gap: 24px;">
        <form class="card growth-form-instance" id="growth-form">
          <section class="form-section">
            <div class="form-section__heading"><h2 class="card__title">New measurement</h2><p>Record height and weight for a child. BMI will be auto-calculated.</p></div>
            <div class="form-grid--two">
              <label class="field"><span class="field__label">Child *</span><select class="select" name="childId" required><option value="">Select child</option>${childOptions}</select></label>
              ${field('Date *', 'date', '', 'date', '', new Date().toISOString().slice(0, 10))}
              ${field('Height (cm) *', 'height', 'e.g. 140', 'number', '', '', 'step="any" min="0" required')}
              ${field('Weight (kg) *', 'weight', 'e.g. 35', 'number', '', '', 'step="any" min="0" required')}
            </div>
            <div style="display:flex; justify-content:flex-end; margin-top:20px;">
              <button class="button button--primary" type="submit">${icon('check')} Save measurement</button>
            </div>
          </section>
        </form>
      </div>
      <section class="card"><header class="card__header"><div><h2 class="card__title">Recent measurements</h2><p class="card__caption">All growth records across children</p></div></header><div class="data-table-wrap"><table class="data-table"><thead><tr><th>Child</th><th>Date</th><th>Height</th><th>Weight</th><th>BMI</th><th>Status</th></tr></thead><tbody>${tableHTML}</tbody></table></div></section>
    </div>
  </div>`);
}

/* ═══════════════════════════════════════════════════════
   MEDICINE MANAGEMENT
   ═══════════════════════════════════════════════════════ */

export function medicinesPage() {
  const children = getChildren();
  const allMeds = getMedicines();
  const activeMeds = allMeds.filter(m => m.status === 'Active');
  const completedMeds = allMeds.filter(m => m.status === 'Completed');

  let medsHTML = '';
  if (allMeds.length === 0) {
    medsHTML = `<div class="empty-state" style="padding:30px 12px"><span class="empty-state__icon">${icon('pill')}</span><h3 style="font-size:13px">No prescriptions tracked</h3><p>Add a prescription using the form above.</p></div>`;
  } else {
    medsHTML = `<div class="document-grid">${allMeds.slice(0, 12).map(m => {
      const startDate = new Date(m.startDate);
      const endDate = new Date(m.endDate);
      const now = new Date();
      const totalDays = Math.max(1, Math.ceil((endDate - startDate) / (1000 * 60 * 60 * 24)));
      const elapsed = Math.max(0, Math.ceil((now - startDate) / (1000 * 60 * 60 * 24)));
      const pct = Math.min(100, Math.round((elapsed / totalDays) * 100));
      return `<article class="card document-card card--interactive"><div class="document-card__body" style="padding:14px"><div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px"><h3 style="font-size:14px; font-weight:600; margin:0">${escapeHTML(m.medicineName)}</h3>${statusBadge(m.status)}</div><p style="font-size:13px; color:var(--color-text-muted); margin:0 0 4px">${escapeHTML(m.childName || '—')} · ${escapeHTML(m.dosage)}</p><p style="font-size:12px; color:var(--color-text-muted); margin:0 0 8px">${escapeHTML(m.frequency)} · ${m.startDate} → ${m.endDate}</p><div class="progress" style="height:6px"><div class="progress__bar" style="width:${pct}%; background:${m.status === 'Completed' ? 'var(--color-success)' : 'var(--color-primary)'}"></div></div><span style="font-size: 12px; color:var(--color-text-muted)">${pct}% complete</span></div></article>`;
    }).join('')}</div>`;
  }

  const childOptions = children.map(c => `<option value="${c.id}">${escapeHTML(c.name)}</option>`).join('');

  return shell('medicines', `${heading('Prescriptions', 'Track all prescriptions given to children.', `<button class="button button--primary" type="submit" form="medicine-form">${icon('plus')}Add prescription</button>`)}
  <div class="stat-grid" style="margin-bottom:24px">${statCard('Active prescriptions', activeMeds.length.toLocaleString(), activeMeds.length > 0 ? 'Ongoing' : 'None', 'pill', 'blue')}${statCard('Completed', completedMeds.length.toLocaleString(), completedMeds.length > 0 ? 'Finished' : 'None', 'check', 'green')}</div>
  <div class="form-layout">
    <div style="display: flex; flex-direction: column; gap: 24px;">
      <form class="card" id="medicine-form"><section class="form-section"><div class="form-section__heading"><h2 class="card__title">New prescription</h2></div><div class="form-grid--two"><label class="field"><span class="field__label">Child *</span><select class="select" name="childId" required><option value="">Select child</option>${childOptions}</select></label>${field('Medicine name *', 'medicineName', 'e.g. Amoxicillin', 'text')}${field('Dosage *', 'dosage', 'e.g. 250mg twice daily', 'text')}${field('Frequency', 'frequency', 'e.g. Every 8 hours', 'text')}${field('Start date *', 'startDate', '', 'date', '', new Date().toISOString().slice(0, 10))}${field('End date *', 'endDate', '', 'date')}</div></section></form>
      <section class="card"><header class="card__header"><div><h2 class="card__title">All prescriptions</h2></div></header><div class="card__body">${medsHTML}</div></section>
    </div>
  </div>`);
}

/* ═══════════════════════════════════════════════════════
   HEALTH RECORDS & DOCUMENTS (GOOGLE DRIVE STORAGE)
   ═══════════════════════════════════════════════════════ */

export function documentsPage() {
  const docs = getUploadedDocs();
  const children = getChildren();
  const unsyncedCount = docs.filter(d => !d.driveUrl && (d.fileData || d.image)).length;
  let contentHTML = '';

  if (docs.length === 0) {
    contentHTML = `<div class="empty-state" style="padding:48px 24px">
      <span class="empty-state__icon">${icon('file')}</span>
      <h3>No health documents uploaded yet</h3>
      <p>Click "Upload document" to attach medical reports, certificates or ID documents.</p>
    </div>`;
  } else {
    contentHTML = `<div class="document-grid" id="document-grid">
      ${docs.map((doc, idx) => `
        <article class="card document-card card--interactive" data-document-idx="${idx}" data-doc-id="${doc.id || ''}" data-child-name="${(doc.child || doc.childName || doc.student || '').toLowerCase()}" data-document="${(doc.name || '').toLowerCase()} ${(doc.child || doc.childName || doc.student || '').toLowerCase()}" style="position:relative;">
          <button class="icon-button tooltip" data-tooltip="Delete document" aria-label="Delete ${escapeHTML(doc.name || 'document')}" type="button" data-delete-doc-id="${doc.id || ''}" data-delete-doc-idx="${idx}" style="position:absolute; top:8px; right:8px; width:26px; height:26px; min-width:26px; padding:0; border-radius:50%; background:rgba(255,255,255,0.9); backdrop-filter:blur(4px); border:1px solid rgba(220,38,38,0.25); color:#dc2626; display:flex; align-items:center; justify-content:center; box-shadow:0 1px 3px rgba(0,0,0,0.1); cursor:pointer; z-index:2;">
            ${icon('trash')}
          </button>
          <div class="document-card__preview" style="position:relative; width:100%; height:140px; overflow:hidden; background:var(--color-bg-alt); display:flex; align-items:center; justify-content:center; border-radius:6px;">
            ${doc.image || doc.fileData ? `<img src="${doc.image || doc.fileData}" style="width:100%; height:100%; object-fit:cover; border-radius:inherit;" />` : `<div style="display:flex; flex-direction:column; align-items:center; gap:6px; color:var(--color-text-muted);">${icon('file')}<span style="font-size: 12px;">Cloud Document</span></div>`}
          </div>
          <div class="document-card__body" style="padding-top:12px;">
            <div class="document-card__title-line" style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <h2 class="document-card__title" style="font-size:14px; font-weight:600; margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(doc.name)}</h2>
              <div style="display:flex; gap:4px; align-items:center; flex-shrink:0;">
                ${doc.driveUrl ? `<span class="badge" style="background:#e8f0fe; color:#1a73e8; border:1px solid #cce0ff; display:inline-flex; align-items:center; gap:4px; font-size: 12px; padding:2px 8px; border-radius:12px; font-weight:600;"><span style="display:inline-flex; width:12px; height:12px;">${icon('googleDrive')}</span> Drive</span>` : `<span class="badge" style="background:#f1f3f4; color:#5f6368; border:1px solid #dadce0; font-size: 12px; padding:2px 8px; border-radius:12px;">Not in Drive yet</span>`}
                ${statusBadge(doc.status || 'Verified')}
              </div>
            </div>
            <div class="document-card__meta" style="margin-top:6px; font-size:12px; color:var(--color-text-muted); display:flex; justify-content:space-between; align-items:center;">
              <span style="font-weight:600; color:var(--color-text);">${escapeHTML(doc.child || doc.childName || doc.student || '—')}</span>
              <span>${escapeHTML(doc.docType || doc.category || doc.meta || 'Medical Document')}</span>
            </div>
            <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap;">
              ${doc.driveUrl ? `<a class="button button--sm button--primary" href="${doc.driveUrl}" target="_blank" rel="noopener noreferrer" style="flex:1; justify-content:center; display:inline-flex; align-items:center; gap:6px;">${icon('external')} View in Drive</a>` : ''}
              ${doc.image || doc.fileData ? `<a class="button button--sm ${doc.driveUrl ? 'button--ghost' : 'button--primary'}" href="${doc.image || doc.fileData}" target="_blank" download="${escapeHTML(doc.name || 'document')}.png" style="flex:1; justify-content:center; display:inline-flex; align-items:center; gap:6px;">${icon('download')} Download</a>` : ''}
              ${!doc.driveUrl && (doc.image || doc.fileData) ? `<button class="button button--sm button--ghost" type="button" data-sync-doc-id="${doc.id}" style="width:100%; justify-content:center; display:inline-flex; align-items:center; gap:6px; margin-top:2px;">${icon('refresh')} Sync to Google Drive</button>` : ''}
            </div>
          </div>
        </article>
      `).join('')}
    </div>`;
  }

  const childOptions = children.map(c => `<option value="${c.name.toLowerCase()}">${escapeHTML(c.name)} (${c.id})</option>`).join('');

  return shell('documents', `${heading('Documents', 'Reports, certificates and ID copies, stored in your Google Drive.', `<button class="button button--primary" type="button" data-open-upload-modal>${icon('upload')}Upload document</button>${unsyncedCount > 0 ? `<button class="button button--ghost" type="button" data-auto-sync-drive style="display:inline-flex; align-items:center; gap:6px;">${icon('refresh')}Sync ${unsyncedCount} to Drive</button>` : ''}`)}<section class="card"><div class="table-toolbar" style="flex-wrap:wrap; gap:12px;"><label class="input-group table-toolbar__search" style="flex:1; min-width:220px;">${icon('search')}<input class="input" type="search" placeholder="Search documents or children" data-document-search></label><div style="display:flex; align-items:center; gap:10px;"><label class="field" style="margin:0; min-width:210px;"><select class="select" data-child-document-filter><option value="">Filter by Child: All (${children.length})</option>${childOptions}</select></label></div></div><div class="card__body">${contentHTML}</div></section>`);
}

/* ═══════════════════════════════════════════════════════
   REPORTS & ANALYTICS
   ═══════════════════════════════════════════════════════ */

export function reportsPage() {
  const children = getChildren();
  const total = children.length;

  const flaggedCount = children.filter(c => healthStatus(c).level !== 'good').length;
  const healthyPct = total > 0 ? Math.round(((total - flaggedCount) / total) * 100) : 0;

  const females = children.filter(c => c.gender?.toLowerCase() === 'female').length;
  const males = children.filter(c => c.gender?.toLowerCase() === 'male').length;
  const femalePct = total > 0 ? Math.round((females / total) * 100) : 0;
  const malePct = total > 0 ? Math.round((males / total) * 100) : 0;
  const otherPct = total > 0 ? Math.max(0, 100 - (femalePct + malePct)) : 0;

  // Checkup coverage: children with a checkup or measurement in the last 90 days.
  const growthRecords = getGrowthRecords();
  const cutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const recentlySeen = new Set(growthRecords.filter(g => g.date && g.date >= cutoff).map(g => g.childId));
  const recentCount = children.filter(c => recentlySeen.has(c.id)).length;
  const checkupsThisMonth = growthRecords.filter(g => (g.date || '').startsWith(thisMonth)).length;
  const neverSeen = children.filter(c => !growthRecords.some(g => g.childId === c.id)).length;

  return shell('reports', `${heading('Reports', 'Health status and clinical records across all children.', `<button class="button" type="button" data-report-print>${icon('printer')}Print summary</button>`)}
  <div class="report-grid section-gap"><article class="card report-card"><span class="eyebrow">Children</span><div class="report-card__value">${total}</div><p class="report-card__caption">total children registered</p></article><article class="card report-card"><span class="eyebrow">Healthy</span><div class="report-card__value">${total - flaggedCount}</div><p class="report-card__caption">${healthyPct}% with optimal health</p></article><article class="card report-card"><span class="eyebrow">Health Records</span><div class="report-card__value">${getHealthRecords().length}</div><p class="report-card__caption">lab test reports on file</p></article></div>

  <section class="card section-gap">
    <header class="card__header">
      <div>
        <h2 class="card__title">NGO Health Platform Executive Summary</h2>
        <p class="card__caption">Health status and checkup coverage, as of ${formatDate(new Date())}</p>
      </div>
    </header>
    <div class="card__body" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 24px; padding: 20px 24px;">
      <div>
        <h3 style="font-size: 14px; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; color: var(--color-primary);">
          ${icon('heartPulse')} Health Status Overview
        </h3>
        <p style="font-size: 13px; line-height: 1.5; color: var(--color-text-muted);">
          <b>${total - flaggedCount} out of ${total} children</b> are in optimal health with no health flags. 
          ${flaggedCount > 0 ? `<b>${flaggedCount} child(ren)</b> are under medical observation.` : 'All children are currently healthy.'}
        </p>
      </div>
      <div>
        <h3 style="font-size: 14px; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; color: var(--color-success);">
          ${icon('ruler')} Checkup Coverage
        </h3>
        <p style="font-size: 13px; line-height: 1.5; color: var(--color-text-muted);">
          <b>${recentCount} out of ${total} children</b> had a checkup or measurement in the last 90 days.
          <b>${checkupsThisMonth}</b> checkup record(s) this month.
          ${neverSeen > 0 ? `<b>${neverSeen} child(ren)</b> have no checkup recorded yet.` : 'Every child has at least one checkup on record.'}
        </p>
      </div>
    </div>
  </section>

  <div class="dashboard-grid dashboard-grid--lower"><section class="card chart-card"><header class="card__header"><div><h2 class="card__title">Registration trend</h2><p class="card__caption">New child records created each month</p></div></header><div class="chart-card__body">${registrationChart()}</div></section><section class="card"><header class="card__header"><div><h2 class="card__title">Gender distribution</h2><p class="card__caption">Across all child records</p></div></header><div class="card__body"><div class="distribution"><div class="distribution__row"><span class="distribution__label">Female</span><div class="progress"><div class="progress__bar" style="width: ${femalePct}%; background: var(--color-violet);"></div></div><span class="distribution__value">${femalePct}%</span></div><div class="distribution__row"><span class="distribution__label">Male</span><div class="progress"><div class="progress__bar" style="width: ${malePct}%; background: var(--color-primary);"></div></div><span class="distribution__value">${malePct}%</span></div><div class="distribution__row"><span class="distribution__label">Other</span><div class="progress"><div class="progress__bar" style="width: ${otherPct}%; background: #94a3b8;"></div></div><span class="distribution__value">${otherPct}%</span></div></div></div></section></div>`);
}

/* ═══════════════════════════════════════════════════════
   SETTINGS & GOOGLE WORKSPACE
   ═══════════════════════════════════════════════════════ */

export function settingsPage() {
  const session = getSession() || {};
  const ngoSlug = getNgoSlug(session);
  const sheetsConfig = getSheetsConfig() || {};
  const isConnected = !!sheetsConfig.connected;
  const isTokenExpired = !!sheetsConfig.tokenExpired;
  const adminEmail = sheetsConfig.adminEmail || 'Admin';
  const driveOwnerEmail = sheetsConfig.driveOwnerEmail || '';
  // Connected, but with an account other than the one that must own the files.
  const isWrongOwner = isConnected && !isTokenExpired && !!driveOwnerEmail && !!sheetsConfig.adminEmail &&
    sheetsConfig.adminEmail.toLowerCase() !== driveOwnerEmail.toLowerCase();
  const masterSheetUrl = getGoogleSheetUrl();
  const clinicalSheetUrl = getClinicalSheetUrl();
  const monthlySheetUrl = getMonthlySheetUrl();
  const dateRangeReportUrl = getDateRangeReportUrl();
  const bloodTestSheetUrl = getBloodTestSheetUrl();

  return shell('settings', `${heading('Settings', 'Google connection, Ask Ayusha, backups and access.')}
  <div class="settings-layout">
    <nav class="card settings-nav" aria-label="Settings sections" style="align-self: flex-start; height: fit-content; min-height: auto; padding: 12px;">
      <button type="button" class="active">Google Workspace</button>
    </nav>
    <section class="card settings-panel">
      <h2>Google Workspace Connections</h2>
      <p class="muted">${isFamilySpace() ? 'Keep a copy of your family\u2019s health records in your own Google Sheets, and reports in Google Drive.' : 'Keep every child\u2019s records in your own Google Sheets, and reports in Google Drive.'}</p>
      
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin: 20px 0;">
        <!-- Google Sheets Live Sync Highlight Card (TOP) -->
        <div class="card" style="padding: 20px; border: 1px solid ${isTokenExpired ? '#ea4335' : 'var(--color-border)'}; background: var(--color-surface); grid-column: 1 / -1; border-radius: 8px; box-shadow: none;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <b style="font-size: 16px; font-weight: 700; color: ${isTokenExpired ? '#ea4335' : isConnected ? '#0F9D58' : 'var(--color-text)'}; display: flex; align-items: center; gap: 10px;">
              ${icon('googleSheets')}
              Google Sheets Live Sync
            </b>
            ${isTokenExpired 
              ? `<span class="badge" style="background: rgba(234, 67, 53, 0.12); color: #ea4335; border: 1px solid rgba(234, 67, 53, 0.3); font-weight: 700;">⚠️ Reconnect needed</span>`
              : isConnected 
                ? `<span class="badge badge--success">Connected as ${escapeHTML(adminEmail)}</span>` 
                : `<span class="badge badge--neutral">Not Connected</span>`
            }
          </div>

          ${isWrongOwner ? `
            <div style="background: rgba(251, 188, 4, 0.12); border-left: 4px solid #f9ab00; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
              <div style="font-size: 13.5px; font-weight: 700; margin-bottom: 4px;">Connected to the wrong Google account</div>
              <div style="font-size: 12.5px; color: var(--color-text); line-height: 1.4;">
                Files are being saved in <b>${escapeHTML(adminEmail)}</b>. They belong in <b>${escapeHTML(driveOwnerEmail)}</b>.
                Click <strong>Switch to ${escapeHTML(driveOwnerEmail)}</strong> and choose that account; its existing sheets are reused.
              </div>
            </div>
          ` : ''}

          ${isTokenExpired ? `
            <div style="background: rgba(234, 67, 53, 0.08); border-left: 4px solid #ea4335; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px;">
              <div style="font-size: 13.5px; font-weight: 700; color: #ea4335; margin-bottom: 4px;">The Google connection needs to be renewed</div>
              <div style="font-size: 12.5px; color: var(--color-text); line-height: 1.4;">
                Google no longer accepts this connection, so new records are not reaching Google Sheets yet. They are safe in the database and will sync once it is renewed.
                ${driveOwnerEmail
                  ? `<b>${escapeHTML(driveOwnerEmail)}</b> needs to click <strong>Reconnect</strong> below once and sign in with that account.`
                  : `An admin needs to click <strong>Reconnect</strong> below once.`}
              </div>
            </div>
          ` : `
            <p style="font-size: 13px; color: var(--color-text); margin: 0 0 16px 0; line-height: 1.5;">
              ${isConnected 
                ? (isFamilySpace() ? `Sync is on for your Google account (${escapeHTML(adminEmail)}). Every health record you add or change is copied to your Google Sheets, and reports you upload are saved in your Google Drive.` : `Real-time automated sync is active for your NGO's Google Account (${escapeHTML(adminEmail)}). Every child health record registered or updated is automatically synchronized directly to your Google Spreadsheets.`)
                : (isFamilySpace() ? `Connect your Google account once to keep a copy of every health record in your own Google Sheets, and every report you upload in your Google Drive.` : `Authorize your NGO Google Account once to enable real-time Google Sheets synchronization. All master health records and individual student medical tabs are stored directly in your own Google Spreadsheets.`)
              }
            </p>
          `}

          <div style="display: flex; gap: 12px; flex-wrap: wrap; align-items: center;">
            ${isWrongOwner ? `
              <a href="/api/google/connect?ngo=${encodeURIComponent(ngoSlug)}" class="button button--primary" style="font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; background: #f9ab00; border-color: #f9ab00; color: #202124;">
                Switch to ${escapeHTML(driveOwnerEmail)} ↗
              </a>
            ` : ''}

            ${(!isConnected || isTokenExpired) ? `
              <a href="/api/google/connect?ngo=${encodeURIComponent(ngoSlug)}" class="button button--primary" style="font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; ${isTokenExpired ? 'background: #c5221f; border-color: #c5221f;' : ''}">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h4a2 2 0 0 1-2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg>
                ${isTokenExpired ? `Reconnect${driveOwnerEmail ? ` as ${escapeHTML(driveOwnerEmail)}` : ''} ↗` : 'Connect to Google Workspace'}
              </a>
            ` : ''}

            ${clinicalSheetUrl ? `
              <a href="${escapeHTML(clinicalSheetUrl)}" target="_blank" class="button button--primary" style="font-weight: 700; background: #0b8043; border-color: #0b8043; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px;">
                ${icon('googleSheets')}
                Open ${term('medicalWorkbook')} Workbook ↗
              </a>
            ` : ''}

            ${monthlySheetUrl ? `
              <a href="${escapeHTML(monthlySheetUrl)}" target="_blank" class="button button--ghost" style="font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border: 1px solid var(--color-border);">
                📅 Monthly Checkup Register ↗
              </a>
            ` : ''}

            ${dateRangeReportUrl ? `
              <a href="${escapeHTML(dateRangeReportUrl)}" target="_blank" class="button button--ghost" style="font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border: 1px solid var(--color-border);">
                🗓️ Date Range Report ↗
              </a>
            ` : ''}

            ${bloodTestSheetUrl ? `
              <a href="${escapeHTML(bloodTestSheetUrl)}" target="_blank" class="button button--ghost" style="font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border: 1px solid var(--color-border);">
                🩸 Blood Test Reports ↗
              </a>
            ` : ''}

            ${masterSheetUrl ? `
              <a href="${escapeHTML(masterSheetUrl)}" target="_blank" class="button button--ghost" style="font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border: 1px solid var(--color-border);">
                📄 ${isFamilySpace() ? 'Family Members Sheet' : 'Master Directory Sheet'} ↗
              </a>
            ` : ''}

            ${isConnected && !isTokenExpired ? `
              <button class="button button--ghost" type="button" data-sync-from-sheets style="font-weight: 600; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border: 1px solid var(--color-border);">
                ${icon('rotate')} Sync from Sheets
              </button>
            ` : ''}

            ${isConnected || isTokenExpired ? `
              <button type="button" data-disconnect-google-sheets data-ngo="${encodeURIComponent(ngoSlug)}" class="button button--danger-outline button--sm" style="font-weight: 600; display: inline-flex; align-items: center; gap: 6px; margin-left: auto; cursor: pointer;">
                ${icon('trash')} Disconnect
              </button>
            ` : ''}
          </div>
        </div>

        <div class="card gemini-card" id="ask-ayusha" data-gemini-card hidden></div>

        ${yourDataCardHTML([
          { label: isFamilySpace() ? 'Family Members sheet' : 'Master Directory sheet', url: masterSheetUrl },
          { label: 'Medical Records sheet', url: clinicalSheetUrl },
          { label: 'Monthly Checkup Register', url: isFamilySpace() ? '' : monthlySheetUrl },
          { label: 'Blood Test Reports', url: bloodTestSheetUrl }
        ])}

        ${invitesCardHTML()}

        <div class="card" style="padding: 16px; border: 1px solid var(--color-border); background: var(--color-bg); grid-column: 1 / -1;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <b style="font-size: 14px; font-weight: 600;">Signed-in account</b>
            <span class="badge badge--success">${escapeHTML(session.role || 'Admin')}</span>
          </div>
          <p style="font-size: 12px; color: var(--color-text-muted); margin: 0;">
            ${escapeHTML(session.email || 'Unknown account')} · ${escapeHTML(session.ngo || 'No NGO assigned')}
            ${session.loginTimestamp ? `<br>Signed in ${escapeHTML(formatDate(session.loginTimestamp))}` : ''}
          </p>
        </div>

      </div>
    </section>
  </div>`);
}

/* ═══════════════════════════════════════════════════════
   APPOINTMENTS — Full Page Calendar View
   ═══════════════════════════════════════════════════════ */

export function appointmentsPage() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const appointments = getAppointments();
  const upcomingCount = appointments.filter(a => a.status === 'Upcoming').length;
  const completedCount = appointments.filter(a => a.status === 'Completed').length;

  // All appointments list sorted by date
  const allApptsHTML = appointments.length === 0
    ? `<div class="empty-state" style="padding:40px 16px; text-align:center;">
        <span class="empty-state__icon" style="font-size:40px; display:block; margin-bottom:8px;">📅</span>
        <h3 style="font-size:15px; font-weight:700; margin:0 0 4px 0;">No appointments recorded</h3>
        <p style="font-size:13px; color:var(--color-text-muted); margin:0;">Register an appointment using the calendar above.</p>
       </div>`
    : `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>${term('person')}</th>
              <th>Appointment Type</th>
              <th>Doctor / Clinic</th>
              <th>Date & Time</th>
              <th>Status</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${appointments.map(a => {
              const currentStatus = computeAppointmentStatus(a);
              const isCompleted = currentStatus === 'Completed';
              const typeClass = a.type?.toLowerCase().includes('doctor') ? 'blue' : a.type?.toLowerCase().includes('follow') ? 'green' : a.type?.toLowerCase().includes('dental') ? 'amber' : 'violet';
              const formattedTime = formatSingleDisplayTime(a.time || '10:00 AM');
              const dateObj = new Date(a.date + 'T00:00:00');
              const formattedDate = !isNaN(dateObj) ? dateObj.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : (a.date || '—');

              return `
                <tr class="gcal-appt-row">
                  <td>
                    <div style="display:flex; align-items:center; gap:10px;">
                      <div class="avatar avatar--sm" style="background:#e8f0fe; color:#1a73e8; font-weight:700; font-size:12px; width:30px; height:30px; border-radius:50%; display:grid; place-items:center;">${initials(a.childName || 'C')}</div>
                      <div>
                        <strong style="font-size:13.5px; display:block; color:var(--color-text);">${escapeHTML(personLabel(a.childName) || term('person'))}</strong>
                        <span style="font-size: 12px; color:var(--color-text-muted);">${a.childId && !isFamilySpace() ? `ID: ${a.childId}` : ''}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="gcal-event-chip gcal-event-chip--${typeClass}" style="display:inline-flex; width:auto; padding:3px 10px; font-size:12px; font-weight:600; cursor:pointer;" data-event-id="${a.id}">
                      ${escapeHTML(a.type || 'General')}
                    </span>
                  </td>
                  <td>
                    <div style="display:flex; align-items:center; gap:6px; font-size:13px; color:var(--color-text);">
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#70757a" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
                      <span>${escapeHTML(a.doctor || 'General Clinic')}${a.specialty ? ` · <span style="font-size: 12px; color:var(--color-text-muted);">${escapeHTML(a.specialty)}</span>` : ''}</span>
                    </div>
                  </td>
                  <td>
                    <div style="font-size:13px; font-weight:600; color:var(--color-text);">${formattedDate}</div>
                    <div style="font-size: 12px; color:var(--color-text-muted);">${formattedTime}</div>
                  </td>
                  <td>
                    <span class="gcal-status-pill gcal-status-pill--${isCompleted ? 'done' : 'upcoming'}" style="display:inline-block; border-radius:12px; padding:3px 10px; font-size: 12px; font-weight:700;">
                      ${currentStatus}
                    </span>
                  </td>
                  <td style="text-align:right;">
                    <div style="display:inline-flex; align-items:center; gap:6px;">
                      <button class="button button--secondary button--sm" type="button" data-event-id="${a.id}" title="View Details" style="padding:6px 10px; font-size:12px; font-weight:600; gap:4px;">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                        View
                      </button>
                      <button class="button button--secondary button--sm" type="button" data-sync-event-id="${a.id}" title="Sync Google Calendar" style="padding:6px 10px; font-size:12px; color:#1a73e8;">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>
                      </button>
                      <button class="button button--danger-outline button--sm" type="button" data-delete-event-id="${a.id}" title="Delete Appointment" style="padding:6px 8px; color:#d93025;">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                      </button>
                    </div>
                  </td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;

  return shell('appointments', `${heading('Appointments', 'Book visits and keep them in your Google Calendar.', `<a class="button button--primary" href="${pagePath('children')}">${icon('users')}${term('viewPeople')}</a>`)}
  <div class="stat-grid" style="grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); margin-bottom: 20px;">
    ${statCard('Total Appointments', appointments.length.toLocaleString(), 'calendar', 'blue')}
    ${statCard('Upcoming', upcomingCount.toLocaleString(), 'clock', 'amber')}
    ${statCard('Completed', completedCount.toLocaleString(), 'check', 'green')}
  </div>
  ${calendarCard()}
  ${checkupPlanCardHTML()}
  <div style="margin-top: 20px;">
    <section class="card">
      <header class="card__header">
        <div>
          <h2 class="card__title">All Appointments</h2>
          <p class="card__caption">${isFamilySpace() ? 'Every appointment for the family' : 'Complete appointment history across all children'}</p>
        </div>
        <span class="badge badge--blue">${appointments.length} total</span>
      </header>
      <div class="card__body" style="padding: 0;">
        ${allApptsHTML}
      </div>
    </section>
  </div>`);
}

/* ═══════════════════════════════════════════════════════
   PAGE ROUTER
   ═══════════════════════════════════════════════════════ */

/** Pages a family space draws with its own screens; the others are shared. */
const familyPages = {
  dashboard: familyOverviewContent,
  children: familyMembersContent,
  'child-profile': familyMemberContent,
  'child_profile': familyMemberContent,
  'register-child': familyMemberFormContent,
  documents: familyDocumentsContent
};

function renderFamilyPage(page) {
  if (page === 'login') return loginPage();
  if (page === 'appointments') return appointmentsPage();
  if (page === 'settings') return settingsPage();
  // Children's-home pages (growth charts, reports, medicine stock) open the overview.
  // `page` comes from the URL: only the table's own entries count, never
  // inherited names such as "constructor".
  const key = Object.hasOwn(familyPages, page) ? page : 'dashboard';
  return shell(key === 'child_profile' ? 'child-profile' : key, familyPages[key]());
}

export function renderPage(page) {
  if (isFamilySpace()) return renderFamilyPage(page);
  const pages = {
    login: loginPage,
    dashboard: dashboardPage,
    children: childrenPage,
    appointments: appointmentsPage,
    'child-profile': childProfilePage,
    'child_profile': childProfilePage,
    'register-child': registerChildPage,
    documents: documentsPage,
    camp: () => shell('camp', campEntryContent()),
    reports: reportsPage,
    settings: settingsPage,
    growth: growthPage,
    medicines: medicinesPage
  };
  return (Object.hasOwn(pages, page) ? pages[page] : dashboardPage)();
}

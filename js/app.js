import { renderPage } from './router.js';
import { deleteChild, getGrowthRecords, getChildren, getChild, logActivity, addUploadedDoc, updateUploadedDoc, getUploadedDocs, deleteUploadedDoc, addGrowthRecord, saveGrowthRecord, deleteGrowthRecord, addMedicine, addAppointment, deleteAppointment, getAppointments, updateAppointment, healthStatus, saveHealthRecord, deleteHealthRecord, getAlerts, dismissAlert, syncWithServer, hydrateFromServer, reorderChildren, exportBackup, signInExpired, records, clearLocalRecords } from './storage.js';
import { updateChildTable, setColumnOrder } from './table.js';
import { searchChildren, globalSearchMarkup, getAllSpotlightItems, renderSpotlightItemsHTML, renderSpotlightPreviewHTML } from './search.js';
import { toast } from './toast.js';
import { modal, closeModal } from './modal.js';
import { saveChild } from './form.js';
import { pagePath, icon, escapeHTML, formatDate, showProgressBar, hideProgressBar } from './utils.js';
import { initChart } from './chart.js';
import { loginWithGoogle, logoutUser } from './auth.js';
import { isSessionActive, clearSession, signedInAt } from './session.js';
import { startSessionTimeout, stopSessionTimeout } from './sessionTimeout.js';
import { initFeedback } from './feedback.js';
import { initUpdateCheck } from './appUpdate.js';
import { isFamilySpace, term, forgetSpaceType, familyCategoryOptions } from './space.js';
import { readingChoiceHTML, initReadingChoiceToggle, wantsReading, uploadWithReading, reloadAfterUpload, applyReportPrefill } from './reportReading.js';
import { initLabResultsForm, setLabRows } from './labResultsForm.js';
import { filePickerHTML, initFilePickers, chosenFile } from './filePicker.js';
import { RESERVED_IDS } from './personId.js';
import { initGeminiCard, initGeminiConnectActions } from './geminiConnect.js';
import { showSheetsSyncLoader, openGoogleSheetsTemplateModal, fetchSheetsConfig, getSheetsConfig, openChildGoogleSheet, pullChildrenFromGoogleSheets, autoSyncDeleteChildFromGoogleSheets, autoSyncChildToGoogleSheets } from './googleSheetsSync.js';
import { fetchDocsConfig } from './googleDocsSync.js';
import { uploadDocumentToDrive, syncSingleDocToDrive, autoSyncPendingDocuments } from './googleDriveSync.js';
import { bookAppointment, updateCalendarView, renderBookingModalMarkup, renderEventDetailsModalMarkup, renderEditAppointmentModalMarkup, renderClinicalDataModalMarkup, buildGoogleCalendarUrl, formatSingleDisplayTime } from './googleCalendar.js';
import { initCombobox } from './combobox.js';
import { apiFetch } from './apiClient.js';
import { initInsuranceListeners } from './insurance.js';
import { initVaccinePanelListeners } from './vaccinePanel.js';
import { initCheckupPlanListeners } from './checkupPanel.js';
import { initCampEntry } from './campEntry.js';
import { initPrintActions } from './printActions.js';
import { initRevealListeners, isAdmin } from './reveal.js';
import { initAssistant } from './assistant.js';
import { showAccessDenied, rememberInviteFromUrl } from './signup.js';
import { initInvitesCard } from './invites.js';
import { initYourDataCard } from './yourData.js';
import { openBatchUpload } from './batchUpload.js';
import { maybeShowSetupWizard } from './setupWizard.js';

/** Several reports at once, for a family (batchUpload.js). */
function openFamilyBatchUpload() {
  openBatchUpload({ saveReport: saveFamilyReport });
}

let assistantStarted = false;
/** Column the children table is sorted by; null keeps the saved (drag-and-drop) order. */
let activeSort = null;
let currentPage = 1;
const itemsPerPage = 25;
let page = 'dashboard';
let lastSilentPullTime = 0;

// ─── Authentication Guard & Async App Start ───
let renderCurrentPage = null;

/**
 * Show what was just saved without reloading the whole app: the current page
 * is drawn again from this tab's records, keeping the scroll position. Other
 * modules ask for it with the 'ayusha:refresh-page' event.
 */
function refreshPage() {
  if (!isSessionActive()) { window.location.reload(); return; }
  drawPage(page, { animate: false, keepScroll: true }).then(enableColumnResize);
}
window.addEventListener('ayusha:refresh-page', refreshPage);

/** True once this tab holds the space's records, so a page can be drawn before syncing. */
function hasLocalRecords() {
  return records.getItem('chm-children') !== null;
}

/** A cheap fingerprint of the records in this tab, to tell whether a sync changed anything. */
function recordsFingerprint() {
  let h = 2166136261;
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (!key || !key.startsWith('chm-') || key === 'chm-activity') continue;
    const value = sessionStorage.getItem(key) || '';
    const text = key + value.length + value.slice(0, 2000) + value.slice(-2000);
    for (let j = 0; j < text.length; j++) h = Math.imul(h ^ text.charCodeAt(j), 16777619);
  }
  return h >>> 0;
}

/** Someone is typing, has a dialog open or a menu showing: don't redraw under them. */
function userIsBusy() {
  const el = document.activeElement;
  if (el && el.closest('#app') && el.matches('input, textarea, select, [contenteditable="true"]')) return true;
  if (document.querySelector('#modal-root .modal, .gcal-popup-backdrop')) return true;
  return !!document.querySelector('[data-profile-dropdown]:not([hidden]), [data-notif-dropdown]:not([hidden])');
}


const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Put a new page into #app, keeping the sidebar's scroll. A new page cross-fades
 * from the old one (View Transitions, styled under html.page-swap in
 * animations.css): no blank moment, no slide. Quiet redraws (keepScroll),
 * reduced motion and older browsers swap instantly. Resolves once it is in the DOM.
 */
function swapPage(app, html, { animate = false, keepScroll = false } = {}) {
  const sidebarNav = app.querySelector('.sidebar__nav');
  const navScroll = sidebarNav ? sidebarNav.scrollTop : 0;
  const pageScroll = window.scrollY;
  const update = () => {
    app.classList.add('no-enter');
    app.innerHTML = html;
    const nav = app.querySelector('.sidebar__nav');
    if (nav) nav.scrollTop = navScroll;
    if (keepScroll) window.scrollTo(0, pageScroll);
    else if (animate) window.scrollTo(0, 0);
  };
  if (!animate || keepScroll || reducedMotion() || document.hidden || typeof document.startViewTransition !== 'function') {
    update();
    return Promise.resolve();
  }
  const root = document.documentElement;
  root.classList.add('page-swap');
  const transition = document.startViewTransition(update);
  // Skipped transitions (hidden tab, another one starting) are not errors.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {}).finally(() => root.classList.remove('page-swap'));
  return transition.updateCallbackDone.catch(() => { if (app.innerHTML !== html) update(); });
}

/**
 * Draw one page into #app, with its listeners. animate: a new page (scroll to the
 * top). keepScroll:
 * a quiet redraw after fresh data arrived, so the page does not jump.
 */
async function drawPage(page, { animate = false, keepScroll = false } = {}) {
    const app = document.querySelector('#app');
  if (app) {
    await swapPage(app, renderPage(page), { animate, keepScroll });
    applyColumnVisibility();
    initFormListeners();
    if (page === 'child-profile') applyReportPrefill();
    if (page === 'settings') { initGeminiCard(); initInvitesCard(); initYourDataCard(); }
    if (page === 'dashboard' && isFamilySpace()) {
      maybeShowSetupWizard({ members: getChildren().length, reports: getUploadedDocs().length, openUpload: openFamilyBatchUpload });
    }
    if (page === 'children') {
      // The page is drawn at page 1 in the saved order; match the table state to it.
      currentPage = 1;
      activeSort = null;
      initDragReorder();
      initColumnDragReorder();
      const now = Date.now();
      if (now - lastSilentPullTime > 180000) {
        lastSilentPullTime = now;
        pullChildrenFromGoogleSheets({ silent: true }).then(res => {
          if (res && res.success && res.addedCount > 0) {
            updateChildTable(undefined, itemsPerPage);
          }
        }).catch(() => {});
      }
    }
  }

  if (page === 'dashboard' || page === 'reports') {
    initChart();
  }

}


/** Sign out: save what is unsaved, clear this tab's records, return to the login page. */
function signOutNow(title, message) {
  stopSessionTimeout();
  return clearLocalRecords().then(logoutUser).then(() => {
    forgetSpaceType();
    toast(title, message);
    window.location.hash = '#/login';
    if (renderCurrentPage) renderCurrentPage();
  });
}

/** The session ran its course (sessionTimeout.js). */
function endSession(reason) {
  if (reason === 'idle') return signOutNow('Signed out', "You were signed out after 30 minutes without activity, to keep your family's records private.");
  if (reason === 'expired' || reason === 'server') return signOutNow('Please sign in again', "For your family's privacy, each sign-in lasts 7 days.");
  return signOutNow('Signed Out', 'You have been signed out.');
}

(async () => {
  rememberInviteFromUrl();
  records.setItem('chm-pending-docs', '[]');

  // Purge legacy preset mock data and test registrations completely
  const MOCK_NAMES = ['Naveen Roy', 'Aisha Khan', 'Aarav Sharma', 'Ananya Patil', 'Diya Nair', 'Unnamed Child', 'Tejas Sharma'];
  const MOCK_IDS = RESERVED_IDS;

  try {
    const rawKids = records.getItem('chm-children');
    if (rawKids) {
      const kids = JSON.parse(rawKids);
      const cleanKids = (kids || []).filter(k => k && !MOCK_NAMES.includes((k.name || '').trim()) && !MOCK_IDS.includes(k.id));
      records.setItem('chm-children', JSON.stringify(cleanKids));
    }
  } catch (e) {}

  ['chm-growth', 'chm-appointments', 'chm-medicines', 'chm-alerts', 'chm-health-records', 'chm-activity', 'chm-nutrition', 'chm-expenses'].forEach(key => {
    try {
      const raw = records.getItem(key);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          const clean = arr.filter(item => item && !MOCK_IDS.includes(item.childId) && !MOCK_NAMES.includes(item.childName || item.subject));
          records.setItem(key, JSON.stringify(clean));
        }
      }
    } catch (e) {}
  });

  function getActivePage() {
    if (!isSessionActive()) {
      return 'login';
    }
    const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
    if (hash && hash.trim() !== '' && hash !== 'login') return hash.trim();
    return 'dashboard';
  }

  function handleOAuthUrlParams() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.has('google_connected')) {
        toast('Google Sheets Connected!', 'Live sync active. Spreadsheets have been generated in your Google Drive.');
        fetchSheetsConfig().then(() => {
          if (renderCurrentPage) renderCurrentPage();
        }).catch(() => {});
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      } else if (urlParams.has('google_error')) {
        const errType = urlParams.get('google_error');
        if (errType === 'unauthorized') {
          modal({
            title: 'Account Authorization Notice',
            body: `
              <div style="text-align:center; padding:12px 8px;">
                <h4 style="margin:0 0 8px 0; font-size:16px; font-weight:700; color:var(--color-danger);">Google Account Not Authorized</h4>
                <p style="font-size:13px; color:var(--color-text-muted); line-height:1.5; margin:0;">
                  Please ensure you connect using an authorized NGO administrator Google account.
                </p>
              </div>
            `,
            confirmText: 'Understood'
          });
        } else if (errType === 'wrong_account') {
          const expected = urlParams.get('expected') || 'the main admin account';
          modal({
            title: 'Use the main admin Google account',
            body: `<p>All sheets, documents and Drive folders are kept in <b>${escapeHTML(expected)}</b>. Please click Connect again and choose that account. Other admins get access to the files automatically.</p>`,
            confirmText: 'Understood'
          });
        } else {
          toast('Google Workspace Notice', 'Connection flow was not completed. Please try connecting again.');
        }
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      } else if (urlParams.has('google_disconnected')) {
        toast('Google Workspace Disconnected', 'Google Sheets sync connection has been reset.');
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      }
    } catch (e) {}
  }

  handleOAuthUrlParams();

  function updateInitialLoader(percent, text = 'Syncing...') {
    const bar = document.getElementById('initial-loader-bar');
    const label = document.getElementById('initial-loader-text');
    if (bar && percent !== undefined) bar.style.width = `${percent}%`;
    if (label && text) label.textContent = text;
  }

  function dismissInitialLoader() {
    sessionStorage.setItem('chm_session_booted', '1');
    const loader = document.getElementById('initial-loader');
    if (loader) {
      updateInitialLoader(100, 'Syncing...');
      loader.classList.add('initial-loader--fade-out');
      setTimeout(() => {
        if (loader.parentNode) loader.parentNode.removeChild(loader);
      }, 350);
    }
  }

  renderCurrentPage = async function() {
    const isInitialBoot = !!document.getElementById('initial-loader');
    if (!isInitialBoot) {
      showProgressBar(30);
    } else {
      updateInitialLoader(25, 'Syncing...');
    }

    const loggedIn = isSessionActive();

    if (!loggedIn) {
      page = 'login';
      if (window.location.hash !== '#/login') {
        window.location.hash = '#/login';
      }
      if (isInitialBoot) {
        updateInitialLoader(85, 'Syncing...');
      }
      const app = document.querySelector('#app');
      if (app) {
        app.innerHTML = renderPage('login');
      }
      dismissInitialLoader();
      hideProgressBar();
      return;
    }

    startSessionTimeout({ onEnd: endSession, signedInAt });
    initFeedback({
      sendErrorLog: entry => apiFetch('/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) })
    });
    initUpdateCheck();

    page = getActivePage();
    if (page === 'login') {
      window.location.hash = '#/';
      page = 'dashboard';
    }

    const deprecatedPages = ['emergency', 'expenses', 'nutrition', 'export'];
    if (deprecatedPages.includes(page)) {
      window.location.hash = '#/dashboard';
      dismissInitialLoader();
      hideProgressBar();
      return;
    }

    if (!isInitialBoot) {
      showProgressBar(50);
    } else {
      updateInitialLoader(50, 'Syncing...');
    }

    // After the first load, show the page at once from this device's copy and
    // refresh from the server behind it, like a native app. The page is drawn
    // again only if the server had something new.
    if (!isInitialBoot && hasLocalRecords()) {
      const before = recordsFingerprint();
      await drawPage(page, { animate: true });
      enableColumnResize();
      hideProgressBar();
      const shown = page;
      Promise.all([
        hydrateFromServer().catch(() => {}),
        fetchSheetsConfig().catch(() => {}),
        fetchDocsConfig().catch(() => {})
      ]).then(() => {
        if (signInExpired()) { renderCurrentPage(); return; }
        if (getActivePage() !== shown || recordsFingerprint() === before || userIsBusy()) return;
        drawPage(shown, { animate: false, keepScroll: true });
        enableColumnResize();
      });
      return;
    }

    await Promise.all([
      hydrateFromServer().catch(() => {}),
      fetchSheetsConfig().catch(() => {}),
      fetchDocsConfig().catch(() => {})
    ]);

    // The app looked signed in but the server refused the session, so nothing
    // would load or save. Ask for a fresh sign-in instead of showing stale data.
    // Only the sign-in marker is cleared: this tab's unsaved edits stay and are
    // synced as soon as the user signs in again.
    if (signInExpired()) {
      clearSession();
      window.location.hash = '#/login';
      const appRoot = document.querySelector('#app');
      if (appRoot) appRoot.innerHTML = renderPage('login');
      dismissInitialLoader();
      hideProgressBar();
      toast('Please sign in again', 'Your sign-in on this device has expired. Your records are safe and will sync once you sign in.');
      return;
    }

    if (!isInitialBoot) {
      showProgressBar(85);
    } else {
      updateInitialLoader(85, 'Syncing...');
    }

    // Auto-sync any unsynced local documents to Google Drive in the background
    autoSyncPendingDocuments(false).catch(() => {});

    // On the retired Render site, copy this browser's records to the live site.
    migrateToLiveSite().catch(() => {});

    // Ask Ayusha shows only when the server has the assistant turned on.
    if (!assistantStarted) {
      assistantStarted = true;
      initAssistant().catch(() => {});
    }

    await drawPage(page, { animate: !isInitialBoot });
    enableColumnResize();
    dismissInitialLoader();
    hideProgressBar();
  };

  if (window.location.href.includes('google_connected=true')) {
    toast('Google Workspace Connected!', 'Your NGO Google Account is connected for Sheets & Docs sync.');
  } else if (window.location.href.includes('google_disconnected=true')) {
    toast('Google Workspace Disconnected', 'Workspace integration turned off.');
  }

  // Always listen for hash changes
  window.addEventListener('hashchange', () => {
    showProgressBar(25);
    if (renderCurrentPage) renderCurrentPage();
  });

  // Initial render
  await renderCurrentPage();
})();


// ─── Event Listeners ───

// Document Clicks
// Close any open overflow menu on an outside click or after choosing an item.
document.addEventListener('click', (event) => {
  document.querySelectorAll('details.menu[open]').forEach((menu) => {
    if (!menu.contains(event.target) || event.target.closest('.menu__item')) menu.removeAttribute('open');
  });
});

document.addEventListener('click', (event) => {
  const target = event.target.closest('button, a, input[data-global-search], [data-close-sidebar], [data-topbar-back], [data-calendar-day], [data-open-booking-modal], [data-close-cal-modal], [data-toggle-cal-more], [data-open-child-sheet], [data-open-clinical-modal], [data-event-id], [data-delete-event-id], [data-edit-event-id], [data-sync-event-id], .modal-backdrop, .gcal-popup-backdrop');
  if (!target) return;

  // Buttons in a hand-built modal that just close it (the link still navigates).
  if (target.matches('[data-clear-modal-root]')) closeModal();

  if (target.matches('[data-topbar-back]')) {
    const prevPageMap = {
      'child-profile': 'children',
      'register-child': 'children',
      'children': 'dashboard',
      'documents': 'dashboard',
      'reports': 'dashboard',
      'settings': 'dashboard',
      'growth': 'dashboard',
      'medicines': 'dashboard'
    };
    const prev = prevPageMap[page] || 'dashboard';
    window.location.href = pagePath(prev);
  }

  if (target.closest('[data-collapse-sidebar]')) document.querySelector('.app-shell')?.classList.toggle('sidebar-collapsed');
  if (target.closest('[data-open-sidebar]')) { document.querySelector('.app-shell')?.classList.add('sidebar-open'); const mb = document.querySelector('.mobile-backdrop'); if (mb) mb.hidden = false; }
  if (target.closest('[data-close-sidebar]')) { document.querySelector('.app-shell')?.classList.remove('sidebar-open'); const mb = document.querySelector('.mobile-backdrop'); if (mb) mb.hidden = true; }

  // Notifications dropdown toggle
  const notifBtn = target.closest('[data-notifications]');
  if (notifBtn) {
    event.preventDefault();
    event.stopPropagation();
    const dropdown = document.querySelector('[data-notif-dropdown]');
    if (dropdown) {
      const willShow = dropdown.hidden;
      document.querySelectorAll('[data-profile-dropdown]').forEach(d => d.hidden = true);
      dropdown.hidden = !willShow;
      notifBtn.setAttribute('aria-expanded', String(willShow));
    }
    return;
  }

  // Dismiss single alert
  const dismissAlertBtn = target.closest('[data-dismiss-alert-id]');
  if (dismissAlertBtn) {
    event.preventDefault();
    event.stopPropagation();
    const alertId = dismissAlertBtn.getAttribute('data-dismiss-alert-id');
    if (alertId) {
      dismissAlert(alertId);
      const itemEl = target.closest('[data-notif-item-id]');
      if (itemEl) {
        itemEl.style.opacity = '0.5';
        dismissAlertBtn.replaceWith(Object.assign(document.createElement('span'), {
          textContent: 'Dismissed',
          style: 'font-size: 12px; color:var(--color-text-muted);'
        }));
      }
      const activeUnread = getAlerts().filter(a => !a.dismissed).length;
      const dot = document.querySelector('.notif-badge-dot');
      if (dot && activeUnread === 0) dot.remove();
      const badge = document.querySelector('[data-notif-dropdown] .badge');
      if (badge) {
        if (activeUnread === 0) {
          badge.className = 'badge badge--neutral';
          badge.textContent = '0 new';
          document.querySelector('[data-clear-all-notifs]')?.remove();
        } else {
          badge.textContent = `${activeUnread} new`;
        }
      }
    }
    return;
  }

  // Mark all notifications as read
  const clearAllNotifsBtn = target.closest('[data-clear-all-notifs]');
  if (clearAllNotifsBtn) {
    event.preventDefault();
    event.stopPropagation();
    const allAlerts = getAlerts().map(a => ({ ...a, dismissed: true }));
    records.setItem('chm-alerts', JSON.stringify(allAlerts));

    document.querySelector('.notif-badge-dot')?.remove();
    clearAllNotifsBtn.remove();

    const badge = document.querySelector('[data-notif-dropdown] .badge');
    if (badge) {
      badge.className = 'badge badge--neutral';
      badge.textContent = '0 new';
    }

    document.querySelectorAll('[data-dismiss-alert-id]').forEach(btn => {
      btn.replaceWith(Object.assign(document.createElement('span'), {
        textContent: 'Dismissed',
        style: 'font-size: 12px; color:var(--color-text-muted);'
      }));
    });
    document.querySelectorAll('[data-notif-item-id]').forEach(el => el.style.opacity = '0.5');
    toast('Notifications Cleared', 'All alerts marked as read.');
    return;
  }

  // Profile menu toggle
  const profileTrigger = target.closest('[data-profile-menu]');
  if (profileTrigger) {
    event.preventDefault();
    event.stopPropagation();
    const dropdown = document.querySelector('[data-profile-dropdown]');
    if (dropdown) {
      const willShow = dropdown.hidden;
      document.querySelectorAll('[data-notif-dropdown]').forEach(d => d.hidden = true);
      dropdown.hidden = !willShow;
      profileTrigger.setAttribute('aria-expanded', String(willShow));
    }
    return;
  }

  // Close dropdowns if clicking outside
  if (!target.closest('.topbar-notif') && !target.closest('.topbar-profile')) {
    document.querySelectorAll('[data-notif-dropdown], [data-profile-dropdown]').forEach(d => {
      d.hidden = true;
    });
    document.querySelectorAll('[data-notifications], [data-profile-menu]').forEach(b => {
      b.setAttribute('aria-expanded', 'false');
    });
  }

  const signOutBtn = target.closest('[data-sign-out]');
  if (signOutBtn) {
    event.preventDefault();
    signOutNow('Signed Out', 'You have been signed out.');
    return;
  }

  if (target.closest('[data-google-login]')) {
    toast('Opening Google Authentication', 'Please complete sign-in using the Google popup window...');
    loginWithGoogle().then(async (res) => {
      if (res.success) {
        toast('Firebase Authentication Success', `Logged in as ${res.user.displayName} (${res.user.ngo})`);
        await hydrateFromServer().catch(() => {});
        await fetchSheetsConfig().catch(() => {});
        window.location.hash = '#/';
        if (renderCurrentPage) renderCurrentPage();
      } else if (res.errorCode === 'ACCESS_DENIED') {
        showAccessDenied(res, () => document.querySelector('[data-google-login]')?.click());
      } else {
        toast('Authentication Info', res.message || 'Google Sign-In popup closed.');
      }
    });
  }

  // ─── Open Event Details Popover Card ───
  const deleteBtn = target.closest('[data-delete-event-id]');
  if (deleteBtn) {
    const id = deleteBtn.getAttribute('data-delete-event-id');
    const appt = getAppointments().find(a => String(a.id) === String(id));
    const label = appt ? `${appt.type || 'Appointment'} for ${appt.childName || 'this person'} on ${formatDate(appt.date) || appt.date}` : 'this appointment';
    modal({
      title: 'Delete appointment?',
      body: `This removes <strong>${escapeHTML(label)}</strong> from the schedule. This cannot be undone.`,
      confirmText: 'Delete',
      confirmClass: 'button--danger',
      onConfirm: () => {
        deleteAppointment(id);
        toast('Appointment Deleted', 'Appointment removed permanently from schedule.');

        // 1. Remove popover modal if open
        document.querySelector('#cal-booking-modal')?.remove();

        // 2. Remove table row if deleted from data table
        deleteBtn.closest('tr.gcal-appt-row')?.remove();

        // 3. Remove all matching event chips and cards from DOM
        document.querySelectorAll(`[data-event-id="${id}"]`).forEach(el => el.remove());

        // 4. Refresh calendar grid view dynamically if present
        const calRoot = document.querySelector('[data-calendar-root]');
        if (calRoot) {
          const mode = calRoot.getAttribute('data-cal-view-mode') || 'month';
          const year = parseInt(calRoot.getAttribute('data-cal-year')) || new Date().getFullYear();
          const month = parseInt(calRoot.getAttribute('data-cal-month')) || new Date().getMonth();
          const day = parseInt(calRoot.getAttribute('data-cal-day')) || new Date().getDate();
          updateCalendarView(calRoot, mode, year, month, day);
        }
      }
    });
    return;
  }

  const editBtn = target.closest('[data-edit-event-id]');
  if (editBtn) {
    const id = editBtn.getAttribute('data-edit-event-id');
    const appt = getAppointments().find(a => String(a.id) === String(id));
    if (appt) {
      const modalContainer = document.querySelector('#modal-root') || document.querySelector('#cal-modal-container') || document.body;
      modalContainer.innerHTML = renderEditAppointmentModalMarkup(appt.id);
    }
    return;
  }

  const clinicalBtn = target.closest('[data-open-clinical-modal]');
  if (clinicalBtn) {
    const id = clinicalBtn.getAttribute('data-open-clinical-modal');
    const childId = clinicalBtn.getAttribute('data-child-id');
    const childName = clinicalBtn.getAttribute('data-child-name');
    const appt = id ? getAppointments().find(a => String(a.id) === String(id)) : null;
    const modalContainer = document.querySelector('#modal-root') || document.querySelector('#cal-modal-container') || document.body;
    if (appt) {
      modalContainer.innerHTML = renderClinicalDataModalMarkup(appt.id);
    } else if (childId) {
      modalContainer.innerHTML = renderClinicalDataModalMarkup(null, childId, childName);
    }
    return;
  }

  const toggleNotesBtn = target.closest('[data-toggle-notes-edit]');
  if (toggleNotesBtn) {
    const id = toggleNotesBtn.getAttribute('data-toggle-notes-edit');
    const viewEl = document.querySelector(`#notes-view-${id}`);
    const editEl = document.querySelector(`#notes-edit-${id}`);
    const inputEl = document.querySelector(`#notes-input-${id}`);
    const btnEl = document.querySelector(`#notes-btn-${id}`);
    if (viewEl && editEl) {
      viewEl.style.display = 'none';
      editEl.style.display = 'block';
      if (btnEl) btnEl.style.display = 'none';
      inputEl?.focus();
    }
    return;
  }

  const cancelNotesBtn = target.closest('[data-cancel-notes-edit]');
  if (cancelNotesBtn) {
    const id = cancelNotesBtn.getAttribute('data-cancel-notes-edit');
    const viewEl = document.querySelector(`#notes-view-${id}`);
    const editEl = document.querySelector(`#notes-edit-${id}`);
    const btnEl = document.querySelector(`#notes-btn-${id}`);
    if (viewEl && editEl) {
      viewEl.style.display = 'block';
      editEl.style.display = 'none';
      if (btnEl) btnEl.style.display = 'inline-flex';
    }
    return;
  }

  const saveNotesBtn = target.closest('[data-save-notes-inline]');
  if (saveNotesBtn) {
    const id = saveNotesBtn.getAttribute('data-save-notes-inline');
    const inputEl = document.querySelector(`#notes-input-${id}`);
    const viewEl = document.querySelector(`#notes-view-${id}`);
    const editEl = document.querySelector(`#notes-edit-${id}`);
    const btnEl = document.querySelector(`#notes-btn-${id}`);
    const newNotes = inputEl ? inputEl.value : '';

    const appt = getAppointments().find(a => String(a.id) === String(id));
    if (appt) {
      appt.notes = newNotes;
      updateAppointment(appt);
      if (viewEl) {
        viewEl.textContent = newNotes || 'No specific clinical instructions provided.';
        viewEl.style.display = 'block';
      }
      if (editEl) editEl.style.display = 'none';
      if (btnEl) btnEl.style.display = 'inline-flex';
      toast('Notes Saved', `Updated clinical notes for ${appt.childName}.`);
    }
    return;
  }

  const syncBtn = target.closest('[data-sync-event-id]');
  if (syncBtn) {
    const eventId = syncBtn.getAttribute('data-sync-event-id');
    const appt = getAppointments().find(a => String(a.id) === String(eventId));
    if (appt) {
      const calUrl = buildGoogleCalendarUrl(appt);
      window.open(calUrl, '_blank');
      toast('Google Calendar', `Opening ${appt.childName} event in Google Calendar...`);
    } else {
      window.open('https://calendar.google.com/', '_blank');
      toast('Google Calendar', 'Opening Google Calendar...');
    }
    return;
  }

  const eventCard = target.closest('[data-event-id]');
  if (eventCard) {
    const eventId = eventCard.getAttribute('data-event-id');
    const modalContainer = document.querySelector('#modal-root') || document.querySelector('#cal-modal-container') || document.body;
    modalContainer.innerHTML = renderEventDetailsModalMarkup(eventId);
    return;
  }

  // ─── Open Booking Popup Modal (from any button or time slot row) ───
  const slotBtn = target.closest('[data-open-booking-modal]');
  if (slotBtn) {
    const slotDate = slotBtn.getAttribute('data-slot-date') || new Date().toISOString().slice(0, 10);
    const slotTime = slotBtn.getAttribute('data-slot-time') || '10:00';
    const modalContainer = document.querySelector('#modal-root') || document.querySelector('#cal-modal-container') || document.body;
    modalContainer.innerHTML = renderBookingModalMarkup(slotDate, slotTime);
    return;
  }

  // ─── Calendar Controls (View Toggle, Today, Prev/Next, Day Click) ───
  const calRoot = target.closest('[data-calendar-root]');
  if (calRoot) {
    let viewMode = calRoot.getAttribute('data-cal-view-mode') || 'month';
    let y = parseInt(calRoot.getAttribute('data-cal-year') || new Date().getFullYear());
    let m = parseInt(calRoot.getAttribute('data-cal-month') || new Date().getMonth());
    let d = parseInt(calRoot.getAttribute('data-cal-day') || new Date().getDate());

    // View Toggle Buttons (Month / Day)
    const viewBtn = target.closest('[data-cal-view]');
    if (viewBtn) {
      const newMode = viewBtn.getAttribute('data-cal-view');
      updateCalendarView(calRoot, newMode, y, m, d);
      return;
    }

    // Today Button
    if (target.closest('[data-calendar-today]')) {
      const now = new Date();
      updateCalendarView(calRoot, viewMode, now.getFullYear(), now.getMonth(), now.getDate());
      return;
    }

    // Prev Button
    if (target.closest('[data-calendar-prev]')) {
      if (viewMode === 'month') {
        m--;
        if (m < 0) { m = 11; y--; }
      } else {
        const curDate = new Date(y, m, d - 1);
        y = curDate.getFullYear();
        m = curDate.getMonth();
        d = curDate.getDate();
      }
      updateCalendarView(calRoot, viewMode, y, m, d);
      return;
    }

    // Next Button
    if (target.closest('[data-calendar-next]')) {
      if (viewMode === 'month') {
        m++;
        if (m > 11) { m = 0; y++; }
      } else {
        const curDate = new Date(y, m, d + 1);
        y = curDate.getFullYear();
        m = curDate.getMonth();
        d = curDate.getDate();
      }
      updateCalendarView(calRoot, viewMode, y, m, d);
      return;
    }

    // Day Click in Month View -> MUST SWITCH TO DAY VIEW FOR THAT DATE!
    const dayCell = target.closest('[data-calendar-day]');
    if (dayCell) {
      const dayNum = parseInt(dayCell.getAttribute('data-calendar-day'));
      if (!isNaN(dayNum)) {
        updateCalendarView(calRoot, 'day', y, m, dayNum);
      }
      return;
    }
  }



  // Modal Close Button or Overlay Backdrop Click
  const isExplicitClose = target.closest('[data-close-cal-modal]');
  const isDirectBackdrop = event.target && event.target.classList && (event.target.classList.contains('modal-backdrop') || event.target.classList.contains('gcal-popup-backdrop') || event.target.dataset.closeCalModalBg !== undefined);

  if (isExplicitClose || isDirectBackdrop) {
    const modalRoot = document.querySelector('#modal-root');
    if (modalRoot) modalRoot.replaceChildren();
    const calModal = document.querySelector('#cal-booking-modal');
    if (calModal) calModal.remove();
    return;
  }

  // "More options" toggle in calendar booking modal
  if (target.closest('[data-toggle-cal-more]')) {
    const notesRow = document.querySelector('.gcal-popup-row textarea[name="notes"]');
    if (notesRow) {
      const section = notesRow.closest('.gcal-popup-row');
      if (section) {
        const isHidden = section.style.display === 'none';
        section.style.display = isHidden ? '' : 'none';
        target.textContent = isHidden ? 'Fewer options' : 'More options';
      }
    }
    return;
  }

  const childSheetBtn = target.closest('[data-open-child-sheet]');
  if (childSheetBtn) {
    event.preventDefault();
    event.stopPropagation();
    const childId = childSheetBtn.dataset.openChildSheet;
    const childName = childSheetBtn.dataset.childName;
    openChildGoogleSheet(childId, childName);
    return;
  }

  const syncSheetsBtn = target.closest('[data-sync-from-sheets]');
  if (syncSheetsBtn) {
    event.preventDefault();
    syncSheetsBtn.disabled = true;
    const origHTML = syncSheetsBtn.innerHTML;
    syncSheetsBtn.innerHTML = `${icon('rotate')} Syncing...`;
    pullChildrenFromGoogleSheets().then(res => {
      syncSheetsBtn.disabled = false;
      syncSheetsBtn.innerHTML = origHTML;
      if (res && res.success) {
        if (renderCurrentPage) {
          renderCurrentPage();
        } else {
          updateChildTable(res.children || getChildren(), itemsPerPage);
        }
      }
    }).catch(() => {
      syncSheetsBtn.disabled = false;
      syncSheetsBtn.innerHTML = origHTML;
    });
    return;
  }

  const disconnectSheetsBtn = target.closest('[data-disconnect-google-sheets]');
  if (disconnectSheetsBtn) {
    event.preventDefault();
    const ngoSlug = disconnectSheetsBtn.getAttribute('data-ngo') || 'ayusha-nilayam';
    modal({
      title: 'Disconnect Google Sheets?',
      body: `
        <div style="text-align:center; padding:12px 8px;">
          <h4 style="margin:0 0 8px 0; font-size:15px; font-weight:700; color:var(--color-text);">Disconnect Workspace Sync</h4>
          <p style="font-size:13px; color:var(--color-text-muted); line-height:1.5; margin:0;">
            Are you sure you want to disconnect Google Sheets sync for <b>${escapeHTML(ngoSlug)}</b>? Live updates to spreadsheets will be paused until you reconnect.
          </p>
        </div>
      `,
      confirmText: 'Disconnect Workspace',
      onConfirm: async () => {
        try {
          disconnectSheetsBtn.disabled = true;
          disconnectSheetsBtn.textContent = 'Disconnecting...';
          const res = await apiFetch(`/api/google/disconnect?ngo=${encodeURIComponent(ngoSlug)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ngo: ngoSlug })
          });

          // Clear cached sheets URLs from localStorage
          localStorage.removeItem(`google_sheet_url_${ngoSlug}`);
          localStorage.removeItem('google_sheet_url');
          localStorage.removeItem(`google_clinical_sheet_url_${ngoSlug}`);
          localStorage.removeItem('google_clinical_sheet_url');
          localStorage.removeItem('chm_child_sheet_gids');

          toast('Google Sheets Disconnected', 'Google Workspace sync has been reset.');

          setTimeout(() => {
            if (typeof renderCurrentPage === 'function') {
              renderCurrentPage();
            } else {
              window.location.reload();
            }
          }, 350);
        } catch (err) {
          console.error('[Disconnect] Error:', err);
          toast('Disconnect Notice', 'Workspace connection reset.');
          setTimeout(() => {
            if (typeof renderCurrentPage === 'function') {
              renderCurrentPage();
            } else {
              window.location.reload();
            }
          }, 350);
        } finally {
          disconnectSheetsBtn.disabled = false;
        }
      }
    });
    return;
  }



  if (target.matches('[data-global-search]')) openGlobalSearch();
  if (target.matches('[data-filter-toggle]')) { const row = document.querySelector('[data-filter-row]'); row.hidden = !row.hidden; }
  if (target.matches('[data-sort]')) { const field = target.dataset.sort; activeSort = { field, direction: activeSort && activeSort.field === field && activeSort.direction === 'asc' ? 'desc' : 'asc' }; applyTableFilters(); }
  if (target.matches('[data-clear-filters]')) { document.querySelectorAll('[data-filter-status], [data-filter-blood]').forEach((input) => { input.value = ''; }); applyTableFilters(); }
  if (target.matches('[data-column-visibility-toggle]')) {
    const columns = [
      { id: 'age', label: 'Age' },
      { id: 'gender', label: 'Gender' },
      { id: 'blood', label: 'Blood group' },
      { id: 'status', label: 'Status' }
    ];
    const states = JSON.parse(localStorage.getItem('chm-col-visibility') || '{"age":true,"gender":true,"blood":true,"status":true}');
    const formHTML = columns.map(col => `
        <label class="checkbox" style="margin-bottom: 12px; display: flex; align-items: center; gap: 8px;">
          <input type="checkbox" data-col-id="${col.id}" ${states[col.id] ? 'checked' : ''}>
          <span>${col.label}</span>
        </label>
      `).join('');
    modal({
      title: 'Configure columns',
      body: `<div style="display:flex; flex-direction:column; gap:4px; padding: 10px 0;">
          <p style="margin-bottom:12px; font-size:12px; color:var(--color-text-muted);">Toggle columns or reorder them by dragging column headers in the table.</p>
          ${formHTML}
          <div style="margin-top:12px; padding-top:12px; border-top:1px solid var(--color-border); display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size: 12px; color:var(--color-text-muted);">Want default view?</span>
            <button class="button button--ghost button--sm" type="button" id="btn-reset-columns-layout" style="font-size:12px; color:var(--color-primary);">Reset layout</button>
          </div>
        </div>`,
      confirmText: 'Apply changes',
      onConfirm: () => {
        const newStates = {};
        columns.forEach(col => {
          const checked = document.querySelector(`input[data-col-id="${col.id}"]`)?.checked;
          newStates[col.id] = checked;
        });
        localStorage.setItem('chm-col-visibility', JSON.stringify(newStates));
        applyColumnVisibility();
        toast('View updated', 'Your custom columns have been applied.');
      }
    });

    // Handle reset layout button inside modal
    setTimeout(() => {
      document.querySelector('#btn-reset-columns-layout')?.addEventListener('click', () => {
        localStorage.removeItem('chm-col-order');
        localStorage.removeItem('chm-col-visibility');
        closeModal();
        renderCurrentPage();
        toast('Layout reset', 'Default column order and visibility restored.');
      });
    }, 50);
  }

  if (target.matches('[data-delete]')) {
    // The server refuses deletions from Staff accounts, so say so up front.
    if (!isAdmin()) {
      toast('Admins only', 'Only an Admin can remove a record. Please ask your administrator.');
      return;
    }
    const id = target.dataset.delete;
    const child = getChildren().find((item) => item.id === id);
    const childName = child?.name || term('personLower');
    modal({
      title: `Remove ${childName}?`,
      body: term('removeBody'),
      confirmText: term('removeConfirm'),
      confirmClass: 'button--danger',
      onConfirm: async () => {
        deleteChild(id);
        applyTableFilters();
        toast(term('removedToast'), `The record for ${childName} has been removed.`);
        await autoSyncDeleteChildFromGoogleSheets(id, childName);
        await syncWithServer();
        if (typeof renderCurrentPage === 'function') {
          renderCurrentPage();
        } else {
          updateChildTable(getChildren(), itemsPerPage);
        }
      }
    });
  }

  if (target.matches('[data-edit]')) {
    const id = target.dataset.edit;
    window.location.href = `${pagePath('register-child')}?method=manual&edit=${id}`;
  }

  if (target.matches('#btn-prev')) {
    if (currentPage > 1) {
      currentPage--;
      applyTableFilters();
    }
  }
  if (target.matches('#btn-next')) {
    const children = filteredChildren();
    const totalPages = Math.ceil(children.length / itemsPerPage) || 1;
    if (currentPage < totalPages) {
      currentPage++;
      applyTableFilters();
    }
  }

  const childCard = target.closest('[data-child-id]');
  if (childCard && !target.matches('button, a')) {
    const childId = childCard.dataset.childId;
    window.location.href = `${pagePath('child-profile')}?id=${childId}`;
  }

  const uploadProfileBtn = target.closest('[data-upload-profile-doc]');
  if (uploadProfileBtn) {
    const childId = uploadProfileBtn.dataset.uploadProfileDoc;
    const childName = uploadProfileBtn.dataset.childName || 'Child';

    modal({
      title: `Upload Document for ${childName}`,
      body: `
        <form id="profile-doc-upload-form" class="upload-form">
          <label class="field">
            <span class="field__label">Document Title *</span>
            <input class="input" type="text" name="title" placeholder="${term('uploadTitlePlaceholder')}" required />
          </label>
          <label class="field">
            <span class="field__label">Category / Document Type *</span>
            <select class="select" name="docType">
              ${isFamilySpace() ? familyCategoryOptions() : `<option value="Bi-Annual CBC">Bi-Annual CBC (Complete Blood Count)</option>
              <option value="Medical Report">Medical Report / Lab Test</option>
              <option value="Aadhaar Card">Aadhaar Card / Govt ID</option>
              <option value="Birth Certificate">Birth Certificate</option>
              <option value="Vaccination Record">Immunization / Vaccination Record</option>
              <option value="Prescription">Doctor Prescription</option>
              <option value="School Certificate">School / Admission Certificate</option>`}
            </select>
          </label>
          ${filePickerHTML({ label: 'File' })}
          ${readingChoiceHTML(isFamilySpace() ? 'Lab Report' : 'Bi-Annual CBC')}
        </form>
      `,
      confirmText: 'Upload Document',
      onConfirm: () => {
        const form = document.querySelector('#profile-doc-upload-form');
        if (!form || !form.reportValidity()) return false;
        const title = form.querySelector('[name="title"]')?.value.trim();
        const docType = form.querySelector('[name="docType"]')?.value;
        const file = chosenFile(form);
        if (!title || !file) return false;
        const save = () => saveProfileUpload(file, { title, childName, childId, docType });
        if (wantsReading(form)) return uploadWithReading(form, file, { childId, childName, title }, save);
        save();
      }
    });
  }

  // Individual document sync to Google Drive
  if (target.closest('[data-sync-doc-id]')) {
    const btn = target.closest('[data-sync-doc-id]');
    const docId = btn.dataset.syncDocId;
    const docs = getUploadedDocs();
    const doc = docs.find(d => d.id === docId);
    if (doc) {
      btn.disabled = true;
      btn.innerHTML = `${icon('refresh')} Syncing...`;
      toast('Syncing document...', `Uploading ${doc.name} to Google Drive...`, 'info');
      syncSingleDocToDrive(doc)
        .then(() => {
          toast('Google Drive Synced', `${doc.name} backed up in Google Drive.`, 'success');
          window.setTimeout(refreshPage, 250);
        })
        .catch(err => {
          btn.disabled = false;
          btn.innerHTML = `${icon('refresh')} Sync to Drive`;
          toast('Sync failed', err.message || 'Could not upload to Google Drive.');
        });
    }
    return;
  }
  // Bulk auto-sync all documents to Google Drive
  if (target.closest('[data-auto-sync-drive]')) {
    const btn = target.closest('[data-auto-sync-drive]');
    btn.disabled = true;
    btn.innerHTML = `${icon('refresh')} Syncing...`;
    autoSyncPendingDocuments(true)
      .then(res => {
        window.setTimeout(refreshPage, 250);
      })
      .catch(err => {
        btn.disabled = false;
        btn.innerHTML = `${icon('refresh')} Sync to Drive`;
        toast('Sync failed', err.message);
      });
    return;
  }

  const docCardClick = target.closest('[data-document-idx]');
  if (docCardClick && !target.matches('button, a') && !target.closest('button, a')) {
    const docId = docCardClick.dataset.docId;
    const idx = docCardClick.dataset.documentIdx;
    const docs = getUploadedDocs();
    const doc = (docId && docs.find(d => d.id === docId)) || docs[idx];
    if (doc) {
      modal({
        title: `${doc.name} - ${doc.child || doc.student || '—'}`,
        body: doc.image
          ? `<div style="text-align:center; max-height: 70vh; overflow: auto;"><img src="${doc.image}" style="max-width:100%; max-height: 55vh; object-fit:contain; border-radius:6px; box-shadow: 0 4px 12px rgba(0,0,0,0.1);" /></div>`
          : `<div class="empty-state" style="padding: 24px;"><span class="empty-state__icon">${icon('file')}</span><p>No preview image available for this document.</p></div>`,
        confirmText: 'Close',
        onConfirm: () => { }
      });
    }
  }

  if (target.matches('[data-report-print], [data-profile-print]')) window.print();



  if (target.closest('[data-add-measurement]')) {
    const firstSelect = document.querySelector('.growth-form-instance select[name="childId"]');
    const childOptionsHTML = firstSelect ? firstSelect.innerHTML : '<option value="">Select child</option>';
    const container = document.querySelector('#growth-forms-container');
    if (container) {
      const formCount = container.querySelectorAll('.growth-form-instance').length;
      const newForm = document.createElement('form');
      newForm.className = 'card growth-form-instance page-enter';
      newForm.style.marginTop = '24px';
      newForm.innerHTML = `
          <section class="form-section">
            <div class="form-section__heading" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
              <div>
                <h2 class="card__title">New measurement #${formCount + 1}</h2>
                <p>Record height and weight for another child.</p>
              </div>
              <button class="icon-button remove-form-btn tooltip" data-tooltip="Remove" type="button" aria-label="Remove form" style="border: none; background: transparent; cursor: pointer; color: var(--color-danger); display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;">
                ${icon('trash')}
              </button>
            </div>
            <div class="form-grid--two">
              <label class="field"><span class="field__label">Child *</span><select class="select" name="childId" required>${childOptionsHTML}</select></label>
              <label class="field"><span class="field__label">Date *</span><input class="input" name="date" type="date" value="${new Date().toISOString().slice(0, 10)}" required></label>
              <label class="field"><span class="field__label">Height (cm) *</span><input class="input" name="height" type="number" placeholder="e.g. 140" required></label>
              <label class="field"><span class="field__label">Weight (kg) *</span><input class="input" name="weight" type="number" placeholder="e.g. 35" required></label>
            </div>
            <div style="display:flex; justify-content:flex-end; margin-top:20px;">
              <button class="button button--primary" type="submit">${icon('check')} Save measurement</button>
            </div>
          </section>
        `;
      container.appendChild(newForm);
      newForm.scrollIntoView({ behavior: 'smooth' });
      const select = newForm.querySelector('select[name="childId"]');
      if (select) select.focus();
      toast('Form added', 'Another measurement form has been added at the bottom.');
    }
  }

  if (target.closest('.remove-form-btn')) {
    const btn = target.closest('.remove-form-btn');
    const form = btn.closest('.growth-form-instance');
    if (form) {
      form.remove();
      toast('Form removed', 'Measurement form was removed.');
    }
  }

  if (target.matches('.accordion__trigger')) target.closest('.accordion__item').classList.toggle('is-open');
  if (target.closest('.tab')) {
    const tabBtn = target.closest('.tab');
    const tabsGroup = tabBtn.closest('.tabs');
    if (tabsGroup) {
      const allTabs = Array.from(tabsGroup.querySelectorAll('.tab'));
      const index = allTabs.indexOf(tabBtn);
      allTabs.forEach((t) => {
        t.classList.toggle('tab--active', t === tabBtn);
        t.setAttribute('aria-selected', String(t === tabBtn));
      });

      const profileContainer = document.querySelector('.profile-tab-content-container');
      if (profileContainer) {
        const panels = Array.from(profileContainer.querySelectorAll('[data-tab-panel]'));
        const panelNames = ['overview', 'clinical', 'growth', 'vaccines', 'documents'];
        const selectedPanelName = tabBtn.dataset.profileTab || panelNames[index] || 'overview';
        sessionStorage.setItem('chm_active_profile_tab', selectedPanelName);
        panels.forEach((p) => {
          p.style.display = (p.dataset.tabPanel === selectedPanelName) ? 'block' : 'none';
        });
      }
    }
  }

  // Switch profile tab from button
  if (target.closest('[data-switch-profile-tab]')) {
    const tabName = target.closest('[data-switch-profile-tab]').dataset.switchProfileTab;
    sessionStorage.setItem('chm_active_profile_tab', tabName);
    const targetTabBtn = document.querySelector(`.tabs [data-profile-tab="${tabName}"]`);
    if (targetTabBtn) {
      targetTabBtn.click();
    }
  }

  // Load clinical checkup or blood test item from history table into the profile clinical form
  const loadClinicalBtn = target.closest('[data-load-clinical-item]');
  if (loadClinicalBtn) {
    try {
      const item = JSON.parse(loadClinicalBtn.getAttribute('data-load-clinical-item'));
      const form = document.querySelector('#profile-clinical-data-form');
      if (form && item) {
        if (item.entryType === 'checkup') {
          const setVal = (id, val) => { const el = form.querySelector(`#prof-${id}`); if (el) el.value = val || ''; };
          setVal('checkup-date', item.date);
          setVal('checkup-temp', item.temperature || item.temp);
          setVal('checkup-bp', item.bp || item.bloodPressure);
          setVal('checkup-weight', item.weight);
          setVal('checkup-pulse', item.pulse || item.pulseRate);
          setVal('checkup-spo2', item.spo2);
          setVal('checkup-eye', item.eyeCheckup || item.eyeRemarks);
          setVal('checkup-complaint', item.complaint || item.symptoms);
          setVal('checkup-prescription', item.prescription || item.medication);
          setVal('checkup-clinic', item.clinicName);
          setVal('checkup-doctor', item.doctorName);
          const idInput = form.querySelector('#prof-growth-id');
          if (idInput) idInput.value = item.id || '';
          toast('Checkup Loaded', `Loaded checkup measurements from ${item.date || 'record'} into editor.`);
        } else if (item.entryType === 'blood') {
          const setVal = (id, val) => { const el = form.querySelector(`#prof-${id}`); if (el) el.value = val || ''; };
          setVal('blood-date', item.date);
          setVal('blood-hb', item.hemoglobin || item.hb);
          setVal('blood-wbc', item.wbc);
          setVal('blood-platelets', item.platelets);
          setVal('blood-rbc', item.rbc);
          setVal('blood-pcv', item.pcv);
          setVal('blood-neutrophil', item.neutrophil);
          setVal('blood-lymphocytes', item.lymphocytes);
          setVal('blood-eosinophils', item.eosinophils);
          setVal('blood-monocytes', item.monocytes);
          setVal('blood-basophils', item.basophils);
          setVal('blood-platelets-adequacy', item.plateletsAdequacy);
          setVal('blood-rbc-morph', item.rbcMorphology);
          setVal('blood-wbc-morph', item.wbcMorphology);
          setLabRows(form, Array.isArray(item.labResults) ? item.labResults : []);
          const idInput = form.querySelector('#prof-blood-id');
          if (idInput) idInput.value = item.id || '';
          toast('Blood Report Loaded', `Loaded blood test report from ${item.date || 'record'} into editor.`);
        }

        // Toggle edit mode banner
        const banner = form.querySelector('#prof-edit-banner');
        const bannerText = form.querySelector('#prof-edit-banner-text');
        if (banner) banner.style.display = 'flex';
        if (bannerText) {
          bannerText.textContent = item.entryType === 'checkup'
            ? `Editing Routine Checkup from ${item.date || 'selected date'}`
            : `Editing Blood Test Report from ${item.date || 'selected date'}`;
        }

        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (err) {
      console.error('Failed to load clinical item:', err);
    }
    return;
  }

  // Cancel edit mode in profile clinical form -> return to clean new entry
  const cancelEditBtn = target.closest('#prof-cancel-edit-btn');
  if (cancelEditBtn) {
    const form = document.querySelector('#profile-clinical-data-form');
    if (form) {
      form.reset();
      setLabRows(form, []);
      const idGrowth = form.querySelector('#prof-growth-id');
      if (idGrowth) idGrowth.value = '';
      const idBlood = form.querySelector('#prof-blood-id');
      if (idBlood) idBlood.value = '';
      const todayDate = new Date().toISOString().slice(0, 10);
      const dateCheckup = form.querySelector('#prof-checkup-date');
      if (dateCheckup) dateCheckup.value = todayDate;
      const dateBlood = form.querySelector('#prof-blood-date');
      if (dateBlood) dateBlood.value = todayDate;
      const banner = form.querySelector('#prof-edit-banner');
      if (banner) banner.style.display = 'none';
      toast('New Entry Mode', 'Form reset to record a new checkup.');
    }
    return;
  }

  // Delete clinical checkup or blood test entry
  const deleteClinicalBtn = target.closest('[data-delete-clinical-item]');
  if (deleteClinicalBtn) {
    const id = deleteClinicalBtn.getAttribute('data-delete-clinical-item');
    const type = deleteClinicalBtn.getAttribute('data-clinical-type') || 'checkup';
    modal({
      title: 'Delete Clinical Record?',
      body: '<p>Are you sure you want to permanently delete this clinical record? This change will automatically sync to Google Sheets.</p>',
      confirmText: 'Delete Record',
      confirmClass: 'button--danger',
      onConfirm: async () => {
        if (type === 'checkup') {
          deleteGrowthRecord(id);
        } else {
          deleteHealthRecord(id);
        }
        await syncWithServer();
        toast('Record Deleted', 'Clinical record deleted and syncing to Google Sheet.');
        sessionStorage.setItem('chm_active_profile_tab', 'clinical');
        if (renderCurrentPage) await renderCurrentPage();
      }
    });
    return;
  }

  // Edit growth item from history table
  const editGrowthBtn = target.closest('[data-edit-growth-item]');
  if (editGrowthBtn) {
    try {
      const g = JSON.parse(editGrowthBtn.dataset.editGrowthItem);
      const form = document.querySelector('#child-growth-form');
      document.querySelector('#child-growth-editor-card')?.removeAttribute('hidden');
      if (form && g) {
        if (form.querySelector('#growth-input-id')) form.querySelector('#growth-input-id').value = g.id || '';
        if (form.querySelector('#growth-input-date')) form.querySelector('#growth-input-date').value = g.date || '';
        if (form.querySelector('#growth-input-status')) form.querySelector('#growth-input-status').value = g.healthStatus || 'Healthy';
        if (form.querySelector('#growth-input-height')) form.querySelector('#growth-input-height').value = g.height || '';
        if (form.querySelector('#growth-input-weight')) form.querySelector('#growth-input-weight').value = g.weight || '';
        if (form.querySelector('#growth-input-conditions')) form.querySelector('#growth-input-conditions').value = g.medicalConditions || '';
        if (form.querySelector('#growth-input-allergies')) form.querySelector('#growth-input-allergies').value = g.allergies || '';
        if (form.querySelector('#growth-input-meds')) form.querySelector('#growth-input-meds').value = g.medications || '';
        if (form.querySelector('#growth-input-dental')) form.querySelector('#growth-input-dental').value = g.dentalRemarks || '';
        if (form.querySelector('#growth-input-hygiene')) form.querySelector('#growth-input-hygiene').value = g.hygieneIndex || 'Not Assessed';

        // Calculate and update BMI display
        const h = parseFloat(g.height);
        const w = parseFloat(g.weight);
        const bmi = h && w ? (w / ((h / 100) ** 2)).toFixed(1) : (g.bmi || '—');
        const bmiDisp = document.querySelector('#growth-display-bmi');
        if (bmiDisp) bmiDisp.textContent = bmi;
        const bmiBadge = document.querySelector('#growth-display-bmi-badge');
        if (bmiBadge) {
          bmiBadge.innerHTML = bmi && bmi !== '—'
            ? (bmi < 16 ? '<span class="badge badge--danger">Underweight</span>' : bmi > 25 ? '<span class="badge badge--warning">Overweight</span>' : '<span class="badge badge--success">Normal</span>')
            : '';
        }

        const title = document.querySelector('#growth-form-title');
        if (title) title.textContent = `Edit measurement · ${formatDate(g.date)}`;
        const caption = document.querySelector('#growth-form-caption');
        if (caption) caption.textContent = 'Change the values and save. The Google Sheet updates too.';
        const badge = document.querySelector('#growth-status-badge');
        if (badge) badge.textContent = `Editing: ${formatDate(g.date)}`;
        const cancelBtn = document.querySelector('#growth-cancel-edit-btn');
        if (cancelBtn) cancelBtn.style.display = 'inline-flex';

        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } catch (e) {
      console.error('Failed to parse growth record item', e);
    }
  }

  // Reset/New growth entry
  if (target.closest('[data-new-growth-entry], [data-cancel-growth-edit]')) {
    const form = document.querySelector('#child-growth-form');
    const editor = document.querySelector('#child-growth-editor-card');
    if (editor) editor.hidden = !!target.closest('[data-cancel-growth-edit]');
    if (form) {
      form.reset();
      const idInput = form.querySelector('#growth-input-id');
      if (idInput) idInput.value = '';
      const dateInput = form.querySelector('#growth-input-date');
      if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
      const title = document.querySelector('#growth-form-title');
      if (title) title.textContent = 'New measurement';
      const caption = document.querySelector('#growth-form-caption');
      if (caption) caption.textContent = 'Height and weight from today’s check. BMI is worked out for you.';
      const badge = document.querySelector('#growth-status-badge');
      if (badge) badge.textContent = 'New Entry';
      const cancelBtn = document.querySelector('#growth-cancel-edit-btn');
      if (cancelBtn) cancelBtn.style.display = 'inline-flex';
      const bmiDisp = document.querySelector('#growth-display-bmi');
      if (bmiDisp) bmiDisp.textContent = '—';
      const bmiBadge = document.querySelector('#growth-display-bmi-badge');
      if (bmiBadge) bmiBadge.innerHTML = '';
      if (editor && !editor.hidden) editor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // Delete growth record
  const delGrowthBtn = target.closest('[data-delete-growth-id]');
  if (delGrowthBtn) {
    const id = delGrowthBtn.dataset.deleteGrowthId;
    const growthChildId = delGrowthBtn.dataset.childId;
    modal({
      title: 'Delete Growth Record?',
      body: 'Are you sure you want to remove this historical measurement? This updates the database and Google Sheets.',
      confirmText: 'Delete Record',
      confirmClass: 'button--danger',
      onConfirm: async () => {
        deleteGrowthRecord(id, growthChildId);
        try {
          await syncWithServer();
        } catch (e) {
          console.warn('Sync failed:', e);
        }
        sessionStorage.setItem('chm_active_profile_tab', 'growth');
        toast('Measurement removed', 'Growth entry has been deleted.');
        if (typeof renderCurrentPage === 'function') {
          await renderCurrentPage();
        }
      }
    });
  }
  if (target.closest('.settings-nav button')) {
    target.closest('.settings-nav').querySelectorAll('button').forEach((button) => button.classList.toggle('active', button === target));
    toast(`${target.textContent.trim()} settings`, 'This section is ready for configuration.');
  }

  // Dismiss health alert
  if (target.closest('[data-dismiss-alert]')) {
    const alertId = target.closest('[data-dismiss-alert]').dataset.dismissAlert;
    dismissAlert(alertId);
    toast('Alert dismissed', 'The notification has been archived.');
    window.setTimeout(refreshPage, 250);
  }

  if (target.closest('[data-open-batch-upload]')) {
    openFamilyBatchUpload();
    return;
  }

  // Open Direct Document Upload Modal
  if (target.closest('[data-open-upload-modal]')) {
    const children = getChildren();
    // A family's per-person "Upload" buttons name the person to preselect.
    const selectedFilter = (target.closest('[data-open-upload-modal]').dataset.personName || document.querySelector('[data-child-document-filter]')?.value || '').toLowerCase();
    const childOptions = children.map(c => `<option value="${escapeHTML(c.name)}" ${c.name.toLowerCase() === selectedFilter ? 'selected' : ''}>${escapeHTML(c.name)}${isFamilySpace() ? '' : ` (${c.id})`}</option>`).join('');

    modal({
      title: term('uploadForPerson'),
      body: `
          <form id="direct-doc-form" class="upload-form">
            <label class="field">
              <span class="field__label">${isFamilySpace() ? 'Family member' : 'Select Child'} *</span>
              <select class="select" name="childName" required>
                <option value="">${term('choosePerson')}</option>
                ${childOptions}
              </select>
            </label>
            <label class="field">
              <span class="field__label">Document Title / Name *</span>
              <input class="input" name="docName" placeholder="${term('uploadDocPlaceholder')}" required>
            </label>
            <label class="field">
              <span class="field__label">Category *</span>
              <select class="select" name="docType" required>
                ${isFamilySpace() ? familyCategoryOptions() : `<option value="Bi-Annual CBC">Bi-Annual CBC (Complete Blood Count)</option>
                <option value="Aadhaar Card">Aadhaar Card</option>
                <option value="Medical Report">Medical Report / Lab Test</option>
                <option value="Birth Certificate">Birth Certificate</option>
                <option value="Vaccination Record">Vaccination Record</option>
                <option value="Prescription">Prescription</option>
                <option value="School Record">School / NGO Document</option>`}
              </select>
            </label>
            ${filePickerHTML({ label: 'File', id: 'modal-upload-input' })}
            ${readingChoiceHTML(isFamilySpace() ? 'Lab Report' : 'Bi-Annual CBC')}
          </form>
        `,
      confirmText: 'Upload Document',
      onConfirm: () => {
        const form = document.querySelector('#direct-doc-form');
        if (!form || !form.reportValidity()) return false;
        const formData = new FormData(form);
        const childName = formData.get('childName');
        const docName = formData.get('docName');
        const docType = formData.get('docType');
        const file = chosenFile(form);
        if (!file) return false;
        const childId = getChildren().find(c => c.name === childName)?.id || null;
        const save = () => saveProfileUpload(file, { title: docName, childName, childId, docType });
        if (wantsReading(form) && childId) return uploadWithReading(form, file, { childId, childName, title: docName }, save);
        save();
      }
    });
  }

  // Delete uploaded document
  const deleteDocBtn = target.closest('[data-delete-doc-id], [data-delete-doc-idx]');
  if (deleteDocBtn) {
    const docId = deleteDocBtn.dataset.deleteDocId;
    const docIdx = parseInt(deleteDocBtn.dataset.deleteDocIdx, 10);
    const docs = getUploadedDocs();
    const targetDoc = (docId && docs.find(d => d.id === docId)) || (typeof docIdx === 'number' && !isNaN(docIdx) ? docs[docIdx] : null);
    const docName = targetDoc?.name || 'Document';
    const childName = targetDoc?.child || targetDoc?.childName || '';

    modal({
      title: 'Delete Document?',
      body: `Are you sure you want to remove <strong>${escapeHTML(docName)}</strong>${childName ? ` for ${escapeHTML(childName)}` : ''} from records?`,
      confirmText: 'Delete',
      confirmClass: 'button--danger',
      onConfirm: async () => {
        const identifier = (targetDoc && targetDoc.id) ? targetDoc.id : (docId || docIdx);
        deleteUploadedDoc(identifier);
        toast('Document removed', `${docName} deleted from records.`);

        // Visually remove the card from the UI immediately
        const card = deleteDocBtn.closest('article.document-card');
        if (card) {
          card.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
          card.style.opacity = '0';
          card.style.transform = 'scale(0.95)';
          setTimeout(() => {
            card.remove();
            const grid = document.querySelector('#document-grid');
            const remaining = grid ? grid.querySelectorAll('article.document-card') : [];
            if (grid && remaining.length === 0) {
              const cardBody = grid.closest('.card__body') || grid.parentElement;
              if (cardBody) {
                cardBody.innerHTML = `
                  <div class="empty-state" style="padding:48px 24px">
                    <span class="empty-state__icon">${icon('file')}</span>
                    <h3>No health documents uploaded yet</h3>
                    <p>Click "Upload document" to attach medical reports, certificates or ID documents.</p>
                  </div>`;
              }
            }
          }, 220);
        }

        // Sync deletion immediately to cloud database so it stays deleted
        try {
          await syncWithServer();
        } catch (e) {
          console.warn('[Doc Delete] Server sync notice:', e);
        }
      }
    });
    return;
  }
});

// Change listeners
document.addEventListener('change', (event) => {
  if (event.target.matches('[data-child-document-filter]')) {
    const filterVal = event.target.value.toLowerCase();
    const searchVal = (document.querySelector('[data-document-search]')?.value || '').toLowerCase();
    document.querySelectorAll('#document-grid article').forEach(card => {
      const cardChild = card.dataset.childName || '';
      const cardText = card.dataset.document || '';
      const matchesChild = !filterVal || cardChild.includes(filterVal);
      const matchesSearch = !searchVal || cardText.includes(searchVal);
      card.style.display = (matchesChild && matchesSearch) ? 'block' : 'none';
    });
  }
});

// Global Keyboard Shortcuts (⌘ K / Ctrl K for Search)
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openGlobalSearch('');
  }
  if (event.key === 'Escape') {
    closeModal();
  }
});

// Inputs & Focus
document.addEventListener('focusin', (event) => {
  if (event.target && event.target.matches && event.target.matches('[data-global-search]')) {
    openGlobalSearch(event.target.value || '');
  }
});

document.addEventListener('input', (event) => {
  if (event.target.matches('[data-global-search]')) {
    openGlobalSearch(event.target.value);
  }

  if (event.target.matches('[data-document-search]')) {
    const searchVal = event.target.value.toLowerCase();
    const filterVal = (document.querySelector('[data-child-document-filter]')?.value || '').toLowerCase();
    document.querySelectorAll('#document-grid article').forEach(card => {
      const cardChild = card.dataset.childName || '';
      const cardText = card.dataset.document || '';
      const matchesChild = !filterVal || cardChild.includes(filterVal);
      const matchesSearch = !searchVal || cardText.includes(searchVal);
      card.style.display = (matchesChild && matchesSearch) ? 'block' : 'none';
    });
  }

  if (event.target.matches('#child-search, [data-filter-status], [data-filter-blood]')) {
    currentPage = 1;
    applyTableFilters();
  }
  if (event.target.id === 'growth-input-height' || event.target.id === 'growth-input-weight') {
    const hInput = document.querySelector('#growth-input-height');
    const wInput = document.querySelector('#growth-input-weight');
    const bmiDisp = document.querySelector('#growth-display-bmi');
    const bmiBadge = document.querySelector('#growth-display-bmi-badge');
    if (hInput && wInput && bmiDisp) {
      const h = parseFloat(hInput.value);
      const w = parseFloat(wInput.value);
      if (h > 0 && w > 0) {
        const bmi = +(w / ((h / 100) ** 2)).toFixed(1);
        bmiDisp.textContent = bmi;
        if (bmiBadge) {
          bmiBadge.innerHTML = bmi < 16 ? '<span class="badge badge--danger">Underweight</span>' : bmi > 25 ? '<span class="badge badge--warning">Overweight</span>' : '<span class="badge badge--success">Normal</span>';
        }
      } else {
        bmiDisp.textContent = '—';
        if (bmiBadge) bmiBadge.innerHTML = '';
      }
    }
  }
});

// Changes
document.addEventListener('change', (event) => {
  if (event.target.matches('[data-filter-status], [data-filter-blood]')) {
    currentPage = 1;
    applyTableFilters();
  }
  if (event.target.matches('#select-all')) document.querySelectorAll('[data-select-row]').forEach((input) => { input.checked = event.target.checked; });
});

/** The file's contents as a data: URL. */
function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Save a document uploaded from a person's profile, then reload: to the
 * person's blood test form when values were read from the report.
 */
function saveProfileUpload(file, { title, childName, childId, docType }) {
  if (isFamilySpace()) {
    saveFamilyReport(file, { title, childName, childId, docType });
    return;
  }
  toast('Saving document...', 'Saving and syncing to Google Drive...', 'info');
  const reader = new FileReader();
  reader.onload = async function(e) {
    let newDoc;
    try {
      newDoc = addUploadedDoc(title, childName, e.target.result, 'Verified', docType, childId);
    } catch (storageErr) {
      console.warn('[Upload] Could not keep the file:', storageErr);
      toast('Not enough space for this file', 'Connect Google in Settings so reports are saved to your Google Drive, then upload it again.');
      return;
    }
    logActivity('doc_uploaded', childName, `Uploaded ${title} (${docType})`);

    try {
      const driveRes = await uploadDocumentToDrive(file, { childName, childId, docName: title, docType });
      if (driveRes && driveRes.success && driveRes.driveUrl) {
        updateUploadedDoc(newDoc.id, {
          driveFileId: driveRes.driveFileId,
          driveUrl: driveRes.driveUrl,
          childFolderId: driveRes.childFolderId,
          childFolderUrl: driveRes.childFolderUrl
        });
        toast('Google Drive Synced', `${title} backed up in ${childName}'s Google Drive folder.`, 'success');
      } else {
        toast('Document saved', `${title} saved.`);
      }
    } catch (uploadErr) {
      console.warn('[Drive Upload]', uploadErr);
      toast('Document saved', `${title} saved.`);
    } finally {
      window.setTimeout(reloadAfterUpload, 300);
    }
  };
  reader.readAsDataURL(file);
}

/**
 * Save a family's report. It goes to Google Drive first and the record keeps
 * only the Drive link, so a large PDF never has to fit in the tab's working
 * copy. Only when Drive cannot take it is the file kept in the record, to be
 * sent once Google is connected.
 */
async function saveFamilyReport(file, { title, childName, childId = null, docType }, { reload = true, quiet = false } = {}) {
  const say = (...args) => { if (!quiet) toast(...args); };
  say('Uploading report...', getSheetsConfig()?.connected ? 'Saving it to your Google Drive...' : 'Saving it...', 'info');
  let driveRes = null;
  try {
    driveRes = await uploadDocumentToDrive(file, { childName, childId, docName: title, docType });
  } catch (err) {
    console.warn('[Drive Upload]', err);
  }

  if (driveRes && driveRes.success && driveRes.driveUrl) {
    const doc = addUploadedDoc(title, childName, null, 'Verified', docType, childId, driveRes.driveFileId, driveRes.driveUrl);
    updateUploadedDoc(doc.id, { childFolderId: driveRes.childFolderId, childFolderUrl: driveRes.childFolderUrl });
    logActivity('doc_uploaded', childName, `Uploaded ${title} (${docType})`);
    say('Saved to Google Drive', `${title} is in ${childName}'s folder in your Google Drive.`, 'success');
  } else {
    const connected = !!getSheetsConfig()?.connected;
    try {
      addUploadedDoc(title, childName, await readFileAsDataURL(file), 'Verified', docType, childId);
      logActivity('doc_uploaded', childName, `Uploaded ${title} (${docType})`);
      say('Report saved', connected ? `${title} is saved and will be sent to Google Drive shortly.` : `${title} is saved. Connect Google in Settings to keep it in your Google Drive.`);
    } catch (storageErr) {
      console.warn('[Upload] Could not keep the file:', storageErr);
      say('Could not upload this report', connected
        ? 'Google Drive did not accept it just now. Please try again in a moment.'
        : 'Connect Google in Settings so reports are saved to your Google Drive, then upload it again.');
      return false;
    }
  }
  if (reload) window.setTimeout(reloadAfterUpload, 300);
  return true;
}

// ─── Drag-and-Drop Row Reorder (Apple-style) ───
function initDragReorder() {
  const tbody = document.querySelector('#child-table-body');
  if (!tbody) return;

  let dragRow = null;

  tbody.addEventListener('dragstart', (e) => {
    const tr = e.target.closest('tr[draggable]');
    if (!tr) return;
    const handle = e.target.closest('.drag-handle');
    if (!handle) { e.preventDefault(); return; }

    dragRow = tr;
    tr.classList.add('dragging');
    tbody.classList.add('drag-active');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tr.dataset.childId);

    try {
      const rect = tr.getBoundingClientRect();
      e.dataTransfer.setDragImage(tr, e.clientX - rect.left, e.clientY - rect.top);
    } catch (_) {}
  });

  tbody.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const tr = e.target.closest('tr[draggable]');
    if (!tr || tr === dragRow) return;

    tbody.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach(el => {
      el.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    const rect = tr.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    if (e.clientY < midY) {
      tr.classList.add('drag-over-top');
    } else {
      tr.classList.add('drag-over-bottom');
    }
  });

  tbody.addEventListener('dragleave', (e) => {
    const tr = e.target.closest('tr[draggable]');
    if (tr) {
      tr.classList.remove('drag-over-top', 'drag-over-bottom');
    }
  });

  tbody.addEventListener('drop', (e) => {
    e.preventDefault();
    const targetTr = e.target.closest('tr[draggable]');
    if (!targetTr || !dragRow || targetTr === dragRow) return;

    const rect = targetTr.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    const insertBefore = e.clientY < midY;

    if (insertBefore) {
      tbody.insertBefore(dragRow, targetTr);
    } else {
      tbody.insertBefore(dragRow, targetTr.nextSibling);
    }

    // Collect new order of child IDs and persist
    const orderedIds = Array.from(tbody.querySelectorAll('tr[data-child-id]'))
      .map(row => row.dataset.childId);
    reorderChildren(orderedIds);

    // Flash the moved row with a smooth 2-second fade
    dragRow.classList.add('drag-flash');
    setTimeout(() => dragRow?.classList.remove('drag-flash'), 2000);

    toast('Row position updated', 'Saved the new record order.');
    syncWithServer().catch(() => {});
  });

  tbody.addEventListener('dragend', () => {
    if (dragRow) {
      dragRow.classList.remove('dragging');
    }
    tbody.querySelectorAll('tr').forEach(tr => {
      tr.classList.remove('drag-over-top', 'drag-over-bottom');
      tr.classList.add('drag-settled');
    });
    tbody.classList.remove('drag-active');

    setTimeout(() => {
      tbody.querySelectorAll('.drag-settled').forEach(tr => {
        tr.classList.remove('drag-settled');
      });
    }, 500);

    dragRow = null;
  });
}

// ─── Drag-and-Drop Column Reorder (Apple-style) ───
function initColumnDragReorder() {
  const table = document.querySelector('.data-table');
  if (!table) return;
  const thead = table.querySelector('thead');
  const tbody = table.querySelector('#child-table-body');
  if (!thead || !tbody) return;

  let dragColTh = null;
  let draggedColId = null;

  thead.addEventListener('dragstart', (e) => {
    if (e.target.closest('.column-resizer')) {
      e.preventDefault();
      return;
    }
    const th = e.target.closest('th.col-draggable');
    if (!th) return;

    dragColTh = th;
    draggedColId = th.dataset.column;
    th.classList.add('col-dragging');
    table.classList.add('col-drag-active');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedColId);

    // Soft highlight on all data cells in this column
    tbody.querySelectorAll(`td[data-column="${draggedColId}"]`).forEach(td => {
      td.classList.add('col-cells-dragging');
    });

    try {
      e.dataTransfer.setDragImage(th, th.offsetWidth / 2, th.offsetHeight / 2);
    } catch (_) {}
  });

  thead.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const targetTh = e.target.closest('th.col-draggable');
    if (!targetTh || targetTh === dragColTh) return;

    thead.querySelectorAll('.col-drag-over-left, .col-drag-over-right').forEach(el => {
      el.classList.remove('col-drag-over-left', 'col-drag-over-right');
    });

    const rect = targetTh.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    if (e.clientX < midX) {
      targetTh.classList.add('col-drag-over-left');
    } else {
      targetTh.classList.add('col-drag-over-right');
    }
  });

  thead.addEventListener('dragleave', (e) => {
    const targetTh = e.target.closest('th.col-draggable');
    if (targetTh) {
      targetTh.classList.remove('col-drag-over-left', 'col-drag-over-right');
    }
  });

  thead.addEventListener('drop', (e) => {
    e.preventDefault();
    const targetTh = e.target.closest('th.col-draggable');
    if (!targetTh || !dragColTh || targetTh === dragColTh) return;

    const rect = targetTh.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    const insertBefore = e.clientX < midX;

    const theadRow = thead.querySelector('tr');
    if (insertBefore) {
      theadRow.insertBefore(dragColTh, targetTh);
    } else {
      theadRow.insertBefore(dragColTh, targetTh.nextSibling);
    }

    const targetColId = targetTh.dataset.column;
    tbody.querySelectorAll('tr').forEach(row => {
      const draggedTd = row.querySelector(`td[data-column="${draggedColId}"]`);
      const targetTd = row.querySelector(`td[data-column="${targetColId}"]`);
      if (draggedTd && targetTd) {
        if (insertBefore) {
          row.insertBefore(draggedTd, targetTd);
        } else {
          row.insertBefore(draggedTd, targetTd.nextSibling);
        }
      }
    });

    const newOrder = Array.from(thead.querySelectorAll('th[data-column]'))
      .map(th => th.dataset.column);
    setColumnOrder(newOrder);

    // Flash the moved column with a smooth 2-second fade
    dragColTh.classList.add('col-drag-flash');
    tbody.querySelectorAll(`td[data-column="${draggedColId}"]`).forEach(td => {
      td.classList.add('col-drag-flash');
    });

    setTimeout(() => {
      dragColTh?.classList.remove('col-drag-flash');
      tbody.querySelectorAll('.col-drag-flash').forEach(td => td.classList.remove('col-drag-flash'));
    }, 2000);

    applyColumnVisibility();
    enableColumnResize();
    toast('Columns rearranged', 'Saved custom column layout.');
  });

  thead.addEventListener('dragend', () => {
    if (dragColTh) {
      dragColTh.classList.remove('col-dragging');
    }
    tbody.querySelectorAll('.col-cells-dragging').forEach(td => {
      td.classList.remove('col-cells-dragging');
    });
    thead.querySelectorAll('th').forEach(th => {
      th.classList.remove('col-drag-over-left', 'col-drag-over-right');
      th.classList.add('col-drag-settled');
    });
    table.classList.remove('col-drag-active');

    setTimeout(() => {
      thead.querySelectorAll('.col-drag-settled').forEach(th => {
        th.classList.remove('col-drag-settled');
      });
    }, 500);

    dragColTh = null;
    draggedColId = null;
  });
}

// ─── Form Submissions ───
let formListenersInitialized = false;

function initFormListeners() {
  if (formListenersInitialized) return;
  formListenersInitialized = true;
  initReadingChoiceToggle();
  initFilePickers();
  initLabResultsForm();
  initGeminiConnectActions();
  initInsuranceListeners();
  initVaccinePanelListeners();
  initCheckupPlanListeners();
  initCampEntry();
  initPrintActions();
  initRevealListeners();

  // Child registration form
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form || form.getAttribute('id') !== 'child-form') return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    const child = saveChild(form);
    form.reset();
    form.querySelector('input[name="id"]')?.remove();

    // Without a Google connection nothing goes to Sheets, so don't show it happening.
    if (!getSheetsConfig()?.connected) {
      toast(term('savedToast').replace(/ & synced$/, ''), `${child.name}'s record is saved.`);
      window.location.href = `${pagePath('child-profile')}?id=${child.id}`;
      return;
    }

    showSheetsSyncLoader(child.name, () => {
      toast(term('savedToast'), `${child.name}'s record generated in Google Sheets.`);
      window.location.href = `${pagePath('child-profile')}?id=${child.id}`;
    });
  });

  // Child Profile: Growth & Health Vitals form (with Date reference)
  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form || form.getAttribute('id') !== 'child-growth-form') return;
    event.preventDefault();
    if (!form.reportValidity()) return;

    const values = Object.fromEntries(new FormData(form));
    const childId = form.dataset.childId;
    const childName = form.dataset.childName || 'Child';
    const child = getChild(childId);

    // The form opens pre-filled with the latest entry. That entry is updated only
    // when the date is unchanged; a different date is a new entry, so an existing
    // record (and any clinical checkup stored on it) is never moved to another day.
    const editing = values.id ? getGrowthRecords(childId).find(g => g.id === values.id) : null;
    const record = {
      id: editing && editing.date === values.date ? values.id : undefined,
      childId,
      childName,
      date: values.date,
      height: values.height ? String(values.height).trim() : '',
      weight: values.weight ? String(values.weight).trim() : '',
      healthStatus: values.healthStatus || 'Healthy',
      medicalConditions: values.medicalConditions || '',
      allergies: values.allergies || '',
      medications: values.medications || '',
      dentalRemarks: values.dentalRemarks || '',
      hygieneIndex: values.hygieneIndex || 'Not Assessed'
    };

    saveGrowthRecord(record);
    if (child) {
      autoSyncChildToGoogleSheets(child).catch(() => {});
    }

    // Ensure state is committed to Firebase / Firestore before re-rendering
    try {
      await syncWithServer();
    } catch (e) {
      console.warn('Sync failed:', e);
    }

    sessionStorage.setItem('chm_active_profile_tab', 'growth');
    toast('Health Vitals Saved', `Vitals for ${formatDate(record.date)} saved to Firebase & Google Sheets.`);

    if (typeof renderCurrentPage === 'function') {
      await renderCurrentPage();
    }
  });

  // Growth form (using delegated submit handler for dynamic form cards)
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (form.classList.contains('growth-form-instance') || form.getAttribute('id') === 'growth-form') {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      const child = getChild(values.childId);
      addGrowthRecord({
        childId: values.childId,
        childName: child ? child.name : 'Unknown',
        date: values.date,
        height: parseFloat(values.height),
        weight: parseFloat(values.weight)
      });
      toast('Growth recorded', `Measurement for ${child ? child.name : 'this record'} has been saved.`);
      window.setTimeout(refreshPage, 250);
    }
  });

  // Medicine form
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form || form.getAttribute('id') !== 'medicine-form') return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form));
    const child = getChild(values.childId);
    addMedicine({
      childId: values.childId,
      childName: child ? child.name : 'Unknown',
      medicineName: values.medicineName,
      dosage: values.dosage,
      frequency: values.frequency || 'As directed',
      startDate: values.startDate,
      endDate: values.endDate,
      status: 'Active'
    });
    toast('Prescription added', 'Medicine tracking has started.');
    window.setTimeout(refreshPage, 250);
  });

  // Appointment form (legacy & calendar widget)
  let isBookingSubmitting = false;
  const handleBookingSubmit = (form) => {
    if (isBookingSubmitting) return;
    if (!form.reportValidity()) return;
    isBookingSubmitting = true;

    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Scheduling...';
    }

    const values = Object.fromEntries(new FormData(form));
    const vaccineName = values.type === 'Vaccination' ? (values.vaccineName || '').trim() : '';
    const isAllChildren = values.childId === 'ALL' || values.selectAllChildren === 'true';

    if (isAllChildren) {
      const allChildren = getChildren();
      if (allChildren.length > 0) {
        allChildren.forEach((child) => {
          addAppointment({
            childId: child.id,
            childName: child.name,
            type: values.type,
            date: values.date,
            time: values.time || '10:00',
            doctor: values.doctor || '',
            clinicName: (values.clinicName || '').trim(),
            doctorName: (values.doctorName || '').trim(),
            specialty: values.specialty || '',
            vaccineName,
            notes: values.notes || '',
            status: 'Upcoming'
          });
        });

        const groupCalUrl = buildGoogleCalendarUrl({
          childId: 'ALL',
          childName: 'All Children',
          type: values.type,
          date: values.date,
          time: values.time || '10:00',
          doctor: values.doctor || '',
          specialty: values.specialty || '',
          vaccineName,
          notes: values.notes || '',
          isGroupPlan: true
        }, true, allChildren);

        window.open(groupCalUrl, '_blank');
        toast('Group Appointment Scheduled', `Scheduled ${values.type} for all ${allChildren.length} records on ${values.date}. Google Calendar synced.`);
      } else {
        toast('No Records Yet', 'Please add records before booking group appointments.');
      }
    } else {
      const child = getChild(values.childId);
      bookAppointment({
        childId: values.childId,
        childName: child ? child.name : 'Unknown',
        type: values.type,
        date: values.date,
        time: values.time || '',
        doctor: values.doctor || '',
        clinicName: (values.clinicName || '').trim(),
        doctorName: (values.doctorName || '').trim(),
        specialty: values.specialty || '',
        vaccineName,
        notes: values.notes || ''
      });
    }

    const modalRoot = document.querySelector('#modal-root');
    if (modalRoot) modalRoot.replaceChildren();
    const calModal = document.querySelector('#cal-booking-modal');
    if (calModal) calModal.remove();

    window.setTimeout(() => {
      isBookingSubmitting = false;
      refreshPage();
    }, 800);
  };

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (form && (form.getAttribute('id') === 'cal-booking-form' || form.getAttribute('id') === 'appointment-form' || form.classList.contains('cal-booking-form'))) {
      event.preventDefault();
      handleBookingSubmit(form);
    }
  });

  // Edit appointment form submit
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form || form.getAttribute('id') !== 'cal-edit-appointment-form') return;
    event.preventDefault();
    if (!form.reportValidity()) return;

    const values = Object.fromEntries(new FormData(form));
    const child = getChild(values.childId);
    const existing = getAppointments().find(a => String(a.id) === String(values.id));

    const updatedAppt = {
      id: values.id,
      childId: values.childId,
      childName: child ? child.name : (existing ? existing.childName : 'Unknown'),
      type: values.type,
      specialty: values.specialty || '',
      vaccineName: values.type === 'Vaccination' ? (values.vaccineName || '').trim() : '',
      date: values.date,
      time: values.time || '10:00',
      doctor: values.doctor || '',
      clinicName: (values.clinicName || '').trim(),
      doctorName: (values.doctorName || '').trim(),
      notes: values.notes || '',
      status: values.status || 'Upcoming',
      timestamp: existing ? (existing.timestamp || Date.now()) : Date.now()
    };

    updateAppointment(updatedAppt);
    toast('Appointment Updated', `${updatedAppt.childName} — ${updatedAppt.type} saved.`);

    const modalRoot = document.querySelector('#modal-root');
    if (modalRoot) modalRoot.replaceChildren();
    const calModal = document.querySelector('#cal-booking-modal');
    if (calModal) calModal.remove();

    window.setTimeout(refreshPage, 250);
  });

  // Clinical & Blood Test Data Entry form submit (both modal and profile page inline form)
  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form || (form.getAttribute('id') !== 'clinical-data-form' && form.getAttribute('id') !== 'profile-clinical-data-form')) return;
    event.preventDefault();
    if (!form.reportValidity()) return;

    const isProfileForm = form.getAttribute('id') === 'profile-clinical-data-form';
    const values = Object.fromEntries(new FormData(form));
    const childId = values.childId;
    const childName = values.childName || 'Child';
    const checkupDate = values.checkup_date;
    const bloodDate = values.blood_date || checkupDate;

    const saveBtns = form.querySelectorAll('button[type="submit"]');
    saveBtns.forEach(btn => {
      btn.disabled = true;
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" class="spin"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"/></svg> Saving &amp; Syncing...`;
    });

    try {
      // 1. Routine Clinical Checkup (Row 3 in Google Sheets)
      const rawGrowthId = (values.existingGrowthId || '').trim();
      const rawBloodId = (values.existingBloodId || '').trim();

      const hasGrowthData = values.temperature || values.bp || values.weight || values.pulse || values.spo2 || values.complaint || values.prescription || values.eyeCheckup;
      // The checkup date is always filled in, and clinic and doctor are carried
      // over from the last visit, so on their own they are no checkup: saving
      // only blood test values must not add an empty checkup entry.
      if (hasGrowthData || rawGrowthId) {
        const growthRecord = {
          id: rawGrowthId || undefined,
          childId: childId,
          childName: childName,
          date: checkupDate,
          temperature: (values.temperature || '').trim(),
          bp: (values.bp || '').trim(),
          weight: (values.weight || '').trim(),
          pulse: (values.pulse || '').trim(),
          spo2: (values.spo2 || '').trim(),
          complaint: (values.complaint || '').trim(),
          prescription: (values.prescription || '').trim(),
          eyeCheckup: (values.eyeCheckup || '').trim(),
          clinicName: (values.clinicName || '').trim(),
          doctorName: (values.doctorName || '').trim()
        };
        saveGrowthRecord(growthRecord);
      }

      // 2. Blood Test Report (Row 19 in Google Sheets)
      let labResults = [];
      try { labResults = JSON.parse(values.labResults || '[]'); } catch (e) { labResults = []; }
      if (!Array.isArray(labResults)) labResults = [];
      const hasBloodData = values.hemoglobin || values.wbc || values.platelets || values.rbc || values.pcv || values.neutrophil || values.lymphocytes || values.eosinophils || values.monocytes || values.basophils || values.rbcMorphology || values.wbcMorphology || values.plateletsAdequacy || labResults.length;
      if (hasBloodData) {
        const bloodRecord = {
          id: rawBloodId || undefined,
          childId: childId,
          childName: childName,
          date: bloodDate,
          recordType: 'Bi-Annual CBC / Blood Test',
          hemoglobin: (values.hemoglobin || '').trim(),
          wbc: (values.wbc || '').trim(),
          platelets: (values.platelets || '').trim(),
          rbc: (values.rbc || '').trim(),
          pcv: (values.pcv || '').trim(),
          neutrophil: (values.neutrophil || '').trim(),
          lymphocytes: (values.lymphocytes || '').trim(),
          eosinophils: (values.eosinophils || '').trim(),
          monocytes: (values.monocytes || '').trim(),
          basophils: (values.basophils || '').trim(),
          rbcMorphology: (values.rbcMorphology || '').trim(),
          wbcMorphology: (values.wbcMorphology || '').trim(),
          plateletsAdequacy: (values.plateletsAdequacy || '').trim(),
          labResults
        };
        saveHealthRecord(bloodRecord);
      }

      // 3. Immediately trigger server & sheets sync (serialized on backend)
      await syncWithServer();

      toast('Clinical Details Saved', `Vitals and lab report saved & syncing to ${childName}'s Google Sheet.`);

      // Reset hidden IDs and edit banner
      const growthIdInput = form.querySelector('#prof-growth-id');
      if (growthIdInput) growthIdInput.value = '';
      const bloodIdInput = form.querySelector('#prof-blood-id');
      if (bloodIdInput) bloodIdInput.value = '';
      const banner = form.querySelector('#prof-edit-banner');
      if (banner) banner.style.display = 'none';

      // Close modal if open
      const modalRoot = document.querySelector('#modal-root');
      if (modalRoot) modalRoot.replaceChildren();
      const calModal = document.querySelector('#cal-booking-modal');
      if (calModal) calModal.remove();

      // If from child profile, re-render current page keeping clinical tab active
      if (isProfileForm || window.location.hash.includes('child-profile')) {
        sessionStorage.setItem('chm_active_profile_tab', 'clinical');
        if (renderCurrentPage) {
          await renderCurrentPage();
        }
        return;
      }

      // Refresh calendar view if present
      const calRoot = document.querySelector('[data-calendar-root]');
      if (calRoot) {
        const mode = calRoot.getAttribute('data-cal-view-mode') || 'month';
        const year = parseInt(calRoot.getAttribute('data-cal-year')) || new Date().getFullYear();
        const month = parseInt(calRoot.getAttribute('data-cal-month')) || new Date().getMonth();
        const day = parseInt(calRoot.getAttribute('data-cal-day')) || new Date().getDate();
        updateCalendarView(calRoot, mode, year, month, day);
      }
    } catch (err) {
      console.error('Error saving clinical details:', err);
      toast('Save Error', 'Failed to save clinical details. Please try again.');
      saveBtns.forEach(btn => {
        btn.disabled = false;
        btn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg> Save`;
      });
    }
  });

  // Sync Child Select & All Children Pill toggle
  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target && target.id === 'cal-all-children-check') {
      const select = document.querySelector('#cal-child-select');
      const pill = document.querySelector('#cal-all-pill');
      if (target.checked) {
        if (select) select.value = 'ALL';
        pill?.classList.add('gcal-all-pill--active');
        pill?.setAttribute('aria-pressed', 'true');
      } else {
        if (select && select.value === 'ALL') select.value = '';
        pill?.classList.remove('gcal-all-pill--active');
        pill?.setAttribute('aria-pressed', 'false');
      }
    }

    if (target && target.name === 'type' && target.closest('#cal-booking-form, #cal-edit-appointment-form')) {
      const vaccineRow = target.closest('form').querySelector('#cal-vaccine-row');
      if (vaccineRow) vaccineRow.hidden = target.value !== 'Vaccination';
    }

    if (target && target.id === 'cal-child-select') {
      const checkbox = document.querySelector('#cal-all-children-check');
      const pill = document.querySelector('#cal-all-pill');
      if (target.value === 'ALL') {
        if (checkbox) checkbox.checked = true;
        pill?.classList.add('gcal-all-pill--active');
        pill?.setAttribute('aria-pressed', 'true');
      } else {
        if (checkbox) checkbox.checked = false;
        pill?.classList.remove('gcal-all-pill--active');
        pill?.setAttribute('aria-pressed', 'false');
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      const pill = event.target.closest?.('#cal-all-pill');
      if (pill) {
        event.preventDefault();
        const checkbox = pill.querySelector('#cal-all-children-check');
        if (checkbox) {
          checkbox.checked = !checkbox.checked;
          checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    }
  });

  // ── Custom Combobox Dropdown ──
  initCombobox();

  // Live date & time text update in booking popup
  document.addEventListener('input', (event) => {
    const form = event.target.closest('#cal-booking-form');
    if (!form) return;
    const dateInput = form.querySelector('[name="date"]');
    const timeInput = form.querySelector('[name="time"]');
    const displayEl = form.querySelector('.gcal-popup-date-display');
    if (displayEl && dateInput && dateInput.value) {
      const dateObj = new Date(dateInput.value + 'T00:00:00');
      const displayDate = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      const rawTime = timeInput ? timeInput.value : '';
      const displayTime = rawTime ? formatSingleDisplayTime(rawTime) : '';
      displayEl.textContent = `${displayDate}${displayTime ? ` · ${displayTime}` : ''}`;
    }
  });
}

document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openGlobalSearch(); }
  if (event.key === 'Escape') closeModal();
});

// ─── Core Helpers ───

function enableColumnResize() {
  document.querySelectorAll('th[data-resizable]').forEach((header) => {
    if (header.querySelector('.column-resizer')) return;
    const handle = document.createElement('button');
    handle.className = 'column-resizer';
    handle.type = 'button';
    handle.setAttribute('aria-label', `Resize ${header.textContent.trim()} column`);
    header.append(handle);
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = header.getBoundingClientRect().width;
      const resize = (moveEvent) => { header.style.width = `${Math.max(120, startWidth + moveEvent.clientX - startX)}px`; };
      const stop = () => { document.removeEventListener('pointermove', resize); document.removeEventListener('pointerup', stop); };
      document.addEventListener('pointermove', resize);
      document.addEventListener('pointerup', stop);
    });
  });
}

// Dark mode was removed. Forget any saved choice so it cannot linger.
try { localStorage.removeItem('sample-theme'); } catch (e) { /* storage unavailable */ }

// Tooltips. One shared bubble on <body>, so a card, table or drawer that hides its
// overflow can no longer cut it off. It sits above the control and flips below when
// there is no room, and stays inside the window. Mouse waits a moment; keyboard focus
// shows it at once. Touch screens have no hover, so they skip it.
const tipEl = document.createElement('div');
tipEl.className = 'tooltip-pop';
tipEl.setAttribute('role', 'tooltip');
document.body.appendChild(tipEl);
let tipTarget = null;
let tipTimer = 0;
function hideTip() {
  clearTimeout(tipTimer);
  tipTarget = null;
  tipEl.removeAttribute('data-show');
}
function placeTip(el) {
  tipEl.textContent = el.getAttribute('data-tooltip');
  tipEl.style.left = '0px';
  tipEl.style.top = '0px';
  const r = el.getBoundingClientRect();
  const t = tipEl.getBoundingClientRect();
  const edge = 8;
  let top = r.top - t.height - edge;
  if (top < edge) top = r.bottom + edge;
  const left = Math.max(edge, Math.min(r.left + r.width / 2 - t.width / 2, window.innerWidth - t.width - edge));
  tipEl.style.left = left + 'px';
  tipEl.style.top = top + 'px';
  tipEl.setAttribute('data-show', '1');
}
function showTip(el, delay) {
  if (!el.getAttribute('data-tooltip')) return;
  tipTarget = el;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { if (tipTarget === el && el.isConnected) placeTip(el); }, delay);
}
document.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return;
  const el = e.target.closest && e.target.closest('[data-tooltip]');
  if (el && el !== tipTarget) showTip(el, 350);
});
document.addEventListener('pointerout', (e) => {
  const el = e.target.closest && e.target.closest('[data-tooltip]');
  if (el && !el.contains(e.relatedTarget)) hideTip();
});
document.addEventListener('focusin', (e) => {
  const el = e.target.closest && e.target.closest('[data-tooltip]');
  if (el && e.target.matches && e.target.matches(':focus-visible')) showTip(el, 0);
});
document.addEventListener('focusout', hideTip);
document.addEventListener('pointerdown', hideTip, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
window.addEventListener('scroll', hideTip, true);
window.addEventListener('hashchange', hideTip);

// Small accessibility and consistency pass over whatever the pages draw. An icon-only button
// or link gets a name (from its tooltip, aria-label or title), the same fast tooltip
// instead of the slow native one, and a text field with no label gets one from its placeholder.
function tidyControls(root) {
  const scope = root && root.querySelectorAll ? root : document;
  scope.querySelectorAll('button, a[href], [role="button"]').forEach((el) => {
    if (el.textContent.trim()) return;
    const label = el.getAttribute('aria-label') || el.getAttribute('data-tooltip') || el.getAttribute('title') || '';
    if (!label) return;
    if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', label);
    if (!el.getAttribute('data-tooltip')) el.setAttribute('data-tooltip', label);
    if (el.hasAttribute('title')) el.removeAttribute('title');
  });
  scope.querySelectorAll('input[data-combobox-input]').forEach((el) => {
    if (el.getAttribute('aria-label') || (el.labels && el.labels.length)) return;
    const field = el.closest('.field');
    const text = field && field.querySelector('.field__label, label');
    const label = (text && text.textContent.trim()) || el.getAttribute('placeholder') || '';
    if (label) el.setAttribute('aria-label', label.replace(/\.{3}$/, ''));
  });
}
let tidyQueued = false;
new MutationObserver(() => {
  if (tidyQueued) return;
  tidyQueued = true;
  requestAnimationFrame(() => { tidyQueued = false; tidyControls(document); });
}).observe(document.body, { childList: true, subtree: true });
tidyControls(document);

// A document card whose preview file is missing shows the plain placeholder instead of
// the browser's broken-image icon.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.closest('.document-card__preview')) return;
  const box = document.createElement('div');
  box.style.cssText = 'display:flex; flex-direction:column; align-items:center; gap:6px; color:var(--color-text-muted);';
  box.innerHTML = icon('file') + '<span style="font-size: 12px;">Preview not available</span>';
  img.replaceWith(box);
}, true);

let currentSpotlightTab = 'all';
let currentSpotlightIndex = 0;
let currentSpotlightItems = [];

function updateSpotlightState(root, query, tab = currentSpotlightTab, newIndex = 0) {
  const data = getAllSpotlightItems(query);
  currentSpotlightTab = tab;
  currentSpotlightItems = data[tab] || data.all;
  
  if (newIndex >= currentSpotlightItems.length) newIndex = Math.max(0, currentSpotlightItems.length - 1);
  currentSpotlightIndex = newIndex;

  const resultsContainer = root.querySelector('#spotlight-results-container');
  const previewContainer = root.querySelector('#spotlight-preview-container');

  if (resultsContainer) {
    resultsContainer.innerHTML = renderSpotlightItemsHTML(currentSpotlightItems, currentSpotlightIndex, currentSpotlightTab);
  }
  if (previewContainer) {
    previewContainer.innerHTML = renderSpotlightPreviewHTML(currentSpotlightItems[currentSpotlightIndex]);
  }

  root.querySelectorAll('[data-spotlight-tab]').forEach(btn => {
    btn.classList.toggle('spotlight-tab--active', btn.getAttribute('data-spotlight-tab') === tab);
  });
}

function openGlobalSearch(initialQuery = '') {
  const root = document.querySelector('#modal-root');
  if (!root) return;

  const existingSpotlight = root.querySelector('#spotlight-modal');
  if (existingSpotlight) {
    const input = existingSpotlight.querySelector('#spotlight-search-input');
    if (input) {
      input.value = initialQuery;
      updateSpotlightState(root, initialQuery, currentSpotlightTab, 0);
      input.focus();
    }
    return;
  }

  root.innerHTML = globalSearchMarkup(initialQuery);
  const input = root.querySelector('#spotlight-search-input');
  currentSpotlightTab = 'all';
  currentSpotlightIndex = 0;

  const spotlightBackdrop = root.querySelector('#spotlight-modal');
  if (!spotlightBackdrop) return;

  updateSpotlightState(root, initialQuery, 'all', 0);

  function closeSpotlight() {
    root.replaceChildren();
  }

  function executeSpotlightAction(item) {
    if (!item) return;
    closeSpotlight();
    if (item.actionType === 'sheets-modal') {
      openGoogleSheetsTemplateModal();
    } else if (item.targetUrl && item.targetUrl !== '#') {
      window.location.href = item.targetUrl;
    }
  }

  if (input) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    
    input.addEventListener('input', () => {
      updateSpotlightState(root, input.value, currentSpotlightTab, 0);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (currentSpotlightItems.length > 0) {
          const nextIdx = (currentSpotlightIndex + 1) % currentSpotlightItems.length;
          updateSpotlightState(root, input.value, currentSpotlightTab, nextIdx);
          const activeEl = root.querySelector(`[data-spotlight-index="${nextIdx}"]`);
          activeEl?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentSpotlightItems.length > 0) {
          const prevIdx = (currentSpotlightIndex - 1 + currentSpotlightItems.length) % currentSpotlightItems.length;
          updateSpotlightState(root, input.value, currentSpotlightTab, prevIdx);
          const activeEl = root.querySelector(`[data-spotlight-index="${prevIdx}"]`);
          activeEl?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = currentSpotlightItems[currentSpotlightIndex];
        if (selected) {
          executeSpotlightAction(selected);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSpotlight();
      }
    });
  }

  spotlightBackdrop.addEventListener('click', (e) => {
    if (e.target === spotlightBackdrop || e.target.closest('[data-close-spotlight]')) {
      closeSpotlight();
      return;
    }

    const tabBtn = e.target.closest('[data-spotlight-tab]');
    if (tabBtn) {
      const tab = tabBtn.getAttribute('data-spotlight-tab');
      updateSpotlightState(root, input ? input.value : '', tab, 0);
      return;
    }

    const itemEl = e.target.closest('[data-spotlight-index]');
    if (itemEl) {
      const idx = parseInt(itemEl.getAttribute('data-spotlight-index'), 10);
      const selected = currentSpotlightItems[idx];
      if (selected) {
        executeSpotlightAction(selected);
      }
      return;
    }

    const cmdBtn = e.target.closest('[data-run-spotlight-cmd]');
    if (cmdBtn) {
      const actionType = cmdBtn.getAttribute('data-action-type');
      const targetUrl = cmdBtn.getAttribute('data-target-url');
      executeSpotlightAction({ actionType, targetUrl });
      return;
    }
  });

  // Mouse hover over list item updates preview
  spotlightBackdrop.addEventListener('mouseover', (e) => {
    const itemEl = e.target.closest('[data-spotlight-index]');
    if (itemEl) {
      const idx = parseInt(itemEl.getAttribute('data-spotlight-index'), 10);
      if (idx !== currentSpotlightIndex && idx >= 0 && idx < currentSpotlightItems.length) {
        currentSpotlightIndex = idx;
        root.querySelectorAll('[data-spotlight-index]').forEach((el, i) => {
          el.classList.toggle('spotlight-result-item--active', i === idx);
        });
        const previewContainer = root.querySelector('#spotlight-preview-container');
        if (previewContainer) {
          previewContainer.innerHTML = renderSpotlightPreviewHTML(currentSpotlightItems[idx]);
        }
      }
    }
  });
}

function filteredChildren() {
  const query = document.querySelector('#child-search')?.value || '';
  const status = document.querySelector('[data-filter-status]')?.value || '';
  const blood = document.querySelector('[data-filter-blood]')?.value || '';
  return searchChildren(query).filter((child) => (!status || child.status === status) && (!blood || child.blood === blood));
}

function applyTableFilters() {
  const children = filteredChildren();
  if (activeSort) children.sort((a, b) => String(a[activeSort.field] || '').localeCompare(String(b[activeSort.field] || '')) * (activeSort.direction === 'asc' ? 1 : -1));

  const totalItems = children.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;

  const start = (currentPage - 1) * itemsPerPage;
  const paginated = children.slice(start, start + itemsPerPage);

  updateChildTable(paginated, itemsPerPage);

  const countSpan = document.getElementById('child-count');
  if (countSpan) {
    countSpan.textContent = `${totalItems} children (Page ${currentPage} of ${totalPages})`;
  }

  const btnPrev = document.getElementById('btn-prev');
  if (btnPrev) btnPrev.disabled = currentPage === 1;

  const btnNext = document.getElementById('btn-next');
  if (btnNext) btnNext.disabled = currentPage === totalPages;
  applyColumnVisibility();
}

function applyColumnVisibility() {
  const states = JSON.parse(localStorage.getItem('chm-col-visibility') || '{"age":true,"gender":true,"blood":true,"status":true}');
  Object.keys(states).forEach(colId => {
    const visible = states[colId];
    document.querySelectorAll(`[data-column="${colId}"]`).forEach(el => {
      el.style.display = visible ? '' : 'none';
    });
  });
}

/**
 * The old Render deployment kept records only in each browser. When it loads,
 * send everything this browser holds to the live site, which adds only what it
 * is missing (see /api/import in server.js). Runs at most once per page load
 * session and is harmless to repeat: a second run adds nothing.
 */
const LIVE_SITE = 'https://ayushahealth.in';
async function migrateToLiveSite() {
  if (!/\.onrender\.com$/i.test(window.location.hostname)) return;
  if (sessionStorage.getItem('chm_migrated_to_live')) return;
  const backup = exportBackup();
  const res = await apiFetch(`${LIVE_SITE}/api/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(backup)
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok || !result.success) {
    console.warn('[Migrate] Copy to live site failed:', res.status, result.message);
    return;
  }
  sessionStorage.setItem('chm_migrated_to_live', '1');
  if (result.totalAdded > 0) {
    toast('Records copied to ayushahealth.in', `${result.totalAdded} records are now on the live site.`);
  } else {
    toast('Live site is up to date', 'Every record is already on ayushahealth.in.');
  }
}

// The "Send feedback" link (js/account/feedback.js): the Google Form opens with the
// page, version, device and last error filled in, and nothing personal in it.
import { feedbackFormUrl, pageOnly, scrubForLink, deviceSummary, isReportable, errorLogEntry } from '../js/account/feedback.js';
import { isNewer } from '../js/core/appUpdate.js';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { cleanError, groupId } = require('../js/server/clientErrors.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

const url = feedbackFormUrl({
  hash: '#/child-profile?id=FM-4631&tab=clinical',
  version: '3.22.0',
  device: 'Chrome 156 · Windows · 977x800 · light',
  error: { message: 'Could not save FM-4631 for anirudh@example.com' }
});
const q = new URL(url).searchParams;
check('opens the Ayusha Health Feedback form, pre-filled', url.startsWith('https://docs.google.com/forms/d/e/1FAIpQLSdywxcizSzYG_HVxAtVDrHozuWYE_CbaaMriO8eJgsKJdGoRw/viewform?') && q.get('usp') === 'pp_url');
check('the page is filled in without its query', q.get('entry.1837478964') === '#/child-profile');
check('the version and device are filled in', q.get('entry.653355074') === '3.22.0' && /Windows/.test(q.get('entry.765450810')));
check('the last error is filled in with IDs and emails removed', q.get('entry.663334118') === 'Could not save [id] for [email]');
check('no person ID, email or name anywhere in the link', !/FM-4631|anirudh|@example/i.test(decodeURIComponent(url)), url);
check('no error means no error field', !new URL(feedbackFormUrl({ hash: '#/' })).searchParams.has('entry.663334118'));
check('a page path with an ID in it loses the ID', pageOnly('#/members/CH-1234') === '#/members/[id]');
check('scrub keeps ordinary words', scrubForLink('Upload failed: network error') === 'Upload failed: network error');
check('device summary reads browser, system and screen', deviceSummary({ userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', width: 390, height: 844, theme: 'dark' }) === 'Chrome 131 · Android · 390x844 · dark');

// Embedded form, filled in from the sign-in (24 Nov 2026).
const embedded = new URL(feedbackFormUrl({ hash: '#/documents', version: '3.23.0', email: 'tester@example.com', space: 'Pandya Family', bug: true, embedded: true })).searchParams;
check('the email and space come from the sign-in', embedded.get('entry.1716729956') === 'tester@example.com' && embedded.get('entry.1535148107') === 'Pandya Family');
check("a bug report preselects \"Something isn't working\"", embedded.get('entry.259815930') === "Something isn't working");
check('the embedded form asks for the embedded layout', embedded.get('embedded') === 'true');
check('ordinary feedback does not preselect a type', !new URL(feedbackFormUrl({ hash: '#/' })).searchParams.has('entry.259815930'));

// Which errors offer a report.
const origin = 'https://ayushahealth.in';
check('an error in the app offers a report', isReportable({ message: "Cannot read properties of undefined (reading 'date')", filename: `${origin}/js/bundle.js?v=3.23.0` }, origin));
check('a browser extension error does not', !isReportable({ message: 'x is not defined', filename: 'chrome-extension://abc/content.js' }, origin));
check('"Script error." (no details) does not', !isReportable({ message: 'Script error.' }, origin));
check('a dropped connection or cancelled request does not', !isReportable({ message: 'TypeError: Failed to fetch' }, origin) && !isReportable({ message: 'AbortError: The user aborted a request.' }, origin));
check('the ResizeObserver warning does not', !isReportable({ message: 'ResizeObserver loop completed with undelivered notifications.' }, origin));

// Crashes sent on their own (25 Nov 2026).
const logEntry = errorLogEntry({ message: 'Cannot save FM-4631 (asha@example.com)', hash: '#/child-profile?id=FM-4631', version: '3.24.0', device: 'Chrome 156 · Windows' });
check('a crash log keeps the error, page, version and device', logEntry.page === '#/child-profile' && logEntry.version === '3.24.0' && /Windows/.test(logEntry.device));
check('a crash log has no person ID or email', logEntry.message === 'Cannot save [id] ([email])');
const stored = cleanError({ message: 'x'.repeat(500), page: '#/', version: '3.24.0', records: [1, 2], email: 'someone@else.com' });
check('the server keeps only the known fields, cut to size', stored.message.length === 300 && !('records' in stored) && !('email' in stored));
check('the server refuses an empty error', cleanError({ message: ' ' }) === null && cleanError(null) === null);
check('the same error on the same version is one group', groupId({ version: '3.24.0', message: 'a' }) === groupId({ version: '3.24.0', message: 'a' }) && groupId({ version: '3.24.0', message: 'a' }) !== groupId({ version: '3.25.0', message: 'a' }));

// "A new version is ready".
check('a different served version offers a refresh', isNewer('3.23.0', '3.24.0'));
check('the same version does not', !isNewer('3.24.0', '3.24.0'));
check('an unknown running or served version does not', !isNewer('unknown', '3.24.0') && !isNewer('3.24.0', ''));

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

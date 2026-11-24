// The "Send feedback" link (js/feedback.js): the Google Form opens with the
// page, version, device and last error filled in, and nothing personal in it.
import { feedbackFormUrl, pageOnly, scrubForLink, deviceSummary } from '../js/feedback.js';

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
check('opens the Ayusha Health Feedback form, pre-filled', url.startsWith('https://docs.google.com/forms/d/18I8eJWBfEuyXIB3VTviSwVT_RiRqUtCTfpbggBwQSAQ/viewform?') && q.get('usp') === 'pp_url');
check('the page is filled in without its query', q.get('entry.1837478964') === '#/child-profile');
check('the version and device are filled in', q.get('entry.653355074') === '3.22.0' && /Windows/.test(q.get('entry.765450810')));
check('the last error is filled in with IDs and emails removed', q.get('entry.663334118') === 'Could not save [id] for [email]');
check('no person ID, email or name anywhere in the link', !/FM-4631|anirudh|@example/i.test(decodeURIComponent(url)), url);
check('no error means no error field', !new URL(feedbackFormUrl({ hash: '#/' })).searchParams.has('entry.663334118'));
check('a page path with an ID in it loses the ID', pageOnly('#/members/CH-1234') === '#/members/[id]');
check('scrub keeps ordinary words', scrubForLink('Upload failed: network error') === 'Upload failed: network error');
check('device summary reads browser, system and screen', deviceSummary({ userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', width: 390, height: 844, theme: 'dark' }) === 'Chrome 131 · Android · 390x844 · dark');

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

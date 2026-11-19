// Ask Ayusha sources: sensitive cells are blanked before anything reaches the model.
// Run: node scripts/test-assistant-sources.mjs
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// No Google connection and no database in tests: a stand-in for the connection lookup.
require.cache[require.resolve('../js/server/googleOAuth.js')] = {
  id: 'googleOAuth-stub', loaded: true,
  exports: { getNgoIntegration: async () => null, getClientForNgo: async () => null }
};
const { redactRows, definitions, loadSources } = require('../js/server/assistant/sources.js');

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; };

// A master-directory style table.
const table = redactRows([
  ['Child ID', 'Name', 'Aadhaar ID', 'Contact Phone', 'Height (cm)', 'Insurance ID', 'Insurer', 'All Insurance Entries'],
  ['CH-1', 'Kavya Menon', '1234 5678 9012', '9876543210', '131', 'AYU-77-XYZ', 'Ayushman Bharat', 'AYU-77-XYZ, Ayushman, 2026-01-01 to 2027-01-01']
]);
check('header row kept', table[0][2] === 'Aadhaar ID' && table[0][5] === 'Insurance ID');
check('aadhaar column hidden', table[1][2] === '[hidden]');
check('phone column hidden', table[1][3] === '[hidden]');
check('insurance id column hidden', table[1][5] === '[hidden]');
check('all insurance entries hidden', table[1][7] === '[hidden]');
check('name, height and insurer kept', table[1][1] === 'Kavya Menon' && table[1][4] === '131' && table[1][6] === 'Ayushman Bharat');

// A label/value layout, like a per-child tab.
const form = redactRows([
  ['Name', 'Kavya Menon'],
  ['Aadhaar', '1234-5678-9012'],
  ['Guardian email', 'someone@example.com'],
  ['Notes', 'Call 9123456789 or mail a.b@c.org; Aadhaar 4321 8765 2109']
]);
check('label/value aadhaar hidden', form[1][1] === '[hidden]');
check('label/value email hidden', form[2][1] === '[hidden]');
check('numbers inside free text scrubbed', !/9123456789|a\.b@c\.org|4321 8765 2109/.test(form[3][1]));
check('ordinary values kept', form[0][1] === 'Kavya Menon');

// Dates and lab values must not look like ID numbers.
const values = redactRows([['Date', 'WBC', 'Platelets'], ['2026-11-10', '7800', '2.5']]);
check('dates and lab values untouched', values[1].join('|') === '2026-11-10|7800|2.5');

check('a home has five sources', definitions(false).map(d => d.id).join() === 'directory,medical,monthly,blood,calendar');
check('a family has no monthly register', !definitions(true).some(d => d.id === 'monthly'));

// The blood source built from the app's records (no Google connection) carries
// the other test results with their LOINC codes, and neutrophils.
const payload = {
  'chm-children': JSON.stringify([{ id: 'CH-1', name: 'Kavya Menon' }]),
  'chm-health-records': JSON.stringify([{
    id: 'H1', childId: 'CH-1', date: '2026-11-02', hemoglobin: '12.8', neutrophil: '58',
    labResults: [{ name: 'Glucose Fasting', loinc: '1558-6', loincName: 'Fasting glucose [Mass/volume] in Serum or Plasma', value: '104', unit: 'mg/dL', refText: '70 - 100', flag: 'above' }]
  }])
};
const blood = await loadSources('no-such-space-for-tests', 'Test Space', false, payload, ['blood']);
const bloodText = blood.blocks[0].text;
check('other test results reach the assistant with their LOINC code and status',
  /Glucose Fasting \| 1558-6 \| Fasting glucose \[Mass\/volume\] in Serum or Plasma \| 104 \| mg\/dL \| 70 - 100 \| Above range/.test(bloodText));
check('neutrophils reach the assistant', /\| 58\b/.test(bloodText.split('\n')[1] || ''));

if (failed) { console.log(`${failed} failing`); process.exit(1); }
console.log('All passing');

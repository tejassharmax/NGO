// The name a family's report gets by itself (js/reports/reportName.js).
import assert from 'node:assert/strict';

globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { reportName, freeName } = await import('../js/reports/reportName.js');

assert.equal(reportName('Lab Report', '2026-11-03', 'Asha Pandya'), 'BT 3 Nov 2026 AP');
assert.equal(reportName('Scan', '2026-11-03', 'Asha  Pandya '), 'Scan 3 Nov 2026 AP');
assert.equal(reportName('Eye test', '2026-01-31', undefined), 'Eye test 31 Jan 2026');
assert.equal(reportName('Lab Report', '', 'Asha Pandya'), '');
assert.equal(reportName('', '2026-11-03', 'Asha Pandya'), '');
console.log('PASS a report is named by its kind, the day on it and whose it is');

assert.equal(freeName('BT 3 Nov 2026 AP', []), 'BT 3 Nov 2026 AP');
assert.equal(freeName(' BT 3 Nov 2026 AP ', ['bt 3 nov 2026 ap', 'BT 3 Nov 2026 AP (2)', undefined]), 'BT 3 Nov 2026 AP (3)');
console.log('PASS a second report of the same name does not replace the first in Google Drive');

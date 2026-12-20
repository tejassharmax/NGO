// Row-to-record mapping for the medical camp grid (js/health/campMapping.js).
// Run: node tests/camp-mapping.mjs
import { rowToRecords, mapCamp, rowHasData } from '../js/health/campMapping.js';

let failures = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name}\n  expected ${e}\n  got      ${a}`); }
}
const shared = { date: '2026-12-10', clinicName: 'City Clinic', doctorName: 'Dr Rao' };
const child = { childId: 'c1', childName: 'Asha' };

check('empty row has no data', rowHasData({ ...child, height: ' ', notes: '' }), false);
check('empty row saves nothing', rowToRecords({ ...child }, shared), { growth: null, health: null, problems: [] });

const full = rowToRecords({ ...child, height: '121.5', weight: '22', bp: '100 / 65', pulse: '88', dental: 'Cavity', eye: '6/6', notes: 'Cough', hb: '11.8' }, shared);
check('full row problems', full.problems, []);
check('full row growth', full.growth, { childId: 'c1', childName: 'Asha', date: '2026-12-10', height: '121.5', weight: '22', bp: '100/65', pulse: '88', dentalRemarks: 'Cavity', eyeCheckup: '6/6', complaint: 'Cough', clinicName: 'City Clinic', doctorName: 'Dr Rao' });
check('full row health', full.health, { childId: 'c1', childName: 'Asha', date: '2026-12-10', recordType: 'Bi-Annual CBC / Blood Test', hemoglobin: '11.8', labResults: [] });

const hbOnly = rowToRecords({ ...child, hb: '12' }, shared);
check('Hb only makes no checkup', [hbOnly.growth, !!hbOnly.health], [null, true]);
const noHb = rowToRecords({ ...child, height: '100' }, shared);
check('no Hb makes no blood record', [!!noHb.growth, noHb.health], [true, null]);
check('blank dental is not sent', 'dentalRemarks' in noHb.growth, false);

check('out of range flagged', rowToRecords({ ...child, height: '12', weight: '500', pulse: 'x', hb: '40' }, shared).problems.length, 4);
check('bad BP flagged', rowToRecords({ ...child, bp: '70/90' }, shared).problems, ['BP should look like 110/70']);
check('BP text flagged', rowToRecords({ ...child, bp: 'normal' }, shared).problems.length, 1);

const all = mapCamp([
  { ...child, height: '120' },
  { childId: 'c2', childName: 'Ravi' },
  { childId: 'c3', childName: 'Meena', weight: '900' },
  { childId: 'c4', childName: 'Kiran', eye: 'Squint', hb: '10' }
], shared);
check('camp counts', [all.rows, all.growth.length, all.health.length], [2, 2, 1]);
check('camp invalid', all.invalid, [{ index: 2, name: 'Meena', problems: ['Weight (kg) should be between 2 and 150'] }]);

if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('All camp mapping checks passed');

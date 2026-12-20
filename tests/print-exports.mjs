// Tests for js/print/printExports.js: masking, the three documents, period filtering.
import { maskId, childProfileHTML, emergencyCardHTML, doctorSummaryHTML, emergencyContacts, inPeriod } from '../js/print/printExports.js';

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

check('maskId keeps last 4', maskId('123456789012') === '••••••••9012');
check('maskId on an already masked value', maskId('••••••••9012') === '••••••••9012');
check('maskId short value hides all', maskId('123') === '••••' && maskId('') === '');

const person = { id: 'C1', name: 'Asha <b>', dob: '2018-03-02', blood: 'O+', allergies: 'Penicillin', medicalConditions: 'Asthma', medications: 'Salbutamol',
  idNumber: '123456789012', emergencyContact: 'Meena', emergencyPhone: '9876543210',
  insurance: [{ insurer: 'PM-JAY', number: 'PMJAY99887766', startDate: '2026-01-01', expiryDate: '2026-12-31' }] };
const growth = [{ date: '2026-11-01', height: 120, weight: 22, prescription: 'Syrup X', doctorName: 'Dr Rao' }, { date: '2025-01-01', weight: 18 }];
const healthRecs = [{ date: '2026-10-10', hemoglobin: 12, labResults: [{ name: 'Glucose', value: 90, unit: 'mg/dL' }] }, { date: '2024-01-01', hemoglobin: 10 }];
const base = { person, growth, healthRecs, medicines: [], docs: [{ name: 'Report.pdf' }], vaccinations: [{ label: 'BCG', vaccine: 'BCG', status: 'done', doneOn: '2018-03-03' }], today: '2026-12-11' };

const profile = childProfileHTML(base);
check('profile masks Aadhaar', !profile.includes('123456789012') && profile.includes('9012'));
check('profile masks insurance', !profile.includes('PMJAY99887766') && profile.includes('7766'));
check('profile escapes names', !profile.includes('<b>') && profile.includes('Asha &lt;b&gt;'));
check('profile lists all sections', ['Checkups', 'Growth', 'Blood tests', 'Vaccinations', 'Insurance', 'Documents on file'].every(s => profile.includes(s)));
check('profile has no inline handlers or styles', !/ on\w+=|style=|<script/i.test(profile));

const card = emergencyCardHTML({ person, emergency: [{ name: 'Meena', phone: '98765 43210', relation: 'Aunt' }, { name: 'Other', phone: '111', personId: 'C2' }], medicines: [], today: '2026-12-11' });
check('card shows blood group, allergies, medicines, conditions', ['O+', 'Penicillin', 'Salbutamol', 'Asthma'].every(s => card.includes(s)));
check('card has no Aadhaar or insurance', !card.includes('9012') && !card.includes('7766'));
const contacts = emergencyContacts(person, [{ name: 'Meena', phone: '98765 43210' }, { name: 'Other', phone: '111', personId: 'C2' }]);
check('contacts dedupe by phone and skip other people', contacts.length === 1 && contacts[0].name === 'Meena', JSON.stringify(contacts));
check('card without contacts says so', emergencyCardHTML({ person: { name: 'X' }, today: '2026-12-11' }).includes('No emergency contact saved'));

check('inPeriod filters by date', inPeriod(growth, '2026-01-01', '2026-12-31').length === 1);
const sum = doctorSummaryHTML({ ...base, from: '2026-01-01', to: '2026-12-11' });
check('summary keeps recent items only', sum.includes('Syrup X') && sum.includes('Glucose') && !sum.includes('2024') && !sum.includes('1 Jan 2025'));
check('summary has no ID numbers', !sum.includes('9012') && !sum.includes('7766'));
check('empty period says so', doctorSummaryHTML({ ...base, from: '2020-01-01', to: '2020-02-01' }).includes('No checkups in this period'));

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('All print export tests passed');

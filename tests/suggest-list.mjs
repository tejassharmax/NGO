/** What a family is offered while typing medical conditions and allergies. Run: node --test tests/suggest-list.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { lastItem, couldMean } from '../js/ui/combobox.js';
import { CONDITIONS, ALLERGIES } from '../js/health/conditions.js';

const offered = (typed, list = CONDITIONS) => list.filter(name => couldMean(typed, name));

test('only the last thing typed is looked up', () => {
  assert.deepEqual(lastItem('Asthma, diab'), ['Asthma,', 'diab']);
  assert.deepEqual(lastItem('Asthma\nGout'), ['Asthma\n', 'Gout']);
  assert.deepEqual(lastItem('dia'), ['', 'dia']);
  assert.deepEqual(lastItem('Asthma, '), ['Asthma,', '']);
});

test('a misspelt condition still finds its name', () => {
  assert.ok(offered('diabtes').includes('Diabetes'));
  assert.ok(offered('astma').includes('Asthma'));
  assert.ok(offered('hypertenshun').includes('High blood pressure (hypertension)'));
  assert.ok(offered('thyriod').includes('Thyroid disorder'));
  assert.ok(offered('blood presure').includes('High blood pressure (hypertension)'));
  assert.deepEqual(offered('cancr'), ['Cancer'], 'not Pancreatitis');
  assert.ok(offered('penicilin', ALLERGIES).includes('Penicillin'));
  assert.ok(offered('penut', ALLERGIES).includes('Peanuts'));
});

test('something else is left as typed', () => {
  assert.deepEqual(offered('Fever'), []);
  assert.deepEqual(offered('Fractured wrist'), []);
  // Enter takes the first one offered, so a near miss here would be saved as the wrong illness.
  ['Cold', 'Ear', 'Tension', 'Typhoid', 'Diabetes 2', 'मधुमेह'].forEach(typed => assert.deepEqual(offered(typed), [], typed));
});

test('no name holds a comma, which would split it in two', () => {
  assert.deepEqual([...CONDITIONS, ...ALLERGIES].filter(n => n.includes(',')), []);
});

// Ask Ayusha on a family's own Gemini key: which key each space uses, the key
// check, and that calls to Gemini carry the space's key (js/server/assistant/agent.js).
// fetch is replaced with a stand-in: nothing here calls Google.
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const agent = require('../js/server/assistant/agent.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

process.env.ASSISTANT_ENABLED = 'true';
process.env.GEMINI_API_KEY = 'shared-test-key-000000000000';
process.env.ASSISTANT_SPACES = 'test-family, test-sandbox';

const own = 'family-own-key-111111111111111';
let a = agent.accessFor({ slug: 'sharma-family', isFamily: true, ownKey: own });
check('a family with its own key uses it', a.enabled && a.key === own && a.source === 'own' && a.canConnect);
a = agent.accessFor({ slug: 'sharma-family', isFamily: true, ownKey: null });
check('a family without a key is off but may connect one', !a.enabled && a.canConnect && a.key === null);
a = agent.accessFor({ slug: 'ayusha-nilayam', isFamily: false, ownKey: own });
check('a children\'s home stays off even with a key stored', !a.enabled && !a.canConnect && a.key === null);
a = agent.accessFor({ slug: 'test-sandbox', isFamily: false, ownKey: null });
check('a listed test space uses the shared key', a.enabled && a.source === 'shared' && a.key === process.env.GEMINI_API_KEY);
a = agent.accessFor({ slug: 'test-family', isFamily: true, ownKey: own });
check('a listed space with its own key prefers its own', a.key === own && a.source === 'own');
a = agent.accessFor({ slug: 'TEST-SANDBOX', isFamily: false });
check('space names are matched without case', a.enabled);

process.env.ASSISTANT_SPACES = '';
a = agent.accessFor({ slug: 'ayusha-nilayam', isFamily: false });
check('with no list, the shared key is used nowhere', !a.enabled && a.key === null);

process.env.ASSISTANT_ENABLED = 'false';
a = agent.accessFor({ slug: 'sharma-family', isFamily: true, ownKey: own });
check('the master switch turns every space off', !a.enabled && !a.canConnect && a.key === null);
process.env.ASSISTANT_ENABLED = 'true';

// The key check lists models with the key and reads Google's answer.
const calls = [];
const respond = (status, body = {}) => async (url, init) => {
  calls.push({ url: String(url), key: init && init.headers && init.headers['x-goog-api-key'], body: init && init.body });
  return { ok: status === 200, status, json: async () => body };
};
globalThis.fetch = respond(200, { models: [] });
check('a working key is accepted', (await agent.checkKey('good-key-22222222222222')).ok === true);
check('the key is sent in a header, never in the URL', calls[0].key === 'good-key-22222222222222' && !calls[0].url.includes('good-key'));
globalThis.fetch = respond(400, { error: { message: 'API key not valid' } });
let r = await agent.checkKey('bad-key-33333333333333');
check('a key Google rejects is reported as invalid', r.ok === false && r.reason === 'invalid');
globalThis.fetch = respond(503);
r = await agent.checkKey('any-key-44444444444444');
check('Google down is reported as unreachable, not invalid', r.ok === false && r.reason === 'unreachable');
globalThis.fetch = async () => { throw new Error('offline'); };
r = await agent.checkKey('any-key-55555555555555');
check('no network is reported as unreachable', r.ok === false && r.reason === 'unreachable');

// ask() sends the space's key to Gemini.
calls.length = 0;
globalThis.fetch = respond(200, { candidates: [{ content: { parts: [{ text: 'Kavya Menon (CH-1): 12.8 g/dL. Sources: Blood Test Reports' }] } }] });
const answer = await agent.ask('Test Space', { blocks: [{ id: 'blood', title: 'Blood Test Reports', text: 'x' }], children: [{ id: 'CH-1', name: 'Kavya Menon' }] }, [{ role: 'user', text: 'Hb?' }], own);
check('ask() calls Gemini with the space\'s key', calls.length === 1 && calls[0].key === own);
check('the key is not in the request body', !String(calls[0].body).includes(own));
check('the answer and the people it names come back', /12\.8/.test(answer.answer) && answer.refs.length === 1);
let threw = false;
try { await agent.ask('Test Space', { blocks: [], children: [] }, [{ role: 'user', text: 'x' }], null); } catch (e) { threw = true; }
check('ask() refuses to run without a key', threw);

// A slow model: the question moves straight to the last (fastest) model.
const models = [agent.MODEL, ...agent.FALLBACK_MODELS];
const tried = [];
const slowFirst = async (model, body, key, ms) => {
  tried.push([model, ms]);
  if (model === agent.MODEL) throw Object.assign(new Error('slow'), { slow: true });
  return { ok: model };
};
const state = {};
const out = await agent.callGemini({}, state, 'k', { budgetMs: 55000, mainMs: 25000, call: slowFirst });
check('after a slow main model, the fastest model answers', out.ok === models[models.length - 1] && state.model === out.ok, JSON.stringify(tried));
check('only two models are tried', tried.length === 2, JSON.stringify(tried));
check('the main model gets at most 25 s', tried[0][1] <= 25000);
check('the fastest model gets the time that is left', tried[1][1] > 25000 && tried[1][1] <= 55000, String(tried[1][1]));

let slowErr = null;
try { await agent.callGemini({}, {}, 'k', { call: async () => { throw Object.assign(new Error('slow'), { slow: true }); } }); } catch (e) { slowErr = e; }
check('when every model is slow, the error says so', slowErr && slowErr.slow === true);

const busyTried = [];
await agent.callGemini({}, {}, 'k', { call: async (model) => { busyTried.push(model); if (busyTried.length === 1) throw Object.assign(new Error('x per day'), { busy: true, retryable: false }); return {}; } });
check('a used-up model still moves to the next model in order', busyTried[1] === models[1], JSON.stringify(busyTried));

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

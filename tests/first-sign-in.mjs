// The browser's sign-in (js/core/auth.js): who gets a new family space, and who must not.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const t = globalThis.t = { users: {}, session: null, posts: [], reply: null, signedOut: 0 };
const stubs = {
  'firebase-config.js': 'export const auth={},googleProvider={}',
  'firebase/auth': 'export const signInWithPopup=async()=>({user:{uid:"u",email:t.email,displayName:"Asha Rao",getIdToken:async()=>"tok"}}),signOut=async()=>{t.signedOut++}',
  'firestore.js': 'export const getAuthorizedUser=async e=>t.users[e]?.active?t.users[e]:null',
  'session.js': 'export const saveSession=s=>{t.session=s},clearSession=()=>{t.session=null}',
  'modal.js': 'export const modal=()=>{},closeModal=()=>{}', 'toast.js': 'export const toast=()=>{}', 'utils.js': 'export const escapeHTML=s=>s,icon=()=>""',
  'apiClient.js': 'export const apiFetch=()=>{}', 'space.js': 'export const rememberSpaceType=()=>{},spaceName=()=>""'
};
const name = spec => spec.startsWith('.') ? spec.split('/').pop() : spec;
registerHooks({ resolve: (spec, ctx, next) => stubs[name(spec)] ? { url: `data:text/javascript,${encodeURIComponent(stubs[name(spec)])}`, shortCircuit: true } : next(spec, ctx) });
const kept = new Map();
globalThis.sessionStorage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) };
globalThis.fetch = async (path, { body }) => { t.posts.push([path, body]); const r = t.reply(); return { status: r.status, json: async () => r.body || {} }; };
const { loginWithGoogle } = await import('../js/core/auth.js');
const signIn = email => { Object.assign(t, { email, session: null, posts: [], signedOut: 0 }); return loginWithGoogle(); };

t.reply = () => { t.users[t.email] = { active: true, ngo: 'Asha Rao Family', role: 'Admin' }; return { status: 201 }; };
assert.equal((await signIn('new@x.com')).success, true);
assert.deepEqual(t.posts, [['/api/signup', '{}']]);
assert.equal(t.session.ngo, 'Asha Rao Family');
assert.equal((await signIn('new@x.com')).success, true);
assert.equal(t.posts.length, 0);
console.log('PASS a new account gets its space once, in the same sign-in');

t.users['staff@home.org'] = { active: true, ngo: 'Ayusha Nilayam', role: 'Staff' };
await signIn('staff@home.org');
assert.deepEqual([t.posts.length, t.session.ngo, t.session.role], [0, 'Ayusha Nilayam', 'Staff']);
console.log('PASS home staff go to their home, as before');

t.reply = () => ({ status: 409, body: { error: 'This Google account already has a space.' } });
let r = await signIn('left@home.org');
assert.deepEqual([r.success, r.signupError, t.session, t.signedOut], [false, 'This Google account already has a space.', null, 1]);
console.log('PASS a switched-off account stays out');

const families = [{ name: 'Asha Rao Family', label: 'The Raos' }];
t.reply = () => ({ status: 409, body: { error: 'You are on a list.', code: 'listed', families } });
r = await signIn('son@x.com');
assert.deepEqual([r.success, r.families, r.signupToken, t.session], [false, families, 'tok', null]);
console.log('PASS someone on a family\'s list is asked where to go, with no space made first');

kept.set('ayusha_invite_code', 'K7QM-3XPA');
r = await signIn('invited@x.com');
assert.deepEqual([r.success, r.signupError, r.signupToken, t.posts.length], [false, '', 'tok', 0]);
console.log('PASS someone with an invite code is asked to use it, with no space made first');

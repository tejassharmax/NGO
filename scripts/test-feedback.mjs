// Feedback from testers (js/server/feedbackStore.js): what is kept, and that
// nothing the browser sends can set who it is from or other stored fields.
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { cleanFeedback, MAX_MESSAGE } = require('../js/server/feedbackStore.js');

let failed = 0;
function check(name, ok, detail) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}

const ok = cleanFeedback({ type: 'bug', message: '  The upload button does nothing  ', context: { route: '#/documents', version: '3.22.0', viewport: '390x844', lastError: 'TypeError: x is undefined' } });
check('a message is kept, trimmed', ok.message === 'The upload button does nothing');
check('the type is kept', ok.type === 'bug');
check('the page, version, screen and last error are kept', ok.context.route === '#/documents' && ok.context.version === '3.22.0' && ok.context.viewport === '390x844' && /TypeError/.test(ok.context.lastError));
check('an empty message is refused', !!cleanFeedback({ message: '   ' }).error && !!cleanFeedback(null).error);
check('an unknown type becomes "other"', cleanFeedback({ type: 'drop table', message: 'x' }).type === 'other');
check('a long message is cut to the limit', cleanFeedback({ message: 'a'.repeat(MAX_MESSAGE + 500) }).message.length === MAX_MESSAGE);
const sneaky = cleanFeedback({ message: 'x', email: 'someone@else.com', space: 'other-family', status: 'done', context: { route: '#/', email: 'a@b.c', records: '[...]', userAgent: 'u'.repeat(1000) } });
check('who sent it and the space cannot come from the browser', !('email' in sneaky) && !('space' in sneaky) && !('status' in sneaky));
check('only known context fields are kept', !('email' in sneaky.context) && !('records' in sneaky.context));
check('each context value is cut to 300 characters', sneaky.context.userAgent.length === 300);
check('objects in the context are dropped, not stored', !('route' in cleanFeedback({ message: 'x', context: { route: { a: 1 } } }).context));

if (failed) { console.log(`\n${failed} failing`); process.exit(1); }
console.log('\nAll passing');

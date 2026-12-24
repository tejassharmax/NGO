/**
 * reportPerson.js
 * Who a lab report is for: the name, age, sex and (rarely) date of birth
 * printed in its header, and which family member that is (US-ONB-605).
 *
 * Most Indian lab reports print age, not date of birth ("Age/Sex : 42 Y / M"),
 * so a new member made from a report usually has an age only, and the person
 * is asked for the date of birth. Nothing here saves anything: the upload
 * dialog shows what was read and the person confirms each match.
 */

import { editDistance } from '../core/utils.js';

const HONORIFIC = /^(?:mr|mrs|ms|miss|master|mstr|baby|b\/o|dr|smt|shri|sri|kum|kumari|km|md|mx)\.?\s+/i;

/** Words that end a name on the same line: the next label in the header. */
const NEXT_LABEL = /\s{2,}|\s+(?=(?:age|sex|gender|ref(?:erred)?\.?(?:\s+by)?|lab\s*no|uhid|reg(?:istration)?\.?\s*(?:no|id|date)?|sample|d\.?o\.?b|date|collected|received|reported|id\b|patient\s*id|mobile|phone|visit|client|centre|center|bill)\b\s*[:\-./])/i;

const NAME_LABEL = /(?:^|\s)(?:patient(?:'s)?\s*name|name\s+of\s+(?:the\s+)?patient|patient|name)\s*[:\-]\s*(.+)$/i;

function titleCase(text) {
  return text.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

/** A name as printed, cleaned; '' when it does not look like a person's name. */
export function cleanName(raw) {
  let name = String(raw || '').split(NEXT_LABEL)[0];
  name = name.replace(/\(.*$/, '').replace(/[,;|]+.*$/, '').trim();
  while (HONORIFIC.test(name)) name = name.replace(HONORIFIC, '');
  name = name.replace(/\.+$/, '').replace(/\s+/g, ' ').trim();
  if (!/^[\p{L}][\p{L} .'-]*$/u.test(name)) return '';
  const words = name.split(' ').filter(Boolean);
  if (words.length > 5 || name.replace(/[^\p{L}]/gu, '').length < 3 || name.length > 60) return '';
  if (/^(?:self|na|n\/a|unknown|test|report|sample)$/i.test(name)) return '';
  return name === name.toUpperCase() || name === name.toLowerCase() ? titleCase(name) : name;
}

function sexFrom(token) {
  const t = String(token || '').trim().toLowerCase();
  if (/^(?:m|male)\b/.test(t)) return 'Male';
  if (/^(?:f|female)\b/.test(t)) return 'Female';
  return '';
}

/** "12/03/1980", "12-03-1980", "1980-03-12" → "1980-03-12", or ''. */
function isoDate(text) {
  let m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(text);
  if (m) return valid(+m[3], +m[2], +m[1]);
  return '';
}

function valid(y, mo, d) {
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCDate() !== d || date > new Date()) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Read the patient's details from a report's text. Only the top of the report
 * is searched, where the header is.
 * @param {string} text the report text, one printed line per line
 * @returns {{name: string, age: number|null, sex: string, dob: string}}
 */
export function readPerson(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/\t/g, '  ').trim()).filter(Boolean).slice(0, 40);
  const person = { name: '', age: null, sex: '', dob: '' };

  for (const line of lines) {
    if (!person.name) {
      const m = NAME_LABEL.exec(line);
      if (m && !/^(?:of|id|no)\b/i.test(m[1])) person.name = cleanName(m[1]);
    }
    if (person.age === null) {
      // "Age/Sex : 42 Y / M", "Age : 42 Years", "Age/Gender: 42Y/Female", "(35Y/M)"
      const m = /\bage\b[^:\d]{0,12}[:\-]?\s*(\d{1,3})\s*(?:y(?:ea)?r?s?|yrs?)?\b(?:\s*\d{1,2}\s*m(?:onths?)?)?(?:\s*[\/,]\s*(male|female|m|f)\b)?/i.exec(line)
        || /\((\d{1,3})\s*y(?:rs?|ears?)?\s*\/\s*(male|female|m|f)\)/i.exec(line);
      if (m && +m[1] > 0 && +m[1] < 120) {
        person.age = +m[1];
        if (!person.sex && m[2]) person.sex = sexFrom(m[2]);
      }
    }
    if (!person.sex) {
      const m = /\b(?:sex|gender)\b[^:]{0,6}[:\-]\s*(?:\d{1,3}\s*y\w*\s*\/\s*)?(male|female|m|f)\b/i.exec(line);
      if (m) person.sex = sexFrom(m[1]);
    }
    if (!person.dob) {
      const m = /\b(?:d\.?o\.?b\.?|date\s+of\s+birth|birth\s*date)\b\s*[:\-]?\s*(.{6,12})/i.exec(line);
      if (m) person.dob = isoDate(m[1]);
    }
  }
  return person;
}

/** A name reduced for comparing: lower case, no honorifics or punctuation. */
export function nameKey(name) {
  let n = String(name || '').toLowerCase().replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  while (HONORIFIC.test(n + ' ') && HONORIFIC.exec(n + ' ')[0].trim() !== n) n = n.replace(HONORIFIC, '');
  return n;
}

/**
 * The family member a report belongs to, if any.
 * 'exact': the same name. 'close': the same words in another order, or the
 * same first name with one name a shorter form of the other ("Asha" and
 * "Asha Pandya"), and only when one member fits. Anything less is no match,
 * so the person chooses.
 * @param {{name: string}} person from readPerson
 * @param {Array<{id: string, name: string}>} members
 * @returns {{member: object, how: 'exact'|'close'} | null}
 */
export function matchMember(person, members) {
  const key = nameKey(person && person.name);
  if (!key) return null;
  const list = Array.isArray(members) ? members : [];
  const exact = list.filter(m => nameKey(m.name) === key);
  if (exact.length === 1) return { member: exact[0], how: 'exact' };
  if (exact.length > 1) return null;

  const words = key.split(' ');
  const sorted = [...words].sort().join(' ');
  const close = list.filter(m => {
    const other = nameKey(m.name).split(' ').filter(Boolean);
    if (!other.length) return false;
    if ([...other].sort().join(' ') === sorted) return true;
    if (other[0] !== words[0]) return false;
    const [short, long] = other.length < words.length ? [other, words] : [words, other];
    return short.length < long.length && short.every(w => long.includes(w));
  });
  return close.length === 1 ? { member: close[0], how: 'close' } : null;
}

/** The name printed on a report when it is not this person's, give or take two letters misread. */
export function otherName(text, name) {
  const person = readPerson(text);
  if (!person.name || !name || matchMember(person, [{ id: '', name }])) return '';
  return editDistance(nameKey(person.name), nameKey(name)) > 2 ? person.name : '';
}

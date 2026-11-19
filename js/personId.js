/**
 * personId.js
 * IDs for new people: FM-1234 for a family member, CH-1234 for a child in a
 * children's home (Anirudh, 19 Nov 2026). Existing IDs are never changed here.
 */

/**
 * Old demo IDs the app removes on every load (app.js, MOCK_IDS). A new person
 * must never get one, or their record would be removed with the demo data.
 */
export const RESERVED_IDS = ['CH-1025', 'CH-1026', 'CH-1027', 'CH-1028', 'CH-1029', 'CH-1001', 'CH-1002', 'CH-1461', 'CH-3923', 'CH-3136', 'CH-8372', 'CH-3938', 'CH-1079'];

export function idPrefix(isFamily) {
  return isFamily ? 'FM' : 'CH';
}

/**
 * A new ID not used by anyone in the space.
 * @param {Iterable<string>} existingIds
 * @param {{family?: boolean, random?: () => number}} [options]
 */
export function newPersonId(existingIds, { family = false, random = Math.random } = {}) {
  const prefix = idPrefix(family);
  const taken = new Set([...existingIds, ...RESERVED_IDS]);
  for (let attempt = 0; attempt < 50; attempt++) {
    const id = `${prefix}-${1000 + Math.floor(random() * 9000)}`;
    if (!taken.has(id)) return id;
  }
  // The four-digit numbers are nearly used up: fall back to a longer number.
  let id = `${prefix}-${Date.now().toString().slice(-7)}`;
  while (taken.has(id)) id = `${prefix}-${Number(id.slice(3)) + 1}`;
  return id;
}

/**
 * partners.js
 * Partner (affiliate) links shown in the family space.
 *
 * The affiliate URL comes from Anirudh. Leave `url` empty and `enabled` false
 * until the partner agreement and tracking link are in place: no partner card
 * is shown while either is missing. Links must carry no health data or user
 * information in the URL.
 */

export const PARTNERS = {
  orangeHealth: {
    name: 'Orange Health',
    url: '',
    enabled: false,
  },
};

/** A partner is live only when it is enabled and has a link. */
export function activePartners() {
  return Object.values(PARTNERS).filter(p => p.enabled && p.url);
}

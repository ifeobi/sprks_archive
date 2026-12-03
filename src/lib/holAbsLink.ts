/* Shared Hol-Abs link rules — ONE source of truth used by:
 *  - the client repo (validate a link BEFORE it's stored team-wide, so one
 *    operator's typo can't point the whole team's feed at a bad host),
 *  - the server proxy (/api/hol-abs — host allow-list on the resolved link),
 *  - the feed module.
 * Pure (no client/server directive) so both bundles can import it and never
 * drift apart on what counts as a valid published iCloud link.
 */

/** The singleton integration_connections row that holds the team feed link. */
export const HOL_ABS_FEED_ROW_ID = "conn-hol-abs-feed";
export const HOL_ABS_FEED_CATALOG_ID = "hol-abs-feed";
/** Legacy per-browser key — retired; cleared on load, never promoted. */
export const HOL_ABS_LEGACY_URL_KEY = "sprks.hol-abs.url.v1";

/** webcal:// → https:// (iCloud publishes as webcal but it's plain https). */
export function normalizeIcloudLink(raw: string): string {
  const s = raw.trim();
  return s.startsWith("webcal://") ? "https://" + s.slice("webcal://".length) : s;
}

/** https on an Apple host — the only thing the proxy will fetch (no SSRF). */
export function isAllowedIcloudUrl(u: URL): boolean {
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  return h.endsWith("icloud.com") || h.endsWith("me.com") || h.endsWith("apple.com");
}

/** Validate a raw user-entered link (webcal:// or https://) before storing it.
 *  Rejects typos / non-iCloud / non-published links at the source. */
export function isPublishedIcloudLink(raw: string): boolean {
  try {
    return isAllowedIcloudUrl(new URL(normalizeIcloudLink(raw)));
  } catch {
    return false;
  }
}

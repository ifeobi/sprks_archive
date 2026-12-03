/* The ONE writer of document.title.
 *
 * Before this module SPRKS had zero document.title writers (audited 2026-08-02)
 * — the title came from the Next metadata and never moved. A live signal now
 * needs it: an inbound call must be visible on a background tab, where the tab
 * label is the only pixel the operator can see.
 *
 * Keeping it to a single module is the whole point. Two independent writers
 * cannot restore each other's title: the second one captures the FIRST one's
 * badge as "the original" and restores that when it clears, so the tab is left
 * reading "📞 +32… — SPRKS" long after the call ended. Every future badge
 * (unread count, ringing chat) goes through here.
 *
 * SSR-safe: every access is typeof-guarded and a no-op on the server. */

/** The title we last wrote, so we can tell our own badge from someone else's. */
let written: string | null = null;
/** The title as it was before the badge went on. */
let base: string | null = null;

function doc(): Document | null {
  return typeof document === "undefined" ? null : document;
}

/** Replace the tab title with `text` until clearTitleBadge(). The first call
 *  remembers the current title; repeat calls only re-write the badge. */
export function setTitleBadge(text: string): void {
  const d = doc();
  if (!d) return;
  if (written === null) base = d.title;
  if (d.title === text) {
    written = text;
    return;
  }
  d.title = text;
  written = text;
}

/** Put the tab title back exactly as it was.
 *
 *  If something else changed the title while our badge was up (a route change
 *  writing its own metadata title), that newer title is the truth — we drop our
 *  state and leave it alone rather than reviving a stale one. */
export function clearTitleBadge(): void {
  const d = doc();
  if (!d) {
    written = null;
    base = null;
    return;
  }
  if (written !== null && d.title === written && base !== null) d.title = base;
  written = null;
  base = null;
}

/** The badge currently applied by this module, or null. */
export function currentTitleBadge(): string | null {
  return written;
}

/* Internal-only gate for the weekly Rapaport price-list robot.
 *
 * This whole feature exists ONLY in our own SPRKS instance. When SPRKS is sold
 * as a product it must leave NO user-facing trace — no menu entry, no contact
 * field, no help/search copy, no working routes.
 *
 *  - `priceListInternalEnabled()` is the CLIENT / RENDER-time visibility gate.
 *    It reads NEXT_PUBLIC_SPRKS_INTERNAL (build-time inlined) and — because that
 *    flag proved unreliable to inline on our Coolify host — also falls back to
 *    our own *.sprks.net domains at runtime. Call it ONLY during render (where
 *    `window` exists); a module-load gate evaluates too early and fails. Used by
 *    settingsAccess (Settings hub + drawers) and the Spotlight searchIndex to
 *    hide the row on a sold product build (customer domain).
 *  - `serverInternalEnabled()` reads the server-only SPRKS_INTERNAL and gates
 *    the API routes + the weekly cron (they 404 / no-op when unset), so the
 *    feature is inert even if someone hand-crafts a request in a product deploy.
 *
 * The flags are set ONLY in our internal deployment's environment.
 */

/* Local development always shows it (it's our repo); a PRODUCTION build is
 * fail-CLOSED — the feature is present only where we explicitly opt in with the
 * flag, so a customer's fresh deploy (no flag) has no trace of it. In a product
 * build NODE_ENV is "production" and the flag is unset, so BOTH branches fold to
 * false at build time → the gated UI dead-strips out of the bundle. */
export function priceListInternalEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_SPRKS_INTERNAL === "1") return true;
  if (process.env.NODE_ENV === "development") return true;
  /* Build-time inlining of NEXT_PUBLIC_SPRKS_INTERNAL proved unreliable on our
     Coolify host — the flag is set (build-time, value "1") but not fed to the
     actual `next build`, so the whole gated UI was stripping out of
     dev.sprks.net and the section never appeared. Fall back to our OWN domains
     at runtime: the section is reliably visible on *.sprks.net, while a
     customer's deploy (their own domain, flag unset) still hides it. This trades
     the strict dead-strip for reliable visibility on our side; re-tighten once
     the host reliably inlines the build flag. */
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (/(^|\.)sprks\.net$/i.test(host)) return true;
  }
  return false;
}

export function serverInternalEnabled(): boolean {
  /* SERVER-ONLY flag — deliberately does NOT read NEXT_PUBLIC_SPRKS_INTERNAL.
     The public flag is build-time-inlined and would let the routes/cron run in
     any deploy that ships the UI gate, defeating the server-side wall. The UI
     dead-strip keeps using the NEXT_PUBLIC flag (priceListInternalEnabled). */
  return process.env.SPRKS_INTERNAL === "1" || process.env.NODE_ENV === "development";
}

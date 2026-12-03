/* requestOrigin — the public, browser-facing origin of an incoming request.
 *
 * Resolves the origin the BROWSER actually used, NOT `new URL(req.url).origin`.
 *
 * Why: behind Coolify's Traefik proxy the request reaches the Next.js container
 * as `localhost:3000`, so `req.url` yields a `localhost` origin. Anything we then
 * hand back to the browser built on that origin — an OAuth post-consent redirect,
 * a Supabase invite / reset-password email's `redirectTo`, any emailed link —
 * points at a dead `https://localhost:3000/…` page instead of dev.sprks.net /
 * sprks.net. Traefik preserves the real host in `x-forwarded-host` (and the
 * scheme in `x-forwarded-proto`) when it rewrites the upstream `Host`, so we
 * prefer those, fall back to the `Host` header, then to the parsed request URL
 * (the plain `npm run dev` local case, where no proxy headers exist). Pure.
 *
 * Trust model: only Traefik can reach this app and it host-routes on the real
 * domain, so a client-forged `x-forwarded-host` can't arrive here — the same
 * proxy trust the previous `req.url` origin already depended on.
 */
export function requestOrigin(req: Request): string {
  const reqUrl = new URL(req.url);
  // Forwarded headers can be a comma-separated chain; the first value is the
  // original client-facing one.
  const first = (v: string | null) => (v ?? "").split(",")[0]?.trim() ?? "";
  const fwdHost = first(req.headers.get("x-forwarded-host"));
  const fwdProto = first(req.headers.get("x-forwarded-proto"));
  const host = fwdHost || first(req.headers.get("host")) || reqUrl.host;
  // Couple the scheme to the host's source: when the host came from the proxy's
  // x-forwarded-host, the scheme must come from the proxy too — default to
  // `https`, NOT the internal upstream scheme (the localhost:3000 hop is plain
  // http). Otherwise a forwarded public host could be paired with an `http`
  // origin in an emailed link to an HTTPS-only domain. Only with no forwarded
  // host (plain local `npm run dev`) do we trust reqUrl's own scheme.
  const proto =
    fwdProto || (fwdHost ? "https" : reqUrl.protocol.replace(/:$/, "")) || "https";
  return `${proto}://${host}`;
}

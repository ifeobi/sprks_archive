/* liveSendOrigin — the ONE source of truth for "may a real message physically
 * leave from this running instance?".
 *
 * WHY THIS EXISTS (2026-07-14): a local `npm run dev` instance (and an AI verifying
 * a send feature end-to-end) enqueued a REAL WhatsApp that a live connected line
 * transmitted — because the send paths had no notion of "this is a test/local
 * instance". A real client invite ALWAYS carries a publicly-reachable link (the
 * portal origin); a localhost / private-LAN / unset origin means the link is
 * unreachable to any recipient, so a send from there is BY DEFINITION a test and
 * must never touch the wire.
 *
 * This module is deliberately dependency-free and carries NO "use client" /
 * "server-only" directive so BOTH the browser send funnels and the server-only
 * contact-check twin can import the exact same rule. Fail CLOSED: anything we can't
 * confidently classify as a real public host is treated as NOT live (→ suppressed).
 */

/** Reduce a full origin/URL or a bare host[:port] to a lowercase hostname. */
function toHost(originOrHost: string): string {
  let raw = (originOrHost || "").trim().toLowerCase();
  if (!raw) return "";
  if (raw.includes("://")) {
    try {
      raw = new URL(raw).hostname.toLowerCase(); // e.g. "[::1]" for ipv6
    } catch {
      return "";
    }
  }
  // Bracketed IPv6 literal, with an optional :port — "[::1]" / "[::1]:3000" → "::1".
  const bracket = raw.match(/^\[([^\]]+)\]/);
  if (bracket) {
    raw = bracket[1];
  } else if ((raw.match(/:/g) || []).length === 1) {
    // host:port (a single colon) — strip the port; never for a raw ipv6 literal.
    raw = raw.replace(/:\d+$/, "");
  }
  // Strip trailing dot(s) so an absolute FQDN ("localhost." / "app.local." /
  // "dev.sprks.net.") classifies exactly like its bare form — else a trailing-dot
  // hostname would slip past the local-name checks and read as live.
  raw = raw.replace(/\.+$/, "");
  return raw;
}

/** IPv4 loopback / RFC-1918 private / link-local, matched as a leading-label
 *  prefix (a host whose FIRST label is literally such an octet is treated as
 *  non-routable — mirrors the module's fail-closed stance, same as the existing
 *  range checks). Also reused to classify the embedded v4 of an IPv4-mapped IPv6
 *  literal (::ffff:10.0.0.5), which would otherwise survive the "IP literal" gate. */
function isNonRoutableV4(h: string): boolean {
  return (
    /^127\./.test(h) || // loopback
    /^10\./.test(h) || // private A
    /^192\.168\./.test(h) || // private C
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) || // private B (172.16–31)
    /^169\.254\./.test(h) || // link-local
    // CGNAT 100.64.0.0/10 (100.64–100.127) — Tailscale / carrier-grade NAT. A local
    // instance reached over a tailnet address is NOT a public deployment; without this
    // it slipped past to the dotted-host "looks public" test and read as live.
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    /^0\./.test(h) || // "this network" 0.0.0.0/8
    /^198\.1[89]\./.test(h) || // benchmarking 198.18.0.0/15
    /^192\.0\.2\./.test(h) || // TEST-NET-1 documentation
    /^198\.51\.100\./.test(h) || // TEST-NET-2 documentation
    /^203\.0\.113\./.test(h) || // TEST-NET-3 documentation
    /^(22[4-9]|23\d|24\d|25[0-5])\./.test(h) // multicast 224/4 + reserved 240/4 (incl. 255.255.255.255)
  );
}

/**
 * True ONLY when `originOrHost` is a real, publicly-reachable host — the only
 * context in which a real outbound message may be transmitted. Localhost, loopback,
 * private-LAN, link-local, reserved test TLDs, and empty/unparseable inputs all
 * return false (→ the caller must NOT transmit).
 *
 * A public production host (dev.sprks.net, sprks.net, worker.sprks.net, any real
 * domain) returns true, so real sends are completely unaffected.
 */
export function isLiveSendHost(originOrHost: string): boolean {
  const host = toHost(originOrHost);
  if (!host) return false;
  // A real hostname never contains whitespace — reject junk input, fail closed.
  if (/\s/.test(host)) return false;

  // Explicit loopback / local names.
  if (host === "localhost" || host === "0.0.0.0" || host === "::1") return false;
  if (
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".test") ||
    host.endsWith(".example") ||
    host.endsWith(".invalid") ||
    // Private / reserved DNS aliases — never publicly delegated. `.internal` covers
    // Docker/K8s (host.docker.internal, gateway.docker.internal, kubernetes.docker
    // .internal); the rest are common corp/LAN zones. A send from any of these is a
    // local/private instance, not a real deployment.
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".intranet") ||
    host.endsWith(".corp") ||
    host.endsWith(".home.arpa")
  ) {
    return false;
  }

  // IPv4 loopback + RFC-1918 private + link-local ranges.
  if (isNonRoutableV4(host)) return false;

  // IPv6 loopback / unspecified / unique-local / link-local (best-effort; the
  // explicit names above already caught ::1). fc00::/7 (fc,fd) + fe80::/10.
  if (host === "::" || host === "::0") return false; // unspecified — the "[::]" bind-all
  if (/^f[cd][0-9a-f]*:/.test(host)) return false;
  if (/^fe[89ab][0-9a-f]*:/.test(host)) return false;
  // IPv4-mapped IPv6 (::ffff:127.0.0.1, and the ::ffff:7f00:1 hex form a URL parser
  // normalizes it to): the colon makes any of these survive the "IP literal" gate
  // below. An embedded-v4 literal is never a real public deployment origin, so fail
  // closed and suppress the whole ::ffff: class (both the dotted and hex spellings).
  if (/^::ffff:/i.test(host)) return false;
  // Deprecated IPv4-compatible "::a.b.c.d" (bare, un-normalized) — same reasoning.
  if (/^::(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return false;

  // A public send target is an FQDN (has a dot) or an IP literal (ipv6 has colons).
  // A bare single-label name ("myserver", and any junk that survived above) is never
  // publicly reachable — fail closed.
  if (!host.includes(".") && !host.includes(":")) return false;

  return true;
}

/**
 * The single configured public origin for this deployment. Reads the app-wide
 * `NEXT_PUBLIC_APP_URL` (the one the deploy actually sets — dev.sprks.net /
 * sprks.net), keeps the legacy `NEXT_PUBLIC_APP_ORIGIN` as an override, and falls
 * back to localhost for a bare local run. The freshness-loop brief mandates this
 * exact convention; contact-check's own origin read had drifted to the unset
 * `NEXT_PUBLIC_APP_ORIGIN` alone, which is why the deployed app silently produced
 * localhost links.
 */
export function configuredAppOrigin(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_APP_ORIGIN ||
    "http://localhost:3000";
  return raw.replace(/\/$/, "");
}

/**
 * Resolve the current instance's origin in a context-agnostic way and classify it.
 * In the browser this is the actual `window.location.origin` (the strongest signal);
 * on the server it falls back to the configured public app origin. Either way, a
 * non-public result means "test/local instance — do not transmit".
 *
 * Pass `explicitOrigin` to classify a specific origin (e.g. the link a message is
 * about to carry) instead of the ambient instance.
 */
export function isLiveSendInstance(explicitOrigin?: string): boolean {
  if (explicitOrigin != null) return isLiveSendHost(explicitOrigin);
  if (typeof window !== "undefined" && window.location?.origin) {
    return isLiveSendHost(window.location.origin);
  }
  return isLiveSendHost(configuredAppOrigin());
}

/**
 * The one guard every real-channel send funnel calls: true → this instance is a
 * local/test run and the send MUST be suppressed (nothing put on the wire). The unit
 * test runtime (NODE_ENV="test", jsdom origin = localhost) is exempted so send-path
 * tests still exercise the enqueue. A real deployed instance (public origin) returns
 * false → the send proceeds normally.
 */
export function shouldSuppressSend(explicitOrigin?: string): boolean {
  // Unit-test runtime (vitest, mocked clients) — never suppress, so send-path tests
  // still exercise the enqueue. Keyed on VITEST specifically (not NODE_ENV==="test")
  // so a real E2E harness pointed at a shared DB is NOT auto-exempted.
  if (process.env.VITEST) return false;
  // ORIGIN is the ONLY signal — regardless of NODE_ENV / production mode. A local
  // `next start` runs NODE_ENV=production too, so gating on production used to wave a
  // localhost-origin instance through as "live" (the leak this fixes). A real
  // deployment is classified live purely by its PUBLIC origin (window.location on the
  // client, NEXT_PUBLIC_APP_URL on the server), so genuine sends are unaffected;
  // anything not confidently a public host stays suppressed (fail closed).
  return !isLiveSendInstance(explicitOrigin);
}

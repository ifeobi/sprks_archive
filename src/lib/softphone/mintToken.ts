/**
 * Pure short-lived SIP registration-token logic (Phase B of per-user live-call routing).
 *
 * SECURITY INVARIANT (locked, post-Codex-spar 2026-06-20):
 *   The browser NEVER receives the operator's raw SIP password BY DEFAULT. A TTL on an
 *   HTTP response does not bound a credential — once a long-lived password is in the
 *   browser it is exfiltratable (XSS, extension, copied response) and valid until
 *   rotated. So the PREFERRED path only ever returns a credential when a TRUE ephemeral
 *   provisioner (phone.systems' short-lived-credential API, or a server-side SIP
 *   bridge) is wired. With no provisioner the default is `setup_required` — honest
 *   dead-end, not a password leak.
 *
 * STATIC-CREDENTIAL MODE (explicit env-gated opt-in, post-Codex-spar 2026-06-24):
 *   phone.systems issues only a STATIC SIP user/password (no ephemeral-token API), so
 *   browser registration is otherwise impossible. A second Codex security spar APPROVED
 *   shipping the static credential to the browser under STRICT, narrow conditions, and
 *   ONLY then:
 *     • A DEDICATED, INBOUND-ONLY phone.systems line — outbound calling DISABLED at the
 *       provider, so a leaked credential cannot place toll calls (no toll-fraud blast
 *       radius). This is the load-bearing mitigation and MUST be verified on the actual
 *       SIP account, not just in app/DID routing.
 *     • Served ONLY to the authenticated OWNING operator (the route resolves the operator
 *       from the verified session, never the request body).
 *     • `Cache-Control: no-store` on the response; the secret is NEVER logged.
 *     • Revocable (rotate the SIP password / disable the line at the provider).
 *   This mode requires TWO independent gates, ANDed (defence in depth):
 *     1. DEPLOYMENT flag — `allowStaticCredential` (route reads
 *        `SIP_ALLOW_STATIC_BROWSER_CRED === "true"`, default OFF).
 *     2. PER-CREDENTIAL bless — `credentialAllowsStatic` (route passes
 *        `stored.staticBrowserOk`, read from the row's `data.static_browser_ok`).
 *   The second gate is essential: the SIP username/password on a row are USER-EDITABLE
 *   via the Settings card, so the deployment flag alone would let any operator expose
 *   their own (possibly outbound-capable) static password just by enabling their
 *   softphone. The per-credential marker is set ONLY out-of-band (service-role) on the
 *   one provisioned inbound-only row, and any ordinary Settings save rewrites the row's
 *   `data` and thereby CLEARS it — so static mode stays pinned to the dedicated line.
 *   When either gate is false the LOCKED `setup_required` /
 *   `ephemeral_provisioning_unconfigured` behavior is preserved unchanged. The ephemeral
 *   path stays preferred whenever a provisioner exists — static is only a gated fallback
 *   for the no-provisioner case.
 *
 * This module is pure (no env, no I/O, no browser) so it unit-tests without a live
 * provider. The Next.js token route injects the real `provisioner` (or null when the
 * infra env is unset), the env gate, and the decrypted secret it reads service-role-side.
 */

export type SetupRequiredReason =
  | "no_softphone_configured"
  | "no_secret_saved"
  | "ephemeral_provisioning_unconfigured"
  | "provisioning_failed";

/** Server-side shape: the stored per-operator SIP config plus the decrypted secret.
 *  `secret` lives ONLY in this server-side type — it is never part of any result. */
export type StoredSipCredential = {
  operatorId: string;
  sipUsername: string;
  sipDomain: string;
  wssUrl: string;
  enabled: boolean;
  /** Decrypted SIP password — used ONLY server-side to mint an ephemeral token, never returned. */
  secret: string | null;
  /** Per-credential opt-in: TRUE only when this exact row was deliberately blessed
   *  (out-of-band, service-role) as the dedicated INBOUND-ONLY line whose static
   *  password may reach the browser. Read from row.data.static_browser_ok. The
   *  operator-facing Settings card never sets it, and any normal save (which rewrites
   *  the row's `data`) CLEARS it — so a user can't self-bless an outbound extension.
   *  Static mode requires this AND the env flag (see mintSipToken). */
  staticBrowserOk: boolean;
};

/** What an ephemeral provisioner hands back — a short-lived credential, not the static password. */
export type EphemeralGrant = {
  /** Short-lived auth token / one-time password the SIP.js Registerer uses for digest auth. */
  token: string;
  /** Lifetime in seconds (the browser refetches before this elapses). */
  ttlSec: number;
  /** Optional authorization user override (defaults to sipUsername). */
  authorizationUser?: string;
};

/** Calls phone.systems' ephemeral-credential API (or a server-side SIP bridge). Returns null on
 *  unavailable/failed. Injected by the route so this module stays pure + testable. */
export type EphemeralProvisioner = (cred: StoredSipCredential) => Promise<EphemeralGrant | null>;

export type SipTokenResult =
  | { status: "setup_required"; reason: SetupRequiredReason }
  | { status: "disabled" }
  | {
      status: "ready";
      mode: "ephemeral";
      wssUrl: string;
      /** Full SIP URI for the UA, e.g. sip:redacted@example.invalid */
      sipUri: string;
      authorizationUser: string;
      /** Short-lived credential for digest auth — NOT the stored password. */
      token: string;
      ttlSec: number;
      /** Epoch ms when the token expires (nowMs + ttlSec*1000). */
      expiresAt: number;
    }
  | {
      /** Env-gated static-credential mode (see file header). Reached ONLY when the
       *  route passed allowStaticCredential===true AND no ephemeral provisioner is
       *  wired. The browser SIP.js Registerer authenticates with `secret` as the
       *  digest-auth password. Intended ONLY for a dedicated INBOUND-ONLY line. */
      status: "ready";
      mode: "static";
      wssUrl: string;
      /** Full SIP URI for the UA, e.g. sip:redacted@example.invalid */
      sipUri: string;
      authorizationUser: string;
      /** The stored static SIP password — deliberately shipped to the browser under
       *  the gated, inbound-only conditions in the file header. No TTL (static). */
      secret: string;
    };

export function buildSipUri(username: string, domain: string): string {
  return `sip:${username}@${domain}`;
}

/**
 * Decide what (if anything) to hand the browser so it can register its softphone.
 * Pure: every branch is reachable in a unit test by varying `stored` + `provisioner`
 * + `allowStaticCredential`. In every branch EXCEPT the explicitly env-gated static
 * mode, the raw `secret` is consumed only inside the provisioner call and never returned.
 */
export async function mintSipToken(args: {
  stored: StoredSipCredential | null;
  provisioner: EphemeralProvisioner | null;
  /** DEPLOYMENT gate (route reads SIP_ALLOW_STATIC_BROWSER_CRED==="true", default OFF).
   *  Necessary but NOT sufficient for static mode — it must be ANDed with the
   *  per-credential `credentialAllowsStatic` below. See the file header. */
  allowStaticCredential?: boolean;
  /** PER-CREDENTIAL gate: this exact stored row was deliberately blessed (out-of-band,
   *  service-role) as the dedicated inbound-only line. The route passes
   *  `stored.staticBrowserOk`. Without this, the deployment flag alone could expose ANY
   *  enabled operator's static password — including a normal outbound extension a user
   *  saved into their own softphone row (the username is user-editable). Requiring BOTH
   *  gates pins static mode to the one provisioned inbound-only credential. */
  credentialAllowsStatic?: boolean;
  nowMs: number;
}): Promise<SipTokenResult> {
  const {
    stored,
    provisioner,
    allowStaticCredential = false,
    credentialAllowsStatic = false,
    nowMs,
  } = args;

  if (!stored) return { status: "setup_required", reason: "no_softphone_configured" };
  if (!stored.enabled) return { status: "disabled" };
  if (!stored.secret) return { status: "setup_required", reason: "no_secret_saved" };

  // The ephemeral path stays PREFERRED whenever a provisioner is wired (short-lived
  // credential, never the static password). Static mode is only the gated fallback for
  // the no-provisioner case — so we only consider it when there's no provisioner.
  if (!provisioner) {
    // Gated static-credential fallback (see file header). BOTH gates required: the
    // deployment env flag AND this exact row being blessed inbound-only. `stored.secret`
    // + `stored.enabled` are already established above.
    if (allowStaticCredential && credentialAllowsStatic) {
      return {
        status: "ready",
        mode: "static",
        wssUrl: stored.wssUrl,
        sipUri: buildSipUri(stored.sipUsername, stored.sipDomain),
        authorizationUser: stored.sipUsername,
        secret: stored.secret,
      };
    }
    // Default: no provisioner and not both-gated → refuse to ship a credential.
    // (Phase A's screen-pop + the physical phone still ring; the browser just shows the
    //  honest "answer on your phone" fallback.)
    return { status: "setup_required", reason: "ephemeral_provisioning_unconfigured" };
  }

  let grant: EphemeralGrant | null = null;
  try {
    grant = await provisioner(stored);
  } catch {
    grant = null;
  }
  if (!grant || !grant.token || grant.ttlSec <= 0) {
    return { status: "setup_required", reason: "provisioning_failed" };
  }

  return {
    status: "ready",
    mode: "ephemeral",
    wssUrl: stored.wssUrl,
    sipUri: buildSipUri(stored.sipUsername, stored.sipDomain),
    authorizationUser: grant.authorizationUser ?? stored.sipUsername,
    token: grant.token,
    ttlSec: grant.ttlSec,
    expiresAt: nowMs + grant.ttlSec * 1000,
  };
}

/** Plain-English explanation of a setup_required reason, for the Settings card + the pop fallback. */
export function setupRequiredMessage(reason: SetupRequiredReason): string {
  switch (reason) {
    case "no_softphone_configured":
      return "No softphone set up yet — add your SIP extension below.";
    case "no_secret_saved":
      return "Your SIP password isn't saved yet — add it below.";
    case "ephemeral_provisioning_unconfigured":
      return "Answering in the browser needs phone.systems to issue short-lived sign-in tokens for your extension. Until that's set up, calls ring your phone and log here.";
    case "provisioning_failed":
      return "Couldn't get a sign-in token from phone.systems just now — calls ring your phone and log here.";
  }
}

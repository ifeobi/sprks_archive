/**
 * Browser-safe softphone credential client (Phase B of per-user live-call routing).
 *
 * The operator's SIP config + secret live in a service-role-only table
 * (operator_sip_credentials). The browser NEVER reads that table — it goes through
 * the authenticated /api/softphone/* routes, which verify the Supabase session then
 * act service-role. This module is the thin fetch wrapper the Settings card +
 * SoftphoneProvider use; it holds NO secret (the SIP password is never returned).
 */

import type { SipTokenResult } from "./mintToken";

/** The non-secret softphone config the browser is allowed to see + edit. */
export type PublicSoftphoneConfig = {
  operatorId: string;
  sipUsername: string;
  sipDomain: string;
  wssUrl: string;
  enabled: boolean;
  /** True when a SIP password is stored (server-side) — shown as "password saved" without exposing it. */
  hasSecret: boolean;
  /** Server-COMPUTED outbound-dial eligibility (CONTRACT INV-3): this credential
   *  is blessed for outbound (`data.outbound_browser_ok === true`) AND its
   *  password was rotated at/after blessing (`data.password_rotated_at` present).
   *  Never user-settable (AUTH-3) — the POST route strips these fields; only a
   *  service-role write sets them. Default false → the Call-back button shows the
   *  honest "outbound not enabled" state until Ben is blessed at go-live. */
  outboundOk: boolean;
  /** Service-role ATTESTED extension whose outgoing caller ID the provider shows
   *  (`data.caller_line_ext`, set alongside the blessing at go-live, cleared by
   *  any user save). The dial gate requires the thread's resolved line to equal
   *  this, so the "from <brand>" claim can never disagree with the number that
   *  actually displays. Empty until attested. Never user-settable (AUTH-3). */
  callerLineExt: string;
};

/** What the Settings card submits. `password` is sent ONLY when (re)setting it;
 *  omit/blank to keep the stored one (the server merges field-by-field). */
export type SoftphoneConfigInput = {
  sipUsername: string;
  sipDomain: string;
  wssUrl: string;
  enabled: boolean;
  password?: string;
};

export type SoftphoneConfigResult =
  | { ok: true; config: PublicSoftphoneConfig }
  | { ok: false; error: string; status: number };

const DEFAULT_CONFIG = (operatorId: string): PublicSoftphoneConfig => ({
  operatorId,
  sipUsername: "",
  sipDomain: "sip.phone.systems",
  wssUrl: "wss://sip.phone.systems",
  enabled: false,
  hasSecret: false,
  outboundOk: false,
  callerLineExt: "",
});

/** Read the signed-in operator's current softphone config (non-secret). */
export async function fetchSoftphoneConfig(): Promise<SoftphoneConfigResult> {
  try {
    const res = await fetch("/api/softphone/credentials", {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as {
      config?: PublicSoftphoneConfig;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: body.error ?? "Couldn't load softphone settings.", status: res.status };
    return { ok: true, config: body.config ?? DEFAULT_CONFIG("") };
  } catch {
    return { ok: false, error: "Network error loading softphone settings.", status: 0 };
  }
}

/** Save the signed-in operator's softphone config. Only ever writes their OWN row
 *  (the server resolves the operator from the session, never from the body). */
export async function saveSoftphoneConfig(input: SoftphoneConfigInput): Promise<SoftphoneConfigResult> {
  try {
    const res = await fetch("/api/softphone/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as {
      config?: PublicSoftphoneConfig;
      error?: string;
    };
    if (!res.ok || !body.config) {
      return { ok: false, error: body.error ?? "Couldn't save softphone settings.", status: res.status };
    }
    return { ok: true, config: body.config };
  } catch {
    return { ok: false, error: "Network error saving softphone settings.", status: 0 };
  }
}

/** Ask the server to mint a short-lived registration token for this operator's
 *  softphone. Returns setup_required until phone.systems ephemeral provisioning
 *  is wired (the raw SIP password is never sent to the browser). */
export async function fetchSoftphoneToken(): Promise<SipTokenResult> {
  try {
    const res = await fetch("/api/softphone/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as SipTokenResult | { error?: string };
    if (!res.ok || !("status" in body)) {
      return { status: "setup_required", reason: "provisioning_failed" };
    }
    return body as SipTokenResult;
  } catch {
    return { status: "setup_required", reason: "provisioning_failed" };
  }
}

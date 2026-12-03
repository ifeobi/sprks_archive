/* Anthropic auth headers — the ONE place the UI's raw-fetch Claude calls decide
 * HOW they authenticate, so billing mode can flip via env OR the in-app toggle
 * without touching any call site. Mirrors the worker's ai/anthropicClient.ts.
 *
 * ── Subscription mode (pre-release TRAINING phase) ─────────────────────────────
 * When ANTHROPIC_OAUTH_TOKEN is set (an sk-ant-oat01… Claude-subscription OAuth
 * token) every UI AI call bills a FLAT Claude subscription instead of the paid
 * ANTHROPIC_API_KEY. There is NO runaway-cost path: at the subscription rate cap
 * the API REJECTS the request (an error) — it never silently meters per-token.
 *
 * ── The in-app toggle ───────────────────────────────────────────────────────────
 * Settings → AI Budget writes ai_billing_settings.mode_override; this
 * module caches that row for ~60s (service-role read, fire-and-forget refresh)
 * and resolves it against which credentials actually exist — an override naming
 * a missing credential is ignored, never a silent wrong-wallet send. A fresh
 * serverless instance's very first call may still use plain env resolution
 * while the first cache read completes (~one request of skew, same accepted
 * bound as the worker's poll cadence).
 *
 * ── Reverting (instant, no code change) ────────────────────────────────────────
 * Clear the toggle (follow env) and/or UNSET ANTHROPIC_OAUTH_TOKEN — with
 * ANTHROPIC_API_KEY still set everything reverts to paid API-key billing.
 *
 * ── Mechanism (proven live) ────────────────────────────────────────────────────
 * Subscription auth = `Authorization: Bearer <token>` + `anthropic-beta:
 * oauth-2025-04-20` (NOT x-api-key). Paid auth = `x-api-key: <key>`. Every caller
 * keeps its own `content-type` + `anthropic-version: 2023-06-01`.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type UiBillingMode = "api" | "subscription";

/* ── Toggle cache (server-side, ~60s TTL) ─────────────────────────────────── */

let _sb: SupabaseClient | null = null;
function serviceClient(): SupabaseClient | null {
  if (_sb) return _sb;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _sb = createClient(url, key, { auth: { persistSession: false } });
  return _sb;
}

const OVERRIDE_TTL_MS = 60_000;
let cachedOverride: UiBillingMode | null = null;
let cachedAtMs = 0;
let refreshInFlight = false;

function refreshOverrideSoon(): void {
  const now = Date.now();
  if (refreshInFlight || now - cachedAtMs < OVERRIDE_TTL_MS) return;
  const c = serviceClient();
  if (!c) {
    cachedAtMs = now; // nothing to read — don't retry every call
    return;
  }
  refreshInFlight = true;
  void c
    .from("ai_billing_settings")
    .select("mode_override")
    .eq("id", 1)
    .maybeSingle()
    .then(({ data, error }) => {
      if (!error) {
        const v = (data as { mode_override: string | null } | null)?.mode_override ?? null;
        cachedOverride = v === "api" || v === "subscription" ? v : null;
      }
      // On error keep the last known override — a read blip must not flip modes.
      cachedAtMs = Date.now();
      refreshInFlight = false;
    });
}

function envOauth(): string | undefined {
  const t = process.env.ANTHROPIC_OAUTH_TOKEN?.trim();
  return t ? t : undefined;
}
function envApiKey(): string | undefined {
  const k = process.env.ANTHROPIC_API_KEY?.trim();
  return k ? k : undefined;
}

/** Effective mode right now (env + cached toggle), or null when no credential
 *  is configured at all. Kicks a background toggle refresh on every read. */
export function uiBillingMode(): UiBillingMode | null {
  refreshOverrideSoon();
  const oauth = envOauth();
  const apiKey = envApiKey();
  if (!oauth && !apiKey) return null;
  if (cachedOverride === "api" && apiKey) return "api";
  if (cachedOverride === "subscription" && oauth) return "subscription";
  return oauth ? "subscription" : "api";
}

/** Ledger stamp for the UI's spend writers — same source of truth as the
 *  headers, so a row describes the wallet the call actually used (bounded by
 *  the same ~60s toggle-cache skew documented above). */
export function uiBillingStamp(): { billing_mode: UiBillingMode; plan_label: string } {
  const mode = uiBillingMode();
  if (mode === "subscription") {
    const label = process.env.ANTHROPIC_PLAN_LABEL?.trim();
    return { billing_mode: "subscription", plan_label: label ? label : "subscription" };
  }
  return { billing_mode: "api", plan_label: "api" };
}

/** Auth headers for a raw fetch to the Anthropic API, honoring the active billing
 *  mode. Spread into the request's `headers` alongside content-type +
 *  anthropic-version. Returns null when NEITHER credential is configured (callers
 *  gate on anthropicConfigured() first, so the spread is never actually null). */
export function anthropicAuthHeaders(): Record<string, string> | null {
  const mode = uiBillingMode();
  if (mode === "subscription") {
    return {
      authorization: `Bearer ${envOauth() as string}`,
      "anthropic-beta": "oauth-2025-04-20",
    };
  }
  if (mode === "api") return { "x-api-key": envApiKey() as string };
  return null;
}

/** True iff Claude is reachable in EITHER billing mode — the subscription OAuth
 *  token OR the paid API key is present. Use THIS for the auth gate, not raw
 *  ANTHROPIC_API_KEY, so subscription-only mode (no paid key) still counts as
 *  configured. */
export function anthropicConfigured(): boolean {
  return !!(process.env.ANTHROPIC_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY);
}

/** True iff ANY engine can answer — Claude in either billing mode, or the Codex
 *  OAuth lane.
 *
 *  WHY THIS IS ASYNC, AND WHY THE ROUTE GATES MUST AWAIT IT (Codex [P1],
 *  2026-08-07). The documented deployed shape puts the Codex credential in
 *  ai_provider_credentials and NOTHING in the environment: the worker owns
 *  refresh and writes the row; the FE reads it. codexConfigured() is a SYNC
 *  probe, so on a cold serverless instance — before any call has populated the
 *  cache — it answers false for a perfectly healthy server. Every route that
 *  gated on the sync answer therefore returned "AI engine not wired" until
 *  something else happened to warm the cache, which on a codex-only deploy is
 *  never. loop.ts already awaits its own read; the gates in FRONT of it did not,
 *  so they rejected the request before the honest check could run.
 *
 *  Anthropic is checked first and synchronously — the common case costs no
 *  round-trip, and an Anthropic-configured server never touches the DB here. */
export async function aiEngineConfigured(): Promise<boolean> {
  if (anthropicConfigured()) return true;
  try {
    const { codexCredentials } = await import("@/lib/ai/codexAuth.server");
    return !!(await codexCredentials())?.token;
  } catch {
    /* codex module unavailable (or no service-role key) — Anthropic's answer
       above is then the whole truth, and it was already false. */
    return false;
  }
}

/* ── The UI's single Anthropic door ─────────────────────────────────────────
 * The worker has had one chokepoint for every call (billingFetch) since the
 * billing-mode work; the UI never did — nine call sites each hand-rolled a
 * fetch with `...anthropicAuthHeaders()`. That is why a revoked token produced
 * no record on this side at all (2026-07-30).
 *
 * anthropicFetch is that missing door: auth in, failures out. Use it instead of
 * a raw fetch for ANY Anthropic call, and per-call-site instrumentation stops
 * being something a future call site can forget.
 *
 * Deliberately NOT throwing on a non-2xx — it returns the Response exactly as
 * fetch would, so it is a drop-in swap and no existing error handling changes.
 * Telemetry never alters the call (the worker's INV-5, same rule here).
 */
export async function anthropicFetch(
  /** Registry agent id for the ledger — same vocabulary as ai_spend_log.source. */
  source: string,
  input: string,
  /* headers narrowed to a plain record on purpose — every call site passes an
     object literal, and Omit keeps HeadersInit's union from widening it. */
  init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
): Promise<Response> {
  /* Provider routing (2026-08-07) — the FE twin of the worker's billingFetch
     rule. Every call site resolves its model through resolveAgentModel, so
     under AI_PROVIDER=openai the body arrives here carrying a GPT id; without
     this branch that body would be POSTed to api.anthropic.com and 404.
     Routing on the model id keeps all nine call sites — and the Sprks-AI tool
     loop — untouched while the Codex OAuth lane answers them. */
  try {
    const b = typeof init.body === "string" ? (JSON.parse(init.body) as { model?: unknown }) : null;
    if (typeof b?.model === "string" && /^(gpt-|o1|o3|o4)/i.test(b.model)) {
      const { codexFetch } = await import("@/lib/ai/codexFetch.server");
      return codexFetch(source, JSON.parse(init.body as string));
    }
  } catch {
    /* unreadable body — fall through; the Anthropic path reports it */
  }

  const auth = anthropicAuthHeaders();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
    ...(init.headers ?? {}),
    ...(auth ?? {}),
  };

  /* Lazy import keeps this module usable from any runtime that never fails a
     call, and avoids a cycle (the ledger imports uiBillingStamp from here).
     AWAITED, not fire-and-forget: this runs in serverless route handlers, where
     the runtime may freeze the instance the moment the response returns — a
     `void`ed insert would be dropped exactly when it matters most (the 401 that
     started all this). The worker can fire-and-forget because it is a
     long-lived process; here we pay the few ms. Errors are still swallowed, so
     a broken ledger can never break an AI call. */
  const record = async (f: Parameters<
    typeof import("@/lib/ai/failureLog.server").logAiFailureServer
  >[0]) => {
    try {
      const m = await import("@/lib/ai/failureLog.server");
      await m.logAiFailureServer(f);
    } catch {
      /* never let telemetry break a call */
    }
  };

  const model = ((): string | null => {
    try {
      const b = typeof init.body === "string" ? (JSON.parse(init.body) as { model?: unknown }) : null;
      return typeof b?.model === "string" ? b.model : null;
    } catch {
      return null;
    }
  })();

  /* ONE FAILURE, ONE ROW. With no credential we record the local block AND the
     upstream 401 that inevitably follows — the SAME failure counted twice, so
     every no-credential call doubled the ledger's failure counts and the health
     bar's arithmetic. The local row is the honest one (it names the cause), so
     it wins and the response-status row is skipped. */
  let recordedNoCredential = false;
  if (!auth) {
    recordedNoCredential = true;
    await record({
      source,
      model,
      httpStatus: 401,
      errorType: "authentication_error",
      errorMessage: "sprks: no Anthropic credential configured",
      blockedLocally: true,
    });
  }

  let res: Response;
  try {
    res = await fetch(input, { ...init, headers });
  } catch (err) {
    // No response at all — DNS, TLS, socket. http_status null distinguishes
    // "we couldn't reach Anthropic" from "Anthropic said no". Rethrown as-is.
    await record({
      source,
      model,
      httpStatus: null,
      errorType: "transport",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  if (!res.ok && !recordedNoCredential) {
    try {
      const body = await res.clone().text();
      const m = await import("@/lib/ai/failureLog.server");
      const { type, message } = m.parseAnthropicError(body);
      await record({ source, model, httpStatus: res.status, errorType: type, errorMessage: message });
    } catch {
      // Body unreadable — the status is the load-bearing part, keep the row.
      await record({ source, model, httpStatus: res.status });
    }
  }

  return res;
}

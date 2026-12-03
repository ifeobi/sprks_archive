/* Server-side writer for the ai_call_failures ledger — the UI twin of the
   worker's ai/failureLog.ts, exactly as spendLog.server.ts twins the worker's
   spend.ts. Same table, so the control room reads ONE complete picture of every
   Anthropic call SPRKS makes, from either process.

   Why (2026-07-30): ai_spend_log only gets a row when a call SUCCEEDS. When the
   subscription token was revoked, every call 401'd and nothing recorded it —
   the plan meter froze (a 401 carries no ratelimit headers) and the agent
   registry kept reporting "ok". A dead engine looked identical to a quiet one
   for 21 hours.

   Fire-and-forget by design: a logging failure must never break an AI call.
   Service-role only — the ledger has no authenticated insert policy, so the
   client cannot write or tamper; without the key we skip silently. */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { uiBillingStamp } from "@/logic/agent/anthropicAuth";
import { isOpenAiModel } from "./modelCatalog";

let _client: SupabaseClient | null = null;

function getServerClient(): SupabaseClient | null {
  if (_client) return _client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _client = createClient(url, key, { auth: { persistSession: false } });
  return _client;
}

/** A credential never reaches the DB even if an error body echoed one back. */
export function scrubSecrets(text: string): string {
  return (
    text
      .replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, "sk-ant-***")
      /* Codex OAuth credentials (Codex [P1], 2026-08-07). The Codex bearer is a
         JWT, and a gateway or the backend itself can echo the Authorization
         header back inside a 4xx body — which this app then BOTH returns to the
         caller and stores, durably, in ai_call_failures. A live credential in
         an error ledger is the worst place for one: it outlives the call, it is
         readable by anything that reads failures, and nobody thinks to look for
         it there. Match the JWT shape (three base64url segments), the bearer
         prefix, and OpenAI's own key format. */
      /* TWO segments, not three (Codex [P1], round 2). An error body is
         truncated to 500 characters on its way through the translator, so a
         bare echoed JWT often arrives with its signature already cut off — a
         three-segment pattern then matches nothing and the header+payload,
         which is the identifying half, sails through. Two segments starting
         `eyJ` is a JWT prefix and nothing else. */
      .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, "eyJ***")
      .replace(/\b[Bb]earer\s+[A-Za-z0-9._-]{8,}/g, "Bearer ***")
      .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "sk-***")
  );
}

/** Pull error.type / error.message out of an Anthropic error body without
 *  assuming the shape — a gateway can answer with HTML, and a parse failure
 *  must never cost us the row. */
export function parseAnthropicError(body: string): { type: string | null; message: string | null } {
  try {
    const j = JSON.parse(body) as { error?: { type?: string; message?: string } };
    return { type: j?.error?.type ?? null, message: j?.error?.message ?? null };
  } catch {
    const t = body.trim();
    return { type: null, message: t ? t.slice(0, 500) : null };
  }
}

export type UiAiFailure = {
  /** Same vocabulary as ai_spend_log.source ("sprks-ai", "cert-vision", …). */
  source: string;
  model?: string | null;
  httpStatus?: number | null;
  errorType?: string | null;
  errorMessage?: string | null;
  blockedLocally?: boolean;
  data?: Record<string, unknown>;
};

/** Insert one failure row. Never throws; awaiting is optional (callers `void` it). */
export async function logAiFailureServer(f: UiAiFailure): Promise<void> {
  const c = getServerClient();
  if (!c) return;
  /* Which engine failed. uiBillingStamp() describes the ANTHROPIC wallet, so an
     OpenAI failure would otherwise be filed against whichever Claude wallet
     happened to be active — and the health strip would report the wrong engine
     as sick. The model decides it when it is an OpenAI one (2026-08-06). */
  const stamp = isOpenAiModel(f.model)
    ? { billing_mode: "codex" as const, plan_label: "codex" }
    : uiBillingStamp();
  try {
    const { error } = await c.from("ai_call_failures").insert({
      source: f.source,
      origin: "ui",
      model: f.model ?? null,
      billing_mode: stamp.billing_mode,
      plan_label: stamp.plan_label,
      http_status: f.httpStatus ?? null,
      error_type: f.errorType ?? null,
      error_message: f.errorMessage ? scrubSecrets(String(f.errorMessage)).slice(0, 500) : null,
      blocked_locally: f.blockedLocally ?? false,
      data: f.data ?? {},
    });
    if (error) console.error("[failureLog.server] insert failed:", error.message);
  } catch (err) {
    console.error(
      "[failureLog.server] insert threw:",
      err instanceof Error ? err.message : String(err),
    );
  }
}

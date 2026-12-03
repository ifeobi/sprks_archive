/* Codex (ChatGPT-subscription OAuth) credentials — the FE READ side.
 *
 * The WORKER owns refresh and persists to ai_provider_credentials
 * (sprks-worker/src/ai/codexAuth.ts). This module only reads that row, with
 * the same ~60s serverless cache bound as anthropicAuth's toggle cache, and
 * falls back to the CODEX_OAUTH_TOKEN / CODEX_ACCOUNT_ID env seed ONLY when
 * the table cannot be read at all. The FE NEVER refreshes — two writers racing
 * the rotation would tear the refresh-token chain.
 *
 * HARD RULE (2026-08-07): this is the ONLY auth for OpenAI-model calls.
 * There is no OPENAI_API_KEY lane to fall back to.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const ROW_TTL_MS = 60_000;

export type CodexCredsView = { token: string; accountId: string | null };

let _sb: SupabaseClient | null = null;
function serviceClient(): SupabaseClient | null {
  if (_sb) return _sb;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  _sb = createClient(url, key, { auth: { persistSession: false } });
  return _sb;
}

let cached: CodexCredsView | null = null;
let cachedAtMs = 0;
let readInFlight: Promise<void> | null = null;
/* THE TABLE IS THE AUTHORITY WHENEVER IT CAN BE READ (Codex [P1], round 3).
   Two earlier attempts at this got it wrong in the same way — they carried
   process-local history, and a serverless instance has none. Round 2 tracked
   "have we ever seen a row?", which is false on every cold start: a redeploy
   after a deletion read an empty table, concluded "bootstrap", and went back to
   authenticating from the environment. The disconnect survived exactly as long
   as the instance did.

   The durable rule needs no memory at all: a SUCCESSFUL read of the credential
   table is the answer, whatever it says. Empty means there is no credential.
   The CODEX_* env vars are what the seeding script reads to WRITE the first row
   (scripts/apply-codex-credentials.mjs) — they are not a second live
   credential, and treating them as one is what made a revoked token
   unrevokable. The seed therefore serves only when the table cannot be
   consulted at all: no service-role key, or a read that failed. */
let dbAnsweredEmpty = false;

/** Pull the ChatGPT account id out of the JWT's auth claim (fallback only). */
function jwtAccountId(token: string): string | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const claims = JSON.parse(json) as Record<string, unknown>;
    const auth = claims["https://api.openai.com/auth"] as Record<string, unknown> | undefined;
    const id = auth?.["chatgpt_account_id"];
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

function envSeed(): CodexCredsView | null {
  const token = process.env.CODEX_OAUTH_TOKEN?.trim();
  if (!token) return null;
  return { token, accountId: process.env.CODEX_ACCOUNT_ID?.trim() || jwtAccountId(token) };
}

async function readRow(): Promise<void> {
  const c = serviceClient();
  if (!c) {
    cachedAtMs = Date.now();
    return;
  }
  try {
    const { data, error } = await c
      .from("ai_provider_credentials")
      .select("access_token, account_id")
      .eq("provider", "codex")
      .maybeSingle();
    if (!error) {
      const row = data as { access_token: string; account_id: string | null } | null;
      if (row?.access_token) {
        cached = { token: row.access_token, accountId: row.account_id ?? jwtAccountId(row.access_token) };
        dbAnsweredEmpty = false;
      } else {
        /* A SUCCESSFUL read that found no row means the credential is GONE —
           disconnected, or mid-rotation (Codex [P1], 2026-08-07). Leaving the
           cache alone here made a deleted row un-deletable in practice: every
           later refresh re-read an empty table, kept the old bearer, and the
           process went on authenticating with a token the operator had
           explicitly revoked until the instance recycled. Disconnect has to
           mean disconnected.

           This is NOT the error case below — the distinction is the whole
           point. "The table says there is no credential" is an ANSWER; "the
           read failed" is the absence of one. */
        cached = null;
        dbAnsweredEmpty = true;
      }
    }
    // On error keep the last known creds — a read blip must not drop auth.
  } catch {
    /* same posture */
  }
  cachedAtMs = Date.now();
}

/** Current Codex credentials: DB row (≤60s stale) with env-seed fallback.
 *  `fresh: true` bypasses the cache — the transport's one 401 retry uses it to
 *  pick up a token the worker rotated moments ago. */
export async function codexCredentials(opts?: { fresh?: boolean }): Promise<CodexCredsView | null> {
  const now = Date.now();
  if (opts?.fresh || cached === null || now - cachedAtMs > ROW_TTL_MS) {
    if (!readInFlight) {
      readInFlight = readRow().finally(() => {
        readInFlight = null;
      });
    }
    await readInFlight;
  }
  // The table answered and said there is nothing — that IS the answer, on a
  // cold instance exactly as on a warm one. See dbAnsweredEmpty above.
  if (dbAnsweredEmpty) return null;
  return cached ?? envSeed();
}

/** Sync feature gate — env seed present or a row already cached. Callers that
 *  need certainty await codexCredentials() instead. */
export function codexConfigured(): boolean {
  if (dbAnsweredEmpty) return false; // no row means not configured, here too
  return !!(cached?.token || process.env.CODEX_OAUTH_TOKEN?.trim());
}

/** Test hook. */
export function _resetCodexAuthCacheForTests(): void {
  _sb = null; // the client is memoised off the env — a partial reset lies
  cached = null;
  cachedAtMs = 0;
  readInFlight = null;
  dbAnsweredEmpty = false;
}

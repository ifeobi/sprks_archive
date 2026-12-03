/* ═══ Sprks AI — request-scoped DB client for the agent data layer ═══

   The agent's server repos historically read/wrote with a SERVICE-ROLE
   client, which bypasses RLS. That let the AI see every legal entity's
   data AND every red (unofficial / is_blue=false) row, regardless of the
   acting operator's grant — the cross-company + dual-book leak the
   2026-06-22 access-control audit flagged.

   The fix: when /api/agent runs AS an operator, it stashes that operator's
   RLS-scoped (cookie-bound) Supabase client here for the duration of the
   request via AsyncLocalStorage. Every agent data read/write then calls
   getAgentDataClient(), which returns that scoped client — so the SAME
   per-company + dual-book RLS that protects the UI now protects the AI.
   One wall, not two: no filter logic is duplicated in JS, and every future
   agent repo is covered the moment it uses this accessor.

   AsyncLocalStorage is per-request: concurrent agent calls each get their
   own store, never each other's client. When no store is set (a non-agent
   importer, a unit test), getAgentDataClient() falls back to the
   service-role client — i.e. exactly the legacy behaviour, no new leak.

   Service-role is still correct for a few operations that must bypass RLS:
   id-mint RPCs (generate_inquiry_no / generate_appt_no) and the outbound
   send-queue insert. Those call getAgentServiceClient() explicitly. */

import { AsyncLocalStorage } from "node:async_hooks";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const agentDbStore = new AsyncLocalStorage<SupabaseClient>();

/** Run `fn` with `db` as the request's agent data client. A null `db`
 *  (Supabase env unwired) runs `fn` unchanged — accessors then fall back
 *  to service-role, preserving legacy behaviour. */
export function runWithAgentDb<T>(
  db: SupabaseClient | null,
  fn: () => Promise<T>,
): Promise<T> {
  if (!db) return fn();
  return agentDbStore.run(db, fn);
}

let _service: SupabaseClient | null = null;
function serviceClient(): SupabaseClient | null {
  if (_service) return _service;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  /* Supabase unwired (sandbox / legacy — no URL): callers handle null. */
  if (!url) return null;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  /* Supabase IS configured but the service-role key is missing — a real
     misconfiguration. The old code silently fell back to the ANON key here,
     so "service" operations (id-mint RPCs, the send-queue, legacy reads) ran
     RLS-blinded and returned partial/empty data with no error (2026-07-10
     data-loading audit). Fail loud instead of degrading silently. */
  if (!serviceKey) {
    throw new Error(
      "[agentDb] SUPABASE_SERVICE_ROLE_KEY is not set but Supabase is configured — " +
        "refusing to fall back to the anon key (service operations would run RLS-blinded " +
        "and silently return partial data). Set the service-role key in this environment.",
    );
  }
  _service = createClient(url, serviceKey, { auth: { persistSession: false } });
  return _service;
}

/** The client agent DATA reads/writes must use: the acting operator's
 *  RLS-scoped client when the request set one (so entity + dual-book RLS
 *  apply), else the service-role client (legacy / non-agent callers).
 *  null only when Supabase env is unwired. */
export function getAgentDataClient(): SupabaseClient | null {
  return agentDbStore.getStore() ?? serviceClient();
}

/** Return only the acting operator's request-scoped client. Money/material
 * writes use this stricter accessor so an accidental call outside /api/agent
 * cannot fall through to service_role and bypass card/RLS invariants. */
export function getAgentScopedDataClient(): SupabaseClient | null {
  return agentDbStore.getStore() ?? null;
}

/** Always the service-role client — for the few operations that MUST bypass
 *  RLS (id-mint RPCs, the outbound send-queue insert). Never use this for an
 *  entity/dual-book data read, or the wall is bypassed again. */
export function getAgentServiceClient(): SupabaseClient | null {
  return serviceClient();
}

"use client";

/* Resolve the signed-in operator's id (u-ben / u-dima / …) from the auth
 * session via resolveOperatorId — the server-set app_metadata.operator_id
 * first, the login-email map as fallback. This is the live "who am I" the
 * per-user surfaces need (notification bell recipient, team-note sender).
 * Mirrors how productionStore resolves the current actor name.
 *
 * WHY THIS RETURNS NULL (changed 2026-08-02, live-attention phase 1). It used
 * to answer CURRENT_USER_ID — the seed operator, u-ben — for EVERY unresolved
 * case: auth still loading, signed out, or a login mapped to no operator. That
 * silent default is how a live incoming call could be dropped without a trace:
 * the router asked "should THIS operator's screen ring?", was told "you are
 * Ben", decided the call wasn't Ben's, and rang nobody — on the real operator's
 * own machine. A default identity is worse than no identity, because no
 * identity can be handled honestly and a wrong one cannot.
 *
 * So: when Supabase auth is CONFIGURED, this returns null until a real
 * operator is resolved. Callers that must not act on a guess (the ring
 * decision, the per-user notification bell) handle the null. Callers that
 * genuinely want the single-user fallback ask for it BY NAME through
 * useCurrentOperatorIdOrDefault, so the dependence is visible at the call site
 * instead of hidden in here.
 *
 * When auth is NOT configured at all (local / demo, no server to sign in to)
 * there is no identity to wait for and the seed operator IS the operator — both
 * hooks answer CURRENT_USER_ID there, exactly as before. */

import { useMemo } from "react";
import { CURRENT_USER_ID } from "@/data/users";
import { resolveOperatorId } from "@/lib/auth/operatorMap";
import { useAuth } from "@/lib/supabase/auth";

/** The signed-in operator id, or null while it is genuinely unknown (auth
 *  configured but still loading, signed out, or a login that maps to no
 *  operator). Never guesses. */
export function useCurrentOperatorId(): string | null {
  const { configured, session } = useAuth();
  return useMemo(() => {
    /* No auth layer at all → the seed operator is the operator. */
    if (!configured) return CURRENT_USER_ID;
    const user = session?.user;
    if (!user) return null;
    /* Prefer the server-set app_metadata.operator_id; fall back to the
       login-email map for tokens predating the 2026-06-12 backfill. */
    return resolveOperatorId(user.email, user.app_metadata) ?? null;
  }, [configured, session]);
}

/** The signed-in operator id, falling back to the seed operator when it can't
 *  be resolved. For the surfaces that documented that dependence (single-user
 *  behaviour on a not-yet-multi-tenant screen). NEVER use this to decide
 *  whether a signal reaches someone, or who may do something destructive —
 *  those need the honest null. */
export function useCurrentOperatorIdOrDefault(): string {
  return useCurrentOperatorId() ?? CURRENT_USER_ID;
}

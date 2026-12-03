/* The confidence ladder — client reads + RPC wrappers (Team v3 · stage 4).
 *
 * The catalog (agent_skills) + per-agent tiers (agent_skill_tiers) are READ here;
 * every WRITE goes through the SECURITY DEFINER RPCs (promote/demote gated on
 * manage-grants + audited; the outbound cap is server-derived). Streaks are
 * computed ONLY from attributable ai_decision_log rows — honest "attribution
 * began today" when history is thin, never a made-up 41/42. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type SkillKind = "internal" | "outbound";
export type AgentSkill = { skillKey: string; skillKind: SkillKind; label: string; description: string | null };
export type SkillTier = {
  id: string;
  agentId: string;
  skillKey: string;
  tier: number;
  frozenScope: Record<string, unknown>;
  grantedBy: string | null;
  grantedAt: string;
  expiresAt: string | null;
};
export type SkillStreak = { ok: number; total: number; since: string | null; attributable: boolean };
export type LadderRpcResult = { status: string; tier?: number; expires?: string | null };

/* Which attributable ai_decision_log source proves each skill's streak. Only
   rows we can HONESTLY attribute count — the rest read "attribution began today". */
const SKILL_AUDIT: Record<string, { source: string }> = {
  "match-payments": { source: "team_book_payment" },
  "draft-replies": { source: "team_approvals" },
};

export async function fetchSkills(): Promise<AgentSkill[]> {
  const { data, error } = await supabase().from("agent_skills").select("*").order("skill_kind").order("label");
  if (error) throw error;
  return (data ?? []).map((r: Record<string, unknown>) => ({
    skillKey: r.skill_key as string,
    skillKind: (r.skill_kind as SkillKind) ?? "internal",
    label: r.label as string,
    description: (r.description as string) ?? null,
  }));
}

export async function fetchActiveTiers(): Promise<SkillTier[]> {
  const { data, error } = await supabase()
    .from("agent_skill_tiers")
    .select("*")
    .is("revoked_at", null);
  if (error) throw error;
  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    agentId: r.agent_id as string,
    skillKey: r.skill_key as string,
    tier: (r.tier as number) ?? 1,
    frozenScope: (r.frozen_scope as Record<string, unknown>) ?? {},
    grantedBy: (r.granted_by as string) ?? null,
    grantedAt: r.granted_at as string,
    expiresAt: (r.expires_at as string) ?? null,
  }));
}

export function subscribeToTiers(onChange: () => void): () => void {
  return subscribeTable("agent_skill_tiers", onChange, { reconcileOnSubscribe: true });
}

async function callLadderRpc(fn: string, args: Record<string, unknown>): Promise<LadderRpcResult> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) return { status: `error:${error.message}` };
  return (data as LadderRpcResult) ?? { status: "error:no-result" };
}

export function promoteSkill(agentId: string, skillKey: string, tier: number, frozenScope?: Record<string, unknown>, expiresDays = 30): Promise<LadderRpcResult> {
  return callLadderRpc("promote_agent_skill", {
    p_agent: agentId, p_skill: skillKey, p_tier: tier,
    p_frozen_scope: frozenScope ?? {}, p_expires_days: expiresDays,
  });
}

export function demoteSkill(agentId: string, skillKey: string, toTier = 1): Promise<LadderRpcResult> {
  return callLadderRpc("demote_agent_skill", { p_agent: agentId, p_skill: skillKey, p_to_tier: toTier });
}

export function setPromotionState(messageId: string, state: "open" | "promoted" | "dismissed"): Promise<{ status: string }> {
  return callLadderRpc("team_set_promotion_state", { p_message_id: messageId, p_state: state });
}

/** Streak from ATTRIBUTABLE audit rows only. Returns attributable=false when the
    skill has no proven audit source yet (card says "attribution began today"). */
export async function fetchSkillStreak(_agentId: string, skillKey: string): Promise<SkillStreak> {
  const map = SKILL_AUDIT[skillKey];
  if (!map) return { ok: 0, total: 0, since: null, attributable: false };
  try {
    const { data, error } = await supabase()
      .from("ai_decision_log")
      .select("action, ts")
      .eq("source", map.source)
      .order("ts", { ascending: true })
      .limit(500);
    if (error) throw error;
    const rows = (data ?? []) as { action: string; ts: string }[];
    if (rows.length === 0) return { ok: 0, total: 0, since: null, attributable: true };
    const ok = rows.filter((r) => r.action === "executed").length;
    return { ok, total: rows.length, since: rows[0].ts, attributable: true };
  } catch {
    return { ok: 0, total: 0, since: null, attributable: false };
  }
}

export function ladderStatusMessage(status: string): string {
  if (status === "forbidden") return "Only a grants manager can change the ladder.";
  if (status === "outbound_capped") return "Messages to real people never leave drafts-first — your tap, forever.";
  if (status === "unknownskill") return "That skill isn’t in the catalog.";
  if (status === "invalidtier") return "Tier must be 1–4.";
  if (status.startsWith("error:")) return "Couldn’t reach the server — nothing changed.";
  return "Couldn’t complete that — nothing changed.";
}

/** The 4 tiers (copy, locked). v3 ships governance only — everything runs tier 1. */
export const LADDER_TIERS: { tier: number; name: string; note: string }[] = [
  { tier: 1, name: "Drafts first", note: "every action waits for your tap" },
  { tier: 2, name: "Proves itself quietly", note: "shadow-scored, still your tap" },
  { tier: 3, name: "Acts, with take-back", note: "internal + reversible only, long undo" },
  { tier: 4, name: "Runs on its own", note: "audited — never messages to real people" },
];

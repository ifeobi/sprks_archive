"use client";

/* ═══ Confidence ladder — Settings → Team (Team v3 · stage 4) ═══════════════
   Per-agent skills with their tier, frozen scope, and expiry. Promote / demote
   go through the SECURITY DEFINER RPCs (gated on manage-grants, audited; the
   outbound cap is server-derived). This panel just reflects the live
   agent_skill_tiers table — the DB is the authority.

   v3 ships the governance + taps ONLY: no agent behaviour changes tier yet
   (everything runs drafts-first). The honest line says so. Same visual language
   as ReleaseGrantsPanel. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/ui/Toast";
import { TEAM_DESKS } from "@/data/teamDesks";
import {
  fetchSkills,
  fetchActiveTiers,
  promoteSkill,
  demoteSkill,
  subscribeToTiers,
  ladderStatusMessage,
  LADDER_TIERS,
  type AgentSkill,
  type SkillTier,
} from "@/lib/supabase/teamLadderRepo";

export function TeamLadderPanel() {
  const toast = useToast();
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [tiers, setTiers] = useState<SkillTier[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [sk, ti] = await Promise.all([fetchSkills(), fetchActiveTiers()]);
      setSkills(sk);
      setTiers(ti);
    } catch {
      /* offline — keep whatever we have */
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void load();
    let t: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeToTiers(() => { if (t) clearTimeout(t); t = setTimeout(() => void load(), 250); });
    return () => { if (t) clearTimeout(t); unsub(); };
  }, [load]);

  const skillByKey = useMemo(() => new Map(skills.map((s) => [s.skillKey, s])), [skills]);
  const tierFor = useCallback(
    (agentId: string, skillKey: string) => tiers.find((t) => t.agentId === agentId && t.skillKey === skillKey),
    [tiers],
  );

  const act = useCallback(
    async (agentId: string, skillKey: string, dir: "up" | "down") => {
      const key = `${agentId}:${skillKey}`;
      const cur = tierFor(agentId, skillKey)?.tier ?? 1;
      setBusy(key);
      const res = dir === "up"
        ? await promoteSkill(agentId, skillKey, Math.min(cur + 1, 4))
        : await demoteSkill(agentId, skillKey, Math.max(cur - 1, 1));
      setBusy(null);
      if (res.status === "ok") await load();
      else toast.show(ladderStatusMessage(res.status), "error");
    },
    [tierFor, load, toast],
  );

  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <div className="flex items-start gap-3 px-3 py-2.5 border-b border-gray-100">
        <div className="flex-1">
          <div className="text-[12px] font-semibold text-gray-800">Confidence ladder</div>
          <div className="text-[10.5px] text-gray-400 leading-relaxed">
            The tier each agent skill has earned. Promote / demote are server-checked and audited — only a
            grants manager can change them, and messages to real people never leave drafts-first.
            <span className="mt-1 block font-medium text-gray-500">No skill runs above drafts-first yet — this is the authority the engine will consult; nothing here changes what an agent does today.</span>
          </div>
        </div>
      </div>

      {/* the 4 tiers, plainly */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-gray-100 bg-gray-50 px-3 py-2 text-[10px] text-gray-500">
        {LADDER_TIERS.map((t) => (
          <span key={t.tier}><b className="text-gray-600">{t.tier} · {t.name}</b> <span className="text-gray-400">{t.note}</span></span>
        ))}
      </div>

      <table className="w-full" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            <th className="px-3 py-2 border-b border-gray-100 text-left">Agent</th>
            <th className="px-2 py-2 border-b border-gray-100 text-left">Skill</th>
            <th className="w-16 px-2 py-2 border-b border-gray-100 text-center">Kind</th>
            <th className="w-16 px-2 py-2 border-b border-gray-100 text-center">Tier</th>
            <th className="w-24 px-2 py-2 border-b border-gray-100 text-left">Expiry</th>
            <th className="w-32 px-2 py-2 border-b border-gray-100 text-center">Change</th>
          </tr>
        </thead>
        <tbody>
          {TEAM_DESKS.flatMap((desk) =>
            desk.skills.map((skillKey) => {
              const skill = skillByKey.get(skillKey);
              const t = tierFor(desk.agentId, skillKey);
              const tier = t?.tier ?? 1;
              const outbound = skill?.skillKind === "outbound";
              const key = `${desk.agentId}:${skillKey}`;
              return (
                <tr key={key} className="text-[11px]" style={{ borderBottom: "1px solid var(--row-b,#f3f4f6)", height: 38 }}>
                  <td className="px-3"><span className="text-[12px] font-medium text-gray-800">{desk.label}</span></td>
                  <td className="px-2 text-gray-700">{skill?.label ?? skillKey}</td>
                  <td className="px-2 text-center">
                    <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${outbound ? "bg-amber-50 text-amber-700" : "bg-gray-100 text-gray-500"}`}>{outbound ? "outbound" : "internal"}</span>
                  </td>
                  <td className="px-2 text-center">
                    <span className="inline-flex items-center gap-1 rounded bg-gray-900 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums" title={LADDER_TIERS.find((x) => x.tier === tier)?.name}>{tier}</span>
                  </td>
                  <td className="px-2 text-[10.5px] text-gray-500 tabular-nums">
                    {t?.expiresAt ? new Date(t.expiresAt).toLocaleDateString() : outbound ? "capped" : "—"}
                  </td>
                  <td className="px-2">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        disabled={busy === key || !ready || tier <= 1}
                        onClick={() => void act(desk.agentId, skillKey, "down")}
                        className="rounded border border-gray-200 px-1.5 py-0.5 text-[10px] text-gray-600 hover:bg-gray-50 disabled:opacity-40"
                      >Demote</button>
                      <button
                        type="button"
                        disabled={busy === key || !ready || outbound || tier >= 4}
                        onClick={() => void act(desk.agentId, skillKey, "up")}
                        title={outbound ? "Outbound skills stay drafts-first — your tap, forever." : undefined}
                        className="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                      >Promote</button>
                    </div>
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </div>
  );
}

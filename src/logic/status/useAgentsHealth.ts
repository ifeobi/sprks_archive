"use client";

/* AI agents, as a health summary for the System status page.
 *
 * Ben's ask (2026-07-19): *"i tought we build a panel where all services and ai
 * agents are 'liveing' and can be followed."* The audit's answer was that agents
 * and services are complements, not duplicates — agents ACT and cost money,
 * services RUN and can stall — so agents become FOLLOWABLE here while all
 * control (pause, model, autonomy, spend) stays in the locked AI home.
 *
 * STRICTLY READ-ONLY, and deliberately so: the agent control room's data layer
 * is Ife's lane (ai-control-room-v2-full-spec: "UI pixels = Ben's; everything
 * below the pixels = Ife's"). This calls his existing GET only — no new
 * endpoint, no contract change, no mutation.
 *
 * Honesty rule, same as the rest of the page: when the endpoint says it isn't
 * wired, or we can't reach it, we report "not checked" — never a reassuring
 * zero. An agent registry we can't read is not the same as an agent registry
 * with nothing wrong.
 */

import { useEffect, useState } from "react";

type ApiAgentLite = {
  id: string;
  label: string;
  paused: boolean;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  runsToday: number;
};

export type AgentsHealth = {
  loading: boolean;
  /** False when the endpoint reports not-wired or the call failed — render
   *  "not checked", never a green zero. */
  available: boolean;
  total: number;
  paused: number;
  /** Agents whose last run reported an error. */
  failing: number;
  /** Names of the failing agents, for the honest one-line summary. */
  failingLabels: string[];
  ranToday: number;
  /** Most recent run across all agents. */
  lastRunAt: string | null;
};

const EMPTY: AgentsHealth = {
  loading: true,
  available: false,
  total: 0,
  paused: 0,
  failing: 0,
  failingLabels: [],
  ranToday: 0,
  lastRunAt: null,
};

/** An agent's last run counts as failed when the API says so. Kept permissive
 *  (any status containing "err"/"fail") because the worker writes a few
 *  variants; a missed failure is worse than an over-eager flag here. */
function isFailing(a: ApiAgentLite): boolean {
  if (a.lastError) return true;
  const s = (a.lastStatus ?? "").toLowerCase();
  return s.includes("err") || s.includes("fail");
}

export function deriveAgentsHealth(agents: ApiAgentLite[]): AgentsHealth {
  const failingList = agents.filter(isFailing);
  const times = agents
    .map((a) => (a.lastRunAt ? Date.parse(a.lastRunAt) : NaN))
    .filter((t) => !isNaN(t));
  return {
    loading: false,
    available: true,
    total: agents.length,
    paused: agents.filter((a) => a.paused || !a.enabled).length,
    failing: failingList.length,
    failingLabels: failingList.map((a) => a.label).slice(0, 3),
    ranToday: agents.filter((a) => (a.runsToday ?? 0) > 0).length,
    lastRunAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
  };
}

export function useAgentsHealth(): AgentsHealth {
  const [state, setState] = useState<AgentsHealth>(EMPTY);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/agents");
        const json = (await res.json()) as
          | { wired: true; agents: ApiAgentLite[] }
          | { wired: false; reason?: string };
        if (!alive) return;
        if (!res.ok || !json.wired || !Array.isArray(json.agents)) {
          setState({ ...EMPTY, loading: false });
          return;
        }
        setState(deriveAgentsHealth(json.agents));
      } catch {
        if (alive) setState({ ...EMPTY, loading: false });
      }
    };
    void load();
    // Agents are far slower-moving than a drain; a gentle refresh is enough.
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return state;
}

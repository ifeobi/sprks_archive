"use client";

/* Agents view — folder 1 of the AI money home (unified surface, 2026-07-13).
   Was the standalone "AI Agents" control room (AgentControlTab); now a VIEW
   rendered inside AiHomeTab beside "Wallet & plan", under one shared money
   header. The header owns Today's spent/cap/pause-all + the wallet chip, so
   this view drops its own Today card and receives the shared agent state as
   props (so a Pause-all from the header refreshes this table too).

   One surface for every AI agent on the platform: what it runs on, what it
   spends (USD — the Anthropic invoice currency), and the levers (pause /
   resume / model / autonomy / run-now). Plus, re-homed here so ALL "how much
   rope" lives in one folder:
     · Chat skills (the trust ladder) — moved from the old AI Budget tab.
     · Recent AI activity — moved from the old AI Budget tab.
   And the old "Background AI" ledger table dissolves into "Where it went"
   (same ai_spend_log ledger) — its Today/Month totals ride the card header.

   Data:
     props (from AiHomeTab): agents registry + models + approval + daily cap +
                             worker today/month + act()/busy (shared control)
     ai_spend_series RPC      — bucketed range rollup for the chart/compare
     operator_capability_trust — the Chat-skills rope (client repo, unchanged)
     ai_decision_log          — Recent AI activity (client repo, unchanged)

   Honest by construction: spend shows only what the ledger really recorded —
   doc-import bills OpenAI with no ledger and is labelled untracked, never $0;
   the trust store / activity log show honest "unavailable" states, never fake. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useFormat } from "@/lib/format/useFormat";
import { agoShort } from "@/logic/status/progressFormat";
import { useAiModelFailures, useAiSourceHealth, type AiSourceHealth } from "@/lib/supabase/aiHealthRepo";
import { ACCENT } from "@/ui/tokens";
import { compactTokens, type NumberRenderer } from "./aiTokens";
import { fetchSpendSeries, type SpendBucketRow, type SpendSeries } from "@/lib/supabase/aiSpendRepo";
import {
  fetchRecentDecisions,
  type DecisionFeed,
} from "@/lib/supabase/aiDecisionLogRepo";
import {
  fetchTrustForOperator,
  setStage,
  type TrustFeed,
  type TrustStage,
} from "@/lib/supabase/aiTrustRepo";
import { getCurrentUser } from "@/data/users";
import { TEAM_DESKS, deskGoverningIds } from "@/data/teamDesks";

/* ── Which weekly limit bucket a model draws from ──────────────────────────
 * The flat Claude plan meters TWO weekly windows: one across all models, and a
 * second, tighter one that only Opus draws from. Which window a model spends
 * against changes what running it costs you in headroom, and nothing on this
 * page said so.
 *
 * A deliberately static, honest mapping off the model id — the plan does not
 * publish a machine-readable model-to-bucket list, so inferring one would be
 * invention. Unknown id ⇒ no chip at all rather than a guessed one. */
function windowBucket(modelId: string | undefined): "opus" | "all" | null {
  const id = (modelId ?? "").trim().toLowerCase();
  if (!id || id === "unknown") return null;
  if (id.includes("opus")) return "opus";
  if (id.includes("claude") || id.includes("sonnet") || id.includes("haiku")) return "all";
  return null;
}

/** Locale-aware USD renderer — every money string in this view goes through
 *  the Regional-format picker via useFormat().money. */
type Money = (n: number, decimals?: 0 | 2) => string;

/* ── API shapes (mirrors /api/agents) — exported for the unified host ── */
export type ApiAgent = {
  id: string;
  label: string;
  description: string | null;
  category: string;
  model: string | null;
  enabled: boolean;
  paused: boolean;
  autonomy: "suggest" | "supervised" | "act";
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  runsToday: number;
  canRunNow: boolean;
  allowedModels: string[];
  /** What this agent will actually run right now (stored slug after the policy
   *  fallback, the fleet provider preference and the transport pin). Optional so
   *  a page served by an older API build still renders. */
  effectiveModel?: {
    slug: string;
    modelId: string;
    provider: string;
    /** The app's answer only — the worker runs this row on the fleet's
     *  provider, so the two runtimes genuinely differ. */
    frontendOnly?: boolean;
  };
};
export type ApiModel = { slug: string; modelId: string; label: string; wired: boolean };
export type ApprovalRate = { approvals: number; total: number; rate: number };
/** Trust-ladder capability descriptor (from /api/agent). */
type TrustCap = { name: string; label: string; readOnly: boolean; redZone: boolean; defaultStage: TrustStage };

/* Ledger source → registry agent id, where history predates the id alignment.
   Everything else matches by identity (the FE writer stamps registry ids). */
const SOURCE_ALIAS: Record<string, string> = {
  "movement-extract": "movement-scanner",
  "abbrev-sweep": "abbreviation-sweep",
  "curator-escalation": "enquiry-curator-escalation",
};
/** Agents whose spend never reaches the ledger (bills a provider we don't
 *  meter yet). Shown as "untracked", never as a fake zero. */
const UNTRACKED = new Set(["doc-import"]);

/** The three autonomous SEND lanes — the ones that dispatch on their own. Kept in
 *  step with the worker's dispatch-time gate (sprks-worker src/sendGate.ts GateLane;
 *  outbound-queue has no row of its own and is governed by the global kill). Grouped
 *  together so an operator sees every self-sending lane in one place. */
const SEND_LANES = new Set(["livechat-concierge", "auction-notify", "auction-booking"]);

/* ── date helpers ── */
type Scope = "day" | "week" | "month" | "fortnight";
type ComparePreset = "prev" | "lastMonth" | "lastYear";
const DAY_MS = 86400000;
const fmtDayLong = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const fmtDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** Local calendar-day key (y-m-d in the VIEWER's zone). One definition shared by
 *  the chart and the agent drawer so their day-bucket matching can never drift. */
const localDayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Local midnight N days before today — the honest left edge of a rolling window
 *  (never a mid-day "now" instant, which would clip the oldest day's bucket). */
function midnightDaysAgo(days: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return d;
}
/** Shift a date by whole months with day-of-month clamping, so Feb 29 / month-end
 *  anchors don't roll forward into the next month (the leap-year compare bug). */
function shiftMonthsClamped(d: Date, months: number): Date {
  const anchorDay = d.getDate();
  const x = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const lastDay = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(anchorDay, lastDay));
  return x;
}
function startOfWeek(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function rangeFor(scope: Scope, anchor: Date): [Date, Date] {
  const day = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  if (scope === "day") return [day, day];
  if (scope === "week") {
    const s = startOfWeek(day);
    const e = new Date(s); e.setDate(e.getDate() + 6);
    return [s, e];
  }
  if (scope === "month") {
    return [new Date(day.getFullYear(), day.getMonth(), 1), new Date(day.getFullYear(), day.getMonth() + 1, 0)];
  }
  const s = new Date(day); s.setDate(s.getDate() - 13);
  return [s, day];
}
function compareRange(r: [Date, Date], preset: ComparePreset): [Date, Date] {
  const len = Math.round((r[1].getTime() - r[0].getTime()) / DAY_MS) + 1;
  if (preset === "lastMonth" || preset === "lastYear") {
    const s = shiftMonthsClamped(r[0], preset === "lastMonth" ? -1 : -12);
    const e = new Date(s); e.setDate(e.getDate() + len - 1);
    return [s, e];
  }
  const e = new Date(r[0].getTime() - DAY_MS);
  const s = new Date(e.getTime() - (len - 1) * DAY_MS);
  return [s, e];
}
/** [start, endExclusive) ISO pair for the RPC. */
function isoRange(r: [Date, Date]): [string, string] {
  const end = new Date(r[1]); end.setDate(end.getDate() + 1);
  return [r[0].toISOString(), end.toISOString()];
}

const pctTxt = (n: number) => (n > 0 ? "+" : "") + Math.round(n) + "%";

/* ── Last OK — derived agent health ──────────────────────────────────────────
   Reads the two ledgers instead of ai_agents.last_status, which is stamped when
   the job LOOP finishes and therefore said "ok" for the whole 21-hour outage on
   2026-07-30 while the agents achieved nothing. Red = it has failed and not
   succeeded once in the window; that combination is the outage signature. */
function okTitle(h: AiSourceHealth | undefined): string {
  if (!h) return "No ledger rows for this agent in the last hour";
  return `${h.successes} ok / ${h.failures} failed in the last hour`;
}

function LastOk({ h }: { h: AiSourceHealth | undefined }) {
  if (!h || !h.lastSuccessAt) return <span className="text-gray-300">—</span>;
  const bad = h.failures > 0 && h.successes === 0;
  return (
    <span className={bad ? "text-red-600" : "text-gray-400"}>
      {agoShort(h.lastSuccessAt)}
      {bad ? ` · ${h.lastHttpStatus ?? "err"}` : ""}
    </span>
  );
}

/* Sum a series' rows per key over the whole range. */
function sumBy(rows: SpendBucketRow[], key: (r: SpendBucketRow) => string): Map<string, { usd: number; calls: number; tokens: number }> {
  const out = new Map<string, { usd: number; calls: number; tokens: number }>();
  for (const r of rows) {
    const k = key(r);
    const cur = out.get(k) ?? { usd: 0, calls: 0, tokens: 0 };
    cur.usd += r.usd; cur.calls += r.calls; cur.tokens += r.tokens;
    out.set(k, cur);
  }
  return out;
}

/* The view's display unit. USD is the honest unit on pay-per-use (real dollars
   billed); TOKENS is the honest unit on the flat subscription (no dollars move
   per call — $ figures there are value at API list price). */
type SpendUnit = "usd" | "tokens";

export type AgentsViewProps = {
  agents: ApiAgent[];
  models: ApiModel[];
  approval: Record<string, ApprovalRate>;
  /** Daily alert/display cap (USD) — passed for the drawer's context only; the
   *  shared header owns the Today card. */
  capUsd: number;
  workerToday: {
    todayUsd: number;
    mtdUsd: number;
    todayCalls: number;
    todayTokens: number;
    mtdTokens: number;
    available: boolean;
    tokensAvailable: boolean;
  } | null;
  /** Shared control action (owned by the host so a header Pause-all and a
   *  per-agent control refresh the SAME registry payload). */
  act: (action: string, extra?: Record<string, string>) => Promise<void>;
  busy: string | null;
  /** True once the host's first agents fetch has resolved (so we can tell
   *  "loading" from a genuinely empty registry). */
  loaded: boolean;
  /** False when /api/agents reported the registry isn't reachable — the table
   *  shows an honest note instead of a fake-empty "no agents". */
  wired: boolean;
  /** True when the effective billing mode is the flat subscription — the view
   *  defaults its display unit to TOKENS there ($ is value, not money). */
  isSubscription: boolean;
};

export function AgentsView({ agents, models, approval, workerToday, act, busy, loaded, wired, isSubscription }: AgentsViewProps) {
  const fmt = useFormat();
  const usd = useCallback<Money>((n, decimals = 2) => fmt.money(n, "USD", { decimals }), [fmt]);
  const numR = useCallback<NumberRenderer>((n, d) => fmt.number(n, { decimals: d }), [fmt]);
  const operatorId = getCurrentUser().id;

  /* Derived per-agent health (ai_source_health) — the honest counterpart to the
     stamped lastStatus. Re-keyed through SOURCE_ALIAS for the same reason the
     spend rollup is: a few ledger sources predate the registry-id alignment
     ('movement-extract' is the agent 'movement-scanner'), so a raw get(a.id)
     would silently show "—" for them and read as "never succeeded". */
  const rawSrcHealth = useAiSourceHealth(60);
  /* Rejections per MODEL, last hour — the half of the story the spend ledger
     cannot tell (it only records successes, so a model being refused just
     shows a shrinking bar). Shown in the Models view beside the spend. */
  const modelFailures = useAiModelFailures(60);
  const srcHealth = useMemo(() => {
    const out = new Map<string, AiSourceHealth>();
    for (const [source, h] of rawSrcHealth) out.set(SOURCE_ALIAS[source] ?? source, h);
    return out;
  }, [rawSrcHealth]);

  const [scope, setScope] = useState<Scope>("week");
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [compare, setCompare] = useState(false);
  const [cmpPreset, setCmpPreset] = useState<ComparePreset>("prev");
  const [series, setSeries] = useState<SpendSeries | null>(null);
  const [cmpSeries, setCmpSeries] = useState<SpendBucketRow[]>([]);
  const [breakdown, setBreakdown] = useState<"agent" | "category" | "model">("agent");
  const [drawer, setDrawer] = useState<ApiAgent | null>(null);
  /* One rolling 30-day daily series for the whole view — fetched once, filtered
     per agent for the drawer. Keeps every drawer open instant, and (like the
     main chart) honours `available` so an unapplied RPC reads as "unavailable",
     never a fabricated $0.00. */
  const [trend30, setTrend30] = useState<SpendSeries | null>(null);
  /* Chat skills (trust ladder) + Recent AI activity — moved here from the old
     AI Budget tab; plain client repo reads, behaviour unchanged. */
  const [caps, setCaps] = useState<TrustCap[]>([]);
  const [trust, setTrust] = useState<TrustFeed | null>(null);
  const [decisions, setDecisions] = useState<DecisionFeed | null>(null);

  /* Display unit — follows the billing mode until the operator picks one:
     subscription defaults to tokens, pay-per-use to $. */
  const [unitOverride, setUnitOverride] = useState<SpendUnit | null>(null);
  const unit: SpendUnit = unitOverride ?? (isSubscription ? "tokens" : "usd");
  /* The token unit needs the token-rollup RPC (20260714); until it's applied
     on this environment we fall back to $ value with a note — never fake 0s. */
  const tokensWired = series ? series.tokensAvailable : true;
  const effUnit: SpendUnit = unit === "tokens" && !tokensWired ? "usd" : unit;
  const val = useCallback(
    (n: number, axisTick = false) => (effUnit === "tokens" ? compactTokens(n, numR) : usd(n, axisTick ? 0 : 2)),
    [effUnit, numR, usd],
  );

  const range = useMemo(() => rangeFor(scope, anchor), [scope, anchor]);

  /* Viewer's IANA zone — the RPC now buckets day/hour boundaries in THIS zone so
     they align with the locally-iterated calendar days below (else a non-UTC
     day's first hours fall into the prior bucket and undercount). */
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const reloadTrust = useCallback(async () => {
    setTrust(await fetchTrustForOperator(operatorId));
  }, [operatorId]);

  /* Capabilities (for the Chat-skills labels), trust rows + activity feed. */
  useEffect(() => {
    let alive = true;
    void fetch("/api/agent")
      .then((r) => r.json())
      .then((j) => {
        if (alive && j && Array.isArray(j.capabilities)) setCaps(j.capabilities as TrustCap[]);
      })
      .catch(() => {});
    void fetchTrustForOperator(operatorId).then((t) => { if (alive) setTrust(t); });
    void fetchRecentDecisions(25).then((d) => { if (alive) setDecisions(d); });
    return () => { alive = false; };
  }, [operatorId]);

  /* Rolling 30-day daily trend for the per-agent drawer — one fetch for the view,
     bucketed in the viewer's zone (p_tz) so its day keys line up with the local
     calendar below. Anchored at local midnight 29 days back through end-of-today. */
  useEffect(() => {
    let stale = false;
    const from = midnightDaysAgo(29).toISOString();
    const to = new Date(new Date().setHours(24, 0, 0, 0)).toISOString();
    void fetchSpendSeries(from, to, "day", tz).then((s) => { if (!stale) setTrend30(s); });
    return () => { stale = true; };
  }, [tz]);

  useEffect(() => {
    let stale = false;
    const bucket = scope === "day" ? "hour" : "day";
    const [from, to] = isoRange(range);
    void fetchSpendSeries(from, to, bucket, tz).then((s) => { if (!stale) setSeries(s); });
    if (compare) {
      const [cf, ct] = isoRange(compareRange(range, cmpPreset));
      void fetchSpendSeries(cf, ct, bucket, tz).then((s) => { if (!stale) setCmpSeries(s.rows); });
    } else {
      setCmpSeries([]);
    }
    return () => { stale = true; };
  }, [range, scope, compare, cmpPreset, tz]);

  function step(dir: -1 | 1) {
    const a = new Date(anchor);
    if (scope === "day") a.setDate(a.getDate() + dir);
    else if (scope === "week") a.setDate(a.getDate() + 7 * dir);
    else if (scope === "month") a.setMonth(a.getMonth() + dir);
    else a.setDate(a.getDate() + 14 * dir);
    setAnchor(a);
  }

  /* Range cost per registry agent (aliased) + leftover raw sources. */
  const agentCost = useMemo(() => {
    const bySource = sumBy(series?.rows ?? [], (r) => SOURCE_ALIAS[r.source] ?? r.source);
    const cmpBySource = sumBy(cmpSeries, (r) => SOURCE_ALIAS[r.source] ?? r.source);
    const known = new Set(agents.map((a) => a.id));
    const other: Array<{ source: string; usd: number; calls: number; tokens: number }> = [];
    bySource.forEach((v, k) => { if (!known.has(k)) other.push({ source: k, ...v }); });
    other.sort((a, b) => b.usd - a.usd);
    return { bySource, cmpBySource, other };
  }, [series, cmpSeries, agents]);

  /* Chart buckets: total per bucket (in the display unit), hour-filled for day
     scope / day-filled otherwise. */
  const chart = useMemo(() => {
    const bucketTotals = (rows: SpendBucketRow[], byHour: boolean) => {
      const m = new Map<string, number>();
      for (const r of rows) {
        const k = byHour ? String(Date.parse(r.bucketIso)) : localDayKey(new Date(r.bucketIso));
        m.set(k, (m.get(k) ?? 0) + (effUnit === "tokens" ? r.tokens : r.usd));
      }
      return m;
    };
    const byHour = scope === "day";
    const main = bucketTotals(series?.rows ?? [], byHour);
    const cmp = bucketTotals(cmpSeries, byHour);
    const buckets: Array<{ label: string; v: number; c: number | null; date: Date }> = [];
    if (byHour) {
      const d0 = range[0];
      const [cmpStart] = compare ? compareRange(range, cmpPreset) : [null];
      for (let h = 0; h < 24; h++) {
        const t = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), h);
        const ct = cmpStart ? new Date(cmpStart.getFullYear(), cmpStart.getMonth(), cmpStart.getDate(), h) : null;
        buckets.push({
          label: String(h).padStart(2, "0") + ":00",
          v: main.get(String(t.getTime())) ?? 0,
          c: compare ? (ct ? cmp.get(String(ct.getTime())) ?? 0 : 0) : null,
          date: t,
        });
      }
    } else {
      const [cmpStart] = compare ? compareRange(range, cmpPreset) : [null];
      let i = 0;
      for (let d = new Date(range[0]); d <= range[1]; d = new Date(d.getTime() + DAY_MS), i++) {
        let c: number | null = null;
        if (compare && cmpStart) {
          c = cmp.get(localDayKey(new Date(cmpStart.getTime() + i * DAY_MS))) ?? 0;
        }
        buckets.push({ label: fmtDay(d), v: main.get(localDayKey(d)) ?? 0, c, date: new Date(d) });
      }
    }
    return buckets;
  }, [series, cmpSeries, scope, range, compare, cmpPreset, effUnit]);

  const rangeTotal = chart.reduce((s, b) => s + b.v, 0);
  const cmpTotal = compare ? chart.reduce((s, b) => s + (b.c ?? 0), 0) : 0;
  const rangeCalls = (series?.rows ?? []).reduce((s, r) => s + r.calls, 0);

  const modelLabel = (slug: string) => models.find((m) => m.slug === slug)?.label ?? slug;

  /* Breakdown rows for the "Where it went" card, in the display unit. Agent
     rows carry the agent so the row can open that agent's drawer (the
     "inspect culprit" path). */
  const breakdownRows = useMemo(() => {
    type Row = {
      name: string;
      sub?: string;
      v: number;
      cmpV: number | null;
      untracked?: boolean;
      agent?: ApiAgent;
      /** Set ONLY on real model rows — never on the "N more" rollup, and never
       *  in the Agents / Lanes views, so the model-only columns can't appear
       *  against something that is not a model. */
      modelId?: string;
    };
    const rows: Row[] = [];
    const pick = (x?: { usd: number; tokens: number }) => (x ? (effUnit === "tokens" ? x.tokens : x.usd) : 0);
    const seen = (x?: { usd: number; tokens: number }) => (x ? x.usd > 0.0005 || x.tokens > 0 : false);
    const cmpVal = (k: string) => (compare ? pick(agentCost.cmpBySource.get(k)) : null);
    if (breakdown === "agent") {
      for (const a of agents) {
        const v = agentCost.bySource.get(a.id);
        if (UNTRACKED.has(a.id)) rows.push({ name: a.label, sub: modelLabel(a.model ?? ""), v: 0, cmpV: null, untracked: true, agent: a });
        else if (v && seen(v)) rows.push({ name: a.label, sub: modelLabel(a.model ?? ""), v: pick(v), cmpV: cmpVal(a.id), agent: a });
      }
      for (const o of agentCost.other) rows.push({ name: o.source, sub: "unregistered", v: pick(o), cmpV: cmpVal(o.source) });
    } else if (breakdown === "category") {
      const catOf = new Map(agents.map((a) => [a.id, a.category] as const));
      const byCat = new Map<string, { v: number; cmp: number }>();
      agentCost.bySource.forEach((x, k) => {
        const cat = catOf.get(k) ?? "other";
        const cur = byCat.get(cat) ?? { v: 0, cmp: 0 };
        cur.v += pick(x); cur.cmp += compare ? pick(agentCost.cmpBySource.get(k)) : 0;
        byCat.set(cat, cur);
      });
      byCat.forEach((x, k) => rows.push({ name: k, v: x.v, cmpV: compare ? x.cmp : null }));
    } else {
      const byModel = sumBy(series?.rows ?? [], (r) => r.model || "unknown");
      const cmpByModel = sumBy(cmpSeries, (r) => r.model || "unknown");
      byModel.forEach((x, k) =>
        rows.push({ name: k, v: pick(x), cmpV: compare ? pick(cmpByModel.get(k)) : null, modelId: k }),
      );
    }
    rows.sort((a, b) => b.v - a.v);
    const shown = rows.slice(0, 10);
    const rest = rows.slice(10);
    if (rest.length > 0) {
      shown.push({
        name: `${rest.length} more`,
        v: rest.reduce((s, r) => s + r.v, 0),
        cmpV: compare ? rest.reduce((s, r) => s + (r.cmpV ?? 0), 0) : null,
      });
    }
    return shown;
  }, [breakdown, agents, agentCost, series, cmpSeries, compare, models, effUnit]); // eslint-disable-line react-hooks/exhaustive-deps

  const breakdownMax = Math.max(0.01, ...breakdownRows.map((r) => r.v));

  /* Delta chip helper — this is a cost surface: up is red, down is emerald. */
  const Delta = ({ v, c }: { v: number; c: number | null }) => {
    if (!compare || c == null || c < 0.005) return null;
    const d = ((v - c) / c) * 100;
    const cls = Math.abs(d) < 1 ? "text-gray-400" : d > 0 ? "text-red-600" : "text-emerald-600";
    return <span className={`text-[10px] font-semibold tabular-nums ml-1.5 ${cls}`}>{pctTxt(d)}</span>;
  };

  /* Group the flat registry into readable FAMILIES so an operator can tell a
     desk's identity from its worker lanes (labels only — never a raw id in a
     header): each desk (registry order) shows its canonical row + its worker
     aliases, then the self-dispatching send lanes, then everything else. */
  const families = useMemo(() => {
    const byId = new Map(agents.map((a) => [a.id, a] as const));
    const claimed = new Set<string>();
    const out: Array<{ key: string; label: string; agents: ApiAgent[] }> = [];
    // 1 · desk families — canonical agent row first, then its worker-lane aliases.
    for (const desk of TEAM_DESKS) {
      const members: ApiAgent[] = [];
      for (const id of deskGoverningIds(desk)) {
        const a = byId.get(id);
        if (a && !claimed.has(a.id)) {
          members.push(a);
          claimed.add(a.id);
        }
      }
      if (members.length) out.push({ key: `desk:${desk.channelName}`, label: desk.label, agents: members });
    }
    // 2 · autonomous senders — the lanes that send on their own, one plain section.
    const senders = agents.filter((a) => SEND_LANES.has(a.id) && !claimed.has(a.id));
    senders.forEach((a) => claimed.add(a.id));
    if (senders.length) out.push({ key: "senders", label: "Autonomous senders", agents: senders });
    // 3 · everything unmatched.
    const others = agents.filter((a) => !claimed.has(a.id));
    if (others.length) out.push({ key: "other", label: "Other helpers", agents: others });
    return out;
  }, [agents]);

  return (
    <div className="px-6 py-5 max-w-6xl">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Every AI agent on the platform — what it runs on, what it spends, and how much rope it
        has.{" "}
        {isSubscription
          ? "On the flat subscription no dollars move per call — token spend is the unit that matters; $ figures are the work's value at API list price."
          : "Spend is the complete per-call ledger in USD (the Anthropic invoice currency)."}{" "}
        Applies platform-wide, not per user.
      </div>

      {/* ── Time navigator ── */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex bg-gray-100 rounded-md p-0.5 shrink-0">
          {(["day", "week", "month", "fortnight"] as Scope[]).map((s) => (
            <button
              key={s}
              onClick={() => setScope(s)}
              className={`px-2.5 py-0.5 text-[11px] font-medium rounded ${scope === s ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
            >
              {s === "day" ? "Day" : s === "week" ? "Week" : s === "month" ? "Month" : "14 days"}
            </button>
          ))}
        </div>
        <button onClick={() => step(-1)} className="px-2 py-0.5 text-[12px] border border-gray-200 rounded hover:bg-gray-50" aria-label="Previous period">‹</button>
        <button onClick={() => step(1)} className="px-2 py-0.5 text-[12px] border border-gray-200 rounded hover:bg-gray-50" aria-label="Next period">›</button>
        <span className="text-[12px] font-semibold tabular-nums">
          {scope === "day" ? fmtDayLong(range[0]) : `${fmtDay(range[0])} – ${fmtDayLong(range[1])}`}
        </span>
        <button onClick={() => setAnchor(new Date())} className="px-2.5 py-0.5 text-[11px] border border-gray-200 rounded hover:bg-gray-50">Today</button>
        <button
          onClick={() => setCompare((v) => !v)}
          className={`px-2.5 py-0.5 text-[11px] font-medium border rounded ${compare ? "bg-gray-800 text-white border-gray-800" : "border-gray-200 hover:bg-gray-50"}`}
        >
          Compare
        </button>
        {compare && (
          <select
            value={cmpPreset}
            onChange={(e) => setCmpPreset(e.target.value as ComparePreset)}
            className="px-2 py-0.5 text-[11px] border border-gray-200 rounded bg-white outline-none focus:border-gray-400"
          >
            <option value="prev">vs previous period</option>
            <option value="lastMonth">vs same period last month</option>
            <option value="lastYear">vs same period last year</option>
          </select>
        )}
        <span className="flex-1" />
        {/* Unit toggle — defaults by billing mode (subscription → tokens). */}
        <div className="flex bg-gray-100 rounded-md p-0.5 shrink-0">
          {(["tokens", "usd"] as SpendUnit[]).map((u) => (
            <button
              key={u}
              onClick={() => setUnitOverride(u)}
              aria-pressed={unit === u}
              title={u === "tokens" ? "Show token spend" : "Show $ (value at API list price on the subscription)"}
              className={`px-2.5 py-0.5 text-[11px] font-medium rounded ${unit === u ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
            >
              {u === "tokens" ? "Tokens" : "$"}
            </button>
          ))}
        </div>
      </div>
      {unit === "tokens" && !tokensWired && (
        <div className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
          Token counts unavailable — the token-rollup migration isn&apos;t applied on this
          environment yet; showing $ value instead.
        </div>
      )}

      {/* ── Selected period + chart ── */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 mt-4">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-3">Selected period</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-3">
          <div>
            <div className="text-[18px] font-bold tabular-nums">{val(rangeTotal)}<Delta v={rangeTotal} c={compare ? cmpTotal : null} /></div>
            <div className="text-[10px] text-gray-400">{effUnit === "tokens" ? "Tokens" : "Spend"}</div>
          </div>
          <div>
            <div className="text-[18px] font-bold tabular-nums">{fmt.number(rangeCalls)}</div>
            <div className="text-[10px] text-gray-400">Calls</div>
          </div>
          <div>
            <div className="text-[18px] font-bold tabular-nums">{rangeCalls ? val(rangeTotal / rangeCalls) : "—"}</div>
            <div className="text-[10px] text-gray-400">{effUnit === "tokens" ? "Avg tokens per call" : "Avg per call"}</div>
          </div>
        </div>
        {series && !series.available ? (
          <div className="text-[11px] text-gray-400 py-6 text-center">
            Spend series unavailable — the ai_spend_series migration isn&apos;t applied on this environment yet.
          </div>
        ) : (
          <SpendChart buckets={chart} compare={compare} money={val} onDrill={(d) => { setAnchor(d); setScope("day"); }} drillable={scope !== "day"} />
        )}
      </div>

      {/* ── Where it went — THE single worker-ledger presentation. The old
           "Background AI" table dissolved into this; its Today/Month totals
           ride the header line (same ai_spend_log ledger, same figures). ── */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 mt-4">
        <div className="flex items-center justify-between mb-1 gap-3 flex-wrap">
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Where it went</div>
          <div className="flex items-center gap-3">
            {workerToday?.available && (
              <div className="text-[11px] text-gray-600 tabular-nums">
                {effUnit === "tokens" && workerToday.tokensAvailable
                  ? `Today ${compactTokens(workerToday.todayTokens, numR)} · This month ${compactTokens(workerToday.mtdTokens, numR)} tokens`
                  : `Today ${usd(workerToday.todayUsd)} · This month ${usd(workerToday.mtdUsd)}`}
              </div>
            )}
            <div className="flex bg-gray-100 rounded-md p-0.5">
              {(["agent", "category", "model"] as const).map((b) => (
                <button
                  key={b}
                  onClick={() => setBreakdown(b)}
                  className={`px-2 py-0.5 text-[10px] font-medium rounded capitalize ${breakdown === b ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
                >
                  {b === "agent" ? "Agents" : b === "category" ? "Lanes" : "Models"}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="text-[10px] text-gray-400 mb-2.5">
          One ledger — Agents, Lanes and Models are three views of the same complete worker spend
          ({effUnit === "tokens" ? "tokens" : "USD"}).
          {breakdown === "agent" && " Click an agent to inspect it."}
          {/* The honest bound on every figure in this card (Sol spar fold-in):
              the plan window also absorbs Anthropic-side weighting and usage
              from OUTSIDE Sprks on the same account, so presenting these as a
              share of that window would fabricate a causal link. The window
              column says which bucket a model DRAWS FROM — never how much of
              it Sprks used. */}
          {breakdown === "model" &&
            " Figures are Sprks-recorded usage, not a share of the Anthropic plan window."}
        </div>
        {breakdownRows.length === 0 && (
          <div className="text-[11px] text-gray-400 py-3">No recorded spend in this period.</div>
        )}
        {breakdown === "model" && breakdownRows.length > 0 && (
          <div className="flex items-center gap-3 pb-1 border-b border-gray-100 text-[9px] font-semibold uppercase tracking-wider text-gray-400">
            <div className="flex-1 min-w-0">Model</div>
            <div className="w-[124px] shrink-0 hidden sm:block">Limit window</div>
            <div className="w-[68px] text-right shrink-0">Rejected 1h</div>
            <div className="w-24 shrink-0" />
            <div className="w-16 text-right shrink-0">{effUnit === "tokens" ? "Tokens" : "Cost"}</div>
            <div className="w-8 text-right shrink-0">Share</div>
            {compare && <div className="w-10 shrink-0" />}
          </div>
        )}
        {breakdownRows.map((r) => {
          const bucket = windowBucket(r.modelId);
          const rejected = r.modelId ? (modelFailures.counts.get(r.modelId) ?? 0) : 0;
          const inner = (
            <>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] font-medium text-gray-700 truncate">
                  {r.name}
                  {r.sub ? <span className="text-gray-400 font-normal"> · {r.sub}</span> : null}
                </div>
              </div>
              {r.untracked ? (
                <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 shrink-0">untracked · OpenAI</span>
              ) : (
                <>
                  {r.modelId !== undefined && (
                    <>
                      {/* Which weekly window this model spends against. Absent
                          for a model id we don't recognise — a guessed bucket
                          would be worse than none. */}
                      <div className="w-[124px] shrink-0 hidden sm:block">
                        {bucket === "opus" ? (
                          <span
                            className="text-[10px] px-1.5 border border-accent-ring rounded text-accent-ink bg-white whitespace-nowrap"
                            title="Opus draws from its OWN weekly window, separate from (and tighter than) the all-model one."
                          >
                            7-day · Opus only
                          </span>
                        ) : bucket === "all" ? (
                          <span
                            className="text-[10px] px-1.5 border border-gray-200 rounded text-gray-500 bg-white whitespace-nowrap"
                            title="Draws from the plan's weekly window shared by all models."
                          >
                            7-day · all models
                          </span>
                        ) : null}
                      </div>
                      {/* Rejections in the last hour, from the failure ledger.
                          Blank — not zero — when the ledger can't be read: a
                          reassuring 0 we cannot stand behind is the exact lie
                          that ledger exists to end. */}
                      <div
                        className={`w-[68px] text-right text-[11px] tabular-nums shrink-0 ${
                          rejected > 0 ? "text-red-600 font-semibold" : "text-gray-400"
                        }`}
                        title={
                          modelFailures.available
                            ? "Calls on this model that Anthropic (or our own cap) refused in the last hour."
                            : "The failure ledger can't be read from this session."
                        }
                      >
                        {modelFailures.available ? rejected : "—"}
                      </div>
                    </>
                  )}
                  <div className="w-24 h-1.5 bg-gray-100 rounded-full overflow-hidden shrink-0">
                    <div className="h-full bg-gray-400 rounded-full" style={{ width: `${Math.round((r.v / breakdownMax) * 100)}%` }} />
                  </div>
                  <div className="text-[11px] text-gray-500 tabular-nums w-16 text-right shrink-0">{val(r.v)}</div>
                  <div className="text-[10px] text-gray-400 w-8 text-right tabular-nums shrink-0">
                    {rangeTotal > 0 ? Math.round((r.v / rangeTotal) * 100) : 0}%
                  </div>
                  {compare && <div className="w-10 text-right shrink-0"><Delta v={r.v} c={r.cmpV} /></div>}
                </>
              )}
            </>
          );
          return r.agent ? (
            <button
              key={r.name + (r.sub ?? "")}
              type="button"
              onClick={() => setDrawer(r.agent!)}
              className="w-full flex items-center gap-3 py-1.5 text-left rounded hover:bg-gray-50 -mx-1 px-1"
              title={`Inspect ${r.name}`}
            >
              {inner}
            </button>
          ) : (
            <div key={r.name + (r.sub ?? "")} className="flex items-center gap-3 py-1.5">
              {inner}
            </div>
          );
        })}
      </div>

      {/* ── Path to automation (weighted autonomy across the live registry) ── */}
      {agents.length > 0 && <AutomationGauge agents={agents} />}

      {/* ── Chat skills — the same rope, for Ask SPRKS (trust ladder) ── */}
      <ChatSkillsCard caps={caps} trust={trust} operatorId={operatorId} setTrust={setTrust} reloadTrust={reloadTrust} />

      {/* ── Agents table ── */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 mt-4">
        <div className="flex items-baseline justify-between mb-1">
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Agents</div>
          <div className="text-[10px] text-gray-400">cost = selected period · click a name for detail · controls apply immediately</div>
        </div>
        {!loaded && <div className="text-[11px] text-gray-400 py-3">Loading agents…</div>}
        {loaded && !wired && (
          <div className="text-[11px] text-gray-500 py-3 leading-relaxed">
            The agent registry isn&apos;t reachable from this environment. Spend and controls need the
            Supabase service connection.
          </div>
        )}
        {loaded && wired && agents.length === 0 && <div className="text-[11px] text-gray-400 py-3">No agents registered.</div>}
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr className="border-b border-gray-200">
                {["Status", "Agent", "Model", "Autonomy", "Approval", effUnit === "tokens" ? "Tokens" : "Cost", "Runs today", "Last run", "Last OK", ""].map((h) => (
                  <th key={h} className="text-left text-[10px] font-semibold text-gray-400 uppercase tracking-wider py-2 px-2 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {families.map((f) => (
                <CategoryRows
                  key={f.key}
                  label={f.label}
                  agents={f.agents}
                  cost={agentCost.bySource}
                  cmpCost={compare ? agentCost.cmpBySource : null}
                  models={models}
                  approval={approval}
                  busy={busy}
                  act={act}
                  Delta={Delta}
                  money={val}
                  unit={effUnit}
                  onOpen={setDrawer}
                  srcHealth={srcHealth}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Recent AI activity — the black box (moved from AI Budget) ── */}
      <ActivityFeedCard decisions={decisions} />

      {drawer && (
        <AgentDrawer
          agent={drawer}
          approval={approval[drawer.id]}
          /* The drawer subtitle names the engine that will ANSWER, not the slug
             stored against the row — under the fleet provider switch those are
             different, and two surfaces on one screen must not contradict each
             other (the table row shows both). */
          modelLabel={modelLabel(drawer.effectiveModel?.slug ?? drawer.model ?? "")}
          trend30={trend30}
          money={val}
          unit={effUnit}
          onClose={() => setDrawer(null)}
        />
      )}
    </div>
  );
}

/* ── Chat skills — the trust ladder, re-homed from the old AI Budget tab.
   Same behaviour: read skills always run, write skills propose until promoted,
   red-zone always asks; the optimistic select prevents a snap-back before the
   async reload lands. ── */
function ChatSkillsCard({
  caps,
  trust,
  operatorId,
  setTrust,
  reloadTrust,
}: {
  caps: TrustCap[];
  trust: TrustFeed | null;
  operatorId: string;
  setTrust: React.Dispatch<React.SetStateAction<TrustFeed | null>>;
  reloadTrust: () => Promise<void>;
}) {
  const writeSkills = caps.filter((c) => !c.readOnly);
  /* A refused stage write must SHOW and snap back to server truth — never
     leave the optimistic select claiming a change that didn't persist
     (control-contract: failure UI, added in the AI-money-home merge). */
  const [writeErr, setWriteErr] = useState<string | null>(null);
  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-white overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
        Chat skills — the same rope, for Ask SPRKS
      </div>
      <div className="px-3 py-2 text-[11px] text-gray-500 border-b border-gray-100 leading-relaxed">
        Read skills always run. Write skills propose for your approval until you promote them.
        Red-zone skills always ask, whatever the setting. Every change is recorded in the activity
        log below.
      </div>
      {trust === null ? (
        <div className="px-3 py-3 text-[12px] text-gray-400">Checking…</div>
      ) : !trust.available ? (
        <div className="px-3 py-3 text-[11px] text-amber-900 bg-amber-50">
          Trust store unavailable on this server — skills stay at propose-first (safe default).
        </div>
      ) : writeSkills.length === 0 ? (
        <div className="px-3 py-3 text-[11px] text-gray-500">No write skills registered yet.</div>
      ) : (
        <div className="divide-y divide-gray-100">
          {writeSkills.map((c) => {
            const row = trust.rows.find((r) => r.capability === c.name);
            const stage = row?.stage ?? c.defaultStage;
            const proven = row?.provenRuns ?? 0;
            const eligible = proven >= 10 && stage !== "autonomous";
            return (
              <div key={c.name} className="grid grid-cols-[1fr_180px_150px] gap-3 px-3 py-2 items-center">
                <div className="text-[12px] text-gray-900">{c.label}</div>
                <div>
                  {c.redZone ? (
                    <span className="text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded border text-red-700 bg-red-50 border-red-200">
                      Always asks · red zone
                    </span>
                  ) : (
                    <select
                      value={stage}
                      onChange={async (e) => {
                        const next = e.target.value as TrustStage;
                        setTrust((prev) => {
                          const base = prev ?? { rows: [], available: true };
                          const has = base.rows.some((r) => r.capability === c.name);
                          const rows = has
                            ? base.rows.map((r) => (r.capability === c.name ? { ...r, stage: next } : r))
                            : [...base.rows, { capability: c.name, stage: next, provenRuns: proven }];
                          return { ...base, rows, available: true };
                        });
                        const okSet = await setStage(operatorId, c.name, next);
                        if (okSet) {
                          setWriteErr(null);
                          await reloadTrust();
                        } else {
                          // Refused/failed write: say so and snap the select
                          // back to the server's real stage (no silent success).
                          setWriteErr(`"${c.label}" not saved — the trust store refused the change; showing the current stage.`);
                          await reloadTrust();
                        }
                      }}
                      className="text-[12px] border border-gray-300 rounded bg-white text-gray-900 px-2 py-1 focus:outline-none focus:border-gray-400"
                    >
                      <option value="copilot">Ask me every time</option>
                      <option value="supervised">Runs · I can stop it</option>
                      <option value="autonomous">Runs on its own</option>
                    </select>
                  )}
                </div>
                <div className="text-[11px] tabular-nums text-gray-500">
                  {proven} approved
                  {eligible && <span className="ml-1.5 text-emerald-700 font-medium">· ready to promote</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {writeErr && <div className="px-3 py-2 text-[11px] text-red-600 border-t border-gray-100">{writeErr}</div>}
    </div>
  );
}

/* ── Recent AI activity — the black box, re-homed from the old AI Budget tab. ── */
function ActivityFeedCard({ decisions }: { decisions: DecisionFeed | null }) {
  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-white overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
        Recent AI activity — every action Sprks AI took
      </div>
      {decisions === null ? (
        <div className="px-3 py-3 text-[12px] text-gray-400">Checking…</div>
      ) : !decisions.available ? (
        <div className="px-3 py-3 text-[11px] text-amber-900 bg-amber-50">
          Activity log unavailable on this server — actions still run, but can&apos;t be shown here.
        </div>
      ) : decisions.rows.length === 0 ? (
        <div className="px-3 py-3 text-[11px] text-gray-500">
          No AI activity recorded yet. Every answer, proposal and approved action will appear here —
          no estimates, no placeholders.
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {decisions.rows.map((d) => {
            const tone =
              d.action === "error"
                ? "text-red-700 bg-red-50 border-red-200"
                : d.action === "executed"
                  ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                  : d.action === "proposed"
                    ? "text-blue-700 bg-blue-50 border-blue-200"
                    : "text-gray-600 bg-gray-50 border-gray-200";
            const when = new Date(d.ts);
            const time = Number.isNaN(when.getTime())
              ? ""
              : new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(when);
            return (
              <div key={d.id} className="grid grid-cols-[110px_84px_140px_1fr] gap-3 px-3 py-2 items-center">
                <div className="text-[11px] tabular-nums text-gray-500">{time}</div>
                <div>
                  <span className={"text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded border " + tone}>
                    {d.action}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-gray-600 truncate">{d.capability ?? "—"}</div>
                <div className="text-[12px] text-gray-800 truncate" title={d.summary ?? ""}>{d.summary ?? ""}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Path to automation — one accent gauge over the live autonomy states.
   Weighted: act counts full, supervised half, suggest zero. No invented config. */
function AutomationGauge({ agents }: { agents: ApiAgent[] }) {
  const total = agents.length;
  const acts = agents.filter((a) => a.autonomy === "act").length;
  const sup = agents.filter((a) => a.autonomy === "supervised").length;
  const sug = total - acts - sup;
  const pct = Math.round(((acts + sup * 0.5) / total) * 100);
  const seg = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 mt-4">
      <div className="flex items-baseline justify-between mb-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Path to automation</div>
        <div className="text-[10px] text-gray-400">weighted across {total} agents · act full, supervised half</div>
      </div>
      <div className="text-[18px] font-bold tabular-nums mb-2">{pct}%</div>
      <div className="flex h-2 rounded-full overflow-hidden bg-gray-100 mb-2.5">
        <div className="bg-emerald-400" style={{ width: seg(acts) }} />
        <div className="bg-accent" style={{ width: seg(sup) }} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-gray-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-emerald-400" />Act on their own · <span className="tabular-nums text-gray-700">{acts}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-accent" />Supervised · <span className="tabular-nums text-gray-700">{sup}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-gray-300" />Suggest-only · <span className="tabular-nums text-gray-700">{sug}</span>
        </span>
      </div>
    </div>
  );
}

/* ── Per-agent detail drawer (Table + Drawer pattern, 420px right slide-in) ──
   30-day cost from the view's shared trend series filtered to this agent, so it
   is instant and honest: an unavailable series reads "unavailable", never $0. */
function AgentDrawer({
  agent,
  approval,
  modelLabel,
  trend30,
  money,
  unit,
  onClose,
}: {
  agent: ApiAgent;
  approval?: ApprovalRate;
  modelLabel: string;
  trend30: { rows: SpendBucketRow[]; available: boolean } | null;
  /** Unit renderer — $ or compact tokens, matching the view's display unit. */
  money: (n: number, axisTick?: boolean) => string;
  unit: SpendUnit;
  onClose: () => void;
}) {
  const days = useMemo(() => {
    if (!trend30) return null;
    const mine = trend30.rows.filter((r) => (SOURCE_ALIAS[r.source] ?? r.source) === agent.id);
    const byDay = new Map<string, number>();
    for (const r of mine) {
      const k = localDayKey(new Date(r.bucketIso));
      byDay.set(k, (byDay.get(k) ?? 0) + (unit === "tokens" ? r.tokens : r.usd));
    }
    const out: Array<{ label: string; usd: number }> = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
      out.push({ label: fmtDay(d), usd: byDay.get(localDayKey(d)) ?? 0 });
    }
    return out;
  }, [trend30, agent.id, unit]);

  const total = (days ?? []).reduce((s, d) => s + d.usd, 0);
  const max = Math.max(0.001, ...(days ?? []).map((d) => d.usd));
  const off = agent.paused || !agent.enabled;

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <aside className="fixed top-0 right-0 bottom-0 w-full sm:w-[420px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]">
        <div className="flex items-start justify-between gap-3 p-5 border-b border-gray-100">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-gray-900 truncate">{agent.label}</div>
            {agent.description && <div className="text-[11px] text-gray-400 mt-0.5">{agent.description}</div>}
            <div className="text-[11px] text-gray-500 mt-1.5 capitalize">
              {agent.category} · {modelLabel} · {agent.autonomy}
              {off && <span className="text-gray-400"> · {agent.paused ? "paused" : "off"}</span>}
            </div>
          </div>
          <button onClick={onClose} className="px-2 py-0.5 text-[11px] border border-gray-200 rounded hover:bg-gray-50 shrink-0">Close</button>
        </div>

        <div className="overflow-y-auto p-5 flex flex-col gap-5">
          {/* Cost / tokens — last 30 days */}
          <div>
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
              {unit === "tokens" ? "Tokens — last 30 days" : "Cost — last 30 days"}
            </div>
            {UNTRACKED.has(agent.id) ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700">untracked · OpenAI</span>
            ) : days === null ? (
              <div className="text-[11px] text-gray-400 py-3">Loading…</div>
            ) : trend30 && !trend30.available ? (
              <div className="text-[11px] text-gray-400 py-3">Spend series unavailable on this environment yet.</div>
            ) : (
              <>
                <svg viewBox="0 0 384 60" className="w-full block" role="img" aria-label={unit === "tokens" ? "30-day tokens" : "30-day cost"}>
                  {days.map((d, i) => {
                    const h = Math.max(d.usd > 0 ? 1.5 : 0, (d.usd / max) * 54);
                    return <rect key={i} x={i * 12.8} y={58 - h} width={10} height={h} rx={2} fill={ACCENT.fill}><title>{`${d.label} · ${money(d.usd)}`}</title></rect>;
                  })}
                </svg>
                <div className="text-[10px] text-gray-400 mt-1.5 tabular-nums">30-day total: {money(total)}</div>
              </>
            )}
          </div>

          {/* Approval — rolling 50 */}
          <div className="border-t border-gray-100 pt-4">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Approval — rolling 50</div>
            {approval && approval.total > 0 ? (
              <>
                <div className={`text-[18px] font-bold tabular-nums ${approval.rate >= 0.9 ? "text-emerald-600" : "text-amber-600"}`}>
                  {Math.round(approval.rate * 100)}%
                </div>
                <div className="text-[10px] text-gray-400 mt-0.5">
                  {approval.approvals} accepted of {approval.total} judgements
                  {approval.rate < 0.9 ? " — below the 90% gate, “Act” is locked" : " — eligible for “Act”"}
                </div>
              </>
            ) : (
              <div className="text-[11px] text-gray-400">
                No judgements yet — approval builds as operators accept or dismiss this agent&apos;s proposals.
              </div>
            )}
          </div>

          {/* Runs */}
          <div className="border-t border-gray-100 pt-4">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Runs</div>
            <div className="text-[11px] text-gray-500 tabular-nums">
              {agent.runsToday} today · last run {agoShort(agent.lastRunAt)}
            </div>
            {agent.lastError && <div className="text-[11px] text-red-600 mt-1">Last error: {agent.lastError}</div>}
          </div>
        </div>
      </aside>
    </>
  );
}

/* ── chart (single accent series + gray comparison, per the de-slop law) ── */
function SpendChart({
  buckets,
  compare,
  drillable,
  money,
  onDrill,
}: {
  buckets: Array<{ label: string; v: number; c: number | null; date: Date }>;
  compare: boolean;
  drillable: boolean;
  /** Unit renderer — (value, axisTick) → display string ($ or tokens). */
  money: (n: number, axisTick?: boolean) => string;
  onDrill: (d: Date) => void;
}) {
  const W = 960, H = 190, padL = 40, padB = 18, padT = 8;
  const max = Math.max(0.01, ...buckets.map((b) => b.v), ...buckets.map((b) => b.c ?? 0)) * 1.08;
  const n = Math.max(1, buckets.length);
  const slot = (W - padL - 8) / n;
  const bw = Math.min(38, slot * (compare ? 0.4 : 0.6));
  const gw = Math.min(16, slot * 0.24);
  const yFor = (v: number) => H - padB - (v / max) * (H - padT - padB);
  const labelEvery = Math.ceil(n / 13);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full block" role="img" aria-label="Spend per period">
      {[0, 1, 2, 3].map((g) => {
        const y = padT + ((H - padT - padB) * g) / 3;
        return (
          <g key={g}>
            <line x1={padL} y1={y} x2={W} y2={y} stroke="#f3f4f6" strokeWidth={1} />
            <text x={padL - 6} y={y + 3.5} textAnchor="end" fontSize={9} fill="#9ca3af" className="tabular-nums">
              {money(Math.round(max * (1 - g / 3)), true)}
            </text>
          </g>
        );
      })}
      {buckets.map((b, i) => {
        const x0 = padL + slot * i + slot / 2;
        const mainX = x0 - (compare ? (bw + gw + 3) / 2 : bw / 2);
        const h = Math.max(b.v > 0 ? 1.5 : 0, (b.v / max) * (H - padT - padB));
        return (
          <g key={i} onClick={drillable ? () => onDrill(b.date) : undefined} style={drillable ? { cursor: "zoom-in" } : undefined}>
            {compare && b.c != null && (
              <rect x={mainX + bw + 3} y={yFor(b.c)} width={gw} height={Math.max(b.c > 0 ? 1.5 : 0, (b.c / max) * (H - padT - padB))} fill="#d1d5db" rx={2} />
            )}
            <rect x={mainX} y={H - padB - h} width={bw} height={h} fill="#0a84ff" rx={2}>
              <title>{`${b.label} · ${money(b.v)}${compare && b.c != null ? ` (comparison ${money(b.c)})` : ""}`}</title>
            </rect>
            {i % labelEvery === 0 && (
              <text x={x0} y={H - 5} textAnchor="middle" fontSize={9} fill="#9ca3af">{b.label}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ── one lane's worth of table rows ── */
function CategoryRows({
  label,
  agents,
  cost,
  cmpCost,
  models,
  approval,
  busy,
  act,
  Delta,
  money,
  unit,
  onOpen,
  srcHealth,
}: {
  /** Family header — a desk label, "Autonomous senders", or "Other helpers"
   *  (never a raw agent id). */
  label: string;
  agents: ApiAgent[];
  cost: Map<string, { usd: number; calls: number; tokens: number }>;
  cmpCost: Map<string, { usd: number; calls: number; tokens: number }> | null;
  models: ApiModel[];
  approval: Record<string, ApprovalRate>;
  busy: string | null;
  act: (action: string, extra?: Record<string, string>) => Promise<void>;
  Delta: (p: { v: number; c: number | null }) => React.ReactNode;
  /** Unit renderer — $ or compact tokens, per the view's display unit. */
  money: (n: number, axisTick?: boolean) => string;
  unit: SpendUnit;
  onOpen: (a: ApiAgent) => void;
  /** Derived per-agent health (ai_source_health) — keyed by the ledger source,
   *  which matches the agent id for every registry agent. */
  srcHealth: Map<string, AiSourceHealth>;
}) {
  const pick = (x?: { usd: number; tokens: number }) => (x ? (unit === "tokens" ? x.tokens : x.usd) : 0);
  const laneTotal = agents.reduce((s, a) => s + pick(cost.get(a.id)), 0);
  const modelLabel = (slug: string) => models.find((m) => m.slug === slug)?.label ?? slug;
  return (
    <>
      <tr className="bg-gray-50">
        <td colSpan={10} className="py-1 px-2 text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
          {label} · <span className="tabular-nums">{money(laneTotal)}</span>
        </td>
      </tr>
      {agents.map((a) => {
        const v = pick(cost.get(a.id));
        const cv = cmpCost ? pick(cmpCost.get(a.id)) : null;
        const off = a.paused || !a.enabled;
        const chip = off
          ? { cls: "bg-gray-100 text-gray-500", txt: a.paused ? "Paused" : "Off" }
          : a.lastStatus === "error" || a.lastError
            ? { cls: "bg-red-50 text-red-700", txt: "Error" }
            : { cls: "bg-emerald-50 text-emerald-700", txt: "On" };
        const currentInAllowed = a.model && a.allowedModels.includes(a.model);
        return (
          <tr key={a.id} className="border-b border-gray-100 hover:bg-gray-50/60">
            <td className="py-1.5 px-2">
              <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${chip.cls}`} title={a.lastError ?? undefined}>{chip.txt}</span>
            </td>
            <td className="py-1.5 px-2">
              <button
                type="button"
                onClick={() => onOpen(a)}
                className="text-left group"
                aria-label={`Open ${a.label} detail`}
              >
                <div className={`text-[12px] font-medium group-hover:text-accent-ink group-hover:underline decoration-dotted underline-offset-2 ${off ? "text-gray-400" : "text-gray-800"}`}>{a.label}</div>
                {a.description && <div className="text-[10px] text-gray-400 max-w-[240px] truncate">{a.description}</div>}
              </button>
            </td>
            <td className="py-1.5 px-2">
              <select
                value={a.model ?? ""}
                disabled={busy !== null}
                onChange={(e) => void act("set_model", { id: a.id, model: e.target.value })}
                className="px-2 py-1 text-[11px] border border-gray-200 rounded bg-white outline-none focus:border-gray-400 max-w-[150px]"
                aria-label={`Model for ${a.label}`}
              >
                {!currentInAllowed && a.model && (
                  <option value={a.model} disabled>{modelLabel(a.model)}</option>
                )}
                {a.allowedModels.map((slug) => {
                  const m = models.find((x) => x.slug === slug);
                  return (
                    <option key={slug} value={slug} disabled={m ? !m.wired : false}>
                      {m?.label ?? slug}
                    </option>
                  );
                })}
              </select>
              {/* The dropdown shows what is STORED. When the fleet's provider
                  preference rehomes that stored slug (AI_PROVIDER=openai turns a
                  stored 'haiku' into GPT at the same tier), the two are not the
                  same fact — and the operator would read the engine wrong at the
                  one moment it matters, the flip. One muted line, only on a real
                  mismatch, so the column stays quiet in the normal case. */}
              {a.effectiveModel && a.model && a.effectiveModel.slug !== a.model && (
                <div className="mt-0.5 text-[11px] text-gray-400">
                  runs as {modelLabel(a.effectiveModel.slug)}
                </div>
              )}
              {/* This agent posts to Anthropic itself, so the app keeps it on
                  Claude — but the background worker has no such pin and runs
                  the same row on the fleet's provider. Naming one engine here
                  would be a confident wrong answer for exactly the jobs this
                  agent does in the background. */}
              {a.effectiveModel?.frontendOnly && (
                <div className="mt-0.5 text-[11px] text-amber-600">
                  in the app only — background jobs run this on the fleet&apos;s provider
                </div>
              )}
            </td>
            <td className="py-1.5 px-2">
              <div className="flex bg-gray-100 rounded-md p-0.5 w-fit">
                {(["suggest", "supervised", "act"] as const).map((v2) => (
                  <button
                    key={v2}
                    disabled={busy !== null}
                    onClick={() => void act("set_autonomy", { id: a.id, autonomy: v2 })}
                    className={`px-2 py-0.5 text-[10px] font-medium rounded capitalize ${
                      a.autonomy === v2 ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"
                    }`}
                  >
                    {v2}
                  </button>
                ))}
              </div>
            </td>
            <td className="py-1.5 px-2 whitespace-nowrap">
              {(() => {
                const r = approval[a.id];
                if (!r || r.total === 0) return <span className="text-[11px] text-gray-400">—</span>;
                const pctv = Math.round(r.rate * 100);
                return (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${pctv >= 90 ? "text-emerald-600" : "text-amber-600"}`}
                    title={`${r.approvals} accepted of ${r.total} judgements (rolling 50) — "Act" unlocks at 90%`}
                  >
                    {pctv}%<span className="text-gray-400 font-normal"> · {r.total}</span>
                  </span>
                );
              })()}
            </td>
            <td className="py-1.5 px-2 whitespace-nowrap">
              {UNTRACKED.has(a.id) ? (
                <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700">untracked</span>
              ) : (
                <span className="text-[11px] tabular-nums text-gray-700">
                  {money(v)}
                  <Delta v={v} c={cv} />
                </span>
              )}
            </td>
            <td className="py-1.5 px-2 text-[11px] tabular-nums text-gray-500">{a.runsToday}</td>
            <td className="py-1.5 px-2 text-[11px] text-gray-400 whitespace-nowrap">{agoShort(a.lastRunAt)}</td>
            {/* Last OK — DERIVED from the ledgers, never the stamped status.
                guardedRun writes "ok" once the job LOOP finishes, and the jobs
                swallow per-item Anthropic errors, so on 2026-07-30 this table
                read "ok" for agents that had made zero successful calls in 21
                hours. This column is what actually happened. */}
            <td className="py-1.5 px-2 text-[11px] whitespace-nowrap" title={okTitle(srcHealth.get(a.id))}>
              <LastOk h={srcHealth.get(a.id)} />
            </td>
            <td className="py-1.5 px-2 text-right whitespace-nowrap">
              {a.canRunNow && !off && (
                <button
                  disabled={busy !== null}
                  onClick={() => void act("run_now", { id: a.id })}
                  className="px-2 py-0.5 text-[11px] border border-gray-200 rounded hover:bg-gray-50 mr-1"
                >
                  Run
                </button>
              )}
              <button
                disabled={busy !== null}
                onClick={() => void act(a.paused ? "resume" : "pause", { id: a.id })}
                className="px-2 py-0.5 text-[11px] border border-gray-200 rounded hover:bg-gray-50"
              >
                {a.paused ? "Resume" : "Pause"}
              </button>
            </td>
          </tr>
        );
      })}
    </>
  );
}

"use client";

/* AI money home — ONE Settings → AI surface (unified, locked 2026-07-13).
 *
 * Merges the two AI-money screens (AI Budget + AI Agents) into one surface with:
 *   · a shared, always-visible money HEADER (the crisis bar) — billing-mode
 *     aware (2026-07-14): pay-per-use shows spent-today vs the daily $ cap;
 *     the flat subscription shows the plan-window meter (7d/5h) + token counts
 *     (no dollars move per call there). Plus the worker-effective wallet chip
 *     and Pause all; it never scrolls away and is identical in both folders.
 *   · two FOLDERS toggled beneath it — "Wallet & plan" and "Agents" (default).
 *
 * Keep-alive (Sol-gate 1): BOTH folder subtrees stay MOUNTED at all times and
 * are toggled with `hidden` (display:none), NOT `{view === x && <View/>}`. So a
 * folder's period / compare / breakdown / open drawer all survive a switch for
 * free (nothing unmounts); this host additionally saves + restores each folder's
 * scroll position on the shared scroll container.
 *
 * The host OWNS the truly-shared reads so a header Pause-all refreshes the Agents
 * table too, and flipping the wallet in the Wallet folder updates the header chip:
 *   /api/agents (registry + daily cap + control) · fetchWorkerSpend (today/month
 *   worker ledger) · fetchAiBillingState + /api/ai-billing (wallet + heartbeat).
 * Each folder keeps its own view-local reads (period series, trust, activity,
 * engine EUR, feature caps).
 *
 * Brief: src/docs/briefs/ai-money-home-2026-07-13.md.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/ui/Toast";
import { useFormat } from "@/lib/format/useFormat";
import { agoShort } from "@/logic/status/progressFormat";
import { AgentsView, type ApiAgent, type ApiModel, type ApprovalRate } from "./AgentControlTab";
import { WalletView, type BillingApiInfo } from "./AIBudgetTab";
import { deriveWalletChip, type WalletChip } from "./aiWalletChip";
import { compactTokens } from "./aiTokens";
import { fetchWorkerSpend } from "@/lib/supabase/aiSpendRepo";
import { fetchAiBillingState, type AiBillingState } from "@/lib/supabase/aiBillingRepo";
import { useAiHealth } from "@/lib/supabase/aiHealthRepo";
import {
  PILL_URGENT_UTILIZATION,
  deriveWindowPill,
  formatResetMoment,
} from "@/logic/ai/aiWindowProjection";

type AgentsPayload = {
  wired: boolean;
  reason?: string;
  agents?: ApiAgent[];
  models?: ApiModel[];
  spend?: { inboxAi: { todayUsd: number; capUsd: number; pct: number } };
  approval?: Record<string, ApprovalRate>;
  /** The worker-native kill flag ('ai.pause_all'). While armed, the dispatch
      gate blocks EVERY autonomous send regardless of per-lane switches. */
  globalKill?: { armed: boolean };
};

type WorkerToday = {
  todayUsd: number;
  mtdUsd: number;
  todayCalls: number;
  todayTokens: number;
  mtdTokens: number;
  available: boolean;
  tokensAvailable: boolean;
};
type View = "agents" | "wallet";

/* The wallet-chip derivation is a pure, dependency-free module (aiWalletChip.ts)
   so it unit-tests directly — the honest, age-aware requested-vs-effective +
   stale-heartbeat logic (acceptance check 8) can't silently drift. */

function resetShort(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `resets ${d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`;
}

/* The plan-window meter only refreshes when the worker makes SUBSCRIPTION
   calls (it reads Anthropic's rate-limit headers). After a stretch on the
   pay-per-use wallet the stored reading is days old — presenting it as the
   live level is the exact dishonesty the wallet chip exists to prevent
   (caught live 2026-07-14: a Saturday 98% posed as "current" on Tuesday). */
const CEILING_STALE_MS = 15 * 60_000;


const CHIP_TONE: Record<WalletChip["tone"], { dot: string; text: string }> = {
  ok: { dot: "bg-emerald-500", text: "text-gray-600" },
  pending: { dot: "bg-amber-500", text: "text-amber-700" },
  stale: { dot: "bg-amber-500", text: "text-amber-700" },
  none: { dot: "bg-gray-300", text: "text-gray-500" },
};

export function AiHomeTab() {
  const toast = useToast();
  const fmt = useFormat();
  const usd = useCallback((n: number) => fmt.money(n, "USD", { decimals: 2 }), [fmt]);

  const [view, setView] = useState<View>("agents");
  /* Engine health for the crisis-bar pill — see aiHealthRepo for why the age of
     the last SUCCESS is the signal, not spend or the plan meter. */
  const { health } = useAiHealth();
  /* How long it has been down, for the pill's state word. Minutes up to an hour
     and a half, then hours — "1284 min" is not a number anyone reads. */
  const healthDownFor = (() => {
    const secs = health?.secondsSinceSuccess ?? null;
    if (secs === null || !Number.isFinite(secs)) return null;
    const minutes = Math.round(secs / 60);
    if (minutes < 1) return null;
    return minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
  })();
  const [payload, setPayload] = useState<AgentsPayload | null>(null);
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const [workerToday, setWorkerToday] = useState<WorkerToday | null>(null);
  const [billing, setBilling] = useState<AiBillingState | null>(null);
  const [billingInfo, setBillingInfo] = useState<BillingApiInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [capsScrollSignal, setCapsScrollSignal] = useState(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollPos = useRef<Record<View, number>>({ agents: 0, wallet: 0 });

  const reloadAgents = useCallback(async () => {
    try {
      const res = await fetch("/api/agents", { cache: "no-store" });
      setPayload((await res.json()) as AgentsPayload);
    } catch {
      setPayload({ wired: false });
    } finally {
      setAgentsLoaded(true);
    }
  }, []);

  const reloadBilling = useCallback(() => {
    void fetchAiBillingState().then(setBilling);
    /* cache: "no-store" — matches reloadAgents above, and it is load-bearing
       here. This endpoint reports WHICH WALLET is running; a cached 200 makes a
       just-changed mode read as unchanged, which is precisely what a reload is
       being used to check (Ife, 2026-08-03: "I refreshed but it still remained
       in sub"). A stale wallet answer is never better than a slow one. */
    void fetch("/api/ai-billing", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j && j.ok) setBillingInfo(j as BillingApiInfo);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    void reloadAgents();
  }, [reloadAgents]);

  /* A wallet switch is UNCONFIRMED until the worker's heartbeat reports the
     mode that was requested. While that is outstanding the screen is showing a
     transition, so it polls fast; the rest of the time 60s is plenty.

     Without this the confirmation could take two full minutes to appear (up to
     60s for the worker to poll, then up to 60s for this screen to notice) on a
     switch the operator was told takes "about a minute" — which is what made a
     working switch look broken on 2026-08-03.

     Bounded by the worker being ALIVE: a switch against a dead worker will
     never confirm, and polling every 5s forever would be a permanent load for
     an answer that cannot arrive. A stale heartbeat is its own signal (the
     wallet chip escalates to "stale"), so drop back to the slow cadence. */
  const hbAgeMs = billingInfo?.workerHeartbeatAt
    ? Date.now() - Date.parse(billingInfo.workerHeartbeatAt)
    : Number.POSITIVE_INFINITY;
  const workerAlive = Number.isFinite(hbAgeMs) && hbAgeMs < 3 * 60_000;
  const switchUnconfirmed =
    workerAlive &&
    billingInfo?.requestedMode != null &&
    billingInfo.requestedMode !== (billingInfo.workerEffectiveMode ?? null);
  const billingPollMs = switchUnconfirmed ? 5_000 : 60_000;

  useEffect(() => {
    let alive = true;
    const loadWorker = () =>
      fetchWorkerSpend().then((s) => {
        if (alive)
          setWorkerToday({
            todayUsd: s.todayUsd,
            mtdUsd: s.mtdUsd,
            todayCalls: s.todayCalls,
            todayTokens: s.todayTokens,
            mtdTokens: s.mtdTokens,
            available: s.available,
            tokensAvailable: s.tokensAvailable,
          });
      });
    loadWorker();
    reloadBilling();
    const t = setInterval(() => {
      void loadWorker();
      reloadBilling();
    }, billingPollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [reloadBilling, billingPollMs]);

  const act = useCallback(
    async (action: string, extra?: Record<string, string>) => {
      setBusy(action + (extra?.id ?? ""));
      try {
        const res = await fetch("/api/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...extra }),
        });
        const j = (await res.json()) as { ok: boolean; reason?: string; partial?: boolean; unconfirmedLanes?: string[] };
        if (!j.ok) {
          toast.show(j.reason === "forbidden_not_admin" ? "Admin access required" : `Failed: ${j.reason ?? "error"}`, "error");
        } else if (j.partial) {
          /* A desk pause/resume that couldn't confirm every governed lane must
             NOT read as clean success — a still-running send lane is exactly the
             thing "Pause" exists to stop. */
          const n = j.unconfirmedLanes?.length ?? 0;
          toast.show(
            action === "pause"
              ? `Paused — but ${n} lane${n === 1 ? "" : "s"} didn't confirm and may still be running. Check the strip.`
              : `Resumed — but ${n} lane${n === 1 ? "" : "s"} didn't confirm.`,
            "error",
          );
        }
        await reloadAgents();
      } catch {
        toast.show("Action failed — network error", "error");
      } finally {
        setBusy(null);
      }
    },
    [reloadAgents, toast],
  );

  const agents = useMemo(() => payload?.agents ?? [], [payload]);
  const models = useMemo(() => payload?.models ?? [], [payload]);
  const approval = useMemo(() => payload?.approval ?? {}, [payload]);
  const capUsd = payload?.spend?.inboxAi.capUsd ?? 10;
  const wired = payload?.wired ?? false;
  const allPaused = agents.length > 0 && agents.every((a) => a.paused);

  /* The daily cap bounds REAL dollars only — the worker's gate sums api-billed
     rows and deliberately skips subscription ones, because a flat plan spends
     no marginal money. This figure was the ALL-WALLET total, so on a day that
     ran partly on the plan the header read "22,88 $ of 8,00 $ · 100%" while the
     cap was enforcing perfectly at 8,07 $ and had blocked every paid call for
     11 hours. It looked like the cap was being ignored; it was the number that
     was wrong. Compare like with like: api rows against the api cap.
     (2026-08-06 — same stale-meter class as the 08-03 ceiling fix.) */
  const billedTodayUsd = (billing?.months ?? [])
    .filter((m) => m.billingMode === "api")
    .reduce((sum, m) => sum + m.todayUsd, 0);
  /* Availability follows the source actually used — falling back to the
     all-wallet total here would quietly restore the overstatement.
     And the source is the MONTH ROLLUP, not the billing read as a whole:
     `available` is true whenever the settings/ceiling reads worked, so a failed
     ai_spend_month_billing RPC used to leave this true with months empty — and
     the header confidently announced "0,00 $ spent today" on a day it simply
     could not see. An unreadable ledger renders "—" (2026-08-06). */
  const billedAvailable = billing?.monthsAvailable ?? false;
  const todayUsd = billedTodayUsd;
  const capPct = capUsd > 0 ? Math.min(100, (todayUsd / capUsd) * 100) : 0;
  const barTone = capPct >= 100 ? "bg-red-500" : capPct >= 85 ? "bg-amber-500" : "bg-emerald-400";

  /* On the flat subscription no dollars move per call — the crisis number is
     the PLAN WINDOW (5h/7d ceiling), and the intuitive spend unit is tokens.
     The header renders subscription-native in that mode; pay-per-use keeps the
     $-vs-daily-cap bar (that cap only bites on the API wallet). */
  /* Codex is plan-covered like a subscription, NOT a flavour of the
     pay-per-use key (Codex [P2], 2026-08-07). Read as two-way, this header
     dropped the whole ChatGPT lane into the dollar view: a flat-rate wallet
     presented as money spent, with no plan window in sight. `isPlan` is the
     "costs no marginal dollar" question every branch here actually asks. */
  const isSub = billingInfo?.effectiveMode === "subscription";
  const isCodex = billingInfo?.effectiveMode === "codex";
  const isPlan = isSub || isCodex;
  const ceiling = billing?.ceilings?.[0] ?? null; // repo orders newest heartbeat first
  const d7Pct = ceiling?.d7Utilization == null ? null : Math.round(ceiling.d7Utilization * 100);
  const h5Pct = ceiling?.h5Utilization == null ? null : Math.round(ceiling.h5Utilization * 100);
  /* A stale reading renders as HISTORY: gray bar, "reading Xh ago" instead of
     the reset time, and it never feeds the chip's "ceiling N%". */
  const ceilingFresh =
    ceiling?.updatedAtIso != null && Date.now() - Date.parse(ceiling.updatedAtIso) < CEILING_STALE_MS;
  const windowWorst = Math.max(d7Pct ?? 0, h5Pct ?? 0);
  const windowTone = !ceilingFresh
    ? "bg-gray-300"
    : windowWorst >= 100
      ? "bg-red-500"
      : windowWorst >= 80
        ? "bg-amber-500"
        : "bg-emerald-400";
  const numR = useCallback((n: number, d: 0 | 1) => fmt.number(n, { decimals: d }), [fmt]);

  /* Freshness is judged PER ROW here, not once for the whole array.
     Caught live 2026-08-03: the chip read "ceiling 98%" while the plan in use
     was at 88%. The 98% came from an `onlyjewels` row last written three weeks
     earlier, for a window that had already reset — but the guard below only
     tested ceilings[0] (the NEWEST row) and then scanned EVERY row for the max,
     so one live row licensed every dead one. The guard and the scan have to
     agree on which rows they trust, or a corpse sets the headline. */
  const ceilingPct = useMemo(() => {
    const cs = billing?.ceilings ?? [];
    let max = -1;
    for (const c of cs) {
      const fresh =
        c.updatedAtIso != null && Date.now() - Date.parse(c.updatedAtIso) < CEILING_STALE_MS;
      if (!fresh) continue; // a days-old reading must not pose as the live ceiling
      if (c.h5Utilization != null) max = Math.max(max, c.h5Utilization);
      if (c.d7Utilization != null) max = Math.max(max, c.d7Utilization);
    }
    return max < 0 ? null : Math.round(max * 100);
  }, [billing]);

  const chip = useMemo(() => deriveWalletChip(billingInfo, ceilingPct), [billingInfo, ceilingPct]);
  const chipTone = CHIP_TONE[chip.tone];

  /* The quiet tier of the warning ladder. Nothing is failing at 90% — the plan
     is simply nearly used — so this states a fact in the pill instead of
     raising the app-wide strip, which is reserved for a burn that actually
     crosses the ceiling before the reset. Same rules the strip and the Cockpit
     entry read, so the three can never disagree about the same window. */
  const windowPill = useMemo(() => deriveWindowPill(billing?.ceilings), [billing]);

  /* Find the nearest scrollable ancestor (Operations content div / Hub detail
     panel) so each folder's scroll position can be saved + restored on switch. */
  const scrollParent = useCallback((): HTMLElement | null => {
    let n = rootRef.current?.parentElement ?? null;
    while (n) {
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight) return n;
      n = n.parentElement;
    }
    return null;
  }, []);

  const switchView = useCallback(
    (next: View, restore = true) => {
      if (next === view) return;
      const sp = scrollParent();
      if (sp) scrollPos.current[view] = sp.scrollTop;
      setView(next);
      if (restore) {
        requestAnimationFrame(() => {
          const sp2 = scrollParent();
          if (sp2) sp2.scrollTop = scrollPos.current[next] ?? 0;
        });
      }
    },
    [view, scrollParent],
  );

  /* Header cap bar deep-links to the Wallet folder's Caps & alerts card
     (Sol-gate 2). Switch without restoring scroll — let the card scroll itself
     into view via the bumped signal. */
  const openCaps = useCallback(() => {
    switchView("wallet", false);
    setCapsScrollSignal((n) => n + 1);
  }, [switchView]);

  return (
    <div ref={rootRef} className="bg-white min-h-full">
      {/* ── Armed global kill — the one state that overrides every per-lane
           switch. Without this banner, resuming a single lane after "Pause
           all" shows On while the gate still blocks its sends — a control
           room that lies. Amber, not red: nothing is broken, it's held. ── */}
      {payload?.globalKill?.armed && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 flex items-center gap-2.5 text-[12px]">
          <span className="text-amber-600 font-semibold">⏸ Pause all is armed</span>
          <span className="text-amber-700">
            no agent sends anything — even lanes showing On stay held until you resume all.
          </span>
          <button
            type="button"
            onClick={() => act("resume_all")}
            disabled={busy === "resume_all"}
            className="ml-auto px-2 py-0.5 rounded border border-amber-300 bg-white text-[11px] font-medium text-amber-700 hover:bg-amber-100 disabled:opacity-60"
          >
            Resume all
          </button>
        </div>
      )}
      {/* ── Shared money header (crisis bar) — never scrolls away, identical
           in both folders (Sol-gate: locked invariant). ── */}
      {/* Opaque, not translucent: a sticky bar the page scrolls under must hide
           what passes beneath it. The `before:` strip covers the scroll
           container's own top padding — a sticky element pins to the scrollport
           CONTENT box, so under Settings (px-5 py-4) the bar parks 16px below
           the visible top edge and content was showing through that band. The
           strip travels with the bar and is clipped by the scroller elsewhere
           (Operations mounts this with no padding), so it's a no-op there. */}
      <div className="sticky top-0 z-30 bg-white border-b border-gray-200 before:content-[''] before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-white">
        <div className="px-6 py-2.5 flex items-center gap-3 flex-wrap text-[12.5px]">
          {isPlan ? (
            /* Plan-covered (Claude subscription or ChatGPT/Codex): the crisis
               number is the plan window, not a $ cap — calls bill no dollars;
               at 100% they reject free until the reset. */
            <button
              type="button"
              onClick={() => switchView("wallet", false)}
              title="Open Wallet & plan — the plan's live ceiling meters"
              className="flex items-center gap-2.5 rounded hover:bg-gray-50 -mx-1 px-1 py-0.5"
            >
              <span className={`font-bold tabular-nums ${ceilingFresh ? "text-gray-900" : "text-gray-400"}`}>
                7-day plan window {d7Pct != null ? `${d7Pct}%` : "—"}
              </span>
              <span className="h-1.5 w-[150px] bg-gray-100 rounded-full overflow-hidden hidden sm:block">
                <span
                  className={`block h-full rounded-full ${windowTone}`}
                  style={{ width: `${Math.min(100, d7Pct ?? 0)}%` }}
                />
              </span>
              {ceiling && !ceilingFresh ? (
                <span className="text-amber-700">
                  reading {ceiling.updatedAtIso ? agoShort(ceiling.updatedAtIso) : "of unknown age"} — refreshes on the
                  next subscription call
                </span>
              ) : (
                <span className="text-gray-500">{resetShort(ceiling?.d7ResetIso) || "fills in after the first subscription call"}</span>
              )}
              <span className="text-[11px] text-gray-400 tabular-nums">5h {h5Pct != null ? `${h5Pct}%` : "—"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openCaps}
              title="Open Caps & alerts"
              className="flex items-center gap-2.5 rounded hover:bg-gray-50 -mx-1 px-1 py-0.5"
            >
              <span className="font-bold tabular-nums text-gray-900">
                {billedAvailable ? usd(todayUsd) : "—"} spent today
              </span>
              <span className="text-gray-500">of {usd(capUsd)} daily cap</span>
              <span className="h-1.5 w-[150px] bg-gray-100 rounded-full overflow-hidden hidden sm:block">
                <span className={`block h-full rounded-full ${barTone}`} style={{ width: `${capPct}%` }} />
              </span>
              <span className="text-[11px] text-gray-400 tabular-nums">{Math.round(capPct)}%</span>
            </button>
          )}

          <span
            className="inline-flex items-center gap-1.5 border border-gray-200 rounded-md px-2 py-0.5 bg-white"
            title={chip.title}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${chipTone.dot}`} />
            <span className="text-gray-700">{chip.walletLabel}</span>
            {/* Cap the status so a long "switching…" line can never wrap the crisis bar
                onto two rows — full text stays readable via the chip's title tooltip. */}
            <span className={`hidden md:inline-block max-w-[360px] truncate align-bottom ${chipTone.text}`}>· {chip.status}</span>
          </span>
          <span className={`md:hidden text-[11px] ${chipTone.text}`}>{chip.status}</span>

          <span className="flex-1" />

          {isPlan ? (
            workerToday?.available && workerToday.tokensAvailable ? (
              <span
                className="text-[11px] text-gray-400 tabular-nums"
                title={`${fmt.number(workerToday.todayCalls)} calls today · ≈ ${usd(workerToday.mtdUsd)} value at API list price this month`}
              >
                today {compactTokens(workerToday.todayTokens, numR)} · month{" "}
                {compactTokens(workerToday.mtdTokens, numR)} tokens
              </span>
            ) : (
              <span
                className="text-[11px] text-gray-400 tabular-nums"
                title="Value at API list price — token counts appear once the token-rollup migration is applied on this environment."
              >
                month so far {workerToday?.available ? usd(workerToday.mtdUsd) : "—"} value
              </span>
            )
          ) : (
            <span className="text-[11px] text-gray-400 tabular-nums">
              month so far {workerToday?.available ? usd(workerToday.mtdUsd) : "—"}
            </span>
          )}
          <button
            onClick={() => void act(allPaused ? "resume_all" : "pause_all")}
            disabled={busy !== null || !wired}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded disabled:opacity-40 ${
              allPaused
                ? "border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                : "border-red-200 text-red-600 hover:bg-red-50"
            }`}
          >
            {allPaused ? "Resume all" : "Pause all"}
          </button>

          {/* Engine health — the honest counterpart to every meter on this bar.
              Spend, the plan window and agent status are all derived from calls
              that SUCCEEDED, so on 2026-07-30 they all read green through a
              21-hour outage. This reads the AGE of the last success (the worker
              canary guarantees one every 15 min), so silence is visible. */}
          {health && (
            <div className="ml-auto flex items-center gap-2 min-w-0" title={health.summary}>
              {/* The PILL carries the state word only — a whole sentence inside
                  a tinted pill read as a paragraph wearing a badge (2026-08-02).
                  The sentence sits beside it, where a sentence belongs. */}
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium border rounded shrink-0 ${
                  health.level === "down"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : health.level === "degraded"
                      ? "border-amber-200 bg-amber-50 text-amber-700"
                      : health.level === "unknown"
                        ? "border-gray-200 bg-gray-50 text-gray-500"
                        : windowPill
                          ? "border-amber-200 bg-amber-50 text-amber-700"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    health.level === "down"
                      ? "bg-red-500"
                      : health.level === "degraded"
                        ? "bg-amber-500"
                        : health.level === "unknown"
                          ? "bg-gray-400"
                          : windowPill
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                  }`}
                />
                <span className="tabular-nums">
                  {health.level === "down"
                    ? `AI down${healthDownFor ? ` · ${healthDownFor}` : ""}`
                    : health.level === "degraded"
                      ? "AI degraded"
                      : health.level === "unknown"
                        ? "AI unknown"
                        : /* "recovered" keeps the green pill (it IS healthy) but
                             names what happened, so this pill and the incident
                             strip never describe the same moment differently —
                             the exact contradiction seen on 2026-08-03, when
                             this said "AI live" while the strip said degraded. */
                          health.level === "recovered"
                          ? "AI recovered"
                          : windowPill
                          ? /* At 95 the reset time is the actionable half — how
                               long the pause would last if it lands. Below that
                               the number alone is enough. */
                            `AI window ${fmt.percent(windowPill.pct, { decimals: 0 })}${
                              windowPill.pct >= PILL_URGENT_UTILIZATION * 100 && windowPill.resetIso
                                ? ` · resets ${formatResetMoment(windowPill.resetIso)}`
                                : ""
                            }`
                          : "AI live"}
                </span>
              </span>
              <span className="text-[11px] text-gray-400 tabular-nums truncate">
                {health.summary}
              </span>
            </div>
          )}
        </div>

        {/* Folder toggle — "one drawer, two folders" */}
        <div className="px-6 pb-2 flex items-center gap-3 flex-wrap">
          <div className="flex bg-gray-100 rounded-md p-0.5">
            {(["wallet", "agents"] as View[]).map((v) => (
              <button
                key={v}
                onClick={() => switchView(v)}
                aria-pressed={view === v}
                className={`px-3.5 py-1 text-[12.5px] font-medium rounded ${
                  view === v ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {v === "wallet" ? "Wallet & plan" : "Agents"}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-gray-400 hidden sm:inline">
            one drawer, two folders — the header above never changes folders
          </span>
        </div>
      </div>

      {/* ── Both folders stay MOUNTED (keep-alive); toggle with `hidden`. ── */}
      <div className={view === "agents" ? "" : "hidden"}>
        <AgentsView
          agents={agents}
          models={models}
          approval={approval}
          capUsd={capUsd}
          workerToday={workerToday}
          act={act}
          busy={busy}
          loaded={agentsLoaded}
          wired={wired}
          isSubscription={isPlan}
        />
      </div>
      <div className={view === "wallet" ? "" : "hidden"}>
        <WalletView
          billing={billing}
          billingInfo={billingInfo}
          reloadBilling={reloadBilling}
          onDailyCapChanged={reloadAgents}
          scrollToCapsSignal={capsScrollSignal}
        />
      </div>
    </div>
  );
}

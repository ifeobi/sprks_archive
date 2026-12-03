"use client";

/* System status — "Everything running".
 *
 * The one owner-facing home for everything SPRKS does in the background.
 * Ben's ask (2026-07-18): a floating "Indexing inbox" pill sat on EVERY screen
 * for a one-time import and overlapped open drawers — "this is not the right
 * place … some place where one can see all running services and the state they
 * are in". This is that place.
 *
 * THE HONESTY LAW (locked with Ben, and the reason this page is trustworthy):
 * a light is green only when we have EVIDENCE the thing worked. Three states,
 * never blurred —
 *   • working / ok  — we read a real signal and it is healthy
 *   • attention     — we read a real signal and it is broken
 *   • not checked   — we have no readable signal, so we say exactly that
 * "Not checked" is deliberately NOT green. The nightly jobs (accounting,
 * dunning …) publish no run record this app can read, so they render as
 * "no run record" rather than a reassuring dot over something that may have
 * failed silently. A false green over the accounting job would be worse than
 * showing nothing at all.
 *
 * Shape is deliberately owner-first, not an ops console: the things Ben can
 * actually ACT on sit up top; the raw engine room is folded away behind a
 * team-only toggle.
 */

import { useEffect, useMemo, useState } from "react";
import { useAllConnections } from "@/data/integrations";
import { ConnectionDot } from "@/ui/shared/ConnectionDot";
import { useFormat } from "@/lib/format/useFormat";
import { getCurrentUser } from "@/data/users";
import { useImportProgress, type LaneState } from "@/logic/status/useImportProgress";
import { useBacklogLanes } from "@/logic/status/useBacklogLanes";
import { useAgentsHealth } from "@/logic/status/useAgentsHealth";
import { useLivechatEngine } from "@/logic/status/useLivechatEngine";
import { agoLabel, shortEta } from "@/logic/status/progressFormat";
import { useNow } from "@/logic/status/useNow";
import { accountIdentityLine, type AccountIdentityInput } from "@/ui/operations/aiAccountIdentity";

/* ── Server-side jobs that exist as endpoints but report nothing back.
 *
 * We deliberately publish NO cadence here. An earlier draft of this page
 * labelled these "nightly" / "hourly" — and the review gate caught that it was
 * fiction: the accounting route's own header says the Vercel cron was removed
 * and "no Coolify scheduler yet, so it runs only when called"; the price
 * refresh is weekly, not nightly; appointment-reminders is an honest scaffold.
 * Printing a confident schedule we hadn't verified is precisely the dishonesty
 * this page exists to prevent, so the schedule column is gone: we list that the
 * job exists and state plainly that we can confirm neither its schedule nor its
 * last run. The moment a run-record table exists, these become real states. ── */
const UNREPORTED_JOBS = [
  { id: "accounting", label: "Accounting posting" },
  { id: "dunning", label: "Payment reminders" },
  { id: "contact-metrics", label: "Contact metrics" },
  { id: "contact-predictions", label: "Contact predictions" },
  { id: "appointment-reminders", label: "Appointment reminders" },
  { id: "evaluate-situations", label: "Situation checks" },
  { id: "drive-index", label: "Drive file index" },
  { id: "rapnet-nightly", label: "Rapnet stock push" },
  { id: "rapnet-price-refresh", label: "Price list refresh" },
] as const;

function Dot({ tone }: { tone: "ok" | "warn" | "muted" | "live" }) {
  const cls =
    tone === "ok"
      ? "bg-emerald-500"
      : tone === "warn"
        ? "bg-amber-500"
        : tone === "live"
          ? "bg-emerald-500 animate-pulse"
          : "bg-gray-300";
  return <span className={"inline-block w-1.5 h-1.5 rounded-full shrink-0 " + cls} />;
}

/** One dense live row: dot · label · slim bar · percent · time-left. */
function LaneRow({
  label,
  pct,
  state,
  right,
  title,
}: {
  label: string;
  pct: number | null;
  state: LaneState;
  right: string;
  title?: string;
}) {
  const done = state === "done";
  const stalled = state === "stalled";
  // "unknown" = we have no per-lane evidence yet. It must look like neither
  // healthy nor broken — a quiet "checking", never a spinner claiming work.
  const unknown = state === "unknown";
  const fmt = useFormat();
  return (
    <div className="flex items-center gap-3 px-4 py-2 border-b border-gray-100 last:border-b-0" title={title}>
      <Dot tone={done ? "ok" : stalled || unknown ? "muted" : "live"} />
      <div className="flex-1 min-w-0 text-[12px] font-medium text-gray-900 truncate">{label}</div>
      <div className="w-[120px] h-1.5 rounded-full bg-gray-100 overflow-hidden shrink-0">
        <div
          className={
            "block h-full rounded-full transition-all duration-500 " +
            (done ? "bg-emerald-500" : stalled || unknown ? "bg-gray-300" : "bg-accent")
          }
          style={{ width: `${pct ?? 0}%` }}
        />
      </div>
      <div className="w-10 text-right text-[12px] font-semibold tabular-nums shrink-0 text-gray-900">
        {pct != null ? fmt.percent(pct, { decimals: 0 }) : "—"}
      </div>
      <div
        className={
          "w-[86px] text-right text-[11px] tabular-nums shrink-0 " +
          (done ? "text-emerald-700" : "text-gray-400")
        }
      >
        {right}
      </div>
    </div>
  );
}

export function SystemStatusTab({
  onOpenIntegrations,
  onOpenAgents,
}: {
  /** Jump to Connections — supplied by the settings panel resolver, same
   *  pattern the Integrations / Apple Contacts panels use. */
  onOpenIntegrations?: () => void;
  /** Jump to the AI home, where agents are actually controlled. */
  onOpenAgents?: () => void;
}) {
  const imports = useImportProgress();
  const backlog = useBacklogLanes();
  /* Website-chat engine — a REAL probe of the worker (server-side /health via
     /api/livechat/health). Green requires evidence: worker ok AND supabase
     connected. */
  const engine = useLivechatEngine();
  /* Read-only agent health — control stays in the AI home (Ife's data lane). */
  const agents = useAgentsHealth();
  /* ALL connections, not just the global ones: the per-entity email and
     WhatsApp lines are exactly the services whose failure Ben must see, and
     filtering to entityId === null hid them behind a green verdict. */
  const connections = useAllConnections();
  const fmt = useFormat();
  const [showEngine, setShowEngine] = useState(false);
  const now = useNow();
  /* The connection list hydrates asynchronously and starts empty. Until it has
     settled we cannot claim nothing is broken, so the verdict holds. */
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSettled(true), 1200);
    return () => clearTimeout(id);
  }, []);
  const canSeeEngineRoom = getCurrentUser().canViewOperations;

  /* WHICH Anthropic account the agents run on. Read-only, and it renders ONLY
     when the server actually sends an owner — an older server (or a plan whose
     token has no profile scope and no label typed yet) sends nothing and this
     line is simply absent, never a guess. Naming the account is set on the AI
     home; this page follows, as it does for every other AI figure. */
  const [aiAccount, setAiAccount] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void fetch("/api/ai-billing", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: unknown) => {
        if (!alive || !j || typeof j !== "object") return;
        const info = j as { ok?: boolean } & AccountIdentityInput;
        if (info.ok === false) return;
        setAiAccount(accountIdentityLine(info));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  /* "Re-index now" — carried over from the dissolved Background AI tab. Wakes
     both background drains immediately instead of waiting for their re-check
     (e.g. right after importing a WhatsApp chat). The drains only ever process
     what is genuinely un-done, so this is safe to press twice. */
  const [rerun, setRerun] = useState<"idle" | "sending" | "done" | "error">("idle");
  const handleRerun = async () => {
    setRerun("sending");
    try {
      const res = await fetch("/api/inbox-index/rerun", { method: "POST" });
      setRerun(res.ok ? "done" : "error");
    } catch {
      setRerun("error");
    }
    setTimeout(() => setRerun("idle"), 4000);
  };

  /* Steady services — REAL connection records only. A connection we can't read
     is simply absent; we never invent a row to look complete. */
  const services = useMemo(
    () =>
      connections.map((c) => {
        const broken = c.status === "error" || c.status === "needs_repair";
        const off = c.status === "disconnected" || c.status === "disabled";
        return {
          id: c.id,
          label: c.label,
          status: c.status,
          broken,
          off,
          sub: broken
            ? "Needs reconnecting"
            : off
              ? "Not connected"
              : c.lastTestedAt
                ? `Checked ${agoLabel(c.lastTestedAt, now)}`
                : "Connected · not checked since",
        };
      }),
    [connections, now],
  );

  const needsAttention = services.filter((s) => s.broken);
  /* "Steady" means CONNECTED AND WORKING. A switched-off or disconnected
     service is neither broken nor steady — counting it as steady let the
     verdict report a service as fine while it was actually off (audit
     2026-07-19, finding 1). It gets its own honest count instead. */
  const steady = services.filter((s) => !s.broken && !s.off);
  const offCount = services.filter((s) => s.off).length;

  const workingLanes = [
    ...imports.lanes.map((l) => ({
      key: `imp-${l.key}`,
      label: l.label,
      pct: l.pct,
      state: l.state,
      right:
        l.state === "done"
          ? "done"
          : l.state === "stalled"
            ? "not moving"
            : l.state === "unknown"
              ? "checking…"
              : shortEta(l.etaSec) || "working",
      title: `${fmt.number(Math.min(l.done, l.total))} of ${fmt.number(l.total)}`,
    })),
    ...backlog.lanes.map((l) => ({
      key: `ai-${l.key}`,
      label: l.label,
      pct: l.pct,
      state: l.state,
      right:
        l.state === "done"
          ? "done"
          : l.state === "stalled"
            ? "not moving"
            : shortEta(l.etaSec) || "working",
      title: `${fmt.number(l.done)} of ${fmt.number(l.total)}`,
    })),
  ];

  const activeCount = workingLanes.filter((l) => l.state === "working").length;
  const stalledCount = workingLanes.filter((l) => l.state === "stalled").length;

  /* The verdict obeys the same green-requires-evidence rule as every row.
     A green check means: nothing is broken AND nothing is silently stuck AND we
     could actually read the sources. Anything unproven downgrades to the amber
     "worth a look" state — an earlier draft flashed a green "Everything's
     running" while a lane sat stalled, which the review gate caught. */
  /* The website-chat engine, split into the page's three honest states:
     • broken  — reachable AND unhealthy (worker/supabase error): a real alarm.
     • unknown — we couldn't read the probe: NOT green, but not a false alarm.  */
  const engineBroken = !engine.loading && engine.reachable && !engine.ok;
  const engineUnknown = !engine.loading && !engine.reachable;
  const sourcesUnreadable =
    (!imports.loading && !imports.available) ||
    (!backlog.loading && !backlog.available) ||
    (!agents.loading && !agents.available) ||
    engineUnknown;
  /* Still reading is NOT evidence of health — hold the verdict until the
     sources have answered, rather than flashing a green "Everything's running"
     on first paint. */
  const stillChecking = imports.loading || backlog.loading || engine.loading || agents.loading || !settled;
  const agentsFailing = agents.available && agents.failing > 0;
  const allGood =
    needsAttention.length === 0 &&
    stalledCount === 0 &&
    !engineBroken &&
    !agentsFailing &&
    !sourcesUnreadable &&
    !stillChecking;

  const verdictLine = () => {
    if (stillChecking) return "Reading the background jobs…";
    if (agentsFailing)
      return `${agents.failingLabels.join(", ") || "An agent"} reporting errors`;
    if (needsAttention.length) return needsAttention.map((s) => s.label).join(" · ");
    if (engineBroken) return `Website chat engine · ${engine.error ?? "unhealthy"}`;
    if (stalledCount)
      return `${stalledCount} job${stalledCount > 1 ? "s have" : " has"} stopped making progress`;
    if (sourcesUnreadable) return "Some progress can't be read from this session";
    /* Discloses the unverifiable jobs right in the reassuring line, so the
       green state never reads as "all N jobs confirmed healthy". */
    return [
      `${activeCount} job${activeCount === 1 ? "" : "s"} working`,
      `${steady.length} service${steady.length === 1 ? "" : "s"} steady`,
      offCount ? `${offCount} switched off` : null,
      `${UNREPORTED_JOBS.length} can't report in`,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const verdictTitle = () => {
    if (stillChecking) return "Checking…";
    if (agentsFailing || needsAttention.length) {
      const n = needsAttention.length + (agentsFailing ? agents.failing : 0);
      return `${n} thing${n > 1 ? "s need" : " needs"} your attention`;
    }
    if (engineBroken) return "Website chat needs a look";
    if (stalledCount) return "Worth a look";
    if (sourcesUnreadable) return "Mostly running";
    /* NOT "Everything's running": nine server jobs can't report in, so total
       system health is not something we can assert. What we CAN assert is the
       actionable part — nothing is asking for you. (Review round 3 flagged the
       original wording as an overclaim; counting permanently-unverifiable jobs
       as problems would instead pin the page to amber forever and train the
       reader to ignore it, so the fix is honest wording, not a false alarm.) */
    return "Nothing needs you";
  };

  return (
    <div className="px-6 py-6 max-w-6xl">
      <div className="text-[12px] text-gray-500 leading-relaxed mb-4 max-w-2xl">
        Everything SPRKS is doing quietly in the background. When something
        needs you it turns amber and finds you; otherwise this page just
        reassures you that it&apos;s all running.
      </div>

      {/* Hero verdict */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4 mb-6 flex items-center gap-3">
        <div
          className={
            "w-9 h-9 rounded-full flex items-center justify-center shrink-0 " +
            (allGood ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600")
          }
        >
          {allGood ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M20 6L9 17l-5-5" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
            </svg>
          )}
        </div>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-gray-900">{verdictTitle()}</div>
          <div className="text-[12px] text-gray-500 mt-0.5">{verdictLine()}</div>
        </div>
        {/* Don't claim "live" while contradicting ourselves. If a source can't
            be read, saying "updates every few seconds" beside "can't be read"
            is the page arguing with itself (audit 2026-07-19, finding 2). */}
        <div className="ml-auto text-[11px] text-gray-400 text-right leading-tight">
          {sourcesUnreadable ? (
            <>
              Partly readable
              <br />
              some sources aren&apos;t answering
            </>
          ) : stillChecking ? (
            <>Checking…</>
          ) : (
            <>
              Live
              <br />
              updates every few seconds
            </>
          )}
        </div>
      </div>

      {/* Working right now */}
      <div className="flex items-center gap-2 mb-2">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
          Working right now
        </div>
        {activeCount > 0 && (
          <span className="text-[9px] font-semibold uppercase tracking-wide text-accent bg-accent/10 rounded px-1.5 py-0.5">
            live
          </span>
        )}
        {stalledCount > 0 && (
          <span className="ml-auto text-[11px] text-gray-400">
            {stalledCount} stopped — no progress recently
          </span>
        )}
        <button
          type="button"
          onClick={handleRerun}
          disabled={rerun === "sending"}
          title="Wake the background indexer now — useful right after importing a chat"
          className={
            (stalledCount > 0 ? "" : "ml-auto ") +
            "rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 normal-case tracking-normal"
          }
        >
          {rerun === "sending"
            ? "Starting…"
            : rerun === "done"
              ? "Indexing kicked ✓"
              : rerun === "error"
                ? "Couldn't start"
                : "Re-index now"}
        </button>
      </div>
      <div className="rounded-lg border border-gray-200 bg-white mb-6 overflow-hidden">
        {imports.loading && backlog.loading ? (
          <div className="px-4 py-3 text-[12px] text-gray-400">Checking…</div>
        ) : workingLanes.length === 0 ? (
          <div className="px-4 py-3 text-[12px] text-gray-500">
            {imports.available || backlog.available
              ? "Nothing running — everything is caught up."
              : "Progress can't be read from this session — nothing is shown rather than a fake zero."}
          </div>
        ) : (
          workingLanes.map((l) => (
            <LaneRow key={l.key} label={l.label} pct={l.pct} state={l.state} right={l.right} title={l.title} />
          ))
        )}
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed max-w-2xl -mt-4 mb-6">
        Time-left is estimated from the current speed and shifts as the speed
        changes. 3D-CAD files and archives are skipped when reading attachments —
        they hold no text — so &ldquo;photos &amp; PDFs&rdquo; counts only files
        that actually have something to read.
      </div>

      {/* AI agents — FOLLOWABLE here, CONTROLLED in the AI home. Read-only by
          design: pause / model / autonomy / spend all stay on the locked AI
          surface, so this never forks the control story. */}
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
        AI agents
      </div>
      <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 mb-6 flex items-center gap-3">
        <Dot
          tone={
            agents.loading || !agents.available
              ? "muted"
              : agents.failing > 0
                ? "warn"
                : "ok"
          }
        />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-gray-900">
            {agents.loading
              ? "Checking…"
              : !agents.available
                ? "Can't be read from this session"
                : agents.failing > 0
                  ? `${agents.failing} agent${agents.failing > 1 ? "s" : ""} reporting errors`
                  : `${agents.total} agents · nothing failing`}
          </div>
          <div className="text-[11px] text-gray-500 mt-0.5">
            {agents.loading
              ? "Reading the agent list"
              : !agents.available
                ? "Not checked — we don't show a green light we can't stand behind"
                : [
                    `${agents.ranToday} ran today`,
                    agents.paused ? `${agents.paused} switched off` : null,
                    agents.lastRunAt ? `last activity ${agoLabel(agents.lastRunAt, now)}` : null,
                    agents.failingLabels.length ? agents.failingLabels.join(", ") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
          </div>
          {aiAccount && <div className="text-[10px] text-gray-400 mt-0.5">{aiAccount}</div>}
        </div>
        <button
          type="button"
          onClick={() => onOpenAgents?.()}
          className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap"
        >
          Open AI
        </button>
      </div>

      {/* Steady services */}
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
        {needsAttention.length ? "Services" : "Steady — nothing needed"}
      </div>
      <div className="space-y-1.5 mb-6">
        {services.length === 0 ? (
          <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-[12px] text-gray-500">
            No connections set up yet.
          </div>
        ) : (
          services.map((s) => (
            <div
              key={s.id}
              className={
                "group flex items-center gap-3 rounded-lg border bg-white px-4 py-2.5 " +
                (s.broken ? "border-amber-300" : "border-gray-200")
              }
            >
              <ConnectionDot status={s.status} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900 truncate">{s.label}</div>
                <div className={"text-[11px] mt-0.5 " + (s.broken ? "text-amber-700" : "text-gray-500")}>
                  {s.sub}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenIntegrations?.()}
                className={
                  "rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap " +
                  (s.broken
                    ? "border-gray-900 bg-gray-900 text-white hover:bg-gray-800"
                    : "border-gray-300 bg-white text-gray-600 opacity-0 group-hover:opacity-100 hover:bg-gray-50")
                }
              >
                {s.broken ? "Reconnect" : "View"}
              </button>
            </div>
          ))
        )}
      </div>

      {/* Website chat engine — a REAL probe (worker /health via
          /api/livechat/health). Green ONLY with evidence: worker ok AND supabase
          connected; the honest error otherwise, never a reassuring dot. */}
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
        Website chat
      </div>
      <div
        className={
          "flex items-center gap-3 rounded-lg border bg-white px-4 py-2.5 mb-6 " +
          (engineBroken ? "border-amber-300" : "border-gray-200")
        }
      >
        <Dot tone={engine.loading ? "muted" : engine.ok ? "ok" : engineUnknown ? "muted" : "warn"} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-gray-900 truncate">Website chat engine</div>
          <div className={"text-[11px] mt-0.5 " + (engineBroken ? "text-amber-700" : "text-gray-500")}>
            {engine.loading
              ? "Checking the chat engine…"
              : engine.ok
                ? "Live · answering website visitors"
                : engine.error ||
                  (engineUnknown ? "Can't reach the chat engine right now" : "Chat engine unhealthy")}
          </div>
        </div>
        {engine.connectedVisitors != null && (
          <div className="text-right text-[11px] tabular-nums text-gray-500 shrink-0 leading-tight">
            <div>
              <span className="font-semibold text-gray-900">{fmt.number(engine.connectedVisitors)}</span> online
            </div>
            <div>{fmt.number(engine.failedLiveDeliveries ?? 0)} undelivered</div>
          </div>
        )}
      </div>

      {/* Jobs that report nothing back — never a green dot, and never an
          invented schedule. */}
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
        Not reporting back
      </div>
      <div className="rounded-lg border border-gray-200 bg-white overflow-hidden mb-3">
        {UNREPORTED_JOBS.map((n) => (
          <div
            key={n.id}
            className="flex items-center gap-3 px-4 py-2 border-b border-gray-100 last:border-b-0"
          >
            <Dot tone="muted" />
            <div className="flex-1 min-w-0 text-[12px] text-gray-700 truncate">{n.label}</div>
            {/* Neutral on purpose: this is missing INFORMATION, not a fault.
                Nine amber chips would read as nine alarms for jobs that are
                most likely fine — the caption below explains it once. */}
            <span className="text-[10px] text-gray-500 border border-gray-200 bg-gray-50 rounded px-1.5 py-0.5 shrink-0">
              no run record
            </span>
          </div>
        ))}
      </div>
      <div className="text-[11px] text-gray-400 leading-relaxed max-w-2xl mb-6">
        <span className="text-gray-500 font-medium">Honest by design:</span> these
        jobs exist on the server but don&apos;t report back to the app, so we can
        confirm neither when they last ran nor how often they&apos;re scheduled —
        and we&apos;d rather say that than print a green light or a timetable we
        can&apos;t stand behind. Nothing here is known to be broken; it&apos;s
        simply unproven. A light turns green only once a job can tell us it
        finished.
      </div>

      {/* Engine room — team only */}
      {canSeeEngineRoom && (
        <>
          <div className="flex items-center gap-2 border-t border-gray-200 pt-4">
            <div className="text-[12px] text-gray-500">Full engine room</div>
            <span className="text-[9px] font-semibold uppercase tracking-wide text-gray-500 border border-gray-200 rounded px-1.5 py-0.5">
              Team only
            </span>
            <button
              type="button"
              onClick={() => setShowEngine((v) => !v)}
              className="ml-auto rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
            >
              {showEngine ? "Hide" : "Show"}
            </button>
          </div>
          {showEngine && (
            <table className="w-full mt-3 text-[11px] border-collapse">
              <thead>
                <tr>
                  {["Job", "Kind", "Progress / last signal", "State"].map((h) => (
                    <th
                      key={h}
                      className="text-left text-[9px] uppercase tracking-wide text-gray-400 font-semibold px-2 py-1.5 border-b border-gray-200"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {imports.lanes.map((l) => (
                  <tr key={`e-imp-${l.key}`}>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{l.label}</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-500">Import drain</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 tabular-nums text-gray-700">
                      {fmt.number(Math.min(l.done, l.total))} / {fmt.number(l.total)}
                      {imports.lastWriteAt
                        ? ` · wrote ${agoLabel(imports.lastWriteAt, now)}`
                        : " · no write time"}
                    </td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{l.state}</td>
                  </tr>
                ))}
                {backlog.lanes.map((l) => (
                  <tr key={`e-ai-${l.key}`}>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{l.label}</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-500">AI enrichment</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 tabular-nums text-gray-700">
                      {fmt.number(l.done)} / {fmt.number(l.total)}
                    </td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{l.state}</td>
                  </tr>
                ))}
                {connections.map((c) => (
                  <tr key={`e-conn-${c.id}`}>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{c.label}</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-500">Connection</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">
                      {c.lastTestedAt ? agoLabel(c.lastTestedAt, now) : "never tested"}
                    </td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{c.status}</td>
                  </tr>
                ))}
                {UNREPORTED_JOBS.map((n) => (
                  <tr key={`e-cron-${n.id}`}>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-700">{n.label}</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-500">Server job</td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-400">
                      no run record · schedule unconfirmed
                    </td>
                    <td className="px-2 py-1.5 border-b border-gray-100 text-gray-400">not checked</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

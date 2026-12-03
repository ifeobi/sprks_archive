"use client";

/* Wallet & plan view — folder 2 of the AI money home (unified surface, 2026-07-13).
 * Was the standalone "AI Budget" tab (AIBudgetTab); now a VIEW rendered inside
 * AiHomeTab beside "Agents", under one shared money header.
 *
 * What it holds:
 *   - Connected account (which Anthropic account SPRKS AI runs on).
 *   - Billing mode card (pay-per-use vs flat subscription, ceiling meters,
 *     value-vs-billed) — behaviour unchanged; billing state comes from the host.
 *   - NEW "Caps & alerts" card — the daily-cap + warn-level editors (writing the
 *     already-wired alerts.budget registry key) that fix the old dangling
 *     "configured under AI budget" pointer, the per-feature monthly EUR caps
 *     (now SERVER-persisted via ai.featureCaps, not per-browser), and the
 *     ceiling line. Every threshold on this card is an ALERT/DISPLAY threshold —
 *     nothing in the app blocks spending at it; the copy says so.
 *   - Engine EUR tiles (Ask SPRKS engine — a SEPARATE ledger from the worker's
 *     USD spend; labelled so the two are never confused).
 *
 * Moved OUT to the Agents view (so all "how much rope" lives in one folder):
 *   the Trust ladder, the Background-AI worker-ledger table (dissolved into
 *   "Where it went"), and the Recent AI activity feed.
 *
 * Spec: src/docs/briefs/ai-money-home-2026-07-13.md.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useAiHealth } from "@/lib/supabase/aiHealthRepo";
import { NumberField } from "@/ui/shared/NumberField";
import { useUndo } from "@/ui/chrome/UndoStore";
import { formatMoney, formatNumber, readLocaleFromStorage, resolveCustom, useFormat } from "@/lib/format";
import { compactTokens, type NumberRenderer } from "./aiTokens";
import {
  getCapOverride,
  setCapOverride,
  clearCapOverride,
  useCapOverridesTick,
  type AIBudgetCapOverride,
} from "@/data/ai-budget-caps";
import {
  fetchAiUsageMonthToDate,
  type AiUsageSummary,
} from "@/lib/supabase/aiUsageRepo";
import {
  type AiBillingState,
  type BillingModeOverride,
} from "@/lib/supabase/aiBillingRepo";
import { accountIdentityLine } from "./aiAccountIdentity";

type AIFeature = {
  id: string;
  name: string;
  status: "live" | "planned";
  /** True = real token metering is wired (the Sprks AI engine). When
   *  false the row honestly shows "not metered" rather than a number. */
  metered: boolean;
  /** Seed cap. null = no cap. User can override per-feature; absence of
   *  an override means this seed value applies. */
  monthlyCapSeed: number | null;
};

/** The Sprks AI engine row is real (live token metering from the
 *  ai_usage ledger). The remaining rows are older AI touchpoints not
 *  yet individually metered — shown honestly, never with fake spend. */
const ENGINE_ID = "sprks-ai-engine";

const FEATURES: AIFeature[] = [
  {
    id: ENGINE_ID,
    name: "Sprks AI engine — Ask SPRKS chat + agents",
    status: "live",
    metered: true,
    monthlyCapSeed: 200,
  },
  {
    id: "draft-card",
    name: "DraftCard (legacy reply drafts)",
    status: "live",
    metered: false,
    monthlyCapSeed: 100,
  },
  {
    id: "translate",
    name: "Inline translation (legacy)",
    status: "live",
    metered: false,
    monthlyCapSeed: 50,
  },
  {
    id: "match",
    name: "Stone matcher (legacy AI sourcing)",
    status: "live",
    metered: false,
    monthlyCapSeed: 150,
  },
  {
    id: "routines",
    name: "Routines (pattern detect + execute)",
    status: "planned",
    metered: false,
    monthlyCapSeed: 100,
  },
];

const fmtEur = (n: number) =>
  formatMoney(n, "EUR", { decimals: 2, locale: readLocaleFromStorage() });

const fmtUsd = (n: number) =>
  formatMoney(n, "USD", { decimals: 2, locale: readLocaleFromStorage() });

const fmtNum: NumberRenderer = (n, d) =>
  formatNumber(n, { decimals: d, locale: readLocaleFromStorage() });

function effectiveCap(feature: AIFeature): number | null {
  const override = getCapOverride(feature.id);
  if (override === undefined) return feature.monthlyCapSeed;
  return override;
}

/** `lane` names WHICH credential answered — a Codex-only server has no
 *  Anthropic key, so "connected" alone must not be read as an Anthropic
 *  account (Codex [P2], 2026-08-07). Optional so a page served by an older
 *  API build still renders. */
type AccountStatus = {
  connected: boolean;
  keyTail: string | null;
  lane?: "anthropic-key" | "anthropic-subscription" | "codex" | null;
};

/* ── Billing mode — which wallet SPRKS AI runs on ─────────────────────────
 * Pay-per-use API key vs flat Claude subscription (pre-release training).
 * The toggle writes ai_billing_settings via the admin-gated /api/ai-billing;
 * the worker polls it (~60s) and hot-flips auth. The ceiling meters mirror
 * Anthropic's own plan headers (ai_billing_status, worker-fed). */

export type BillingApiInfo = {
  effectiveMode: "api" | "subscription" | "codex" | null;
  planLabel: string;
  subscriptionConfigured: boolean;
  apiKeyConfigured: boolean;
  /** Header wallet-chip inputs (added 2026-07-13, AI money home). */
  requestedMode?: "api" | "subscription" | null;
  workerEffectiveMode?: "api" | "subscription" | "codex" | null;
  workerHeartbeatAt?: string | null;
  workerReported?: boolean;
  /** WHICH account the plan belongs to (added 2026-08-02, AI usage visibility).
   *  Both absent on an old server — the card then asks for a label instead of
   *  showing a broken line. Display strings only, never a credential. */
  accountEmail?: string | null;
  accountLabel?: string | null;
  /** WHY the wallet is what it is (added 2026-08-03). Non-null only while an
   *  AUTOMATIC switch is in effect; any manual choice clears them server-side. */
  autoSwitchedAt?: string | null;
  autoSwitchedFrom?: "api" | "subscription" | null;
  autoSwitchReason?: string | null;
  autoSwitchDetail?: string | null;
  autoRevertAfter?: string | null;
};

function resetLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `resets ${d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`;
}

function CeilingBar({
  label,
  utilization,
  resetIso,
  stale = false,
}: {
  label: string;
  utilization: number | null;
  resetIso: string | null;
  /** A reading too old to describe the ceiling NOW renders as history: gray,
   *  never red/amber. A dead 98% painted in alarm colours is the whole reason
   *  the 2026-08-03 incident looked worse than it was. */
  stale?: boolean;
}) {
  const fmt = useFormat();
  const u = utilization === null ? null : Math.max(0, Math.min(utilization, 1));
  const pctLabel = utilization === null ? "—" : fmt.percent(utilization * 100, { decimals: 0 });
  const tone = stale
    ? "bg-gray-300"
    : utilization !== null && utilization >= 1
      ? "bg-red-500"
      : utilization !== null && utilization >= 0.8
        ? "bg-amber-500"
        : "bg-emerald-500";
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[10px] uppercase tracking-wide text-gray-400">{label}</span>
      <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden">
        {u !== null && <div className={`h-full ${tone}`} style={{ width: `${u * 100}%` }} />}
      </div>
      <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-gray-700">{pctLabel}</span>
      <span className="w-28 shrink-0 text-[10px] text-gray-400 truncate">{resetLabel(resetIso)}</span>
    </div>
  );
}

function BillingModeCard({
  billing,
  info,
  onChanged,
}: {
  billing: AiBillingState | null;
  info: BillingApiInfo | null;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string; undo?: BillingModeOverride } | null>(null);
  /* The choice the operator has just made, held locally until the worker
     confirms it. `undefined` = nothing in flight.

     Why this exists (Ife, 2026-08-03: "it should switch immediately while the
     1 min waiting happens in the background"): the pills used to highlight
     `effectiveMode`, which is the WORKER's confirmed state. So for the up-to-60s
     it takes the worker to poll, clicking "Pay-per-use API" left "Subscription"
     lit and nothing else moved — the click read as ignored, and the natural
     response was to click again or reload, neither of which helps.

     The pills now follow the choice at once. Honesty is kept by the "switching…"
     chip rather than by refusing to move: the operator sees their click land
     instantly AND sees that the wallet is not confirmed yet. */
  const [pending, setPending] = useState<BillingModeOverride | undefined>(undefined);

  const workerMode = info?.workerEffectiveMode ?? null;
  const requested = info?.requestedMode ?? null;
  /* Confirmed when the worker is actually RUNNING what was asked for. For
     "follow server setting" there is no single target mode to match, so the
     confirmation is the server having cleared the override. */
  const pendingConfirmed =
    pending === undefined ? false : pending === null ? requested === null : workerMode === pending;

  useEffect(() => {
    if (pending !== undefined && pendingConfirmed) setPending(undefined);
  }, [pending, pendingConfirmed]);

  const setOverride = async (next: BillingModeOverride, isUndo = false) => {
    if (saving) return;
    setSaving(true);
    if (!isUndo) setNote(null);
    const prev = billing?.override ?? null;
    // Move the UI now; the request and the worker's adoption run behind it. A
    // failure below puts it straight back — an optimistic state that cannot be
    // rolled back would be a lie, not a shortcut.
    setPending(next);
    try {
      const res = await fetch("/api/ai-billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modeOverride: next }),
      });
      const j = (await res.json()) as { ok: boolean; error?: string };
      if (!j.ok) {
        setPending(undefined); // the wallet did not move — neither may the pills
        setNote({
          kind: "err",
          text:
            j.error === "not_admin"
              ? "Only an admin can switch billing."
              : j.error === "subscription_token_not_configured"
                ? "No subscription is connected on the server yet — ask to wire one first."
                : `Not saved: ${j.error ?? res.status}`,
        });
      } else {
        setNote(
          isUndo
            ? { kind: "ok", text: "Restored." }
            : {
                kind: "ok",
                text:
                  next === null
                    ? "Following the server setting again — confirming with the worker in the background."
                    : next === "subscription"
                      ? "Switched to the flat subscription — confirming with the worker in the background."
                      : "Switched to pay-per-use — confirming with the worker in the background.",
                undo: prev,
              },
        );
        onChanged();
      }
    } catch {
      setPending(undefined);
      setNote({ kind: "err", text: "Not saved — network error." });
    } finally {
      setSaving(false);
    }
  };

  const effective = info?.effectiveMode ?? null;
  /* What the pills and the headline show: the operator's in-flight choice when
     there is one, otherwise the worker-confirmed truth. */
  const shown = pending !== undefined && pending !== null ? pending : effective;
  const isSub = shown === "subscription";
  /* Codex is a THIRD wallet, and it is plan-covered like a subscription — not a
     flavour of the pay-per-use key (Codex [P2], 2026-08-07). Without this the
     headline fell through to "Pay-per-use API" over ChatGPT-subscription
     traffic that costs nothing per call, which is a fabricated statement about
     money. */
  const isCodex = shown === "codex";
  const switching = pending !== undefined && !pendingConfirmed;
  const autoSwitchedAt = info?.autoSwitchedAt ?? null;
  const override = billing?.override ?? null;
  /* A plan row that carries no reading is not a meter — it exists only because
     something non-metric was stored against the plan (an account label typed
     before the first subscription call). Two dashed bars would read as a broken
     meter; the honest "fills in after the first call" line is what belongs. */
  const ceilings = (billing?.ceilings ?? []).filter(
    (c) => c.h5Utilization !== null || c.d7Utilization !== null,
  );
  /* Every figure derived from `months` renders ONLY inside `months.length > 0`
     below, so an unreadable ai_spend_month_billing RPC hides the block instead
     of summing an empty array into a confident 0 (the trap AiHomeTab's header
     fell into). If that length gate is ever loosened, gate on
     billing.monthsAvailable instead — empty-because-quiet and
     empty-because-unreadable are different facts. */
  const months = billing?.months ?? [];
  const valueUsd = months.reduce((s, m) => s + m.mtdUsd, 0);
  const billedUsd = months.filter((m) => m.billingMode === "api").reduce((s, m) => s + m.mtdUsd, 0);
  const coveredUsd = Math.max(0, valueUsd - billedUsd);
  const tokensAvailable = billing?.tokensAvailable ?? false;
  const valueTokens = months.reduce((s, m) => s + m.mtdTokens, 0);
  /* Plan-covered tokens = every wallet that costs no marginal dollar. Codex
     joined that set 2026-08-07; counting only "subscription" would drop the
     whole ChatGPT lane out of the covered figure while its value still landed
     in valueTokens, making covered-vs-billed silently disagree. */
  const subTokens = months
    .filter((m) => m.billingMode === "subscription" || m.billingMode === "codex")
    .reduce((s, m) => s + m.mtdTokens, 0);
  /* Staleness is PER PLAN ROW, not per array.
     Caught live 2026-08-03: the wallet header read "ceiling 98%" and a second
     7-day bar sat at 98% while the plan actually in use was at 88%. The 98% came
     from an `onlyjewels` row last written three weeks earlier, describing a
     window that had already reset — but freshness was judged from ceilings[0]
     (the NEWEST row), so the whole block counted as current and the stale-meter
     warning never fired. Judging the array by its freshest member is exactly how
     a dead reading poses as a live one, which is the failure the 2026-07-14 note
     above already warned about. Each row now carries its own verdict. */
  const meterAge = (iso: string | null): number =>
    iso == null ? Number.POSITIVE_INFINITY : Date.now() - Date.parse(iso);
  const rowStale = (iso: string | null): boolean => !(meterAge(iso) <= 15 * 60_000);
  const readAtLabel = (iso: string | null): string =>
    iso
      ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      : "unknown";
  // Only a LIVE row can put the card at its ceiling — a dead one cannot.
  const atCeiling = ceilings.some(
    (c) => !rowStale(c.updatedAtIso) && ((c.d7Utilization ?? 0) >= 1 || (c.h5Utilization ?? 0) >= 1),
  );
  const anyFresh = ceilings.some((c) => !rowStale(c.updatedAtIso));

  return (
    <div className="mb-4 rounded-lg border border-gray-200 bg-white overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
        Billing mode
      </div>
      <div className="px-3 py-3 text-[12px] text-gray-800 leading-relaxed">
        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
          <span className={`inline-block w-1.5 h-1.5 rounded-full ${effective === null ? "bg-gray-300" : "bg-emerald-500"}`} />
          <span className="font-medium text-gray-900">
            {effective === null
              ? "No AI billing configured"
              : isSub
                ? "Flat subscription"
                : isCodex
                  ? "ChatGPT subscription (Codex)"
                  : "Pay-per-use API"}
          </span>
          {/* planLabel comes from the ANTHROPIC wallet stamp, so on a codex
              card it renders "ChatGPT subscription (Codex) · plan: api" —
              a sentence about money that is simply not true (Codex [P2],
              2026-08-07). Until the API returns a codex plan label, say
              nothing rather than say the wrong thing. */}
          {isSub && info?.planLabel && (
            <span className="text-[11px] text-gray-500">plan: {info.planLabel}</span>
          )}
          {override !== null && (
            <span className="text-[10px] px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-500">
              {autoSwitchedAt ? "switched automatically" : "forced here"}
            </span>
          )}
        </div>

        {/* Codex is plan-covered, so it must not fall through to the
            pay-per-use sentence — that told the operator every call bills
            Anthropic while the traffic was flat-rate ChatGPT (Codex [P2],
            2026-08-07). Three wallets, three sentences, no fallthrough. */}
        <div className="text-[11px] text-gray-500 mb-2">
          {isSub
            ? "AI work bills the flat Claude plan — no per-call charges. At the plan's ceiling, calls reject free (never billed to the pay-per-use key) until the window resets."
            : isCodex
              ? "AI work runs on the ChatGPT plan through Codex — flat-rate, no per-call charges and no Anthropic invoice. At the plan's ceiling, calls reject free until the window resets."
              : "Every AI call bills the Anthropic API account per use."}
        </div>

        {/* The wallet moved on its own — say so, say why, and say when it goes
            back. Without this the card shows a mode nobody remembers choosing,
            which is indistinguishable from a bug. Any manual choice clears the
            underlying columns server-side, so this can never caption a decision
            a person made. */}
        {autoSwitchedAt && (
          <div className="mb-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800 leading-relaxed">
            SPRKS switched this{" "}
            {info?.autoSwitchedFrom === "subscription" ? "off the plan " : ""}by itself at{" "}
            {new Date(autoSwitchedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
            {info?.autoSwitchReason === "rate_limit" ? " because the plan was rejecting calls" : ""}
            {info?.autoSwitchDetail ? ` (${info.autoSwitchDetail})` : ""}.{" "}
            {info?.autoRevertAfter
              ? `It returns to the plan on its own after ${resetLabel(info.autoRevertAfter).replace(/^resets /, "")}.`
              : "It returns to the plan on its own once the window resets."}{" "}
            Choosing a mode above ends the automatic switch.
          </div>
        )}

        {/* Ceiling meters — only meaningful on subscription. The reading only
            refreshes when the worker makes subscription calls; a stale one is
            the LAST KNOWN level and must say so (caught live 2026-07-14: a
            Saturday 98% posed as current on Tuesday). */}
        {(isSub || isCodex) && ceilings.length > 0 && (
          <div className="mb-2 space-y-1.5">
            {ceilings.map((c) => {
              const stale = rowStale(c.updatedAtIso);
              return (
                <div key={c.planLabel} className="space-y-1">
                  {ceilings.length > 1 && (
                    <div className="text-[10px] uppercase tracking-wide text-gray-400">{c.planLabel}</div>
                  )}
                  <CeilingBar label="5 hour" utilization={c.h5Utilization} resetIso={c.h5ResetIso} stale={stale} />
                  <CeilingBar label="7 day" utilization={c.d7Utilization} resetIso={c.d7ResetIso} stale={stale} />
                  {stale && (
                    <div className="text-[11px] text-amber-600">
                      Last reading {readAtLabel(c.updatedAtIso)} — the meter refreshes on the next
                      subscription call on this plan; this is the last known level, not the live one.
                    </div>
                  )}
                </div>
              );
            })}
            {atCeiling && (
              <div className="text-[11px] text-amber-600">
                At the ceiling — AI is rejecting free until the window resets.
              </div>
            )}
            {!anyFresh && (
              <div className="text-[11px] text-amber-600">
                No live reading on any plan — nothing here describes the ceiling right now.
              </div>
            )}
          </div>
        )}
        {isSub && ceilings.length === 0 && (
          <div className="mb-2 text-[11px] text-gray-400">
            Ceiling meter fills in after the first subscription call.
          </div>
        )}
        {/* Codex plan windows are read from the response headers for local
            backoff but are not written into the ceiling rows, so there is
            nothing to meter here yet. Say that, rather than showing a
            Claude-shaped promise that will never fill (Codex [P2]). */}
        {isCodex && ceilings.length === 0 && (
          <div className="mb-2 text-[11px] text-gray-400">
            The ChatGPT plan window is not reported into SPRKS yet — usage for
            this wallet lives on the ChatGPT account.
          </div>
        )}

        {/* Value vs billed — tokens lead once the token rollup is applied:
            on the flat plan, tokens (not $) are what the work actually costs. */}
        {months.length > 0 && (
          <div className="mb-2.5 text-[11px] text-gray-600 leading-relaxed">
            {tokensAvailable ? (
              <>
                AI work this month:{" "}
                <span className="font-medium tabular-nums text-gray-900">
                  {compactTokens(valueTokens, fmtNum)} tokens
                </span>
                <span className="text-gray-400"> · ≈ {fmtUsd(valueUsd)} at API list price</span>
                <br />
                billed to the pay-per-use key:{" "}
                <span className="font-medium tabular-nums text-gray-900">{fmtUsd(billedUsd)}</span>
                {" · covered by the plan: "}
                <span className="font-medium tabular-nums text-gray-900">
                  {compactTokens(subTokens, fmtNum)} tokens
                </span>
                {coveredUsd > 0.005 && (
                  <span className="text-gray-400"> (≈ {fmtUsd(coveredUsd)})</span>
                )}
              </>
            ) : (
              <>
                AI work this month:{" "}
                <span className="font-medium tabular-nums text-gray-900">{fmtUsd(valueUsd)}</span>
                {" · actually billed: "}
                <span className="font-medium tabular-nums text-gray-900">{fmtUsd(billedUsd)}</span>
                {coveredUsd > 0.005 && (
                  <span className="text-gray-400"> · plan covered {fmtUsd(coveredUsd)}</span>
                )}
              </>
            )}
          </div>
        )}

        {/* The switch */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={saving || !info?.apiKeyConfigured}
            onClick={() => void setOverride("api")}
            title={info?.apiKeyConfigured ? "Bill the Anthropic API per use" : "No API key configured on the server"}
            className={`px-2 py-1 rounded border text-[11px] disabled:opacity-40 disabled:cursor-not-allowed ${
              shown === "api"
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-medium"
                : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
            }`}
          >
            Pay-per-use API
          </button>
          <button
            type="button"
            disabled={saving || !info?.subscriptionConfigured}
            onClick={() => void setOverride("subscription")}
            title={
              info?.subscriptionConfigured
                ? "Bill the flat Claude subscription (training phase)"
                : "No subscription token configured on the server"
            }
            className={`px-2 py-1 rounded border text-[11px] disabled:opacity-40 disabled:cursor-not-allowed ${
              isSub
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-medium"
                : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
            }`}
          >
            Subscription
          </button>
          {/* The lit pill already moved to the operator's choice; this is the
              half that keeps it honest — the wallet is chosen but not yet
              confirmed running. Clears itself when the worker reports in. */}
          {switching && (
            <span className="text-[10px] px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-700">
              switching…
            </span>
          )}
          {override !== null && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void setOverride(null)}
              className="px-2 py-1 rounded border border-gray-200 bg-white text-[11px] text-gray-500 hover:bg-gray-50"
            >
              Follow server setting
            </button>
          )}
          {saving && <span className="text-[11px] text-gray-400">Saving…</span>}
        </div>

        {note && (
          <div className={`mt-1.5 text-[11px] ${note.kind === "ok" ? "text-emerald-600" : "text-red-600"}`}>
            {note.text}
            {note.kind === "ok" && note.undo !== undefined && (
              <button
                type="button"
                className="ml-2 underline underline-offset-2 text-gray-500 hover:text-gray-700"
                onClick={() => void setOverride(note.undo ?? null, true)}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── The guaranteed identity path ──────────────────────────────────────────
 * Some Claude subscription tokens carry no profile scope (proven on Ben's own
 * account switcher), so the server can ask the token who it belongs to and get
 * nothing back. Rather than leave the card silent about the account it is
 * spending, an admin types the answer once. It POSTs to the SAME admin-gated
 * /api/ai-billing the wallet toggle uses — no second settings store. */
function AccountLabelInput({ onSaved }: { onSaved: () => void }) {
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    const label = value.trim();
    if (!label || saving) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch("/api/ai-billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountLabel: label }),
      });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !j?.ok) {
        setErr(
          j?.error === "not_admin" || res.status === 403
            ? "Only an admin can name the account."
            : "Not saved — try again.",
        );
        return;
      }
      onSaved();
    } catch {
      setErr("Not saved — network error.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] text-gray-500">
          The plan token doesn&apos;t say who it belongs to — which account is this?
        </span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
          }}
          placeholder="redacted@example.invalid"
          className="w-56 px-2 py-1 text-[11px] border border-gray-300 rounded bg-white text-gray-900 focus:outline-none focus:border-gray-400"
        />
        <button
          type="button"
          disabled={saving || value.trim() === ""}
          onClick={() => void save()}
          className="px-2.5 py-1 text-[11px] rounded-md bg-gray-900 text-white font-medium disabled:bg-gray-200 disabled:text-gray-400"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {err && <div className="mt-1 text-[11px] text-red-600">{err}</div>}
    </div>
  );
}

export type WalletViewProps = {
  billing: AiBillingState | null;
  billingInfo: BillingApiInfo | null;
  /** Refetch billing on the host after a mode change (keeps the header chip live). */
  reloadBilling: () => void;
  /** Refetch the shared agents payload on the host after a daily-cap edit, so the
   *  shared header's "daily cap" moves with it. */
  onDailyCapChanged: () => void;
  /** Bumping counter — when it changes, scroll the Caps & alerts card into view
   *  (the header's cap bar deep-links here). */
  scrollToCapsSignal: number;
};

export function WalletView({ billing, billingInfo, reloadBilling, onDailyCapChanged, scrollToCapsSignal }: WalletViewProps) {
  /* Failure counts for the "Rejected calls" card — same RPC the crisis-bar pill
     uses, so the two surfaces can never disagree about the same minute. */
  const { health } = useAiHealth();
  const fmt = useFormat(); // locale-aware formatters; also reflows when the Regional picker flips
  const tick = useCapOverridesTick();
  const [editingFeatureId, setEditingFeatureId] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [usage, setUsage] = useState<AiUsageSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [acctRes, usageRes] = await Promise.all([
          fetch("/api/agent")
            .then((r) => r.json())
            .catch(() => null),
          fetchAiUsageMonthToDate(),
        ]);
        if (!alive) return;
        if (acctRes && typeof acctRes.connected === "boolean") {
          setAccount({
            connected: acctRes.connected,
            keyTail: acctRes.keyTail ?? null,
            lane: (acctRes as { lane?: AccountStatus["lane"] }).lane ?? null,
          });
        } else {
          setAccount({ connected: false, keyTail: null, lane: null });
        }
        setUsage(usageRes);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const engineMtd = usage?.totalEur ?? 0;

  const enrichedFeatures = useMemo(
    () =>
      FEATURES.map((f) => ({
        ...f,
        mtd: f.metered ? engineMtd : null,
        effectiveCap: effectiveCap(f),
        hasOverride: getCapOverride(f.id) !== undefined,
      })),
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
    [tick, engineMtd],
  );

  const engineCap =
    enrichedFeatures.find((f) => f.id === ENGINE_ID)?.effectiveCap ?? null;

  const editingFeature = enrichedFeatures.find((f) => f.id === editingFeatureId) ?? null;

  /* Which Anthropic account this is. Null = an older server that doesn't send
     the fields, or nothing stamped/typed yet — the card asks rather than
     inventing an owner (hard invariant: no new field, no broken line). */
  const identityLine = accountIdentityLine(billingInfo);
  const isSubscription = billingInfo?.effectiveMode === "subscription";
  /* Either signal is enough: the wallet the ledger reports, or the credential
     the server actually answered on. A Codex-only server is the Codex lane even
     before a single row has been written under that mode. */
  const isCodexLane =
    billingInfo?.effectiveMode === "codex" || account?.lane === "codex";

  return (
    <div className="px-6 py-5 max-w-6xl">
      <div className="text-[12px] text-gray-500 leading-relaxed mb-3 max-w-2xl">
        Which Anthropic account Sprks AI runs on, which wallet it bills, and what it
        has spent this month. The Sprks AI engine is metered live from real token
        usage. Caps &amp; alerts below set the alert/display thresholds — they raise
        alerts, they do not block spending.
      </div>

      {/* Rejected calls — the half of the ledger that did not exist until
          2026-07-30. ai_spend_log only records SUCCESSES, so a dead engine wrote
          nothing and every card on this page stayed green through a 21-hour
          outage. Counts come from ai_call_failures via ai_health_snapshot(). */}
      <div className="mb-4 rounded-lg border border-gray-200 bg-white overflow-hidden">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
          Rejected calls · last hour
        </div>
        <div className="px-3 py-3">
          {!health ? (
            <span className="text-[12px] text-gray-400">Checking…</span>
          ) : (
            <>
              {/* Order is the reading order of a diagnosis: the three CAUSES
                  first, then the totals they roll up into. "All failures" and
                  "Succeeded" are a different KIND of number, so a rule splits
                  them off rather than letting five numbers read as one row of
                  peers (2026-08-02). */}
              <div className="flex items-center gap-6 flex-wrap">
                {[
                  { k: "Credential (401/403)", v: health.authFailures60m, bad: health.authFailures60m > 0, split: false },
                  { k: "Rate limited (429)", v: health.rateFailures60m, bad: health.rateFailures60m > 0, split: false },
                  { k: "Blocked by our cap", v: health.localBlocks60m, bad: false, split: false },
                  { k: "All failures", v: health.failures60m, bad: health.failures60m > 0, split: true },
                  { k: "Succeeded", v: health.successes60m, bad: false, split: false },
                ].map((s) => (
                  <div key={s.k} className={s.split ? "border-l border-gray-200 pl-6" : undefined}>
                    <div
                      className={`text-[18px] font-semibold tabular-nums leading-tight ${s.bad ? "text-red-600" : "text-gray-900"}`}
                    >
                      {s.v}
                    </div>
                    <div className="text-[10px] uppercase tracking-wide text-gray-400">{s.k}</div>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[11px] text-gray-500">
                {health.summary}
                {/* The ledger writes the literal string "unknown" when it could
                    not attribute the error — appending it says nothing. */}
                {health.lastErrorSource && health.lastErrorSource !== "unknown"
                  ? ` · ${health.lastErrorSource}`
                  : ""}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Connected account */}
      <div className="mb-4 rounded-lg border border-gray-200 bg-white overflow-hidden">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
          Connected account
        </div>
        <div className="px-3 py-3 text-[12px] text-gray-800 leading-relaxed">
          {loading ? (
            <span className="text-gray-400">Checking…</span>
          ) : account?.connected ? (
            <>
              {/* WHICH account, first line. It replaces the bare "Connected"
                  headline when we can honestly name the owner — the same dot,
                  the same key tail, plus the answer to the question the card
                  was actually being opened for. Unknown owner → today's line,
                  and the label input below asks once. */}
              {/* The key tail renders ONLY on the paid-key lane. A Codex-only
                  server has no Anthropic key at all, and printing the tail
                  regardless put "key ••••null" on screen and claimed an
                  Anthropic account for traffic that never reaches Anthropic
                  (Codex [P2], 2026-08-07). */}
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span className="font-medium text-gray-900">
                  {identityLine ?? (isCodexLane ? "ChatGPT (Codex) connected" : "Connected")}
                </span>
                {account.keyTail && (
                  <span className="font-mono text-[11px] text-gray-500">
                    key ••••{account.keyTail}
                  </span>
                )}
              </div>
              {isSubscription && !identityLine && (
                <AccountLabelInput onSaved={reloadBilling} />
              )}
              <div className="text-[11px] text-gray-500">
                {isCodexLane ? (
                  <>
                    AI work runs on your ChatGPT plan through Codex — flat-rate,
                    not a per-call invoice, and no Anthropic key is involved. The
                    authoritative usage is on the ChatGPT account.
                  </>
                ) : (
                  <>
                    {isSubscription
                      ? "AI work bills this Claude plan, not a per-call invoice."
                      : "Runs on your existing Anthropic API account — the same key your previous SPRKS used, not a new or extra account."}{" "}
                    Which wallet each call bills (per-use API vs the flat
                    subscription) is set in the Billing mode card below. The
                    authoritative invoice is on the Anthropic console.
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 mb-1">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500" />
                <span className="font-medium text-gray-900">Not connected</span>
              </div>
              <div className="text-[11px] text-gray-500">
                No API key is set on the server, so Ask SPRKS will honestly
                say it isn&apos;t wired rather than answer. Nothing is billed.
              </div>
            </>
          )}
        </div>
      </div>

      {/* Billing mode — which wallet AI runs on + the plan ceiling meter */}
      <BillingModeCard billing={billing} info={billingInfo} onChanged={reloadBilling} />

      {/* Caps & alerts — the daily-cap + warn editors (fix the old dangling
          pointer), the ceiling line, and the per-feature monthly EUR caps. */}
      <CapsAndAlertsCard
        features={enrichedFeatures}
        usageAvailable={usage?.available ?? false}
        onEditFeature={setEditingFeatureId}
        onDailyCapChanged={onDailyCapChanged}
        scrollSignal={scrollToCapsSignal}
        isSubscription={isSubscription}
      />

      {/* Engine EUR tiles — a SEPARATE ledger from the worker USD spend. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-2">
        <SummaryTile
          label="MTD spend (engine)"
          value={usage?.available ? fmtEur(engineMtd) : "—"}
          tone="gray"
        />
        <SummaryTile
          label="Metered calls"
          value={usage?.available ? String(usage.calls) : "—"}
          tone="gray"
        />
        <SummaryTile
          label="% of engine cap"
          value={
            engineCap && engineCap > 0
              ? fmt.percent((engineMtd / engineCap) * 100, { decimals: 0 })
              : "—"
          }
          tone="emerald"
        />
        <SummaryTile
          label="Account"
          value={account?.connected ? "Connected" : loading ? "…" : "Not set"}
          tone="blue"
        />
      </div>
      <div className="text-[10px] text-gray-400 mb-5 leading-relaxed max-w-2xl">
        Ask SPRKS engine · separate ledger · EUR. Estimated from actual token counts at
        list price, rounded up — never under-reported. This is the chat/agent engine spend,
        distinct from the worker&apos;s complete USD ledger shown under Agents → Where it went.
      </div>

      {usage && !usage.available && (
        <div className="mb-5 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed max-w-2xl">
          Live metering store unavailable on this server — the engine still
          works, but spend can&apos;t be shown here. Check the Anthropic
          console for the authoritative figure.
        </div>
      )}
      {usage?.available && usage.calls === 0 && (
        <div className="mb-5 border border-gray-200 bg-gray-50 rounded px-3 py-2 text-[11px] text-gray-600 leading-relaxed max-w-2xl">
          No Sprks AI usage recorded yet this month. The figure fills in as
          soon as the engine runs — no estimates, no placeholders.
        </div>
      )}

      {editingFeature && (
        <EditCapDrawer
          featureName={editingFeature.name}
          featureId={editingFeature.id}
          seedCap={editingFeature.monthlyCapSeed}
          effectiveCap={editingFeature.effectiveCap}
          hasOverride={editingFeature.hasOverride}
          onClose={() => setEditingFeatureId(null)}
        />
      )}
    </div>
  );
}

/* ── Caps & alerts — the daily cap + warn editors (writing alerts.budget) plus
   the per-feature monthly EUR caps and the ceiling line. Every threshold here is
   an ALERT/DISPLAY threshold — the copy says so (Sol-gate 6). ── */

type BudgetCfg = { enabled: boolean; dailyCapUsd: number; warnPct: number };

function CapsAndAlertsCard({
  features,
  usageAvailable,
  onEditFeature,
  onDailyCapChanged,
  scrollSignal,
  isSubscription,
}: {
  features: Array<AIFeature & { mtd: number | null; effectiveCap: number | null; hasOverride: boolean }>;
  usageAvailable: boolean;
  onEditFeature: (id: string) => void;
  onDailyCapChanged: () => void;
  scrollSignal: number;
  isSubscription: boolean;
}) {
  const fmt = useFormat();
  const symAfter = resolveCustom(fmt.locale).currencyPosition === "after";
  const { pushUndo } = useUndo();
  const [cfg, setCfg] = useState<BudgetCfg | null>(null);
  /* "loading" until the first read resolves; "error" when the saved config can't
     be confirmed — we then show an explicit unavailable state instead of passing
     off the fallback defaults ($10 / 85%) as the live persisted config. */
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [editing, setEditing] = useState<null | "cap" | "warn">(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [flash, setFlash] = useState(false);

  const loadCfg = async () => {
    try {
      const res = await fetch("/api/settings/alerts.budget", { cache: "no-store" });
      const j = (await res.json().catch(() => null)) as
        | { ok?: boolean; wired?: boolean; value?: Partial<BudgetCfg> }
        | null;
      // Only treat as loaded when the server actually returned a persisted value.
      // Non-2xx, unparseable, or wired:false → unavailable, NOT fabricated defaults.
      if (!res.ok || !j || j.ok === false || j.wired === false || !j.value) {
        setCfg(null);
        setLoadState("error");
        return;
      }
      const v = j.value;
      setCfg({
        enabled: v.enabled !== false,
        dailyCapUsd: Number(v.dailyCapUsd) || 10,
        warnPct: Number(v.warnPct) || 85,
      });
      setLoadState("ready");
    } catch {
      setCfg(null);
      setLoadState("error");
    }
  };
  useEffect(() => {
    void loadCfg();
  }, []);

  /* Deep-link from the header cap bar — scroll into view + brief highlight. */
  useEffect(() => {
    if (scrollSignal <= 0) return;
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 1400);
    return () => clearTimeout(t);
  }, [scrollSignal]);

  const patchBudget = async (patch: Partial<BudgetCfg>): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch("/api/settings/alerts.budget", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j?.ok) {
        const e =
          j?.error === "admin_required" || res.status === 403
            ? "Only an admin can change the cap."
            : j?.error === "settings_store_unconfigured" || res.status === 503
              ? "Settings store unavailable — not saved."
              : `Not saved: ${j?.error ?? res.status}`;
        return { ok: false, error: e };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error — not saved." };
    }
  };

  const startEdit = (which: "cap" | "warn") => {
    if (loadState !== "ready" || !cfg) return; // never edit values we couldn't load
    setErr(null);
    setEditing(which);
    setDraft(which === "cap" ? cfg.dailyCapUsd : cfg.warnPct);
  };

  const save = async () => {
    if (!editing || !cfg || draft == null || saving) return;
    const which = editing;
    const prev = which === "cap" ? cfg.dailyCapUsd : cfg.warnPct;
    if (which === "cap" && (draft < 1 || draft > 1000)) { setErr("Daily cap must be between $1 and $1000."); return; }
    if (which === "warn" && (draft < 1 || draft > 100)) { setErr("Warn level must be between 1% and 100%."); return; }
    if (draft === prev) { setEditing(null); return; }
    setSaving(true);
    setErr(null);
    const patch: Partial<BudgetCfg> = which === "cap" ? { dailyCapUsd: draft } : { warnPct: draft };
    const r = await patchBudget(patch);
    setSaving(false);
    if (!r.ok) { setErr(r.error ?? "Not saved."); return; }
    // Applied: reflect it, refresh the shared header cap, and offer a GREEN undo.
    setCfg({ ...cfg, ...patch });
    setEditing(null);
    if (which === "cap") onDailyCapChanged();
    pushUndo({
      id: `ai-budget-${which}:${Date.now()}`,
      label: which === "cap" ? "change daily AI cap" : "change AI warn level",
      undo: async () => {
        const back = await patchBudget(which === "cap" ? { dailyCapUsd: prev } : { warnPct: prev });
        if (back.ok) {
          await loadCfg();
          if (which === "cap") onDailyCapChanged();
        }
      },
    });
  };

  const warnUsd = cfg ? (cfg.dailyCapUsd * cfg.warnPct) / 100 : 0;

  return (
    <div
      ref={cardRef}
      data-testid="caps-and-alerts"
      className={`mb-4 rounded-lg border bg-white overflow-hidden transition-colors ${flash ? "border-accent-ring ring-2 ring-accent-ring" : "border-gray-200"}`}
    >
      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Caps &amp; alerts</span>
        <span className="text-[10px] text-gray-400">alerts at 80/100% — does not block spending</span>
      </div>
      <div className="px-3 py-3">
        {loadState === "error" && (
          <div className="mb-2 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
            <span>Couldn&apos;t load the saved cap &amp; warn settings — showing nothing rather than a guess.</span>
            <button
              type="button"
              onClick={() => void loadCfg()}
              className="ml-auto underline decoration-amber-400 font-semibold shrink-0"
            >
              Retry
            </button>
          </div>
        )}
        {/* Daily cap row */}
        <div className="py-2 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-900">Daily cap — alerts &amp; display</div>
              <div className="text-[11px] text-gray-400">
                Sets the alert + display cap. The worker&apos;s hard spend-stop is set in its
                environment and kept in sync separately — this figure does not change what the
                worker blocks at, and the dollar cap only bites in pay-per-use mode.
              </div>
            </div>
            <div className="text-[12px] font-semibold tabular-nums shrink-0">
              {loadState === "error" ? (
                <span className="text-gray-400 font-normal">Unavailable</span>
              ) : (
                <span className="text-gray-900">{cfg ? fmtUsd(cfg.dailyCapUsd) : "—"}</span>
              )}
            </div>
            {loadState !== "error" && (
              <button
                type="button"
                disabled={loadState !== "ready"}
                onClick={() => (editing === "cap" ? setEditing(null) : startEdit("cap"))}
                className="px-2 py-0.5 text-[11px] border border-gray-200 rounded hover:bg-gray-50 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {editing === "cap" ? "Cancel" : "Edit"}
              </button>
            )}
          </div>
          {editing === "cap" && (
            <div className="flex items-center gap-2 mt-2">
              {!symAfter && <span className="text-[12px] text-gray-500">$</span>}
              <NumberField
                kind="money"
                value={draft}
                onChange={setDraft}
                placeholder="10"
                autoFocus
                className="w-28 px-2 py-1 text-[12px] border border-gray-300 rounded bg-white text-gray-900 tabular-nums focus:outline-none focus:border-gray-400"
              />
              {symAfter && <span className="text-[12px] text-gray-500">$</span>}
              <span className="text-[10px] text-gray-400">/ day</span>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="px-2.5 py-1 text-[11px] rounded-md bg-gray-900 text-white font-medium disabled:bg-gray-200 disabled:text-gray-400"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          )}
        </div>

        {/* Warn level row */}
        <div className="py-2 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-900">Warn level</div>
              <div className="text-[11px] text-gray-400">Amber banner + owner alert fires at this % of the cap.</div>
            </div>
            <div className="text-[12px] font-semibold tabular-nums shrink-0">
              {loadState === "error" ? (
                <span className="text-gray-400 font-normal">Unavailable</span>
              ) : cfg ? (
                <span className="text-gray-900">
                  {fmt.percent(cfg.warnPct, { decimals: 0 })}
                  <span className="text-gray-400 font-normal"> → {fmtUsd(warnUsd)}</span>
                </span>
              ) : (
                <span className="text-gray-900">—</span>
              )}
            </div>
            {loadState !== "error" && (
              <button
                type="button"
                disabled={loadState !== "ready"}
                onClick={() => (editing === "warn" ? setEditing(null) : startEdit("warn"))}
                className="px-2 py-0.5 text-[11px] border border-gray-200 rounded hover:bg-gray-50 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {editing === "warn" ? "Cancel" : "Edit"}
              </button>
            )}
          </div>
          {editing === "warn" && (
            <div className="flex items-center gap-2 mt-2">
              <NumberField
                kind="plain"
                value={draft}
                onChange={setDraft}
                placeholder="85"
                autoFocus
                className="w-24 px-2 py-1 text-[12px] border border-gray-300 rounded bg-white text-gray-900 tabular-nums focus:outline-none focus:border-gray-400"
              />
              <span className="text-[10px] text-gray-400">% of cap</span>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="px-2.5 py-1 text-[11px] rounded-md bg-gray-900 text-white font-medium disabled:bg-gray-200 disabled:text-gray-400"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          )}
        </div>

        {/* Ceiling line — EXACT locked wording: reject, never "pause". */}
        <div className="py-2 flex items-center gap-3">
          <div className="flex-1 text-[12px] font-medium text-gray-900">At the plan ceiling</div>
          <div className="text-[11px] text-gray-500">
            calls reject <b className="text-gray-700">free</b> — never billed to the pay-per-use key
            {!isSubscription && <span className="text-gray-400"> (subscription mode only)</span>}
          </div>
        </div>

        {err && <div className="text-[11px] text-red-600 pb-1">{err}</div>}

        {/* Per-feature monthly EUR caps (server-persisted) */}
        <div className="mt-1 rounded-lg border border-gray-200 overflow-hidden">
          <div className="grid grid-cols-[1fr_70px_110px_120px_70px] gap-3 px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            <div>Feature</div>
            <div>Status</div>
            <div className="text-right">MTD spend</div>
            <div className="text-right">Monthly cap</div>
            <div className="text-right">Edit cap</div>
          </div>
          {features.map((f) => {
            const pctv = f.mtd !== null && f.effectiveCap ? f.mtd / f.effectiveCap : 0;
            const tone = pctv > 0.9 ? "text-red-700" : pctv > 0.7 ? "text-amber-700" : "text-gray-700";
            return (
              <div
                key={f.id}
                className="grid grid-cols-[1fr_70px_110px_120px_70px] gap-3 px-3 py-2 border-b border-gray-100 last:border-b-0 items-center"
              >
                <div className="text-[12px] text-gray-900">{f.name}</div>
                <div>
                  <span
                    className={
                      "text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded border " +
                      (f.status === "live"
                        ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                        : "text-gray-500 bg-gray-50 border-gray-200")
                    }
                  >
                    {f.status}
                  </span>
                </div>
                <div
                  className={"text-[12px] tabular-nums text-right font-medium " + (f.mtd === null ? "text-gray-400" : tone)}
                  title={
                    f.mtd === null
                      ? "Not individually metered yet — no fake number shown."
                      : "Real spend from the ai_usage ledger this month."
                  }
                >
                  {f.mtd === null ? "not metered" : usageAvailable ? fmtEur(f.mtd) : "—"}
                </div>
                <div className="text-[12px] tabular-nums text-right text-gray-700 flex items-center justify-end gap-1.5">
                  <span>{f.effectiveCap === null ? "no cap" : fmtEur(f.effectiveCap)}</span>
                  {f.hasOverride && (
                    <span
                      className="text-[9px] font-semibold uppercase tracking-wider px-1 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200"
                      title="This cap has been edited from the spec default."
                    >
                      Edited
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <button
                    onClick={() => onEditFeature(f.id)}
                    className="text-[11px] font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-50 px-2 py-1 rounded transition-colors border border-gray-200"
                  >
                    Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="text-[10px] text-gray-400 mt-2 leading-relaxed">
          Feature caps are alert/display thresholds (EUR) — nothing in the app blocks spending at
          them; they alert at 80% / 100%. Stored on the server now (cross-device), admin-editable.
        </div>
      </div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "gray" | "emerald" | "blue";
}) {
  const toneCls = {
    gray: "border-gray-200 bg-gray-50",
    emerald: "border-emerald-200 bg-emerald-50",
    blue: "border-blue-200 bg-blue-50",
  }[tone];
  return (
    <div className={"border rounded-lg px-3 py-2 " + toneCls}>
      <div className="text-[9px] uppercase tracking-wide text-gray-500 mb-0.5">
        {label}
      </div>
      <div className="text-[15px] font-semibold text-gray-900 tabular-nums">{value}</div>
    </div>
  );
}

function EditCapDrawer({
  featureName,
  featureId,
  seedCap,
  effectiveCap,
  hasOverride,
  onClose,
}: {
  featureName: string;
  featureId: string;
  seedCap: number | null;
  effectiveCap: number | null;
  hasOverride: boolean;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"amount" | "no-cap">(
    effectiveCap === null ? "no-cap" : "amount",
  );
  const [amount, setAmount] = useState<number | null>(
    effectiveCap === null ? null : effectiveCap,
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fmt = useFormat();
  const symAfter = resolveCustom(fmt.locale).currencyPosition === "after";

  const handleSave = async () => {
    let nextCap: AIBudgetCapOverride;
    if (mode === "no-cap") {
      nextCap = null;
    } else {
      if (amount == null || amount < 0) return;
      nextCap = Math.round(amount * 100) / 100;
    }
    setSaving(true);
    setErr(null);
    const r = await setCapOverride(featureId, nextCap);
    setSaving(false);
    if (!r.ok) {
      setErr(r.error ?? "Not saved.");
      return;
    }
    onClose();
  };

  const handleResetToDefault = async () => {
    setSaving(true);
    setErr(null);
    const r = await clearCapOverride(featureId);
    setSaving(false);
    if (!r.ok) {
      setErr(r.error ?? "Not saved.");
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg shadow-xl w-[420px] max-w-[100vw] max-h-[88vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">Edit monthly cap</div>
          <div className="text-[11px] text-gray-500 mt-0.5">{featureName}</div>
        </div>

        <div className="p-5 space-y-3">
          <div className="text-[11px] text-gray-500 leading-relaxed">
            Spec default: <span className="font-mono text-gray-700">
              {seedCap === null ? "no cap" : fmtEur(seedCap)}
            </span>
            {hasOverride && (
              <>
                {" · current override: "}
                <span className="font-mono text-amber-700">
                  {effectiveCap === null ? "no cap" : fmtEur(effectiveCap)}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 text-[12px]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={mode === "amount"}
                onChange={() => setMode("amount")}
              />
              <span>Set amount</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={mode === "no-cap"}
                onChange={() => setMode("no-cap")}
              />
              <span>No cap</span>
            </label>
          </div>

          {mode === "amount" && (
            <div className="flex items-center gap-2">
              {!symAfter && <span className="text-[12px] text-gray-500">€</span>}
              <NumberField
                kind="money"
                value={amount}
                onChange={(n) => setAmount(n)}
                placeholder="100"
                autoFocus
                className="flex-1 px-2 py-1.5 text-[12px] border border-gray-300 rounded bg-white text-gray-900 tabular-nums focus:outline-none focus:border-gray-400"
              />
              {symAfter && <span className="text-[12px] text-gray-500">€</span>}
              <span className="text-[10px] text-gray-400">/ month</span>
            </div>
          )}

          {mode === "no-cap" && (
            <div className="text-[11px] text-gray-500 leading-relaxed bg-gray-50 border border-gray-200 rounded px-2 py-1.5">
              The feature will run without a cap. Alerts at 80% / 100% won&apos;t fire. (Caps are
              alert/display thresholds — they never block spending either way.)
            </div>
          )}

          {err && <div className="text-[11px] text-red-600">{err}</div>}
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between">
          {hasOverride ? (
            <button
              type="button"
              onClick={() => void handleResetToDefault()}
              disabled={saving}
              className="px-2.5 py-1.5 text-[11px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 leading-none disabled:opacity-40"
            >
              Reset to default
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 text-[11px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 leading-none"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || (mode === "amount" && (amount == null || amount < 0))}
              className="px-3 py-1.5 text-[11px] rounded-md bg-gray-900 text-white font-medium leading-none disabled:bg-gray-200 disabled:text-gray-400"
            >
              {saving ? "Saving…" : "Save cap"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

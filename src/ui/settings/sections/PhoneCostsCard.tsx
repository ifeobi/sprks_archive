"use client";

/* Settings → Phone & Voice → "What the phones cost" + the auto-refill switch.
 *
 *   Brief: src/docs/briefs/phone-costs-visibility-and-voice-cost-model.md
 *   Facts: src/docs/HANDOFF-didww-cost-audit-2026-07-25.md
 *
 * Three honest jobs:
 *
 *   1. WHAT IT COSTS — this month and last, split call usage vs number rent, in
 *      USD (DIDWW bills USD). Read from the immutable ledger, summed in Postgres.
 *
 *   2. IS THE NUMBER COMPLETE — the monthly self-reconciliation compares our
 *      ledger against a fresh re-pull from the provider. Anything other than a
 *      match shows AMBER: "phone costs incomplete". A cost screen that quietly
 *      under-reports is worse than one that admits a gap — the poller was dead
 *      for a month (2026-06-25 → 2026-07-25) and nothing said so.
 *
 *   3. AUTO-REFILL — DIDWW's auto top-up is the toll-fraud ceiling for outbound
 *      calling: with it ON, an emptied balance just refills itself. There is NO
 *      API for the setting (probed 2026-07-25 — every billing/payment endpoint
 *      404s), so this shows a DETECTED state derived from balance jumps, links
 *      the human to the portal to flip it, and records their note. It never
 *      claims to have read or changed anything at DIDWW.
 */

import { useCallback, useEffect, useState } from "react";

import { useCurrentOperatorIdOrDefault } from "@/lib/auth/useCurrentOperatorId";
import { useFormat } from "@/lib/format";
import { useToast } from "@/ui/Toast";
import {
  fetchAutoRefillFeed,
  fetchMonthTotals,
  fetchOpenIncidents,
  fetchReconciliations,
  recordAutoRefillAttestation,
  type AutoRefillFeed,
  type PhoneIncidentFeed,
  type PhoneMonthTotals,
  type PhoneReconciliationFeed,
} from "@/lib/supabase/phoneCostRepo";
import {
  AUTO_REFILL_FLIP_STEPS,
  AUTO_REFILL_FLIP_STEPS_VIEWER,
  AUTO_REFILL_OFF_NOTED_TOAST,
  DIDWW_BILLING_URL,
  canAttestAutoRefill,
  computeAutoRefillGate,
  deriveAutoRefillState,
  type AutoRefillStatus,
} from "@/logic/phone/autoRefillState";
import { formatUsdChip } from "@/ui/desk/conversation/PhoneCallCostContext";

/** First day of a Brussels month, n months back from today. */
function brusselsMonthStart(monthsBack = 0): string {
  const now = new Date();
  const [y, m] = now
    .toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" })
    .slice(0, 7)
    .split("-")
    .map(Number) as [number, number];
  const total = y * 12 + (m - 1) - monthsBack;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

function monthLabel(monthStart: string): string {
  const [y, m] = monthStart.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** A decimal string that is exactly zero, whatever its scale ("0", "0.000000"). */
function isZeroAmount(amount: string): boolean {
  return /^-?0*(?:\.0*)?$/.test(amount.trim());
}

/** Plain-English name for each incident kind — never a raw machine code. */
const INCIDENT_COPY: Record<string, string> = {
  charge_write_failed: "A call's cost couldn't be saved.",
  charge_conflict: "The provider reported two different amounts for one call.",
  amount_unparseable: "A call arrived without a readable cost.",
  charge_unlinked: "A cost was recorded but couldn't be attached to its call.",
  export_failed: "The provider's call export couldn't be read.",
  orders_failed: "The monthly number-rent list couldn't be read.",
  balance_failed: "The account balance couldn't be read.",
};

export function PhoneCostsCard() {
  const operatorId = useCurrentOperatorIdOrDefault();
  const toast = useToast();
  const fmt = useFormat();
  /* WHO MAY ATTEST — the set the DB write gate `phone_autorefill_attest_allowed`
     actually accepts. Standing the outbound toll-fraud gate down is account-wide
     and irreversible (the log is append-only), so it is the owner's act.
     This used to read `isAdminOperator(operatorId)`, which is roster-derived and
     resolves to SIX operators while the database allows TWO — so four admins saw
     a live button whose every press ended in a raw row-level-security error. The
     database is the real guard; the screen must not promise more than it grants. */
  const canAttest = canAttestAutoRefill(operatorId);
  /* null = we have no number, and it reads as "—". NEVER as zero. */
  const usd = useCallback(
    (amount: string | null): string => (amount === null ? "—" : (formatUsdChip(amount, fmt.locale) ?? "—")),
    [fmt.locale],
  );

  const thisMonth = brusselsMonthStart(0);
  const lastMonth = brusselsMonthStart(1);

  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState<PhoneMonthTotals | null>(null);
  const [previous, setPrevious] = useState<PhoneMonthTotals | null>(null);
  const [recons, setRecons] = useState<PhoneReconciliationFeed | null>(null);
  const [incidents, setIncidents] = useState<PhoneIncidentFeed | null>(null);
  const [feed, setFeed] = useState<AutoRefillFeed | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [a, b, r, i, f] = await Promise.all([
      fetchMonthTotals(thisMonth),
      fetchMonthTotals(lastMonth),
      fetchReconciliations(3),
      fetchOpenIncidents(20),
      fetchAutoRefillFeed(),
    ]);
    setCurrent(a);
    setPrevious(b);
    setRecons(r);
    setIncidents(i);
    setFeed(f);
    setLoading(false);
  }, [thisMonth, lastMonth]);

  useEffect(() => {
    void load();
  }, [load]);

  const status: AutoRefillStatus = deriveAutoRefillState(feed?.events ?? [], feed?.rentRenewals ?? []);
  const gate = computeAutoRefillGate(status.state);

  const lastRecon = recons?.rows[0] ?? null;
  const openIncidents = incidents?.rows ?? [];
  /* COULD WE EVEN CHECK? Both completeness reads used to collapse a failure into
     an empty list, which is indistinguishable from "nothing is wrong" — so a
     failed read rendered as a clean bill of health. */
  const completenessUnreadable =
    !loading && ((recons !== null && !recons.available) || (incidents !== null && !incidents.available));
  /* NEVER CHECKED AT ALL is its own amber, and it is the one that actually
     happened: the poller was dead 2026-06-25 → 2026-07-25, so there were no
     charges AND no reconciliation rows, and the old condition — which needed a
     reconciliation to EXIST and disagree — stayed silent while the card showed a
     confident zero. An unchecked total is unproven, not clean. */
  const neverChecked = !loading && recons !== null && recons.available && recons.rows.length === 0;
  /* AMBER when anything is unproven: we couldn't check, nothing has ever been
     checked, the last reconciliation didn't match (or couldn't run), or a repair
     is still outstanding. Never silently confident. */
  const incomplete =
    !loading &&
    (completenessUnreadable ||
      neverChecked ||
      (lastRecon !== null && lastRecon.status !== "complete") ||
      openIncidents.length > 0);

  const attest = async (turnedOff: boolean) => {
    // Same authority the DB now demands (20260725230000) — the affordance is
    // hidden for everyone else, and this guard keeps a stray call honest.
    if (!operatorId || !canAttest) return;
    setSaving(true);
    const res = await recordAutoRefillAttestation(operatorId, turnedOff);
    setSaving(false);
    if (!res.ok) {
      toast.show(`Couldn't save that — ${res.error ?? "try again"}`, "error");
      return;
    }
    toast.show(
      turnedOff
        ? AUTO_REFILL_OFF_NOTED_TOAST
        : "Noted — auto top-up is on. Outbound calling stays blocked while it is.",
      "success",
    );
    void load();
  };

  /* THE AMOUNTS ARE NOT OURS TO SHOW when the ledger totals came back
     unreadable. The signal is the totals RPC alone: migration 20260725210000
     made it return ZERO ROWS (never a zero row) for an operator without cost
     access, and `available:false` is how that arrives here. The auto-refill feed
     can NOT co-sign this — its read policy hands that same operator 0 rows with
     no error, so it always reports available:true and the old two-signal
     condition could never fire. */
  const amountsUnreadable =
    !loading &&
    current !== null &&
    !current.available &&
    (previous === null || !previous.available);

  /* One row per month, with the honesty resolved BEFORE the render: a month we
     couldn't read carries no total and no breakdown, so there is nothing for the
     JSX to accidentally print as a number. */
  const monthRows = [
    { label: monthLabel(thisMonth), t: current, note: "so far" },
    { label: monthLabel(lastMonth), t: previous, note: "" },
  ].map(({ label, t: raw, note }) => {
    /* The empty fallback carries zeros so the shape holds — rendering those is
       exactly the fabricated $0.00 this feature exists to prevent. */
    const t = raw !== null && raw.available ? raw : null;
    /* Adjustments (negative refund/correction rows) are counted in the headline
       total, so leaving them out of this line made $30 read as "$25 rent · $25
       calls" — parts that don't add up to the whole. Shown when there are any. */
    const adjustments = t !== null && !isZeroAmount(t.otherTotalUsd) ? t.otherTotalUsd : null;
    return {
      label,
      note,
      total: t?.totalUsd ?? null,
      breakdown:
        t === null
          ? null
          : `${usd(t.rentTotalUsd)} number rent · ${usd(t.callTotalUsd)} calls (${t.callCount})${
              adjustments ? ` · ${usd(adjustments)} corrections` : ""
            }`,
    };
  });

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">What the phones cost</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Every call&rsquo;s own charge and the monthly number rent, kept here for good — your provider
        deletes call detail after about three months. Shown in US dollars, because that&rsquo;s the
        currency DIDWW bills in.
      </div>

      {amountsUnreadable ? (
        <div className="bg-white border border-gray-200 rounded-lg px-3 py-3 text-[11px] text-gray-500">
          You don&rsquo;t have cost access, or the amounts couldn&rsquo;t be read just now — either way
          they stay hidden here rather than showing as a zero.
        </div>
      ) : (
        <>
          {/* ── The numbers ── */}
          <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            {monthRows.map((row, i) => (
              <div
                key={row.label}
                className={`px-3 py-2.5 ${i === 0 ? "border-b border-gray-100" : ""}`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <div className="text-[11.5px] text-gray-800">
                    {row.label}
                    {row.note && <span className="ml-1.5 text-[10px] text-gray-400">· {row.note}</span>}
                  </div>
                  <div className="text-[12.5px] font-medium text-gray-900 tabular-nums">
                    {loading ? "…" : usd(row.total)}
                  </div>
                </div>
                <div className="text-[10.5px] text-gray-500 mt-0.5 tabular-nums">
                  {loading
                    ? " "
                    : (row.breakdown ?? (
                        <span className="text-gray-400">
                          Couldn&rsquo;t be read — that is not a zero.
                        </span>
                      ))}
                </div>
              </div>
            ))}
          </div>

          {/* ── Completeness — the anti-silent-gap line ── */}
          {incomplete ? (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
              <div className="text-[11.5px] font-medium text-amber-800">
                {completenessUnreadable
                  ? "Can't tell if phone costs are complete"
                  : neverChecked && openIncidents.length === 0
                    ? "Phone costs not checked yet"
                    : "Phone costs incomplete"}
              </div>
              <div className="text-[10.5px] text-amber-700 mt-0.5 leading-relaxed">
                {completenessUnreadable
                  ? "The record of whether these totals were ever checked against the provider couldn't be read just now, so nothing here proves they are complete."
                  : neverChecked && openIncidents.length === 0
                    ? "Nothing has been checked against the provider's own records yet, so treat the totals above as a floor rather than a proven figure — a month with no collection behind it looks the same as a month that genuinely cost nothing."
                    : lastRecon && lastRecon.status === "incomplete"
                      ? `Our records for ${monthLabel(lastRecon.periodMonth)} hold ${
                          lastRecon.ledgerCallCount ?? "?"
                        } calls but the provider still lists ${
                          lastRecon.providerCallCount ?? "?"
                        }. The totals above are therefore a floor, not the full picture.`
                      : lastRecon && lastRecon.status === "unavailable"
                        ? `We couldn't re-read ${monthLabel(
                            lastRecon.periodMonth,
                          )} from the provider to check it, so treat that month as unconfirmed.`
                        : "Some charges couldn't be recorded, so the totals above may be low."}
              </div>
              {openIncidents.length > 0 && (
                <ul className="mt-1.5 space-y-0.5">
                  {[...new Set(openIncidents.map((x) => x.kind))].slice(0, 4).map((kind) => (
                    <li key={kind} className="text-[10px] text-amber-700">
                      · {INCIDENT_COPY[kind] ?? "Something couldn't be recorded."}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            lastRecon && (
              <div className="text-[10px] text-gray-400 leading-relaxed">
                {monthLabel(lastRecon.periodMonth)} checked against the provider&rsquo;s own records —
                every call accounted for.
              </div>
            )
          )}

          {/* ── Auto-refill switch ── */}
          <div className="text-[11px] font-medium text-gray-700 pt-1">Auto top-up at DIDWW</div>
          <div className="bg-white border border-gray-200 rounded-lg px-3 py-3 space-y-2">
            <div className="flex items-start gap-2.5">
              <span
                className="mt-1 w-2 h-2 rounded-full shrink-0"
                style={{
                  background:
                    status.state === "on"
                      ? "#f59e0b"
                      : status.state === "unknown"
                        ? "#9ca3af"
                        : "#10b981",
                }}
              />
              <div className="min-w-0">
                <div className="text-[11.5px] text-gray-800">
                  {status.state === "on"
                    ? "On"
                    : status.state === "off_confirmed"
                      ? "Off"
                      : status.state === "off_declared"
                        ? "Off — unconfirmed"
                        : "Unknown"}
                  {/* Never dressed up as a live reading of the provider. */}
                  <span className="ml-1.5 text-[10px] text-gray-400">· detected, not read from DIDWW</span>
                </div>
                <div className="text-[10.5px] text-gray-500 mt-0.5 leading-relaxed">{status.summary}</div>
                {feed?.balanceUsd && (
                  <div className="text-[10.5px] text-gray-400 mt-0.5 tabular-nums">
                    Balance now {usd(feed.balanceUsd)}.
                  </div>
                )}
                {/* Part of the evidence didn't load, so the reading above is
                    partial — say so rather than let it pass as the full picture. */}
                {!loading && feed !== null && !feed.available && (
                  <div className="text-[10.5px] text-gray-400 mt-0.5 leading-relaxed">
                    Some of the history behind this couldn&rsquo;t be read just now, so take it as
                    incomplete.
                  </div>
                )}
              </div>
            </div>

            {/* What it means for outbound — the reason this switch exists. */}
            <div
              className={`rounded-md px-2.5 py-2 text-[10.5px] leading-relaxed ${
                gate.blocked ? "bg-amber-50 text-amber-800" : "bg-gray-50 text-gray-600"
              }`}
            >
              {gate.blocked ? (
                <>
                  <span className="font-medium">Outbound calling is held.</span> {gate.reason}
                </>
              ) : (
                <>
                  A small prepaid balance is the spending ceiling on outbound calls, and it&rsquo;s in
                  place. If a top-up is detected again, outbound is held automatically.
                </>
              )}
            </div>

            {/* The flip itself — theirs to do, with the exact two steps. */}
            <div className="text-[10.5px] text-gray-600 leading-relaxed">
              <div className="font-medium text-gray-700">To change it:</div>
              <ol className="mt-0.5 space-y-0.5 list-decimal list-inside">
                {(canAttest ? AUTO_REFILL_FLIP_STEPS : AUTO_REFILL_FLIP_STEPS_VIEWER).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={DIDWW_BILLING_URL}
                target="_blank"
                rel="noreferrer"
                className="px-2 py-1 text-[11px] border border-gray-300 rounded hover:bg-gray-50 text-gray-700"
              >
                Open DIDWW Billing
              </a>
              {canAttest && (
                <>
                  <button
                    type="button"
                    disabled={saving || !operatorId}
                    onClick={() => void attest(true)}
                    className="px-2 py-1 text-[11px] border border-gray-300 rounded hover:bg-gray-50 text-gray-700 disabled:opacity-40"
                  >
                    I turned it off
                  </button>
                  <button
                    type="button"
                    disabled={saving || !operatorId}
                    onClick={() => void attest(false)}
                    className="px-2 py-1 text-[11px] border border-gray-300 rounded hover:bg-gray-50 text-gray-700 disabled:opacity-40"
                  >
                    I turned it on
                  </button>
                </>
              )}
            </div>
            <div className="text-[10px] text-gray-400 leading-relaxed">
              {canAttest
                ? "These buttons only record what you did in the DIDWW portal — DIDWW has no way for SPRKS to read or change this setting. Got it wrong? Press the other one; both are kept as a trail rather than overwritten."
                : "Only an account owner can record this change here — it lifts the spending ceiling on outbound calling for everyone and can't be taken back. Flip it at DIDWW, then ask an owner to note it."}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

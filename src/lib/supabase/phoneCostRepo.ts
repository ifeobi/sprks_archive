"use client";

/* Client-side READER for the phone-cost ledger.
 *
 *   Brief:  src/docs/briefs/phone-costs-visibility-and-voice-cost-model.md
 *   Schema: supabase/migrations/20260725200000_phone_cost_ledger.sql
 *
 * Read-only by design: every charge, balance snapshot and reconciliation row is
 * written by the worker under the service role. The one client WRITE in this file
 * is the operator's own auto-refill attestation ("I turned it off at DIDWW") —
 * the DB policy allows exactly that shape and nothing else.
 *
 * `available: false` everywhere means "we could not read it" and the UI must say
 * so — a phone-cost surface must never render a confident 0 that is actually a
 * permission or connectivity gap (CONTRACT FORB-3). RLS hides these tables from
 * operators whose cost_mode isn't 'full', which is a legitimate zero-rows case
 * and reads as "no cost access", not as "free".
 */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import type { AutoRefillEvent } from "@/logic/phone/autoRefillState";

export type PhoneChargeKind = "call_in" | "call_out" | "number_rent" | "adjustment";

export type PhoneCharge = {
  id: string;
  providerRef: string;
  kind: PhoneChargeKind;
  /** The provider's amount as a STRING — formatted for display, never re-summed
   *  in JS (totals come from the SQL rollup below). */
  amountUsd: string;
  incurredAt: string;
  messageId: string | null;
  entity: "br" | "oj" | "gd" | null;
  lineE164: string | null;
  detail: Record<string, unknown>;
};

export type PhoneMonthTotals = {
  periodMonth: string;
  callCount: number;
  callTotalUsd: string;
  rentTotalUsd: string;
  otherTotalUsd: string;
  totalUsd: string;
  available: boolean;
};

export type PhoneReconciliation = {
  periodMonth: string;
  status: "complete" | "incomplete" | "unavailable";
  ledgerCallCount: number | null;
  providerCallCount: number | null;
  ledgerCallTotalUsd: string | null;
  providerCallTotalUsd: string | null;
  checkedAt: string;
};

export type PhoneCostIncident = {
  id: string;
  kind: string;
  occurredAt: string;
  providerRef: string | null;
  detail: Record<string, unknown>;
};

const asStr = (v: unknown, fallback = "0"): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : fallback;

/** A plain provider decimal — the exact shape the ledger writer normalises to. */
const DECIMAL_RE = /^(-?)(\d+)(?:\.(\d+))?$/;

/**
 * Add provider amount STRINGS exactly, on integers, never through a float
 * (CONTRACT INV-3). Returns null if any input isn't a plain decimal, so a caller
 * shows nothing rather than a number it can't stand behind.
 *
 * Why adding is the right combination — read from the schema, not assumed: the
 * ledger is append-only and "refunds/adjustments are NEGATIVE rows, never edits"
 * (20260725200000_phone_cost_ledger.sql), with a trigger that rejects every
 * UPDATE except back-filling a null message link. So two rows against one call
 * are two PARTS OF ONE AMOUNT, never a newer value replacing an older one.
 *
 * A single value comes back byte-identical (trimmed) — the ledger's own string,
 * untouched. Several keep the widest scale they were given, so the total reads
 * in the same shape as the numeric(14,6) column it came from.
 */
export function sumUsdAmounts(amounts: readonly string[]): string | null {
  if (amounts.length === 0) return null;
  const parts: Array<{ negative: boolean; whole: string; frac: string }> = [];
  let scale = 0;
  for (const raw of amounts) {
    const m = DECIMAL_RE.exec(String(raw ?? "").trim());
    if (!m) return null;
    const frac = m[3] ?? "";
    scale = Math.max(scale, frac.length);
    parts.push({ negative: m[1] === "-", whole: m[2]!, frac });
  }
  const render = (negative: boolean, whole: string, frac: string): string =>
    `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
  if (parts.length === 1) {
    const only = parts[0]!;
    return render(only.negative, only.whole, only.frac);
  }
  /* `BigInt(0)` rather than the `0n` literal: this project compiles at ES2017
     target, where the literal form is a type error (the runtime and the type
     both exist — only the syntax is gated). */
  const ZERO = BigInt(0);
  let total = ZERO;
  for (const p of parts) {
    const scaled = BigInt(p.whole + p.frac.padEnd(scale, "0"));
    total = p.negative ? total - scaled : total + scaled;
  }
  const negative = total < ZERO;
  const digits = (negative ? ZERO - total : total).toString().padStart(scale + 1, "0");
  const cut = digits.length - scale;
  return render(negative, digits.slice(0, cut), digits.slice(cut));
}

/**
 * Per-call charges for a set of message ids — the thread cost chip's only query.
 * Chunked so a long conversation can't build an over-length URL, and returns a
 * Map so the render path is a lookup, not a scan.
 *
 * Charges COMBINE per message (see sumUsdAmounts): a call that was later
 * refunded or corrected carries its original row plus a negative one, and the
 * chip must show what the call actually cost. An earlier cut of this took the
 * last row it saw, so a -$0.004 correction REPLACED the $0.01 charge on screen.
 *
 * Returns an EMPTY map (not null) when unreadable: a missing chip is the right
 * degradation for a display-only annotation, and the Settings amber is where an
 * ingest problem gets stated properly. A message whose rows can't be totalled
 * exactly is left out for the same reason — a part of an amount is worse than
 * no amount.
 */
export async function fetchChargesForMessages(messageIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!supabaseConfigured() || messageIds.length === 0) return out;
  const ids = [...new Set(messageIds.filter(Boolean))];
  const CHUNK = 120;
  const perMessage = new Map<string, string[]>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const { data, error } = await supabase()
      .from("phone_charges")
      .select("message_id, amount_usd")
      .in("message_id", slice);
    if (error || !data) continue;
    for (const row of data as Array<{ message_id: string | null; amount_usd: unknown }>) {
      if (!row.message_id) continue;
      /* Empty-string fallback, NOT "0": a null amount is an unknown, and a zero
         we invented would quietly cancel a real charge in the sum. */
      const list = perMessage.get(row.message_id);
      if (list) list.push(asStr(row.amount_usd, ""));
      else perMessage.set(row.message_id, [asStr(row.amount_usd, "")]);
    }
  }
  for (const [messageId, amounts] of perMessage) {
    const total = sumUsdAmounts(amounts);
    if (total !== null) out.set(messageId, total);
  }
  return out;
}

/** Totals for one Brussels month, summed in Postgres `numeric`. */
export async function fetchMonthTotals(monthStart: string): Promise<PhoneMonthTotals> {
  const empty: PhoneMonthTotals = {
    periodMonth: monthStart,
    callCount: 0,
    callTotalUsd: "0",
    rentTotalUsd: "0",
    otherTotalUsd: "0",
    totalUsd: "0",
    available: false,
  };
  if (!supabaseConfigured()) return empty;
  const { data, error } = await supabase().rpc("phone_cost_month_totals", { p_month_start: monthStart });
  const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
  if (error || !row) return empty;
  return {
    periodMonth: monthStart,
    callCount: typeof row.call_count === "number" ? row.call_count : 0,
    callTotalUsd: asStr(row.call_total_usd),
    rentTotalUsd: asStr(row.rent_total_usd),
    otherTotalUsd: asStr(row.other_total_usd),
    totalUsd: asStr(row.total_usd),
    available: true,
  };
}

/** A completeness read plus whether it actually happened. An empty list from a
 *  FAILED read looks exactly like "nothing is wrong" — which is how a card can
 *  present unproven totals with no warning at all. The caller must be able to
 *  tell "checked, all good" from "we couldn't check". */
export type PhoneReconciliationFeed = {
  rows: PhoneReconciliation[];
  available: boolean;
};

export type PhoneIncidentFeed = {
  rows: PhoneCostIncident[];
  available: boolean;
};

/** The newest reconciliation verdicts, newest month first. */
export async function fetchReconciliations(limit = 3): Promise<PhoneReconciliationFeed> {
  if (!supabaseConfigured()) return { rows: [], available: false };
  const { data, error } = await supabase()
    .from("phone_cost_reconciliations")
    .select(
      "period_month, status, ledger_call_count, provider_call_count, ledger_call_total_usd, provider_call_total_usd, checked_at",
    )
    .order("period_month", { ascending: false })
    .limit(limit);
  if (error || !data) return { rows: [], available: false };
  const rows = (data as Array<Record<string, unknown>>).map((r) => ({
    periodMonth: String(r.period_month ?? ""),
    status: (r.status === "complete" || r.status === "incomplete" ? r.status : "unavailable") as
      | "complete"
      | "incomplete"
      | "unavailable",
    ledgerCallCount: typeof r.ledger_call_count === "number" ? r.ledger_call_count : null,
    providerCallCount: typeof r.provider_call_count === "number" ? r.provider_call_count : null,
    ledgerCallTotalUsd: r.ledger_call_total_usd == null ? null : asStr(r.ledger_call_total_usd),
    providerCallTotalUsd: r.provider_call_total_usd == null ? null : asStr(r.provider_call_total_usd),
    checkedAt: String(r.checked_at ?? ""),
  }));
  return { rows, available: true };
}

/** Open (unrepaired) reasons phone costs may be incomplete. */
export async function fetchOpenIncidents(limit = 20): Promise<PhoneIncidentFeed> {
  if (!supabaseConfigured()) return { rows: [], available: false };
  const { data, error } = await supabase()
    .from("phone_cost_incidents")
    .select("id, kind, occurred_at, provider_ref, detail")
    .is("resolved_at", null)
    .order("occurred_at", { ascending: false })
    .limit(limit);
  if (error || !data) return { rows: [], available: false };
  const rows = (data as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id ?? ""),
    kind: String(r.kind ?? ""),
    occurredAt: String(r.occurred_at ?? ""),
    providerRef: r.provider_ref == null ? null : String(r.provider_ref),
    detail: (r.detail as Record<string, unknown>) ?? {},
  }));
  return { rows, available: true };
}

export type AutoRefillFeed = {
  events: AutoRefillEvent[];
  /** ISO instants of number-rent charges — the corroboration signal for an
   *  operator's "I turned it off" (a renewal that passed with no top-up). */
  rentRenewals: string[];
  /** The newest balance reading, for the honest "balance now" line. */
  balanceUsd: string | null;
  balanceAt: string | null;
  /** False = at least one of the three reads failed, so what's here is partial
   *  (never rendered as "off", and the surface says the evidence is incomplete). */
  available: boolean;
};

/** Everything the auto-refill surface needs, in one round trip set. */
export async function fetchAutoRefillFeed(): Promise<AutoRefillFeed> {
  const empty: AutoRefillFeed = {
    events: [],
    rentRenewals: [],
    balanceUsd: null,
    balanceAt: null,
    available: false,
  };
  if (!supabaseConfigured()) return empty;

  /* Ask the gate DIRECTLY instead of inferring access from the reads (Codex
     review round three, 2026-07-25). RLS does not raise for a caller it hides
     rows from — it returns an empty set with NO error — so "no error, no rows"
     was being read as "the feature is on and nothing has happened yet". An
     operator without cost access therefore saw a live surface with an enabled
     attestation button that could only ever fail when pressed, instead of the
     honest no-access card. `available` is a claim about whether we could READ,
     and only the gate can answer that (CONTRACT FORB-3). */
  const gate = await supabase().rpc("phone_costs_visible");
  if (gate.error || gate.data !== true) return empty;

  const [evRes, rentRes, balRes] = await Promise.all([
    supabase()
      .from("phone_autorefill_events")
      .select("kind, occurred_at, amount_usd, note, actor")
      .order("occurred_at", { ascending: false })
      .limit(50),
    supabase()
      .from("phone_charges")
      .select("incurred_at")
      .eq("kind", "number_rent")
      .order("incurred_at", { ascending: false })
      .limit(12),
    supabase()
      .from("phone_balance_snapshots")
      .select("total_balance_usd, observed_at")
      .order("observed_at", { ascending: false })
      .limit(1),
  ]);

  if (evRes.error) return empty;
  const events: AutoRefillEvent[] = (evRes.data as Array<Record<string, unknown>> | null ?? []).map((r) => ({
    kind: r.kind as AutoRefillEvent["kind"],
    occurredAt: String(r.occurred_at ?? ""),
    amountUsd: r.amount_usd == null ? null : asStr(r.amount_usd),
    note: r.note == null ? null : String(r.note),
    actor: r.actor == null ? null : String(r.actor),
  }));
  const bal = (balRes.data as Array<Record<string, unknown>> | null ?? [])[0];
  /* EVERY read counts toward `available`. A failed renewals query is not "no
     renewals" — it silently demotes a CORROBORATED "off" to a merely declared
     one, and the card then blames a renewal that simply wasn't read. A failed
     balance query is not "no balance". Only one of the three used to be checked.
     What we DID read is still returned: dropping a detected refill would fail
     OPEN, deleting the very signal that blocks outbound. */
  return {
    events,
    rentRenewals: (rentRes.data as Array<Record<string, unknown>> | null ?? []).map((r) =>
      String(r.incurred_at ?? ""),
    ),
    balanceUsd: bal ? asStr(bal.total_balance_usd, "") || null : null,
    balanceAt: bal ? String(bal.observed_at ?? "") || null : null,
    available: !rentRes.error && !balRes.error,
  };
}

/**
 * Record the operator's own attestation that they flipped the DIDWW setting.
 * This is a NOTE about a change made elsewhere — it changes nothing at DIDWW (no
 * API exists), and the UI must never imply otherwise. Append-only: a mistaken
 * entry is corrected by appending the opposite one, which is why there is no
 * update or delete here.
 */
export async function recordAutoRefillAttestation(
  operatorId: string,
  turnedOff: boolean,
  note?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabaseConfigured()) return { ok: false, error: "Not connected." };
  if (!operatorId) return { ok: false, error: "No operator." };
  /* `occurred_at` is DELIBERATELY not sent — the column defaults to now() and the
     RLS policy + a trigger reject anything else. A future-dated attestation would
     out-rank every later refill detection forever (the table is append-only), which
     is exactly how the toll-fraud gate could be defeated permanently. Found by the
     build's own cross-model review; migration 20260725210000 carries the guard. */
  const { error } = await supabase().from("phone_autorefill_events").insert({
    kind: turnedOff ? "operator_marked_off" : "operator_marked_on",
    actor: operatorId,
    note: note?.trim() || (turnedOff ? "Turned auto top-up OFF in the DIDWW portal." : "Turned auto top-up ON in the DIDWW portal."),
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

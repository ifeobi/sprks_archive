/* payrollRepo — Supabase mirror for pay_profiles + pay_runs.
 *
 * Per brief: src/docs/briefs/hr-salaries-and-payments.md
 *
 * Pattern: localStorage (src/data/payroll.ts) is the instant-UX source;
 * this repo is the cross-device mirror. Mutations fire-and-forget here
 * (jewels-wiring pattern); a hydrate on mount + realtime subscribe pull
 * other devices' changes back. Mirrors the rowTo / toRow shape used by
 * contributorSignalsRepo / contactsRepo.
 */

"use client";

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import type { PayProfile, PayRun, PayLine } from "@/data/payroll";

/* ─── pay_profiles ─────────────────────────────────────────────────── */

type ProfileRow = {
  id: string;
  person_id: string;
  name: string;
  pay_type: string;
  monthly_amount: number | null;
  currency: string;
  bearing_entity: string;
  monitor_level: string;
  active: boolean;
  note: string;
};

function rowToProfile(r: ProfileRow): PayProfile {
  return {
    id: r.id,
    personId: r.person_id,
    name: r.name,
    payType: r.pay_type === "freelance" ? "freelance" : "salaried",
    monthlyAmount: r.monthly_amount,
    currency: r.currency === "USD" ? "USD" : "EUR",
    bearingEntity: (["br", "oj", "gd"].includes(r.bearing_entity)
      ? r.bearing_entity
      : "oj") as PayProfile["bearingEntity"],
    monitorLevel: (["none", "hours", "full"].includes(r.monitor_level)
      ? r.monitor_level
      : "none") as PayProfile["monitorLevel"],
    active: r.active,
    note: r.note ?? "",
  };
}

function profileToRow(p: PayProfile): ProfileRow {
  return {
    id: p.id,
    person_id: p.personId,
    name: p.name,
    pay_type: p.payType,
    monthly_amount: p.monthlyAmount,
    currency: p.currency,
    bearing_entity: p.bearingEntity,
    monitor_level: p.monitorLevel,
    active: p.active,
    note: p.note,
  };
}

export async function fetchPayProfiles(): Promise<PayProfile[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("pay_profiles")
    .select("*");
  if (error) throw error;
  return (data ?? []).map((r: ProfileRow) => rowToProfile(r));
}

export async function upsertPayProfileRow(p: PayProfile): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase()
    .from("pay_profiles")
    .upsert(profileToRow(p), { onConflict: "id" });
  if (error) throw error;
}

export async function deletePayProfileRow(id: string): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase().from("pay_profiles").delete().eq("id", id);
  if (error) throw error;
}

/* ─── pay_runs ─────────────────────────────────────────────────────── */

type RunRow = {
  id: string;
  period: string;
  bearing_entity: string;
  kind: string;
  status: string;
  locked: boolean;
  created_by: string;
  lines: PayLine[];
  posted_at: string | null;
  created_at: string;
};

function rowToRun(r: RunRow): PayRun {
  return {
    id: r.id,
    period: r.period,
    bearingEntity: (["br", "oj", "gd"].includes(r.bearing_entity)
      ? r.bearing_entity
      : "oj") as PayRun["bearingEntity"],
    kind: r.kind === "freelance" ? "freelance" : "salaried",
    lines: Array.isArray(r.lines) ? r.lines : [],
    status: r.status === "posted" ? "posted" : "draft",
    locked: !!r.locked,
    createdBy: r.created_by ?? "",
    createdAt: r.created_at,
    postedAt: r.posted_at,
  };
}

function runToRow(run: PayRun): Omit<RunRow, "created_at"> & { created_at?: string } {
  return {
    id: run.id,
    period: run.period,
    bearing_entity: run.bearingEntity,
    kind: run.kind,
    status: run.status,
    locked: run.locked,
    created_by: run.createdBy,
    lines: run.lines,
    posted_at: run.postedAt,
    created_at: run.createdAt,
  };
}

export async function fetchPayRuns(): Promise<PayRun[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("pay_runs")
    .select("*")
    .order("period", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r: RunRow) => rowToRun(r));
}

export async function upsertPayRunRow(run: PayRun): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase()
    .from("pay_runs")
    .upsert(runToRow(run), { onConflict: "id" });
  if (error) throw error;
}

export async function deletePayRunRow(id: string): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase().from("pay_runs").delete().eq("id", id);
  if (error) throw error;
}

/* ─── Realtime ─────────────────────────────────────────────────────── */

/* Multi-table on ONE channel (pay_profiles + pay_runs + pay_contracts +
   billing_periods) — so it routes through resilientSubscribe's build escape
   hatch, NOT subscribeTable (which is single-table). Reconnects + re-fetches
   the catch-up on self-hosted Realtime drops; unique channel name per call. */
export function subscribeToPayroll(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "payroll",
    build: (ch) =>
      ch
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "pay_profiles" },
          () => onChange(),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "pay_runs" },
          () => onChange(),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "pay_contracts" },
          () => onChange(),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "billing_periods" },
          () => onChange(),
        ),
    onReconnect: () => onChange(),
  });
}

/* ─── Contracts ────────────────────────────────────────────────────── */

import type { Contract, BillingPeriod } from "@/data/payroll";

type ContractRow = {
  profile_id: string;
  person_id: string;
  name: string;
  contract_type: string;
  rate_type: string;
  start_date: string;
  end_date: string | null;
  notice_days: number | null;
  payment_terms_days: number;
  bearing_entity: string;
  data: { rates?: Contract["rates"]; monitoringConsent?: Contract["monitoringConsent"] };
};

function rowToContract(r: ContractRow): Contract {
  return {
    profileId: r.profile_id,
    personId: r.person_id,
    name: r.name,
    contractType: r.contract_type === "employment" ? "employment" : "freelance",
    rateType: (["hourly", "monthly", "retainer"].includes(r.rate_type)
      ? r.rate_type
      : "hourly") as Contract["rateType"],
    rates: Array.isArray(r.data?.rates) ? r.data.rates : [],
    startDate: r.start_date,
    endDate: r.end_date,
    noticeDays: r.notice_days,
    paymentTermsDays: r.payment_terms_days,
    bearingEntity: (["br", "oj", "gd"].includes(r.bearing_entity)
      ? r.bearing_entity
      : "oj") as Contract["bearingEntity"],
    monitoringConsent: r.data?.monitoringConsent ?? null,
  };
}

function contractToRow(c: Contract): ContractRow {
  return {
    profile_id: c.profileId,
    person_id: c.personId,
    name: c.name,
    contract_type: c.contractType,
    rate_type: c.rateType,
    start_date: c.startDate,
    end_date: c.endDate,
    notice_days: c.noticeDays,
    payment_terms_days: c.paymentTermsDays,
    bearing_entity: c.bearingEntity,
    data: { rates: c.rates, monitoringConsent: c.monitoringConsent },
  };
}

export async function fetchContracts(): Promise<Contract[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase().from("pay_contracts").select("*");
  if (error) throw error;
  return (data ?? []).map((r: ContractRow) => rowToContract(r));
}

export async function upsertContractRow(c: Contract): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase()
    .from("pay_contracts")
    .upsert(contractToRow(c), { onConflict: "profile_id" });
  if (error) throw error;
}

/* ─── Billing periods ──────────────────────────────────────────────── */

type BillingRow = {
  id: string;
  profile_id: string;
  person_id: string;
  period: string;
  tracked_hours: number | null;
  rate_applied: number | null;
  rate_currency: string;
  computed_amount: number | null;
  invoice_ref: string | null;
  invoice_amount: number | null;
  variance_pct: number | null;
  status: string;
  journal_ref: string | null;
  note: string;
};

function rowToBilling(r: BillingRow): BillingPeriod {
  return {
    id: r.id,
    profileId: r.profile_id,
    personId: r.person_id,
    period: r.period,
    trackedHours: r.tracked_hours,
    rateApplied: r.rate_applied,
    rateCurrency: r.rate_currency === "USD" ? "USD" : "EUR",
    computedAmount: r.computed_amount,
    invoiceRef: r.invoice_ref,
    invoiceAmount: r.invoice_amount,
    variancePct: r.variance_pct,
    status: r.status === "posted" ? "posted" : "open",
    journalRef: r.journal_ref,
    note: r.note ?? "",
  };
}

function billingToRow(b: BillingPeriod): BillingRow {
  return {
    id: b.id,
    profile_id: b.profileId,
    person_id: b.personId,
    period: b.period,
    tracked_hours: b.trackedHours,
    rate_applied: b.rateApplied,
    rate_currency: b.rateCurrency,
    computed_amount: b.computedAmount,
    invoice_ref: b.invoiceRef,
    invoice_amount: b.invoiceAmount,
    variance_pct: b.variancePct,
    status: b.status,
    journal_ref: b.journalRef,
    note: b.note,
  };
}

export async function fetchBilling(): Promise<BillingPeriod[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase().from("billing_periods").select("*");
  if (error) throw error;
  return (data ?? []).map((r: BillingRow) => rowToBilling(r));
}

export async function upsertBillingRow(b: BillingPeriod): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase()
    .from("billing_periods")
    .upsert(billingToRow(b), { onConflict: "id" });
  if (error) throw error;
}

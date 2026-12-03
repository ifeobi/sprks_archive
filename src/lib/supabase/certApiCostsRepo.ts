/* Cert API costs repository — paid-call ledger + pricing + monthly cap.
 *
 * Single browser-side client (no service role). Inserts go through
 * RLS; the trigger forces operator_id = auth.uid(). Pricing is read
 * once per session and cached; the cap is read on demand and on
 * realtime change.
 *
 * Per briefs/cert-extraction-alternatives-and-costs.md.
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";

export type CertApiSource =
  | "gia-paid"
  | "gia-headless"
  | "hrd-paid"
  | "hrd-free"
  | "hrd-headless"
  | "igi-headless"
  | "rapnet-search"
  | "cache";

export type CertApiCall = {
  id: string;
  lab: "GIA" | "IGI" | "HRD" | "GCAL";
  reportNo: string;
  source: CertApiSource;
  costUsd: number;
  operatorId: string | null;
  calledAt: string; // ISO
  resultOk: boolean;
  error: string | null;
};

export type CertApiPricing = Record<CertApiSource, { costUsd: number; note: string }>;

export type CertApiCap = {
  monthlyCapUsd: number;
  updatedAt: string;
};

export type CertApiSpend = {
  monthToDateUsd: number;
  monthToDateCalls: number;
  capUsd: number;
  capPct: number; // 0..1+
  byLab: Record<string, { calls: number; usd: number }>;
};

/* ─── Reads ──────────────────────────────────────────────────────── */

export async function fetchCertApiPricing(): Promise<CertApiPricing> {
  const { data, error } = await supabase()
    .from("cert_api_pricing")
    .select("source, cost_usd, note");
  if (error || !data) {
    // Honest fallback — return zero-cost so the UI can render without
    // crashing if the table is empty. Paid path still blocks via the
    // `gia-paid` row absence (lookup returns undefined).
    return {} as CertApiPricing;
  }
  const out = {} as CertApiPricing;
  for (const row of data) {
    out[row.source as CertApiSource] = {
      costUsd: Number(row.cost_usd),
      note: row.note ?? "",
    };
  }
  return out;
}

export async function fetchCertApiCap(): Promise<CertApiCap> {
  const { data, error } = await supabase()
    .from("cert_api_caps")
    .select("monthly_cap_usd, updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) {
    return { monthlyCapUsd: 50, updatedAt: new Date().toISOString() };
  }
  return {
    monthlyCapUsd: Number(data.monthly_cap_usd),
    updatedAt: String(data.updated_at),
  };
}

export async function updateCertApiCap(newCapUsd: number): Promise<boolean> {
  const { error } = await supabase()
    .from("cert_api_caps")
    .update({ monthly_cap_usd: newCapUsd, updated_at: new Date().toISOString() })
    .eq("id", 1);
  return !error;
}

/** Compute month-to-date spend + per-lab breakdown. */
export async function fetchMonthSpend(): Promise<CertApiSpend> {
  const cap = await fetchCertApiCap();
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCHours(0, 0, 0, 0);

  const { data, error } = await supabase()
    .from("cert_api_calls")
    .select("lab, cost_usd, called_at, source")
    .gte("called_at", since.toISOString())
    .eq("result_ok", true);
  if (error || !data) {
    return {
      monthToDateUsd: 0,
      monthToDateCalls: 0,
      capUsd: cap.monthlyCapUsd,
      capPct: 0,
      byLab: {},
    };
  }
  const byLab: Record<string, { calls: number; usd: number }> = {};
  let total = 0;
  for (const r of data) {
    const lab = String(r.lab);
    const cost = Number(r.cost_usd);
    byLab[lab] ??= { calls: 0, usd: 0 };
    byLab[lab].calls += 1;
    byLab[lab].usd += cost;
    total += cost;
  }
  return {
    monthToDateUsd: Math.round(total * 100) / 100,
    monthToDateCalls: data.length,
    capUsd: cap.monthlyCapUsd,
    capPct: cap.monthlyCapUsd > 0 ? total / cap.monthlyCapUsd : 0,
    byLab,
  };
}

/** Last N paid calls — for the audit list on the API costs tab. */
export async function fetchRecentPaidCalls(limit = 50): Promise<CertApiCall[]> {
  const { data, error } = await supabase()
    .from("cert_api_calls")
    .select("id, lab, report_no, source, cost_usd, operator_id, called_at, result_ok, error")
    .gt("cost_usd", 0)
    .order("called_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return data.map((r: Record<string, unknown>) => ({
    id: String(r.id),
    lab: r.lab as "GIA" | "IGI" | "HRD" | "GCAL",
    reportNo: String(r.report_no),
    source: r.source as CertApiSource,
    costUsd: Number(r.cost_usd),
    operatorId: r.operator_id ? String(r.operator_id) : null,
    calledAt: String(r.called_at),
    resultOk: !!r.result_ok,
    error: r.error ? String(r.error) : null,
  }));
}

export type ExtractionHealth = {
  windowHours: number;
  totalCalls: number;
  okCalls: number;
  failedCalls: number;
  successRate: number; // 0..1
  byLab: Record<string, { total: number; ok: number; failed: number; rate: number }>;
  topErrors: Array<{ reason: string; count: number; lastLab: string; lastAt: string }>;
};

/** Last N hours extraction health — used by the API costs tab and
 *  the global header pulse. Reads every call (free + paid). */
export async function fetchExtractionHealth(windowHours = 24): Promise<ExtractionHealth> {
  const since = new Date(Date.now() - windowHours * 3_600_000).toISOString();
  const { data, error } = await supabase()
    .from("cert_api_calls")
    .select("lab, result_ok, error, called_at")
    .gte("called_at", since);
  if (error || !data) {
    return { windowHours, totalCalls: 0, okCalls: 0, failedCalls: 0, successRate: 1, byLab: {}, topErrors: [] };
  }
  const byLab: Record<string, { total: number; ok: number; failed: number; rate: number }> = {};
  const errorCounts: Map<string, { count: number; lastLab: string; lastAt: string }> = new Map();
  let okCalls = 0;
  let failedCalls = 0;
  for (const r of data as Array<Record<string, unknown>>) {
    const lab = String(r.lab);
    const ok = !!r.result_ok;
    byLab[lab] ??= { total: 0, ok: 0, failed: 0, rate: 1 };
    byLab[lab].total += 1;
    if (ok) {
      byLab[lab].ok += 1;
      okCalls += 1;
    } else {
      byLab[lab].failed += 1;
      failedCalls += 1;
      // Bucket the error by its first 80 chars so similar reasons cluster
      const err = String(r.error ?? "unknown").slice(0, 80);
      const existing = errorCounts.get(err);
      const calledAt = String(r.called_at);
      if (existing) {
        existing.count += 1;
        if (calledAt > existing.lastAt) {
          existing.lastAt = calledAt;
          existing.lastLab = lab;
        }
      } else {
        errorCounts.set(err, { count: 1, lastLab: lab, lastAt: calledAt });
      }
    }
  }
  for (const lab of Object.keys(byLab)) {
    const v = byLab[lab];
    if (v) v.rate = v.total > 0 ? v.ok / v.total : 1;
  }
  const totalCalls = okCalls + failedCalls;
  const successRate = totalCalls > 0 ? okCalls / totalCalls : 1;
  const topErrors = Array.from(errorCounts.entries())
    .map(([reason, v]) => ({ reason, ...v }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  return { windowHours, totalCalls, okCalls, failedCalls, successRate, byLab, topErrors };
}

export type MigrationStatus = {
  certApiCalls: "ok" | "missing" | "unknown";
  certResults: "ok" | "missing" | "unknown";
  certApiPricing: "ok" | "missing" | "unknown";
  certApiCaps: "ok" | "missing" | "unknown";
  certSelfTestLog: "ok" | "missing" | "unknown";
};

/** Probe each cert-related table to detect which migrations haven't
 *  been applied to live Supabase. Used by the costs tab to show a
 *  banner with the SQL to run if a table is missing. */
export async function fetchMigrationStatus(): Promise<MigrationStatus> {
  const tables: Array<{ key: keyof MigrationStatus; name: string }> = [
    { key: "certApiCalls", name: "cert_api_calls" },
    { key: "certResults", name: "cert_results" },
    { key: "certApiPricing", name: "cert_api_pricing" },
    { key: "certApiCaps", name: "cert_api_caps" },
    { key: "certSelfTestLog", name: "cert_self_test_log" },
  ];
  const status: MigrationStatus = {
    certApiCalls: "unknown",
    certResults: "unknown",
    certApiPricing: "unknown",
    certApiCaps: "unknown",
    certSelfTestLog: "unknown",
  };
  await Promise.all(
    tables.map(async ({ key, name }) => {
      try {
        const { error } = await supabase().from(name).select("*", { count: "exact", head: true }).limit(0);
        if (!error) {
          status[key] = "ok";
        } else if (/does not exist|relation .* does not exist/i.test(error.message)) {
          status[key] = "missing";
        } else {
          status[key] = "unknown";
        }
      } catch {
        status[key] = "unknown";
      }
    }),
  );
  return status;
}

/* ─── Writes ─────────────────────────────────────────────────────── */

/** Log one cert API call. operator_id is forced server-side by the
 *  insert trigger; we don't pass it from the client. */
export async function recordCertApiCall(args: {
  lab: "GIA" | "IGI" | "HRD" | "GCAL";
  reportNo: string;
  source: CertApiSource;
  costUsd: number;
  resultOk: boolean;
  error?: string;
}): Promise<boolean> {
  const { error } = await supabase()
    .from("cert_api_calls")
    .insert({
      lab: args.lab,
      report_no: args.reportNo,
      source: args.source,
      cost_usd: args.costUsd,
      result_ok: args.resultOk,
      error: args.error ?? null,
    });
  return !error;
}

/* ─── Realtime ───────────────────────────────────────────────────── */

/** Subscribe to new paid-call inserts. Used by the API costs tab + the
 *  global header cap chip to keep the spend live without polling. Routed
 *  through resilientChannel's build escape hatch (NOT subscribeTable — this
 *  listens on a SPECIFIC event, INSERT, which subscribeTable deliberately
 *  doesn't model). Reconnects + re-fetches on self-hosted Realtime drops, and
 *  resilientSubscribe's unique channel name also fixes a real two-tab
 *  collision: the old fixed name "cert-api-calls" meant a second tab's
 *  `.on(...)` was rejected and its spend chip silently stopped updating. */
export function subscribeToCertApiCalls(onChange: () => void): () => void {
  return resilientSubscribe({
    name: "cert_api_calls",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "cert_api_calls" },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
  });
}

/** Subscribe to cap changes (when admin raises/lowers the monthly cap). Routed
 *  through the build escape hatch (specific UPDATE event) — reconnects +
 *  re-fetches on drops; unique channel name fixes the same two-tab collision
 *  the old fixed "cert-api-caps" name caused. */
export function subscribeToCertApiCap(onChange: () => void): () => void {
  return resilientSubscribe({
    name: "cert_api_caps",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "cert_api_caps" },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
  });
}

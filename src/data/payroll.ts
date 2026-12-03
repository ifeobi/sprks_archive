/* ═══ PAYROLL — pay profiles + pay runs ═══════════════════════════════
 *
 *  Per brief: src/docs/briefs/hr-salaries-and-payments.md
 *             src/docs/briefs/payroll-via-ag-board-api.md
 *
 *  Two unequal halves on ONE surface (Settings → People → Payroll):
 *
 *    - FREELANCE (the point of the build): Ife / Andy / Mihai. Paid
 *      against an invoice, cross-checked against hours from AG Board
 *      (the builder cockpit; AG Board owns the Hubstaff connection).
 *      Ben reviews each in a drawer, approves, it posts to the books.
 *
 *    - SALARIED (deliberately dumb fast-follow): the rest of the team
 *      (Dima + atelier, Asma, Laurent…). A fixed monthly number. One
 *      button posts the same journal entry Ben hand-types today. No
 *      tracker, no hours, no per-person review beyond an optional
 *      bonus/one-off note.
 *
 *  Money NEVER lives here — every approved line posts a balanced journal
 *  entry through the accounting store to the bearing entity's books in
 *  that entity's currency (OJ/GD EUR, BR USD). Hubstaff's own pay
 *  feature is never used. SPRKS is pure money/contract; AG Board owns
 *  builders + Hubstaff (Ben 2026-05-20).
 *
 *  ─── Persistence ─────────────────────────────────────────────────
 *  Seed lives in this file. Per-browser edits land in localStorage
 *  (sprks.payroll.v1) for instant UX; a fire-and-forget Supabase mirror
 *  (payrollRepo) makes it cross-device. Read through getAllPayProfiles()
 *  / getPayRuns() / the hooks — direct seed iteration misses edits.
 *
 *  personId convention: freelancers carry stable `c-*` ids (c-ife /
 *  c-andy / c-mihai) so the pay drawer + AG Board's API can use the
 *  same person identifier. Salaried people map to User ids (u-*) or a
 *  free p-* slug when they have no SPRKS account.
 */

"use client";

import { useEffect, useState } from "react";
import { formatMoney as libFormatMoney, readLocaleFromStorage } from "@/lib/format";
import type { DocCurrency } from "@/data/documents";

export type PayType = "salaried" | "freelance";
/** Enforced asymmetry — screenshots/activity only where there's no
 *  other signal. "none" = no tracker at all (every salaried person).
 *  "hours" = time only, no screenshots (Ife — git is the proof).
 *  "full" = screenshots + activity (Mihai, Andy — no other signal). */
export type MonitorLevel = "none" | "hours" | "full";
export type PayEntity = "br" | "oj" | "gd";

export type PayProfile = {
  id: string;
  /** c-* (Contributor) for freelancers, u-* or p-* for salaried. */
  personId: string;
  name: string;
  payType: PayType;
  /** Salaried: fixed monthly gross. Freelance: null (paid per invoice). */
  monthlyAmount: number | null;
  currency: DocCurrency;
  /** Whose books carry the cost. OJ/GD EUR, BR USD. */
  bearingEntity: PayEntity;
  monitorLevel: MonitorLevel;
  /** Freelance only — Hubstaff member mapping. null = not linked yet. */
  active: boolean;
  note: string;
};

export type PayLineStatus = "draft" | "approved" | "posted" | "held";

export type PayLine = {
  profileId: string;
  personId: string;
  name: string;
  payType: PayType;
  /** Posted gross. Salaried: fixed amount (editable for a bonus/one-off).
   *  Freelance: the invoice amount. */
  amount: number;
  currency: DocCurrency;
  /** Freelance: the freelancer's invoice number. */
  invoiceRef: string | null;
  /** Freelance: hours pulled from AG Board (null = AG Board API not
   *  connected). Hubstaff lives in AG Board now, not in SPRKS. */
  trackedHours: number | null;
  /** Freelance + full-monitor only — activity % from AG Board. */
  activityPct: number | null;
  status: PayLineStatus;
  /** Set when posted — the real journal ref created in the books. */
  journalRef: string | null;
  note: string;
};

export type PayRunStatus = "draft" | "posted";

export type PayRun = {
  id: string;
  /** Period being paid, YYYY-MM. */
  period: string;
  bearingEntity: PayEntity;
  /** "freelance" or "salaried" — a run is one kind, never mixed, so the
   *  freelance review and the salaried one-button post stay distinct. */
  kind: PayType;
  lines: PayLine[];
  status: PayRunStatus;
  locked: boolean;
  createdBy: string;
  createdAt: string;
  postedAt: string | null;
};

/** Generic time record — built now (decision #9) so the deferred atelier
 *  "labour cost per piece" use is possible later. Freelancer hours come
 *  from AG Board (Phase 3 client); no UI consumes it yet. */
export type TimeEntry = {
  id: string;
  personId: string;
  entity: PayEntity;
  forKind: "workorder" | "inquiry" | "general";
  forId: string | null;
  date: string;
  minutes: number;
  source: "ag-board" | "manual";
  activityPct: number | null;
  screenshotKeys: string[];
};

/* ═══ CONTRACTS — the engagement backbone (per hr-contracts-rates-billing) ══
 *
 *  Payroll v1 modelled a pay run, not an engagement. A Contract holds
 *  the terms, an effective-dated RATE HISTORY (a raise = a new row, past
 *  periods compute at the rate in force then — never retro-corrupted),
 *  and — for freelancers — the monitoring-consent record that is the
 *  lawful basis for the asymmetric Hubstaff monitoring (BE CCT 81 / FR
 *  CNIL). SPRKS owns the rate; it is pushed ONE-WAY to Hubstaff.
 */

export type RateType = "hourly" | "monthly" | "retainer";
export type ContractType = "freelance" | "employment";

export type RateRow = {
  amount: number;
  currency: DocCurrency;
  /** ISO date the rate takes effect. Newest in-force; older rows kept. */
  effectiveFrom: string;
};

export type MonitoringConsent = {
  clause: string;
  /** ISO date the contractor accepted it. null = not consented. */
  acceptedAt: string | null;
  /** Private Supabase Storage key of the signed doc, if attached. */
  docKey: string | null;
};

export type Contract = {
  /** Ties to the pay profile id (1:1). */
  profileId: string;
  personId: string;
  name: string;
  contractType: ContractType;
  rateType: RateType;
  /** Effective-dated history; resolve the in-force one with effectiveRate(). */
  rates: RateRow[];
  startDate: string;
  endDate: string | null;
  noticeDays: number | null;
  paymentTermsDays: number;
  bearingEntity: PayEntity;
  /** Freelance + monitored only. null for salaried / unmonitored. */
  monitoringConsent: MonitoringConsent | null;
};

/** A per-person per-period billing line. Hours (Hubstaff or manual) ×
 *  the rate in force = computed; reconciled against the invoice; locked
 *  once posted with the real journal ref. */
export type BillingPeriodStatus = "open" | "posted";
export type BillingPeriod = {
  id: string;                 // `bp-<profileId>-<period>`
  profileId: string;
  personId: string;
  period: string;             // YYYY-MM
  trackedHours: number | null;
  rateApplied: number | null;
  rateCurrency: DocCurrency;
  computedAmount: number | null;
  invoiceRef: string | null;
  invoiceAmount: number | null;
  variancePct: number | null;
  status: BillingPeriodStatus;
  journalRef: string | null;
  note: string;
};

/** The rate in force on a given ISO date (default: today). Walks the
 *  history newest-first and returns the first row whose effectiveFrom is
 *  ≤ the date. Null if no rate yet applies (e.g. before the first row). */
export function effectiveRate(
  c: Pick<Contract, "rates">,
  onDate?: string,
): RateRow | null {
  const d = onDate ?? new Date().toISOString().slice(0, 10);
  const sorted = [...c.rates].sort((a, b) =>
    b.effectiveFrom.localeCompare(a.effectiveFrom),
  );
  return sorted.find((r) => r.effectiveFrom <= d) ?? null;
}

/* ─── Seed ────────────────────────────────────────────────────────── */

export const payProfilesSeed: PayProfile[] = [
  {
    id: "pp-dima",
    personId: "u-dima",
    name: "Dima",
    payType: "salaried",
    monthlyAmount: 2400,
    currency: "EUR",
    bearingEntity: "oj",
    monitorLevel: "none",
    active: true,
    note: "Atelier goldsmith.",
  },
  {
    id: "pp-asma",
    personId: "u-asma",
    name: "Asma",
    payType: "salaried",
    monthlyAmount: 3100,
    currency: "EUR",
    bearingEntity: "oj",
    monitorLevel: "none",
    active: true,
    note: "SampleJewelryCo operations.",
  },
  {
    id: "pp-laurent",
    personId: "u-laurent",
    name: "Laurent",
    payType: "salaried",
    monthlyAmount: 2800,
    currency: "EUR",
    bearingEntity: "gd",
    monitorLevel: "none",
    active: true,
    note: "SampleRetailCo retail.",
  },
  {
    id: "pp-ife",
    personId: "c-ife",
    name: "Ife",
    payType: "freelance",
    monthlyAmount: null,
    currency: "EUR",
    bearingEntity: "oj",
    monitorLevel: "hours",
    active: true,
    note: "Backend. Git is the proof — hours only, never screenshots.",
  },
  {
    id: "pp-andy",
    personId: "c-andy",
    name: "Andy",
    payType: "freelance",
    monthlyAmount: null,
    currency: "EUR",
    bearingEntity: "oj",
    monitorLevel: "full",
    active: true,
    note: "Ife's helper. Full monitor — no independent output signal.",
  },
  {
    id: "pp-mihai",
    personId: "c-mihai",
    name: "Mihai",
    payType: "freelance",
    monthlyAmount: null,
    currency: "EUR",
    bearingEntity: "oj",
    monitorLevel: "full",
    active: true,
    note: "Auction integration. Full monitor — barely touches the repo.",
  },
];

/* One historic posted run so the surface reconciles against the real
 * books on first load instead of showing an empty history. This mirrors
 * the live JE26-012 (€4,800 April atelier payroll) — kept as one line
 * for the four atelier names rather than fabricating per-person profiles
 * for people we don't track individually. */
export const payRunsSeed: PayRun[] = [
  {
    id: "run-2026-04-oj-salaried",
    period: "2026-04",
    bearingEntity: "oj",
    kind: "salaried",
    lines: [
      {
        profileId: "pp-atelier-2026-04",
        personId: "u-atelier",
        name: "Atelier — Dima, Maga, Achmet, Ramzan",
        payType: "salaried",
        amount: 4800,
        currency: "EUR",
        invoiceRef: null,
        trackedHours: null,
        activityPct: null,
        status: "posted",
        journalRef: "JE26-012",
        note: "Reconciles to the existing April payroll journal entry.",
      },
    ],
    status: "posted",
    locked: true,
    createdBy: "u-ben",
    createdAt: "2026-04-08T00:00:00.000Z",
    postedAt: "2026-04-08T00:00:00.000Z",
  },
];

/* Contracts — one per profile. Freelancers carry rate history + the
 * monitoring-consent record; salaried staff are monthly, no Hubstaff,
 * no consent block. */
export const contractsSeed: Contract[] = [
  {
    profileId: "pp-ife", personId: "c-ife", name: "Ife",
    contractType: "freelance", rateType: "hourly",
    rates: [
      { amount: 48, currency: "EUR", effectiveFrom: "2025-09-01" },
      { amount: 55, currency: "EUR", effectiveFrom: "2026-03-01" },
    ],
    startDate: "2025-09-01", endDate: null, noticeDays: 14,
    paymentTermsDays: 14, bearingEntity: "oj",
    monitoringConsent: {
      clause:
        "I consent to time tracking (hours + activity level, NO screenshots) for the purpose of billing verification on work performed for the Auerbach group.",
      acceptedAt: "2025-09-01", docKey: null,
    },
  },
  {
    profileId: "pp-andy", personId: "c-andy", name: "Andy",
    contractType: "freelance", rateType: "hourly",
    rates: [{ amount: 35, currency: "EUR", effectiveFrom: "2025-11-01" }],
    startDate: "2025-11-01", endDate: null, noticeDays: 7,
    paymentTermsDays: 14, bearingEntity: "oj",
    monitoringConsent: {
      clause:
        "I consent to time tracking including periodic screenshots and activity level, for billing verification on work performed for the Auerbach group.",
      acceptedAt: "2025-11-01", docKey: null,
    },
  },
  {
    profileId: "pp-mihai", personId: "c-mihai", name: "Mihai",
    contractType: "freelance", rateType: "hourly",
    rates: [{ amount: 45, currency: "EUR", effectiveFrom: "2025-06-01" }],
    startDate: "2025-06-01", endDate: null, noticeDays: 14,
    paymentTermsDays: 21, bearingEntity: "oj",
    monitoringConsent: {
      clause:
        "I consent to time tracking including periodic screenshots and activity level, for billing verification on work performed for the Auerbach group.",
      acceptedAt: "2025-06-01", docKey: null,
    },
  },
  {
    profileId: "pp-dima", personId: "u-dima", name: "Dima",
    contractType: "employment", rateType: "monthly",
    rates: [{ amount: 2400, currency: "EUR", effectiveFrom: "2024-01-01" }],
    startDate: "2024-01-01", endDate: null, noticeDays: 30,
    paymentTermsDays: 0, bearingEntity: "oj",
    monitoringConsent: null,
  },
  {
    profileId: "pp-asma", personId: "u-asma", name: "Asma",
    contractType: "employment", rateType: "monthly",
    rates: [{ amount: 3100, currency: "EUR", effectiveFrom: "2023-06-01" }],
    startDate: "2023-06-01", endDate: null, noticeDays: 60,
    paymentTermsDays: 0, bearingEntity: "oj",
    monitoringConsent: null,
  },
  {
    profileId: "pp-laurent", personId: "u-laurent", name: "Laurent",
    contractType: "employment", rateType: "monthly",
    rates: [{ amount: 2800, currency: "EUR", effectiveFrom: "2024-09-01" }],
    startDate: "2024-09-01", endDate: null, noticeDays: 30,
    paymentTermsDays: 0, bearingEntity: "gd",
    monitoringConsent: null,
  },
];

/* ─── localStorage override layer ─────────────────────────────────── */

const STORE_KEY = "sprks.payroll.v1";
const EVENT = "sprks-payroll-changed";

export type PayProfileOverride = Partial<Omit<PayProfile, "id">>;

type Store = {
  overrides: Record<string, PayProfileOverride>;
  created: PayProfile[];
  deleted: string[];
  runs: PayRun[];
  /** Per-profile contract overrides (whole-record by profileId). */
  contracts: Record<string, Contract>;
  /** Billing-ledger periods, keyed by their id. */
  billing: Record<string, BillingPeriod>;
};

const EMPTY_STORE: Store = {
  overrides: {}, created: [], deleted: [], runs: [],
  contracts: {}, billing: {},
};

function readStore(): Store {
  if (typeof window === "undefined") return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY_STORE;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        overrides: parsed.overrides ?? {},
        created: Array.isArray(parsed.created) ? parsed.created : [],
        deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
        runs: Array.isArray(parsed.runs) ? parsed.runs : [],
        contracts:
          parsed.contracts && typeof parsed.contracts === "object"
            ? parsed.contracts
            : {},
        billing:
          parsed.billing && typeof parsed.billing === "object"
            ? parsed.billing
            : {},
      };
    }
    return EMPTY_STORE;
  } catch {
    return EMPTY_STORE;
  }
}

function writeStore(next: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow, keep UI alive */
  }
}

/* ─── Supabase mirror — honest failure surface (money path) ─────────────
   localStorage is the instant-UX source; these push every mutation to the
   cross-device mirror without blocking the UI. The mirror is best-effort,
   but a FAILED mirror must never be silent: a pay run that lives only in
   this browser's localStorage, while the UI shows a clean "posted" run, is
   the honest-UI rule violated on a money path. Each write retries once,
   then records a surfaced error the UI shows with a Retry (see
   usePayrollSyncErrors + the banner in PayrollTab). */

export type PayrollSyncKind =
  | "profile"
  | "profile-delete"
  | "run"
  | "run-delete"
  | "contract"
  | "billing";

export interface PayrollSyncError {
  /** Stable key `${kind}:${id}` — a later success or newer attempt for the
   *  same target clears/replaces the entry rather than stacking. */
  key: string;
  kind: PayrollSyncKind;
  id: string;
  /** Human label for the banner, e.g. "Pay run 2026-06 (freelance)". */
  label: string;
  error: string;
  at: number;
  /** Re-run the exact same write. */
  retry: () => void;
}

const PAYROLL_SYNC_EVENT = "sprks-payroll-sync-changed";
const payrollSyncErrors = new Map<string, PayrollSyncError>();

function emitPayrollSync() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(PAYROLL_SYNC_EVENT));
}
function clearSyncError(key: string) {
  if (payrollSyncErrors.delete(key)) emitPayrollSync();
}
function recordSyncError(e: Omit<PayrollSyncError, "at">) {
  payrollSyncErrors.set(e.key, { ...e, at: Date.now() });
  console.error(
    `[payroll] cross-device sync failed for ${e.key} (${e.label}) — saved locally only: ${e.error}`,
  );
  emitPayrollSync();
}

/** One mirror write with retry-once then honest failure record. */
function mirrorWrite(
  kind: PayrollSyncKind,
  id: string,
  label: string,
  op: (
    m: typeof import("@/lib/supabase/payrollRepo"),
  ) => Promise<unknown>,
  retriesLeft = 1,
) {
  const key = `${kind}:${id}`;
  void import("@/lib/supabase/payrollRepo")
    .then((m) => op(m))
    .then(() => clearSyncError(key))
    .catch((err: unknown) => {
      if (retriesLeft > 0) {
        if (typeof window !== "undefined")
          window.setTimeout(
            () => mirrorWrite(kind, id, label, op, retriesLeft - 1),
            1500,
          );
        else void mirrorWrite(kind, id, label, op, retriesLeft - 1);
        return;
      }
      recordSyncError({
        key,
        kind,
        id,
        label,
        error: err instanceof Error ? err.message : String(err),
        retry: () => mirrorWrite(kind, id, label, op, 1),
      });
    });
}

/** All payroll writes not yet confirmed on the server, newest first. */
export function getPayrollSyncErrors(): PayrollSyncError[] {
  return [...payrollSyncErrors.values()].sort((a, b) => b.at - a.at);
}

/** Re-attempt every failed payroll mirror write. */
export function retryAllPayrollSync() {
  for (const e of getPayrollSyncErrors()) e.retry();
}

/** Live view of unsynced payroll writes for the honest banner. */
export function usePayrollSyncErrors(): PayrollSyncError[] {
  const [errs, setErrs] = useState<PayrollSyncError[]>([]);
  useEffect(() => {
    const sync = () => setErrs(getPayrollSyncErrors());
    sync();
    window.addEventListener(PAYROLL_SYNC_EVENT, sync);
    return () => window.removeEventListener(PAYROLL_SYNC_EVENT, sync);
  }, []);
  return errs;
}

function mirrorProfile(p: PayProfile) {
  mirrorWrite("profile", p.id, `Pay profile ${p.name || p.id}`, (m) =>
    m.upsertPayProfileRow(p),
  );
}
function mirrorProfileDelete(id: string) {
  mirrorWrite("profile-delete", id, `Remove pay profile ${id}`, (m) =>
    m.deletePayProfileRow(id),
  );
}
function mirrorRun(run: PayRun) {
  mirrorWrite(
    "run",
    run.id,
    `Pay run ${run.period} (${run.kind})`,
    (m) => m.upsertPayRunRow(run),
  );
}
function mirrorRunDelete(id: string) {
  mirrorWrite("run-delete", id, `Delete pay run ${id}`, (m) =>
    m.deletePayRunRow(id),
  );
}
function mirrorContract(c: Contract) {
  mirrorWrite("contract", c.profileId, `Contract for ${c.name || c.profileId}`, (m) =>
    m.upsertContractRow(c),
  );
  /* No rate push — SPRKS owns the rate; AG Board reads it from us when
     it needs to compute burn (single direction, single owner, no drift).
     Retired 2026-05-20 per briefs/payroll-via-ag-board-api.md §2 #7. */
}
function mirrorBilling(b: BillingPeriod) {
  mirrorWrite("billing", b.id, `Billing period ${b.id}`, (m) =>
    m.upsertBillingRow(b),
  );
}

/** Pull the Supabase mirror into the local store (cross-device). Server
 *  rows that aren't in the seed land in `created` / `runs`; existing
 *  ids are refreshed. Called on mount by the hooks. Safe to call when
 *  Supabase isn't configured (resolves to a no-op). */
export async function hydratePayrollFromSupabase(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const m = await import("@/lib/supabase/payrollRepo");
    const [profiles, runs, contracts, billing] = await Promise.all([
      m.fetchPayProfiles(),
      m.fetchPayRuns(),
      m.fetchContracts(),
      m.fetchBilling(),
    ]);
    if (
      profiles.length === 0 && runs.length === 0 &&
      contracts.length === 0 && billing.length === 0
    )
      return;
    const s = readStore();
    const seedIds = new Set(payProfilesSeed.map((p) => p.id));
    for (const p of profiles) {
      if (seedIds.has(p.id)) {
        const { id, ...rest } = p;
        void id;
        s.overrides[p.id] = { ...(s.overrides[p.id] ?? {}), ...rest };
      } else {
        const idx = s.created.findIndex((x) => x.id === p.id);
        if (idx >= 0) s.created[idx] = p;
        else s.created.push(p);
      }
    }
    for (const r of runs) {
      const idx = s.runs.findIndex((x) => x.id === r.id);
      if (idx >= 0) s.runs[idx] = r;
      else s.runs.push(r);
    }
    for (const c of contracts) s.contracts[c.profileId] = c;
    for (const b of billing) s.billing[b.id] = b;
    writeStore(s);
  } catch {
    /* offline / not configured — localStorage still works */
  }
}

/* ─── Pay profiles — full CRUD ─────────────────────────────────────── */

function applyOverride(base: PayProfile, ov: PayProfileOverride): PayProfile {
  return { ...base, ...ov };
}

export function getAllPayProfiles(includeInactive = false): PayProfile[] {
  const s = readStore();
  const seeds = payProfilesSeed
    .filter((p) => !s.deleted.includes(p.id))
    .map((p) => {
      const ov = s.overrides[p.id];
      return ov ? applyOverride(p, ov) : p;
    });
  const merged = [...seeds, ...s.created];
  return includeInactive ? merged : merged.filter((p) => p.active);
}

export function getPayProfile(id: string): PayProfile | undefined {
  return getAllPayProfiles(true).find((p) => p.id === id);
}

export function createPayProfile(p: PayProfile) {
  const s = readStore();
  if (
    s.created.some((x) => x.id === p.id) ||
    payProfilesSeed.some((x) => x.id === p.id)
  ) {
    throw new Error(`Pay profile id already exists: ${p.id}`);
  }
  s.created.push(p);
  s.deleted = s.deleted.filter((id) => id !== p.id);
  writeStore(s);
  mirrorProfile(p);
}

export function patchPayProfile(id: string, patch: PayProfileOverride) {
  const s = readStore();
  const createdIdx = s.created.findIndex((x) => x.id === id);
  if (createdIdx >= 0) {
    s.created[createdIdx] = { ...s.created[createdIdx], ...patch } as PayProfile;
    writeStore(s);
    return;
  }
  const cur = s.overrides[id] ?? {};
  const next = { ...cur, ...patch };
  if (Object.keys(next).length === 0) delete s.overrides[id];
  else s.overrides[id] = next;
  writeStore(s);
  const merged = getPayProfile(id);
  if (merged) mirrorProfile(merged);
}

export function deletePayProfile(id: string) {
  const s = readStore();
  const createdIdx = s.created.findIndex((x) => x.id === id);
  if (createdIdx >= 0) {
    s.created.splice(createdIdx, 1);
    delete s.overrides[id];
  } else if (payProfilesSeed.some((x) => x.id === id)) {
    if (!s.deleted.includes(id)) s.deleted.push(id);
  }
  writeStore(s);
  mirrorProfileDelete(id);
}

/* ─── Pay runs ─────────────────────────────────────────────────────── */

export function getPayRuns(): PayRun[] {
  const s = readStore();
  /* Seed historic runs first (read-only), then runtime-created runs.
     A created run with the same id as a seed wins (lets a re-pull
     overwrite if ever needed). */
  const createdIds = new Set(s.runs.map((r) => r.id));
  const seeds = payRunsSeed.filter((r) => !createdIds.has(r.id));
  return [...seeds, ...s.runs].sort((a, b) =>
    b.period.localeCompare(a.period) || b.createdAt.localeCompare(a.createdAt),
  );
}

export function getPayRun(id: string): PayRun | undefined {
  return getPayRuns().find((r) => r.id === id);
}

export function upsertPayRun(run: PayRun) {
  const s = readStore();
  const idx = s.runs.findIndex((r) => r.id === run.id);
  if (idx >= 0) s.runs[idx] = run;
  else s.runs.push(run);
  writeStore(s);
  mirrorRun(run);
}

export function deletePayRun(id: string) {
  const s = readStore();
  s.runs = s.runs.filter((r) => r.id !== id);
  writeStore(s);
  mirrorRunDelete(id);
}

/* ─── Contracts — read seed merged with overrides, full upsert ─────── */

export function getAllContracts(): Contract[] {
  const s = readStore();
  const byId: Record<string, Contract> = {};
  for (const c of contractsSeed) byId[c.profileId] = c;
  for (const [pid, c] of Object.entries(s.contracts)) byId[pid] = c;
  return Object.values(byId);
}

export function getContract(profileId: string): Contract | undefined {
  return getAllContracts().find((c) => c.profileId === profileId);
}

export function upsertContract(c: Contract) {
  const s = readStore();
  s.contracts[c.profileId] = c;
  writeStore(s);
  mirrorContract(c);
}

/* ─── Billing periods ──────────────────────────────────────────────── */

export function getBillingForPerson(profileId: string): BillingPeriod[] {
  const s = readStore();
  return Object.values(s.billing)
    .filter((b) => b.profileId === profileId)
    .sort((a, b) => b.period.localeCompare(a.period));
}

export function getAllBilling(): BillingPeriod[] {
  return Object.values(readStore().billing).sort((a, b) =>
    b.period.localeCompare(a.period),
  );
}

export function upsertBillingPeriod(b: BillingPeriod) {
  const s = readStore();
  s.billing[b.id] = b;
  writeStore(s);
  mirrorBilling(b);
}

/** Compute a billing row for a person+period from the contract's
 *  in-force rate and the tracked hours (null until Hubstaff is wired —
 *  honest, never fabricated). Pure; the caller persists. */
export function computeBillingPeriod(
  profileId: string,
  period: string,
  trackedHours: number | null,
  invoiceRef: string | null,
  invoiceAmount: number | null,
): BillingPeriod {
  const c = getContract(profileId);
  const onDate = `${period}-15`;
  const r = c ? effectiveRate(c, onDate) : null;
  const computed =
    c && r
      ? c.rateType === "hourly"
        ? trackedHours != null
          ? Math.round(trackedHours * r.amount * 100) / 100
          : null
        : r.amount /* monthly / retainer = the fixed figure */
      : null;
  const variancePct =
    computed != null && invoiceAmount != null && computed > 0
      ? Math.round(((invoiceAmount - computed) / computed) * 1000) / 10
      : null;
  return {
    id: `bp-${profileId}-${period}`,
    profileId,
    personId: c?.personId ?? profileId,
    period,
    trackedHours,
    rateApplied: r?.amount ?? null,
    rateCurrency: r?.currency ?? "EUR",
    computedAmount: computed,
    invoiceRef,
    invoiceAmount,
    variancePct,
    status: "open",
    journalRef: null,
    note: "",
  };
}

/* ─── Helpers ──────────────────────────────────────────────────────── */

/** Current-ish period as YYYY-MM. */
export function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}

export function entityCurrency(entity: PayEntity): DocCurrency {
  return entity === "br" ? "USD" : "EUR";
}

export function formatMoney(amount: number, currency: DocCurrency): string {
  /* Route through the locale-aware format library so the user picker
     propagates to payroll displays. DEFAULT_LOCALE = European. */
  return libFormatMoney(amount, currency, { decimals: 2, locale: readLocaleFromStorage() });
}

/** Build a fresh draft run for a period + entity + kind. Pre-fills lines
 *  from the matching active profiles. Salaried lines carry the fixed
 *  amount; freelance lines start at 0 (awaiting invoice). */
export function buildDraftRun(
  period: string,
  entity: PayEntity,
  kind: PayType,
  createdBy: string,
): PayRun {
  const cur = entityCurrency(entity);
  const lines: PayLine[] = getAllPayProfiles()
    .filter(
      (p) => p.active && p.payType === kind && p.bearingEntity === entity,
    )
    .map((p) => ({
      profileId: p.id,
      personId: p.personId,
      name: p.name,
      payType: p.payType,
      amount: kind === "salaried" ? p.monthlyAmount ?? 0 : 0,
      currency: cur,
      invoiceRef: null,
      trackedHours: null,
      activityPct: null,
      status: "draft",
      journalRef: null,
      note: "",
    }));
  return {
    id: `run-${period}-${entity}-${kind}`,
    period,
    bearingEntity: entity,
    kind,
    lines,
    status: "draft",
    locked: false,
    createdBy,
    createdAt: new Date().toISOString(),
    postedAt: null,
  };
}

/* ─── React hooks ──────────────────────────────────────────────────── */

export function useAllPayProfiles(includeInactive = false): PayProfile[] {
  const [mounted, setMounted] = useState(false);
  const [list, setList] = useState<PayProfile[]>(() =>
    includeInactive
      ? payProfilesSeed
      : payProfilesSeed.filter((p) => p.active),
  );
  useEffect(() => {
    setMounted(true);
    const sync = () => setList(getAllPayProfiles(includeInactive));
    sync();
    void hydratePayrollFromSupabase();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    let unsub = () => {};
    void import("@/lib/supabase/payrollRepo").then((m) => {
      unsub = m.subscribeToPayroll(() => {
        void hydratePayrollFromSupabase();
      });
    });
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
      unsub();
    };
  }, [includeInactive]);
  return mounted
    ? list
    : payProfilesSeed.filter((p) => includeInactive || p.active);
}

export function usePayRuns(): PayRun[] {
  const [mounted, setMounted] = useState(false);
  const [list, setList] = useState<PayRun[]>(() => payRunsSeed);
  useEffect(() => {
    setMounted(true);
    const sync = () => setList(getPayRuns());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return mounted ? list : payRunsSeed;
}

export function useContract(profileId: string | null): Contract | undefined {
  const [mounted, setMounted] = useState(false);
  const [c, setC] = useState<Contract | undefined>(undefined);
  useEffect(() => {
    setMounted(true);
    const sync = () =>
      setC(profileId ? getContract(profileId) : undefined);
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [profileId]);
  return mounted && profileId
    ? c
    : profileId
      ? contractsSeed.find((x) => x.profileId === profileId)
      : undefined;
}

export function useBillingForPerson(profileId: string | null): BillingPeriod[] {
  const [list, setList] = useState<BillingPeriod[]>([]);
  useEffect(() => {
    const sync = () =>
      setList(profileId ? getBillingForPerson(profileId) : []);
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [profileId]);
  return list;
}

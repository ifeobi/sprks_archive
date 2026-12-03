/* ───────────────────────────────────────────────────────────────────────────
 * Contact Statement Engine — the single source of truth for a contact's money.
 *
 * The old system fragmented this across three services (accounting / interest /
 * reports), each computing independently, so the numbers could drift. This is
 * ONE pure function: feed it the contact's raw double-entry ledger and it
 * returns everything — per-invoice detail, FIFO payment allocation, recomputed
 * per-invoice interest, monthly grouping, and the summary totals.
 *
 *   • The Money tab reads `.summary` (aggregate KPIs).
 *   • The client report reads the whole structure (invoices, payments, byMonth).
 *
 * Same computation, two views — they cannot diverge.
 *
 * Interest model (locked 2026-06-08): recompute per-invoice from first
 * principles — flat monthly rate, accruing on the OUTSTANDING principal from
 * each invoice's DUE date (invoice date + terms grace) until the principal is
 * cleared. Payments allocate FIFO (oldest invoice first), interest before
 * principal within each invoice. Overpayment becomes a credit balance.
 * ─────────────────────────────────────────────────────────────────────────── */

/* The engine reads only these fields of a ledger entry. Defining the input
 * structurally (rather than importing the Supabase repo type) keeps the engine
 * decoupled and trivially unit-testable. `AccountingEntry[]` satisfies it. */
export type LedgerEntryInput = {
  /** Row id — present once the void-reversing-entries migration's lineage
      lands (2026-07-27); optional so legacy callers/fixtures with no id
      still satisfy the type. Needed only by suppressReversedPairs below. */
  id?: string;
  /** Set when this row IS a reversal — the id of the original it reverses.
      Never both directions on the same row: a reversal never itself gets
      reversed (§2d, "no reversal of reversals"). */
  reversal_of?: string | null;
  transaction_id: string;
  event_date: string | null;
  posted_at: string | null;
  amount: number;
  currency: "EUR" | "USD" | "GBP" | "AED";
  direction: "debit" | "credit";
  account_code: string;
  description?: string;
  // data.sortNumber (when present) is the canonical row-order key — used so an
  // imported ledger displays in its original order, not re-sorted by date.
  data?: Record<string, unknown> | null;
};

/** Pair-suppression (void-reversing-entries migration, 2026-07-27): a
    reversed invoice/payment must NOT contribute to what a contact owes or
    is owed — a voided document is money that never should have moved.
    Removes BOTH halves of any reversed pair from the ledger BEFORE it
    reaches buildContactStatement / buildContactPayables, so neither
    engine needs to understand reversals at all: they simply never see
    money that was reversed. A reversal row's OWN id can never appear as
    someone else's reversal_of (§2d — no reversal of reversals), so this
    is a clean, non-recursive two-pass filter, not a chain to walk.

    Deliberately upstream of both builders rather than inside them — the
    engines' FIFO allocation and interest recompute are complex and
    already correct for the non-reversed case; filtering the input is
    zero-risk to that logic, versus teaching two builders a new row shape.
    (The flat/raw ledger VIEW — a separate, lower-stakes display concern —
    is not filtered; both sides stay visible there for the audit trail.) */
export function suppressReversedPairs<T extends { id?: string; reversal_of?: string | null }>(
  rows: readonly T[],
): T[] {
  const reversedOriginalIds = new Set(
    rows.filter((r) => r.reversal_of).map((r) => r.reversal_of as string),
  );
  return rows.filter((r) => !r.reversal_of && !(r.id && reversedOriginalIds.has(r.id)));
}

// "Customer owes us" trade accounts across entities (BR / OJ / GD)
const AR_TRADE = new Set([
  "A-1400-AR-TRADE",
  "A-1400-OJ-AR-TRADE",
  "A-1400-GD-AR-TRADE",
]);

// Rate to apply WHEN a contact has interest enabled. Interest is OFF by
// default — most clients are never charged interest (see the Rasul account),
// so auto-accruing it would fabricate charges that don't exist. The caller
// opts a contact in by passing this rate explicitly.
export const DEFAULT_MONTHLY_RATE = 0.015; // 1.5% / month, when enabled
export const DEFAULT_TERMS_DAYS = 30;       // Net 30 grace before interest accrues
const DAYS_PER_MONTH = 30;                   // "1.5% per month" → /30 per day

// The Money tab / report surfaces only page EUR + USD today, but the engine
// itself is currency-generic — the accrual posting job statements GBP/AED AR
// ledgers too, so the union carries all four ledger currencies.
import { docLateInterestOverride } from "@/data/lateInterest";

export type StatementCurrency = "EUR" | "USD" | "GBP" | "AED";

export type StatementAllocation = {
  // Which counterparty event this allocation pairs with
  ref: string;
  date: string;
  toInterest: number;
  toPrincipal: number;
};

export type StatementInvoice = {
  ref: string;            // SI26-202 (transaction_id with the T*- prefix stripped)
  txnId: string;          // raw transaction_id
  description: string;    // the entry's own subject line (e.g. "GIA BR 3,02 D SI2")
  date: string;           // invoice/event date (ISO yyyy-mm-dd)
  dueDate: string;        // date + termsDays
  currency: StatementCurrency;
  principal: number;          // original invoice amount
  principalPaid: number;
  principalRemaining: number;
  interestAccrued: number;    // recomputed, accruing on outstanding principal past due
  interestPaid: number;
  interestRemaining: number;
  daysOutstanding: number;    // since invoice date, to asOf
  daysOverdue: number;        // since due date, to asOf (0 if within terms)
  status: "open" | "partial" | "paid";
  /** The monthly rate APPLIED to this invoice (fraction). Normally the
      contact rate; a per-invoice override stamped at commit wins — 0 means
      this invoice never accrues. Display surfaces must claim a single
      global rate ONLY when every interest-bearing invoice shares it. */
  interestMonthlyRate: number;
  /** True when the rate came from a per-invoice override rather than the
      contact's settings (drives honest statement wording on mixed rates). */
  interestRateOverridden: boolean;
  // Payments (or credit notes) that touched this invoice, oldest first
  allocations: StatementAllocation[];
};

export type StatementPayment = {
  ref: string;            // TPAY-… stripped, or the txn id
  description: string;    // the entry's own subject line (e.g. "Mansur @ Denis")
  txnId: string;
  date: string;
  currency: StatementCurrency;
  amount: number;
  // Which invoices this payment cleared, and how it split
  clears: { invoiceRef: string; toInterest: number; toPrincipal: number }[];
};

export type StatementSummary = {
  totalInvoiced: number;        // sum of charges (debits to the receivable)
  totalPaid: number;            // sum of payments received (credits)
  principalRemaining: number;   // outstanding principal (floored at 0)
  overduePrincipal: number;     // outstanding principal on invoices already past their due date
  interestAccrued: number;      // total interest accrued (0 when interest is off)
  interestPaid: number;
  interestRemaining: number;    // interestAccrued - interestPaid
  // Signed account balance: charges + interest − payments.
  // Positive = client owes us. Negative = client is in credit (overpaid).
  balance: number;
  interestApplied: boolean;     // whether interest was computed for this contact
  lastPaymentDate: string | null;
  firstOverdueDate: string | null; // earliest due date that went overdue
};

// A flat ledger row — the canonical statement view, ordered by sortKey (row
// order). Charges and payments interleaved with a running balance, exactly
// like the source account sheet.
export type StatementLedgerRow = {
  sortKey: number;
  date: string;
  ref: string;
  description: string;
  kind: "charge" | "payment";
  charge: number;   // debit amount (0 for payments)
  payment: number;  // credit amount (0 for charges)
  balance: number;  // running balance after this row (Σ charge − Σ payment)
  // Source account/category for imported rows (the sheet's col-D value, e.g.
  // "A104 Commission"). Undefined for manual / cascade entries.
  category?: string;
};

export type ContactStatement = {
  currency: StatementCurrency;
  asOf: string;
  monthlyRate: number;
  termsDays: number;
  summary: StatementSummary;
  invoices: StatementInvoice[];
  payments: StatementPayment[];
  ledger: StatementLedgerRow[];  // flat, row-order (sortKey) — the canonical view
  hasActivity: boolean;
};

/** The distinct monthly rates ACTUALLY applied to this statement's
    interest-bearing invoices (override-aware), for honest display: claim a
    single global rate ONLY when every interest-bearing invoice shares it;
    two or more → the surface must say "per-invoice rates" (a statement
    that owes override-interest under a "0%/month" header — or a wrong
    single rate — is customer-facing misrepresentation). Falls back to the
    contact's standing rate when nothing accrues yet but interest is on. */
export function statementAppliedRates(
  stmt: Pick<ContactStatement, "monthlyRate" | "invoices">,
): number[] {
  const rates = new Set<number>();
  let zeroRateOpen = false;
  for (const inv of stmt.invoices) {
    const bearing = inv.interestAccrued > 0.005 || (inv.interestMonthlyRate > 0 && inv.principalRemaining > 0.005);
    if (bearing && inv.interestMonthlyRate > 0) rates.add(inv.interestMonthlyRate);
    /* An OPEN invoice explicitly set to no-interest (override 0) beside
       accruing ones makes the statement MIXED — a single "accrues at X%"
       claim would overstate what those invoices carry. */
    if (inv.interestRateOverridden && inv.interestMonthlyRate === 0 && inv.principalRemaining > 0.005) {
      zeroRateOpen = true;
    }
  }
  if (rates.size === 0 && stmt.monthlyRate > 0) rates.add(stmt.monthlyRate);
  if (zeroRateOpen && rates.size > 0) rates.add(0);
  return [...rates].sort((a, b) => a - b);
}

export type BuildStatementOptions = {
  asOf?: string;          // ISO yyyy-mm-dd; defaults to today (caller passes — keeps this pure)
  monthlyRate?: number;   // 0 = interest OFF (default). Pass DEFAULT_MONTHLY_RATE to enable.
  termsDays?: number;     // grace before interest; default 30
  interestStartDate?: string | null;  // enrolment floor — interest never accrues before this date
  /** Principal-Only reports: ALSO ignore per-invoice overrides. Zeroing the
      contact rate alone is not enough — a stamped invoice would still accrue
      through the override path, silently inflating a report whose whole
      point is "no interest" (review catch, 2026-07-18). */
  ignorePerInvoiceOverrides?: boolean;
};

// ── date helpers (UTC, pure) ─────────────────────────────────────────────────
function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function parseISO(s: string): number {
  // midnight UTC of the date portion
  return Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
}
function addDays(iso: string, days: number): string {
  return toISODate(new Date(parseISO(iso) + days * 86400000));
}
function daysBetween(fromISO: string, toISO: string): number {
  return Math.max(0, Math.round((parseISO(toISO) - parseISO(fromISO)) / 86400000));
}
function refFromTxn(txnId: string): string {
  return txnId.replace(/^T(?:DOC|PAY|INT|REV|CN|IMP)-/i, "");
}
// "2026-06-08" → 20260608 (0 if unparseable) — used to derive a fallback sortKey
function dateToBaseNum(iso: string): number {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? parseInt(`${m[1]}${m[2]}${m[3]}`, 10) : 0;
}

// ── internal working shape during the chronological sweep ────────────────────
type OpenInvoice = {
  inv: StatementInvoice;
  lastAccrualDate: string; // interest has been accrued up to here
  entityKey: string;       // AR-trade account_code — the FIFO silo (one legal entity)
  dailyRate: number;       // THIS invoice's rate (override-aware), per day
};

/**
 * Build a contact statement for a single currency from raw ledger entries.
 * Entries may contain both currencies and unrelated accounts — we filter.
 */
export function buildContactStatement(
  entries: LedgerEntryInput[],
  currency: StatementCurrency,
  opts: BuildStatementOptions = {},
): ContactStatement {
  const asOf = (opts.asOf ?? toISODate(new Date())).slice(0, 10);
  const monthlyRate = opts.monthlyRate ?? 0; // OFF by default — opt-in per contact
  const termsDays = opts.termsDays ?? DEFAULT_TERMS_DAYS;
  // Enrolment floor: interest never accrues before this date (the contact was
  // "added to the interest bracket from X"). null = accrue from each invoice's
  // own due date.
  const interestStartDate = opts.interestStartDate ?? null;

  // Filter to this currency's AR-trade entries only. Interest is RECOMPUTED,
  // so we deliberately ignore any posted AR-OVERDUE rows here.
  const ar = entries
    .filter((e) => e.currency === currency && AR_TRADE.has(e.account_code))
    .map((e, i) => {
      const date = (e.event_date || e.posted_at || "").slice(0, 10);
      // Canonical order key: the imported sort number if present, else a
      // date-derived key with the original index as a stable tiebreaker.
      const sortNum = e.data?.sortNumber;
      const sortKey = sortNum != null && Number.isFinite(Number(sortNum))
        ? Number(sortNum)
        : dateToBaseNum(date) * 1000 + i;
      return {
        txnId: e.transaction_id,
        date,
        amount: e.amount || 0,
        direction: e.direction,
        description: e.description || "",
        sortKey,
        // The AR-trade account encodes the legal entity (BR / OJ / GD). FIFO
        // payment allocation is siloed per entity — see the sweep below.
        accountCode: e.account_code,
        // Source category for imported rows — the raw col-D value the importer
        // stashed (e.g. "A104 Commission"). Surfaced in the Money-tab ledger.
        category: typeof e.data?.importAccount === "string" ? e.data.importAccount : undefined,
        // Per-invoice late-interest override, stamped into the TDOC pair's
        // data at commit. Validated through the shared clamp — jsonb junk
        // (strings, negatives, absurd rates) stays inert. undefined = the
        // contact's rate applies; 0 = this invoice never accrues.
        lateInterestOverride: opts.ignorePerInvoiceOverrides
          ? undefined
          : docLateInterestOverride(e.data?.lateInterestMonthlyRate),
        // The invoice's OWN due date, stamped alongside the override (the
        // terms were agreed on the invoice) — accrual starts there, not at
        // invoice date + the contact's termsDays. ISO-validated; junk = unset.
        overrideDueDate:
          typeof e.data?.dueDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(e.data.dueDate)
            ? e.data.dueDate.slice(0, 10)
            : undefined,
      };
    })
    .filter((e) => e.date); // drop dateless rows defensively

  // Invoices = AR debits (they owe more). Payments = AR credits (debt cleared).
  const invoices: StatementInvoice[] = ar
    .filter((e) => e.direction === "debit")
    .map((e) => ({
      ref: refFromTxn(e.txnId),
      txnId: e.txnId,
      description: e.description,
      date: e.date,
      /* An override invoice carries its own agreed due date when stamped;
         everyone else keeps contact terms. */
      dueDate:
        e.lateInterestOverride != null && e.overrideDueDate
          ? e.overrideDueDate
          : addDays(e.date, termsDays),
      currency,
      principal: e.amount,
      principalPaid: 0,
      principalRemaining: e.amount,
      interestAccrued: 0,
      interestPaid: 0,
      interestRemaining: 0,
      daysOutstanding: daysBetween(e.date, asOf),
      daysOverdue: daysBetween(addDays(e.date, termsDays), asOf),
      status: "open" as const,
      /* The rate THIS invoice accrues at: an explicit per-invoice override
         (0 = never) beats the contact rate. */
      interestMonthlyRate: e.lateInterestOverride ?? monthlyRate,
      interestRateOverridden: e.lateInterestOverride != null,
      allocations: [],
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref < b.ref ? -1 : 1));

  const payments: StatementPayment[] = ar
    .filter((e) => e.direction === "credit")
    .map((e) => ({
      ref: refFromTxn(e.txnId),
      txnId: e.txnId,
      description: e.description,
      date: e.date,
      currency,
      amount: e.amount,
      clears: [],
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // ── chronological sweep ────────────────────────────────────────────────────
  // Open invoices, oldest first. Accrue interest up to each payment date, then
  // allocate the payment FIFO (interest before principal). Finally accrue all
  // the way to asOf.
  // Map each AR row to its entity silo (the AR-trade account_code). FIFO runs
  // per silo, so a payment and an invoice only interact when they share one.
  const codeByTxn = new Map<string, string>();
  for (const e of ar) codeByTxn.set(e.txnId, e.accountCode);

  const open: OpenInvoice[] = invoices.map((inv) => ({
    inv,
    entityKey: codeByTxn.get(inv.txnId) ?? "",
    dailyRate: inv.interestMonthlyRate / DAYS_PER_MONTH,
    // Accrue from the LATER of the invoice's due date and the contact's
    // interest-enrolment date — so a contact added to interest today doesn't
    // retroactively accrue on invoices that went overdue before enrolment.
    // The enrolment floor is a CONTACT-level concept: an explicit per-invoice
    // override was agreed on the invoice itself, so it accrues from its own
    // due date regardless of when the contact joined the interest bracket.
    lastAccrualDate:
      !inv.interestRateOverridden && interestStartDate && interestStartDate > inv.dueDate
        ? interestStartDate
        : inv.dueDate,
  }));

  // ── per-entity FIFO ─────────────────────────────────────────────────────────
  // BR / OJ / GD are separate legal entities with separate books. A payment to
  // one entity cannot settle another's receivable — cross-entity value moves
  // only through an explicit SI/PI transfer (the locked pattern). So the sweep
  // runs INDEPENDENTLY per AR-trade account. This is what keeps the customer
  // statement's per-invoice interest equal to the per-entity GL the accrual
  // engine posts (it fetches one entity at a time): merging entities into one
  // FIFO would let a later payment at entity B retire an older overdue invoice
  // at entity A, stopping A's interest clock early and under-charging. A
  // single-entity contact has exactly one silo — identical to a flat sweep.
  const entityKeys: string[] = [];
  for (const o of open) if (!entityKeys.includes(o.entityKey)) entityKeys.push(o.entityKey);
  for (const pay of payments) {
    const k = codeByTxn.get(pay.txnId) ?? "";
    if (!entityKeys.includes(k)) entityKeys.push(k);
  }

  for (const entityKey of entityKeys) {
    const eOpen = open.filter((o) => o.entityKey === entityKey);
    const ePayments = payments.filter((p) => (codeByTxn.get(p.txnId) ?? "") === entityKey);

    const accrueTo = (toDate: string) => {
      for (const o of eOpen) {
        if (o.inv.principalRemaining <= 0) continue;
        // interest only accrues once past the due date
        const from = o.lastAccrualDate;
        if (toDate <= from) continue;
        const days = daysBetween(from, toDate);
        if (days > 0) {
          o.inv.interestAccrued += o.inv.principalRemaining * o.dailyRate * days;
          o.lastAccrualDate = toDate;
        }
      }
    };

    for (const pay of ePayments) {
      // 1) accrue this silo up to the payment date
      accrueTo(pay.date < asOf ? pay.date : asOf);

      // 2) allocate FIFO across this silo's open invoices: interest, then principal
      let remaining = pay.amount;
      for (const o of eOpen) {
        if (remaining <= 0) break;
        const inv = o.inv;
        if (inv.principalRemaining <= 0 && inv.interestRemaining <= 0) continue;

        let toInterest = 0;
        let toPrincipal = 0;

        const outstandingInterest = inv.interestAccrued - inv.interestPaid;
        if (outstandingInterest > 0 && remaining > 0) {
          toInterest = Math.min(remaining, outstandingInterest);
          inv.interestPaid += toInterest;
          remaining -= toInterest;
        }
        if (inv.principalRemaining > 0 && remaining > 0) {
          toPrincipal = Math.min(remaining, inv.principalRemaining);
          inv.principalRemaining -= toPrincipal;
          inv.principalPaid += toPrincipal;
          remaining -= toPrincipal;
        }

        if (toInterest > 0 || toPrincipal > 0) {
          inv.allocations.push({ ref: pay.ref, date: pay.date, toInterest, toPrincipal });
          pay.clears.push({ invoiceRef: inv.ref, toInterest, toPrincipal });
        }
      }

      // 3) leftover after every invoice in the silo is settled isn't allocated to
      //    a specific invoice — it still reduces the signed account balance
      //    (client in credit), captured by `balance` in the summary.
    }

    // final accrual of this silo to the as-of date
    accrueTo(asOf);
  }

  // ── finalize per-invoice derived fields ────────────────────────────────────
  for (const inv of invoices) {
    inv.interestRemaining = Math.max(0, inv.interestAccrued - inv.interestPaid);
    inv.status = inv.principalRemaining <= 0.005
      ? "paid"
      : inv.principalPaid > 0.005
      ? "partial"
      : "open";
  }

  // ── summary ────────────────────────────────────────────────────────────────
  const totalInvoiced = invoices.reduce((s, i) => s + i.principal, 0);
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
  const principalRemaining = invoices.reduce((s, i) => s + i.principalRemaining, 0);
  // Overdue principal = outstanding principal on invoices already past their due
  // date (distinct from interest — drives the real "Overdue" card on the Money tab).
  const overduePrincipal = invoices.reduce(
    (s, i) => s + (i.principalRemaining > 0.005 && i.dueDate < asOf ? i.principalRemaining : 0),
    0,
  );
  // Round interest at the per-entity-silo boundary the GL posts on. The accrual
  // engine fetches and posts ONE entity at a time, so the contact's GL interest
  // for this currency is Σ_entity round2(accrued_entity) — N independent
  // roundings. Summing the raw per-invoice accruals and rounding once at display
  // (round2(Σ raw)) disagrees with that by up to ~½¢ per extra entity, a real
  // statement-vs-GL break for a contact owing 2+ entities in one currency. So
  // sum each silo's raw accrual, round THAT, then add the rounded silo totals —
  // exactly mirroring how the GL accumulates its per-entity postings. A
  // single-entity contact has one silo, so this equals round2 of its raw sum
  // (what the display already showed) and the engine's delta basis is unchanged.
  const interestAccruedBySilo = new Map<string, number>();
  for (const inv of invoices) {
    const k = codeByTxn.get(inv.txnId) ?? "";
    interestAccruedBySilo.set(k, (interestAccruedBySilo.get(k) ?? 0) + inv.interestAccrued);
  }
  let interestAccrued = 0;
  for (const rawSilo of interestAccruedBySilo.values()) {
    interestAccrued += Math.round(rawSilo * 100) / 100;
  }
  const interestPaid = invoices.reduce((s, i) => s + i.interestPaid, 0);
  const interestRemaining = Math.max(0, interestAccrued - interestPaid);

  let lastPaymentDate: string | null = null;
  for (const p of payments) if (!lastPaymentDate || p.date > lastPaymentDate) lastPaymentDate = p.date;

  let firstOverdueDate: string | null = null;
  for (const i of invoices) {
    if (i.principalRemaining > 0.005 && i.dueDate < asOf) {
      if (!firstOverdueDate || i.dueDate < firstOverdueDate) firstOverdueDate = i.dueDate;
    }
  }

  // Signed account balance: everything charged (+ interest) minus everything
  // paid. Negative = client is in credit. This matches a simple in−out running
  // ledger to the cent (verified against the Rasul account: −3,513.58).
  const balance = totalInvoiced + interestAccrued - totalPaid;

  const summary: StatementSummary = {
    totalInvoiced,
    totalPaid,
    principalRemaining,
    overduePrincipal,
    interestAccrued,
    interestPaid,
    interestRemaining,
    balance,
    interestApplied: monthlyRate > 0 || invoices.some((i) => i.interestMonthlyRate > 0),
    lastPaymentDate,
    firstOverdueDate,
  };

  // ── flat ledger, ordered by sortKey (row order) ────────────────────────────
  // This is the canonical statement view — charges + payments interleaved in
  // their original order, with a running balance, exactly like the source sheet.
  const ledger = buildLedger(ar);

  return {
    currency,
    asOf,
    monthlyRate,
    termsDays,
    summary,
    invoices,
    payments,
    ledger,
    hasActivity: invoices.length > 0 || payments.length > 0,
  };
}

type ArEntry = {
  txnId: string; date: string; amount: number;
  direction: "debit" | "credit"; description: string; sortKey: number;
  category?: string;
};

function buildLedger(ar: ArEntry[]): StatementLedgerRow[] {
  const ordered = [...ar].sort((a, b) =>
    a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.date < b.date ? -1 : 1,
  );
  let balance = 0;
  return ordered.map((e) => {
    const charge = e.direction === "debit" ? e.amount : 0;
    const payment = e.direction === "credit" ? e.amount : 0;
    balance += charge - payment;
    return {
      sortKey: e.sortKey,
      date: e.date,
      ref: refFromTxn(e.txnId),
      description: e.description?.trim() || (charge > 0 ? "Charge" : "Payment"),
      kind: charge > 0 ? ("charge" as const) : ("payment" as const),
      charge,
      payment,
      balance,
      category: e.category,
    };
  });
}

// ── Money-tab KPI projection ─────────────────────────────────────────────────
// Flat shape the Money tab KPIs render from. Lives here (pure) so it can run
// either client-side or in the server API route. `now` is passed in to keep it
// deterministic / testable.
export type ContactMoneyCurrencySummary = {
  totalInvoiced: number;
  totalPaid: number;
  openAR: number;            // outstanding (charges + interest − paid), floored at 0
  overpaid: number;          // credit balance (we owe them) when negative
  principalRemaining: number; // real outstanding principal (≥0), independent of the net clamp
  unappliedCredit: number;   // overpayment not tied to any open invoice (credit sitting on account)
  overduePrincipal: number;  // outstanding principal already past due (the real "Overdue" card)
  interestOwed: number;
  firstInterestDate: string | null;
  runningBalance: number;
  lastPaymentDate: string | null;
  revenueTrend: number[];    // invoice volume per month, last 12 months
};

export function projectStatementSummary(
  statement: ContactStatement,
  now: Date,
): ContactMoneyCurrencySummary {
  const sm = statement.summary;

  // 12-month invoice-volume trend, derived from the statement's invoices
  const buckets: Record<string, number> = {};
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`] = 0;
  }
  for (const inv of statement.invoices) {
    const mo = inv.date.slice(0, 7);
    if (mo in buckets) buckets[mo] += inv.principal;
  }

  return {
    totalInvoiced: sm.totalInvoiced,
    totalPaid: sm.totalPaid,
    openAR: Math.max(0, sm.balance),
    overpaid: Math.max(0, -sm.balance),
    // Real outstanding principal straight off the engine — NOT derived as
    // (net − interest), which goes negative and clamps to 0 when an unapplied
    // credit has offset the principal below the still-owed interest.
    principalRemaining: sm.principalRemaining,
    // Overpayment not allocated to any open invoice (e.g. a credit in one
    // entity while another entity still carries open principal + interest).
    // balance = principalRemaining + interestRemaining − unappliedCredit, so:
    unappliedCredit: Math.max(0, sm.principalRemaining + sm.interestRemaining - sm.balance),
    overduePrincipal: sm.overduePrincipal,
    interestOwed: sm.interestRemaining,
    firstInterestDate: sm.firstOverdueDate,
    runningBalance: Math.max(0, sm.balance),
    lastPaymentDate: sm.lastPaymentDate,
    revenueTrend: Object.values(buckets),
  };
}

export const EMPTY_CURRENCY_SUMMARY: ContactMoneyCurrencySummary = {
  totalInvoiced: 0, totalPaid: 0, openAR: 0, overpaid: 0, principalRemaining: 0, unappliedCredit: 0,
  overduePrincipal: 0, interestOwed: 0,
  firstInterestDate: null, runningBalance: 0, lastPaymentDate: null,
  revenueTrend: Array(12).fill(0) as number[],
};

/* ───────────────────────────────────────────────────────────────────────────
 * PAYABLES (AP) side — the supplier mirror of the AR engine above.
 *
 * The Money tab has always shown only AR (what a client owes US). When a
 * contact is a SUPPLIER, our purchases post to the AP-TRADE liability
 * (documentCascade: Dr Inventory / Cr AP on commit; Dr AP / Cr Cash on pay),
 * contact-linked — but that side rendered nowhere. This computes the AP view
 * so the tab can show a supplier/AP lane (§3, Ife 2026-07-02).
 *
 * AP is simpler than AR: no interest accrues to us, no FIFO invoice matching
 * needed for the summary. For a LIABILITY account the sign flips vs AR:
 *   • CREDIT to AP = a bill (a purchase — we owe the supplier MORE)
 *   • DEBIT to AP  = a payment we made (we owe them LESS)
 *   openAP = Σ bills − Σ payments  (positive = we owe them; negative = prepaid)
 * ───────────────────────────────────────────────────────────────────────── */

// "We owe the supplier" trade accounts across entities (BR / OJ / GD).
// Mirrors AR_TRADE; codes from glAccountMap (purchase-commit credit leg).
const AP_TRADE = new Set([
  "L-2100-AP-TRADE",
  "L-2100-OJ-AP-TRADE",
  "L-2100-GD-AP-TRADE",
]);

export type ContactPayablesSummary = {
  totalBilled: number;    // Σ purchases billed to us (AP credits)
  totalPaidOut: number;   // Σ payments we made to the supplier (AP debits)
  openAP: number;         // outstanding we owe them (billed − paid), floored at 0
  prepaid: number;        // credit with the supplier (we overpaid), floored at 0
  ledger: StatementLedgerRow[];  // flat AP ledger (bills + payments, running balance)
  lastPaymentDate: string | null;
  hasActivity: boolean;
};

export const EMPTY_PAYABLES_SUMMARY: ContactPayablesSummary = {
  totalBilled: 0, totalPaidOut: 0, openAP: 0, prepaid: 0,
  ledger: [], lastPaymentDate: null, hasActivity: false,
};

/**
 * Build the AP (supplier) view for one currency from raw ledger entries.
 * Pure + testable — same input shape as buildContactStatement; filters to the
 * AP-TRADE accounts. A contact who is only ever a client yields an all-zero,
 * no-activity summary (so the tab can hide the lane).
 */
export function buildContactPayables(
  entries: LedgerEntryInput[],
  currency: StatementCurrency,
): ContactPayablesSummary {
  const ap = entries
    .filter((e) => e.currency === currency && AP_TRADE.has(e.account_code))
    .map((e, i) => {
      const date = (e.event_date || e.posted_at || "").slice(0, 10);
      const sortNum = e.data?.sortNumber;
      const sortKey = sortNum != null && Number.isFinite(Number(sortNum))
        ? Number(sortNum)
        : dateToBaseNum(date) * 1000 + i;
      return {
        txnId: e.transaction_id,
        date,
        amount: e.amount || 0,
        direction: e.direction,
        description: e.description || "",
        sortKey,
        category: typeof e.data?.importAccount === "string" ? e.data.importAccount : undefined,
      };
    })
    .filter((e) => e.date);

  // Bill = credit (we owe more); payment = debit (we paid).
  const totalBilled = ap.filter((e) => e.direction === "credit").reduce((s, e) => s + e.amount, 0);
  const totalPaidOut = ap.filter((e) => e.direction === "debit").reduce((s, e) => s + e.amount, 0);
  const net = totalBilled - totalPaidOut; // positive = we owe them

  let lastPaymentDate: string | null = null;
  for (const e of ap) {
    if (e.direction === "debit" && (!lastPaymentDate || e.date > lastPaymentDate)) lastPaymentDate = e.date;
  }

  // Flat ledger — charge column = bill (credit), payment column = our payment
  // (debit); running balance = Σ bills − Σ payments (what we owe, over time).
  const ordered = [...ap].sort((a, b) =>
    a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : a.date < b.date ? -1 : 1,
  );
  let balance = 0;
  const ledger: StatementLedgerRow[] = ordered.map((e) => {
    const charge = e.direction === "credit" ? e.amount : 0;   // a bill
    const payment = e.direction === "debit" ? e.amount : 0;   // our payment out
    balance += charge - payment;
    return {
      sortKey: e.sortKey,
      date: e.date,
      ref: refFromTxn(e.txnId),
      description: e.description?.trim() || (charge > 0 ? "Bill" : "Payment"),
      kind: charge > 0 ? ("charge" as const) : ("payment" as const),
      charge,
      payment,
      balance,
      category: e.category,
    };
  });

  return {
    totalBilled,
    totalPaidOut,
    openAP: Math.max(0, net),
    prepaid: Math.max(0, -net),
    ledger,
    lastPaymentDate,
    hasActivity: ap.length > 0,
  };
}

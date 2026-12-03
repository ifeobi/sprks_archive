/* Entity-aware GL account map — single source of truth for cascade
 * GL trigger pairs across BR / OJ / GD.
 *
 * Pure functional, no React / Supabase imports → isomorphic. Both
 * the client-side cascades (documentCascade, workOrderCascade,
 * cronCascade) AND the server-side cron route import from here. That
 * keeps the cron route's reimplementation in sync with the client
 * cascade without duplication.
 *
 * Fixes #1 + #2 of the 2026-05-17 consistency audit — previously
 * every cascade hardcoded BR's GL codes, so OJ + GD documents and
 * work orders posted into BR's books. This module routes each
 * (logical role, entity) to the right code.
 *
 * Fallback behavior: where an entity-specific code does not exist
 * in the chart of accounts (e.g. interest income / FX gain are only
 * seeded for BR), this module falls back to the BR-shared code. That
 * keeps the cascade working today; the proper fix is to seed
 * entity-specific variants in a future COA migration. */

export type CascadeEntity = "br" | "oj" | "gd";

/* ─── Logical roles ─── */

/** Document-cascade pair role keyed by doc subtype. */
type DocRole =
  | "sale"                 // SI, PF
  | "purchase"             // PI, PS
  | "memo-out"             // CO
  | "memo-in"              // CI
  | "write-off"            // WF
  | "credit-note"          // CN — reverses a SALE  (Dr Sales / Cr AR)
  | "purchase-credit-note"; // SCN — reverses a PURCHASE (Dr AP / Cr Inventory)

/** Work-order-cascade pair role keyed by service category. */
type WoRole = "capitalize" | "expense";

/** Cron-cascade pair role. */
type CronRole = "interest-accrual" | "fx-gain" | "fx-loss";

/* ─── The map ─── */

type Pair = { debit: string; credit: string; reasoning: string };

const DOC_GL: Record<DocRole, Record<CascadeEntity, Pair>> = {
  sale: {
    br: { debit: "A-1400-AR-TRADE",    credit: "I-4100-SALES-SINGLES", reasoning: "sale-commit" },
    oj: { debit: "A-1400-OJ-AR-TRADE", credit: "I-4100-OJ-SALES-JEWELS", reasoning: "sale-commit" },
    gd: { debit: "A-1400-GD-AR-TRADE", credit: "I-4100-GD-SALES-RETAIL", reasoning: "sale-commit" },
  },
  purchase: {
    br: { debit: "A-1500-INV-SINGLES",    credit: "L-2100-AP-TRADE",    reasoning: "purchase-commit" },
    oj: { debit: "A-1500-OJ-INV-JEWELS",  credit: "L-2100-OJ-AP-TRADE", reasoning: "purchase-commit" },
    gd: { debit: "A-1500-GD-INV-JEWELS",  credit: "L-2100-GD-AP-TRADE", reasoning: "purchase-commit" },
  },
  "memo-out": {
    br: { debit: "A-1600-MEMO-OUT",    credit: "A-1500-INV-SINGLES",    reasoning: "memo-out" },
    oj: { debit: "A-1600-OJ-MEMO-OUT", credit: "A-1500-OJ-INV-JEWELS",  reasoning: "memo-out" },
    gd: { debit: "A-1600-GD-MEMO-OUT", credit: "A-1500-GD-INV-JEWELS",  reasoning: "memo-out" },
  },
  "memo-in": {
    /* GD has no L-2200-GD-MEMO-IN-PAY seeded; falls back to BR
       shared liability. Re-seed if GD memo-in volume grows. */
    br: { debit: "A-1500-INV-SINGLES",   credit: "L-2200-MEMO-IN-PAY",    reasoning: "memo-in" },
    oj: { debit: "A-1500-OJ-INV-JEWELS", credit: "L-2200-OJ-MEMO-IN-PAY", reasoning: "memo-in" },
    gd: { debit: "A-1500-GD-INV-JEWELS", credit: "L-2200-MEMO-IN-PAY",    reasoning: "memo-in" },
  },
  "write-off": {
    br: { debit: "E-5100-COGS-STONES",    credit: "A-1500-INV-SINGLES",   reasoning: "write-off" },
    oj: { debit: "E-5100-OJ-COGS-JEWELS", credit: "A-1500-OJ-INV-JEWELS", reasoning: "write-off" },
    gd: { debit: "E-5100-GD-COGS-RETAIL", credit: "A-1500-GD-INV-JEWELS", reasoning: "write-off" },
  },
  "credit-note": {
    br: { debit: "I-4100-SALES-SINGLES",     credit: "A-1400-AR-TRADE",    reasoning: "credit-note" },
    oj: { debit: "I-4100-OJ-SALES-JEWELS",   credit: "A-1400-OJ-AR-TRADE", reasoning: "credit-note" },
    gd: { debit: "I-4100-GD-SALES-RETAIL",   credit: "A-1400-GD-AR-TRADE", reasoning: "credit-note" },
  },
  /* SCN — Supplier Credit Note. Reverses a PURCHASE invoice (PI/PS), which
     posted Dr Inventory / Cr AP. Its reversal is the exact opposite:
     Dr AP (the payable is cancelled) / Cr Inventory (the goods leave the
     books). This is the ONLY correct posting for reversing a purchase — the
     sales "credit-note" role above (Dr Sales / Cr AR) would fabricate revenue
     and a receivable that a purchase never created. Previously SCN mapped to
     null (no GL at all), so supplier credit notes — and every intercompany
     dest-side (PI) reversal — either posted nothing or, when hand-rolled as a
     CN, corrupted revenue/AR. */
  "purchase-credit-note": {
    br: { debit: "L-2100-AP-TRADE",    credit: "A-1500-INV-SINGLES",   reasoning: "supplier-credit-note" },
    oj: { debit: "L-2100-OJ-AP-TRADE", credit: "A-1500-OJ-INV-JEWELS", reasoning: "supplier-credit-note" },
    gd: { debit: "L-2100-GD-AP-TRADE", credit: "A-1500-GD-INV-JEWELS", reasoning: "supplier-credit-note" },
  },
};

const WO_GL: Record<WoRole, Record<CascadeEntity, Pair>> = {
  capitalize: {
    br: { debit: "A-1500-INV-SINGLES",   credit: "L-2100-AP-TRADE",    reasoning: "wo-capitalize" },
    oj: { debit: "A-1500-OJ-INV-JEWELS", credit: "L-2100-OJ-AP-TRADE", reasoning: "wo-capitalize" },
    gd: { debit: "A-1500-GD-INV-JEWELS", credit: "L-2100-GD-AP-TRADE", reasoning: "wo-capitalize" },
  },
  expense: {
    /* E-5500-*-INSURANCE is the legacy expense bucket — labelled
       "insurance" but used as a generic services expense per
       cascade-redesign brief. Re-categorize when service-cost
       breakouts ship. */
    br: { debit: "E-5500-INSURANCE",    credit: "L-2100-AP-TRADE",    reasoning: "wo-expense" },
    oj: { debit: "E-5500-OJ-INSURANCE", credit: "L-2100-OJ-AP-TRADE", reasoning: "wo-expense" },
    gd: { debit: "E-5500-GD-INSURANCE", credit: "L-2100-GD-AP-TRADE", reasoning: "wo-expense" },
  },
};

const CRON_GL: Record<CronRole, Record<CascadeEntity, Pair>> = {
  /* Now entity-specific (migration 0035 added the OJ/GD interest +
     FX accounts). OJ/GD interest income and FX gain/loss post to
     each entity's own books — no more inter-entity drift. */
  "interest-accrual": {
    br: { debit: "A-1450-AR-OVERDUE",    credit: "I-4400-INTEREST-INC",    reasoning: "cron-interest-accrual" },
    oj: { debit: "A-1450-OJ-AR-OVERDUE", credit: "I-4400-OJ-INTEREST-INC", reasoning: "cron-interest-accrual" },
    gd: { debit: "A-1450-GD-AR-OVERDUE", credit: "I-4400-GD-INTEREST-INC", reasoning: "cron-interest-accrual" },
  },
  "fx-gain": {
    br: { debit: "",                  credit: "I-4500-FX-GAIN",    reasoning: "cron-fx-revaluation" },
    oj: { debit: "",                  credit: "I-4500-OJ-FX-GAIN", reasoning: "cron-fx-revaluation" },
    gd: { debit: "",                  credit: "I-4500-GD-FX-GAIN", reasoning: "cron-fx-revaluation" },
  },
  "fx-loss": {
    br: { debit: "E-5400-FX-LOSS",    credit: "", reasoning: "cron-fx-revaluation" },
    oj: { debit: "E-5400-OJ-FX-LOSS", credit: "", reasoning: "cron-fx-revaluation" },
    gd: { debit: "E-5400-GD-FX-LOSS", credit: "", reasoning: "cron-fx-revaluation" },
  },
};

/* ─── Public API ─── */

/** Pair for a document commit cascade — null if the subtype has no
 *  P&L impact (delivery notes, valuations, etc.) */
export function glForDocument(subtype: string, entity: CascadeEntity): Pair | null {
  switch (subtype) {
    case "SI":
      return DOC_GL.sale[entity];
    case "PI":
    case "PS":
      return DOC_GL.purchase[entity];
    case "CO":
      return DOC_GL["memo-out"][entity];
    case "CI":
      return DOC_GL["memo-in"][entity];
    case "WF":
      return DOC_GL["write-off"][entity];
    case "CN":
      return DOC_GL["credit-note"][entity];
    case "SCN":
      /* Supplier Credit Note — reverses a purchase (Dr AP / Cr Inventory).
         The purchases-side mirror of CN; must NEVER route through the sales
         credit-note pair. */
      return DOC_GL["purchase-credit-note"][entity];
    /* Paperwork-only / physical-only / non-binding quotes — no GL impact.
       PF (pro forma) is a quote: no revenue / AR posts until it converts to a
       real SI. (Decision: Ben 2026-05-21 — a pro forma shouldn't post to the
       books, the same reason it no longer moves stock.) */
    case "PF":
    case "DN":
    case "RN":
    case "SS":
    case "VR":
    case "ST":
    case "WO":
    case "PR":
    case "BQ":
      return null;
    default:
      return null;
  }
}

/** COGS pair for a SALE commit — the second leg the sale cascade fires (at
 *  COST, alongside the revenue pair which posts at sale value). Expenses the
 *  cost of goods AND relieves the asset they came from:
 *    • fromMemo=true  (the SI descends from a consignment CO): credit the
 *      memo-out asset — clears the position the CO opened. Dr COGS / Cr MEMO-OUT.
 *    • fromMemo=false (goods sold from inventory): credit inventory.
 *      Dr COGS / Cr INV.
 *  Reuses the entity-specific E-5100 COGS codes (the write-off block) + the
 *  MEMO-OUT / INV codes, so there is one source of truth per entity. */
export function glForDocCogs(entity: CascadeEntity, fromMemo: boolean): Pair {
  const cogsDebit = DOC_GL["write-off"][entity].debit; // E-5100-*-COGS-*
  const credit = fromMemo
    ? DOC_GL["memo-out"][entity].debit // A-1600-*-MEMO-OUT — clear the memo asset
    : DOC_GL["write-off"][entity].credit; // A-1500-*-INV — relieve inventory
  return {
    debit: cogsDebit,
    credit,
    reasoning: fromMemo ? "sale-cogs-from-memo" : "sale-cogs-from-inventory",
  };
}

const CAPITALIZE_SERVICES = new Set([
  "polishing", "lab", "treatment", "inscription", "boiling", "study",
]);

const EXPENSE_SERVICES = new Set([
  "resize", "repair", "clean", "engrave", "appraise", "restring", "custom",
]);

/** Pair for a work-order completion cascade — null if the service type
 *  isn't recognized. */
export function glForWorkOrder(serviceType: string, entity: CascadeEntity): Pair | null {
  if (CAPITALIZE_SERVICES.has(serviceType)) {
    const pair = WO_GL.capitalize[entity];
    return { ...pair, reasoning: `wo-capitalize-${serviceType}` };
  }
  if (EXPENSE_SERVICES.has(serviceType)) {
    const pair = WO_GL.expense[entity];
    return { ...pair, reasoning: `wo-expense-${serviceType}` };
  }
  return null;
}

/* ─── Metal stock → books (metalCascade, 2026-07-06) ───
 * The metal gram-ledger's value-bearing INTERNAL events, posted to the GL.
 * Metal is OJ-only (no BR/GD metal stock), so these are OJ codes and
 * `glForMetal` returns null for br/gd. Cost basis (the txn's own totalValue),
 * never spot. PURCHASE + raw-SALE are deliberately absent: they can also post
 * via the PI/SI document cascade, so routing them here too would double-count
 * (brief: metals-books-integration-2026-07-06 §"#1 correctness risk"). */
export type MetalRole =
  | "casting-loss"      // waste — melt loss → its own P&L expense line (E-5150)
  | "consume-to-piece"  // consume — metal into a piece (asset → asset; COGS on sale)
  | "weigh-shrinkage"   // adjust (−), non-opening — count/correction variance → METAL-VARIANCE (NOT casting loss)
  | "weigh-gain"        // adjust (+), non-opening — count/correction variance gain → metal gain
  | "opening-gain"      // adjust (+), refType 'opening' — go-live safe count above book → EQUITY, never P&L
  | "opening-shrink"    // adjust (−), refType 'opening' — go-live safe count below book → EQUITY, never P&L
  | "scrap-return";     // scrap_return — sprue/scrap back to stock (reverses loss)

const METAL_GL: Record<MetalRole, Pair> = {
  "casting-loss":     { debit: "E-5150-OJ-CASTING-LOSS",    credit: "A-1520-OJ-INV-METALS",     reasoning: "metal-casting-loss" },
  "consume-to-piece": { debit: "A-1500-OJ-INV-JEWELS",      credit: "A-1520-OJ-INV-METALS",     reasoning: "metal-consume-to-piece" },
  // A count/correction shortfall is an inventory VARIANCE, not casting melt loss —
  // its own P&L line so the casting-loss figure stays true to actual melt loss.
  "weigh-shrinkage":  { debit: "E-5155-OJ-METAL-VARIANCE",  credit: "A-1520-OJ-INV-METALS",     reasoning: "metal-weigh-shrinkage" },
  "weigh-gain":       { debit: "A-1520-OJ-INV-METALS",      credit: "I-4600-OJ-METAL-GAIN",     reasoning: "metal-weigh-gain" },
  // The OPENING safe count sets the book's starting position — an EQUITY event
  // (opening-balance equity), never income/expense. Posting it to the P&L would
  // book the entire opening inventory as day-one profit.
  "opening-gain":     { debit: "A-1520-OJ-INV-METALS",      credit: "Eq-3300-OJ-OPENING-BAL",   reasoning: "metal-opening-balance" },
  "opening-shrink":   { debit: "Eq-3300-OJ-OPENING-BAL",    credit: "A-1520-OJ-INV-METALS",     reasoning: "metal-opening-balance" },
  "scrap-return":     { debit: "A-1520-OJ-INV-METALS",      credit: "E-5150-OJ-CASTING-LOSS",   reasoning: "metal-scrap-return" },
};

/** GL pair for a metal-ledger internal event. Metal is OJ-only — returns null
 *  for br/gd. Purchase + raw-sale are intentionally NOT a role here (they post
 *  via the document cascade; posting them here too would double-count). */
export function glForMetal(role: MetalRole, entity: CascadeEntity): Pair | null {
  if (entity !== "oj") return null;
  return METAL_GL[role] ?? null;
}

/** Pair for nightly interest accrual on overdue AR. */
export function glForInterestAccrual(entity: CascadeEntity): Pair {
  return CRON_GL["interest-accrual"][entity];
}

/** Pair for nightly FX revaluation. Caller chooses gain or loss based
 *  on the delta. One side is the bank/cash account (entity-specific),
 *  the other is the entity's FX gain/loss account (now seeded for all
 *  three entities by migration 0035 — no more BR-consolidated FX). */
export function glForFxRevaluation(
  entity: CascadeEntity,
  isGain: boolean,
  bankAccountCode: string,
): Pair {
  if (isGain) {
    const { credit } = CRON_GL["fx-gain"][entity];
    return { debit: bankAccountCode, credit, reasoning: "cron-fx-revaluation" };
  }
  const { debit } = CRON_GL["fx-loss"][entity];
  return { debit, credit: bankAccountCode, reasoning: "cron-fx-revaluation" };
}

/** AR-trade accounts to scan for overdue interest accrual. Returns
 *  both trade and overdue buckets for the entity. Used by cron interest
 *  preview to find the right buckets to scan — previously hardcoded BR
 *  codes, so OJ + GD interest accrual found zero entries. */
export function arAccountsForEntity(entity: CascadeEntity): string[] {
  const map: Record<CascadeEntity, string[]> = {
    br: ["A-1400-AR-TRADE",    "A-1450-AR-OVERDUE"],
    oj: ["A-1400-OJ-AR-TRADE", "A-1450-OJ-AR-OVERDUE"],
    gd: ["A-1400-GD-AR-TRADE", "A-1450-GD-AR-OVERDUE"],
  };
  return map[entity];
}

/** AR-overdue account for an entity — where interest accrual debits land.
 *  The accrual engine also reads it back to classify prior interest
 *  postings (they are "already posted", never principal to charge on). */
export function arOverdueAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "A-1450-AR-OVERDUE",
    oj: "A-1450-OJ-AR-OVERDUE",
    gd: "A-1450-GD-AR-OVERDUE",
  };
  return map[entity];
}

/** All AP-trade GL accounts for an entity. Symmetric helper to
 *  arAccountsForEntity — used by AR/AP aging surfaces that scan
 *  the universal entries table for outstanding payables per entity. */
export function apAccountsForEntity(entity: CascadeEntity): string[] {
  const map: Record<CascadeEntity, string[]> = {
    br: ["L-2100-AP-TRADE"],
    oj: ["L-2100-OJ-AP-TRADE"],
    gd: ["L-2100-GD-AP-TRADE"],
  };
  return map[entity];
}

/** Cash GL account for a given entity + currency. Used by CashLedger
 *  to assign the right cash account when an operator records a cash
 *  movement. Was previously a global `cashGlForCurrency` that always
 *  returned BR's codes. */
export function cashAccountForEntity(entity: CascadeEntity, currency: string): string {
  const map: Record<CascadeEntity, Record<string, string>> = {
    br: {
      USD: "A-1100-CASH-USD",
      EUR: "A-1110-CASH-EUR",
      GBP: "A-1120-CASH-GBP",
    },
    oj: {
      EUR: "A-1110-OJ-CASH-EUR",
      USD: "A-1110-OJ-CASH-EUR", // OJ books in EUR; USD movement = converted at receipt
      GBP: "A-1110-OJ-CASH-EUR",
    },
    gd: {
      EUR: "A-1110-GD-CASH-EUR",
      USD: "A-1110-GD-CASH-EUR",
      GBP: "A-1110-GD-CASH-EUR",
    },
  };
  return map[entity][currency] ?? map[entity].EUR ?? "A-1110-CASH-EUR";
}

/** Wages & Salaries expense account per entity. Seeded by migration
 *  0052_payroll.sql (E-5650-*-WAGES) — sits between Office/Admin (5600)
 *  and Rent (5700) in the operating-expense block. Used by the payroll
 *  pay-run posting so salaried + freelancer pay lands on the bearing
 *  entity's own books, never BR-consolidated. */
export function wagesAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "E-5650-WAGES",
    oj: "E-5650-OJ-WAGES",
    gd: "E-5650-GD-WAGES",
  };
  return map[entity];
}

/** GL pair for a payroll pay-run line: debit Wages & Salaries (expense),
 *  credit the bearing entity's cash account in its currency. Mirrors the
 *  hand-typed "debit Wages & Salaries / credit Cash in Bank" entry Ben
 *  posts today, now routed through the single GL source. */
export function glForPayroll(
  entity: CascadeEntity,
  currency: string,
): Pair {
  return {
    debit: wagesAccountForEntity(entity),
    credit: cashAccountForEntity(entity, currency),
    reasoning: "payroll-pay-run",
  };
}

/** AR-trade account for a single entity (one code, the primary trade
 *  bucket). Used when a cash receipt or crypto inflow needs the
 *  counterpart AR code. */
export function arTradeAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "A-1400-AR-TRADE",
    oj: "A-1400-OJ-AR-TRADE",
    gd: "A-1400-GD-AR-TRADE",
  };
  return map[entity];
}

/** AP-trade account for a single entity. Used as a counterpart for cash
 *  payouts and crypto outflows. */
export function apTradeAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "L-2100-AP-TRADE",
    oj: "L-2100-OJ-AP-TRADE",
    gd: "L-2100-GD-AP-TRADE",
  };
  return map[entity];
}

/** Per-entity bank account for FX revaluation. Currency-keyed because
 *  FX impact depends on which native-currency balance we're revaluing. */
export function bankAccountForFx(entity: CascadeEntity, currency: string): string {
  const map: Record<CascadeEntity, Record<string, string>> = {
    br: {
      EUR: "A-1210-BANK-EUR-KBC",
      GBP: "A-1120-CASH-GBP",
      AED: "A-1100-CASH-USD", // no AED account; fall back
    },
    oj: {
      EUR: "A-1210-OJ-BANK-EUR-ING",
      GBP: "A-1110-OJ-CASH-EUR",
      AED: "A-1110-OJ-CASH-EUR",
    },
    gd: {
      EUR: "A-1210-GD-BANK-EUR-BNP",
      GBP: "A-1110-GD-CASH-EUR",
      AED: "A-1110-GD-CASH-EUR",
    },
  };
  return map[entity][currency] ?? "E-5600-OFFICE-ADMIN";
}

/** Suspense account for unmatched / unclassified entries (bank-statement
 *  import lines without a counterpart, reconciliation orphans waiting on
 *  operator triage, etc.). One per entity in the entity's base currency
 *  — seeded by migration 0073. Using this account makes the round-trip
 *  recoverable: import lands here, operator reclassifies later, the
 *  paired entry moves the value to its real account.
 *
 *  Don't use Suspense as a fallback in cascades — those should fail
 *  loudly (cascade-failures-hit-the-activity-log pattern) rather than
 *  silently bury value here. Suspense is only for *intentional*
 *  unclassified-pending-triage scenarios. */
export function suspenseAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "A-1190-SUSPENSE-USD",
    oj: "A-1190-OJ-SUSPENSE-EUR",
    gd: "A-1190-GD-SUSPENSE-EUR",
  };
  return map[entity];
}

/* ─── Import + commission account helpers (migration 0141, 2026-06-17) ─────────
 * Resolvers the ledger importer (accountImportMap) and the commission event
 * (recordCommission) share, so col-D mapping and the forward-going commission
 * action post into the SAME entity-scoped accounts. Kept here — this module is
 * the single source of truth for which GL code each (role, entity) hits. */

/** Bank account for an entity + currency — the symmetric partner to
 *  cashAccountForEntity. BR keeps separate USD / EUR bank accounts; OJ + GD
 *  book in EUR, so any currency routes to their one EUR bank. Used by the
 *  importer (A102 "Bank" rows) and commission settlement. */
export function bankAccountForEntity(entity: CascadeEntity, currency: string): string {
  const map: Record<CascadeEntity, Record<string, string>> = {
    br: {
      USD: "A-1200-BANK-USD-BNP",
      EUR: "A-1210-BANK-EUR-KBC",
      GBP: "A-1210-BANK-EUR-KBC", // no GBP bank account; KBC EUR is the default book
    },
    oj: {
      EUR: "A-1210-OJ-BANK-EUR-ING",
      USD: "A-1210-OJ-BANK-EUR-ING", // OJ books EUR
      GBP: "A-1210-OJ-BANK-EUR-ING",
    },
    gd: {
      EUR: "A-1210-GD-BANK-EUR-BNP",
      USD: "A-1210-GD-BANK-EUR-BNP",
      GBP: "A-1210-GD-BANK-EUR-BNP",
    },
  };
  return map[entity][currency] ?? map[entity].EUR;
}

/** Which currencies each entity actually HOLDS a bank account in. A receipt in
 *  any other currency has no matching bank, so it settles in the currency-
 *  correct CASH account instead of silently misfiling into a foreign-currency
 *  bank. (BR banks USD + EUR; a GBP receipt keeps its GBP cash bucket. OJ + GD
 *  bank only in EUR — they book EUR, so a foreign receipt converts into that
 *  single bank, mirroring how cashAccountForEntity already folds them to EUR.) */
const ENTITY_BANK_CURRENCIES: Record<CascadeEntity, string[]> = {
  br: ["USD", "EUR"],
  oj: ["EUR"],
  gd: ["EUR"],
};

/** The account a document RECEIPT/PAYMENT settles through. Invoice money moves
 *  by bank transfer, and bank entries are what reconciliation matches against a
 *  statement — so it settles through the entity's bank by default. But only when
 *  a real bank exists for the money's currency: a single-bank entity (OJ/GD, EUR)
 *  converts every receipt into that bank; a multi-bank entity (BR) that has no
 *  bank in the receipt currency (a GBP receipt) keeps it in the currency-correct
 *  cash account rather than distorting a EUR bank it doesn't belong to. A genuine
 *  cash-in-hand receipt is booked to cash explicitly by the caller. */
export function settlementAccountForReceipt(entity: CascadeEntity, currency: string): string {
  const bankCurrencies = ENTITY_BANK_CURRENCIES[entity];
  if (bankCurrencies.includes(currency)) return bankAccountForEntity(entity, currency);
  if (bankCurrencies.length === 1) return bankAccountForEntity(entity, bankCurrencies[0]);
  return cashAccountForEntity(entity, currency);
}

/** Crypto wallet asset (A099 USDT rows). Seeded by 0141. */
export function cryptoAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "A-1150-CRYPTO-USDT",
    oj: "A-1150-OJ-CRYPTO-USDT",
    gd: "A-1150-GD-CRYPTO-USDT",
  };
  return map[entity];
}

/** Commission INCOME — when we earn a commission (A104 charge, Q2 IN). BR's
 *  I-4300 ships in 0017; OJ/GD variants in 0141. */
export function commissionIncomeAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "I-4300-COMMISSION",
    oj: "I-4300-OJ-COMMISSION",
    gd: "I-4300-GD-COMMISSION",
  };
  return map[entity];
}

/** Commission EXPENSE — when we pay a broker (Q2 OUT accrue debit). Seeded 0141.
 *  E-5750, NOT 5700 (5700 is GD Rent). */
export function commissionExpenseAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "E-5750-COMMISSION-EXP",
    oj: "E-5750-OJ-COMMISSION-EXP",
    gd: "E-5750-GD-COMMISSION-EXP",
  };
  return map[entity];
}

/** Commission PAYABLE — the liability we accrue when we owe a broker (Q2 OUT
 *  accrue credit, cleared on pay). Seeded 0141. */
export function commissionPayableAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "L-2600-COMMISSION-PAY",
    oj: "L-2600-OJ-COMMISSION-PAY",
    gd: "L-2600-GD-COMMISSION-PAY",
  };
  return map[entity];
}

/** Bank fees / charges (A200 rows). E-5200 — exists for all three (0017/0028). */
export function bankFeesAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "E-5200-BANK-FEES",
    oj: "E-5200-OJ-BANK-FEES",
    gd: "E-5200-GD-BANK-FEES",
  };
  return map[entity];
}

/** Shipping / transport recharge (A218 rows). Seeded 0141. The recharge credits
 *  this expense, netting the freight we fronted on the client's behalf. */
export function shippingExpenseAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "E-5800-SHIPPING",
    oj: "E-5800-OJ-SHIPPING",
    gd: "E-5800-GD-SHIPPING",
  };
  return map[entity];
}

/** Lab / certification fees (D306 Lab GIA, plus HRD/IGI by keyword). Seeded 0141. */
export function labFeesAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "E-5900-LAB-FEES",
    oj: "E-5900-OJ-LAB-FEES",
    gd: "E-5900-GD-LAB-FEES",
  };
  return map[entity];
}

/* ─── Auction settlement account helpers (migration 0145, 2026-06-18) ──────────
 * The auction-settlement booking (src/logic/utils/auction-booking.ts) routes the
 * three booking moments per sold lot through these resolvers, so the JE codes are
 * single-sourced here like every other cascade. Auctions are single-tenant OJ, but
 * the per-entity maps stay uniform with the rest of this module. */

/** Consignor Payable — the NET we owe a consignor after settlement (liability,
 *  cleared when we pay them out). New L-2700, seeded 0145. */
export function consignorPayableAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "L-2700-CONSIGNOR-PAY",
    oj: "L-2700-OJ-CONSIGNOR-PAY",
    gd: "L-2700-GD-CONSIGNOR-PAY",
  };
  return map[entity];
}

/** Consignor Clearing — holds the GROSS hammer of a consignment lot between the
 *  buyer's payment and the consignor settlement; nets to zero per consignor once
 *  settled (the hammer isn't our revenue — only buyer premium + commission are).
 *  New L-2710, seeded 0145. */
export function consignorClearingAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "L-2710-CONSIGNOR-CLEARING",
    oj: "L-2710-OJ-CONSIGNOR-CLEARING",
    gd: "L-2710-GD-CONSIGNOR-CLEARING",
  };
  return map[entity];
}

/** VAT Payable — output VAT on the buyer's premium (EU margin scheme: VAT on the
 *  premium only). L-2300, seeded 0028. */
export function vatPayableAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "L-2300-VAT-PAY",
    oj: "L-2300-OJ-VAT-PAY",
    gd: "L-2300-GD-VAT-PAY",
  };
  return map[entity];
}

/** VAT Receivable — deductible INPUT VAT on a purchase. A-1450, seeded
 *  20260726270000. The asset counterpart to vatPayableAccountForEntity: without
 *  it a purchase capitalised its VAT into stock cost and no VAT return could be
 *  derived from the ledger. */
export function vatReceivableAccountForEntity(entity: CascadeEntity): string {
  const map: Record<CascadeEntity, string> = {
    br: "A-1450-VAT-REC",
    oj: "A-1450-OJ-VAT-REC",
    gd: "A-1450-GD-VAT-REC",
  };
  return map[entity];
}

/** The VAT reclassification pair for a committed document, or null when the
 *  subtype carries no VAT consequence (memo movements, write-offs, pro formas).
 *
 *  WHY A SECOND PAIR, NOT A THIRD LEG: the ledger models entries as balanced
 *  PAIRS. Correct VAT accounting for a sale is a three-line entry
 *  (Dr AR gross / Cr Sales net / Cr VAT vat). We express it as the untouched
 *  gross pair plus a reclass pair that moves the VAT portion off the income /
 *  inventory account:
 *
 *    sale       Dr Sales(vat)  / Cr VAT-Payable(vat)     → Sales nets down, VAT owed appears
 *    purchase   Dr VAT-Rec(vat)/ Cr Inventory(vat)       → stock cost nets down, VAT reclaimable appears
 *    CN         Dr VAT-Payable / Cr Sales                → exact mirror of the sale
 *    SCN        Dr Inventory   / Cr VAT-Receivable       → exact mirror of the purchase
 *
 *  The gross pair is left byte-identical, so this change cannot alter AR, AP or
 *  any existing balance other than by removing VAT from the two accounts that
 *  should never have carried it.
 *
 *  REGIMES ARE ALREADY HANDLED UPSTREAM: the caller only fires this when the
 *  document's own vatAmount is > 0. Reverse-charge (intra-eu-rc), export and
 *  zero-rated docs carry vatAmount 0 and therefore post no VAT leg at all —
 *  which is exactly right, since the recipient self-accounts. Margin-scheme docs
 *  carry VAT computed on the margin only, and that is the amount reclassified. */
export function vatLegForDocument(subtype: string, entity: CascadeEntity): Pair | null {
  switch (subtype) {
    case "SI":
      return {
        debit: DOC_GL.sale[entity].credit, // take it back out of revenue
        credit: vatPayableAccountForEntity(entity),
        reasoning: "sale-vat-reclass",
      };
    case "PI":
      return {
        debit: vatReceivableAccountForEntity(entity),
        credit: DOC_GL.purchase[entity].debit, // take it back out of inventory
        reasoning: "purchase-vat-reclass",
      };
    /* PS is NOT here, deliberately (round 2, 2026-07-26). A Purchase Slip is
       the informal capture of goods received when the supplier has not invoiced
       us yet — "supplier invoices later" is its whole definition. Booking input
       VAT off it deducted tax with no deductible document behind it, and if the
       supplier's invoice ever arrived as a PI the same VAT would be deducted a
       second time.
       VERIFIED AT SOURCE before removing it: there is no PS→PI flow in the app.
       "Convert to PI" is gated on CI only (Documents.tsx), PS's status flow is
       Draft → Received → Reviewed → Filed with no matched/closed transition,
       and by design (documents-section.md) a slip closes against the seller's
       OWN invoice filed externally — no SPRKS document is minted. So today a
       PS-flow purchase books NO input VAT at all. That is the honest gap: it is
       a missing PI-side flow, not a slip that should carry the deduction. A
       slip is not a deductible document. */
    case "CN":
      return {
        debit: vatPayableAccountForEntity(entity),
        credit: DOC_GL["credit-note"][entity].debit, // the sales account it debited
        reasoning: "credit-note-vat-reclass",
      };
    case "SCN":
      return {
        debit: DOC_GL["purchase-credit-note"][entity].credit, // the inventory account it credited
        credit: vatReceivableAccountForEntity(entity),
        reasoning: "purchase-credit-note-vat-reclass",
      };
    /* CO / CI are memo movements, WF is a write-off, PF posts nothing at all —
       none of them is a taxable supply, so none carries a VAT leg. */
    default:
      return null;
  }
}

/** Sales account for an OWN-STOCK auction lot's hammer (the lot is ours, so the
 *  hammer IS our revenue — unlike a consignment lot, whose hammer goes to clearing).
 *  Reuses the sale-cascade revenue code (I-4100 jewels). */
export function auctionSalesAccountForEntity(entity: CascadeEntity): string {
  return DOC_GL.sale[entity].credit;
}

/* ═══ Intercompany transfer pricing + VAT (per-entity-pair settings) ═══
   Contract: src/docs/briefs/intercompany-stone-transfer-contract.md §2.

   A BR stone sold into an OJ piece is a real inter-company SALE → an SI/PI pair.
   The transfer price + VAT are a per-ordered-pair SETTING (Ife 2026-07-17,
   "make it a setting (both)"), never hardcoded. This module owns the defaults +
   the money math both the SI/PI creator and the monitor agent read.

   Territory: accounting = Ben + Claude full-stack.

   **Ben decided the defaults on 2026-07-26**, verbatim: *"put a default 10% margin
   but make that we have the possiblity to change that … and BR→OJ (wihtin belgium
   adds 21%) and BR→GD dose not add vat its a intra cominitare eu transaction ex vat
   (belgium to france) but we add 5% cost as default which can be waved or changed
   as the one br → oj."* That replaced Ife's earlier at-cost/21%-everywhere default
   table. Every number here is a DEFAULT the operator can change or waive per pair
   in Settings → Carats → Company transfers, or waive once at the moment of use. */

import type { DocEntity, DocumentLineItem, DocCurrency } from "@/data/documents";
import { vatRates } from "@/data/accounting";

export type PricingBasis = "at-cost" | "at-margin";
/** `standard` charges the pair's rate. `intra-eu` is a cross-border EU B2B supply:
    exempt at 0% with the recipient self-accounting (reverse charge) — the correct
    treatment BE→FR, and legally NOT the same thing as `none`. `none` stays for a
    genuine domestic intra-group move that carries no VAT at all. */
export type VatMode = "standard" | "none" | "intra-eu";

export interface IntercompanyPairConfig {
  /** at-cost = landed cost only; at-margin = source books `marginPct` on top. */
  pricingBasis: PricingBasis;
  /** margin over cost when at-margin (e.g. 0.1 = 10%). Ignored at-cost. */
  marginPct?: number;
  /** how VAT is treated on this ordered pair. */
  vatMode: VatMode;
  /** rate applied when vatMode = "standard"; 0 for `intra-eu` and `none`. */
  vatRate: number;
}

/** Waiving a margin means EXACTLY zero, never "no margin set" — a missing margin
    is indistinguishable from a missing cost to the completeness monitor. */
export const WAIVED_MARGIN = 0;

/** A margin is usable only if it is a finite number at or above zero. Anything
    else (NaN, Infinity, negative, a string that slipped through) is refused rather
    than silently treated as zero — an intercompany price is money. */
export function isValidMarginPct(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** Ordered-pair key: `${source}->${dest}` (e.g. "br->oj"). */
export type PairKey = `${DocEntity}->${DocEntity}`;
export const pairKey = (source: DocEntity, dest: DocEntity): PairKey => `${source}->${dest}`;

/* Default per-pair config — BEN'S CALL, 2026-07-26 (supersedes Ife's 2026-07-17
   at-cost/21% table and goods-intake-outtake.md §23.5).

   br→oj  SampleTradingCo → SampleJewelryCo · Antwerp → Antwerp · 10% margin + 21% Belgian VAT
          Both are Belgian, so it is an ordinary domestic supply.
   br→gd  SampleTradingCo → SampleRetailCo   · Antwerp → Paris   ·  5% margin + intra-EU, 0%
   oj→gd  SampleJewelryCo  → SampleRetailCo   · Antwerp → Paris   ·  5% margin + intra-EU, 0%
          Cross-border EU B2B: exempt, SampleRetailCo self-accounts (reverse charge).

   NOTE — oj→gd is INFERRED. Ben answered for br→oj and br→gd; oj→gd is the same
   country pair as br→gd (Belgium → France) so it takes the same 5% + intra-EU
   treatment. Flagged in the handoff for him to confirm or change in Settings. */
export const DEFAULT_INTERCOMPANY_CONFIG: Record<string, IntercompanyPairConfig> = {
  "br->oj": { pricingBasis: "at-margin", marginPct: 0.10, vatMode: "standard", vatRate: 0.21 },
  "br->gd": { pricingBasis: "at-margin", marginPct: 0.05, vatMode: "intra-eu", vatRate: 0 },
  "oj->gd": { pricingBasis: "at-margin", marginPct: 0.05, vatMode: "intra-eu", vatRate: 0 },
};

/** The at-cost/no-VAT fallback for any pair not in the table (a safe intra-group
    default that books nothing extra). */
export const FALLBACK_CONFIG: IntercompanyPairConfig = {
  pricingBasis: "at-cost",
  vatMode: "none",
  vatRate: 0,
};

/* ─────────── the operator's saved per-pair edits ─────────── */

/** Override store key for a pair. Namespaced `interco:` inside the shared
    `pricing_overrides` store (2026-07-26) rather than a table of its own: that
    store already has RLS, a hydrate path in `useOperations`, realtime, and a
    localStorage fallback, and its own readers key off their own prefixes
    (`base:` / `profile:` / `worktype:` / `client:`) so they ignore ours. A separate
    module with its own cache would NOT be hydrated by `useOperations` and would
    silently fall back to localStorage for a signed-in operator — the exact trap the
    pre-build spar caught. */
export const intercoOverrideKey = (source: DocEntity, dest: DocEntity): string =>
  `interco:${pairKey(source, dest)}`;

/** What an operator may change per pair. Everything optional — a saved row patches
    only what was edited, and anything absent falls back to Ben's default. */
export type IntercompanyPairOverride = Partial<IntercompanyPairConfig>;

/** Fold a saved patch over the default, dropping anything unusable. A stored margin
    that is negative or not a number is IGNORED rather than applied — a corrupt row
    must never price a document. */
export function applyPairOverride(
  base: IntercompanyPairConfig,
  patch: IntercompanyPairOverride | undefined,
): IntercompanyPairConfig {
  if (!patch) return base;
  const next: IntercompanyPairConfig = { ...base };
  if (patch.pricingBasis === "at-cost" || patch.pricingBasis === "at-margin") {
    next.pricingBasis = patch.pricingBasis;
  }
  if (isValidMarginPct(patch.marginPct)) next.marginPct = patch.marginPct;
  if (patch.vatMode === "standard" || patch.vatMode === "none" || patch.vatMode === "intra-eu") {
    next.vatMode = patch.vatMode;
  }
  if (typeof patch.vatRate === "number" && Number.isFinite(patch.vatRate) && patch.vatRate >= 0) {
    next.vatRate = patch.vatRate;
  }
  /* A zero-rated mode can never carry a live rate — a stale 21% left behind by a
     mode switch would print VAT on an exempt supply. */
  if (next.vatMode !== "standard") next.vatRate = 0;
  return next;
}

/** Resolve the config for a pair. `overrides` is the operator's saved Settings
    (§6) when present; falls back to the default table, then the safe fallback. */
export function configForPair(
  source: DocEntity,
  dest: DocEntity,
  overrides?: Record<string, IntercompanyPairConfig>,
): IntercompanyPairConfig {
  const key = pairKey(source, dest);
  /* A caller-supplied config wins whole (that's how a moment-of-use waiver is
     passed); otherwise Ben's default, folded with whatever is saved in Settings. */
  if (overrides?.[key]) return overrides[key];
  const base = DEFAULT_INTERCOMPANY_CONFIG[key] ?? FALLBACK_CONFIG;
  return applyPairOverride(base, readSavedPairOverride(source, dest));
}

/** The pair's default before any operator edit — what "Reset" restores, and what
    Settings shows next to a changed value so the edit is visible as an edit. */
export function defaultConfigForPair(source: DocEntity, dest: DocEntity): IntercompanyPairConfig {
  return DEFAULT_INTERCOMPANY_CONFIG[pairKey(source, dest)] ?? FALLBACK_CONFIG;
}

/* Read the saved patch through the shared override store. Imported lazily inside
   the function (not at module scope) because this module is pulled into pure-logic
   unit tests + the monitor, and the override store is a "use client" module that
   touches window/localStorage — a top-level import would drag the browser world
   into a Node test run. Sync + cheap: the store keeps its rows in memory. */
function readSavedPairOverride(
  source: DocEntity,
  dest: DocEntity,
): IntercompanyPairOverride | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    const mod = require("@/data/pricing-overrides") as {
      getPricingOverride: <T>(k: string) => Partial<T> | undefined;
      pricingOverridesReady: () => boolean;
    };
    /* Not settled yet = we do NOT know the saved terms. Returning undefined here
       would price at the DEFAULT and snapshot that onto a document that then never
       self-corrects — so callers must ask `intercompanyTermsReady()` first and hold
       off. This read stays honest by simply not inventing an answer. */
    if (!mod.pricingOverridesReady()) return undefined;
    return mod.getPricingOverride<IntercompanyPairConfig>(intercoOverrideKey(source, dest));
  } catch {
    return undefined;
  }
}

/** Whether the saved per-pair terms are actually known yet. A surface that is about
    to CREATE money paper must check this and wait: during the sign-in bootstrap the
    server's rows have not arrived, and pricing then would bake the default into a
    document even though the operator had waived or changed it (review gate
    2026-07-26). Always true when there is no backend to wait for. */
export function intercompanyTermsReady(): boolean {
  if (typeof window === "undefined") return true;
  try {
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    const mod = require("@/data/pricing-overrides") as { pricingOverridesReady: () => boolean };
    return mod.pricingOverridesReady();
  } catch {
    return true;
  }
}

/** True when the terms fetch DEFINITIVELY failed. Not-ready comes in two kinds
    that demand different words to the operator: "still loading" (wait a beat)
    and "could not load" (reloading is the fix; pricing stays refused either
    way). Surfaces that toast on !ready should ask this to pick the message. */
export function intercompanyTermsFailed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    const mod = require("@/data/pricing-overrides") as {
      pricingOverridesHydrationFailed?: () => boolean;
    };
    return mod.pricingOverridesHydrationFailed?.() ?? false;
  } catch {
    return false;
  }
}

/** The transfer price for one line = landed cost (× 1+margin at-margin), rounded
    to 2dp. Cost basis is the stone/parcel record's `unitCost` (source currency).
    Returns null when there is NO cost basis — the caller/monitor must flag it
    (a transfer with no cost basis can't be priced honestly). */
export function transferLineAmount(
  cfg: IntercompanyPairConfig,
  unitCost: number | undefined,
  quantity = 1,
): number | null {
  if (unitCost == null || !Number.isFinite(unitCost)) return null;
  const base = unitCost * (quantity > 0 ? quantity : 1);
  /* An at-margin pair whose margin is absent or not a usable number prices at COST
     rather than guessing — a negative or NaN margin must never reach a document.
     A deliberately WAIVED margin is 0, which lands here as cost too, by design. */
  const margin = cfg.pricingBasis === "at-margin" && isValidMarginPct(cfg.marginPct) ? cfg.marginPct : 0;
  const withMargin = base * (1 + margin);
  return Math.round(withMargin * 100) / 100;
}

export interface PriceAndVat {
  subtotal: number;
  vatRegime: "standard" | "intra-eu-rc";
  vatRate: number;
  vatAmount: number;
  amountNum: number;
  amountCurrency: DocCurrency;
  vatNote?: string;
}

/** The app's own legal mention for an intra-EU reverse-charge supply issued BY this
    entity — read from the live VAT-rate table rather than restated here, so the
    wording on an intercompany invoice can never drift from a customer one (BR/OJ
    print the Dutch/English mention, GD the French). */
function intraEuLegalNote(source: DocEntity): string | undefined {
  return vatRates.find((v) => v.entity === source && v.regime === "intra-eu-rc")?.legalNote;
}

/** Doc-level money for a transfer: subtotal → VAT → grand total, per the pair
    config.
    - `standard` → the pair's rate, regime "standard".
    - `intra-eu` → 0%, regime **"intra-eu-rc"** so every downstream money band and
      invoice renderer already treats it as zero-rated, carrying the correct
      Art. 138 mention. NOT "standard at 0%", which would print a 0% VAT line on a
      supply that is legally exempt with the recipient self-accounting.
    - `none`     → 0%, regime "standard", the domestic intra-group note. */
export function priceAndVat(
  cfg: IntercompanyPairConfig,
  subtotal: number,
  currency: DocCurrency,
  /** Source entity — only needed to pick the right language for the EU mention. */
  source?: DocEntity,
): PriceAndVat {
  const rate = cfg.vatMode === "standard" ? cfg.vatRate : 0;
  const vatAmount = Math.round(subtotal * rate * 100) / 100;
  const amountNum = Math.round((subtotal + vatAmount) * 100) / 100;
  const intraEu = cfg.vatMode === "intra-eu";
  return {
    subtotal,
    vatRegime: intraEu ? "intra-eu-rc" : "standard",
    vatRate: rate,
    vatAmount,
    amountNum,
    amountCurrency: currency,
    vatNote: intraEu
      ? (source ? intraEuLegalNote(source) : undefined) ??
        "Intra-Community supply — VAT to be accounted by the recipient under Art. 138 VAT Directive 2006/112/EC. Reverse charge — BTW verlegd."
      : cfg.vatMode === "none"
        ? "Intra-group transfer at cost — no VAT (Art. 33 WBTW, related entities)."
        : undefined,
  };
}

/** Plain-English label for a pair's treatment — one source of truth for every
    surface that shows it, so Settings, the invoice and a toast never disagree. */
export function describePairConfig(cfg: IntercompanyPairConfig): {
  price: string;
  vat: string;
} {
  const waived = cfg.pricingBasis === "at-cost" || !cfg.marginPct;
  return {
    price: waived
      ? "At cost — no margin"
      : `Cost + ${Math.round((cfg.marginPct ?? 0) * 1000) / 10}%`,
    vat:
      cfg.vatMode === "standard"
        ? `${Math.round(cfg.vatRate * 100)}% VAT`
        : cfg.vatMode === "intra-eu"
          ? "No VAT — intra-EU supply"
          : "No VAT — intra-group",
  };
}

/** Build a full transfer LINE from a source stone record — copies the complete
    stone spec so the internal invoice is traceable on the cert, and carries the
    cost basis (`unitCost`+`costCurrency`) the monitor + COGS need. The transfer
    `amount`/`pricePerCarat` come from the pair config. Any field the source
    lacks stays undefined for the monitor to flag — never invented. */
export function stoneToTransferLine(
  cfg: IntercompanyPairConfig,
  lineNo: number,
  stone: Partial<DocumentLineItem> & { unitCost?: number; costCurrency?: DocCurrency },
): DocumentLineItem {
  const qty = stone.quantity ?? 1;
  const amount = transferLineAmount(cfg, stone.unitCost, qty) ?? 0;
  const ct = stone.caratWeight;
  const pricePerCarat = ct && ct > 0 ? Math.round((amount / ct) * 100) / 100 : undefined;
  return {
    lineNo,
    description: stone.description ?? "",
    singleId: stone.singleId,
    parcelId: stone.parcelId,
    subParcelId: stone.subParcelId,
    lab: stone.lab,
    reportNo: stone.reportNo,
    shape: stone.shape,
    caratWeight: stone.caratWeight,
    color: stone.color,
    clarity: stone.clarity,
    cut: stone.cut,
    make: stone.make,
    fluorescence: stone.fluorescence,
    synthetic: stone.synthetic,
    quantity: stone.quantity,
    unitCost: stone.unitCost,
    costCurrency: stone.costCurrency,
    pricePerCarat,
    amount,
    currency: (stone.currency ?? stone.costCurrency ?? "USD") as DocCurrency,
    intakeSource: stone.intakeSource ?? "pick-stock",
  };
}

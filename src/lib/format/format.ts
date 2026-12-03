/* ═══ Format — the only place numbers turn into strings in SPRKS ═══

   Every screen, drawer, kanban card, PDF cell, and toast funnels its
   number → string conversion through these functions. Raw .toFixed(),
   .toLocaleString(), and .replace(".", ",") are banned outside this
   directory.

   Why one library and not many: a single locale switch must reflow
   every number on every screen. If 50 sites each .toFixed() their own
   way, the switch is impossible. Centralizing also lets us guarantee
   round-trips with parseNumberLoose — what we render is exactly what
   we parse back. */

import {
  type LocaleConfig,
  type LocaleCustom,
  DEFAULT_LOCALE,
  resolveCustom,
  intlTagFor,
} from "./locale";

/* ─── Helpers ─────────────────────────────────────────────────── */

/** Apply a custom thousands separator to an already-formatted number
    string when the BCP-47 tag's native separator differs. Splits on
    the locale's decimal, then re-inserts the requested thousands. */
function rebuildSeparators(
  s: string,
  fromDecimal: string,
  fromThousands: string,
  toCustom: LocaleCustom,
): string {
  if (fromDecimal === toCustom.decimal && fromThousands === toCustom.thousands) {
    return s;
  }
  /* Split sign / number / decimal-part for safe rebuild. */
  const negative = s.startsWith("-");
  const body = negative ? s.slice(1) : s;
  const [intPart, decPart] = body.split(fromDecimal);
  /* Strip current thousands seps. */
  const cleanInt = intPart.split(fromThousands).join("");
  /* Re-group every 3 from the right. */
  const grouped = toCustom.thousands === ""
    ? cleanInt
    : cleanInt.replace(/\B(?=(\d{3})+(?!\d))/g, toCustom.thousands);
  const out = decPart !== undefined ? `${grouped}${toCustom.decimal}${decPart}` : grouped;
  return negative ? `-${out}` : out;
}

/** Place a currency symbol relative to a number per locale. EU style
    uses a non-breaking space; US style uses no space. */
function placeCurrency(
  number: string,
  symbol: string,
  position: "before" | "after",
): string {
  /* Negative sign sticks to the leading edge regardless of symbol
     position — readers expect "-€1.234,56" not "€-1.234,56". */
  const negative = number.startsWith("-");
  const body = negative ? number.slice(1) : number;
  if (position === "before") {
    return `${negative ? "-" : ""}${symbol}${body}`;
  }
  /* "after" — non-breaking space (U+00A0) so the symbol never wraps to
     a new line away from its amount. */
  return `${negative ? "-" : ""}${body} ${symbol}`;
}

/** A currency this app may carry on a document. The known set gets a glyph;
    anything else (a currency stated on a foreign invoice we keep as-is) is
    accepted and rendered as its ISO code — we never silently coerce or convert
    it. The `(string & {})` keeps literal autocomplete for the known codes while
    still accepting any stated currency. */
export type CurrencyCode = "EUR" | "USD" | "GBP" | "AED" | (string & {});

/* Glyphs for the currencies with a well-known symbol. Anything without one
   (AED, CHF, …) renders as its ISO code, placed AFTER the amount with a space —
   a code reads wrong glued to the front ("$1.234" works, "AED1.234" doesn't). */
const CURRENCY_GLYPH: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };
function symbolFor(currency: string): string {
  return CURRENCY_GLYPH[currency] ?? currency;
}

/** Wrap Intl.NumberFormat so the BCP-47 base produces matching grouping,
    then patch the separators if the user picked a custom mix. */
function intlFormat(
  n: number,
  config: LocaleConfig,
  opts: Intl.NumberFormatOptions,
): string {
  const tag = intlTagFor(config);
  const formatter = new Intl.NumberFormat(tag, opts);
  const raw = formatter.format(n);
  /* Figure out what the Intl tag actually used for decimal + thousands
     by formatting a known sample. Always probe with ≥1 decimal so the
     decimal part appears in formatToParts — with decimals:0 opts the
     decimal part is absent and fromDecimal falls back to ".", which then
     collides with de-DE's "." thousands separator and corrupts integers. */
  const probeOpts: Intl.NumberFormatOptions = {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  };
  const parts = new Intl.NumberFormat(tag, probeOpts).formatToParts(12345.6);
  const fromDecimal = parts.find((p) => p.type === "decimal")?.value ?? ".";
  const fromThousands = parts.find((p) => p.type === "group")?.value ?? ",";
  const custom = resolveCustom(config);
  return rebuildSeparators(raw, fromDecimal, fromThousands, custom);
}

/* ─── Public formatters ───────────────────────────────────────── */

export interface MoneyOpts {
  /** Compact notation — 12,5 K / 1,2 M / 382 K. Falsy = full digits. */
  compact?: boolean;
  /** Default 2 for currency; explicit 0 used for whole-number summaries. */
  decimals?: 0 | 2;
  /** Force the locale rather than reading from storage. Used by PDF
      renderers that target the recipient's locale, not the operator's. */
  locale?: LocaleConfig;
}

export function formatMoney(
  n: number | null | undefined,
  currency: CurrencyCode = "EUR",
  opts: MoneyOpts = {},
): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const config = opts.locale ?? DEFAULT_LOCALE;
  const decimals = opts.decimals ?? 2;
  const symbol = symbolFor(currency);
  /* A multi-character symbol is an ISO code (AED, CHF…), never a glyph — force
     it after the amount regardless of the locale's symbol position. */
  const position = symbol.length > 1 ? "after" : resolveCustom(config).currencyPosition;
  if (opts.compact) {
    /* Use Intl's compact notation for K/M/B then patch the separator. */
    const formatted = intlFormat(n, config, {
      notation: "compact",
      compactDisplay: "short",
      maximumFractionDigits: 1,
      minimumFractionDigits: 0,
    });
    return placeCurrency(formatted, symbol, position);
  }
  const formatted = intlFormat(n, config, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return placeCurrency(formatted, symbol, position);
}

export interface NumberOpts {
  compact?: boolean;
  decimals?: number;
  /** Natural precision: show up to this many decimals but drop trailing
      zeros (21 → "21", 7.7 → "7,7"). Ignored when `decimals` is set.
      Used for proportions / rates that vary in precision. */
  maxDecimals?: number;
  locale?: LocaleConfig;
}

export function formatNumber(
  n: number | null | undefined,
  opts: NumberOpts = {},
): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const config = opts.locale ?? DEFAULT_LOCALE;
  const decimals = opts.decimals ?? 0;
  if (opts.compact) {
    return intlFormat(n, config, {
      notation: "compact",
      compactDisplay: "short",
      maximumFractionDigits: 1,
      minimumFractionDigits: 0,
    });
  }
  if (opts.maxDecimals != null && opts.decimals == null) {
    return intlFormat(n, config, {
      minimumFractionDigits: 0,
      maximumFractionDigits: opts.maxDecimals,
    });
  }
  return intlFormat(n, config, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export interface CaratOpts {
  /** false → return just the number, no " ct" suffix. */
  unit?: boolean;
  /** Default 2 (trade standard). */
  decimals?: 1 | 2 | 3;
  locale?: LocaleConfig;
}

export function formatCarat(
  n: number | null | undefined,
  opts: CaratOpts = {},
): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const decimals = opts.decimals ?? 2;
  const config = opts.locale ?? DEFAULT_LOCALE;
  const num = intlFormat(n, config, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return opts.unit === false ? num : `${num} ct`;
}

export interface PercentOpts {
  decimals?: 0 | 1 | 2;
  /** "explicit" forces a leading "+" on positives. */
  sign?: "auto" | "explicit";
  /** false → no " %" suffix (just the number). */
  unit?: boolean;
  locale?: LocaleConfig;
}

export function formatPercent(
  n: number | null | undefined,
  opts: PercentOpts = {},
): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const config = opts.locale ?? DEFAULT_LOCALE;
  const decimals = opts.decimals ?? 1;
  const num = intlFormat(n, config, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const signed = opts.sign === "explicit" && n > 0 ? `+${num}` : num;
  if (opts.unit === false) return signed;
  /* EU style puts a non-breaking space before %; US doesn't. Use the
     resolved currencyPosition as a proxy for "is this an EU-style
     locale" — both EU and US conventions for percent match their
     currency-position rule (EU = spaced suffix, US = unspaced suffix). */
  const r = resolveCustom(config);
  return r.currencyPosition === "after" ? `${signed} %` : `${signed}%`;
}

export interface UnitOpts {
  /** false → no unit suffix. */
  unit?: boolean;
  locale?: LocaleConfig;
}

export function formatGrams(
  n: number | null | undefined,
  opts: UnitOpts = {},
): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const config = opts.locale ?? DEFAULT_LOCALE;
  const num = intlFormat(n, config, {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
  return opts.unit === false ? num : `${num} g`;
}

export function formatMm(
  n: number | null | undefined,
  opts: UnitOpts = {},
): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const config = opts.locale ?? DEFAULT_LOCALE;
  const num = intlFormat(n, config, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return opts.unit === false ? num : `${num} mm`;
}

/* ─── Pre-bound convenience for the React hook ────────────────── */

export interface BoundFormatters {
  money: (n: number | null | undefined, c?: CurrencyCode, o?: Omit<MoneyOpts, "locale">) => string;
  number: (n: number | null | undefined, o?: Omit<NumberOpts, "locale">) => string;
  carat: (n: number | null | undefined, o?: Omit<CaratOpts, "locale">) => string;
  percent: (n: number | null | undefined, o?: Omit<PercentOpts, "locale">) => string;
  grams: (n: number | null | undefined, o?: Omit<UnitOpts, "locale">) => string;
  mm: (n: number | null | undefined, o?: Omit<UnitOpts, "locale">) => string;
  /** The live config — exposed so a component can branch on preset or
      derive a one-off variant. */
  locale: LocaleConfig;
}

export function makeBoundFormatters(locale: LocaleConfig): BoundFormatters {
  return {
    money: (n, c = "EUR", o = {}) => formatMoney(n, c, { ...o, locale }),
    number: (n, o = {}) => formatNumber(n, { ...o, locale }),
    carat: (n, o = {}) => formatCarat(n, { ...o, locale }),
    percent: (n, o = {}) => formatPercent(n, { ...o, locale }),
    grams: (n, o = {}) => formatGrams(n, { ...o, locale }),
    mm: (n, o = {}) => formatMm(n, { ...o, locale }),
    locale,
  };
}

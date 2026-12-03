/* Public API for the format library. Every consumer imports from
   "@/lib/format" — never from the per-file modules directly.

   Two ways to consume:

   1. React components: useFormat() from "@/lib/format" returns the bound
      formatters for the active locale and re-renders when the user flips
      preset. Use this for everything inside src/ui.

   2. Non-React utilities (PDF render, headless helpers, server code):
      formatMoney(n, "EUR", { locale }) — pass the LocaleConfig
      explicitly so the helper picks the recipient locale instead of
      the operator's. Reading from storage at call time is a bug for
      these paths because they run outside the operator's browser session.

   The raw helpers (formatMoney without React) read DEFAULT_LOCALE when
   no `locale` opt is passed — that's a safety fallback, not a recommendation. */

export {
  formatMoney,
  formatNumber,
  formatCarat,
  formatPercent,
  formatGrams,
  formatMm,
  makeBoundFormatters,
  type BoundFormatters,
  type MoneyOpts,
  type NumberOpts,
  type CaratOpts,
  type PercentOpts,
  type UnitOpts,
} from "./format";

export {
  type LocaleConfig,
  type LocalePreset,
  type LocaleCustom,
  type OrgLocaleDefaults,
  EUROPEAN_CUSTOM,
  US_CUSTOM,
  DEFAULT_LOCALE,
  DEFAULT_ORG_DEFAULTS,
  resolveCustom,
  intlTagFor,
  readLocaleFromStorage,
  writeLocaleToStorage,
  readOrgDefaultsFromStorage,
  writeOrgDefaultsToStorage,
  effectiveLocale,
  recipientLocaleFromCountry,
  resolvePdfLocale,
  subscribeLocaleChange,
} from "./locale";

export { parseNumberLoose, parseStoredMoney } from "./parseNumberLoose";

export { parseTotalCarat } from "./parseTotalCarat";

export {
  type Money,
  type Carat,
  type Grams,
  type Percent,
  asMoney,
  asCarat,
  asGrams,
  asPercent,
  parseMoney,
  parseCarat,
  parseGrams,
  parsePercent,
} from "./types";
export { normalizeLegacyMoney } from "./normalizeLegacyMoney";

export { useFormat, useLocaleConfig, LocaleProvider } from "./useFormat";

/* Display-only normalizer for legacy seeded money tokens (€ and $).

   Seed data (and old Supabase rows) carry money baked into free-text
   strings in several shapes and currencies:
     prefix compact   €42K   $42K   €7,5K
     suffix compact   42 K €   42 K $   (with optional ~ prefix)
     prefix plain     €1.234   $48,200
     suffix plain     12.400 €   48.200 $

   These must follow the operator's locale pick: EU shows symbol-after
   with a space ("48.200 $", "12.400 €"), US shows symbol-before
   ("$48,200", "€12,400"). The symbol SIDE of the input also tells us its
   origin number format (prefix = US comma-thousands, suffix = EU
   dot-thousands), so comma- and dot-thousands both resolve correctly.
   Reads the locale at call time (browser display only); the host
   component must subscribe (useFormat()/useLocaleConfig()) so the value
   re-flips when the picker changes.

   Pure display-side — never mutates the underlying data. */

import { readLocaleFromStorage, resolveCustom, type LocaleConfig } from "./locale";
import { formatNumber } from "./format";
import { parseNumberLoose } from "./parseNumberLoose";

/* One pass, alternation over all four shapes × both currency symbols.
   Every alternative requires a € or $ so bare numbers / dates are never
   touched. Each match consumes its symbol so rewritten output can't be
   re-matched within the same pass. */
const TOKEN =
  /([~]?)(?:([€$])\s*(\d+(?:[.,]\d+)?)\s*([KkMm])|(\d+(?:[.,]\d+)?)\s*([KkMm])\s*([€$])|([€$])\s*(\d[\d.,]*)|(\d[\d.,]*)\s*([€$]))/g;

export function normalizeLegacyMoney(
  s: string | null | undefined,
  cfg: LocaleConfig = readLocaleFromStorage(),
): string {
  if (!s) return s ?? "";
  const symAfter =
    cfg.preset === "european" ||
    (cfg.preset === "custom" && cfg.custom?.currencyPosition === "after");
  const dec = resolveCustom(cfg).decimal;

  /* Compact (K/M): keep the magnitude precision, swap only the decimal
     char + the symbol side. EU "7,5 K €"  <->  US "€7.5K". */
  const compact = (numText: string, mag: string, sym: string) => {
    const num = numText.replace(/[.,]/, dec);
    const M = mag.toUpperCase();
    return symAfter ? `${num} ${M} ${sym}` : `${sym}${num}${M}`;
  };

  /* Plain amount: the symbol SIDE tells us the origin format — "$48,200"
     (prefix) is US-style (comma = thousands), "48.200 $" (suffix) is
     EU-style (dot = thousands). Parse with that origin so comma- and
     dot-thousands both resolve to the same number, then re-emit in the
     ACTIVE locale (US "$48,200", EU "48.200 $"). */
  const plain = (numText: string, original: string, sym: string, originPreset: "us" | "european") => {
    const val = parseNumberLoose(numText, { preset: originPreset });
    if (val == null || !Number.isFinite(val)) return original;
    const formatted = formatNumber(val, { decimals: 0, locale: cfg });
    return symAfter ? `${formatted} ${sym}` : `${sym}${formatted}`;
  };

  return s.replace(
    TOKEN,
    (
      m,
      tilde: string,
      pcSym?: string, pcN?: string, pcM?: string,
      scN?: string, scM?: string, scSym?: string,
      ppSym?: string, ppN?: string,
      spN?: string, spSym?: string,
    ) => {
      const t = tilde || "";
      if (pcN && pcM && pcSym) return t + compact(pcN, pcM, pcSym);
      if (scN && scM && scSym) return t + compact(scN, scM, scSym);
      if (ppN != null && ppSym) return t + plain(ppN, m, ppSym, "us");
      if (spN != null && spSym) return t + plain(spN, m, spSym, "european");
      return m;
    },
  );
}

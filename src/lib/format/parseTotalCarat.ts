import { round2 } from "@/lib/money/round2";
/* ═══ parseTotalCarat — total carat weight from a free-text stones line ═══

   `stones` is a rich human description, not a number:
     "1.20ct Oval E VS1"      → one centre stone
     "42×0.10ct FG VS"        → forty-two stones at 0.10ct each
     "1.00ct + 2×0.30ct"      → a centre plus a pair
     "0,20ct tw"              → comma-decimal, total weight stated
     "20 round 0.05ct each (1.00ctw)"  → count in words, total in parens
     "DEF VVS"                → no weight at all

   A naive parseFloat() reads the FIRST number, which is usually a stone
   COUNT ("42×0.10ct" → 42, not 4.20) and returns 0 for comma-decimals
   ("0,20ct" → 0). parseNumberLoose has the same blind spot — it only reads
   the leading number. This helper reads the line the way a jeweler does and
   returns the TOTAL carat weight, or null when nothing is parseable so the
   caller can omit the field rather than print a wrong figure.

   Rules:
   1. A grand total stated up front ("0,20ct tw", "5,00ctw …") is trusted.
   2. Otherwise sum every weighted term — count×weight ("42×0.10ct" = 4.20)
      plus standalone weights ("1.00ct"). A stone group mentioned only as a
      count with no per-stone weight ("+ 28 melee") contributes nothing,
      because its weight is genuinely unknown.
   3. A trailing "(…ctw)" / "… ctw" total is reconciled by max(): a grand
      total is ≥ the component sum, while a melee SUBtotal in parens is < it
      ("1.00ct centre + 38 melee (0.42ctw)" keeps 1.00, not 0.42).
   4. Nothing parseable → null.

   Decimal commas and periods, and ×/x/* multipliers, are all handled. */

/* Carat tokens are always small simple decimals (0,03 · 1.20 · 5.55) — never
   thousands-separated — so a direct comma→period read is unambiguous here. */
const num = (s: string): number => parseFloat(s.replace(",", "."));

export function parseTotalCarat(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = String(raw).replace(/[×✕✖*]/g, "x");

  /* 1) Grand total stated up front: "0,20ct tw" / "0,71ct tw (…)".
        Anchored to the start so a TRAILING "(0.42ctw)" — usually a melee
        subtotal — is handled by rule 3, not mistaken for the grand total. */
  const lead = s.match(/^\s*(\d+(?:[.,]\d+)?)\s*ct\s*(?:tw|w)\b/i);
  if (lead) {
    const v = num(lead[1]);
    return v > 0 ? round2(v) : null;
  }

  /* 2) Sum component weights. */
  let sum = 0;
  let matched = false;

  /* count × per-stone weight: "42x0.10ct", "2x 0.50ct", "2x side 0.50ct". */
  const multRe = /(\d+)\s*x\s*(?:[a-z]+\s+){0,2}(\d+(?:[.,]\d+)?)\s*ct(?!w)/gi;
  const rest = s.replace(multRe, (_m, count: string, w: string) => {
    sum += parseInt(count, 10) * num(w);
    matched = true;
    return "  ";
  });

  /* standalone weights left over: "1.00ct" — but never an "…ctw" subtotal. */
  const singleRe = /(\d+(?:[.,]\d+)?)\s*ct(?!w)/gi;
  for (let m = singleRe.exec(rest); m; m = singleRe.exec(rest)) {
    sum += num(m[1]);
    matched = true;
  }

  /* 3) Reconcile against any explicit "…ctw" / "… ct tw" total. */
  let ctw = 0;
  const ctwRe = /(\d+(?:[.,]\d+)?)\s*ct\s*(?:tw|w)\b/gi;
  for (let m = ctwRe.exec(s); m; m = ctwRe.exec(s)) {
    ctw = Math.max(ctw, num(m[1]));
    matched = true;
  }

  const total = Math.max(sum, ctw);
  return matched && total > 0 ? round2(total) : null;
}

/* Pure token-count formatting for the AI money home — no React, no client
   imports, so it unit-tests directly (same pattern as aiWalletChip.ts).

   On the flat subscription no dollars move per call, so token counts are the
   intuitive spend unit. Counts get large fast (cache reads dominate), so the
   headline form is compact: 830 · 12,4k · 31,6M · 2,1B — the thousands
   separator/decimal style follows the caller's bound number formatter (the
   Regional-format picker). */

/** A locale-bound plain-number renderer, e.g. (v, d) => fmt.number(v, { decimals: d }). */
export type NumberRenderer = (n: number, decimals: 0 | 1) => string;

/** Compact token count: 830 / 12,4k / 31,6M / 2,1B (locale-aware digits). */
export function compactTokens(n: number, num: NumberRenderer): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  const scaled = (div: number, suffix: string) => {
    const v = n / div;
    // 12,0k reads worse than 12k — drop the decimal when it rounds clean.
    const rounded = Math.round(v * 10) / 10;
    return num(rounded, Number.isInteger(rounded) ? 0 : 1) + suffix;
  };
  if (n >= 1e9) return scaled(1e9, "B");
  if (n >= 1e6) return scaled(1e6, "M");
  if (n >= 1e3) return scaled(1e3, "k");
  return num(n, 0);
}

/** Tooltip-grade split of a token total's components — only the non-zero parts,
 *  e.g. "in 12,4k · out 3,1k · cache write 80k · cache read 1,2M". */
export function tokenSplitTitle(
  parts: { inputTokens: number; outputTokens: number; cacheCreateTokens: number; cacheReadTokens: number },
  num: NumberRenderer,
): string {
  const bits: string[] = [];
  if (parts.inputTokens > 0) bits.push(`in ${compactTokens(parts.inputTokens, num)}`);
  if (parts.outputTokens > 0) bits.push(`out ${compactTokens(parts.outputTokens, num)}`);
  if (parts.cacheCreateTokens > 0) bits.push(`cache write ${compactTokens(parts.cacheCreateTokens, num)}`);
  if (parts.cacheReadTokens > 0) bits.push(`cache read ${compactTokens(parts.cacheReadTokens, num)}`);
  return bits.join(" · ");
}

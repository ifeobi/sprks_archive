/* ═══ SPRKS AI — cost estimation ═══
   Estimated EUR cost from token counts. These are Anthropic LIST
   prices (USD per million tokens) as of 2026-05, ×0.93 USD→EUR — the
   same basis the existing /api/ai-extract route uses. This is an
   ESTIMATE for the in-app meter; the authoritative invoice is on the
   Anthropic console. We round UP to the nearest covered model so the
   meter never under-reports spend. */

const USD_TO_EUR = 0.93;

type Price = { inPerM: number; outPerM: number }; // USD per 1M tokens

/* Keyed by a substring of the model id (matched longest-first).
   GPT ENTRIES ADDED 2026-08-07 (Codex [P2]). This table knew only Claude, and
   for as long as the agent loop was hard-coded to Sonnet that was harmless.
   Once the loop started reporting the model it ACTUALLY ran, a gpt-5.5 call
   arrived here and fell through to the Sonnet-class fallback — priced at 3/15
   against the 15/75 the spend ledger charges for the same call. The two rows
   for one call disagreed by 5x, in the direction that under-reports.
   Rates and the cache multiplier mirror spendLog.server.ts ratesUsd(); change
   both together or the ledgers drift again. */
const PRICES: Array<[string, Price]> = [
  ["claude-opus", { inPerM: 15, outPerM: 75 }],
  ["claude-sonnet", { inPerM: 3, outPerM: 15 }],
  ["claude-haiku", { inPerM: 1, outPerM: 5 }],
  ["gpt-5.5", { inPerM: 15, outPerM: 75 }],
  ["gpt-5.4-mini", { inPerM: 3, outPerM: 15 }],
  ["gpt-5.4-nano", { inPerM: 1, outPerM: 5 }],
  ["gpt-4o-mini", { inPerM: 0.15, outPerM: 0.6 }],
  ["gpt-4o", { inPerM: 2.5, outPerM: 10 }],
];

// Fallback = the most expensive (sonnet-class) so an unknown model
// estimates conservatively high rather than silently cheap.
const FALLBACK: Price = { inPerM: 3, outPerM: 15 };
// An unlisted GPT id rounds UP to the top known GPT rate, same rule as the
// spend ledger: a newly-selected model must never bill as if it were free.
const GPT_FALLBACK: Price = { inPerM: 15, outPerM: 75 };

/* OpenAI discounts cached input, but not by Anthropic's 90%. The exact figure
   is unverified, so it sits deliberately high — the same number, from the same
   env override, that the spend ledger uses. */
const ANTHROPIC_CACHE_READ_MULT = 0.1;
const OPENAI_CACHE_READ_MULT = (() => {
  const n = Number(process.env.OPENAI_CACHE_READ_MULT);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.5;
})();

function isGptModel(m: string): boolean {
  return /^(gpt-|o1|o3|o4)/.test(m);
}

function priceFor(model: string): Price {
  const m = model.toLowerCase();
  for (const [needle, price] of PRICES) {
    if (m.includes(needle)) return price;
  }
  return isGptModel(m) ? GPT_FALLBACK : FALLBACK;
}

function cacheReadMultFor(model: string): number {
  return isGptModel(model.toLowerCase()) ? OPENAI_CACHE_READ_MULT : ANTHROPIC_CACHE_READ_MULT;
}

/** Estimated EUR for one call. Always ≥ 0.
 *  Cache-aware: prompt-cache WRITE tokens bill at 1.25x the input rate,
 *  READ tokens at 0.10x (Anthropic 5-min ephemeral pricing). When caching
 *  is on, Anthropic moves those tokens OUT of input_tokens into the cache
 *  fields — counting only inputTokens (as before) silently under-reported
 *  the spend. Both cache args default to 0 so existing 3-arg callers are
 *  unaffected. */
export function estimateCostEur(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheCreateTokens = 0,
  cacheReadTokens = 0,
): number {
  const p = priceFor(model);
  const cacheReadMult = cacheReadMultFor(model);
  const usd =
    (Math.max(0, inputTokens) * p.inPerM +
      Math.max(0, outputTokens) * p.outPerM +
      Math.max(0, cacheCreateTokens) * p.inPerM * 1.25 +
      Math.max(0, cacheReadTokens) * p.inPerM * cacheReadMult) /
    1_000_000;
  return Math.round(usd * USD_TO_EUR * 100000) / 100000;
}

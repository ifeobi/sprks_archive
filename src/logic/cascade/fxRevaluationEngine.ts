import { round2 } from "@/lib/money/round2";
/* FX revaluation engine — the PURE decision + read-back, shared by the server
 * cron (src/app/api/cron/accounting/route.ts) and the client twin
 * (cronCascade.ts), mirroring how interestAccrualEngine is shared.
 *
 * THE BUG THIS FIXES: FX revaluation used to post the FULL cumulative gain/loss
 * (balance × (currentRate − postingRate)) on EVERY run, with no read-back of what
 * prior revaluations already posted. Over N days a stable position re-posted its
 * mark-to-market N times — inflating the FX P&L and the bank/asset balance ~N×.
 *
 * THE FIX: net delta-vs-already-posted, exactly like the interest engine
 * (interestDelta = interestAccrued − interestPosted). We sum the net USD gain/loss
 * already booked by prior `cron-fx-revaluation` postings per currency, then post
 * only the CHANGE since the last revaluation. The first run posts the full reval;
 * later runs post ~0 while the rate is stable, and a signed correction when it
 * moves (the existing isGain = delta > 0 branch flips the GL pair direction).
 */

export const FX_REASONING = "cron-fx-revaluation";

/* Assumed posting rates — the weighted-average rate at which the non-USD balances
   were acquired. v2 will compute this from accounting_entries.fx_rate per currency.
   ONE source of truth so the server cron and the client twin can't drift. */
export const FX_POSTING_RATES: Record<string, number> = {
  EUR: 1.05,
  GBP: 1.22,
  AED: 0.27,
};


export type FxRevalPosting = {
  currency: string;
  nativeBalance: number;
  postingRate: number;
  currentRate: number;
  /** Cumulative mark-to-market vs the posting rate (all-time, full reval). */
  fullReval: number;
  /** Net USD gain(+)/loss(−) already booked by prior revaluations for this currency. */
  alreadyPosted: number;
  /** The INCREMENTAL signed amount to post now = fullReval − alreadyPosted. */
  delta: number;
  /** delta > 0 → book a gain (DR bank); delta < 0 → book a loss (CR bank). */
  isGain: boolean;
  /** Math.abs(delta) — the magnitude to book this run. */
  amount: number;
};

/**
 * Pure decision: given the native balances, today's rates, and what prior
 * revaluations already posted, return only the INCREMENTAL postings to make.
 * Skips USD (functional currency), dust balances, and dust deltas.
 */
export function computeFxRevaluationPostings(args: {
  balancesByCurrency: Map<string, number>;
  currentRates: Record<string, number>;
  alreadyPostedByCurrency: Map<string, number>;
  postingRates?: Record<string, number>;
}): FxRevalPosting[] {
  const postingRates = args.postingRates ?? FX_POSTING_RATES;
  const out: FxRevalPosting[] = [];
  for (const [currency, balance] of args.balancesByCurrency) {
    if (currency === "USD") continue; // functional currency, no reval
    if (Math.abs(balance) < 0.01) continue;
    const postingRate = postingRates[currency] ?? 1;
    const currentRate = args.currentRates[currency] ?? 1;
    const fullReval = round2(balance * (currentRate - postingRate));
    const alreadyPosted = round2(args.alreadyPostedByCurrency.get(currency) ?? 0);
    const delta = round2(fullReval - alreadyPosted);
    if (Math.abs(delta) < 0.01) continue; // nothing new to post since the last run
    out.push({
      currency,
      nativeBalance: balance,
      postingRate,
      currentRate,
      fullReval,
      alreadyPosted,
      delta,
      isGain: delta > 0,
      amount: Math.abs(delta),
    });
  }
  return out;
}

/**
 * Pure read-back: sum the net USD gain(+)/loss(−) already posted per NATIVE
 * currency from prior FX revaluation rows. Counts ONE leg per posting — the bank
 * leg, resolved via `bankAccountFor` — signed by direction so a posted gain (DR
 * bank) is + and a posted loss (CR bank) is −, matching the `delta` convention.
 * (glForFxRevaluation: gain → DR bank / CR fx-gain; loss → DR fx-loss / CR bank.)
 */
export function sumPostedFxByCurrency(
  rows: Array<{
    account_code: string;
    direction: string;
    amount: string | number;
    data: unknown;
    status?: string | null;
  }>,
  bankAccountFor: (currency: string) => string,
): Map<string, number> {
  const posted = new Map<string, number>();
  for (const r of rows) {
    if (r.status === "void") continue;
    const data = r.data as { cascadeReasoning?: string; currency?: string } | null;
    if (!data || data.cascadeReasoning !== FX_REASONING || !data.currency) continue;
    // Bank leg only → exactly one row per posting (the GL pair's other leg sits
    // on the fx-gain/fx-loss P&L account, never the bank account).
    if (r.account_code !== bankAccountFor(data.currency)) continue;
    const amt = typeof r.amount === "string" ? parseFloat(r.amount) : r.amount;
    if (!Number.isFinite(amt)) continue;
    const signed = r.direction === "debit" ? amt : -amt;
    posted.set(data.currency, (posted.get(data.currency) ?? 0) + signed);
  }
  return posted;
}

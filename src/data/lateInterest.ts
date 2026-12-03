/* Per-invoice late-interest override — the ONE validation clamp.

   A document can carry `lateInterestMonthlyRate` (monthly FRACTION,
   0.015 = 1.5%/month): 0 = this invoice explicitly never accrues; > 0 =
   accrue at exactly this rate regardless of the contact's enablement;
   unset = inherit the contact's interest settings. The value is stamped
   into the TDOC ledger pair's data at commit and read back by the
   statement + accrual engines, so it must survive jsonb round-trips
   safely: only a finite number in [0, MAX] counts — string junk,
   negatives, NaN and absurd rates are treated as UNSET, mirroring
   parseInterestSettings' discipline (garbage can never switch interest
   on). Dependency-free on purpose: the statement engine imports nothing
   heavier than this. */

export const LATE_INTEREST_MAX_MONTHLY = 0.2; // 20%/month ceiling, same as contact settings

export function docLateInterestOverride(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  if (raw < 0 || raw > LATE_INTEREST_MAX_MONTHLY) return undefined;
  return raw;
}

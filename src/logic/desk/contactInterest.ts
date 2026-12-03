/* ───────────────────────────────────────────────────────────────────────────
 * Per-contact interest settings.
 *
 * Whether a contact accrues interest — and at what rate / grace — is a per-
 * contact decision (most contacts never do). This is the pure logic layer:
 * the type, the default (OFF), validation, and the helper that turns a setting
 * into the monthly rate the statement engine consumes (0 when disabled).
 *
 * Allocation is the FIFO model already in the engine (oldest invoice first,
 * interest before principal). No "Rasul mode".
 * ─────────────────────────────────────────────────────────────────────────── */

export type ContactInterestSettings = {
  enabled: boolean;
  monthlyRate: number;   // monthly fraction, e.g. 0.015 = 1.5% / month
  termsDays: number;     // grace days before interest accrues (interest starts at due date = invoice date + termsDays)
  // Enrolment date — the committed "added to the interest bracket from X" fact.
  // Interest never accrues BEFORE this date, even on older overdue invoices, so
  // enrolling a contact today can't retroactively fabricate interest on history
  // they never agreed to. null = no floor (accrue from each invoice's due date).
  startDate?: string | null;  // ISO yyyy-mm-dd
};

// Defaults locked by Ben 2026-06-10: interest OFF (auto-accruing would
// fabricate charges on accounts that don't carry interest), rate 1%/month
// when switched on, and terms "Cash" — 0 credit days, due on invoice date.
// (Cash = no credit extended, not physical money.)
export const DEFAULT_CONTACT_INTEREST: ContactInterestSettings = {
  enabled: false,
  monthlyRate: 0.01,
  termsDays: 0,
  startDate: null,
};

// Sensible UI bounds (also enforced here so a bad value can't reach the engine).
export const INTEREST_RATE_MAX = 0.2;   // 20% / month ceiling
export const INTEREST_TERMS_MAX = 365;

/** Validate/normalise a raw jsonb value (or partial input) into settings.
 *
 *  Hardened 2026-06-10: `enabled` requires literal true — jsonb junk like
 *  "yes" or 1 must not switch interest ON (that fabricates charges). Numeric
 *  values out of range CLAMP to the nearest bound instead of resetting to the
 *  default — a 400-day grace becomes 365, not 0 (a reset to 0 would silently
 *  start charging interest from the invoice date). Non-numeric junk still
 *  falls back to the default — there is nothing to clamp. */
export function parseInterestSettings(raw: unknown): ContactInterestSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CONTACT_INTEREST };
  const r = raw as Record<string, unknown>;
  const rate =
    typeof r.monthlyRate === "number" && Number.isFinite(r.monthlyRate)
      ? Math.min(Math.max(r.monthlyRate, 0), INTEREST_RATE_MAX)
      : DEFAULT_CONTACT_INTEREST.monthlyRate;
  const terms =
    typeof r.termsDays === "number" && Number.isFinite(r.termsDays)
      ? Math.min(Math.max(Math.round(r.termsDays), 0), INTEREST_TERMS_MAX)
      : DEFAULT_CONTACT_INTEREST.termsDays;
  // Enrolment date — accept a valid ISO yyyy-mm-dd, else null (no floor).
  const startDate =
    typeof r.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.startDate.slice(0, 10))
      ? r.startDate.slice(0, 10)
      : null;
  return { enabled: r.enabled === true, monthlyRate: rate, termsDays: terms, startDate };
}

/** The monthly rate to feed `buildContactStatement` — 0 when interest is off,
 *  so the engine simply doesn't accrue. */
export function effectiveMonthlyRate(s: ContactInterestSettings): number {
  return s.enabled ? s.monthlyRate : 0;
}

/* The month-step posting kernel (computeAccrualCharge) that used to live
 * here was retired 2026-06-10: it charged the CUMULATIVE months-overdue
 * amount on the whole balance from the earliest ledger row, so repeat runs
 * over-charged and the GL disagreed with the customer statement. Posting
 * jobs now use interestAccrualEngine.ts — statement-engine math (per-invoice
 * FIFO, daily accrual), posting only the delta vs what's already on the GL. */

/* DIDWW auto-refill ("auto top-up") state — DERIVED, never live-read.
 *
 *   Brief: src/docs/briefs/phone-costs-visibility-and-voice-cost-model.md
 *   Facts: src/docs/HANDOFF-didww-cost-audit-2026-07-25.md
 *
 * WHY THIS IS INFERENCE, AND SAYS SO: DIDWW exposes NO API for this setting.
 * Probed 2026-07-25 — auto_recharges, payment_settings, billing_settings,
 * invoices, payments, transactions, billing_documents all 404. The flip is a
 * human click in the DIDWW portal. So SPRKS reads the ONE signal it can see: the
 * prepaid balance jumping upward means a top-up fired, which means the setting
 * was on at that moment. Everything here is labelled "detected" in the UI and
 * carries its evidence — never presented as the provider's own answer.
 *
 * WHY IT MATTERS (not cosmetic): the outbound call-back lane locked "keep the
 * prepaid balance small as a toll-fraud ceiling; do NOT enable auto-recharge".
 * The 2026-07-24 unattended $61.34 card charge proved auto-recharge is ON, which
 * means that ceiling does not currently exist. With outbound live AND auto-refill
 * on, a compromised extension could drain-and-refill on a loop. So the tracked
 * state GATES the outbound blessing (see computeAutoRefillGate below).
 *
 * Pure — no I/O, no React. Shared by the Settings surface and the server
 * credentials route, so the screen and the gate can never disagree.
 */

export type AutoRefillEventKind = "refill_detected" | "operator_marked_off" | "operator_marked_on";

export type AutoRefillEvent = {
  kind: AutoRefillEventKind;
  /** ISO instant. */
  occurredAt: string;
  /** The detected jump size, for a refill_detected event. */
  amountUsd?: string | null;
  note?: string | null;
  actor?: string | null;
};

/** Tolerance for clock skew between whatever stamped the row and the reader.
 *  Generous on purpose for DISPLAY: the DB is the real guard (an attestation is
 *  refused unless stamped now), so a viewer whose laptop clock is slow must not
 *  make a just-saved attestation vanish from the card. */
const FUTURE_SKEW_MS = 60 * 60_000;

/**
 * Neutralise events stamped in the future — DEFENCE IN DEPTH behind the DB guard
 * in migration 20260725210000.
 *
 * The two kinds are handled DIFFERENTLY, and that asymmetry is the whole point:
 *
 *  • An ATTESTATION ("I turned it off") is DROPPED. A future-dated one would
 *    out-rank every later refill detection forever — the log is append-only —
 *    permanently granting outbound with no fraud ceiling. Dropping fails safe.
 *
 *  • A DETECTION ("a refill happened") is CLAMPED to now, never dropped. Dropping
 *    it would fail OPEN: the signal that BLOCKS outbound would disappear and an
 *    older attestation would win, leaving outbound blessed while auto top-up is
 *    actually on. An earlier cut of this filter dropped both — caught by the
 *    review of this build's own fixes.
 */
function neutraliseFutureEvents(events: readonly AutoRefillEvent[], nowMs: number): AutoRefillEvent[] {
  const cutoff = nowMs + FUTURE_SKEW_MS;
  const out: AutoRefillEvent[] = [];
  for (const e of events) {
    const t = Date.parse(e.occurredAt);
    // An unparseable timestamp is kept as-is — it sorts last, so it can never
    // out-rank anything.
    if (!Number.isFinite(t) || t <= cutoff) {
      out.push(e);
      continue;
    }
    if (e.kind === "refill_detected") {
      /* Keep the WARNING, just stop it claiming to be from the future — and
         clamp to the CUTOFF, not to now. Clamping to now re-opened the very
         hole this function exists to close: an attestation stamped inside the
         skew window is ACCEPTED AS-IS at up to `cutoff`, so a detection pushed
         all the way down to `nowMs` sorted BELOW it, the attestation won, and
         the gate read "off" while a top-up had actually just fired. Clamping to
         the cutoff keeps the detection at or above every event that survived
         this filter, so the fail-closed direction is preserved. */
      out.push({ ...e, occurredAt: new Date(cutoff).toISOString() });
    }
    // A future-dated attestation is discarded entirely.
  }
  return out;
}
export type AutoRefillState =
  /** A top-up was observed after the last "I turned it off" — the setting is on,
   *  so there is no prepaid fraud ceiling right now. */
  | "on"
  /** An operator says they turned it off, and nothing has corroborated it yet —
   *  no moment has passed where a top-up was actually DUE and didn't happen.
   *  Honest middle ground, shown as "unconfirmed". */
  | "off_declared"
  /** An operator turned it off AND the balance has since fallen low enough that
   *  a top-up would have fired, and none did — the behaviour now backs the
   *  claim. A renewal on a healthy balance is NOT this: nothing was due. */
  | "off_confirmed"
  /** Not enough evidence to say anything. NEVER read as "off". */
  | "unknown";

/**
 * A number-rent renewal, optionally carrying the ONE fact that makes it evidence.
 *
 * A bare instant is NOT proof of anything. "A renewal passed and no top-up
 * followed" only means auto-refill is off IF a top-up was actually due — i.e.
 * the balance had fallen to where DIDWW would have fired one. If the prepaid
 * balance simply stayed above that level, no top-up was ever expected and the
 * silence proves nothing. Treating it as proof invented a spending ceiling that
 * may not exist, on the exact screen that gates toll calling.
 *
 * HONEST CEILING, stated rather than papered over: SPRKS cannot compute
 * `wouldHaveTriggeredTopUp` today. DIDWW exposes no auto-recharge setting and no
 * trigger level (probed 2026-07-25 — every billing endpoint 404s), and the
 * balance history we keep is a snapshot series, not a level. So every caller
 * currently passes bare instants and the state honestly stops at "off_declared".
 * The field exists so that a caller which CAN prove it — a worker comparing the
 * balance at the renewal against an empirically observed refill trigger — can
 * hand that proof in without this logic having to guess.
 */
export type AutoRefillRenewal =
  | string
  | {
      /** ISO instant of the number-rent charge. */
      at: string;
      /** True ONLY when the balance at that moment was low enough that a top-up
       *  would have fired had auto-refill been on. Absent/false ⇒ no evidence. */
      wouldHaveTriggeredTopUp?: boolean;
    };

const renewalAt = (r: AutoRefillRenewal): string => (typeof r === "string" ? r : r.at);
const renewalProves = (r: AutoRefillRenewal): boolean =>
  typeof r !== "string" && r.wouldHaveTriggeredTopUp === true;

export type AutoRefillStatus = {
  state: AutoRefillState;
  /** The event the verdict rests on, if any. */
  since: string | null;
  /** The detected jump behind an "on" verdict. */
  lastRefillUsd: string | null;
  /** The last detected top-up, whenever it happened. */
  lastRefillAt: string | null;
  /** The last operator attestation, whichever way it went. */
  lastAttestation: AutoRefillEvent | null;
  /** One plain sentence for the UI. Always says how we know. */
  summary: string;
};

/** Newest first, tolerating unparseable timestamps (they sort last). */
function byNewest(a: AutoRefillEvent, b: AutoRefillEvent): number {
  const ta = Date.parse(a.occurredAt);
  const tb = Date.parse(b.occurredAt);
  return (Number.isFinite(tb) ? tb : -Infinity) - (Number.isFinite(ta) ? ta : -Infinity);
}

/**
 * Derive the tracked state from the append-only event log.
 *
 * @param events        every auto-refill event (any order).
 * @param renewalsAfter number-rent renewals. One upgrades `off_declared` to
 *   `off_confirmed` ONLY if it carries `wouldHaveTriggeredTopUp` (see
 *   AutoRefillRenewal): a renewal that left the balance comfortably above the
 *   top-up level would not have fired one anyway, so no top-up following it is
 *   not evidence of anything. Pass an empty list if unknown.
 */
export function deriveAutoRefillState(
  events: readonly AutoRefillEvent[],
  renewalsAfter: readonly AutoRefillRenewal[] = [],
  nowMs: number = Date.now(),
): AutoRefillStatus {
  const sorted = neutraliseFutureEvents(events, nowMs).sort(byNewest);
  const lastRefill = sorted.find((e) => e.kind === "refill_detected") ?? null;
  const lastAttestation =
    sorted.find((e) => e.kind === "operator_marked_off" || e.kind === "operator_marked_on") ?? null;

  const base: Omit<AutoRefillStatus, "state" | "since" | "summary"> = {
    lastRefillUsd: lastRefill?.amountUsd ?? null,
    lastRefillAt: lastRefill?.occurredAt ?? null,
    lastAttestation,
  };

  const refillMs = lastRefill ? Date.parse(lastRefill.occurredAt) : NaN;
  const attestMs = lastAttestation ? Date.parse(lastAttestation.occurredAt) : NaN;

  // An operator saying "it's back on" is taken at their word immediately — that
  // direction is the SAFE one to believe (it re-blocks outbound).
  if (lastAttestation?.kind === "operator_marked_on" && (!Number.isFinite(refillMs) || attestMs >= refillMs)) {
    return {
      ...base,
      state: "on",
      since: lastAttestation.occurredAt,
      summary: "Auto-refill is ON — you turned it back on. The prepaid fraud ceiling is off while it stays on.",
    };
  }

  // A top-up observed AFTER the last "I turned it off" beats the claim: the
  // behaviour is the evidence, and this is the direction that must never be
  // optimistic.
  if (lastRefill && (!Number.isFinite(attestMs) || refillMs > attestMs)) {
    const amount = lastRefill.amountUsd ? ` (+$${lastRefill.amountUsd})` : "";
    return {
      ...base,
      state: "on",
      since: lastRefill.occurredAt,
      summary: `Auto-refill looks ON — a top-up${amount} was detected from the balance jumping. No prepaid fraud ceiling right now.`,
    };
  }

  if (lastAttestation?.kind === "operator_marked_off") {
    /* Has a renewal gone through since that WOULD have fired a top-up, and none
       did? That is the only corroboration available — and both halves matter.
       Two ways this used to claim proof it did not have:

        • An UNDATEABLE attestation. `attestMs` is NaN when the stamp can't be
          read, and `t < NaN` is FALSE — so every renewal passed the "is this
          after the attestation?" test and a stamp-less claim graduated to
          off_confirmed, the strongest state.

        • A renewal that was never going to trigger anything. If the balance sat
          comfortably above DIDWW's top-up level, no top-up was due, so its
          absence says nothing about the setting. The card nonetheless announced
          a confirmed spending ceiling — a fabricated safety claim about money. */
    const corroborating =
      Number.isFinite(attestMs) &&
      renewalsAfter.some((r) => {
        if (!renewalProves(r)) return false;
        const t = Date.parse(renewalAt(r));
        if (!Number.isFinite(t) || t < attestMs) return false;
        // A refill after that renewal would have flipped us to "on" above, so
        // reaching here means none did.
        return true;
      });
    return {
      ...base,
      state: corroborating ? "off_confirmed" : "off_declared",
      since: lastAttestation.occurredAt,
      summary: corroborating
        ? "Auto-refill is OFF — you turned it off, and since then the balance ran low enough for a top-up to fire and none did, which backs it up."
        : "Auto-refill is OFF — your note says so, not yet confirmed. It stays that way until the balance actually runs low enough for a top-up and none happens; a renewal on a healthy balance proves nothing either way.",
    };
  }

  return {
    ...base,
    state: "unknown",
    since: null,
    summary:
      "Auto-refill state is unknown — not enough balance history yet to tell. It is not read from DIDWW; nothing here assumes it is off.",
  };
}

/* ───────────────────────── the outbound go-live gate ─────────────────────── */

export type AutoRefillGate =
  | { blocked: false }
  | { blocked: true; reason: string };

/**
 * Whether the outbound-calling blessing may take effect.
 *
 * HONEST CEILING (this is the point Codex pushed back on, and it is right):
 * the browser caches the server-computed outbound eligibility and dials SIP
 * directly, so this gate cannot cut a call already in progress. What it DOES do
 * is sit in the server route that mints eligibility, so a blessing can never
 * take effect while auto-refill reads ON, and a refill detected later kills
 * outbound at the next credential fetch (page load / reconnect).
 *
 * `off_declared` is allowed through, deliberately: rent renews monthly, so
 * requiring corroboration would block a wanted feature for up to a month, and a
 * detected refill re-blocks it within a day anyway. `unknown` is NOT allowed —
 * with no evidence at all we do not hand out toll capability.
 */
export function computeAutoRefillGate(state: AutoRefillState): AutoRefillGate {
  switch (state) {
    case "on":
      return {
        blocked: true,
        reason:
          "Auto-refill is on at DIDWW, so an emptied balance would just refill itself — there is no spending ceiling on outbound calls. Turn it off in DIDWW Billing first.",
      };
    case "unknown":
      return {
        blocked: true,
        reason:
          "We can't yet tell whether DIDWW auto-refill is on, and outbound calling needs that spending ceiling in place. Check the setting in DIDWW Billing and note it here.",
      };
    case "off_declared":
    case "off_confirmed":
      return { blocked: false };
  }
}

/* ───────────────── who may record an attestation (mirrors the DB) ─────────── */

/**
 * The operators the DATABASE actually lets record an attestation — the exact set
 * hard-coded in `phone_autorefill_attest_allowed()` (migrations 20260725234500 /
 * 20260726130000).
 *
 * WHY THIS IS NOT `isAdminOperator`: the Settings card used to gate its buttons
 * on ADMIN_OPERATOR_IDS, which is derived from the roster by access tier and
 * today resolves to SIX operators (u-ben, u-ife, u-mihai, u-jan, u-jun,
 * u-charlotte). The database allows two. Four admins were therefore shown a live
 * "I turned it off" button whose every press ends in a raw row-level-security
 * error — a control that looks like authority and isn't. (The comment in
 * adminOperators.ts still said "today: u-ben, u-ife", which is how the two drifted
 * apart unnoticed.)
 *
 * Kept deliberately NARROW rather than widening the database: standing down the
 * outbound toll-fraud ceiling is account-wide and irreversible, so it stays the
 * owner's act. Widening it is Ben's call, not a side effect of a roster edit.
 *
 * If the DB set ever changes, change it HERE in the same commit — these two are
 * a pair, and the whole point of this constant is that the screen can never again
 * promise an authority the database will refuse.
 */
export const AUTO_REFILL_ATTEST_OPERATOR_IDS: readonly string[] = ["u-ben", "u-ife"];

/** Whether this operator's attestation will actually be accepted by the DB. */
export function canAttestAutoRefill(operatorId: string | null | undefined): boolean {
  return !!operatorId && AUTO_REFILL_ATTEST_OPERATOR_IDS.includes(operatorId);
}

/** The DIDWW portal page where the human actually flips it. There is no API. */
export const DIDWW_BILLING_URL = "https://my.didww.com/billing";

/** The two-line guide the Settings surface shows next to the deep link. */
export const AUTO_REFILL_FLIP_STEPS: readonly string[] = [
  "Open DIDWW → Billing → Auto top-up (payments live on your card ****3459).",
  "Switch auto top-up off, then come back and press “I turned it off” so SPRKS tracks it.",
];

/** What the surface may promise after an operator records "I turned it off" —
 *  deliberately NOT "the next renewal will confirm it": a renewal on a healthy
 *  balance would never have triggered a top-up, so it confirms nothing. */
export const AUTO_REFILL_OFF_NOTED_TOAST =
  "Noted — auto top-up is off. It stays unconfirmed until the balance runs low enough for a top-up and none happens.";

/** The same guide for someone who may SEE this but not record the change —
 *  recording it is an account owner's act (DB gate, migration 20260725230000),
 *  so telling everyone else to press a button they don't have is a dead end. */
export const AUTO_REFILL_FLIP_STEPS_VIEWER: readonly string[] = [
  AUTO_REFILL_FLIP_STEPS[0]!,
  "Switch auto top-up off, then ask an account owner to note it here — only they can record it.",
];

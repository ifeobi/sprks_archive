/* ────────────────────────────────────────────────────────────────────────
   Inquiry stage reconciler — event-driven, deterministic stage advance.

   Pure logic, lifted out of the UI per the Inquiries modularize mandate
   (mirror of the inbox slim-out: src/logic/desk/useInboxList.ts +
   src/lib/supabase/inboxRepo.ts). DeskStore imports `reconcileStage` and
   calls it; all the policy lives here.

   What it does: given an inquiry's current stage + the facts we can
   observe (we replied / a WO issued / it shipped / it was paid …), return
   the furthest stage those events justify — or null to leave it alone.

   Three non-negotiable guards, all in reconcileStage():
     1. Forward-only      — never regress a stage.
     2. Terminal-safe     — never touch won / lost / archived.
     3. Respect-manual    — never override a stage a human set by hand,
                            EXCEPT advancing out of "intake" (the default
                            unengaged state is never a deliberate hold).

   Deliberately NOT auto-advanced:
     • inConvo → agreed  ("agreed" = the client committed; no single
                          inbound/outbound event proves that — stays AI/manual).
     • anything → lost   (a judgement call / decay signal, never an event).

   Today only `hasOutboundReply` is wired (New→Open). The rest of the
   ladder is encoded so the WO / shipment / payment transitions slot in
   the moment their facts have a clean source — no rewrite needed.
   ──────────────────────────────────────────────────────────────────────── */

import type { Stage, StageEntry } from "@/ui/desk/DeskStore";

/* Forward-only advance ladder. Mirrors DeskStore STAGES minus the
   parallel/terminal tokens that are never auto-set (lost / archived). */
const ADVANCE_ORDER: Stage[] = [
  "intake",
  "inConvo",
  "quoted",
  "agreed",
  "production",
  "ready",
  "ship",
  "delivered",
  "won",
];

/* Position on the ladder. Unknown/terminal tokens rank at +∞ so they can
   never be selected as a forward target. */
function rank(s: Stage): number {
  const i = ADVANCE_ORDER.indexOf(s);
  return i === -1 ? Number.POSITIVE_INFINITY : i;
}

/* Observed, deterministic facts about one inquiry. Every field maps to the
   minimum stage it justifies. All optional — a caller supplies only what it
   can actually observe; a missing fact reads as false. */
export type InquiryFacts = {
  /** ≥1 client-visible outbound sent on the linked thread. → ≥ inConvo */
  hasOutboundReply?: boolean;
  /** An offer / quote has been SENT to the client. → ≥ quoted */
  hasSentOffer?: boolean;
  /** A Work Order has been issued for this inquiry. → ≥ production */
  hasIssuedWO?: boolean;
  /** That Work Order has completed. → ≥ ready */
  hasWOComplete?: boolean;
  /** A shipment/movement for this inquiry has left. → ≥ ship */
  hasDispatched?: boolean;
  /** That shipment was delivered. → ≥ delivered */
  isDelivered?: boolean;
  /** The inquiry has been settled / paid. → ≥ won */
  isPaid?: boolean;
};

/* The furthest stage the observed events justify (forward signal only).
   Highest-confidence fact wins. Returns null when nothing has fired yet. */
export function eventDrivenStage(f: InquiryFacts): Stage | null {
  if (f.isPaid) return "won";
  if (f.isDelivered) return "delivered";
  if (f.hasDispatched) return "ship";
  if (f.hasWOComplete) return "ready";
  if (f.hasIssuedWO) return "production";
  if (f.hasSentOffer) return "quoted";
  if (f.hasOutboundReply) return "inConvo";
  return null;
}

/* Actors whose stage placement does NOT lock auto-advance: the reconciler's
   own moves ("auto") + non-deliberate creation (seed / system / import) and
   the enquiry curator (creates cards at intake, never a deliberate stage
   choice). A DELIBERATE move — by a person OR by the copilot ("Sprks AI",
   when the operator asks the AI to move a card) — locks auto out. That's the
   human > copilot > auto precedence: "sprks-ai" / "ai" are intentionally NOT
   here, so a copilot move is respected and never re-driven by auto. */
const SYSTEM_ACTORS = new Set([
  "auto",
  "seed",
  "system",
  "import",
  "ai-curator",
  "curator",
  "",
]);

/* True when the inquiry's CURRENT stage was set by a human operator (not
   the reconciler, a seed, or an AI process). Reads the last stageHistory
   entry's actor. Drives the respect-manual guard. */
export function isStageManuallySet(history?: StageEntry[]): boolean {
  if (!history || history.length === 0) return false;
  const by = (history[history.length - 1]?.by || "").trim().toLowerCase();
  return !SYSTEM_ACTORS.has(by);
}

/* Decide the auto-advance target for an inquiry given observed facts.
   Returns the new stage, or null to leave it as-is. See the three guards
   in the file header. */
export function reconcileStage(
  current: Stage,
  facts: InquiryFacts,
  opts: { manualLock?: boolean } = {},
): Stage | null {
  // (2) terminal-safe
  if (current === "won" || current === "lost" || current === "archived") return null;
  const target = eventDrivenStage(facts);
  if (!target) return null;
  // (1) forward-only
  if (rank(target) <= rank(current)) return null;
  // (3) respect-manual — but advancing out of the default "intake" is
  //     never a deliberate hold, so it's always allowed.
  if (opts.manualLock && current !== "intake") return null;
  return target;
}

/* Brief, filterable client trace for pipeline moves — so a prod issue can be
   diagnosed straight from Chrome DevTools (filter the console on
   "[sprks-pipeline]"). console.debug stays hidden unless DevTools "Verbose" is
   on, so it never clutters the normal console. No-op outside the browser. */
export function logPipeline(event: string, detail: Record<string, unknown>): void {
  if (typeof window === "undefined" || typeof console === "undefined") return;
  // eslint-disable-next-line no-console
  console.debug("[sprks-pipeline]", event, detail);
}

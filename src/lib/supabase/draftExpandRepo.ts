/* Client-side draft expansion helper — Phase 5.
   Calls POST /api/abbreviation/expand with the ShortComposer request +
   conversation context. Returns the real Sonnet-expanded draft, or null
   on failure (the caller surfaces an honest "couldn't draft" state — no
   fabricated fallback).

   Per brief: ai-abbreviated-inbox-and-voice-expansion.md §4.4 Phase 5. */

import type { ExpandRequest, ExpandResponse } from "@/app/api/abbreviation/expand/route";
import type { ShortComposerDraftRequest } from "@/ui/desk/conversation/ShortComposer";

/** The shape every draft path resolves to — the real Sonnet expansion
    (POST /api/abbreviation/expand) and the worker-written aiDraft slot
    both produce this. `isDemo` is true only when the producing model was
    a mock/template (the worker may legitimately flag its own model that
    way); the real Sonnet path always returns false. */
export type DraftExpansionResult = {
  /** The full expanded reply body. */
  body: string;
  /** Short caption above the draft — the "why this wording" affordance. */
  whyThisWording: string;
  /** true = mock/template model; false = real Sonnet expansion. */
  isDemo: boolean;
};

export type RealExpandContext = {
  conversationId: string;
  operatorName?: string;
  counterpartyName?: string;
  tone?: "trade" | "retail";
  /** Language the draft is written in — the client's language (full
      roster since multilingual-inbox, 2026-07-11). */
  operatorLang?: "en" | "fr" | "de" | "ru" | "it" | "nl" | "es";
  /** "ben" | "asma" | "dima" | "laurent" — injects §15 writing-style
      block into the system prompt for persona-accurate drafts. */
  operatorPersonaId?: string;
  /** Delivery channel for this reply — drives the sign-off rule
      (WhatsApp = no signature, email = first-name sign-off). */
  channel?: string;
};

/** What actually went wrong, in words an operator can act on. The old code
 *  collapsed every failure to null and the UI always said "the AI draft service
 *  isn't reachable" — wrong for the two failures that really happen: a
 *  rate-limited model (the service answered, it's just busy) and an
 *  authorisation refusal (it was never called at all). Ben, 2026-08-07. */
export function draftFailureMessage(reason: DraftFailureReason): string {
  switch (reason) {
    case "busy":
      return "The AI is busy right now — give it a moment and try again.";
    case "forbidden":
      return "Couldn't draft a reply — this conversation isn't available to draft from.";
    case "server":
      return "Couldn't draft a reply — the AI draft service returned an error.";
    default:
      return "Couldn't draft a reply — the AI draft service isn't reachable right now.";
  }
}

export type DraftFailureReason =
  /** Model rate-limited / overloaded — the service answered, it's just busy. */
  | "busy"
  /** 401/403 — the route refused before the model was ever called. */
  | "forbidden"
  /** 5xx that isn't a rate limit. */
  | "server"
  /** Network error / no response at all. */
  | "unreachable";

/** Attempt real Sonnet expansion. Returns the draft, or the REASON it
 *  failed so the caller can tell the operator something true. */
export type ExpandDraftOutcome =
  | { ok: true; draft: DraftExpansionResult }
  | { ok: false; reason: DraftFailureReason };

export async function expandDraft(
  req: ShortComposerDraftRequest,
  ctx: RealExpandContext,
): Promise<ExpandDraftOutcome> {
  const body: ExpandRequest = {
    conversationId: ctx.conversationId,
    chipId: req.chipId ?? "freeform",
    freeformText: req.freeformText,
    paramValue: req.param?.value,
    operatorName: ctx.operatorName,
    counterpartyName: ctx.counterpartyName,
    tone: ctx.tone,
    operatorLang: ctx.operatorLang,
    operatorPersonaId: ctx.operatorPersonaId,
    channel: ctx.channel,
  };

  try {
    const res = await fetch("/api/abbreviation/expand", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      /* Read the body before classifying: a 500 carrying the model's own 429
         is a BUSY model, not a broken service, and the operator should be told
         to retry rather than sent chasing an outage. */
      let detail = "";
      try {
        detail = JSON.stringify(await res.json());
      } catch {
        /* no JSON body — classify on status alone */
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, reason: "forbidden" };
      }
      /* "window exhausted" is a BUSY model too (Codex [P2], 2026-08-07). The
         Codex OAuth lane blocks an exhausted subscription window with a 400
         carrying "subscription window exhausted … until <time>", and callOpenAi
         strips the error type on the way out — so none of the terms above
         matched, the operator was shown a generic server error, and the one
         genuinely useful fact in the message (when it comes back) was thrown
         away. Match the lane's own wording. */
      if (
        res.status === 429 ||
        /\b429\b|rate_limit|overloaded|window exhausted|quota/i.test(detail)
      ) {
        return { ok: false, reason: "busy" };
      }
      return { ok: false, reason: "server" };
    }
    const data = (await res.json()) as ExpandResponse;
    if ("error" in data) return { ok: false, reason: "server" };
    // ExpandResponse with isDemo:false is shape-compatible with DraftExpansionResult
    return { ok: true, draft: data as DraftExpansionResult };
  } catch {
    /* fetch itself threw — the only case that really is "not reachable". */
    return { ok: false, reason: "unreachable" };
  }
}

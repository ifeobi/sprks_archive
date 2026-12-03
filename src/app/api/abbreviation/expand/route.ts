/* POST /api/abbreviation/expand
   Phase 5 of ai-abbreviated-inbox-and-voice-expansion.md.

   Receives a ShortComposer action (chip or freeform), fetches the
   conversation's last-2-inbound + rolling summary, and calls
   claude-sonnet-4-5 to produce a voice-aware expanded reply.

   Returns { body, whyThisWording, isDemo: false } on success.
   Returns { error } on failure — the caller surfaces an honest
   "couldn't draft" state (no fabricated fallback).

   Model choice: Sonnet 4.5 — brief lock §15. Haiku handles
   abbreviation (summarise); Sonnet handles expansion (voice-clone
   style replication + nuance). */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { callForAgent } from "@/lib/ai/modelRouter.server";
import { fetchExpansionContext } from "@/lib/supabase/draftExpandRepo.server";
import { getPersonaStyle } from "@/logic/agent/personas";

export type ExpandRequest = {
  conversationId: string;
  /** Chip id — one of the 11 canonical chips, or "freeform". */
  chipId: string;
  freeformText?: string;
  /** Optional chip parameter (date string, price, stone ref, photo ref). */
  paramValue?: string;
  operatorName?: string;
  counterpartyName?: string;
  /** "trade" | "retail" */
  tone?: string;
  /** BCP-47 e.g. "en" | "fr" */
  operatorLang?: string;
  /** Persona id — "ben" | "asma" | "dima" | "laurent".
      When present, injects the persona's §15 writing-style block
      into the system prompt so the draft sounds like that person. */
  operatorPersonaId?: string;
  /** Delivery channel for THIS reply — "whatsapp" | "email" | etc.
      Drives the sign-off rule: WhatsApp ends with no signature; email
      gets a first-name sign-off. Absent → email default. */
  channel?: string;
};

export type ExpandResponse =
  | { body: string; whyThisWording: string; isDemo: false }
  | { error: string };

/* ─── Intent → plain-English description ────────────────────────
   Tells the model what the operator wants to do in one sentence so
   it can frame the reply accordingly. */
function intentDescription(req: ExpandRequest): string {
  switch (req.chipId) {
    case "confirm":
      return "Confirm / agree to what the other party said.";
    case "decline":
      return "Politely decline their proposal while keeping the relationship warm.";
    case "ok":
      return "Acknowledge receipt — a short 'noted, got it' style reply.";
    case "propose-date":
      return `Propose ${req.paramValue ? `a meeting on ${req.paramValue}` : "a date to meet"}, invite them to confirm.`;
    case "counter-offer":
      return `Counter their price with ${req.paramValue ? req.paramValue : "a revised figure"} — explain briefly how we got there.`;
    case "send-quote":
      return `Send a price quote for ${req.paramValue ?? "the stone they asked about"} — mention photos + cert.`;
    case "confirm-shipping":
      return "Confirm that a shipment was received and that counting / photographing is underway.";
    case "send-photos":
      return `Confirm sending photos${req.paramValue ? ` of ${req.paramValue}` : ""} — mention lighting conditions, offer other angles.`;
    case "ask-info":
      return "Ask for more information before going further — specifically their budget and timeline.";
    case "snooze":
      return "Buy time — tell them you need to check a few things and will come back shortly.";
    case "freeform":
      return `The operator jotted a terse shorthand note: "${req.freeformText ?? ""}". Read their INTENT and write the reply that conveys it — silently correcting abbreviations and typos (e.g. "mayb" → maybe, "ok wed 3pm" → agree to meet Wednesday 3pm, "send pics" → offer to send photos, "no thx" → a polite decline). NEVER copy the shorthand characters verbatim into the reply; turn them into complete, correctly-spelled prose.`;
    default:
      return req.freeformText ? `Reply with: "${req.freeformText}"` : "Write a brief polite reply.";
  }
}

function buildSystemPrompt(req: ExpandRequest): string {
  const persona = getPersonaStyle(req.operatorPersonaId);
  const isWhatsApp = (req.channel ?? "").toLowerCase() === "whatsapp";

  /* When we have a persona, it supplies the full voice block which
     already covers language + register + phrasing. Fall back to the
     generic rules when no persona is available. */
  if (persona) {
    return `${persona.promptBlock}

Business context: diamond and jewelry trading (SPRKS — SampleTradingCo, SampleJewelryCo, SampleRetailCo).

Universal rules (override nothing in the voice block above):
- Carats use comma decimals (3,01 not 3.01).
- Never invent: cert numbers, exact prices, dates, or commitments unless the operator's instruction explicitly provides them.
- If a needed fact is missing, leave a short [placeholder] in brackets so the operator can fill it in.
- The operator's instruction may be terse shorthand with abbreviations / typos — interpret the intent and write clean, correctly-spelled prose. NEVER paste the raw shorthand (e.g. "mayb", "ok wed") into the reply.
- Output ONLY the reply body. No subject line, no JSON, no preamble like "Here is the draft".`;
  }

  /* Generic fallback — no persona matched */
  const LANG_NAMES: Record<string, string> = {
    en: "English", fr: "French", de: "German", ru: "Russian",
    it: "Italian", nl: "Dutch", es: "Spanish",
  };
  const lang = LANG_NAMES[(req.operatorLang ?? "en").toLowerCase()] ?? "English";
  const operatorName = req.operatorName ?? "the operator";
  const tone = req.tone === "retail" ? "warm/client-facing" : "direct/trade-desk";

  return `You are drafting a reply on behalf of ${operatorName} in a diamond and jewelry trading business (SPRKS).

Voice rules:
- Write in ${lang}.
- Tone is ${tone} — professional but human; not stiff corporate.
- Carats use comma decimals (3,01 not 3.01). Prices are numbers only, no emoji.
- Never invent: cert numbers, exact prices, dates, or commitments unless the operator's instruction explicitly provides them.
- If a needed fact is missing, leave a short [placeholder] in brackets so the operator can fill it in.
- Keep it concise — diamond traders don't write essays.
- The operator's instruction may be terse shorthand with abbreviations / typos — interpret the intent and write clean, correctly-spelled prose. NEVER paste the raw shorthand (e.g. "mayb", "ok wed") into the reply.
- Output ONLY the reply body${isWhatsApp ? " — no greeting block and NO sign-off or signature (WhatsApp style)" : " (including greeting and sign-off)"}. No subject line, no JSON, no preamble like "Here is the draft".`;
}

function buildUserPrompt(req: ExpandRequest, context: Awaited<ReturnType<typeof fetchExpansionContext>>): string {
  const them = req.counterpartyName ?? "the contact";
  const me = req.operatorName ?? "the operator";
  const parts: string[] = [];

  if (context.rollingSummary) {
    parts.push(`Who this contact is / what the relationship is about:\n${context.rollingSummary}`);
  }

  if (context.recentThread.length > 0) {
    const lines = context.recentThread
      .map((l) => `${l.who === "us" ? "US" : them.toUpperCase()}: ${l.text}`)
      .join("\n");
    parts.push(`Recent exchange (oldest first):\n${lines}`);
  }

  if (context.latestInboundFull) {
    parts.push(
      `The latest message from ${them} — the one you are replying to:\n"""\n${context.latestInboundFull}\n"""`,
    );
  }

  parts.push(`What ${me} wants to do in this reply: ${intentDescription(req)}`);

  /* On WhatsApp, don't force a sign-off here — the persona voice block
     (or, for an operator with no persona, the generic system prompt above)
     governs WhatsApp closings. Forcing the operator's name would override
     Ben's "nothing in WhatsApp" rule and Laurent's "À bientôt !" closing
     alike. Email still gets the explicit first-name sign-off. */
  const isWhatsApp = (req.channel ?? "").toLowerCase() === "whatsapp";
  const baseInstruction = `Write the reply ${me} would send. It must directly ANSWER ${them}'s latest message above and carry ${me}'s intent. Where the thread implies a concrete next step we owe them — a document to send, a date to confirm, a shipment to check, an action to take — name it specifically rather than a vague "noted". Even a bare acknowledgement ("ok", "fine", "got it") must be SPECIFIC to THIS thread: reference the actual stone / shipment / price / question being discussed (e.g. "OK — send the cert on the 5,01 pear") — never a one-word "OK" that could belong to any conversation. Never ask about something the thread already answers.`;
  parts.push(
    isWhatsApp
      ? baseInstruction
      : `${baseInstruction} Sign off as ${req.operatorName ?? "the team"}.`,
  );

  return parts.join("\n\n");
}

/* A one-line caption that tells the operator why this wording was
   chosen — sits in the "ⓘ Why this wording" affordance. */
function buildWhyCaption(req: ExpandRequest): string {
  switch (req.chipId) {
    case "confirm":
      return "Short confirm — leaves room for follow-up without over-committing.";
    case "decline":
      return "Polite no — keeps the relationship open for the next opportunity.";
    case "ok":
      return "Minimal acknowledgement — trade-desk shorthand for 'got it, moving on'.";
    case "propose-date":
      return "You anchor the date, they anchor the time — fastest path to a booked meeting.";
    case "counter-offer":
      return "Lead with the number, offer to explain — signals confidence, not desperation.";
    case "send-quote":
      return "Quote + cert + photos in one send — reduces back-and-forth.";
    case "confirm-shipping":
      return "Receipt confirmed + next step (count/photo) named — sets the right expectation.";
    case "send-photos":
      return "Photos with lighting conditions mentioned — shows professional intake.";
    case "ask-info":
      return "Budget + timeline first — saves everyone a round-trip of wrong suggestions.";
    case "snooze":
      return "Honest hold — signals you're engaged but need a moment.";
    case "freeform":
      return `Expanded your shorthand "${(req.freeformText ?? "").slice(0, 40)}${req.freeformText && req.freeformText.length > 40 ? "…" : ""}" into a polite trade reply.`;
    default:
      return "Voice-expanded based on the conversation context.";
  }
}

export async function POST(req: Request) {
  let body: Partial<ExpandRequest>;
  try {
    body = (await req.json()) as Partial<ExpandRequest>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { conversationId, chipId } = body;
  if (!conversationId || !chipId) {
    return NextResponse.json(
      { error: "conversationId and chipId are required" },
      { status: 400 },
    );
  }

  // Auth gate (added 2026-06-20): this route service-role-reads the conversation
  // + its message bodies (including red/unofficial), so it requires a signed-in
  // operator session — without it anyone could pull messages by conversation id.
  // Same pattern as the refresh-summary / ai-profile proxies.
  const sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const sbAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!sbUrl || !sbAnon) {
    return NextResponse.json({ error: "Supabase env not configured" }, { status: 503 });
  }
  const cookieStore = await cookies();
  const authClient = createServerClient(sbUrl, sbAnon, {
    cookies: { getAll() { return cookieStore.getAll(); }, setAll() {} },
  });
  const { data: userData, error: authErr } = await authClient.auth.getUser();
  if (authErr || !userData?.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Authorize the SPECIFIC conversation, not just "is signed in". The service-role
  // read below bypasses RLS, so a login-only gate let any operator pull another
  // line/entity's (incl. red/unofficial) message bodies by id. The user-scoped
  // client enforces the conversations entity+line wall: if it can't SELECT this
  // conversation, the operator isn't allowed to draft from it. (Freeform expansions
  // carry no conversationId and are unaffected.)
  /* Match on the column the id actually IS. The inbox addresses conversations by
     their legacy key (CV-…) while conversations.id is a uuid column, so a legacy
     key sent into `.eq("id", …)` made Postgres throw "invalid input syntax for
     type uuid" — convErr set, every draft 403'd, and the UI told the operator the
     AI service was unreachable when it had never been called (Ben, 2026-08-07).
     Same resolve-by-shape rule fetchExpansionContext already uses. */
  if (conversationId) {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        conversationId,
      );
    const { data: convVisible, error: convErr } = await authClient
      .from("conversations")
      .select("id")
      .eq(isUuid ? "id" : "legacy_id", conversationId)
      .maybeSingle();
    if (convErr || !convVisible) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
  }

  const fullReq: ExpandRequest = {
    conversationId,
    chipId,
    freeformText: body.freeformText,
    paramValue: body.paramValue,
    operatorName: body.operatorName,
    counterpartyName: body.counterpartyName,
    tone: body.tone,
    operatorLang: body.operatorLang,
    operatorPersonaId: body.operatorPersonaId,
    channel: body.channel,
  };

  try {
    const context = await fetchExpansionContext(conversationId);
    const r = await callForAgent("abbrev-expand", {
      system: buildSystemPrompt(fullReq),
      user: buildUserPrompt(fullReq, context),
      maxTokens: 700,
    });

    if (!r.ok) {
      return NextResponse.json({ error: r.error }, { status: 500 });
    }
    if (!r.text) {
      return NextResponse.json(
        { error: "Model returned empty response." },
        { status: 500 },
      );
    }

    const response: ExpandResponse = {
      body: r.text,
      whyThisWording: buildWhyCaption(fullReq),
      isDemo: false,
    };
    return NextResponse.json(response);
  } catch (err) {
    console.error("[abbreviation/expand]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}

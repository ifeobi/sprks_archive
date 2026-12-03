"use client";

/* ═══ OutboundLanguageStrip — the composer's language trust surface ═══
   Sits between the Scheduled strip and the composer (multilingual-inbox
   §4). Two mutually-exclusive states:

   1. HOLD PREVIEW — a queued send is auto-translating: show the operator
      exactly what will leave (client-language text) AND what it reads
      back as in their own words (INV-7 — never fire unseen text). The
      countdown button stays the undo surface; this is the content.

   2. TRUST CHIP — the client's language differs from what the operator
      is typing and auto-translate is OFF for this thread: a one-time
      "translate your replies?" ask. "Yes, always" flips the existing
      releaseTrust.autoTranslate flag (persisted); "No" is remembered
      per conversation and never re-asked (AC-9). */

import { useMemo, useState } from "react";
import type { Conversation } from "@/data/conversations";
import { DEFAULT_RELEASE_TRUST } from "@/data/conversations";
import { usePendingSend } from "@/ui/desk/conversation/PendingSend";
import { useDraftBody } from "@/ui/desk/conversation/draftBodyStore";
import { detectSenderLanguage, isTranslatable } from "@/logic/ai/translatorAgent";
import type { ClientLanguageInfo } from "@/logic/lang/clientLanguage";
import {
  langLabel,
  readsAsWritten,
  showsBothFor,
} from "@/lib/lang/userLanguages";
import { useUserLanguages } from "@/lib/lang/useUserLanguages";
import { LangTag } from "@/ui/shared/LangTag";
import { makeDismissedMap } from "@/ui/desk/conversation/dismissedMap";

/* "No" memory — per conversation, survives reload. Shared capped map. */
const dismissedMap = makeDismissedMap("sprks.inbox.autotranslate-chip-dismissed.v1");

export function OutboundLanguageStrip({
  conversation,
  clientLangInfo,
  contactName,
  onEnableAutoTranslate,
}: {
  conversation: Conversation;
  clientLangInfo: ClientLanguageInfo;
  contactName: string;
  onEnableAutoTranslate: () => void;
}) {
  const pendingSend = usePendingSend();
  const draft = useDraftBody();
  const [dismissedTick, setDismissedTick] = useState(0);
  /* Hook order: must run before the hold-preview early return below. */
  const { languages: viewerLangs, status: prefsStatus } = useUserLanguages();

  const pending = pendingSend.getPending(conversation.id);
  const tr = pending?.translation;

  /* ── State 1: the hold preview ── */
  if (pending && tr) {
    return (
      <div className="mx-3 mb-1.5 rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[11px] leading-snug">
        {tr.status === "pending" && (
          <div className="text-gray-500 inline-flex items-center gap-1">
            <span aria-hidden>🌐</span> Translating into{" "}
            {langLabel(tr.targetLang)} — it sends only once you can see it
            here…
          </div>
        )}
        {tr.status === "ready" && (
          <div className="space-y-0.5">
            <div className="text-gray-700">
              <span className="inline-flex items-center gap-1 mr-1 align-middle">
                <LangTag lang={tr.targetLang} />
                <span className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">
                  sends as
                </span>
              </span>
              <span className="whitespace-pre-wrap break-words">{tr.body}</span>
            </div>
            {tr.backTranslation && (
              <div className="text-gray-500">
                <span className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mr-1">
                  reads back as
                </span>
                <span className="whitespace-pre-wrap break-words">
                  {tr.backTranslation}
                </span>
              </div>
            )}
          </div>
        )}
        {tr.status === "failed" && (
          <div className="text-amber-700 inline-flex items-center gap-1">
            <span aria-hidden>⚠️</span>
            {tr.failReason === "guard"
              ? "Translation didn't keep the numbers exact — your message goes exactly as you typed it."
              : "Translation unavailable — your message goes exactly as you typed it."}
          </div>
        )}
      </div>
    );
  }

  /* ── State 2: the one-time trust chip — tier-prefilled (language-tiers
     decision 11) ──
     · thread language in the viewer's asWritten set → the chip NEVER
       shows (they read + write it themselves; the offer is noise);
     · thread language in their getting-by tier → the chip appears
       PROACTIVELY (no typing needed) suggesting ON — a 65%-Dutch reader
       answering a Dutch client is the exact person auto-translate serves;
     · anything else → today's behavior (typed-language mismatch). */
  const trust = conversation.releaseTrust ?? DEFAULT_RELEASE_TRUST;
  void dismissedTick;
  const dismissed = dismissedMap.isDismissed(conversation.id);
  const prefsReady = prefsStatus === "ready";
  const suppressedByTier =
    prefsReady && readsAsWritten(clientLangInfo.lang, viewerLangs);
  const proactiveByTier =
    prefsReady && showsBothFor(clientLangInfo.lang, viewerLangs);
  const typedLang =
    draft.conversationId === conversation.id &&
    draft.mode === "client" &&
    draft.body.trim().length >= 8
      ? detectSenderLanguage(draft.body)
      : null;
  const typedTrigger =
    typedLang !== null &&
    typedLang !== clientLangInfo.lang &&
    isTranslatable(typedLang);
  const shouldOffer =
    !trust.autoTranslate &&
    !dismissed &&
    !suppressedByTier &&
    isTranslatable(clientLangInfo.lang) &&
    (proactiveByTier || typedTrigger);

  if (!shouldOffer) return null;

  return (
    <div className="mx-3 mb-1.5 rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[11px] text-gray-700 flex items-center gap-2 flex-wrap">
      <span className="inline-flex items-center gap-1 flex-wrap">
        <LangTag lang={clientLangInfo.lang} /> {contactName} reads{" "}
        <span className="font-medium">{langLabel(clientLangInfo.lang)}</span> —
        auto-translate your replies? You&apos;ll always see what goes out.
      </span>
      <span className="ml-auto inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={onEnableAutoTranslate}
          className="px-2 py-0.5 rounded border border-gray-300 bg-white text-[10px] font-medium text-gray-800 hover:bg-gray-100"
        >
          Yes, always
        </button>
        <button
          type="button"
          onClick={() => {
            dismissedMap.dismiss(conversation.id);
            setDismissedTick((t) => t + 1);
          }}
          className="px-2 py-0.5 rounded border border-gray-200 bg-white text-[10px] text-gray-500 hover:bg-gray-50"
        >
          No
        </button>
      </span>
    </div>
  );
}

"use client";

/* ═══ TranslatedText — render one string in the viewer's language ═══
   The inline primitive for AI-panel content + list previews
   (multilingual-inbox §4). Both sources now DETECT first:

   - source="ai" (default): worker-generated text. It was treated as a
     guaranteed English pivot; that assumption is false. Only two of the
     worker's AI outputs pin their language at all — most prompts name no
     output language, so the prose drifts into the language of whatever it
     summarized (a French thread yields a French rolling summary). Asserting
     English there showed unreadable French to an English-reading viewer and
     skipped the call that would have fixed it. So: detect on the text, and
     fall back to the English pivot only when detection can't decide.
   - source="client": the counterparty's raw words (list preview lines).
     Same detection, same fallback-free path — an undetectable snippet is
     left exactly as written.

   Renders the original until (and unless) a translation arrives —
   loading and failure both fall back to the original text (FORB-2
   fail direction). Results ride the capped localStorage LRU in
   translateClient, so reopened lists/panels render instantly. */

import { useUserLanguages } from "@/lib/lang/useUserLanguages";
import { needsArrivalRendering } from "@/lib/lang/userLanguages";
import { useAutoTranslateText } from "@/logic/lang/useAutoTranslate";
import { detectMessageLanguage } from "@/logic/lang/clientLanguage";

export function TranslatedText({
  text,
  source = "ai",
}: {
  text: string;
  source?: "ai" | "client";
}) {
  const { languages, status } = useUserLanguages();
  const sniffed = detectMessageLanguage({ body: text }, 8);
  /* AI text keeps the English pivot as a FALLBACK only — a line too short
     to detect ("Ok", a bare price) is the one case where the worker's
     English default is still the best guess, and a short line costs
     nothing to translate wrongly. Client text stays null: never invent a
     language for someone else's words. */
  const detected = sniffed ?? (source === "ai" ? "en" : null);
  /* The shared tier rule (needsArrivalRendering): as written when the
     viewer reads the language, arrival otherwise — and never x → x when
     the text is already in their arrival language. Getting-by translates
     too: the dual display is a feed affordance; a compact line has no room
     for both. Never fires before the preference resolves (renders the
     original, zero calls). */
  const enabled =
    status === "ready" &&
    text.trim() !== "" &&
    needsArrivalRendering(detected, languages);
  const st = useAutoTranslateText({
    enabled,
    text,
    targetLang: languages.arrival,
  });
  return <>{enabled && st.status === "done" && st.text ? st.text : text}</>;
}

/* ═══ translatorAgent — LOCAL language heuristics ═══
   Originally the Tier-1 translator STUB (inbox-pipeline-v2 §2 d19); the
   mock dictionary is gone since 2026-07-11 (multilingual-inbox brief).
   Real translation = /api/translate (detect + translate + back-translate
   behind the verbatim number/code guard), consumed by the PendingSend
   hold, which stores on fire:
     - body             = translation in the client's language
     - bodyLanguage     = the client's language
     - bodyTranslations = { [senderLang]: originalBody }
     - recallableUntil  = fire + 10s (ClientBubble's Undo swap)

   What REMAINS here: the cheap in-browser heuristics used before any
   network call — detectSenderLanguage (composer-side typed-language
   detection + thin-thread fallback in clientLanguage.ts) and
   isTranslatable (roster gate). Scope: en fr de ru it nl es (shared
   roster in src/lib/lang/userLanguages.ts); ar/zh still deferred. */

/* The roster now lives in src/lib/lang/userLanguages.ts — ONE source for
   viewer + client + translator languages (multilingual-inbox brief,
   2026-07-10). es joined the scope per Ben; ar/zh stay deferred. */
import { LANGS, type Lang } from "@/lib/lang/userLanguages";

export type TranslatorLang = Lang;

export const TRANSLATOR_TARGETS: TranslatorLang[] = [...LANGS];

/** Is the given language in scope for auto-translate? */
export function isTranslatable(lang: string | undefined): lang is TranslatorLang {
  return (
    !!lang && (TRANSLATOR_TARGETS as readonly string[]).includes(lang)
  );
}

/** Heuristic sender-language detector. Looks at diacritics and a small
    set of high-frequency function words per language. Returns null if
    it can't decide confidently — caller should treat that as "don't
    translate" rather than guessing. */
export function detectSenderLanguage(text: string): TranslatorLang | null {
  const t = text.toLowerCase();
  if (!t.trim()) return null;

  /* Russian — Cyrillic alphabet is the strongest signal. */
  if (/[\u0400-\u04ff]/.test(t)) return "ru";

  /* German diacritics + common particles. */
  const deHit =
    /[äöüß]/.test(t) ||
    /\b(ich|bitte|vielen dank|danke|guten tag|mit freundlichen|kein|wieder|zur(ü|u)ck|gerne|nicht|und)\b/.test(t);
  if (deHit) return "de";

  /* French accents + common particles. */
  const frHit =
    /[àâçéèêëîïôûùüÿœ]/.test(t) ||
    /\b(bonjour|merci|cordialement|n'hésitez|nous sommes|je vous)\b/.test(t);
  if (frHit) return "fr";

  /* Spanish — ñ / inverted punctuation are unique; common courtesy words
     checked on word level. Runs BEFORE Italian (shared accent range). */
  const esHit =
    /[ñ¿¡]/.test(t) ||
    /\b(hola|gracias|buenos días|buenas tardes|por favor|saludos|un saludo|usted)\b/.test(t);
  if (esHit) return "es";

  /* Italian — accents + greeting. */
  const itHit =
    /[àèéìòù]/.test(t) ||
    /\b(salve|grazie|cordiali saluti|buongiorno|cari saluti)\b/.test(t);
  if (itHit) return "it";

  /* Dutch — common particles. Diacritic overlap with de/fr so we check
     last and only on word-level signals. */
  const nlHit = /\b(goedendag|bedankt|met vriendelijke groet|graag|hartelijk)\b/.test(
    t,
  );
  if (nlHit) return "nl";

  /* English is the fallback — most of the demo seed is English and
     clients whose language we don't detect default to English anyway. */
  if (/\b(hello|hi|thanks|regards|best|please|kind regards|tomorrow|today|sorry)\b/.test(t)) {
    return "en";
  }

  return null;
}

/* The mock phrase-dictionary translator that used to live below was
   DELETED 2026-07-11 (multilingual-inbox brief): real outbound
   translation now happens in /api/translate (detect + translate +
   back-translate behind the verbatim number/code guard), consumed by
   the PendingSend hold. This module keeps only the LOCAL heuristics —
   detectSenderLanguage + isTranslatable — used for cheap composer-side
   language detection before any network call. */

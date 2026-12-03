/* ═══ clientLanguage — the per-contact "they speak X" anchor ═══

   Replaces the mock name-based inferClientLanguage heuristic
   (releaseCaption.ts) everywhere. Precedence (multilingual-inbox
   CONTRACT INV-2):

     1. manual override on the contact (contact.preferredLanguage)
     2. the latest CONFIDENT inbound message language
     3. majority over weaker inbound detections
     4. "en"

   Confidence (spar fold-in, EDGE-2): a stored bodyLanguage (detected by
   the translate route over the full body) is always confident; the
   local heuristic only counts as confident on ≥ MIN_CONFIDENT_LETTERS
   letters — "👍", "Ok", a bare number or an emoji run can never flip a
   client's language. Code-switched one-liners fall to the majority
   pool. Pure + dependency-light: unit-testable without React. */

import { detectSenderLanguage } from "@/logic/ai/translatorAgent";
import { isLang, type Lang } from "@/lib/lang/userLanguages";

export type LanguageSource = "manual" | "detected" | "default";

export interface ClientLanguageInfo {
  lang: Lang;
  source: LanguageSource;
}

/** The subset of Message the resolver needs — keeps it callable from
    DeskStore, ConversationPanel and ReleaseDialog without import cycles. */
export type LangMessageLike = {
  direction?: string;
  visibility?: string;
  body?: string | null;
  bodyLanguage?: string;
  createdAt?: string;
};

const MIN_CONFIDENT_LETTERS = 12;
const MIN_WEAK_LETTERS = 4;
const SCAN_CAP = 50;

function letterCount(text: string): number {
  /* Strip URLs + handles first — "https://gia.edu/report" is Latin
     letters but says nothing about the writer's language. */
  const stripped = text.replace(/https?:\/\/\S+|www\.\S+|@\S+/gi, " ");
  const m = stripped.match(/\p{L}/gu);
  return m ? m.length : 0;
}

/** Language of ONE message: stored detection first (route-stamped over
    the full body = confident), else the local heuristic gated by length.
    Returns null when nothing confident enough. */
export function detectMessageLanguage(
  m: LangMessageLike,
  minLetters: number = MIN_CONFIDENT_LETTERS,
): Lang | null {
  const stored = (m.bodyLanguage ?? "").toLowerCase();
  if (isLang(stored)) return stored;
  const body = m.body ?? "";
  if (letterCount(body) < minLetters) return null;
  const heur = detectSenderLanguage(body);
  return heur && isLang(heur) ? heur : null;
}

function inboundNewestFirst(messages: LangMessageLike[]): LangMessageLike[] {
  return messages
    .filter((m) => m.direction === "in" && m.visibility !== "team")
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, SCAN_CAP);
}

/** Full resolution incl. WHY — the UI chip needs "detected" vs "set by
    you"; the send paths just take .lang. */
export function resolveClientLanguageInfo(
  contact: unknown,
  messages: LangMessageLike[],
): ClientLanguageInfo {
  /* 1 — manual override. "auto" (or anything non-roster) = not set. */
  const manual = (
    (contact as { preferredLanguage?: unknown } | null | undefined)
      ?.preferredLanguage ?? ""
  )
    .toString()
    .toLowerCase();
  if (isLang(manual)) return { lang: manual, source: "manual" };

  const inbound = inboundNewestFirst(messages);

  /* 2 — latest confident inbound. */
  for (const m of inbound) {
    const lang = detectMessageLanguage(m);
    if (lang) return { lang, source: "detected" };
  }

  /* 3 — majority over weak detections (short messages, thin threads). */
  const tally = new Map<Lang, number>();
  for (const m of inbound) {
    const lang = detectMessageLanguage(m, MIN_WEAK_LETTERS);
    if (lang) tally.set(lang, (tally.get(lang) ?? 0) + 1);
  }
  let best: Lang | null = null;
  let bestN = 0;
  for (const [lang, n] of tally) {
    if (n > bestN) {
      best = lang;
      bestN = n;
    }
  }
  if (best) return { lang: best, source: "detected" };

  /* 4 — the fallback. */
  return { lang: "en", source: "default" };
}

export function resolveClientLanguage(
  contact: unknown,
  messages: LangMessageLike[],
): Lang {
  return resolveClientLanguageInfo(contact, messages).lang;
}

export interface ClientLanguagesInfo {
  /** Distinct languages the contact writes in, newest-first, capped. May
      include codes OUTSIDE the 7-language translation roster (pt, ar, zh…)
      — this is a display list, not a send target, so it stays as string. */
  langs: string[];
  source: LanguageSource;
}

const MAX_DISPLAY_LANGS = 3;

/** Like resolveClientLanguageInfo, but returns the FULL set of languages a
    contact actually writes in (newest-first, deduped, capped) — so a
    genuinely bilingual client reads as "EN · DE" instead of one badge that
    flip-flops to whichever language they last used. A manual pin collapses
    the set to that single language. Display-only: the send + translate
    paths keep taking the singular resolver's one .lang. */
export function resolveClientLanguages(
  contact: unknown,
  messages: LangMessageLike[],
): ClientLanguagesInfo {
  /* 1 — manual override collapses the set to one. */
  const manual = (
    (contact as { preferredLanguage?: unknown } | null | undefined)
      ?.preferredLanguage ?? ""
  )
    .toString()
    .toLowerCase();
  if (isLang(manual)) return { langs: [manual], source: "manual" };

  const inbound = inboundNewestFirst(messages);

  /* 2 — confident, newest-first, distinct. A stored body language is
     route-stamped over the full body and is confident even when it's
     OUTSIDE the translation roster (pt, ar, zh…). This row is display-only,
     so keep the real code rather than gating it to the roster like the send
     path does — else a Portuguese client would read "EN · assumed" while
     every one of their messages already tags "PT". Falls back to the
     length-gated heuristic (roster-only) when nothing is stored. */
  const confident: string[] = [];
  const seen = new Set<string>();
  const add = (code: string | null | undefined) => {
    const c = (code ?? "").toLowerCase().trim();
    if (c && !seen.has(c)) {
      seen.add(c);
      confident.push(c);
    }
  };
  for (const m of inbound) {
    const stored = (m.bodyLanguage ?? "").toLowerCase().trim();
    if (stored) add(stored);
    else add(detectMessageLanguage(m));
  }
  if (confident.length) {
    return { langs: confident.slice(0, MAX_DISPLAY_LANGS), source: "detected" };
  }

  /* 3 — weak fallback for thin/short threads. Distinct, newest-first. */
  const weak: string[] = [];
  const seenWeak = new Set<string>();
  for (const m of inbound) {
    const lang = detectMessageLanguage(m, MIN_WEAK_LETTERS);
    if (lang && !seenWeak.has(lang)) {
      seenWeak.add(lang);
      weak.push(lang);
    }
  }
  if (weak.length) {
    return { langs: weak.slice(0, MAX_DISPLAY_LANGS), source: "detected" };
  }

  /* 4 — the fallback. */
  return { langs: ["en"], source: "default" };
}

/* ═══ Broad language catalogue — the "which languages do YOU read" list ═══

   Brief language-tiers-onboarding decision 1: the three READING tiers
   (mother tongue / fluent / getting by) pick from a broad curated list —
   the 7 engine languages first, then the trade's real languages (Antwerp
   reality: Hebrew, Yiddish, Gujarati, Hindi, Arabic, Armenian…), then a
   searchable rest. "Don't translate this for me" needs no engine support,
   so reading tiers are open codes; only the ARRIVAL language (render
   target) stays engine-7 — that constraint lives in userLanguages.ts.

   Pure data + lookup helpers, React-free and server-safe. userLanguages.ts
   imports NAME_BY_CODE for honest labels ("Auto-translated from Hebrew",
   badge text); the type-only Lang import below is erased at compile time,
   so there is no runtime import cycle. */

import type { Lang } from "./userLanguages";

export interface LanguageEntry {
  /** Lowercase ISO 639-1 code (the same code space the detector emits). */
  code: string;
  /** English name — used in badges + running copy. */
  name: string;
  /** Native self-name — shown next to the English name in pickers. */
  native: string;
}

/* ── The 7 engine languages (mirror of userLanguages.LANGS — the only
      codes SPRKS can WRITE to you in) ─────────────────────────────── */

export const ENGINE_LANGUAGES: readonly LanguageEntry[] = [
  { code: "en", name: "English", native: "English" },
  { code: "fr", name: "French", native: "Français" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "ru", name: "Russian", native: "Русский" },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "nl", name: "Dutch", native: "Nederlands" },
  { code: "es", name: "Spanish", native: "Español" },
];

/* ── The trade's real languages (curated, shown before the rest in
      search results — diamond/jewelry world reality) ──────────────── */

export const TRADE_LANGUAGES: readonly LanguageEntry[] = [
  { code: "he", name: "Hebrew", native: "עברית" },
  { code: "yi", name: "Yiddish", native: "ייִדיש" },
  { code: "gu", name: "Gujarati", native: "ગુજરાતી" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "ar", name: "Arabic", native: "العربية" },
  { code: "hy", name: "Armenian", native: "Հայերեն" },
  { code: "pl", name: "Polish", native: "Polski" },
  { code: "pt", name: "Portuguese", native: "Português" },
  { code: "zh", name: "Chinese", native: "中文" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "uk", name: "Ukrainian", native: "Українська" },
  { code: "fa", name: "Persian (Farsi)", native: "فارسی" },
  { code: "ja", name: "Japanese", native: "日本語" },
];

/* ── The searchable rest (standard ISO 639-1 set, alphabetical by
      English name). Kept to living, plausibly-encountered languages. ── */

const REST_LANGUAGES: readonly LanguageEntry[] = [
  { code: "af", name: "Afrikaans", native: "Afrikaans" },
  { code: "sq", name: "Albanian", native: "Shqip" },
  { code: "am", name: "Amharic", native: "አማርኛ" },
  { code: "az", name: "Azerbaijani", native: "Azərbaycanca" },
  { code: "eu", name: "Basque", native: "Euskara" },
  { code: "be", name: "Belarusian", native: "Беларуская" },
  { code: "bn", name: "Bengali", native: "বাংলা" },
  { code: "bs", name: "Bosnian", native: "Bosanski" },
  { code: "bg", name: "Bulgarian", native: "Български" },
  { code: "my", name: "Burmese", native: "မြန်မာစာ" },
  { code: "ca", name: "Catalan", native: "Català" },
  { code: "hr", name: "Croatian", native: "Hrvatski" },
  { code: "cs", name: "Czech", native: "Čeština" },
  { code: "da", name: "Danish", native: "Dansk" },
  { code: "et", name: "Estonian", native: "Eesti" },
  { code: "fi", name: "Finnish", native: "Suomi" },
  { code: "ka", name: "Georgian", native: "ქართული" },
  { code: "el", name: "Greek", native: "Ελληνικά" },
  { code: "ha", name: "Hausa", native: "Hausa" },
  { code: "hu", name: "Hungarian", native: "Magyar" },
  { code: "is", name: "Icelandic", native: "Íslenska" },
  { code: "ig", name: "Igbo", native: "Igbo" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "ga", name: "Irish", native: "Gaeilge" },
  { code: "kn", name: "Kannada", native: "ಕನ್ನಡ" },
  { code: "kk", name: "Kazakh", native: "Қазақша" },
  { code: "km", name: "Khmer", native: "ខ្មែរ" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "ku", name: "Kurdish", native: "Kurdî" },
  { code: "ky", name: "Kyrgyz", native: "Кыргызча" },
  { code: "lo", name: "Lao", native: "ລາວ" },
  { code: "lv", name: "Latvian", native: "Latviešu" },
  { code: "lt", name: "Lithuanian", native: "Lietuvių" },
  { code: "lb", name: "Luxembourgish", native: "Lëtzebuergesch" },
  { code: "mk", name: "Macedonian", native: "Македонски" },
  { code: "ms", name: "Malay", native: "Bahasa Melayu" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" },
  { code: "mt", name: "Maltese", native: "Malti" },
  { code: "mr", name: "Marathi", native: "मराठी" },
  { code: "mn", name: "Mongolian", native: "Монгол" },
  { code: "ne", name: "Nepali", native: "नेपाली" },
  { code: "no", name: "Norwegian", native: "Norsk" },
  { code: "ps", name: "Pashto", native: "پښتو" },
  { code: "pa", name: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { code: "ro", name: "Romanian", native: "Română" },
  { code: "sr", name: "Serbian", native: "Српски" },
  { code: "sn", name: "Shona", native: "chiShona" },
  { code: "sd", name: "Sindhi", native: "سنڌي" },
  { code: "si", name: "Sinhala", native: "සිංහල" },
  { code: "sk", name: "Slovak", native: "Slovenčina" },
  { code: "sl", name: "Slovenian", native: "Slovenščina" },
  { code: "so", name: "Somali", native: "Soomaali" },
  { code: "sw", name: "Swahili", native: "Kiswahili" },
  { code: "sv", name: "Swedish", native: "Svenska" },
  { code: "tg", name: "Tajik", native: "Тоҷикӣ" },
  { code: "ta", name: "Tamil", native: "தமிழ்" },
  { code: "te", name: "Telugu", native: "తెలుగు" },
  { code: "th", name: "Thai", native: "ไทย" },
  { code: "ti", name: "Tigrinya", native: "ትግርኛ" },
  { code: "ur", name: "Urdu", native: "اردو" },
  { code: "uz", name: "Uzbek", native: "Oʻzbekcha" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" },
  { code: "cy", name: "Welsh", native: "Cymraeg" },
  { code: "xh", name: "Xhosa", native: "isiXhosa" },
  { code: "yo", name: "Yoruba", native: "Yorùbá" },
  { code: "zu", name: "Zulu", native: "isiZulu" },
];

/* ── Combined catalogue (engine → trade → rest, deduped by code) ──── */

export const ALL_LANGUAGES: readonly LanguageEntry[] = (() => {
  const seen = new Set<string>();
  const out: LanguageEntry[] = [];
  for (const e of [...ENGINE_LANGUAGES, ...TRADE_LANGUAGES, ...REST_LANGUAGES]) {
    if (!seen.has(e.code)) {
      seen.add(e.code);
      out.push(e);
    }
  }
  return out;
})();

/** code → English name, for every catalogued language. */
export const NAME_BY_CODE: Readonly<Record<string, string>> = Object.fromEntries(
  ALL_LANGUAGES.map((e) => [e.code, e.name]),
);

export function languageEntry(code: string | null | undefined): LanguageEntry | undefined {
  if (!code) return undefined;
  const c = code.toLowerCase();
  return ALL_LANGUAGES.find((e) => e.code === c);
}

/** Is this code one of the 7 the engine can WRITE (arrival candidates)? */
export function isEngineCode(code: string): code is Lang {
  return ENGINE_LANGUAGES.some((e) => e.code === code.toLowerCase());
}

/** Search the catalogue: matches code, English name, or native name,
    case-insensitive. Rank: engine langs, then trade langs, then rest —
    prefix matches before substring matches within each band. */
export function searchLanguages(query: string): LanguageEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...ALL_LANGUAGES];
  const band = (e: LanguageEntry): number =>
    ENGINE_LANGUAGES.some((x) => x.code === e.code)
      ? 0
      : TRADE_LANGUAGES.some((x) => x.code === e.code)
        ? 1
        : 2;
  const score = (e: LanguageEntry): number | null => {
    const hay = [e.code, e.name.toLowerCase(), e.native.toLowerCase()];
    if (hay.some((h) => h.startsWith(q))) return 0;
    if (hay.some((h) => h.includes(q))) return 1;
    return null;
  };
  return ALL_LANGUAGES.map((e) => ({ e, s: score(e), b: band(e) }))
    .filter((x): x is { e: LanguageEntry; s: number; b: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.b - b.b || a.e.name.localeCompare(b.e.name))
    .map((x) => x.e);
}

/* ═══ User languages — the per-operator language preference (v2, three tiers) ═══

   What this owns (brief: language-tiers-onboarding, locked 2026-07-16 —
   revises multilingual-inbox decisions 1/2/3):
   - The 7-language ENGINE roster (en fr de ru it nl es) — the only
     languages SPRKS can WRITE to a person in (arrival candidates,
     translation targets). Reading tiers are OPEN broad codes — "don't
     translate Hebrew for me" needs no engine support.
   - The v2 blob: mothers (≥1, REQUIRED) · fluent · gettingBy — three
     disjoint tiers of codes — plus `arrival`, the language AI briefings,
     summaries and translations render in for this viewer. Arrival must
     be an engine language AND inside the person's reading set.
   - Derived reading rules: asWritten = mothers ∪ fluent (rendered
     exactly as written, zero translation calls); gettingBy = translated
     into arrival WITH the original visible beneath; everything else =
     translated, original one tap away.
   - Identity-keyed client storage: a CONFIRMED cache (holds ONLY
     server-confirmed values), a PENDING retry marker (a choice whose
     server save failed — session-scoped), and the legacy v1 blob
     adapter. The server row (user_language_prefs) is the truth; the
     react glue in useUserLanguages.ts owns fetch/save orchestration.

   What it does NOT own:
   - Identity resolution (src/lib/auth/* — the hook layer passes the
     RESOLVED operator id in; nothing here defaults to the static seed
     id, that was the shared-machine wart this rev kills)
   - Translation calls (src/logic/lang/translateClient.ts)
   - The client/contact language anchor (src/logic/lang/clientLanguage.ts)

   React-free and server-safe: the sanitizer runs in the API route too. */

import { NAME_BY_CODE } from "./languageList";

/* ─── Engine roster (what SPRKS can write) ────────────────────────── */

export type Lang = "en" | "fr" | "de" | "ru" | "it" | "nl" | "es";

export const LANGS: readonly Lang[] = ["en", "fr", "de", "ru", "it", "nl", "es"];

export const LANG_META: Record<Lang, { name: string; native: string }> = {
  en: { name: "English", native: "English" },
  fr: { name: "French", native: "Français" },
  de: { name: "German", native: "Deutsch" },
  ru: { name: "Russian", native: "Русский" },
  it: { name: "Italian", native: "Italiano" },
  nl: { name: "Dutch", native: "Nederlands" },
  es: { name: "Spanish", native: "Español" },
};

export function isLang(x: unknown): x is Lang {
  return typeof x === "string" && (LANGS as readonly string[]).includes(x);
}

/** Human-readable name for any code — engine, trade or rest. Falls back
    to the upper-cased code so honesty labels never render blank. */
export function langLabel(code: string | null | undefined): string {
  if (!code) return "another language";
  const c = code.toLowerCase();
  return LANG_META[c as Lang]?.name ?? NAME_BY_CODE[c] ?? code.toUpperCase();
}

/* ─── The v2 blob ─────────────────────────────────────────────────── */

export interface UserLanguagesV2 {
  /** Mother tongue(s) — ≥1 required, broad lowercase codes. */
  mothers: string[];
  /** Fluent — read without translation. Disjoint from mothers. */
  fluent: string[];
  /** Getting by — partly understood; shown translated WITH the original. */
  gettingBy: string[];
  /** What AI content + translations render in. Engine lang ∈ reading set. */
  arrival: Lang;
}

/** Neutral default while unresolved/unset — behaves exactly like today's
    English viewer. NOT a valid "chosen" state (the card decides on the
    server row, never on equality with this). */
export const DEFAULT_USER_LANGUAGES_V2: UserLanguagesV2 = {
  mothers: ["en"],
  fluent: [],
  gettingBy: [],
  arrival: "en",
};

/** The three tier arrays alone — every set helper keys on these, so
    callers mid-compose (no arrival yet) use the same functions as
    callers holding a full blob. */
export type LanguageTiers = Pick<
  UserLanguagesV2,
  "mothers" | "fluent" | "gettingBy"
>;

/** mothers ∪ fluent ∪ gettingBy, tier order, deduped. */
export function readingSetOf(ul: LanguageTiers): string[] {
  return [...new Set([...ul.mothers, ...ul.fluent, ...ul.gettingBy])];
}

/** Structural equality of two v2 blobs — used to skip a needless re-emit when
    a cross-tab/device sync carries the SAME choice. Tier arrays are compared in
    order (the sanitizer keeps tier + pick order stable, so equal choices produce
    equal arrays); a false negative only costs a harmless redundant reconcile. */
export function sameUserLanguagesV2(a: UserLanguagesV2, b: UserLanguagesV2): boolean {
  const sameList = (x: string[], y: string[]) =>
    x.length === y.length && x.every((v, i) => v === y[i]);
  return (
    a.arrival === b.arrival &&
    sameList(a.mothers, b.mothers) &&
    sameList(a.fluent, b.fluent) &&
    sameList(a.gettingBy, b.gettingBy)
  );
}

/** mothers ∪ fluent — rendered as written, zero translation calls. */
export function asWrittenSetOf(ul: LanguageTiers): string[] {
  return [...new Set([...ul.mothers, ...ul.fluent])];
}

/** Does this viewer read `code` as written (no translation at all)?
    Unknown/empty codes are NOT in the set — the caller decides what to
    do with undetected languages. */
export function readsAsWritten(
  code: string | null | undefined,
  ul: UserLanguagesV2,
): boolean {
  if (!code) return false;
  const c = code.toLowerCase();
  return ul.mothers.includes(c) || ul.fluent.includes(c);
}

/** Broad tier code from any tag the pipeline emits ("en-US" → "en"). The
    tiers store broad codes, so a regional tag must fold before comparing
    or a viewer's own language reads as foreign. */
export function broadCode(code: string): string {
  return code.trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

/** THE rule: must text written in `code` be re-rendered into this
    viewer's arrival language? False = show it exactly as it is, zero
    translation calls.

    Every surface that displays language-bearing text keys on this one
    function — message bodies, the AI summary headline, panel/list text —
    so one preference change moves all of them together and a new surface
    can't quietly invent its own rule. Two ways to answer no:
      1. the viewer reads it as written (mothers ∪ fluent), or
      2. it is ALREADY their arrival language (never translate x → x).
    An unknown/empty code is never "needs translation" — the caller owns
    the undetected-language probe path.

    This exists because the AI summary keyed on `arrival !== "en"` alone:
    it re-rendered an English summary in German for a viewer whose own
    saved setting lists English as fluent (Ben, 2026-08-08), while the
    inbox list and AI panels — which DO consult the tiers — kept it
    English. The 2026-07-16 primary→arrival sweep moved the target here
    and never brought the skip-set half with it. */
export function needsArrivalRendering(
  code: string | null | undefined,
  ul: UserLanguagesV2,
): boolean {
  if (!code) return false;
  const c = broadCode(code);
  if (!c) return false;
  if (readsAsWritten(c, ul)) return false;
  return c !== ul.arrival;
}

/** Getting-by language → translated into arrival with the ORIGINAL
    visible beneath (translation first, dimmed original). */
export function showsBothFor(
  code: string | null | undefined,
  ul: UserLanguagesV2,
): boolean {
  if (!code) return false;
  return ul.gettingBy.includes(code.toLowerCase());
}

/** Engine languages inside the reading set, in tier-preference order
    (mothers → fluent → gettingBy, pick order within a tier). These are
    the languages the arrival strip can cycle through. */
export function eligibleArrivals(tiers: LanguageTiers): Lang[] {
  const out: Lang[] = [];
  for (const c of [...tiers.mothers, ...tiers.fluent, ...tiers.gettingBy]) {
    if (isLang(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

/** First supported reading language by tier preference — the default
    arrival. Null when NO reading language is supported (the honest
    supported-pick edge: the card demands one; never silently English). */
export function preferredArrival(tiers: LanguageTiers): Lang | null {
  return eligibleArrivals(tiers)[0] ?? null;
}

/* ─── Sanitizing (client cache + server route both run this) ──────── */

/** Plausible language code: 2-3 lowercase letters (ISO 639-1/2 space —
    the same space the detector emits). */
function cleanCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const c = v.trim().toLowerCase();
    if (/^[a-z]{2,3}$/.test(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

/** Normalize anything (server row, cached blob, hand-edited storage)
    into a VALID v2 blob — or null when it can't be one (no mothers, or
    no supported reading language for arrival). Null = re-ask; corrupt
    data must never crash the inbox OR masquerade as a choice.
    Rules: tiers deduped across each other (mother wins > fluent >
    gettingBy); arrival must be engine + in the reading set, else the
    first supported by tier preference. */
export function sanitizeUserLanguagesV2(raw: unknown): UserLanguagesV2 | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<UserLanguagesV2>;
  const mothers = cleanCodes(r.mothers);
  if (mothers.length === 0) return null;
  const fluent = cleanCodes(r.fluent).filter((c) => !mothers.includes(c));
  const gettingBy = cleanCodes(r.gettingBy).filter(
    (c) => !mothers.includes(c) && !fluent.includes(c),
  );
  const tiers = { mothers, fluent, gettingBy };
  const arrival =
    typeof r.arrival === "string" &&
    isLang(r.arrival.toLowerCase()) &&
    readingSetOf(tiers).includes(r.arrival.toLowerCase())
      ? (r.arrival.toLowerCase() as Lang)
      : preferredArrival(tiers);
  if (!arrival) return null;
  return { ...tiers, arrival };
}

/* ─── Legacy v1 adapter ───────────────────────────────────────────── */

/** The shipped 2026-07-15 shape — kept ONLY so existing browser blobs
    adopt losslessly: {primary, also} → mothers [primary] · arrival
    primary · fluent also · gettingBy []. */
export function adaptLegacyV1(raw: unknown): UserLanguagesV2 | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { primary?: unknown; also?: unknown };
  if (!isLang(r.primary)) return null;
  const primary = r.primary;
  const also = Array.isArray(r.also)
    ? r.also.filter((l): l is Lang => isLang(l) && l !== primary)
    : [];
  return sanitizeUserLanguagesV2({
    mothers: [primary],
    fluent: [...new Set(also)],
    gettingBy: [],
    arrival: primary,
  });
}

/* ─── Identity-keyed client storage ───────────────────────────────────
   Every key takes the RESOLVED identity explicitly. There is no default
   user id here on purpose: keying by the static seed id while a real
   session exists was the shared-machine bug (multilingual-inbox wart,
   spar 1). The hook layer resolves identity first, then reads. */

const CONFIRMED_KEY = (id: string) => `sprks.languages.v2.${id}`;
const PENDING_KEY = (id: string) => `sprks.languages.v2.pending.${id}`;
const LEGACY_KEY = (id: string) => `sprks.languages.v1.${id}`;

/** Server-confirmed cache — the offline fallback. Written ONLY after a
    successful server read/write (spar 2: never cache an unconfirmed
    value; a failed save must not look saved). */
export function readConfirmedLanguages(id: string): UserLanguagesV2 | null {
  if (typeof window === "undefined" || !id) return null;
  try {
    const raw = window.localStorage.getItem(CONFIRMED_KEY(id));
    return raw ? sanitizeUserLanguagesV2(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeConfirmedLanguages(id: string, ul: UserLanguagesV2): void {
  if (typeof window === "undefined" || !id) return;
  try {
    window.localStorage.setItem(CONFIRMED_KEY(id), JSON.stringify(ul));
  } catch {
    /* best-effort cache — server row is the truth */
  }
  notifyChange();
}

/** A choice whose server save FAILED — held for the session + retried
    next launch (sessionStorage survives reload in the tab; a fresh
    browser session loses it and the card honestly re-asks). */
export function readPendingLanguages(id: string): UserLanguagesV2 | null {
  if (typeof window === "undefined" || !id) return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_KEY(id));
    return raw ? sanitizeUserLanguagesV2(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writePendingLanguages(id: string, ul: UserLanguagesV2): void {
  if (typeof window === "undefined" || !id) return;
  try {
    window.sessionStorage.setItem(PENDING_KEY(id), JSON.stringify(ul));
  } catch {
    /* best-effort */
  }
  notifyChange();
}

export function clearPendingLanguages(id: string): void {
  if (typeof window === "undefined" || !id) return;
  try {
    window.sessionStorage.removeItem(PENDING_KEY(id));
  } catch {
    /* best-effort */
  }
}

/** Legacy v1 blob for THIS identity (adopt path). Returns the adapted
    v2 shape; the caller writes it server-side then clears the blob.
    Only ever read for the RESOLVED identity — a v1 blob keyed to a
    DIFFERENT person on this machine must never adopt into this account. */
export function readLegacyLanguages(id: string): UserLanguagesV2 | null {
  if (typeof window === "undefined" || !id) return null;
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY(id));
    return raw ? adaptLegacyV1(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function clearLegacyLanguages(id: string): void {
  if (typeof window === "undefined" || !id) return;
  try {
    window.localStorage.removeItem(LEGACY_KEY(id));
  } catch {
    /* best-effort */
  }
}

/* ─── Subscribe API (the hook layer + cross-tab sync) ─────────────── */

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeUserLanguages(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function notifyChange(): void {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* one bad listener doesn't break the rest */
    }
  });
}

/* Cross-tab sync — another tab confirms a save (or adopts the legacy
   blob) → storage event → this tab re-evaluates (its first-run card
   closes instead of lingering with stale picks). */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key && e.key.startsWith("sprks.languages.")) {
      notifyChange();
    }
  });
}

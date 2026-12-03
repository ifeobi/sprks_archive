/* ═══ Locale config — the per-user number-format preference ═══

   What this owns:
   - Three named presets (european, us, custom) + the custom-knob struct
   - A LocaleConfig blob that lives in localStorage and is mirrored to
     Supabase user_settings (mirror is fire-and-forget; localStorage is
     canonical for the browser tab)
   - An org-level default + an org-level lock policy (read by the picker
     UI to hide / disable the per-user override when the org locks)
   - A subscribe()-based change feed so non-React code (e.g. PDF render,
     headless utils) can reformat when the user flips locales

   What it does NOT own:
   - The Intl.NumberFormat calls themselves (see format.ts)
   - React glue (see LocaleProvider.tsx)
   - The actual UI (see RegionalFormatPanel.tsx, RegionalDefaultsTab.tsx)

   Storage shape (localStorage, per-user):
     sprks.locale.v1.<userId>      JSON-serialized LocaleConfig
     sprks.locale.org.v1            JSON-serialized OrgLocaleDefaults
   Org defaults are a single key (not per-user) — they're admin-set and
   apply to every user who hasn't picked their own. */

// From the React-free seed module, NOT "@/data/users": locale.ts is pulled by
// format.ts → documents.ts → server-side notification sources, so importing
// from the hook-bearing users.ts would drag react into that RSC graph and
// break `next build`. The seed re-exports the identical CURRENT_USER_ID.
import { CURRENT_USER_ID } from "@/data/users.seed";

/* ─── Public types ────────────────────────────────────────────── */

export type LocalePreset = "european" | "us" | "custom";

export interface LocaleCustom {
  decimal: "," | ".";
  thousands: "." | "," | " " | "";
  /** Where the currency symbol sits relative to the number. EU = after
      with a non-breaking space; US = before with no space. */
  currencyPosition: "before" | "after";
}

export interface LocaleConfig {
  preset: LocalePreset;
  /** Only consulted when preset === "custom". */
  custom?: LocaleCustom;
}

export interface OrgLocaleDefaults {
  /** What a brand-new user sees before they pick their own. */
  defaultForNewUsers: LocalePreset;
  defaultCustom?: LocaleCustom;
  /** "free" = users pick. "locked-european" / "locked-us" / "locked-custom"
      = the per-user picker is hidden and everyone sees the lock. */
  policy: "free" | "locked-european" | "locked-us" | "locked-custom";
  /** When policy === "locked-custom". */
  lockedCustom?: LocaleCustom;
  /** "from-recipient" = PDF render reads the bill-to country and uses
      the matching preset. "european" / "us" = always that, regardless
      of recipient. */
  pdfLocale: "from-recipient" | "european" | "us";
}

/* ─── Presets ─────────────────────────────────────────────────── */

export const EUROPEAN_CUSTOM: LocaleCustom = {
  decimal: ",",
  thousands: ".",
  currencyPosition: "after",
};

export const US_CUSTOM: LocaleCustom = {
  decimal: ".",
  thousands: ",",
  currencyPosition: "before",
};

export const DEFAULT_LOCALE: LocaleConfig = { preset: "european" };

export const DEFAULT_ORG_DEFAULTS: OrgLocaleDefaults = {
  defaultForNewUsers: "european",
  policy: "free",
  pdfLocale: "from-recipient",
};

/** Resolve any LocaleConfig down to the concrete knob set the formatter
    actually consults. */
export function resolveCustom(c: LocaleConfig): LocaleCustom {
  if (c.preset === "european") return EUROPEAN_CUSTOM;
  if (c.preset === "us") return US_CUSTOM;
  return c.custom ?? EUROPEAN_CUSTOM;
}

/** Translate a preset to the Intl BCP-47 tag that produces matching
    digit grouping + separator behaviour out of the box. de-DE gives EU
    style; en-US gives US style. Custom locales build their own thing on
    top of de-DE / en-US base groupings. */
export function intlTagFor(c: LocaleConfig): string {
  const r = resolveCustom(c);
  if (r.decimal === "," && r.thousands === ".") return "de-DE";
  if (r.decimal === "." && r.thousands === ",") return "en-US";
  /* Mixed configurations don't map cleanly to a BCP-47 tag — pick a
     base that has the right decimal and let format.ts patch up the
     thousands separator manually. */
  return r.decimal === "," ? "de-DE" : "en-US";
}

/* ─── Storage ─────────────────────────────────────────────────── */

const USER_KEY = (userId: string) => `sprks.locale.v1.${userId}`;
const ORG_KEY = "sprks.locale.org.v1";

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function readLocaleFromStorage(userId: string = CURRENT_USER_ID): LocaleConfig {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  const raw = window.localStorage.getItem(USER_KEY(userId));
  const parsed = safeParse<LocaleConfig | null>(raw, null);
  if (!parsed) {
    /* No user preference yet — fall back to the org default. */
    const org = readOrgDefaultsFromStorage();
    return {
      preset: org.defaultForNewUsers,
      custom: org.defaultCustom,
    };
  }
  return parsed;
}

export function writeLocaleToStorage(c: LocaleConfig, userId: string = CURRENT_USER_ID): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(USER_KEY(userId), JSON.stringify(c));
    notifyChange();
  } catch (err) {
    /* Quota / private-mode block / SecurityError. Surface to console so a
       silent failure doesn't become a "picker doesn't propagate" mystery. */
    // eslint-disable-next-line no-console
    console.warn("[sprks/format] writeLocaleToStorage failed — picker change will not persist:", err);
    /* Still notify so in-memory consumers can pick up a transient
       update via a re-render path that doesn't depend on storage. */
    notifyChange();
  }
}

export function readOrgDefaultsFromStorage(): OrgLocaleDefaults {
  if (typeof window === "undefined") return DEFAULT_ORG_DEFAULTS;
  const raw = window.localStorage.getItem(ORG_KEY);
  return safeParse(raw, DEFAULT_ORG_DEFAULTS);
}

export function writeOrgDefaultsToStorage(o: OrgLocaleDefaults): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ORG_KEY, JSON.stringify(o));
    notifyChange();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[sprks/format] writeOrgDefaultsToStorage failed:", err);
    notifyChange();
  }
}

/** When the org policy locks to a specific preset, return that locked
    config; otherwise return null and the user's pick wins. */
export function effectiveLocale(
  userPick: LocaleConfig,
  org: OrgLocaleDefaults = readOrgDefaultsFromStorage(),
): LocaleConfig {
  switch (org.policy) {
    case "locked-european":
      return { preset: "european" };
    case "locked-us":
      return { preset: "us" };
    case "locked-custom":
      return { preset: "custom", custom: org.lockedCustom };
    case "free":
    default:
      return userPick;
  }
}

/* ─── Recipient locale resolution (PDFs) ──────────────────────────
   Per the 2026-05-24 locale lock: PDFs render in the RECIPIENT's
   locale, not the operator's. Bill-to country is the input. Org
   policy can override ("european" / "us" force one preset
   regardless of country); "from-recipient" (default) lets the
   country drive. */

const US_LOCALE_COUNTRIES: ReadonlySet<string> = new Set([
  "US", "United States", "USA",
  "GB", "UK", "United Kingdom", "Great Britain",
  "IE", "Ireland",
  "AU", "Australia",
  "NZ", "New Zealand",
  "CA", "Canada",
  "SG", "Singapore",
  "HK", "Hong Kong",
  "MY", "Malaysia",
  "PH", "Philippines",
  "IN", "India",
  "ZA", "South Africa",
  "IL", "Israel",
  "JP", "Japan",
  "KR", "Korea", "South Korea",
  "TW", "Taiwan",
  "TH", "Thailand",
  "MX", "Mexico",
  "AE", "UAE", "United Arab Emirates",
]);

/** Map a country (ISO-2 code or full name) to the closest locale
    preset. Defaults to "european" for unknown countries. */
export function recipientLocaleFromCountry(country: string | undefined | null): LocaleConfig {
  if (!country) return { preset: "european" };
  const norm = country.trim();
  if (norm.length === 0) return { preset: "european" };
  if (US_LOCALE_COUNTRIES.has(norm.toUpperCase()) || US_LOCALE_COUNTRIES.has(norm)) {
    return { preset: "us" };
  }
  return { preset: "european" };
}

/** Resolve the locale a PDF should render in. Honors org pdfLocale
    setting: "from-recipient" (default) reads the recipient's country;
    "european" / "us" force one preset regardless. */
export function resolvePdfLocale(
  recipientCountry: string | undefined | null,
  org: OrgLocaleDefaults = readOrgDefaultsFromStorage(),
): LocaleConfig {
  if (org.pdfLocale === "european") return { preset: "european" };
  if (org.pdfLocale === "us") return { preset: "us" };
  return recipientLocaleFromCountry(recipientCountry);
}

/* ─── Subscribe API for non-React consumers ───────────────────── */

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeLocaleChange(l: Listener): () => void {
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

/* Cross-tab sync — when another tab flips locale, we hear it via the
   storage event. */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key && (e.key.startsWith("sprks.locale.v1.") || e.key === ORG_KEY)) {
      notifyChange();
    }
  });
}

/* ═══ Spec abbreviation format settings ═══════════════════════════
   Configures how white diamonds, colored diamonds, and gems are
   abbreviated on cards and lists across the app.

   Locked default per the 2026-04-22 Movements brief:
     White diamond  →  GIA RBC 2,01 D VS2 3X N [3920]
     Colored diamond → GIA RBC 1,52 FVY VS1 3X N [4471]
     Gem            →  SSEF SPH OV 2,30 RB N · Sri Lanka [9821]

   Three independent configs (one per stone class). Each config has:
     - An ordered list of fields (toggleable, drag-to-reorder)
     - A field separator (default " ")
     - An origin separator (default " · ")
     - A decimal style (comma | period)
     - A cert format (last4 | last6 | full | off)

   Persistence mirrors `users.ts` — localStorage overrides under one key,
   useSyncExternalStore snapshots for instant re-render across the app.

   The formatter (`formatStoneSpec.ts`) consumes these configs to produce
   the final display string. */

/* ─── Field identities (per stone class) ─── */

/** White-diamond fields. Ordered list = render order; flag drives on/off. */
export type WhiteDiamondField =
  | "lab"
  | "shape"
  | "carat"
  | "color"
  | "clarity"
  | "cut"
  | "fluo"
  | "treatment"
  | "cert";

/** Colored-diamond fields. Mirrors white but the "color" slot uses the
    fancy abbreviation (FVY = Fancy Vivid Yellow) instead of D-Z grade. */
export type ColoredDiamondField =
  | "lab"
  | "shape"
  | "carat"
  | "fancyColor"
  | "clarity"
  | "cut"
  | "fluo"
  | "treatment"
  | "cert";

/** Gem fields. "type" replaces lab as the prefix slot in market practice
    (SSEF SPH = "SSEF Sapphire") — but lab remains a separate slot. */
export type GemField =
  | "lab"
  | "type"
  | "shape"
  | "carat"
  | "color"
  | "treatment"
  | "origin"
  | "cert";

/* ─── Common knobs across all three configs ─── */

export type DecimalStyle = "comma" | "period";
export type CertFormat = "last4" | "last6" | "full" | "off";

export type FieldEntry<F extends string> = {
  field: F;
  enabled: boolean;
};

/* ─── Per-class config shape ─── */

export type WhiteDiamondFormatConfig = {
  fields: FieldEntry<WhiteDiamondField>[];
  decimal: DecimalStyle;
  cert: CertFormat;
  separator: string;
  originSeparator: string;
};

export type ColoredDiamondFormatConfig = {
  fields: FieldEntry<ColoredDiamondField>[];
  decimal: DecimalStyle;
  cert: CertFormat;
  separator: string;
  originSeparator: string;
};

export type GemFormatConfig = {
  fields: FieldEntry<GemField>[];
  decimal: DecimalStyle;
  cert: CertFormat;
  separator: string;
  originSeparator: string;
};

export type SpecFormatStore = {
  white: WhiteDiamondFormatConfig;
  colored: ColoredDiamondFormatConfig;
  gem: GemFormatConfig;
};

/* ─── Defaults — Ben's locked Movements format ─── */

export const DEFAULT_WHITE: WhiteDiamondFormatConfig = {
  fields: [
    { field: "lab",       enabled: true },
    { field: "shape",     enabled: true },
    { field: "carat",     enabled: true },
    { field: "color",     enabled: true },
    { field: "clarity",   enabled: true },
    { field: "cut",       enabled: true },
    { field: "fluo",      enabled: true },
    { field: "treatment", enabled: false },
    { field: "cert",      enabled: true },
  ],
  decimal: "comma",
  cert: "last4",
  separator: " ",
  originSeparator: " · ",
};

export const DEFAULT_COLORED: ColoredDiamondFormatConfig = {
  fields: [
    { field: "lab",        enabled: true },
    { field: "shape",      enabled: true },
    { field: "carat",      enabled: true },
    { field: "fancyColor", enabled: true },
    { field: "clarity",    enabled: true },
    { field: "cut",        enabled: true },
    { field: "fluo",       enabled: true },
    { field: "treatment",  enabled: false },
    { field: "cert",       enabled: true },
  ],
  decimal: "comma",
  cert: "last4",
  separator: " ",
  originSeparator: " · ",
};

export const DEFAULT_GEM: GemFormatConfig = {
  fields: [
    { field: "lab",       enabled: true },
    { field: "type",      enabled: true },
    { field: "shape",     enabled: true },
    { field: "carat",     enabled: true },
    { field: "color",     enabled: true },
    { field: "treatment", enabled: true },
    { field: "origin",    enabled: true },
    { field: "cert",      enabled: true },
  ],
  decimal: "comma",
  cert: "last4",
  separator: " ",
  originSeparator: " · ",
};

export const DEFAULT_STORE: SpecFormatStore = {
  white: DEFAULT_WHITE,
  colored: DEFAULT_COLORED,
  gem: DEFAULT_GEM,
};

/* ─── localStorage overlay ─── */

const STORE_KEY = "sprks.spec-format.v1";
const EVENT = "sprks-spec-format-changed";

/** Read merged store. Missing keys fall back to defaults. */
export function readSpecFormatStore(): SpecFormatStore {
  if (typeof window === "undefined") return DEFAULT_STORE;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return DEFAULT_STORE;
    const parsed = JSON.parse(raw) as Partial<SpecFormatStore>;
    return {
      white: mergeConfig(DEFAULT_WHITE, parsed.white),
      colored: mergeConfig(DEFAULT_COLORED, parsed.colored),
      gem: mergeConfig(DEFAULT_GEM, parsed.gem),
    } as SpecFormatStore;
  } catch {
    return DEFAULT_STORE;
  }
}

function mergeConfig<C extends { fields: FieldEntry<string>[] }>(
  fallback: C,
  patch: Partial<C> | undefined,
): C {
  if (!patch) return fallback;
  return { ...fallback, ...patch } as C;
}

/** Save the entire store atomically. */
export function writeSpecFormatStore(next: SpecFormatStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    cachedSnapshot = next;
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow */
  }
}

/** Reset a single class config to its locked default. */
export function resetSpecFormatClass(klass: keyof SpecFormatStore) {
  const current = readSpecFormatStore();
  const next: SpecFormatStore = {
    ...current,
    [klass]: klass === "white" ? DEFAULT_WHITE : klass === "colored" ? DEFAULT_COLORED : DEFAULT_GEM,
  };
  writeSpecFormatStore(next);
}

/** Update a single class config. */
export function updateSpecFormatClass<K extends keyof SpecFormatStore>(
  klass: K,
  patch: Partial<SpecFormatStore[K]>,
) {
  const current = readSpecFormatStore();
  const next: SpecFormatStore = {
    ...current,
    [klass]: { ...current[klass], ...patch } as SpecFormatStore[K],
  };
  writeSpecFormatStore(next);
}

/* ─── Subscribe / snapshot for useSyncExternalStore ─── */

let cachedSnapshot: SpecFormatStore | null = null;

export function subscribeSpecFormat(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb();
  window.addEventListener(EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function getSpecFormatSnapshot(): SpecFormatStore {
  if (cachedSnapshot) return cachedSnapshot;
  cachedSnapshot = readSpecFormatStore();
  return cachedSnapshot;
}

/** SSR-safe snapshot — always returns hydrated defaults so the server
    render matches the first client render. The real overlay merges in
    after mount via the SUBSCRIBE event. */
export function getSpecFormatServerSnapshot(): SpecFormatStore {
  return DEFAULT_STORE;
}

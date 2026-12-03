/* ═══ Jewels metal options — editable value-list ════════════════════
   The list of selectable metals on the New Production Card form (and
   anywhere else a piece's metal is chosen). Ben edits this in
   Settings → Production → Metals.

   MODEL (locked 2026-06-11, Ben's correction):
   We NEVER mix karats. A metal is one karat + one OR two colours.
   Bicolor (two-tone) is always the SAME karat in two colours
   (18 white + 18 yellow, 14 white + 14 yellow) — pairing 14 with 18
   is structurally impossible here because a metal carries a single
   karat. The old "14Y/18W" entry was wrong and is gone.

   - code   → the short value stored on a card (e.g. "18W", "18W/18Y", "PT")
   - karat  → "18K" | "14K" | "9K" | "Platinum" | "Silver 925" (or custom)
   - colors → [] for platinum/silver · ["White"] single · ["White","Yellow"] two-tone
   - label  → the full human name shown beside the code ("18K White gold")

   The dropdown shows "{label} · {code}" and stores {code}.

   Persistence mirrors the localStorage-override pattern (roles.ts /
   spec-format-settings.ts): seed + per-id edits + soft-deletes + created.
   useMetalOptions() re-renders the app on any edit. */

import { useEffect, useState } from "react";

export type MetalKarat = "18K" | "14K" | "9K" | "Platinum" | "Silver 925" | (string & {});
export type MetalColorName = "White" | "Yellow" | "Rose";

export type MetalOption = {
  code: string;        // unique id + stored card value, e.g. "18W", "18W/18Y"
  karat: MetalKarat;   // a single karat — never two
  colors: string[];    // 0 (PT/silver), 1 (single), or 2 (same-karat two-tone)
  label: string;       // "18K White gold", "18K White/Yellow (two-tone)", "Platinum"
};

/* ─── Seed — the 9 real options (14Y/18W removed, replaced by a
       correct same-karat two-tone example) ─── */
export const SEED_METALS: MetalOption[] = [
  { code: "18W",      karat: "18K",        colors: ["White"],           label: "18K White gold" },
  { code: "18Y",      karat: "18K",        colors: ["Yellow"],          label: "18K Yellow gold" },
  { code: "18R",      karat: "18K",        colors: ["Rose"],            label: "18K Rose gold" },
  { code: "14Y",      karat: "14K",        colors: ["Yellow"],          label: "14K Yellow gold" },
  { code: "14W",      karat: "14K",        colors: ["White"],           label: "14K White gold" },
  { code: "14R",      karat: "14K",        colors: ["Rose"],            label: "14K Rose gold" },
  { code: "PT",       karat: "Platinum",   colors: [],                  label: "Platinum" },
  { code: "925 Ag",   karat: "Silver 925", colors: [],                  label: "Sterling silver 925" },
  { code: "18W/18Y",  karat: "18K",        colors: ["White", "Yellow"], label: "18K White/Yellow (two-tone)" },
];

/* ─── Helpers: suggest a code + label from karat + colours ─── */

const COLOR_INITIAL: Record<string, string> = { White: "W", Yellow: "Y", Rose: "R" };

function karatPrefix(karat: string): string {
  const m = karat.match(/^(\d+)\s*K/i);
  return m ? m[1] : "";
}

/** Suggest a card-code from karat + colours, e.g. 18K + [White,Yellow] → "18W/18Y". */
export function suggestMetalCode(karat: string, colors: string[]): string {
  if (/platinum/i.test(karat)) return "PT";
  if (/925|silver/i.test(karat)) return "925 Ag";
  const p = karatPrefix(karat);
  if (!p) return colors.map((c) => COLOR_INITIAL[c] ?? c[0]?.toUpperCase() ?? "").join("/");
  const parts = colors.map((c) => p + (COLOR_INITIAL[c] ?? c[0]?.toUpperCase() ?? ""));
  return parts.length ? parts.join("/") : p;
}

/** Suggest a human label from karat + colours. */
export function suggestMetalLabel(karat: string, colors: string[]): string {
  if (/platinum/i.test(karat)) return "Platinum";
  if (/925|silver/i.test(karat)) return "Sterling silver 925";
  if (colors.length === 0) return karat;
  if (colors.length === 1) return `${karat} ${colors[0]} gold`;
  return `${karat} ${colors.join("/")} (two-tone)`;
}

/* ─── localStorage overlay ─── */

type Overlay = {
  edited: Record<string, MetalOption>; // by original code
  deleted: string[];                   // seed codes the user removed
  created: MetalOption[];              // user-added
};

const STORE_KEY = "sprks.jewels-metals.v1";
const EVENT = "sprks-jewels-metals-changed";

const EMPTY: Overlay = { edited: {}, deleted: [], created: [] };

function readOverlay(): Overlay {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<Overlay>;
    return {
      edited: parsed.edited ?? {},
      deleted: parsed.deleted ?? [],
      created: parsed.created ?? [],
    };
  } catch {
    return EMPTY;
  }
}

function writeOverlay(next: Overlay) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow */
  }
}

/** The effective metal list: seed (minus deleted, with edits applied) + created. */
export function getMetalOptions(): MetalOption[] {
  const o = readOverlay();
  const fromSeed = SEED_METALS
    .filter((m) => !o.deleted.includes(m.code))
    .map((m) => o.edited[m.code] ?? m);
  return [...fromSeed, ...o.created];
}

/** Look up one option by its stored code (for display of a card's metal). */
export function getMetalOption(code: string | null | undefined): MetalOption | undefined {
  if (!code) return undefined;
  return getMetalOptions().find((m) => m.code === code);
}

/** Display string for a stored code — "18K White gold · 18W", falls back to the raw code. */
export function metalDisplay(code: string | null | undefined): string {
  if (!code) return "—";
  const opt = getMetalOption(code);
  return opt ? `${opt.label} · ${opt.code}` : code;
}

function isSeedCode(code: string): boolean {
  return SEED_METALS.some((m) => m.code === code);
}

/** Add a new metal option. Returns false if the code already exists. */
export function addMetalOption(opt: MetalOption): boolean {
  if (getMetalOptions().some((m) => m.code === opt.code)) return false;
  const o = readOverlay();
  if (isSeedCode(opt.code)) {
    /* Re-adding a (deleted) seed code restores the seed with the form's
       fields as an edit — a parallel created entry would render the code
       twice (once from seed, once from created). */
    writeOverlay({
      ...o,
      deleted: o.deleted.filter((c) => c !== opt.code),
      edited: { ...o.edited, [opt.code]: opt },
    });
    return true;
  }
  writeOverlay({ ...o, created: [...o.created, opt], deleted: o.deleted.filter((c) => c !== opt.code) });
  return true;
}

/** Edit an existing option (seed or created), keyed by its current code. */
export function updateMetalOption(code: string, patch: Partial<MetalOption>): void {
  const o = readOverlay();
  if (isSeedCode(code)) {
    const base = o.edited[code] ?? SEED_METALS.find((m) => m.code === code)!;
    writeOverlay({ ...o, edited: { ...o.edited, [code]: { ...base, ...patch } } });
  } else {
    writeOverlay({ ...o, created: o.created.map((m) => (m.code === code ? { ...m, ...patch } : m)) });
  }
}

/** Remove an option. Seed options are soft-deleted; created ones are dropped. */
export function deleteMetalOption(code: string): void {
  const o = readOverlay();
  if (isSeedCode(code)) {
    writeOverlay({ ...o, deleted: [...new Set([...o.deleted, code])], edited: omit(o.edited, code) });
  } else {
    writeOverlay({ ...o, created: o.created.filter((m) => m.code !== code) });
  }
}

/** Restore everything to the seeded defaults. */
export function resetMetalOptions(): void {
  writeOverlay(EMPTY);
}

function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  const next = { ...obj };
  delete next[key];
  return next;
}

/* ─── React hook ─── */

export function useMetalOptions(): MetalOption[] {
  const [list, setList] = useState<MetalOption[]>(SEED_METALS);
  useEffect(() => {
    const sync = () => setList(getMetalOptions());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}

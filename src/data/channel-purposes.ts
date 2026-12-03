/* channel-purposes.ts — the catalogue of what a comms channel is FOR.
 *
 * Reshaped 2026-06-11 to match Ben's real inbox naming convention
 * (info / acc / ship / auction) and to become USER-EDITABLE:
 *
 *   • Purpose   — General / Accounting / Shipping / Auction / Sales /
 *                 Customer service / Other. Operators can add / rename /
 *                 remove chips from Inbox settings (localStorage override,
 *                 mirrors src/data/users.ts). Ids stay STABLE on rename so
 *                 downstream routing / AI tone / reporting keep working.
 *   • Auto-set  — an email address prefix maps straight to a purpose
 *                 (info→general, acc→accounting, ship→shipping,
 *                 auction→auction) so the Add-email drawer pre-selects it.
 *
 * Purpose ids are machine-readable (not free text) — that's why the
 * catalogue lives here and edits flow through these helpers, not raw
 * strings scattered through the UI.
 */

import { useEffect, useState } from "react";

/* Open-ended now (operators add their own), so the type is a plain
   string. The seed ids below are the canonical set. */
export type ChannelPurpose = string;

export type ChannelPurposeTone =
  | "gray"
  | "emerald"
  | "blue"
  | "amber"
  | "purple"
  | "rose"
  | "teal"
  | "indigo";

export type ChannelPurposeMeta = {
  id: string;
  label: string;
  /** Hex-anchor tone aligning with the project's chip palette. */
  tone: ChannelPurposeTone;
  /** One-line hint shown in helper text when this purpose is selected. */
  hint?: string;
  /** Archived purposes stay RESOLVABLE (an old channel still renders its
      chip) but drop out of the pickers. "Remove" in the editor archives
      rather than hard-deletes so nothing breaks. */
  archived?: boolean;
};

/* Seed catalogue — Ben's real inbox purposes (locked 2026-06-11). Maps
   the address-prefix convention: info→General, acc→Accounting,
   ship→Shipping, auction→Auction. Sales + Customer service are kept for
   future dedicated lines; Other is the escape valve and can't be removed. */
export const CHANNEL_PURPOSE_SEED: ChannelPurposeMeta[] = [
  {
    id: "general",
    label: "General",
    tone: "teal",
    hint: "Front-door inbox — mixed traffic (sales, service, admin all land here).",
  },
  {
    id: "accounting",
    label: "Accounting",
    tone: "indigo",
    hint: "Invoices, statements, payment reminders, dunning.",
  },
  {
    id: "shipping",
    label: "Shipping",
    tone: "blue",
    hint: "Logistics, customs, carrier coordination, tracking updates.",
  },
  {
    id: "auction",
    label: "Auction",
    tone: "rose",
    hint: "Auction lots, bids, consignment, results.",
  },
  {
    id: "casting",
    label: "Casting / 3D files",
    tone: "purple",
    hint: "STL / 3D-print model files for jewellery casting (atelier line, e.g. redacted@example.invalid).",
  },
  {
    id: "sales",
    label: "Sales",
    tone: "emerald",
    hint: "Trade and retail leads, offers, deal negotiation.",
  },
  {
    id: "customer_service",
    label: "Customer service",
    tone: "amber",
    hint: "Aftercare, repairs, warranty, complaints, return requests.",
  },
  {
    id: "other",
    label: "Other",
    tone: "gray",
    hint: "Generic line — escape valve until a dedicated purpose lands.",
  },
];

/* Back-compat export name. Equals the seed. New code should read the LIVE
   catalogue via useChannelPurposes() / getChannelPurposes() so operator
   edits (rename / add / archive) surface everywhere. */
export const CHANNEL_PURPOSES = CHANNEL_PURPOSE_SEED;

/* Legacy ids from before the 2026-06-11 reshape. `admin` folds into
   General; `atelier` keeps its own purple chip so channels created under
   the old catalogue still render correctly. Resolution-only — these never
   appear in the picker. */
const LEGACY_ALIAS: Record<string, string> = { admin: "general" };
const LEGACY_META: Record<string, ChannelPurposeMeta> = {
  atelier: {
    id: "atelier",
    label: "Atelier",
    tone: "purple",
    hint: "Bench work, casting, repair coordination, internal craft comms.",
    archived: true,
  },
};

/* ─── Editable store (localStorage override — mirrors users.ts) ─────── */

const STORE_KEY = "sprks.channel-purposes.v1";
const EVENT = "sprks-channel-purposes-changed";

type Store = { items: ChannelPurposeMeta[] };

function readStore(): Store | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items)) {
      return { items: parsed.items as ChannelPurposeMeta[] };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStore(items: ChannelPurposeMeta[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ items }));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* localStorage can fail in private mode / quota — swallow and keep UI alive */
  }
}

/* Effective catalogue: stored items if present, else the seed. Any seed id
   missing from a stored catalogue is appended, so future seed additions
   still surface for operators who already saved overrides. */
export function getChannelPurposes(): ChannelPurposeMeta[] {
  const store = readStore();
  if (!store) return CHANNEL_PURPOSE_SEED;
  const present = new Set(store.items.map((p) => p.id));
  const merged = [...store.items];
  for (const seed of CHANNEL_PURPOSE_SEED) {
    if (!present.has(seed.id)) merged.push(seed);
  }
  return merged;
}

/** Active (non-archived) catalogue — what the pickers show. */
export function getActiveChannelPurposes(): ChannelPurposeMeta[] {
  return getChannelPurposes().filter((p) => !p.archived);
}

/** Resolve one id to its meta. Falls back to the legacy alias (admin →
 *  General) then the legacy meta table (atelier) so old channels render. */
export function getChannelPurpose(
  id: ChannelPurpose | undefined,
): ChannelPurposeMeta | undefined {
  if (!id) return undefined;
  const found = getChannelPurposes().find((p) => p.id === id);
  if (found) return found;
  const alias = LEGACY_ALIAS[id];
  if (alias) return getChannelPurposes().find((p) => p.id === alias);
  return LEGACY_META[id];
}

export function getChannelPurposeLabel(
  id: ChannelPurpose | undefined,
): string {
  return getChannelPurpose(id)?.label ?? "—";
}

/* ─── Mutations ────────────────────────────────────────────────────── */

function slugify(label: string): string {
  const s = label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return s || "purpose";
}

/** Add a brand-new purpose chip. Id is derived from the label (unique). */
export function addChannelPurpose(
  label: string,
  tone: ChannelPurposeTone,
): ChannelPurposeMeta {
  const items = getChannelPurposes();
  let id = slugify(label);
  if (items.some((p) => p.id === id)) {
    let n = 2;
    while (items.some((p) => p.id === `${id}_${n}`)) n++;
    id = `${id}_${n}`;
  }
  const meta: ChannelPurposeMeta = { id, label: label.trim(), tone };
  writeStore([...items, meta]);
  return meta;
}

/** Rename a chip — LABEL ONLY. The id stays stable so already-tagged
 *  channels (and any future routing rule) keep resolving. */
export function renameChannelPurpose(id: string, label: string) {
  if (!label.trim()) return;
  writeStore(
    getChannelPurposes().map((p) =>
      p.id === id ? { ...p, label: label.trim() } : p,
    ),
  );
}

export function setChannelPurposeTone(id: string, tone: ChannelPurposeTone) {
  writeStore(
    getChannelPurposes().map((p) => (p.id === id ? { ...p, tone } : p)),
  );
}

/** "Remove" = archive (reversible). Old channels keep their chip; the
 *  purpose just leaves the pickers. `other` is the escape valve and can't
 *  be archived. */
export function archiveChannelPurpose(id: string) {
  if (id === "other") return;
  writeStore(
    getChannelPurposes().map((p) =>
      p.id === id ? { ...p, archived: true } : p,
    ),
  );
}

export function restoreChannelPurpose(id: string) {
  writeStore(
    getChannelPurposes().map((p) =>
      p.id === id ? { ...p, archived: false } : p,
    ),
  );
}

/** Reset the whole catalogue back to the seed. */
export function resetChannelPurposes() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORE_KEY);
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* ignore */
  }
}

/* ─── Auto-derive purpose from an email address prefix ─────────────── */

/* Address prefix → purpose id. Covers Ben's naming convention plus the
   obvious synonyms. Unknown prefixes return undefined (no preselect). */
const PREFIX_PURPOSE: Record<string, string> = {
  info: "general",
  admin: "general",
  hello: "general",
  contact: "general",
  acc: "accounting",
  accounts: "accounting",
  accounting: "accounting",
  invoice: "accounting",
  invoices: "accounting",
  billing: "accounting",
  ship: "shipping",
  shipping: "shipping",
  logistics: "shipping",
  auction: "auction",
  auctions: "auction",
  casting: "casting",
  cast: "casting",
  sales: "sales",
  sale: "sales",
  support: "customer_service",
  service: "customer_service",
  care: "customer_service",
};

/** Guess a purpose from an email address by its local-part prefix.
 *  Returns the purpose id only when that purpose is ACTIVE in the live
 *  catalogue (so a removed purpose is never auto-suggested). */
export function guessPurposeFromEmail(
  email: string,
): ChannelPurpose | undefined {
  const at = email.indexOf("@");
  const local = (at >= 0 ? email.slice(0, at) : email).toLowerCase().trim();
  if (!local) return undefined;
  const token = local.split(/[.\-_+]/)[0];
  const mapped = PREFIX_PURPOSE[token];
  if (!mapped) return undefined;
  return getActiveChannelPurposes().some((p) => p.id === mapped)
    ? mapped
    : undefined;
}

/* ─── Reactive hooks (mirror users.ts: seed-first, then sync) ──────── */

/** Active catalogue for the pickers. First render returns the seed
 *  (stable server↔client); a useEffect hydrates the real list on mount. */
export function useChannelPurposes(): ChannelPurposeMeta[] {
  const [items, setItems] = useState<ChannelPurposeMeta[]>(() =>
    CHANNEL_PURPOSE_SEED.filter((p) => !p.archived),
  );
  useEffect(() => {
    const sync = () => setItems(getActiveChannelPurposes());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return items;
}

/** Full catalogue incl. archived — for the editor + chip resolution. */
export function useAllChannelPurposes(): ChannelPurposeMeta[] {
  const [items, setItems] = useState<ChannelPurposeMeta[]>(
    () => CHANNEL_PURPOSE_SEED,
  );
  useEffect(() => {
    const sync = () => setItems(getChannelPurposes());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return items;
}

/* ─── Tailwind chip classes per tone — selected vs muted ───────────── */

export const CHANNEL_PURPOSE_CHIP_CLS: Record<
  ChannelPurposeTone,
  { selected: string; muted: string }
> = {
  gray: {
    selected: "border-gray-300 bg-gray-50 text-gray-800",
    muted: "border-gray-200 bg-gray-50/40 text-gray-600",
  },
  emerald: {
    selected: "border-emerald-300 bg-emerald-50 text-emerald-800",
    muted: "border-emerald-200 bg-emerald-50/40 text-emerald-700",
  },
  blue: {
    selected: "border-blue-300 bg-blue-50 text-blue-800",
    muted: "border-blue-200 bg-blue-50/40 text-blue-700",
  },
  amber: {
    selected: "border-amber-300 bg-amber-50 text-amber-800",
    muted: "border-amber-200 bg-amber-50/40 text-amber-700",
  },
  purple: {
    selected: "border-purple-300 bg-purple-50 text-purple-800",
    muted: "border-purple-200 bg-purple-50/40 text-purple-700",
  },
  rose: {
    selected: "border-rose-300 bg-rose-50 text-rose-800",
    muted: "border-rose-200 bg-rose-50/40 text-rose-700",
  },
  teal: {
    selected: "border-teal-300 bg-teal-50 text-teal-800",
    muted: "border-teal-200 bg-teal-50/40 text-teal-700",
  },
  indigo: {
    selected: "border-indigo-300 bg-indigo-50 text-indigo-800",
    muted: "border-indigo-200 bg-indigo-50/40 text-indigo-700",
  },
};

/** Tones available in the editor's colour picker, in display order. */
export const CHANNEL_PURPOSE_TONES: ChannelPurposeTone[] = [
  "teal",
  "indigo",
  "blue",
  "emerald",
  "amber",
  "rose",
  "purple",
  "gray",
];

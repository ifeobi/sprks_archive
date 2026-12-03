/* ═══ Jewels Shared — types, helpers, constants used across all Jewels inventory screens ═══ */

import type { PillTone } from "@/ui/Shared";

/* ─── Event type — shared history model for all Jewels inventory ─── */

export type JewelsEventType =
  | "created"
  | "stock_adj"
  | "price_change"
  | "dmdx"
  | "reorder"
  | "qc"
  | "sold"
  | "reserved"
  | "transferred"
  | "location"
  | "wo_consumed"
  | "wo_completed"
  | "allocated"
  | "deallocated";

export type JewelsEvent = {
  date: string;
  type: JewelsEventType;
  detail: string;
  value?: string;
  actor?: string;
  ref?: string;
  refType?: string;
};

/* ─── Stock status helper ─── */

export type StockLevel = "ok" | "low" | "critical";

export function stockStatus(qty: number, reorder: number): StockLevel {
  if (reorder <= 0) return "ok";
  if (qty <= reorder * 0.5) return "critical";
  if (qty <= reorder) return "low";
  return "ok";
}

export const STOCK_STATUS_PILL: Record<StockLevel, PillTone> = {
  ok: "green",
  low: "orange",
  critical: "red",
};

export const STOCK_STATUS_LABEL: Record<StockLevel, string> = {
  ok: "OK",
  low: "Low",
  critical: "Critical",
};

/* ─── Stripe color helper ─── */

/* Stock level → canonical StatusTone mapping.
   Per the status-indicators-unification brief (2026-04-15) — all Jewels
   inventory screens resolve their stripe via this helper, which feeds
   the shared StatusStripe primitive in Shared.tsx. */
export function stockLevelToTone(level: StockLevel): "emerald" | "amber" | "red" {
  switch (level) {
    case "ok":       return "emerald";
    case "low":      return "amber";
    case "critical": return "red";
  }
}

/* ─── Event type → pill tone mapping ─── */

export const EVENT_TYPE_PILL: Record<JewelsEventType, PillTone> = {
  created: "blue",
  stock_adj: "orange",
  price_change: "orange",
  dmdx: "green",
  reorder: "blue",
  qc: "green",
  sold: "gray",
  reserved: "orange",
  transferred: "blue",
  location: "gray",
  wo_consumed: "red",
  wo_completed: "green",
  allocated: "orange",
  deallocated: "green",
};

/* Human-readable event type labels */
export const EVENT_TYPE_LABEL: Record<JewelsEventType, string> = {
  created: "Created",
  stock_adj: "Stock Adj",
  price_change: "Price Change",
  dmdx: "DMDX",
  reorder: "Reorder",
  qc: "QC",
  sold: "Sold",
  reserved: "Reserved",
  transferred: "Transfer",
  location: "Location",
  wo_consumed: "WO Used",
  wo_completed: "WO Done",
  allocated: "Allocated",
  deallocated: "Released",
};

/* ─── DMDX status pills (reused across Mountings, JewelsStock, Catalog) ─── */

export const DMDX_PILL: Record<string, PillTone> = {
  Active: "green",
  Pending: "orange",
  "Not Listed": "gray",
  Removed: "red",
};

/* ═══ contactProfile — derived relationship anchor ═══
   Per brief: src/docs/briefs/inbox-v3-copilot.md §2 decision 6 + §3.1 + §3.3.

   Pure projection of existing seed data. NOT persisted. Recomputed on
   render because the inputs (Conversation + Deal + message history)
   already live in DeskStore and don't grow fast enough to matter.

   Two surfaces consume this:
   1. Inbox list row — compact "7y · 28 deals" line under the name.
   2. ConversationPanel header banner — "Client since 2019 · 28 deals ·
      €186K lifetime · Last bought: 0,71ct Oval D VVS2".

   Currency convention per CLAUDE.md: EUR everywhere except Carats.
   Deal totals are already stored as human-formatted strings (e.g. "~€28K",
   "$9,200") — we parse them defensively rather than re-introduce a raw
   numeric column just for this derivation. */

import type { Conversation } from "@/data/conversations";
import { formatMoney, formatNumber } from "@/lib/format";

type DealLike = {
  id: string;
  contactId?: number;
  contactName: string;
  entity: string;
  stage: string;
  value: string;
  currency: "EUR" | "USD" | "GBP" | "AED";
  createdAt: string;
  preview?: string;
};

/** Years elapsed rounded to the nearest whole year, floored to 0 for
    brand-new walk-ins so "0y" doesn't read weird. */
function yearsSince(iso: string): number {
  const diffMs = Date.now() - new Date(iso).getTime();
  const years = diffMs / (365 * 24 * 3600 * 1000);
  return Math.max(0, Math.floor(years));
}

/** Permissive "€28K" / "$9,200" / "EUR 12.4K" parser. Returns 0 on
    unparseable input — the caller decides whether to show "—" or omit
    the lifetime value line. */
function parseDealValue(raw: string, currency: "EUR" | "USD" | "GBP" | "AED"): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[~$€£\s]/g, "").toUpperCase();
  const match = cleaned.match(/([\d.,]+)(K|M)?/);
  if (!match) return 0;
  /* Commas are thousands-separators here (not decimal). Our seed uses
     commas for carats only; deal values use "28K" / "9,200" / "12.4K"
     shapes. */
  const numStr = match[1].replace(/,/g, "");
  const num = parseFloat(numStr);
  if (!Number.isFinite(num)) return 0;
  const suffix = match[2];
  const scaled = suffix === "K" ? num * 1000 : suffix === "M" ? num * 1_000_000 : num;
  /* Normalize to EUR for aggregation — no seller cares about a mixed-
     currency lifetime read. Rough FX is fine for demo; 1 USD ≈ 0,92 EUR
     at the brief date. A real backend would re-convert via the deal's
     booking rate. */
  if (currency === "USD") return Math.round(scaled * 0.92);
  return Math.round(scaled);
}

/** Short EUR formatter — "1,2 M €", "186 K €", "900 €". */
function formatEurShort(eur: number): string {
  if (eur >= 1_000_000) {
    return `${formatNumber(eur / 1_000_000, { decimals: 1 })} M €`;
  }
  if (eur >= 1000) {
    return `${Math.round(eur / 1000)} K €`;
  }
  return formatMoney(eur, "EUR", { decimals: 0 });
}

export type ContactProfile = {
  /** Whole years since first contact (`conversation.openedAt`). */
  years: number;
  /** Count of deals for this contact. */
  dealCount: number;
  /** Sum of all deal values in EUR, normalized. */
  lifetimeEur: number;
  /** Formatted "Client since YYYY" line (e.g. "2019"). */
  sinceYear: string;
  /** Formatted compact summary used on list rows (e.g. "7y · 28 deals"). */
  shortLine: string;
  /** Formatted long summary used in the conversation header banner. */
  longLine: string;
  /** The most recent deal's title / preview, for the "Last bought" tail. */
  lastBought?: string;
};

/** Build a ContactProfile from a Conversation + the caller-provided deal
    slice. Caller does the `deals.filter(d => d.contactId === conv.contactId)`
    because DeskStore exposes the full deal array and we want to stay
    pure / no-dependency on the store hook. */
export function buildContactProfile(
  conv: Conversation,
  contactDeals: DealLike[],
): ContactProfile {
  const years = yearsSince(conv.openedAt);
  const dealCount = contactDeals.length;
  const lifetimeEur = contactDeals.reduce(
    (sum, d) => sum + parseDealValue(d.value, d.currency),
    0,
  );
  const sinceYear = new Date(conv.openedAt).getFullYear().toString();
  /* "Last bought" = the most recent deal that reached a paid stage
     ("agreed" and later). Walk backwards through createdAt so we
     pick the freshest one. Both post-collapse "agreed" and legacy v1
     "confirmed" are listed for migration compat (the seed data is
     normalized via migrateLegacyStage but stageHistory entries keep
     their original token if they predate the collapse). */
  const paidStages = new Set(["agreed", "confirmed", "production", "ready", "ship", "won"]);
  const sortedDesc = [...contactDeals].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const lastPaid = sortedDesc.find((d) => paidStages.has(d.stage));
  const lastBought = lastPaid?.preview || lastPaid?.id;

  const shortLine =
    dealCount > 0
      ? `${years}y · ${dealCount} deal${dealCount === 1 ? "" : "s"}`
      : `${years}y`;

  const longParts: string[] = [`Client since ${sinceYear}`];
  if (dealCount > 0) longParts.push(`${dealCount} deal${dealCount === 1 ? "" : "s"}`);
  if (lifetimeEur > 0) longParts.push(`${formatEurShort(lifetimeEur)} lifetime`);
  if (lastBought) longParts.push(`Last: ${lastBought}`);
  const longLine = longParts.join(" · ");

  return {
    years,
    dealCount,
    lifetimeEur,
    sinceYear,
    shortLine,
    longLine,
    lastBought,
  };
}

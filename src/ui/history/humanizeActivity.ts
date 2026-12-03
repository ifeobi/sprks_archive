/* Page-specific humanizers for the three-lens Activity page. Reuses the shared
 * humanize.ts pure helpers (drawer-safe) and adds the sentence/verb/record/
 * machine-summary rendering the lenses need. NO raw machine values ever leave
 * here (law #3): tables → section words, uuids → friendly nouns, buckets →
 * plain labels, machine churn → "background updates". */

import {
  type HistoryRow,
  sectionFor,
  friendlyTarget,
  targetLabelFor,
  type SectionMeta,
} from "./humanize";
import { type FeedRow, type MachineSummary, type DossierCard } from "./activityTypes";
import { BUCKET_LABEL, BUSINESS_TZ } from "./classification";

/* Adapt a FeedRow (head event) to the HistoryRow shape the shared humanizer +
 * expand panel consume. */
export function feedRowToHistory(r: FeedRow): HistoryRow {
  return {
    id: r.headId,
    at: r.at,
    tableName: r.tableName ?? "app",
    rowPk: r.rowPk,
    action: r.action,
    actorClass: r.actorClass,
    actorId: r.actorId,
    actorLabel: r.actorLabel,
    onBehalfOf: r.onBehalfOf,
    source: r.source,
    entity: r.entity,
    adminOnly: r.adminOnly,
    changedFields: r.changedFields,
    oldData: r.oldData,
    newData: r.newData,
    intent: r.intent,
    targetLabel: r.targetLabel,
    context: r.context,
    txid: r.txid,
  };
}

/* Plain past-tense verb for the row sentence (de-slop: tone-colored). */
const PAGE_VERB: Record<string, string> = {
  create: "created",
  update: "edited",
  delete: "deleted",
  truncate: "cleared",
  view: "opened",
  print: "printed",
  export: "exported",
  download: "downloaded",
  send: "sent",
  search: "searched",
  sign_in: "signed in",
  sign_out: "signed out",
};

export function verbFor(action: string): string {
  return PAGE_VERB[action] ?? action;
}

/* Grouped integer for counts (thousands separators) — Intl, not
 * Number.prototype.toLocaleString (the lint-restricted form). */
const INT_FMT = new Intl.NumberFormat("en-GB");
export function fmtInt(n: number): string {
  return INT_FMT.format(n);
}

/* Does the verb read naturally WITHOUT a record after it? (sign-ins etc.) */
export function verbIsIntransitive(action: string): boolean {
  return action === "sign_in" || action === "sign_out" || action === "search";
}

/* Friendly, never-raw record label. `subjectName` = the page's own subject on a
 * subject feed — its name is stripped out of the object text so a contact's own
 * page stops repeating that contact's name on every row. Omitted on the global
 * Activity page, where the name is the only thing saying whose row it is. */
export function recordLabel(r: FeedRow | HistoryRow, subjectName?: string | null): string {
  const table = "tableName" in r ? r.tableName : null;
  const section: SectionMeta = sectionFor(table ?? "app");
  const hist: HistoryRow = "headId" in r ? feedRowToHistory(r as FeedRow) : (r as HistoryRow);
  return friendlyTarget(hist, section, subjectName);
}

export function sectionLabelFor(table: string | null): string {
  return sectionFor(table ?? "app").label;
}

/* Friendly, never-raw record name for a Dossier card (no full HistoryRow, so it
 * can't go through recordLabel). Humanizes transport keys the same way. */
export function cardRecordLabel(card: DossierCard): string {
  return targetLabelFor(card.tableName ?? "app", card.rowPk, card.targetLabel);
}

export function bucketLabel(bucket: string): string {
  return BUCKET_LABEL[bucket as keyof typeof BUCKET_LABEL] ?? "Other";
}

/* Machine per-day rollup → plain words. "2,412 background updates
 * (inbox & WhatsApp · connection checks · stock)". */
const BUCKET_MACHINE_WORDS: Record<string, string> = {
  stock: "stock",
  documents: "documents",
  money: "ledger",
  messages: "inbox & WhatsApp",
  access: "access",
  housekeeping: "connection & sync checks",
  other: "records",
};

export function machineWords(s: MachineSummary | null, n: number): string {
  const count = s?.n ?? n;
  const parts = (s?.by ?? [])
    .slice(0, 3)
    .map((b) => BUCKET_MACHINE_WORDS[b.bucket] ?? b.bucket);
  const tail = parts.length ? ` (${parts.join(" · ")})` : "";
  return `${fmtInt(count)} background update${count === 1 ? "" : "s"}${tail}`;
}

/* Local time HH:mm in the business timezone. */
export function fmtTime(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: BUSINESS_TZ,
    });
  } catch {
    return "";
  }
}

/* "×12 · 14:05–14:22" for a fold row. */
export function foldRange(firstAt: string | null, lastAt: string | null): string {
  const a = fmtTime(firstAt);
  const b = fmtTime(lastAt);
  if (!a && !b) return "";
  if (a === b) return a;
  return `${a}–${b}`;
}

/* Local business-day label for a day rail. */
function startOfBizDay(iso: string): number {
  // Compare by the Brussels calendar date.
  const d = new Date(iso);
  const key = d.toLocaleDateString("en-CA", { timeZone: BUSINESS_TZ }); // YYYY-MM-DD
  return new Date(key + "T00:00:00Z").getTime();
}

export function dayKey(iso: string): string {
  try {
    return String(startOfBizDay(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function dayLabel(iso: string): string {
  try {
    const todayKey = startOfBizDay(new Date().toISOString());
    const thisKey = startOfBizDay(iso);
    const diff = Math.round((todayKey - thisKey) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return new Date(iso).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: BUSINESS_TZ,
    });
  } catch {
    return iso.slice(0, 10);
  }
}

/* "available since 12 May 2026" (or empty when unknown). */
export function sinceLabel(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: BUSINESS_TZ,
    });
  } catch {
    return "";
  }
}

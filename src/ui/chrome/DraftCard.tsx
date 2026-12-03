"use client";

/* ═══ DraftCard — floating proactive suggestion cards ═══
   Appears bottom-right when SPRKS detects something actionable.
   Rule-based in Phase A (no AI needed), AiDraft-driven in Phase B.

   Auto-dismiss: a thin progress bar at the bottom counts down visually
   over DISMISS_MS (default 8s). When it reaches zero the card fades out
   and marks itself dismissed for the session. Hovering pauses the timer
   so the user can read without pressure. */

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { icons } from "@/ui/Icons";
import { DEFAULT_BOOKS_TAB } from "@/ui/accounting/booksRegistry";
import { formatCarat, formatMoney, formatNumber, normalizeLegacyMoney, readLocaleFromStorage } from "@/lib/format";
import { stonesData, stonesForEntity } from "@/data/stones";
import { findingsData, getFindings } from "@/data/findings";
import { useProduction, cardSlack, type SlackInput } from "@/logic/stores/productionStore";
import { appts } from "@/data/appointments";
import { useDeskStore, type Deal } from "@/ui/desk/DeskStore";
import { useContacts } from "@/lib/supabase/useContacts";
import { metalsAlloys } from "@/data/metals";
import { computeAlloyState } from "@/data/metal-transactions";
import { mergedMetalTxns, useMetalLedgerVersion } from "@/data/metal-ledger-live";
import { documentsData, memoLifecycle } from "@/data/documents";
import { parcelsData } from "@/data/parcels";
import { mountingsData, getMountings } from "@/data/mountings";
import { useJewelsCatalogs } from "@/data/jewels-overrides";
import { jewelsStock } from "@/data/jewels-stock";
import { collectionModels } from "@/data/collections";
import { teamMembers } from "@/data/team";
import { getCockpitAlerts } from "@/ui/chrome/signals-compute";
import { countUnmatchedBankTxns, countExceptionBankTxns, type AcctEntity } from "@/data/accounting";
import { auctionLots } from "@/data/auctions";

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = Record<string, any>;

/* Seed-vs-live gate (2026-07-14, BR go-live sweep). Suggestion rules that
   read pure Phase-A fixtures (stones/documents/parcels/appointments seed)
   go inert while the gate is off — a card must never claim a fact that has
   no live row behind it (e.g. the fake Volkov CO26-041 overdue alert).
   Rules fed by live stores (production, desk, contacts, metal ledger,
   signals) are untouched. OJ/GD-only seed rules keep their fixtures until
   those entities get their own sweep. Flip true locally for layout work. */
const SHOW_SEED_SUGGESTIONS = false;
function seedGate<T>(arr: T[]): T[] {
  return SHOW_SEED_SUGGESTIONS ? arr : [];
}

/* ─── Config ─── */

const APPEAR_DELAY = 1200; // ms before card slides in after screen change
const DISMISS_MS = 8000; // auto-dismiss countdown (visual bar duration)
const TICK_MS = 50; // countdown update interval

/* ─── Helpers ─── */

function daysAgo(dateStr: string): number {
  if (!dateStr) return 0;
  const parts = dateStr.split(".");
  if (parts.length !== 3) return 0;
  const [d, m, y] = parts.map(Number);
  const year = y < 100 ? 2000 + y : y;
  const dt = new Date(year, m - 1, d);
  return Math.floor((Date.now() - dt.getTime()) / 86400000);
}

function fmtAge(days: number): string {
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  const y = Math.floor(days / 365);
  const mo = Math.floor((days % 365) / 30);
  return mo > 0 ? `${y}y ${mo}mo` : `${y}y`;
}

const fmtCt = (n: number): string => formatCarat(n, { unit: false, decimals: 2, locale: readLocaleFromStorage() });

/* ─── Draft suggestion type ─── */

export type DraftSuggestion = {
  id: string;
  title: string;
  body: string;
  tone: "info" | "warn" | "urgent";
  actions: {
    label: string;
    primary?: boolean;
    navId?: string;
    filter?: string;
  }[];
};

/* ─── Rule engine — evaluates current screen against data ─── */

/** Evaluate the rule set for the active screen. Returns at most one
 *  DraftSuggestion (the first matching rule). Exported so Spotlight
 *  can render "quiet"-state suggestions in its Nudges section.
 *
 *  `deals` is the live Deal list from DeskStore — passed in by the
 *  caller so this rule engine reflects post-creation state, not just
 *  the seed snapshot. (Inquiry-deal collapse Round 5b — replaced the
 *  direct tickets.ts read.) */
export function evaluateDraft(
  active: string,
  deals: Deal[] = [],
  contactsData: ReadonlyArray<R> = [],
  /* Live production cards (shared board) — lateness computed from real due
     dates via cardSlack. The static seed array this used to read was wiped. */
  workOrders: ReadonlyArray<R> = [],
  /* Override-aware jewels catalog: when true (post-mount) the findings /
     mountings low-stock checks read the operator's persisted edits via the
     getters; false (server / first render) falls back to the seed for an
     SSR-matching result. Callers pass useJewelsCatalogs(). */
  jewelsReady = true,
): DraftSuggestion | null {
  const tickets = deals;
  /* 1. SINGLES — aging stone suggestion */
  if (active === "br-d-s" || active === "br-l-s" || active === "br-g-s") {
    /* BR stock nudge — scope to BR so the aging-inventory suggestion never
       picks an SampleJewelryCo stone. */
    const stones = seedGate(stonesForEntity(stonesData, "br") as R[]);
    const aging = stones
      .filter((s) => {
        if (!(s.sc as string).startsWith("AVL")) return false;
        return daysAgo(s.purch?.date) > 90;
      })
      .sort((a, b) => daysAgo(b.purch?.date) - daysAgo(a.purch?.date));

    if (aging.length > 0) {
      const top = aging[0];
      const age = daysAgo(top.purch?.date);
      return {
        id: "aging-stone",
        title: "Aging inventory",
        body: `${top.id} (${fmtCt(top.ct)}ct ${top.shape} ${top.color}) has been in stock ${fmtAge(age)} with no movement. Consider putting it on memo or listing on RapNet at a discount.`,
        tone: "warn",
        actions: [
          { label: "View stone", primary: true, navId: active },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 2. FINDINGS — critical stock alert */
  if (active === "oj-fnd") {
    const items = (jewelsReady ? getFindings() : findingsData) as R[];
    const critical = items.filter(
      (f) => (f.qty as number) <= (f.reorder as number) * 0.5,
    );
    if (critical.length > 0) {
      const names = critical
        .slice(0, 3)
        .map((f) => f.name)
        .join(", ");
      return {
        id: "critical-findings",
        title: "Stock critically low",
        body: `${critical.length} findings below 50% of reorder point: ${names}. Create a reorder PO to avoid production delays.`,
        tone: "urgent",
        actions: [
          { label: "View critical", primary: true, navId: "oj-fnd", filter: "critical" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 3. PRODUCTION — late work orders (honest: late = past real due date) */
  if (active === "oj-prd") {
    const late = workOrders.filter((j) => cardSlack(j as unknown as SlackInput) === "red");
    if (late.length > 0) {
      const details = late
        .map((j) => `${j.id} (${j.opLabel}, ${j.assigneeFull})`)
        .join("; ");
      return {
        id: "late-production",
        title: `${late.length} late work order${late.length > 1 ? "s" : ""}`,
        body: `${details}. Consider reassigning or notifying the client about the delay.`,
        tone: "urgent",
        actions: [
          { label: "View late", primary: true, navId: "oj-prd", filter: "late" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 4. APPOINTMENTS — meeting prep */
  if (active === "appointments") {
    const list = seedGate(appts as R[]);
    if (list.length > 0) {
      const next = list[0];
      const prepItems = (next.prep as string[]) || [];
      return {
        id: "meeting-prep",
        title: `Meeting prep: ${next.contact}`,
        body: `${next.t} · ${next.d}.\n${prepItems.length > 0 ? `Prep: ${prepItems.slice(0, 2).join(", ")}` : "No prep items listed."}`,
        tone: "info",
        actions: [
          { label: "View appointment", primary: true, navId: "appointments" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 5. PIPELINE — stuck deals */
  if (active === "sf-pipe") {
    const stuck = tickets.filter((d) => d.block);
    if (stuck.length > 0) {
      const names = stuck
        .slice(0, 3)
        .map((d) => `${d.contactName.split(" ")[0]} (${d.block?.label?.slice(0, 30)})`)
        .join("; ");
      return {
        id: "stuck-deals",
        title: `${stuck.length} inquiries need attention`,
        body: names,
        tone: "warn",
        actions: [
          { label: "View stuck", primary: true, navId: "sf-pipe", filter: "stuck" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 6. COCKPIT — AR alert */
  if (active === "cockpit") {
    const cockpitAlerts = getCockpitAlerts();
    if (cockpitAlerts.length > 0) {
      const top = cockpitAlerts[0];
      return {
        id: "cockpit-alert",
        title: top.title,
        body: top.body,
        tone: top.tone === "red" ? "urgent" : "warn",
        actions: [
          { label: "View alerts", primary: true, navId: "cockpit", filter: "alerts" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 7. CONTACTS — VIP with unresolved alert */
  if (active === "contacts") {
    const alerted = (contactsData as R[]).filter((c) => c.alert && c.vip);
    if (alerted.length > 0) {
      const top = alerted[0];
      return {
        id: "vip-alert",
        title: `VIP alert: ${top.name}`,
        body: `${top.alert}\n${top.co} · ${top.city} ${top.flag} · Balance: ${normalizeLegacyMoney(top.bal)}`,
        tone: "warn",
        actions: [
          { label: "View contact", primary: true, navId: "contacts" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 8. METALS — low alloy stock */
  if (active === "oj-met") {
    const low = (metalsAlloys as R[]).filter((a) => {
      const st = computeAlloyState(a.id as string, mergedMetalTxns(), a.priceG as number);
      return (a.reorder as number) > 0 && st.availableG <= (a.reorder as number);
    });
    if (low.length > 0) {
      const names = low.map((a) => `${a.name} (${formatNumber(computeAlloyState(a.id as string, mergedMetalTxns(), a.priceG as number).availableG, { decimals: 1, locale: readLocaleFromStorage() })}g free)`).join(", ");
      return {
        id: "low-metals",
        title: `${low.length} alloy${low.length > 1 ? "s" : ""} at or below reorder`,
        body: `${names}. Active work orders may stall if metal isn't restocked.`,
        tone: "warn",
        actions: [
          { label: "View metals", primary: true, navId: "oj-met" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 9. INBOX — VIP unread message */
  if (active === "inbox") {
    const vipContacts = new Set((contactsData as R[]).filter((c) => c.vip).map((c) => c.name));
    const vipUnread = tickets.filter(
      (d) => d.stage === "intake" && vipContacts.has(d.contactName),
    );
    if (vipUnread.length > 0) {
      const top = vipUnread[0];
      return {
        id: "vip-inbox",
        title: `VIP message: ${top.contactName}`,
        body: `${top.title}\n${top.channel ?? "—"}${top.value ? " · " + top.value : ""}`,
        tone: "info",
        actions: [
          { label: "View inbox", primary: true, navId: "inbox" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 10. DOCUMENTS — overdue documents */
  if (active === "br-docs" || active === "oj-docs" || active === "gd-docs") {
    const entity = active === "br-docs" ? "br" : active === "oj-docs" ? "oj" : "gd";
    const overdue = seedGate(documentsData as R[]).filter(
      (d) => d.entity === entity && d.group !== "shipping" && d.status === "Overdue",
    );
    if (overdue.length > 0) {
      const details = overdue
        .map((d) => {
          /* Append how long it's overdue using the same memo figure the
             Cockpit shows, so the alert and the section agree. */
          const memo = memoLifecycle(d as any);
          const overdueLabel = memo && memo.daysOverdue > 0 ? ` · ${memo.daysOverdue}d overdue` : "";
          return `${d.doc} (${d.subtype} · ${d.contact || "—"})${overdueLabel}`;
        })
        .join("; ");
      return {
        id: "overdue-docs",
        title: `${overdue.length} overdue document${overdue.length > 1 ? "s" : ""}`,
        body: details,
        tone: "urgent",
        actions: [
          { label: "View overdue", primary: true, navId: active, filter: "overdue" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 11. PARCELS — on memo too long */
  if (active === "br-d-p" || active === "br-l-p" || active === "br-g-p") {
    const onMemo = seedGate(parcelsData as R[]).filter((p) => p.status === "ON MEMO");
    if (onMemo.length > 0) {
      const top = onMemo[0];
      return {
        id: "parcels-memo",
        title: `${onMemo.length} parcel${onMemo.length > 1 ? "s" : ""} on memo`,
        body: `${top.id} (${fmtCt(top.ct)}ct ${top.shape} ${top.qlty}) is out on memo. Follow up with the consignee or recall.`,
        tone: "warn",
        actions: [
          { label: "View parcels", primary: true, navId: active },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 12. DASHBOARDS — daily briefing */
  if (active === "br-dash" || active === "oj-dash" || active === "gd-dash") {
    const lateWOs = workOrders.filter((j) => cardSlack(j as unknown as SlackInput) === "red").length;
    const unread = tickets.filter((d) => d.stage === "intake").length;
    const overdueDocs = seedGate(documentsData as R[]).filter((d) => d.status === "Overdue" && d.group !== "shipping").length;
    const todayAppts = seedGate(appts as R[]).length;
    const parts: string[] = [];
    if (lateWOs > 0) parts.push(`${lateWOs} late WO${lateWOs > 1 ? "s" : ""}`);
    if (unread > 0) parts.push(`${unread} unread message${unread > 1 ? "s" : ""}`);
    if (overdueDocs > 0) parts.push(`${overdueDocs} overdue doc${overdueDocs > 1 ? "s" : ""}`);
    if (todayAppts > 0) parts.push(`${todayAppts} appointment${todayAppts > 1 ? "s" : ""} today`);
    return {
      id: "daily-briefing",
      title: "Morning briefing",
      body: parts.length > 0 ? parts.join(" · ") : "All clear — nothing urgent today.",
      tone: parts.length > 0 ? "info" : "info",
      actions: [
        { label: "Open Cockpit", primary: true, navId: "cockpit" },
        { label: "Dismiss" },
      ],
    };
  }

  /* 13. AUCTIONS — lot ending soon */
  if (active === "oj-auc") {
    const ending = (auctionLots as R[]).filter((l) => l.status === "ending");
    if (ending.length > 0) {
      const top = ending[0];
      return {
        id: "auction-ending",
        title: "Auction ending soon",
        body: `${top.title} · ${top.bidCount} bids · current ${formatMoney(top.currentBid as number, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}. Reserve ${(top.currentBid as number) >= (top.reservePrice as number) ? "met" : "NOT met"}.`,
        tone: "urgent",
        actions: [
          { label: "View auction", primary: true, navId: "oj-auc" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 14. BANK LEDGER — unmatched or exception transactions. The Books door
     (br-books / oj-books) opens on its DEFAULT tab (registry-defined), so
     resolve the door id to that ledger before matching — a default-tab change
     follows automatically. */
  const acctResolved =
    active === "br-books" || active === "oj-books"
      ? active.replace(/-books$/, `-${DEFAULT_BOOKS_TAB}`)
      : active;
  if (acctResolved === "br-bank" || acctResolved === "oj-bank" || acctResolved === "gd-bank") {
    const entity: AcctEntity = acctResolved.startsWith("br") ? "br" : acctResolved.startsWith("oj") ? "oj" : "gd";
    const unmatched = countUnmatchedBankTxns(entity);
    const exceptions = countExceptionBankTxns(entity);
    if (unmatched > 0 || exceptions > 0) {
      return {
        id: "bank-exception",
        title: "Bank reconciliation needed",
        body: `${exceptions > 0 ? `${exceptions} exception${exceptions > 1 ? "s" : ""}` : ""}${exceptions > 0 && unmatched > 0 ? " · " : ""}${unmatched > 0 ? `${unmatched} unmatched` : ""} for ${entity.toUpperCase()}.`,
        tone: exceptions > 0 ? "urgent" : "warn",
        actions: [
          { label: "View unmatched", primary: true, navId: active, filter: "unmatched" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 15. MOUNTINGS — low stock */
  if (active === "oj-mnt") {
    const low = ((jewelsReady ? getMountings() : mountingsData) as R[]).filter((m) => (m.qty as number) <= 3);
    if (low.length > 0) {
      const names = low.slice(0, 3).map((m) => m.style || m.type).join(", ");
      return {
        id: "low-mountings",
        title: `${low.length} mounting${low.length > 1 ? "s" : ""} low stock`,
        body: `${names}. ${low.length > 3 ? `+${low.length - 3} more. ` : ""}Reorder to avoid production delays.`,
        tone: "warn",
        actions: [
          { label: "View mountings", primary: true, navId: "oj-mnt" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 16. JEWELS STOCK — reserved too long */
  if (active === "oj-jew") {
    const reserved = (jewelsStock as R[]).filter((j) => j.status === "Reserved");
    if (reserved.length > 0) {
      const names = reserved.slice(0, 2).map((j) => j.product || j.id).join(", ");
      return {
        id: "jewels-reserved",
        title: `${reserved.length} piece${reserved.length > 1 ? "s" : ""} reserved`,
        body: `${names}. Confirm sale or release back to stock.`,
        tone: "info",
        actions: [
          { label: "View jewels", primary: true, navId: "oj-jew" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 17. CATALOG — model with high orders but no active WOs */
  if (active === "oj-cat") {
    const idle = (collectionModels as R[]).filter(
      (m) => m.status === "active" && (m.activeWOs as number) === 0 && (m.timesProduced as number) > 10,
    );
    if (idle.length > 0) {
      const top = idle[0];
      return {
        id: "catalog-idle",
        title: "Popular piece idle",
        body: `${top.name} has been produced ${top.timesProduced}× but has 0 active WOs. Consider restocking or checking demand.`,
        tone: "info",
        actions: [
          { label: "View catalog", primary: true, navId: "oj-cat" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 18. (retired 2026-07-08) The Outreach "pending matches" card died with
     the Push send-list — Outreach 2.0 is the Trade board, whose own chips
     (waiting-on-reply, confirm queue) carry the live signals. */

  /* 19. SALES DASHBOARD — team member at risk */
  if (active === "sf-dash") {
    const atRisk = (teamMembers as R[]).filter((m) => (m.targetPct as number) < 80 && m.role !== "owner");
    if (atRisk.length > 0) {
      const names = atRisk.map((m) => `${m.name} (${formatNumber(m.targetPct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%)`).join(", ");
      return {
        id: "team-at-risk",
        title: `${atRisk.length} team member${atRisk.length > 1 ? "s" : ""} at risk`,
        body: `Below 80% of monthly target: ${names}. Consider coaching or redistributing inquiries.`,
        tone: "warn",
        actions: [
          { label: "View dashboard", primary: true, navId: "sf-dash" },
          { label: "Dismiss" },
        ],
      };
    }
  }

  /* 20. MATERIALS — tool lifetime expiring (mock: check if any tool has stock ≤ 1) */
  if (active === "oj-mat") {
    return {
      id: "materials-review",
      title: "Rate catalog review",
      body: "Periodically review labor rates and material markups to ensure margins are current. Last review: 3 months ago.",
      tone: "info",
      actions: [
        { label: "View materials", primary: true, navId: "oj-mat" },
        { label: "Dismiss" },
      ],
    };
  }

  return null;
}

/* ─── Component ─── */

/* Trigger ID → settings key mapping */
/** Map DraftSuggestion.id → Settings trigger key. Used to look up
 *  the user's 3-state preference (popup / quiet / off) for each rule.
 *  Exported for Spotlight's Nudges section. */
export const TRIGGER_KEY: Record<string, string> = {
  "aging-stone": "aging",
  "critical-findings": "stock",
  "late-production": "production",
  "meeting-prep": "meeting",
  "stuck-deals": "deals",
  "cockpit-alert": "alerts",
  "vip-alert": "vip",
  "low-metals": "metals",
  "vip-inbox": "vip-inbox",
  "overdue-docs": "overdue-docs",
  "parcels-memo": "parcels-memo",
  "daily-briefing": "daily-briefing",
  "auction-ending": "auction-ending",
  "bank-exception": "bank-exception",
  "low-mountings": "low-mountings",
  "jewels-reserved": "jewels-reserved",
  "catalog-idle": "catalog-idle",
  "opps-pending": "opps-pending",
  "team-at-risk": "team-at-risk",
  "materials-review": "materials-review",
};

/* SPRKS AI v4: triggers went from boolean → 3-state (popup/quiet/off).
   Only "popup" fires a DraftCard; "quiet" suggestions surface in Spotlight
   nudges (Phase 4) instead of interrupting work. "off" doesn't evaluate. */
export type DraftTriggerState = "popup" | "quiet" | "off";

/** Quiet-hours window — during active hours, all popups demote to quiet.
 *  Matches the shape in Chrome.tsx. Duplicated here to avoid a cross-file
 *  type import loop (Chrome imports DraftCard). */
export type QuietHours = {
  enabled: boolean;
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
};

/** Returns true if the current wall-clock time falls within the quiet-hours
 *  window. Supports wrap-around (e.g. 22:00→07:00). */
/** Returns true if the current wall-clock time falls within the
 *  quiet-hours window. Supports wrap-around (e.g. 22:00→07:00).
 *  Exported so Spotlight can apply the same rule to its Nudges. */
export function isQuietHoursActive(q?: QuietHours): boolean {
  if (!q || !q.enabled) return false;
  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = q.start.split(":").map(Number);
  const [eh, em] = q.end.split(":").map(Number);
  if (Number.isNaN(sh) || Number.isNaN(sm) || Number.isNaN(eh) || Number.isNaN(em)) {
    return false;
  }
  const startMins = sh * 60 + sm;
  const endMins = eh * 60 + em;
  if (startMins === endMins) return false;
  /* Wrap-around (start > end, e.g. 22:00→07:00): active if now is after
     start OR before end. */
  if (startMins > endMins) {
    return nowMins >= startMins || nowMins < endMins;
  }
  return nowMins >= startMins && nowMins < endMins;
}

type DraftCardProps = {
  active: string;
  dismissed: ReadonlySet<string>;
  onDismiss: (id: string) => void;
  onNavigate: (id: string, filter?: string) => void;
  /** Auto-dismiss countdown duration in ms. Default 8000. */
  dismissMs?: number;
  /** Hovering pauses the countdown. Default true. */
  pauseOnHover?: boolean;
  /** Whether to auto-dismiss at all. Default true. */
  autoDismiss?: boolean;
  /** Per-trigger state (popup / quiet / off) from Settings.
      Only "popup" state fires a DraftCard. */
  triggers?: Record<string, DraftTriggerState>;
  /** Quiet-hours window — during active hours, popups are suppressed. */
  quietHours?: QuietHours;
};

export function DraftCard({
  active,
  dismissed,
  onDismiss,
  onNavigate,
  dismissMs = DISMISS_MS,
  pauseOnHover = true,
  autoDismiss = true,
  triggers,
  quietHours,
}: DraftCardProps) {
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);
  const [remaining, setRemaining] = useState(dismissMs);
  const hovering = useRef(false);
  /* Tracks accumulated paused time and the timestamp when the countdown
     should reach zero. Re-computed when paused/resumed so the visible
     countdown matches real elapsed time even if the browser throttles
     setInterval (e.g. when the tab is backgrounded). */
  const endTimeRef = useRef<number>(0);
  const pauseStartRef = useRef<number>(0);
  const deskStore = useDeskStore();
  const { contacts } = useContacts();
  const prodStore = useProduction();
  const { ready: jewelsReady, version: jewelsVersion } = useJewelsCatalogs();
  /* metalVersion: the low-metal nudge reads the shared live metal ledger inside
     evaluateDraft — without this dep the memo keeps SEED stock numbers until an
     unrelated dependency happens to change after the DB fetch lands. */
  const metalVersion = useMetalLedgerVersion();
  const rawDraft = useMemo(
    () => evaluateDraft(active, deskStore.deals, contacts as ReadonlyArray<R>, prodStore.workOrders as unknown as ReadonlyArray<R>, jewelsReady),
    // jewelsVersion (not jewelsReady) — changes on every catalog write so the memo refreshes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, deskStore.deals, contacts, prodStore.workOrders, jewelsVersion, metalVersion],
  );

  /* Filter by trigger state AND quiet-hours window.
     Only triggers in "popup" state fire a card; "quiet" and "off" don't.
     Quiet-hours active = all popups demote to nothing here (they'll still
     show in Spotlight nudges once Phase 4 ships). */
  const draft = useMemo(() => {
    if (!rawDraft) return null;
    if (isQuietHoursActive(quietHours)) return null;
    if (triggers) {
      const key = TRIGGER_KEY[rawDraft.id];
      if (key) {
        const state = triggers[key];
        /* Only popup-state triggers fire a card. Undefined key falls
           back to "quiet" (safe default — no unexpected popups). */
        if (state !== "popup") return null;
      }
    }
    return rawDraft;
  }, [rawDraft, triggers, quietHours]);

  /* Show card with delay after screen change */
  useEffect(() => {
    setVisible(false);
    setFading(false);
    setRemaining(dismissMs);
    if (!draft || dismissed.has(draft.id)) return;
    const timer = setTimeout(() => setVisible(true), APPEAR_DELAY);
    return () => clearTimeout(timer);
  }, [active, draft, dismissed, dismissMs]);

  /* Countdown timer — timestamp-based so it stays accurate even when
     setInterval is throttled by the browser (background tabs, low-power
     mode, etc.). Pauses on hover by tracking pause-start and shifting
     the end timestamp forward when resumed. */
  useEffect(() => {
    /* Urgent suggestions never auto-dismiss — they stay until the user acts
       (View / Dismiss / ✕) so a time-critical alert can't vanish unseen. */
    if (!visible || !draft || !autoDismiss || draft.tone === "urgent") return;
    /* Anchor the countdown to a real wall-clock end time. */
    endTimeRef.current = Date.now() + dismissMs;
    pauseStartRef.current = 0;
    setRemaining(dismissMs);

    const iv = setInterval(() => {
      if (pauseOnHover && hovering.current) {
        /* Pause: record when we started pausing so we can shift endTime
           forward by the paused duration when the user moves away. */
        if (pauseStartRef.current === 0) {
          pauseStartRef.current = Date.now();
        }
        return;
      }
      /* Resuming after a pause — push the deadline forward by the
         time spent paused so the visible countdown stays consistent. */
      if (pauseStartRef.current > 0) {
        endTimeRef.current += Date.now() - pauseStartRef.current;
        pauseStartRef.current = 0;
      }
      const left = endTimeRef.current - Date.now();
      if (left <= 0) {
        setRemaining(0);
        setFading(true);
        setTimeout(() => {
          onDismiss(draft.id);
          setVisible(false);
          setFading(false);
        }, 300);
        clearInterval(iv);
        return;
      }
      setRemaining(left);
    }, TICK_MS);
    return () => clearInterval(iv);
  }, [visible, draft, onDismiss, autoDismiss, pauseOnHover, dismissMs]);

  const handleAction = useCallback(
    (action: DraftSuggestion["actions"][0]) => {
      if (action.label === "Dismiss") {
        if (draft) onDismiss(draft.id);
        setVisible(false);
        return;
      }
      if (action.navId) {
        onNavigate(action.navId, action.filter);
      }
    },
    [draft, onDismiss, onNavigate],
  );

  const handleClose = useCallback(() => {
    if (draft) onDismiss(draft.id);
    setVisible(false);
  }, [draft, onDismiss]);

  if (!visible || !draft) return null;

  const borderColor =
    draft.tone === "urgent"
      ? "border-l-red-500"
      : draft.tone === "warn"
        ? "border-l-amber-500"
        : "border-l-blue-400";

  const barColor =
    draft.tone === "urgent"
      ? "bg-red-400"
      : draft.tone === "warn"
        ? "bg-amber-400"
        : "bg-blue-400";

  const pct = Math.max(0, remaining / dismissMs) * 100;

  return (
    <div
      className={
        /* Phone (< md, where the bottom tab bar lives): full-width strip sitting
           ABOVE the tab bar (56px + safe area), never over it. md+: the classic
           380px corner card. */
        "fixed left-2 right-2 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] w-auto md:left-auto md:right-4 md:bottom-4 md:w-[380px] z-[55] bg-white rounded-lg shadow-xl border border-gray-200 border-l-4 overflow-hidden " +
        borderColor
      }
      style={{
        animation: fading ? "draftOut .3s ease-in forwards" : "draftIn .25s ease-out",
      }}
      onMouseEnter={() => { hovering.current = true; }}
      onMouseLeave={() => { hovering.current = false; }}
    >
      <style>{`
@keyframes draftIn{from{transform:translateY(12px) translateX(8px);opacity:0}to{transform:translateY(0) translateX(0);opacity:1}}
@keyframes draftOut{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(8px)}}
      `}</style>

      {/* Header */}
      <div className="flex items-center gap-2 px-4 pt-3 pb-1">
        <span className="text-gray-300 shrink-0">{icons.ai}</span>
        <span className="text-[11px] font-semibold text-gray-700 flex-1 uppercase tracking-wider">
          {draft.title}
        </span>
        <button
          onClick={handleClose}
          className="text-gray-300 hover:text-gray-500 transition-colors shrink-0"
          aria-label="Close suggestion"
        >
          <svg
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 12 12"
          >
            <path d="M3 3l6 6M9 3l-6 6" />
          </svg>
        </button>
      </div>

      {/* Body */}
      <div className="px-4 py-2">
        <div className="text-[12px] text-gray-600 leading-relaxed whitespace-pre-line">
          {draft.body}
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 px-4 pb-3 pt-1 justify-end">
        {draft.actions.map((action) => (
          <button
            key={action.label}
            onClick={() => handleAction(action)}
            className={
              action.primary
                ? "px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 transition-colors"
                : "px-3 py-1.5 text-[11px] font-medium rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors"
            }
          >
            {action.label}
          </button>
        ))}
      </div>

      {/* Auto-dismiss countdown bar — shrinks from right to left with a
          smooth linear ease so the visible drain matches real elapsed
          time. Pauses on hover so the user can read without pressure.
          Hidden when autoDismiss is off, or for urgent cards (which persist). */}
      {autoDismiss && draft.tone !== "urgent" && (
        <div className="h-[5px] bg-gray-100 w-full relative">
          <div
            className={`h-full ${barColor}`}
            style={{
              width: `${pct}%`,
              transition: "width 0.1s linear",
            }}
          />
        </div>
      )}
    </div>
  );
}

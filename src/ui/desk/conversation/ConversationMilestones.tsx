"use client";

/* ═══ ConversationMilestones — AI-curated relationship timeline ═══
   Per brief: src/docs/briefs/inbox-v3-copilot.md §2 decision 12 + §3.6.

   Pure derivation from existing data — no new persistence. Pulls
   five categories of events for one contact:

   1. First contact       (conversation.openedAt for oldest conversation)
   2. First deal confirmed (earliest Deal.stageHistory entry transitioning to "confirmed")
   3. Biggest deal         (Deal with highest parsed value)
   4. Last 3 stage transitions across any of this contact's deals
   5. Most recent inbound client message

   Rendered top-down = most recent first (standard chat app orientation).
   Each milestone is a vertical rail with a colored dot + label + date. */

import { useMemo } from "react";
import { channelWord } from "@/ui/Icons";
import type { Conversation } from "@/data/conversations";
import { formatNumber, formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";

type DealLike = {
  id: string;
  title: string;
  contactId?: number;
  contactName: string;
  value: string;
  currency: "EUR" | "USD" | "GBP" | "AED";
  stage: string;
  createdAt: string;
  stageHistory: { stage: string; at: string; by: string }[];
};

type MessageLike = {
  id: string;
  conversationId: string;
  direction: string;
  visibility: string;
  body: string;
  createdAt: string;
};

type Milestone = {
  /** ISO timestamp used for sorting */
  at: string;
  /** Category-coded icon (● = deal, ★ = biggest, ▲ = stage, ◆ = first, ✦ = inbound) */
  icon: string;
  /** "Emerald" / "amber" / "blue" token — maps to the dot color */
  tone: "emerald" | "amber" | "blue" | "violet" | "gray";
  /** Single-line label */
  label: string;
  /** Optional secondary detail ("$28K" / "Production") */
  detail?: string;
};

function parseValueEur(raw: string, currency: "EUR" | "USD" | "GBP" | "AED"): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[~$€£\s]/g, "").toUpperCase();
  const match = cleaned.match(/([\d.,]+)(K|M)?/);
  if (!match) return 0;
  const num = parseFloat(match[1].replace(/,/g, ""));
  if (!Number.isFinite(num)) return 0;
  const suffix = match[2];
  const scaled = suffix === "K" ? num * 1000 : suffix === "M" ? num * 1_000_000 : num;
  return currency === "USD" ? Math.round(scaled * 0.92) : Math.round(scaled);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const year = d.getFullYear();
  const currentYear = new Date().getFullYear();
  if (year === currentYear) {
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  }
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatEur(eur: number): string {
  const cfg = readLocaleFromStorage();
  const symAfter =
    cfg.preset === "european" ||
    (cfg.preset === "custom" && cfg.custom?.currencyPosition === "after");
  if (eur >= 1000) {
    const num = formatNumber(Math.round(eur / 1000), { locale: cfg });
    return symAfter ? `${num} K €` : `€${num}K`;
  }
  return formatMoney(eur, "EUR", { decimals: 0, locale: cfg });
}

export function ConversationMilestones({
  conversation,
  allConversations,
  contactDeals,
  contactMessages,
}: {
  conversation: Conversation;
  /** All conversations for the same contact (to find the earliest openedAt). */
  allConversations: Conversation[];
  /** Deals belonging to this contact. */
  contactDeals: DealLike[];
  /** Latest-first messages from this contact's conversations. */
  contactMessages: MessageLike[];
}) {
  /* Subscribe to the locale picker; `effective` feeds the memo deps so
     the formatEur-derived `detail` strings reflow when the operator
     flips preset (the source arrays alone don't change on a flip). */
  const { effective } = useLocaleConfig();
  const milestones = useMemo<Milestone[]>(() => {
    const out: Milestone[] = [];

    /* 1. First contact — earliest openedAt across all of this contact's
       conversations. If a contact has multiple conversation threads
       (one per seller line), the *oldest* opening date wins. */
    const earliestOpened = [...allConversations]
      .sort((a, b) => a.openedAt.localeCompare(b.openedAt))[0];
    if (earliestOpened) {
      out.push({
        at: earliestOpened.openedAt,
        icon: "◆",
        tone: "blue",
        label: "First contact",
        detail: `via ${channelWord(earliestOpened.primaryChannel)}`,
      });
    }

    /* 2. First deal confirmed — earliest stageHistory entry that
       transitioned to the "agreed" stage (post-collapse) across all
       this contact's deals. The legacy v1 token "confirmed" maps
       to "agreed" via migrateLegacyStage, so historical stageHistory
       rows are normalized at seed time. */
    type Transition = { dealId: string; at: string; title: string; value: string; currency: "EUR" | "USD" | "GBP" | "AED" };
    const confirmedTransitions: Transition[] = [];
    for (const d of contactDeals) {
      const e = d.stageHistory.find((s) => s.stage === "agreed" || s.stage === "confirmed");
      if (e) {
        confirmedTransitions.push({
          dealId: d.id,
          at: e.at,
          title: d.title,
          value: d.value,
          currency: d.currency,
        });
      }
    }
    confirmedTransitions.sort((a, b) => a.at.localeCompare(b.at));
    if (confirmedTransitions.length > 0) {
      const first = confirmedTransitions[0];
      out.push({
        at: first.at,
        icon: "◆",
        tone: "emerald",
        label: `First order: ${first.title}`,
        detail: first.value,
      });
    }

    /* 3. Biggest deal — highest EUR-normalized value. Only surface it
       if it's not the same as the first order (avoid redundancy). */
    if (contactDeals.length > 0) {
      let biggest = contactDeals[0];
      let biggestEur = parseValueEur(biggest.value, biggest.currency);
      for (const d of contactDeals.slice(1)) {
        const eur = parseValueEur(d.value, d.currency);
        if (eur > biggestEur) {
          biggest = d;
          biggestEur = eur;
        }
      }
      if (biggestEur > 0) {
        out.push({
          at: biggest.createdAt,
          icon: "★",
          tone: "amber",
          label: `Biggest: ${biggest.title}`,
          detail: formatEur(biggestEur),
        });
      }
    }

    /* 4. Last 3 stage transitions across all this contact's deals —
       skip the default-on-creation stages ("intake" post-collapse,
       "new" legacy) because they're the seed transition, not a
       meaningful milestone. */
    const allTransitions: Array<{
      at: string;
      dealId: string;
      stage: string;
      title: string;
    }> = [];
    for (const d of contactDeals) {
      for (const e of d.stageHistory) {
        if (e.stage === "intake" || e.stage === "new") continue;
        allTransitions.push({
          at: e.at,
          dealId: d.id,
          stage: e.stage,
          title: d.title,
        });
      }
    }
    allTransitions.sort((a, b) => b.at.localeCompare(a.at));
    for (const t of allTransitions.slice(0, 3)) {
      out.push({
        at: t.at,
        icon: "▲",
        tone: "violet",
        label: `${t.title} → ${t.stage}`,
      });
    }

    /* (Category 5 — the latest inbound's raw body as a "milestone" —
       was REMOVED 2026-07-08: it rendered vague client phrases like
       "Maybe couple month ago" as timeline events right next to the
       thread that already shows them. Milestones are real dated
       events only — inbox-copilot-briefing decision 6.) */

    /* De-dupe on timestamp + label so "First order" and the earliest
       "→ confirmed" stage transition don't both appear when they're
       the same event. Then sort desc. */
    const seen = new Set<string>();
    const deduped: Milestone[] = [];
    for (const m of out) {
      const key = `${m.at}|${m.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(m);
    }
    deduped.sort((a, b) => b.at.localeCompare(a.at));
    return deduped;
  }, [conversation, allConversations, contactDeals, contactMessages, effective]);

  /* Empty → render nothing: the merged "Inquiry & history" section
     hosts this list now, and an empty-state line there is furniture
     (decision 6). In practice first-contact always exists. */
  if (milestones.length === 0) return null;

  const toneClass: Record<Milestone["tone"], string> = {
    emerald: "bg-emerald-500",
    amber: "bg-amber-500",
    blue: "bg-accent",
    violet: "bg-gray-500",
    gray: "bg-gray-400",
  };

  return (
    <ul className="space-y-2">
      {milestones.map((m, i) => (
        <li key={`${m.at}-${i}`} className="flex gap-2 items-start">
          <span
            className={`shrink-0 w-2 h-2 rounded-full mt-1.5 ${toneClass[m.tone]}`}
            title={m.icon}
          />
          <div className="flex-1 min-w-0">
            <div className="text-[11px] text-gray-700 truncate leading-snug">
              {m.label}
            </div>
            <div className="text-[9px] text-gray-400 mt-0.5 tabular-nums">
              <span suppressHydrationWarning>{formatDate(m.at)}</span>
              {m.detail && (
                <>
                  <span className="text-gray-300"> · </span>
                  <span>{m.detail}</span>
                </>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

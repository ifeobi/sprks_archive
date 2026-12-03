"use client";

/* useDuplicateReview — the shared brain behind the "Possible duplicates" review.
 *
 * Owns the detection scan, the dismissed-pairs list, and the dismiss / restore
 * handlers — so every host (the Contacts header chip + drawer, the Inbox reconcile
 * lane) shares ONE implementation instead of duplicating ~100 lines that would
 * drift. The MERGE handler stays per-host (Contacts re-selects the survivor in its
 * list; reconcile just re-scans), so it is NOT owned here — the host passes its own
 * onMerged to ContactMergeDrawer and calls refresh() after.
 *
 * Detection + dismissal are entity-scoped + RLS-scoped server-side; nothing is ever
 * auto-merged (no-silent-link, 0062). */

import { useCallback, useMemo, useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  findDuplicateContacts,
  buildDuplicateGroups,
  dismissCardFromGroup,
  listDismissedDuplicatePairs,
  undismissDuplicatePair,
  cardMatchSignal,
  matchSignalLabel,
  type DuplicateGroup,
  type DupCard,
  type DismissedPair,
} from "@/lib/supabase/contactDedupRepo";
import type { MergeContact } from "@/ui/desk/ContactMergeDrawer";

/* Map a detected duplicate card onto the merge drawer's contact shape. Shared by
   both hosts (was duplicated verbatim in Contacts + ReconcilePanel). */
function toMergeContact(d: DupCard): MergeContact {
  return {
    id: d.id ?? 0,
    uuid: d.uuid,
    name: d.name,
    co: d.company ?? undefined,
    city: d.city ?? undefined,
    flag: d.flag ?? undefined,
    role: d.role ?? undefined,
    roleDetail: d.roleDetail ?? undefined,
    email: d.email ?? undefined,
    phone: d.phone ?? undefined,
    whatsapp: d.whatsapp ?? undefined,
    ents: d.ents,
    vip: d.vip,
  };
}

export type MergeDraft = {
  primary: MergeContact;
  others: MergeContact[];
  /** Per-card "why it matched" chips so a name-only fold-in reads differently from
      an exact-identity one before the irreversible merge. */
  cardSignals: Record<string, { label: string; nameOnly: boolean }>;
};

/* Compute keeper / others / per-card signals for a detected cluster — the data
   both hosts hand-rolled identically. UI-neutral: the host still assembles the
   actual <ContactMergeDrawer> from this, so the drawer's prop contract stays at
   the host, not in this hook. */
function buildMergeDraft(group: DuplicateGroup): MergeDraft {
  const keeper = group.cards.find((c) => c.uuid === group.keeperUuid) ?? group.cards[0];
  const others = group.cards.filter((c) => c.uuid !== keeper.uuid);
  const cardSignals: Record<string, { label: string; nameOnly: boolean }> = {};
  for (const c of others) {
    const m = cardMatchSignal(group, c.uuid);
    if (m) cardSignals[c.uuid] = { label: matchSignalLabel(m), nameOnly: m.signal === "name" };
  }
  return { primary: toMergeContact(keeper), others: others.map(toMergeContact), cardSignals };
}

export function useDuplicateReview(opts: {
  /** Scan scope — the host's active entity filter (null/empty = every visible contact). */
  entities?: string[] | null;
  /** Gate the scan (e.g. contacts hydrated + signed in). When false, both lists clear. */
  enabled: boolean;
}) {
  const { enabled } = opts;
  const toast = useToast();
  /* Stable string key for the scope so the fetch callbacks have a primitive dep
     (an array prop is a new reference every render). */
  const entityKey = opts.entities && opts.entities.length ? opts.entities.join(",") : "";

  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [dupLoading, setDupLoading] = useState(false);
  const [dismissedPairs, setDismissedPairs] = useState<DismissedPair[]>([]);
  const [dismissedLoading, setDismissedLoading] = useState(false);

  const refreshDuplicates = useCallback(async () => {
    if (!enabled) { setDupGroups([]); return; }
    const ents = entityKey ? entityKey.split(",") : null;
    setDupLoading(true);
    try {
      setDupGroups(buildDuplicateGroups(await findDuplicateContacts(ents)));
    } catch {
      /* Detection is a soft nudge — a failed scan shows no chip, never an error. */
      setDupGroups([]);
    } finally {
      setDupLoading(false);
    }
  }, [enabled, entityKey]);

  const refreshDismissed = useCallback(async () => {
    if (!enabled) { setDismissedPairs([]); return; }
    const ents = entityKey ? entityKey.split(",") : null;
    setDismissedLoading(true);
    try {
      setDismissedPairs(await listDismissedDuplicatePairs(ents));
    } catch {
      setDismissedPairs([]);
    } finally {
      setDismissedLoading(false);
    }
  }, [enabled, entityKey]);

  /* Re-fetch both lists. Stable per scope/enable — hosts drive it on mount / open /
     entity-change / after a mutation. */
  const refresh = useCallback(() => {
    void refreshDuplicates();
    void refreshDismissed();
  }, [refreshDuplicates, refreshDismissed]);

  /* "Not a match" on one card in a cluster — dismiss it against its cluster-mates so
     the pair(s) stop resurfacing, then re-scan. */
  const dismissCard = useCallback(
    async (group: DuplicateGroup, card: DupCard) => {
      try {
        await dismissCardFromGroup(group, card.uuid);
        toast.show("Marked as not a match — undo it any time under “Dismissed”.", "success");
      } catch (e) {
        toast.show(e instanceof Error ? e.message : "Couldn't dismiss", "error");
      }
      refresh();
    },
    [toast, refresh],
  );

  /* Restore a wrongly-dismissed pair — it becomes eligible to resurface as a possible
     duplicate again. One-click + reversible (re-dismissing is always there), so no
     confirm; the destructive direction was the dismiss, not this. */
  const restore = useCallback(
    async (pair: DismissedPair) => {
      try {
        await undismissDuplicatePair(pair.a.uuid, pair.b.uuid);
        toast.show(
          `Restored — ${pair.a.name.split(" ")[0]} & ${pair.b.name.split(" ")[0]} can show as a possible duplicate again.`,
          "success",
        );
      } catch (e) {
        toast.show(e instanceof Error ? e.message : "Couldn't restore", "error");
      }
      refresh();
    },
    [toast, refresh],
  );

  /* Merge launcher — owns which detected cluster the drawer is loaded with + the
     computed merge draft (keeper / others / per-card signals), so both hosts share
     it instead of hand-rolling that build. The host still renders the drawer and
     supplies its own onMerged (Contacts re-selects the survivor; reconcile reloads
     its queue) + contacts list. */
  const [mergeGroup, setMergeGroup] = useState<DuplicateGroup | null>(null);
  const openMerge = useCallback((group: DuplicateGroup) => setMergeGroup(group), []);
  const closeMerge = useCallback(() => setMergeGroup(null), []);
  const mergeDraft = useMemo(
    () => (mergeGroup ? buildMergeDraft(mergeGroup) : null),
    [mergeGroup],
  );
  const notAMatch = useCallback(
    (loser: MergeContact) => {
      if (!mergeGroup) return;
      const card = mergeGroup.cards.find((c) => c.uuid === loser.uuid);
      if (card) void dismissCard(mergeGroup, card);
    },
    [mergeGroup, dismissCard],
  );

  return {
    dupGroups,
    dupLoading,
    dismissedPairs,
    dismissedLoading,
    refreshDuplicates,
    refreshDismissed,
    refresh,
    dismissCard,
    restore,
    mergeGroup,
    mergeDraft,
    openMerge,
    closeMerge,
    notAMatch,
  };
}

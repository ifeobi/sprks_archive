"use client";

/* useFilingSuggestions — Stage 4. For each tray item, compute the AI suggestion
   (clean name + likely client + piece + inquiry) by feeding the pure
   suggestFiling() engine the LIVE contacts / catalog pieces / inquiries.

   SUGGEST-FIRST: this only produces suggestions to pre-fill the FilingDrawer; it
   never files anything. Pure + memoized — recomputes only when the item set or
   the reference data changes. */

import { useMemo } from "react";
import { useContacts } from "@/lib/supabase/useContacts";
import { useAllPieces } from "@/data/catalog";
import { useDeskStore } from "@/ui/desk/DeskStore";
import {
  suggestFiling,
  type FilingSuggestion,
  type SuggestCtx,
} from "@/data/filing-suggest";
import type { TrayItem } from "@/data/filing";

// Mirror InquiryPicker's "linkable" rule (CLOSED_STAGES + no woId) so a suggestion
// never pre-fills an inquiry the picker itself would exclude.
const CLOSED_STAGES = new Set(["ready", "ship", "delivered", "won", "lost", "archived"]);

export function useFilingSuggestions(items: TrayItem[]): Map<string, FilingSuggestion> {
  const { contacts } = useContacts();
  const pieces = useAllPieces();
  const store = useDeskStore();

  const ctx: SuggestCtx = useMemo(
    () => ({
      contacts: (contacts ?? []) as SuggestCtx["contacts"],
      pieces: (pieces ?? []).filter((p) => !p.archived).map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        source: p.source ? { customerName: p.source.customerName, customerId: p.source.customerId } : undefined,
      })),
      inquiries: (store.deals ?? [])
        .filter((d) => !CLOSED_STAGES.has(d.stage) && !(d as { woId?: unknown }).woId)
        .map((d) => ({
          id: d.id,
          title: d.title,
          contactName: d.contactName,
          contactId: d.contactId,
          entity: d.entity,
        })),
    }),
    [contacts, pieces, store.deals],
  );

  return useMemo(() => {
    const m = new Map<string, FilingSuggestion>();
    for (const it of items) m.set(it.id, suggestFiling(it, ctx));
    return m;
  }, [items, ctx]);
}

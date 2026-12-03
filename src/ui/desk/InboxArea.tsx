"use client";

/* ═══ InboxArea — the Inbox screen ═════════════════════════════════════════
   The "Needs filing" tray used to be its own top-level menu item, then a
   second TAB beside Conversations. The tab row spent a full-width premium row
   on two buttons (usually showing no count), so it's gone (2026-07-04): the
   tray's entry point is now a muted counter TILE at the right end of InboxV2's
   pile nav bar — a work pile beside the other work piles — and the tray pane
   itself carries an "← Inbox" chip back. The `needs-filing` route still
   deep-links straight to the tray (the auto-filer's "N left to confirm" links
   and any saved bookmark keep working).

   This wrapper owns the inbound-file read ONCE (useLiveInboundFiles) and feeds
   both the tile's live count and the tray, so there's a single fetch. */

import { InboxV2 } from "@/ui/desk/InboxV2";
import { NeedsFiling } from "@/ui/desk/NeedsFiling";
import { useLiveInboundFiles } from "@/ui/desk/filing/useLiveInboundFiles";
import { useFiling } from "@/data/filing";
import { supabaseConfigured } from "@/lib/supabase/client";

type Props = {
  active: string;
  onNavigate?: (id: string, filter?: string) => void;
  createIntent?: number;
};

export function InboxArea({ active, onNavigate, createIntent }: Props) {
  // The shown pane DERIVES from the route, so Chrome's `active` stays in sync
  // with what's shown — the filing tile + back chip navigate (below), which
  // keeps the header (+ New etc.) and deep-links matching the visible pane.
  const showFiling = active === "needs-filing";

  // One read of the inbound files, shared by the tile count + the tray (the
  // tray no longer fetches its own — it takes `base` as a prop below).
  const { base, loading, error } = useLiveInboundFiles();
  const { needsFiling } = useFiling(base);
  // Honest count: in a Supabase-configured install only count a LOADED live base —
  // never advertise the prototype seed (the useFiling seed fallback) as real
  // pending work, and don't flash a count while the live read is still in flight.
  const fileCount = supabaseConfigured()
    ? base && base.length
      ? needsFiling.length
      : 0
    : needsFiling.length;

  /* No wrapper chrome: the stacking flex-col existed only for the removed tab
     row, and both panes are section roots that re-establish the full layout
     (relative flex flex-1 min-h-0 bg-gray-50) themselves. */
  return showFiling ? (
    <NeedsFiling
      active="needs-filing"
      onNavigate={onNavigate}
      base={base}
      loading={loading}
      error={error}
      onBack={() => onNavigate?.("inbox")}
    />
  ) : (
    <InboxV2
      active="inbox"
      onNavigate={onNavigate}
      createIntent={createIntent}
      filingCount={fileCount}
    />
  );
}

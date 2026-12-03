/* Hol-Abs team absence-feed URL — TEAM-GLOBAL storage (client side).
 *
 * The shared "Hol-Abs" calendar's published iCloud link used to live in each
 * browser's localStorage — pasted once per browser, and each operator's
 * overdue clock could drift from a different (or missing) link. It now lives
 * in ONE row of `integration_connections` (id conn-hol-abs-feed, entity_id
 * null) so it's set ONCE for the whole team. RLS already lets any
 * authenticated user read + write that table (0018) — matching the table's
 * "v1: every authenticated user" policy.
 *
 * This is the CLIENT path (Settings reads + writes the link). The runtime
 * feed read is SERVER-side — holAbsRepo.server.ts — so the URL is resolved
 * authoritatively and never trusted from a browser copy at refresh time.
 */

"use client";

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import {
  HOL_ABS_FEED_ROW_ID,
  HOL_ABS_FEED_CATALOG_ID,
  isPublishedIcloudLink,
} from "@/lib/holAbsLink";

export { HOL_ABS_FEED_ROW_ID } from "@/lib/holAbsLink";

type FeedRow = { data: Record<string, unknown> | null; status: string | null };

/* Decode a feed row → link. Live ONLY when status is 'connected' — an
   allow-list (not a 'disconnected' deny-list) so a future 'disabled' /
   'error' / 'needs_repair' status really stops the feed instead of leaving a
   stale URL running. */
function pickFeedUrl(row: FeedRow | null | undefined): string {
  if (!row || row.status !== "connected") return "";
  const u = (row.data as Record<string, unknown> | null | undefined)?.url;
  return typeof u === "string" ? u.trim() : "";
}

/** Read the team-global Hol-Abs link. "" when none is set, disconnected, or
 *  when Supabase isn't wired (legacy mode). */
export async function getHolAbsFeedUrl(): Promise<string> {
  if (!supabaseConfigured()) return "";
  const { data, error } = await supabase()
    .from("integration_connections")
    .select("data,status")
    .eq("id", HOL_ABS_FEED_ROW_ID)
    .maybeSingle();
  if (error) throw error;
  return pickFeedUrl(data as FeedRow | null);
}

/** Set (or clear, with "") the TEAM-GLOBAL link. Validates the link BEFORE it
 *  reaches the shared row, so one operator's typo can't break the whole
 *  team's absence clock. One row, upserted. */
export async function setHolAbsFeedUrl(url: string): Promise<void> {
  if (!supabaseConfigured()) {
    throw new Error("Connect the SPRKS backend to save a shared team calendar link.");
  }
  const trimmed = url.trim();
  if (trimmed && !isPublishedIcloudLink(trimmed)) {
    throw new Error(
      "That isn't a published iCloud calendar link — it should be a webcal:// or https:// iCloud address.",
    );
  }
  /* Route through the service-role save endpoint — after migration 0156 the
   * browser can't INSERT integration_connections. This row carries no secret
   * (just the feed URL in `data`); entity_id is null so the route's
   * entity-scope check is exempt. */
  const res = await fetch("/api/integration-connections/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      row: {
        id: HOL_ABS_FEED_ROW_ID,
        catalog_id: HOL_ABS_FEED_CATALOG_ID,
        entity_id: null,
        label: "Hol-Abs — team absence calendar",
        status: trimmed ? "connected" : "disconnected",
        data: { url: trimmed },
      },
    }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error ?? `Save failed (HTTP ${res.status})`);
  }
}

/** Realtime: fire onChange whenever the team feed row changes, so a link
 *  pasted by one operator reaches every other operator's inbox live. Routed
 *  through resilientSubscribe (the same wrapper the inbox uses) so it survives
 *  the self-hosted Realtime drops a bare channel dies silently on. */
export function subscribeToHolAbsFeed(onChange: () => void): () => void {
  /* Legacy mode (no Supabase) renders the app off localStorage — never touch
     the client here or the inbox crashes before it can settle to "off". */
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "hol-abs-feed",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "integration_connections",
          filter: `id=eq.${HOL_ABS_FEED_ROW_ID}`,
        },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
  });
}

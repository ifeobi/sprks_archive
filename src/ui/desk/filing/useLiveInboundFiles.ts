"use client";

/* useLiveInboundFiles — fetch real inbound files from every channel and project
   them into the contract InboundFileItem shape (src/data/filing.ts) for the
   "Needs filing" tray:
     • WhatsApp / email → messages.attachments (worker-written), via inboxRepo;
     • website uploads (Stage 3) → website_uploads, via websiteUploadsRepo.
   Both project to the SAME InboundFileItem, so the tray + filing flow are
   identical no matter which channel a file arrived on.

   READ-ONLY on the worker's data: it only SELECTs messages + conversations and
   fans inbound attachments out to tray items. It never writes those tables — the
   worker owns the inbound pipeline. website_uploads is this build's own table.

   Returns `base = undefined` when Supabase isn't configured (the prototype), so
   the tray falls back to FILING_SEED with zero coupling. A website upload landing
   live re-runs the projection (realtime), so an open tray lights up on intake. */

import { useEffect, useState } from "react";
import { supabaseConfigured } from "@/lib/supabase/client";
import { fetchInboundAttachmentMessages, fetchFilingConversationSlices } from "@/lib/supabase/inboxRepo";
import { fetchWebsiteUploads, subscribeToWebsiteUploads } from "@/lib/supabase/websiteUploadsRepo";
import {
  scheduleInboxHydration,
  HYDRATION_PRIORITY,
} from "@/logic/desk/inboxHydrationScheduler";
import {
  projectMessagesToFileItems,
  type InboundFileItem,
  type ProjectableConversation,
} from "@/data/filing";

export type LiveInboundFiles = {
  /** Projected items (messages + website uploads), or undefined when Supabase
      isn't configured. */
  base: InboundFileItem[] | undefined;
  loading: boolean;
  error: string | null;
};

export function useLiveInboundFiles(): LiveInboundFiles {
  const [base, setBase] = useState<InboundFileItem[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured()) return; // prototype → seed fallback
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const [messages, conversations] = await Promise.all([
          /* Narrow, inbound-only read — metadata + attachments, no email body
             (the full-body select-* was a multi-MB boot read here). */
          fetchInboundAttachmentMessages(800),
          /* Narrow slice (id + entity + unlinked sender) — the tray only
             captions files; the old select-star pulled ~1MB of full-record
             jsonb per inbox open for an id→label map. */
          fetchFilingConversationSlices(500),
        ]);
        if (cancelled) return;
        const convById: Record<string, ProjectableConversation> = {};
        for (const c of conversations) {
          convById[c.uuid] = c as ProjectableConversation;
          if (c.id) convById[c.id] = c as ProjectableConversation;
        }
        const fromMessages = projectMessagesToFileItems(messages, convById);
        // Website uploads are fetched SEPARATELY so a website-feed failure surfaces
        // as an honest error WITHOUT blanking the message-sourced files — a read
        // error must never read as an empty "All caught up" tray.
        let webUploads: InboundFileItem[] = [];
        let webError: string | null = null;
        try {
          webUploads = await fetchWebsiteUploads(500);
        } catch (e) {
          webError = e instanceof Error ? e.message : "website uploads unavailable";
          console.warn("[useLiveInboundFiles] website uploads read failed:", webError);
        }
        if (cancelled) return;
        setBase([...fromMessages, ...webUploads]);
        setError(webError);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load inbound files");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    /* W1.6 — the tray's three reads (800 msgs + 500 conv slices + 500 uploads)
       are a mount-time flood on a SECONDARY counter tile. Defer the initial load
       past first paint through the shared hydration scheduler (CHIP priority — it
       feeds the pile-nav filing count, so it fills a beat after the list, before
       the heavy section stores). Realtime-triggered reloads below stay direct —
       they're user-event-driven, not the mount stampede. */
    /* The scheduler DROPS queued non-sticky tasks when the inbox list unmounts —
       but this tray outlives it (clicking the "Needs filing" tile leaves the tray
       mounted while the list goes away), and this effect has no deps so it never
       reschedules. A dropped task therefore left the pile permanently unread, and
       an unread pile renders as "All caught up" — a count of zero that is simply
       false.

       Detect the drop by whether the task ever RAN, not by catching: the helper
       swallows the cancellation and RESOLVES to undefined, so a .catch() here
       would never fire (Codex ship-gate 2026-07-25 — the first version of this
       fix was a no-op for exactly that reason). Still mounted and never ran →
       read directly. */
    let taskRan = false;
    void scheduleInboxHydration({
      key: "inbox:filing-inbound-files",
      priority: HYDRATION_PRIORITY.CHIP,
      run: () => {
        taskRan = true;
        return cancelled ? undefined : load();
      },
    }).finally(() => {
      if (!taskRan && !cancelled) void load();
    });
    // A website upload landing (realtime) re-runs the projection so the tray
    // shows it without a reload.
    const unsub = subscribeToWebsiteUploads(() => void load());
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  return { base, loading, error };
}

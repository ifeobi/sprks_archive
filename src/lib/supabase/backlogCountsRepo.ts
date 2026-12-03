"use client";

/* Background-AI backlog counts — one cheap RPC that returns exact done/total
 * for the three enrichment backlogs (conversation summaries, attachment
 * reading, message one-liners). Powers the live "Background AI" settings
 * section. The RPC (public.ai_backlog_counts) is SECURITY DEFINER so a
 * signed-in operator sees the TRUE global figure; on any error we return
 * available:false rather than a fake zero (honest-UI rule). */

import { supabase, supabaseConfigured } from "./client";

export type BacklogCounts = {
  available: boolean;
  convDone: number;
  convTotal: number;
  /** ISO time of the most recent write to this backlog (null if none). Drives
   *  the "processing now" signal — it stays true between the scan's batch
   *  commits, so the bar doesn't flash "idle" while work is actually in flight. */
  convAt: string | null;
  attachDone: number;
  attachTotal: number;
  /** How many attachments actually carry readable text (images/PDF/docs) —
   *  the rest are 3D-CAD / archives with nothing to read, shown as context. */
  attachTextBearing: number;
  attachAt: string | null;
  msgDone: number;
  msgTotal: number;
  msgAt: string | null;
};

const EMPTY: BacklogCounts = {
  available: false,
  convDone: 0,
  convTotal: 0,
  convAt: null,
  attachDone: 0,
  attachTotal: 0,
  attachTextBearing: 0,
  attachAt: null,
  msgDone: 0,
  msgTotal: 0,
  msgAt: null,
};

export async function fetchBacklogCounts(): Promise<BacklogCounts> {
  /* Degrade gracefully in legacy/localStorage mode, matching aiSpendRepo — no
     point constructing a client and firing the RPC when env isn't wired. */
  if (!supabaseConfigured()) return EMPTY;
  try {
    const { data, error } = await supabase().rpc("ai_backlog_counts");
    if (error || !data || typeof data !== "object") return EMPTY;
    const d = data as Record<string, number>;
    const s = data as Record<string, unknown>;
    return {
      available: true,
      convDone: Number(d.convDone ?? 0),
      convTotal: Number(d.convTotal ?? 0),
      convAt: (s.convAt as string) ?? null,
      attachDone: Number(d.attachDone ?? 0),
      attachTotal: Number(d.attachTotal ?? 0),
      attachTextBearing: Number(d.attachTextBearing ?? 0),
      attachAt: (s.attachAt as string) ?? null,
      msgDone: Number(d.msgDone ?? 0),
      msgTotal: Number(d.msgTotal ?? 0),
      msgAt: (s.msgAt as string) ?? null,
    };
  } catch {
    return EMPTY;
  }
}

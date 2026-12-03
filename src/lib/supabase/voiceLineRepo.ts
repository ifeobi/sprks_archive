/* ═══ voiceLineRepo — honest "is the phone line live?" status ═══════════════
   The Phone & Voice settings panel (and the Inbox line-status row) need to tell
   the operator whether REAL inbound calls are actually arriving — without faking
   a green badge.

   The honest signal is SPRKS's OWN persisted data: has any REAL (non-simulated)
   inbound call ever been logged? A real call only lands once the whole chain
   works — worker token set → DIDWW Voice-IN webhook configured → the worker logs
   the call to `public.messages`. So "a real voice call row exists" is a true
   end-to-end success signal, not a guess.

   Why NOT probe the worker endpoint from the browser: it's cross-origin
   (CORS-blocked) and POSTing at a production webhook from the client is wrong.
   Why NOT read the in-memory store: call logs live in `conversationMessages`,
   which is lazy-loaded per opened thread — Settings would miss persisted calls
   and falsely report "not live." This signed-in Supabase read is the correct
   source (the panel sits behind the AuthGate, so RLS returns the org's rows). */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

export type VoiceLineStatus = {
  /** False when we genuinely couldn't read a status (Supabase not configured or
      the query errored) — the UI shows an honest "can't check" state, never a
      fake green/red. */
  available: boolean;
  /** Whether Supabase is wired at all (legacy/local mode → false). */
  configured: boolean;
  /** A real, non-simulated inbound call has been logged → the line is live. */
  live: boolean;
  /** Count of real (non-simulated) calls in the recent window read. */
  realCallCount: number;
  /** ISO timestamp of the most recent REAL call, or null if none. */
  lastRealCallAt: string | null;
  /** Count of simulated/test calls in the recent window (shown separately so a
      test ring is never mistaken for the line being live). */
  simulatedCount: number;
  /** Honest one-line reason when `available` is false. */
  error?: string;
};

const EMPTY = (
  over: Partial<VoiceLineStatus> & Pick<VoiceLineStatus, "available" | "configured">,
): VoiceLineStatus => ({
  live: false,
  realCallCount: 0,
  lastRealCallAt: null,
  simulatedCount: 0,
  ...over,
});

/** A voice message is a call if it carries the inbound-call event shape. Checked
    defensively across both the FE simulate path and the worker's real path. */
/** Read the honest phone-line status.

    The "live" signal is determined SERVER-SIDE with an exact count, NOT by
    scanning a recent-rows window — otherwise a real call could be crowded out of
    the window by simulated/test rows and the line would falsely read "not live."
    A row is a real inbound call when `data.eventType = 'inbound_call'` (the
    shape both the worker's real path and the in-app test path write) and it
    carries NO simulated flag (`data.eventPayload.simulated` absent on real calls;
    set to `true` on test rings). The panel is behind the AuthGate, so this signed-
    in read sees the org's rows under RLS (not an anon zero-blinded count). */
export async function fetchVoiceLineStatus(): Promise<VoiceLineStatus> {
  if (!supabaseConfigured()) {
    return EMPTY({ available: false, configured: false });
  }
  try {
    const sb = supabase();

    /* Real (non-simulated) inbound calls — exact count + the most recent one.
       `count:"exact"` returns the TOTAL match count regardless of `.limit(1)`. */
    const real = await sb
      .from("messages")
      .select("sent_at, created_at", { count: "exact" })
      .eq("channel", "voice")
      .eq("data->>eventType", "inbound_call")
      .is("data->eventPayload->>simulated", null)
      .order("sent_at", { ascending: false, nullsFirst: false })
      .limit(1);

    if (real.error) {
      return EMPTY({
        available: false,
        configured: true,
        error: real.error.message ?? "Couldn't read call history",
      });
    }

    const realCallCount = real.count ?? 0;
    const top = (real.data ?? [])[0] as { sent_at?: string; created_at?: string } | undefined;
    const lastRealCallAt = top ? (top.sent_at ?? top.created_at ?? null) : null;

    /* Simulated/test rings — display-only count (head:true = count, no rows). */
    const sim = await sb
      .from("messages")
      .select("*", { count: "exact", head: true })
      .eq("channel", "voice")
      .eq("data->eventPayload->>simulated", "true");

    return {
      available: true,
      configured: true,
      live: realCallCount > 0,
      realCallCount,
      lastRealCallAt,
      simulatedCount: sim.error ? 0 : (sim.count ?? 0),
    };
  } catch (err) {
    return EMPTY({
      available: false,
      configured: true,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

"use client";

/* The AI enrichment backlogs (conversation summaries · attachment reading ·
 * message one-liners) as compact status lanes with a live rate + ETA.
 *
 * Same source as the Background AI tab (public.ai_backlog_counts via
 * backlogCountsRepo) — this shapes it for the dense System status rows and
 * applies the same freshness rule used everywhere else: a lane is only
 * "working" when its own source wrote recently. Incomplete-and-silent is
 * "paused", never a spinner that runs forever.
 *
 * Samples live in STATE, not a ref, and the clock is captured when each poll
 * lands: reading a ref or Date.now() during render is impure (react-hooks
 * purity/refs) and can differ between concurrent render passes.
 */

import { useEffect, useMemo, useState } from "react";
import { fetchBacklogCounts, type BacklogCounts } from "@/lib/supabase/backlogCountsRepo";
import { isFresh, pctOf } from "./progressFormat";
import type { LaneState } from "./useImportProgress";

const POLL_MS = 8000;
const WINDOW = 120; // ~16 min of history at POLL_MS

type Sample = { ts: number; conv: number; attach: number; msg: number };

export type BacklogLane = {
  key: "conv" | "attach" | "msg";
  label: string;
  done: number;
  total: number;
  pct: number | null;
  /** Items per second across the sample window — 0 when not yet known. */
  rate: number;
  /** Seconds remaining at the current rate, or null when unknowable. */
  etaSec: number | null;
  state: LaneState;
};

export type BacklogLanes = {
  available: boolean;
  loading: boolean;
  lanes: BacklogLane[];
  anyWorking: boolean;
};

type Reading = { counts: BacklogCounts | null; at: number; samples: Sample[] };

export function useBacklogLanes(): BacklogLanes {
  const [reading, setReading] = useState<Reading>({ counts: null, at: 0, samples: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const c = await fetchBacklogCounts();
      if (!alive) return;
      const at = Date.now();
      setLoading(false);
      setReading((prev) => {
        if (!c.available) return { counts: c, at, samples: prev.samples };
        const next = prev.samples.concat({
          ts: at,
          conv: c.convDone,
          attach: c.attachDone,
          msg: c.msgDone,
        });
        return { counts: c, at, samples: next.slice(-WINDOW) };
      });
    };
    void poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return useMemo(() => {
    const { counts, at, samples } = reading;
    if (!counts || !counts.available) {
      return { available: false, loading, lanes: [], anyWorking: false };
    }

    let rates = { conv: 0, attach: 0, msg: 0 };
    if (samples.length >= 2) {
      const a = samples[0];
      const b = samples[samples.length - 1];
      const dt = (b.ts - a.ts) / 1000;
      if (dt > 0) {
        rates = {
          conv: Math.max(0, (b.conv - a.conv) / dt),
          attach: Math.max(0, (b.attach - a.attach) / dt),
          msg: Math.max(0, (b.msg - a.msg) / dt),
        };
      }
    }

    const build = (
      key: BacklogLane["key"],
      label: string,
      done: number,
      total: number,
      rate: number,
      writtenAt: string | null,
    ): BacklogLane => {
      const remaining = Math.max(0, total - done);
      const complete = total > 0 && remaining === 0;
      // Freshness comes from THIS backlog's own last write time.
      const live = isFresh(writtenAt, at);
      const state: LaneState = complete ? "done" : live ? "working" : "stalled";
      return {
        key,
        label,
        done,
        total,
        pct: pctOf(done, total),
        rate,
        // Never quote a time-left for a lane that isn't actually moving.
        etaSec: rate > 0 && live && remaining > 0 ? remaining / rate : null,
        state,
      };
    };

    const lanes = [
      build("conv", "Reading conversations", counts.convDone, counts.convTotal, rates.conv, counts.convAt),
      build(
        "attach",
        "Reading photos & PDFs",
        counts.attachDone,
        counts.attachTextBearing ?? counts.attachTotal,
        rates.attach,
        counts.attachAt,
      ),
      build("msg", "Message one-liners", counts.msgDone, counts.msgTotal, rates.msg, counts.msgAt),
    ].filter((l) => l.total > 0);

    return {
      available: true,
      loading: false,
      lanes,
      anyWorking: lanes.some((l) => l.state === "working"),
    };
  }, [reading, loading]);
}

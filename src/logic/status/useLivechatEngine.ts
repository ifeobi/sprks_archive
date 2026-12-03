"use client";

/* The website-chat engine as a System-status signal. Polls the server-side probe
 * (/api/livechat/health, which fetches the worker's /health) and applies the
 * page's honesty law: "working" ONLY with evidence (ok:true AND supabase
 * connected). Unreachable / unhealthy surfaces the worker's real error, never a
 * reassuring dot. Mirrors the poll shape of useBacklogLanes. */

import { useEffect, useState } from "react";

const POLL_MS = 15000;

/* Shape returned by GET /api/livechat/health (kept local so this client hook has
   no import edge into the server route module). */
type HealthResponse = {
  ok: boolean;
  reachable: boolean;
  connectedVisitors: number | null;
  failedLiveDeliveries: number | null;
  error: string | null;
};

export type LivechatEngineState = {
  /** Still awaiting the first probe answer. */
  loading: boolean;
  /** true only with evidence the engine is healthy. */
  ok: boolean;
  reachable: boolean;
  connectedVisitors: number | null;
  failedLiveDeliveries: number | null;
  /** Honest error when not ok. */
  error: string | null;
};

const INITIAL: LivechatEngineState = {
  loading: true,
  ok: false,
  reachable: false,
  connectedVisitors: null,
  failedLiveDeliveries: null,
  error: null,
};

export function useLivechatEngine(): LivechatEngineState {
  const [state, setState] = useState<LivechatEngineState>(INITIAL);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/livechat/health", { cache: "no-store" });
        const h = (await res.json()) as HealthResponse;
        if (!alive) return;
        setState({
          loading: false,
          ok: h.ok === true,
          reachable: h.reachable === true,
          connectedVisitors: h.connectedVisitors,
          failedLiveDeliveries: h.failedLiveDeliveries,
          error: h.error,
        });
      } catch (err) {
        if (!alive) return;
        // The probe endpoint itself couldn't be reached (offline / dev not up).
        // Honest: unknown, not green.
        setState({
          loading: false,
          ok: false,
          reachable: false,
          connectedVisitors: null,
          failedLiveDeliveries: null,
          error: err instanceof Error ? err.message : "probe unreachable",
        });
      }
    };
    void poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return state;
}

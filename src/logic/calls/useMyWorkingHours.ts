"use client";

/* ═══ useMyWorkingHours — load + save the current operator's schedule ══════════
   Fetches from GET /api/calls/working-hours and exposes a `save()` function
   that calls PATCH /api/calls/working-hours. Ben's Settings panel mounts this
   to render and persist the weekly hours editor. */

import { useEffect, useState, useCallback } from "react";
import { DEFAULT_WORKING_HOURS } from "@/data/working-hours";
import type { WorkingHours } from "@/data/working-hours";

type State =
  | { status: "loading" }
  | { status: "ready"; hours: WorkingHours; dirty: boolean }
  | { status: "error"; message: string };

export function useMyWorkingHours() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    fetch("/api/calls/working-hours")
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setState({
          status: "ready",
          hours: d.hours ?? DEFAULT_WORKING_HOURS,
          dirty: false,
        });
      })
      .catch(() => {
        if (!alive) return;
        setState({ status: "ready", hours: DEFAULT_WORKING_HOURS, dirty: false });
      });
    return () => { alive = false; };
  }, []);

  const setHours = useCallback((hours: WorkingHours) => {
    setState((prev) =>
      prev.status === "ready" ? { ...prev, hours, dirty: true } : prev,
    );
  }, []);

  const save = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (state.status !== "ready") return { ok: false, error: "not ready" };
    try {
      const res = await fetch("/api/calls/working-hours", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.hours),
      });
      const d = await res.json();
      if (!d.ok) return { ok: false, error: d.error };
      setState((prev) =>
        prev.status === "ready" ? { ...prev, dirty: false } : prev,
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }, [state]);

  return {
    loading: state.status === "loading",
    hours: state.status === "ready" ? state.hours : DEFAULT_WORKING_HOURS,
    dirty: state.status === "ready" ? state.dirty : false,
    error: state.status === "error" ? state.message : null,
    setHours,
    save,
  };
}

"use client";

/* The one-time inbox-history import — read ONCE for the whole app.
 *
 * Reads public.backfill_progress (id=1), the row the cloud drain
 * (sprks-backfill-drain on Coolify) upserts after every batch, live over
 * Supabase Realtime.
 *
 * ── Why a module-level store rather than per-component state ──
 * Two surfaces consume this at the same time (the always-mounted import pill
 * and the System status page). Supabase reuses a realtime channel by topic, so
 * two hook instances opening the same topic meant the second `.on(...)` landed
 * on an already-subscribed channel and threw — which took the status page down
 * exactly when an import was running. One shared subscription, ref-counted,
 * with React reading it through useSyncExternalStore. (Caught by the Codex
 * review gate, 2026-07-18.)
 *
 * ── The honesty rules ──
 * 1. WORKING NEEDS EVIDENCE. Completeness alone never means "busy": the old
 *    corner chip judged activity as `indexed < total`, so a drain that died at
 *    42% claimed to be working forever.
 * 2. PER-LANE LIVENESS COMES FROM THAT LANE'S OWN COUNTS. The row carries ONE
 *    `updated_at` for two independent drains, so a fresh timestamp does NOT
 *    prove a given lane is moving — the other lane may be the one writing. We
 *    sample the counts and judge each lane on its own movement, falling back to
 *    the shared timestamp only as a provisional signal before we have samples.
 * 3. RAW COUNTS BEAT FLAGS. The live row has att_indexed == att_total with
 *    att_done still false, so completeness is judged on counts.
 */

import { useSyncExternalStore } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import { IMPORT_STALE_MS, isFresh, minutesSince, pctOf } from "./progressFormat";

type ProgressRow = {
  indexed_msgs: number | null;
  total_msgs: number | null;
  pct: number | null;
  done: boolean | null;
  att_indexed: number | null;
  att_total: number | null;
  att_pct: number | null;
  att_done: boolean | null;
  updated_at: string | null;
};

const COLUMNS =
  "indexed_msgs,total_msgs,pct,done,att_indexed,att_total,att_pct,att_done,updated_at";

/** `unknown` is reserved for "we could not read it" and must never render as
 *  healthy. `stalled` = incomplete with no evidence of movement. */
export type LaneState = "working" | "done" | "stalled" | "unknown";

export type ImportLane = {
  key: "msgs" | "files";
  label: string;
  done: number;
  total: number;
  pct: number | null;
  /** Items/second for THIS lane, from its own counts. 0 = not yet known. */
  rate: number;
  /** Seconds left at this lane's own rate, or null when unknowable. */
  etaSec: number | null;
  state: LaneState;
};

export type ImportProgress = {
  available: boolean;
  loading: boolean;
  lanes: ImportLane[];
  lastWriteAt: string | null;
  minutesSinceWrite: number | null;
  anyWorking: boolean;
  anyStalled: boolean;
};

type Sample = { ts: number; msgs: number; files: number };

/* ── module-level shared state ───────────────────────────────────────────── */

const MAX_SAMPLES = 60;
/** A lane counted as moving if it advanced across a window at least this wide —
 *  shorter spans are too noisy to call either way. */
const MIN_SPAN_MS = 45_000;
/** Only movement inside this window counts. Without it, one historical advance
 *  would keep a lane "working" forever — the exact bug this file exists to kill,
 *  reintroduced through the sample history and caught on review round 2. */
const RATE_WINDOW_MS = 10 * 60 * 1000;

let row: ProgressRow | null = null;
let read = false;
let samples: Sample[] = [];
let nowStamp = Date.now();
let channel: ReturnType<ReturnType<typeof supabase>["channel"]> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let refCount = 0;
let snapshot: ImportProgress | null = null;

const listeners = new Set<() => void>();

function emit() {
  snapshot = null; // invalidate memo; recomputed on next getSnapshot
  listeners.forEach((l) => l());
}

function record(next: ProgressRow | null) {
  row = next;
  nowStamp = Date.now();
  if (next) {
    const s: Sample = {
      ts: nowStamp,
      msgs: next.indexed_msgs ?? 0,
      files: next.att_indexed ?? 0,
    };
    const last = samples[samples.length - 1];
    // Only keep a sample when something actually changed — repeated identical
    // rows would otherwise dilute the window and understate the real rate.
    if (!last || last.msgs !== s.msgs || last.files !== s.files) {
      samples.push(s);
      if (samples.length > MAX_SAMPLES) samples.shift();
    }
  }
  emit();
}

function start() {
  let sb: ReturnType<typeof supabase>;
  try {
    sb = supabase();
  } catch {
    read = true; // env not wired (local dev without .env.local) → stay empty
    emit();
    return;
  }

  void sb
    .from("backfill_progress")
    .select(COLUMNS)
    .eq("id", 1)
    .maybeSingle()
    .then(({ data }: { data: ProgressRow | null }) => {
      read = true;
      record(data ?? null);
    });

  channel = sb
    .channel("system_status_import")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "backfill_progress" },
      (payload: RealtimePostgresChangesPayload<ProgressRow>) =>
        record((payload.new as ProgressRow) ?? null),
    )
    .subscribe();

  // Re-derive on a timer so a lane flips to "paused" on its own once the drain
  // goes quiet — without this it would claim "working" until the next realtime
  // event, which by definition never arrives.
  timer = setInterval(() => {
    nowStamp = Date.now();
    emit();
  }, 30_000);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  if (channel) {
    try {
      void supabase().removeChannel(channel);
    } catch {
      /* env gone — nothing to remove */
    }
  }
  channel = null;
  row = null;
  read = false;
  samples = [];
  snapshot = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  refCount += 1;
  if (refCount === 1) start();
  return () => {
    listeners.delete(listener);
    refCount -= 1;
    if (refCount === 0) stop();
  };
}

const EMPTY: ImportProgress = {
  available: false,
  loading: true,
  lanes: [],
  lastWriteAt: null,
  minutesSinceWrite: null,
  anyWorking: false,
  anyStalled: false,
};

/** Pure — exported so the model can be unit-tested without a database. */
export function deriveImportProgress(
  r: ProgressRow | null,
  now: number,
  history: Sample[] = [],
): ImportProgress {
  if (!r) return { ...EMPTY, loading: false };

  // Provisional, weaker signal: SOMETHING wrote recently. Not proof that a
  // given lane is the thing moving — see rule 2 at the top.
  const rowFresh = isFresh(r.updated_at, now, IMPORT_STALE_MS);

  /* Movement is only evidence while it is RECENT. Old samples are dropped, and
     the newest sample must itself be fresh — otherwise a drain that advanced an
     hour ago and then died would still read as working. */
  const recent = history.filter((s) => now - s.ts <= RATE_WINDOW_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  const spanMs = first && last ? last.ts - first.ts : 0;
  const lastSampleFresh = !!last && now - last.ts < IMPORT_STALE_MS;
  const measurable = !!first && !!last && spanMs >= MIN_SPAN_MS;

  /* How many lanes still have work? This decides whether the row-level
     `updated_at` can be attributed to a specific lane at all: with exactly ONE
     lane unfinished, a fresh write must be that lane's. With two, the write is
     ambiguous — it may be the other drain — so neither lane may claim it. */
  const incompleteCount = [
    (r.total_msgs ?? 0) > 0 && (r.indexed_msgs ?? 0) < (r.total_msgs ?? 0) && r.done !== true,
    (r.att_total ?? 0) > 0 && (r.att_indexed ?? 0) < (r.att_total ?? 0) && r.att_done !== true,
  ].filter(Boolean).length;

  const build = (
    key: ImportLane["key"],
    label: string,
    doneCount: number,
    total: number,
    flagDone: boolean | null,
    pick: (s: Sample) => number,
  ): ImportLane => {
    const complete = (total > 0 && doneCount >= total) || flagDone === true;

    // This lane's OWN movement across the sample window.
    let rate = 0;
    if (measurable && first && last) {
      const delta = pick(last) - pick(first);
      if (delta > 0) rate = delta / (spanMs / 1000);
    }

    let state: LaneState;
    if (complete) {
      state = "done";
    } else if (rate > 0 && lastSampleFresh) {
      state = "working"; // proven: this lane advanced, and advanced RECENTLY
    } else if (measurable) {
      state = "stalled"; // we watched long enough and it did not move
    } else if (!rowFresh) {
      // Nothing has written at all recently — nothing can be moving.
      state = "stalled";
    } else if (incompleteCount === 1) {
      // Something wrote recently and this is the ONLY unfinished lane, so the
      // write is unambiguously this lane's.
      state = "working";
    } else {
      // Something wrote, but it may have been the other drain. We have no
      // per-lane evidence yet — say so rather than guess either way.
      state = "unknown";
    }

    const remaining = Math.max(0, total - doneCount);
    return {
      key,
      label,
      done: doneCount,
      total,
      pct: pctOf(doneCount, total),
      rate,
      // Only quote a time-left while the lane is genuinely moving — a stale
      // rate would promise an arrival that isn't coming.
      etaSec: rate > 0 && lastSampleFresh && remaining > 0 ? remaining / rate : null,
      state,
    };
  };

  const lanes = [
    build("msgs", "Inbox history · messages", r.indexed_msgs ?? 0, r.total_msgs ?? 0, r.done, (s) => s.msgs),
    build("files", "Inbox history · attachments", r.att_indexed ?? 0, r.att_total ?? 0, r.att_done, (s) => s.files),
  ].filter((l) => l.total > 0);

  return {
    available: true,
    loading: false,
    lanes,
    lastWriteAt: r.updated_at,
    minutesSinceWrite: minutesSince(r.updated_at, now),
    anyWorking: lanes.some((l) => l.state === "working"),
    anyStalled: lanes.some((l) => l.state === "stalled"),
  };
}

function getSnapshot(): ImportProgress {
  if (!snapshot) {
    const d = deriveImportProgress(row, nowStamp, samples);
    snapshot = read ? d : { ...d, loading: true };
  }
  return snapshot;
}

/** Server render has no subscription — report "still loading", never a state. */
function getServerSnapshot(): ImportProgress {
  return EMPTY;
}

export function useImportProgress(): ImportProgress {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

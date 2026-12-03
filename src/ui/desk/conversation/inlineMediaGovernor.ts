"use client";

/* ═══ inlineMediaGovernor — caps how many heavy players are LIVE at once ═══
   Bringing players into the feed (a video that plays in the bubble, a 3D model
   you orbit in place) means many could mount across one long thread. Browsers
   decode only a handful of <video> elements smoothly and HARD-cap live WebGL
   contexts (~16) — 20 live 3D canvases blow that budget and the tab goes dark.

   So every tile is a cheap poster by default and only "wakes" into a real
   player on tap. This registry keeps at most N awake per kind — waking an N+1th
   sleeps the OLDEST of that kind — and auto-sleeps a player scrolled far out of
   view, returning it to a poster and freeing the context. One shared primitive
   behind every media type, so the whole feed can't outgrow the browser's limits. */

import { useCallback, useEffect, useRef, useState } from "react";

export type WakeKind = "video" | "model" | "gif";

/* Per-kind ceiling on simultaneously-live players. A WebGL 3D canvas is the
   scarce resource (hard context cap) so it's tighter than video. Tuned
   conservative on purpose — erring low costs a re-tap, erring high a dark tab.
   A GIF is a muted looping <video> that wakes on its own (no tap) — cheap per
   frame but still a real decode, so it gets its own, slightly roomier lane;
   overflow freezes the oldest to a poster instead of blowing the decode budget. */
const CAPS: Record<WakeKind, number> = { video: 3, model: 2, gif: 4 };

type Entry = { kind: WakeKind; sleep: () => void };
const live = new Map<number, Entry>();
let seq = 0;

/* Auto tiles (GIFs) that are ON SCREEN but asleep because the cap was full when
   they tried to wake. An IntersectionObserver only fires on a CROSSING, so
   without this a GIF evicted while still visible would stay frozen until it was
   scrolled fully out and back in — even after another player freed its slot.
   Registered while visible-and-sleeping; the newest waiter is promoted first
   (it's the one the operator most recently scrolled to). */
type Waiter = { kind: WakeKind; wake: () => void };
const waiting = new Map<number, Waiter>();

function countLive(kind: WakeKind): number {
  let n = 0;
  for (const e of live.values()) if (e.kind === kind) n++;
  return n;
}

/* Hand a freed slot to the newest on-screen sleeper of that kind, if any. Called
   whenever a player releases its slot (slept, evicted, or unmounted). */
function promoteWaiter(kind: WakeKind): void {
  if (countLive(kind) >= CAPS[kind]) return;
  let pickId: number | undefined;
  let pick: Waiter | undefined;
  for (const [id, w] of waiting) {
    if (w.kind === kind) {
      pickId = id;
      pick = w;
    }
  }
  if (pickId === undefined || !pick) return;
  waiting.delete(pickId);
  try {
    pick.wake();
  } catch {
    /* the waiter unmounted between registering and promotion — nothing to wake */
  }
}

/* Admit a newly-woken player. If its kind is now over cap, sleep the OLDEST of
   that kind (Map preserves insertion order) so the live count never exceeds the
   cap. Returns a token the caller releases on sleep / unmount. */
function admit(kind: WakeKind, sleep: () => void): number {
  const id = ++seq;
  live.set(id, { kind, sleep });
  const sameKind = [...live.entries()].filter(([, e]) => e.kind === kind);
  while (sameKind.length > CAPS[kind]) {
    const evicted = sameKind.shift();
    if (!evicted) break;
    const [oldId, oldEntry] = evicted;
    live.delete(oldId);
    try {
      oldEntry.sleep();
    } catch {
      /* the evicted tile may have already unmounted — its slot is gone anyway */
    }
  }
  return id;
}

function release(id: number): void {
  const entry = live.get(id);
  live.delete(id);
  /* A slot just freed — let an on-screen sleeper of the same kind take it. */
  if (entry) promoteWaiter(entry.kind);
}

/* A tile's wake/sleep state, governed. `wake()` mounts the real player; the
   governor may `sleep()` it later (cap eviction, or scrolled far away). Pass a
   ref to the tile's outer element to enable auto-sleep when it leaves the
   viewport by a wide margin — the player disposes, the poster returns. */
export function useInlineWake(
  kind: WakeKind,
  ref?: React.RefObject<HTMLElement | null>,
  opts?: { auto?: boolean; noQueue?: boolean },
) {
  /* `auto` = wake the moment the tile nears the viewport and sleep when it
     leaves, with NO tap (GIF playback). Off = the default tap-to-wake clip.
     `noQueue` pulls the tile out of the freed-slot waiter queue — set while its
     playback is REFUSED (autoplay-blocked environment). Without it, promotion
     would wake a tile that can't play; its failure frees the slot, which
     promotes the next refused tile, and the cascade ping-pongs forever. A
     refused tile retries only on a real re-entry (scroll out/in) or a tap. */
  const auto = opts?.auto ?? false;
  const noQueue = opts?.noQueue ?? false;
  const [active, setActive] = useState(false);
  const sleep = useCallback(() => setActive(false), []);
  const wake = useCallback(() => setActive(true), []);
  /* Keep the latest `active` reachable from the observer without re-subscribing. */
  const activeRef = useRef(active);
  activeRef.current = active;

  /* Register with the governor while awake; release on sleep / unmount. The
     eviction callback flips THIS tile back to a poster. */
  useEffect(() => {
    if (!active) return;
    const id = admit(kind, () => setActive(false));
    return () => release(id);
  }, [active, kind]);

  /* Tap-woken clip: auto-SLEEP when scrolled well past the viewport (frees the
     video / GL context). A generous rootMargin keeps a just-off-screen player
     alive so a small scroll nudge doesn't kill playback; only a real scroll-away
     sleeps it. (Auto tiles use the symmetric observer below instead.) */
  useEffect(() => {
    if (auto || !active || !ref?.current || typeof IntersectionObserver === "undefined") return;
    const el = ref.current;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting && activeRef.current) setActive(false);
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [auto, active, ref]);

  /* Auto tile (GIF): wake when it nears the viewport, sleep when it leaves —
     "plays while you can see it", WhatsApp-style. A modest margin starts the
     loop just before it scrolls in and frees the decode once it's gone. Runs
     regardless of `active` so it can wake a sleeping tile; the governor cap
     still bounds how many actually run at once. `visible` is tracked separately
     from `active` because a tile can be on screen yet asleep (cap was full). */
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!auto || !ref?.current || typeof IntersectionObserver === "undefined") return;
    const el = ref.current;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          setVisible(e.isIntersecting);
          setActive(e.isIntersecting);
        }
      },
      { rootMargin: "150px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [auto, ref]);

  /* On screen but asleep = queue for the next freed slot. Without this the tile
     would stay frozen until it scrolled fully out and back in, because the
     observer above only fires on a crossing (Codex review 2026-07-25).
     `noQueue` (playback refused) keeps it OUT of the queue — see above. */
  useEffect(() => {
    if (!auto || noQueue || !visible || active) return;
    const id = ++seq;
    waiting.set(id, { kind, wake: () => setActive(true) });
    return () => {
      waiting.delete(id);
    };
  }, [auto, noQueue, visible, active, kind]);

  return { active, wake, sleep };
}

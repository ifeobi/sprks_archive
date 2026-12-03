"use client";

/* ═══ Inbox staged-hydration scheduler ═══════════════════════════════════════

   The inbox's FIRST PAINT needs only three things: the conversations page, the
   bucket-counts RPC, and the resolved-avatars map. Everything else that used to
   fire at mount — the "Needs filing" tray read, the missed-call chip universe,
   and the per-section stores an inbox row / copilot reads lazily — used to
   STAMPEDE PostgREST the instant the inbox mounted (~130 REST calls before the
   operator did anything; the 2026-07-24 inbox-speed audit). A saturated API
   connection then stalled even the trivial first-paint probes, so the list
   "loaded terribly slowly".

   This is the calmer for that stampede. Deferrable mount-time work is handed to
   `scheduleInboxHydration(...)` instead of firing directly; the scheduler:
     • holds every task until the list is INTERACTIVE (`beginInboxHydration()`,
       called once the first page has painted — plus a timed backstop so a
       missed signal can never leave a feature un-hydrated), then
     • drains them a FEW AT A TIME (a small concurrency cap) in PRIORITY order,
       so badges + tiles fill in seconds later without ever storming the wire.

   Because the drain starts AFTER first paint, none of this work lands inside the
   "boot → list visible" window the perf rig measures — the boot call-count drops
   to the first-paint essentials while every feature still hydrates shortly after.

   SCOPE BOUNDARY: this lives OUTSIDE DeskStore on purpose. DeskStore's own
   lazy-boot / BOOT_STAGGER domain gating (Ife's lane) is a separate, complementary
   mechanism; this scheduler never touches it. */

/* Lower number = sooner. Front of the queue is data an inbox row or the copilot
   rail READS at paint (contact names, inquiry chips) — deferred, but first in
   line. Chips (filing tray count, missed-call universe) come next; heavy
   whole-section stores that no inbox-paint reader needs come last. */
export const HYDRATION_PRIORITY = {
  /** An inbox row / copilot reads this at paint (contacts, inquiries). */
  PAINT_READER: 0,
  /** A pile/chip badge fills from it (filing tray count, missed-call chip). */
  CHIP: 20,
  /** A whole-section store no inbox-paint reader needs (documents, gold, …). */
  SECTION_STORE: 40,
} as const;

export interface ScheduleOptions<T> {
  /** Stable de-dupe key. A second schedule() with a key that is still QUEUED or
   *  RUNNING rides the first call's promise instead of enqueuing a duplicate —
   *  which absorbs React's double-mount / re-render double-fetch. Once a task
   *  settles its key frees, so a genuine later re-fetch enqueues fresh. */
  key: string;
  /** Priority bucket (see HYDRATION_PRIORITY). Ties break FIFO. */
  priority: number;
  /** The deferred work. A throw is delivered to the returned promise's reject;
   *  the scheduler itself never rejects and keeps draining regardless. */
  run: () => Promise<T> | T;
  /** App-global store boots (team, RFID) ride this queue for the stampede cap,
   *  but the DATA belongs to the whole app — leaving the inbox must not strand
   *  them. sticky tasks SURVIVE cancel(); cancel also opens the gate so they
   *  drain even when the user navigates away before first-paint ever fired. */
  sticky?: boolean;
}

export interface HydrationScheduler {
  schedule<T>(opts: ScheduleOptions<T>): Promise<T>;
  /** Open the gate — queued tasks only START after this (idempotent). */
  begin(): void;
  /** Drop QUEUED non-sticky tasks (their promises reject with
   *  HydrationCanceledError); sticky tasks stay queued and the gate opens so
   *  they still drain; tasks already RUNNING are left to finish. Used on inbox
   *  unmount so inbox-owned deferred work doesn't fire for a surface that's
   *  gone, without stranding app-global boots.
   *  Returns the number of queued tasks dropped. */
  cancel(): number;
  /** Inspection surface for tests / diagnostics. */
  readonly stats: { queued: number; active: number; started: boolean };
}

/** Rejection reason for a task dropped by cancel(). The public
 *  scheduleInboxHydration swallows it (background work — a cancel is not an
 *  error the caller must handle); callers of the raw scheduler can detect it. */
export class HydrationCanceledError extends Error {
  constructor() {
    super("inbox hydration cancelled");
    this.name = "HydrationCanceledError";
  }
}

interface Task {
  key: string;
  priority: number;
  seq: number;
  run: () => unknown;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  sticky: boolean;
}

/** Build an independent scheduler. Exported for unit tests (the app uses the
 *  shared singleton below); each instance owns its own queue + concurrency cap. */
export function createHydrationScheduler(
  config: { concurrency?: number } = {},
): HydrationScheduler {
  const concurrency = Math.max(1, Math.floor(config.concurrency ?? 2));
  const queue: Task[] = [];
  const byKey = new Map<string, Promise<unknown>>();
  let seq = 0;
  let active = 0;
  let started = false;
  /* A cancel that arrives while tasks are still in flight can't close the gate
     yet — the running tasks still need it open to finish draining. Remember the
     intent and close it the moment everything settles, otherwise `started` stays
     true for the rest of the session and every later inbox mount drains its
     whole queue at once (Codex ship-gate 2026-07-25). */
  let closeGateWhenIdle = false;

  /* Pick + start as many tasks as the cap allows, lowest (priority, seq) first.
     A linear min-scan is fine — the queue is a handful of mount-time tasks, not
     a hot loop. */
  function pump(): void {
    if (!started) return;
    while (active < concurrency && queue.length > 0) {
      let best = 0;
      for (let i = 1; i < queue.length; i++) {
        const a = queue[i];
        const b = queue[best];
        if (a.priority < b.priority || (a.priority === b.priority && a.seq < b.seq)) {
          best = i;
        }
      }
      const task = queue.splice(best, 1)[0];
      active += 1;
      /* Promise.resolve().then(run) normalises a sync return AND a sync throw
         into the promise channel, so a throwing task can never break the drain. */
      Promise.resolve()
        .then(() => task.run())
        .then(
          (v) => task.resolve(v),
          (e) => task.reject(e),
        )
        .finally(() => {
          active -= 1;
          byKey.delete(task.key);
          pump();
          if (closeGateWhenIdle && active === 0 && queue.length === 0) {
            closeGateWhenIdle = false;
            started = false;
          }
        });
    }
  }

  return {
    schedule<T>(opts: ScheduleOptions<T>): Promise<T> {
      const existing = byKey.get(opts.key);
      if (existing) return existing as Promise<T>;
      let resolve!: (v: unknown) => void;
      let reject!: (e: unknown) => void;
      const p = new Promise<T>((res, rej) => {
        resolve = res as (v: unknown) => void;
        reject = rej;
      });
      byKey.set(opts.key, p as Promise<unknown>);
      queue.push({
        key: opts.key,
        priority: opts.priority,
        seq: seq++,
        run: opts.run as () => unknown,
        resolve,
        reject,
        sticky: opts.sticky === true,
      });
      pump();
      return p;
    },
    begin(): void {
      if (started) return;
      started = true;
      pump();
    },
    cancel(): number {
      /* Drop QUEUED non-sticky tasks only — an in-flight task keeps its own
         promise + its finally() drain. Sticky tasks (app-global store boots)
         stay queued, and the gate is forced open so they drain even when the
         user left the inbox BEFORE first-paint/begin() ever fired — otherwise
         a boot → quick-nav-away would strand team/RFID until a realtime event
         happened to heal them. */
      const dropped: Task[] = [];
      for (let i = queue.length - 1; i >= 0; i--) {
        if (!queue[i].sticky) dropped.push(...queue.splice(i, 1));
      }
      for (const t of dropped) {
        byKey.delete(t.key);
        t.reject(new HydrationCanceledError());
      }
      if (queue.length > 0 && !started) {
        started = true;
        pump();
      }
      /* Close the gate again so the NEXT inbox mount gets its first-paint
         staging back — immediately if nothing is left to drain, otherwise as
         soon as the last in-flight task settles. */
      if (active === 0 && queue.length === 0) {
        started = false;
        closeGateWhenIdle = false;
      } else {
        closeGateWhenIdle = true;
      }
      return dropped.length;
    },
    get stats() {
      return { queued: queue.length, active, started };
    },
  };
}

/* ── The shared inbox singleton ────────────────────────────────────────────
   ONE queue for the whole inbox surface so the concurrency cap is global (three
   in flight across the filing tray, the missed-call universe and any section
   store — never each firing its own). 3 = the top of the audit's "2–3 at a
   time" guidance: enough to hydrate quickly, far from a 130-call stampede. */
const CONCURRENCY = 3;

/* Backstop: if `beginInboxHydration()` is never called (an inbox surface variant
   that doesn't signal first-paint, an error before it fires), open the gate
   anyway a few seconds after the first task is queued so nothing is stranded
   un-hydrated. First paint normally opens it far sooner. */
const AUTO_START_MS = 4000;

export const inboxHydrationScheduler = createHydrationScheduler({
  concurrency: CONCURRENCY,
});

let backstopTimer: ReturnType<typeof setTimeout> | null = null;
function armBackstop(): void {
  if (backstopTimer || typeof window === "undefined") return;
  backstopTimer = setTimeout(() => {
    backstopTimer = null;
    inboxHydrationScheduler.begin();
  }, AUTO_START_MS);
}

/** Defer a mount-time inbox fetch through the shared scheduler. Runs AFTER first
 *  paint (or the backstop), a few at a time, lowest priority number first. A
 *  task dropped by cancelInboxHydration() resolves to undefined (a cancel is not
 *  an error the background caller must handle) — a real task throw still rejects. */
export function scheduleInboxHydration<T>(opts: ScheduleOptions<T>): Promise<T> {
  armBackstop();
  return inboxHydrationScheduler.schedule(opts).catch((e) => {
    if (e instanceof HydrationCanceledError) return undefined as unknown as T;
    throw e;
  });
}

/** Cancel deferred inbox hydration on inbox unmount: drops queued INBOX-OWNED
 *  tasks (their promises resolve to undefined via the wrapper above) and
 *  disarms the auto-start backstop. Sticky app-global boots (team, RFID)
 *  survive and start draining immediately — leaving the inbox is not a reason
 *  to strand data the rest of the app needs. In-flight tasks finish. */
export function cancelInboxHydration(): void {
  if (backstopTimer) {
    clearTimeout(backstopTimer);
    backstopTimer = null;
  }
  inboxHydrationScheduler.cancel();
}

/** Signal that the inbox list is interactive — open the gate so deferred work
 *  drains. Idempotent; safe to call on every first-page settle. */
export function beginInboxHydration(): void {
  if (backstopTimer) {
    clearTimeout(backstopTimer);
    backstopTimer = null;
  }
  inboxHydrationScheduler.begin();
}

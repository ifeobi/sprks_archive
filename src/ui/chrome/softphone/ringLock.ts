/* Inbound ring leadership — ONE tab is audible, every tab shows the card.
 *
 * SPRKS is routinely open in several tabs of the same browser. Every tab
 * subscribes to `voice:ring`, so without arbitration a single inbound call
 * would play the ring tone three times, slightly out of phase, and post three
 * OS notifications. The VISUAL must stay on every tab (the operator may be
 * looking at any of them); only the SOUND and the notification need a leader.
 *
 * Same two-layer shape as crossTabDialLock, and for the same reasons:
 *   • navigator.locks is the browser's real cross-tab mutex — the grant is
 *     atomic, exactly one tab holds it, and it is released the instant the
 *     holding tab dies. That is the primitive.
 *   • a short localStorage LEASE is the fallback for anything without Web
 *     Locks, and the thing other tabs can SEE (a Web Lock is invisible until
 *     you ask for it).
 *
 * Different from the dial lock in one way that matters: this is LEADERSHIP, so
 * followers must be able to take over mid-ring when the leader's tab is closed.
 * The lease is therefore deliberately SHORT (a few seconds) and renewed on a
 * fast cadence while the call is still ringing, and every follower re-attempts
 * on the same cadence. A leader that disappears is replaced within one cycle,
 * while the call is still ringing.
 *
 * Fail-OPEN, always: if storage is unavailable, the lock request rejects, or
 * anything else goes wrong, the caller is told it MAY ring. An extra ring is a
 * nuisance; a silent ring is a missed call. */

export const RING_LOCK_KEY = "sprks.softphone.ring-lock";
/** Short enough that a closed leader tab is replaced while the call is still
 *  ringing, long enough to survive a busy main thread between renewals. */
export const RING_LEASE_MS = 6_000;
/** Renewal + follower retry cadence. Must be well under RING_LEASE_MS so a
 *  live leader never lets its own lease lapse. */
export const RING_RENEW_MS = 2_000;

export type RingLease = { tabId: string; at: number };

/** Parse a stored lease; null when absent, corrupt, or expired. A clock that
 *  jumped backwards must not mint an immortal lease, so a stamp too far in the
 *  future is treated as expired too. */
export function readRingLease(raw: string | null, now: number): RingLease | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<RingLease>;
    if (typeof v?.tabId !== "string" || typeof v?.at !== "number") return null;
    if (now - v.at >= RING_LEASE_MS || v.at - now > RING_LEASE_MS) return null;
    return { tabId: v.tabId, at: v.at };
  } catch {
    return null;
  }
}

export function serializeRingLease(tabId: string, now: number): string {
  return JSON.stringify({ tabId, at: now } satisfies RingLease);
}

/** The pure arbitration: may `myTabId` lead, given what is stored right now?
 *  True when the lease is free, expired, corrupt, or already ours. */
export function canLeadRing(raw: string | null, now: number, myTabId: string): boolean {
  const lease = readRingLease(raw, now);
  return lease === null || lease.tabId === myTabId;
}

/* ── Browser side. Every function no-ops safely when storage is unavailable
   (private mode, storage disabled): the caller then rings, which is the
   fail-open direction. ── */

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A per-tab id for this browsing context. Stable for the tab's lifetime. */
let tabId: string | null = null;
export function ringTabId(): string {
  if (!tabId) {
    tabId = `ring-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
  }
  return tabId;
}

function webLocks(): LockManager | undefined {
  try {
    return typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : undefined;
  } catch {
    return undefined;
  }
}

const WEB_LOCK_NAME = "sprks.softphone.ring-lock";
let releaseHeldLock: (() => void) | null = null;
/* The grant is asynchronous and the ring can end before it lands. Without this
   latch the release would be a no-op, the grant would arrive with nobody
   holding the handle, and the lock would be pinned for the life of the tab —
   silencing every other tab's ring forever. */
let releaseRequested = false;
/* Set when navigator.locks itself rejects. Reporting "no mutex" from then on
   makes the lease the arbiter instead of leaving every tab believing it won. */
let mutexUnavailable = false;

/** Take (or keep) ring leadership for this tab. Resolves TRUE when this tab may
 *  play the ring; FALSE only when another LIVE tab is provably leading.
 *  Never waits — a queued grant that lands after the call is pointless. */
export async function takeRingLeadership(
  myTabId: string = ringTabId(),
  now: number = Date.now(),
): Promise<boolean> {
  const locks = webLocks();
  if (locks?.request && !mutexUnavailable) {
    if (releaseHeldLock) {
      stampRingLease(myTabId, now); // already ours — keep the visible marker fresh
      return true;
    }
    releaseRequested = false;
    let granted: boolean;
    try {
      granted = await new Promise<boolean>((resolve) => {
        let answered = false;
        void locks
          .request(WEB_LOCK_NAME, { ifAvailable: true }, (lock) => {
            if (!lock) {
              answered = true;
              resolve(false);
              return;
            }
            answered = true;
            resolve(true);
            if (releaseRequested) {
              releaseRequested = false;
              return; // released before the grant landed — hand it straight back
            }
            /* Hold it until releaseRingLeadership() — the callback's promise IS
               the lock's lifetime, and it ends with the tab, which is exactly
               the takeover signal a follower needs. */
            return new Promise<void>((done) => {
              releaseHeldLock = () => {
                releaseHeldLock = null;
                done();
              };
            });
          })
          .catch(() => {
            mutexUnavailable = true;
            if (!answered) resolve(true); // no mutex here → fail open, lease decides
          });
      });
    } catch {
      mutexUnavailable = true;
      granted = true;
    }
    if (!granted) return false;
    stampRingLease(myTabId, now);
    return true;
  }

  /* No Web Locks (or they failed): the lease is the only arbiter. */
  const s = store();
  if (!s) return true; // no storage → ring rather than stay silent
  try {
    if (!canLeadRing(s.getItem(RING_LOCK_KEY), now, myTabId)) return false;
    s.setItem(RING_LOCK_KEY, serializeRingLease(myTabId, now));
    return true;
  } catch {
    return true;
  }
}

/** READ-ONLY leadership probe: true when this tab already leads, or when nobody
 *  provably leads right now.
 *
 *  Deliberately never acquires. The sound path (startInboundRingSignals) is the
 *  ONLY acquirer — a second one here would pin the Web Lock on a tab that may
 *  never start a tone (the operator dismissed the card, the effect never ran),
 *  and every other tab would then be silent for the rest of its life. Callers
 *  that only need "should I be the one to write this row" get an answer without
 *  touching the mutex.
 *
 *  Fail-OPEN, like everything else in this module: no storage, a throw, an
 *  expired or corrupt lease all read as "yes". At the very first instant of a
 *  ring nobody holds the lease yet, so several tabs may answer true together —
 *  which is why the only caller writes through a UNIQUE dedupe key. A duplicate
 *  write is collapsed by the database; a skipped write is a lost call. */
export function holdsOrCouldHoldRingLeadership(
  myTabId: string = ringTabId(),
  now: number = Date.now(),
): boolean {
  if (releaseHeldLock) return true;
  const s = store();
  if (!s) return true;
  try {
    return canLeadRing(s.getItem(RING_LOCK_KEY), now, myTabId);
  } catch {
    return true;
  }
}

function stampRingLease(myTabId: string, now: number): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(RING_LOCK_KEY, serializeRingLease(myTabId, now));
  } catch {
    /* quota / disabled — the Web Lock still arbitrates */
  }
}

/** Push our lease out by another window. Called on the renew cadence while the
 *  call is still ringing. No-op for a tab that is not leading. */
export function renewRingLeadership(
  myTabId: string = ringTabId(),
  now: number = Date.now(),
): void {
  const s = store();
  if (!s) return;
  try {
    const lease = readRingLease(s.getItem(RING_LOCK_KEY), now);
    if (lease && lease.tabId !== myTabId) return; // someone else leads — don't steal
    s.setItem(RING_LOCK_KEY, serializeRingLease(myTabId, now));
  } catch {
    /* ignore */
  }
}

/** Give up leadership — releases the Web Lock and clears only OUR lease (never
 *  stamps on a lease another tab took after ours expired). */
export function releaseRingLeadership(
  myTabId: string = ringTabId(),
  now: number = Date.now(),
): void {
  if (releaseHeldLock) releaseHeldLock();
  else releaseRequested = true;
  const s = store();
  if (!s) return;
  try {
    const lease = readRingLease(s.getItem(RING_LOCK_KEY), now);
    if (!lease || lease.tabId === myTabId) s.removeItem(RING_LOCK_KEY);
  } catch {
    /* ignore */
  }
}

/** Test seam — drop the module's Web-Lock state between cases. */
export function __resetRingLockForTests(): void {
  releaseHeldLock = null;
  releaseRequested = false;
  mutexUnavailable = false;
  tabId = null;
}

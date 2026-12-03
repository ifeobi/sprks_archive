/* Cross-tab dial lock.
 *
 * The softphone's single-flight lock is a ref — it stops a double-click inside
 * ONE tab and nothing else. SPRKS is routinely open in several tabs, and each
 * tab registers its own SIP session, so two tabs could ring the same person at
 * the same moment (2026-07-25 call review, still open). This is the shared half
 * of that lock: a short lease in localStorage, which every tab of the same
 * browser profile can see.
 *
 * Deliberately a LEASE, not a flag. A tab that crashes or is closed mid-call
 * would otherwise wedge every other tab forever, so the lease expires on its
 * own and the holder renews it while the call is up.
 *
 * Honest scope: same browser profile only. Two different browsers, two devices,
 * or the desk phone are NOT covered — that needs a server-side lock, which is
 * noted as the remaining gap rather than pretended away. */

export const DIAL_LOCK_KEY = "sprks.softphone.dial-lock";
/** Long enough to outlive a slow INVITE, short enough that a crashed tab frees
 *  the line quickly. The holder renews every RENEW_MS while the call is live. */
export const LEASE_MS = 60_000;
export const RENEW_MS = 20_000;
/** A dial that never reaches a live call must not hold the mutex forever. The
 *  lease expires on its own; a granted Web Lock does NOT — it lives as long as
 *  the tab, so a stalled attempt-row write would leave every other tab reporting
 *  busy until someone reloads. This is the deadline for getting to a live call.
 *
 *  It is a DEADLINE, not a call-length cap: once a call is up the holder renews
 *  it on the same cadence as the lease (keepDialMutexAlive), so the Web Lock
 *  lasts the call's real duration. Before that renewal existed, every call
 *  silently lost its mutex at t+120s and fell back to lease-only arbitration. */
export const MUTEX_MAX_HOLD_MS = 120_000;

export type DialLease = { tabId: string; at: number };

/** Parse a stored lease; null when absent, corrupt, or expired. */
export function readLease(raw: string | null, now: number): DialLease | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<DialLease>;
    if (typeof v?.tabId !== "string" || typeof v?.at !== "number") return null;
    // A clock that jumped backwards must not create an immortal lease.
    if (now - v.at >= LEASE_MS || v.at - now > LEASE_MS) return null;
    return { tabId: v.tabId, at: v.at };
  } catch {
    return null;
  }
}

/** True when ANOTHER tab currently holds the line. Our own lease never blocks
 *  us — the in-tab single-flight ref already covers that case, and treating it
 *  as a block would deadlock a tab after any lease it failed to release. */
export function isHeldByOther(raw: string | null, now: number, myTabId: string): boolean {
  const lease = readLease(raw, now);
  return lease !== null && lease.tabId !== myTabId;
}

export function serializeLease(tabId: string, now: number): string {
  return JSON.stringify({ tabId, at: now } satisfies DialLease);
}

/* ── Browser side. Every function is a no-op when storage is unavailable
   (private mode, storage disabled): the in-tab lock still holds, so the
   fallback is today's behaviour, never a thrown error mid-dial. ── */

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function dialHeldByOtherTab(myTabId: string, now: number = Date.now()): boolean {
  const s = store();
  if (!s) return false;
  try {
    return isHeldByOther(s.getItem(DIAL_LOCK_KEY), now, myTabId);
  } catch {
    return false;
  }
}

export function acquireDialLock(myTabId: string, now: number = Date.now()): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(DIAL_LOCK_KEY, serializeLease(myTabId, now));
  } catch {
    /* quota / disabled — the in-tab lock still applies */
  }
}

/* ── The real mutex ──
 *
 * The lease below is a best-effort marker: check-then-write over localStorage
 * is not atomic, so two tabs clicking in the same instant can both pass it.
 * The Web Locks API is the browser's actual cross-tab mutual exclusion — the
 * grant is atomic and exactly one tab can hold a named lock at a time. That is
 * the primitive; the lease stays as the fallback for anything without it, and
 * as the thing other tabs can SEE (a Web Lock is invisible until you ask). */
const WEB_LOCK_NAME = "sprks.softphone.dial";
let releaseHeldLock: (() => void) | null = null;
/* The grant is asynchronous, and the dial can bail before it lands — a failed
   attempt insert releases immediately. Without this, that release is a no-op,
   the grant arrives afterwards with nobody holding the handle, and the lock is
   held for the life of the tab: the line is stranded for EVERY tab, including
   this one. Remember the intent and let go the moment the grant appears. */
let releaseRequested = false;
/* Backstop against a hold that never ends (a stalled insert, a teardown between
   grant and release). Cleared by any release; re-armed by any acquire. */
let holdWatchdog: ReturnType<typeof setTimeout> | null = null;
/* Set when navigator.locks itself rejects. Reporting "acquired" there while
   hasDialMutex() still says a mutex exists means the provider skips the lease
   fallback too — two tabs both believing they won. Once it has failed we treat
   this browser as having no mutex and let the lease arbitrate. */
let mutexUnavailable = false;

/** Does this browser give us a real mutex? When it does, the lease is only a
 *  visibility marker and must not be written until the grant is ours — a tab
 *  that loses would otherwise leave its lease behind and block the winner. */
export function hasDialMutex(): boolean {
  return !mutexUnavailable && Boolean(webLocks()?.request);
}

/** Do we hold the grant RIGHT NOW? The boolean acquireDialMutex resolved with
 *  can go stale — the hold watchdog may have handed the lock back while the
 *  attempt-row write was still pending, and another tab may now own it. The
 *  dial re-asks here before the INVITE rather than trusting that earlier yes. */
export function stillOwnDialMutex(): boolean {
  if (!hasDialMutex()) return true; // no mutex → the lease decides
  return releaseHeldLock !== null;
}

function webLocks(): LockManager | undefined {
  try {
    return typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : undefined;
  } catch {
    return undefined;
  }
}

/** Take the dial mutex. Resolves false when ANOTHER tab already holds it — the
 *  caller must not dial. Resolves true (permissively) where Web Locks are
 *  unavailable, leaving the lease as the only guard, which is still today's
 *  behaviour rather than a regression. Never waits: a queued dial that fires
 *  minutes later is worse than a refusal. */
export async function acquireDialMutex(): Promise<boolean> {
  const locks = webLocks();
  if (!locks?.request) return true;
  if (releaseHeldLock) return true; // already ours (re-entrant within this tab)
  releaseRequested = false;
  if (holdWatchdog) clearTimeout(holdWatchdog);
  holdWatchdog = setTimeout(() => {
    holdWatchdog = null;
    releaseDialMutex();
  }, MUTEX_MAX_HOLD_MS);
  try {
    return await new Promise<boolean>((resolve) => {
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
          // Released before the grant landed — hand it straight back.
          if (releaseRequested) {
            releaseRequested = false;
            return;
          }
          // Hold it until releaseDialMutex() — the callback's promise IS the
          // lock's lifetime.
          return new Promise<void>((done) => {
            releaseHeldLock = () => {
              releaseHeldLock = null;
              done();
            };
          });
        })
        .catch(() => {
          mutexUnavailable = true;
          if (!answered) resolve(true);
        });
    });
  } catch {
    mutexUnavailable = true;
    return true;
  }
}

/** Push the hold deadline out by another MUTEX_MAX_HOLD_MS. Called on the same
 *  interval that renews the visible lease, for exactly the same reason: the
 *  watchdog is a stall deadline, and a live call is not a stall. Without it the
 *  Web Lock was handed back mid-call at t+120s — quietly, since the lease keeps
 *  renewing, so the line looked held while the real mutex was free and a second
 *  tab could win it.
 *
 *  A no-op when we don't hold the grant (nothing to keep alive) — it must never
 *  arm a timer that would later call releaseDialMutex() and set the
 *  release-requested latch on a tab that isn't dialling. */
export function keepDialMutexAlive(): void {
  if (!releaseHeldLock) return;
  if (holdWatchdog) clearTimeout(holdWatchdog);
  holdWatchdog = setTimeout(() => {
    holdWatchdog = null;
    releaseDialMutex();
  }, MUTEX_MAX_HOLD_MS);
}

export function releaseDialMutex(): void {
  if (holdWatchdog) {
    clearTimeout(holdWatchdog);
    holdWatchdog = null;
  }
  if (releaseHeldLock) {
    releaseHeldLock();
    return;
  }
  releaseRequested = true;
}

/** Do we STILL own the line?
 *
 *  `localStorage` has no compare-and-set, so check-then-write is not atomic:
 *  two tabs clicking in the same instant can both read "free" and both write.
 *  The dial awaits its attempt-row insert before sending the INVITE, and that
 *  await is far longer than the write-write skew — so this is called again on
 *  the far side of it, where the two tabs' writes have definitely both landed
 *  and exactly one of them is the stored owner. It also covers a lease that
 *  expired during a slow insert: still free → retake it; taken by someone else
 *  → we lost, and the caller must not dial. */
export function stillOwnDialLock(myTabId: string, now: number = Date.now()): boolean {
  const s = store();
  if (!s) return true; // no storage → the in-tab lock is all there is
  try {
    const lease = readLease(s.getItem(DIAL_LOCK_KEY), now);
    if (lease && lease.tabId !== myTabId) return false;
    // Ours, or expired-and-free: (re)stamp so the window starts from now.
    s.setItem(DIAL_LOCK_KEY, serializeLease(myTabId, now));
    return true;
  } catch {
    return true;
  }
}

/** Release only OUR lease — never stamp on a lease another tab took after ours
 *  expired. */
export function releaseDialLock(myTabId: string, now: number = Date.now()): void {
  const s = store();
  if (!s) return;
  try {
    const lease = readLease(s.getItem(DIAL_LOCK_KEY), now);
    if (!lease || lease.tabId === myTabId) s.removeItem(DIAL_LOCK_KEY);
  } catch {
    /* ignore */
  }
}

/** Throttling + timing hygiene for the two ANONYMOUS auth routes
 *  (/api/auth/signin and /api/auth/forgot). Pure except for the clock, so the
 *  window arithmetic is unit-testable without spinning a route.
 *
 *  Why this exists at all when GoTrue has its own limiter: GoTrue only ever
 *  sees the resolved EMAIL. The username→account resolution happens in front of
 *  it, under our own service key, so an attacker guessing usernames would be
 *  hammering a step GoTrue never counts. This limiter guards that step.
 *
 *  Per-instance and reset by a cold start, by design — the deploy is
 *  single-node, and a limiter that needed its own table would put a write on
 *  the anonymous path, which is a worse trade. */

export const THROTTLE_WINDOW_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS_PER_IP = 20;
export const MAX_ATTEMPTS_PER_IDENTIFIER = 10;

/** Ceiling on distinct buckets held in memory. An anonymous caller can mint a
 *  new identifier bucket per request, so the map needs a bound; when it is hit
 *  the least-recently-touched buckets go first. Well above the real fleet. */
const MAX_TRACKED_BUCKETS = 5000;

const HITS = new Map<string, number[]>();

export type ThrottleVerdict = { allowed: boolean; retryAfterSeconds: number };

/** Drop timestamps outside the window, in place; return what survived. */
function prune(times: number[], cutoff: number): number[] {
  let write = 0;
  for (let read = 0; read < times.length; read++) {
    const t = times[read]!;
    if (t > cutoff) times[write++] = t;
  }
  times.length = write;
  return times;
}

function evictIfCrowded(): void {
  if (HITS.size <= MAX_TRACKED_BUCKETS) return;
  /* Map iterates in insertion order and every touch re-inserts, so the head is
     the least recently used. */
  const excess = HITS.size - MAX_TRACKED_BUCKETS;
  let dropped = 0;
  for (const key of HITS.keys()) {
    HITS.delete(key);
    if (++dropped >= excess) break;
  }
}

/** Record one attempt against a bucket and say whether it may proceed.
 *  Sliding window: the limit is "N in the last 15 minutes", not "N per clock
 *  quarter-hour", so an attacker can't get 2N by straddling a boundary. */
function consumeBucket(key: string, limit: number, now: number): ThrottleVerdict {
  const cutoff = now - THROTTLE_WINDOW_MS;
  const times = prune(HITS.get(key) ?? [], cutoff);
  HITS.delete(key);

  if (times.length >= limit) {
    HITS.set(key, times);
    const oldest = times[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + THROTTLE_WINDOW_MS - now) / 1000),
    );
    return { allowed: false, retryAfterSeconds };
  }

  times.push(now);
  HITS.set(key, times);
  evictIfCrowded();
  return { allowed: true, retryAfterSeconds: 0 };
}

/** Check (and consume) both buckets for one attempt.
 *
 *  `identifierKey` must be the NORMALIZED identifier so that `Jun`, ` jun ` and
 *  `jun` share one budget — otherwise the limiter is trivially side-stepped by
 *  changing the casing. It is used as a map key only: never logged, never
 *  returned.
 *
 *  Both buckets are always consumed, even when the first already refuses, so
 *  the amount of work an attempt costs doesn't depend on which limit it hit. */
export function consumeLoginAttempt(
  route: string,
  ip: string,
  identifierKey: string,
  now: number = Date.now(),
): ThrottleVerdict {
  const byIp = consumeBucket(`${route}|ip|${ip}`, MAX_ATTEMPTS_PER_IP, now);
  const byIdentifier = consumeBucket(
    `${route}|id|${identifierKey}`,
    MAX_ATTEMPTS_PER_IDENTIFIER,
    now,
  );
  if (byIp.allowed && byIdentifier.allowed) return { allowed: true, retryAfterSeconds: 0 };
  return {
    allowed: false,
    retryAfterSeconds: Math.max(byIp.retryAfterSeconds, byIdentifier.retryAfterSeconds),
  };
}

/** Wipe every bucket. Tests only — there is no runtime caller. */
export function resetLoginThrottle(): void {
  HITS.clear();
}

/** The client's own address, first hop of the proxy chain. Traefik is the only
 *  thing that can reach this app, so the first x-forwarded-for entry is the
 *  real client; "unknown" collapses everything anonymous into one bucket, which
 *  is the safe direction to fail. */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  const first = xff?.split(",")[0]?.trim();
  if (first) return first;
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Every failed sign-in takes at least this long.
 *
 *  This is the anti-enumeration floor, and it is the load-bearing half — the
 *  dummy password check alone is NOT enough, because GoTrue short-circuits on
 *  an unknown email and never pays for the hash, so "no such username" would
 *  answer measurably faster than "wrong password". Padding every failure to a
 *  common floor removes the difference outright: both branches finish when the
 *  floor does.
 *
 *  Overridable (via env, server-side only) so tests don't spend it. */
export function failureFloorMs(): number {
  const raw = Number(process.env.SPRKS_AUTH_FAILURE_FLOOR_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 600;
}

/** Sleep until `startedAt` is `failureFloorMs()` in the past. */
export async function padToFailureFloor(startedAt: number): Promise<void> {
  const remaining = failureFloorMs() - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

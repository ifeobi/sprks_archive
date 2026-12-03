/* AI engine health — the read side of the failure ledger (migration
   20260730170000). One hook, one RPC, so the always-visible crisis bar can
   never be the reason a screen feels slow.

   Why this exists (2026-07-30): SPRKS AI was dead for 21 hours and every meter
   read green. ai_spend_log only records SUCCESSES, so a dead engine wrote
   nothing anywhere and looked exactly like a quiet one. The signal that
   actually distinguishes them is the AGE of the last success — which is why
   `secondsSinceSuccess` is the headline here and everything else is context.

   The worker's canary (ai/deadman.ts) fires a tiny call every 15 min, so on a
   healthy engine this number is never more than ~15 min old even at 3am. That
   is what makes "no success in 40 min" a real alarm rather than a guess about
   whether anyone was working. */

"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "./client";

/* Every wallet SPRKS can actually bill against. A mode missing from here does
   not fail loudly — it reads back as null and the strip says "another wallet",
   which is why `codex` went unnamed for a whole release. Add the mode here the
   same day the billing table learns it. */
const BILLING_MODES = ["api", "subscription", "codex"] as const;
type BillingMode = (typeof BILLING_MODES)[number];
const asBillingMode = (v: string | null | undefined): BillingMode | null =>
  BILLING_MODES.includes(v as BillingMode) ? (v as BillingMode) : null;

export type AiHealthLevel = "live" | "degraded" | "down" | "recovered" | "unknown";

/** Set only while an AUTOMATIC wallet switch is in effect — the worker flipping
 *  itself off a plan that was rejecting. Cleared the moment a person chooses a
 *  wallet by hand, so this never explains someone else's decision. */
export type AiAutoSwitch = {
  at: string;
  from: BillingMode | null;
  reason: string | null;
  detail: string | null;
};

export type AiHealth = {
  level: AiHealthLevel;
  lastSuccessAt: string | null;
  secondsSinceSuccess: number | null;
  lastFailureAt: string | null;
  lastHttpStatus: number | null;
  lastErrorType: string | null;
  lastErrorSource: string | null;
  failures15m: number;
  failures60m: number;
  successes60m: number;
  authFailures60m: number;
  rateFailures60m: number;
  localBlocks60m: number;
  /** Seconds since the newest failure of any kind — null when there has never
   *  been one. THE field that separates "happening now" from "over". */
  secondsSinceFailure: number | null;
  /** Whether failures are still arriving (see ACTIVE_FAILURE_SECONDS). */
  failureActive: boolean;
  /** The wallet the worker last reported running, for the recovery sentence. */
  billingMode: BillingMode | null;
  autoSwitch: AiAutoSwitch | null;
  /** One short line an operator can act on, e.g. "401 authentication_error". */
  summary: string;
};

/** Silence past this = down. Matches the worker deadman's alarm threshold, so
 *  the screen and the phone alert can never disagree about the same moment. */
const DOWN_AFTER_SECONDS = 40 * 60;

/** How recent the newest failure must be for the trouble to count as ONGOING.
 *
 *  This constant is the fix for the 2026-08-03 report: "it switched to the API
 *  key but every other page still says 48 rejections and doesn't self-heal".
 *  The old rule gated on failures_15m (a COUNT) while PRINTING
 *  rate_failures_60m (a different, larger count), so once rejections stopped
 *  the strip kept shouting an hour-sized number for another fifteen minutes
 *  with nothing on screen able to say it was over. A count describes a window;
 *  only recency describes NOW. */
const ACTIVE_FAILURE_SECONDS = 5 * 60;

/** How long after an automatic switch we keep explaining it. Long enough that a
 *  burst SPRKS fixed in thirty seconds is still visible to whoever looks next —
 *  the point of acting automatically is lost if nobody ever learns it happened. */
const RECOVERY_NOTICE_SECONDS = 30 * 60;

type Row = {
  last_success_at: string | null;
  seconds_since_success: number | string | null;
  last_failure_at: string | null;
  last_http_status: number | null;
  last_error_type: string | null;
  last_error_source: string | null;
  failures_15m: number | string;
  failures_60m: number | string;
  successes_60m: number | string;
  auth_failures_60m: number | string;
  rate_failures_60m: number | string;
  local_blocks_60m: number | string;
  /* Added by 20260803120000. Optional so a UI deployed ahead of the migration
     degrades to the old count-only behaviour instead of throwing. */
  last_rate_failure_at?: string | null;
  seconds_since_failure?: number | string | null;
  billing_mode?: string | null;
  auto_switched_at?: string | null;
  auto_switched_from?: string | null;
  auto_switch_reason?: string | null;
  auto_switch_detail?: string | null;
};

function clockAt(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function agoWord(seconds: number): string {
  if (seconds < 90) return "just now";
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

const walletWord = (m: string | null | undefined): string =>
  m === "api"
    ? "pay-per-use"
    : m === "subscription"
      ? "the subscription"
      : m === "codex"
        ? "the Codex subscription"
        : "another wallet";

const n = (v: number | string | null | undefined): number => {
  const x = typeof v === "string" ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : 0;
};

export function deriveHealth(row: Row | null, now: number = Date.now()): AiHealth {
  if (!row) {
    return {
      level: "unknown",
      lastSuccessAt: null, secondsSinceSuccess: null, lastFailureAt: null,
      lastHttpStatus: null, lastErrorType: null, lastErrorSource: null,
      failures15m: 0, failures60m: 0, successes60m: 0,
      authFailures60m: 0, rateFailures60m: 0, localBlocks60m: 0,
      secondsSinceFailure: null, failureActive: false, billingMode: null, autoSwitch: null,
      summary: "No health reading yet",
    };
  }
  const age = row.seconds_since_success === null ? null : n(row.seconds_since_success);
  const auth = n(row.auth_failures_60m);
  const rate = n(row.rate_failures_60m);
  const f15 = n(row.failures_15m);

  /* Failure recency. Prefer the value the RPC computes; fall back to the raw
     timestamp so a UI running ahead of the migration still behaves. With
     neither, treat trouble as ongoing — an unknown age must never silence an
     alarm. */
  const failAge =
    row.seconds_since_failure !== undefined && row.seconds_since_failure !== null
      ? n(row.seconds_since_failure)
      : row.last_failure_at
        ? Math.max(0, Math.round((now - Date.parse(row.last_failure_at)) / 1000))
        : null;
  const failureActive = f15 > 0 && (failAge === null || failAge <= ACTIVE_FAILURE_SECONDS);

  /* Is the ACTIVE trouble specifically a rate limit? `rate_failures_60m > 0` on
     its own does not say so: a 500 arriving now, with an unrelated 429 still
     sitting 50 minutes back in the same hour, would otherwise be announced as
     "Rate limited — N rejections" and hand the whole hour's count to an
     incident that is not a rate limit at all. That is the same
     stale-count-as-live-diagnosis mistake this file exists to fix, so it gets
     the same treatment: date the 429 itself. (Codex gate, 2026-08-03.) */
  const rateAge =
    row.last_rate_failure_at != null
      ? Math.max(0, Math.round((now - Date.parse(row.last_rate_failure_at)) / 1000))
      : null;
  const rateActive =
    rate > 0 && (rateAge === null || !Number.isFinite(rateAge) || rateAge <= ACTIVE_FAILURE_SECONDS);

  const autoAt = row.auto_switched_at ?? null;
  const autoAgeRaw = autoAt ? (now - Date.parse(autoAt)) / 1000 : null;
  const autoAge = autoAgeRaw !== null && Number.isFinite(autoAgeRaw) ? Math.max(0, Math.round(autoAgeRaw)) : null;
  const autoSwitch: AiAutoSwitch | null =
    autoAt && autoAge !== null
      ? {
          at: autoAt,
          from: asBillingMode(row.auto_switched_from),
          reason: row.auto_switch_reason ?? null,
          detail: row.auto_switch_detail ?? null,
        }
      : null;
  const billingMode = asBillingMode(row.billing_mode);
  /* "SPRKS fixed this itself, and here is when." Worth showing for a while after
     the trouble stops — and never once a person has taken the wheel, because
     /api/ai-billing clears auto_switched_at on any manual change. */
  const switchNoticeLive = autoSwitch !== null && autoAge !== null && autoAge <= RECOVERY_NOTICE_SECONDS;
  const switchedLine = autoSwitch
    ? `switched to ${walletWord(billingMode)} automatically at ${clockAt(autoSwitch.at)}`
    : "";

  /* Precedence is deliberate:
     1. a dead credential is never transient — say so even if something else
        still happens to be succeeding (two wallets, one broken),
     2. then silence (the 21-hour failure mode),
     3. then a failure burst that is STILL ARRIVING,
     4. then the fixed-itself receipt,
     5. then live.

     Rule 1 stays UNCONDITIONAL on purpose, and the recency work below does not
     touch it. An earlier pass here tried to clear it once a later success
     appeared — but `last_success_at` is an aggregate across wallets, so a
     working subscription would have silenced a revoked API key. That key is
     exactly what automatic failover reaches for, so it would have gone quiet
     about the credential it depends on, and a 401 that reads as normal is the
     21-hour outage of 2026-07-30 happening again. Over-alarming on credentials
     is the correct bias; the stale-window fix belongs to rate limits, which
     genuinely do stop on their own. */
  let level: AiHealthLevel = "live";
  let summary = "AI live";
  if (auth > 0) {
    level = "down";
    summary = `Credential rejected — ${auth} auth failure${auth === 1 ? "" : "s"} in the last hour`;
  } else if (age === null || age > DOWN_AFTER_SECONDS) {
    level = "down";
    summary = age === null ? "No successful AI call on record" : `No successful AI call in ${Math.round(age / 60)} min`;
  } else if (failureActive) {
    level = "degraded";
    const when = failAge === null ? "" : `, last ${agoWord(failAge)}`;
    const what =
      rateActive
        ? `Rate limited — ${rate} rejection${rate === 1 ? "" : "s"} in the last hour${when}`
        : `${f15} failure${f15 === 1 ? "" : "s"} in the last 15 min${when}`;
    /* Ife, 2026-08-03: when the wallet moved BECAUSE of this, the strip has to
       say so — a rejection count with no mention of the fix reads as "nothing
       is being done about it". */
    summary = switchNoticeLive ? `${what} · ${switchedLine}` : what;
  } else if (switchNoticeLive) {
    /* The trouble stopped AND we know why: SPRKS moved the wallet. Not an
       alarm — a receipt. */
    level = "recovered";
    summary = rate > 0 ? `Rejections stopped — ${switchedLine}` : `Recovered — ${switchedLine}`;
  } else if (age > 60) {
    summary = `AI live · last call ${Math.round(age / 60)} min ago`;
  } else {
    summary = `AI live · last call ${Math.max(0, Math.round(age))}s ago`;
  }

  // Name the actual error when there is one — "down" is not actionable, "401" is.
  if ((level === "down" || level === "degraded") && row.last_http_status !== null) {
    summary += ` · last error ${row.last_http_status}${row.last_error_type ? ` ${row.last_error_type}` : ""}`;
  }

  return {
    level,
    lastSuccessAt: row.last_success_at,
    secondsSinceSuccess: age,
    lastFailureAt: row.last_failure_at,
    lastHttpStatus: row.last_http_status,
    lastErrorType: row.last_error_type,
    lastErrorSource: row.last_error_source,
    failures15m: f15,
    failures60m: n(row.failures_60m),
    successes60m: n(row.successes_60m),
    authFailures60m: auth,
    rateFailures60m: rate,
    localBlocks60m: n(row.local_blocks_60m),
    secondsSinceFailure: failAge,
    failureActive,
    billingMode,
    autoSwitch: switchNoticeLive ? autoSwitch : null,
    summary,
  };
}

/** Healthy cadence. 60s matches the header's other reads; the canary only moves
 *  the number every 15 min, so anything faster is pure noise while all is well. */
const HEALTHY_POLL_MS = 60_000;
/** Unhealthy cadence. While something is wrong, the number people are staring
 *  at is the one that tells them it is OVER — and a full minute of "still
 *  broken" after it is fixed is exactly the complaint this answers (Ife,
 *  2026-08-03: "the other pages still say 48 rejections and don't self-heal"). */
const UNHEALTHY_POLL_MS = 15_000;

/** Poll the health snapshot, faster while unhealthy so recovery lands quickly
 *  and settling back once it does. An explicit pollMs always wins (tests). */
export function useAiHealth(pollMs?: number): { health: AiHealth | null; refresh: () => void } {
  const [health, setHealth] = useState<AiHealth | null>(null);
  const [tick, setTick] = useState(0);

  const level = health?.level;
  const interval =
    pollMs ??
    (level === "degraded" || level === "down" || level === "recovered" ? UNHEALTHY_POLL_MS : HEALTHY_POLL_MS);

  /* The loader lives INSIDE the effect (and refresh just bumps a tick) so no
     setState is reachable synchronously from the effect body — same shape as
     useAiSourceHealth below. */
  useEffect(() => {
    let alive = true;
    /* AN UNREADABLE MONITOR MUST NOT RENDER AS HEALTHY (Codex P2). Every read
       error used to `return`, so the bar kept the last good reading — or showed
       nothing at all on a cold mount — for as long as the ledger was
       unreachable. That is the exact normal-looking outage this feature exists
       to kill. Blip tolerance survives: the FIRST error still keeps the last
       reading; from the second CONSECUTIVE one the bar says it can't read.
       Reuses the existing levels — no new visual states. */
    let consecutiveErrors = 0;
    const load = async () => {
      try {
        const sb = supabase();
        const { data, error } = await sb.rpc("ai_health_snapshot");
        if (!alive) return;
        if (error) {
          const code = (error as { code?: string }).code;
          if (code === "PGRST202" || code === "42883") {
            /* Not deployed yet — a known, permanent state, not an outage. */
            consecutiveErrors = 0;
            setHealth({ ...deriveHealth(null), level: "unknown", summary: "Health ledger not deployed yet" });
            return;
          }
          consecutiveErrors += 1;
          if (consecutiveErrors < 2) return; // one blip keeps the last reading
          setHealth((prev) => ({
            ...(prev ?? deriveHealth(null)),
            level: "degraded",
            summary: `Can't read AI health — ${error.message}`,
          }));
          return;
        }
        consecutiveErrors = 0;
        const row = Array.isArray(data) ? ((data[0] ?? null) as Row | null) : ((data ?? null) as Row | null);
        setHealth(deriveHealth(row));
      } catch (e) {
        if (!alive) return;
        consecutiveErrors += 1;
        if (consecutiveErrors < 2) return;
        const message = e instanceof Error ? e.message : String(e);
        setHealth((prev) => ({
          ...(prev ?? deriveHealth(null)),
          level: "degraded",
          summary: `Can't read AI health — ${message}`,
        }));
      }
    };
    void load();
    const t = setInterval(() => void load(), interval);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [interval, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { health, refresh };
}

/** Per-MODEL rejection counts over a recent window, for the Models view of
 *  "Where it went". The spend ledger only records successes, so a model that
 *  is being refused shows a shrinking bar and nothing else — this is the
 *  missing half, tied to the model that actually got rejected.
 *
 *  Read directly rather than through an RPC: `ai_source_health` groups by
 *  source and there is no model-shaped equivalent, and failures are rare by
 *  design (a row exists only when a call genuinely failed), so an hour of them
 *  is a small read. `available` is false when the ledger could not be read at
 *  all — the cell then renders BLANK rather than a reassuring zero. */
export type AiModelFailures = { counts: Map<string, number>; available: boolean };

export function useAiModelFailures(windowMinutes = 60): AiModelFailures {
  const [state, setState] = useState<AiModelFailures>({ counts: new Map(), available: false });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();
        const { data, error } = await supabase()
          .from("ai_call_failures")
          .select("model")
          .gte("ts", since)
          .limit(2000);
        if (!alive) return;
        if (error || !Array.isArray(data)) return; // keep the last known reading
        const counts = new Map<string, number>();
        for (const r of data as Array<{ model: string | null }>) {
          const m = (r.model ?? "").trim();
          if (!m) continue; // died before a model was chosen — attributable to none
          counts.set(m, (counts.get(m) ?? 0) + 1);
        }
        setState({ counts, available: true });
      } catch {
        /* keep last known */
      }
    };
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [windowMinutes]);

  return state;
}

export type AiSourceHealth = {
  source: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  successes: number;
  failures: number;
  lastHttpStatus: number | null;
};

/** Per-agent health DERIVED from the ledgers — the honest counterpart to
 *  ai_agents.last_status, which is stamped when the job LOOP finishes and
 *  therefore said "ok" right through the outage. */
export function useAiSourceHealth(windowMinutes = 60): Map<string, AiSourceHealth> {
  const [map, setMap] = useState<Map<string, AiSourceHealth>>(new Map());

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const sb = supabase();
        const { data, error } = await sb.rpc("ai_source_health", { p_window_minutes: windowMinutes });
        if (error || !alive || !Array.isArray(data)) return;
        const next = new Map<string, AiSourceHealth>();
        for (const r of data as Array<Record<string, unknown>>) {
          const source = String(r.source ?? "");
          if (!source) continue;
          next.set(source, {
            source,
            lastSuccessAt: (r.last_success_at as string | null) ?? null,
            lastFailureAt: (r.last_failure_at as string | null) ?? null,
            successes: n(r.successes as number | string),
            failures: n(r.failures as number | string),
            lastHttpStatus: (r.last_http_status as number | null) ?? null,
          });
        }
        setMap(next);
      } catch {
        /* keep last known */
      }
    };
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [windowMinutes]);

  return map;
}

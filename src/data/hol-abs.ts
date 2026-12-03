/* ═══ Hol-Abs live absence feed ═══
   Ben keeps a shared iCloud calendar "Hol-Abs" (holidays + absences: sick /
   day off / half day / leaving early). Its published link is set ONCE for the
   whole team in Settings → Working Calendars and stored server-side
   (holAbsRepo → integration_connections). The inbox subscribes via
   /api/hol-abs, which resolves the team link SERVER-SIDE — both to dodge CORS
   and to keep ONE source of truth — maps each event onto an operator by name,
   and feeds the result into the overdue clock so a person's threads freeze
   while they're out, surfacing as "needs cover."

   The link is NO LONGER per-browser: the browser passes no URL at refresh
   time; the server resolves the one stored link. The old per-browser
   localStorage key is retired on load (cleared, never promoted to the team
   row — promoting a stale per-browser link team-wide was racy + risky).

   Full-day absences become extra holiday dates on that person's calendar;
   partial-day ones (half day, leaving early) become precise closed-intervals.
   Refreshes every few minutes — "live enough" for sick-today / leaving-at-3. */

import { useEffect, useRef, useState } from "react";
import type { User } from "@/data/users";
import type { IcsEvent } from "@/data/ics-parse";
import { setHolAbsFeedUrl, subscribeToHolAbsFeed } from "@/lib/supabase/holAbsRepo";
import { HOL_ABS_LEGACY_URL_KEY } from "@/lib/holAbsLink";

export type OperatorAbsence = { dates: string[]; intervals: { start: number; end: number }[] };
export type HolAbsState = "off" | "loading" | "ok" | "error";
export type HolAbsStatus = {
  url: string;
  state: HolAbsState;
  lastSyncedAt: number | null;
  eventCount: number;
  matchedOperators: number;
  error: string | null;
};

const URL_EVENT = "sprks-hol-abs-url-changed";
const DATA_EVENT = "sprks-hol-abs-data-changed";
const REFRESH_MS = 5 * 60 * 1000;

let cache: Record<string, OperatorAbsence> = {};
/* Monotonic refresh token — only the latest in-flight refresh may write the
   shared cache/status, so an older response can't clobber a newer one. */
let refreshGen = 0;
let status: HolAbsStatus = {
  url: "", state: "off", lastSyncedAt: null, eventCount: 0, matchedOperators: 0, error: null,
};

function emit(event: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(event));
}

/** Set (or clear, with "") the TEAM-GLOBAL link. Validates + writes the shared
 *  row (throws on an invalid link or a write failure — the caller surfaces it),
 *  then nudges a refresh. */
export async function setHolAbsUrl(url: string): Promise<void> {
  await setHolAbsFeedUrl(url.trim());
  emit(URL_EVENT);
}

/** The resolver reads this (non-React) to build a person's working calendar. */
export function getOperatorAbsence(userId: string): OperatorAbsence {
  return cache[userId] ?? { dates: [], intervals: [] };
}

export function getHolAbsStatus(): HolAbsStatus {
  return status;
}

function eachDate(startYmd: string, endYmdExclusive: string): string[] {
  const out: string[] = [];
  const d = new Date(`${startYmd}T00:00:00Z`);
  const end = new Date(`${endYmdExclusive}T00:00:00Z`);
  let guard = 0;
  while (d < end && guard++ < 366) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* Match an event title to operators by first name OR full name, on a word
   boundary so "Jun" doesn't swallow "June". People on the calendar who aren't
   SPRKS operators (e.g. atelier-only names) simply never match — ignored. */
function matchersFor(users: User[]) {
  return users.map((u) => {
    const first = (u.name.split(/\s+/)[0] || u.name);
    const re = new RegExp(`\\b(${escapeRe(u.name)}|${escapeRe(first)})\\b`, "i");
    return { id: u.id, re };
  });
}

function mapEvents(events: IcsEvent[], users: User[]): { next: Record<string, OperatorAbsence>; matched: number } {
  const matchers = matchersFor(users);
  const next: Record<string, OperatorAbsence> = {};
  const matchedIds = new Set<string>();
  for (const ev of events) {
    const summary = ev.summary || "";
    if (!summary) continue;
    for (const m of matchers) {
      if (!m.re.test(summary)) continue;
      matchedIds.add(m.id);
      const slot = (next[m.id] ??= { dates: [], intervals: [] });
      if (ev.allDay) {
        for (const d of eachDate(String(ev.start), String(ev.end))) {
          if (!slot.dates.includes(d)) slot.dates.push(d);
        }
      } else if (typeof ev.start === "number" && typeof ev.end === "number" && ev.end > ev.start) {
        slot.intervals.push({ start: ev.start, end: ev.end });
      }
    }
  }
  return { next, matched: matchedIds.size };
}

/* Refresh the absence cache from the TEAM link, resolved server-side. No URL
   is passed from the browser — /api/hol-abs reads the one shared link itself,
   so every operator computes the same absences. A generation token discards a
   stale completion if a newer refresh has started in the meantime. */
export async function refreshHolAbs(users: User[]): Promise<void> {
  const gen = ++refreshGen;
  const prevUrl = status.url;
  status = { ...status, state: "loading" };
  emit(DATA_EVENT);
  try {
    const res = await fetch(`/api/hol-abs`, { cache: "no-store" });
    const body = await res.json();
    if (gen !== refreshGen) return; /* a newer refresh superseded this one */
    if (!res.ok || !body?.ok) throw new Error(body?.error || "The calendar didn't load.");
    if (!body.configured) {
      /* No team link set yet → clean "off", not an error. */
      cache = {};
      status = { url: "", state: "off", lastSyncedAt: null, eventCount: 0, matchedOperators: 0, error: null };
      emit(DATA_EVENT);
      return;
    }
    const events: IcsEvent[] = Array.isArray(body.events) ? body.events : [];
    const { next, matched } = mapEvents(events, users);
    cache = next;
    status = {
      url: typeof body.url === "string" ? body.url : prevUrl,
      state: "ok", lastSyncedAt: Date.now(), eventCount: events.length, matchedOperators: matched, error: null,
    };
  } catch (e) {
    if (gen !== refreshGen) return;
    /* On a transient failure keep the last-known absences (don't clear the
       cache) — better a slightly stale freeze than threads wrongly flipping to
       "overdue" on a network blip. */
    status = {
      url: prevUrl, state: "error",
      lastSyncedAt: status.lastSyncedAt, eventCount: status.eventCount, matchedOperators: status.matchedOperators,
      error: e instanceof Error ? e.message : "The calendar didn't load.",
    };
  }
  emit(DATA_EVENT);
}

/* Drive the live sync: refresh on mount + every few minutes + whenever the
   link changes + whenever another operator changes it (realtime). Returns the
   last-synced timestamp so the inbox can recompute overdue state when absences
   arrive. */
export function useHolAbsSync(users: User[]): number {
  const usersRef = useRef(users);
  usersRef.current = users;
  const [lastSync, setLastSync] = useState<number>(status.lastSyncedAt ?? 0);
  /* Force a re-render on EVERY sync event, not only when the timestamp moves.
     On a transient error refreshHolAbs keeps lastSyncedAt unchanged, so a
     timestamp-only signal lets React bail — leaving the Week-grid "off" bands
     and the freshness/error label stale until some unrelated interaction
     re-renders. The tick guarantees consumers re-read status.state. */
  const [, bump] = useState(0);
  useEffect(() => {
    /* Retire the old per-browser key — cleared, never promoted to the team
       row (a stale local link must not silently become everyone's feed). */
    try { localStorage.removeItem(HOL_ABS_LEGACY_URL_KEY); } catch { /* private mode */ }
    const run = () => { void refreshHolAbs(usersRef.current); };
    run();
    const iv = setInterval(run, REFRESH_MS);
    const onUrl = () => run();
    const onData = () => { setLastSync(status.lastSyncedAt ?? Date.now()); bump((n) => n + 1); };
    window.addEventListener(URL_EVENT, onUrl);
    window.addEventListener(DATA_EVENT, onData);
    const unsub = subscribeToHolAbsFeed(() => run());
    return () => {
      clearInterval(iv);
      window.removeEventListener(URL_EVENT, onUrl);
      window.removeEventListener(DATA_EVENT, onData);
      unsub();
    };
  }, []);
  return lastSync;
}

/* Status for the Settings panel — re-renders on every sync / url change. */
export function useHolAbsStatus(): HolAbsStatus {
  const [, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(DATA_EVENT, on);
    window.addEventListener(URL_EVENT, on);
    return () => {
      window.removeEventListener(DATA_EVENT, on);
      window.removeEventListener(URL_EVENT, on);
    };
  }, []);
  return status;
}

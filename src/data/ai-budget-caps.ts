"use client";

/* AI feature caps — per-feature monthly EUR cap, SERVER-PERSISTED.
 *
 * Why this file exists:
 *   The Wallet & plan surface (AI money home) lets an admin set a monthly
 *   EUR cap per AI feature. These are ALERT/DISPLAY thresholds only — nothing
 *   in the app blocks spending at them (the honest-threshold copy on the card
 *   says so). The value used to live per-BROWSER in localStorage, which gated
 *   nothing and drifted per device; it now persists cross-profile in the
 *   generic app_settings store under the admin-gated `ai.featureCaps` key
 *   (no new table — app_settings is already a k→jsonb store).
 *
 * Shape on the server: app_settings["ai.featureCaps"].value = { caps: { <id>: <eur|null> } }.
 *   - number  = that monthly EUR cap
 *   - null    = "no cap" (unlimited)
 *   - absent  = fall back to the seed default in FEATURES
 * The settings PATCH replaces the WHOLE caps map, so a single-feature edit is a
 * per-feature merge done here: we re-read the CURRENT server map fresh (never the
 * page-load cache), change only the one feature, and write that back. If the
 * fresh read fails we ABORT — we never write a map built from a stale or empty
 * cache, so a transient hiccup can't wipe another admin's overrides, and two
 * admins editing different features don't clobber each other.
 *
 * Reads are open to any signed-in operator; WRITES are admin-gated by the
 * /api/settings PATCH route (the key is `admin: true` in the registry). A
 * non-admin write is refused server-side and surfaced as an error — never a
 * silent local success.
 */

import { useEffect, useState } from "react";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";

const SETTINGS_KEY = "ai.featureCaps";
const EVENT = "sprks-ai-feature-caps-changed";

/** Per-feature cap in EUR. `null` = no cap (unlimited). Absence of a key
 *  means "use the seed default from FEATURES". */
export type AIBudgetCapOverride = number | null;

type CapsMap = Record<string, AIBudgetCapOverride>;
export type CapWriteResult = { ok: boolean; error?: string };

/** null = not loaded yet (so getCapOverride honestly returns undefined and the
 *  UI shows seed defaults until the real map arrives, never a fake override). */
let cache: CapsMap | null = null;
let loadPromise: Promise<CapsMap> | null = null;

function emit() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

function mapWriteError(code: unknown, status: number): string {
  if (code === "admin_required" || status === 403) return "Only an admin can change AI caps.";
  if (code === "settings_store_unconfigured" || status === 503) return "Settings store unavailable on this server — not saved.";
  if (code === "not_signed_in" || status === 401) return "Session expired — sign in again to save.";
  if (typeof code === "string" && code.length > 0 && code.length < 120) return `Not saved: ${code}`;
  return `Not saved (${status}).`;
}

/** Load the server map once (cached). `force` re-reads. Safe to call anywhere;
 *  failures fall back to an empty map (seed defaults apply) rather than throw. */
export async function loadFeatureCaps(force = false): Promise<CapsMap> {
  if (cache && !force) return cache;
  if (loadPromise && !force) return loadPromise;
  loadPromise = (async () => {
    try {
      const res = await fetch(`/api/settings/${SETTINGS_KEY}`, { cache: "no-store" });
      const j = (await res.json()) as { value?: { caps?: CapsMap } };
      cache = { ...(j?.value?.caps ?? {}) };
    } catch {
      cache = {};
    }
    emit();
    return cache;
  })();
  return loadPromise;
}

/** Get the override for one feature. Returns undefined if no override is set
 *  (caller falls back to the seed default), including before the first load. */
export function getCapOverride(featureId: string): AIBudgetCapOverride | undefined {
  if (!cache) return undefined;
  return featureId in cache ? cache[featureId] : undefined;
}

async function writeCaps(next: CapsMap): Promise<CapWriteResult> {
  try {
    const res = await fetch(`/api/settings/${SETTINGS_KEY}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caps: next }),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; value?: { caps?: CapsMap } };
    if (!res.ok || !j?.ok) return { ok: false, error: mapWriteError(j?.error, res.status) };
    cache = { ...(j.value?.caps ?? next) };
    emit();
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error — not saved." };
  }
}

/** Read the current server caps map FRESH (bypassing the cache) so a write can
 *  merge one feature into the authoritative map. Returns null on ANY failure —
 *  callers MUST abort the write rather than merge into a fabricated/empty map,
 *  which would erase every existing override. */
async function fetchServerCaps(): Promise<CapsMap | null> {
  try {
    const res = await fetch(`/api/settings/${SETTINGS_KEY}`, { cache: "no-store" });
    const j = (await res.json().catch(() => null)) as
      | { ok?: boolean; wired?: boolean; value?: { caps?: CapsMap } }
      | null;
    if (!res.ok || !j || j.ok === false || j.wired === false || !j.value) return null;
    return { ...(j.value.caps ?? {}) };
  } catch {
    return null;
  }
}

const READ_BEFORE_WRITE_FAILED =
  "Couldn't read the current caps to save your change safely — not saved. Check your connection and try again.";

/** Set or replace the override. Pass `null` to mean "no cap". Server-gated.
 *  Merges into a FRESH server read (per-feature), never a stale local cache. */
export async function setCapOverride(featureId: string, cap: AIBudgetCapOverride): Promise<CapWriteResult> {
  const base = await fetchServerCaps();
  if (!base) return { ok: false, error: READ_BEFORE_WRITE_FAILED };
  const r = await writeCaps({ ...base, [featureId]: cap });
  if (r.ok) {
    addAuditEntry({
      action: cap === null ? "Set AI feature cap to no-cap" : `Set AI feature cap to €${cap}`,
      target: featureId,
      category: "ai",
      ...getCurrentActorInfo(),
    });
  }
  return r;
}

/** Drop an override — caller will fall back to the seed default. Server-gated.
 *  Merges into a FRESH server read (per-feature), never a stale local cache. */
export async function clearCapOverride(featureId: string): Promise<CapWriteResult> {
  const base = await fetchServerCaps();
  if (!base) return { ok: false, error: READ_BEFORE_WRITE_FAILED };
  if (!(featureId in base)) {
    // Already absent on the server — nothing to write. Sync the cache to truth.
    cache = { ...base };
    emit();
    return { ok: true };
  }
  const { [featureId]: _drop, ...rest } = base;
  void _drop;
  const r = await writeCaps(rest);
  if (r.ok) {
    addAuditEntry({
      action: "Reset AI feature cap to default",
      target: featureId,
      category: "ai",
      ...getCurrentActorInfo(),
    });
  }
  return r;
}

/** Wipe every override (Settings → Data & reset). Server-gated. */
export async function clearAllCapOverrides(): Promise<CapWriteResult> {
  return writeCaps({});
}

/** React hook — ensures the server map is loaded and returns a bumping counter
 *  so consumers re-read on any cap change (mirrors the old localStorage tick). */
export function useCapOverridesTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    void loadFeatureCaps();
    if (typeof window === "undefined") return;
    const sync = () => setTick((n) => n + 1);
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  return tick;
}

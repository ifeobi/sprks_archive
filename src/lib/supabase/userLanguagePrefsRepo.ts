"use client";

/* ═══ user_language_prefs repo — reads client-direct, writes via route ═══

   READS ride the browser client + RLS ("team read": any signed-in
   operator sees every teammate's tiers — People badges + the handoff
   hint need the roster, brief language-tiers-onboarding decision 6).
   Distinct result shapes on purpose: the boot logic must tell apart
   "no row yet" (→ first-run card) from "fetch failed" (→ confirmed
   cache fallback, ask when reachable) — collapsing both into null was
   exactly the dishonesty the brief forbids.

   WRITES go through POST /api/user-languages (service role, self-write
   enforced server-side). No client-direct writes exist — the table has
   no client write policies. */

import { supabase } from "@/lib/supabase/client";
import {
  sanitizeUserLanguagesV2,
  type UserLanguagesV2,
} from "@/lib/lang/userLanguages";

type PrefsRow = {
  user_id: string;
  mothers: unknown;
  fluent: unknown;
  getting_by: unknown;
  arrival: unknown;
};

function rowToPrefs(row: PrefsRow): UserLanguagesV2 | null {
  return sanitizeUserLanguagesV2({
    mothers: row.mothers,
    fluent: row.fluent,
    gettingBy: row.getting_by,
    arrival: row.arrival,
  });
}

export type PrefsFetch =
  | { ok: true; prefs: UserLanguagesV2 | null }
  | { ok: false };

/** One operator's row. ok+null = genuinely no row (first-run). */
export async function fetchLanguagePrefs(userId: string): Promise<PrefsFetch> {
  try {
    const { data, error } = await supabase()
      .from("user_language_prefs")
      .select("user_id, mothers, fluent, getting_by, arrival")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { ok: false };
    return { ok: true, prefs: data ? rowToPrefs(data as PrefsRow) : null };
  } catch {
    return { ok: false };
  }
}

export type TeamPrefsFetch =
  | { ok: true; byUserId: Map<string, UserLanguagesV2> }
  | { ok: false };

/** Every operator's row — badges + handoff hint. Corrupt rows are
    skipped (badges show "not set" rather than garbage). */
export async function fetchAllLanguagePrefs(): Promise<TeamPrefsFetch> {
  try {
    const { data, error } = await supabase()
      .from("user_language_prefs")
      .select("user_id, mothers, fluent, getting_by, arrival");
    if (error) return { ok: false };
    const byUserId = new Map<string, UserLanguagesV2>();
    for (const row of (data ?? []) as PrefsRow[]) {
      const prefs = rowToPrefs(row);
      if (prefs && typeof row.user_id === "string") {
        byUserId.set(row.user_id, prefs);
      }
    }
    return { ok: true, byUserId };
  } catch {
    return { ok: false };
  }
}

export type PrefsSave =
  | { ok: true; languages: UserLanguagesV2 }
  | { ok: false };

/** Save MY prefs (the session decides whose row — never pass an id).
    `ifAbsent` = boot-time adopt of a local blob: create only if no row exists,
    never overwrite a durable row; the returned languages are the row that WON
    (server truth), which may differ from `next`. */
export async function saveLanguagePrefs(
  next: UserLanguagesV2,
  opts?: { ifAbsent?: boolean },
): Promise<PrefsSave> {
  try {
    const res = await fetch("/api/user-languages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts?.ifAbsent ? { ...next, ifAbsent: true } : next),
    });
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as { languages?: unknown };
    const confirmed = sanitizeUserLanguagesV2(json.languages);
    return confirmed ? { ok: true, languages: confirmed } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Realtime: any row change (a teammate picked / edited languages, or my
    own second device saved). Unique channel name per subscriber — reusing
    a name errors after the first subscribe (inboxRepo gotcha). */
export function subscribeToLanguagePrefs(onChange: () => void): () => void {
  const ch = supabase()
    .channel(`user-language-prefs-${Math.random().toString(36).slice(2)}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "user_language_prefs" },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase().removeChannel(ch);
  };
}

/** Realtime for MY OWN row only — a second device / tab saving a new choice
    pushes here live so the viewer's tiers update without a reload. Filtered to
    this operator's row (the team-wide feed above is for badges, not my store). */
export function subscribeToMyLanguagePrefs(
  userId: string,
  onChange: () => void,
): () => void {
  const ch = supabase()
    .channel(`my-language-prefs-${Math.random().toString(36).slice(2)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "user_language_prefs",
        filter: `user_id=eq.${userId}`,
      },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase().removeChannel(ch);
  };
}

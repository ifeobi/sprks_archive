"use client";

/* ═══ prefsStore — the ONE client authority for MY language preference ═══

   Module-level store (useSyncExternalStore-shaped) so hundreds of
   message bubbles can read the viewer's tiers for free: the async work
   (identity → server row → cache/pending/legacy reconciliation) runs
   ONCE, driven by the boot component in WelcomeLanguages.tsx feeding
   auth changes in via setPrefsIdentity().

   The invariants this store carries (brief language-tiers-onboarding +
   two Codex spar folds):

   - IDENTITY-RESOLVED GATING: status stays "resolving" until the
     signed-in identity AND the server row have settled. While
     resolving, consumers render ORIGINALS with zero translation calls
     and the first-run card stays hidden. Nothing is ever keyed by the
     static seed id while a real session exists.
   - GENERATION GUARD (spar 2, volley-1 fold): every async result is
     applied only if the identity generation it started under is still
     current — a fetch/save for operator A that lands after B signed in
     on this machine is discarded, and sign-out resets state instantly.
   - CONFIRMED-ONLY CACHE: localStorage holds ONLY server-confirmed
     values. A failed save is held session-only under an identity-keyed
     PENDING marker — retried on next launch / reconnect, re-asked if
     the session marker is gone. Never a silent local "saved".
   - SERVER ROW WINS over a stale pending marker: if a row appears
     (saved from another device) while a pending retry is queued here,
     the row is adopted and the pending dropped — the durable write is
     the newer truth.
   - LEGACY ADOPT: the shipped v1 blob {primary, also} adopts silently
     to the server when ITS key identity === the resolved identity and
     the server row is empty (Ben's de+en from 2026-07-15 rides this).
   - OFFLINE: fetch-fail falls back to the confirmed cache; with no
     cache the app runs on defaults WITHOUT the card ("ask when
     reachable") and refetches on reconnect/focus. Entry is never
     blocked. */

import {
  DEFAULT_USER_LANGUAGES_V2,
  clearLegacyLanguages,
  clearPendingLanguages,
  readConfirmedLanguages,
  readLegacyLanguages,
  readPendingLanguages,
  sameUserLanguagesV2,
  sanitizeUserLanguagesV2,
  subscribeUserLanguages,
  writeConfirmedLanguages,
  writePendingLanguages,
  type UserLanguagesV2,
} from "./userLanguages";
import {
  fetchLanguagePrefs,
  saveLanguagePrefs,
  subscribeToMyLanguagePrefs,
} from "@/lib/supabase/userLanguagePrefsRepo";

export type PrefsIdentityMode =
  /** Auth still loading — nothing may render preference-dependently. */
  | "resolving"
  /** Real session, resolved operator — server row is the truth. */
  | "server"
  /** Real session, account maps to NO operator — defaults + card; saves
      fail honestly into the session-only pending path. */
  | "unlinked"
  /** Supabase not configured (local prototype) — localStorage is truth,
      keyed by the seed id exactly as before this rev. */
  | "local";

export interface PrefsIdentity {
  mode: PrefsIdentityMode;
  /** Storage/row key: operator id (server/local), an auth-scoped
      sentinel (unlinked), or null while resolving. */
  key: string | null;
}

export interface PrefsSnapshot {
  /** "ready" = identity + server row settled; card + tier-dependent
      rendering may evaluate. */
  status: "resolving" | "ready";
  identity: PrefsIdentity;
  /** The tiers in effect (DEFAULT until a real choice exists). */
  languages: UserLanguagesV2;
  /** A real choice is in effect (server row / pending / local blob). */
  chosen: boolean;
  /** Show the first-run card (ready + no choice + server reachable). */
  needsFirstRun: boolean;
  saveState: "idle" | "saving" | "failed";
  /** The choice a failed PANEL edit wants retried (Retry button). */
  failedSave: UserLanguagesV2 | null;
  /** Last row fetch failed — running on cache/defaults until reconnect. */
  unreachable: boolean;
}

const RESOLVING: PrefsSnapshot = {
  status: "resolving",
  identity: { mode: "resolving", key: null },
  languages: DEFAULT_USER_LANGUAGES_V2,
  chosen: false,
  needsFirstRun: false,
  saveState: "idle",
  failedSave: null,
  unreachable: false,
};

let snap: PrefsSnapshot = RESOLVING;
let generation = 0;
/* Sequences every server read (initial boot, focus/reconnect refresh, own-row
   realtime). Reads can resolve out of order — a slow older fetch must never
   overwrite a newer one — so only the latest bootServer run may apply. */
let bootSeq = 0;

/* Live subscription to MY server row (server mode only) — a save on another
   device pushes the new tiers here without a reload. Torn down + re-established
   whenever identity changes so it never outlives the operator it was opened for. */
let myRowCleanup: (() => void) | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function emit(next: Partial<PrefsSnapshot>): void {
  snap = { ...snap, ...next };
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* one bad listener doesn't break the rest */
    }
  });
}

export function subscribePrefs(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getPrefsSnapshot(): PrefsSnapshot {
  return snap;
}

export function getPrefsServerSnapshot(): PrefsSnapshot {
  return RESOLVING;
}

/* ─── Identity feed (called by the boot component on auth changes) ─── */

export function setPrefsIdentity(identity: PrefsIdentity): void {
  if (snap.identity.mode === identity.mode && snap.identity.key === identity.key) {
    return; /* no change — don't re-boot on unrelated auth renders */
  }
  generation += 1;
  /* Drop the previous operator's live row subscription before anything else —
     it must never deliver B's row into A's (or a signed-out) store. */
  myRowCleanup?.();
  myRowCleanup = null;
  snap = { ...RESOLVING, identity };
  listeners.forEach((l) => l());

  if (identity.mode === "resolving") return;

  if (identity.mode === "local") {
    bootLocal(identity.key ?? "");
    return;
  }
  if (identity.mode === "unlinked") {
    bootUnlinked(identity.key ?? "");
    return;
  }
  const key = identity.key ?? "";
  void bootServer(generation, key);
  /* Own-row realtime: a cross-device save re-boots the store live. bootServer
     re-emits the fetched row unconditionally, so an already-chosen tab still
     adopts the newer choice. */
  if (typeof window !== "undefined" && key) {
    myRowCleanup = subscribeToMyLanguagePrefs(key, () => {
      const cur = snap.identity;
      if (cur.mode === "server" && cur.key === key) void bootServer(generation, key);
    });
  }
}

/* ─── Boot paths ──────────────────────────────────────────────────── */

/** Local prototype (no Supabase): localStorage IS the truth — the
    confirmed key, adopting the legacy v1 blob in place. */
function bootLocal(key: string): void {
  const confirmed = readConfirmedLanguages(key);
  if (confirmed) {
    emit({ status: "ready", languages: confirmed, chosen: true });
    return;
  }
  const legacy = readLegacyLanguages(key);
  if (legacy) {
    writeConfirmedLanguages(key, legacy);
    clearLegacyLanguages(key);
    emit({ status: "ready", languages: legacy, chosen: true });
    return;
  }
  emit({ status: "ready", needsFirstRun: true });
}

/** Signed in but mapped to no operator: defaults + card; a pending
    choice from this session renders (saves can't reach a server row). */
function bootUnlinked(key: string): void {
  const pending = key ? readPendingLanguages(key) : null;
  if (pending) {
    emit({ status: "ready", languages: pending, chosen: true, saveState: "failed" });
    return;
  }
  emit({ status: "ready", needsFirstRun: true });
}

async function bootServer(gen: number, key: string): Promise<void> {
  const my = ++bootSeq;
  /* discard a read once identity moved on OR a newer read started (out-of-order
     responses must never let a slow older fetch overwrite a newer one). */
  const stale = () => gen !== generation || my !== bootSeq;
  const res = await fetchLanguagePrefs(key);
  if (stale()) return;

  if (res.ok && res.prefs) {
    /* Server row exists — the durable truth. Supersedes any pending marker
       (a newer device-write wins over an old failed one) AND any lingering
       failed-save state here: the durable choice means there's nothing to retry. */
    writeConfirmedLanguages(key, res.prefs);
    clearPendingLanguages(key);
    clearLegacyLanguages(key);
    emit({
      status: "ready",
      languages: res.prefs,
      chosen: true,
      unreachable: false,
      saveState: "idle",
      failedSave: null,
    });
    return;
  }

  if (res.ok) {
    /* Reachable, genuinely no row. Retry a pending choice first, then
       adopt the legacy blob, else ask. */
    const pending = readPendingLanguages(key);
    if (pending) {
      /* Adopt-if-absent: a durable row committed by another device in the
         fetch→save window must win — never clobbered by this stale retry. */
      const saved = await saveLanguagePrefs(pending, { ifAbsent: true });
      if (stale()) return;
      if (saved.ok) {
        writeConfirmedLanguages(key, saved.languages);
        clearPendingLanguages(key);
        clearLegacyLanguages(key);
        emit({
          status: "ready",
          languages: saved.languages,
          chosen: true,
          unreachable: false,
          saveState: "idle",
          failedSave: null,
        });
      } else {
        emit({ status: "ready", languages: pending, chosen: true, saveState: "failed", unreachable: false });
      }
      return;
    }

    const legacy = readLegacyLanguages(key);
    if (legacy) {
      /* Adopt-if-absent (same reason as pending above): the legacy blob only
         seeds the row when none exists; a durable row always wins. */
      const saved = await saveLanguagePrefs(legacy, { ifAbsent: true });
      if (stale()) return;
      if (saved.ok) {
        writeConfirmedLanguages(key, saved.languages);
        clearLegacyLanguages(key);
        emit({
          status: "ready",
          languages: saved.languages,
          chosen: true,
          unreachable: false,
          saveState: "idle",
          failedSave: null,
        });
      } else {
        /* Choice known — use it for the session, retry marker queued.
           No card: asking again for a choice we HAVE is worse. */
        writePendingLanguages(key, legacy);
        emit({ status: "ready", languages: legacy, chosen: true, saveState: "failed", unreachable: false });
      }
      return;
    }

    emit({ status: "ready", needsFirstRun: true, unreachable: false });
    return;
  }

  /* Fetch failed (offline / server down): confirmed cache, else pending,
     else defaults WITHOUT the card — ask when reachable. */
  const cached = readConfirmedLanguages(key);
  if (cached) {
    emit({ status: "ready", languages: cached, chosen: true, unreachable: true });
    return;
  }
  const pending = readPendingLanguages(key);
  if (pending) {
    emit({ status: "ready", languages: pending, chosen: true, saveState: "failed", unreachable: true });
    return;
  }
  emit({ status: "ready", unreachable: true });
}

/* ─── Saving ──────────────────────────────────────────────────────── */

export type SaveContext = "first-run" | "panel";

/* Rapid panel taps overlap — only the LATEST save may write state, so an
   older response finishing late can't roll a newer pick back. */
let saveSeq = 0;

/* …and only ONE server write runs at a time, in call order. The saveSeq guard
   above keeps CLIENT state on the latest tap, but two concurrent POSTs still
   race at the server: an OLDER request could COMMIT after a newer one, leaving
   the durable row on the stale pick (silently rolled back on next reload). This
   chain serialises the writes so the row's final value is the last tap, not
   whichever POST happens to land last. */
let writeChain: Promise<unknown> = Promise.resolve();
function serializedSave(
  clean: UserLanguagesV2,
  gen: number,
): ReturnType<typeof saveLanguagePrefs> {
  /* CRITICAL: only write if the SAME operator is still signed in when this
     queued write finally runs. saveLanguagePrefs resolves the operator from the
     live session cookie, so a write deferred behind an earlier one would land on
     whoever signed in meanwhile — persisting operator A's tiers onto operator B.
     Skip (never write) once identity has moved on. */
  const write = () =>
    gen === generation ? saveLanguagePrefs(clean) : Promise.resolve({ ok: false as const });
  const run = writeChain.then(write, write);
  /* keep the chain alive regardless of this write's outcome */
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Save a choice. Returns whether the server (or local truth) confirmed.
    first-run context: failure PROCEEDS (pending marker + session-only
    values — never trap entry behind a network error).
    panel context: failure REVERTS to the previous confirmed values and
    arms the Retry affordance. */
export async function savePrefs(
  next: UserLanguagesV2,
  context: SaveContext,
): Promise<boolean> {
  const clean = sanitizeUserLanguagesV2(next);
  const { mode, key } = snap.identity;
  if (!clean || !key || mode === "resolving") return false;

  if (mode === "local") {
    writeConfirmedLanguages(key, clean);
    clearLegacyLanguages(key);
    emit({ status: "ready", languages: clean, chosen: true, needsFirstRun: false, saveState: "idle", failedSave: null });
    return true;
  }

  const gen = generation;
  const seq = ++saveSeq;
  const prev = snap;
  /* Optimistic apply — the panel tap shows immediately; reverted on fail. */
  emit({ languages: clean, chosen: true, needsFirstRun: false, saveState: "saving" });

  const saved = mode === "server" ? await serializedSave(clean, gen) : { ok: false as const };
  if (gen !== generation) return false; /* identity changed — result void */
  if (seq !== saveSeq) return saved.ok; /* a newer tap owns the state now */

  if (saved.ok) {
    writeConfirmedLanguages(key, saved.languages);
    clearPendingLanguages(key);
    clearLegacyLanguages(key);
    emit({ languages: saved.languages, chosen: true, needsFirstRun: false, saveState: "idle", failedSave: null, unreachable: false });
    return true;
  }

  if (context === "first-run") {
    /* Proceed into the app with the choice, honestly unsaved. */
    writePendingLanguages(key, clean);
    emit({ languages: clean, chosen: true, needsFirstRun: false, saveState: "failed", failedSave: null });
    return false;
  }

  /* Panel: revert visually, arm Retry with what they wanted. */
  emit({
    languages: prev.languages,
    chosen: prev.chosen,
    needsFirstRun: prev.needsFirstRun,
    saveState: "failed",
    failedSave: clean,
  });
  return false;
}

/* ─── Reconnect / cross-tab reconciliation ────────────────────────── */

/** Re-run the server boot (reconnect, tab focus, storage event from a
    sibling tab that just confirmed a save). Cheap + idempotent. */
export function refreshPrefs(): void {
  const { mode, key } = snap.identity;
  if (mode === "server" && key && snap.status === "ready") {
    void bootServer(generation, key);
  }
  if (mode === "local" && key && snap.status === "ready" && !snap.chosen) {
    bootLocal(key);
  }
}

if (typeof window !== "undefined") {
  /* Reconnect / focus → re-read the server row (server-authoritative). Fires
     even when reachable + already chosen, so a chosen tab reconciles a
     sibling/other-device edit if realtime is disconnected. Cheap (one indexed
     row) and bootSeq-guarded; refreshPrefs no-ops outside server/local-ready. */
  window.addEventListener("online", () => refreshPrefs());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshPrefs();
  });
  /* Another tab wrote a language key (confirmed a save / adopted the legacy
     blob) → reconcile. Adopt the sibling's confirmed choice even when THIS tab
     already has one: a newer edit next door must not leave us on stale tiers.
     Skip only when it's the exact choice we already show (no needless re-emit). */
  subscribeUserLanguages(() => {
    const { mode, key } = snap.identity;
    if (!key || snap.status !== "ready") return;
    /* SERVER mode: the server row is the truth and the own-row realtime
       subscription (setPrefsIdentity) + the focus/reconnect refresh below both
       re-read it — this tab's writes AND another device's — so a chosen tab
       reconciles there, always server-authoritative. We deliberately do NOT
       adopt a sibling tab's localStorage here: it can be mid-race between two
       concurrent saves (stale), and re-reading the server from this same-channel
       callback would loop against bootServer's own confirmed-cache write. */
    if (mode !== "local") return;
    /* LOCAL mode (no server): localStorage IS the truth. Adopt a sibling tab's
       confirmed choice even when already chosen — a newer edit next door must
       not leave stale tiers here. */
    const confirmed = readConfirmedLanguages(key);
    if (!confirmed) return;
    if (
      !snap.chosen ||
      snap.needsFirstRun ||
      !sameUserLanguagesV2(confirmed, snap.languages)
    ) {
      emit({ languages: confirmed, chosen: true, needsFirstRun: false });
    }
  });
}

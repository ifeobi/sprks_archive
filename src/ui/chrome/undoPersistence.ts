"use client";

/* ═══ Cross-reload persistence for the Undo journal ═══
   The in-memory journal (UndoStore) holds live `undo()` closures — they vanish
   on a full page reload. To let Undo survive a refresh, an entry may ALSO carry
   a SERIALISABLE `command` { kind, payload, at }. We persist those commands to
   localStorage; on the next mount the provider rehydrates them into entries
   whose `undo()` looks up a registered applier by `kind` and runs it against the
   CURRENT stores with `payload`. Closure-only entries (no command) are never
   persisted — they can't be, and that's fine (same-session only).

   ── Data safety (the real risk) ──
   Replaying an inverse after a reload, against data that has since changed, is
   how a naive "persist undo" corrupts records. Two hard guards live here:
   1. A TTL — a command older than PERSIST_TTL_MS is dropped at load and never
      replayed. A refresh you undo minutes later is fine; a day later is not.
   2. Appliers MUST be written defensively (restore only if still absent; remove
      only if still present). The registry can't enforce that, so the standard
      (UNDO_STANDARD.md) requires every applier to be idempotent-safe. */

export type UndoCommand = {
  /** Registered applier key — e.g. "restore-entity". */
  kind: string;
  /** Everything the applier needs to reverse the action, JSON-serialisable. */
  payload: unknown;
  /** When the action happened (ms). Drives the staleness guard. */
  at: number;
};

/** A journal entry as persisted to disk — the serialisable slice only. */
export type PersistedUndoEntry = {
  id: string;
  label: string;
  command: UndoCommand;
  suppressToast?: boolean;
};

/* ── Applier registry ──────────────────────────────────────────────────────
   Modules register at import time: registerUndoApplier("restore-entity", …).
   The applier reverses the action using ONLY the serialisable payload + the
   store's own (module-level) API — never a captured closure. */
const APPLIERS: Record<string, (payload: unknown) => void> = {};

export function registerUndoApplier(
  kind: string,
  apply: (payload: unknown) => void,
): void {
  APPLIERS[kind] = apply;
}

export function hasUndoApplier(kind: string): boolean {
  return Object.prototype.hasOwnProperty.call(APPLIERS, kind);
}

/** Run a rehydrated command. Returns false if no applier is registered for its
    kind (e.g. the code that owned it was removed) — the caller then reports an
    honest "couldn't undo" instead of a silent success. Throwing is the caller's
    to catch. */
export function applyUndoCommand(cmd: UndoCommand): boolean {
  const fn = APPLIERS[cmd.kind];
  if (!fn) return false;
  fn(cmd.payload);
  return true;
}

/* ── Disk format ───────────────────────────────────────────────────────────
   Versioned key so a shape change can't feed a stale format to a new applier
   set — bump the suffix and old journals are simply ignored. */
const STORAGE_KEY = "sprks.undo.journal.v1";

/** A command older than this is never replayed after a reload. 15 minutes: long
    enough for "oops, refresh, undo", short enough that a next-day ⌘Z can't
    resurrect a deleted record onto changed data. */
export const PERSIST_TTL_MS = 15 * 60_000;

/** Read + prune the persisted journal. Drops malformed rows and anything past
    the TTL, so callers only ever see replayable commands. SSR-safe. */
export function loadPersistedJournal(now: number = Date.now()): PersistedUndoEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is PersistedUndoEntry =>
        !!e &&
        typeof e.id === "string" &&
        typeof e.label === "string" &&
        !!e.command &&
        typeof e.command.kind === "string" &&
        typeof e.command.at === "number" &&
        now - e.command.at <= PERSIST_TTL_MS,
    );
  } catch {
    return [];
  }
}

/** Overwrite the persisted journal with the current command-bearing entries.
    Called on every push/undo/clear so disk mirrors memory. SSR-safe; swallows
    quota / private-mode failures (persistence is best-effort, never blocking). */
export function savePersistedJournal(entries: PersistedUndoEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* quota exceeded / private mode — undo just won't survive reload this time */
  }
}

/** Drop the whole persisted journal (sign-out / explicit clear). */
export function clearPersistedJournal(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

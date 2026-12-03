"use client";

/* ═══ Undo journal — the "Undo" half of the Back & Undo design ═══
   (Option 4: Back lives far-LEFT and only navigates; Undo lives in the
   RIGHT action cluster and only reverts DATA. Hard separation — Back never
   mutates, Undo never navigates. Brief: src/docs/briefs/back-undo-global.md)

   This is the central action journal the brief calls for. Today mutations
   happen directly inside the various stores (DeskStore, ordersStore, …) and
   nothing records "what just changed." A reversible action pushes an entry
   here whose `undo()` closure puts the data back; the amber top-bar Undo
   button pops the top entry and runs it. Multi-level: press again → the next
   entry.

   Tiers (see brief):
   - GREEN  — instant, multi-level: stage moves, status/priority, assign,
              field edits, archive. These call pushUndo().
   - AMBER  — outbound sends/holds: a short "undo-send" window (handled at
              the send site, NOT here).
   - RED    — accounting posts, Rapnet/DMDX, cert fetch: NEVER a silent undo;
              they use an explicit reverse flow and must NOT call pushUndo().

   v1 scope: in-memory, per-tab, per-user (resets on full reload — acceptable
   for a first cut; brief lists "persist a few minutes" as a later refinement).
   The mechanism + the highest-traffic GREEN action (kanban stage move) ship
   first; more GREEN actions register the same way. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  type UndoCommand,
  loadPersistedJournal,
  savePersistedJournal,
  clearPersistedJournal,
  applyUndoCommand,
  hasUndoApplier,
} from "./undoPersistence";

/* Register EVERY undo applier at app boot. Appliers register as a module-load
   side effect (registerUndoApplier at the bottom of each module). UndoProvider is
   always mounted (Chrome), so importing the applier modules here guarantees a
   persisted undo can replay after a reload NO MATTER which screen you land on.
   Without this, "restore-entity" only registered when a Settings/Carats screen
   was imported — so deleting an entity, reloading onto the Inbox, and pressing
   Undo silently did nothing. Side-effect imports (no bindings) are never
   tree-shaken. Add every future applier module to this list. */
import "@/data/entity-config"; // registers "restore-entity"
import "@/data/fraud-rules"; // registers "restore-fraud-rule"

/** One reversible action on the journal. */
export type UndoEntry = {
  /** Stable id for the entry (used to de-dupe rapid double-pushes). */
  id: string;
  /** Human label shown in the Undo tooltip + the toast, e.g.
      "move to Won" → the button reads "Undo: move to Won". Keep it a short
      verb phrase, no trailing punctuation. */
  label: string;
  /** Puts the data back. MUST be idempotent-safe to call once. May be an async
      closure when the reverse is a server write — its promise is fire-and-forget
      (the closure owns its own toasts). Throwing is caught, not a crash. */
  undo: () => void;
  /** When true, the generic "Undone: <label>" toast is suppressed — the undo
      closure reports its OWN outcome. Use when the reverse can fail server-side
      (e.g. a permission-gated delete) and must be reported honestly rather than a
      blanket success the operator would trust while nothing was reversed. */
  suppressToast?: boolean;
  /** Optional serialisable inverse — when present this entry SURVIVES a page
      reload: the command persists to localStorage and, after a refresh, its
      registered applier (keyed by `kind`) replays the reverse. Closure-only
      entries (no command) remain same-session. See undoPersistence.ts. */
  command?: UndoCommand;
};

type UndoContextValue = {
  /** Push a reversible action onto the journal (GREEN tier only). */
  pushUndo: (entry: UndoEntry) => void;
  /** Pop + run the most recent action's `undo()`. Returns the entry that was
      undone (the caller reads `.label` for the toast and `.suppressToast` to know
      whether the entry reports its own outcome), or null if the journal was empty. */
  undoLast: () => UndoEntry | null;
  /** Whether there's anything to undo (drives the button's enabled state). */
  canUndo: boolean;
  /** Label of the action that the next Undo press will reverse, or null. */
  nextLabel: string | null;
  /** Drop the whole journal (e.g. on sign-out). */
  clearUndo: () => void;
};

const UndoContext = createContext<UndoContextValue>({
  pushUndo: () => {},
  undoLast: () => null,
  canUndo: false,
  nextLabel: null,
  clearUndo: () => {},
});

/* Effectively unlimited for a human session — you can step back through
   hundreds of actions, not just the old 25. Kept bounded (not truly infinite)
   so a runaway loop or an automation can't grow the journal without limit and
   leak memory; 500 is far past anything an operator reaches by hand. The real
   remaining limit is a full page reload, which still empties the journal (v1:
   in-memory) — persisting across reload is a separate, deliberate redesign,
   NOT a bigger number here (the entries are live closures, not serialisable). */
const MAX_ENTRIES = 500;

export function UndoProvider({ children }: { children: ReactNode }) {
  /* The journal lives in a ref (so closures always see the latest) mirrored
     into state (so the button re-renders enabled/disabled + tooltip). */
  const stackRef = useRef<UndoEntry[]>([]);
  const [, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  /* Mirror the command-bearing slice of the journal to disk so Undo survives a
     full page reload. Closure-only entries can't be serialised and are skipped
     (they stay same-session). Best-effort — never throws into a mutation. */
  const persist = useCallback(() => {
    savePersistedJournal(
      stackRef.current
        .filter((e) => e.command)
        .map((e) => ({
          id: e.id,
          label: e.label,
          command: e.command as UndoCommand,
          suppressToast: e.suppressToast,
        })),
    );
  }, []);

  /* On mount, rehydrate commands persisted by a PREVIOUS page load — each becomes
     an entry whose undo() replays the reverse through its applier. Staleness (TTL)
     and malformed-row pruning happen inside loadPersistedJournal. */
  useEffect(() => {
    const persisted = loadPersistedJournal();
    if (persisted.length === 0) return;
    const rehydrated: UndoEntry[] = persisted
      /* Only rehydrate a command we can actually replay. Appliers register at app
         boot (imported above), so a missing applier means the command's owning
         feature is gone (an old build persisted a kind since removed). Offering a
         dead "Undo" that no-ops — and worse, flashes a green "Undone" though
         nothing was restored — is the dishonesty we refuse; skip it instead. */
      .filter((p) => hasUndoApplier(p.command.kind))
      .map((p) => ({
        id: p.id,
        label: p.label,
        suppressToast: p.suppressToast,
        command: p.command,
        undo: () => {
          void applyUndoCommand(p.command);
        },
      }));
    if (rehydrated.length === 0) return;
    stackRef.current = [...rehydrated, ...stackRef.current];
    bump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pushUndo = useCallback(
    (entry: UndoEntry) => {
      const stack = stackRef.current;
      /* Guard against a re-render pushing the same action twice. */
      if (stack.length > 0 && stack[stack.length - 1].id === entry.id) return;
      stack.push(entry);
      if (stack.length > MAX_ENTRIES) stack.splice(0, stack.length - MAX_ENTRIES);
      bump();
      persist();
    },
    [bump, persist],
  );

  const undoLast = useCallback((): UndoEntry | null => {
    const stack = stackRef.current;
    const entry = stack.pop();
    bump();
    persist();
    if (!entry) return null;
    try {
      /* undo() may be async (a server reverse). A suppressToast entry owns all
         its user feedback (success AND failure); fire-and-forget is fine here —
         its own toasts report the real outcome. */
      void entry.undo();
    } catch {
      /* A failed inverse shouldn't crash the app; the caller's toast still
         fires with the label so the user knows it was attempted. */
    }
    return entry;
  }, [bump, persist]);

  const clearUndo = useCallback(() => {
    stackRef.current = [];
    bump();
    clearPersistedJournal();
  }, [bump]);

  const stack = stackRef.current;
  const value: UndoContextValue = {
    pushUndo,
    undoLast,
    canUndo: stack.length > 0,
    nextLabel: stack.length > 0 ? stack[stack.length - 1].label : null,
    clearUndo,
  };

  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}

/** Access the undo journal from any component inside <Chrome/>. Safe to call
    anywhere — outside the provider it's a no-op. */
export function useUndo(): UndoContextValue {
  return useContext(UndoContext);
}

/* ── The canonical "create → undo = delete" entry ──────────────────────────
   Every inquiry-creation entry point pushes THIS entry instead of hand-rolling
   its own (the copies had already drifted: one forgot to un-retire the AI
   approve card, another left the opened inquiry's materialised copy behind).
   Two guarantees the standard (src/docs/UNDO_STANDARD.md) demands:
   - `deleteNow` is the site's FULL cascade — everything the create seeded,
     in every store, same as the operator's explicit delete;
   - a freshness window: the inverse of "create" is a silent full delete, so a
     stale entry (⌘Z pressed long after, reaching back past real work) must not
     wipe an inquiry that has since accumulated tickets/edits. Past the window
     the closure declines and points at the explicit, confirmed delete. */
export const STALE_CREATE_UNDO_MS = 10 * 60_000;

export function createInquiryUndoEntry(opts: {
  /** The created record's id (also keys the journal entry for de-dupe). */
  createdId: string;
  /** The site's full cascade delete — must reverse everything the create made. */
  deleteNow: () => void;
  /** Shown INSTEAD of deleting when the entry is older than the window. */
  onStale: (message: string) => void;
  /** Shown when the delete actually ran — the entry owns its own feedback
      (suppressToast), so the stale path can never ride under a generic
      "Undone" success. With the journal holding hundreds of entries, a
      stale create is REACHABLE, not rare. */
  onUndone: (message: string) => void;
}): UndoEntry {
  const pushedAt = Date.now();
  return {
    id: `create:${opts.createdId}`,
    label: `create ${opts.createdId}`,
    /* Owns success AND stale feedback — the caller's blanket toast would
       claim "Undone" even when the freshness guard declined. */
    suppressToast: true,
    undo: () => {
      if (Date.now() - pushedAt > STALE_CREATE_UNDO_MS) {
        opts.onStale(
          `${opts.createdId} was created a while ago — nothing undone. Delete it from its own card if you really want it gone.`,
        );
        return;
      }
      opts.deleteNow();
      opts.onUndone(`Undone: create ${opts.createdId}`);
    },
  };
}

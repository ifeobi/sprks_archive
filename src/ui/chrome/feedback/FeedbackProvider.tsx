"use client";

/* ═══ FeedbackProvider — pin queue + pin mode state + localStorage ═══

   Owns every piece of state for the in-app feedback tool:
   - The queue of saved pins (persisted to localStorage)
   - Whether pin mode is currently active
   - The active pin draft (set after a click capture, cleared on save/cancel)
   - Whether the queue drawer is open
   - The next sequence number (#N) handed to saved pins
   - The current user's canUsePins gate (feature flag per User)
   - The personal "show pins" toggle — when off, the ENTIRE feedback
     tool (header buttons, markers, drawer, popover) is hidden. Lives
     in the avatar popup and on the ⌘P keyboard shortcut.
   - Drawer filter state (status / author / screen)
   - The last-used SpeechRecognition language (persisted)

   Wraps the children inside Chrome.tsx so any descendant component
   (Header, Overlay, Popover, Drawer, Markers) can call useFeedback() and
   participate.

   Persistence (all localStorage, keyed per-user where relevant):
   - Pins → `sprks.feedback.pins.v2` (JSON Pin[])
   - Next seq → `sprks.feedback.nextSeq.v1` (number)
   - Lang → `sprks.feedback.lang.v1` (string)
   - Pins visible → `sprks.feedback.pinsVisible.v1.<userId>` (bool)
   All hydrated in a post-mount effect to avoid SSR/client mismatch.

   Pins schema v1 → v2 migration: v1 pins lacked seq/authorId/status. On
   first load of a v1 bucket, we number them in createdAt order, stamp the
   current user as author (best available attribution), and set status=open. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  FeedbackContextValue,
  Pin,
  PinDraft,
  PinStatus,
  PinStatusFilter,
} from "./types";
import { findScreenLabel, findDuplicatePin } from "./utils";
import { CURRENT_USER_ID, getUser } from "@/data/users";

const STORAGE_KEY_PINS_V2 = "sprks.feedback.pins.v2";
const STORAGE_KEY_PINS_V1 = "sprks.feedback.pins.v1";
/* Tombstones — IDs of pins the user has explicitly deleted on this
   device. The 8s sync loop refuses to re-hydrate any ID in this set,
   even if the server still reports it (race between local DELETE and
   server-side write, OR a flaky delete that never propagated, OR the
   "seed-from-server" branch firing on a just-emptied local state).
   Entries auto-purge once the server stops returning the ID. */
const STORAGE_KEY_TOMBSTONES = "sprks.feedback.pins.tombstones.v1";
/* `sprks.feedback.nextSeq.v1` was the legacy persisted seq counter.
   nextSeq is now derived from `pins` (see FeedbackProvider.useMemo) so the
   key is intentionally not read or written. Old values on disk are inert. */
const STORAGE_KEY_LANG = "sprks.feedback.lang.v1";
const STORAGE_KEY_PINS_VISIBLE = (userId: string) =>
  `sprks.feedback.pinsVisible.v1.${userId}`;

/* Fire-and-forget DELETE with one retry. The UI is already updated
   (local state dropped + tombstoned) the instant the user clicks, so
   this never blocks. The retry exists because a single dropped
   request used to leave an orphan row the next cache-clear would
   resurrect; with the server-side soft-delete that orphan can no
   longer come back, but retrying still keeps the table clean and the
   cross-device view consistent without waiting for the next delete. */
async function deletePinsOnServer(ids: string[]): Promise<void> {
  if (ids.length === 0 || typeof window === "undefined") return;
  const attempt = async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/feedback-pins", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
  if (await attempt()) return;
  window.setTimeout(() => {
    void attempt();
  }, 1500);
}

/* Fire-and-forget PATCH with one retry — persists a status / note
   change to the server so the next 8s poll doesn't revert the local
   change back to the server's stale value. Required because the
   POST /api/feedback-pins replace path intentionally strips
   status/closed_at/close_note/claude_note (PATCH is the sole status
   write path), so without this PATCH every Resolve/Dismiss/Reopen
   click would look like a placebo. */
async function patchPinOnServer(
  body: {
    id: string;
    status?: "open" | "needs_review" | "resolved" | "dismissed";
    closeNote?: string;
    claudeNote?: string;
  },
): Promise<void> {
  if (typeof window === "undefined") return;
  const attempt = async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/feedback-pins", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
  if (await attempt()) return;
  window.setTimeout(() => {
    void attempt();
  }, 1500);
}

const Ctx = createContext<FeedbackContextValue | null>(null);

type ProviderProps = {
  children: ReactNode;
  /** The currently-active screen id from Chrome. Used to label new pins. */
  activeScreen: string;
  /** Cross-screen navigation hook — wired by Chrome.tsx to its `setActive`
      so the drawer's Jump button can navigate before scrolling when the
      pin lives on a different screen than the one currently rendered. */
  onNavigateToScreen?: (screenId: string) => void;
};

/* Type guard for a valid Pin payload (v2 shape). Used during hydration to
   filter out schema drift — anything short of these fields is dropped. */
function isValidV2Pin(p: unknown): p is Pin {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.seq === "number" &&
    typeof o.authorId === "string" &&
    typeof o.transcript === "string" &&
    typeof o.createdAt === "number" &&
    (o.status === "open" || o.status === "needs_review" || o.status === "resolved" || o.status === "dismissed") &&
    typeof o.elementRect === "object"
  );
}

/** Migrate a v1 pin record (missing seq/authorId/status) to v2. */
function migrateV1Pin(p: Record<string, unknown>, assignedSeq: number): Pin | null {
  if (
    typeof p.id !== "string" ||
    typeof p.transcript !== "string" ||
    typeof p.createdAt !== "number" ||
    typeof p.elementRect !== "object"
  ) {
    return null;
  }
  return {
    ...(p as unknown as PinDraft),
    id: p.id,
    seq: assignedSeq,
    authorId: CURRENT_USER_ID,
    createdAt: p.createdAt,
    transcript: p.transcript,
    status: "open",
  };
}

export function FeedbackProvider({ children, activeScreen, onNavigateToScreen }: ProviderProps) {
  const [pins, setPins] = useState<Pin[]>([]);
  const [isPinMode, setIsPinMode] = useState<boolean>(false);
  const [activePinDraft, setActivePinDraft] = useState<PinDraft | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [language, setLanguageState] = useState<string>("en-US");
  /* Sequence number for the NEXT pin. Derived from current open pins —
     when the open queue is empty, we restart from 1 so the user sees
     a clean #1 again after closing everything. Closed pins keep their
     historical seq in storage; collisions across status are accepted
     (drawer disambiguates by status badge + id). */
  const nextSeq = useMemo(() => {
    const openPins = pins.filter((p) => p.status === "open");
    if (openPins.length === 0) return 1;
    return Math.max(...openPins.map((p) => p.seq)) + 1;
  }, [pins]);
  /* pinsVisible — personal show/hide for the entire feedback tool.
     When false: header buttons don't render, markers don't render,
     drawer and popover are forced closed. Persisted per-user. */
  const [pinsVisible, setPinsVisible] = useState<boolean>(true);
  const [focusedPinId, setFocusedPinId] = useState<string | null>(null);

  /* Drawer filters — v4 collapses to just two: Open / Resolved status
     chips + a screen dropdown. Author and kind filters retired (single
     user today; kind classification dropped from UI). */
  const [statusFilter, setStatusFilterState] = useState<PinStatusFilter>("open");
  const [screenFilter, setScreenFilterState] = useState<string>("all");

  /* v3 — re-anchor + anchor-lost detection state. `reAnchoringPinId`
     gates the overlay's click capture: when non-null the next click
     mutates an existing pin instead of opening a draft popover.
     `anchorLostIds` and `anchorsRenderedCount` are populated by
     <FeedbackMarkers> on every position recompute so the drawer +
     header dot can render in sync without re-running querySelector. */
  const [reAnchoringPinId, setReAnchoringPinId] = useState<string | null>(null);
  const [anchorLostIds, setAnchorLostIdsState] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [anchorsRenderedCount, setAnchorsRenderedCountState] = useState<number>(0);

  /* Hydration flag — set true after the first effect runs. */
  const [hydrated, setHydrated] = useState<boolean>(false);

  /* Tombstoned pin IDs — see STORAGE_KEY_TOMBSTONES comment. */
  const [tombstoneIds, setTombstoneIds] = useState<Set<string>>(
    () => new Set<string>(),
  );
  /* Ref mirror so the long-lived sync interval reads the latest set
     without re-creating itself on every tombstone change. */
  const tombstoneIdsRef = useRef<Set<string>>(tombstoneIds);
  useEffect(() => {
    tombstoneIdsRef.current = tombstoneIds;
  }, [tombstoneIds]);
  const addTombstones = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setTombstoneIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }, []);

  /* ── Feature gate ──
     canUsePins lives on the User record. Ben is true by default; everyone
     else is false until toggled on from Settings. Memoized so React ref
     equality stays stable. */
  const canUsePins = useMemo(() => {
    const u = getUser(CURRENT_USER_ID);
    return !!u?.canUsePins;
  }, []);

  /* Hydrate from localStorage on mount. Migrates v1 → v2 if only v1 exists. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      /* Try v2 first. */
      let loaded: Pin[] = [];
      const rawV2 = window.localStorage.getItem(STORAGE_KEY_PINS_V2);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        if (Array.isArray(parsed)) {
          loaded = parsed.filter(isValidV2Pin);
        }
      } else {
        /* No v2 yet — check for v1 and migrate. */
        const rawV1 = window.localStorage.getItem(STORAGE_KEY_PINS_V1);
        if (rawV1) {
          const parsed = JSON.parse(rawV1);
          if (Array.isArray(parsed)) {
            /* Sort by createdAt so #1 is the oldest, #2 next, etc. */
            const v1Sorted = [...parsed].sort(
              (a, b) =>
                ((a as Record<string, unknown>).createdAt as number) -
                ((b as Record<string, unknown>).createdAt as number),
            );
            let seq = 1;
            for (const p of v1Sorted) {
              const migrated = migrateV1Pin(p as Record<string, unknown>, seq);
              if (migrated) {
                loaded.push(migrated);
                seq++;
              }
            }
          }
        }
      }
      setPins(loaded);
      /* nextSeq is derived from `pins` (useMemo above) — no hydration needed.
         The legacy `sprks.feedback.nextSeq.v1` key is now unused; we leave
         it on disk rather than risk removing data the user still wants. */

      /* Hydrate tombstones — IDs the user explicitly deleted that the
         sync loop must refuse to re-add. */
      try {
        const rawTomb = window.localStorage.getItem(STORAGE_KEY_TOMBSTONES);
        if (rawTomb) {
          const parsed = JSON.parse(rawTomb);
          if (Array.isArray(parsed)) {
            setTombstoneIds(new Set(parsed.filter((s) => typeof s === "string")));
          }
        }
      } catch {
        /* corrupt tombstone store — start clean, no harm */
      }

      const rawLang = window.localStorage.getItem(STORAGE_KEY_LANG);
      if (rawLang) setLanguageState(rawLang);

      const rawVisible = window.localStorage.getItem(
        STORAGE_KEY_PINS_VISIBLE(CURRENT_USER_ID),
      );
      if (rawVisible === "false") setPinsVisible(false);
    } catch {
      /* ignore parse errors — start clean */
    }
    setHydrated(true);
  }, []);

  /* Mark the initial sync as complete only after the first file poll
     returns. Until then we hold off the file POST so the browser doesn't
     clobber any external PATCH (e.g. Claude flipped pins to needs_review
     while the tab was closed). */
  const [initialSyncDone, setInitialSyncDone] = useState(false);

  /* Persist tombstones on every change. No initialSyncDone gate — these
     never depend on server state, only on local user actions. */
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY_TOMBSTONES,
        JSON.stringify(Array.from(tombstoneIds)),
      );
    } catch {
      /* quota or privacy mode — best-effort */
    }
  }, [tombstoneIds, hydrated]);

  /* Persist pins on every change — but only after hydration finished
     AND after the first file sync completed, so an external PATCH
     made while the tab was closed isn't immediately overwritten by
     a stale localStorage flush. */
  useEffect(() => {
    if (!hydrated || !initialSyncDone || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY_PINS_V2, JSON.stringify(pins));
    } catch {
      /* quota */
    }
  }, [pins, hydrated, initialSyncDone]);

  /* Mirror pins to the JSON file at the repo root. Runs after every
     local change, but only once the initial file→memory sync has
     finished — otherwise a fresh tab would clobber Claude's external
     PATCHes before they made it back into local state. */
  useEffect(() => {
    if (!hydrated || !initialSyncDone || typeof window === "undefined") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch("/api/feedback-pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pins }),
        signal: controller.signal,
      }).catch(() => {
        /* network/dev-only — ignore */
      });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pins, hydrated, initialSyncDone]);

  /* Poll the mirror file for external status changes (e.g. Claude
     PATCHing a pin to needs_review after landing a fix). Only merges
     fields that represent review state — status, closedAt, closeNote,
     claudeNote — never the pin's content. First poll runs immediately
     so file state lands BEFORE the localStorage→file POST fires;
     subsequent polls run every 8s. */
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    let cancelled = false;
    const sync = async () => {
      try {
        const res = await fetch("/api/feedback-pins", { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) return;
        const data = (await res.json()) as {
          pins?: Pin[];
          deletedIds?: string[];
        };
        if (cancelled || !Array.isArray(data?.pins)) return;
        /* Pins the server has soft-deleted. The poll only ever ADDED
           remote pins, never removed locally-cached ones — so a tab or
           device that cached a pin before it was deleted kept showing
           it forever. Dropping these from local state (and tombstoning
           them) is what finally makes a deletion stick everywhere with
           zero user action — no "Clear all", no cache wipe. */
        const serverDeleted = new Set(
          Array.isArray(data.deletedIds) ? data.deletedIds : [],
        );
        /* Filter out tombstoned + server-deleted IDs BEFORE any merge —
           the user (or another device) removed these and the sync must
           never resurrect them. Use ref for the latest tombstone set
           because this closure is captured once at effect setup. */
        const tombstonesNow = tombstoneIdsRef.current;
        const remoteIds = new Set(data.pins.map((p) => p.id));
        const remotePinsFiltered = data.pins.filter(
          (p) => !tombstonesNow.has(p.id) && !serverDeleted.has(p.id),
        );
        /* Tombstone every server-deleted id (durable local block) and
           GC tombstones the server has fully forgotten — not live AND
           not in the soft-deleted list means it was hard-purged and
           the tombstone is dead weight. */
        setTombstoneIds((prev) => {
          const next = new Set<string>();
          let changed = false;
          for (const id of prev) {
            if (remoteIds.has(id) || serverDeleted.has(id)) next.add(id);
            else changed = true;
          }
          for (const id of serverDeleted) {
            if (!next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
        const fileById = new Map(remotePinsFiltered.map((p) => [p.id, p]));
        setPins((prev) => {
          /* Drop anything the server says is deleted — the core of the
             "deleted pins finally stay gone" fix for tabs/devices that
             cached them before the delete. */
          const base = prev.filter((p) => !serverDeleted.has(p.id));
          let mutated = base.length !== prev.length;
          /* Seed-from-server: when local is empty but Supabase has
             pins (fresh tab, just-cleared localStorage, second device),
             trust the server. serverDeleted + tombstones already
             stripped from remotePinsFiltered so a just-deleted pin
             stays gone. */
          if (base.length === 0 && remotePinsFiltered.length > 0) {
            return remotePinsFiltered.filter((p): p is Pin => isValidV2Pin(p));
          }
          const localById = new Map(base.map((p) => [p.id, p]));
          /* Merge review-state changes from the server into existing
             local pins. Only status/closedAt/closeNote/claudeNote are
             trusted from remote — selector/transcript/seq stay local-
             authoritative so an external PATCH can't rewrite the
             pin's content. */
          const next: Pin[] = base.map((local) => {
            const remote = fileById.get(local.id);
            if (!remote) return local;
            const fieldsChanged =
              remote.status !== local.status ||
              remote.closedAt !== local.closedAt ||
              remote.closeNote !== local.closeNote ||
              remote.claudeNote !== local.claudeNote;
            if (!fieldsChanged) return local;
            mutated = true;
            return {
              ...local,
              status: remote.status,
              closedAt: remote.closedAt,
              closeNote: remote.closeNote,
              claudeNote: remote.claudeNote,
            };
          });
          /* v3 — add new remote pins authored by OTHER users. This is
             how cross-user sync works: Asma POSTs her pin to Supabase,
             Ben's poll picks it up here. Without this, Ben's local
             would never grow beyond what he himself authored.
             Tombstones already stripped from remotePinsFiltered above
             so an explicitly-deleted pin can't sneak back in here. */
          for (const remote of remotePinsFiltered) {
            if (!localById.has(remote.id) && isValidV2Pin(remote)) {
              next.push(remote);
              mutated = true;
            }
          }
          return mutated ? next : prev;
        });
      } catch {
        /* offline / dev-only — ignore */
      } finally {
        if (!cancelled) setInitialSyncDone(true);
      }
    };
    /* Fire immediately, then every 8s thereafter. */
    sync();
    const interval = window.setInterval(sync, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [hydrated]);

  /* nextSeq is derived from pins — no separate persistence needed. */

  /* Persist language. */
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY_LANG, language);
    } catch {
      /* quota */
    }
  }, [language, hydrated]);

  /* Persist per-user pinsVisible toggle. */
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY_PINS_VISIBLE(CURRENT_USER_ID),
        pinsVisible ? "true" : "false",
      );
    } catch {
      /* quota */
    }
  }, [pinsVisible, hydrated]);

  /* ─── Pin mode controls ─── */

  const togglePinMode = useCallback(() => {
    setIsPinMode((prev) => !prev);
    setIsDrawerOpen(false);
    setActivePinDraft(null);
  }, []);

  const exitPinMode = useCallback(() => {
    setIsPinMode(false);
    setActivePinDraft(null);
  }, []);

  const startPinDraft = useCallback(
    (data: Omit<PinDraft, "screenId" | "screenLabel">) => {
      setActivePinDraft({
        ...data,
        screenId: activeScreen,
        screenLabel: findScreenLabel(activeScreen),
      });
      setIsPinMode(false);
    },
    [activeScreen],
  );

  const cancelPinDraft = useCallback(() => {
    setActivePinDraft(null);
    setIsPinMode(false);
  }, []);

  /* Duplicate-confirmation state — populated by savePinDraft when a
     similar live pin is detected, cleared by resolvePendingDuplicate. */
  const [pendingDuplicate, setPendingDuplicate] = useState<
    { draftTranscript: string; existing: Pin } | null
  >(null);

  const commitNewPin = useCallback(
    (trimmed: string) => {
      if (!activePinDraft) return;
      const seq = nextSeq;
      const newPin: Pin = {
        ...activePinDraft,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        seq,
        authorId: CURRENT_USER_ID,
        createdAt: Date.now(),
        transcript: trimmed,
        status: "open",
        /* v4 — kind field intentionally not set on new pins. Retained as
           optional on the Pin type for back-compat with pre-v4 rows. */
      };
      setPins((prev) => [...prev, newPin]);
      /* nextSeq updates automatically via the useMemo on `pins`. */
      setActivePinDraft(null);
      setIsPinMode(false);
    },
    [activePinDraft, nextSeq],
  );

  const savePinDraft = useCallback(
    (transcript: string) => {
      if (!activePinDraft) return;
      const trimmed = transcript.trim();
      if (!trimmed) return;
      /* Duplicate guard — same screen + similar transcript / same
         anchor element. On match, hand off to the styled confirmation
         modal via pendingDuplicate; the modal calls resolvePendingDuplicate
         to commit one of the two paths. */
      const draftLike = {
        transcript: trimmed,
        elementText: activePinDraft.elementText,
        elementSelector: activePinDraft.elementSelector,
        screenId: activePinDraft.screenId,
      };
      const existing = findDuplicatePin(pins, draftLike);
      if (existing) {
        /* Cast: findDuplicatePin returns the PinLike subset, but the
           candidates came from pins: Pin[], so it's safe to narrow back
           to Pin for the pendingDuplicate state. */
        setPendingDuplicate({ draftTranscript: trimmed, existing: existing as Pin });
        return;
      }
      commitNewPin(trimmed);
    },
    [activePinDraft, pins, commitNewPin],
  );

  const resolvePendingDuplicate = useCallback(
    (useExisting: boolean) => {
      const pending = pendingDuplicate;
      if (!pending) return;
      setPendingDuplicate(null);
      if (useExisting) {
        setActivePinDraft(null);
        setIsPinMode(false);
        setIsDrawerOpen(true);
        setFocusedPinId(pending.existing.id);
        return;
      }
      commitNewPin(pending.draftTranscript);
    },
    [pendingDuplicate, commitNewPin],
  );

  const deletePin = useCallback((id: string) => {
    setPins((prev) => prev.filter((p) => p.id !== id));
    /* Tombstone immediately so the next sync loop can't resurrect
       this pin (race: local DELETE in flight, sync GETs server
       state that still has the row). */
    addTombstones([id]);
    /* v3 — explicit DELETE to the API so the row leaves Supabase too.
       POST is upsert-only now (cross-user safety); deletes only flow
       through this path. Fire-and-forget — UI already updated, and
       even if the DELETE never lands the tombstone keeps the pin
       out of local state. */
    void deletePinsOnServer([id]);
  }, [addTombstones]);

  const clearAll = useCallback(() => {
    /* Capture ids BEFORE we drop local state so the DELETE body has
       something to send AND so we can tombstone every one. */
    setPins((prev) => {
      if (prev.length === 0) return prev;
      const ids = prev.map((p) => p.id);
      addTombstones(ids);
      void deletePinsOnServer(ids);
      return [];
    });
  }, [addTombstones]);

  const clearClosed = useCallback(() => {
    /* Purge resolved + dismissed only. Open + needs_review stay. */
    setPins((prev) => {
      const closed = prev.filter(
        (p) => p.status === "resolved" || p.status === "dismissed",
      );
      if (closed.length === 0) return prev;
      const ids = closed.map((p) => p.id);
      addTombstones(ids);
      void deletePinsOnServer(ids);
      return prev.filter(
        (p) => p.status !== "resolved" && p.status !== "dismissed",
      );
    });
  }, [addTombstones]);

  const setPinStatus = useCallback(
    (id: string, status: PinStatus, closeNote?: string) => {
      setPins((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p;
          if (status === "open") {
            /* Reopening — drop every closure / review marker so the row
               reads as a fresh open pin (also strips Claude's stale
               proposed-fix note since it's no longer in play). */
            const {
              closedAt: _omit1,
              closeNote: _omit2,
              claudeNote: _omit3,
              ...rest
            } = p;
            void _omit1;
            void _omit2;
            void _omit3;
            return { ...rest, status };
          }
          if (status === "needs_review") {
            /* needs_review isn't a closure — just an in-flight review
               state. Don't stamp closedAt; treat the optional note as
               the claudeNote pre-fill. */
            return {
              ...p,
              status,
              claudeNote: closeNote?.trim() || p.claudeNote,
            };
          }
          return {
            ...p,
            status,
            closedAt: Date.now(),
            closeNote: closeNote?.trim() || undefined,
          };
        }),
      );
      /* Persist server-side via PATCH — without this the next 8s poll
         would overwrite the local change back to the server's stale
         status, so Resolve / Dismiss / Reopen would silently revert
         within seconds. The POST replace path strips status fields
         on purpose (browser is not authoritative for status); PATCH
         is the single status write path and the browser must use it. */
      const note = closeNote?.trim();
      if (status === "open") {
        /* Reopen — wipe server-side closeNote + claudeNote to match
           the local strip above. Empty strings hit the server's
           `args.claudeNote || null` branch and clear the column. */
        void patchPinOnServer({
          id,
          status,
          closeNote: "",
          claudeNote: "",
        });
      } else if (status === "needs_review") {
        /* Treat the optional note as a claudeNote pre-fill (matches
           local logic). Omit the field when no new note so the server
           keeps its existing claudeNote — exactly mirrors `|| p.claudeNote`
           on the local branch. */
        void patchPinOnServer(
          note ? { id, status, claudeNote: note } : { id, status },
        );
      } else {
        /* resolved / dismissed — server stamps closed_at automatically
           when status flips to a closed bucket; we just pass the note. */
        void patchPinOnServer({ id, status, closeNote: note ?? "" });
      }
    },
    [],
  );

  /* ─── Drawer controls ─── */

  const toggleDrawer = useCallback(() => {
    setIsDrawerOpen((prev) => !prev);
    setIsPinMode(false);
  }, []);

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    setFocusedPinId(null);
  }, []);

  const focusPin = useCallback((id: string) => {
    setFocusedPinId(id);
    setIsDrawerOpen(true);
    setIsPinMode(false);
  }, []);

  /* ─── Language ─── */

  const setLanguage = useCallback((lang: string) => {
    setLanguageState(lang);
  }, []);

  /* ─── Pins visibility toggle ───
     When turning the tool OFF we also tidy up any in-flight state — a
     half-written pin draft, an open drawer, active pin mode — so the
     user doesn't hit "show" later and find a ghost from before. */

  const togglePinsVisible = useCallback(() => {
    setPinsVisible((prev) => {
      const next = !prev;
      if (!next) {
        setIsDrawerOpen(false);
        setIsPinMode(false);
        setActivePinDraft(null);
        setFocusedPinId(null);
      }
      return next;
    });
  }, []);

  /* Global keyboard shortcut: ⌘P toggles pins visible. Overrides the
     browser's print dialog (preventDefault below). Skips when the user
     is typing in an input/textarea so we don't steal keystrokes. */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() !== "p") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        (e.target as HTMLElement | null)?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      togglePinsVisible();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [togglePinsVisible]);

  /* ─── Filter setters (separate fns so refs stay stable) ─── */

  const setStatusFilter = useCallback(
    (v: PinStatusFilter) => setStatusFilterState(v),
    [],
  );
  const setScreenFilter = useCallback((v: string) => setScreenFilterState(v), []);

  /* ─── v3: re-anchor flow ───
     reAnchor() → closes the drawer, activates pin mode, remembers the
     pin id. Overlay reads `reAnchoringPinId`; on the next non-feedback
     click it routes through applyReAnchor() instead of startPinDraft().
     applyReAnchor() mutates only the anchor coords + signature; status,
     transcript, seq, author, kind all survive. */

  const reAnchor = useCallback((id: string) => {
    setReAnchoringPinId(id);
    setIsDrawerOpen(false);
    setIsPinMode(true);
    setActivePinDraft(null);
  }, []);

  const cancelReAnchor = useCallback(() => {
    setReAnchoringPinId(null);
    setIsPinMode(false);
  }, []);

  const applyReAnchor = useCallback(
    (
      id: string,
      captured: {
        elementSelector: string;
        elementText?: string;
        elementRect: { x: number; y: number; width: number; height: number };
        scrollY: number;
        clickX: number;
        clickY: number;
      },
    ) => {
      setPins((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                elementSelector: captured.elementSelector,
                elementText: captured.elementText,
                elementRect: captured.elementRect,
                scrollY: captured.scrollY,
                clickX: captured.clickX,
                clickY: captured.clickY,
                /* screenId stays — re-anchoring on a different screen is
                   out of scope for v3. The overlay only allows re-anchor
                   on the current screen anyway. */
              }
            : p,
        ),
      );
      setReAnchoringPinId(null);
      setIsPinMode(false);
      /* Reopen the drawer focused on the freshly re-anchored pin so the
         user lands back where they were triaging. */
      setIsDrawerOpen(true);
      setFocusedPinId(id);
    },
    [],
  );

  /* Stable setters for FeedbackMarkers to publish its resolution results.
     Wrapped so the marker effect can call them every recompute without
     forcing a provider re-render for unchanged sets. */
  const setAnchorLostIds = useCallback((ids: ReadonlySet<string>) => {
    setAnchorLostIdsState((prev) => {
      if (prev.size !== ids.size) return ids;
      for (const id of ids) if (!prev.has(id)) return ids;
      return prev;
    });
  }, []);

  const setAnchorsRenderedCount = useCallback((n: number) => {
    setAnchorsRenderedCountState((prev) => (prev === n ? prev : n));
  }, []);

  const value: FeedbackContextValue = {
    pins,
    isPinMode,
    activePinDraft,
    isDrawerOpen,
    language,
    canUsePins,
    pinsVisible,
    nextSeq,
    statusFilter,
    screenFilter,
    togglePinMode,
    exitPinMode,
    startPinDraft,
    cancelPinDraft,
    savePinDraft,
    deletePin,
    clearAll,
    clearClosed,
    pendingDuplicate,
    resolvePendingDuplicate,
    setPinStatus,
    toggleDrawer,
    closeDrawer,
    focusPin,
    focusedPinId,
    setLanguage,
    togglePinsVisible,
    setStatusFilter,
    setScreenFilter,
    reAnchoringPinId,
    reAnchor,
    cancelReAnchor,
    applyReAnchor,
    anchorLostIds,
    setAnchorLostIds,
    anchorsRenderedCount,
    setAnchorsRenderedCount,
    activeScreen,
    navigateToScreen: onNavigateToScreen,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Access the feedback state from any component rendered under FeedbackProvider.
    Throws a clear error if used outside the provider — that's always a bug. */
export function useFeedback(): FeedbackContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error(
      "useFeedback must be called inside <FeedbackProvider>. " +
        "Make sure Chrome.tsx wraps its children in the provider.",
    );
  }
  return ctx;
}

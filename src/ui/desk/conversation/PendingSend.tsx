"use client";

/* ═══ PendingSend — app-level held-send (undo-send) window ═══
   The AMBER tier of Back & Undo (brief: back-undo-global.md): an outbound
   client message is held for the operator's chosen delay behind a visible
   countdown, during which it can be Undone (pulled back to the composer) or
   Sent now. It then fires on its own.

   WHY THIS LIVES ABOVE THE COMPOSER (2026-06-07):
   The held send used to live in ReplyBox component state. But ReplyBox is a
   single instance reused for every conversation (no per-conversation key), so
   a held send "stuck to the screen": switch conversations and the countdown
   bled onto the next thread, blocked its Send, and Undo dumped the old message
   into the new conversation. Lifting the queue here — keyed by conversation,
   with one wall-clock timer — ties each held send to ITS OWN conversation:
   - switch away → it keeps counting in the background and fires on schedule
   - reopen the conversation → the composer shows the remaining countdown
   - several conversations can each hold their own send at once
   - a global strip lets you Undo / Send now from anywhere

   The commit itself only calls existing DeskStore actions (createConvMessage +
   snoozeConversation). All view-layer work (preflight handle check, auto-
   translate decision, follow-up choice) happens at ENQUEUE time in the panel,
   where the contact + language helpers already live; the result is frozen into
   the queued payload. The provider just stamps fire-time timestamps and fires.

   Mounted in the app shell (page.tsx) inside DeskStoreProvider so the timer +
   the floating strip survive navigation to any section. It does NOT depend on
   ToastProvider (which lives lower, inside Chrome) — the strip shows its own
   "Sent ✓" confirmation. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useComposerDrafts } from "@/ui/desk/conversation/ComposerDrafts";
import type { Message, Attachment, Channel } from "@/data/conversations";
import type { ReplyNextStep } from "@/ui/desk/conversation/ReplyBox";
import { langLabel } from "@/lib/lang/userLanguages";

/* The message draft minus the fields the provider stamps at fire time. */
type CommitDraft = Omit<Message, "id" | "createdAt" | "recallableUntil">;

/* Outbound auto-translate state riding ON the held send (multilingual-inbox,
   spar-locked design): the queued draft keeps the ORIGINAL typed body; the
   translation resolves during the countdown and commit() atomically consumes
   either the READY translation (after it was rendered to the operator — the
   strip/composer show it, INV-7) or — on guard-refusal, upstream trouble or
   the deadline passing — the original, honestly labeled (FORB-2). */
export type PendingTranslation = {
  /** Resolve-token: a stale async result (after Undo + requeue) can never
      attach to the wrong hold. */
  token: string;
  status: "pending" | "ready" | "failed";
  targetLang: string;
  sourceLang: string;
  /** READY: the client-language body that will be sent. */
  body?: string;
  /** READY: the translation rendered back in the operator's language. */
  backTranslation?: string;
  failReason?: "guard" | "unavailable" | "timeout";
  /** Wall-clock ms — commit past this stops waiting and sends the original. */
  deadlineMs: number;
};

/** One held client send, keyed by conversation. */
export type PendingSend = {
  conversationId: string;
  /** Counterparty name — drives the strip label ("Sending to Melka"). */
  toName: string;
  /** Channel the message goes out on — drives the "· email" label. */
  channel: Channel;
  /** Everything createConvMessage needs except the fire-time timestamps. */
  draft: CommitDraft;
  /** When set (auto-translate path), recallableUntil = fireTime + this. */
  recallOffsetMs?: number;
  /** Ball-in-court follow-up applied after the message fires. */
  nextStep: ReplyNextStep;
  /** What the operator typed — restored into the composer on Undo. */
  display: { body: string; attachments: Attachment[]; nextStep: ReplyNextStep };
  /** Total window length (operator's chosen delay). */
  durationMs: number;
  /** Wall-clock epoch ms when the send fires. */
  firesAt: number;
  /** Auto-translate hold state (absent on plain sends). */
  translation?: PendingTranslation;
};

/** Input to queue a send — firesAt is computed here from durationMs. */
export type QueueClientSendInput = Omit<PendingSend, "firesAt">;

type PendingSendContextValue = {
  /** Hold a client send behind the countdown (or fire immediately if the
      operator's delay is Off). */
  queueClientSend: (input: QueueClientSendInput) => void;
  /** Cancel a held send and return what the operator typed so the composer can
      restore it immediately. Also parks the full draft (incl. attachments) into
      the composer drafts store so it reappears even if that conversation isn't
      open right now, and survives a reload. */
  cancelSend: (conversationId: string) => PendingSend["display"] | null;
  /** Fire a held send right now (Send now). */
  sendNow: (conversationId: string) => void;
  /** The held send for a conversation, if any (drives the composer button). */
  getPending: (conversationId: string) => PendingSend | undefined;
  /** Attach an auto-translate result to a held send. Token-guarded: applies
      only while that exact hold's translation is still pending. */
  resolveTranslation: (
    conversationId: string,
    token: string,
    result:
      | { ok: true; body: string; backTranslation?: string }
      | { ok: false; reason: "guard" | "unavailable" },
  ) => void;
  /** All held sends — drives the global strip. */
  pendingList: PendingSend[];
  /** A mounted composer that SHOWS the on-button countdown for its
      conversation registers here (ReplyBox does, ShortComposer doesn't —
      it has no countdown). While at least one such surface is mounted, the
      floating strip hides that conversation's row + sent-flash: the composer
      countdown IS the undo surface, two at once was the 2026-07-05 calm-
      composer complaint. Ref-counted; returns the unregister. */
  registerCountdownSurface: (conversationId: string) => () => void;
};

const PendingSendContext = createContext<PendingSendContextValue>({
  queueClientSend: () => {},
  cancelSend: () => null,
  sendNow: () => {},
  getPending: () => undefined,
  resolveTranslation: () => {},
  pendingList: [],
  registerCountdownSurface: () => () => {},
});

/** localStorage mirror so a reload / tab-close / crash doesn't silently lose a
    held send. Carries the FULL display (incl. attachments) when it fits; on a
    quota overflow it falls back to text-only so the body — the costly thing to
    retype — always survives. On the next load the held send is parked so the
    composer restores it (attachments included when the mirror held them) for the
    operator to re-send; it is never auto-fired. */
const MIRROR_KEY = "sprks.inbox.pending-send.v2";

type MirrorItem = {
  conversationId: string;
  body: string;
  nextStep: ReplyNextStep;
  /** Present when the attachments fit the quota; absent on a text-only fallback. */
  attachments?: Attachment[];
};

function readMirror(): MirrorItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MIRROR_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is MirrorItem =>
          !!x &&
          typeof (x as MirrorItem).conversationId === "string" &&
          typeof (x as MirrorItem).body === "string",
      )
      .map((x) => ({
        conversationId: x.conversationId,
        body: x.body,
        nextStep: (x.nextStep ?? "none") as ReplyNextStep,
        attachments: Array.isArray(x.attachments) ? x.attachments : [],
      }));
  } catch {
    return [];
  }
}

/** Persist a list of mirror items (or clear the mirror when the list is empty).
    Attachment data-URIs can blow the localStorage quota — on overflow it falls
    back to a text-only mirror so the body (the costly thing to retype) always
    survives even when the photo/PDF can't. */
function persistMirror(full: MirrorItem[]): void {
  if (typeof window === "undefined") return;
  if (full.length === 0) {
    try {
      window.localStorage.removeItem(MIRROR_KEY);
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    window.localStorage.setItem(MIRROR_KEY, JSON.stringify(full));
  } catch {
    try {
      const textOnly: MirrorItem[] = full.map((m) => ({
        conversationId: m.conversationId,
        body: m.body,
        nextStep: m.nextStep,
      }));
      window.localStorage.setItem(MIRROR_KEY, JSON.stringify(textOnly));
    } catch {
      /* private mode / still too big — best-effort durability only */
    }
  }
}

function writeMirror(items: PendingSend[]): void {
  persistMirror(
    items.map((p) => ({
      conversationId: p.conversationId,
      body: p.display.body,
      nextStep: p.display.nextStep,
      attachments: p.display.attachments,
    })),
  );
}

/** Compute the follow-up wake time from a next-step choice (mirrors the
    composer's applyNextStep). 09:00 local, N days out. */
function wakeForNextStep(step: ReplyNextStep, nowMs: number): string | null {
  if (step === "none") return null;
  const days =
    step === "wait_1d" ? 1 : step === "wait_3d" ? 3 : step === "wait_1w" ? 7 : 5;
  const wake = new Date(nowMs);
  wake.setDate(wake.getDate() + days);
  wake.setHours(9, 0, 0, 0);
  return wake.toISOString();
}

export function PendingSendProvider({ children }: { children: ReactNode }) {
  const store = useDeskStore();
  /* Store actions change identity when message counters tick; read the latest
     via a ref so the timer effect can be set up once and never re-subscribe. */
  const storeRef = useRef(store);
  storeRef.current = store;

  const [pending, setPending] = useState<Record<string, PendingSend>>({});
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  /* Cancelled / interrupted held sends are parked back into the ONE composer
     drafts store (durable, attachments in the browser file store) rather than a
     private buffer — so the composer restores its content from a single place.
     Read via a ref so the callbacks below need no extra deps. */
  const drafts = useComposerDrafts();
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  /* Transient "Sent ✓" confirmations shown in the strip after a send fires —
     so a background send (operator elsewhere) is never silent. Tagged with
     the conversation so the strip can skip the flash when that conversation's
     composer is on screen (the message visibly landing in the feed IS the
     confirmation there). */
  const [flashes, setFlashes] = useState<
    { id: string; conversationId: string; toName: string; channel: Channel; at: number; note?: string }[]
  >([]);
  const flashSeq = useRef(0);

  const pushFlash = useCallback(
    (conversationId: string, toName: string, channel: Channel, note?: string) => {
      flashSeq.current += 1;
      const id = `flash-${flashSeq.current}`;
      setFlashes((prev) => [
        ...prev,
        { id, conversationId, toName, channel, at: Date.now(), note },
      ]);
      window.setTimeout(() => {
        setFlashes((prev) => prev.filter((f) => f.id !== id));
      }, note ? 6000 : 2600);
    },
    [],
  );

  /* Which conversations currently have a composer countdown on screen —
     ref-counted so a double-mount (or an unmount racing a remount during a
     conversation switch) can never leave the strip wrongly hidden or shown. */
  const [countdownSurfaces, setCountdownSurfaces] = useState<Record<string, number>>({});
  /* Latest-committed mirror so commit() (called from the interval with no
     fresh closure) can read the cover synchronously at fire time. */
  const countdownSurfacesRef = useRef(countdownSurfaces);
  countdownSurfacesRef.current = countdownSurfaces;
  const registerCountdownSurface = useCallback((conversationId: string) => {
    setCountdownSurfaces((prev) => ({
      ...prev,
      [conversationId]: (prev[conversationId] ?? 0) + 1,
    }));
    return () => {
      setCountdownSurfaces((prev) => {
        const n = (prev[conversationId] ?? 0) - 1;
        const next = { ...prev };
        if (n <= 0) delete next[conversationId];
        else next[conversationId] = n;
        return next;
      });
    };
  }, []);

  /* The actual dispatch — only existing store actions. Reads refs so it's
     safe to call from the interval / pagehide with no stale closure. */
  const commit = useCallback(
    (conversationId: string) => {
      let p = pendingRef.current[conversationId];
      if (!p) return;
      /* ── Auto-translate hold gate (INV-7): a translation still in flight
         means the operator hasn't seen the outgoing text yet — hold the
         fire and re-check shortly. Past the deadline we stop waiting and
         consume the ORIGINAL (timeout = failed, honestly labeled). ── */
      const trGate = p.translation;
      if (trGate && trGate.status === "pending") {
        if (Date.now() < trGate.deadlineMs) {
          setTimeout(() => commitRef.current(conversationId), 350);
          return;
        }
        p = {
          ...p,
          translation: { ...trGate, status: "failed", failReason: "timeout" },
        };
        pendingRef.current = { ...pendingRef.current, [conversationId]: p };
      }
      /* Drop it from the ref SYNCHRONOUSLY, before any async work, so a second
         commit for the same id in the same tick (Send-now racing the interval,
         or a leftover path) hits the guard above and can't send twice. The
         setPending below makes the removal durable; this just closes the
         within-tick re-entrancy window that setPending (async) leaves open. */
      pendingRef.current = { ...pendingRef.current };
      delete pendingRef.current[conversationId];
      const s = storeRef.current;
      const now = new Date();
      const nowMs = now.getTime();
      /* Consume the translation atomically AT COMMIT: ready → the client-
         language body goes out with the typed original parked (recallable);
         failed/timeout → exactly what the operator typed goes out. */
      const tr = p.translation;
      const useTranslated =
        !!tr && tr.status === "ready" && !!tr.body && tr.body.trim() !== "";
      s.createConvMessage({
        ...p.draft,
        ...(useTranslated
          ? {
              body: tr!.body!,
              bodyLanguage: tr!.targetLang,
              bodyTranslations: { [tr!.sourceLang]: p.draft.body ?? "" },
              fromAIAgent: "translator" as const,
            }
          : {}),
        createdAt: now.toISOString(),
        ...(p.recallOffsetMs && (useTranslated || !tr)
          ? { recallableUntil: new Date(nowMs + p.recallOffsetMs).toISOString() }
          : {}),
      });
      const wake = wakeForNextStep(p.nextStep, nowMs);
      if (wake) s.snoozeConversation(conversationId, wake);
      setPending((prev) => {
        const next = { ...prev };
        delete next[conversationId];
        writeMirror(Object.values(next));
        return next;
      });
      /* Decide the "Sent ✓" flash AT COMMIT TIME, while the composer's cover
         is still registered — the cover releases in the SAME commit that
         removes the pending entry, so a render-time filter alone would paint
         the flash anyway (gap sweep 2026-07-05). Watching the conversation:
         the message landing in the feed IS the confirmation — no flash. */
      if (tr && tr.status === "failed") {
        /* The operator must LEARN the message went out as typed — there is
           no other surface saying so once the hold is gone. Always flash. */
        pushFlash(
          conversationId,
          p.toName,
          p.channel,
          tr.failReason === "guard"
            ? "sent as typed — translation didn't keep the numbers exact"
            : tr.failReason === "timeout"
              ? "sent as typed — translation took too long"
              : "sent as typed — translation unavailable",
        );
      } else if (!countdownSurfacesRef.current[conversationId]) {
        pushFlash(conversationId, p.toName, p.channel);
      }
    },
    [pushFlash],
  );
  const commitRef = useRef(commit);
  commitRef.current = commit;

  /* Attach an auto-translate result to its hold. Token-guarded so a stale
     resolve (operator hit Undo and re-queued meanwhile) can't touch the new
     hold. Updates the ref SYNCHRONOUSLY — commit() reads the ref. */
  const resolveTranslation = useCallback(
    (
      conversationId: string,
      token: string,
      result:
        | { ok: true; body: string; backTranslation?: string }
        | { ok: false; reason: "guard" | "unavailable" },
    ) => {
      const cur = pendingRef.current[conversationId];
      const tr = cur?.translation;
      if (!cur || !tr || tr.token !== token || tr.status !== "pending") return;
      const nextTr: PendingTranslation = result.ok
        ? {
            ...tr,
            status: "ready",
            body: result.body,
            backTranslation: result.backTranslation,
          }
        : { ...tr, status: "failed", failReason: result.reason };
      /* INV-7 rigor (Codex tail-review 2026-07-11): the preview must be
         VISIBLY on screen before fire — a translation resolving 0.2s
         before the countdown ends would flash and go. Becoming READY
         extends the fire time to now + a minimum visible window; the
         interval scheduler honors firesAt, and the operator's explicit
         "Send now" click (after seeing the preview) still overrides. */
      const MIN_READY_VISIBLE_MS = 4_000;
      const next = {
        ...cur,
        translation: nextTr,
        ...(result.ok
          ? { firesAt: Math.max(cur.firesAt, Date.now() + MIN_READY_VISIBLE_MS) }
          : {}),
      };
      pendingRef.current = { ...pendingRef.current, [conversationId]: next };
      /* Publish against the REF, not stale state — a hold staged into the
         ref (or racing its first setPending) must still render the READY
         preview (ship-review 2026-07-11 #1). */
      setPending((prev) =>
        pendingRef.current[conversationId]
          ? { ...prev, [conversationId]: next }
          : prev,
      );
    },
    [],
  );

  const queueClientSend = useCallback(
    (input: QueueClientSendInput) => {
      /* Delay Off → fire immediately; stage it so commit() can read it.
         EXCEPT when the send carries an auto-translate hold: firing through
         the ref-only path never rendered the READY "sends as / reads back
         as" preview, so the machine translation left UNSEEN (ship-review
         2026-07-11 #1, INV-7). A translated send always gets a minimum
         visible dwell — long enough to read what goes out — even with the
         operator's delay set to Off. */
      const MIN_TRANSLATE_DWELL_MS = 6_000;
      if (input.durationMs <= 0 && !input.translation) {
        const full: PendingSend = { ...input, firesAt: Date.now() };
        pendingRef.current = { ...pendingRef.current, [input.conversationId]: full };
        commitRef.current(input.conversationId);
        return;
      }
      if (input.durationMs <= 0) {
        input = { ...input, durationMs: MIN_TRANSLATE_DWELL_MS };
      }
      const full: PendingSend = { ...input, firesAt: Date.now() + input.durationMs };
      setPending((prev) => {
        const next = { ...prev, [input.conversationId]: full };
        writeMirror(Object.values(next));
        return next;
      });
    },
    [],
  );

  const cancelSend = useCallback(
    (conversationId: string): PendingSend["display"] | null => {
      const p = pendingRef.current[conversationId];
      if (!p) return null;
      /* Park the FULL draft (incl. attachments) into the composer drafts store so
         the composer restores it — text AND files — whether it's open now or
         reopened later, even after a reload (the store persists to the browser
         file store). saveDraft updates its in-memory map synchronously, so the
         composer's immediate re-read sees it. Then drop it from the ref
         synchronously so a commit racing this cancel in the same tick bails
         (mutually exclusive with commit's guard above). */
      draftsRef.current.saveDraft(conversationId, "client", p.display);
      pendingRef.current = { ...pendingRef.current };
      delete pendingRef.current[conversationId];
      setPending((prev) => {
        const next = { ...prev };
        delete next[conversationId];
        writeMirror(Object.values(next));
        return next;
      });
      return p.display;
    },
    [],
  );

  const sendNow = useCallback((conversationId: string) => {
    commitRef.current(conversationId);
  }, []);

  const getPending = useCallback(
    (conversationId: string) => pendingRef.current[conversationId],
    [],
  );

  /* One wall-clock timer for every held send. Reads refs so it mounts once.
     250ms cadence keeps the displayed seconds honest without busy-looping. */
  useEffect(() => {
    const handle = window.setInterval(() => {
      const now = Date.now();
      const map = pendingRef.current;
      /* Fire at most ONE due send per tick. createConvMessage derives its id
         from store state that only advances on the next render, so committing
         several in one synchronous pass would mint duplicate message ids (those
         ids are React keys + the Supabase mirror key). One-per-tick lets the
         store advance between sends; a second due send fires on the next tick
         (≤250 ms later — imperceptible for a hold window measured in seconds). */
      const dueId = Object.keys(map).find((id) => map[id].firesAt <= now);
      if (dueId) commitRef.current(dueId);
    }, 250);
    return () => window.clearInterval(handle);
  }, []);

  /* Leaving the page — close, reload, OR (on mobile) an app-switch / screen
     lock, which ALSO fire pagehide — must NOT force-send held messages: we
     can't tell a real close from a backgrounding, and firing on a backgrounding
     would send a message the operator could still Undo mid-countdown. Just keep
     the durable mirror current; on the next load the crash-backstop restores
     each held body into its conversation draft to re-send. (This replaced a
     force-commit loop that both sent early on mobile and could mint duplicate
     message ids when more than one send was held at close.) */
  useEffect(() => {
    const persist = () => writeMirror(Object.values(pendingRef.current));
    window.addEventListener("pagehide", persist);
    return () => window.removeEventListener("pagehide", persist);
  }, []);

  /* Restore on load: a held send that was counting down at the last reload /
     tab-close / crash is restored as a normal durable draft in the composer
     drafts store — text + attachments (when the mirror held them) — never
     auto-fired. The drafts store persists it to the browser file store, so once
     it's parked there this handoff mirror has done its job and is cleared
     (consuming + sending the draft later clears it from the drafts store the
     normal way, so it can't resurrect). */
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    if (typeof window === "undefined") return;
    const items = readMirror();
    if (items.length === 0) return;
    void (async () => {
      /* Park each held send into the composer drafts store and CONFIRM the
         durable (IndexedDB) write committed BEFORE dropping it from the mirror.
         The drafts store's attachment write is async and silently no-ops on
         quota / private-mode / no-IndexedDB — so clearing the mirror optimistically
         (as the old `writeMirror([])` did) could destroy the ONLY durable copy of
         a queued send's attachment. Anything that can't confirm stays in the
         mirror so the NEXT load retries it. */
      const undurable: MirrorItem[] = [];
      for (const it of items) {
        const saved = await draftsRef.current.saveDraftDurable(it.conversationId, "client", {
          body: it.body,
          attachments: it.attachments ?? [],
          nextStep: it.nextStep,
        });
        if (!saved) undurable.push(it);
      }
      persistMirror(undurable);
    })();
  }, []);

  const pendingList = Object.values(pending);

  const value: PendingSendContextValue = {
    queueClientSend,
    cancelSend,
    sendNow,
    getPending,
    resolveTranslation,
    pendingList,
    registerCountdownSurface,
  };

  return (
    <PendingSendContext.Provider value={value}>
      {children}
      <PendingSendStrip
        pending={pendingList}
        flashes={flashes}
        covered={countdownSurfaces}
      />
    </PendingSendContext.Provider>
  );
}

/** Access held sends from any component inside the provider. Outside it (e.g.
    a standalone preview route) it's a safe no-op. */
export function usePendingSend(): PendingSendContextValue {
  return useContext(PendingSendContext);
}

/* ═══ The global floating strip — Undo / Send now from ELSEWHERE ═══
   A compact snackbar pinned bottom-center. One row per held send (so several
   counting at once read as a small stack), each with a live countdown ring,
   Undo, and Send now. After a send fires it briefly shows "Sent ✓" so a
   background send is never silent.

   Calm composer (2026-07-05): a conversation whose composer countdown is on
   screen (registered via registerCountdownSurface) is SKIPPED here — the
   on-button "Undo · Ns" is the one undo surface while you watch, and the
   message landing in the feed is the sent-confirmation. Rows and flashes for
   every OTHER conversation still show (several sends can hold at once), and
   in the classic-short layout — which has no composer countdown — nothing
   registers, so this strip remains the undo surface there. */
function PendingSendStrip({
  pending,
  flashes,
  covered,
}: {
  pending: PendingSend[];
  flashes: { id: string; conversationId: string; toName: string; channel: Channel; at: number; note?: string }[];
  covered: Record<string, number>;
}) {
  const { cancelSend, sendNow } = usePendingSend();
  const visiblePending = pending.filter((p) => !covered[p.conversationId]);
  const visibleFlashes = flashes.filter((f) => !covered[f.conversationId]);
  if (visiblePending.length === 0 && visibleFlashes.length === 0) return null;
  return (
    <div
      /* aria-live: correct semantics (send status announcements) AND the
         marker the composer's visibility probe exempts — without it, a strip
         row/flash drifting over the countdown corner (narrow viewports) would
         read as "buried", re-show this conversation's row, and the row itself
         would then sustain the coverage forever (gap sweep 2026-07-05). */
      aria-live="polite"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] flex flex-col items-center gap-1.5 pointer-events-none"
    >
      {visibleFlashes.map((f) => (
        <div
          key={f.id}
          className="pointer-events-auto flex items-center gap-2 rounded-lg bg-emerald-600 text-white shadow-lg px-3 py-2 text-[12px] font-medium"
        >
          <svg
            className="w-3.5 h-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span>
            Sent to {f.toName}
            {f.note && <span className="text-white/70"> · {f.note}</span>}
          </span>
        </div>
      ))}
      {visiblePending.map((p) => (
        <PendingSendRow
          key={p.conversationId}
          pending={p}
          onUndo={() => cancelSend(p.conversationId)}
          onSendNow={() => sendNow(p.conversationId)}
        />
      ))}
    </div>
  );
}

function PendingSendRow({
  pending,
  onUndo,
  onSendNow,
}: {
  pending: PendingSend;
  onUndo: () => void;
  onSendNow: () => void;
}) {
  /* Live seconds — ticks locally so the provider (which wraps the whole app)
     never re-renders just to update a number. */
  const [now, setNow] = useState<number>(() => pending.firesAt - pending.durationMs);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setNow(Date.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const remainingMs = Math.max(0, pending.firesAt - now);
  const secsLeft = Math.ceil(remainingMs / 1000);
  const pct =
    pending.durationMs > 0
      ? Math.max(0, Math.min(1, remainingMs / pending.durationMs))
      : 0;

  return (
    <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg bg-gray-900 text-white shadow-lg px-3 py-2 text-[12px]">
      {/* Depleting ring around the seconds. */}
      <span className="relative inline-flex items-center justify-center w-7 h-7 shrink-0">
        <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 36 36" aria-hidden>
          <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3" />
          <circle
            cx="18"
            cy="18"
            r="15"
            fill="none"
            stroke="#fbbf24"
            strokeWidth="3"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={(1 - pct) * 100}
          />
        </svg>
        <span className="relative text-[10px] font-semibold tabular-nums">{secsLeft}</span>
      </span>
      <span className="leading-tight min-w-0">
        <span className="block">
          Sending to <span className="font-semibold">{pending.toName}</span>
        </span>
        {pending.translation && (
          <span className="block text-[10px] text-white/70 truncate max-w-[260px]">
            {pending.translation.status === "pending" && (
              <>🌐 translating into {langLabel(pending.translation.targetLang)}…</>
            )}
            {pending.translation.status === "ready" && (
              <>🌐 in {langLabel(pending.translation.targetLang)}: {pending.translation.body}</>
            )}
            {pending.translation.status === "failed" && (
              <>⚠️ will send as typed — translation {pending.translation.failReason === "guard" ? "didn't keep the numbers exact" : "unavailable"}</>
            )}
          </span>
        )}
      </span>
      <button
        type="button"
        onClick={onUndo}
        className="ml-1 px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
        title="Pull the message back into the composer"
      >
        <svg
          className="w-3 h-3"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M3 3v5h5" />
          <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
        </svg>
        Undo
      </button>
      <button
        type="button"
        onClick={onSendNow}
        className="px-2 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-gray-900 text-[11px] font-semibold transition-colors"
      >
        Send now
      </button>
    </div>
  );
}

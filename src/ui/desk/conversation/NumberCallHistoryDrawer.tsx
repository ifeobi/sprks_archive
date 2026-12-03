"use client";

/* ═══ NumberCallHistoryDrawer — everything one phone number ever did ═══
   Ben, 2026-07-25: "a place where one can see per number all calls, voice
   recordings, call logs". Built as a DRAWER rather than a new section (his
   call): a number is clickable wherever it already appears, and its whole
   history slides in over the surface you were on.

   Why this exists: a call is logged on ONE conversation, and conversations key
   per person x brand line — so a number that rang two lines has its history
   split across threads, and an UNLINKED caller has no contact to gather it by.
   This is the one surface that shows a number whole.

   Honesty rules it inherits (see callsForNumber for the full contract):
     • "Answered" means a human picked up IN SPRKS. A worker-ingested call that
       only proves it connected reads "Received", neutral — never a green tick.
     • A call with no recording says so in words. No dead player, ever — and on
       today's data that is EVERY call, so the empty state is the common case
       and has to read calmly rather than like a fault.
     • A read failure renders as an error with a retry, never as "no calls" —
       an empty list must only ever mean the number really has none. The read is
       NARROWED TO THIS NUMBER in SQL for the same reason: a global read filtered
       afterwards is capped, so an older or infrequent number would come back
       understated or empty once the log passes the cap.
     • Same rule if that per-number read ever DOES hit its cap: the counts become
       a floor ("at least N") and the screen says what was actually read. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { callsForNumber, type CallRecord, type NumberCallHistory } from "@/logic/desk/callsForNumber";
import { fetchCallMessagesForNumber, CALL_HISTORY_FETCH_CAP } from "@/lib/supabase/inboxRepo";
import { supabaseConfigured } from "@/lib/supabase/client";
import { useAuth } from "@/lib/supabase/auth";
import { useOfficialMode } from "@/lib/mode/useOfficialMode";
import type { Message } from "@/data/conversations";

/* Status → how it reads. Deliberately NOT a green/red pass-fail: a missed call
   isn't an error and a connected call isn't a success, they're just facts. Only
   a genuine in-app pickup earns emerald, matching the thread bubble exactly. */
const STATUS_LABEL: Record<string, { label: string; dot: string; text: string }> = {
  answered: { label: "Answered", dot: "bg-emerald-500", text: "text-emerald-700" },
  received: { label: "Received", dot: "bg-gray-400", text: "text-gray-600" },
  missed: { label: "Missed", dot: "bg-red-500", text: "text-red-600" },
  voicemail: { label: "Voicemail", dot: "bg-amber-500", text: "text-amber-700" },
  no_answer: { label: "No answer", dot: "bg-gray-400", text: "text-gray-600" },
  failed: { label: "Failed", dot: "bg-red-500", text: "text-red-600" },
  attempted: { label: "Calling…", dot: "bg-gray-400", text: "text-gray-600" },
  connecting: { label: "Connecting…", dot: "bg-gray-500", text: "text-gray-700" },
};

function readStatus(s: string) {
  return STATUS_LABEL[s] ?? { label: "Logged", dot: "bg-gray-400", text: "text-gray-600" };
}

function formatWhen(iso: string | null): string {
  if (!iso) return "Date unknown";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "Date unknown";
  return d.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(sec: number | null): string | null {
  if (sec === null || sec <= 0) return null;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function CallRow({ call, onOpenThread }: { call: CallRecord; onOpenThread?: (id: string) => void }) {
  const [openDetail, setOpenDetail] = useState(false);
  const tone = readStatus(call.status);
  const dur = formatDuration(call.durationSec);
  /* Recording and generated detail are SEPARATE claims and the button must not
     merge them: a call with only an AI summary offered "Recording & summary",
     promising audio that does not exist. Name only what is actually there. */
  const hasRecording = !!call.recordingUrl;
  const hasGenerated = !!(call.summary || call.transcript || call.keyPoints.length);
  const hasDetail = hasRecording || hasGenerated;
  const detailLabel =
    hasRecording && hasGenerated ? "Recording & summary" : hasRecording ? "Recording" : "Summary";

  return (
    <div className="border border-gray-200 rounded-md px-3 py-2">
      <div className="flex items-center gap-2">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`} aria-hidden />
        <span className={`text-[12px] font-medium ${tone.text}`}>{tone.label}</span>
        <span className="text-[11px] text-gray-400">
          {call.direction === "out" ? "Outgoing" : "Incoming"}
        </span>
        {call.isWhatsApp && <span className="text-[11px] text-gray-400">WhatsApp</span>}
        <span className="ml-auto text-[11px] text-gray-500 tabular-nums">{formatWhen(call.at)}</span>
      </div>

      <div className="mt-1 flex items-center gap-2 text-[11px] text-gray-500">
        {dur && <span className="tabular-nums">{dur}</span>}
        {call.lineLabel && <span>via {call.lineLabel}</span>}
        {call.conversationId && onOpenThread && (
          <button
            type="button"
            onClick={() => onOpenThread(call.conversationId as string)}
            className="ml-auto px-1.5 py-0.5 border border-gray-200 rounded text-gray-600 hover:bg-gray-50"
          >
            Open chat
          </button>
        )}
      </div>

      {/* Recording / AI detail — only ever offered when it genuinely exists. */}
      {hasDetail ? (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setOpenDetail((v) => !v)}
            className="text-[11px] px-1.5 py-0.5 border border-gray-200 rounded text-gray-600 hover:bg-gray-50"
          >
            {openDetail ? "Hide detail" : detailLabel}
          </button>
          {openDetail && (
            <div className="mt-2 space-y-2">
              {call.recordingUrl && (
                <audio controls preload="none" src={call.recordingUrl} className="w-full h-8" />
              )}
              {/* The summary, key points and transcript are MACHINE-WRITTEN from
                  the audio. Unlabelled they read as a record of what was said —
                  the same fabrication risk the rest of this drawer is built to
                  avoid. Shown once, above the generated block, never per line. */}
              {hasGenerated && (
                <div className="text-[10.5px] text-gray-400">AI-generated from the recording — may be wrong</div>
              )}
              {call.summary && <div className="text-[11px] text-gray-700 leading-snug">{call.summary}</div>}
              {call.keyPoints.length > 0 && (
                <ul className="text-[11px] text-gray-600 list-disc pl-4 space-y-0.5">
                  {call.keyPoints.map((k, i) => (
                    <li key={i}>{k}</li>
                  ))}
                </ul>
              )}
              {call.transcript && (
                <div className="text-[11px] text-gray-600 leading-snug whitespace-pre-wrap max-h-40 overflow-y-auto">
                  {call.transcript}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Honest, and quiet: today NO call carries a recording, so this is the
           normal case, not a fault. WhatsApp says why — its media is a hard wall. */
        <div className="mt-1 text-[11px] text-gray-400">
          {call.isWhatsApp ? "No recording — WhatsApp calls are end-to-end encrypted" : "No recording"}
        </div>
      )}
    </div>
  );
}

export function NumberCallHistoryDrawer({
  number,
  contactName,
  sharedOwners,
  onClose,
  onOpenThread,
  messagesOverride,
}: {
  /** The number to show. The drawer is closed by rendering it as null. */
  number: string;
  /** Who this number is known to be, when the caller knows. Never guessed here. */
  contactName?: string | null;
  /** This number belongs to more than one contact — an office switchboard, a
   *  shared mobile. The list aggregates every owner's calls, so naming one of
   *  them would be wrong; saying "not linked to a contact" would be wrong too. */
  sharedOwners?: boolean;
  onClose: () => void;
  onOpenThread?: (conversationId: string) => void;
  /** Preview harness ONLY (/preview/number-calls): render against supplied calls
   *  instead of reading the database, so the list itself can be checked without
   *  a signed-in session. Never passed by the app. */
  messagesOverride?: ReadonlyArray<Message>;
}) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  /* The read is narrowed to THIS number, so its cap now means "this one line has
     more than a thousand calls" rather than "the log is busy" — vanishingly
     rare, and still carried to the screen rather than silently trimmed. */
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { session } = useAuth();
  /* The read is BOOK-SCOPED (official → blue only), and the 1-2-1-2 switch stays
     live under this overlay. Sampling the mode once when the load starts would
     leave red-book calls sitting on an official screen after a flip — the exact
     leak the scope was added to close — and an official→red flip would keep
     showing a blue-only list as if it were the whole history. Subscribing makes
     the mode a dependency of the load, so a flip refetches. */
  const official = useOfficialMode();
  /* Row-level security answers an unauthenticated read with an EMPTY LIST, not an
     error. Rendering that as "no calls logged" would be a false empty — the same
     RLS-blinded trap that has cost this project a session before. So a signed-out
     read is never attempted, and never reported as a count. */
  const signedOut = !messagesOverride && supabaseConfigured() && !session;

  /* Bumped on every load. A flip mid-flight starts a second read while the
     first is still in the air, and the loser must not paint: without this the
     older, wrong-book response could land last and overwrite the right one. */
  const runIdRef = useRef(0);

  const load = useCallback(async () => {
    const runId = ++runIdRef.current;
    const stale = () => runId !== runIdRef.current;
    setLoading(true);
    setError(null);
    try {
      if (messagesOverride) {
        setMessages([...messagesOverride]);
        /* The harness supplies the whole set — clear any cap left by a previous
           real read, or the sample renders a truncation it doesn't have. */
        setTruncated(false);
        return;
      }
      if (!supabaseConfigured()) {
        setError("Not connected");
        setMessages(null);
        return;
      }
      /* Signed-out is refused BEFORE the read, not reported as a count — RLS
         answers an unauthenticated read with an empty list, and rendering that
         as "no calls logged" is the false empty this drawer exists to avoid. */
      if (!session) {
        setMessages(null);
        return;
      }
      const page = await fetchCallMessagesForNumber(number);
      if (stale()) return;
      setMessages(page.messages as unknown as Message[]);
      setTruncated(page.truncated);
    } catch (e) {
      /* An error must NEVER fall through to an empty list — "no calls" would be
         a claim we can't make when the read failed. */
      if (stale()) return;
      setError(e instanceof Error ? e.message : "Couldn't load the call history");
      setMessages(null);
    } finally {
      if (!stale()) setLoading(false);
    }
    /* `official` is not read in here — fetchCallMessagesForNumber samples the
       mode itself — but it MUST stay a dependency: it is what makes a book flip
       refetch instead of leaving the previous book's calls on screen. */
  }, [number, session, messagesOverride, official]);

  useEffect(() => {
    void load();
  }, [load]);

  /* Escape closes the TOP overlay only. This drawer now opens from inside the
     contact drawer, which has its own window-level Escape handler — bubbling
     let one keypress close both, so the operator lost the whole contact card
     when they meant to step back one level. Capture runs before those bubble
     handlers, and stopping immediate propagation keeps the parent shut. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const history: NumberCallHistory | null = useMemo(
    () => (messages ? callsForNumber(messages, number, { complete: !truncated }) : null),
    [messages, number, truncated],
  );

  const body = (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/20" onClick={onClose} />
      <div className="relative w-[420px] max-w-full h-full bg-white border-l border-gray-200 shadow-xl flex flex-col animate-[slideIn_.18s_ease-out]">
        <div className="flex items-center justify-between px-4 h-12 border-b border-gray-200 shrink-0">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-gray-800 truncate tabular-nums">{number}</div>
            <div className="text-[11px] text-gray-500 truncate">
              {contactName ? contactName : sharedOwners ? "Shared by several contacts" : "Not linked to a contact"}
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 inline-flex items-center justify-center rounded-md text-gray-400 hover:bg-gray-50 hover:text-gray-600 shrink-0"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {loading && !signedOut && <div className="text-[12px] text-gray-500">Loading calls…</div>}

          {signedOut && (
            /* Honest about WHY there is nothing, rather than showing a zero the
               database never actually confirmed. */
            <div className="text-[12px] text-gray-600">
              Sign in to see this number&apos;s calls.
              <div className="mt-0.5 text-[11px] text-gray-500">
                Call history is only readable while signed in — this is not a count of zero.
              </div>
            </div>
          )}

          {!loading && !signedOut && error && (
            <div className="border border-gray-200 rounded-md px-3 py-3">
              <div className="text-[12px] text-gray-700">Couldn&apos;t load this number&apos;s calls.</div>
              <div className="mt-0.5 text-[11px] text-gray-500">{error}</div>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-2 text-[11px] px-2 py-1 border border-gray-200 rounded text-gray-700 hover:bg-gray-50"
              >
                Try again
              </button>
            </div>
          )}

          {!loading && !signedOut && !error && history && (
            <>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-600">
                <span className="tabular-nums">
                  {history.complete ? "" : "at least "}
                  {history.counts.total} calls
                </span>
                <span className="tabular-nums">{history.counts.answered} answered</span>
                <span className="tabular-nums">{history.counts.missed} missed</span>
                {history.counts.outbound > 0 && (
                  <span className="tabular-nums">{history.counts.outbound} outgoing</span>
                )}
              </div>

              {/* The read hit its cap — this one line has more calls than a
                  single read returns. The counts are then a floor, and printing
                  them as fact would be the false-certainty this surface ends. */}
              {!history.complete && (
                <div className="text-[11px] text-amber-700">
                  Only this number&apos;s {CALL_HISTORY_FETCH_CAP} most recent calls were read —
                  anything older isn&apos;t counted here.
                </div>
              )}

              {/* The split this surface heals — say it plainly when it applies. */}
              {history.conversationIds.length > 1 && (
                <div className="text-[11px] text-gray-500">
                  Spread across {history.conversationIds.length} chats — shown together here.
                </div>
              )}

              {history.counts.total === 0 ? (
                <div className="text-[12px] text-gray-500">
                  {history.complete
                    ? "No calls logged for this number yet."
                    : `Nothing matched in this number's ${CALL_HISTORY_FETCH_CAP} most recent calls — older ones weren't read.`}
                </div>
              ) : (
                <div className="space-y-2">
                  {history.calls.map((c) => (
                    <CallRow key={c.messageId} call={c} onOpenThread={onOpenThread} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {/* The slide itself. `slideIn` is not a global keyframe — every drawer in
          the repo carries its own definition (Contacts, Duplicates, Jewels,
          Cockpit, Site, Carats, Desk), and without this the drawer just popped
          in. Same 16px/.4-opacity curve as the other Desk drawers. */}
      <style>{`@keyframes slideIn { from { transform: translateX(16px); opacity: .4 } to { transform: translateX(0); opacity: 1 } }`}</style>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(body, document.body);
}

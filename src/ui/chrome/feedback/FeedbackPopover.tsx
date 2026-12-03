"use client";

/* ═══ FeedbackPopover — inline comment composer ═══

   Renders only when there's an active pin draft. Auto-positioned next to
   the clicked element (right side preferred, falls back to left or above
   if the right side would clip the viewport).

   Body:
     - Header bar: "📍 New pin · {screenLabel}" + close (×)
     - Selector preview (truncated, hover for full)
     - Textarea (5 rows, autofocused, accepts both typed input and live
       SpeechRecognition transcript)
     - Footer: 🎤 Record / 🛑 Stop button on the left, Cancel + Save on the right
     - Speech error displayed below textarea if any

   Voice flow:
     - Click 🎤 → useSpeechRecognition.start() → mic activates,
       transcript fills as the user speaks (interim + final).
     - Click 🛑 → stop, transcript editable.
     - Save uses whatever's currently in the textarea (so manual edits stick).

   Dark mode: Tailwind v4 CSS variable inversion handles gray + white
   automatically (see globals.css). NO `dark:` variants needed for those. */

import { useEffect, useMemo, useRef, useState } from "react";
import { useFeedback } from "./FeedbackProvider";
import { useSpeechRecognition } from "./useSpeechRecognition";

const POP_W = 360;
const POP_MIN_H = 240;
const POP_MAX_H = 360;
const POP_MARGIN = 12;
const VIEWPORT_GUARD = 8;

type PopoverPosition = { left: number; top: number };

/** Compute a viewport-safe popover position next to the clicked element.
    Prefers right, falls back to left, then above, then viewport-clamped. */
function computePosition(rect: {
  x: number;
  y: number;
  width: number;
  height: number;
}): PopoverPosition {
  if (typeof window === "undefined") return { left: 0, top: 0 };
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  /* Try: right of element. */
  let left = rect.x + rect.width + POP_MARGIN;
  let top = rect.y;

  if (left + POP_W > vw - VIEWPORT_GUARD) {
    /* Try: left of element. */
    left = rect.x - POP_W - POP_MARGIN;
  }
  if (left < VIEWPORT_GUARD) {
    /* Try: above the element. */
    left = Math.max(VIEWPORT_GUARD, Math.min(rect.x, vw - POP_W - VIEWPORT_GUARD));
    top = rect.y - POP_MIN_H - POP_MARGIN;
  }

  /* Final: clamp to viewport. */
  if (top < VIEWPORT_GUARD) top = VIEWPORT_GUARD;
  if (top + POP_MIN_H > vh - VIEWPORT_GUARD) {
    top = Math.max(VIEWPORT_GUARD, vh - POP_MIN_H - VIEWPORT_GUARD);
  }
  if (left < VIEWPORT_GUARD) left = VIEWPORT_GUARD;
  if (left + POP_W > vw - VIEWPORT_GUARD) {
    left = vw - POP_W - VIEWPORT_GUARD;
  }

  return { left, top };
}

export function FeedbackPopover() {
  const {
    activePinDraft,
    cancelPinDraft,
    savePinDraft,
    language,
    nextSeq,
    pendingDuplicate,
    resolvePendingDuplicate,
  } = useFeedback();
  const speech = useSpeechRecognition(language);
  const [text, setText] = useState<string>("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  /* When a new draft starts, reset the textarea + speech state. */
  useEffect(() => {
    if (activePinDraft) {
      setText("");
      speech.reset();
      /* Autofocus textarea on next paint so typing works immediately. */
      const id = window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 30);
      return () => window.clearTimeout(id);
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [activePinDraft]);

  /* Sync speech transcript into the textarea while listening. We respect
     manual edits: when the user types after speaking, the typed version
     becomes the source of truth and further interim updates append. */
  useEffect(() => {
    if (!activePinDraft) return;
    if (!speech.isListening && !speech.transcript) return;
    /* When listening, show committed transcript + interim hypothesis. */
    const combined = (speech.transcript + " " + speech.interim).trim();
    if (combined) {
      setText(combined);
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [speech.transcript, speech.interim, speech.isListening]);

  const position = useMemo(() => {
    if (!activePinDraft) return null;
    return computePosition(activePinDraft.elementRect);
  }, [activePinDraft]);

  if (!activePinDraft || !position) return null;

  const handleSave = () => {
    const finalText = text.trim();
    if (!finalText) return;
    if (speech.isListening) speech.stop();
    savePinDraft(finalText);
    setText("");
    speech.reset();
  };

  const handleCancel = () => {
    if (speech.isListening) speech.stop();
    cancelPinDraft();
    setText("");
    speech.reset();
  };

  const toggleMic = () => {
    if (speech.isListening) {
      speech.stop();
    } else {
      /* Starting fresh — clear the textarea + previous transcript so we
         don't double-append. The user can still cancel and re-record. */
      speech.reset();
      setText("");
      speech.start();
    }
  };

  /* Stop key bubbling so Esc inside the textarea does NOT fire the
     overlay's pin-mode-exit handler (overlay is unmounted by now anyway,
     but defensive in case the overlay is recreated mid-draft). */
  const onKeyDownTextarea = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      handleCancel();
    }
    /* Cmd/Ctrl + Enter saves */
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSave();
    }
  };

  return (
    <div
      data-feedback-ui="popover"
      role="dialog"
      aria-label="New feedback pin"
      className="fixed bg-white border border-gray-200 rounded-lg shadow-2xl flex flex-col"
      style={{
        left: position.left,
        top: position.top,
        width: POP_W,
        maxHeight: POP_MAX_H,
        zIndex: 9100,
        animation: "feedbackPopIn .15s ease-out",
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <style>{`@keyframes feedbackPopIn { from { transform: translateY(-4px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }`}</style>

      {/* Header — switches to "Similar pin found" when dedupe fires */}
      <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between shrink-0">
        <div className="text-[11px] font-semibold text-gray-700 truncate">
          {pendingDuplicate ? (
            <>⚠ Similar pin found</>
          ) : (
            <>📍 New pin <span className="tabular-nums text-gray-500">#{nextSeq}</span> · {activePinDraft.screenLabel}</>
          )}
        </div>
        <button
          type="button"
          onClick={handleCancel}
          aria-label="Cancel pin"
          data-feedback-ui="popover-close"
          className="text-gray-400 hover:text-gray-700 text-[16px] leading-none w-5 h-5 flex items-center justify-center rounded hover:bg-gray-50"
        >
          ×
        </button>
      </div>

      {pendingDuplicate ? (
        /* Duplicate-confirmation view — replaces the textarea / save row
           when savePinDraft detected a similar live pin. User picks
           "Use existing" (focuses the matching pin in the drawer) or
           "Save as new" (commits the draft anyway). */
        <div className="p-3 flex flex-col gap-3">
          <div className="text-[11px] text-gray-600 leading-snug">
            This looks like an existing pin on{" "}
            <span className="font-medium">
              {pendingDuplicate.existing.screenLabel ??
                pendingDuplicate.existing.screenId}
            </span>
            :
          </div>
          <div className="rounded border border-amber-200 bg-amber-50/60 px-3 py-2">
            <div className="flex items-center gap-2 mb-1.5">
              <span className="inline-flex items-center justify-center text-[10px] font-semibold rounded-full w-5 h-5 bg-amber-200 text-amber-900">
                {pendingDuplicate.existing.seq}
              </span>
              <span className="text-[10px] uppercase tracking-wider text-amber-800 font-semibold">
                Already pinned
              </span>
            </div>
            <div className="text-[12px] text-gray-800 leading-snug">
              "{pendingDuplicate.existing.transcript.length > 140
                ? pendingDuplicate.existing.transcript.slice(0, 137) + "…"
                : pendingDuplicate.existing.transcript}"
            </div>
          </div>
          <div className="text-[11px] text-gray-500 leading-snug italic">
            Your draft: "{pendingDuplicate.draftTranscript.length > 100
              ? pendingDuplicate.draftTranscript.slice(0, 97) + "…"
              : pendingDuplicate.draftTranscript}"
          </div>
          <div className="flex items-center justify-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => resolvePendingDuplicate(false)}
              data-feedback-ui="popover-save-anyway"
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 leading-none"
            >
              Save as new pin
            </button>
            <button
              type="button"
              onClick={() => resolvePendingDuplicate(true)}
              data-feedback-ui="popover-use-existing"
              className="px-3 py-1 text-[11px] rounded-md bg-gray-900 text-white font-medium leading-none hover:bg-gray-800"
            >
              Use existing #{pendingDuplicate.existing.seq}
            </button>
          </div>
        </div>
      ) : (
        <></>
      )}

      {!pendingDuplicate && (
      <div className="p-3 flex flex-col gap-2">
        {/* Selector preview */}
        <div
          className="text-[9px] font-mono text-gray-400 truncate"
          title={activePinDraft.elementSelector}
        >
          {activePinDraft.elementSelector}
        </div>

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDownTextarea}
          rows={5}
          placeholder={
            speech.isSupported
              ? "Speak (🎤) or type your comment…"
              : "Type your comment…"
          }
          data-feedback-ui="popover-textarea"
          className="w-full px-2 py-1.5 text-[12px] border border-gray-200 rounded bg-white text-gray-900 resize-none focus:outline-none focus:border-gray-400 leading-snug"
        />

        {/* Speech error message */}
        {speech.error && (
          <div className="text-[10px] text-red-600 leading-tight">
            Mic error: {speech.error}
          </div>
        )}

        {/* Footer row */}
        <div className="flex items-center justify-between gap-2 pt-1">
          {speech.isSupported ? (
            <button
              type="button"
              onClick={toggleMic}
              data-feedback-ui="popover-mic"
              className={
                "px-2 py-1 text-[10px] rounded border font-medium leading-none transition-colors " +
                (speech.isListening
                  ? "border-red-400 bg-red-100 text-red-700 animate-pulse"
                  : "border-gray-200 hover:bg-gray-50 text-gray-600")
              }
            >
              {speech.isListening ? "🛑 Stop" : "🎤 Record"}
            </button>
          ) : (
            <span className="text-[9px] text-gray-400">
              Voice not supported in this browser
            </span>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCancel}
              data-feedback-ui="popover-cancel"
              className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 leading-none"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!text.trim()}
              data-feedback-ui="popover-save"
              className="px-3 py-1 text-[11px] rounded-md bg-gray-900 text-white font-medium leading-none disabled:bg-gray-200 disabled:text-gray-400"
            >
              Save Pin
            </button>
          </div>
        </div>

        {/* Hint footer */}
        <div className="text-[9px] text-gray-400 leading-tight pt-0.5">
          {speech.isListening
            ? "Listening… speak naturally, click 🛑 when done"
            : "⌘+Enter to save · Esc to cancel"}
        </div>
      </div>
      )}
    </div>
  );
}

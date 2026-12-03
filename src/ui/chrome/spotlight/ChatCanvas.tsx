"use client";

/* ═══ ChatCanvas — expanded chat mode inside Spotlight ═══
   SPRKS AI v5 · brief §3.2. Renders when Spotlight.mode === "chat".

   Layout:
   - Sticky top header (entity + screen label + close)
   - Scrollable thread (ChatBubble + attached ProposalCard per AI turn)
   - Sticky bottom input bar (file attach + mic + textarea + submit)

   Phase A: receives thread state + input handlers from Spotlight;
   doesn't own persistence (Phase E does). */

import { useEffect, useRef, useState } from "react";
import type { ChatMessage, AttachedFile, EntityId } from "@/logic/ai/chatTypes";
import { ChatBubble } from "@/ui/chrome/spotlight/ChatBubble";
import { ProposalCard } from "@/ui/chrome/spotlight/ProposalCard";
import { VoiceRecorder } from "@/ui/chrome/spotlight/VoiceRecorder";
import { SlashMenu } from "@/ui/chrome/spotlight/SlashMenu";
import { useSprksNavigate } from "@/ui/chrome/Chrome";

type ChatCanvasProps = {
  active: string;
  entity: EntityId;
  messages: ChatMessage[];
  inputValue: string;
  onInputChange: (v: string) => void;
  pendingFiles: AttachedFile[];
  onAttachFiles: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  onSubmit: () => void;
  /** Receives a recorded audio blob; Spotlight decides how to transcribe. */
  onVoiceSubmit: (blob: Blob, durationSec: number) => void;
  onClose: () => void;
  /** Fires when the user changes the proposed entity on a card. Phase A
   *  only logs — Phase C re-evaluates the proposal. */
  onChangeEntity?: (next: EntityId, messageId: string) => void;
  /** Waiting for an AI reply — show a spinner at the bottom. */
  isThinking?: boolean;
};

const ENTITY_LABEL: Record<EntityId, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

export function ChatCanvas({
  active,
  entity,
  messages,
  inputValue,
  onInputChange,
  pendingFiles,
  onAttachFiles,
  onRemoveFile,
  onSubmit,
  onVoiceSubmit,
  onClose,
  onChangeEntity,
  isThinking = false,
}: ChatCanvasProps) {
  const threadRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /* Cross-section jump for an AI answer's grounding chips (no-op outside <Chrome/>). */
  const navigate = useSprksNavigate();

  /* Slash menu — visible whenever the input starts with "/" and user
     has focus in the textarea. Dismissed by selection or Escape. */
  const [slashDismissed, setSlashDismissed] = useState(false);
  const showSlashMenu =
    inputValue.startsWith("/") && !slashDismissed && inputValue.indexOf(" ") === -1;
  useEffect(() => {
    /* Re-arm the menu whenever the user restarts with `/`. */
    if (!inputValue.startsWith("/")) setSlashDismissed(false);
  }, [inputValue]);

  const handleSlashSelect = (newValue: string, cursorOffset: number) => {
    onInputChange(newValue);
    setSlashDismissed(true);
    /* Restore focus + cursor after React commits the new value. */
    setTimeout(() => {
      const t = textareaRef.current;
      if (t) {
        t.focus();
        t.setSelectionRange(cursorOffset, cursorOffset);
      }
    }, 0);
  };

  /* Auto-scroll to bottom when a new message is added. */
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, isThinking]);

  /* Auto-resize textarea up to 4 lines */
  useEffect(() => {
    const t = textareaRef.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 96)}px`;
  }, [inputValue]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    /* ⌘↵ or Enter (without shift) submits. Stop propagation so the
       outer Spotlight keydown handler doesn't fire its compact-mode
       navigation on Enter (that'd navigate to a search result). */
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (canSubmit) onSubmit();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (canSubmit) onSubmit();
      return;
    }
    /* Arrow keys, Cmd+A, etc. stay inside the textarea — stop them
       from hitting Spotlight's focus-index handler. ESC bubbles up
       on purpose so ESC still closes the modal. */
    if (e.key !== "Escape") {
      e.stopPropagation();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length > 0) {
      e.preventDefault();
      onAttachFiles(files);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onAttachFiles(files);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const canSubmit = inputValue.trim().length > 0 || pendingFiles.length > 0;

  return (
    <div
      className="flex flex-col h-full bg-white rounded-lg overflow-hidden"
      onPaste={handlePaste}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
    >
      {/* Header — chat is entity-agnostic by default. Context chips
          appear only when the user explicitly scopes a turn (e.g.
          "on BR", "/on oj"). Proposal cards still show entity with a
          change-link when an action needs it. */}
      <div className="shrink-0 flex items-center gap-2 px-4 py-2.5 border-b border-gray-100">
        <span className="text-gray-500 text-[14px]">✦</span>
        <span className="text-[12px] font-semibold text-gray-900">SPRKS</span>
        <button
          onClick={onClose}
          className="ml-auto text-gray-300 hover:text-gray-600 transition-colors"
          aria-label="Close chat"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M3 3l8 8M11 3l-8 8" />
          </svg>
        </button>
      </div>

      {/* Thread */}
      <div
        ref={threadRef}
        className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-gray-50/30"
      >
        {messages.length === 0 && (
          <EmptyState />
        )}

        {messages.map((m) => (
          <div key={m.id} className="space-y-2">
            <ChatBubble message={m} />
            {m.role === "ai" && m.openTargets && m.openTargets.length > 0 && (
              <div className="flex justify-start pl-6 pr-12 gap-1.5 flex-wrap">
                {/* One chip per conversation — two hits in the same thread would
                    otherwise render twin chips landing on the same place. */}
                {[...new Map(m.openTargets.map((t) => [t.conversationId, t])).values()]
                  .slice(0, 2)
                  .map((t) => (
                    <button
                      key={`${t.conversationId}:${t.messageId ?? ""}`}
                      onClick={() => {
                        navigate({ kind: "conversation", id: t.conversationId });
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-gray-200 rounded-md text-[11px] text-gray-600 hover:border-gray-300 hover:text-gray-900 transition-colors"
                    >
                      <span className="truncate max-w-[180px]">
                        {t.label ? `Open ${t.label}` : "Open conversation"}
                      </span>
                      <span className="text-gray-400">→</span>
                    </button>
                  ))}
              </div>
            )}
            {m.proposal && (
              <div
                className={
                  m.role === "user" ? "flex justify-end pl-12" : "flex justify-start pl-6 pr-12"
                }
              >
                <ProposalCard
                  proposal={m.proposal}
                  onChangeEntity={(next) =>
                    onChangeEntity?.(next, m.id)
                  }
                />
              </div>
            )}
          </div>
        ))}

        {isThinking && (
          <div className="flex items-center gap-2 pl-6 text-[11px] text-gray-400">
            <span className="text-gray-400">✦</span>
            <ThinkingDots />
          </div>
        )}
      </div>

      {/* Input bar */}
      <div className="shrink-0 border-t border-gray-100 bg-white relative">
        {/* Slash command autocomplete (Phase B) */}
        {showSlashMenu && (
          <SlashMenu
            inputValue={inputValue}
            onSelect={handleSlashSelect}
            onDismiss={() => setSlashDismissed(true)}
          />
        )}

        {/* Pending file chips */}
        {pendingFiles.length > 0 && (
          <div className="px-3 pt-2 flex flex-wrap gap-1.5">
            {pendingFiles.map((f) => (
              <div
                key={f.id}
                className="flex items-center gap-1.5 px-2 py-1 bg-gray-100 rounded-md text-[11px] text-gray-700 max-w-[220px]"
              >
                <span className="truncate">{f.name}</span>
                <button
                  onClick={() => onRemoveFile(f.id)}
                  className="text-gray-400 hover:text-red-500 shrink-0"
                  aria-label={`Remove ${f.name}`}
                >
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M2 2l6 6M8 2l-6 6" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2 px-3 py-2.5">
          {/* Attach */}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-gray-400 hover:text-gray-700 hover:bg-gray-50 transition-colors"
            aria-label="Attach file"
            title="Attach file"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M9.5 7.5l-3 3a2 2 0 01-2.83-2.83l4.5-4.5a3 3 0 014.24 4.24L7 13" />
            </svg>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            accept="image/*,application/pdf"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length > 0) onAttachFiles(files);
              e.target.value = "";
            }}
          />

          {/* Voice */}
          <VoiceRecorder onSubmit={onVoiceSubmit} />

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder="Reply or drop another file…"
            className="flex-1 resize-none border-0 outline-none text-[13px] text-gray-800 placeholder-gray-400 bg-transparent min-h-[28px] py-1 leading-tight"
          />

          {/* Submit */}
          <button
            onClick={onSubmit}
            disabled={!canSubmit}
            className={
              "px-2.5 py-1.5 rounded-lg shrink-0 text-[11px] font-medium transition-colors flex items-center gap-1 " +
              (canSubmit
                ? "bg-gray-900 text-white hover:bg-gray-800"
                : "bg-gray-100 text-gray-400 cursor-not-allowed")
            }
            title="Submit · ⌘↵"
          >
            Send
            <span className="text-[9px] opacity-70">⌘↵</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Sub-components ─── */

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center py-12">
      <span className="text-gray-400 text-[28px] mb-3">✦</span>
      <div className="text-[13px] font-semibold text-gray-700 mb-2">
        Ask, type a command, or drop a file
      </div>
      <div className="text-[11px] text-gray-400 max-w-[380px] leading-relaxed">
        Drop cert PDFs to draft a purchase invoice · Paste an image for a visual match ·
        Type <code className="bg-gray-100 px-1 py-0.5 rounded text-[10px]">/create</code> for
        quick commands · Speak with the mic icon
      </div>
    </div>
  );
}

function ThinkingDots() {
  return (
    <span className="inline-flex gap-0.5 items-center">
      <style>{`
@keyframes dot-pulse{0%,80%,100%{opacity:.25}40%{opacity:1}}
.dot-1{animation:dot-pulse 1.2s ease-in-out infinite}
.dot-2{animation:dot-pulse 1.2s ease-in-out infinite .15s}
.dot-3{animation:dot-pulse 1.2s ease-in-out infinite .3s}
`}</style>
      <span className="dot-1">●</span>
      <span className="dot-2">●</span>
      <span className="dot-3">●</span>
    </span>
  );
}

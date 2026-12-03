"use client";

/* ═══ ChatBubble — single user or AI turn in the chat thread ═══
   SPRKS AI v5 · brief §3.2. User bubbles lean right with a subtle
   neutral fill; AI bubbles lean left with the violet ✦ accent + no
   fill (so proposal cards below them dominate visually). */

import type { ChatMessage } from "@/logic/ai/chatTypes";

type ChatBubbleProps = {
  message: ChatMessage;
};

export function ChatBubble({ message }: ChatBubbleProps) {
  const isUser = message.role === "user";

  return (
    <div
      className={
        "flex gap-2 " + (isUser ? "justify-end pl-12" : "justify-start pr-12")
      }
    >
      {!isUser && (
        <span className="text-gray-400 text-[14px] shrink-0 leading-none pt-0.5 select-none">
          ✦
        </span>
      )}

      <div className={"flex flex-col gap-1.5 min-w-0 " + (isUser ? "items-end" : "items-start")}>
        {/* Role label — tiny, only shows on first render, hidden by CSS later */}
        <span
          className={
            "text-[9px] font-semibold uppercase tracking-wider " +
            (isUser ? "text-gray-400" : "text-gray-600")
          }
        >
          {isUser ? "You" : "SPRKS"}
        </span>

        {/* Text body */}
        {message.text && (
          <div
            className={
              "text-[13px] leading-relaxed whitespace-pre-wrap max-w-[560px] " +
              (isUser
                ? "bg-gray-100 text-gray-900 rounded-lg px-3 py-2"
                : "text-gray-700")
            }
          >
            {message.text}
          </div>
        )}

        {/* Attached files — chips */}
        {message.files && message.files.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-0.5">
            {message.files.map((f) => (
              <div
                key={f.id}
                className="flex items-center gap-1.5 px-2 py-1 bg-white border border-gray-200 rounded-md text-[11px] text-gray-600 max-w-[200px]"
                title={f.name}
              >
                <FileIcon type={f.type} />
                <span className="truncate">{f.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* User avatar placeholder — no icon for now; whitespace keeps alignment */}
      {isUser && <span className="w-[14px] shrink-0" aria-hidden="true" />}
    </div>
  );
}

function FileIcon({ type }: { type: string }) {
  if (type.startsWith("image/")) {
    return (
      <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-blue-400 shrink-0">
        <rect x="1" y="2" width="12" height="10" rx="1" />
        <circle cx="5" cy="6" r="1" />
        <path d="M1 10l4-3 3 2 4-3" />
      </svg>
    );
  }
  if (type === "application/pdf") {
    return (
      <span className="text-[9px] font-bold text-red-400 shrink-0">PDF</span>
    );
  }
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-gray-400 shrink-0">
      <path d="M3 1h5l3 3v8a1 1 0 01-1 1H3a1 1 0 01-1-1V2a1 1 0 011-1z" />
    </svg>
  );
}

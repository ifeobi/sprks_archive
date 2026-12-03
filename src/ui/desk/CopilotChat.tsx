"use client";

/* Embedded copilot chat. Same /api/agent door as Ask SPRKS.
   Reads and retrieval run inside the agent loop. A write comes back
   as a proposal, and Approve in this thread is what runs it. */

import { useEffect, useRef, useState } from "react";
import { getCurrentUser } from "@/data/users";
import {
  approvedRunText,
  chatRequestMessages,
  normalizeChatEntity,
  parseAgentReply,
  type ChatTurn,
  type CopilotProposal,
} from "@/logic/ai/copilotChat";
import { saveThread } from "@/logic/ai/chatHistory";
import type { ChatMessage } from "@/logic/ai/chatTypes";
import { readOfficialMode } from "@/lib/mode/officialMode";

type Props = {
  /** Persisted thread label, e.g. "inbox" or "inquiry". */
  originScreen: string;
  /** Raw entity or brand tag. Normalized before the request. */
  entity: string | null | undefined;
  /** One line above the thread: who or what this chat is about. */
  contextLabel: string;
  /** Sent with the first user turn so the model knows the open record. */
  contextNote: string;
  /** Open inquiry, when this chat is sitting on one. */
  inquiryId?: string | null;
};

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function CopilotChat({
  originScreen,
  entity,
  contextLabel,
  contextNote,
  inquiryId,
}: Props) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const threadId = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const threadKey = `${originScreen}:${contextLabel}`;

  /* A different record gets a fresh thread. Mixing two contacts in one
     chat is worse than starting over. */
  useEffect(() => {
    setTurns([]);
    setDraft("");
    setThinking(false);
    threadId.current = null;
  }, [threadKey]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, thinking]);

  function remember(next: ChatTurn[]) {
    const messages: ChatMessage[] = next.map((m, i) => ({
      id: `${threadKey}-${i}`,
      role: m.role,
      text: m.proposal ? `${m.text}\n${m.proposal.label}` : m.text,
      createdAt: new Date().toISOString(),
    }));
    const saved = saveThread({
      id: threadId.current ?? undefined,
      messages,
      originScreen,
      title: contextLabel,
    });
    threadId.current = saved.id;
  }

  function agentBody(extra: Record<string, unknown>) {
    return {
      actingOperatorId: getCurrentUser().id,
      entity: normalizeChatEntity(entity),
      isBlue: readOfficialMode(),
      source: "chat" as const,
      inquiryId: inquiryId ?? null,
      ...extra,
    };
  }

  async function send() {
    const text = draft.trim();
    if (!text || thinking) return;
    const next: ChatTurn[] = [...turns, { role: "user", text }];
    setTurns(next);
    setDraft("");
    setThinking(true);
    const requestKey = uid("user");
    let reply: ChatTurn;
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          agentBody({
            messages: chatRequestMessages(next, contextNote),
            requestKey,
          }),
        ),
      });
      const data = await res.json();
      const parsed = parseAgentReply(data);
      reply = {
        role: "ai",
        text: parsed.text,
        proposal: parsed.proposal ? { ...parsed.proposal, status: "open" } : undefined,
      };
    } catch (err) {
      reply = {
        role: "ai",
        text: `Sprks AI is unreachable right now (${
          err instanceof Error ? err.message : String(err)
        }). Nothing was done.`,
      };
    }
    const withReply = [...next, reply];
    setTurns(withReply);
    setThinking(false);
    remember(withReply);
  }

  async function approve(index: number, proposal: CopilotProposal) {
    if (thinking || proposal.status !== "open" || proposal.reason === "kill-switch") return;
    setThinking(true);
    let outcome: ChatTurn;
    let status: CopilotProposal["status"] = "failed";
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          agentBody({
            runApproved: {
              capability: proposal.capability,
              input: proposal.input,
              key: `${threadKey}:${index}:${proposal.capability}`,
            },
          }),
        ),
      });
      const data = await res.json();
      const ran = approvedRunText(data);
      status = ran.ok ? "done" : "failed";
      outcome = { role: "ai", text: ran.text };
    } catch (err) {
      outcome = {
        role: "ai",
        text: `Couldn't run it: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.`,
      };
    }
    setTurns((prev) => {
      const marked = prev.map((turn, i) =>
        i === index && turn.proposal ? { ...turn, proposal: { ...turn.proposal, status } } : turn,
      );
      const withOutcome = [...marked, outcome];
      remember(withOutcome);
      return withOutcome;
    });
    setThinking(false);
  }

  function reject(index: number) {
    setTurns((prev) => {
      const marked = prev.map((turn, i) =>
        i === index && turn.proposal
          ? { ...turn, proposal: { ...turn.proposal, status: "rejected" as const } }
          : turn,
      );
      remember(marked);
      return marked;
    });
  }

  return (
    <div className="shrink-0 border-t border-gray-200 bg-white flex flex-col min-h-[220px] max-h-[46%]">
      <div className="px-3 pt-2 pb-1 flex items-baseline justify-between gap-2">
        <div className="text-[11px] font-semibold text-gray-900">Chat</div>
        <div className="text-[9px] text-gray-400 truncate" title={contextLabel}>
          {contextLabel}
        </div>
      </div>
      <div
        ref={scroller}
        className="flex-1 overflow-y-auto px-3 py-1 space-y-1.5"
        aria-live="polite"
      >
        {turns.length === 0 && !thinking && (
          <p className="text-[10.5px] text-gray-500 leading-snug">
            Ask in plain language. Lookups run here. A change waits for Approve in this chat.
          </p>
        )}
        {turns.map((m, i) => (
          <div key={`${threadKey}-${i}`} className={m.role === "user" ? "ml-6" : "mr-2"}>
            <div
              className={
                m.role === "user"
                  ? "rounded-md bg-gray-900 text-white px-2 py-1 text-[11px] leading-snug whitespace-pre-wrap"
                  : "rounded-md bg-gray-50 border border-gray-200 text-gray-800 px-2 py-1 text-[11px] leading-snug whitespace-pre-wrap"
              }
            >
              {m.text}
            </div>
            {m.proposal && (
              <div className="mt-1 rounded-md border border-gray-200 bg-white px-2 py-1.5">
                <div className="text-[11px] font-medium text-gray-900">{m.proposal.label}</div>
                <div className="text-[9px] text-gray-400 mt-0.5">
                  {m.proposal.status === "open" && m.proposal.reason === "kill-switch" && "Kill switch is on. This will not run."}
                  {m.proposal.status === "open" && m.proposal.reason === "red-zone" && "Sensitive change. Approve to run it."}
                  {m.proposal.status === "open" && m.proposal.reason === "copilot-stage" && "Approve to run this."}
                  {m.proposal.status === "done" && "Ran."}
                  {m.proposal.status === "failed" && "Did not run."}
                  {m.proposal.status === "rejected" && "Dismissed."}
                </div>
                {m.proposal.status === "open" && (
                  <div className="mt-1.5 flex gap-1">
                    {m.proposal.reason !== "kill-switch" && (
                      <button
                        type="button"
                        disabled={thinking}
                        onClick={() => void approve(i, m.proposal as CopilotProposal)}
                        className="text-[10px] font-medium px-2 py-0.5 rounded bg-gray-900 text-white disabled:opacity-40"
                      >
                        {m.proposal.redZone ? "Approve & run" : "Approve"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={thinking}
                      onClick={() => reject(i)}
                      className="text-[10px] px-2 py-0.5 rounded border border-gray-200 text-gray-600 disabled:opacity-40"
                    >
                      {m.proposal.reason === "kill-switch" ? "Dismiss" : "Reject"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
        {thinking && (
          <div className="text-[10px] text-gray-400 italic">Working…</div>
        )}
      </div>
      <form
        className="px-2 pb-2 pt-1 flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label className="sr-only" htmlFor={`copilot-chat-${originScreen}`}>
          Message the copilot
        </label>
        <input
          id={`copilot-chat-${originScreen}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask or tell the copilot what to do"
          disabled={thinking}
          className="flex-1 min-w-0 text-[12px] border border-gray-200 rounded px-2 py-1.5 outline-none focus:border-gray-400 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={thinking || draft.trim().length === 0}
          className="text-[11px] font-medium px-2.5 rounded bg-gray-900 text-white disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  );
}

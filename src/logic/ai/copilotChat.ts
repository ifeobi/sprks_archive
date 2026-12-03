/* Embedded copilot chat helpers.
   The thread is the agent: reads and retrieval run in the loop, and a
   write comes back as a proposal the operator approves in this same chat. */

export type ChatEntity = "br" | "oj" | "gd";

/** Book the chat against a legal entity. Brand tags AA/AJ/HD sit on SampleJewelryCo. */
export function normalizeChatEntity(raw: string | null | undefined): ChatEntity {
  const e = (raw ?? "").trim().toLowerCase();
  if (e === "oj" || e === "aa" || e === "aj" || e === "hd") return "oj";
  if (e === "gd") return "gd";
  return "br";
}

export type ProposalReason = "red-zone" | "copilot-stage" | "kill-switch";

/** A write the loop refused to run until this chat approves it. */
export type CopilotProposal = {
  capability: string;
  label: string;
  input: Record<string, unknown>;
  reason: ProposalReason;
  redZone: boolean;
  status: "open" | "done" | "rejected" | "failed";
};

export type ChatTurn = {
  role: "user" | "ai";
  text: string;
  proposal?: CopilotProposal;
};

/** History for /api/agent. Context is attached to the first user turn only,
    so later replies stay the operator's own words. */
export function chatRequestMessages(
  history: ChatTurn[],
  contextNote: string,
): { role: "user" | "assistant"; content: string }[] {
  let noted = false;
  return history
    .filter((m) => m.text.trim().length > 0)
    .map((m) => {
      const role = m.role === "user" ? ("user" as const) : ("assistant" as const);
      if (role === "user" && !noted && contextNote.trim()) {
        noted = true;
        return { role, content: `${contextNote.trim()}\n\n${m.text}` };
      }
      return { role, content: m.text };
    });
}

const PROPOSAL_REASONS = new Set<ProposalReason>([
  "red-zone",
  "copilot-stage",
  "kill-switch",
]);

export type ParsedAgentReply = {
  text: string;
  proposal?: Omit<CopilotProposal, "status">;
};

/** Turn an /api/agent JSON body into a chat turn. An answer already includes
    tool and retrieval results. A proposal is kept so the chat can run it. */
export function parseAgentReply(data: unknown): ParsedAgentReply {
  if (!data || typeof data !== "object") {
    return { text: "Sprks AI couldn't complete that. Nothing was done." };
  }
  const d = data as {
    ok?: boolean;
    kind?: string;
    text?: string;
    error?: string;
    proposed?: {
      capability?: unknown;
      label?: unknown;
      input?: unknown;
      reason?: unknown;
      redZone?: unknown;
    };
  };
  if (d.ok && d.kind === "answer") {
    return { text: (d.text && d.text.trim()) || "(no response)" };
  }
  if (d.ok && d.kind === "proposal" && d.proposed) {
    const capability =
      typeof d.proposed.capability === "string" ? d.proposed.capability.trim() : "";
    const label =
      typeof d.proposed.label === "string" && d.proposed.label.trim()
        ? d.proposed.label.trim()
        : capability;
    const reason = PROPOSAL_REASONS.has(d.proposed.reason as ProposalReason)
      ? (d.proposed.reason as ProposalReason)
      : "copilot-stage";
    const input =
      d.proposed.input &&
      typeof d.proposed.input === "object" &&
      !Array.isArray(d.proposed.input)
        ? (d.proposed.input as Record<string, unknown>)
        : {};
    if (!capability) {
      return {
        text:
          (d.text && d.text.trim()) ||
          "Sprks AI proposed an action it could not name. Nothing ran.",
      };
    }
    return {
      text: (d.text && d.text.trim()) || "Approve to run this.",
      proposal: {
        capability,
        label: label || capability,
        input,
        reason,
        redZone: Boolean(d.proposed.redZone),
      },
    };
  }
  return {
    text:
      (typeof d.error === "string" && d.error.trim()) ||
      "Sprks AI couldn't complete that. Nothing was done.",
  };
}

/** Wording after the operator approves a proposal and /api/agent runs it. */
export function approvedRunText(data: unknown): { ok: boolean; text: string } {
  if (!data || typeof data !== "object") {
    return { ok: false, text: "Couldn't run it. Nothing was changed." };
  }
  const d = data as {
    ok?: boolean;
    error?: string;
    result?: { ok?: boolean; summary?: string; error?: string };
  };
  const ran = Boolean(d.ok && d.result && d.result.ok);
  if (ran) {
    return { ok: true, text: `Done — ${d.result?.summary ?? "action completed."}` };
  }
  const why = (d.result && d.result.error) || d.error || "unknown error";
  return { ok: false, text: `Couldn't run it: ${why}. Nothing was changed.` };
}

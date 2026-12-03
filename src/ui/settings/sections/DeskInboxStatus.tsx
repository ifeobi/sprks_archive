"use client";

/* ═══ DeskInboxStatus — status tone reference for the Inbox ═════════════
   Shown in the Desk settings drawer under the "Inbox" tab when the user
   is on the `inbox` screen. Non-configurable — this is a READ-ONLY
   reference card. The full spec lives in src/docs/STATUS_SEMANTICS.md.

   Purpose: when Ben (or any future user) doesn't understand "why is
   this timestamp orange and that one gray," they open settings and see
   exactly what triggers each tone. Kills the need to context-switch
   into source code or reference docs. */

import type { StatusTone } from "@/ui/tokens";
import { statusTextClass } from "@/ui/tokens";
import { INBOX_TONE_HINT } from "@/data/status";

type Row = {
  tone: StatusTone;
  label: string;
  trigger: string;
  example: string;
  detail: string;
};

/* Keep the order consistent with severity: loud → quiet. */
const ROWS: Row[] = [
  {
    tone: "red",
    label: "Red",
    trigger: "WhatsApp 24-hour reply window is closing",
    example: "17m",
    detail:
      "You have a live WA conversation and the free-form reply window is about to expire. Reply before it closes or you drop back to template-only outbound (a real deliverability hit).",
  },
  {
    tone: "orange",
    label: "Orange",
    trigger: "Follow-up overdue — you've ghosted the client",
    example: "4d",
    detail:
      "You replied last, then the client replied, and nothing from your side since. The ball is in your court and you've let it sit longer than the threshold.",
  },
  {
    tone: "amber",
    label: "Amber",
    trigger: "New inbound, or AI draft ready for review",
    example: "1h",
    detail:
      "Either a new message just came in from the client, or an AI draft is sitting in the Copilot rail waiting for your edit + send. Most of the Needs-action bucket lives here by default.",
  },
  {
    tone: "emerald",
    label: "Quiet — handled",
    trigger: "In Needs-action but nothing urgent",
    example: "2d",
    detail:
      "Conversation is active and healthy — no overdue follow-up, no expiring window, no fresh inbound. The timestamp sits at the muted gray baseline so the eye skips it.",
  },
  {
    tone: "gray",
    label: "Quiet — archived",
    trigger: "Done / Snoozed / Noise bucket, or conversation closed",
    example: "3w",
    detail:
      "Conversation has been explicitly moved out of Needs-action (you snoozed it, closed it, or marked it noise). The timestamp stays muted because no action is expected.",
  },
];

export function DeskInboxStatus() {
  return (
    <div className="space-y-5">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        The Inbox timestamp is the status anchor — its colour + weight
        tell you why a row needs (or doesn&rsquo;t need) your attention.
        These mappings are hard-wired today; editing them lives in a
        later build.
      </div>

      {/* Legend table */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="grid grid-cols-[120px_1fr_120px] gap-3 px-3 py-2 bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider border-b border-gray-100">
          <span>Tone</span>
          <span>Triggered when…</span>
          <span>How it looks</span>
        </div>
        {ROWS.map((r) => (
          <ToneRow key={r.tone} row={r} />
        ))}
      </div>

      {/* How it stacks */}
      <section className="space-y-2">
        <div className="text-[12px] font-semibold text-gray-800">
          Collision precedence
        </div>
        <div className="text-[11px] text-gray-500 leading-relaxed">
          When a conversation triggers more than one tone at once,
          severity wins. A conversation with both an overdue follow-up
          AND a closing WhatsApp window renders <strong>red</strong> —
          the louder signal. Full order:{" "}
          <span className="font-mono text-[10.5px] text-gray-600">
            red &gt; orange &gt; amber &gt; emerald &gt; gray
          </span>
          .
        </div>
      </section>

      {/* What's next to the timestamp */}
      <section className="space-y-2">
        <div className="text-[12px] font-semibold text-gray-800">
          What the other row signals mean
        </div>
        <ul className="text-[11px] text-gray-500 leading-relaxed list-disc pl-5 space-y-1">
          <li>
            <strong>Blue dot next to the name</strong> — unread inbound
            (separate from status tone). Scopes to Inbox only.
          </li>
          <li>
            <strong>Entity-tinted avatar background</strong> — BR
            emerald, OJ blue, GD orange. Entity, never status.
          </li>
          <li>
            <strong>VIP / Prov chips</strong> — identity tags on the
            contact, orthogonal to conversation state.
          </li>
          <li>
            <strong>✦ violet glyph</strong> — AI drafts waiting. Counts
            show how many.
          </li>
        </ul>
      </section>

      {/* Pointer to the canonical spec */}
      <div className="text-[10px] text-gray-400 leading-relaxed">
        Full cross-section reference in{" "}
        <code className="bg-gray-100 px-1 rounded text-[10px]">
          src/docs/STATUS_SEMANTICS.md
        </code>
        . Mapping lives in{" "}
        <code className="bg-gray-100 px-1 rounded text-[10px]">
          src/data/status/inbox.ts
        </code>
        .
      </div>
    </div>
  );
}

function ToneRow({ row }: { row: Row }) {
  const isAttention =
    row.tone === "red" ||
    row.tone === "amber" ||
    row.tone === "orange" ||
    row.tone === "incident";
  return (
    <div className="grid grid-cols-[120px_1fr_120px] gap-3 px-3 py-3 border-b border-gray-100 last:border-b-0 items-start">
      {/* Tone label */}
      <div className="flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{
            background:
              row.tone === "red"
                ? "#ef4444"
                : row.tone === "orange"
                  ? "#fb923c"
                  : row.tone === "amber"
                    ? "#f59e0b"
                    : row.tone === "emerald"
                      ? "#10b981"
                      : "#9ca3af",
          }}
        />
        <span className="text-[11px] font-semibold text-gray-800">
          {row.label}
        </span>
      </div>
      {/* Trigger + detail */}
      <div>
        <div className="text-[11.5px] text-gray-800">{row.trigger}</div>
        <div className="text-[10.5px] text-gray-500 mt-0.5 leading-relaxed">
          {row.detail}
        </div>
        {INBOX_TONE_HINT[row.tone] && (
          <div className="text-[9.5px] text-gray-400 mt-1 italic">
            Tooltip: &ldquo;{INBOX_TONE_HINT[row.tone]}&rdquo;
          </div>
        )}
      </div>
      {/* Preview */}
      <div className="flex items-center justify-end">
        <span
          className={`tabular-nums ${statusTextClass[row.tone]} ${
            isAttention
              ? "text-[12px] font-semibold"
              : "text-[11px] font-medium"
          }`}
        >
          {row.example}
        </span>
      </div>
    </div>
  );
}

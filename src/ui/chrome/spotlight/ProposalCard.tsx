"use client";

/* ═══ ProposalCard — AI action preview inside the chat thread ═══
   SPRKS AI v5 · brief §9. Three variants:
   - "answer": inline informational response (markdown-ish body)
   - "proposal": preview + action buttons, always shows entity + amount
   - "clarify": disambiguation with multiple-choice buttons

   Review-gate rule (brief §9.2): destructive proposals render `[Open in form]`
   only — never `[Accept as-is]` / `[Delete now]`. Enforced by the caller;
   the card renders whatever actions it's given. */

import type { Proposal, EntityId } from "@/logic/ai/chatTypes";

type ProposalCardProps = {
  proposal: Proposal;
  /** Fired when the user clicks a change-entity link inside the card. */
  onChangeEntity?: (next: EntityId) => void;
};

const ENTITY_LABEL: Record<EntityId, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

const ENTITY_SHORT: Record<EntityId, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

export function ProposalCard({ proposal, onChangeEntity }: ProposalCardProps) {
  const { kind } = proposal;

  /* Card background + border tint by kind — the Kind badge inside the
     card carries the label, so the card itself just needs a subtle
     family hue (no left stripe). 2026-04-23 stripe removal. */
  const accent =
    kind === "answer"
      ? "border-gray-200 bg-gray-50/40"
      : kind === "clarify"
        ? "border-amber-200 bg-amber-50/30"
        : "border-gray-200 bg-gray-50";

  return (
    <div
      className={
        "rounded-lg border px-3.5 py-3 max-w-[620px] " +
        accent
      }
    >
      {/* Header row — kind badge + title */}
      <div className="flex items-center gap-2 mb-1.5">
        <span
          className={
            "text-[9px] font-bold uppercase tracking-wider px-1.5 py-0 rounded " +
            (kind === "answer"
              ? "bg-gray-200 text-gray-600"
              : kind === "clarify"
                ? "bg-amber-100 text-amber-800"
                : "bg-gray-100 text-gray-700")
          }
        >
          {kind}
        </span>
        {proposal.title && (
          <span className="text-[13px] font-semibold text-gray-900 truncate">
            {proposal.title}
          </span>
        )}
      </div>

      {/* Body — markdown-lite: bold via **, newlines preserved */}
      {proposal.body && (
        <div className="text-[12.5px] text-gray-700 leading-relaxed whitespace-pre-wrap">
          {renderLiteMarkdown(proposal.body)}
        </div>
      )}

      {/* Entity + amount — always shown on proposals per review-gate rules */}
      {kind === "proposal" && (proposal.entity || proposal.amount) && (
        <div className="mt-2.5 flex items-center gap-3 text-[11px]">
          {proposal.entity && (
            <div className="flex items-center gap-1.5">
              <span className="text-gray-400">Entity:</span>
              <span className="font-semibold text-gray-800">
                {ENTITY_SHORT[proposal.entity]}
              </span>
              {proposal.entityChangeable && onChangeEntity && (
                <EntityChangePopover
                  current={proposal.entity}
                  onChange={onChangeEntity}
                />
              )}
            </div>
          )}
          {proposal.amount && (
            <div className="flex items-center gap-1.5">
              <span className="text-gray-400">Amount:</span>
              <span className="font-bold text-gray-900 tabular-nums">
                {proposal.amount}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Items list */}
      {proposal.items && proposal.items.length > 0 && (
        <ul className="mt-2.5 space-y-1">
          {proposal.items.map((item) => (
            <li
              key={item.id}
              className="flex items-start gap-2 text-[12px] text-gray-700"
            >
              <span className="text-gray-300 text-[10px] mt-0.5 shrink-0">•</span>
              <div className="min-w-0 flex-1">
                <div className="truncate">{item.label}</div>
                {item.sub && (
                  <div className="text-[10.5px] text-gray-400 truncate">{item.sub}</div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Actions */}
      {proposal.actions && proposal.actions.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {proposal.actions.map((action, i) => {
            const primary = action.variant === "primary";
            const danger = action.variant === "danger";
            return (
              <button
                key={`${action.label}-${i}`}
                onClick={action.onClick}
                className={
                  primary
                    ? "px-3 py-1.5 rounded-md bg-gray-900 text-white text-[11px] font-medium hover:bg-gray-800 transition-colors"
                    : danger
                      ? "px-3 py-1.5 rounded-md border border-red-300 text-red-700 text-[11px] font-medium hover:bg-red-50 transition-colors"
                      : "px-3 py-1.5 rounded-md border border-gray-200 text-gray-700 text-[11px] font-medium hover:bg-gray-50 transition-colors"
                }
              >
                {action.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Confidence badge — small, right-aligned, proposals only */}
      {kind === "proposal" && typeof proposal.confidence === "number" && (
        <div className="mt-2 text-[9px] text-gray-400 tabular-nums text-right">
          confidence {Math.round(proposal.confidence * 100)}%
        </div>
      )}
    </div>
  );
}

/* ─── Sub-components ─── */

function EntityChangePopover({
  current,
  onChange,
}: {
  current: EntityId;
  onChange: (next: EntityId) => void;
}) {
  const options = (Object.keys(ENTITY_LABEL) as EntityId[]).filter((e) => e !== current);
  return (
    <span className="flex items-center gap-0.5 text-[10px] text-gray-600">
      <span className="text-gray-300">·</span>
      {options.map((e, i) => (
        <button
          key={e}
          onClick={() => onChange(e)}
          className="underline decoration-dotted hover:text-gray-700"
          title={`Change to ${ENTITY_LABEL[e]}`}
        >
          {ENTITY_SHORT[e]}
          {i < options.length - 1 && (
            <span className="no-underline text-gray-300">/</span>
          )}
        </button>
      ))}
    </span>
  );
}

/* ─── Lite markdown renderer — bold via **...** + newline preserve ───
   Kept minimal (no full MD parser) so we don't pull in a dep for Phase A.
   Phase B can upgrade if needed. */

function renderLiteMarkdown(source: string): React.ReactNode {
  const lines = source.split("\n");
  return lines.map((line, li) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <div key={li}>
        {parts.map((part, pi) =>
          part.startsWith("**") && part.endsWith("**") ? (
            <strong key={pi}>{part.slice(2, -2)}</strong>
          ) : (
            <span key={pi}>{part}</span>
          ),
        )}
        {li < lines.length - 1 && <br />}
      </div>
    );
  });
}

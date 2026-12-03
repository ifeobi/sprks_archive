"use client";

/* ═══ ShortComposer — chip-strip + 2-line freeform "operator writes short" ═══
   Per brief: src/docs/briefs/ai-abbreviated-inbox-and-voice-expansion.md §4.3
   Replaces the full ReplyBox by default. Operator picks a chip (✅ / ❌ /
   👍 / 📅 / 💰 / 📤 / 🚚 / 📷 / ❓ / ⏸ / ➕) OR types 2-5 words in the
   freeform input; AI expansion via voice-clone draftAs() lands the
   expanded text in a ProposalCard for approve-then-send (Phase 5 wires
   the actual spine call; Phase 4 ships the composer + honest stub).

   Five chips need a parameter (date / price / stone / photo / freeform):
   click opens an inline mini-form that captures the value before firing
   the draft. The other six chips fire directly. */

import { useState, useMemo, useEffect, useRef } from "react";
import { useToast } from "@/ui/Toast";

/* ─── Chip definitions ───
   Each chip has an id, an emoji, a short label, an aria-label
   (longer, full action description), and a `param` discriminator that
   tells the composer whether to open an inline mini-form on click. */
type ChipParam = "none" | "date" | "price" | "stone" | "photo" | "freeform";

type ShortChip = {
  id: string;
  emoji: string;
  label: string;
  aria: string;
  param: ChipParam;
  /** What the AI would expand this into, surfaced honestly while the
      spine isn't wired (Phase 5). */
  intent: string;
};

export const CANONICAL_CHIPS: ShortChip[] = [
  {
    id: "confirm",
    emoji: "✅",
    label: "Confirm",
    aria: "Confirm whatever the inbound proposed",
    param: "none",
    intent: "Confirm the inbound's proposal in a polite reply",
  },
  {
    id: "decline",
    emoji: "❌",
    label: "Decline",
    aria: "Decline politely",
    param: "none",
    intent: "Politely decline the inbound's proposal without burning the relationship",
  },
  {
    id: "ok",
    emoji: "👍",
    label: "OK",
    aria: "Acknowledge — received, no action needed",
    param: "none",
    intent: "Acknowledge receipt without committing to anything specific",
  },
  {
    id: "propose-date",
    emoji: "📅",
    label: "Date",
    aria: "Propose a date for a meeting or call",
    param: "date",
    intent: "Propose a specific date for the requested meeting / call",
  },
  {
    id: "counter-offer",
    emoji: "💰",
    label: "Counter",
    aria: "Counter-offer the stated price",
    param: "price",
    intent: "Counter the inbound's offered price with a specific number",
  },
  {
    id: "send-quote",
    emoji: "📤",
    label: "Quote",
    aria: "Send a quote for a stone discussed in this conversation",
    param: "stone",
    intent: "Send a structured quote for the referenced stone",
  },
  {
    id: "confirm-shipping",
    emoji: "🚚",
    label: "Shipping",
    aria: "Confirm shipping or arrival",
    param: "none",
    intent: "Confirm shipping status (received / sent / tracking)",
  },
  {
    id: "send-photos",
    emoji: "📷",
    label: "Photos",
    aria: "Send photos or cert for a stone",
    param: "photo",
    intent: "Send photos or the cert for the referenced stone",
  },
  {
    id: "ask-info",
    emoji: "❓",
    label: "Ask info",
    aria: "Ask for more info — size / budget / timing",
    param: "none",
    intent: "Ask the counterparty for missing context (size, budget, timing)",
  },
  {
    id: "snooze",
    emoji: "⏸",
    label: "Snooze",
    aria: "Snooze the conversation — circle back later",
    param: "none",
    intent: "Acknowledge the inbound and signal you'll circle back later",
  },
];

/* ─── Smart-reply ranking ───
   Given the latest inbound's kind + confidence, return the chip ids
   ranked best-first. The composer shows 0 / 1 / 3 pills depending on
   confidence (per brainstorm Round 2 Q6).
   - High confidence + known kind → 1 strong pick (Confirm-style)
   - Medium / known kind → top 3 (decision row)
   - Unknown kind / no inbound → 0 (freeform only)
   The full 10-chip set always lives behind the "more ▾" popover. */
const KIND_TO_RANKED_CHIPS: Record<string, string[]> = {
  "price-counter": ["counter-offer", "decline", "ask-info"],
  "price-offer": ["send-quote", "ask-info", "snooze"],
  "appointment-request": ["propose-date", "snooze", "ask-info"],
  "appointment-confirm": ["confirm", "ok", "snooze"],
  "appointment-decline": ["decline", "ask-info", "snooze"],
  "shipping-arrival": ["confirm-shipping", "ok", "ask-info"],
  "shipping-ack": ["confirm-shipping", "ok", "snooze"],
  "stone-inquiry-with-clear-spec": ["send-quote", "send-photos", "ask-info"],
  "quote-request": ["send-quote", "send-photos", "ask-info"],
  "stone-photos": ["send-photos", "ok", "ask-info"],
};

export function rankChipsForInbound(
  kind: string | undefined,
  confidence: "low" | "medium" | "high" | undefined,
): string[] {
  if (!kind) return [];
  const ranked = KIND_TO_RANKED_CHIPS[kind];
  if (!ranked) return [];
  /* High confidence → 1 pill (operator already has the auto-draft if
     it fired; this row is the secondary "change my mind" affordance). */
  if (confidence === "high") return ranked.slice(0, 1);
  /* Medium / low confidence → 3 pills. */
  return ranked.slice(0, 3);
}

const COMPOSER_DEFAULT_KEY = (operatorId: string) =>
  `sprks.inbox.composer-default.${operatorId}`;

/* ─── Operator preference: short vs long composer default ───
   When set to "long" the ShortComposer hides and the existing
   ReplyBox renders (caller's job to listen for the toggle event). */
type ComposerMode = "short" | "long";

function readComposerMode(operatorId: string): ComposerMode {
  if (typeof window === "undefined") return "short";
  try {
    const v = window.localStorage.getItem(COMPOSER_DEFAULT_KEY(operatorId));
    return v === "long" ? "long" : "short";
  } catch {
    return "short";
  }
}

function writeComposerMode(operatorId: string, mode: ComposerMode) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COMPOSER_DEFAULT_KEY(operatorId), mode);
  } catch {
    /* localStorage quota / disabled — silently degrade */
  }
}

/* ─── Hook: read + subscribe to composer mode ───
   Mirrors useAbbreviationPreview from AbbreviatedBubble — keeps both
   tabs / panes in sync when the operator toggles via Switch-to-long-form
   on one panel and another panel is already open. */
export function useComposerMode(operatorId: string): {
  mode: ComposerMode;
  setMode: (m: ComposerMode) => void;
} {
  const [mode, setModeState] = useState<ComposerMode>("short");

  useEffect(() => {
    setModeState(readComposerMode(operatorId));
  }, [operatorId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === COMPOSER_DEFAULT_KEY(operatorId)) {
        setModeState(e.newValue === "long" ? "long" : "short");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [operatorId]);

  const setMode = (m: ComposerMode) => {
    writeComposerMode(operatorId, m);
    setModeState(m);
  };

  return { mode, setMode };
}

const COMPOSER_LAYOUT_KEY = (operatorId: string) =>
  `sprks.inbox.composer-layout.${operatorId}`;

/* ─── Operator preference: which composer LAYOUT ───
   "unified" = the ✦ Smart Chat single ReplyBox (Model C, default since
   2026-05-30). "classic" = the previous layout (chip-strip ShortComposer +
   short/long toggle). Persisted per-operator, synced across tabs — same
   pattern as useComposerMode above. Lets an operator flip back to the
   composer they had before the unify. */
export type ComposerLayout = "unified" | "classic";

function readComposerLayout(operatorId: string): ComposerLayout {
  if (typeof window === "undefined") return "unified";
  try {
    return window.localStorage.getItem(COMPOSER_LAYOUT_KEY(operatorId)) === "classic"
      ? "classic"
      : "unified";
  } catch {
    return "unified";
  }
}

function writeComposerLayout(operatorId: string, layout: ComposerLayout) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COMPOSER_LAYOUT_KEY(operatorId), layout);
  } catch {
    /* localStorage quota / disabled — silently degrade */
  }
}

export function useComposerLayout(operatorId: string): {
  layout: ComposerLayout;
  setLayout: (l: ComposerLayout) => void;
} {
  const [layout, setLayoutState] = useState<ComposerLayout>("unified");

  useEffect(() => {
    setLayoutState(readComposerLayout(operatorId));
  }, [operatorId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === COMPOSER_LAYOUT_KEY(operatorId)) {
        setLayoutState(e.newValue === "classic" ? "classic" : "unified");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [operatorId]);

  const setLayout = (l: ComposerLayout) => {
    writeComposerLayout(operatorId, l);
    setLayoutState(l);
  };

  return { layout, setLayout };
}

type ShortComposerProps = {
  operatorId: string;
  /** Display name of the conversation's counterparty — shown in the
      placeholder draft preview so the operator sees who the expansion
      would address. */
  counterpartyName?: string;
  /** Called when the operator wants the long ReplyBox revealed. */
  onSwitchToLong: () => void;
  /** Called when a chip is fired OR freeform Enter is pressed. The
      parent decides what to do with the draft request (Phase 5 will
      open a ProposalCard via the spine; Phase 4 ships honest stub). */
  onDraftRequest?: (request: ShortComposerDraftRequest) => void;
  /** Latest inbound message's AI kind — drives the smart-reply pill set
      (per compact-composer Round 2 Q5-Q8). Undefined → no pills, just
      freeform line. */
  latestInboundKind?: string;
  /** Latest inbound message's AI confidence — high collapses the pill
      row to a single strong pick. */
  latestInboundConfidence?: "low" | "medium" | "high";
  /** When true, the DraftPreviewBanner is mounted above the composer
      and the pill row hides (one job at a time, per Round 1 Q1). */
  draftActive?: boolean;
};

export type ShortComposerDraftRequest = {
  /** Which chip / freeform input fired. `chipId === "freeform"` for the
      text input case; otherwise matches one of the CANONICAL_CHIPS ids. */
  chipId: string;
  /** The action's natural-language label — what the AI is meant to
      expand into a full reply. */
  intent: string;
  /** Operator-typed freeform text, when chipId is "freeform". */
  freeformText?: string;
  /** Captured parameter (date / price / stone / photo) for parameterized chips. */
  param?: {
    kind: ChipParam;
    value: string;
  };
};

export function ShortComposer({
  operatorId,
  counterpartyName,
  onSwitchToLong,
  onDraftRequest,
  latestInboundKind,
  latestInboundConfidence,
  draftActive,
}: ShortComposerProps) {
  void operatorId;
  void counterpartyName;
  const toast = useToast();
  const [freeformText, setFreeformText] = useState("");
  /* Active inline-param chip: when set, the row below the pill row
     opens a small input matching the chip's `param` discriminator. */
  const [activeParamChip, setActiveParamChip] = useState<ShortChip | null>(null);
  const [paramValue, setParamValue] = useState("");
  /* "more ▾" popover state — opens above the button, contains all 10
     chips + Switch-to-long-form footer. */
  const [moreOpen, setMoreOpen] = useState(false);
  const freeformRef = useRef<HTMLTextAreaElement>(null);

  /* Pill set — derived from latest inbound kind + confidence. Hidden
     entirely when a draft preview is active (the banner IS the smart
     reply at that point). */
  const suggestedChips = useMemo(() => {
    if (draftActive) return [] as ShortChip[];
    const ids = rankChipsForInbound(latestInboundKind, latestInboundConfidence);
    return ids
      .map((id) => CANONICAL_CHIPS.find((c) => c.id === id))
      .filter((c): c is ShortChip => Boolean(c));
  }, [draftActive, latestInboundKind, latestInboundConfidence]);
  const pillsVisible = suggestedChips.length > 0;

  /* Operator-language affordance — would localize chip labels in
     Phase 5 when the format/locale library is wired. v1: English. */

  const handleChipClick = (chip: ShortChip) => {
    if (chip.param === "none") {
      fireDraft({ chipId: chip.id, intent: chip.intent });
      return;
    }
    /* Open inline param row for parameterized chips. */
    setActiveParamChip(chip);
    setParamValue("");
  };

  const handleParamSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeParamChip) return;
    const trimmed = paramValue.trim();
    if (!trimmed) return;
    fireDraft({
      chipId: activeParamChip.id,
      intent: activeParamChip.intent,
      param: { kind: activeParamChip.param, value: trimmed },
    });
    setActiveParamChip(null);
    setParamValue("");
  };

  const handleParamCancel = () => {
    setActiveParamChip(null);
    setParamValue("");
  };

  const handleFreeformSubmit = () => {
    const trimmed = freeformText.trim();
    if (!trimmed) return;
    fireDraft({
      chipId: "freeform",
      intent: `Expand "${trimmed}" into a full polite reply`,
      freeformText: trimmed,
    });
    setFreeformText("");
  };

  const handleFreeformKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleFreeformSubmit();
    }
  };

  const fireDraft = (req: ShortComposerDraftRequest) => {
    if (onDraftRequest) {
      onDraftRequest(req);
      return;
    }
    /* Honest stub when no handler is wired — Phase 5 of the brief
       will replace this with a real ProposalCard render via the spine's
       draftAs() capability. Until then, surface a clear toast so the
       operator sees the action registered without pretending it sent. */
    const recipient = counterpartyName ? ` to ${counterpartyName}` : "";
    const param = req.param ? ` (${req.param.kind}: ${req.param.value})` : "";
    const freeform = req.freeformText ? ` ("${req.freeformText}")` : "";
    toast.show(
      `✦ AI expansion not wired yet — would draft${recipient}${param}${freeform}: "${req.intent}". Phase 5 of the AI-abbreviated-inbox brief connects this to the voice clone.`,
      "info",
    );
  };

  /* ─── Inline param input renderers ───
     Each parameterized chip kind gets a focused input matching the
     parameter shape. v1: native HTML inputs (date / number / text);
     v2 will swap stone + photo for proper pickers wired to the
     stones store + attachments store. */
  function renderParamInput() {
    if (!activeParamChip) return null;
    const placeholder =
      activeParamChip.param === "date"
        ? "Pick a date"
        : activeParamChip.param === "price"
        ? "Counter price (e.g. 4200)"
        : activeParamChip.param === "stone"
        ? "Stone ID or 'pick from inquiry' (Phase 5 will swap a real picker)"
        : activeParamChip.param === "photo"
        ? "Photo or cert name (Phase 5 will swap a real picker)"
        : "";
    const inputType =
      activeParamChip.param === "date"
        ? "date"
        : activeParamChip.param === "price"
        ? "number"
        : "text";
    return (
      <form
        onSubmit={handleParamSubmit}
        className="flex items-center gap-1.5 px-2 py-1.5 bg-gray-50 border-t border-gray-200"
      >
        <span className="text-[10px] text-gray-700 font-medium shrink-0">
          {activeParamChip.emoji} {activeParamChip.label}:
        </span>
        <input
          type={inputType}
          value={paramValue}
          onChange={(e) => setParamValue(e.target.value)}
          placeholder={placeholder}
          autoFocus
          className="flex-1 min-w-0 text-[11px] px-2 py-1 border border-gray-200 rounded bg-white focus:outline-none focus:border-accent-ring"
        />
        <button
          type="submit"
          disabled={!paramValue.trim()}
          className="text-[10px] px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed leading-none"
        >
          Draft
        </button>
        <button
          type="button"
          onClick={handleParamCancel}
          className="text-[10px] px-2 py-1 rounded border border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100 leading-none"
        >
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className="border-t border-gray-200 bg-white relative">
      {/* ─── Smart-reply pill row ───
          Hidden when a draft is active (banner takes the slot) AND
          when no inbound kind is known (new conversation). 1 pill
          when high-confidence, 3 pills otherwise. */}
      {pillsVisible && (
        <div className="flex items-center gap-1 px-3 py-1.5 border-b border-gray-100">
          {suggestedChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => handleChipClick(chip)}
              aria-label={chip.aria}
              title={chip.aria}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] leading-none transition-colors ${
                activeParamChip?.id === chip.id
                  ? "border-gray-300 bg-gray-50 text-gray-700"
                  : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
              }`}
            >
              <span aria-hidden="true">{chip.emoji}</span>
              <span>{chip.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setMoreOpen((p) => !p)}
            className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 text-[11px] leading-none"
            aria-label="More reply options + switch to long form"
            aria-expanded={moreOpen}
          >
            More
            <span aria-hidden="true">▾</span>
          </button>
        </div>
      )}

      {/* ─── Inline param input (only when a parameterized chip is active) ─── */}
      {renderParamInput()}

      {/* ─── Single-line freeform + Draft + More-when-no-pills ─── */}
      <div className="flex items-center gap-2 px-3 py-1.5">
        <textarea
          ref={freeformRef}
          value={freeformText}
          onChange={(e) => setFreeformText(e.target.value)}
          onKeyDown={handleFreeformKey}
          rows={1}
          maxLength={500}
          placeholder={
            draftActive
              ? "Type to override the draft, or use Approve above"
              : pillsVisible
              ? 'Or type — "ok wed 3pm" / "counter 4200" — AI expands'
              : "Start typing — AI drafts in your voice"
          }
          className="flex-1 min-w-0 text-[12px] px-2 py-1.5 border border-gray-200 rounded bg-white focus:outline-none focus:border-accent-ring focus:ring-1 focus:ring-accent-ring resize-none leading-relaxed h-7"
        />
        {!pillsVisible && (
          <button
            type="button"
            onClick={() => setMoreOpen((p) => !p)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 text-[11px] leading-none h-7 shrink-0"
            aria-label="More reply options + switch to long form"
            aria-expanded={moreOpen}
          >
            More
            <span aria-hidden="true">▾</span>
          </button>
        )}
        <button
          type="button"
          onClick={handleFreeformSubmit}
          disabled={!freeformText.trim()}
          className="text-[11px] px-3 py-1 rounded-md bg-accent text-white hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed leading-none inline-flex items-center gap-1 h-7 shrink-0"
          aria-label="Expand short reply via AI"
        >
          ✦ Draft
        </button>
      </div>

      {/* ─── "More" popover — all 10 chips + Switch to long form ─── */}
      {moreOpen && (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={() => setMoreOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute right-2 bottom-full mb-1 z-30 w-[280px] bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden">
            <div className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
              All replies
            </div>
            <div className="grid grid-cols-2 gap-1 p-2">
              {CANONICAL_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    handleChipClick(chip);
                    setMoreOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded border border-gray-200 text-[11px] leading-none hover:bg-gray-50 text-gray-700"
                  title={chip.aria}
                >
                  <span aria-hidden="true">{chip.emoji}</span>
                  <span className="truncate">{chip.label}</span>
                </button>
              ))}
            </div>
            <div className="border-t border-gray-100" />
            <button
              type="button"
              onClick={() => {
                onSwitchToLong();
                setMoreOpen(false);
              }}
              className="w-full px-3 py-2 text-left text-[11px] text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1.5"
            >
              <span aria-hidden="true">⇲</span>
              Switch to long form
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ─── Compact "Switch back to short composer" affordance ───
   Mirror of the toggle in ShortComposer, exported so the long ReplyBox
   side can render it once when long mode is active. Kept inline so the
   ReplyBox surface doesn't need to know about ShortComposer's mode
   state directly — just receives a callback. */
type SwitchToShortAffordanceProps = {
  onSwitchToShort: () => void;
};

export function SwitchToShortAffordance({ onSwitchToShort }: SwitchToShortAffordanceProps) {
  return (
    <div className="border-t border-gray-200 px-3 py-1.5 bg-gray-50/60">
      <button
        type="button"
        onClick={onSwitchToShort}
        className="text-[10px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1 leading-none"
      >
        <span aria-hidden="true">⇱</span>
        Switch to short composer (chips + freeform)
      </button>
    </div>
  );
}

type SwitchToUnifiedAffordanceProps = { onSwitchToUnified: () => void };

/* The reciprocal of Option A's "↩ Classic composer" link — shown at the
   top of the Classic composer so the operator can return to the unified
   ✦ Smart Chat layout. Same quiet treatment as SwitchToShortAffordance. */
export function SwitchToUnifiedAffordance({ onSwitchToUnified }: SwitchToUnifiedAffordanceProps) {
  return (
    <div className="border-t border-gray-200 px-3 py-1.5 bg-gray-50/60 flex justify-end">
      <button
        type="button"
        onClick={onSwitchToUnified}
        className="text-[10px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1 leading-none"
        title="Switch to the unified ✦ Smart Chat composer"
      >
        <span aria-hidden="true">↩</span>
        Smart Chat composer
      </button>
    </div>
  );
}

/* ─── SmartReplyStrip — embeddable smart-pill row for the Copilot rail ───
   Same ranking + smart-pill UX as the main composer, but slimmer so it
   fits inside the 320px Copilot rail. No freeform (the operator can
   still type in the main composer below); clicks fire the same
   onDraftRequest so the DraftPreviewBanner appears above the main
   composer in one consistent place. Per brainstorm 2026-05-27: the
   reply tool should be usable from the rail too. */
type SmartReplyStripProps = {
  latestInboundKind?: string;
  latestInboundConfidence?: "low" | "medium" | "high";
  draftActive?: boolean;
  onDraftRequest?: (request: ShortComposerDraftRequest) => void;
  /** Switch to the long-form ReplyBox — same handler the main composer
      uses, so the rail "Switch to long form" footer routes through it. */
  onSwitchToLong?: () => void;
};

export function SmartReplyStrip({
  latestInboundKind,
  latestInboundConfidence,
  draftActive,
  onDraftRequest,
  onSwitchToLong,
}: SmartReplyStripProps) {
  const [activeParamChip, setActiveParamChip] = useState<ShortChip | null>(null);
  const [paramValue, setParamValue] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);

  const suggestedChips = useMemo(() => {
    if (draftActive) return [] as ShortChip[];
    const ids = rankChipsForInbound(latestInboundKind, latestInboundConfidence);
    return ids
      .map((id) => CANONICAL_CHIPS.find((c) => c.id === id))
      .filter((c): c is ShortChip => Boolean(c));
  }, [draftActive, latestInboundKind, latestInboundConfidence]);

  const handleChip = (chip: ShortChip) => {
    if (chip.param === "none") {
      onDraftRequest?.({ chipId: chip.id, intent: chip.intent });
      return;
    }
    setActiveParamChip(chip);
    setParamValue("");
  };

  const handleParamSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeParamChip) return;
    const trimmed = paramValue.trim();
    if (!trimmed) return;
    onDraftRequest?.({
      chipId: activeParamChip.id,
      intent: activeParamChip.intent,
      param: { kind: activeParamChip.param, value: trimmed },
    });
    setActiveParamChip(null);
    setParamValue("");
  };

  /* Empty state — no inbound or general-chatter kind. Honest "type in
     the composer below" hint keeps the rail section meaningful instead
     of showing an empty space. */
  if (suggestedChips.length === 0 && !activeParamChip) {
    return (
      <div className="text-[10px] text-gray-400 italic leading-relaxed">
        {draftActive
          ? "Draft is queued above the composer — Approve / Edit / Reject from there."
          : latestInboundKind
          ? "No quick replies for this inbound — use the composer below or pick from the chip list."
          : "Waiting for an inbound — quick replies appear here once the AI tags one."}
        {onSwitchToLong && (
          <button
            type="button"
            onClick={onSwitchToLong}
            className="ml-1 text-gray-700 hover:text-gray-700 underline-offset-2 hover:underline not-italic"
          >
            Long form ⇲
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      {/* Pill row */}
      <div className="flex flex-wrap items-center gap-1">
        {suggestedChips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => handleChip(chip)}
            aria-label={chip.aria}
            title={chip.aria}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] leading-none transition-colors ${
              activeParamChip?.id === chip.id
                ? "border-gray-300 bg-gray-50 text-gray-700"
                : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
            }`}
          >
            <span aria-hidden="true">{chip.emoji}</span>
            <span>{chip.label}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setMoreOpen((p) => !p)}
          className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 text-[11px] leading-none"
          aria-label="More reply options"
          aria-expanded={moreOpen}
        >
          More
          <span aria-hidden="true">▾</span>
        </button>
      </div>

      {/* Inline param input (date / price / stone / photo) */}
      {activeParamChip && (
        <form
          onSubmit={handleParamSubmit}
          className="flex items-center gap-1.5 mt-1.5 px-1.5 py-1 bg-gray-50 rounded border border-gray-200"
        >
          <span className="text-[10px] text-gray-700 font-medium shrink-0">
            {activeParamChip.emoji} {activeParamChip.label}:
          </span>
          <input
            type={
              activeParamChip.param === "date"
                ? "date"
                : activeParamChip.param === "price"
                ? "number"
                : "text"
            }
            value={paramValue}
            onChange={(e) => setParamValue(e.target.value)}
            autoFocus
            className="flex-1 min-w-0 text-[11px] px-1.5 py-0.5 border border-gray-200 rounded bg-white focus:outline-none focus:border-accent-ring"
          />
          <button
            type="submit"
            disabled={!paramValue.trim()}
            className="text-[10px] px-1.5 py-0.5 rounded border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed leading-none"
          >
            Draft
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveParamChip(null);
              setParamValue("");
            }}
            className="text-[10px] px-1.5 py-0.5 rounded border border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100 leading-none"
          >
            ✕
          </button>
        </form>
      )}

      {/* "More" popover — all 10 chips + Switch to long form */}
      {moreOpen && (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={() => setMoreOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute right-0 top-full mt-1 z-30 w-[260px] bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden">
            <div className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
              All replies
            </div>
            <div className="grid grid-cols-2 gap-1 p-2">
              {CANONICAL_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    handleChip(chip);
                    setMoreOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded border border-gray-200 text-[11px] leading-none hover:bg-gray-50 text-gray-700"
                  title={chip.aria}
                >
                  <span aria-hidden="true">{chip.emoji}</span>
                  <span className="truncate">{chip.label}</span>
                </button>
              ))}
            </div>
            {onSwitchToLong && (
              <>
                <div className="border-t border-gray-100" />
                <button
                  type="button"
                  onClick={() => {
                    onSwitchToLong();
                    setMoreOpen(false);
                  }}
                  className="w-full px-3 py-2 text-left text-[11px] text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1.5"
                >
                  <span aria-hidden="true">⇲</span>
                  Switch to long form
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

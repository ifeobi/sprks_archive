"use client";

/* ═══ SplitDealDialog — manual split of one Deal into N parts ═══
   Per brief: src/docs/briefs/inbox-pipeline-v2.md §2 decision 14 (manual
   first, AI-proposed) + §5 criterion 10 ("[Split Deal] button in
   Conversation header opens SplitDealDialog. Splitting produces 2 Deals
   on the same Conversation with a system message logged").

   Flow:
     - Source Deal is fixed — picked from the caller's active Conversation
     - Seller fills in 2+ parts (title, entity, type, value)
     - Submit → store.splitDeal(...) creates children + logs event
   Cross-brand split allowed (decision 15): each part picks its own
   entity independently. */

import { useRef, useState } from "react";
import { useDeskStore, type Entity, type DealType, STAGES } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";

/** The minimal Deal surface the dialog needs — kept narrow so this
    component doesn't re-type the full Deal. */
type SourceDealLite = {
  id: string;
  title: string;
  entity: Entity;
  type: DealType;
  value: string;
  stage: typeof STAGES[number];
};

type SplitDealDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Deal being split — required. Source remains after split with
      `splitIntoDealIds` populated. */
  sourceDeal: SourceDealLite;
  /** Conversation on which to log the internal system message. */
  conversationId: string;
  /** User id that initiated the split (for audit trail). */
  createdByUserId: string;
  /** Fired after a successful split with the new child Deal ids so
      the caller can toast / highlight / navigate. */
  onSplit?: (childDealIds: string[]) => void;
};

/* ─── Part-form row ───
   One mutable row per split part. 2 minimum — the Add button appends
   more. At-most 4 keeps the dialog compact; anything more is a clue the
   seller wants multiple independent Conversations, not splits. */
type PartDraft = {
  title: string;
  entity: Entity;
  type: DealType;
  value: string;
};

const DEAL_TYPES: DealType[] = [
  "diamond",
  "jewelry",
  "walkin",
  "restock",
  "repair",
  "general",
];

const ENTITIES: Entity[] = ["br", "oj", "gd"];

const ENTITY_LABEL: Record<Entity, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

export function SplitDealDialog({
  open,
  onClose,
  sourceDeal,
  conversationId,
  createdByUserId,
  onSplit,
}: SplitDealDialogProps) {
  const store = useDeskStore();
  const toast = useToast();

  /* Two default parts seeded from the source Deal — seller typically
     edits titles + one entity. Each defaults to source's entity + type
     so the split path is fast in the common case (atelier fork). */
  const defaultParts = (): PartDraft[] => [
    {
      title: `${sourceDeal.title} · sourcing`,
      entity: sourceDeal.entity,
      type: sourceDeal.type,
      value: sourceDeal.value,
    },
    {
      title: `${sourceDeal.title} · atelier`,
      /* Atelier fork nearly always lives on OJ; if source is BR we still
         seed to OJ because BR doesn't own an atelier. Seller can flip
         back with one click if it's actually a BR-only split. */
      entity: sourceDeal.entity === "br" ? "oj" : sourceDeal.entity,
      type: sourceDeal.entity === "br" ? "jewelry" : sourceDeal.type,
      value: "",
    },
  ];

  const [parts, setParts] = useState<PartDraft[]>(defaultParts);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  if (!open) return null;

  const updatePart = (idx: number, patch: Partial<PartDraft>) => {
    setParts((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
    setError(null);
  };

  const addPart = () => {
    if (parts.length >= 4) return;
    setParts((prev) => [
      ...prev,
      {
        title: "",
        entity: sourceDeal.entity,
        type: sourceDeal.type,
        value: "",
      },
    ]);
  };

  const removePart = (idx: number) => {
    if (parts.length <= 2) return;
    setParts((prev) => prev.filter((_, i) => i !== idx));
  };

  const canSubmit = parts.every(
    (p) => p.title.trim().length > 0 && p.value.trim().length > 0,
  );

  const handleSubmit = async () => {
    if (!canSubmit) {
      setError("Each part needs a title and a value.");
      return;
    }
    /* Block a double-click while the child-id RPCs are in flight — otherwise
       the split runs twice and creates two sets of child inquiries. */
    if (submittingRef.current) return;
    submittingRef.current = true;
    try {
      const result = await store.splitDeal({
        sourceDealId: sourceDeal.id,
        conversationId,
        createdByUserId,
        parts: parts.map((p) => ({
          title: p.title.trim(),
          entity: p.entity,
          type: p.type,
          value: p.value.trim(),
        })),
      });
      const ids = result.childDeals.map((d) => d.id).join(" + ");
      toast.show(`Split ${sourceDeal.id} → ${ids}`, "success");
      onSplit?.(result.childDeals.map((d) => d.id));
      /* Reset form for a re-open with fresh defaults. */
      setParts(defaultParts());
      setError(null);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[620px] bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-gray-800">
              Split deal
            </span>
            <span className="text-[11px] text-gray-500">
              · creates independent Deals on this Conversation
            </span>
            <button
              onClick={onClose}
              className="ml-auto text-[14px] text-gray-400 hover:text-gray-600"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-5 space-y-3 max-h-[70vh] overflow-y-auto">
          {/* Source summary — read-only reminder of what's being split */}
          <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-[9px] font-bold text-gray-500 uppercase tracking-wider">
                Source
              </span>
              <span className="text-[11px] font-mono text-gray-700">
                {sourceDeal.id}
              </span>
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-600">
                {ENTITY_LABEL[sourceDeal.entity]}
              </span>
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-600 capitalize">
                {sourceDeal.stage}
              </span>
              <span className="text-[11px] tabular-nums text-gray-600 ml-auto">
                {sourceDeal.value || "—"}
              </span>
            </div>
            <div className="text-[12px] text-gray-800 mt-1 truncate">
              {sourceDeal.title}
            </div>
          </div>

          {/* Parts editor — one form block per child Deal */}
          <div className="space-y-2">
            {parts.map((part, idx) => (
              <div
                key={idx}
                className="rounded-md border border-gray-200 bg-white px-3 py-2"
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="text-[9px] font-bold text-gray-500 uppercase tracking-wider">
                    Part {idx + 1}
                  </span>
                  {parts.length > 2 && (
                    <button
                      onClick={() => removePart(idx)}
                      className="ml-auto text-[10px] text-gray-400 hover:text-red-500"
                      title="Remove this part"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={part.title}
                  onChange={(e) => updatePart(idx, { title: e.target.value })}
                  placeholder="Part title (e.g. Custom PT setting)"
                  className="w-full px-2 py-1 border border-gray-200 rounded text-[12px] focus:outline-none focus:border-gray-400"
                />
                <div className="flex items-center gap-2 mt-1.5">
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-gray-500">Entity</span>
                    <select
                      value={part.entity}
                      onChange={(e) =>
                        updatePart(idx, { entity: e.target.value as Entity })
                      }
                      className="px-1.5 py-0.5 border border-gray-200 rounded text-[11px] bg-white focus:outline-none focus:border-gray-400"
                    >
                      {ENTITIES.map((e) => (
                        <option key={e} value={e}>
                          {ENTITY_LABEL[e]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-gray-500">Type</span>
                    <select
                      value={part.type}
                      onChange={(e) =>
                        updatePart(idx, { type: e.target.value as DealType })
                      }
                      className="px-1.5 py-0.5 border border-gray-200 rounded text-[11px] bg-white focus:outline-none focus:border-gray-400"
                    >
                      {DEAL_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={part.value}
                    onChange={(e) => updatePart(idx, { value: e.target.value })}
                    placeholder="Value (€8K, 0,71ct, atelier labor…)"
                    className="flex-1 px-2 py-0.5 border border-gray-200 rounded text-[11px] focus:outline-none focus:border-gray-400 tabular-nums"
                  />
                </div>
              </div>
            ))}
            {parts.length < 4 && (
              <button
                onClick={addPart}
                className="w-full px-3 py-1.5 rounded-md border border-dashed border-gray-300 text-[11px] text-gray-500 hover:bg-gray-50 hover:text-gray-700"
              >
                + Add part
              </button>
            )}
          </div>

          {error && (
            <div className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5">
              {error}
            </div>
          )}

          <div className="text-[10px] text-gray-500 italic leading-relaxed">
            Each part gets its own Deal at stage{" "}
            <span className="font-semibold capitalize">{sourceDeal.stage}</span>.
            The source deal stays for lineage. A system message is logged on
            this Conversation.
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 bg-gray-50 flex items-center gap-2">
          <span className="text-[10px] text-gray-400">
            {parts.length} part{parts.length === 1 ? "" : "s"} · cross-brand
            allowed
          </span>
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-gray-200 text-[11px] text-gray-600 hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`px-3 py-1.5 rounded-md text-[11px] font-medium text-white ${
              canSubmit
                ? "bg-gray-900 hover:bg-black"
                : "bg-gray-300 cursor-not-allowed"
            }`}
          >
            Split into {parts.length}
          </button>
        </div>
      </div>
    </div>
  );
}

"use client";

/* ═══ CreateInquiryDialog — new ticket spawner ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §2 dec 7 +
   §3.5.

   Entry points:
   - Inbox message bubble "🎫 Create inquiry" action (phase 6)
   - ConversationPanel kebab "Create inquiry from last inbound"

   Flow:
   1. Pick inquiry variant (Diamond / Jewel / Repair / Sourcing).
      AI auto-picks diamond when the source text has a carat + spec
      (via `extractDiamondInquiry`). Seller can override.
   2. Assign owner, due date, priority.
   3. Seller can run AI prefill again OR start the spec blank.
   4. Save → `store.createDeal` with `inquiry` + `createdFromMessageId`
      set, dialog closes, deal id is reported back for navigation. */

import { useEffect, useMemo, useRef, useState } from "react";
import { useDeskStore, type Deal, type DealType } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";
import type { InquirySpec } from "@/data/inquiries";
import { extractDiamondInquiry, inquiryFieldCount } from "@/logic/ai/inquiryExtractor";
import type { Message as ConversationMessage } from "@/data/conversations";
import { newTicket, type LotType, type StoneType, type Ticket, type TicketKind } from "@/data/inquiry-items";
import { enqueuePendingTickets, drainPendingTickets, type PendingTicketDraft } from "./pendingTickets";
import { useUndo, createInquiryUndoEntry } from "@/ui/chrome/UndoStore";
import { useInquiryStoreOptional } from "./InquiryStore";
import {
  CollisionBanner,
  useCollisions,
  getCompanyIdFor,
} from "@/ui/shared/collisions";

type CreateInquiryDialogProps = {
  open: boolean;
  /** The inbound message the seller wants to turn into a ticket. The
      body is the primary AI-extraction input. Contact is pulled via
      message.fromContactId. */
  sourceMessage: ConversationMessage | null;
  onClose: () => void;
  /** Fired with the newly-created deal id so the caller can navigate. */
  onCreated?: (dealId: string) => void;
  /** FUNCTION-ONLY prefill (trade-cards want Edit): seed the spec fields from an
      agent-parsed want so the operator adjusts rather than retypes. Takes
      precedence over the source-message AI extraction. Display-neutral — the
      same form renders, it just starts filled. */
  prefillSpec?: InquirySpec | null;
  /** Optional title to seed alongside prefillSpec. */
  prefillTitle?: string | null;
};

const VARIANT_OPTIONS: Array<{
  kind: InquirySpec["kind"];
  label: string;
  dealType: DealType;
  description: string;
}> = [
  {
    kind: "diamond",
    label: "Diamond",
    dealType: "diamond",
    description: "Natural or lab-grown — single, pair, layout, or parcel.",
  },
  {
    kind: "gem",
    label: "Gem",
    dealType: "diamond",
    description: "Colored stone — ruby, sapphire, emerald, paraiba, ...",
  },
  {
    kind: "jewel",
    label: "Jewel",
    dealType: "jewelry",
    description: "Atelier job — build a jewel.",
  },
  {
    kind: "repair",
    label: "Repair",
    dealType: "repair",
    description: "Service ticket — fix / modify a piece.",
  },
  {
    kind: "sourcing",
    label: "Sourcing",
    dealType: "diamond",
    description: "Trader brief — go find a stone outside stock.",
  },
];

const DEFAULTS: Record<InquirySpec["kind"], InquirySpec> = {
  diamond: { kind: "diamond", material: "natural", form: "single" },
  gem: { kind: "gem", form: "single" },
  jewel: { kind: "jewel", jewelType: "ring", metal: "platinum" },
  repair: {
    kind: "repair",
    pieceDescription: "",
    damage: "",
    urgency: "standard",
    stockProvided: "client",
  },
  sourcing: { kind: "sourcing", material: "natural", form: "single" },
};

function dateInputToIso(val: string): string | undefined {
  if (!val) return undefined;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return undefined;
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

export function CreateInquiryDialog({
  open,
  sourceMessage,
  onClose,
  onCreated,
  prefillSpec,
  prefillTitle,
}: CreateInquiryDialogProps) {
  const store = useDeskStore();
  const toast = useToast();
  const { pushUndo } = useUndo();
  const inquiryStoreV2 = useInquiryStoreOptional();

  /* Reset state when a new source message arrives. */
  const [variant, setVariant] = useState<InquirySpec["kind"]>("diamond");
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState<string>("");
  const [priority, setPriority] = useState<NonNullable<Deal["priority"]>>("normal");
  const [dueAtStr, setDueAtStr] = useState<string>("");
  const [inquiry, setInquiry] = useState<InquirySpec | null>(null);
  const [aiSummary, setAiSummary] = useState<string>("");
  /* Additional Tickets (sub-items) to park into the Inquiry on creation.
     The primary variant goes into Deal.inquiry as before; anything here
     gets queued via enqueuePendingTickets and materialised when the
     inquiry detail mounts. Each entry carries the minimum `addItem` needs —
     full spec editing still happens in the inquiry detail's TicketEditor. */
  type ExtraTicket = {
    uid: string; /* local-only key for React list; not persisted */
    kind: TicketKind;
    lotType: LotType;
    stoneType: StoneType;
    label: string;
  };
  const [extraTickets, setExtraTickets] = useState<ExtraTicket[]>([]);

  const sourceBody = sourceMessage?.body ?? "";
  const contact = sourceMessage?.fromContactId
    ? (store.contacts.find((c) => (c as { id: number }).id === sourceMessage.fromContactId) as {
        id: number;
        name?: string;
      } | undefined)
    : undefined;

  /* Counterparty collision check — surfaces "another team member is
     already live with this company" before the seller creates a fresh
     inquiry. The company-level join catches Devanshu @ KGK ↔ Hasmukh
     @ KGK as the same hit. Entity isn't known yet (it's picked in the
     form), so tone defaults to "fyi" / grey here. */
  const dialogCompanyId = getCompanyIdFor(contact?.id);
  const dialogCollisions = useCollisions({
    companyId: dialogCompanyId,
    myContactId: contact?.id,
  });

  /* AI prefill runs once when the dialog opens against a new source
     message. Also re-runnable via "Re-run AI" button below. */
  const autoFill = useMemo(() => {
    if (!sourceBody) return null;
    return extractDiamondInquiry(sourceBody);
  }, [sourceBody]);

  useEffect(() => {
    if (!open) return;
    /* Agent want prefill wins over source-message extraction — seed the spec
       fields directly and let the operator adjust before saving. */
    if (prefillSpec) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setVariant(prefillSpec.kind);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setInquiry(prefillSpec);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setAiSummary("Prefilled from the agent's suggestion — adjust anything");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setTitle(prefillTitle?.slice(0, 80) ?? "New inquiry");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setOwnerId(store.currentUserId);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setPriority("normal");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setDueAtStr("");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setExtraTickets([]);
      return;
    }
    if (!sourceMessage) return;
    /* Auto-pick Diamond when AI found signal; leave variant if not. */
    if (autoFill) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setVariant("diamond");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setInquiry(autoFill);
      const { filled, total } = inquiryFieldCount(autoFill);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setAiSummary(`AI prefilled ${filled} of ${total} spec fields`);
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setInquiry(DEFAULTS.diamond);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
      setAiSummary("AI could not extract spec fields — fill manually");
    }
    /* Seed title from the source body's first line, trimmed. */
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
    setTitle(sourceBody.split(/\r?\n/)[0]?.slice(0, 80) ?? "New inquiry");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
    setOwnerId(store.currentUserId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
    setPriority("normal");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
    setDueAtStr("");
    /* Fresh open = blank additional-Tickets list. */
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog open init
    setExtraTickets([]);
  }, [open, sourceMessage, autoFill, sourceBody, store.currentUserId, prefillSpec, prefillTitle]);

  /* Default kind/lotType/stoneType for the NEXT added row derives from
     the primary variant — if the primary is a diamond single, added rows
     default to stone/single/diamond_nat; if the primary is a jewel, the
     added row defaults to a stone position inside that jewel. Users can
     tweak per row before save. */
  function nextExtraDefaults(): ExtraTicket {
    const stoneType: StoneType =
      variant === "gem" ? "colored" :
      variant === "diamond" && inquiry?.kind === "diamond" && inquiry.material === "lab"
        ? "diamond_lab"
        : "diamond_nat";
    const kind: TicketKind = variant === "repair" ? "repair" : "stone";
    return {
      uid: `x-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      lotType: "single",
      stoneType,
      label: "",
    };
  }

  const handleAddExtra = () => {
    setExtraTickets((prev) => [...prev, nextExtraDefaults()]);
  };
  const handleRemoveExtra = (uid: string) => {
    setExtraTickets((prev) => prev.filter((x) => x.uid !== uid));
  };
  const handleUpdateExtra = (uid: string, patch: Partial<ExtraTicket>) => {
    setExtraTickets((prev) =>
      prev.map((x) => (x.uid === uid ? { ...x, ...patch } : x)),
    );
  };

  const handleVariantPick = (kind: InquirySpec["kind"]) => {
    setVariant(kind);
    /* When switching variants, re-run AI on diamond/sourcing or reset
       to the variant default on the others. */
    if (kind === "diamond") {
      setInquiry(autoFill ?? DEFAULTS.diamond);
    } else if (kind === "sourcing") {
      /* Start from the diamond extract (guaranteed DiamondInquiry shape
         with subKind) and flip the kind discriminator. */
      const base = autoFill ?? DEFAULTS.diamond;
      if (base.kind === "diamond") {
        const { kind: _k, ...rest } = base;
        void _k;
        setInquiry({ ...rest, kind: "sourcing" });
      } else {
        setInquiry(DEFAULTS.sourcing);
      }
    } else {
      setInquiry(DEFAULTS[kind]);
    }
  };

  const handleReRunAi = () => {
    if (!sourceBody) return;
    const extracted = extractDiamondInquiry(sourceBody);
    if (!extracted) {
      toast.show("AI could not extract fields", "warn");
      return;
    }
    setInquiry(variant === "sourcing" ? { ...extracted, kind: "sourcing" } : extracted);
    const { filled, total } = inquiryFieldCount(extracted);
    setAiSummary(`AI prefilled ${filled} of ${total} spec fields`);
    toast.show("AI prefill re-ran", "success");
  };

  /* Hooks must run every render — declare the submit guard BEFORE the early
     return below, or React throws "rendered more hooks than last render" when
     the dialog reopens after being closed. */
  const submittingRef = useRef(false);

  if (!open || !sourceMessage) return null;

  const variantOption = VARIANT_OPTIONS.find((v) => v.kind === variant)!;

  const handleCreate = async () => {
    if (!title.trim()) {
      toast.show("Inquiry title cannot be empty", "warn");
      return;
    }
    if (!contact) {
      toast.show("Source message has no contact — cannot create inquiry", "warn");
      return;
    }
    /* Pull conversation to grab primary entity for the deal. */
    const conv = store.conversations.find((c) => c.id === sourceMessage.conversationId);
    const entity = (conv?.primaryEntity ?? "br") as Deal["entity"];
    /* Deal.inquiry carries the full InquirySpec used by the kanban card
       summary + stock matching. In multi-Ticket mode we set it to
       undefined because a single spec can't fairly represent N diverse
       asks — the inquiry detail sidebar (v2 items) is the source of truth.
       Single-mode keeps it so the kanban card still shows "2ct E VS1"
       etc. and the inquiry detail will auto-add a matching item on mount
       so both views stay consistent. */
    const isMultiTicket = extraTickets.length > 0;
    /* Block a second click while the server-id RPC is in flight — otherwise
       the now-async create can fire twice and open two inquiries. */
    if (submittingRef.current) return;
    submittingRef.current = true;
    let deal: Deal;
    try {
      deal = await store.createDeal({
      title: title.trim(),
      entity,
      type: variantOption.dealType,
      /* Post-collapse default = "intake" (was "new"). Per the brief
         §4 stage reconciliation table — "new" is the legacy v1 token
         that still satisfies the Stage union for migration compat,
         but newly created Inquiries land in "intake" so the kanban
         renders the canonical column from the start. */
      stage: "intake",
      contactName: contact.name ?? "Unknown",
      contactId: contact.id,
      value: "",
      currency: entity === "br" ? "USD" : "EUR",
      owner: ownerId || store.currentUserId,
      createdBy: store.currentUserId,
      channel: sourceMessage.channel ?? "mail",
      preview: sourceBody.slice(0, 140),
      unread: false,
      priority,
      dueAt: dueAtStr ? dateInputToIso(dueAtStr) : undefined,
      createdFromMessageId: sourceMessage.id,
      /* Whole-conversation provenance starts as the birth message; flows
         that gather context from several messages append to it. */
      sourceMessageIds: [sourceMessage.id],
      inquiry: isMultiTicket ? undefined : (inquiry ?? undefined),
      });
    } catch {
      toast.show("Couldn't reserve an inquiry number — check your connection and try again", "warn");
      submittingRef.current = false;
      return;
    }
    /* Copy the form's repair spec onto a materialised repair line item.
       Maps spec vocab → line-item vocab (stockProvided "new" = we source the
       material = "ours") and carries every field the repair detail reads
       (pieceDescription / damage / deadline / note) so a materialised item is
       as faithful as one the operator edits by hand. */
    const applyRepairSpec = (item: Ticket) => {
      if (inquiry?.kind !== "repair") return;
      item.repairSpec = {
        pieceDescription: inquiry.pieceDescription || undefined,
        damage: inquiry.damage || undefined,
        urgency: inquiry.urgency,
        stockProvided: inquiry.stockProvided === "new" ? "ours" : "client",
        deadline: inquiry.deadline,
        notes: inquiry.note,
      };
    };
    /* Park all Tickets — primary + extras — so the inquiry detail can
       materialise them as v2 items on mount. Without the primary here
       the inquiry detail sidebar would show only the extras; the primary
       would sit hidden on Deal.inquiry. Everything uniform keeps the
       user's mental model honest ("I made 3 Tickets → I see 3 rows").
       See pendingTickets.ts. */
    if (extraTickets.length > 0) {
      /* Derive the primary draft from the current spec + variant.
         Full spec (carat, color, clarity, etc.) stays on Deal.inquiry
         so the kanban card summary + candidate matching still work;
         the inquiry detail's TicketEditor reads from the v2 item shape so
         the user can then flesh it out there. */
      const primaryStoneType: StoneType =
        variant === "gem" ? "colored" :
        variant === "diamond" && inquiry?.kind === "diamond" && inquiry.material === "lab"
          ? "diamond_lab"
          : "diamond_nat";
      const primaryKind: TicketKind = variant === "repair" ? "repair" : "stone";
      const primaryLot: LotType =
        inquiry?.kind === "diamond" && inquiry.form === "pair" ? "pair" :
        inquiry?.kind === "diamond" && inquiry.form === "layout" ? "layout" :
        inquiry?.kind === "diamond" && inquiry.form === "parcel" ? "parcel" :
        "single";
      const primaryDraft: PendingTicketDraft = {
        kind: primaryKind,
        lotType: primaryLot,
        stoneType: primaryStoneType,
        label: title.trim() || undefined,
      };
      const extraDrafts: PendingTicketDraft[] = extraTickets.map((x) => ({
        kind: x.kind,
        lotType: x.lotType,
        stoneType: x.stoneType,
        label: x.label.trim() || undefined,
      }));
      if (variant === "repair") {
        /* Repair WITH extra tickets: materialise every ticket as a line item
           on the Deal at create time so the board count sees the repair the
           moment it's logged, not only after a human opens the inquiry. We do
           NOT also enqueue: the materialised items round-trip through hydration
           and the detail's linked-branch picks them up, so enqueuing as well
           would risk a duplicate (or discard the drafts). The detail can
           briefly show no extras only if it's opened in the sub-second window
           before hydration, or offline — a rare, self-healing edge of the lazy
           two-store handoff, documented in the audit. */
        const repairItems = [primaryDraft, ...extraDrafts].map((d, i) =>
          newTicket(deal.id, i + 1, d.lotType, d.stoneType, d.label, d.kind),
        );
        applyRepairSpec(repairItems[0]);
        store.updateDeal(deal.id, { items: repairItems });
        toast.show(
          `Inquiry ${deal.id} created · ${repairItems.length} Tickets`,
          "success",
        );
      } else {
        enqueuePendingTickets(deal.id, [primaryDraft, ...extraDrafts]);
        const total = 1 + extraTickets.length;
        toast.show(
          `Inquiry ${deal.id} created · ${total} Tickets queued`,
          "success",
        );
      }
    } else if (variant === "repair") {
      /* Single-ticket repair: materialise the kind:"repair" line item NOW,
         on the Deal we just created, so the public "repairs awaiting triage"
         board count (inquiries at stage 'intake' carrying a
         data.items[].kind==="repair") reflects the repair the moment it's
         logged. Other single-ticket variants rely on the lazy
         drain→addItem fallback that only fires when the inquiry detail
         (InquiryWorkbench) mounts — but a freshly-created inquiry navigates
         to the kanban, so a repair would sit "awaiting triage" uncounted
         until a human opened it (exactly the population the board shows).
         This mirrors the line item that chain would have produced and
         copies the spec so the detail stays faithful. Scoped to repair —
         diamond/gem/jewel are unchanged. Deal.inquiry is still set here
         (single mode), so the detail's spec→item fallback covers the
         before-hydration / offline case for the single ticket. */
      const repairItem = newTicket(
        deal.id,
        1,
        "single",
        "diamond_nat",
        title.trim() || undefined,
        "repair",
      );
      applyRepairSpec(repairItem);
      store.updateDeal(deal.id, { items: [repairItem] });
      toast.show(`Inquiry ${deal.id} created`, "success");
    } else {
      toast.show(`Inquiry ${deal.id} created`, "success");
    }
    submittingRef.current = false;
    /* Reversible create — the Undo button (⌘Z) removes the inquiry this dialog
       just made. Undo deletes the thread, drains any tickets still parked for
       it, AND removes the v2 copy (+ its materialised tickets) that the
       inquiry detail creates when it mounts — so nothing survives a reverted
       create whether or not the inquiry was opened in between. */
    const createdId = deal.id;
    pushUndo(
      createInquiryUndoEntry({
        createdId,
        deleteNow: () => {
          store.deleteDeal(createdId);
          drainPendingTickets(createdId);
          inquiryStoreV2?.deleteInquiryByDealId(createdId);
        },
        onStale: (m) => toast.show(m, "warn"),
        onUndone: (m) => toast.show(m, "info"),
      }),
    );
    onCreated?.(deal.id);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[560px] bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-gray-700">
              🎫 Create inquiry
            </span>
            <button
              onClick={onClose}
              className="ml-auto text-[14px] text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
          <div className="text-[10px] text-gray-500 mt-1">
            From inbound · {contact?.name ?? "Unknown contact"}
          </div>
        </div>

        {/* Collision warning — fires before the seller creates a duplicate
            engagement against a company already in flow elsewhere on
            the team. */}
        {dialogCollisions.items.length > 0 && (
          <CollisionBanner
            items={dialogCollisions.items}
            tone={dialogCollisions.tone}
            variant="dialog"
          />
        )}

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Source preview */}
          <div>
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
              Source message
            </div>
            <div className="text-[11.5px] text-gray-700 bg-gray-50 border border-gray-200 rounded-md p-2.5 whitespace-pre-wrap leading-relaxed max-h-32 overflow-y-auto">
              {sourceBody || "(empty)"}
            </div>
            {aiSummary && (
              <div className="text-[10px] text-gray-700 mt-1 italic">
                ✦ {aiSummary}
              </div>
            )}
          </div>

          {/* Variant picker */}
          <div>
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
              Ticket variant
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {VARIANT_OPTIONS.map((v) => (
                <button
                  key={v.kind}
                  onClick={() => handleVariantPick(v.kind)}
                  className={`text-left p-2.5 rounded-md border transition-colors ${
                    variant === v.kind
                      ? "border-gray-300 bg-gray-50 ring-1 ring-accent-ring"
                      : "border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <div className="text-[11.5px] font-semibold text-gray-900">
                    {v.label}
                  </div>
                  <div className="text-[10px] text-gray-500 mt-0.5 leading-snug">
                    {v.description}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Title */}
          <div>
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
              Title
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-gray-200 text-[12px] focus:outline-none focus:border-accent-ring"
            />
          </div>

          {/* Meta row */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                Owner
              </div>
              <select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                className="w-full px-2 py-1 rounded-md border border-gray-200 text-[11px] bg-white focus:outline-none focus:border-accent-ring"
              >
                {store.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                Priority
              </div>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as typeof priority)}
                className="w-full px-2 py-1 rounded-md border border-gray-200 text-[11px] bg-white focus:outline-none focus:border-accent-ring"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
              </select>
            </div>
            <div>
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                Due
              </div>
              <input
                type="date"
                value={dueAtStr}
                onChange={(e) => setDueAtStr(e.target.value)}
                className="w-full px-2 py-1 rounded-md border border-gray-200 text-[11px] bg-white focus:outline-none focus:border-accent-ring"
              />
            </div>
          </div>

          {/* Extra Tickets (sub-items) — for inbound messages that describe
              multiple asks. The primary variant + spec above is Ticket #1;
              each row here becomes Ticket #2, #3, … on the same Inquiry.
              Full spec editing happens in the inquiry detail TicketEditor
              after create. */}
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                Extra Tickets
              </div>
              <span className="text-[10px] text-gray-400">
                {extraTickets.length === 0
                  ? "Optional — the variant above is Ticket #1. Add more if the inbound asks for multiple items."
                  : `${1 + extraTickets.length} Tickets total — full specs editable in the inquiry detail after create`}
              </span>
            </div>
            {extraTickets.length > 0 && (
              <div className="space-y-1.5 mb-2">
                {extraTickets.map((x, i) => (
                  <div
                    key={x.uid}
                    className="flex items-center gap-1.5 border border-gray-200 rounded-md px-2 py-1.5 bg-gray-50/40"
                  >
                    <span className="text-[10px] text-gray-400 tabular-nums shrink-0 w-5">
                      #{i + 2}
                    </span>
                    <select
                      value={x.stoneType}
                      onChange={(e) =>
                        handleUpdateExtra(x.uid, {
                          stoneType: e.target.value as StoneType,
                        })
                      }
                      className="shrink-0 px-1.5 py-0.5 rounded border border-gray-200 text-[10px] bg-white focus:outline-none focus:border-accent-ring"
                    >
                      <option value="diamond_nat">Natural</option>
                      <option value="diamond_lab">Lab-grown</option>
                      <option value="colored">Colored</option>
                    </select>
                    <select
                      value={x.lotType}
                      onChange={(e) =>
                        handleUpdateExtra(x.uid, {
                          lotType: e.target.value as LotType,
                        })
                      }
                      className="shrink-0 px-1.5 py-0.5 rounded border border-gray-200 text-[10px] bg-white focus:outline-none focus:border-accent-ring"
                    >
                      <option value="single">Single</option>
                      <option value="pair">Pair</option>
                      <option value="layout">Layout</option>
                      <option value="parcel">Parcel</option>
                    </select>
                    <input
                      type="text"
                      value={x.label}
                      onChange={(e) => handleUpdateExtra(x.uid, { label: e.target.value })}
                      placeholder="Note (optional) — e.g. '3ct round E VS1'"
                      className="flex-1 min-w-0 px-1.5 py-0.5 rounded border border-gray-200 text-[10.5px] bg-white focus:outline-none focus:border-accent-ring"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveExtra(x.uid)}
                      className="shrink-0 w-5 h-5 inline-flex items-center justify-center rounded text-[12px] text-gray-400 hover:bg-red-50 hover:text-red-600"
                      title="Remove this Ticket"
                      aria-label="Remove this Ticket"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={handleAddExtra}
              className="px-2 py-0.5 text-[10.5px] rounded border border-dashed border-gray-300 text-gray-600 hover:bg-gray-50 hover:border-gray-400"
            >
              + Add another Ticket
            </button>
          </div>

          {/* Re-run AI */}
          <div className="flex items-center gap-2">
            <button
              onClick={handleReRunAi}
              className="px-2 py-0.5 text-[10px] rounded border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 font-medium"
            >
              ✦ Re-run AI prefill
            </button>
            <span className="text-[10px] text-gray-400">
              Diamond + Sourcing variants only.
            </span>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-gray-200 bg-gray-50/50 flex items-center gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md text-[11px] text-gray-500 hover:bg-gray-100"
          >
            Cancel
          </button>
          <div className="flex-1" />
          <button
            onClick={handleCreate}
            className="px-3 py-1.5 rounded-md bg-accent text-white text-[11px] font-medium hover:opacity-90"
          >
            🎫 Create inquiry
          </button>
        </div>
      </div>
    </div>
  );
}

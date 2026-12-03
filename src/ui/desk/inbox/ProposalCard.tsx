"use client";

/* ═══ ProposalCard — structured AI proposal renderer ═══
   Per brief: src/docs/briefs/inbox-pipeline-v2.md §4 Phase 3.

   Three visual variants, all rendered inside MessageBubble's AI slot when
   a Message carries `proposalKind` + `proposalPayload`:

   - stock_match   → emerald accent, stone/mounting option list with
                     starred recommendation and margin chips
   - status_update → blue accent, from→to stage chevron + ETA line +
                     draft body that will be sent to the client
   - translation   → indigo accent, side-by-side source + target text
                     with language flags and a tone hint

   All three share the same bottom action bar (Approve + Send / Edit /
   Reject), matching the Tier-2 approval gate used in the rest of the
   Inbox. Approve action is wired via the same callbacks used by the
   generic AIAgentBubble — drop-in replacement when the structured
   payload is present, plain bubble otherwise. */

import type {
  ProposalPayload,
  StockMatchPayload,
  StatusUpdatePayload,
  TranslationPayload,
  SplitSuggestionPayload,
  InquirySuggestionPayload,
  StockMatchOption,
} from "@/data/conversations";
import { TierChip } from "@/ui/Shared";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";
import { LangTag } from "@/ui/shared/LangTag";

/* ─── Common action bar ───
   Rendered at the bottom of every variant. Approve is the primary action
   and inherits the variant's accent color so each card looks intentional
   rather than generic. Edit and Reject are neutral. */
function ActionBar({
  accent,
  onApprove,
  onEdit,
  onReject,
  approveLabel = "Approve + Send",
  tier = "2",
}: {
  accent: "emerald" | "blue" | "indigo" | "rose";
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
  approveLabel?: string;
  /** Tier-1 drafts are the auto-sendable class (translator, status
      responder) — when the seller trusts the agent, future ones skip
      the bubble entirely. Tier-2 always requires approval. 2026-04-19
      inbox-refinement #7: surface the tier on the action bar so the
      seller reads intent, not just "awaiting approval". */
  tier?: "1" | "2";
}) {
  const approveBg =
    accent === "emerald"
      ? "bg-emerald-600 hover:bg-emerald-700"
      : accent === "blue"
      ? "bg-accent hover:opacity-90"
      : accent === "indigo"
      ? "bg-indigo-600 hover:bg-indigo-700"
      : "bg-rose-600 hover:bg-rose-700";
  return (
    <div className="flex items-center gap-1.5 mt-2.5 pt-2 border-t border-gray-200">
      <button
        onClick={onApprove}
        className={`px-2.5 py-1 rounded-md text-white text-[10px] font-medium ${approveBg}`}
      >
        ✓ {approveLabel}
      </button>
      <button
        onClick={onEdit}
        className="px-2.5 py-1 rounded-md border border-gray-200 text-[10px] text-gray-600 hover:bg-gray-50"
      >
        ✎ Edit
      </button>
      <button
        onClick={onReject}
        className="px-2.5 py-1 rounded-md text-[10px] text-gray-400 hover:text-red-500"
      >
        Reject
      </button>
      <TierChip tier={tier} extraClass="ml-auto" />
    </div>
  );
}

/* ─── Variant 1: stock_match ───
   AI has matched one or more stones/mountings. Lists up to N options with
   a starred recommendation pinned to the top visually. Margin chip tints
   based on %: ≥10 emerald, 5–9 amber, <5 red. Note line for per-option
   caveats (cert lab, hold window, etc.). */

function MarginChip({ pct }: { pct?: number }) {
  if (pct === undefined) return null;
  const tone =
    pct >= 10
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : pct >= 5
      ? "bg-amber-50 text-amber-700 border-amber-200"
      : "bg-red-50 text-red-600 border-red-200";
  return (
    <span
      className={`text-[9px] font-medium px-1.5 py-0.5 rounded border tabular-nums ${tone}`}
    >
      +{formatNumber(pct, { maxDecimals: 2, locale: readLocaleFromStorage() })}% margin
    </span>
  );
}

function StockMatchRow({
  opt,
  starred,
}: {
  opt: StockMatchOption;
  starred: boolean;
}) {
  return (
    <div
      className={`flex items-start gap-2 px-2.5 py-2 rounded-md border ${
        starred
          ? "border-emerald-300 bg-emerald-50/50"
          : "border-gray-200 bg-white"
      }`}
    >
      {starred && (
        <span className="text-[11px] text-emerald-600 mt-0.5" title="AI recommended">
          ★
        </span>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-mono font-semibold text-gray-800">
            {opt.label}
          </span>
          <MarginChip pct={opt.marginPct} />
        </div>
        <div className="text-[10.5px] text-gray-600 mt-0.5">{opt.specs}</div>
        <div className="text-[10.5px] tabular-nums text-gray-500 mt-0.5">
          {opt.priceLine}
        </div>
        {opt.note && (
          <div className="text-[9.5px] text-gray-400 italic mt-0.5">{opt.note}</div>
        )}
      </div>
    </div>
  );
}

function StockMatchCard({
  payload,
  onApprove,
  onEdit,
  onReject,
}: {
  payload: StockMatchPayload;
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
}) {
  /* Pin recommended option to top; order others below. */
  const recommended = payload.options.find((o) => o.id === payload.recommendedId);
  const others = payload.options.filter((o) => o.id !== payload.recommendedId);
  return (
    <div className="border border-emerald-300 bg-white rounded-lg p-2.5">
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
          Stock match
        </span>
        <span className="text-[10px] text-gray-400">
          · {payload.options.length} option{payload.options.length === 1 ? "" : "s"}
        </span>
      </div>
      <div className="text-[11.5px] text-gray-700 leading-snug">
        {payload.summary}
      </div>
      {payload.historyNote && (
        <div className="text-[10px] text-gray-500 italic mt-1">
          {payload.historyNote}
        </div>
      )}
      <div className="flex flex-col gap-1.5 mt-2">
        {recommended && <StockMatchRow opt={recommended} starred />}
        {others.map((o) => (
          <StockMatchRow key={o.id} opt={o} starred={false} />
        ))}
      </div>
      <ActionBar
        accent="emerald"
        onApprove={onApprove}
        onEdit={onEdit}
        onReject={onReject}
        approveLabel="Send recommended"
      />
    </div>
  );
}

/* ─── Variant 2: status_update ───
   AI has detected a state change (bank match, QC pass, ship scan, etc.)
   and drafted the client-facing notification. Shows stage chevron at the
   top, ETA under it, then the exact draft body that will go out. */

function StatusUpdateCard({
  payload,
  onApprove,
  onEdit,
  onReject,
}: {
  payload: StatusUpdatePayload;
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
}) {
  return (
    <div className="border border-blue-300 bg-white rounded-lg p-2.5">
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">
          Status update
        </span>
      </div>
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
          {payload.fromStage}
        </span>
        <span className="text-gray-400 text-[11px]">→</span>
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
          {payload.toStage}
        </span>
      </div>
      {payload.etaNote && (
        <div className="text-[10.5px] text-gray-600 mt-1.5 flex items-center gap-1">
          <span className="text-gray-400">ETA</span>
          <span>{payload.etaNote}</span>
        </div>
      )}
      <div className="mt-2 rounded-md bg-blue-50/60 border border-blue-100 p-2">
        <div className="flex items-center gap-1 mb-0.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-blue-700">
            Draft
          </span>
          {payload.draftLang && <LangTag lang={payload.draftLang} />}
        </div>
        <div className="text-[11.5px] text-gray-800 whitespace-pre-wrap leading-relaxed">
          {payload.draft}
        </div>
      </div>
      <ActionBar
        accent="blue"
        onApprove={onApprove}
        onEdit={onEdit}
        onReject={onReject}
        tier="1"
      />
    </div>
  );
}

/* ─── Variant 3: translation ───
   AI has drafted a reply in a non-English client language. Shows the
   English source Ben would have typed on the left and the target-language
   draft on the right (stacked on narrow viewports). Tone hint sits under
   the source so Ben can verify voice before approving. */

function TranslationCard({
  payload,
  onApprove,
  onEdit,
  onReject,
}: {
  payload: TranslationPayload;
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
}) {
  return (
    <div className="border border-indigo-300 bg-white rounded-lg p-2.5">
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-100 px-1.5 py-0.5 rounded">
          Translation
        </span>
        <span className="text-[10px] text-gray-400 tabular-nums">
          {payload.sourceLang.toUpperCase()} → {payload.targetLang.toUpperCase()}
        </span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {/* Source */}
        <div className="rounded-md bg-gray-50 border border-gray-200 p-2">
          <div className="flex items-center gap-1 mb-0.5">
            <LangTag lang={payload.sourceLang} />
            <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500">
              Source
            </span>
          </div>
          <div className="text-[11.5px] text-gray-700 whitespace-pre-wrap leading-relaxed">
            {payload.sourceText}
          </div>
        </div>
        {/* Target — the actual outbound */}
        <div className="rounded-md bg-indigo-50/60 border border-indigo-200 p-2">
          <div className="flex items-center gap-1 mb-0.5">
            <LangTag lang={payload.targetLang} />
            <span className="text-[9px] font-bold uppercase tracking-wider text-indigo-700">
              Outbound
            </span>
          </div>
          <div className="text-[11.5px] text-gray-800 whitespace-pre-wrap leading-relaxed">
            {payload.translatedText}
          </div>
        </div>
      </div>
      {payload.tone && (
        <div className="text-[10px] text-gray-500 italic mt-1.5">
          Tone: {payload.tone}
        </div>
      )}
      <ActionBar
        accent="indigo"
        onApprove={onApprove}
        onEdit={onEdit}
        onReject={onReject}
        approveLabel="Send translation"
        tier="1"
      />
    </div>
  );
}

/* ─── Variant 4: split_suggestion (phase 8) ───
   AI sees one inbound that contains two workstreams (classic: client
   wants a loose stone AND a custom setting → BR sourcing Deal + OJ
   atelier Deal). Renders a rose-accented card that lists the proposed
   parts as chips; approving opens SplitDealDialog pre-populated (the
   dialog owns the final mutation so the flow is identical to manual).

   Phase 8 scope per brief §2 decision 14 is the *variant stub* — the
   renderer exists and type-checks; wiring to live AI output comes in a
   later phase. Until then the card shows if a Message ever carries
   a `split_suggestion` payload (seed data / test fixtures). */

function SplitSuggestionCard({
  payload,
  onApprove,
  onEdit,
  onReject,
}: {
  payload: SplitSuggestionPayload;
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
}) {
  return (
    <div className="border border-rose-300 bg-white rounded-lg p-2.5">
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 bg-rose-100 px-1.5 py-0.5 rounded">
          Split suggestion
        </span>
        <span className="text-[10px] text-gray-400">
          · {payload.parts.length} part{payload.parts.length === 1 ? "" : "s"}
        </span>
        <span className="text-[10px] text-gray-400 font-mono">
          · from {payload.sourceDealId}
        </span>
      </div>
      <div className="text-[11.5px] text-gray-700 leading-snug">
        {payload.summary}
      </div>
      <div className="flex flex-col gap-1.5 mt-2">
        {payload.parts.map((part, i) => (
          <div
            key={i}
            className="flex items-start gap-2 px-2.5 py-1.5 rounded-md border border-rose-100 bg-rose-50/40"
          >
            <span className="text-[10px] text-rose-600 font-bold mt-0.5">
              {i + 1}.
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-gray-800">
                  {part.title}
                </span>
                <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-600 uppercase">
                  {part.entity}
                </span>
                <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-500 capitalize">
                  {part.type}
                </span>
                <span className="text-[10.5px] tabular-nums text-gray-700 ml-auto">
                  {part.valueHint}
                </span>
              </div>
              {part.rationale && (
                <div className="text-[10px] text-gray-500 italic mt-0.5 leading-snug">
                  {part.rationale}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      <ActionBar
        accent="rose"
        onApprove={onApprove}
        onEdit={onEdit}
        onReject={onReject}
        approveLabel={`Accept split into ${payload.parts.length}`}
      />
    </div>
  );
}

/* ─── Dispatcher — variant switch on `payload.kind` ─── */
export function ProposalCard({
  payload,
  onApprove,
  onEdit,
  onReject,
}: {
  payload: ProposalPayload;
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
}) {
  switch (payload.kind) {
    case "stock_match":
      return (
        <StockMatchCard
          payload={payload}
          onApprove={onApprove}
          onEdit={onEdit}
          onReject={onReject}
        />
      );
    case "status_update":
      return (
        <StatusUpdateCard
          payload={payload}
          onApprove={onApprove}
          onEdit={onEdit}
          onReject={onReject}
        />
      );
    case "translation":
      return (
        <TranslationCard
          payload={payload}
          onApprove={onApprove}
          onEdit={onEdit}
          onReject={onReject}
        />
      );
    case "split_suggestion":
      return (
        <SplitSuggestionCard
          payload={payload}
          onApprove={onApprove}
          onEdit={onEdit}
          onReject={onReject}
        />
      );
    case "inquiry_suggestion":
      return (
        <InquirySuggestionCard
          payload={payload}
          onApprove={onApprove}
          onEdit={onEdit}
          onReject={onReject}
        />
      );
  }
}

/* ─── inquiry_suggestion — AI proposes turning a call into an Inquiry ─── */
function InquirySuggestionCard({
  payload,
  onApprove,
  onReject,
}: {
  payload: InquirySuggestionPayload;
  onApprove?: () => void;
  onEdit?: () => void;
  onReject?: () => void;
}) {
  return (
    <div className="border border-emerald-300 bg-white rounded-lg p-2.5">
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
          Suggested inquiry
        </span>
        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-600 uppercase">
          {payload.entity}
        </span>
        <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-500 capitalize">
          {payload.dealType}
        </span>
      </div>
      <div className="text-[11.5px] text-gray-700 leading-snug">{payload.summary}</div>
      <div className="mt-2 px-2.5 py-1.5 rounded-md border border-emerald-100 bg-emerald-50/40">
        <div className="text-[12px] font-semibold text-gray-800">{payload.title}</div>
        {payload.valueHint && (
          <div className="text-[10.5px] tabular-nums text-gray-600 mt-0.5">{payload.valueHint}</div>
        )}
      </div>
      {/* Create / Dismiss only — an inquiry suggestion has no draft to "edit". */}
      <div className="flex items-center justify-end gap-2 mt-2">
        <button
          onClick={onReject}
          className="px-2.5 py-1 text-[11px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors"
        >
          Dismiss
        </button>
        <button
          onClick={onApprove}
          className="px-3 py-1.5 text-[11px] font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
        >
          Create inquiry
        </button>
      </div>
    </div>
  );
}

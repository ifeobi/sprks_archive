"use client";

/* Dossier lens — the SAME filtered result set regrouped by the record each
 * event touched. Cards newest-touched first; collapsed by default; expand to an
 * inline mini-timeline that REUSES the Logbook's rows + expand. Machine-only
 * records fold into one quiet daily card. */

import { useEffect, useState } from "react";
import type { DossierCard, ActivityFilter, FeedRow } from "./activityTypes";
import { presetEmpty } from "./activityTypes";
import type { HistoryRow } from "./humanize";
import { actionTone, humanActorName } from "./humanize";
import { ToneDot, EntityChips } from "./ActivityShared";
import { FeedRowList } from "./LogbookLens";
import { fetchFeed } from "./activityClient";
import {
  fmtTime,
  fmtInt,
  sectionLabelFor,
  cardRecordLabel,
  machineWords,
  dayLabel,
} from "./humanizeActivity";

/* Right-pointing chevron that rotates to point down when the card is open. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      className={"w-2.5 h-2.5 shrink-0 transition-transform duration-150 " + (open ? "rotate-90" : "")}
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 2 L6.5 5 L3.5 8" />
    </svg>
  );
}

/* Minimal HistoryRow from a card so "Open history →" can deep-link the record. */
function cardAsRow(card: DossierCard): HistoryRow {
  return {
    id: 0,
    at: card.lastAt,
    tableName: card.tableName ?? "app",
    rowPk: card.rowPk,
    action: card.lastAction,
    actorClass: "user",
    actorId: card.lastActorId,
    actorLabel: card.lastActorLabel,
    onBehalfOf: null,
    source: "ui",
    entity: card.entity,
    adminOnly: false,
    changedFields: null,
    oldData: null,
    newData: null,
    intent: null,
    targetLabel: card.targetLabel,
    context: null,
    txid: null,
  };
}

type OpenLink = (row: HistoryRow) => void;

function CardMiniTimeline({
  card,
  baseFilter,
  onOpenLink,
}: {
  card: DossierCard;
  baseFilter: ActivityFilter;
  onOpenLink?: OpenLink;
}) {
  const [rows, setRows] = useState<FeedRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stop = false;
    setLoading(true);
    const isMachineCard = card.kind === "machine_day";
    const to = card.lastAt ? new Date(new Date(card.lastAt).getTime() + 1000).toISOString() : undefined;
    fetchFeed(
      isMachineCard
        ? { ...baseFilter, machine: "only", from: card.firstAt ?? undefined, to, includeViews: true }
        : { ...baseFilter, tables: card.tableName ? [card.tableName] : undefined, rowPk: card.rowPk || undefined },
      { showMachine: true, limit: 100 },
    )
      .then((r) => {
        if (!stop) {
          setRows(r.rows);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.groupKey]);

  if (loading) return <div className="py-2 text-[10px] text-gray-400">Loading history…</div>;
  if (rows.length === 0) return <div className="py-2 text-[10px] text-gray-400">No detail in this range.</div>;
  return (
    <div className="pt-1 feed-rail">
      <FeedRowList rows={rows} baseFilter={baseFilter} onOpenLink={onOpenLink} />
    </div>
  );
}

function RecordCard({
  card,
  baseFilter,
  onOpenLink,
}: {
  card: DossierCard;
  baseFilter: ActivityFilter;
  onOpenLink?: OpenLink;
}) {
  const [open, setOpen] = useState(false);
  const tone = actionTone(card.lastAction);
  const machine = card.kind === "machine_day";

  return (
    <div className="rounded-lg border border-gray-200 bg-white mb-2">
      <div
        className="group flex items-start gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50/50 rounded-lg"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="pt-[3px]">
          <ToneDot tone={machine ? "viewed" : tone} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={"text-[12px] font-semibold " + (machine ? "text-gray-500" : "text-gray-900")}>
              {machine ? "Background housekeeping" : cardRecordLabel(card)}
            </span>
            {!machine && (
              <>
                <span className="text-[9px] uppercase tracking-wide text-gray-400">
                  {sectionLabelFor(card.tableName)}
                </span>
                <EntityChips entity={card.entity} />
              </>
            )}
          </div>
          {/* The summary line IS the expand control: chevron rotates on open,
              the "N changes" count reads clickable (darkens on hover). */}
          {machine ? (
            <div className="text-[11px] mt-0.5">
              <span className="inline-flex items-center gap-1 text-gray-400 group-hover:text-gray-600">
                <Chevron open={open} />
                {machineWords(card.machineSummary, card.n)} across{" "}
                {fmtInt(card.recordCount)} record{card.recordCount === 1 ? "" : "s"} ·{" "}
                {dayLabel(card.lastAt)}
              </span>
            </div>
          ) : (
            <div className="text-[11px] mt-0.5 flex items-center gap-1 flex-wrap">
              <span className="inline-flex items-center gap-1 font-medium text-gray-600 group-hover:text-gray-900">
                <Chevron open={open} />
                {fmtInt(card.n)} change{card.n === 1 ? "" : "s"}
              </span>
              <span className="text-gray-400">
                · last by{" "}
                <span className="font-semibold text-gray-700">{humanActorName(card.lastActorLabel)}</span> ·{" "}
                {fmtTime(card.lastAt)}
              </span>
            </div>
          )}
        </div>
        {!machine && onOpenLink && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenLink(cardAsRow(card));
            }}
            className="shrink-0 pt-0.5 text-[11px] font-medium text-gray-600 hover:text-gray-900 hover:underline underline-offset-2 transition-colors"
          >
            Open history →
          </button>
        )}
      </div>
      {open && (
        <div className="px-4 pb-3 border-t border-gray-100">
          <CardMiniTimeline card={card} baseFilter={baseFilter} onOpenLink={onOpenLink} />
        </div>
      )}
    </div>
  );
}

export function DossierLens({
  cards,
  baseFilter,
  onOpenLink,
}: {
  cards: DossierCard[];
  baseFilter: ActivityFilter;
  onOpenLink?: OpenLink;
}) {
  if (cards.length === 0) {
    const msg = presetEmpty(baseFilter.preset) ?? "No records touched in this range for these filters.";
    return <div className="text-[12px] text-gray-400 py-10 text-center">{msg}</div>;
  }
  return (
    <div>
      {cards.map((c) => (
        <RecordCard key={c.groupKey} card={c} baseFilter={baseFilter} onOpenLink={onOpenLink} />
      ))}
    </div>
  );
}

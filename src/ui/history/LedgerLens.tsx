"use client";

/* Ledger lens — the evidence table. One immutable event per row, NO folding,
 * zebra rows, tabular numerals, tone dot in "Did". Times in Europe/Brussels
 * (labelled once). Clicking a row expands the same humanized detail panel as
 * the Logbook. Machine housekeeping stays hidden behind the filter: when Robots
 * are out, one folded gray summary row at the bottom states the honest count. */

import { Fragment, useState } from "react";
import type { HistoryRow } from "./humanize";
import { actionTone, humanActorName } from "./humanize";
import { presetEmpty } from "./activityTypes";
import { ToneDot, ActorAvatar, EntityChips, ExpandDiff, TONE_TEXT } from "./ActivityShared";
import { fmtTime, fmtInt, verbFor, recordLabel, sectionLabelFor } from "./humanizeActivity";

type OpenLink = (row: HistoryRow) => void;

export function LedgerLens({
  rows,
  machineHiddenCount,
  onShowMachine,
  onOpenLink,
  preset,
}: {
  rows: HistoryRow[];
  machineHiddenCount: number;
  onShowMachine?: () => void;
  onOpenLink?: OpenLink;
  preset?: string | null;
}) {
  const [openId, setOpenId] = useState<number | null>(null);

  if (rows.length === 0 && machineHiddenCount === 0) {
    const msg = presetEmpty(preset) ?? "No activity matches these filters.";
    return <div className="text-[12px] text-gray-400 py-10 text-center">{msg}</div>;
  }

  return (
    <div>
      <div className="text-[10px] text-gray-400 mb-2">Times in Europe/Brussels.</div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-[11px]">
          <thead>
            <tr className="text-[9px] uppercase tracking-wide text-gray-400 border-b border-gray-200">
              <th className="text-left font-medium py-2 px-3 w-14">Time</th>
              <th className="text-left font-medium py-2 px-3">Who</th>
              <th className="text-left font-medium py-2 px-3 w-28">Did</th>
              <th className="text-left font-medium py-2 px-3">To</th>
              <th className="text-left font-medium py-2 px-3">Where</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const tone = actionTone(r.action);
              const expandable = (r.changedFields?.length ?? 0) > 0 || Boolean(r.intent) || Boolean(r.onBehalfOf);
              const open = openId === r.id;
              return (
                <Fragment key={r.id}>
                  <tr
                    className={
                      (i % 2 === 1 ? "bg-gray-50/40 " : "") +
                      (expandable ? "cursor-pointer hover:bg-gray-50 " : "")
                    }
                    onClick={expandable ? () => setOpenId(open ? null : r.id) : undefined}
                  >
                    <td className="py-1.5 px-3 tabular-nums text-gray-400 align-top">{fmtTime(r.at)}</td>
                    <td className="py-1.5 px-3 align-top">
                      <span className="inline-flex items-center gap-1.5">
                        <ActorAvatar row={r} />
                        <span className="font-medium text-gray-800">{humanActorName(r.actorLabel)}</span>
                      </span>
                    </td>
                    <td className="py-1.5 px-3 align-top">
                      <span className="inline-flex items-center gap-1.5">
                        <ToneDot tone={tone} />
                        <span className={TONE_TEXT[tone]}>{verbFor(r.action)}</span>
                      </span>
                    </td>
                    <td className="py-1.5 px-3 align-top text-gray-800">
                      {r.action === "sign_in" || r.action === "sign_out" ? (
                        <span className="text-gray-300">—</span>
                      ) : (
                        <span className="font-semibold">{recordLabel(r)}</span>
                      )}
                    </td>
                    <td className="py-1.5 px-3 align-top">
                      {r.action === "sign_in" || r.action === "sign_out" ? (
                        <span className="text-gray-300">—</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="text-[9px] uppercase tracking-wide text-gray-400">
                            {sectionLabelFor(r.tableName)}
                          </span>
                          <EntityChips entity={r.entity} />
                        </span>
                      )}
                    </td>
                  </tr>
                  {open && (
                    <tr className={i % 2 === 1 ? "bg-gray-50/40" : ""}>
                      <td colSpan={5} className="px-3 pb-2">
                        <ExpandDiff row={r} onOpenLink={onOpenLink} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {machineHiddenCount > 0 && (
        <div className="flex items-center gap-2 border-t border-gray-100 pt-2 mt-1 text-[10px] text-gray-400">
          <span className="w-2 h-2 rounded-full bg-gray-300 inline-block" aria-hidden="true" />
          <span>
            + {fmtInt(machineHiddenCount)} machine update
            {machineHiddenCount === 1 ? "" : "s"} hidden
          </span>
          {onShowMachine && (
            <button onClick={onShowMachine} className="text-gray-500 hover:text-gray-700 underline underline-offset-2">
              show
            </button>
          )}
        </div>
      )}
    </div>
  );
}

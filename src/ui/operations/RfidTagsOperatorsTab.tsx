"use client";

/* RFID → Tags & Operators — who scans, what gets tagged.
 *
 * One screen, three sections:
 *
 *   1. Operators        — NFC card holders + permitted read points.
 *                         A scan is unattributed without an operator
 *                         logged in; this is where you manage them.
 *   2. Tags             — inventory by type / lifecycle, plus the
 *                         Rebind / Retire recovery forms for damaged
 *                         or lost physical tags.
 *   3. Blank-tag pool   — free / allocated / bound; hands out the next
 *                         EPC for a print job, refuses to fabricate
 *                         when the shelf is empty.
 *
 * Lifted from the old single-screen RFID Setup so each entry opens to
 * one focused job — see briefs/rfid-ops-settings-split.md.
 */

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  RfidOperatorsPanel,
  RfidTagsPanel,
} from "@/ui/settings/RfidSettingsPanel";
import {
  useTagPool,
  allocateBlankTag,
  bindTag,
  releaseTag,
  tagPoolCounts,
  type BlankTag,
} from "@/data/tagPool";

function SectionBand({
  title,
  subtitle,
  first,
}: {
  title: string;
  subtitle: string;
  first?: boolean;
}) {
  return (
    <div
      className={
        "px-6 pt-5 pb-2" + (first ? "" : " border-t border-gray-200 mt-2")
      }
    >
      <div className="text-[13px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{subtitle}</div>
    </div>
  );
}

/* Blank-tag pool. Closes the gap where "print a label" had no EPC to
   write to. Shows free/allocated/bound, and hands out the next free
   EPC for a print job (real allocation, persisted). Honest when the
   shelf is empty — it refuses rather than fabricate an EPC. */
function TagPoolPanel() {
  const toast = useToast();
  const pool = useTagPool();
  const c = tagPoolCounts(pool);
  const [lastAllocated, setLastAllocated] = useState<BlankTag | null>(null);

  function handleAllocate() {
    const t = allocateBlankTag();
    if (!t) {
      toast.show(
        "No free blank tags left — encode more onto the shelf before printing.",
        "error",
      );
      return;
    }
    setLastAllocated(t);
    toast.show(`Blank tag ${t.epc} allocated for printing`, "success");
  }

  return (
    <div className="mx-6 mb-6">
      <div className="flex items-center gap-2 mb-2">
        {(
          [
            ["Free", c.free, "bg-emerald-50 text-emerald-700 border-emerald-200"],
            ["Allocated", c.allocated, "bg-amber-50 text-amber-700 border-amber-200"],
            ["Bound", c.bound, "bg-gray-100 text-gray-600 border-gray-200"],
            ["Total", c.total, "bg-white text-gray-700 border-gray-200"],
          ] as const
        ).map(([label, n, cls]) => (
          <div
            key={label}
            className={"px-3 py-1.5 rounded border text-[11px] " + cls}
          >
            <span className="font-semibold tabular-nums">{n}</span>{" "}
            <span className="opacity-70">{label}</span>
          </div>
        ))}
        <button
          onClick={handleAllocate}
          className="ml-auto px-2.5 py-1.5 text-[11px] bg-gray-900 text-white rounded hover:bg-gray-800"
        >
          Allocate next blank tag (print)
        </button>
      </div>
      {lastAllocated && (
        <div className="px-3 py-2 rounded border border-amber-200 bg-amber-50 text-[11px] text-amber-800">
          Allocated <span className="font-mono">{lastAllocated.epc}</span> —
          print its label, stick it on the stone, then bind it below to move
          it to “bound” (or release it back to the shelf).
        </div>
      )}
      {c.allocated > 0 && (
        <div className="mt-2 rounded border border-amber-200 bg-white divide-y divide-amber-100">
          <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
            Allocated tags — finish (bind to a stone) or cancel (release)
          </div>
          {pool
            .filter((t) => t.state === "allocated")
            .map((t) => (
              <AllocatedTagRow key={t.epc} tag={t} />
            ))}
        </div>
      )}
      {c.free === 0 && (
        <div className="px-3 py-2 rounded border border-red-200 bg-red-50 text-[11px] text-red-700">
          Shelf empty — no free blank tags. Encode more before the next
          intake; the system will not fabricate an EPC.
        </div>
      )}
    </div>
  );
}

function AllocatedTagRow({ tag }: { tag: BlankTag }) {
  const toast = useToast();
  const [stoneId, setStoneId] = useState("");
  return (
    <div className="flex items-center gap-2 px-3 py-1.5 text-[11px]">
      <span className="font-mono text-gray-700">{tag.epc}</span>
      <input
        value={stoneId}
        onChange={(e) => setStoneId(e.target.value)}
        placeholder="stone / piece id"
        className="ml-auto w-36 px-2 py-1 border border-gray-200 rounded text-[11px]"
      />
      <button
        disabled={!stoneId.trim()}
        onClick={() => {
          const id = stoneId.trim();
          if (!id) return;
          bindTag(tag.epc, id);
          toast.show(`Bound ${tag.epc} to ${id}`, "success");
        }}
        className="px-2 py-1 rounded border border-emerald-600 bg-emerald-600 text-white disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Bind
      </button>
      <button
        onClick={() => {
          releaseTag(tag.epc);
          toast.show(`Released ${tag.epc} back to the shelf`, "info");
        }}
        className="px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-white"
      >
        Release
      </button>
    </div>
  );
}

export function RfidTagsOperatorsTab() {
  return (
    <div className="h-full overflow-y-auto bg-white">
      <SectionBand
        first
        title="Operators"
        subtitle="NFC card holders and which read points they're allowed to scan at. A scan without an operator is unattributed — manage them here."
      />
      <div className="px-2">
        <RfidOperatorsPanel />
      </div>

      <SectionBand
        title="Tags"
        subtitle="Tag inventory by type and lifecycle. Use Recovery to rebind a damaged tag onto a new EPC or retire one without replacement."
      />
      <div className="px-2">
        <RfidTagsPanel />
      </div>

      <SectionBand
        title="Blank-tag pool"
        subtitle="Pre-encoded tags waiting to be put on a stone. Printing a label hands out the next free one — real intake can't happen without this."
      />
      <TagPoolPanel />
    </div>
  );
}

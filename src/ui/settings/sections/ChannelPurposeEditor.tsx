"use client";

/* ChannelPurposeEditor — operator-editable catalogue of inbox purposes
 * (General / Accounting / Shipping / Auction / …). Lives inside the
 * Inbox-settings "Channel routing" tab.
 *
 * Why editable: Ben's inboxes are named by job (info@ / acc@ / ship@ /
 * auction@) and the set grows over time, so the purpose chips can't be
 * hard-coded. Add / rename / recolour / archive flows through
 * channel-purposes.ts (localStorage override, mirrors users.ts). Ids stay
 * STABLE on rename so already-tagged inboxes keep resolving. "Remove"
 * archives rather than deletes — an inbox tagged with an old purpose still
 * renders its chip.
 */

import { useEffect, useState } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import {
  useAllChannelPurposes,
  CHANNEL_PURPOSE_CHIP_CLS,
  CHANNEL_PURPOSE_TONES,
  type ChannelPurposeTone,
  type ChannelPurposeMeta,
  addChannelPurpose,
  renameChannelPurpose,
  setChannelPurposeTone,
  archiveChannelPurpose,
  restoreChannelPurpose,
  resetChannelPurposes,
} from "@/data/channel-purposes";

/* Solid swatch colour per tone — for the palette dots (the chip classes
   are border/bg/text triples, too pale for a picker dot). */
const TONE_DOT: Record<ChannelPurposeTone, string> = {
  gray: "bg-gray-400",
  emerald: "bg-emerald-400",
  blue: "bg-blue-400",
  amber: "bg-amber-400",
  purple: "bg-purple-400",
  rose: "bg-rose-400",
  teal: "bg-teal-400",
  indigo: "bg-indigo-400",
};

export function ChannelPurposeEditor() {
  const all = useAllChannelPurposes();
  const active = all.filter((p) => !p.archived);
  const archived = all.filter((p) => p.archived);
  const toast = useToast();

  const [newLabel, setNewLabel] = useState("");
  const [newTone, setNewTone] = useState<ChannelPurposeTone>("teal");

  function handleAdd() {
    const label = newLabel.trim();
    if (!label) return;
    if (all.some((p) => p.label.toLowerCase() === label.toLowerCase())) {
      toast.show(`"${label}" already exists.`);
      return;
    }
    addChannelPurpose(label, newTone);
    setNewLabel("");
    setNewTone("teal");
    toast.show(`Added "${label}".`);
  }

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        The tags you pick when wiring an inbox. New inboxes auto-tag from
        their address (acc@ → Accounting, ship@ → Shipping). Rename or add
        your own — already-tagged inboxes keep their tag.
      </div>

      {/* Live preview — exactly what the chips look like in the drawer. */}
      <div className="flex flex-wrap items-center gap-1.5 bg-gray-50/60 border border-gray-100 rounded-lg px-3 py-2">
        <span className="text-[10px] uppercase tracking-wide text-gray-400 mr-1">
          Preview
        </span>
        {active.map((p) => (
          <span
            key={p.id}
            className={
              "px-2 py-0.5 text-[11px] font-medium rounded border " +
              CHANNEL_PURPOSE_CHIP_CLS[p.tone].selected
            }
          >
            {p.label}
          </span>
        ))}
      </div>

      {/* Editable rows */}
      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-50">
        {active.map((p) => (
          <PurposeRow key={p.id} purpose={p} />
        ))}
      </div>

      {/* Add a purpose */}
      <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg px-3 py-2">
        <input
          type="text"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleAdd();
          }}
          placeholder="Add a purpose (e.g. Repairs)"
          className="flex-1 min-w-0 px-2 py-1 text-[12px] text-gray-800 border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
        />
        <TonePicker tone={newTone} onPick={setNewTone} />
        <button
          type="button"
          onClick={handleAdd}
          disabled={!newLabel.trim()}
          className={
            "px-2.5 py-1 text-[11px] font-medium rounded shrink-0 " +
            (newLabel.trim()
              ? "text-white bg-gray-900 hover:bg-gray-800"
              : "text-gray-400 bg-gray-100 cursor-not-allowed")
          }
        >
          Add
        </button>
      </div>

      {/* Archived */}
      {archived.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wide text-gray-400">
            Archived — hidden from the picker, still shown on inboxes that use
            them
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {archived.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] rounded border border-gray-200 bg-gray-50 text-gray-500"
              >
                {p.label}
                <button
                  type="button"
                  onClick={() => restoreChannelPurpose(p.id)}
                  className="text-gray-500 underline underline-offset-2 hover:text-gray-900"
                >
                  restore
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() =>
          confirmDialog({
            title: "Reset purposes to defaults?",
            body: "Your custom and renamed purposes will be removed. Inboxes keep their saved tag; it just may show the default label again.",
            tone: "red",
            confirmLabel: "Reset",
            onConfirm: () => {
              resetChannelPurposes();
              toast.show("Purposes reset to defaults.");
            },
          })
        }
        className="text-[10px] text-gray-400 hover:text-gray-700 underline underline-offset-2"
      >
        Reset to defaults
      </button>
    </div>
  );
}

/* One editable purpose row: recolour (palette dots) · rename (inline
   input, commits on blur/Enter) · archive. `other` can't be archived
   (it's the escape valve). */
function PurposeRow({ purpose }: { purpose: ChannelPurposeMeta }) {
  const [label, setLabel] = useState(purpose.label);
  const toast = useToast();

  /* Keep the field in sync when the catalogue changes elsewhere. */
  useEffect(() => setLabel(purpose.label), [purpose.label]);

  function commit() {
    const trimmed = label.trim();
    if (!trimmed) {
      setLabel(purpose.label);
      return;
    }
    if (trimmed !== purpose.label) renameChannelPurpose(purpose.id, trimmed);
  }

  const canArchive = purpose.id !== "other";

  return (
    <div className="flex items-center gap-2 px-3 py-2">
      <span
        className={
          "w-2.5 h-2.5 rounded-full shrink-0 " + TONE_DOT[purpose.tone]
        }
        aria-hidden
      />
      <input
        type="text"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setLabel(purpose.label);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="flex-1 min-w-0 px-2 py-1 text-[12px] text-gray-800 border border-transparent rounded bg-transparent hover:border-gray-200 focus:border-gray-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-gray-300"
      />
      <TonePicker
        tone={purpose.tone}
        onPick={(t) => setChannelPurposeTone(purpose.id, t)}
      />
      <button
        type="button"
        onClick={() => {
          if (!canArchive) {
            toast.show("“Other” is the catch-all — it can't be removed.");
            return;
          }
          archiveChannelPurpose(purpose.id);
          toast.show(`Archived "${purpose.label}".`);
        }}
        disabled={!canArchive}
        className={
          "px-1.5 py-0.5 text-[14px] leading-none shrink-0 " +
          (canArchive
            ? "text-gray-400 hover:text-red-600"
            : "text-gray-200 cursor-not-allowed")
        }
        aria-label="Archive purpose"
        title={canArchive ? "Remove (archive)" : "The catch-all can't be removed"}
      >
        ×
      </button>
    </div>
  );
}

/* Compact colour palette — 8 dots, the current one ringed. */
function TonePicker({
  tone,
  onPick,
}: {
  tone: ChannelPurposeTone;
  onPick: (t: ChannelPurposeTone) => void;
}) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      {CHANNEL_PURPOSE_TONES.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onPick(t)}
          className={
            "w-3.5 h-3.5 rounded-full transition-transform hover:scale-110 " +
            TONE_DOT[t] +
            (t === tone
              ? " ring-2 ring-offset-1 ring-gray-400"
              : " opacity-60 hover:opacity-100")
          }
          aria-label={`Colour ${t}`}
          title={t}
        />
      ))}
    </div>
  );
}

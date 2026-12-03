"use client";

/* ═══ StatusChip — visible, labelled stone-status primitive ═══════════════
   Per singles-chrome-merge.md §7a (Pass 2, locked 2026-04-23).

   Replaces the 2px left-edge color bar that required users to memorize
   7 colors × 15+ codes with no in-app legend. Chip carries the status
   code as TEXT (e.g. AVL-INS, HLD-CO, PRT-LAB) in its own tone-appropriate
   color, and a title-attr tooltip explains the code in plain language.

   One piece of data, one affordance, self-explaining. Future sub-statuses
   (Announced / Confirmed-incoming / In-Transit) slot in as new codes, not
   new mystery colors. */

import type { ReactNode } from "react";
import { statusCodeToTone, STATUS_GROUP_META, type StatusGroup } from "@/data/carats-settings";
import type { StatusTone } from "@/ui/tokens";
import { SL } from "@/data/stones";

const SL_MAP = SL as Record<string, string>;

/* Tone classes — chip is gray-bg + gray-text with a 3px colored LEFT
   border in the tone color (emerald/amber/orange/red/teal). The status
   code itself carries the information; the colored stripe carries the
   category. Calmer than a full color-tint chip in dense lists, and
   matches the SPRKS Movement card convention (status = tone signal,
   never a color block). Dark mode handled by the gray var-flip in
   globals.css — no `dark:` variants needed. Gray "done" carries no
   colored stripe (neutral all around). Locked 2026-05-22 (was full
   color-tinted chip per singles-chrome-merge.md §7a). */
const TONE_LEFT_BORDER: Record<StatusTone, string> = {
  emerald:  "border-l-emerald-500",
  amber:    "border-l-amber-500",
  orange:   "border-l-orange-500",
  red:      "border-l-red-500",
  gray:     "border-l-gray-300",
  incident: "border-l-gray-500",
  virtual:  "border-l-teal-500",
};

/* Shared chip shell — the box geometry the status tag uses (padding, border,
   radius, size). Module-private now: MovementStatusChip (Option E) was the
   only other consumer and it was removed (2026-06-06, availability-only
   lists), so this no longer needs to be exported. Tone border + text colour
   + font are layered on by each caller. */
const CHIP_BASE =
  "items-center rounded border border-gray-200 border-l-[3px] bg-gray-50 whitespace-nowrap";
/* Two geometries. `md` (default) is the canonical dense-list chip used across
   Singles etc. `xs` is a tighter variant for very narrow columns (Metals
   supplies list) — smaller text + hugging padding so the pill fits a slim,
   resizable STATUS column without clipping the label. */
const CHIP_SIZE: Record<"md" | "xs", string> = {
  md: "px-1.5 py-[1px] text-[9.5px]",
  xs: "px-1 py-0 text-[9px]",
};

type Props = {
  /** Status code — e.g. "AVL-INS", "HLD-CO", "PRT-LAB". */
  code: string;
  /** Optional click handler (e.g. filter list to this status). When set,
      renders as a button with hover affordance. */
  onClick?: () => void;
  /** Render only the code with no tooltip wrapper — used inside composed
      tooltips that build their own title. Rare. */
  bare?: boolean;
  /** Domain override for the color tone. Defaults to the stone/parcel
      `statusCodeToTone` lookup. Pass an explicit tone for gems (which
      have codes like AVL-OJ that escape the stone group default). */
  tone?: StatusTone;
  /** Domain override for the sub-label shown in the tooltip's first line.
      Defaults to the stone `SL` short-label map. Pass the gem or jewel
      label explicitly when the code isn't a stone. */
  shortLabel?: string;
  /** Domain override for the tooltip's group-description second line.
      Defaults to STATUS_GROUP_META[group].desc from carats-settings. */
  groupDescription?: string;
  /** Font family for the chip's label. "code" (default) uses font-mono
      with tight tracking — good for stone/gem status codes like
      AVL-INS. "text" uses the default sans family — better for
      long-form domain labels like "In Production" (jewels). */
  font?: "code" | "text";
  /** Fill the parent cell so a column of chips share one width (label
      centered). Used in the Singles inventory table so the status tags +
      movement tags all line up at a single width (2026-05-31). Default is
      inline / size-to-content. */
  block?: boolean;
  /** Override the visible chip text. By default the chip shows the raw
      status CODE (e.g. "AVL-INS"); pass a friendly word when the code is
      a sentinel that shouldn't be exposed to the operator (e.g. the
      archive sentinel "VRT-PO" → "Archived"). The tooltip still carries
      the real code. */
  displayLabel?: string;
  /** Chip geometry. "md" (default) is the canonical dense-list size; "xs"
      is a tighter variant for very narrow, resizable columns. */
  size?: "md" | "xs";
};

export function StatusChip({
  code,
  onClick,
  bare,
  tone,
  shortLabel,
  groupDescription,
  font = "code",
  block = false,
  displayLabel,
  size = "md",
}: Props) {
  const safeCode = code ?? "";
  const resolvedTone = tone ?? statusCodeToTone(safeCode);
  const resolvedShort = shortLabel ?? displayLabel ?? SL_MAP[safeCode] ?? "";
  const group = (safeCode.split("-")[0] || "AVL") as StatusGroup;
  const groupMeta = STATUS_GROUP_META[group];
  const resolvedGroupDesc =
    groupDescription ?? (groupMeta ? `${groupMeta.label}: ${groupMeta.desc}` : undefined);

  const tooltip = bare
    ? undefined
    : [
        resolvedShort ? `${safeCode} — ${resolvedShort}` : safeCode,
        resolvedGroupDesc ?? null,
      ]
        .filter(Boolean)
        .join("\n");

  const fontClasses =
    font === "code" ? "font-mono font-semibold tracking-tight" : "font-semibold";
  const layout = block
    ? "flex w-full justify-center overflow-hidden"
    : "inline-flex justify-center";
  const className =
    layout +
    " " +
    CHIP_BASE +
    " " +
    CHIP_SIZE[size] +
    " text-gray-700 " +
    fontClasses +
    " " +
    TONE_LEFT_BORDER[resolvedTone] +
    (onClick ? " cursor-pointer hover:bg-gray-100 transition" : "");

  const content: ReactNode = displayLabel ?? safeCode;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} title={tooltip} className={className}>
        {content}
      </button>
    );
  }
  return (
    <span title={tooltip} className={className}>
      {content}
    </span>
  );
}

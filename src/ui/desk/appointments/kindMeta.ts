/* Shared metadata for the 5 appointment engagement kinds.
   Per briefs/appointments-workflow-anchored.md §4.1, §4.2, §4.5.

   Owns: the chip color, the icon glyph, the operator-facing label, and
   the kind picker description. Single source of truth so the chip on a
   row, the picker tile, and the detail-panel header band all agree. */

import type { AppointmentKind } from "@/ui/desk/DeskStore";

export type KindMeta = {
  kind: AppointmentKind;
  label: string;
  description: string;
  icon: string;          /* single-char/emoji glyph for the picker tile */
  /* Kind chip stays monochrome across all 5 kinds (gray-100 on gray-600)
     so the row reads like every other Desk list — entity color owns the
     time block, status owns the time-text tone, kind sits quietly with
     just an icon + label. Tile fields below keep a hint of color since
     the picker is a one-shot create surface where differentiation helps. */
  chipBg: string;
  chipText: string;
  /* Picker-tile accent (slightly brighter than chip — tile hovers visible). */
  tileBg: string;
  tileBorder: string;
  tileText: string;
};

export const KIND_META: Record<AppointmentKind, KindMeta> = {
  viewing: {
    kind: "viewing",
    label: "Stone viewing",
    description: "Customer comes to see stones. Pin a stone list; capture reactions after.",
    icon: "💎",
    chipBg: "bg-gray-100",
    chipText: "text-gray-600",
    tileBg: "bg-gray-50 hover:bg-gray-50",
    tileBorder: "border-gray-200",
    tileText: "text-gray-700",
  },
  fitting: {
    kind: "fitting",
    label: "Atelier fitting",
    description: "Client tries a piece. Linked to a work order or jewel.",
    icon: "💍",
    chipBg: "bg-gray-100",
    chipText: "text-gray-600",
    tileBg: "bg-blue-50/40 hover:bg-blue-50",
    tileBorder: "border-blue-200",
    tileText: "text-blue-800",
  },
  retail: {
    kind: "retail",
    label: "Retail visit",
    description: "Drop-off, pickup, sale, or browse at the shop.",
    icon: "🏬",
    chipBg: "bg-gray-100",
    chipText: "text-gray-600",
    tileBg: "bg-orange-50/40 hover:bg-orange-50",
    tileBorder: "border-orange-200",
    tileText: "text-orange-700",
  },
  supplier: {
    kind: "supplier",
    label: "Supplier visit",
    description: "Supplier brings stones or pieces — may seed a stone list.",
    icon: "📦",
    chipBg: "bg-gray-100",
    chipText: "text-gray-600",
    tileBg: "bg-emerald-50/40 hover:bg-emerald-50",
    tileBorder: "border-emerald-200",
    tileText: "text-emerald-700",
  },
  sales: {
    kind: "sales",
    label: "Sales meeting",
    description: "Generic commercial call. Optionally linked to an inquiry.",
    icon: "🤝",
    chipBg: "bg-gray-100",
    chipText: "text-gray-600",
    tileBg: "bg-gray-50/40 hover:bg-gray-50",
    tileBorder: "border-gray-200",
    tileText: "text-gray-600",
  },
};

export const KIND_ORDER: AppointmentKind[] = [
  "viewing",
  "fitting",
  "retail",
  "supplier",
  "sales",
];

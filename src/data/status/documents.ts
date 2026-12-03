/* ═══ Documents status → tone ═════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Documents.

   Documents in SPRKS come in families (Sales SI/PF/CN, Purchases PI/PS,
   Consignments CO/CI, Work WO/CWR, Reports VR/ST, Shipping DN/RN/SS).
   Each family has its own status vocabulary, but all collapse to the
   same 5-tone palette.

   This mapper takes the family + status string and returns a canonical
   StatusTone. The family determines the default; the status strings
   that override it are listed inline. */

import type { StatusTone } from "@/ui/tokens";

export type DocFamily =
  | "sales" // SI / PF / CN
  | "purchase" // PI / PS
  | "consignment" // CO / CI
  | "work" // WO / CWR
  | "report" // VR / ST
  | "shipping"; // DN / RN / SS

export function documentStatusToTone(
  family: DocFamily,
  status: string | null | undefined,
): StatusTone {
  const s = (status ?? "").trim().toLowerCase();
  if (!s || s === "cancelled" || s === "closed" || s === "archived" || s === "void") {
    return "gray";
  }

  switch (family) {
    case "sales":
      if (s === "paid" || s === "confirmed" || s === "accepted") return "emerald";
      if (s === "pro forma" || s === "partial" || s === "partial pay") return "orange";
      if (s === "overdue" || s === "blocked") return "red";
      return "amber"; // sent / awaiting

    case "purchase":
      if (s === "paid" || s === "confirmed") return "emerald";
      if (s === "overdue") return "red";
      return "amber"; // received / pending

    case "consignment":
      if (s === "recalled" || s === "sold") return "emerald";
      if (s === "out" || s === "on memo") return "orange";
      if (s === "overdue") return "red";
      if (s === "returned") return "gray";
      return "amber"; // nearing due

    case "work":
      if (s === "complete") return "emerald";
      if (s === "assigned" || s === "paused") return "orange";
      if (s === "late" || s === "blocked") return "red";
      return "amber"; // in progress / qc

    case "report":
      if (s === "signed" || s === "delivered") return "emerald";
      return "amber"; // draft / reviewed

    case "shipping":
      if (s === "delivered") return "emerald";
      if (s === "pickup" || s === "depot") return "orange";
      if (s === "exception" || s === "customs hold") return "red";
      return "amber"; // in transit
  }
}

export const DOC_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Complete / delivered",
  amber: "In progress / pending",
  orange: "Soft hold / partial",
  red: "Overdue or blocked",
  gray: "Cancelled or closed",
};

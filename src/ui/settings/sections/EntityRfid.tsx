"use client";

/* ═══ EntityRfid — RFID stations section ═══

   Delegates to the existing per-entity RFID settings components, rendered
   in page mode. This gives Ben one source of truth for the underlying
   device/policy data while letting users reach it from two angles:
   by module (rules) or by entity (instances).

   Used by: BR, OJ, GD */

import { CaratsRfidSettings } from "@/ui/settings/CaratsRfidSettings";
import { JewelsRfidSettings } from "@/ui/settings/JewelsRfidSettings";
import { GdRfidSettings } from "@/ui/settings/GdRfidSettings";

/* ─── Props ─── */

type EntityRfidProps = {
  entity: "br" | "oj" | "gd";
};

/* ─── Component ─── */

export function EntityRfid({ entity }: EntityRfidProps) {
  switch (entity) {
    case "br":
      return <CaratsRfidSettings mode="page" />;
    case "oj":
      return <JewelsRfidSettings mode="page" />;
    case "gd":
      return <GdRfidSettings mode="page" />;
  }
}

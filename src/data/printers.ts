/* ═══ Printers — registry + types ═══
   Phase A mock data. Phase B: backed by Atlas `Printer` table + live Zebra
   RZ400 status from each entity's SiteNet poller.

   Three physical Zebra RZ400 printers installed across SPRKS (one per entity).
   All labels are interchangeable between all 3 printers as long as the
   destination printer has the right label roll loaded. */
/* eslint-disable */

export type LabelType = "ZIPRD3016013" | "SLIM_JEWELRY";

export type PrinterStatus =
  | "online"
  | "offline"
  | "paper-low"
  | "paper-out"
  | "error";

export type Printer = {
  id: string; // "PRN-BR-01"
  label: string; // "BR 1st floor"
  entity: "BR" | "OJ" | "GD";
  location: string; // physical location string
  model: "Zebra RZ400";
  transport: "network" | "USB";
  ipAddress?: string;
  labelTypesLoaded: LabelType[];
  status: PrinterStatus;
  labelsRemaining: number; // estimated per current roll
  isDefaultForEntity: boolean;
  lastPrintAt: string | null;
};

/* ═══ Registry ═══ */

export const printers: Printer[] = [
  {
    id: "PRN-BR-01",
    label: "BR 1st floor",
    entity: "BR",
    location: "Antwerp · Hoveniersstraat 19 · 1st floor · Asma's desk",
    model: "Zebra RZ400",
    transport: "network",
    ipAddress: "10.10.4.20",
    labelTypesLoaded: ["ZIPRD3016013"],
    status: "online",
    labelsRemaining: 420,
    isDefaultForEntity: true,
    lastPrintAt: null,
  },
  {
    id: "PRN-OJ-01",
    label: "OJ 2nd floor",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · D1 design desk",
    model: "Zebra RZ400",
    transport: "network",
    ipAddress: "10.10.5.30",
    labelTypesLoaded: ["ZIPRD3016013", "SLIM_JEWELRY"],
    status: "online",
    labelsRemaining: 180,
    isDefaultForEntity: true,
    lastPrintAt: null,
  },
  {
    id: "PRN-GD-01",
    label: "SampleRetailCo",
    entity: "GD",
    location: "Paris · Rue Cadet · SampleRetailCo counter",
    model: "Zebra RZ400",
    transport: "network",
    ipAddress: "192.168.10.20",
    labelTypesLoaded: ["ZIPRD3016013", "SLIM_JEWELRY"],
    status: "online",
    labelsRemaining: 350,
    isDefaultForEntity: true,
    lastPrintAt: null,
  },
];

/* ═══ Lookups ═══ */

export const printerById = (id: string): Printer | undefined =>
  printers.find((p) => p.id === id);

export const defaultPrinterForEntity = (
  entity: Printer["entity"],
): Printer | undefined =>
  printers.find((p) => p.entity === entity && p.isDefaultForEntity);

/** Printers capable of producing the given label type (roll loaded). */
export const printersCapableOf = (labelType: LabelType): Printer[] =>
  printers.filter((p) => p.labelTypesLoaded.includes(labelType));

/** Human-readable status label. */
export const printerStatusLabel: Record<PrinterStatus, string> = {
  "online": "Online",
  "offline": "Offline",
  "paper-low": "Paper low",
  "paper-out": "Paper out",
  "error": "Error",
};

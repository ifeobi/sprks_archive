/* ═══ zplGenerator — stone/piece → ZPL (Zebra Programming Language) ═══
   Pure function. Produces the ZPL command string that would be sent to a
   Zebra RZ400 to print a label.

   Phase A: the output is logged via console.log and copied to the print
   queue record (so Settings → Label templates can show a live preview).
   Phase B: forwarded to the NestJS API `/printers/:id/send`, which pushes
   it to the printer via the SiteNet bridge.

   Two label types (see §6 of rfid-intake-labeling.md):
   - ZIPRD3016013 (~67×13mm) — full sticker with QR, stone ID, description,
     cert number, RFID embedded.
   - SLIM_JEWELRY (TBD) — narrow label with thread hole, QR + WO id only. */

import type { LabelType } from "@/data/printers";

/* ═══ Input types — intentionally loose so Singles can pass its local Stone ═══ */

export type StonePrintInput = {
  id: string;
  lab?: string;
  shp?: string;
  shape?: string;
  ct?: number;
  color?: string;
  clar?: string;
  make?: string;
  fl?: string;
  rep?: string;
  /** For gems — overrides the description line if present. */
  gemOverride?: string;
};

export type PiecePrintInput = {
  /** Work order id, e.g. "WO26-200" */
  workOrderId: string;
  /** Short spec for the piece, e.g. "18k RG ring · 0.30ct". Optional. */
  spec?: string;
};

export type LabelSettings = {
  /** Include a 1D barcode alongside the QR — only if it fits. Q8 decision. */
  include1dBarcode: boolean;
  /** Include the full cert number (e.g. "GIA3505169166"). */
  includeCertNumber: boolean;
};

export const DEFAULT_LABEL_SETTINGS: LabelSettings = {
  include1dBarcode: false,
  includeCertNumber: true,
};

/* ═══ Shape / make / fl shorthands ═══ */

const SHAPE_SHORT: Record<string, string> = {
  "Round": "RBC",
  "Brilliant": "RBC",
  "BR": "RBC",
  "RBC": "RBC",
  "Oval": "OV",
  "OV": "OV",
  "Emerald": "EM",
  "EM": "EM",
  "Shield Emerald": "SEM",
  "SEM": "SEM",
  "Pear": "PS",
  "PS": "PS",
  "Princess": "PRN",
  "PRN": "PRN",
  "Heart": "HS",
  "HS": "HS",
  "Marquise": "MQ",
  "MQ": "MQ",
  "Cushion": "CU",
  "CU": "CU",
  "Radiant": "RAD",
  "RAD": "RAD",
  "Asscher": "ASC",
  "ASC": "ASC",
  "Square Emerald": "SQ-EM",
  "SQ-EM": "SQ-EM",
};

const MAKE_SHORT: Record<string, string> = {
  "EX-EX-EX": "3X",
  "EX-EX": "2X",
  "EX-VG": "2X",
  "VG-VG": "VG",
  "GD-VG-VG": "GD",
  "GD-VG": "GD",
  "FR-FR": "FR",
};

const FL_SHORT: Record<string, string> = {
  N: "N",
  NONE: "N",
  FNT: "F",
  FAINT: "F",
  SLT: "F",
  VSLT: "F",
  MED: "M",
  STG: "S",
  VSTG: "S",
};

export function shapeShorthand(shape: string): string {
  if (!shape) return "";
  return SHAPE_SHORT[shape] ?? shape.slice(0, 4).toUpperCase();
}

export function makeShorthand(make: string): string {
  if (!make) return "";
  return MAKE_SHORT[make] ?? make;
}

export function flShorthand(fl: string): string {
  if (!fl) return "";
  const key = fl.toUpperCase();
  return FL_SHORT[key] ?? fl.slice(0, 1).toUpperCase();
}

/** Formats the description line for a stone sticker.
    - GIA-certified:        "GIA RBC 3,01 G VS1 3X N"
    - HRD/IGI/GCAL etc:     "HRD RBC 3,01 G VS1 3X N"
    - Uncertified (NON, ""): "RBC 1,50 G-H VS 3X N"
    - Gems (gemOverride):   custom grammar ("Ruby Burma 2,50ct heated") */
export function formatStoneDescription(stone: StonePrintInput): string {
  if (stone.gemOverride) return stone.gemOverride;

  const ct = stone.ct?.toFixed(2).replace(".", ",") ?? "";
  const shape = shapeShorthand(stone.shape ?? stone.shp ?? "");
  const parts: string[] = [];

  const lab = (stone.lab ?? "").trim().toUpperCase();
  const isCertified = lab && lab !== "NON" && lab !== "NONE";
  if (isCertified) parts.push(lab);
  if (shape) parts.push(shape);
  if (ct) parts.push(ct);
  if (stone.color) parts.push(stone.color);
  if (stone.clar) parts.push(stone.clar);
  if (stone.make) {
    const mk = makeShorthand(stone.make);
    if (mk) parts.push(mk);
  }
  if (stone.fl) {
    const fl = flShorthand(stone.fl);
    if (fl) parts.push(fl);
  }
  return parts.join(" ");
}

/** Formats the cert-number line (e.g. "GIA3505169166"). */
export function formatCertNumber(stone: StonePrintInput): string | null {
  const lab = (stone.lab ?? "").trim().toUpperCase();
  if (!lab || lab === "NON" || !stone.rep) return null;
  return `${lab}${stone.rep}`;
}

/* ═══ ZPL output ═══ */

/** Generates ZPL for a stone sticker (ZIPRD3016013).
    The RFID write command (^RFW) uses a placeholder EPC because under
    Q1-Option-B the tag is bound at first-read, not at print time. */
export function generateStoneStickerZpl(
  stone: StonePrintInput,
  settings: LabelSettings = DEFAULT_LABEL_SETTINGS,
): string {
  const desc = formatStoneDescription(stone);
  const cert = settings.includeCertNumber ? formatCertNumber(stone) : null;

  const lines: string[] = [
    "^XA",
    "^PW540",     // 67mm @ 203dpi
    "^LL104",     // 13mm
    "^CI28",      // UTF-8
    /* QR — encodes just the stone ID per Q (a) */
    `^FO20,20^BQN,2,4^FDQA,${stone.id}^FS`,
    /* Stone ID text */
    `^FO140,20^A0N,22,22^FDID: ${stone.id}^FS`,
    /* Description */
    `^FO140,48^A0N,20,20^FD${desc}^FS`,
  ];
  if (cert) {
    lines.push(`^FO140,72^A0N,18,18^FD${cert}^FS`);
  }
  if (settings.include1dBarcode && stone.rep) {
    /* Code128 1D barcode on the right edge (diamond-bourse interop) */
    lines.push(`^FO400,20^BY2^BCN,40,N,N^FD${stone.rep}^FS`);
  }
  /* RFID write — first-read-bind: printer leaves the factory EPC. This
     command would normally write a specific EPC; under Option B we skip it
     and the reader binds on detection. Kept commented for Phase B. */
  // lines.push(`^RFW,H^FD${epc}^FS`);
  lines.push("^XZ");
  return lines.join("\n");
}

/** Generates ZPL for a slim jewelry piece label (TBD hardware). */
export function generatePieceSlimZpl(piece: PiecePrintInput): string {
  return [
    "^XA",
    "^PW320",
    "^LL80",
    "^CI28",
    `^FO20,15^BQN,2,3^FDQA,${piece.workOrderId}^FS`,
    `^FO110,22^A0N,26,26^FD${piece.workOrderId}^FS`,
    `^FO110,52^A0N,16,16^FD${piece.spec ?? ""}^FS`,
    "^XZ",
  ].join("\n");
}

/** Dispatch by label type. */
export function generateZpl(
  labelType: LabelType,
  payload: StonePrintInput | PiecePrintInput,
  settings: LabelSettings = DEFAULT_LABEL_SETTINGS,
): string {
  if (labelType === "SLIM_JEWELRY") {
    return generatePieceSlimZpl(payload as PiecePrintInput);
  }
  return generateStoneStickerZpl(payload as StonePrintInput, settings);
}

/* Phase A mock data. Phase B: replace with API endpoint. */
/* ═══ JEWELS SETTINGS — production workflow, operations, lanes, QC, pricing ═══
   Pattern follows carats-settings.ts: typed exports with realistic defaults.
   Phase B: these values will be read/written via API from WorkflowTemplate,
   OperationConfig, LaneConfig, and PricingDefault Prisma tables. */

/* ─── Types ─── */

export type WorkflowTemplate = {
  id: string;
  name: string;
  description: string;
  opCodes: string[];
  isActive: boolean;
};

export type OperationDef = {
  code: string;
  label: string;
  lane: "DSG" | "PTBC" | "BNH" | "QBD";
  defaultDur: string;
  defaultAssignee: string | null;
  billable: boolean;
  rate: number;
  rateUnit: "hour" | "flat" | "per-gram" | "per-stone";
};

export type LaneDef = {
  code: string;
  name: string;
  color: string;
  border: string;
  text: string;
};

export type LanePreset = {
  count: number;
  description: string;
  lanes: LaneDef[];
  /** Which lane each operation code maps to in this preset.
      Overrides the `lane` field on OperationDef. */
  opToLane: Record<string, string>;
};

/** Palette for custom lane colors — 10 pre-tuned combinations
    (background, border, text) that look good on white. */
export const LANE_COLOR_PALETTE: Array<{ label: string; color: string; border: string; text: string }> = [
  { label: "Indigo",  color: "#EEF2FF", border: "#c7d2fe", text: "#4338ca" },
  { label: "Amber",   color: "#FEF3C7", border: "#fcd34d", text: "#92400e" },
  { label: "Teal",    color: "#CCFBF1", border: "#5eead4", text: "#0f766e" },
  { label: "Violet",  color: "#F5F3FF", border: "#c4b5fd", text: "#5b21b6" },
  { label: "Orange",  color: "#FFF7ED", border: "#fdba74", text: "#9a3412" },
  { label: "Lime",    color: "#F7FEE7", border: "#bef264", text: "#4d7c0f" },
  { label: "Rose",    color: "#FFF1F2", border: "#fda4af", text: "#be123c" },
  { label: "Sky",     color: "#F0F9FF", border: "#7dd3fc", text: "#0369a1" },
  { label: "Yellow",  color: "#FEFCE8", border: "#fde68a", text: "#854d0e" },
  { label: "Emerald", color: "#ECFDF5", border: "#6ee7b7", text: "#065f46" },
];

export const MAX_LANES = 8;

export type QcCheckDef = {
  id: string;
  label: string;
  description: string;
  appliesTo: string[];
  required: boolean;
};

export type PricingDefaults = {
  laborRate: number;
  materialMarkup: number;
  designFee: number;
  castingFee: number;
  settingFee: number;
  rhodiumFee: number;
  photoFee: number;
  hallmarkFee: number;
  engravingFeeText: number;
  engravingFeePattern: number;
  rushSurcharge: number;
  packagingFee: number;
  /* Complexity (form-rethink 2026-06-12) — made-to-order builds only
     (Custom / Design Only / Client-design). The complexity pick scales
     bench labor and, on "complex", adds a flat surcharge line. */
  complexityFee: number;            // € flat — added on "complex" builds
  complexitySimpleLaborX: number;   // × on labor hours for "simple"
  complexityComplexLaborX: number;  // × on labor hours for "complex"
};

/* ─── Workflow Templates ─── */

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "cad-cast",
    name: "Custom CAD\u2192Cast",
    description: "Full bespoke piece: CAD design, 3D print, lost-wax cast, bench work, setting, finish",
    opCodes: ["DSG-CAD","DSG-RENDER","DSG-QUOTE","DSG-APPROVAL","PRT-LAYOUT","PRT-PRINT","PRT-WASH","TRB-TREE","TRB-BURNOUT","CAS-POUR","CAS-PRECLEAN","BNH-CLEAN","BNH-ASSEMBLY","SET-PRONG","FIN-POLISH","PLT-RHODIUM","QC","MED-PHOTO","SHP-PACK"],
    isActive: true,
  },
  {
    id: "design-only",
    name: "Design Only",
    description: "CAD renders and file export for client, no physical production",
    opCodes: ["DSG-CAD","DSG-RENDER","DSG-RENDER2","DSG-EXPORT"],
    isActive: true,
  },
  {
    id: "casting-b2b",
    name: "Casting Service B2B",
    description: "Client sends files/waxes, atelier does casting only. Batch jobs.",
    opCodes: ["PRT-LAYOUT","PRT-PRINT","PRT-WASH","TRB-TREE","TRB-FLASK","TRB-BURNOUT","CAS-POUR","CAS-QUENCH","CAS-CUT","CAS-PRECLEAN","BAT-QC"],
    isActive: true,
  },
  {
    id: "handmade",
    name: "Handmade",
    description: "Bench-crafted from stock metal with forging, shaping, and hand finishing",
    opCodes: ["DSG-CAD","DSG-APPROVAL","BNH-CLEAN","BNH-ASSEMBLY","BNH-LASER","FIN-POLISH","SET-BEZEL","FIN-FINISH","HLM-HALLMARK","ENG-TEXT","FIN-TOUCH","QC"],
    isActive: true,
  },
  {
    id: "setting-service",
    name: "Setting Service",
    description: "Client sends mounting + stones, atelier does setting, finishing, and QC",
    opCodes: ["BNH-CLEAN","BNH-ASSEMBLY","SET-PRONG","FIN-POLISH","PLT-RHODIUM","QC"],
    isActive: true,
  },
  {
    id: "repair",
    name: "Repair",
    description: "Resize, fix, refinish, re-rhodium an existing piece",
    opCodes: ["DSG-INTAKE","BNH-RESIZE","FIN-POLISH","PLT-RHODIUM","QC","SHP-PACK"],
    isActive: true,
  },
  {
    id: "polish-rhodium",
    name: "Polish & Rhodium",
    description: "Quick refresh service: polish and re-plate",
    opCodes: ["FIN-POLISH","PLT-RHODIUM","QC","SHP-PACK"],
    isActive: true,
  },
  {
    id: "engraving-only",
    name: "Engraving Only",
    description: "Text or pattern engraving on existing piece",
    opCodes: ["ENG-TEXT","FIN-TOUCH","QC","SHP-PACK"],
    isActive: true,
  },
  {
    id: "qc-ship",
    name: "QC & Ship",
    description: "Incoming piece from external source: inspect, photograph, ship",
    opCodes: ["QC","MED-PHOTO","SHP-PACK"],
    isActive: true,
  },
  {
    id: "cad-cast-no-bench",
    name: "CAD + Cast (no bench)",
    description: "Cast only \u2014 client finishes bench work themselves",
    opCodes: ["DSG-CAD","DSG-RENDER","DSG-APPROVAL","PRT-LAYOUT","PRT-PRINT","PRT-WASH","TRB-TREE","TRB-BURNOUT","CAS-POUR","CAS-PRECLEAN"],
    isActive: false,
  },
  {
    id: "stone-setting",
    name: "Stone Sourcing + Setting",
    description: "Atelier sources stones from BR inventory, then sets them in client\u2019s mounting",
    opCodes: ["SRC-STONE","DSG-CONSULT","SET-PRONG","FIN-POLISH","PLT-RHODIUM","QC"],
    isActive: false,
  },
  {
    id: "full-hallmark",
    name: "Full Piece + Hallmark",
    description: "Complete CAD\u2192Cast workflow with mandatory assay office hallmark",
    opCodes: ["DSG-CAD","DSG-RENDER","DSG-QUOTE","DSG-APPROVAL","PRT-LAYOUT","PRT-PRINT","PRT-WASH","TRB-TREE","TRB-BURNOUT","CAS-POUR","CAS-PRECLEAN","BNH-CLEAN","BNH-ASSEMBLY","SET-PRONG","FIN-POLISH","PLT-RHODIUM","HLM-HALLMARK","QC","MED-PHOTO","SHP-PACK"],
    isActive: true,
  },
];

/* ─── Operation Registry ─── */

export const OPERATION_REGISTRY: OperationDef[] = [
  /* Design lane (DSG) */
  { code: "DSG-CAD",      label: "CAD Modeling",      lane: "DSG",  defaultDur: "4h",  defaultAssignee: "DT",  billable: true,  rate: 50,  rateUnit: "flat" },
  { code: "DSG-RENDER",   label: "Renders",            lane: "DSG",  defaultDur: "2h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "DSG-RENDER2",  label: "Alternative Views",  lane: "DSG",  defaultDur: "1h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "DSG-QUOTE",    label: "Price Quote",        lane: "DSG",  defaultDur: "30m", defaultAssignee: "BA",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "DSG-APPROVAL", label: "Client Approval",    lane: "DSG",  defaultDur: "\u2014",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "DSG-EXPORT",   label: "File Export",        lane: "DSG",  defaultDur: "30m", defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "DSG-INTAKE",   label: "Intake",             lane: "DSG",  defaultDur: "15m", defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "DSG-CONSULT",  label: "Consultation",       lane: "DSG",  defaultDur: "30m", defaultAssignee: "BA",  billable: true,  rate: 30,  rateUnit: "flat" },

  /* Print / Tree / Cast lane (PTBC) */
  { code: "PRT-LAYOUT",   label: "Layout",             lane: "PTBC", defaultDur: "1h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "PRT-PRINT",    label: "3D Print",           lane: "PTBC", defaultDur: "6h",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "PRT-WASH",     label: "Wash & Cure",        lane: "PTBC", defaultDur: "2h",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "TRB-TREE",     label: "Tree Build",         lane: "PTBC", defaultDur: "1h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "TRB-FLASK",    label: "Flask",              lane: "PTBC", defaultDur: "1h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "TRB-BURNOUT",  label: "Burnout",            lane: "PTBC", defaultDur: "12h", defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "CAS-POUR",     label: "Melt & Pour",        lane: "PTBC", defaultDur: "2h",  defaultAssignee: "DT",  billable: true,  rate: 90,  rateUnit: "flat" },
  { code: "CAS-QUENCH",   label: "Quench & Cut",       lane: "PTBC", defaultDur: "1h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "CAS-CUT",      label: "Cut Tree",           lane: "PTBC", defaultDur: "2h",  defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "CAS-PRECLEAN", label: "Pre-clean",          lane: "PTBC", defaultDur: "1h",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },

  /* Bench lane (BNH) */
  { code: "BNH-CLEAN",    label: "Clean & Prep",       lane: "BNH",  defaultDur: "1h",  defaultAssignee: "MG",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "BNH-ASSEMBLY", label: "Assembly",           lane: "BNH",  defaultDur: "3h",  defaultAssignee: "MG",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "BNH-RESIZE",   label: "Resize",             lane: "BNH",  defaultDur: "45m", defaultAssignee: "MG",  billable: true,  rate: 25,  rateUnit: "flat" },
  { code: "BNH-REPAIR",   label: "Repair",             lane: "BNH",  defaultDur: "2h",  defaultAssignee: "MG",  billable: true,  rate: 25,  rateUnit: "flat" },
  { code: "BNH-LASER",    label: "Laser Weld",         lane: "BNH",  defaultDur: "30m", defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "SET-PRONG",    label: "Prong Setting",      lane: "BNH",  defaultDur: "4h",  defaultAssignee: "RZ",  billable: true,  rate: 120, rateUnit: "flat" },
  { code: "SET-BEZEL",    label: "Bezel Setting",      lane: "BNH",  defaultDur: "3h",  defaultAssignee: "AC",  billable: true,  rate: 120, rateUnit: "flat" },
  { code: "SET-CHANNEL",  label: "Channel Setting",    lane: "BNH",  defaultDur: "4h",  defaultAssignee: "RZ",  billable: true,  rate: 120, rateUnit: "flat" },
  { code: "SET-PAVE",     label: "Pav\u00e9 Setting",        lane: "BNH",  defaultDur: "6h",  defaultAssignee: "RZ",  billable: true,  rate: 150, rateUnit: "flat" },
  /* Specialist setting techniques (form-rethink 2026-06-12) — priced
     per-stone via the Services rate card setting matrix. */
  { code: "SET-TENSION",  label: "Tension Setting",    lane: "BNH",  defaultDur: "4h",  defaultAssignee: "RZ",  billable: true,  rate: 45,  rateUnit: "per-stone" },
  { code: "SET-INVISIBLE",label: "Invisible Setting",  lane: "BNH",  defaultDur: "8h",  defaultAssignee: "RZ",  billable: true,  rate: 35,  rateUnit: "per-stone" },
  { code: "FIN-POLISH",   label: "Polish",             lane: "BNH",  defaultDur: "1h",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "FIN-FINISH",   label: "Final Polish",       lane: "BNH",  defaultDur: "1h",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "FIN-TOUCH",    label: "Final Touch",        lane: "BNH",  defaultDur: "30m", defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "PLT-RHODIUM",  label: "Rhodium Plating",    lane: "BNH",  defaultDur: "30m", defaultAssignee: null,  billable: true,  rate: 12,  rateUnit: "flat" },
  { code: "PLT-GOLD",     label: "Gold Plating",       lane: "BNH",  defaultDur: "30m", defaultAssignee: null,  billable: true,  rate: 18,  rateUnit: "flat" },
  { code: "ENG-TEXT",     label: "Text Engraving",     lane: "BNH",  defaultDur: "2h",  defaultAssignee: "AC",  billable: true,  rate: 15,  rateUnit: "flat" },
  { code: "ENG-PATTERN",  label: "Pattern Engraving",  lane: "BNH",  defaultDur: "4h",  defaultAssignee: "AC",  billable: true,  rate: 35,  rateUnit: "flat" },
  { code: "HLM-HALLMARK", label: "Hallmark",           lane: "BNH",  defaultDur: "\u2014",  defaultAssignee: null,  billable: true,  rate: 15,  rateUnit: "flat" },

  /* QC / Bill / Deliver lane (QBD) */
  { code: "QC",           label: "Quality Control",    lane: "QBD",  defaultDur: "15m", defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "BAT-QC",       label: "Batch QC",           lane: "QBD",  defaultDur: "30m", defaultAssignee: "DT",  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "MED-PHOTO",    label: "Photography",        lane: "QBD",  defaultDur: "45m", defaultAssignee: "CL",  billable: true,  rate: 25,  rateUnit: "flat" },
  { code: "MED-VIDEO",    label: "Video",              lane: "QBD",  defaultDur: "30m", defaultAssignee: "CL",  billable: true,  rate: 35,  rateUnit: "flat" },
  { code: "SHP-PACK",     label: "Pack & Ship",        lane: "QBD",  defaultDur: "15m", defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "SHP-LABEL",    label: "Print Label",        lane: "QBD",  defaultDur: "5m",  defaultAssignee: null,  billable: false, rate: 0,   rateUnit: "flat" },
  { code: "SRC-STONE",    label: "Source Stone",        lane: "QBD",  defaultDur: "\u2014",  defaultAssignee: "BA",  billable: false, rate: 0,   rateUnit: "flat" },
];

/* === Operation lookups + the bench-labor cost model === */

const OP_BY_CODE: Record<string, OperationDef> = Object.fromEntries(
  OPERATION_REGISTRY.map((o) => [o.code, o]),
);

/** Registry routing/SLA duration for an op code ("4h", "30m", "-"). Seeds a
    card's op list for scheduling + display -- NOT used for costing. */
export function opDefaultDur(code: string): string {
  return OP_BY_CODE[code]?.defaultDur ?? "\u2014";
}

/** Parse a single-unit duration string ("4h" -> 4, "45m" -> 0.75, "-" -> 0). */
export function durToHours(dur: string): number {
  const t = (dur || "").trim();
  if (!t || t === "\u2014") return 0;
  const val = parseFloat(t.replace(/[^0-9.]/g, "")) || 0;
  return t.includes("h") ? val : val / 60;
}

/* Op FAMILIES whose hours are never attended bench labor for costing:
   - PRT/TRB/CAS = print/tree/cast cycle (covered by castingFee; the printer
     and overnight burnout kiln are unattended machine time, never labor)
   - SET = stone setting (its own per-stone cost / settingFee, never labor)
   - HLM = hallmark (hallmarkFee); SHP = pack/label (trivial); SRC = sourcing wait.
   Counting any of these as labor would double-count the matching flat fee AND
   inflate cost with machine/wait time (codex spar 2026-06-12). */
const NON_LABOR_OP_PREFIXES = ["PRT", "TRB", "CAS", "SET", "HLM", "SHP", "SRC"];

/* Specific ops inside otherwise-labor families that ARE already covered by a
   flat fee, or are pure admin/wait — so they must not ALSO be billed as labor:
   DSG-CAD/RENDER/RENDER2/EXPORT = designFee; DSG-INTAKE/APPROVAL/QUOTE = admin;
   PLT-RHODIUM = rhodiumFee; MED-PHOTO = photoFee. Everything NOT excluded here
   (BNH-*, FIN-*, QC, BAT-QC, DSG-CONSULT, PLT-GOLD, MED-VIDEO, ENG-*) is real
   attended bench labor with NO compensating fee line, so it counts — otherwise
   it would show time on the card but no cost (codex review 2026-06-12). */
const NON_LABOR_OP_CODES = new Set<string>([
  "DSG-CAD", "DSG-RENDER", "DSG-RENDER2", "DSG-EXPORT", "DSG-INTAKE", "DSG-APPROVAL", "DSG-QUOTE",
  "PLT-RHODIUM", "MED-PHOTO",
]);

/** Attended bench-labor hours an op contributes to a card's cost. Fee-covered,
    machine, and wait steps contribute 0. Keyed off the op CODE so it works on
    legacy cards whose `dur` was never seeded. */
export function opBenchHours(code: string): number {
  if (NON_LABOR_OP_PREFIXES.some((p) => code.startsWith(p))) return 0;
  if (NON_LABOR_OP_CODES.has(code)) return 0;
  return durToHours(opDefaultDur(code));
}

/** Board lane an op code seeds into. Mirrors productionStore.laneFromOp so any
    card-creation path (the dialog AND the inquiry Send-to-Workshop) places a new
    card in the correct starting lane derived from its real first op. */
export function opLane(code: string): "DSG" | "PTBC" | "BNH" | "QBD" {
  if (code.startsWith("DSG")) return "DSG";
  if (code.startsWith("PRT") || code.startsWith("TRB") || code.startsWith("CAS")) return "PTBC";
  if (code.startsWith("BNH") || code.startsWith("SET") || code.startsWith("FIN") || code.startsWith("PLT") || code.startsWith("ENG") || code.startsWith("HLM")) return "BNH";
  return "QBD";
}

/* ─── Lane Presets ─── */

/* Default operation→lane mapping (matches the `lane` field on each OperationDef).
   Used as fallback when a preset doesn't explicitly remap an op. */
const DEFAULT_OP_LANE: Record<string, string> = Object.fromEntries(
  OPERATION_REGISTRY.map((o) => [o.code, o.lane]),
);

export const LANE_PRESETS: Record<number, LanePreset> = {
  4: {
    count: 4,
    description: "Standard 4-lane: Design → Print/Tree/Cast → Bench → QC/Bill/Deliver",
    lanes: [
      { code: "DSG",  name: "Design",               color: "#EEF2FF", border: "#c7d2fe", text: "#4338ca" },
      { code: "PTBC", name: "Print / Tree / Cast",   color: "#FEF3C7", border: "#fcd34d", text: "#92400e" },
      { code: "BNH",  name: "Bench",                 color: "#CCFBF1", border: "#5eead4", text: "#0f766e" },
      { code: "QBD",  name: "QC / Bill / Deliver",   color: "#ECFDF5", border: "#6ee7b7", text: "#047857" },
    ],
    opToLane: { ...DEFAULT_OP_LANE },
  },
  5: {
    count: 5,
    description: "5-lane: Design → Print/Tree/Cast → Bench → Setting/Finish → QC/Deliver",
    lanes: [
      { code: "DSG",  name: "Design",               color: "#EEF2FF", border: "#c7d2fe", text: "#4338ca" },
      { code: "PTBC", name: "Print / Tree / Cast",   color: "#FEF3C7", border: "#fcd34d", text: "#92400e" },
      { code: "BNH",  name: "Bench",                 color: "#CCFBF1", border: "#5eead4", text: "#0f766e" },
      { code: "SET",  name: "Setting / Finish",      color: "#FEFCE8", border: "#fde68a", text: "#854d0e" },
      { code: "QBD",  name: "QC / Deliver",          color: "#ECFDF5", border: "#6ee7b7", text: "#047857" },
    ],
    opToLane: {
      ...DEFAULT_OP_LANE,
      /* Move setting + finishing ops from BNH to new SET lane */
      "SET-PRONG": "SET", "SET-BEZEL": "SET", "SET-CHANNEL": "SET", "SET-PAVE": "SET",
      "FIN-POLISH": "SET", "FIN-FINISH": "SET", "FIN-TOUCH": "SET",
      "PLT-RHODIUM": "SET", "PLT-GOLD": "SET",
      "ENG-TEXT": "SET", "ENG-PATTERN": "SET",
      "HLM-HALLMARK": "SET",
    },
  },
  7: {
    count: 7,
    description: "7-lane: maximum granularity for large ateliers",
    lanes: [
      { code: "DSG",  name: "Design",               color: "#EEF2FF", border: "#c7d2fe", text: "#4338ca" },
      { code: "PRT",  name: "Print",                 color: "#FFF7ED", border: "#fdba74", text: "#9a3412" },
      { code: "TRB",  name: "Tree / Burnout",        color: "#FEF3C7", border: "#fcd34d", text: "#92400e" },
      { code: "CAS",  name: "Cast",                  color: "#FEFCE8", border: "#fde68a", text: "#854d0e" },
      { code: "BNH",  name: "Bench",                 color: "#CCFBF1", border: "#5eead4", text: "#0f766e" },
      { code: "SET",  name: "Setting / Finish",      color: "#ECFDF5", border: "#6ee7b7", text: "#065f46" },
      { code: "QBD",  name: "QC / Deliver",          color: "#ECFDF5", border: "#6ee7b7", text: "#047857" },
    ],
    opToLane: {
      ...DEFAULT_OP_LANE,
      /* Split PTBC into PRT, TRB, CAS */
      "PRT-LAYOUT": "PRT", "PRT-PRINT": "PRT", "PRT-WASH": "PRT",
      "TRB-TREE": "TRB", "TRB-FLASK": "TRB", "TRB-BURNOUT": "TRB",
      "CAS-POUR": "CAS", "CAS-QUENCH": "CAS", "CAS-CUT": "CAS", "CAS-PRECLEAN": "CAS",
      /* Split BNH into BNH + SET */
      "SET-PRONG": "SET", "SET-BEZEL": "SET", "SET-CHANNEL": "SET", "SET-PAVE": "SET",
      "FIN-POLISH": "SET", "FIN-FINISH": "SET", "FIN-TOUCH": "SET",
      "PLT-RHODIUM": "SET", "PLT-GOLD": "SET",
      "ENG-TEXT": "SET", "ENG-PATTERN": "SET",
      "HLM-HALLMARK": "SET",
    },
  },
};

/* ─── QC Checklist Defaults ─── */

export const QC_CHECKLIST_DEFAULTS: QcCheckDef[] = [
  { id: "visual",    label: "Visual inspection",    description: "No scratches, dents, or surface defects",          appliesTo: ["cad-cast","handmade","setting-service","repair","full-hallmark"], required: true },
  { id: "stones",    label: "Stones secure",        description: "Pull test on every set stone, prongs checked",      appliesTo: ["cad-cast","setting-service","stone-setting","full-hallmark"],    required: true },
  { id: "finish",    label: "Finish confirm",       description: "Surface finish matches spec (mirror/matte/satin)",  appliesTo: ["cad-cast","handmade","setting-service","repair","polish-rhodium","full-hallmark"], required: true },
  { id: "weight",    label: "Weight recorded",      description: "Final weight in grams matches tolerance",           appliesTo: ["cad-cast","handmade","casting-b2b","full-hallmark"],            required: true },
  { id: "clean",     label: "Piece cleaned",        description: "Ultrasonic cleaned, no residue or fingerprints",    appliesTo: ["cad-cast","handmade","setting-service","repair","polish-rhodium","full-hallmark"], required: true },
  { id: "hallmark",  label: "Hallmark verified",    description: "Assay office stamp present and legible",            appliesTo: ["handmade","full-hallmark"],                                     required: true },
  { id: "symmetry",  label: "Symmetry check",       description: "Piece sits level, band is round, prongs even",      appliesTo: ["cad-cast","handmade","full-hallmark"],                          required: false },
  { id: "packaging", label: "Packaging inspected",  description: "Correct box, certificate included, sealed",         appliesTo: ["cad-cast","handmade","setting-service","full-hallmark","qc-ship"], required: false },
];

/* ─── Pricing Defaults ─── */

export const PRICING_DEFAULTS: PricingDefaults = {
  laborRate: 25,             // €/hour — general bench labor
  materialMarkup: 0.15,     // 15% — markup on raw materials
  // NOTE: no casting-waste allowance. Casting loss is carried by the per-client
  // gold-account charge factor (18k 0.78 vs physical ~0.75) + the returned-sprue
  // credit — a separate waste markup would double-charge it (Dima 2026-06-23).
  designFee: 50,             // € flat — CAD + renders
  castingFee: 90,            // € flat — full cast cycle (print → pour)
  settingFee: 120,           // € flat — base stone setting
  rhodiumFee: 12,            // € flat — rhodium plating per piece
  photoFee: 25,              // € flat — product photography
  hallmarkFee: 15,           // € flat — assay office hallmark
  engravingFeeText: 15,      // € flat — text engraving
  engravingFeePattern: 35,   // € flat — pattern/monogram engraving
  rushSurcharge: 50,         // € flat — 48h rush service
  packagingFee: 18,          // € flat — luxury packaging upgrade
  complexityFee: 150,        // € flat — surcharge on "complex" made-to-order builds
  complexitySimpleLaborX: 0.7,  // simple builds: ~30% less bench time
  complexityComplexLaborX: 1.5, // complex builds: ~50% more bench time
};

/** Live pricing — PRICING_DEFAULTS with operator overrides applied.
    Overrides live in the policy-overrides store (localStorage, synced to
    the account when signed in) under `jewels-pricing:<field>` so the
    Settings → Pricing editor really drives the Costing tab. */
/* ─── Assignee Registry (short codes → full names) ─── */

export const ASSIGNEES: Record<string, string> = {
  DT: "Dima",
  BA: "Ben",
  MG: "Maga",
  RZ: "Ramzan",
  AC: "Achmet",
  CL: "Charlotte",
  JN: "Jun",
  ST1: "Setter 1",
  /* ── External / cross-entity operators (RFID brief v0.2) ── */
  GO: "Gosha",            // External goldsmith — B3e
  RA: "RAZ",              // External setter — ST2e
  ST3: "Setter 3 — external", // External setter — ST3e
  LA: "Laurent",          // SampleRetailCo shop manager
  CZ: "Charles Ziegler",  // Laurent's Paris independent agent
};

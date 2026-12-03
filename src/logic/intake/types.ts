/* ═══ Stone Intake — shared types ═══
   Used by the StoneIntakeWizard, the mock cert-lookup layer, the mock
   AI-extract layer, and the Desk → Intake drafts queue.

   Phase A: everything runs in-memory with mock data. Phase B replaces
   the cert-lookup + ai-extract modules with real backend calls but the
   types here remain the same — the UI layer is oblivious. */

export type IntakeKind =
  | "diamond-single"
  | "diamond-parcel"
  | "lab-single"
  | "lab-parcel"
  | "gem-single"
  | "gem-parcel";

/* Kinds the wizard tab-switcher exposes. The wizard works per-kind;
   users pick which they're intaking. "auto" is a special marker set
   by the auto-detect toggle — the wizard resolves it to a concrete
   kind after Detection step runs. */
export type WizardTab = "diamond" | "lab" | "gem";

export type LabCode =
  /* Diamond labs */
  | "GIA" | "IGI" | "HRD" | "GCAL"
  /* Gem labs (treated as opaque strings by the wizard) */
  | "SSEF" | "GUB" | "GRS" | "GIA_GEM" | "AIGS" | "LOTUS"
  /* None / uncertified */
  | "NONE";

export type VerificationStatus =
  | "verified"      /* cert API returned OK, fields trusted */
  | "demo"          /* route returned mock data — no real upstream hit; never treat as verified */
  | "ai-only"       /* AI extracted but cert not tried / failed */
  | "manual"        /* user typed fields directly */
  | "duplicate"     /* matches existing stone in local store */
  | "failed";       /* extraction or lookup failed irrecoverably */

/* ─── Common shape returned by the cert-lookup layer ─── */

export type CertLookupFields = {
  /* Identity */
  shape?: string;           /* full name e.g. "Round" */
  shapeCode?: string;       /* 2-3 letter code e.g. "RBC", "OV", "CU" */
  caratWeight?: number;
  /* Grades (always strings because labs use different scales) */
  colorGrade?: string;
  clarityGrade?: string;
  cutGrade?: string;
  polish?: string;
  symmetry?: string;
  fluorescence?: string;
  fluorescenceColor?: string;
  /* Measurements (L × W × D in mm) */
  length?: number;
  width?: number;
  depth?: number;
  /* Proportions */
  depthPct?: number;
  tablePct?: number;
  crownAngle?: number;
  crownHeight?: number;
  pavilionAngle?: number;
  pavilionDepth?: number;
  starLength?: number;
  lowerHalf?: number;
  girdle?: string;
  culet?: string;
  /* Extras */
  inscriptions?: string;
  clarityCharacteristics?: string[];
  comments?: string;
  /* Media */
  imageUrl?: string;
  proportionsDiagramUrl?: string;
  plottingDiagramUrl?: string;
  polishedVideoUrl?: string;
  pdfUrl?: string;
  /* Lab-specific metadata */
  reportDate?: string;      /* YYYY-MM-DD */
  reportType?: string;      /* "Natural", "Lab-Grown", "Dossier", etc. */
  /* Growth method — only populated by IGI lab-grown reports */
  growthMethod?: "HPHT" | "CVD";
  /* Fancy colour metadata (GIA Coloured Diamond reports only) */
  fancyColorIntensity?: string;
  fancyColorOrigin?: "natural" | "hpht" | "irradiated" | "coated" | "multi";
  fancyColorDistribution?: "even" | "uneven";
};

export type CertLookupResult = {
  ok: boolean;
  lab: LabCode;
  reportNumber: string;
  fields?: CertLookupFields;
  error?: string;
  /** Was the result served from the in-memory cache rather than a fresh call? */
  usedCache?: boolean;
  /** True when this miss is a DMDX rate-budget skip / upstream 429 ("busy"),
   *  NOT a genuine not-found. Callers must NEVER retry it (a retry burns more
   *  budget); the route maps it to HTTP 429 so the status is honest too. */
  budgetBusy?: boolean;
  /** On a busy/429 miss: how long the caller should wait before the NEXT
   *  attempt, honouring DMDX's `Retry-After` (or `X-RateLimit-Reset`) header.
   *  The bulk pacer waits at least this long before re-queuing the row — never
   *  retry before it. Absent when DMDX gave no timing hint. */
  retryAfterMs?: number;
  /** True when DMDX gave a genuine 404 — this report number legitimately has
   *  no PDF at the lab (older reports mostly). A real answer, not a transient
   *  error: record it and move on, NEVER retry (retrying just wastes budget). */
  notFound?: boolean;
  /** Which path was used: paid API, free scrape, or local mock. */
  source: "paid" | "free-lookup" | "mock" | "cache";
  /** Wall-clock latency in ms (mock uses a deterministic jitter). */
  latencyMs?: number;
  /** USD cost of this call. 0 for free/cache/mock; ~0.45 for GIA paid.
   *  Used by the UI to render a cost badge on every result and by the
   *  cert-API-costs ledger. */
  costUsd?: number;
  /** Granular source for the costs ledger (e.g. "gia-paid",
   *  "gia-headless", "hrd-free", "cache"). Distinguishes the actual
   *  upstream from the top-level `source` field above. */
  costSource?:
    | "gia-paid"
    | "gia-headless"
    | "hrd-paid"
    | "hrd-free"
    | "hrd-headless"
    | "igi-headless"
    | "rapnet-search"
    | "dmdx-vision"
    | "dmdx-data"
    | "cache"
    | "mock";
};

/* ─── One extracted row — the core unit the wizard operates on ─── */

export type ExtractedRow = {
  rowId: string;
  kind: IntakeKind;
  status: VerificationStatus;
  /* Cert identity (if any) */
  lab?: LabCode | "NONE";
  reportNumber?: string;
  /* Set when a CROSS-LAB Re-verify (a row whose lab was unknown) resolved at
     some lab: the fields are merged + the lab set, but the row stays ai-only
     and shows an amber "found at X — confirm this is your stone" prompt. A
     different lab can hold a DIFFERENT stone with the same report digits, so a
     cross-lab hit is NEVER auto-verified — operator confirm clears this and
     promotes to verified. */
  needsLabConfirm?: boolean;
  /* Raw fields from the extractor — may be from AI, cert API, or user typing.
     The shape is loose on purpose because the wizard branches on kind for
     presentation. */
  fields: RowFields;
  /* Per-row override flags: true means the user has manually edited this
     field and the override should take precedence on save. */
  overrides: Partial<Record<keyof RowFields, boolean>>;
  /* True when this row came from demo/sample AI output (mock fallback — no
     ANTHROPIC_API_KEY / upstream 503), NOT a real read of the operator's
     input. Carried onto the saved Stone/Parcel record (data.demoSourced) so
     the provenance survives the audit trail even if the operator force-saves. */
  demo_sourced?: boolean;
  /* Duplicate info — populated when dedupe runs */
  duplicateOfId?: string;
  duplicateOfKind?: "stone" | "parcel" | "gem" | "gem-parcel";
  /* Log entries for the audit trail */
  certLookupLog?: Array<{
    lab: LabCode;
    ok: boolean;
    latencyMs: number;
    source: CertLookupResult["source"];
    error?: string;
  }>;
  aiExtractedAt?: string;
  aiModel?: string;
  aiCostEur?: number;
  /* Media attachments staged for this row (not saved until Save step) */
  mediaFiles?: File[];
};

/* Flexible field bag covering every kind. Not all fields apply to all
   kinds — the row editor hides the irrelevant ones. */
export type RowFields = {
  /* ─── Common identity ─── */
  id?: string;                  /* optional stock ID (auto-generated if absent) */
  /* ─── Diamond / Lab single ─── */
  shape?: string;
  shapeCode?: string;
  ct?: number;
  color?: string;
  clarity?: string;
  cut?: string;
  polish?: string;
  symmetry?: string;
  fluorescence?: string;
  fluorescenceColor?: string;
  length?: number;
  width?: number;
  depth?: number;
  depthPct?: number;
  tablePct?: number;
  crownAngle?: number;
  crownHeight?: number;
  pavilionAngle?: number;
  pavilionDepth?: number;
  starLength?: number;
  lowerHalf?: number;
  girdle?: string;
  culet?: string;
  inscriptions?: string;
  clarityCharacteristics?: string[];
  comments?: string;
  /* Cert metadata threaded from the lab report (certFieldsToRowFields). */
  reportDate?: string;       /* YYYY-MM-DD — becomes Stone.certDate */
  reportType?: string;       /* "Natural" / "Lab-Grown" / "Coloured Diamond" */
  fancyIntensity?: string;   /* GIA CD intensity e.g. "Fancy Intense" */
  proportionsDiagramUrl?: string;
  plottingDiagramUrl?: string;
  /* Pricing — diamonds */
  rap?: number;              /* $/ct per Rapaport */
  disc?: number;             /* discount % (negative) */
  pct?: number;              /* $/ct final */
  total?: number;            /* total $ */
  /* Fancy colour (GIA CD) */
  fancyOrigin?: "natural" | "hpht" | "irradiated" | "coated" | "multi";
  fancyDistribution?: "even" | "uneven";
  /* ─── Lab-grown extras ─── */
  growthMethod?: "HPHT" | "CVD";
  src?: "OWN" | "VRT";
  ftcDisclosed?: boolean;
  dmdxId?: string;
  /* ─── Gem single ─── */
  species?: string;
  variety?: string;
  tradeColor?: string;
  phenomenon?: string;
  hue?: string;
  tone?: number;
  saturation?: number;
  clarityType?: 1 | 2 | 3;
  gemClarity?: string;       /* LC / VVS / VS / SI1 / ... */
  treatments?: string[];     /* CIBJO codes: ["N"], ["H"], ["H", "F2"] */
  treatmentSummary?: "none" | "minor" | "moderate" | "significant";
  country?: string;
  region?: string;
  mine?: string;
  originCertainty?: "none" | "stated" | "tested";
  originReportLab?: string;
  priceTier?: "commercial" | "good" | "fine" | "extra-fine";
  costPerCtUsd?: number;
  askPerCtUsd?: number;
  cutStyle?: string;         /* mixed / step / brilliant / cabochon / ... */
  /* ─── Parcel fields ─── */
  parcelKind?: "calibrated" | "mixed" | "matched" | "melee";
  sieve?: string;
  mm?: string;
  qlty?: string;             /* A++ / A+ / A / B+ / B — internal melee scale */
  make?: string;             /* EX+ / VG+ / GD+ — make tier */
  cat?: string;              /* "Classic Melee", "Fine Melee", "Large Melee", "Pointers" */
  pieces?: number;
  avgSize?: number;
  /* ─── Media ─── */
  imageUrl?: string;
  pdfUrl?: string;
  videoUrl?: string;
};

/* ─── Batch-level fields applied to every row on Save ─── */

export type BatchFields = {
  supplier?: string;
  supplierContactId?: number;
  piDoc?: string;
  purchDate?: string;          /* DD.MM.YY */
  loc?: string;                /* location code */
  flg?: string;                /* country flag emoji */
  shelf?: string;
  /* Lab-grown only */
  src?: "OWN" | "VRT";
  /* Ownership */
  ownership?: "OS" | "PT" | "EX";
  /* Diamonds only */
  pricingModel?: "rap" | "ppc" | "fixed";
  targetMarginPct?: number;
  /* Entity */
  ownerEntity?: "br" | "oj" | "gd";
};

/* ─── Intake draft — the thing we persist in the drafts queue ─── */

export type IntakeDraftStatus = "draft" | "review" | "saving" | "saved" | "cancelled";

export type IntakeDraft = {
  id: string;
  createdAt: string;
  createdBy: string;
  kind: WizardTab;
  sourceTrigger:
    | "header-button"
    | "spotlight"
    | "ai-panel"
    | "inbox-detect"
    | "draft-card"
    | "manual";
  sourceFiles: Array<{ name: string; size: number; mimetype: string }>;
  prompt?: string;
  rows: ExtractedRow[];
  batchFields: BatchFields;
  status: IntakeDraftStatus;
  /* Audit totals */
  totalRows: number;
  verifiedCount: number;
  aiOnlyCount: number;
  manualCount: number;
  duplicateCount: number;
  totalAiCostEur: number;
};

/* ─── Detection log event ─── */

export type DetectionLogEvent = {
  ts: string;
  kind: "info" | "ok" | "warn" | "error";
  msg: string;
};

/* ═══ Jewels job-type options — editable value-list ═══════════════════
   The master list of production-card templates. Each entry carries:
   - value (slug)  → stored on the card as `workflow`
   - label         → shown in dropdowns and on card chips
   - shortLabel    → compact pill label for the kanban card
   - ops           → the default operation recipe (seeded on card creation)
   - baseDays      → standard SLA target (business days)
   - rushDays      → rush SLA target (business days)
   - defaultBatch  → whether new cards of this type default to batch mode
   - involvesCasting → drives the casting-fee line in costing (replaces
                       the fragile `workflow.includes('Cast')` check)

   Ben edits this in Settings → Production → Job Types.

   Persistence mirrors jewels-metals.ts / jewels-brands.ts (localStorage
   overlay: seed + per-id edits + soft-delete + created).
   useJobTypeOptions() re-renders on edit. */

export type OpRecipeStep = {
  code: string;
  label: string;
};

export type JobTypeOption = {
  value: string;          // slug, stored on card as `workflow`
  label: string;          // "Custom new piece"
  shortLabel: string;     // "Custom" (pill on card)
  ops: OpRecipeStep[];    // default operation recipe
  baseDays: number;       // standard SLA (business days)
  rushDays: number;       // rush SLA (business days)
  defaultBatch: boolean;  // whether cards default to batch mode
  involvesCasting: boolean; // drives casting-fee in costing
  defaultBatchQty?: number; // suggested batch quantity (seed qty in create dialog)
  /* Form-rethink (2026-06-12): the picked job type reshapes the create form.
     BUILD = make a new piece (batch run + sales channel make sense).
     SERVICE = work on a piece the customer already owns (always a single
     piece, no sales channel, priced from the Services rate card).
     Optional for back-compat with overlay-stored types — jobTypeFamily()
     defaults missing values to "build". */
  family?: "build" | "service";
  /* Made-to-order types (Custom / Design Only / Client-design) carry a
     complexity pick (simple/standard/complex) that drives BOTH the
     suggested deadline AND the price. Everything else prices from the
     rate card or flat fees — no complexity field. */
  madeToOrder?: boolean;
};

/* ─── Seed — the 9 master job types (locked 2026-06-11) ─────────────
   Ops recipes are sensible starting points — Ben-tunable via Settings.
   baseDays / rushDays replace the old disconnected SLA table. The 5
   non-job names from that table (Polish & Rhodium, Engraving Only,
   QC & Ship, Handmade, Full Piece + Hallmark) are dropped per Ben's
   locked rec. ─── */

export const SEED_JOB_TYPES: JobTypeOption[] = [
  {
    value: "Custom CAD→Cast",
    label: "Custom new piece",
    shortLabel: "Custom",
    ops: [
      { code: "DSG-CAD", label: "CAD Modeling" }, { code: "DSG-RENDER", label: "Renders" },
      { code: "DSG-APPROVAL", label: "Client Approval" }, { code: "PRT-PRINT", label: "3D Print" },
      { code: "TRB-TREE", label: "Tree" }, { code: "TRB-BURNOUT", label: "Burnout" },
      { code: "CAS-POUR", label: "Cast" }, { code: "BNH-CLEAN", label: "Clean & Prep" },
      { code: "BNH-ASSEMBLY", label: "Assembly" }, { code: "SET-PRONG", label: "Stone Setting" },
      { code: "FIN-POLISH", label: "Polish" }, { code: "PLT-RHODIUM", label: "Rhodium" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 14,
    rushDays: 7,
    defaultBatch: false,
    involvesCasting: true,
    family: "build",
    madeToOrder: true,
  },
  {
    /* Form-rethink (2026-06-12): client brings a finished design — skip
       CAD / renders / approval, go straight to print → cast → build.
       Old SPRKS had this as "Full Production (with client's design)".
       Intake & File Check is a feasibility pass on the incoming file,
       NOT a client-approval loop. */
    value: "Client-design→Cast",
    label: "Make from client's own design",
    shortLabel: "Client design",
    ops: [
      { code: "DSG-INTAKE", label: "Intake & File Check" },
      { code: "PRT-PRINT", label: "3D Print" },
      { code: "TRB-TREE", label: "Tree" }, { code: "TRB-BURNOUT", label: "Burnout" },
      { code: "CAS-POUR", label: "Cast" }, { code: "BNH-CLEAN", label: "Clean & Prep" },
      { code: "BNH-ASSEMBLY", label: "Assembly" }, { code: "SET-PRONG", label: "Stone Setting" },
      { code: "FIN-POLISH", label: "Polish" }, { code: "PLT-RHODIUM", label: "Rhodium" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 10,
    rushDays: 5,
    defaultBatch: false,
    involvesCasting: true,
    family: "build",
    madeToOrder: true,
  },
  {
    value: "Stock-build",
    label: "Stock-build (own catalog)",
    shortLabel: "Stock",
    ops: [
      { code: "DSG-CAD", label: "CAD Modeling" }, { code: "PRT-PRINT", label: "3D Print" },
      { code: "TRB-TREE", label: "Tree" }, { code: "TRB-BURNOUT", label: "Burnout" },
      { code: "CAS-POUR", label: "Cast" }, { code: "BNH-CLEAN", label: "Clean & Prep" },
      { code: "BNH-ASSEMBLY", label: "Assembly" }, { code: "SET-PRONG", label: "Stone Setting" },
      { code: "FIN-POLISH", label: "Polish" }, { code: "PLT-RHODIUM", label: "Rhodium" },
      { code: "QC", label: "QC" }, { code: "MED-PHOTO", label: "Photo" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 14,
    rushDays: 7,
    defaultBatch: true,
    involvesCasting: true,
    defaultBatchQty: 20,
    family: "build",
  },
  {
    value: "Casting Service B2B",
    label: "Casting Service B2B (AA)",
    shortLabel: "Casting B2B",
    ops: [
      { code: "PRT-LAYOUT", label: "Layout" }, { code: "PRT-PRINT", label: "3D Print" },
      { code: "TRB-TREE", label: "Tree" }, { code: "TRB-BURNOUT", label: "Burnout" },
      { code: "CAS-POUR", label: "Melt & Pour" }, { code: "CAS-CUT", label: "Cut Tree" },
      { code: "CAS-PRECLEAN", label: "Pre-clean" }, { code: "BAT-QC", label: "Batch QC" },
      { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 5,
    rushDays: 3,
    defaultBatch: true,
    involvesCasting: true,
    defaultBatchQty: 50,
    family: "build",
  },
  {
    /* Ben-tunable: DSG intake → BNH set/polish → QBD QC */
    value: "Setting Service",
    label: "Setting service",
    shortLabel: "Setting",
    ops: [
      { code: "DSG-INTAKE", label: "Intake & Brief" },
      { code: "BNH-CLEAN", label: "Clean & Prep" },
      { code: "SET-PRONG", label: "Stone Setting" },
      { code: "FIN-POLISH", label: "Polish" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 4,
    rushDays: 2,
    defaultBatch: false,
    involvesCasting: false,
    family: "service",
  },
  {
    value: "Repair",
    label: "Repair",
    shortLabel: "Repair",
    ops: [
      { code: "DSG-INTAKE", label: "Intake" }, { code: "BNH-REPAIR", label: "Repair" },
      { code: "FIN-POLISH", label: "Polish" }, { code: "PLT-RHODIUM", label: "Rhodium" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 3,
    rushDays: 1,
    defaultBatch: false,
    involvesCasting: false,
    family: "service",
  },
  {
    value: "Re-set",
    label: "Re-set stones",
    shortLabel: "Re-set",
    ops: [
      { code: "DSG-INTAKE", label: "Intake" }, { code: "BNH-CLEAN", label: "Clean & Prep" },
      { code: "SET-PRONG", label: "Stone Setting" }, { code: "FIN-POLISH", label: "Polish" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 3,
    rushDays: 1,
    defaultBatch: false,
    involvesCasting: false,
    family: "service",
  },
  {
    value: "Resize",
    label: "Resize",
    shortLabel: "Resize",
    ops: [
      { code: "BNH-RESIZE", label: "Resize" }, { code: "FIN-POLISH", label: "Polish" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 3,
    rushDays: 1,
    defaultBatch: false,
    involvesCasting: false,
    family: "service",
  },
  {
    value: "Restoration",
    label: "Restoration",
    shortLabel: "Restore",
    ops: [
      { code: "DSG-INTAKE", label: "Intake & Scope" }, { code: "BNH-CLEAN", label: "Clean & Prep" },
      { code: "BNH-ASSEMBLY", label: "Restoration Work" }, { code: "FIN-POLISH", label: "Polish" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Pack" },
    ],
    baseDays: 3,
    rushDays: 1,
    defaultBatch: false,
    involvesCasting: false,
    family: "service",
  },
  {
    /* Ben-tunable: DSG CAD/render/approval → QBD handoff */
    value: "Design Only",
    label: "Design Only",
    shortLabel: "Design",
    ops: [
      { code: "DSG-CAD", label: "CAD Modeling" }, { code: "DSG-RENDER", label: "Renders" },
      { code: "DSG-APPROVAL", label: "Client Approval" },
      { code: "QC", label: "QC" }, { code: "SHP-PACK", label: "Handoff" },
    ],
    baseDays: 3,
    rushDays: 1,
    defaultBatch: false,
    involvesCasting: false,
    family: "build",
    madeToOrder: true,
  },
];

/* ─── localStorage overlay ─── */

type Overlay = {
  edited: Record<string, JobTypeOption>;  // by value (slug)
  deleted: string[];                      // seed values the user removed
  created: JobTypeOption[];               // user-added
  /* Tombstones: deleted CREATED types, kept so existing cards that
     reference them still resolve casting / family / made-to-order
     metadata. Deleted SEED types resolve from SEED_JOB_TYPES directly. */
  deletedCreated: JobTypeOption[];
};

const STORE_KEY = "sprks.jewels-job-types.v1";
const EVENT = "sprks-jewels-job-types-changed";

const EMPTY: Overlay = { edited: {}, deleted: [], created: [], deletedCreated: [] };

function readOverlay(): Overlay {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<Overlay>;
    return {
      edited: parsed.edited ?? {},
      deleted: parsed.deleted ?? [],
      created: parsed.created ?? [],
      deletedCreated: parsed.deletedCreated ?? [],
    };
  } catch {
    return EMPTY;
  }
}

function writeOverlay(next: Overlay) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow */
  }
}

/** The effective job-type list: seed (minus deleted, with edits applied) + created. */
export function getJobTypeOptions(): JobTypeOption[] {
  const o = readOverlay();
  const fromSeed = SEED_JOB_TYPES
    .filter((jt) => !o.deleted.includes(jt.value))
    /* Spread the seed UNDER the stored edit: edits saved before a seed
       gained new metadata (family, madeToOrder, …) inherit it instead of
       silently reclassifying — e.g. an old edit of Repair must not lose
       family:"service" and grow the batch toggle. */
    .map((jt) => { const e = o.edited[jt.value]; return e ? { ...jt, ...e } : jt; });
  return [...fromSeed, ...o.created];
}

/** Look up one job type by its stored value (for display of a card's workflow).
    Resolves DELETED types too (seed or tombstoned created) so existing cards
    keep accurate casting-fee / family / made-to-order metadata after the type
    is removed in Settings — deletion only hides the type from the pickers. */
export function getJobType(value: string | null | undefined): JobTypeOption | undefined {
  if (!value) return undefined;
  const live = getJobTypeOptions().find((jt) => jt.value === value);
  if (live) return live;
  const o = readOverlay();
  const seed = SEED_JOB_TYPES.find((jt) => jt.value === value);
  if (seed) { const e = o.edited[value]; return e ? { ...seed, ...e } : seed; }
  return o.deletedCreated.find((jt) => jt.value === value);
}

/** Short label for a stored workflow value — "Custom", "Stock", etc. Falls back to raw value. */
export function jobTypeShortLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const jt = getJobType(value);
  return jt ? jt.shortLabel : value.slice(0, 12);
}

/** Full label for a stored workflow value. Falls back to raw value. */
export function jobTypeLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const jt = getJobType(value);
  return jt ? jt.label : value;
}

/** Operation recipe for a stored workflow value — used to seed a new card's ops. */
export function jobTypeOps(value: string): OpRecipeStep[] {
  const jt = getJobType(value);
  /* Fallback to Stock-build BY VALUE — index positions shift as seeds grow. */
  return jt?.ops ?? SEED_JOB_TYPES.find((s) => s.value === "Stock-build")!.ops;
}

/** Whether this job type involves casting — drives the casting-fee costing line. */
export function jobTypeInvolvesCasting(value: string | null | undefined): boolean {
  if (!value) return false;
  const jt = getJobType(value);
  return jt?.involvesCasting ?? false;
}

/** BUILD (new piece) vs SERVICE (customer's own piece). Unknown / legacy
    values default to "build" so the form stays fully usable. */
export function jobTypeFamily(value: string | null | undefined): "build" | "service" {
  if (!value) return "build";
  const jt = getJobType(value);
  return jt?.family ?? "build";
}

/** Whether completing a card of this job type should mint a NEW SampleJewelryCo-owned
    sellable jewels-stock row. True only for builds that yield a physical OJ-OWNED
    piece (Custom, Client-design, Stock-build). FALSE for:
    - every service job (Repair / Resize / Re-set / Restoration / Setting Service)
      — those work the customer's OWN piece, so OJ never owns the result;
    - "Design Only" — it delivers a CAD/design file, not a physical jewel; and
    - "Casting Service B2B" — OJ casts the piece FOR a trade customer (their goods,
      billed as a service), so the cast result is never OJ sellable stock.
    Minting stock in any of these creates a phantom sellable asset. Defaults
    unknown / legacy / overlay workflows to their family, so genuine builds keep
    minting and a stale workflow string can never suppress a real build. */
export function jobTypeCreatesStock(value: string | null | undefined): boolean {
  if (jobTypeFamily(value) === "service") return false;
  if (value === "Design Only") return false;
  if (value === "Casting Service B2B") return false; // cast for a trade customer = their goods, not OJ stock
  return true;
}

/** Whether this job type is made-to-order (carries the complexity pick). */
export function jobTypeMadeToOrder(value: string | null | undefined): boolean {
  if (!value) return false;
  const jt = getJobType(value);
  return jt?.madeToOrder ?? false;
}

/** Whether this job type defaults to batch mode. */
export function jobTypeDefaultBatch(value: string | null | undefined): boolean {
  if (!value) return false;
  const jt = getJobType(value);
  return jt?.defaultBatch ?? false;
}

/** Suggested batch quantity for a job type — falls back to 20. */
export function jobTypeDefaultBatchQty(value: string | null | undefined): number {
  if (!value) return 20;
  const jt = getJobType(value);
  return jt?.defaultBatchQty ?? 20;
}

/** Card complexity — replaces the old universal Effort picker (2026-06-12).
    Shown only on made-to-order job types; drives BOTH the suggested
    deadline (same 0.6/1.0/1.6 ladder Effort used) AND the price (labor
    multiplier + complexity surcharge in the costing model). */
export type CardComplexity = "simple" | "standard" | "complex";

/** Legacy effort values (light/medium/heavy) map 1:1 onto complexity —
    display-time carry-over, no data migration. */
export function complexityFromLegacyEffort(
  effort: string | null | undefined,
): CardComplexity | undefined {
  if (effort === "light") return "simple";
  if (effort === "medium") return "standard";
  if (effort === "heavy") return "complex";
  return undefined;
}

/** Suggested due-date offset (business days) for complexity scaling.
    simple ~0.6x, standard 1.0x, complex ~1.6x of baseDays. */
export function suggestedDueDays(
  value: string | null | undefined,
  complexity: CardComplexity = "standard",
): number {
  const jt = getJobType(value);
  const base = jt?.baseDays ?? 7;
  const scale = complexity === "simple" ? 0.6 : complexity === "complex" ? 1.6 : 1.0;
  return Math.round(base * scale);
}

/** QC-family ops are the sign-off gate — ONE authority for every surface that
    protects them (create-dialog chips, card-detail rows, the store's chain-edit
    invariants). Extend here, never inline. */
export function isQcFamilyOp(code: string | null | undefined): boolean {
  return code === "QC" || code === "BAT-QC";
}

/** Union of every job type's recipe ops (first label wins) — the single
    source for "+ Step" pickers. Takes the caller's already-subscribed options
    list so it stays pure. */
export function opCatalogFromJobTypes(options: JobTypeOption[]): OpRecipeStep[] {
  const seen = new Map<string, string>();
  for (const jt of options) for (const o of jt.ops) if (!seen.has(o.code)) seen.set(o.code, o.label);
  return [...seen.entries()].map(([code, label]) => ({ code, label }));
}

function isSeedValue(value: string): boolean {
  return SEED_JOB_TYPES.some((jt) => jt.value === value);
}

/** Add a new job type. Returns false if the value already exists. */
export function addJobTypeOption(opt: JobTypeOption): boolean {
  if (getJobTypeOptions().some((jt) => jt.value === opt.value)) return false;
  const o = readOverlay();
  if (isSeedValue(opt.value)) {
    /* Re-adding a (deleted) seed value restores the seed with the form's
       fields as an edit — a parallel created entry would render the type
       twice. Edits spread OVER the seed, so drop an empty ops list from the
       stored edit: the create form seeds new types with no ops, and that
       must not clobber the seed's real recipe. */
    const edit = (opt.ops && opt.ops.length > 0 ? opt : (({ ops: _ops, ...rest }) => rest)(opt)) as JobTypeOption;
    writeOverlay({
      ...o,
      deleted: o.deleted.filter((v) => v !== opt.value),
      edited: { ...o.edited, [opt.value]: edit },
      deletedCreated: o.deletedCreated.filter((jt) => jt.value !== opt.value),
    });
    return true;
  }
  writeOverlay({
    ...o,
    created: [...o.created, opt],
    deleted: o.deleted.filter((v) => v !== opt.value),
    // re-creating a tombstoned value replaces the tombstone
    deletedCreated: o.deletedCreated.filter((jt) => jt.value !== opt.value),
  });
  return true;
}

/** Edit an existing job type (seed or created), keyed by its current value. */
export function updateJobTypeOption(value: string, patch: Partial<JobTypeOption>): void {
  const o = readOverlay();
  if (isSeedValue(value)) {
    const base = o.edited[value] ?? SEED_JOB_TYPES.find((jt) => jt.value === value)!;
    writeOverlay({ ...o, edited: { ...o.edited, [value]: { ...base, ...patch } } });
  } else {
    writeOverlay({ ...o, created: o.created.map((jt) => (jt.value === value ? { ...jt, ...patch } : jt)) });
  }
}

/** Remove a job type. Seed types are soft-deleted; created ones move to the
    tombstone list so cards that already use them keep resolving metadata. */
export function deleteJobTypeOption(value: string): void {
  const o = readOverlay();
  if (isSeedValue(value)) {
    writeOverlay({ ...o, deleted: [...new Set([...o.deleted, value])], edited: omit(o.edited, value) });
  } else {
    const gone = o.created.find((jt) => jt.value === value);
    writeOverlay({
      ...o,
      created: o.created.filter((jt) => jt.value !== value),
      deletedCreated: gone
        ? [...o.deletedCreated.filter((jt) => jt.value !== value), gone]
        : o.deletedCreated,
    });
  }
}

/** Restore everything to the seeded defaults. */
export function resetJobTypeOptions(): void {
  writeOverlay(EMPTY);
}

function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  const next = { ...obj };
  delete next[key];
  return next;
}

/** Frozen BR-material close-out contract for a submitted job. Service parcels
    move to the BR close-out bucket; stock builds consume into the new OJ asset;
    non-stock build workflows release unused material. Singles on a service job
    are released—the service-closeout distinction is relevant to parcel melee. */
export function jobTypeMaterialDisposition(
  value: string | null | undefined,
): "consume" | "service-closeout" | "release" {
  if (jobTypeFamily(value) === "service") return "service-closeout";
  return jobTypeCreatesStock(value) ? "consume" : "release";
}

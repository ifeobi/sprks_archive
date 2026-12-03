/* Pure row mappers for the universal `stones` table — NO Supabase imports, so
   the status round-trip is unit-testable without mocking the DB client.
   Schema: supabase/migrations/0006_stock.sql.

   stonesRepo.ts re-imports + re-exports these; nothing else should import the
   client-bound repo just to reach a mapper. Single table for every
   individually-tracked unit: single stones, parcels (as units), gems, jewels,
   mountings, findings, materials, metal batches, watches. `kind` discriminates. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyStone = any;

export type StoneRow = {
  id: string;
  legacy_id: string | null;
  kind: string;
  entity: string;
  spec: Record<string, unknown>;
  cert_no: string | null;
  cert_lab: string | null;
  status: string;
  location_zone: string | null;
  location_drawer: string | null;
  location_zone_id: string | null;
  rfid_tag_id: string | null;
  cost_basis: number | null;
  cost_currency: string | null;
  listed_price: number | null;
  listed_currency: string | null;
  intake_doc_id: string | null;
  intake_legacy_doc_no: string | null;
  intake_at: string | null;
  lot_group: string | null;
  brand_tag: string;
  upload_to_rapnet: boolean | null;
  nc_flag: boolean | null;
  data: Record<string, unknown>;
  /* Dual-book colour (migration 0121): true = blue/official, false = red/
     simulation. READ-ONLY here — stoneToRow deliberately never emits it, so
     the colour stays "set at birth by stampOnCreate, never re-coloured by an
     edit" (stonesRepo.upsertStone / updateStoneIfUnchanged). Optional because
     an environment whose stones table predates 0121 simply won't return it. */
  is_blue?: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export function rowToStone(row: StoneRow): LegacyStone {
  const base = (row.data ?? {}) as Record<string, unknown>;
  /* The status contract: a jewel/watch gets back the rich status it saved.
     `data.uiStatus` holds the writer's verbatim status (stamped by stoneToRow);
     the `status` column is only the lossy queryable bucket. Restore the rich
     value on read for jewel/watch ONLY — those screens read `.status` directly
     and have no `.sc`/decoder of their own, so this is where the round-trip
     must close. Carats singles read `.sc` and their `.status` is consumed as
     the lowercase enum (matchEngine's sold/memo filter, jewel-sell guards),
     and Parcels restore their word via parcelStatusFromStone — so for every
     other kind `status` stays the normalized column value exactly as before,
     with the rich word still available under `data.uiStatus`. (AUTH-2: mirror
     scope is SampleJewelryCo jewel/watch only.) */
  const isJewelKind = row.kind === "jewel" || row.kind === "watch";
  const uiStatus =
    isJewelKind && typeof base.uiStatus === "string" && base.uiStatus.trim() !== ""
      ? (base.uiStatus as string)
      : null;
  return {
    ...base,
    id: row.legacy_id ?? row.id,
    uuid: row.id,
    kind: row.kind,
    entity: row.entity,
    spec: row.spec,
    certNo: row.cert_no,
    certLab: row.cert_lab,
    status: uiStatus ?? row.status,
    locationZone: row.location_zone,
    locationDrawer: row.location_drawer,
    locationZoneId: row.location_zone_id,
    rfidTagId: row.rfid_tag_id,
    costBasis: row.cost_basis,
    costCurrency: row.cost_currency,
    listedPrice: row.listed_price,
    listedCurrency: row.listed_currency,
    intakeDocId: row.intake_legacy_doc_no ?? (base.intakeDocId as string | undefined),
    intakeDocUuid: row.intake_doc_id,
    intakeAt: row.intake_at,
    lotGroup: row.lot_group,
    brandTag: row.brand_tag,
    uploadToRapnet: row.upload_to_rapnet ?? false,
    ncFlag: row.nc_flag ?? false,
    rapnet: ((base as Record<string, unknown>).rapnet as Record<string, unknown>) ?? {},
    /* Surface the row's dual-book colour so a CHILD record can inherit its
       PARENT's book instead of the ambient mode (stampMode.inheritMode's rule).
       Needed because a red-mode read is a SUPERSET (blue + red rows), so the
       live mode alone can NOT tell you which book a row you just read belongs
       to — and crediting a red parcel's melee to an official row is a real
       dual-book leak (close-out melee bucket, moveParcelDrawToCloseout).
       Deliberately placed AFTER `...base`: a stale `isBlue` copied into the
       `data` jsonb by an earlier save must never win over the real column.
       `undefined` when the column isn't present (pre-0121 schema) — consumers
       must treat unknown as unknown, never as blue. */
    isBlue: typeof row.is_blue === "boolean" ? row.is_blue : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as LegacyStone;
}

/* Map the wide stable of UI status codes (uppercase + 4-letter shorthand
   like HLD-CO, SLD-AP, VRT-LST, PRT-LAB) onto the schema's strict CHECK
   whitelist. The raw value survives in `data.uiStatus` (stamped by
   stoneToRow below) so the read-side can still display the precise status.
   Falls back to 'avl-ins' for unknowns and logs them so we can extend the map. */
export function normaliseStoneStatus(raw: unknown): string {
  if (typeof raw !== "string") return "avl-ins";
  const u = raw.trim().toUpperCase();
  /* Exact overrides where the family default below isn't the right bucket.
     Everything else is resolved by status-family prefix so the dozens of
     sub-states (HLD-US, SLD-SP, WRK-LAB, …) land on the correct side of the
     available/not-available line instead of silently collapsing to
     'avl-ins' — a sold or held stone reading as available is a real
     inventory-integrity bug, not just log noise. */
  const exact: Record<string, string> = {
    "AVL-DL":  "avl-dl",
    "HLD-CO":  "consignment-out",
    "HLD-MEM": "memo-out",
    "PRT-LAB": "lab-out",
    "PRT-INS": "lab-out",
    "WRK-LAB": "lab-out",
    /* VRT-LST = an ACTIVE DMDX virtual listing (intake stamps it on
       VRT-sourced lab singles). It mapped to "written-off", so every live
       listing read as dead stock in the queryable column (audit
       2026-07-02). The enum has no virtual bucket; available-for-sale is
       the truthful side — virtuality itself rides in data.src="VRT". */
    "VRT-LST": "avl-ins",
    "VRT-PO":  "archived",
    "VRT-RSV": "reserved",
    /* Carats Parcels native vocabulary (whole uppercase words, e.g.
       "ON MEMO") — mapped here so BOTH parcel write paths (the screen mirror
       and the sale-commit mirror in draftDocumentStore) land the right CHECK
       bucket WITHOUT tripping the unknown-status loud-fail below on every
       normal ACTIVE / ON MEMO parcel save. The precise word round-trips via
       data.uiStatus; this exact map only drives the queryable status column
       and the terminal-status sell guards (SOLD → sold, ARCHIVED → archived
       must stay non-available). */
    "ACTIVE":    "avl-ins",
    "ON MEMO":   "memo-out",
    "ON PF":     "reserved",
    "WORK":      "wo-out",
    "ALLOCATED": "reserved",
    "BLOCKED":   "reserved",
    "SOLD":      "sold",
    "ARCHIVED":  "archived",
    "SPLIT":     "archived",
    "MERGED":    "archived",
    /* SampleJewelryCo jewel/watch display vocabulary (JewelsStock, watch panels,
       jewel-sell kernel, production completion mint). The rich value
       round-trips via data.uiStatus; these entries only pick the queryable
       CHECK bucket. Without them "With Client" / "In for Service" /
       "In Production" fell through the loud-fail below to avl-ins — an
       out-with-client or on-the-bench piece reading as available in stock
       (status-corruption audit 2026-07-07). On Memo / Sold / Reserved were
       already covered above/below. */
    "IN STOCK":       "avl-ins",
    "INTAKE":         "avl-ins",
    "WITH CLIENT":    "memo-out",
    "IN FOR SERVICE": "lab-out",
    "IN PRODUCTION":  "wo-out",
  };
  if (exact[u]) return exact[u];
  /* Family default by prefix (covers bare codes like "SLD" too). */
  if (u.startsWith("AVL")) return "avl-ins";
  if (u.startsWith("HLD")) return "reserved";
  if (u.startsWith("SLD")) return "sold";
  if (u.startsWith("WRK")) return "wo-out";
  if (u.startsWith("PRT")) return "wo-out";
  if (u.startsWith("VRT")) return "archived";
  if (u.startsWith("INC")) return "written-off";
  /* Already-lowercased canonical: pass through if it's in the whitelist. */
  const l = raw.trim().toLowerCase();
  const allowed = [
    "avl-ins", "avl-dl", "sold", "memo-out", "wo-out", "lab-out",
    "consignment-out", "reserved", "written-off", "archived",
  ];
  if (allowed.includes(l)) return l;
  /* Loud-fail an unknown code so it doesn't silently become 'avl-ins'.
     Console warn for devs; window event so the UI can toast the operator.
     The fallback still happens (we never refuse to persist), but it's
     no longer invisible. */
  console.warn("[stonesRepo] unknown stone status — falling back to 'avl-ins':", raw);
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("sprks:stone-status-fallback", {
        detail: { raw: String(raw), fallback: "avl-ins" },
      }));
    } catch { /* SSR / non-browser — ignore */ }
  }
  return "avl-ins";
}

/* ── Jewel/watch status decode — repairs rows written before the rich value
      survived (data.uiStatus missing, or stamped with an already-mapped code
      by the pre-2026-07-07 mirrorJewelUpsert). Lossy by nature: memo-out was
      both "On Memo" and "With Client", so the location line breaks the tie —
      JewelsStock always writes "With client · <name> · …" into `loc` when a
      piece goes out on a try-on. ── */

const STONE_STORAGE_CODES = new Set([
  "avl-ins", "avl-dl", "sold", "memo-out", "wo-out", "lab-out",
  "consignment-out", "reserved", "written-off", "archived",
]);

export function isStoneStorageCode(s: unknown): boolean {
  return typeof s === "string" && STONE_STORAGE_CODES.has(s);
}

const STONE_CODE_TO_JEWEL_DISPLAY: Record<string, string> = {
  "avl-ins":         "In Stock",
  "avl-dl":          "In Stock",
  "reserved":        "Reserved",
  "sold":            "Sold",
  "lab-out":         "In for Service",
  "wo-out":          "In Production",
  /* memo-out AND consignment-out both resolve through decodeJewelStatus's
     loc heuristic (a piece out with a client → "With Client", else "On Memo");
     archived / written-off have no jewel display state — humanized below
     so they read as honest words, never a raw code. */
};

/* The two codes an out-with-a-partner-or-client jewel can carry. Both share the
   same With-Client-vs-On-Memo ambiguity, so both run the loc tie-break rather
   than a static label — otherwise a consignment piece on a client try-on would
   silently read "On Memo" (the exact merge this codec exists to prevent). */
const MEMO_LIKE_CODES = new Set(["memo-out", "consignment-out"]);

/* Last-resort label for a storage code with no jewel display state:
   "written-off" → "Written Off". Honest words in the status slot instead of
   a raw lowercase code; non-code strings pass through untouched. */
export function humanizeStoneStatus(s: string): string {
  if (!isStoneStorageCode(s)) return s;
  return s
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export function decodeJewelStatus(status: string, loc?: unknown): string {
  if (MEMO_LIKE_CODES.has(status)) {
    const l = typeof loc === "string" ? loc.trim().toLowerCase() : "";
    return l.startsWith("with client") ? "With Client" : "On Memo";
  }
  return STONE_CODE_TO_JEWEL_DISPLAY[status] ?? humanizeStoneStatus(status);
}

/* Render guard for the JewelsStock pills/meta: a display status renders
   verbatim; anything still shaped like a storage code decodes first. With the
   fetch-side repair in place this should never fire — it exists so no code
   path (realtime echo, future writer, missed migration) can ever put
   "avl-ins" on screen (contract FORB-3 / AC-10). */
export function displayJewelStatus(status: string, loc?: unknown): string {
  return isStoneStorageCode(status) ? decodeJewelStatus(status, loc) : status;
}

/* Cert lab CHECK whitelist: 'GIA','IGI','HRD','GIE','SSEF','GUBELIN','AGL','none'. */
export function normaliseCertLab(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const u = String(raw).trim().toUpperCase();
  const allowed = ["GIA", "IGI", "HRD", "GIE", "SSEF", "GUBELIN", "AGL", "NONE"];
  return allowed.includes(u) ? (u === "NONE" ? "none" : u) : null;
}

export function stoneToRow(s: LegacyStone): Record<string, unknown> {
  return {
    legacy_id: typeof s.id === "string" ? s.id : null,
    /* Kind from the stone itself when unset — seed-shaped singles carry no
       `kind`, and defaulting them all to "single-natural" re-kinded every
       lab-grown stone saved through a route-agnostic path (the sale-commit
       mirror) for any column-based consumer (audit 2026-07-02). */
    kind: s.kind ?? (s.synthetic ? "single-lab" : "single-natural"),
    entity: typeof s.entity === "string" ? s.entity.toLowerCase() : (s.entity ?? "br"),
    spec: s.spec ?? {},
    /* Typed-column fallbacks: the Singles UI shape uses lab/rep/loc/ts and
       purch.doc rather than the canonical names, which left cert/location/
       price columns NULL on every Singles-written row — the cert index
       indexed nothing (audit 2026-07-02). Canonical names still win. */
    cert_no: s.certNo ?? (typeof s.rep === "string" && s.rep !== "" ? s.rep : null),
    cert_lab: normaliseCertLab(s.certLab ?? s.lab),
    status: normaliseStoneStatus(s.status ?? s.sc),
    location_zone: s.locationZone ?? (typeof s.loc === "string" && s.loc !== "" ? s.loc : null),
    location_drawer: s.locationDrawer ?? null,
    location_zone_id: s.locationZoneId ?? null,
    rfid_tag_id: s.rfidTagId ?? null,
    cost_basis:
      typeof s.costBasis === "number"
        ? s.costBasis
        : typeof s.total === "number" && s.total > 0
          ? s.total
          : null,
    cost_currency: s.costCurrency ?? null,
    listed_price:
      typeof s.listedPrice === "number"
        ? s.listedPrice
        : typeof s.ts === "number" && s.ts > 0
          ? s.ts
          : null,
    listed_currency: s.listedCurrency ?? null,
    intake_doc_id: s.intakeDocUuid ?? null,
    intake_legacy_doc_no:
      typeof s.intakeDocId === "string"
        ? s.intakeDocId
        : typeof s.purch?.doc === "string" && s.purch.doc !== ""
          ? s.purch.doc
          : null,
    intake_at: s.intakeAt ?? null,
    lot_group: s.lotGroup ?? null,
    brand_tag: s.brandTag ?? "none",
    upload_to_rapnet: s.uploadToRapnet === true,
    nc_flag: s.ncFlag === true,
    /* Preserve the rich UI status verbatim under data.uiStatus so a read can
       recover the precise display value the lossy `status` column can't hold
       — the documentsRepo.documentToRow convention, applied to stones.
       Carats Parcels reads this back on hydrate to restore SOLD / ON MEMO /
       ARCHIVED etc.; rowToStone keeps the normalized enum on the top-level
       `status` field so terminal-status sell guards stay correct. */
    data: { ...s, uiStatus: typeof s.status === "string" ? s.status : undefined },
  };
}

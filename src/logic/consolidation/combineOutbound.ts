/* KNOWN RESIDUAL (2026-07-24, agreed follow-up — "option 2 later"):
   The combine happens as several separate PostgREST writes (claim the draft →
   create the shipment header → append its lines). The browser can't wrap them
   in one transaction, so a crash/disconnect in the gap between claiming a draft
   and writing its goods can leave the draft LOCKED with no shipment behind it.
   Failure mode is SAFE — a stuck-locked draft (can't be sent), NEVER a client
   double-invoiced; the double-sale paths are all closed. The proper fix is a
   server-side Postgres RPC that does claim+shipment+lines atomically (+ a
   repair sweep for any pre-existing claimed-without-goods drafts). Tracked as
   the consolidation-combine RPC follow-up. */

/* ═══ Combine outbound drafts → one consolidation ═══

   The fluid on-ramp into the Consolidation surface (2026-07-24, Ife).
   Outbound docs are born on the Kanban (inbox triage / manual "+ New"); when
   several DRAFTS are really one physical shipment to one client, the operator
   (or the propose-combine agent) merges them: every draft line becomes a
   fulfillment_line, the source drafts are consumed (undo re-adopts them with
   their doc numbers intact via adoptDraft), and the ONE outgoing SI/CO is
   minted later by the existing Release path in FulfillmentSurface. Consuming
   the drafts at combine time is what makes a duplicate release doc
   structurally impossible — no gate needed.

   Pure mapping + eligibility only. DB writes (upsertFulfillment /
   deleteFulfillment) and draft-store mutations (discardDraft / adoptDraft)
   stay with the caller, which owns those stores.

   Known v1 limits (honest, by design):
   - Drafts only. A committed doc has GL posted; absorbing it needs the
     reverse-action path.
   - A line value is copied only when its stated currency matches the entity
     book currency (BR=USD, else EUR); otherwise it stays blank for the
     operator, because Release posts values in the book currency and a raw
     cross-currency copy would book the wrong number. */

import type { Document, DocumentLineItem } from "@/data/documents";
import type {
  ConsolidatedShipment,
  FulfillmentLine,
} from "@/data/consolidatedShipments";

/** Entity book currency — mirrors FulfillmentSurface's rule. */
export function entityBookCurrency(entity: string): "USD" | "EUR" {
  return entity === "br" ? "USD" : "EUR";
}

/** Loose counterparty key: the stamped contact uuid first (the identity
    spine's strongest evidence, 2026-07-30 — without it two DIFFERENT linked
    contacts sharing a display name passed as one client), then contactId,
    else normalised name. Used for the manual-combine equality check; the
    propose-combine agent does richer evidence matching before this path. */
export function counterpartyKey(d: Document): string {
  if (d.counterpartyUuid) return `u:${d.counterpartyUuid}`;
  if (d.contactId != null) return `id:${d.contactId}`;
  return `name:${d.contact.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

const COMBINABLE_SUBTYPES: ReadonlySet<string> = new Set(["SI", "CO"]);

export type CombineEligibility = { ok: true } | { ok: false; reason: string };

/** Can these drafts merge into one consolidation? Same entity, same
    counterparty, same subtype (Release mints ONE doc type), 2+ docs,
    none already gathering elsewhere. */
export function combineEligibility(drafts: Document[]): CombineEligibility {
  if (drafts.length < 2) return { ok: false, reason: "Select at least two outbound drafts." };
  const linked = drafts.filter((d) => d.consolidationId);
  if (linked.length > 0)
    return {
      ok: false,
      reason: `${linked.map((d) => d.doc).join(", ")} ${linked.length === 1 ? "is" : "are"} already gathering in a consolidation.`,
    };
  const first = drafts[0];
  if (!drafts.every((d) => d.entity === first.entity))
    return { ok: false, reason: "Drafts must belong to the same entity." };
  for (const d of drafts) {
    if (!COMBINABLE_SUBTYPES.has(d.subtype))
      return { ok: false, reason: `${d.doc} is a ${d.subtype} — only SI and CO drafts can combine.` };
  }
  if (!drafts.every((d) => d.subtype === first.subtype))
    return { ok: false, reason: "Mixed SI + CO — a consolidation releases as one doc type. Combine like with like." };
  const firstKey = counterpartyKey(first);
  const keyFormat = (k: string) => k.slice(0, k.indexOf(":"));
  for (const d of drafts) {
    const k = counterpartyKey(d);
    if (k === firstKey) continue;
    /* `u:<uuid>` vs `id:<n>` may be ONE contact straddling the uuid rollout —
       only the ASYNC spine gate can map a legacy id into uuid space, so a
       cross-FORMAT pair passes this sync check and is settled — accepted or
       rejected with a named reason — by resolveManualCombineKey before
       anything combines (it runs in every doCombine path, legacy included,
       and combineGroupNow carries its own gate). Same-format mismatches are
       two different clients and stay rejected right here. */
    const cross =
      (keyFormat(k) === "u" && keyFormat(firstKey) === "id") ||
      (keyFormat(k) === "id" && keyFormat(firstKey) === "u");
    if (!cross)
      return { ok: false, reason: "Different counterparties — a consolidation is one client's shipment." };
  }
  return { ok: true };
}

/** Collision-safe shipment id — same shape createConsolidation mints. */
export function makeCombinedShipmentId(): string {
  const yy = new Date().getFullYear().toString().slice(-2);
  const token =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/[^a-z0-9]/gi, "").slice(0, 8).toUpperCase()
      : (Date.now().toString(36) + Math.random().toString(36).slice(2))
          .replace(/[^a-z0-9]/gi, "")
          .slice(-8)
          .toUpperCase();
  return `CS-${yy}-${token}`;
}

/* ═══ Stock identity — what Release has to out-take ═══

   A combined line's goods are only really shipped when the outbound SI/CO
   Release mints carries the SAME identifier the source draft line carried:
   that identifier is what the commit cascade reads to flip the stone / reduce
   the parcel band / out-take the gem, jewel, mounting or finding. Treating
   "stock" as "has a singleId" dropped every parcel, sub-parcel, gem and jewel
   id, so the goods physically left while staying sellable in stock — a real
   double-sale path, not a cosmetic gap. Every identity the cascade acts on is
   carried; a line with none (free text, a service) genuinely has nothing to
   out-take and keeps the sourced-later behaviour.

   Since migration 20260725090000 every field here is a real column on
   fulfillment_lines, stamped at combine time and read back by fulfillmentsRepo.
   That is what makes the allocation IMMUTABLE — see parseCombinedLineId for why
   re-deriving identity from the (still-editable) source draft was unsafe. */
export type LineStockIdentity = Pick<
  DocumentLineItem,
  | "singleId"
  | "parcelId"
  /* Band within the parcel — without it the commit reduces the wrong sub. */
  | "subParcelId"
  | "gemSingleId"
  | "gemParcelId"
  | "jewelId"
  | "mountingId"
  | "findingId"
  /* Not an identity: mountings + findings are counted stock, and the commit
     deducts `quantity ?? 1`. Dropping it under-deducts a multi-piece line. */
  | "quantity"
>;

/* ═══ Cost snapshot — what Release has to book as COGS ═══

   The draft line already carries a STABLE cost basis: lineCost.ts stamps
   `unitCost` + `costCurrency` at add-time precisely so a later edit of the
   item's own cost can't retroactively move a posted margin. Combining used to
   drop it, and Release then re-resolved TODAY's inventory cost — or, for a kind
   lineCost can't resolve at all (parcels, diamonds with no cost_basis), recorded
   NO COGS while still posting the revenue. Either way the profit number was
   wrong. Carrying the snapshot keeps the basis the operator combined on.

   Same two field names / types as the draft line so the Release draft can spread
   it straight back onto its line item with no translation. */
export type LineCostSnapshot = Pick<DocumentLineItem, "unitCost" | "costCurrency">;

/** The cost basis this draft line was snapshotted with. Empty object when the
    source line has none (diamonds today, parcels, bare description lines) — an
    honest gap the cascade no-ops on, never a fabricated zero. */
export function lineCostSnapshot(ln: DocumentLineItem): LineCostSnapshot {
  const snap: LineCostSnapshot = {};
  if (ln.unitCost != null) snap.unitCost = ln.unitCost;
  /* Only meaningful alongside a cost — a bare currency with no amount would
     make a line look priced when it isn't. */
  if (ln.unitCost != null && ln.costCurrency) snap.costCurrency = ln.costCurrency;
  return snap;
}

/** The stock this draft line actually moves, or null when the line references
    no inventory at all (free-text / service line — nothing to out-take). */
export function lineStockIdentity(ln: DocumentLineItem): LineStockIdentity | null {
  const id: LineStockIdentity = {};
  if (ln.singleId) id.singleId = ln.singleId;
  if (ln.parcelId) id.parcelId = ln.parcelId;
  if (ln.subParcelId) id.subParcelId = ln.subParcelId;
  if (ln.gemSingleId) id.gemSingleId = ln.gemSingleId;
  if (ln.gemParcelId) id.gemParcelId = ln.gemParcelId;
  if (ln.jewelId) id.jewelId = ln.jewelId;
  if (ln.mountingId) id.mountingId = ln.mountingId;
  if (ln.findingId) id.findingId = ln.findingId;
  /* A sub-parcel id alone is meaningless — it only selects a band inside a
     parcel, so it never makes a line "stock" on its own. */
  const real = id.singleId || id.parcelId || id.gemSingleId || id.gemParcelId
    || id.jewelId || id.mountingId || id.findingId;
  if (!real) return null;
  if (ln.quantity != null) id.quantity = ln.quantity;
  return id;
}

/** A fulfillment line minted by a combine.

    HISTORICAL: this alias used to WIDEN FulfillmentLine, because the extra ids
    only rode in memory — `fulfillment_lines` persisted just `single_id`. Since
    the snapshot migration (20260725090000) FulfillmentLine carries the full
    LineStockIdentity + LineCostSnapshot natively and every field round-trips
    through fulfillmentsRepo, so this is now simply FulfillmentLine. Kept as a
    named alias: it still reads at the call sites as "a line born of a combine",
    and dropping the export would churn files other agents own. */
export type CombinedFulfillmentLine = FulfillmentLine & LineStockIdentity & LineCostSnapshot;

/** The id a combined line is minted with — `CB-<shipment>-<doc>-L<lineNo>`.
    Deterministic on purpose: it is the line's primary key AND (for rows written
    before the snapshot migration) the only pointer back to the source draft
    line. See parseCombinedLineId for which of the two Release must trust. */
export function combinedLineId(shipmentId: string, doc: string, lineNo: number): string {
  return `CB-${shipmentId}-${doc}-L${lineNo}`;
}

/** Inverse of combinedLineId. Null when the line wasn't minted by a combine
    (a stock pick, an incoming-* line) — those carry their own identity.

    ⚠ LEGACY FALLBACK ONLY — do NOT make this the primary identity route.

    The PERSISTED SNAPSHOT on the fulfillment line (its LineStockIdentity +
    LineCostSnapshot columns, stamped at combine time) is AUTHORITATIVE. This
    parse walks back to the source draft's CURRENT line, which is MUTABLE: the
    linked draft stays editable on the Outgoing board, so a stone swapped or an
    id cleared after combining silently changes what Release out-takes — no
    inventory, or the wrong inventory, with the "unresolved lines" guard still
    passing because the source line technically still exists. Re-reading it also
    loses the original cost basis, which is what COGS must post on.

    Its one legitimate use: rows written BEFORE migration 20260725090000 have
    NULL snapshot columns, and their identity genuinely lives nowhere else. So:
    read the snapshot first, and only fall back to this parse when the snapshot
    is absent. New rows should never take the fallback. */
export function parseCombinedLineId(
  lineId: string,
  shipmentId: string,
): { doc: string; lineNo: number } | null {
  const prefix = `CB-${shipmentId}-`;
  if (!lineId.startsWith(prefix)) return null;
  /* Doc numbers contain dashes (SI26-DR-002), so split on the LAST -L<digits>
     — the suffix this module appended. */
  const m = /^(.+)-L(\d+)$/.exec(lineId.slice(prefix.length));
  if (!m) return null;
  return { doc: m[1], lineNo: Number(m[2]) };
}

/** Map draft line items into fulfillment lines — shared by "combine into a
    NEW shipment" (Outgoing board) and "pull drafts into an EXISTING one"
    (Consolidation detail). startSeq lets pulled lines append after the
    shipment's current ones. */
export function mapDraftLinesToFulfillment(
  drafts: Document[],
  shipmentId: string,
  startSeq = 0,
): CombinedFulfillmentLine[] {
  const cur = entityBookCurrency(drafts[0]?.entity ?? "br");
  const lines: CombinedFulfillmentLine[] = [];
  for (const d of drafts) {
    for (const ln of d.lineItems ?? []) {
      const valueOk = ln.amount > 0 && ln.currency === cur;
      /* Stock = the line names inventory we already hold, WHATEVER kind — a
         parcel band or a gem is as much in-hand as a single stone. */
      const identity = lineStockIdentity(ln);
      const isStock = identity !== null;
      /* SNAPSHOT, taken now — not a pointer re-read at Release. Both of these
         are copied off the source draft line at combine time and persisted on
         the fulfillment line, so the allocation is immutable: editing (or
         deleting a line from) the linked draft afterwards can no longer change
         which goods leave, or what basis their COGS posts on. */
      const cost = lineCostSnapshot(ln);
      lines.push({
        id: combinedLineId(shipmentId, d.doc, ln.lineNo),
        seq: startSeq + lines.length + 1,
        spec: ln.description || `Line ${ln.lineNo} of ${d.doc}`,
        carats: ln.caratWeight ?? 0,
        /* Stock is in hand the moment we combine; anything else still has to
           be sourced/gathered — the surface's whole job. */
        origin: isStock ? "stock-pick" : "future-purchase",
        originLabel: isStock ? `Stock · ${d.doc}` : d.doc,
        status: isStock ? "gathered" : "awaiting",
        age: `combined from ${d.doc}`,
        nextEvent: "—",
        ...(identity ?? {}),
        ...cost,
        value: valueOk ? ln.amount : undefined,
      });
    }
  }
  return lines;
}

/** Map the drafts into the shipment + lines the fulfillments repo persists.
    Caller has already passed combineEligibility. */
export function buildCombinedShipment(
  drafts: Document[],
  shipmentId: string,
): ConsolidatedShipment {
  const first = drafts[0];
  const lines = mapDraftLinesToFulfillment(drafts, shipmentId);
  return {
    id: shipmentId,
    inquiryId: "",
    title: `${first.contact} — combined shipment`,
    clientName: first.contact,
    destinationCity: "",
    destination: {
      recipientName: first.contact,
      street: "",
      city: "",
      postalCode: "",
      country: "",
      countryCode: "",
      phone: "",
      eta: "",
    },
    hub: "",
    shipBy: "",
    carrier: "",
    entity: first.entity as "br" | "oj" | "gd",
    lines,
  };
}

/** Audit-trail sentence for the combine action. */
export function combineDetail(drafts: Document[]): string {
  const docs = drafts.map((d) => d.doc).join(" + ");
  const lineCount = drafts.reduce((n, d) => n + (d.lineItems?.length ?? 0), 0);
  return `Linked ${docs} (${lineCount} line${lineCount === 1 ? "" : "s"}) into this consolidation; the drafts stay on the Outgoing board but only Release can commit them.`;
}

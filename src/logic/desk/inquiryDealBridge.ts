/* ═══ inquiryDealBridge — seed + v2→v1 bridge helpers ═══
   Lifted out of DeskStore.tsx (2026-06-05) to keep the store lean —
   mirrors the inbox useInboxList / inboxRepo extraction. Pure functions
   only: no React, no store state, no side-effects. They map the legacy
   `tickets` seed + the v2 `inquiriesSeed` into v1 `Deal` records and
   resolve seed contact ids / priorities / due dates.

   The Deal/Stage/Entity/DealType types are imported TYPE-ONLY from
   DeskStore, so at runtime this module stays a leaf (no import cycle):
   DeskStore imports the *values* (seedDeals / inquiryToDeal /
   resolveContactIdByName) from here. */

import { tickets } from "@/data/tickets";
import { contactsData } from "@/data/contacts";
import {
  migrateLegacyStage,
  migrateLegacyEntity,
  inquiriesSeed,
  type Inquiry as V2Inquiry,
} from "@/data/tickets-v2";
import type {
  CertLab,
  DiamondClarity,
  DiamondColor,
  DiamondShape,
  InquirySpec,
} from "@/data/inquiries";
import type { Deal, DealType, Entity, Stage } from "@/ui/desk/DeskStore";

/* Ticket shape — lightweight type matching the mock data */
export type TicketLite = {
  id: string;
  title: string;
  from: string;
  ch?: string;
  ent: string;
  stage: string;
  value?: string;
  time?: string;
  unread?: boolean;
  preview?: string;
  owner?: string;
  type?: string;
  stone?: string;
  margin?: string;
  dmdx?: string;
  design?: string;
  atelier?: string;
  block?: { color: "red" | "amber"; label: string };
  wo?: { s: number; t: number; step?: string; who?: string };
  hasSugg?: boolean;
};

/* Resolves a free-form `from` name on a legacy ticket seed to a real
   contactId in contactsData. Tries exact name, exact company, then
   prefix on either. Required for cross-section features that join on
   contactId (counterparty collisions, contact rollups). */
export function resolveContactIdByName(from: string | undefined, company?: string): number | undefined {
  if (!from && !company) return undefined;
  type ContactRow = { id: number; name?: string; co?: string };
  const rows = contactsData as unknown as ContactRow[];
  if (from) {
    const needle = from.toLowerCase().trim();
    let m = rows.find((c) => c.name?.toLowerCase() === needle);
    if (m) return m.id;
    m = rows.find((c) => c.co?.toLowerCase() === needle);
    if (m) return m.id;
    m = rows.find(
      (c) =>
        c.name?.toLowerCase().startsWith(needle) ||
        c.co?.toLowerCase().startsWith(needle),
    );
    if (m) return m.id;
  }
  /* Second-pass: company name fallback for appointments seeded with
     only a generic contact label (e.g. "Reception · ACME"). */
  if (company) {
    const cneedle = company.toLowerCase().trim();
    const m = rows.find((c) => c.co?.toLowerCase() === cneedle);
    if (m) return m.id;
  }
  return undefined;
}

/* Bridge inquiriesSeed (v2 store) → Deal records (legacy v1 store).
   Added 2026-05-12 so Inquiries with the new commercial kinds (Return /
   Service / Buy-back) seeded in tickets-v2.ts surface in the Inquiries
   kanban AND respond to the cross-section `{ kind: "inquiry", id }`
   navigation from Overview tiles. Without this bridge the tile-to-
   inquiry detail click silently dead-ended in Inbox. */
export function inquiryToDeal(iq: V2Inquiry): Deal {
  const entity = migrateLegacyEntity(iq.entity) as Entity;
  const contactName =
    iq.contactName ??
    (typeof iq.contactId === "number"
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (contactsData as any[]).find((c) => c.id === iq.contactId)?.name
      : undefined) ??
    "—";
  const contactId = typeof iq.contactId === "number" ? iq.contactId : undefined;
  return {
    id: iq.id,
    legacyDealId: iq.legacyDealId ?? iq.id,
    title: iq.title ?? `${contactName} — ${iq.kind}`,
    entity,
    type: (iq.type ?? "general") as DealType,
    kind: iq.kind,
    stage: iq.stage as Stage,
    contactName,
    contactId,
    value: iq.value ?? "",
    currency: (iq.currency ?? (entity === "br" ? "USD" : "EUR")) as "EUR" | "USD" | "GBP" | "AED",
    margin: iq.margin,
    owner: iq.owner ?? "—",
    createdBy: iq.createdBy ?? "Ben",
    createdAt: iq.createdAt,
    updatedAt: iq.updatedAt,
    channel: iq.channel ?? "internal",
    preview: iq.preview ?? iq.note?.slice(0, 120) ?? "",
    unread: iq.unread,
    /* Needs-reply spine (DB-owned, see needs-reply-spine.md) — the flag that
       makes the board's "Needs reply" filter + ⚡ badge live. Must survive
       the v2→v1 hydration or the filter reads permanently empty (the exact
       bug this replaces, where the legacy `inquiry` spec was the predicate). */
    needsReply: iq.needsReply,
    lastInboundAt: iq.lastInboundAt,
    inboxThreadId: iq.inboxThreadId ?? iq.conversationId,
    documentIds: iq.documentIds ?? [],
    woId: iq.woId,
    appointmentIds: iq.appointmentIds ?? [],
    opportunityId: undefined,
    block: iq.block,
    stuck: iq.stuck,
    stageHistory: iq.stageHistory ?? [{ stage: iq.stage as Stage, at: iq.createdAt, by: iq.createdBy ?? "Ben" }],
    notes: iq.note ?? "",
    priority: iq.priority,
    dueAt: iq.dueAt,
    stageProposal: iq.stageProposal,
    inquiry: undefined,
    /* Preserve line items through the v2→v1 hydration so a later Deal-side
       upsert (DeskStore) round-trips data.items[] instead of dropping it.
       Without this, a repair's kind:"repair" line item — and the board
       count that reads it — gets clobbered the next time the Deal is
       touched while still at intake. Carry the legacy `tickets[]` shape too
       (pre-rename rows store the item there, and the board count matches it)
       so a legacy repair isn't serialized away by a Deal-side write. */
    items: iq.items,
    tickets: (iq as { tickets?: Deal["items"] }).tickets,
  };
}

/** Seed a DiamondInquiry from the legacy ticket's `stone` + `type`.
    Covers the handful of BR demo rows whose titles read like
    "2.51ct Oval D VVS2 — pricing" — we parse the title into structured
    fields. Non-matching tickets get `undefined` and will show the
    variant picker empty state in the Inquiry tab. */
export function seedInquiryFor(t: TicketLite): InquirySpec | undefined {
  if (t.type !== "diamond") return undefined;
  const blob = `${t.title} ${t.stone ?? ""}`.toLowerCase();

  /* Carat: "2.51ct" / "2,51ct" / "47ct" / "3.01ct" / "3.2ct" */
  const caratMatch = blob.match(/([\d,]+[.,]?\d*)\s*ct/);
  const carat = caratMatch
    ? parseFloat(caratMatch[1].replace(",", "."))
    : undefined;

  /* Shape */
  const SHAPE_MAP: Record<string, DiamondShape> = {
    oval: "OV",
    round: "BR",
    pear: "PS",
    emerald: "EM",
    cushion: "CU",
    marquise: "MQ",
    heart: "HS",
    radiant: "RDS",
  };
  const shapeKey = Object.keys(SHAPE_MAP).find((k) => blob.includes(k));
  const shape = shapeKey ? [SHAPE_MAP[shapeKey]] : undefined;

  /* Color / clarity — grep the title for a letter + clarity grade. */
  const colorMatch = blob.match(/\b([defghij])\s/);
  const clarityMatch = blob.match(/\b(fl|if|vvs[12]?|vs[12]?|si[123]?)\b/);

  /* Cert */
  const cert: CertLab[] = blob.includes("gia")
    ? ["GIA"]
    : blob.includes("hrd")
    ? ["HRD"]
    : blob.includes("igi")
    ? ["IGI"]
    : [];

  const isParcel = blob.includes("parcel") || (carat !== undefined && carat > 20);

  return {
    kind: "diamond",
    subKind: isParcel ? "parcel" : "single",
    cert: cert.length > 0 ? cert : undefined,
    shape,
    caratMin: carat ? Math.max(0, carat - 0.1) : undefined,
    caratMax: carat ? carat + 0.1 : undefined,
    colorMin: colorMatch ? (colorMatch[1].toUpperCase() as DiamondColor) : undefined,
    colorMax: colorMatch ? (colorMatch[1].toUpperCase() as DiamondColor) : undefined,
    clarityMin: clarityMatch ? (clarityMatch[1].toUpperCase() as DiamondClarity) : undefined,
    clarityMax: clarityMatch ? (clarityMatch[1].toUpperCase() as DiamondClarity) : undefined,
  };
}

/* Deterministic seed heuristics. Blocked / at-risk tickets are high.
   `new` / `quoted` lean normal with a few highs on big values. */
export function seedPriorityFor(id: string, block: TicketLite["block"], stage: Stage): "low" | "normal" | "high" {
  if (block?.color === "red") return "high";
  if (block?.color === "amber") return "high";
  if (stage === "ship") return "low";
  /* Hash the id to get a stable but varied split. */
  const h = id.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  if (h % 7 === 0) return "high";
  if (h % 5 === 0) return "low";
  return "normal";
}

export function seedDueAtFor(id: string, stage: Stage, block: TicketLite["block"]): string | undefined {
  /* Past stages don't need a due; shipped has no future deadline. */
  if (stage === "ship") return undefined;
  /* Fixed "now" reference so server/client render to identical values.
     2026-04-23 09:00 UTC — matches seedDeals's refMs. */
  const refMs = Date.UTC(2026, 3, 23, 9, 0, 0);
  /* Blocked tickets are overdue by default — shows the red tone. */
  if (block?.color === "red") return new Date(refMs - 2 * 86_400_000).toISOString();
  if (block?.color === "amber") return new Date(refMs + 1 * 86_400_000).toISOString();
  /* Conversational + agreed lean near-term; intake stages vary wider.
     Stage union narrowed to canonical-only in Round 5c; legacy
     equality checks dropped. */
  const h = id.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const isIntake = stage === "intake";
  const isInConvo = stage === "inConvo";
  const spread = isIntake ? 14 : isInConvo ? 7 : 5;
  const daysOut = (h % spread) + 1;
  const d = new Date(refMs);
  d.setHours(23, 59, 59, 999);
  d.setDate(d.getDate() + daysOut);
  return d.toISOString();
}

export function seedDeals(): Deal[] {
  /* Fixed reference "now" so server-render and client-render hydrate to
     identical timestamps. Using Date.now() / Math.random() here caused
     hydration mismatches because server and client executed initState at
     different wall-clock moments. For seed purposes a static 2026-04-23
     reference day is enough; real creation uses the action path below
     which runs client-only. */
  const refMs = Date.UTC(2026, 3, 23, 9, 0, 0); /* 2026-04-23 09:00 UTC */
  const v1Deals: Deal[] = (tickets as TicketLite[]).map((t, idx) => {
    /* Per inquiry-deal-collapse.md §4 (locked 2026-04-26): translate
       legacy v1 stages to the merged union on the way in. `confirmed`
       becomes `agreed`; `quoted` stays first-class (restored 2026-05-14 —
       the §4 collapse was never finished in the type layer); everything
       else stays. Entity normalises gd → gd per Q2 lock. */
    const stage = migrateLegacyStage(t.stage);
    const entityMerged = migrateLegacyEntity(t.ent);
    /* Deal.entity is still typed as v1 `Entity` (br | oj | gd | gd +
       v2 codes) for transition. The actual stored value uses the
       merged entity token from migrateLegacyEntity. */
    const entity = entityMerged as Entity;
    return {
      id: t.id,
      /* legacyDealId — same as id for now since v1 ids ARE the legacy
         Deal ids. Kept forever per Q5 lock. Once Round 5 generates new
         T-YYYYMMDD-XXXX ids, legacyDealId stays pointing at "D-2043"
         so old bookmarks resolve. */
      legacyDealId: t.id,
      title: t.title,
      entity,
      type: (t.type || "general") as DealType,
      stage,
      contactName: t.from,
      contactId: resolveContactIdByName(t.from),
      value: t.value || "",
      currency: (t.ent === "br" ? "USD" : "EUR") as "EUR" | "USD" | "GBP" | "AED",
      margin: t.margin,
      owner: t.owner || "—",
      createdBy: t.owner || "Ben",
      /* Deterministic spread: each deal is idx hours older than the
         reference, cycling through the last 7 days. Index-based so the
         order is stable. */
      createdAt: new Date(refMs - ((idx * 6) % (7 * 24)) * 3_600_000).toISOString(),
      updatedAt: new Date(refMs).toISOString(),
      channel: t.ch || "mail",
      preview: t.preview || "",
      unread: t.unread,
      /* `inboxThreadId` was set when the legacy stage was "new"; the
         post-migration equivalent is `intake`. */
      inboxThreadId: stage === "intake" ? t.id : undefined,
      documentIds: [],
      woId: t.wo ? `WO-${t.id}` : undefined,
      appointmentIds: [],
      opportunityId: undefined,
      stone: t.stone,
      design: t.design,
      dmdx: t.dmdx,
      atelier: t.atelier,
      block: t.block ? { color: t.block.color as "red" | "amber", label: t.block.label } : undefined,
      wo: t.wo,
      stageHistory: [{ stage, at: new Date(refMs).toISOString(), by: t.owner || "Ben" }],
      notes: "",
      /* Seed metadata for phase-2 demo — deterministic per id so the UI
         shows a realistic spread of priorities + due dates without every
         ticket screaming "high priority, due tomorrow". The seed
         helpers still take the legacy v1 stage string because they
         pattern-match on it for category-driven defaults; that's fine
         since `t.stage` carries the legacy value. */
      priority: seedPriorityFor(t.id, t.block, t.stage as Stage),
      dueAt: seedDueAtFor(t.id, t.stage as Stage, t.block),
      /* Seed inquiry for phase-3 demo — the three BR stone tickets that
         already have a `stone` field become structured DiamondInquiry so
         the new form + stock-match are wired out of the box. */
      inquiry: seedInquiryFor(t),
    };
  });

  /* v2 inquiriesSeed bridge — every v2-native record (IQ26-NNNN ids)
     becomes a Deal so the Inquiries kanban + cross-section navigation
     find it. Skip any that collide with v1 tickets above. */
  const v1Ids = new Set(v1Deals.map((d) => d.id));
  const v2Deals = inquiriesSeed
    .filter((iq) => !v1Ids.has(iq.id))
    .map(inquiryToDeal);

  return [...v1Deals, ...v2Deals];
}

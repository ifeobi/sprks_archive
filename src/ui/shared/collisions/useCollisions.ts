"use client";

/* ═══ useCollisions — counterparty collision detector (companyId model) ═══
   "Are other people on our team also live with this COMPANY?"

   Matches on `companyId` (not contactId), so Devanshu @ KGK and Hasmukh
   @ KGK count as the same collision. Tone is driven by entity match —
   same-entity overlap is amber "coordinate" (you can usually merge
   orders or align pricing); cross-entity is grey "FYI" (separate
   commercial logic, just awareness).

   Three sources: Inquiries (DeskStore deals), Leads (leadStore), and
   commercial Movement Documents (documentsData).

   Used by:
   - CollisionBanner (Inbox header + composer ribbon)
   - CollisionChip (Movement doc-frame header)
   - CreateInquiryDialog (intra-dialog banner)
*/

import { useMemo } from "react";
import {
  useDeskStore,
  TERMINAL_TICKET_STAGES,
} from "@/ui/desk/DeskStore";
import { useLeads } from "@/logic/stores/leadStore";
import {
  documentsData,
} from "@/data/documents";
import { teamMembers } from "@/data/team";
import { TEAM_INBOX } from "@/data/leads";
import { contactsSeedFallback as seedContactsData } from "@/lib/supabase/useContacts";

/* Live contacts feed — set at app boot by ContactsBridge (see
   src/ui/chrome/ContactsBridge.tsx). The utility functions below
   (getCompanyIdFor, getCompanyDisplayName, getContactName) prefer the
   live array; they fall back to the static seed during the first
   render (before the hook resolves) or if Supabase is unreachable. */
let _liveContacts: ReadonlyArray<{ id: number; name?: string; companyId?: string; co?: string }> | null = null;
export function setCollisionsContactsSource(rows: ReadonlyArray<{ id: number; name?: string; companyId?: string; co?: string }>): void {
  _liveContacts = rows;
}
function contactsSource(): ReadonlyArray<{ id: number; name?: string; companyId?: string; co?: string }> {
  return _liveContacts ?? (seedContactsData as unknown as ReadonlyArray<{ id: number; name?: string; companyId?: string; co?: string }>);
}

export type CollisionTone = "coordinate" | "fyi";
export type CollisionSource = "deal" | "lead" | "doc";

export type CollisionItem = {
  source: CollisionSource;
  id: string;
  ownerId: string;
  ownerName: string;
  entity: string;
  contactId: number;
  contactName: string;
  stageLabel: string;
  ageMs: number;
  navTarget: string;
  /** True if this item shares the consumer's entity. Set at result time. */
  sameEntity?: boolean;
  /** True if this item shares the consumer's contactId (same human). */
  samePerson?: boolean;
};

export type CollisionsResult = {
  items: CollisionItem[];
  tone: CollisionTone;
  count: number;
  /** Items that share the consumer's entity — the "act on it" subset. */
  sameEntityCount: number;
};

const STAGE_LABEL: Record<string, string> = {
  intake: "intake",
  inConvo: "negotiating",
  agreed: "agreed",
  production: "production",
  ready: "ready",
};

/* Live = anything still creating real-world friction. Excludes paid/
   closed/void/rejected (settled business). "committed" stays in —
   memo out, SI awaiting payment, PI received-but-unsettled all still
   represent active engagement with the counterparty. */
const LIVE_DOC_LIFECYCLES = new Set(["draft", "pending", "committed"]);
const COMMERCIAL_MOVEMENT_SUBTYPES = new Set([
  "PI", "PS", "CI", "SI", "PF", "CO", "CN",   /* SN retired 2026-05-06 — folded into CO */
]);
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

type ContactRow = { id: number; name?: string; companyId?: string; co?: string };

/* contactId → row index, rebuilt only when the contacts source array changes
   (boot / Supabase refresh). Replaces a linear `.find` over ~3,000 contacts
   that ran PER deal/lead/doc on every collision recompute — O(items × 3000)
   turned into O(1) lookups. (2026-07-22 perf: collision scan.) */
let _contactByIdMap: Map<number, ContactRow> | null = null;
let _contactMapSource: ReadonlyArray<ContactRow> | null = null;
function contactByIdMap(): Map<number, ContactRow> {
  const src = contactsSource() as unknown as ReadonlyArray<ContactRow>;
  if (_contactMapSource !== src || _contactByIdMap === null) {
    _contactByIdMap = new Map(src.map((r) => [r.id, r]));
    _contactMapSource = src;
  }
  return _contactByIdMap;
}

/** Resolve contactId → companyId. Returns undefined for contacts without
    a company tag (private clients like Maria K. — they can't have
    company-level collisions). */
export function getCompanyIdFor(contactId: number | undefined): string | undefined {
  if (!contactId) return undefined;
  return contactByIdMap().get(contactId)?.companyId;
}

/** Display name for a company — falls back to `co` (display string) when
    the company tag exists but is just a slug. */
export function getCompanyDisplayName(companyId: string | undefined): string {
  if (!companyId) return "—";
  const c = (contactsSource() as unknown as ContactRow[]).find((r) => r.companyId === companyId);
  return c?.co ?? companyId;
}

function getContactName(contactId: number): string {
  return contactByIdMap().get(contactId)?.name ?? "—";
}

function shortName(id: string): string {
  if (id === TEAM_INBOX) return "Team";
  const m = teamMembers.find((m) => m.id === id);
  if (!m) return id;
  return m.name.split(" ")[0];
}

function ageOf(iso: string | undefined): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 0;
  return Date.now() - t;
}

function annotate(items: CollisionItem[], myEntity?: string, myContactId?: number): {
  items: CollisionItem[];
  tone: CollisionTone;
  sameEntityCount: number;
} {
  const annotated = items.map((it) => ({
    ...it,
    sameEntity: !!myEntity && it.entity === myEntity,
    samePerson: !!myContactId && it.contactId === myContactId,
  }));
  const sameEntityCount = annotated.filter((i) => i.sameEntity).length;
  const tone: CollisionTone = sameEntityCount > 0 ? "coordinate" : "fyi";
  // Same-entity first, then same-person, then by age (newest first)
  annotated.sort((a, b) => {
    const aRank = (a.sameEntity ? 2 : 0) + (a.samePerson ? 1 : 0);
    const bRank = (b.sameEntity ? 2 : 0) + (b.samePerson ? 1 : 0);
    if (aRank !== bRank) return bRank - aRank;
    return a.ageMs - b.ageMs;
  });
  return { items: annotated, tone, sameEntityCount };
}

export type UseCollisionsArgs = {
  /** The company tag to scan for. Returns empty if undefined (private contacts). */
  companyId?: string;
  /** The current entity, so the chip can highlight same-entity overlap as actionable. */
  myEntity?: string;
  /** The current person, so the chip can highlight same-person overlap as strongest. */
  myContactId?: number;
  /** The current item, so it doesn't show itself in its own collisions. */
  excludeKey?: { source: CollisionSource; id: string };
};

export function useCollisions(args: UseCollisionsArgs): CollisionsResult {
  const { companyId, myEntity, myContactId, excludeKey } = args;
  const { deals } = useDeskStore();
  const { leads } = useLeads();

  return useMemo(() => {
    const empty: CollisionsResult = { items: [], tone: "fyi", count: 0, sameEntityCount: 0 };
    if (!companyId) return empty;

    const items: CollisionItem[] = [];

    for (const d of deals) {
      if (!d.contactId) continue;
      if (TERMINAL_TICKET_STAGES.includes(d.stage)) continue;
      if (getCompanyIdFor(d.contactId) !== companyId) continue;
      if (excludeKey?.source === "deal" && excludeKey.id === d.id) continue;
      const ownerId = d.owner;
      items.push({
        source: "deal",
        id: d.id,
        ownerId,
        ownerName: shortName(ownerId),
        entity: d.entity,
        contactId: d.contactId,
        contactName: d.contactName ?? getContactName(d.contactId),
        stageLabel: STAGE_LABEL[d.stage] ?? d.stage,
        ageMs: ageOf(d.updatedAt ?? d.createdAt),
        navTarget: "sf-pipe",
      });
    }

    for (const l of leads) {
      if (!l.counterpartyId) continue;
      if (l.status !== "open") continue;
      if (getCompanyIdFor(l.counterpartyId) !== companyId) continue;
      if (excludeKey?.source === "lead" && excludeKey.id === l.id) continue;
      const ownerId = l.assignedTo;
      items.push({
        source: "lead",
        id: l.id,
        ownerId,
        ownerName: shortName(ownerId),
        entity: l.entity,
        contactId: l.counterpartyId,
        contactName: l.counterpartyName ?? getContactName(l.counterpartyId),
        stageLabel: "intake",
        ageMs: ageOf(l.createdAt),
        navTarget: "sf-orders",
      });
    }

    for (const doc of documentsData) {
      if (!doc.contactId) continue;
      if (!doc.lifecycle || !LIVE_DOC_LIFECYCLES.has(doc.lifecycle)) continue;
      if (!COMMERCIAL_MOVEMENT_SUBTYPES.has(doc.subtype)) continue;
      const docAge = ageOf(doc.date);
      if (docAge > MAX_AGE_MS) continue;
      if (getCompanyIdFor(doc.contactId) !== companyId) continue;
      if (excludeKey?.source === "doc" && excludeKey.id === doc.doc) continue;
      const ownerId = doc.assignedTo ?? TEAM_INBOX;
      items.push({
        source: "doc",
        id: doc.doc,
        ownerId,
        ownerName: shortName(ownerId),
        entity: doc.entity,
        contactId: doc.contactId,
        contactName: doc.contact ?? getContactName(doc.contactId),
        stageLabel: doc.subtype,
        ageMs: docAge,
        navTarget: "sf-orders",
      });
    }

    const { items: annotated, tone, sameEntityCount } = annotate(items, myEntity, myContactId);
    return { items: annotated, tone, count: annotated.length, sameEntityCount };
  }, [companyId, myEntity, myContactId, excludeKey?.source, excludeKey?.id, deals, leads]);
}

/* ─── Bulk variant — used by the Movement board that renders many cards
       in a loop. Builds Map<companyId, CollisionItem[]> once, then each
       card calls buildCollisionResult() to filter itself out and compute
       its tone. ─── */

export function useCollisionsByCompany(): Map<string, CollisionItem[]> {
  const { deals } = useDeskStore();
  const { leads } = useLeads();

  return useMemo(() => {
    const map = new Map<string, CollisionItem[]>();
    function add(companyId: string, item: CollisionItem) {
      const arr = map.get(companyId);
      if (arr) arr.push(item);
      else map.set(companyId, [item]);
    }

    for (const d of deals) {
      if (!d.contactId) continue;
      if (TERMINAL_TICKET_STAGES.includes(d.stage)) continue;
      const cid = getCompanyIdFor(d.contactId);
      if (!cid) continue;
      const ownerId = d.owner;
      add(cid, {
        source: "deal",
        id: d.id,
        ownerId,
        ownerName: shortName(ownerId),
        entity: d.entity,
        contactId: d.contactId,
        contactName: d.contactName ?? getContactName(d.contactId),
        stageLabel: STAGE_LABEL[d.stage] ?? d.stage,
        ageMs: ageOf(d.updatedAt ?? d.createdAt),
        navTarget: "sf-pipe",
      });
    }

    for (const l of leads) {
      if (!l.counterpartyId) continue;
      if (l.status !== "open") continue;
      const cid = getCompanyIdFor(l.counterpartyId);
      if (!cid) continue;
      const ownerId = l.assignedTo;
      add(cid, {
        source: "lead",
        id: l.id,
        ownerId,
        ownerName: shortName(ownerId),
        entity: l.entity,
        contactId: l.counterpartyId,
        contactName: l.counterpartyName ?? getContactName(l.counterpartyId),
        stageLabel: "intake",
        ageMs: ageOf(l.createdAt),
        navTarget: "sf-orders",
      });
    }

    for (const doc of documentsData) {
      if (!doc.contactId) continue;
      if (!doc.lifecycle || !LIVE_DOC_LIFECYCLES.has(doc.lifecycle)) continue;
      if (!COMMERCIAL_MOVEMENT_SUBTYPES.has(doc.subtype)) continue;
      const docAge = ageOf(doc.date);
      if (docAge > MAX_AGE_MS) continue;
      const cid = getCompanyIdFor(doc.contactId);
      if (!cid) continue;
      const ownerId = doc.assignedTo ?? TEAM_INBOX;
      add(cid, {
        source: "doc",
        id: doc.doc,
        ownerId,
        ownerName: shortName(ownerId),
        entity: doc.entity,
        contactId: doc.contactId,
        contactName: doc.contact ?? getContactName(doc.contactId),
        stageLabel: doc.subtype,
        ageMs: docAge,
        navTarget: "sf-orders",
      });
    }

    return map;
  }, [deals, leads]);
}

export function buildCollisionResult(
  allItems: CollisionItem[] | undefined,
  excludeKey: { source: CollisionSource; id: string } | undefined,
  myEntity: string | undefined,
  myContactId: number | undefined,
): CollisionsResult {
  if (!allItems || allItems.length === 0) {
    return { items: [], tone: "fyi", count: 0, sameEntityCount: 0 };
  }
  const filtered = excludeKey
    ? allItems.filter((i) => !(i.source === excludeKey.source && i.id === excludeKey.id))
    : allItems;
  const { items, tone, sameEntityCount } = annotate(filtered, myEntity, myContactId);
  return { items, tone, count: items.length, sameEntityCount };
}

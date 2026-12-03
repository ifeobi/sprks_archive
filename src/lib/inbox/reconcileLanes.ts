/* ═══ reconcileLanes — the reconcile "who is this sender?" brain ═══
   The inbox reconcile panel sorts a queue of unmatched senders into four lanes:
   certain (auto-linkable), likely-same-person, new-people-grouped-by-company,
   and no-match. A wrong lane mints a duplicate contact or files a thread under
   the wrong person — and the whole decision used to live inline in the mounted,
   AuthGate+RPC-gated panel, untestable at the boundary.

   This module owns that decision as pure functions: the identity helpers + one
   total classifier. Pure: no React, no store, no I/O — unit-testable like the
   sibling suggestOwner.ts / noisePatterns.ts.

   Two properties the extraction makes explicit (and the tests enforce):
   • TOTAL + DISJOINT partition: every queue candidate lands in EXACTLY one lane.
     The old four independent filters could silently DROP a fuzzy candidate whose
     reason wasn't recognised (or a domain-only hit with no parseable domain);
     here `noMatch` is the catch-all, so nothing is ever lost.
   • PERSON-SHAPED no-match (Codex review refinement): no-match is grouped by
     entity+handle into the same LanePerson shape as the company lane, so the
     create-path consumes one person with all their conversation ids and can
     never re-mint a duplicate per sibling row. */

import type { ReconcileCandidate } from "@/lib/supabase/reconcileRepo";

/* ─── Identity helpers (client-side, pure) ─────────────────────────────── */

/** Free email providers: a shared one means nothing — never a "company". */
const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.co.uk", "outlook.com",
  "live.com", "msn.com", "yahoo.com", "yahoo.co.uk", "icloud.com", "me.com",
  "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net",
  "web.de", "mail.com", "yandex.com", "zoho.com", "qq.com", "163.com",
]);

/** Two-label public suffixes where the registrable domain is the last THREE labels
 *  (acme.co.uk, not the bare "co.uk"). A small practical set — not the full PSL. */
const TWO_LABEL_TLDS = new Set([
  "co.uk", "org.uk", "me.uk", "ac.uk", "gov.uk", "ltd.uk", "plc.uk",
  "co.jp", "co.nz", "co.za", "co.in", "co.kr", "co.il", "co.th",
  "com.au", "net.au", "org.au", "com.br", "com.cn", "com.hk", "com.sg",
  "com.mx", "com.tr", "com.tw", "com.ua", "com.ar",
]);

/** Registrable domain: strip leading sub-labels (be.ferrarigroup.net → ferrarigroup.net),
 *  honouring two-label public suffixes (redacted@example.invalid → acme.co.uk, never bare "co.uk"). */
export function domainOf(handle: string): string | null {
  const at = handle.indexOf("@");
  if (at < 0) return null;
  const d = handle.slice(at + 1).trim().toLowerCase();
  if (!d) return null;
  const parts = d.split(".");
  if (parts.length <= 2) return d;
  const lastTwo = parts.slice(-2).join(".");
  const take = TWO_LABEL_TLDS.has(lastTwo) ? 3 : 2;
  return parts.slice(-take).join(".");
}

export const isFreemail = (d: string | null) => !!d && FREEMAIL.has(d);

export function titleize(s: string): string {
  return s
    .split(/[._\-+]+/)
    .filter(Boolean)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** A human-ish company label from a domain ("acid-antwerp.com" → "Acid Antwerp"). */
export const companyLabel = (domain: string) => titleize(domain.split(".")[0]) || domain;

/** Derive a display name from an email local-part ("ashley.heylen@…" → "Ashley Heylen"). */
export function deriveName(handle: string): string {
  const local = (handle.split("@")[0] || handle).trim();
  return titleize(local) || handle;
}

export const normHandle = (h: string) => h.trim().toLowerCase();

/** The name we'll show AND save for a sender: the real sender name if present,
 *  else derived from the email — flagged `inferred` so the row can mark it "from
 *  email" and the operator sees exactly what a "Create" will persist. */
export function nameFor(
  senderName: string | null | undefined,
  handle: string,
): { name: string; inferred: boolean } {
  const real = senderName && normHandle(senderName) !== normHandle(handle) ? senderName : null;
  return { name: real ?? deriveName(handle), inferred: !real };
}

/** The matcher scores a pure domain hit at exactly 0.6 (migration 0109). A higher
 *  score on an `email_domain` row means a NAME match also fired (and outscored the
 *  domain) — that's a real person, not domain-only, so it belongs in the person lane
 *  (never the bulk "add as new" company group, which could duplicate them). */
export const DOMAIN_ONLY_MAX = 0.6 + 1e-6;
export const isDomainOnly = (c: ReconcileCandidate) =>
  c.matchReason === "email_domain" && c.confidence <= DOMAIN_ONLY_MAX;

/* ─── Lane shapes ──────────────────────────────────────────────────────── */

/** A unique person in a lane — may own several conversations. The create-path
 *  acts on this (one contact, all their convIds), so identity is never split. */
export interface LanePerson {
  /** Stable per-person key = entity + normalized handle (the same address in two
      entities is two people; a created contact + its links never cross books). */
  key: string;
  handle: string;
  name: string;
  /** true when the name was derived from the email (not a real sender name). */
  inferred: boolean;
  entity: string;
  channel: string | null;
  convIds: string[];
  /** Representative conversation id (for candidate lookups). */
  sampleId: string;
  /** How many contacts own this handle (migration 0170) — >4 = a shared inbox. */
  sharedOwners: number;
}

export interface CompanyGroup {
  domain: string;
  /** Each group is a single entity (book) — so the header + confirm never misstate it. */
  entity: string;
  label: string;
  people: LanePerson[];
}

export interface ReconcileLanes {
  /** Auto-linkable exact matches to an existing contact. */
  certain: ReconcileCandidate[];
  /** Likely-the-same-person fuzzy matches to an existing contact. */
  people: ReconcileCandidate[];
  /** Pure domain-only hits at a real company, grouped by entity+domain. */
  companyGroups: CompanyGroup[];
  /** No reliable match — person-shaped so create can't re-mint a duplicate. */
  noMatch: LanePerson[];
}

/** Null-separated so an entity or handle carrying a stray space can never
 *  collide ("oj" + "a b" must differ from "oj a" + "b"). */
const SEP = String.fromCharCode(0);
const personKey = (entity: string, handle: string) => `${entity}${SEP}${normHandle(handle)}`;

type Lane = "certain" | "people" | "company" | "noMatch";

/**
 * Classify a single candidate into exactly one lane. Total: every candidate
 * returns a lane, so the union of the lanes loses nothing.
 */
function laneOf(c: ReconcileCandidate): Lane {
  if (c.tier === "certain") return "certain";
  if (c.tier === "fuzzy") {
    if (
      c.matchReason === "name_similarity" ||
      c.matchReason === "email_exact" ||
      c.matchReason === "phone_exact"
    ) {
      return "people";
    }
    if (c.matchReason === "email_domain") {
      // A higher-than-domain-only score means a name also matched → a real person.
      if (!isDomainOnly(c)) return "people";
      // Pure domain-only: a real company groups; freemail (or no parseable domain)
      // is not a company match → no-match.
      const d = domainOf(c.senderHandle);
      return d && !isFreemail(d) ? "company" : "noMatch";
    }
    // A fuzzy hit with an unrecognised/absent reason isn't confidently anyone —
    // surface it in no-match rather than dropping it on the floor.
    return "noMatch";
  }
  // tier 'none' (and any future tier) → no-match.
  return "noMatch";
}

/** Build the person record for a candidate (name resolved + inferred flag). */
function toPerson(c: ReconcileCandidate): LanePerson {
  const { name, inferred } = nameFor(c.senderName, c.senderHandle);
  return {
    key: personKey(c.entity, c.senderHandle),
    handle: c.senderHandle,
    name,
    inferred,
    entity: c.entity,
    channel: c.channel,
    convIds: [c.conversationId],
    sampleId: c.conversationId,
    sharedOwners: c.senderSharedOwners,
  };
}

/** Add a candidate's conversation to its person (de-duped by entity+handle). */
function upsertPerson(map: Map<string, LanePerson>, c: ReconcileCandidate): void {
  const pk = personKey(c.entity, c.senderHandle);
  const existing = map.get(pk);
  if (existing) {
    existing.convIds.push(c.conversationId);
    // Upgrade an email-derived name if a LATER thread from the same sender
    // carries a real display name — so "Create & link" saves the best name
    // available, never a worse one (a real name is never overwritten).
    if (existing.inferred) {
      const better = nameFor(c.senderName, c.senderHandle);
      if (!better.inferred) {
        existing.name = better.name;
        existing.inferred = false;
      }
    }
  } else {
    map.set(pk, toPerson(c));
  }
}

/**
 * Derive the four reconcile lanes from a queue of candidates.
 *
 * NOTE: deliberately takes ONLY the queue — never `allowedEntities`. The queue
 * is already entity-scoped at fetch; filtering again here would silently drop
 * rows and make the lane counts lie (hiding, not surfacing, an out-of-scope
 * row). This is a TOTAL classifier over exactly the queue it is given.
 */
export function deriveReconcileLanes(queue: readonly ReconcileCandidate[]): ReconcileLanes {
  const certain: ReconcileCandidate[] = [];
  const people: ReconcileCandidate[] = [];
  // Group by entity+domain so each accordion is a single book; people within a
  // group de-duped by entity+handle.
  const companyByGroup = new Map<string, { domain: string; entity: string; people: Map<string, LanePerson> }>();
  const noMatchByKey = new Map<string, LanePerson>();

  for (const c of queue) {
    switch (laneOf(c)) {
      case "certain":
        certain.push(c);
        break;
      case "people":
        people.push(c);
        break;
      case "company": {
        const d = domainOf(c.senderHandle)!; // the company lane guarantees a domain
        const gk = `${c.entity}${SEP}${d}`;
        let g = companyByGroup.get(gk);
        if (!g) {
          g = { domain: d, entity: c.entity, people: new Map() };
          companyByGroup.set(gk, g);
        }
        upsertPerson(g.people, c);
        break;
      }
      case "noMatch":
        upsertPerson(noMatchByKey, c);
        break;
    }
  }

  const companyGroups: CompanyGroup[] = Array.from(companyByGroup.values())
    .map((g) => ({
      domain: g.domain,
      entity: g.entity,
      label: companyLabel(g.domain),
      people: Array.from(g.people.values()).sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.people.length - a.people.length || a.label.localeCompare(b.label));

  // no-match keeps first-seen order (closest to the original queue order).
  const noMatch = Array.from(noMatchByKey.values());

  return { certain, people, companyGroups, noMatch };
}

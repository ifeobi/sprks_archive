/* ═══ CONTACT CAPABILITIES — multi-tag roles for counterparties ═══

   Replaces the (deleted) External Users tab. Every counterparty already
   lives in src/data/contacts.ts; capabilities augment the existing
   record so a single contact can wear multiple hats — supplier AND
   selling-agent, dealer AND buying-agent, etc.

   See src/docs/briefs/contact-capabilities.md.

   Implementation pattern this pass:
   - Types live here (`ContactCapability`, `AgentDetails`).
   - `getCapabilities(contact)` derives capabilities from the existing
     `role` / `roleDetail` / `buy[]` / `sell[]` strings, with explicit
     overrides for known agent contacts. Keeps the seed file untouched.
   - `getAgentDetails(contactId)` returns details for the small set of
     contacts known to be agents/referrers. Read-only this pass.

   When a real edit UI lands, capabilities and agentDetails should
   become persisted fields on each Contact (additive — no schema break).
*/

export type ContactCapability =
  | "client"
  | "supplier"
  | "buying-agent"
  | "selling-agent"
  | "partner"
  | "lab"
  | "logistics"
  | "referrer"
  | "other";

export type AgentDetails = {
  /** Markets the agent covers, free text. e.g. "India · Mumbai + Surat",
   *  "Israel · Ramat Gan", "USA · NY tri-state". */
  markets: string[];
  /** Default commission percentage. Per-deal overrides on the deal. */
  commissionPct: number;
  /** Currency commission is settled in. */
  commissionCurrency: "USD" | "EUR" | "GBP" | "INR" | "ILS" | "AED";
  /** For buying-agent specifically: which of OUR clients this agent is
   *  authorized to source for. Array of contact IDs. Empty array =
   *  open (any client can use this agent). */
  authorizedClients: number[];
  /** Payment terms with the agent, free text. */
  paymentTerms: string;
  /** Outstanding commission balance the agent is owed. */
  pendingCommission?: string;
  /** Free notes specific to the agent relationship. */
  notes?: string;
};

/* ─── Display labels + colors ─────────────────────────────────────── */

export const CAPABILITY_LABELS: Record<ContactCapability, string> = {
  client: "Client",
  supplier: "Supplier",
  "buying-agent": "Buying agent",
  "selling-agent": "Selling agent",
  partner: "Partner",
  lab: "Lab",
  logistics: "Logistics",
  referrer: "Referrer",
  other: "Other",
};

/** Short codes for table-row mini-chips where space is tight. */
export const CAPABILITY_SHORT: Record<ContactCapability, string> = {
  client: "CL",
  supplier: "SUP",
  "buying-agent": "BA",
  "selling-agent": "SA",
  partner: "PT",
  lab: "LAB",
  logistics: "LOG",
  referrer: "REF",
  other: "OTH",
};

/* ─── Derive capabilities from existing fields ───────────────────── */

type ContactLike = {
  id: number;
  role?: string;
  roleDetail?: string;
  buy?: Array<unknown>;
  sell?: Array<unknown>;
};

/** Manual override for contacts whose capability set isn't faithfully
 *  derivable from the seed `role` string alone. Keeps the seed file
 *  untouched while still demonstrating the capability model.
 *
 *  Add a contact here when:
 *  - they're a referrer / agent (e.g. Alexandra Schmaroek)
 *  - they wear multiple hats not implied by their role string
 *  - the derivation would otherwise miscategorise them */
const CAPABILITY_OVERRIDES: Record<number, ContactCapability[]> = {
  /* Alexandra Schmaroek — commission agent, no goods flow. Pure referrer. */
  12: ["referrer"],
  /* Hartenstein GmbH — 50/50 lab-grown partnership. Partner + supplier. */
  13: ["partner", "supplier"],
  /* Estate Collection BV — consignment supplier with partner aspects. */
  14: ["supplier", "partner"],
};

/** Derive capabilities from a contact's existing role/buy/sell fields.
 *  Used as a fallback when no explicit override exists. */
function deriveFromRole(c: ContactLike): ContactCapability[] {
  const r = (c.role ?? "").toLowerCase();
  const rd = (c.roleDetail ?? "").toLowerCase();
  const both = `${r} ${rd}`;

  /* Specific role-string buckets — checked before generic buy/sell logic. */
  if (both.includes("agent")) {
    /* Without an override, fall back to referrer (safest — no goods flow). */
    return ["referrer"];
  }
  if (both.includes("partner")) {
    return ["partner"];
  }
  if (both.includes("lab") && !both.includes("lab-grown")) {
    /* Distinguish a grading lab ("Lab") from a lab-grown supplier. */
    return ["lab"];
  }
  if (both.includes("logistics") || both.includes("courier")) {
    return ["logistics"];
  }
  if (both.includes("supplier") || both.includes("manufacturer") || both.includes("wholesaler")) {
    return ["supplier"];
  }
  if (both.includes("consumer") || both.includes("private")) {
    return ["client"];
  }
  if (both.includes("jeweler") || both.includes("retail")) {
    return ["client"];
  }
  if (both.includes("dealer")) {
    /* Dealers can buy + sell — derive from arrays. */
    const hasBuy = (c.buy?.length ?? 0) > 0;
    const hasSell = (c.sell?.length ?? 0) > 0;
    if (hasBuy && hasSell) return ["client", "supplier"];
    if (hasSell) return ["supplier"];
    return ["client"];
  }

  /* Final fallback — assume client. */
  return ["client"];
}

/** Public: capabilities for a contact. Reads from override map first,
 *  then derives from role + buy/sell. */
export function getCapabilities(c: ContactLike): ContactCapability[] {
  if (CAPABILITY_OVERRIDES[c.id]) return CAPABILITY_OVERRIDES[c.id];
  return deriveFromRole(c);
}

/* ─── Agent details (per-contact) ─────────────────────────────────── */

const AGENT_DETAILS_BY_CONTACT: Record<number, AgentDetails> = {
  /* Alexandra Schmaroek — 5% commission agent, Israel + Eastern Europe.
   *  Pending balance mirrors her existing `bal: "4 €.2K"` field. */
  12: {
    markets: ["Israel", "Eastern Europe"],
    commissionPct: 5,
    commissionCurrency: "USD",
    authorizedClients: [],
    paymentTerms: "Net 30 on closed deals",
    pendingCommission: "4,2 K €",
    notes:
      "Strong network in Tel Aviv + Moscow. Has referred Tatiana Volkov, Viktor Koval, Lev Aronov. No direct purchases — pure introduction agent.",
  },
};

/** Public: agent details for a contact. Returns undefined if the
 *  contact has no agent-flavoured capability or no details on file. */
export function getAgentDetails(c: ContactLike): AgentDetails | undefined {
  const caps = getCapabilities(c);
  const isAgent =
    caps.includes("buying-agent") ||
    caps.includes("selling-agent") ||
    caps.includes("referrer");
  if (!isAgent) return undefined;
  return AGENT_DETAILS_BY_CONTACT[c.id];
}

/* ─── Filter helpers ─────────────────────────────────────────────── */

export function contactHasCapability(
  c: ContactLike,
  cap: ContactCapability,
): boolean {
  return getCapabilities(c).includes(cap);
}

export function contactHasAnyCapability(
  c: ContactLike,
  caps: ContactCapability[],
): boolean {
  if (caps.length === 0) return true;
  const own = getCapabilities(c);
  return caps.some((c) => own.includes(c));
}

/** All capabilities, ordered for display in filter rows. */
export const CAPABILITY_ORDER: ContactCapability[] = [
  "client",
  "supplier",
  "buying-agent",
  "selling-agent",
  "partner",
  "referrer",
  "lab",
  "logistics",
  "other",
];

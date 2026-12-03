/* Contact-dedup repository — DETECTION half of the duplicate-merge feature.
 *
 * Backend: migration 0161_find_duplicate_contacts.sql
 *   find_duplicate_contacts(p_entities, p_min_name_sim, p_limit) — returns scored
 *     candidate PAIRS (shared exact email/phone, or high name trigram), entity-
 *     aware, RLS-scoped to the caller, excluding archived/merged + dismissed pairs.
 *   dismiss_contact_duplicate(a, b) — sticky "Not a match", access-gated.
 *
 * Suggestions only — this NEVER links or merges anything (no-silent-link, 0062).
 * The RPC returns edges; this module unions them into small clusters (2–4 cards)
 * client-side and pre-picks the most-complete card as the keeper. The operator
 * reviews + confirms every merge explicitly (via ContactMergeDrawer).
 */

"use client";

import { supabase } from "@/lib/supabase/client";

/* ─── Types ──────────────────────────────────────────────────────────── */

/** One side of a candidate pair — enough to render a card without depending on
 *  the contact store being hydrated (detection may surface a card the operator's
 *  filtered list doesn't currently show). */
export type DupCard = {
  uuid: string;
  /** Integer legacy id (the store + history key off this). Null for uuid-only. */
  id: number | null;
  name: string;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  city?: string | null;
  flag?: string | null;
  role?: string | null;
  roleDetail?: string | null;
  ents: string[];
  vip: boolean;
  /** Completeness score (filled identity fields) — drives keeper pre-pick. */
  filled: number;
};

export type DuplicateSignal = "email" | "phone" | "email+phone" | "name";

export type DuplicatePair = {
  a: DupCard;
  b: DupCard;
  sharesEmail: boolean;
  sharesPhone: boolean;
  nameSim: number;
  confidence: number;
  signal: DuplicateSignal;
};

/** A pair an operator marked "Not a match" — the un-dismiss list's unit. Same shape
 *  as a live pair (so the same card render is reused) plus when it was dismissed. */
export type DismissedPair = DuplicatePair & {
  /** ISO timestamp the pair was dismissed (newest first in the list). */
  dismissedAt: string | null;
  /** Auth uid of whoever dismissed it (informational; dismissal is team-global). */
  dismissedBy: string | null;
};

/** A cluster of 2–4 likely-same-person cards, built from the pair edges. */
export type DuplicateGroup = {
  /** Stable id — the sorted member uuids joined. Survives re-fetch so the open
   *  group / dismissals stay aligned. */
  key: string;
  cards: DupCard[];
  edges: DuplicatePair[];
  /** Strongest edge confidence in the group. */
  confidence: number;
  /** Pre-picked keeper (most-complete card) — the operator can change it. */
  keeperUuid: string;
  /** Union of the signals across the group's edges. */
  signals: DuplicateSignal[];
  /** When a connected component exceeded 4 cards it was truncated to the 4 most
   *  complete (a >4 cluster is usually a shared line, not one person — never bulk
   *  it blindly). This is how many cards were dropped, surfaced honestly. */
  truncatedBy: number;
};

/* ─── findDuplicateContacts ──────────────────────────────────────────── */

/** Fetch scored duplicate pairs the caller can see. `entities` scopes the scan to
 *  the panel's active entity filter (null/undefined = every visible contact). */
export async function findDuplicateContacts(
  entities?: string[] | null,
  opts?: { minNameSim?: number; limit?: number },
): Promise<DuplicatePair[]> {
  const { data, error } = await supabase().rpc("find_duplicate_contacts", {
    p_entities: entities && entities.length ? entities : null,
    p_min_name_sim: opts?.minNameSim ?? 0.5,
    p_limit: opts?.limit ?? 200,
  });
  if (error) throw new Error(error.message);
  type Row = {
    a_id: string; a_legacy_id: number | null; a_name: string; a_company: string | null;
    a_email: string | null; a_phone: string | null; a_whatsapp: string | null;
    a_city: string | null; a_flag: string | null; a_role: string | null; a_role_detail: string | null;
    a_ents: string[] | null; a_vip: boolean; a_filled: number;
    b_id: string; b_legacy_id: number | null; b_name: string; b_company: string | null;
    b_email: string | null; b_phone: string | null; b_whatsapp: string | null;
    b_city: string | null; b_flag: string | null; b_role: string | null; b_role_detail: string | null;
    b_ents: string[] | null; b_vip: boolean; b_filled: number;
    shares_email: boolean; shares_phone: boolean; name_sim: number; confidence: number; signal: DuplicateSignal;
  };
  return ((data ?? []) as Row[]).map((r) => ({
    a: card("a", r),
    b: card("b", r),
    sharesEmail: r.shares_email,
    sharesPhone: r.shares_phone,
    nameSim: r.name_sim,
    confidence: r.confidence,
    signal: r.signal,
  }));
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function card(side: "a" | "b", r: any): DupCard {
  const p = (k: string) => r[`${side}_${k}`];
  return {
    uuid: p("id"),
    id: p("legacy_id") ?? null,
    name: p("name") ?? "",
    company: p("company"),
    email: p("email"),
    phone: p("phone"),
    whatsapp: p("whatsapp"),
    city: p("city"),
    flag: p("flag"),
    role: p("role"),
    roleDetail: p("role_detail"),
    ents: (p("ents") as string[] | null) ?? [],
    vip: !!p("vip"),
    filled: p("filled") ?? 0,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* ─── buildDuplicateGroups ───────────────────────────────────────────── */

/** Union the pair edges into clusters (connected components), cap each at 4 cards
 *  (the most-complete win; the rest resurface next scan), and pre-pick the keeper.
 *  Pure — no I/O — so the surface can rebuild groups instantly after a dismiss. */
export function buildDuplicateGroups(pairs: DuplicatePair[]): DuplicateGroup[] {
  if (!pairs.length) return [];

  /* Union-find over uuids. */
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    /* path-compress */
    let c = x;
    while (parent.get(c) !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; }
    return r;
  };
  const add = (x: string) => { if (!parent.has(x)) parent.set(x, x); };
  for (const p of pairs) {
    add(p.a.uuid); add(p.b.uuid);
    parent.set(find(p.a.uuid), find(p.b.uuid));
  }

  /* Collect cards + edges per component root. */
  const cardsByRoot = new Map<string, Map<string, DupCard>>();
  const edgesByRoot = new Map<string, DuplicatePair[]>();
  const note = (root: string) => {
    if (!cardsByRoot.has(root)) { cardsByRoot.set(root, new Map()); edgesByRoot.set(root, []); }
  };
  for (const p of pairs) {
    const root = find(p.a.uuid);
    note(root);
    cardsByRoot.get(root)!.set(p.a.uuid, p.a);
    cardsByRoot.get(root)!.set(p.b.uuid, p.b);
    edgesByRoot.get(root)!.push(p);
  }

  const completeness = (c: DupCard) =>
    c.filled * 100 + (c.id != null ? 10 : 0) + (c.vip ? 1 : 0);

  const groups: DuplicateGroup[] = [];
  for (const [root, cardMap] of cardsByRoot) {
    let cards = Array.from(cardMap.values());
    let edges = edgesByRoot.get(root)!;
    let truncatedBy = 0;

    /* Cap at 4 — keep the most-complete cards; drop the periphery (it resurfaces
       next scan if still duplicated). A >4 cluster is usually a shared line. */
    if (cards.length > 4) {
      const keep = [...cards].sort((x, y) => completeness(y) - completeness(x)).slice(0, 4);
      const keepSet = new Set(keep.map((c) => c.uuid));
      truncatedBy = cards.length - keep.length;
      cards = keep;
      edges = edges.filter((e) => keepSet.has(e.a.uuid) && keepSet.has(e.b.uuid));
    }

    const keeper = [...cards].sort((x, y) => completeness(y) - completeness(x))[0];
    const confidence = edges.reduce((m, e) => Math.max(m, e.confidence), 0);
    const signals = Array.from(new Set(edges.map((e) => e.signal))) as DuplicateSignal[];
    const key = cards.map((c) => c.uuid).sort().join("|");

    groups.push({ key, cards, edges, confidence, keeperUuid: keeper.uuid, signals, truncatedBy });
  }

  /* Highest-confidence groups first. */
  return groups.sort((a, b) => b.confidence - a.confidence);
}

/* ─── dismissDuplicatePair ───────────────────────────────────────────── */

/** Mark a pair "Not a match" — sticky + team-global; the pair stops resurfacing.
 *  Access-gated server-side (the caller must see both contacts). */
export async function dismissDuplicatePair(aUuid: string, bUuid: string): Promise<void> {
  const { error } = await supabase().rpc("dismiss_contact_duplicate", { p_a: aUuid, p_b: bUuid });
  if (error) throw new Error(error.message);
}

/** Dismiss every still-live pair that ties `cardUuid` to the rest of a group — used
 *  when the operator says one card in a cluster is "Not a match", so it doesn't
 *  resurface against any of its current group-mates. */
export async function dismissCardFromGroup(group: DuplicateGroup, cardUuid: string): Promise<void> {
  const partners = group.edges
    .filter((e) => e.a.uuid === cardUuid || e.b.uuid === cardUuid)
    .map((e) => (e.a.uuid === cardUuid ? e.b.uuid : e.a.uuid));
  await Promise.all(Array.from(new Set(partners)).map((p) => dismissDuplicatePair(cardUuid, p)));
}

/* ─── un-dismiss: list + restore ─────────────────────────────────────────
 * A "Not a match" is sticky + team-global; detection then excludes the pair
 * forever. Without a way back, a misclick permanently suppresses a real duplicate
 * for the whole team. These two close that: list the dismissed pairs (the read RPC
 * 0165 — find_duplicate_contacts can't, it filters dismissed pairs out by design),
 * and restore one (the undo write RPC undismiss_contact_duplicate, 0161). */

/** Fetch the pairs the team has marked "Not a match", newest first, joined to both
 *  contacts for display + the recomputed match signal. RLS-scoped + live-only
 *  server-side. `entities` scopes to the panel's active book (null = all visible). */
export async function listDismissedDuplicatePairs(
  entities?: string[] | null,
  opts?: { limit?: number },
): Promise<DismissedPair[]> {
  const { data, error } = await supabase().rpc("list_dismissed_contact_duplicates", {
    p_entities: entities && entities.length ? entities : null,
    p_limit: opts?.limit ?? 200,
  });
  if (error) throw new Error(error.message);
  type Row = {
    a_id: string; a_legacy_id: number | null; a_name: string; a_company: string | null;
    a_email: string | null; a_phone: string | null; a_whatsapp: string | null;
    a_city: string | null; a_flag: string | null; a_role: string | null; a_role_detail: string | null;
    a_ents: string[] | null; a_vip: boolean; a_filled: number;
    b_id: string; b_legacy_id: number | null; b_name: string; b_company: string | null;
    b_email: string | null; b_phone: string | null; b_whatsapp: string | null;
    b_city: string | null; b_flag: string | null; b_role: string | null; b_role_detail: string | null;
    b_ents: string[] | null; b_vip: boolean; b_filled: number;
    shares_email: boolean; shares_phone: boolean; name_sim: number; confidence: number;
    signal: DuplicateSignal; dismissed_at: string | null; dismissed_by: string | null;
  };
  return ((data ?? []) as Row[]).map((r) => ({
    a: card("a", r),
    b: card("b", r),
    sharesEmail: r.shares_email,
    sharesPhone: r.shares_phone,
    nameSim: r.name_sim,
    confidence: r.confidence,
    signal: r.signal,
    dismissedAt: r.dismissed_at,
    dismissedBy: r.dismissed_by,
  }));
}

/** Restore a wrongly-dismissed pair — it becomes eligible to resurface in detection
 *  again. Team-global (mirrors the dismissal) + access-gated server-side. */
export async function undismissDuplicatePair(aUuid: string, bUuid: string): Promise<void> {
  const { error } = await supabase().rpc("undismiss_contact_duplicate", { p_a: aUuid, p_b: bUuid });
  if (error) throw new Error(error.message);
}

/* ─── per-card match signal (mixed-cluster honesty) ──────────────────────── */

/** The strongest edge tying `cardUuid` into its cluster — i.e. WHY this card is
 *  here. A cluster can union a strong identity pair with a weak name-only pair, so
 *  the group's overall band must not speak for a name-only member: each non-keeper
 *  card shows its own match strength. Prefers the edge to the keeper; falls back to
 *  the card's strongest edge to any group-mate. Null for the keeper / unmatched. */
export function cardMatchSignal(
  group: DuplicateGroup,
  cardUuid: string,
): { signal: DuplicateSignal; confidence: number } | null {
  const involving = group.edges.filter((e) => e.a.uuid === cardUuid || e.b.uuid === cardUuid);
  if (!involving.length) return null;
  const toKeeper = involving.filter(
    (e) => e.a.uuid === group.keeperUuid || e.b.uuid === group.keeperUuid,
  );
  const pool = toKeeper.length ? toKeeper : involving;
  const best = pool.reduce((m, e) => (e.confidence > m.confidence ? e : m));
  return { signal: best.signal, confidence: best.confidence };
}

/** Plain-English chip label for a per-card match signal. Identity reads as the
 *  shared field; a name-only match is called out as weaker (with its %). */
export function matchSignalLabel(m: { signal: DuplicateSignal; confidence: number }): string {
  switch (m.signal) {
    case "email+phone": return "shared email + phone";
    case "email": return "shared email";
    case "phone": return "shared phone";
    default: return `name only · ${Math.round(m.confidence * 100)}%`;
  }
}

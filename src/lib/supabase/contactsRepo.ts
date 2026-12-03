/* Contacts repository — Supabase-backed CRUD.
   Mirrors the existing src/data/contacts.ts shape so callers can drop
   in. The `data` jsonb column carries everything we didn't promote to
   real columns, so reads "rehydrate" into the legacy shape used by
   the rest of the app. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

/* The legacy Contact shape is wide + heterogeneous (see
   src/data/contacts.ts). We export it as `any` for now — typing each
   field would mean replicating ~50 fields when most of them are
   optional. When we promote more columns to real schema, we tighten. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyContact = any;

/** Postgres row shape — what Supabase returns. */
type ContactRow = {
  legacy_id: number | null;
  id: string;
  name: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  company_id: string | null;
  city: string | null;
  flag: string | null;
  role: string | null;
  role_detail: string | null;
  ents: string[];
  channel: string | null;
  currency: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  vip: boolean;
  stars: number | null;
  status: string | null;
  kyc: string | null;
  kyc_expiry: string | null;
  risk: string | null;
  trust_tier: string | null;
  acq_stage: string | null;
  alert: string | null;
  prepay: boolean | null;
  /** Weekly Rapaport price-list opt-in (migration 20260626130000). Real
      columns so the server send route can query them and a normal contact
      edit can't clobber them. */
  rapaport_weekly: boolean | null;
  rapaport_channel: string | null;
  /** Per-recipient price-list destination override (migration 20260627100000).
      NULL = use the primary email / whatsapp. Server-owned (same guard). */
  rapaport_email: string | null;
  rapaport_phone: string | null;
  /** Multi-destination explicit selection (migration 20260629120000). NULL =
      legacy/default; [] = explicitly none; [a,b] = exactly those. Server-owned. */
  rapaport_emails: string[] | null;
  rapaport_phones: string[] | null;
  /** RapNet price-list add-on (migration 20260724100000). Send this person the
      separate RapNet list too, alongside the weekly Rapaport list. Server-owned
      (same guard). */
  rapnet_weekly: boolean | null;
  terms: string | null;
  credit_lim: string | null;
  credit_used: string | null;
  consign_lim: string | null;
  consign_used: string | null;
  pay_methods: string[];
  referrer: string | null;
  /** Privacy scope (migration 0122). 'shared' = org-wide (the default +
      every legacy row); 'private' = visible only to owner_user_id + admins.
      Set to 'private' ONLY by the apple-sync accept path on import. */
  visibility: string | null;
  owner_user_id: string | null;
  /** Access-ownership (migration 0124). operator ids of the seller(s) who own
      this CLIENT (co-owners). ORTHOGONAL to owner_user_id (a privacy auth.uid):
      drives the scope/ownership RLS. Server-owned — only the set_contact_owners
      RPC may change it. Empty {} = unowned = falls back to entity scope. */
  owners: string[] | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/** Rehydrate a Postgres row into the legacy Contact shape. The `data`
    blob holds the canonical original record; we just overlay the
    column-promoted fields on top so changes via UI flow back to the
    expected fields. */
function rowToContact(row: ContactRow): LegacyContact {
  /* Strip the worker-owned CardDAV sync payload from the in-memory contact.
     appleSync is the single biggest data-blob key (measured 2026-07-23: ~38% of
     all data bytes on staging) and has ZERO client-side readers — only the
     apple-sync server routes touch it, via their own queries. Dropping it here
     keeps ~0.5MB of dead weight out of the app-wide contacts state. Writes are
     safe: the fetch-merge guard in upsertContactByLegacyId overlays edits over
     the row's STORED data, so a mirror from a stripped in-memory row preserves
     appleSync (and any other absent key) in the DB. */
  const { appleSync: _appleSync, ...base } = (row.data ?? {}) as Record<string, unknown>;
  return {
    ...base,
    /* Promoted columns win over stale data blob, in case they diverge. */
    id: row.legacy_id ?? row.id,
    uuid: row.id,
    name: row.name,
    firstName: row.first_name ?? base.firstName,
    lastName: row.last_name ?? base.lastName,
    co: row.company ?? base.co,
    companyId: row.company_id ?? base.companyId,
    city: row.city ?? base.city,
    flag: row.flag ?? base.flag,
    role: row.role ?? base.role,
    roleDetail: row.role_detail ?? base.roleDetail,
    ents: row.ents,
    channel: row.channel ?? base.channel,
    currency: row.currency ?? base.currency,
    email: row.email ?? base.email,
    phone: row.phone ?? base.phone,
    whatsapp: row.whatsapp ?? base.whatsapp,
    vip: row.vip,
    stars: row.stars ?? base.stars,
    status: row.status ?? base.status,
    kyc: row.kyc ?? base.kyc,
    kycExp: row.kyc_expiry ?? base.kycExp,
    risk: row.risk ?? base.risk,
    trustTier: row.trust_tier ?? base.trustTier,
    acqStage: row.acq_stage ?? base.acqStage,
    alert: row.alert ?? base.alert,
    prepay: row.prepay ?? base.prepay,
    /* Weekly Rapaport price-list opt-in — promoted column wins; defaults to
       off / email so legacy rows read as not-subscribed. */
    rapaportWeekly: row.rapaport_weekly ?? false,
    rapaportChannel: row.rapaport_channel ?? "email",
    /* Destination override — null falls back to primary email/whatsapp at send time. */
    rapaportEmail: row.rapaport_email ?? null,
    rapaportPhone: row.rapaport_phone ?? null,
    /* null preserved (legacy/default) vs [] (explicit none) — the resolver
       depends on that distinction, so don't coalesce null → []. */
    rapaportEmails: row.rapaport_emails ?? null,
    rapaportPhones: row.rapaport_phones ?? null,
    /* RapNet add-on — promoted column wins; defaults to off. */
    rapnetWeekly: row.rapnet_weekly ?? false,
    terms: row.terms ?? base.terms,
    creditLim: row.credit_lim ?? base.creditLim,
    creditUsed: row.credit_used ?? base.creditUsed,
    consignLim: row.consign_lim ?? base.consignLim,
    consignUsed: row.consign_used ?? base.consignUsed,
    payMethods: row.pay_methods,
    referrer: row.referrer ?? base.referrer,
    /* Privacy scope — promoted column wins over any stale data-blob copy.
       Defaults to 'shared' so legacy rows (and the localStorage seed) read
       as org-wide, matching their actual RLS visibility. */
    visibility: row.visibility ?? "shared",
    ownerUserId: row.owner_user_id ?? null,
    /* Access-ownership (operator ids of the owning seller(s)). Promoted column
       wins; defaults to [] so legacy rows read as unowned (entity-scope fallback). */
    owners: row.owners ?? [],
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    archived: row.deleted_at !== null,
  } as LegacyContact;
}

/** Map a (partial) legacy Contact to its PROMOTED-column patch ONLY — never the
    `data` jsonb. Use for a targeted column edit (price-list opt-in, acq-stage
    drag) that must NOT rewrite the rich record. `contactToRowPatch` layers the
    full-record `data` round-trip on top of this. */
function mapContactColumns(c: Partial<LegacyContact>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (c.id !== undefined && typeof c.id === "number") patch.legacy_id = c.id;
  if (c.name !== undefined) patch.name = c.name;
  if (c.firstName !== undefined) patch.first_name = c.firstName;
  if (c.lastName !== undefined) patch.last_name = c.lastName;
  if (c.co !== undefined) patch.company = c.co;
  if (c.companyId !== undefined) patch.company_id = c.companyId;
  if (c.city !== undefined) patch.city = c.city;
  if (c.flag !== undefined) patch.flag = c.flag;
  if (c.role !== undefined) patch.role = c.role;
  if (c.roleDetail !== undefined) patch.role_detail = c.roleDetail;
  if (c.ents !== undefined) patch.ents = c.ents;
  if (c.channel !== undefined) patch.channel = c.channel;
  if (c.currency !== undefined) patch.currency = c.currency;
  if (c.email !== undefined) patch.email = c.email;
  if (c.phone !== undefined) patch.phone = c.phone;
  if (c.whatsapp !== undefined) patch.whatsapp = c.whatsapp;
  if (c.vip !== undefined) patch.vip = Boolean(c.vip);
  if (c.stars !== undefined) patch.stars = c.stars;
  if (c.status !== undefined) patch.status = c.status;
  if (c.kyc !== undefined) patch.kyc = c.kyc;
  if (c.kycExp !== undefined) patch.kyc_expiry = c.kycExp;
  if (c.risk !== undefined) patch.risk = c.risk;
  if (c.trustTier !== undefined) patch.trust_tier = c.trustTier;
  if (c.acqStage !== undefined) patch.acq_stage = c.acqStage;
  if (c.alert !== undefined) patch.alert = c.alert;
  if (c.prepay !== undefined) patch.prepay = c.prepay;
  if (c.rapaportWeekly !== undefined) patch.rapaport_weekly = Boolean(c.rapaportWeekly);
  if (c.rapaportChannel !== undefined) patch.rapaport_channel = c.rapaportChannel;
  if (c.rapaportEmail !== undefined) patch.rapaport_email = c.rapaportEmail || null;
  if (c.rapaportPhone !== undefined) patch.rapaport_phone = c.rapaportPhone || null;
  /* Arrays pass through as-is: null = legacy/default, [] = explicit none, [..] =
     exact. Must NOT collapse [] → null (that would silently re-enable the
     primary — the trap the strict three-state contract forbids). */
  if (c.rapaportEmails !== undefined) patch.rapaport_emails = c.rapaportEmails === null ? null : (c.rapaportEmails as string[]);
  if (c.rapaportPhones !== undefined) patch.rapaport_phones = c.rapaportPhones === null ? null : (c.rapaportPhones as string[]);
  if (c.rapnetWeekly !== undefined) patch.rapnet_weekly = Boolean(c.rapnetWeekly);
  if (c.terms !== undefined) patch.terms = c.terms;
  if (c.creditLim !== undefined) patch.credit_lim = c.creditLim;
  if (c.creditUsed !== undefined) patch.credit_used = c.creditUsed;
  if (c.consignLim !== undefined) patch.consign_lim = c.consignLim;
  if (c.consignUsed !== undefined) patch.consign_used = c.consignUsed;
  if (c.payMethods !== undefined) patch.pay_methods = c.payMethods;
  if (c.referrer !== undefined) patch.referrer = c.referrer;
  return patch;
}

/** Map a (partial) legacy Contact back to a Postgres row patch for a FULL-record
    save. The promoted columns plus the rest of the rich record into `data` jsonb
    to round-trip everything.

    CAUTION: this OVERWRITES the `data` jsonb with whatever non-promoted fields
    are present on `c`. It is correct ONLY when `c` is the full record (the
    DeskStore upsert / createContact). For a SPARSE column edit it would clobber
    additionalEmails / additionalPhones + every other un-promoted field — use
    `updateContactColumns` for those instead. */
function contactToRowPatch(c: Partial<LegacyContact>): Record<string, unknown> {
  const patch = mapContactColumns(c);
  /* Round-trip the whole record into data jsonb. Strip the uuid we
     synthesized in rowToContact so we don't pollute storage. Also strip the
     SERVER-OWNED columns — visibility / ownerUserId (migration 0122) and
     owners (migration 0124): they are NEVER written through a normal patch
     (only the import INSERT + the share RPC touch privacy; only the
     set_contact_owners RPC touches owners), so keep them out of the data blob
     AND out of the column patch entirely. A stray `owners` in the patch would
     just be reverted by the contacts_protect_owner_cols trigger. */
  /* The rapaport price-list DESTINATION fields are SERVER-OWNED — only the narrow
     updateContactColumns writer (the price-list Settings tab) sets them. A FULL-
     record save (Desk drawer edit) must NOT carry the possibly-stale in-memory
     destinations: the BR-operator guard (migration 20260629120000) waves a BR
     operator's write through UNFROZEN, so a Desk edit right after setting price-
     list destinations would clobber the fresh arrays with a stale snapshot. Strip
     ONLY the destination fields (arrays + legacy singulars) from BOTH the data
     blob and the column patch. KEEP rapaportWeekly + rapaportChannel — those are
     the coarse opt-in the Desk drawer itself edits, so stripping them would make
     the drawer's "weekly price list" toggle silently fail to save.
     rapnetWeekly (the RapNet add-on) is edited ONLY by the price-list Participants
     tab's narrow writer, NOT the Desk drawer — so it's stripped here too, for the
     same reason as the destinations: a Desk full-record save right after toggling it
     would carry a stale snapshot and (as a BR operator waves through the guard)
     clobber the fresh value. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const {
    uuid: _uuid, updatedAt: _u, visibility: _vis, ownerUserId: _own, owners: _owners,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    rapaportEmail: _re, rapaportPhone: _rp, rapaportEmails: _res, rapaportPhones: _rps, rapnetWeekly: _rnw,
    ...rest
  } = c;
  patch.data = rest;
  delete patch.rapaport_email;
  delete patch.rapaport_phone;
  delete patch.rapaport_emails;
  delete patch.rapaport_phones;
  delete patch.rapnet_weekly;
  return patch;
}

/** List contacts. By default excludes archived rows (deleted_at IS NOT NULL).
    Pass `{ includeArchived: true }` to load everything — used by the
    "Show archived" toggle in the Contacts list header. The returned
    rows still carry their `deletedAt` field so the UI can mark
    archived rows with the small "(archived)" hint. */
export async function fetchContacts(
  options: { includeArchived?: boolean } = {},
): Promise<LegacyContact[]> {
  /* Page through ALL rows. PostgREST caps a single response at 1000 rows
     (the self-hosted default max-rows), so a bare `.select()` silently returns
     only the FIRST 1000 of N contacts. With 3000+ contacts that truncated the
     Contacts list AND made the weekly price-list Participants tab show 8 of 27
     recipients — the un-shown opted-in rows just fell past row 1000, while the
     server-side send (which filters by rapaport_weekly) saw all 27. Loop fixed
     1000-row windows until a short page comes back. Order by (legacy_id, id):
     `id` is the unique non-null PK, so the sort is a TOTAL order and successive
     windows can never overlap or gap — even across rows with a null/duplicate
     legacy_id. Same paging shape as the inbox bucket loader. */
  const PAGE = 1000;
  const rows: ContactRow[] = [];
  for (let from = 0; ; from += PAGE) {
    /* FE-mapped columns + `data` — NOT select("*"). The table carries columns
       rowToContact never maps (payment_* aggregates, interest_settings,
       phones_norm / emails_norm matching keys …): those are server/RPC-side
       inputs with their own queries (useContactIntel, contactInterestRepo,
       inboxRepo search, buildSendPlan), so with "*" they were fetched app-wide
       and immediately discarded by the mapper. Enumerating the mapped set cuts
       that dead weight with zero behavior change — a future column is invisible
       to the FE either way until it's added to ContactRow + rowToContact (+
       this list). Measured 2026-07-23 (staging, same 1000 rows, verified
       identical ids): select("*") 1.53MB → this 1.34MB (-14.2%); dropped
       columns confirmed = created_by, payment_score, payment_avg_days_to_pay,
       payment_sample_size, payment_last_computed_at, company_uuid,
       interest_settings, phones_norm, emails_norm — all server/RPC-side. */
    let q = supabase().from("contacts").select(CONTACT_MAPPED_COLS);
    if (!options.includeArchived) q = q.is("deleted_at", null);
    const { data, error } = await q
      .order("legacy_id", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as ContactRow[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows.map((r) => rowToContact(r));
}

/* Slim column set — every promoted column EXCEPT the fat `data` jsonb (which
   duplicates the full ~50-field original record and is the bulk of the ~1.65MB
   app-wide contacts boot). The list + all LOOKUPS (sender resolution, collision,
   pickers) only need the promoted fields (name/company/companyId/email/phone/
   whatsapp/ents/credit…); a DETAIL view on a slim boot would fetch the full row
   on demand. Ife 2026-07-22: don't hold the whole fat table in memory. */
const CONTACT_SLIM_COLS =
  "legacy_id, id, name, first_name, last_name, company, company_id, city, flag, " +
  "role, role_detail, ents, channel, currency, email, phone, whatsapp, vip, stars, " +
  "status, kyc, kyc_expiry, risk, trust_tier, acq_stage, alert, prepay, " +
  "rapaport_weekly, rapaport_channel, rapaport_email, rapaport_phone, " +
  "rapaport_emails, rapaport_phones, rapnet_weekly, terms, credit_lim, credit_used, consign_lim, " +
  "consign_used, pay_methods, referrer, visibility, owner_user_id, owners, " +
  "created_at, updated_at, deleted_at";

/* The mapped set + `data` — everything rowToContact actually reads, nothing it
   doesn't. This is the app-wide boot's select: keeping `data` means NO display
   or matching field can regress (muted / blocked / noisePatterns / additional
   emails+phones / synced arrays all ride along); the cut is purely the columns
   the mapper discards. The truly-slim CONTACT_SLIM_COLS (no data) stays for a
   future index read — its FORB-5 write hazard is already neutralized by the
   fetch-merge guard in upsertContactByLegacyId. The slim READERS that once sat
   here (fetchContactsIndex / fetchContactById) are gone — they shipped with no
   call site anywhere (parked for a future index read, see
   briefs/desk-lazy-boot-plan.md); rebuild them from this column list when that
   work actually lands rather than shipping dead repository code. */
const CONTACT_MAPPED_COLS = CONTACT_SLIM_COLS + ", data";

/* ── Boot-time shared read (de-duplication) ───────────────────────────────────
   At sign-in the Desk store AND every mounted useContacts() consumer each fired
   their OWN fetchContacts(): the full contacts table (~1.65 MB) was pulled ~5×
   in parallel, saturating a slow link for ~20 s and starving the code-split
   section chunks (they queued behind it → blank white panes). This collapses
   those concurrent boot reads to ONE network round-trip:
     • in-flight coalescing — concurrent callers share the same Promise;
     • a short TTL — a caller arriving within ~15 s of the last load reuses the
       rows instead of refetching (covers the staggered boot: the store fetches
       at t≈0, useContacts at t≈1.5 s).
   It is NOT a long-lived cache: realtime change handlers call
   invalidateContactsCache() and then refetch fresh, so a live contact edit is
   never masked. Deliberate one-off reads (price-list participants, auction
   settlement) keep calling fetchContacts() directly for guaranteed-fresh data —
   only the boot paths route through here. */
/* 5 min (was 15s): freshness is guaranteed by realtime invalidation (every
   contacts event calls invalidateContactsCache), the auth-change clear, and
   the reconnect catch-up — the TTL is only the no-signal fallback. At 15s,
   every picker/drawer mounting >15s after boot re-pulled the full ~3k-row
   table (~25 consumers app-wide — 2026-07-07 perf audit). */
const CONTACTS_SHARED_TTL_MS = 300_000;
type ContactsCacheEntry = { at: number; rows: LegacyContact[] };
const contactsCache = new Map<string, ContactsCacheEntry>();
const contactsInflight = new Map<string, Promise<LegacyContact[]>>();
/* Bumped on every invalidation. A fetch captures the generation when it STARTS
   and only writes its result to the cache if the generation still matches at
   resolve time — so a read that was already in flight when an invalidation
   fired (realtime edit / sign-out / manual refresh) can NEVER repopulate the
   cache with now-stale rows. */
let contactsCacheGen = 0;

function contactsCacheKey(options: { includeArchived?: boolean }): string {
  return options.includeArchived ? "all" : "active";
}

/* Clear the shared cache whenever the authenticated USER changes. The
   module-level cache outlives a same-browser account switch, and contacts are
   RLS- + privacy-scoped PER operator — without this, operator B arriving within
   the 15 s TTL could be served operator A's cached rows with no DB round trip
   (no RLS re-check). Keying on the user id (not the event name) covers every
   switch style — sign-out→sign-in AND a direct setSession swap — while the
   initial-session replay and same-user token refreshes leave the cache warm, so
   the boot dedup is preserved. Bound once, lazily, on first shared read. */
let contactsAuthWatchBound = false;
let lastContactsUserId: string | null | undefined = undefined;
function bindContactsAuthInvalidation(): void {
  if (contactsAuthWatchBound) return;
  contactsAuthWatchBound = true;
  try {
    supabase().auth.onAuthStateChange(
      (_event: string, session: { user?: { id?: string } } | null) => {
        const uid = session?.user?.id ?? null;
        /* Skip the FIRST callback (initial session replay): just record who we
           are. Clear only on a genuine change to a different identity. */
        if (lastContactsUserId !== undefined && uid !== lastContactsUserId) {
          invalidateContactsCache();
        }
        lastContactsUserId = uid;
      },
    );
  } catch {
    /* No browser client (SSR / tests) — the cache is inert there anyway. */
  }
}

/** Deduplicated contacts read for the BOOT paths (Desk store + useContacts).
    Coalesces concurrent callers and reuses a <15 s-old result so the full table
    is fetched ONCE at sign-in instead of once per mounted consumer. Realtime
    updates + auth changes flow through invalidateContactsCache() + a fresh fetch. */
export async function fetchContactsShared(
  options: { includeArchived?: boolean } = {},
): Promise<LegacyContact[]> {
  bindContactsAuthInvalidation();
  const key = contactsCacheKey(options);
  /* Every return path hands out a FRESH array of shallow-cloned rows: the cache
     keeps the one canonical copy, and no two consumers (the Desk store + each
     useContacts()) ever share an array/object identity — so an in-place sort or
     a stray field mutation in one surface can never corrupt the cache or another
     surface. The clone is ~3k shallow spreads, negligible vs. the network read
     it replaces. */
  const cached = contactsCache.get(key);
  if (cached && Date.now() - cached.at < CONTACTS_SHARED_TTL_MS) {
    return cached.rows.map((c) => ({ ...c }));
  }
  const pending = contactsInflight.get(key);
  if (pending) return pending.then((rows) => rows.map((c) => ({ ...c })));
  const gen = contactsCacheGen;
  /* NOTE: boot stays on the FULL fetchContacts for now. A slim boot
     (CONTACT_SLIM_COLS, no `data`) would cut ~half the ~1.65MB, BUT the write path
     is unsafe with partial in-memory rows: store.updateContact → mirrorContact →
     upsertContactToSupabase writes the WHOLE merged contact's `data` blob, so a
     slim in-memory row + a one-field edit (VIP/star/name) silently WIPES every
     un-promoted field (FORB-5, contactsRepo.ts:496). Slimming the boot REQUIRES
     first reworking the write path to never full-`data`-write from an in-memory
     snapshot (fetch-full-then-merge, or column-only writes). See ledger. */
  const p = fetchContacts(options)
    .then((rows) => {
      /* Only cache if no invalidation happened while this read was in flight —
         otherwise a read that began before an edit would rewrite stale rows. */
      if (gen === contactsCacheGen) contactsCache.set(key, { at: Date.now(), rows });
      return rows;
    })
    .finally(() => {
      /* Only clear OUR own in-flight entry — a post-invalidation refetch may
         already have registered a newer promise under this key. */
      if (contactsInflight.get(key) === p) contactsInflight.delete(key);
    });
  contactsInflight.set(key, p);
  return p.then((rows) => rows.map((c) => ({ ...c })));
}

/** Drop the shared-read cache (rows AND in-flight reads) so the next
    fetchContactsShared() hits the DB fresh. Called by the realtime change
    handlers, the manual refresh, and on auth changes, so a live edit — or
    another operator's session — is never served stale from the boot cache. */
export function invalidateContactsCache(): void {
  contactsCache.clear();
  contactsInflight.clear();
  contactsCacheGen++;
}

/** Get one contact by legacy numeric id (the id field used everywhere
    in src/data/contacts.ts). */
export async function fetchContactByLegacyId(legacyId: number): Promise<LegacyContact | null> {
  const { data, error } = await supabase()
    .from("contacts")
    .select("*")
    .eq("legacy_id", legacyId)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToContact(data as unknown as ContactRow) : null;
}

/** Insert a new contact. Returns the rehydrated record (with assigned
    uuid + legacy_id). */
export async function createContact(c: Partial<LegacyContact>): Promise<LegacyContact> {
  const patch = contactToRowPatch(c);
  const { data, error } = await supabase()
    .from("contacts")
    .insert(patch)
    .select("*")
    .single();
  if (error) throw error;
  return rowToContact(data as unknown as ContactRow);
}

/** Update an existing contact by legacy id — FULL-record save (rewrites the
    `data` jsonb). Pass the whole record; for a targeted column edit use
    `updateContactColumns` so the rich record isn't clobbered. */
export async function updateContactByLegacyId(legacyId: number, patch: Partial<LegacyContact>): Promise<LegacyContact> {
  const rowPatch = contactToRowPatch(patch);
  const { data, error } = await supabase()
    .from("contacts")
    .update(rowPatch)
    .eq("legacy_id", legacyId)
    .select("*")
    .single();
  if (error) throw error;
  return rowToContact(data as unknown as ContactRow);
}

/** Targeted update of ONLY the given promoted columns — never touches the `data`
    jsonb. Use for a sparse edit (price-list opt-in/destinations, acq-stage drag):
    a sparse patch through `updateContactByLegacyId` would set `data` to just the
    handful of fields passed, wiping additionalEmails / additionalPhones and every
    other un-promoted field on the contact. */
export async function updateContactColumns(legacyId: number, columns: Partial<LegacyContact>): Promise<void> {
  const rowPatch = mapContactColumns(columns);
  if (Object.keys(rowPatch).length === 0) return;
  /* `.select()` so a write that matched NO row (stale/deleted legacy_id, or an
     RLS-filtered one) surfaces as an error instead of a silent success — callers
     toast "saved", so a no-op write must never look like it persisted. (A trigger
     that REVERTS the values still updates the row, so the caller's reload is what
     catches that case; this only guards the genuinely-zero-row write.) */
  const { data, error } = await supabase()
    .from("contacts")
    .update(rowPatch)
    .eq("legacy_id", legacyId)
    .select("legacy_id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`Couldn't update contact ${legacyId} — no matching row (deleted or not permitted).`);
  }
}

/** Add or rename ONE manually-typed extra (additionalEmails / additionalPhones)
    on a contact — for the price-list Participants tab's inline "+ add" / pencil.

    A TARGETED, non-clobbering `data` merge (NOT the full-record round-trip that
    `contactToRowPatch`/`upsertContactByLegacyId` does): it reads the contact's
    CURRENT `data` fresh, mutates only the one extras array, and writes `data` back
    with everything else preserved. This is the "non-full data write" the contract
    (FORB-5) permits — it can't wipe other un-promoted fields the way a stale
    in-memory snapshot would. Synced (Apple/CardDAV) extras (emails[]/phones[])
    are NOT touched here — those are edited at their source (the contact drawer)
    because a sync would resurrect an in-place edit. */
export async function updateContactExtra(
  legacyId: number,
  kind: "email" | "whatsapp",
  op: { add?: string; rename?: { from: string; to: string } },
): Promise<void> {
  const listKey = kind === "email" ? "additionalEmails" : "additionalPhones";
  const valKey = kind === "email" ? "address" : "number";
  const norm = (v: string) => (kind === "email" ? v.trim().toLowerCase() : v.replace(/\s+/g, ""));

  const { data: row, error: readErr } = await supabase()
    .from("contacts")
    .select("data")
    .eq("legacy_id", legacyId)
    .maybeSingle();
  if (readErr) throw readErr;
  const data = (row?.data ?? {}) as Record<string, unknown>;
  const list = Array.isArray(data[listKey])
    ? (data[listKey] as Array<Record<string, unknown>>).map((e) => ({ ...e }))
    : [];

  if (op.add) {
    const v = op.add.trim();
    if (v && !list.some((e) => norm(String(e[valKey] ?? "")) === norm(v))) list.push({ [valKey]: v });
  } else if (op.rename) {
    const from = norm(op.rename.from);
    const to = op.rename.to.trim();
    for (const e of list) if (norm(String(e[valKey] ?? "")) === from) e[valKey] = to;
  }

  const { data: upd, error } = await supabase()
    .from("contacts")
    .update({ data: { ...data, [listKey]: list } })
    .eq("legacy_id", legacyId)
    .select("legacy_id");
  if (error) throw error;
  if (!upd || upd.length === 0) {
    throw new Error(`Couldn't update contact ${legacyId} — no matching row (deleted or not permitted).`);
  }
}

/** uuid-keyed twin of `updateContactColumns`, for contacts that have NO
    legacy_id (native rows created in-app, ~13% of the book). `id` (the row's
    primary uuid) is present on EVERY contact, so the price-list Participants tab
    keys its writes on it — otherwise a `.eq("legacy_id", …)` write silently
    matches no row and those contacts can never join the weekly list. Same
    zero-row guard as the legacy twin so a no-op write never looks saved. */
export async function updateContactColumnsByUuid(uuid: string, columns: Partial<LegacyContact>): Promise<void> {
  const rowPatch = mapContactColumns(columns);
  if (Object.keys(rowPatch).length === 0) return;
  const { data, error } = await supabase()
    .from("contacts")
    .update(rowPatch)
    .eq("id", uuid)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`Couldn't update contact ${uuid} — no matching row (deleted or not permitted).`);
  }
}

/** uuid-keyed twin of `updateContactExtra` — same targeted, non-clobbering
    `data` merge (add / rename one manual extra), matched on the row uuid instead
    of legacy_id so native (no-legacy) contacts can gain a price-list destination. */
export async function updateContactExtraByUuid(
  uuid: string,
  kind: "email" | "whatsapp",
  op: { add?: string; rename?: { from: string; to: string } },
): Promise<void> {
  const listKey = kind === "email" ? "additionalEmails" : "additionalPhones";
  const valKey = kind === "email" ? "address" : "number";
  const norm = (v: string) => (kind === "email" ? v.trim().toLowerCase() : v.replace(/\s+/g, ""));

  const { data: row, error: readErr } = await supabase()
    .from("contacts")
    .select("data")
    .eq("id", uuid)
    .maybeSingle();
  if (readErr) throw readErr;
  const data = (row?.data ?? {}) as Record<string, unknown>;
  const list = Array.isArray(data[listKey])
    ? (data[listKey] as Array<Record<string, unknown>>).map((e) => ({ ...e }))
    : [];

  if (op.add) {
    const v = op.add.trim();
    if (v && !list.some((e) => norm(String(e[valKey] ?? "")) === norm(v))) list.push({ [valKey]: v });
  } else if (op.rename) {
    const from = norm(op.rename.from);
    const to = op.rename.to.trim();
    for (const e of list) if (norm(String(e[valKey] ?? "")) === from) e[valKey] = to;
  }

  const { data: upd, error } = await supabase()
    .from("contacts")
    .update({ data: { ...data, [listKey]: list } })
    .eq("id", uuid)
    .select("id");
  if (error) throw error;
  if (!upd || upd.length === 0) {
    throw new Error(`Couldn't update contact ${uuid} — no matching row (deleted or not permitted).`);
  }
}

/** Upsert a contact by legacy_id. Used by the DeskStore diff-effect
    so any in-place edit on `state.contacts` (KYC verify, financial
    event append, section profile patch, family link add, etc.) lands
    in Supabase without the caller knowing whether the row already
    exists. */
export async function upsertContactByLegacyId(c: LegacyContact): Promise<void> {
  if (typeof c?.id !== "number") return;
  const rowPatch = contactToRowPatch(c);
  /* FORB-5 guard (fetch-merge). The app-wide boot loads SLIM rows (no `data`
     jsonb), so the in-memory contact carries only promoted fields. Left alone,
     `contactToRowPatch` would write a near-empty `data` blob and WIPE every
     un-promoted field (additionalEmails / kycDocs / buy·sell / family links /
     section profiles …). Guard: overlay the incoming data OVER the row's CURRENT
     stored `data` so fields the in-memory row never held survive the write.
     - Existing row  → merge (un-mentioned keys preserved; promoted columns still
       change; a genuine in-memory data edit still wins as it's in the overlay).
     - New row (no match) → nothing to merge; the full create stub writes as-is.
     Contact writes are rare user actions, so the extra SELECT is negligible. */
  if (rowPatch.data && typeof rowPatch.data === "object") {
    const { data: existing, error: readErr } = await supabase()
      .from("contacts")
      .select("data")
      .eq("legacy_id", c.id)
      .maybeSingle();
    /* A FAILED read is NOT "no existing row" — and swallowing it turned the
       guard into the very bug it prevents: `existing` came back null, no merge
       happened, and the upsert below then wrote the STRIPPED in-memory blob,
       wiping appleSync (rowToContact strips it from EVERY in-memory contact, so
       the blob can never carry it) plus additionalEmails / kycDocs / buy·sell /
       family links / section profiles. Abort the write instead: a failed save
       the operator can retry is recoverable, a silent field-wipe is not.
       `maybeSingle()` reports a genuinely absent row as (null, null) — no
       error — so the new-contact "nothing to merge" path is untouched. */
    if (readErr) throw readErr;
    const existingData = (existing?.data ?? null) as Record<string, unknown> | null;
    if (existingData) {
      rowPatch.data = { ...existingData, ...(rowPatch.data as Record<string, unknown>) };
    }
  }
  /* Ensure required NOT NULL columns are present on first INSERT. */
  if (rowPatch.name === undefined) rowPatch.name = c.name ?? `Contact ${c.id}`;
  rowPatch.legacy_id = c.id;
  const { error } = await supabase()
    .from("contacts")
    .upsert(rowPatch, { onConflict: "legacy_id" });
  if (error) throw error;
}

/** Soft-delete a contact (archive). Sets `deleted_at = now()` so the
    row stays for referential integrity but drops out of the default
    `fetchContacts()` listing. Companion to `unarchiveContactByLegacyId`
    which clears the timestamp. Locked-pattern: caller decides
    delete-vs-archive based on the contact's reference count; this is
    the archive path. See briefs/delete-archive-pattern.md. */
export async function softDeleteContactByLegacyId(legacyId: number): Promise<void> {
  /* `.select()` so an UPDATE that matched NO row (stale/deleted legacy_id, or a
     row a restricted operator can't touch under the access-scope RLS) surfaces
     as a thrown error instead of a silent success — the store toasts "archived",
     so a no-op write must never look like it persisted. Same guard as
     updateContactColumns above. */
  const { data, error } = await supabase()
    .from("contacts")
    .update({ deleted_at: new Date().toISOString() })
    .eq("legacy_id", legacyId)
    .select("legacy_id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`Couldn't archive contact ${legacyId} — no matching row (deleted or not permitted).`);
  }
}

/** Restore an archived contact. Clears `deleted_at`. */
export async function unarchiveContactByLegacyId(legacyId: number): Promise<void> {
  const { data, error } = await supabase()
    .from("contacts")
    .update({ deleted_at: null })
    .eq("legacy_id", legacyId)
    .select("legacy_id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`Couldn't restore contact ${legacyId} — no matching row (deleted or not permitted).`);
  }
}

/** Delete a contact (admin-only per RLS: contacts_delete_admin). */
export async function deleteContactByLegacyId(legacyId: number): Promise<void> {
  /* `.select()` so an RLS-filtered delete (a non-admin: the delete policy needs
     profiles.role='admin') comes back as 0 rows and we THROW, instead of the
     silent 204/0-row "success" that let the UI flash a false "deleted" toast and
     drop the row optimistically — only for it to reappear on reload. Mirrors the
     updateContactColumns guard above. */
  const { data, error } = await supabase()
    .from("contacts")
    .delete()
    .eq("legacy_id", legacyId)
    .select("legacy_id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`Couldn't delete contact ${legacyId} — no matching row (already gone or not permitted).`);
  }
}

/** Share a PRIVATE contact with the whole team. Flips visibility back to
    'shared' and clears the owner. Goes through the server-side
    `share_contact_with_team` RPC (migration 0122) — the ONLY blessed path
    that may change the privacy columns; the guard trigger reverts any other
    write to them. The RPC enforces owner-or-admin server-side, so the
    button can show on any private contact the viewer can see (only the
    owner + admins can see a private contact in the first place).
    Returns the number of rows shared (1 on success, 0 if not owner/admin). */
export async function shareContactWithTeam(contactUuid: string): Promise<number> {
  const { data, error } = await supabase().rpc("share_contact_with_team", {
    p_contact_id: contactUuid,
  });
  if (error) throw error;
  return typeof data === "number" ? data : 0;
}

/** (Re)assign the access-owners of a contact — the operator ids of the
    seller(s) who own this client (co-owners). Goes through the server-side
    `set_contact_owners` RPC (migration 0124), the ONLY blessed path that may
    change the `owners` column; the guard trigger reverts any other write.
    FOUNDATION authority is ADMIN-ONLY (the RPC returns 0 rows for a non-admin
    caller), so the UI shows honest success vs "only an admin can change owners"
    — never a placebo. Manager-delegation widening is a later slice.
    Returns rows affected (1 on success, 0 if not admin / id unknown). */
export async function setContactOwners(
  contactUuid: string,
  owners: string[],
): Promise<number> {
  const { data, error } = await supabase().rpc("set_contact_owners", {
    p_contact_id: contactUuid,
    p_owners: owners,
  });
  if (error) throw error;
  return typeof data === "number" ? data : 0;
}

/** Subscribe to real-time changes on the contacts table. Caller gets a
    callback fired per INSERT/UPDATE/DELETE — usually they re-fetch + update
    local state. Returns an unsubscribe function.

    Routed through the shared subscribeTable wrapper (same machinery the inbox
    uses). A bare `.channel().subscribe()` dies silently on the self-hosted
    Realtime drops that are routine on Coolify (container restarts, idle
    disconnects, laptop sleep/wake), so a contact created in another session —
    or straight in the DB by a server-side import script — never refreshes into
    the list until a full page reload. The wrapper reconnects on drop AND
    re-runs each caller's re-fetch when the tab/network wakes, and every
    subscriber (useContacts mounts + DeskStore + auction screens) shares ONE
    underlying channel. */
export function subscribeToContacts(onChange: () => void): () => void {
  /* Shared-channel path (2026-07-02): this used to open its OWN channel per
     caller — and it's called from a HOOK (useContacts) mounted by many
     components at once, so contacts alone held several duplicate channels
     and re-joined 222× in one flapping session. subscribeTable multiplexes
     every caller onto ONE contacts channel with identical reconnect/wake
     catch-up semantics. */
  return subscribeTable("contacts", onChange);
}

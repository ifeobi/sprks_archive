/* Integrations — catalog + per-entity / global connection state.
 *
 * Two layers:
 *
 *   1. INTEGRATION_CATALOG — static list of every integration SPRKS
 *      knows about. Hardcoded metadata (name, description, scope,
 *      category, waiting-on). Doesn't change at runtime.
 *
 *   2. IntegrationConnection store — runtime CRUD over per-entity
 *      and global connection records. Multiple connections per
 *      catalog entry are allowed (a single entity can have multiple
 *      banks; AI providers can have separate keys for prod vs dev).
 *      Persists to localStorage with the same override pattern as
 *      users / personas / stations / roles / entities.
 *
 * Per the section build standard (.claude/SECTION-BUILD-STANDARD.md)
 * + the integrations brief (src/docs/briefs/integrations.md §4).
 */

import { useEffect, useState } from "react";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";
import { deleteRow, subscribeToTable, fetchAll } from "@/lib/supabase/operationsRepo";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import type { ChannelPurpose } from "@/data/channel-purposes";
import { BRAND_PROFILES, type BrandProfile } from "@/data/entity-profiles";
import { resolveLineBrand } from "@/lib/inbox/brandKey";

export type IntegrationScope = "per-entity" | "global";

export type IntegrationCategory =
  | "messaging"
  | "logistics"
  | "marketplace"
  | "intelligence"
  | "money"
  | "internal-tools"
  | "ai-provider"
  | "storage";

export type IntegrationCatalogEntry = {
  /** Stable id used to link connections back to catalog. */
  id: string;
  name: string;
  description: string;
  scope: IntegrationScope;
  category: IntegrationCategory;
  /** What's blocking actual API plumbing today (one-line reason).
   *  Omit once the integration is fully wired. */
  waitingOn?: string;
  /** Optional sub-bullets — e.g. for DMDX which absorbs many features. */
  capabilities?: string[];
};

/* ─── The catalog ─── */

export const INTEGRATION_CATALOG: IntegrationCatalogEntry[] = [
  /* ── Per-entity ── */
  {
    id: "email",
    name: "Email (IMAP/SMTP)",
    description:
      "Connect each entity's shared inbox (redacted@example.invalid, redacted@example.invalid etc) for Inbox + DraftCard.",
    scope: "per-entity",
    category: "messaging",
    waitingOn: "Channel adapter contract (Ife)",
  },
  {
    id: "whatsapp",
    name: "WhatsApp Business",
    description:
      "Per-entity business number, QR-paired to the linked phone — Inbox threads in + out, live.",
    scope: "per-entity",
    category: "messaging",
    /* Wired end-to-end 2026-05-17 — QR pairing + inbound + outbound all
       run through the live worker (worker.sprks.net). waitingOn cleared
       (mirrors the rapnet entry); it was stale and made Settings claim
       the channel wasn't ready when it is. */
  },
  {
    id: "diamond-office",
    name: "Diamond Office portal",
    description:
      "Antwerp customs clearing — shipment tracking + origin docs. BR primary; OJ when added.",
    scope: "per-entity",
    category: "logistics",
    waitingOn: "Portal scrape / partner API",
  },
  {
    /* Atelier file source. Connect a Google Drive folder so its 3D files,
       renders + CAD can be browsed + picked inside Production and the
       Catalog. The atelier shares the folder with the SPRKS robot
       (service account) — no sign-in, like sharing with a teammate. The
       browser never calls Google: files are indexed (table drive_files) and
       read from SPRKS. Connections are entity-tagged (atelier = SampleJewelryCo). */
    id: "google-drive",
    name: "Google Drive",
    description:
      "Connect a Google Drive folder as an atelier file source — browse + pick its 3D files, renders and CAD inside Production and the Catalog. Share the folder with the SPRKS robot address; no sign-in needed.",
    scope: "global",
    category: "storage",
    capabilities: [
      "Antwerp Ateliers · 3D-files folder, shared with the SPRKS robot",
      "Files indexed for browse + pick — the browser never calls Google directly",
    ],
  },
  {
    id: "banking",
    name: "Banking",
    description:
      "Per-bank, per-entity. Three modes: API (ING / PSD2), CSV import (SBI fallback), email-parse (best-effort for flaky bank emails). Multiple banks per entity supported.",
    scope: "per-entity",
    category: "money",
    waitingOn: "Per-bank adapter + CSV parser + email-parse Routine",
  },
  {
    id: "accounting-popel",
    name: "Accounting (Popel)",
    description:
      "Push handoff to your bookkeeper. Per-entity (each entity has its own Popel instance). PUSH only.",
    scope: "per-entity",
    category: "money",
    waitingOn: "Popel API / export shape research",
  },
  {
    id: "payment-terminal",
    name: "Payment terminal (Worldline)",
    description:
      "Capture each card transaction as a payment event in SPRKS. Per-entity merchant account. Multiple terminals per entity supported.",
    scope: "per-entity",
    category: "money",
    waitingOn: "Worldline merchant API",
  },

  /* ── Global ── */
  {
    id: "slack",
    name: "Slack",
    description: "Internal team comms — channel notifications + Routine pings.",
    scope: "global",
    category: "internal-tools",
    waitingOn: "Slack OAuth flow on Ife's roadmap",
  },
  {
    id: "ag-board",
    name: "AG Board",
    description:
      "Auerbach Group's builder cockpit — owns the Hubstaff connection, the per-project burn, and the cross-project member roster. SPRKS reads freelancer hours from here when paying invoices; it does NOT call Hubstaff directly. One global connection, not per-entity.",
    scope: "global",
    category: "internal-tools",
    waitingOn:
      "AG Board API endpoint not yet live — until it ships, every hours/activity field in SPRKS plainly shows 'AG Board not connected' (no fabricated numbers).",
    capabilities: [
      "GET /members/:id/hours?from=&to= → Payroll cross-check (freelance)",
      "POST /members/lookup → person id ↔ AG Board member id mapping",
      "Service-token auth (one token, server-side)",
    ],
  },
  {
    id: "rapnet",
    name: "Rapnet",
    description:
      "Upload our stones to the Rapnet marketplace. PUSH only — no reads, no searches (those go via DMDX).",
    scope: "global",
    category: "marketplace",
    /* Wired end-to-end 2026-05-17 — see src/ui/operations/integrations/RapnetCard.tsx
       + src/lib/rapnet/. waitingOn intentionally cleared. */
  },
  {
    id: "dmdx",
    name: "DMDX",
    description:
      "The intelligence + verification + logistics aggregator. One vendor, many pipelines.",
    capabilities: [
      "Rapaport price list (daily reference)",
      "Rapnet inventory search (matching)",
      "Precious metals prices (gold/silver/platinum spot)",
      "Exchange rates (USD/EUR/GBP etc)",
      "Diamond price comparisons",
      "Cert verification (PDF/photo → HRD + IGI APIs; GIA via Rapnet relay if licence permits, else direct at $0.10/req)",
      "Shipping carriers (DHL/FedEx/UPS/Brink's/Malca-Amit/Ferrari Group where API exists)",
    ],
    scope: "global",
    category: "intelligence",
    waitingOn: "DMDX API key + adapter + cert-extraction service launch",
  },
  {
    id: "ai-anthropic",
    name: "Anthropic (Claude API)",
    description:
      "Token-based access to Claude models for chat / drafts / Routines. Separate keys per environment (Prod / Dev) — wires into the AI Budget tab for spend metering.",
    scope: "global",
    category: "ai-provider",
    waitingOn: "API key issuance + provisioning UI",
  },
  {
    id: "ai-openai",
    name: "OpenAI",
    description:
      "Backup / alternate AI provider. Same per-environment key pattern.",
    scope: "global",
    category: "ai-provider",
    waitingOn: "API key issuance + provisioning UI",
  },
  {
    id: "apple-calendar",
    name: "Apple Calendar",
    description:
      "Two-way sync for Appointments. Your confirmed SPRKS appointments push OUT to your Apple Calendar; your personal events come IN as read-only ghost blocks on the week grid (never editable from SPRKS). One connection per operator via an iCloud app-specific password (Apple offers no third-party OAuth for calendars).",
    scope: "global",
    category: "internal-tools",
    /* Connect wizard shipped 2026-05-22 — operator pastes an Apple ID +
       app-specific password and clicks Test connection (real CalDAV
       principal discovery against caldav.icloud.com). Push OUT + Pull IN
       round-trip wiring lands as a follow-up once a real connection
       succeeds (the calendar picker is live). */
    waitingOn: undefined,
  },
];

export function getCatalogEntry(id: string): IntegrationCatalogEntry | undefined {
  return INTEGRATION_CATALOG.find((c) => c.id === id);
}

/* ─── Connection records (runtime CRUD) ─── */

export type ConnectionStatus =
  | "connected"
  | "disconnected"
  | "error"
  | "needs_repair"
  /** Worker off-switch: manager.ts skips 'disabled' rows so no Baileys
   *  socket is opened for them (see migration 0063). Also the resting
   *  state for an OFFICIAL WhatsApp number that's been saved but whose
   *  Cloud-API transport isn't connected yet — it must NOT run on
   *  Baileys, and it must NOT read as "Connecting…". */
  | "disabled";

/** Who owns this channel — shared by the entity team, or personal to one user.
 *  Locked in channels-users-messaging brief (Apr 20, decision #2). Surfaced
 *  on the pair-WhatsApp + add-email modals 2026-05-17. */
export type ChannelOwnership =
  | { kind: "shared" }
  | { kind: "personal"; userId: string };

export type IntegrationConnection = {
  /** Unique id of this connection record. */
  id: string;
  /** Which catalog entry this connection backs. */
  catalogId: string;
  /** null for global connections; entity id for per-entity. */
  entityId: string | null;
  /** Free-text label — e.g. "ING main account", "Anthropic Prod key". */
  label: string;
  status: ConnectionStatus;
  /** ISO. Set when status was last verified. */
  lastTestedAt?: string;
  /** Free-form credential blob — varies per integration type. Currently
   *  unused (real credential UI is wave 2); kept on the type so the
   *  store shape doesn't have to change later. */
  credentials?: Record<string, unknown>;
  /** Banking only: which mode is this connection using. Null for
   *  non-banking types. */
  mode?: "api" | "csv" | "email";
  /** Optional notes the admin wrote on this connection. */
  notes?: string;
  /** Shared (entity-wide) or Personal (one teammate). Messaging channels
   *  only — banking / AI providers etc. always resolve as shared. */
  ownership: ChannelOwnership;
  /** What this channel is for — admin / sales / shipping / customer
   *  service / atelier / other. Multi-select since one inbox commonly
   *  serves multiple purposes (info@ runs admin + shipping + customer
   *  service). Drives routing rules + AI tone downstream. Always
   *  contains at least one element; defaults to ['other'] when the
   *  operator hasn't picked. */
  purposes: ChannelPurpose[];
  /** WhatsApp connections only: how the number is connected.
   *  'linked_phone' = QR-paired device (free, no Meta 24h template
   *  rule — the 24h window is advisory). 'official' = registered on
   *  the WhatsApp Business Platform (Meta-enforced 24h window → hard
   *  block + templates outside it; per-conversation billed). The
   *  official transport itself is a later paid integration; this field
   *  + the behaviour engine ship now so the per-number choice is real.
   *  Stored inside `credentials.waMode` (no migration). Absent ⇒
   *  treated as 'linked_phone'. */
  waTransport?: "linked_phone" | "official";
  /** OJ-brand override for the line's OUTWARD identity (Antwerp Ateliers /
   *  Ajediam / Hartenstein). The legal entity stays OJ — books, VAT, bank all
   *  roll to SampleJewelryCo — only the name / colour / letterhead shift to the
   *  brand. Stored inside `credentials.brand` (no migration, mirrors waMode).
   *  ONLY valid on a WhatsApp line whose entity is OJ; `effectiveBrand()`
   *  enforces that at every read / write / resolve so a stray brand on a BR/GD
   *  or non-WhatsApp row can never render the wrong identity. */
  brand?: "AA" | "AJ" | "HD";
  /** Google Drive only — how many files the service-role indexer last mirrored
   *  into drive_files for this folder. Read from the non-secret `data` mirror
   *  (the indexer writes it there); the browser can't read `credentials` after
   *  0156, so this is the source for the card's "N files indexed". */
  fileCount?: number;
  /** Google Drive only — ISO time of the last successful (or partial) index
   *  pass. Read from the `data` mirror alongside fileCount. */
  lastIndexedAt?: string;
  /** WhatsApp only — ISO time the pairing reset (/api/wa/repair) parked this
   *  line. Present only WHILE a reset is mid-flight; the route clears it on
   *  every exit path. A stamp older than the stale window means the reset was
   *  killed part-way and the line is stranded at 'disabled' (the worker skips
   *  disabled rows), which every status surface must show honestly instead of
   *  a silent "Off". */
  repairStartedAt?: string;
  createdAt: string;
};

/** How long a pairing-reset stamp counts as "still running" — must match
 *  REPAIR_STALE_MS in the repair route. */
const REPAIR_STALE_MS = 90_000;

/** Pairing-reset state of a WhatsApp line, read from the repair stamp:
 *   'running'  — a reset is in flight right now (show progress, block a second)
 *   'stranded' — a reset died mid-way; the line is parked off and needs a retry
 *   'none'     — no reset outstanding */
export function waRepairState(
  c: Pick<IntegrationConnection, "catalogId" | "status" | "repairStartedAt">,
): "running" | "stranded" | "none" {
  if (c.catalogId !== "whatsapp" || !c.repairStartedAt) return "none";
  const t = Date.parse(c.repairStartedAt);
  if (!Number.isFinite(t)) return "none";
  if (Date.now() - t < REPAIR_STALE_MS) return "running";
  return c.status === "disabled" ? "stranded" : "none";
}

/* ─── Brand identity on a line (Antwerp Ateliers / Ajediam / Hartenstein) ─── */

/** The OJ brands a line may carry. AA/AJ/HD are TAGS under OJ (locked: never
 *  legal entities — Entity stays br|oj|gd). */
const OJ_BRANDS = ["AA", "AJ", "HD"] as const;
export type OjBrand = (typeof OJ_BRANDS)[number];

export function isOjBrand(v: unknown): v is OjBrand {
  return typeof v === "string" && (OJ_BRANDS as readonly string[]).includes(v);
}

/** The brand that LEGITIMATELY applies to a connection. A brand only ever
 *  applies to a WhatsApp line whose entity is OJ — this guards against a stray
 *  `credentials.brand` on a BR/GD or non-WhatsApp row (hand-edited, API-written,
 *  or left behind after an entity switch) rendering with the wrong identity.
 *  Every read / write / resolve goes through here, so the invariant holds at
 *  the data layer, not just in the pairing UI. */
export function effectiveBrand(
  c: Pick<IntegrationConnection, "catalogId" | "entityId" | "brand">,
): OjBrand | undefined {
  if (c.catalogId !== "whatsapp" || c.entityId !== "oj") return undefined;
  return isOjBrand(c.brand) ? c.brand : undefined;
}

/** The brand a connection KEYS its conversations under — worker parity
 *  (resolveOwnerEntity, per-brand keying fdb2483): the line's home entity with
 *  the OJ storefront override. Distinct from effectiveBrand above, which is a
 *  WhatsApp-only DISPLAY rule: the storefront brand applies to EMAIL lines too
 *  for identity/keying, so this reads the raw non-secret `credentials.brand`
 *  mirror (populated for every channel) with the display field as fallback,
 *  then folds through resolveLineBrand. This is the SINGLE definition every
 *  conversation writer (walk-in, forward, agent) must use to decide a new
 *  thread's brand — hand-rolling `credentials.brand ?? brand` at a call site is
 *  how an email line silently keys as bare "oj" and forks the customer's reply. */
export function connectionKeyBrand(
  c: Pick<IntegrationConnection, "entityId" | "brand" | "credentials">,
): string {
  const credBrand =
    c.credentials && typeof c.credentials.brand === "string" ? c.credentials.brand : undefined;
  return resolveLineBrand(c.entityId, credBrand ?? c.brand ?? null);
}

/** The outward identity (name / colour / letterhead profile) a connection
 *  presents: its OJ brand when validly set, otherwise its legal entity's own
 *  profile. SINGLE source of truth — every label / list / chip / send-context
 *  must resolve identity through this, so a branded line is never shown (or
 *  later signed) as bare "OJ". */
export function getConnectionIdentity(
  c: Pick<IntegrationConnection, "catalogId" | "entityId" | "brand">,
): BrandProfile {
  const brand = effectiveBrand(c);
  if (brand) return BRAND_PROFILES[brand];
  const ent = (c.entityId ?? "").toUpperCase();
  if (ent === "OJ" || ent === "BR" || ent === "GD") {
    return BRAND_PROFILES[ent as "OJ" | "BR" | "GD"];
  }
  return BRAND_PROFILES.OJ; // defensive — WhatsApp lines always carry an entity
}

const STORE_KEY = "sprks-integration-connections";
const EVENT = "sprks-integrations-changed";

/* ─── Live Supabase cache (mirrors the personas.ts pattern) ────────
   When useOperations hydrates, `liveIntegrationCache` becomes a Map
   keyed by id. Reads + writes route through Supabase from that point
   on; localStorage stays untouched as a sign-out fallback. */
let liveIntegrationCache: Map<string, IntegrationConnection> | null = null;

/* Prevents parallel on-demand fetches when multiple useAllConnections()
   callers mount at the same time and all find the cache null. */
let hydrateInFlight = false;

/* Flips to true the first time hydration RESOLVES (success or failure).
   Consumers read this via useConnectionsHydrated() so an empty-state
   surface can tell "still loading from the DB" apart from "no channels
   are connected". Without it, the inbox empty-state component flashes
   the onboarding "Connect a channel" copy during the brief window
   before the first integration_connections fetch resolves, which on a
   loaded DB is visibly wrong — there IS a channel, the UI just hasn't
   heard back yet. */
let hydrationResolved = false;

/** If the cache isn't populated yet (useOperations fetch still in flight
 *  or failed), fetch integration_connections directly and hydrate.
 *  Deduplicated — only one in-flight fetch at a time. */
function ensureHydrated(): void {
  if (liveIntegrationCache !== null) {
    hydrationResolved = true;
    return;
  }
  if (hydrateInFlight) return;
  hydrateInFlight = true;
  void fetchAll("integration_connections")
    .then((rows) => hydrateIntegrations(rows))
    .catch(() => { /* degrade silently to localStorage */ })
    .finally(() => {
      hydrateInFlight = false;
      /* Mark resolved on BOTH success and failure — a failed fetch
         shouldn't keep the UI showing "loading" forever; it should
         show its no-channels state so the operator can act. */
      hydrationResolved = true;
      dispatchIntegrationsChange();
    });
}

function dispatchIntegrationsChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

/* Non-secret config keys the browser reads off the `data` mirror (migration
   0156). The secret `credentials` column is no longer selected by the browser;
   identity/config lives in `data`. We expose this non-secret subset back on the
   connection's `credentials` field so drawers that prefill host/port/user/
   clientId keep working unchanged — it NEVER contains a secret (no password,
   app_password, Baileys session, service token, client_secret). */
const NON_SECRET_CONFIG_KEYS = [
  "imapHost",
  "imapPort",
  "smtpHost",
  "smtpPort",
  "user",
  "providerId",
  "apple_id",
  "baseUrl",
  "client_id",
  "brand",
  "waMode",
  /* The paired WhatsApp number in e164, stamped by the worker on 'connection:
     open' (listener.ts). Non-secret display identity — surfaces in the Inbox
     channel filter so an operator can tell one WhatsApp line from another. */
  "waNumber",
] as const;

/** Convert a Supabase row to the legacy LegacyConnection shape. Reads
 *  identity/config from the browser-readable `data` mirror — the `credentials`
 *  column (secrets) is not selected for the browser (migration 0156). */
function rowToConnection(row: Record<string, unknown>): IntegrationConnection {
  const ownershipKind = (row.ownership_kind as string) ?? "shared";
  const ownershipUserId = row.ownership_user_id as string | null | undefined;
  const ownership: ChannelOwnership =
    ownershipKind === "personal" && ownershipUserId
      ? { kind: "personal", userId: ownershipUserId }
      : { kind: "shared" };
  const catalogId = String(row.catalog_id ?? "");
  const entityId = row.entity_id === null ? null : (row.entity_id as string);
  const data = (row.data as Record<string, unknown> | null) ?? {};
  /* Non-secret config view, sourced from `data` (never the secret column). */
  const creds: Record<string, unknown> = {};
  for (const k of NON_SECRET_CONFIG_KEYS) {
    if (data[k] !== undefined && data[k] !== null) creds[k] = data[k];
  }
  return {
    id: String(row.id),
    catalogId,
    entityId,
    label: String(row.label ?? ""),
    status: (row.status as ConnectionStatus) ?? "disconnected",
    mode: (row.mode as IntegrationConnection["mode"]) ?? undefined,
    notes: (row.notes as string | undefined) ?? undefined,
    credentials: creds,
    waTransport:
      (data.waMode as "linked_phone" | "official" | undefined) ?? undefined,
    /* Hydrate the brand ONLY when it legitimately applies (OJ WhatsApp line) —
       a stray brand on any other row is ignored, never rendered. */
    brand: effectiveBrand({
      catalogId,
      entityId,
      brand: isOjBrand(data.brand) ? data.brand : undefined,
    }),
    lastTestedAt: (row.last_tested_at as string | undefined) ?? undefined,
    ownership,
    purposes: readPurposesFromRow(row),
    /* Google Drive index status — non-secret display info the indexer stamps on
       the `data` mirror. Absent on every other connection type. Not part of the
       credentials projection (it's plain display data, not config), and not a
       server MIRROR_KEYS key, so it survives a browser relabel untouched. */
    fileCount: typeof data.fileCount === "number" ? data.fileCount : undefined,
    lastIndexedAt:
      typeof data.lastIndexedAt === "string" ? data.lastIndexedAt : undefined,
    repairStartedAt:
      typeof data.repairStartedAt === "string" ? data.repairStartedAt : undefined,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

/** Read which Google Drive folders are currently being scanned — the connection
 *  ids that hold a FRESH lock in the server-only `drive_index_locks` table (the
 *  card shows "Scanning…" for these). The lock can't be written by the browser,
 *  only read, so this state is authoritative, not forgeable. A heartbeat older
 *  than the stale window (a crashed scan) is excluded server-side. Empty on any
 *  error / offline. */
const DRIVE_SCAN_STALE_MS = 5 * 60 * 1000;
export async function fetchDriveScanning(): Promise<Set<string>> {
  const set = new Set<string>();
  try {
    const cutoff = new Date(Date.now() - DRIVE_SCAN_STALE_MS).toISOString();
    const { data } = await supabase()
      .from("drive_index_locks")
      .select("connection_id, heartbeat_at")
      .gte("heartbeat_at", cutoff);
    for (const r of (data ?? []) as Array<{ connection_id?: string }>) {
      if (typeof r.connection_id === "string") set.add(r.connection_id);
    }
  } catch {
    /* offline / not-configured — show nothing scanning */
  }
  return set;
}

/** Read the purposes array off a Supabase row, falling back to the
 *  legacy single `purpose` column for pre-0043 rows the realtime sub
 *  may have surfaced before the migration finished. Always returns a
 *  non-empty array. */
function readPurposesFromRow(row: Record<string, unknown>): ChannelPurpose[] {
  const arr = row.purposes;
  if (Array.isArray(arr) && arr.length > 0) {
    return arr.map((v) => v as ChannelPurpose);
  }
  const single = row.purpose as ChannelPurpose | undefined;
  return [single ?? "other"];
}

/** Convert a connection to the Supabase row shape (snake_case). Writes
 *  both `purposes` (array — new canonical column) and `purpose` (single
 *  — first array element, kept during the 0043 expand-contract so any
 *  reader that hasn't been updated yet still gets a sensible value). */
function connectionToRow(c: IntegrationConnection): Record<string, unknown> {
  const purposes = c.purposes && c.purposes.length > 0 ? c.purposes : ["other"];
  /* Send brand + waMode EXPLICITLY (null when cleared), not omit-when-absent —
     the server merges credentials field-by-field, so an omitted key is "keep
     stored" while an explicit null is "clear it". Omitting would make
     un-branding a line impossible (the stored brand would survive the merge).
     credsRest carries the other non-secret config (host/port/user) read back
     from the `data` mirror; the server merge preserves stored secrets it
     doesn't resend. */
  const { brand: _staleBrand, waMode: _staleWa, ...credsRest } =
    (c.credentials ?? {}) as Record<string, unknown>;
  const brand = effectiveBrand(c);
  return {
    id: c.id,
    catalog_id: c.catalogId,
    entity_id: c.entityId,
    label: c.label,
    status: c.status,
    mode: c.mode ?? null,
    notes: c.notes ?? null,
    credentials: {
      ...credsRest,
      waMode: c.waTransport ?? null,
      brand: brand ?? null,
    },
    last_tested_at: c.lastTestedAt ?? null,
    ownership_kind: c.ownership.kind,
    ownership_user_id:
      c.ownership.kind === "personal" ? c.ownership.userId : null,
    purposes,
    purpose: purposes[0],
  };
}

/** WhatsApp transport with the safe default. Absent ⇒ linked phone
 *  (QR-paired) — the only transport actually wired today. */
export function getWaTransport(
  c: Pick<IntegrationConnection, "waTransport">,
): "linked_phone" | "official" {
  return c.waTransport === "official" ? "official" : "linked_phone";
}

/** The worker-facing status a WhatsApp row should hold for a transport,
 *  given its CURRENT status. Centralised so create + both edit surfaces
 *  stay in lock-step (a transport change that doesn't move the status is
 *  the bug class this prevents):
 *   - official → always 'disabled' so the worker never opens a Baileys
 *     socket for it (its Cloud-API transport is a separate step).
 *   - linked_phone → if the row was parked at 'disabled' (e.g. switching
 *     back from official), release it to 'disconnected' so the worker
 *     re-pairs; otherwise keep the worker-managed status so a live
 *     'connected' pairing is never clobbered. */
export function reconcileWaStatus(
  transport: "linked_phone" | "official",
  currentStatus: ConnectionStatus,
): ConnectionStatus {
  if (transport === "official") return "disabled";
  return currentStatus === "disabled" ? "disconnected" : currentStatus;
}

/** Resolve the WhatsApp transport governing an entity's inbox. The
 *  per-number choice is the model, but a conversation doesn't yet
 *  carry which number it used — so we only return 'official' when
 *  EVERY WhatsApp connection for the entity is official, ensuring a
 *  real linked-phone number is never wrongly hard-blocked. No
 *  WhatsApp connection ⇒ 'linked_phone' (advisory). */
export function whatsappTransportForEntity(
  entityId: string | null,
  conns: IntegrationConnection[],
): "linked_phone" | "official" {
  const wa = conns.filter(
    (c) => c.catalogId === "whatsapp" && c.entityId === entityId,
  );
  if (wa.length === 0) return "linked_phone";
  return wa.every((c) => getWaTransport(c) === "official")
    ? "official"
    : "linked_phone";
}

/** True when this is an OFFICIAL WhatsApp number that has been saved but
 *  whose Cloud-API transport isn't connected yet. Such a row rests at
 *  status='disabled' (so the worker never opens a Baileys socket for it),
 *  but it must be presented honestly as "saved, not connected yet" —
 *  NEVER as the amber "Connecting…" that a normal disconnected row shows,
 *  because nothing is connecting: the official integration is a separate
 *  step (Meta business verification + number registration) that hasn't
 *  happened. Centralised so every status surface renders it the same. */
export function isOfficialWhatsAppSetup(
  c: Pick<IntegrationConnection, "catalogId" | "waTransport" | "status">,
): boolean {
  return (
    c.catalogId === "whatsapp" &&
    getWaTransport(c) === "official" &&
    c.status !== "connected"
  );
}

export type ConnectionStatusTone = "ok" | "warn" | "problem" | "idle";

/** Single source of truth for how a connection's status reads in the UI.
 *  Every channel list / card / drawer should call this instead of
 *  re-deriving a label + dot colour, so a new state (like the official
 *  WhatsApp setup row, or a 'disabled' channel) can never leak through as
 *  a misleading "Connecting…". Tone maps to the caller's own colours
 *  (ok→emerald, warn→amber, problem→red, idle→gray). */
export function connectionStatusPresentation(
  c: Pick<
    IntegrationConnection,
    "catalogId" | "waTransport" | "status" | "repairStartedAt"
  >,
): { tone: ConnectionStatusTone; label: string } {
  /* A pairing reset parks the line at 'disabled' for ~half a minute. Reading
     that as a plain "Off" would be wrong twice over: wrong while the reset is
     working, and dangerously wrong when the reset died — a stranded line is
     silently not receiving anything, so it has to read as a problem. */
  const repair = waRepairState(c);
  if (repair === "running") {
    return { tone: "warn", label: "Re-pairing — clearing the old session…" };
  }
  if (repair === "stranded") {
    return { tone: "problem", label: "Paused — the reset didn't finish" };
  }
  if (isOfficialWhatsAppSetup(c)) {
    return { tone: "idle", label: "Saved · not connected yet" };
  }
  switch (c.status) {
    case "connected":
      return { tone: "ok", label: "Connected" };
    case "needs_repair":
      return {
        tone: "problem",
        label:
          c.catalogId === "whatsapp"
            ? "Re-pair needed — scan a fresh QR"
            : "Re-pair needed",
      };
    case "error":
      return { tone: "problem", label: "Error — check credentials" };
    case "disabled":
      return { tone: "idle", label: "Off" };
    default:
      return { tone: "warn", label: "Connecting…" };
  }
}

export function hydrateIntegrations(
  rows: Array<Record<string, unknown>>,
): void {
  const map = new Map<string, IntegrationConnection>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string") continue;
    map.set(row.id, rowToConnection(row));
  }
  liveIntegrationCache = map;
  dispatchIntegrationsChange();
}

export function resetIntegrationsCache(): void {
  liveIntegrationCache = null;
  dispatchIntegrationsChange();
}

/** Force a re-fetch of integration_connections from Supabase and re-hydrate the
 *  cache, so the UI reflects a server-side mutation immediately. Used after the
 *  Google Drive indexer writes a connection's status/count: the realtime sub
 *  normally delivers it, but the self-hosted realtime socket can drop, so this
 *  guarantees the card updates without waiting on it. No-op (silently) offline
 *  or when not yet hydrated from the DB. */
export async function refreshIntegrations(): Promise<void> {
  if (liveIntegrationCache === null) return;
  try {
    const rows = await fetchAll("integration_connections");
    hydrateIntegrations(rows);
  } catch {
    /* transient — the realtime sub or next mount reconciles */
  }
}

function readStore(): IntegrationConnection[] {
  if (liveIntegrationCache) {
    return Array.from(liveIntegrationCache.values());
  }
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStore(list: IntegrationConnection[]) {
  if (liveIntegrationCache) {
    /* No-op when live — individual mutations route through Supabase
       directly. writeStore is only used by the legacy localStorage
       path (sign-out fallback). */
    return;
  }
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* swallow quota / private mode failures */
  }
}

function genId(): string {
  return `conn-${Math.random().toString(36).slice(2, 10)}`;
}

function targetLabel(c: IntegrationConnection): string {
  const cat = getCatalogEntry(c.catalogId);
  return `${cat?.name ?? c.catalogId} · ${c.label} (${c.id})`;
}

export function getAllConnections(): IntegrationConnection[] {
  return readStore();
}

export function createConnection(input: {
  catalogId: string;
  entityId: string | null;
  label: string;
  mode?: IntegrationConnection["mode"];
  /** When true, skip the immediate Supabase upsert. Use this when the
   *  caller is about to follow up with patchConnection (which fires its
   *  own server-side write with full credentials). Skipping here removes
   *  the race where an empty-credentials row could land after the full
   *  write and overwrite it. */
  _skipRemote?: boolean;
  /** Defaults to shared if omitted — non-messaging connections (banking,
   *  AI providers, marketplaces) are always entity-shared. */
  ownership?: ChannelOwnership;
  /** Defaults to ['other'] so legacy callers don't have to pick. The
   *  modal passes an explicit non-empty array once the operator has
   *  ticked one or more chips. */
  purposes?: ChannelPurpose[];
  /** WhatsApp only — 'linked_phone' (default) or 'official'. */
  waTransport?: IntegrationConnection["waTransport"];
  /** WhatsApp + OJ only — brand override (AA/AJ/HD). Validated by
   *  effectiveBrand; dropped silently on any non-OJ-WhatsApp line. */
  brand?: IntegrationConnection["brand"];
}): IntegrationConnection {
  const cat = getCatalogEntry(input.catalogId);
  if (!cat) throw new Error(`Unknown catalog id: ${input.catalogId}`);
  if (cat.scope === "global" && input.entityId !== null) {
    throw new Error(`${cat.name} is a global integration; entityId must be null`);
  }
  if (cat.scope === "per-entity" && !input.entityId) {
    throw new Error(`${cat.name} is per-entity; entityId is required`);
  }
  const next: IntegrationConnection = {
    id: genId(),
    catalogId: input.catalogId,
    entityId: input.entityId,
    label: input.label.trim() || cat.name,
    /* Official WhatsApp numbers rest at 'disabled' so the worker never
       opens a Baileys socket for them (manager.ts skips disabled rows) —
       their Cloud-API transport is a separate, not-yet-connected step.
       Everything else starts 'disconnected' (the worker picks it up). */
    status:
      input.catalogId === "whatsapp" && input.waTransport
        ? reconcileWaStatus(input.waTransport, "disconnected")
        : "disconnected",
    mode: input.mode,
    credentials: {},
    ownership: input.ownership ?? { kind: "shared" },
    purposes:
      input.purposes && input.purposes.length > 0
        ? input.purposes
        : ["other"],
    waTransport: input.waTransport,
    brand: effectiveBrand({
      catalogId: input.catalogId,
      entityId: input.entityId,
      brand: input.brand,
    }),
    createdAt: new Date().toISOString(),
  };
  if (liveIntegrationCache) {
    liveIntegrationCache.set(next.id, next);
    dispatchIntegrationsChange();
    if (!input._skipRemote) {
      /* Create through the service-role save route — the browser can't INSERT
         this table after migration 0156. */
      persistViaSaveRoute(connectionToRow(next));
    }
  } else {
    const list = readStore();
    writeStore([...list, next]);
  }
  addAuditEntry({
    action: "Added integration",
    target: targetLabel(next),
    category: "integrations",
    ...getCurrentActorInfo(),
  });
  return next;
}

/** Authoritative, AWAITED write for a just-created (or edited) connection —
 *  rejects on failure so the caller can surface it.
 *
 *  Why this exists: `createConnection({_skipRemote})` + a deferred
 *  `patchConnection` effect used to own the WhatsApp pairing write. That
 *  deferred write silently dropped whenever `liveIntegrationCache` wasn't
 *  hydrated yet at Generate time (the cache-null branch only touches
 *  localStorage) — so a brand-new line never reached Supabase, the worker
 *  couldn't see it, every QR poll 404'd, and the UI showed a misleading
 *  "Can't reach the pairing service". This persists the row and AWAITS the
 *  result, so the pairing flow can refuse to open the QR panel until the line
 *  is genuinely saved.
 *
 *  Writes through the SERVER route (`/api/integration-connections/save`, the
 *  same path patchConnection uses for email passwords) rather than the browser
 *  supabase client. The browser-client upsert could stall indefinitely on a
 *  client-side auth-lock / token-refresh hiccup (the backend + RLS are fine) —
 *  and because the pairing flow AWAITS this before revealing the QR, that stall
 *  froze the "Saving…" button forever with no QR. The route writes under the
 *  caller's own cookie session (RLS-gated, same permissions as the browser
 *  path) but runs server-side, so it can't hit the browser auth-lock. Bounded
 *  by an AbortController so a wedged request can never hang the button again; a
 *  timeout surfaces as an AbortError — the caller treats that as "may or may
 *  not have committed" and must NOT roll the row back on a mere timeout. */
export async function persistConnectionNow(id: string): Promise<void> {
  const conn = getAllConnections().find((c) => c.id === id);
  if (!conn) {
    throw new Error(`connection ${id} not found locally — cannot persist`);
  }
  const row = connectionToRow(conn);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let res: Response;
  try {
    res = await fetch("/api/integration-connections/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ row }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const b = (await res.json()) as { error?: string };
      if (b?.error) msg = b.error;
    } catch {
      /* non-JSON error body — keep the HTTP status message */
    }
    throw new Error(msg);
  }
}

/** Persist a connection row through the service-role save route. After
 *  migration 0156 the browser's `authenticated` role can't INSERT this table
 *  or write the `credentials` / `entity_id` columns, so EVERY create + edit
 *  bounces through this route (which authenticates the caller, enforces
 *  entity-scope, merges+encrypts secrets, and writes the non-secret `data`
 *  mirror). Fire-and-forget with error logging — the optimistic local cache
 *  already updated; the realtime/polling refresh reconciles. */
function persistViaSaveRoute(row: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  void fetch("/api/integration-connections/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ row }),
  })
    .then((r) => {
      if (!r.ok) {
        void r
          .json()
          .then((b) =>
            console.error("[integrations] save route HTTP error", r.status, b),
          )
          .catch(() =>
            console.error("[integrations] save route HTTP error", r.status),
          );
      }
    })
    .catch((err) => {
      console.error("[integrations] save route failed", err);
    });
}

export function patchConnection(
  id: string,
  patch: Partial<Omit<IntegrationConnection, "id" | "createdAt" | "catalogId">>,
  opts?: { _skipRemote?: boolean },
) {
  let before: IntegrationConnection | undefined;
  let next: IntegrationConnection | undefined;

  if (liveIntegrationCache) {
    before = liveIntegrationCache.get(id);
    if (!before) return;
    next = { ...before, ...patch };
    next.brand = effectiveBrand(next); // keep the in-memory cache's brand valid too
    liveIntegrationCache.set(id, next);
    dispatchIntegrationsChange();
    /* Every edit persists through the service-role save route: after migration
     * 0156 the browser can't write `credentials` / `entity_id`, and the route
     * is also where SPRKS_CRED_KEY encrypts any new secret + the non-secret
     * `data` mirror is refreshed. Merge-don't-clobber on the server keeps a
     * stored secret that this (non-secret) edit didn't resend.
     *
     * _skipRemote lets a caller that follows up with its own AWAITED
     * persistConnectionNow() suppress this fire-and-forget write, so the two
     * don't race for the same id (GoogleDriveCard's confirmed add-folder save,
     * where a racing write could persist a folder the awaited save reports as
     * failed). */
    if (!opts?._skipRemote) persistViaSaveRoute(connectionToRow(next));
  } else {
    const list = readStore();
    const idx = list.findIndex((c) => c.id === id);
    if (idx < 0) return;
    before = list[idx];
    next = { ...before, ...patch };
    next.brand = effectiveBrand(next); // keep the in-memory cache's brand valid too
    list[idx] = next;
    writeStore(list);
  }
  if (!next || !before) return;
  /* Audit-log meaningful changes (status flips, label edits). */
  if (patch.status && patch.status !== before.status) {
    addAuditEntry({
      action:
        patch.status === "connected"
          ? "Connected integration"
          : patch.status === "disconnected"
            ? "Disconnected integration"
            : patch.status === "disabled"
              ? "Disabled integration"
              : "Integration error logged",
      target: targetLabel(next),
      category: "integrations",
      ...getCurrentActorInfo(),
    });
  } else {
    addAuditEntry({
      action: "Edited integration",
      target: targetLabel(next),
      category: "integrations",
      ...getCurrentActorInfo(),
    });
  }
}

/** Reset a connection to `disconnected` AND fire an on-demand IMAP
 *  login test via /api/integration-connections/test. The local reset
 *  gives the operator an instant amber-"Connecting" visual; the
 *  server-side test (~2-5s) writes the precise outcome — green
 *  "connected" OR red with the actual server reply ("Authentication
 *  failed", "Username format wrong", "TLS handshake failed", etc.) —
 *  back to the row, which the realtime subscription picks up.
 *  Without the synchronous test, Retry only resets state and waits
 *  for the background cron, leaving the operator staring at an amber
 *  chip with no feedback. Use this from "Retry" buttons in the Inbox
 *  empty-state + cog drawer rather than re-typing credentials. */
export function retryConnection(id: string) {
  patchConnection(id, {
    status: "disconnected",
    lastTestedAt: undefined,
    notes: undefined,
  });
  /* Fire-and-forget the synchronous test. Errors surface via the
     row's `notes` field, not via toast — the chip is the source of
     truth for connection state. */
  if (typeof window !== "undefined") {
    void fetch("/api/integration-connections/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch((err) => {
      console.error("[retryConnection] /api test failed", err);
    });
  }
}

export function deleteConnection(id: string) {
  let before: IntegrationConnection | undefined;
  if (liveIntegrationCache) {
    before = liveIntegrationCache.get(id);
    if (!before) return;
    liveIntegrationCache.delete(id);
    dispatchIntegrationsChange();
    void deleteRow("integration_connections", id).catch((err) => {
      console.error("[integrations] delete failed", err);
    });
  } else {
    const list = readStore();
    before = list.find((c) => c.id === id);
    if (!before) return;
    writeStore(list.filter((c) => c.id !== id));
  }
  addAuditEntry({
    action: "Removed integration",
    target: targetLabel(before),
    category: "integrations",
    ...getCurrentActorInfo(),
  });
}

/** Delete a channel and AWAIT the database write, so the caller can tell the
 *  operator the truth. The fire-and-forget deleteConnection above evicts the
 *  local cache optimistically and swallows a failed DB delete into the console
 *  — the row then re-appears on the next hydrate, which reads as "I can't
 *  delete this channel". This variant: for a WhatsApp line, best-effort ask
 *  the worker to log the device out first, then delete the row and CONFIRM it
 *  is really gone before reporting ok. Cache eviction + audit happen after the
 *  confirmed delete.
 *
 *  The confirmation matters: a DELETE that matches no row (RLS hid it, or a
 *  policy silently filtered it) succeeds with zero rows affected — reporting
 *  that as "Removed" is exactly the false-success this app forbids, and the
 *  channel would reappear on the next hydrate. */
export async function deleteConnectionAwaited(
  id: string,
): Promise<{ ok: true; deviceUnlinked: boolean } | { ok: false; error: string }> {
  const before = getAllConnections().find((c) => c.id === id);
  if (!before) return { ok: false, error: "channel not found" };

  /* Whether WhatsApp itself was told to drop the device link. Reported back so
     the caller never claims the phone was unlinked when it wasn't. */
  let deviceUnlinked = false;
  /* True only when the worker CONFIRMED it ended the session. A timeout, a
     throw, or a non-2xx means the request may never have arrived — saying "the
     session was already ended" on the strength of "this is a WhatsApp row"
     would be a claim nothing backs (Codex ship-gate round 2). */
  let sessionEnded = false;
  /* The request was actually sent — so an unanswered one is "unknown", not
     "nothing happened". */
  let sessionAttempted = false;
  if (before.catalogId === "whatsapp" && typeof window !== "undefined") {
    sessionAttempted = true;
    /* Best-effort device logout via the worker proxy — never blocks the
       delete. 6 s cap so an unreachable worker can't hang the button. */
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    try {
      const res = await fetch(`/api/worker/wa/logout/${id}`, {
        method: "POST",
        credentials: "same-origin",
        signal: controller.signal,
      });
      /* The worker answers ok:true even when the PHONE-side unlink didn't
         happen (no live socket, or WhatsApp refused) — it reports that
         separately as deviceUnlinked. Reading res.ok as "unlinked" would drop
         the "unlink it on your phone too" line the operator actually needs
         (Codex ship-gate, 2026-07-28). Only an explicit true counts. */
      if (res.ok) {
        sessionEnded = true;
        const body = (await res.json().catch(() => null)) as
          | { deviceUnlinked?: unknown }
          | null;
        deviceUnlinked = body?.deviceUnlinked === true;
      }
    } catch {
      /* worker unreachable — the row delete below still stops ingestion */
    } finally {
      clearTimeout(timer);
    }
  }

  /* The device logout above already ran, so a failure BELOW leaves a row that
     still exists but whose WhatsApp session is gone — the channel would look
     present and quietly receive nothing. Every failure path therefore says so,
     rather than reading as "nothing happened, try again" (Codex ship-gate,
     2026-07-28). */
  const sessionCleared = sessionEnded
    ? " — the number's WhatsApp session was already ended, so re-pair it or remove it again"
    : sessionAttempted
      ? /* The request went out but no answer came back: the worker may well
           have ended the session anyway. Saying nothing would leave a visible
           line that silently receives nothing, so say what is actually known
           (Codex ship-gate round 3). */
        " — the number's WhatsApp session may already have ended, so check it and re-pair if it's quiet"
      : "";

  if (liveIntegrationCache) {
    try {
      await deleteRow("integration_connections", id);
      /* Confirm: a zero-row delete is not an error, so re-read before
         claiming success. Any row still present means the delete didn't
         take (RLS / policy) — say so instead of showing a green toast.
         The read's OWN failure is not confirmation either: Supabase returns
         it in `error`, so an unread network/RLS failure looks exactly like an
         absent row and would green-light a delete that never happened
         (Codex ship-gate, 2026-07-28). */
      const { data: still, error: confirmErr } = await supabase()
        .from("integration_connections")
        .select("id")
        .eq("id", id)
        .maybeSingle();
      if (confirmErr) {
        return {
          ok: false,
          error: `couldn't confirm the channel was removed — ${confirmErr.message}${sessionCleared}`,
        };
      }
      if (still) {
        return {
          ok: false,
          error:
            "the database kept the row — you may not have rights to remove this channel" +
            sessionCleared,
        };
      }
    } catch (err) {
      return {
        ok: false,
        error: (err instanceof Error ? err.message : String(err)) + sessionCleared,
      };
    }
    liveIntegrationCache.delete(id);
    dispatchIntegrationsChange();
  } else if (supabaseConfigured()) {
    /* Rows can still be rendered from localStorage while the first backend
       load is pending or has failed. Deleting only the local copy would show a
       green toast for a channel that comes straight back on the next
       hydration — refuse instead of pretending (Codex ship-gate, 2026-07-28). */
    return {
      ok: false,
      error: "channels aren't loaded yet — wait a moment and try again" + sessionCleared,
    };
  } else {
    writeStore(readStore().filter((c) => c.id !== id));
  }
  addAuditEntry({
    action: "Removed integration",
    target: targetLabel(before),
    category: "integrations",
    ...getCurrentActorInfo(),
  });
  return { ok: true, deviceUnlinked };
}

/** Mark a connection as freshly tested. Stamps `lastTestedAt`; leaves
 *  status alone (the caller decides connected / error / disconnected). */
export function markTested(id: string, status: ConnectionStatus) {
  patchConnection(id, {
    status,
    lastTestedAt: new Date().toISOString(),
  });
}

/* ─── Hooks ─── */

export function useAllConnections(): IntegrationConnection[] {
  const [list, setList] = useState<IntegrationConnection[]>([]);
  useEffect(() => {
    ensureHydrated();
    const sync = () => setList(getAllConnections());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    /* Realtime subscription — fires when any integration_connections row
       changes in Supabase (worker status flip, credential edit, etc.).
       On self-hosted Supabase the WebSocket can be unreliable, so this
       is the optimistic path; the polling below is the reliable fallback. */
    const unsubRealtime = subscribeToTable("integration_connections", () => {
      void fetchAll("integration_connections").then((rows) => {
        hydrateIntegrations(rows);
      });
    });
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
      unsubRealtime();
    };
  }, []);

  /* Polling fallback — active only while at least one messaging channel
     is in a pending state (disconnected but not yet confirmed by the
     worker). Polls Supabase every 3 s so the status chip flips to
     Connected / Error without needing a working WebSocket. Stops
     automatically once all channels resolve. */
  useEffect(() => {
    const hasPending = list.some(
      (c) =>
        (c.catalogId === "email" || c.catalogId === "whatsapp") &&
        (c.status === "disconnected" || c.status === "error"),
    );
    if (!hasPending) return;
    const interval = setInterval(() => {
      void fetchAll("integration_connections").then((rows) => {
        hydrateIntegrations(rows);
      });
    }, 3_000);
    return () => clearInterval(interval);
  }, [list]);

  return list;
}

/** True once the initial Supabase fetch of integration_connections has
 *  resolved (success OR failure). Lets surfaces tell "we don't have an
 *  answer yet" apart from "the answer is: nothing connected" — without
 *  this, the inbox empty-state component flashes the onboarding prompt
 *  during the ~1s before the first fetch comes back, which on an
 *  account that DOES have a channel reads as plain wrong. The hook
 *  pings off the same EVENT the rest of the file uses so it re-renders
 *  the moment hydration resolves. */
export function useConnectionsHydrated(): boolean {
  const [done, setDone] = useState(hydrationResolved);
  useEffect(() => {
    if (done) return;
    /* Kick the fetch if nobody else has — same call useAllConnections
       makes, so this hook works standalone too. */
    ensureHydrated();
    const sync = () => {
      if (hydrationResolved) setDone(true);
    };
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [done]);
  return done;
}

/** Connections scoped to a single entity. */
export function useEntityIntegrations(entityId: string): IntegrationConnection[] {
  const all = useAllConnections();
  return all.filter((c) => c.entityId === entityId);
}

/** Global connections (entityId === null). */
export function useGlobalIntegrations(): IntegrationConnection[] {
  const all = useAllConnections();
  return all.filter((c) => c.entityId === null);
}

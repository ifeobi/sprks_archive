/* ═══════════════════════════════════════════════════════════════════
   rfidRepo — Supabase persistence for the RFID surface.

   Hydrates rfidEventStore on app start, mirrors mutations through to
   Supabase, pushes realtime rows back. Dedupes by id so local emit +
   realtime echo don't double-insert. Schema: migration 0037.
*/

import { supabase, supabaseConfigured } from "./client";
import { resilientSubscribe, subscribeTable } from "@/lib/supabase/resilientChannel";
import type {
  RfidEvent,
  RfidTag,
  WeighReading,
  NfcCardTap,
  BoxReaderSnapshot,
  TagBoundType,
  WeighOwnerType,
} from "@/data/rfid";

export function rfidRepoConfigured(): boolean {
  return supabaseConfigured();
}

/* ─── row shapes ─── */

type RfidTagRow = {
  tag_id: string;
  tag_type: string;
  is_on_metal: boolean;
  status: "new" | "bound" | "retired";
  bound_type: string | null;
  bound_id: string | null;
  bound_at: string | null;
  retired_at: string | null;
  retired_reason: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

type RfidEventRow = {
  id: string;
  tag_id: string;
  station_id: string;
  reader_id: string | null;
  direction: "ENTER" | "EXIT" | "HEARTBEAT" | "DISPUTE";
  rssi: number | null;
  operator_card_id: string | null;
  resolved_bound_type: string | null;
  resolved_bound_id: string | null;
  ts: string;
  data: Record<string, unknown> | null;
  created_at: string;
};

type WeighReadingRow = {
  id: string;
  station_id: string;
  scale_id: string | null;
  tag_id: string | null;
  owner_type: WeighOwnerType;
  owner_id: string;
  gross_g: number;
  gross_ct: number;
  tare_g: number;
  net_g: number;
  net_ct: number;
  mode: string;
  operator_card_id: string | null;
  stable: boolean;
  notes: string | null;
  override_reason: string | null;
  ts: string;
  data: Record<string, unknown> | null;
  created_at: string;
};

type NfcCardTapRow = {
  id: string;
  card_id: string;
  station_id: string;
  reader_id: string | null;
  operator_code: string | null;
  ts: string;
  data: Record<string, unknown> | null;
  created_at: string;
};

type SnapshotRow = {
  id: string;
  station_id: string;
  taken_at: string;
  tags_present: string[];
  reader_reported_count: number;
  duration_ms: number | null;
  triggered_by_operator: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
};

type RfidDeviceRow = {
  id: string;
  kind: "uhf-reader" | "nfc-reader" | "scale" | "label-printer";
  ip_address: string | null;
  mac_address: string | null;
  status: "pending" | "online" | "offline" | "retired";
  assigned_station_id: string | null;
  assigned_role: string | null;
  active_hours_start: string | null;
  active_hours_end: string | null;
  operator_restrictions: string[] | null;
  last_seen_at: string | null;
  adopted_at: string | null;
  adopted_by: string | null;
  retired_at: string | null;
  retired_reason: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

type LabelJobRow = {
  id: string;
  owner_type: "STONE" | "PIECE" | "PARCEL" | "BAG" | "BATCH" | "OPERATOR";
  owner_id: string;
  tag_id: string | null;
  printer_id: string;
  label_type: string;
  zpl: string;
  status: "queued" | "printed" | "voided" | "reprint";
  requested_by: string | null;
  printed_at: string | null;
  voided_at: string | null;
  voided_reason: string | null;
  prior_job_id: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

/* ─── public types ─── */

export type RfidDeviceKind = "uhf-reader" | "nfc-reader" | "scale" | "label-printer";
export type RfidDeviceStatus = "pending" | "online" | "offline" | "retired";

export type RfidDevice = {
  id: string;
  kind: RfidDeviceKind;
  ipAddress: string | null;
  macAddress: string | null;
  status: RfidDeviceStatus;
  assignedStationId: string | null;
  assignedRole: string | null;
  activeHoursStart: string | null;
  activeHoursEnd: string | null;
  operatorRestrictions: string[];
  lastSeenAt: string | null;
  adoptedAt: string | null;
  adoptedBy: string | null;
  retiredAt: string | null;
  retiredReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RfidLabelJob = {
  id: string;
  ownerType: "STONE" | "PIECE" | "PARCEL" | "BAG" | "BATCH" | "OPERATOR";
  ownerId: string;
  tagId: string | null;
  printerId: string;
  labelType: string;
  zpl: string;
  status: "queued" | "printed" | "voided" | "reprint";
  requestedBy: string | null;
  printedAt: string | null;
  voidedAt: string | null;
  voidedReason: string | null;
  priorJobId: string | null;
  createdAt: string;
  updatedAt: string;
};

/* ─── mappers ─── */

function rowToRfidTag(row: RfidTagRow): RfidTag {
  const tagType: RfidTag["tagType"] =
    row.tag_type === "Xerafy Pico-On" ||
    row.tag_type === "Dogbone-M730" ||
    row.tag_type === "Operator NFC Card" ||
    row.tag_type === "Other"
      ? row.tag_type
      : row.is_on_metal
      ? "Xerafy Pico-On"
      : "Dogbone-M730";
  const lifecycle: RfidTag["lifecycle"] =
    row.status === "retired" ? "retired" : row.status === "bound" ? "bound" : "provisioned";
  return {
    tagId: row.tag_id,
    band: tagType === "Operator NFC Card" ? "HF_13.56" : "ETSI",
    tagType,
    isOnMetal: row.is_on_metal,
    qrText: row.tag_id,
    boundType: (row.bound_type as TagBoundType | null) ?? "UNBOUND",
    boundId: row.bound_id,
    boundAt: row.bound_at,
    createdAt: row.created_at,
    status: row.status === "retired" ? "retired" : "active",
    lifecycle,
    history: [],
  };
}

function rowToRfidEvent(row: RfidEventRow): RfidEvent {
  const dir: RfidEvent["direction"] = row.direction === "EXIT" ? "EXIT" : "ENTER";
  return {
    id: row.id,
    tagId: row.tag_id,
    stationId: row.station_id,
    readerId: row.reader_id ?? "unknown",
    direction: dir,
    rssi: row.rssi ?? -40,
    ts: row.ts,
    operatorCardId: row.operator_card_id,
    resolvedBoundType: (row.resolved_bound_type as TagBoundType | null) ?? undefined,
    resolvedBoundId: row.resolved_bound_id ?? undefined,
  };
}

function rowToWeighReading(row: WeighReadingRow): WeighReading {
  return {
    id: row.id,
    stationId: row.station_id,
    scaleId: row.scale_id ?? "unknown",
    tagId: row.tag_id,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    grossG: Number(row.gross_g),
    grossCt: Number(row.gross_ct),
    tareG: Number(row.tare_g),
    netG: Number(row.net_g),
    netCt: Number(row.net_ct),
    mode: (row.mode as WeighReading["mode"]) ?? "loose-pour",
    operatorCardId: row.operator_card_id,
    ts: row.ts,
    stable: row.stable,
    notes: row.notes ?? undefined,
    overrideReason: row.override_reason ?? undefined,
  };
}

function rowToNfcCardTap(row: NfcCardTapRow): NfcCardTap {
  return {
    id: row.id,
    cardId: row.card_id,
    stationId: row.station_id,
    readerId: row.reader_id ?? "unknown",
    operatorCode: row.operator_code,
    ts: row.ts,
  };
}

function rowToSnapshot(row: SnapshotRow): BoxReaderSnapshot {
  return {
    id: row.id,
    stationId: row.station_id,
    takenAt: row.taken_at,
    tagsPresent: Array.isArray(row.tags_present) ? row.tags_present : [],
    readerReportedCount: row.reader_reported_count,
    durationMs: row.duration_ms ?? 0,
    triggeredByOperator: row.triggered_by_operator,
  };
}

function rowToRfidDevice(row: RfidDeviceRow): RfidDevice {
  return {
    id: row.id,
    kind: row.kind,
    ipAddress: row.ip_address,
    macAddress: row.mac_address,
    status: row.status,
    assignedStationId: row.assigned_station_id,
    assignedRole: row.assigned_role,
    activeHoursStart: row.active_hours_start,
    activeHoursEnd: row.active_hours_end,
    operatorRestrictions: row.operator_restrictions ?? [],
    lastSeenAt: row.last_seen_at,
    adoptedAt: row.adopted_at,
    adoptedBy: row.adopted_by,
    retiredAt: row.retired_at,
    retiredReason: row.retired_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToLabelJob(row: LabelJobRow): RfidLabelJob {
  return {
    id: row.id,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    tagId: row.tag_id,
    printerId: row.printer_id,
    labelType: row.label_type,
    zpl: row.zpl,
    status: row.status,
    requestedBy: row.requested_by,
    printedAt: row.printed_at,
    voidedAt: row.voided_at,
    voidedReason: row.voided_reason,
    priorJobId: row.prior_job_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ─── fetch ─── */

export async function fetchRfidEvents(limit = 500): Promise<RfidEvent[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_events")
    .select("*")
    .order("ts", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as RfidEventRow[];
  return rows.map(rowToRfidEvent);
}

export async function fetchWeighReadings(limit = 500): Promise<WeighReading[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_weigh_readings")
    .select("*")
    .order("ts", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as WeighReadingRow[];
  return rows.map(rowToWeighReading);
}

export async function fetchCardTaps(limit = 200): Promise<NfcCardTap[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_card_taps")
    .select("*")
    .order("ts", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as NfcCardTapRow[];
  return rows.map(rowToNfcCardTap);
}

export async function fetchSnapshots(limit = 100): Promise<BoxReaderSnapshot[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_snapshots")
    .select("*")
    .order("taken_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as SnapshotRow[];
  return rows.map(rowToSnapshot);
}

export async function fetchRfidTags(): Promise<RfidTag[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_tags")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as RfidTagRow[];
  return rows.map(rowToRfidTag);
}

export async function fetchRfidDevices(): Promise<RfidDevice[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_devices")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as RfidDeviceRow[];
  return rows.map(rowToRfidDevice);
}

export async function fetchLabelJobs(limit = 200): Promise<RfidLabelJob[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("rfid_label_jobs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as LabelJobRow[];
  return rows.map(rowToLabelJob);
}

/* ─── insert ─── */

export async function insertRfidEvent(ev: RfidEvent): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase().from("rfid_events").insert({
    id: ev.id,
    tag_id: ev.tagId,
    station_id: ev.stationId,
    reader_id: ev.readerId,
    direction: ev.direction,
    rssi: ev.rssi,
    operator_card_id: ev.operatorCardId ?? null,
    resolved_bound_type: ev.resolvedBoundType ?? null,
    resolved_bound_id: ev.resolvedBoundId ?? null,
    ts: ev.ts,
  });
  if (error) throw error;
}

export async function insertWeighReading(r: WeighReading): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase().from("rfid_weigh_readings").insert({
    id: r.id,
    station_id: r.stationId,
    scale_id: r.scaleId,
    tag_id: r.tagId,
    owner_type: r.ownerType,
    owner_id: r.ownerId,
    gross_g: r.grossG,
    gross_ct: r.grossCt,
    tare_g: r.tareG,
    net_g: r.netG,
    net_ct: r.netCt,
    mode: r.mode,
    operator_card_id: r.operatorCardId,
    stable: r.stable,
    notes: r.notes ?? null,
    override_reason: r.overrideReason ?? null,
    ts: r.ts,
  });
  if (error) throw error;
}

export async function insertCardTap(t: NfcCardTap): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase().from("rfid_card_taps").insert({
    id: t.id,
    card_id: t.cardId,
    station_id: t.stationId,
    reader_id: t.readerId,
    operator_code: t.operatorCode,
    ts: t.ts,
  });
  if (error) throw error;
}

export async function insertSnapshot(s: BoxReaderSnapshot): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase().from("rfid_snapshots").insert({
    id: s.id,
    station_id: s.stationId,
    taken_at: s.takenAt,
    tags_present: s.tagsPresent,
    reader_reported_count: s.readerReportedCount,
    duration_ms: s.durationMs,
    triggered_by_operator: s.triggeredByOperator,
  });
  if (error) throw error;
}

/* ─── tag binding + retire ─── */

/** Refusal reasons from the server-side conditional bind (rfid_bind_tag RPC):
    taken       — the tag is already bound to a DIFFERENT owner
    retired     — the tag was retired; retired tags never silently resurrect
    owner_taken — the owner already carries a DIFFERENT active tag
    stale_old   — (rebind) the tag being replaced no longer belongs to the owner */
export type BindRefusalReason = "taken" | "retired" | "owner_taken" | "stale_old";

export type BindOutcome =
  | { applied: true; already: boolean; tag: RfidTag }
  | {
      applied: false;
      reason: BindRefusalReason;
      currentOwnerType: TagBoundType | null;
      currentOwnerId: string | null;
      holdingTagId: string | null;
    };

type BindRpcResult = {
  applied: boolean;
  already?: boolean;
  reason?: BindRefusalReason;
  current_owner_type?: string | null;
  current_owner_id?: string | null;
  holding_tag_id?: string | null;
  tag?: RfidTagRow;
};

function rpcResultToOutcome(raw: unknown): BindOutcome {
  const res = raw as BindRpcResult;
  if (res && res.applied) {
    if (!res.tag) {
      /* A success without the authoritative row is a malformed response —
         surface it as an ERROR (call sites say "couldn't save, try again")
         rather than fabricating a specific refusal reason we don't know. */
      throw new Error("rfid_bind_tag: malformed response — applied without tag row");
    }
    return { applied: true, already: !!res.already, tag: rowToRfidTag(res.tag) };
  }
  if (!res || typeof res !== "object" || !res.reason) {
    throw new Error("rfid_bind_tag: malformed response — no outcome");
  }
  return {
    applied: false,
    reason: res.reason as BindRefusalReason,
    currentOwnerType: (res.current_owner_type as TagBoundType | null) ?? null,
    currentOwnerId: res.current_owner_id ?? null,
    holdingTagId: res.holding_tag_id ?? null,
  };
}

/** EPC canonical form — matches the /api/rfid door and the RPC (which
    uppercases server-side): callers may hand-type lowercase; local store
    mutations must use the SAME id the server stored or the register briefly
    holds a phantom-cased duplicate until the next refetch. */
export function canonicalTagId(tagId: string): string {
  return tagId.trim().toUpperCase();
}

/** Conditional bind through the atomic server guard. NEVER silently
    overwrites: a tag bound elsewhere, a retired tag, or an owner that
    already carries another active tag comes back as a refusal the caller
    must surface. Omitting tagType keeps an already-registered tag's
    physical type (the server preserves it). Returns null only when
    Supabase isn't configured. */
export async function bindTagRow(args: {
  tagId: string;
  boundType: TagBoundType;
  boundId: string;
  tagType?: RfidTag["tagType"];
}): Promise<BindOutcome | null> {
  if (!supabaseConfigured()) return null;
  const { data, error } = await supabase().rpc("rfid_bind_tag", {
    p_tag_id: canonicalTagId(args.tagId),
    p_bound_type: args.boundType,
    p_bound_id: args.boundId.trim(),
    p_tag_type: args.tagType ?? null,
  });
  if (error) throw error;
  return rpcResultToOutcome(data);
}

/** Atomic rebind: retires the old tag and binds the replacement in ONE
    server transaction — the half-done states (new bound + old still live,
    or old retired + new unbound) are unrepresentable. Same refusal
    semantics as bindTagRow, plus stale_old when the old tag was rebound or
    retired by someone else meanwhile. */
export async function rebindTagRows(args: {
  oldTagId: string;
  newTagId: string;
  boundType: TagBoundType;
  boundId: string;
  tagType?: RfidTag["tagType"];
  reason?: string;
}): Promise<BindOutcome | null> {
  if (!supabaseConfigured()) return null;
  const newTagId = canonicalTagId(args.newTagId);
  const { data, error } = await supabase().rpc("rfid_bind_tag", {
    p_tag_id: newTagId,
    p_bound_type: args.boundType,
    p_bound_id: args.boundId.trim(),
    p_tag_type: args.tagType ?? null,
    p_retire_tag_id: canonicalTagId(args.oldTagId),
    p_retire_reason: args.reason ?? `Replaced by ${newTagId}`,
  });
  if (error) throw error;
  return rpcResultToOutcome(data);
}

export async function retireTagRow(args: { tagId: string; reason: string }): Promise<RfidTag | null> {
  if (!supabaseConfigured()) return null;
  const { data, error } = await supabase()
    .from("rfid_tags")
    .update({
      status: "retired",
      retired_at: new Date().toISOString(),
      retired_reason: args.reason,
    })
    .eq("tag_id", args.tagId)
    .select("*")
    .single();
  if (error) throw error;
  return rowToRfidTag(data as unknown as RfidTagRow);
}

/* ─── devices ─── */

export async function registerDevice(args: {
  id: string;
  kind: RfidDeviceKind;
  ipAddress?: string;
  macAddress?: string;
}): Promise<RfidDevice | null> {
  if (!supabaseConfigured()) return null;
  const { data, error } = await supabase()
    .from("rfid_devices")
    .upsert(
      {
        id: args.id,
        kind: args.kind,
        ip_address: args.ipAddress ?? null,
        mac_address: args.macAddress ?? null,
        status: "pending",
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return rowToRfidDevice(data as unknown as RfidDeviceRow);
}

export async function adoptDevice(args: {
  id: string;
  assignedStationId: string;
  assignedRole: string;
  activeHoursStart: string | null;
  activeHoursEnd: string | null;
  operatorRestrictions: string[];
  adoptedBy: string;
}): Promise<RfidDevice | null> {
  if (!supabaseConfigured()) return null;
  const { data, error } = await supabase()
    .from("rfid_devices")
    .update({
      status: "online",
      assigned_station_id: args.assignedStationId,
      assigned_role: args.assignedRole,
      active_hours_start: args.activeHoursStart,
      active_hours_end: args.activeHoursEnd,
      operator_restrictions: args.operatorRestrictions,
      adopted_at: new Date().toISOString(),
      adopted_by: args.adoptedBy,
    })
    .eq("id", args.id)
    .select("*")
    .single();
  if (error) throw error;
  return rowToRfidDevice(data as unknown as RfidDeviceRow);
}

export async function retireDevice(args: { id: string; reason: string }): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase()
    .from("rfid_devices")
    .update({
      status: "retired",
      retired_at: new Date().toISOString(),
      retired_reason: args.reason,
    })
    .eq("id", args.id);
  if (error) throw error;
}

/* ─── label jobs ─── */

export async function createLabelJob(args: {
  id: string;
  ownerType: RfidLabelJob["ownerType"];
  ownerId: string;
  tagId?: string | null;
  printerId: string;
  labelType?: string;
  zpl: string;
  requestedBy?: string | null;
  priorJobId?: string | null;
}): Promise<RfidLabelJob | null> {
  if (!supabaseConfigured()) return null;
  const { data, error } = await supabase()
    .from("rfid_label_jobs")
    .insert({
      id: args.id,
      owner_type: args.ownerType,
      owner_id: args.ownerId,
      tag_id: args.tagId ?? null,
      printer_id: args.printerId,
      label_type: args.labelType ?? "ZIPRD3016013",
      zpl: args.zpl,
      status: "queued",
      requested_by: args.requestedBy ?? null,
      prior_job_id: args.priorJobId ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return rowToLabelJob(data as unknown as LabelJobRow);
}

export async function markLabelJobPrinted(id: string): Promise<void> {
  if (!supabaseConfigured()) return;
  const { error } = await supabase()
    .from("rfid_label_jobs")
    .update({ status: "printed", printed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/* ─── realtime ─── */

/* These four are event STREAMS, not list refetches: each fires onChange with a
   single freshly-INSERTed row (payload.new → rowToX). They route through
   resilientSubscribe's build escape hatch (NOT subscribeTable, which is a plain
   refetch helper with no payload access). resilientSubscribe reconnects + gives
   each a unique channel name. onChange REQUIRES a payload, so reconnect
   catch-up can't replay through it — instead the optional `onReconcile`
   (server bridge passes it) runs on every (re)connect + tab/network wake so
   the consumer can refetch-and-merge whatever landed while the socket was
   down. Passing no onReconcile keeps the old stream-only behaviour. */
export function subscribeToRfidEvents(
  onChange: (ev: RfidEvent) => void,
  onReconcile?: () => void,
): () => void {
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "rfid_events",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "rfid_events" },
        (payload: { new: RfidEventRow }) => onChange(rowToRfidEvent(payload.new)),
      ),
    onReconnect: onReconcile,
    reconcileOnSubscribe: !!onReconcile,
  });
}

export function subscribeToWeighReadings(
  onChange: (r: WeighReading) => void,
  onReconcile?: () => void,
): () => void {
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "rfid_weigh_readings",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "rfid_weigh_readings" },
        (payload: { new: WeighReadingRow }) => onChange(rowToWeighReading(payload.new)),
      ),
    onReconnect: onReconcile,
    reconcileOnSubscribe: !!onReconcile,
  });
}

export function subscribeToCardTaps(
  onChange: (t: NfcCardTap) => void,
  onReconcile?: () => void,
): () => void {
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "rfid_card_taps",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "rfid_card_taps" },
        (payload: { new: NfcCardTapRow }) => onChange(rowToNfcCardTap(payload.new)),
      ),
    onReconnect: onReconcile,
    reconcileOnSubscribe: !!onReconcile,
  });
}

export function subscribeToSnapshots(
  onChange: (s: BoxReaderSnapshot) => void,
  onReconcile?: () => void,
): () => void {
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "rfid_snapshots",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "rfid_snapshots" },
        (payload: { new: SnapshotRow }) => onChange(rowToSnapshot(payload.new)),
      ),
    onReconnect: onReconcile,
    reconcileOnSubscribe: !!onReconcile,
  });
}

/* These ARE plain refetches (event "*", no payload) → subscribeTable, with
   the configured-guard preserved. */
export function subscribeToRfidDevices(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return subscribeTable("rfid_devices", onChange);
}

/** Registry changes (bind / rebind / retire) — the bridge refetches tags on
    every change so a bind made on ONE workstation reaches every open browser
    live (auto-receipt + quarantine classification both key off the registry,
    and waiting for the next reconcile would leave workstation B blind for
    up to 30s). */
export function subscribeToRfidTags(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return subscribeTable("rfid_tags", onChange);
}

/* ─── hydration ─── */

export async function hydrateRfidFromSupabase(): Promise<{
  events: RfidEvent[];
  weighReadings: WeighReading[];
  cardTaps: NfcCardTap[];
  snapshots: BoxReaderSnapshot[];
  tags: RfidTag[];
}> {
  if (!supabaseConfigured()) {
    return { events: [], weighReadings: [], cardTaps: [], snapshots: [], tags: [] };
  }
  const [events, weighReadings, cardTaps, snapshots, tags] = await Promise.all([
    fetchRfidEvents(500),
    fetchWeighReadings(200),
    fetchCardTaps(200),
    fetchSnapshots(100),
    fetchRfidTags(),
  ]);
  return { events, weighReadings, cardTaps, snapshots, tags };
}

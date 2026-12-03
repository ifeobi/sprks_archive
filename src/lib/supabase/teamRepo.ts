/* Team channels repository — Supabase-backed CRUD for the internal
   collaboration domain (team_channels / team_channel_members / team_messages).
   Mirrors the contactsRepo shape: snake_case rows ↔ camelCase domain objects,
   fetch / upsert / soft-delete / realtime-subscribe.

   Person messages insert client-side (RLS forces author_operator_id =
   current_operator_id()). AI/system messages are authored server-side
   (service role) — never through this client repo. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import type {
  TeamChannel,
  TeamChannelMember,
  TeamMessage,
  TeamChannelKind,
  TeamMemberKind,
  TeamMemberRole,
  TeamEntity,
  TeamEntityRefs,
  TeamForwardSource,
  TeamBrainEvidence,
  TeamMessageKind,
} from "@/data/teamChannels";

/* ─── row shapes ─────────────────────────────────────────────────────────── */
type ChannelRow = {
  id: string;
  kind: string;
  name: string;
  topic: string | null;
  entity: string | null;
  record_kind: string | null;
  record_ref: string | null;
  bridge_conversation_id: string | null;
  created_by: string | null;
  archived_at: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type MemberRow = {
  id: string;
  channel_id: string;
  member_kind: string;
  operator_id: string | null;
  agent_id: string | null;
  role: string;
  added_by: string | null;
  added_at: string;
  data: Record<string, unknown> | null;
};

type MessageRow = {
  id: string;
  channel_id: string;
  author_kind: string;
  author_operator_id: string | null;
  author_agent_id: string | null;
  body: string;
  kind: string;
  entity_refs: Record<string, unknown> | null;
  forward_source: Record<string, unknown> | null;
  evidence: Record<string, unknown> | null;
  addressed_to_operator_id: string | null;
  in_reply_to_message_id: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/* ─── rehydrate ──────────────────────────────────────────────────────────── */
export function rowToChannel(r: ChannelRow): TeamChannel {
  return {
    id: r.id,
    kind: (r.kind as TeamChannelKind) ?? "topic",
    name: r.name,
    topic: r.topic,
    entity: (r.entity as TeamEntity | null) ?? null,
    recordKind: r.record_kind,
    recordRef: r.record_ref,
    bridgeConversationId: r.bridge_conversation_id,
    createdBy: r.created_by,
    archivedAt: r.archived_at,
    data: r.data ?? {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at,
  };
}

export function rowToMember(r: MemberRow): TeamChannelMember {
  return {
    id: r.id,
    channelId: r.channel_id,
    memberKind: (r.member_kind as TeamMemberKind) ?? "person",
    operatorId: r.operator_id,
    agentId: r.agent_id,
    role: (r.role as TeamMemberRole) ?? "member",
    addedBy: r.added_by,
    addedAt: r.added_at,
    data: r.data ?? {},
  };
}

export function rowToMessage(r: MessageRow): TeamMessage {
  return {
    id: r.id,
    channelId: r.channel_id,
    authorKind: (r.author_kind as TeamMemberKind | "system") ?? "person",
    authorOperatorId: r.author_operator_id,
    authorAgentId: r.author_agent_id,
    body: r.body ?? "",
    kind: (r.kind as TeamMessageKind) ?? "normal",
    entityRefs: (r.entity_refs as TeamEntityRefs) ?? {},
    forwardSource: (r.forward_source as TeamForwardSource | null) ?? null,
    evidence: (r.evidence as TeamBrainEvidence | null) ?? null,
    addressedToOperatorId: r.addressed_to_operator_id,
    inReplyToMessageId: r.in_reply_to_message_id,
    data: r.data ?? {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at,
  };
}

/* ─── channels ───────────────────────────────────────────────────────────── */
export async function fetchChannels(): Promise<TeamChannel[]> {
  const { data, error } = await supabase()
    .from("team_channels")
    .select("*")
    .is("deleted_at", null)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToChannel(r as ChannelRow));
}

/** Insert a NEW channel. RLS requires created_by = current_operator_id(). */
export async function insertChannel(input: {
  kind: TeamChannelKind;
  name: string;
  topic?: string | null;
  entity?: TeamEntity | null;
  recordKind?: string | null;
  recordRef?: string | null;
  bridgeConversationId?: string | null;
  createdBy: string;
  data?: Record<string, unknown>;
}): Promise<TeamChannel> {
  const { data, error } = await supabase()
    .from("team_channels")
    .insert({
      kind: input.kind,
      name: input.name,
      topic: input.topic ?? null,
      entity: input.entity ?? null,
      record_kind: input.recordKind ?? null,
      record_ref: input.recordRef ?? null,
      bridge_conversation_id: input.bridgeConversationId ?? null,
      created_by: input.createdBy,
      data: input.data ?? {},
    })
    .select("*")
    .single();
  if (error) throw error;
  return rowToChannel(data as ChannelRow);
}

/** Patch a channel (rename, archive/unarchive). */
export async function patchChannel(
  id: string,
  patch: Partial<Pick<TeamChannel, "name" | "topic" | "entity" | "archivedAt" | "data">>,
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.topic !== undefined) row.topic = patch.topic;
  if (patch.entity !== undefined) row.entity = patch.entity;
  if (patch.archivedAt !== undefined) row.archived_at = patch.archivedAt;
  if (patch.data !== undefined) row.data = patch.data;
  const { error } = await supabase().from("team_channels").update(row).eq("id", id);
  if (error) throw error;
}

export async function softDeleteChannel(id: string): Promise<void> {
  const { error } = await supabase()
    .from("team_channels")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export function subscribeToChannels(onChange: () => void): () => void {
  // reconcileOnSubscribe: close the fetch↔subscribe race — a row that lands
  // between the store's initial hydrate fetch and the realtime channel reaching
  // SUBSCRIBED is NEVER delivered by Realtime (it only sends changes after the
  // join), so without a catch-up it would show only on the next full reload.
  return subscribeTable("team_channels", onChange, { reconcileOnSubscribe: true });
}

/* ─── members ────────────────────────────────────────────────────────────── */
export async function fetchMembers(): Promise<TeamChannelMember[]> {
  const { data, error } = await supabase()
    .from("team_channel_members")
    .select("*")
    .order("added_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToMember(r as MemberRow));
}

export async function addMember(input: {
  channelId: string;
  memberKind: TeamMemberKind;
  operatorId?: string | null;
  agentId?: string | null;
  role?: TeamMemberRole;
  addedBy?: string | null;
}): Promise<TeamChannelMember> {
  const { data, error } = await supabase()
    .from("team_channel_members")
    .insert({
      channel_id: input.channelId,
      member_kind: input.memberKind,
      operator_id: input.operatorId ?? null,
      agent_id: input.agentId ?? null,
      role: input.role ?? "member",
      added_by: input.addedBy ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return rowToMember(data as MemberRow);
}

export async function removeMember(id: string): Promise<void> {
  const { error } = await supabase().from("team_channel_members").delete().eq("id", id);
  if (error) throw error;
}

export function subscribeToMembers(onChange: () => void): () => void {
  return subscribeTable("team_channel_members", onChange, { reconcileOnSubscribe: true });
}

/* ─── messages ───────────────────────────────────────────────────────────── */
export async function fetchMessages(channelId: string, limit = 200): Promise<TeamMessage[]> {
  const { data, error } = await supabase()
    .from("team_messages")
    .select("*")
    .eq("channel_id", channelId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToMessage(r as MessageRow));
}

/** All messages the current operator can see (RLS-filtered to member channels),
    newest-bounded. Used to hydrate previews + unread + threads in one query at
    the v1 team scale (a handful of channels). */
export async function fetchAllVisibleMessages(limit = 2000): Promise<TeamMessage[]> {
  const { data, error } = await supabase()
    .from("team_messages")
    .select("*")
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToMessage(r as MessageRow));
}

/** Insert a PERSON message. RLS forces author_operator_id = current_operator_id(). */
export async function insertMessage(input: {
  channelId: string;
  authorOperatorId: string;
  body: string;
  kind?: TeamMessageKind;
  entityRefs?: TeamEntityRefs;
  forwardSource?: TeamForwardSource | null;
  addressedToOperatorId?: string | null;
  inReplyToMessageId?: string | null;
  data?: Record<string, unknown>;
}): Promise<TeamMessage> {
  const { data, error } = await supabase()
    .from("team_messages")
    .insert({
      channel_id: input.channelId,
      author_kind: "person",
      author_operator_id: input.authorOperatorId,
      body: input.body,
      kind: input.kind ?? "normal",
      entity_refs: input.entityRefs ?? {},
      forward_source: input.forwardSource ?? null,
      addressed_to_operator_id: input.addressedToOperatorId ?? null,
      in_reply_to_message_id: input.inReplyToMessageId ?? null,
      data: input.data ?? {},
    })
    .select("*")
    .single();
  if (error) throw error;
  return rowToMessage(data as MessageRow);
}

export async function updateMessageBody(id: string, body: string): Promise<void> {
  const { error } = await supabase().from("team_messages").update({ body }).eq("id", id);
  if (error) throw error;
}

/** Pin / unpin a message as a channel DECISION. Goes through the SECURITY
    DEFINER RPC (any channel member may pin; team_messages_update RLS restricts
    direct writes to the author). Returns the RPC status. */
export async function setMessageDecision(id: string, on: boolean): Promise<string> {
  const { data, error } = await supabase().rpc("team_set_decision", { p_message_id: id, p_on: on });
  if (error) return `error:${error.message}`;
  return ((data as { status?: string })?.status) ?? "error:no-result";
}

export async function softDeleteMessage(id: string): Promise<void> {
  const { error } = await supabase()
    .from("team_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export function subscribeToMessages(onChange: () => void): () => void {
  // reconcileOnSubscribe: a desk agent reply (or a proposal/checkpoint) inserted
  // server-side while the realtime channel was still joining would otherwise land
  // in the DB yet only render on a full reload — the fetch↔subscribe race. The
  // catch-up refetch on first SUBSCRIBED closes it (the poster's own @ask is also
  // covered by the composer's explicit refetch; this protects every OTHER viewer
  // and every server-filed desk card).
  return subscribeTable("team_messages", onChange, { reconcileOnSubscribe: true });
}

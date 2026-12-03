/* Inbox repository — Conversations + Messages via Supabase.
   Mirrors the pattern of contactsRepo.ts / inquiriesRepo.ts:
   - queryable columns up top, full record in `data` jsonb
   - rowToConversation / rowToMessage helpers rehydrate legacy shapes
   - subscribe functions for realtime
   Schema: supabase/migrations/0003_inbox.sql */

"use client";

import { supabase } from "@/lib/supabase/client";
import {
  normalizeConversationState,
  type MessageAiTags,
  type SenderStanding,
} from "@/data/conversations";
import type { ProjectableMessage } from "@/data/filing";
import {
  KEYABLE_ENTITIES,
  brandKeyFor,
  channelUsesBrandKey,
  legacyThreadKey,
} from "@/lib/inbox/brandKey";
import { phoneDigits, voiceKeyHandle } from "@/logic/desk/phoneMatch";
import { numberSearchPattern } from "@/logic/desk/callsForNumber";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { isGroupConversation } from "@/lib/inbox/groupName";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyConversation = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LegacyMessage = any;

type ConversationRow = {
  id: string;
  legacy_id: string | null;
  contact_id: string;
  contact_legacy_id: number | null;
  entity: string;
  state: string;
  unread_count: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  ai_classification: Record<string, unknown>;
  needs_reply: boolean;
  /* Monotonic in/out turn stamps (0065 / 20260706180000 / 20260716150000) —
     trigger-maintained on every message insert, unlike the data-blob
     lastInboundAt/lastOutboundAt mirrors the worker stamps ONCE at thread
     creation. Null on rows predating the columns' backfill. */
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  priority: number;
  tags: string[];
  snoozed_until: string | null;
  /* `<channel>:<handle>` per-thread key (worker-stamped / conversationToRow).
     Read back so the Combine dialog can show each thread's real handle. */
  thread_key: string | null;
  /* `<channel>:<brand>:<handle>` brand-scoped identity (migration 20260710230000)
     — the worker's dedup key for whatsapp/email. Read back so echo-upserts
     preserve it verbatim; null on voice/livechat + not-yet-adopted legacy rows. */
  brand_key: string | null;
  /* integration_connections id this thread arrived on (migration 0111).
     Worker-stamped on inbound; null on legacy + non-WhatsApp threads. */
  credential_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: string;
  legacy_id: string | null;
  conversation_id: string;
  channel: string;
  direction: string;
  body: string | null;
  body_html: string | null;
  attachments: unknown[];
  sender_name: string | null;
  sender_handle: string | null;
  linked_inquiry_id: string | null;
  linked_inquiry_legacy_id: string | null;
  linked_ticket_id: string | null;
  ai_extract: Record<string, unknown>;
  ai_abbreviation: string | null;
  ai_abbreviation_lang: string | null;
  ai_tags: MessageAiTags | null;
  ai_abbrev_at: string | null;
  skip_ai: boolean | null;
  /* Multilingual inbox (migration 20260711090000): detected language of the
     stored body + the per-language translation cache layered over it. */
  body_language: string | null;
  body_translations: Record<string, string> | null;
  sent_at: string;
  read_at: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  opened_count: number | null;
  clicked_at: string | null;
  external_id: string | null;
  starred_at: string | null;
  starred_by: string | null;
  deleted_at: string | null;
  deleted_by: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  data: Record<string, unknown>;
  created_at: string;
};

function rowToConversation(row: ConversationRow): LegacyConversation {
  const base = (row.data ?? {}) as Record<string, unknown>;
  /* A GROUP never carries a contact link into the app. Rows linked before the
     group guard existed still have a contact_id in the database, and every
     consumer reads these two fields directly — the copilot rail loaded that
     PERSON's payment and deal history under the group's name, merge offered
     their threads, and mute/spam actions wrote to their record. Dropping the
     link HERE, where every conversation object is built, covers all of them at
     once instead of gating each caller. The database row is left untouched.
     briefs/whatsapp-group-names.md */
  const isGroupRow = isGroupConversation({
    isGroup: base.isGroup === true,
    primaryChannel: base.primaryChannel as string | undefined,
    unlinkedSender: base.unlinkedSender as { handle?: string; channel?: string } | undefined,
  });
  return {
    ...base,
    id: row.legacy_id ?? row.id,
    uuid: row.id,
    contactId: isGroupRow
      ? undefined
      : (row.contact_legacy_id ?? (base.contactId as number | string | undefined)),
    contactUuid: isGroupRow ? undefined : row.contact_id,
    /* The UI consumes `primaryEntity` (Conversation.primaryEntity); the
       legacy `entity` field is kept as an alias so any older callers
       that still read it keep working. Both reflect the queryable column
       so server-side filtering and the UI agree.
       Fold the removed `sd` (LegacyPartner — parked entity removed 2026-06-18) to
       `br`: the DB CHECK still permits entity='sd' (migration 0139) and ENTITY_META
       no longer has an `sd` key, so a legacy row must normalize HERE or the
       unguarded `ENTITY_META[primaryEntity].acctEntity` reads (InboxV2 etc.) throw. */
    primaryEntity: (row.entity as string) === "sd" ? "br" : row.entity,
    entity: (row.entity as string) === "sd" ? "br" : row.entity,
    /* The WhatsApp line this thread arrived on — resolves the line's brand
       at send time (lib/inbox/brandSignoff). Column-first so a UI write
       (conversationToRow omits credential_id → upsert leaves it untouched)
       never clobbers the worker-stamped value; falls back to the data blob
       for any row mirrored before the column existed. */
    connectionId: row.credential_id ?? (base.connectionId as string | undefined),
    state: row.state,
    unreadCount: row.unread_count,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    aiClassification: row.ai_classification,
    /* Flat alias of the worker's triage verdict (ai_classification.verdict) so
       getConversationBucket() can read the verdict-first effective category
       without reaching into the nested jsonb, staying in lock-step with the
       server count (fetchInboxBucketCounts → effectiveCategory). Stable across
       FE edits: the category overrides (promote / demote / mark-spam) patch
       `category`, never the worker verdict. */
    verdict: row.ai_classification?.verdict as string | undefined,
    needsReply: row.needs_reply,
    /* Column-first (credential_id pattern): the trigger-maintained columns are
       live truth; the data-blob mirrors are stamped once at thread creation by
       the worker and go stale (a thread whose real last inbound is today can
       carry a 51-day-old data.lastInboundAt — CV-WMPMW822C, 2026-07-16 audit).
       Blob fallback only for rows predating the 20260716150000 backfill. */
    lastInboundAt: row.last_inbound_at ?? (base.lastInboundAt as string | undefined),
    lastOutboundAt: row.last_outbound_at ?? (base.lastOutboundAt as string | undefined),
    priority: row.priority,
    tags: row.tags,
    /* Per-thread `<channel>:<handle>` key — the real handle THIS thread arrived
       on. The Combine confirm dialog uses it so same-person threads show their
       distinct numbers/addresses (not one shared contact-card value). */
    threadKey: row.thread_key ?? undefined,
    /* Brand-scoped identity (`<channel>:<brand>:<handle>`) — carried in memory
       so conversationToRow can echo it VERBATIM on upserts. Losing it here
       would make the next UI write null out the worker's 0076 backfill. */
    brandKey: row.brand_key ?? undefined,
    snoozedUntil: row.snoozed_until,
    openedAt: (base.openedAt as string) ?? row.created_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as LegacyConversation;
}

function rowToMessage(row: MessageRow): LegacyMessage {
  const base = (row.data ?? {}) as Record<string, unknown>;
  /* Preserve the legacy conversationId from the data blob so the UI's
     conv.id-based filtering keeps working. The uuid form is exposed
     separately on conversationUuid for callers that need it. */
  const baseConvId = base.conversationId as string | undefined;
  return {
    ...base,
    /* A fromMe WhatsApp echo of the operator's OWN composer send carries the FE
       optimistic-message id (the worker stamps data.client_message_id on it).
       Prefer it as the message id so this row merges — by id, in the store's
       byId hydrate — with the optimistic bubble already on screen, and the send
       renders ONCE instead of twice (typed copy + echoed-back copy). Scoped to
       outbound rows that actually carry it, so no other message is affected. */
    id:
      (row.direction === "out"
        ? (base.client_message_id as string | undefined)
        : undefined) ??
      row.legacy_id ??
      row.id,
    uuid: row.id,
    conversationId: baseConvId ?? row.conversation_id,
    conversationUuid: row.conversation_id,
    channel: row.channel,
    direction: row.direction,
    /* Real in/out mail is client-visible; only internal notes are team-only.
       Without this, MessageBubble's `isClientMessage` gate is false (visibility
       was undefined on real rows) so resolveAbbreviation never runs and the
       abbreviated Smart Chat row never renders for real mail — only the demo
       seed (which hardcodes visibility:"client") showed abbreviated. The worker
       doesn't stamp visibility, so default it here from direction. 2026-05-29. */
    visibility:
      (base.visibility as "client" | "team" | undefined) ??
      (row.direction === "internal" ? "team" : "client"),
    body: row.body,
    bodyHtml: row.body_html,
    /* Column-first, data-blob fallback: worker/route writes land in the
       columns; locally-enqueued outbound rows carry the fields inside the
       whole-message data blob until (and after) the mirror. Never emit an
       explicit `undefined` here — that would clobber the `...base` spread. */
    bodyLanguage:
      (row.body_language as string | null) ??
      (base.bodyLanguage as string | undefined),
    bodyTranslations:
      (row.body_translations as Record<string, string> | null) ??
      (base.bodyTranslations as Record<string, string> | undefined),
    attachments: row.attachments,
    senderName: row.sender_name,
    senderHandle: row.sender_handle,
    linkedInquiryId: row.linked_inquiry_legacy_id ?? row.linked_inquiry_id,
    linkedInquiryUuid: row.linked_inquiry_id,
    linkedTicketId: row.linked_ticket_id,
    aiExtract: row.ai_extract,
    aiAbbreviation: row.ai_abbreviation ?? undefined,
    aiAbbreviationLang: row.ai_abbreviation_lang ?? undefined,
    aiTags: row.ai_tags ?? undefined,
    aiAbbrevAt: row.ai_abbrev_at ?? undefined,
    /* Freshness gate input — deliberate skips must never read as
       "awaiting analysis" (briefing askFreshness, 2026-07-11). */
    skipAi: row.skip_ai === true ? true : undefined,
    /* Email subject → the calm-column letter-card header (the Message type
       gained `subject` on dev 2026-07-05; this is the feed). The worker keeps
       the subject inside the raw ingest blob (data.raw.subject) — surface it;
       a top-level data.subject (future writers) wins. Chat rows have neither,
       so this stays undefined off email and the card renders no header line. */
    subject:
      (base.subject as string | undefined) ??
      ((base.raw as Record<string, unknown> | undefined)?.subject as
        | string
        | undefined),
    /* WhatsApp reply link — the worker stamps the QUOTED message's stanza id
       into data.raw.quotedId on intake (parser contextInfo capture,
       2026-07-07). Expose it in externalId form so the stream can resolve
       the quoted bubble; carry the worker's body snapshot as the render
       fallback for quotes of unloaded rows. A locally-sent reply already has
       inReplyToMessageId in the data blob (spread above) — both coexist. */
    inReplyToExternalId:
      (base.inReplyToExternalId as string | undefined) ??
      (((base.raw as Record<string, unknown> | undefined)?.quotedId as
        | string
        | undefined)
        ? `whatsapp:${(base.raw as Record<string, unknown>).quotedId as string}`
        : undefined),
    quotedBodyFallback:
      (base.quotedBodyFallback as string | undefined) ??
      (((base.raw as Record<string, unknown> | undefined)?.quotedBody as
        | string
        | undefined) || undefined),
    sentAt: row.sent_at,
    readAt: row.read_at,
    /* Note: `createdAt` below is overridden a few lines down to use
       sent_at (the real email/WhatsApp Date) with created_at fallback —
       the UI's MessageBubble + SingleStreamChat both read createdAt for
       day labels, time gaps and ordering, and a 60-day worker backfill
       writes every row's created_at as "now" which collapsed the whole
       inbox to look like today's mail. Backstop kept for paths that
       legitimately have no sent_at (legacy team notes / system events). */
    deliveredAt: row.delivered_at,
    /* Honest email open/click signal — worker-stamped only on a CONFIDENT
       (non-prefetch) hit (migration 0177). Drives the "Opened ✓" badge. */
    openedAt: row.opened_at,
    openedCount: row.opened_count ?? 0,
    clickedAt: row.clicked_at,
    externalId: row.external_id,
    /* v3 hover actions: team-visible star + comment-only soft-delete. */
    starredAt: row.starred_at ?? undefined,
    starredByUserId: row.starred_by ?? undefined,
    deletedAt: row.deleted_at ?? undefined,
    deletedByUserId: row.deleted_by ?? undefined,
    /* Delete-for-everyone tombstone — worker-set only, after the Baileys
       revoke transmits. Present → the bubble shows "You deleted this message". */
    revokedAt: row.revoked_at ?? undefined,
    revokedByUserId: row.revoked_by ?? undefined,
    /* sent_at first — see the note above sentAt: above for why. */
    createdAt: row.sent_at ?? row.created_at,
  } as LegacyMessage;
}

export function conversationToRow(c: LegacyConversation): Record<string, unknown> {
  /* Derive the identity keys the way the worker does. Since the worker's
     brand-scoped keying (fdb2483 / migration 20260710230000), a fresh whatsapp or
     email thread is identified by brand_key = `<channel>:<brand>:<handle>`
     (thread_key mirrors it); voice/livechat/other channels stay on the legacy
     line-agnostic `<channel>:<handle>`. Without a matching key, every
     FE-initiated upsert created a row that accumulated as a ghost duplicate
     of the worker-created row for the same customer. Source for the
     handle: a linked contact's email/whatsapp/phone first, then the
     conversation's unlinkedSender.handle, else null. 2026-05-26 / 2026-07-11.

     PHONE HANDLES ARE REDUCED TO BARE DIGITS so the key actually matches
     the worker's. The worker derives an inbound WhatsApp thread_key from
     the Baileys JID, which is digits-only — `redacted@example.invalid`
     → `whatsapp:32470000003`. Contacts store FREE-TEXT numbers
     ("+32 470 00 00 03"), so a raw handle would persist
     `whatsapp:+32470000003` and never dedupe onto the worker's row — the
     buyer's reply would spawn a SECOND conversation. phoneDigits() strips
     punctuation + the leading "00" international prefix so both sides land
     on the identical key. Email keeps trim+lowercase (the worker lowercases
     it too). Linked phone fields AND an unlinked VOICE handle (the caller-pop
     number) are digit-normalized — both must match the worker's now-canonical
     `voice:<digits>` key; other unlinked handles (email / web_chat) stay as-is.
     2026-06-29. */
  const channel = (c.primaryChannel as string | undefined) ?? "email";
  const linked = c as { contactEmail?: string; contactPhone?: string; contactWhatsapp?: string };
  const unlinked = (c.unlinkedSender as { handle?: string } | undefined) ?? undefined;
  /* Pick the handle and remember whether it's a phone number (which alone
     needs digit-normalization to match the worker). Priority is CHANNEL-AWARE:
     a whatsapp thread's handle is the customer's NUMBER, never their email — the
     worker keys whatsapp inbound by the JID digits, so keying a whatsapp thread
     by `contactEmail` (which a linked contact usually also has) would mint
     `whatsapp:<brand>:<email>` that the customer's reply — keyed by digits —
     can never match, forking a second thread. So for phone-ish channels prefer
     the number fields; for everything else keep the email-first order so
     existing email threads stay byte-identical (2026-07-11). */
  const preferNumber = channel === "whatsapp" || channel === "voice" || channel === "instagram";
  let handleRaw: string | null = null;
  let isPhoneHandle = false;
  let isUnlinkedVoice = false;
  const tryEmail = () => {
    if (handleRaw == null && typeof linked.contactEmail === "string" && linked.contactEmail.trim()) {
      handleRaw = linked.contactEmail;
    }
  };
  const tryNumber = () => {
    if (handleRaw == null && typeof linked.contactWhatsapp === "string" && linked.contactWhatsapp.trim()) {
      handleRaw = linked.contactWhatsapp;
      isPhoneHandle = true;
    } else if (handleRaw == null && typeof linked.contactPhone === "string" && linked.contactPhone.trim()) {
      handleRaw = linked.contactPhone;
      isPhoneHandle = true;
    }
  };
  if (preferNumber) {
    tryNumber();
    tryEmail();
  } else {
    tryEmail();
    tryNumber();
  }
  if (handleRaw == null && typeof unlinked?.handle === "string" && unlinked.handle.trim()) {
    handleRaw = unlinked.handle;
    /* An unlinked VOICE handle (the caller-pop "unknown caller" thread) is the
       raw DIDWW caller number (E.164, e.g. "+32…"). The worker now canonicalizes
       its inbound voice handle to bare digits too, so digit-normalize here to keep
       both keys identical — otherwise a logged call and that same person's later
       inbound callback split into two threads. A non-phone unlinked handle
       (email / web_chat) stays trim+lowercase. 2026-06-29. */
    isUnlinkedVoice = channel === "voice";
  }
  const handleNorm =
    handleRaw == null
      ? null
      : isPhoneHandle
        ? phoneDigits(handleRaw)
        : isUnlinkedVoice
          ? voiceKeyHandle(handleRaw)
          : handleRaw.trim().toLowerCase();
  /* The entity value is guarded ONCE and reused as the key's brand segment
     (keying spec I8: the brand_key's brand and the entity column must never
     disagree — the worker derives both from one guarded value; so do we).
     Out-of-set values fall back to 'br' like the worker's create path; the
     retired 'sd' folds to 'br' exactly as every read path already does. */
  const rawEntity =
    (String(c.primaryEntity ?? c.entity ?? "br").trim().toLowerCase() || "br");
  const entityVal = KEYABLE_ENTITIES.has(rawEntity) ? rawEntity : "br";
  /* Identity is IMMUTABLE once persisted: a row loaded from Supabase carries
     threadKey/brandKey through rowToConversation — echo them VERBATIM so an
     echo-upsert can never re-key a live thread nor clobber the 20260710230000
     backfill with a re-derivation (e.g. after a UI entity retag; converging
     re-keys are the worker's/monitor's job, never a hot-path side effect).
     Only a genuinely fresh row derives keys: whatsapp/email in the worker's
     brand-scoped shape (thread_key = brand_key), everything else in the
     legacy 2-segment shape with NO brand_key (voice keys by legal entity by
     design; livechat is 1:1 storefront→entity). */
  const persistedThreadKey =
    typeof c.threadKey === "string" && c.threadKey ? (c.threadKey as string) : null;
  const persistedBrandKey =
    typeof c.brandKey === "string" && c.brandKey ? (c.brandKey as string) : null;
  let threadKey: string | null;
  let brandKey: string | null;
  if (persistedThreadKey) {
    threadKey = persistedThreadKey;
    brandKey = persistedBrandKey;
  } else if (handleNorm && channelUsesBrandKey(channel)) {
    brandKey = brandKeyFor(channel, entityVal, handleNorm);
    threadKey = brandKey;
  } else {
    threadKey = handleNorm ? legacyThreadKey(channel, handleNorm) : null;
    brandKey = null;
  }
  /* Canonicalize the live state to `active` before it touches the DB. The UI
     writes `open` on un-snooze / new walk-in (DeskStore), but the column is
     the contract every server-side AI consumer filters on as `active`. Stamp
     the same value into the `data` blob so the jsonb mirror never disagrees
     with the column. See normalizeConversationState() for the why. */
  const state = normalizeConversationState(c.state);
  /* Persist the WhatsApp line as the queryable credential_id column when this
     conversation carries one (a walk-in created in the browser, or a loaded
     thread whose column we're echoing back). Without it a browser-created thread
     on a restricted line lands with credential_id = NULL, and the inbox query's
     `credential_id.is.null` pass-through then shows it to EVERY operator. Written
     only when a line is present (omitted, not null, otherwise) so the worker's
     inbound stamp on existing rows is never clobbered and email/legacy threads
     stay pass-through. */
  const lineId =
    typeof c.connectionId === "string" && c.connectionId.trim() ? c.connectionId : undefined;
  return {
    legacy_id: typeof c.id === "string" ? c.id : null,
    thread_key: threadKey,
    /* brand_key is written ONLY when this call derived/echoes a real value —
       an upsert that omits the column leaves the stored value untouched, so
       an echo of a legacy row can never null out a worker/backfill-stamped
       brand_key (contract FORB-1). */
    ...(brandKey ? { brand_key: brandKey } : {}),
    /* A GROUP's app-side object strips its contact link (rowToConversation
       above) while the DATABASE deliberately keeps the historical column —
       so echoing a group object back must OMIT the contact columns (stored
       value untouched), never write the strip in as null. Same omit-not-null
       contract as brand_key. */
    ...(isGroupConversation(c as Parameters<typeof isGroupConversation>[0])
      ? {}
      : {
          contact_id: c.contactUuid ?? null,
          contact_legacy_id: typeof c.contactId === "number" ? c.contactId : null,
        }),
    /* `primaryEntity` is the Conversation type's canonical field. The
       earlier `c.entity ?? "br"` silently stored every row as 'br' because
       the seed never wrote a plain `entity` field — it only ever wrote
       `primaryEntity`. Read primaryEntity first, fall back to entity for
       any future schema that uses the short name, then default to 'br' —
       guarded through the same value the key's brand segment used (I8). */
    entity: entityVal,
    state,
    unread_count: typeof c.unreadCount === "number" ? c.unreadCount : 0,
    last_message_at: c.lastMessageAt ?? null,
    last_message_preview: c.lastMessagePreview ?? null,
    ai_classification: c.aiClassification ?? {},
    /* needs_reply is DB-owned since 20260716150000 (stamped by
       handle_new_message, guarded by trg_conversations_guard_reply_columns) —
       omitted here (credential_id pattern) so an echo upsert never carries a
       stale value. Same for last_inbound_at, which this row shape never wrote. */
    priority: typeof c.priority === "number" ? c.priority : 0,
    tags: Array.isArray(c.tags) ? c.tags : [],
    snoozed_until: c.snoozedUntil ?? null,
    ...(lineId ? { credential_id: lineId } : {}),
    data: { ...c, state },
  };
}

function messageToRow(m: LegacyMessage, conversationUuid: string): Record<string, unknown> {
  return {
    legacy_id: typeof m.id === "string" ? m.id : null,
    conversation_id: conversationUuid,
    channel: m.channel ?? "manual",
    direction: m.direction ?? "out",
    body: m.body ?? null,
    body_html: m.bodyHtml ?? null,
    /* Omit-when-absent (credential_id pattern): an upsert from a store copy
       that doesn't know the language fields must leave the server-cached
       columns untouched, never null them out. */
    ...(m.bodyLanguage !== undefined ? { body_language: m.bodyLanguage } : {}),
    ...(m.bodyTranslations !== undefined
      ? { body_translations: m.bodyTranslations }
      : {}),
    attachments: Array.isArray(m.attachments) ? m.attachments : [],
    sender_name: m.senderName ?? null,
    sender_handle: m.senderHandle ?? null,
    linked_inquiry_id: m.linkedInquiryUuid ?? null,
    linked_inquiry_legacy_id: typeof m.linkedInquiryId === "string" ? m.linkedInquiryId : null,
    linked_ticket_id: m.linkedTicketId ?? null,
    ai_extract: m.aiExtract ?? {},
    sent_at: m.sentAt ?? new Date().toISOString(),
    read_at: m.readAt ?? null,
    delivered_at: m.deliveredAt ?? null,
    external_id: m.externalId ?? null,
    data: m,
  };
}

/* Inbox loads conversations newer than this cutoff by default.
   Prevents a full IMAP history import (all-time mail) from flooding
   the active inbox — old mail stays in the DB and is queryable but
   not shown in the live list until the user explicitly searches.
   2 years is generous enough to cover any active business thread. */
const INBOX_CUTOFF_YEARS = 2;

/** Shared inbox narrowing filters — applied identically to the paged row
 *  fetch and the bucket-count queries so "Page N / M" always matches the
 *  rows you can actually page to. */
export type InboxFilters = {
  /** primaryEntity column. "all"/undefined = no entity narrowing. */
  entity?: string;
  /** conversation channel ids (stored in the `data` jsonb). Multi-select. */
  channelIds?: string[];
  /** Specific CONNECTED-CHANNEL filter (2026-06-23) — the integration_connections
   *  ids the user picked in the Filters panel's channel list (a WhatsApp number or
   *  an email mailbox). Matched STRICTLY against the conversation's `credential_id`
   *  (the line a thread arrived on) with NO null pass-through — picking "the
   *  Atelier's email" must NOT also return every legacy / unstamped thread. This is
   *  a deliberate narrowing distinct from `allowedLineIds` (a permission gate that
   *  DOES let null through). undefined / empty = no channel narrowing. Phone lines
   *  are selectable too — a call stamps its voice line id (conn-voice-<ext>, 0176). */
  credentialIds?: string[];
  /** Channel-KIND filter matched on `data->>primaryChannel` — for channels that
   *  carry no stamped credential_id and so can't be picked via `credentialIds`.
   *  Today only "livechat" (Website chat is 1:1 storefront→entity, line-agnostic).
   *  OR-combines with `credentialIds`: picking a WhatsApp line + "Website chat"
   *  returns threads on that line OR livechat threads. undefined/empty = no
   *  channel-kind narrowing. */
  primaryChannels?: string[];
  /** only starred conversations. */
  starred?: boolean;
  /** the "Mine" scope's user — matches threads assigned to them OR unassigned
   *  threads where they're the seller line (mirrors the old client logic). */
  mineUserId?: string;
  /** free-text — matched against the last-message preview + conversation id. */
  search?: string;
  /** Linked-contact hits for the SAME search text — contact uuids + legacy
   *  numeric ids whose name/company/email/phone matched. Resolved ONCE by
   *  resolveSearchContactIds (async, so the sync filter builder can't do it)
   *  and passed here so a search by a linked contact's NAME finds their
   *  threads — before 2026-07-07 only unlinked senders were name-searchable
   *  while the box promised "Search name, company…". */
  searchContactUuids?: readonly string[];
  searchContactLegacyIds?: readonly number[];
  /** Date-range floor — ISO timestamp. Conversations whose last_message_at is
   *  older are excluded. Drives the Inbox date-range picker presets (Last
   *  7/30/90 days) + custom range. undefined = "All time" (only the repo's
   *  2-year cutoff applies). */
  since?: string;
  /** Date-range ceiling — ISO timestamp. Conversations whose last_message_at
   *  is newer are excluded. Set only by a Custom range; presets leave it open. */
  until?: string;
  /** Operator permission scope — the entity codes the current user is allowed
   *  to see (resolved from their entityScope, brand tags aa/aj/hd expanded to
   *  their booking entity). Applied server-side so the paged list AND the
   *  bucket counts honour it identically (no list-vs-count drift). A null
   *  `entity` column defaults to "br" to mirror rowToConversation, so it's
   *  included when "br" is in scope. Undefined = no scope (see everything). */
  allowedEntities?: readonly string[];
  /** Operator per-LINE permission scope — the WhatsApp line
   *  (integration_connections) ids the current user may access, resolved from
   *  their line grant (src/data/line-access.ts). Applied server-side ALONGSIDE
   *  allowedEntities (AND) so the paged list AND the bucket counts honour it
   *  identically. A thread with NULL credential_id (email / legacy / non-WhatsApp
   *  / unstamped) is NEVER line-gated — it stays governed by allowedEntities.
   *  Undefined = no line narrowing (admins / unconstrained users). An empty array
   *  = granted zero WhatsApp lines (only NULL-line threads remain) — fail-closed. */
  allowedLineIds?: readonly string[];
};

/* Apply the shared narrowing filters to a PostgREST builder. `entity` hits a
   real column; channel/starred/assignee read the `data` jsonb the same proven
   way the live category bucketer does (`data->>category` already ships in
   fetchInboxBucketCounts). Search is a case-insensitive ilike over the preview
   + legacy id. Kept in one place so the page fetch and the counts can't drift. */
/* Brand storefronts roll up to their parent legal entity in the inbox.
   A website chat from Antwerp Ateliers is tagged 'aa', Ajediam 'aj',
   Hartenstein 'hd', Auctions 'au' — all of which belong to SampleJewelryCo. So
   filtering (or scoping) to 'oj' must also surface its brand chats, otherwise
   a real lead filed under a brand is invisible to the operator working the
   parent company. Mirrors BRAND_PARENT in ui/tokens.ts (AA/AJ/HD/AU → OJ);
   kept as a local map so this repo stays free of UI-layer imports. */
const ENTITY_BRAND_ROLLUP: Record<string, string[]> = {
  oj: ["oj", "aa", "aj", "hd", "au", "rg", "ad", "vh"],
  br: ["br"],
  gd: ["gd"],
  /* Storefront-website leaves of the Brands switcher (ui/tokens.ts):
     SampleJewelryCo.com filters oj-direct, AntwerpAteliers.com filters aa. Mirrors
     SITE_LEAF_SCOPE in tokens.ts so the FE chips and this DB query agree. */
  ojs: ["oj"],
  aas: ["aa"],
  ojd: ["oj"],
};
function expandEntity(id: string): string[] {
  const lc = id.toLowerCase();
  return ENTITY_BRAND_ROLLUP[lc] ?? [lc];
}

/** A syntactically-valid UUID that can never match a real conversation row —
 *  the "force zero rows" sentinel for the missed-calls filter when its resolved
 *  id set is empty. `conversations.id` is a uuid column, so the plain text
 *  sentinel "__none__" (fine for the TEXT `entity` column) makes PostgREST
 *  throw an invalid-uuid error the instant "Missed calls" is activated while
 *  there are genuinely zero missed calls — the nil UUID short-circuits to an
 *  honest empty result instead. */
export const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function applyInboxFilters(q: any, f: InboxFilters): any {
  if (f.entity && f.entity !== "all") {
    /* Expand a parent legal entity to itself + its brand storefronts. A null
       entity column reads as "br" (rowToConversation default), so include
       NULL rows whenever "br" is in the group. */
    const grp = expandEntity(f.entity);
    if (grp.includes("br")) q = q.or(`entity.in.(${grp.join(",")}),entity.is.null`);
    else q = q.in("entity", grp);
  }
  if (f.allowedEntities) {
    /* Operator permission scope — expanded the same way so an OJ operator can
       see OJ's brand chats. A null entity column reads as "br"
       (rowToConversation default), so when "br" is allowed we must also let
       NULL rows through — otherwise the page would hide them while the FE
       bucketer (which defaults null→br) still counts them. */
    const codes = Array.from(new Set(f.allowedEntities.flatMap((e) => expandEntity(e))));
    if (codes.includes("br")) {
      q = q.or(`entity.in.(${codes.join(",")}),entity.is.null`);
    } else if (codes.length) {
      q = q.in("entity", codes);
    } else {
      /* Empty scope = the operator can see nothing — force zero rows rather
         than silently widening to everything. */
      q = q.eq("entity", "__none__");
    }
  }
  if (f.allowedLineIds) {
    /* Per-line permission scope. credential_id is the connection a thread arrived
       on (migration 0111). The line grant governs ONLY WhatsApp lines — email /
       voice / chat are governed by entity scope, never by the WhatsApp grant. A
       row passes the line gate if it is NOT a WhatsApp thread, OR its WhatsApp
       line is granted, OR it has no stamped line (null-line WhatsApp / legacy).
       Discriminating by primaryChannel (not by credential_id null-ness) is what
       keeps a now-stamped email thread from being wrongly hidden; `.neq.whatsapp`
       leaves NULL-primaryChannel rows FAIL-CLOSED (they fall to the credential_id
       clauses). Folded as one .or() = a top-level AND with the entity scope, so
       both axes narrow together. */
    const exempt = `data->>primaryChannel.neq.whatsapp,credential_id.is.null`;
    if (f.allowedLineIds.length) {
      q = q.or(`${exempt},credential_id.in.(${f.allowedLineIds.join(",")})`);
    } else {
      /* Zero WhatsApp lines granted: every stamped WhatsApp line is hidden, but
         non-WhatsApp + null-line threads still show (entity scope governs them). */
      q = q.or(exempt);
    }
  }
  /* Specific connected-channel narrowing — STRICT match on the picked line(s),
     no null pass-through (an unpicked / unstamped thread must not slip in). ANDs
     with the permission gate above, so a selected id the operator can't see just
     returns zero rows rather than leaking. A WALK-IN (in_person) can carry the
     chosen WhatsApp line's id in credential_id while NOT being a message on that
     line, so EXCLUDE it. Voice is NOT excluded: a call now carries its OWN voice
     line id (conn-voice-<ext>, migration 0176), so the strict credential_id IN
     only matches a call when its voice line is the one picked. Keep NULL
     primaryChannel (older WhatsApp rows) + every other medium; drop only
     in_person. */
  /* Connected-channel narrowing — the picked line(s) (credential_id) and/or
     channel-kinds (livechat, which has no credential_id). When BOTH are present
     they OR together, so "the Atelier WhatsApp" + "Website chat" returns threads
     on that line OR livechat threads. The credential arm keeps the in_person
     exclusion (a walk-in can carry a WA line's credential_id without being a
     message on that line). Inlining credential_id.in.(…) into an .or() string
     mirrors the allowedLineIds block above; connection ids are hyphen/uuid-safe. */
  const credSel = f.credentialIds?.length
    ? `and(credential_id.in.(${f.credentialIds.join(",")}),or(data->>primaryChannel.is.null,data->>primaryChannel.neq.in_person))`
    : null;
  const chanSel = f.primaryChannels?.length
    ? f.primaryChannels.map((c) => `data->>primaryChannel.eq.${c}`).join(",")
    : null;
  const channelSel = [credSel, chanSel].filter(Boolean).join(",");
  if (channelSel) q = q.or(channelSel);
  if (f.channelIds?.length) q = q.in("data->>channelId", f.channelIds);
  /* Date-range narrowing — same column the cutoff + ordering use, so it drives
     the paged list AND the bucket counts identically (no list-vs-count drift). */
  if (f.since) q = q.gte("last_message_at", f.since);
  if (f.until) q = q.lte("last_message_at", f.until);
  if (f.starred) q = q.eq("data->>starred", "true");
  if (f.mineUserId) {
    /* "Mine" = assigned to me, OR unassigned and I'm the seller line — the
       old client-side logic, now server-side so it survives pagination. */
    q = q.or(
      `data->>assignedToUserId.eq.${f.mineUserId},and(data->>assignedToUserId.is.null,data->>primarySellerUserId.eq.${f.mineUserId})`,
    );
  }
  /* Dual-book scope — official → blue conversations only; red → everything.
     Applied inside the shared filter so the paged list (fetchInboxPage) AND
     the bucket counts (fetchInboxBucketCounts) read the SAME rows: the
     "Page N / M" denominator can never drift from the list it pages. */
  q = withBlueScope(q, readOfficialMode());
  const raw = f.search?.trim();
  if (raw) {
    /* Strip the PostgREST or-filter delimiters so a stray comma/paren/star in
       the query can't break the filter grammar. */
    const safe = raw.replace(/[,()*]/g, " ").trim();
    if (safe) {
      /* Match: the last-message preview, the conversation id, the thread_key
         (which embeds the sender's email / phone / WhatsApp handle), an
         unlinked sender's name + handle, AND — via the pre-resolved id lists —
         LINKED contacts whose name/company/email/phone matched. Before
         2026-07-07 a linked contact was unfindable by name ("Alexandra" → 0
         rows while the placeholder promised name search); the caller resolves
         the contact ids with resolveSearchContactIds and this or-arm surfaces
         their threads. (Full message-text search still lives elsewhere.) */
      const arms = [
        `last_message_preview.ilike.*${safe}*`,
        `legacy_id.ilike.*${safe}*`,
        `thread_key.ilike.*${safe}*`,
        `data->unlinkedSender->>name.ilike.*${safe}*`,
        `data->unlinkedSender->>handle.ilike.*${safe}*`,
        /* A WhatsApp group is findable by its real name. The worker mirrors
           the subject onto unlinkedSender.name (so the arm above usually
           already matches) — this arm is the belt-and-braces twin that still
           finds the group if that mirror ever lags behind the canonical
           field. briefs/whatsapp-group-names.md */
        `data->>groupSubject.ilike.*${safe}*`,
      ];
      /* Phone-shaped query ("+44 7961 388551", "0475/24.40.24"…): handles are
         STORED as bare digits while the UI now DISPLAYS them international —
         pasting a number back as displayed must still find the thread. Add
         digit-stripped twins of the handle-bearing arms. */
      const digits = safe.replace(/\D/g, "");
      if (digits.length >= 7 && /^[+\d][\d ().\/.-]*$/.test(safe)) {
        arms.push(
          `thread_key.ilike.*${digits}*`,
          `data->unlinkedSender->>name.ilike.*${digits}*`,
          `data->unlinkedSender->>handle.ilike.*${digits}*`,
        );
      }
      if (f.searchContactUuids?.length) {
        arms.push(`contact_id.in.(${f.searchContactUuids.join(",")})`);
      }
      if (f.searchContactLegacyIds?.length) {
        arms.push(
          `contact_legacy_id.in.(${f.searchContactLegacyIds.join(",")})`,
        );
      }
      q = q.or(arms.join(","));
    }
  }
  return q;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Resolve the contact ids whose name / company / email / phone / WhatsApp
 *  matches the inbox search text — the linked-contact arm of the search.
 *  Async (one indexed contacts query, capped) so the sync filter builder can't
 *  inline it; useInboxList resolves once per search text and threads the ids
 *  into InboxFilters for BOTH the page fetch and the bucket counts (same rows,
 *  no list-vs-count drift). Errors degrade to "no contact matches" — the rest
 *  of the search still works. */
export async function resolveSearchContactIds(
  search: string | undefined,
): Promise<{ uuids: string[]; legacyIds: number[] }> {
  const safe = (search ?? "").replace(/[,()*]/g, " ").trim();
  if (!safe) return { uuids: [], legacyIds: [] };
  try {
    const contactArms = [
      `name.ilike.*${safe}*`,
      `company.ilike.*${safe}*`,
      `email.ilike.*${safe}*`,
      `phone.ilike.*${safe}*`,
      `whatsapp.ilike.*${safe}*`,
    ];
    /* Phone-shaped query: saved numbers are formatted with spaces, so a raw
       or differently-formatted paste misses the ilike arms. phones_norm holds
       the last-9-digit matching key (0169) — match on that, format-proof. */
    const digits = safe.replace(/\D/g, "");
    if (digits.length >= 7 && /^[+\d][\d ().\/.-]*$/.test(safe)) {
      contactArms.push(`phones_norm.cs.{${digits.slice(-9)}}`);
    }
    const { data, error } = await supabase()
      .from("contacts")
      .select("id, legacy_id")
      .or(contactArms.join(","))
      /* 50 keeps the id lists small enough that the conversations query's
         or-filter never blows the request-URL size (a 1-letter search can
         match hundreds of contacts; those threads are still findable via the
         preview/thread_key arms and a longer query). */
      .limit(50);
    if (error) throw error;
    const uuids: string[] = [];
    const legacyIds: number[] = [];
    for (const r of (data ?? []) as Array<{
      id: string;
      legacy_id: number | null;
    }>) {
      if (r.id) uuids.push(r.id);
      if (typeof r.legacy_id === "number") legacyIds.push(r.legacy_id);
    }
    return { uuids, legacyIds };
  } catch {
    return { uuids: [], legacyIds: [] };
  }
}

export async function fetchConversations(limit = 500, offset = 0): Promise<LegacyConversation[]> {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - INBOX_CUTOFF_YEARS);
  /* Dual-book scope: official → blue rows only; red → everything. */
  let q = supabase()
    .from("conversations")
    .select("*")
    .gte("last_message_at", cutoff.toISOString());
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToConversation(r as ConversationRow));
}

/* A raw Postgres UUID shape — used to decide which column a conversation
   reference targets. An inquiry's stored thread ref is sometimes the raw uuid
   (`id`, written by the AI-triage path) and sometimes the legacy "CV-…" id
   (`legacy_id`, written by the curator path); querying `id=eq.<CV-…>` errors
   (uuid type mismatch), so route by shape. */
const CONVERSATION_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fetch ONE conversation by reference — either its raw uuid (`id`) or its
    legacy "CV-…" id (`legacy_id`). Deliberately ignores the recency cutoff
    `fetchConversations` applies, because a deep-link (e.g. an inquiry's Reply)
    can target a thread far older than the loaded inbox pages. Returns null when
    nothing matches. */
export async function fetchConversationByRef(
  ref: string,
): Promise<LegacyConversation | null> {
  if (!ref) return null;
  const col = CONVERSATION_UUID_RE.test(ref) ? "id" : "legacy_id";
  /* No recency cutoff here, by design: this is an exact by-id deep-link (e.g. an
     inquiry's Reply), and a long-running client relationship can point at a
     thread far older than the 2-year inbox window. Applying the list's cutoff
     made such a Reply dead-end on "No conversation selected" even though the
     thread exists and the row is RLS- + dual-book-scoped just like the list. */
  let q = supabase()
    .from("conversations")
    .select("*")
    .eq(col, ref);
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q.maybeSingle();
  if (error) throw error;
  return data ? rowToConversation(data as ConversationRow) : null;
}

/** Fetch a contact's conversations by contact identity — numeric legacy id
    (`contact_legacy_id`) and/or Supabase uuid (`contact_id`). Like
    `fetchConversationByRef`, it deliberately IGNORES the inbox recency cutoff:
    DeskStore only seeds the ~200 globally-most-recent threads into memory, so
    its getConversationsForContact / …Uuid selectors return [] for a contact
    whose newest thread predates that baseline. The contact-detail "Message →"
    deep-link pages here on demand so an existing-but-old thread is still found.
    Ordered newest-first; capped small since callers only need the most-recent
    thread. Returns [] when neither identity is supplied or nothing matches. */
export async function fetchConversationsForContact(
  legacyId: number | null | undefined,
  contactUuid: string | null | undefined,
  limit = 50,
): Promise<LegacyConversation[]> {
  /* Build the identity OR arms defensively: contact_id is a uuid column, so a
     non-uuid value would fail the query with a type mismatch — gate it on the
     uuid shape, exactly as fetchConversationByRef routes by column. */
  const arms: string[] = [];
  if (typeof legacyId === "number" && Number.isInteger(legacyId)) {
    arms.push(`contact_legacy_id.eq.${legacyId}`);
  }
  if (contactUuid && CONVERSATION_UUID_RE.test(contactUuid)) {
    arms.push(`contact_id.eq.${contactUuid}`);
  }
  if (arms.length === 0) return [];
  let q = supabase().from("conversations").select("*").or(arms.join(","));
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .range(0, limit - 1);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToConversation(r as ConversationRow));
}

/** Total conversations the inbox WOULD show (after the 2-year cutoff).
 *  Cheap HEAD query — `count: 'exact'` means PostgREST returns the
 *  total in the Content-Range header without serialising any rows. The
 *  UI uses this to render "Showing N of T" so the operator knows how
 *  many conversations exist before they page through them all. */
export async function countConversations(): Promise<number> {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - INBOX_CUTOFF_YEARS);
  /* Same dual-book scope as fetchConversations so "Showing N of T" matches. */
  let q = supabase()
    .from("conversations")
    .select("*", { count: "exact", head: true })
    .gte("last_message_at", cutoff.toISOString());
  q = withBlueScope(q, readOfficialMode());
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

/** Per-bucket conversation totals from the DB (2-year cutoff applied).
 *  Drives the bucket-header chips and the pagination "1 / N" denominator —
 *  both should reflect what exists in the DB, not what's currently in the
 *  FE's loaded-array slice.
 *
 *  Computed by paging the post-cutoff rows and applying the SAME precedence
 *  ladder as getConversationBucket() in DeskStore.tsx — spam → snoozed →
 *  caught_up → noise → needs_action — so each conversation lands in exactly
 *  ONE bucket (the five counts partition the total) and the server number
 *  matches what the FE would compute. The earlier version ran five separate
 *  HEAD count queries whose filters overlapped: a snoozed-AND-automated
 *  thread matched both the snoozed and the caught_up query, so needs_action
 *  (= total − the other four) subtracted it twice.
 *
 *  Verdict source mirrors verdictOf() in inboxAgentRepo.server.ts:
 *  ai_classification.verdict (where the worker stamps its triage verdict)
 *  first, then data.category. The old queries read data.category alone, so a
 *  worker-classified real_spam / industry_outreach / automated thread with no
 *  mirrored category was invisible to the spam/caught_up/noise counts and
 *  inflated needs_action.
 *
 *  Skipped server-side: contact.blocked / contact.muted (a contacts join);
 *  the FE bucketer applies them client-side, so this over-counts needs_action
 *  by the small muted/blocked-sender set — an accepted few-row drift.
 *  (Future, at much larger inbox sizes: a SQL count(*) … group by RPC.) */
export type InboxBucketTotals = {
  needs_action: number;
  /** needs_action rows touched today or within the last 7 days — the SAME
   *  fresh/stale split as the Inbox To-answer tile (queueRecency in InboxV2:
   *  stale >1 week is a separate backlog shelf and must not inflate the
   *  headline; Ben 2026-07-06). Consumed by the Desk overview dashboard so
   *  its "waiting on a reply" can never contradict the Inbox's definition. */
  needs_action_fresh: number;
  snoozed: number;
  caught_up: number;
  noise: number;
  spam: number;
  total: number;
};

/* Effective verdict — mirrors verdictOf() in inboxAgentRepo.server.ts. The
   worker stamps its triage verdict on ai_classification.verdict and usually
   mirrors it to data.category, but the verdict is the source of truth, so
   read it first and fall back to category.

   EXCEPTION — a confirmed human override wins. The row actions promote /
   demote / mark-spam set data.category AND data.categoryConfirmed=true, but
   they never rewrite the worker's ai_classification.verdict (the worker owns
   that). Without honoring categoryConfirmed the verdict-first rule would keep
   re-reading the stale noise verdict (industry_outreach / bs_lookalike /
   real_spam) and silently drag a just-promoted "real lead" back into Noise —
   undoing the operator. So when the category is confirmed, flip the
   precedence: the operator's category first, verdict only as fallback. Both
   the server count (fetchInboxBucketCounts) and the FE list placement
   (getConversationBucket) pass categoryConfirmed, so the override is honored
   identically on both sides and the chip totals stay in lock-step with the
   list. categoryConfirmed defaults false → unchanged verdict-first behaviour
   for every non-overridden row (today: all of them). */
export function effectiveCategory(
  verdict: string | null,
  category: string | null,
  categoryConfirmed = false,
): string {
  const v = (verdict ?? "").toLowerCase();
  const c = (category ?? "").toLowerCase();
  return categoryConfirmed ? c || v : v || c;
}

/* One conversation → one bucket, in the exact precedence order of
   getConversationBucket() in DeskStore.tsx (spam → snoozed → caught_up →
   noise → needs_action). Mutually exclusive by construction. The contacts
   blocked/muted checks the FE also applies are skipped here (no join). */
type BucketKey = Exclude<keyof InboxBucketTotals, "total" | "needs_action_fresh">;
export function bucketOfRow(
  state: string,
  tags: string[],
  ev: string,
  owes?: string | null,
  /* Stored sender standing (data.senderStanding.value) — the WHO axis. Only
     the STORED value is ever passed (never a live derivation), so this stays
     readable identically on both sides: the FE bucketer reads the rehydrated
     conversation field, the server count selects the same jsonb path. Parity
     by construction (brief inbox-sender-standing §2, AC-5). */
  standing?: string | null,
): BucketKey {
  if (ev === "real_spam") return "spam";
  if (state === "snoozed") return "snoozed";
  /* Bounce-robot-only thread (mailer-daemon / "Mail Delivery System") →
     Noise, ahead of the closed/owes arms: a delivery robot is never a
     person and must not sit in Caught up looking like one (Ben 2026-07-07).
     Out-of-office-only threads keep 'automated' → Caught up below — a real
     person's mailbox, ball in their court. */
  if (ev === "bounce") return "noise";
  /* "archived" (the x shortcut) files with closed under Caught up. It used to
     have NO mapping here, so an archived row fell through the owes/verdict
     arms below — usually straight back into Needs action, which is why the
     tile counts never moved when a row was archived. */
  if (state === "closed" || state === "archived" || ev === "automated") return "caught_up";
  /* STEP 2 ball-in-court — when the worker has computed `owes`, it drives the
     Needs action / Caught up split (the two-axis model's who-owes roll-up):
       owes "us"   → we owe the next move → Needs action. A real-business inbound
                     sets owes="us" via STEP 1's actionability, so this is ALSO
                     where the guardrail surfaces a real deal over a noise verdict
                     (it beats the industry_outreach / bs_lookalike checks below).
       owes "them" → ball in their court → Caught up, unless it's a noise sender
                     (caught by the noise checks just below first).
     When `owes` is absent — an un-triaged row, or before the worker ships owes —
     the original verdict-based placement stands unchanged. No regression. */
  if (owes === "us") return "needs_action";
  if (tags.includes("noise")) return "noise";
  /* Sender standing gates ONLY this verdict-driven noise arm: a known
     sender's non-actionable chatter (courtesy note, promo blast between
     deals) is a warm person between deals — Caught up, never "low-value
     sender" Noise (Ben 2026-07-08, Juri Van Den Plas case). Everything
     above still wins: real_spam, snoozed, bounce, closed, owes="us" (a
     real ask surfaces regardless), and the manual noise TAG — a demote is
     a human call and beats the auto standing. promo_only / new / absent
     keep today's filing unchanged. */
  if (ev === "industry_outreach" || ev === "bs_lookalike") {
    return standing === "known" ? "caught_up" : "noise";
  }
  if (owes === "them") return "caught_up";
  return "needs_action";
}

/* ── Server-side bucket counts: RPC eligibility + arg mapping ───────────────
   inbox_bucket_counts() (migration 20260724090000) replaces the 3×1000-row
   scan below for the filter shapes it can express: entity + allowedEntities
   (combined into ONE effective entity set), allowedLineIds, mineUserId, since,
   until, and the blue/official scope. ANY other active axis (free-text search,
   the resolved search-contact ids, starred, channelIds, credentialIds,
   primaryChannels, missed-call) needs the row-level scan the RPC can't model,
   so those fall back to the legacy paging scan (kept fully intact).

   Pure + exported so the eligibility decision AND the primitive-arg mapping are
   unit-tested without a DB (inboxRepo.bucketCountsRpc.test.ts). The caller feeds
   the cutoff / fresh-floor / blue it computed, keeping this deterministic. */
export type InboxBucketCountsRpcArgs = {
  p_cutoff: string;
  p_fresh_floor: string;
  p_blue: boolean;
  p_since: string | null;
  p_until: string | null;
  p_entities: string[] | null;
  p_include_null_entity: boolean;
  p_line_ids: string[] | null;
  p_line_gate: boolean;
  p_mine_user: string | null;
};
export type InboxBucketCountsRpcPlan =
  | { eligible: false }
  | { eligible: true; args: InboxBucketCountsRpcArgs };

export function planInboxBucketCountsRpc(
  filters: InboxFilters,
  ctx: { cutoffIso: string; freshFloorIso: string; blue: boolean },
): InboxBucketCountsRpcPlan {
  /* Any row-level axis the RPC can't express → not eligible, run the scan. */
  const ineligible =
    (filters.search?.trim().length ?? 0) > 0 ||
    (filters.searchContactUuids?.length ?? 0) > 0 ||
    (filters.searchContactLegacyIds?.length ?? 0) > 0 ||
    filters.starred === true ||
    (filters.channelIds?.length ?? 0) > 0 ||
    (filters.credentialIds?.length ?? 0) > 0 ||
    (filters.primaryChannels?.length ?? 0) > 0;
  if (ineligible) return { eligible: false };

  /* Entity narrowing — applyInboxFilters applies TWO independent top-level AND
     clauses (the entity PICKER and the operator SCOPE), each of form
     `entity IN (set) [OR entity IS NULL when br ∈ set]`. Their AND collapses to
     ONE effective clause: entity ∈ (pickerSet ∩ scopeSet), and NULL passes only
     when BOTH clauses carry the br→null arm (pickerNull AND scopeNull). Empty
     allowedEntities → scopeSet [] → p_entities [] → zero rows (fail-closed,
     mirrors applyInboxFilters' `entity = __none__`). expandEntity matches the
     query's brand roll-up. */
  const pickerActive = !!filters.entity && filters.entity !== "all";
  const pickerSet = pickerActive ? expandEntity(filters.entity as string) : null;
  const pickerNull = pickerSet ? pickerSet.includes("br") : false;
  const scopeSet = filters.allowedEntities
    ? Array.from(new Set(filters.allowedEntities.flatMap((e) => expandEntity(e))))
    : null;
  const scopeNull = scopeSet ? scopeSet.includes("br") : false;
  let pEntities: string[] | null;
  let pIncludeNull: boolean;
  if (pickerSet && scopeSet) {
    const scopeLookup = new Set(scopeSet);
    pEntities = pickerSet.filter((e) => scopeLookup.has(e));
    pIncludeNull = pickerNull && scopeNull;
  } else if (pickerSet) {
    pEntities = pickerSet;
    pIncludeNull = pickerNull;
  } else if (scopeSet) {
    pEntities = scopeSet;
    pIncludeNull = scopeNull;
  } else {
    pEntities = null;
    pIncludeNull = false;
  }

  /* Per-line gate — active whenever allowedLineIds is defined (even []); an
     empty grant hides every stamped WhatsApp line but keeps non-WhatsApp +
     null-line threads (the SQL's `= any('{}')` is false, same as the empty
     branch of applyInboxFilters). */
  const pLineGate = filters.allowedLineIds !== undefined;
  const pLineIds = filters.allowedLineIds ? Array.from(filters.allowedLineIds) : null;

  return {
    eligible: true,
    args: {
      p_cutoff: ctx.cutoffIso,
      p_fresh_floor: ctx.freshFloorIso,
      p_blue: ctx.blue,
      p_since: filters.since ?? null,
      p_until: filters.until ?? null,
      p_entities: pEntities,
      p_include_null_entity: pIncludeNull,
      p_line_ids: pLineIds,
      p_line_gate: pLineGate,
      p_mine_user: filters.mineUserId ?? null,
    },
  };
}

/* PostgREST reports a not-yet-created function as PGRST202 (or a bare 404).
   Prod runs this build before its migration applies, so treat that ONE shape as
   "fall back to the scan"; every other error is a real failure the caller's
   retry / allSettled path must still see. */
function isMissingFunctionError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "404" ||
    msg.includes("could not find the function") ||
    (msg.includes("function") && msg.includes("does not exist"))
  );
}

/* The RPC returns its 7 counts as one jsonb object; coerce to the typed totals
   with number-safe reads (jsonb ints arrive as numbers, but stay defensive). */
function coerceBucketTotals(data: unknown): InboxBucketTotals {
  const d = (data ?? {}) as Record<string, unknown>;
  const n = (k: keyof InboxBucketTotals): number => {
    const v = d[k as string];
    return typeof v === "number" ? v : Number(v) || 0;
  };
  return {
    needs_action: n("needs_action"),
    needs_action_fresh: n("needs_action_fresh"),
    snoozed: n("snoozed"),
    caught_up: n("caught_up"),
    noise: n("noise"),
    spam: n("spam"),
    total: n("total"),
  };
}

/* Session-sticky: flips true the first time the RPC 404s (prod pre-migration)
   so we don't pay a failed round-trip every realtime tick — thereafter straight
   to the scan until the tab reloads with the migration live. */
let inboxBucketCountsRpcMissing = false;

export async function fetchInboxBucketCounts(filters: InboxFilters = {}): Promise<InboxBucketTotals> {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - INBOX_CUTOFF_YEARS);
  const cutoffIso = cutoff.toISOString();

  /* Fast path: one server-side aggregate instead of the 3×1000-row scan below,
     for the filter shapes the RPC models. Ineligible filters (search / starred
     / channel / missed-call) and the not-yet-migrated case fall through. */
  if (!inboxBucketCountsRpcMissing) {
    /* fresh = last_message_at unknown OR within 7 days; the FE's start-of-day
       arm is mathematically redundant (start-of-day ≥ now−7d), so now−7d alone
       reproduces isFresh() exactly — see the SQL comment. */
    const freshFloorIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const plan = planInboxBucketCountsRpc(filters, {
      cutoffIso,
      freshFloorIso,
      blue: readOfficialMode(),
    });
    if (plan.eligible) {
      const { data, error } = await supabase().rpc("inbox_bucket_counts", plan.args);
      if (!error) return coerceBucketTotals(data);
      if (isMissingFunctionError(error)) {
        inboxBucketCountsRpcMissing = true; // prod pre-migration — scan from here on
      } else {
        throw error; // a real failure — let the caller's retry/allSettled see it
      }
    }
  }

  /* Page the whole post-cutoff set. PostgREST hard-caps every response at
     1000 rows regardless of .limit(), and a stable .order() is required so
     successive .range() windows don't overlap or gap under concurrent worker
     writes (same fix as the inboxAgentRepo.server.ts loops). Slim projection
     — only the fields the 5-pile bucketer reads, with the verdict + category
     pulled straight out of the jsonb — keeps this a light read. The shared
     narrowing filters (search / Mine / entity picker / operator scope) are
     applied server-side via applyInboxFilters so these counts and the paged
     list (fetchInboxPage) read the SAME rows — "Page N / M" can't drift. */
  type SlimRow = {
    state: string | null;
    tags: string[] | null;
    verdict: string | null;
    category: string | null;
    /* data->>categoryConfirmed comes back as the jsonb text "true"/"false"
       (or null) — coerced to a bool at the effectiveCategory call below. */
    categoryConfirmed: string | null;
    /* data->>owes — the worker's ball-in-court read ("us"/"them"/null). null on
       un-triaged rows; the bucketer falls back to the verdict then. */
    owes: string | null;
    /* data.senderStanding.value — the stored WHO axis ("known"/"promo_only"/
       "new"/null). Selected here so the server count and the FE bucketer read
       the SAME stored field (parity; never derived live on either side). */
    standing: string | null;
    entity: string | null;
    /** Drives the fresh/stale split (queueRecency parity — lastMessageAt). */
    last_message_at: string | null;
  };
  const PAGE = 1000;
  const rows: SlimRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await applyInboxFilters(
      supabase()
        .from("conversations")
        .select("state,tags,verdict:ai_classification->>verdict,category:data->>category,categoryConfirmed:data->>categoryConfirmed,owes:data->>owes,standing:data->senderStanding->>value,entity,last_message_at")
        .gte("last_message_at", cutoffIso),
      filters,
    )
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as SlimRow[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }

  const totals: InboxBucketTotals = {
    needs_action: 0,
    needs_action_fresh: 0,
    snoozed: 0,
    caught_up: 0,
    noise: 0,
    spam: 0,
    total: 0,
  };
  /* Fresh = touched today or within the last 7 days; unknown age counts as
     today so a real to-do is never hidden. Mirrors queueRecency (InboxV2) —
     the Inbox To-answer tile's fresh/stale split — over last_message_at. */
  const nowMs = Date.now();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const startOfDayMs = startOfDay.getTime();
  const isFresh = (lastMessageAt: string | null): boolean => {
    const t = new Date(lastMessageAt ?? "").getTime();
    if (Number.isNaN(t) || t >= startOfDayMs) return true;
    return nowMs - t <= 7 * 86_400_000;
  };
  for (const r of rows) {
    /* Operator scope is applied server-side via applyInboxFilters now, so no
       client-side allow-set filter here. categoryConfirmed flips precedence so
       a confirmed human override wins over a stale worker verdict (f799f373). */
    const confirmed = r.categoryConfirmed === "true";
    const ev = effectiveCategory(r.verdict, r.category, confirmed);
    const state = (r.state ?? "").toLowerCase();
    const tags = Array.isArray(r.tags) ? r.tags : [];
    /* STEP 2: owes drives Needs action / Caught up, but withheld on a
       human-confirmed row so the manual move wins — IDENTICAL gating to the FE
       getConversationBucket, so the chip totals and the list stay in lock-step. */
    const owes = confirmed ? null : r.owes;
    const b = bucketOfRow(state, tags, ev, owes, r.standing);
    totals[b]++;
    if (b === "needs_action" && isFresh(r.last_message_at)) totals.needs_action_fresh++;
    totals.total++;
  }
  return totals;
}

/** One page of inbox conversations, straight from the DB — no full-inbox
 *  pre-load. Newest-first, 2-year cutoff, with the shared narrowing filters
 *  + search applied server-side. The FE groups the returned rows into their
 *  buckets for display; the "Page N / M" denominator comes from
 *  fetchInboxBucketCounts(filters) so the two always agree. Offset paging
 *  (page * limit) backs Next/Prev; an infinite-scroll trigger later reuses
 *  this exact fetch. */
export async function fetchInboxPage(
  filters: InboxFilters,
  limit: number,
  offset: number,
): Promise<LegacyConversation[]> {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - INBOX_CUTOFF_YEARS);
  let q = supabase()
    .from("conversations")
    .select("*")
    .gte("last_message_at", cutoff.toISOString());
  q = applyInboxFilters(q, filters);
  const { data, error } = await q
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToConversation(r as ConversationRow));
}

/* ═══ Ready AI drafts — server-side source for the Desk overview card ═══
   A draft is READY when its thread is active, the counterparty had the last
   word (needs_reply — DB-owned since 20260716150000), it isn't a merged-away
   source thread, and NO in/out turn landed after the draft was generated (a
   later outbound = the operator already replied; a later inbound = superseded
   — either way the Inbox pins nothing, so no surface may promise it).
   Freshness compares against the trigger-maintained last_inbound_at /
   last_outbound_at turn stamps — NOT last_message_at, which system/ai_note
   rows also advance and would hide a valid draft behind a background note
   (Codex P2, 2026-07-16) — and never the jsonb lastInbound/lastOutbound
   mirrors, which are null/stale on worker threads (a 13-Jul draft sat "ready"
   while its thread was answered 14 Jul). PostgREST can't compare two columns,
   so the freshness cut runs client-side over the slim candidate set. */
export type ReadyAiDraft = {
  /** Conversation ref the inbox deep-link accepts (legacy CV- id or uuid). */
  conversationId: string;
  contactLegacyId: number | string | null;
  /** Contact uuid — the linked-contact id on worker threads (legacy id is
   *  often null there), resolved against the contacts store for the name. */
  contactUuid: string | null;
  unlinkedSender: { name?: string; handle?: string; channel?: string } | null;
  /* Group identity for the card's name — a group's unlinkedSender.name is its
     raw jid, so consumers need these to render the subject instead. */
  isGroup?: boolean;
  groupSubject?: string | null;
  primaryChannel?: string | null;
  text: string;
  generatedAt: string | null;
  operatorPersonaId: string | null;
};

/** Returns EVERY ready draft (slim rows) — callers slice for display and use
 *  .length for the honest headline count. */
export async function fetchReadyAiDrafts(filters: InboxFilters = {}): Promise<ReadyAiDraft[]> {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - INBOX_CUTOFF_YEARS);
  type Row = {
    id: string;
    legacy_id: string | null;
    contact_legacy_id: number | string | null;
    contact_id: string | null;
    last_message_at: string | null;
    last_inbound_at: string | null;
    last_outbound_at: string | null;
    text: string | null;
    generatedAt: string | null;
    operatorPersonaId: string | null;
    unlinkedSender: { name?: string; handle?: string; channel?: string } | null;
    isGroup: string | null;
    groupSubject: string | null;
    primaryChannel: string | null;
  };
  const PAGE = 1000;
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await applyInboxFilters(
      supabase()
        .from("conversations")
        .select(
          "id,legacy_id,contact_legacy_id,contact_id,last_message_at,last_inbound_at,last_outbound_at,text:data->aiDraft->>text,generatedAt:data->aiDraft->>generatedAt,operatorPersonaId:data->aiDraft->>operatorPersonaId,unlinkedSender:data->unlinkedSender,isGroup:data->>isGroup,groupSubject:data->>groupSubject,primaryChannel:data->>primaryChannel",
        )
        .eq("state", "active")
        /* Counterparty spoke last — resolveAutoDraft's direction gate, server
           form. DB-owned + backfilled (20260716150000), out-of-order-proofed
           (20260716170000). */
        .eq("needs_reply", true)
        /* A merge leaves the source thread active with only data.mergedIntoId
           set — its rows are hidden everywhere, so its draft must be too. */
        .is("data->>mergedIntoId", null)
        .not("data->aiDraft->>text", "is", null)
        .gte("last_message_at", cutoff.toISOString()),
      filters,
    )
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as Row[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  const ms = (s: string | null): number => {
    const t = new Date(s ?? "").getTime();
    return Number.isNaN(t) ? NaN : t;
  };
  return rows
    .filter((r) => {
      if (!(r.text ?? "").trim()) return false;
      const g = ms(r.generatedAt);
      // Latest in/out TURN — system/ai_note messages advance last_message_at
      // but never these, so a background note can't hide a valid draft.
      const lastIn = ms(r.last_inbound_at);
      const lastOut = ms(r.last_outbound_at);
      const lastTurn = Number.isNaN(lastIn)
        ? lastOut
        : Number.isNaN(lastOut)
          ? lastIn
          : Math.max(lastIn, lastOut);
      // Rows predating the turn-stamp backfill fall back to last_message_at.
      const l = Number.isNaN(lastTurn) ? ms(r.last_message_at) : lastTurn;
      // Unknown generation time on a thread with later activity can't be
      // proven fresh — drop it rather than promise a draft the Inbox hides.
      if (Number.isNaN(g)) return false;
      return Number.isNaN(l) || l <= g;
    })
    .sort((a, b) => (b.generatedAt ?? "").localeCompare(a.generatedAt ?? ""))
    .map((r) => ({
      conversationId: r.legacy_id ?? r.id,
      contactLegacyId: r.contact_legacy_id,
      contactUuid: r.contact_id,
      unlinkedSender: r.unlinkedSender,
      isGroup: r.isGroup === "true",
      groupSubject: r.groupSubject,
      primaryChannel: r.primaryChannel,
      text: r.text as string,
      generatedAt: r.generatedAt,
      operatorPersonaId: r.operatorPersonaId,
    }));
}

/* Every MessageRow column EXCEPT body_html. The raw HTML mail body averages
   ~65KB per message and nothing in src/ui ever renders bodyHtml (verified
   2026-07-07 perf audit — worst thread totalled 270MB of it per open). If an
   HTML mail viewer ever ships, fetch body_html for the ONE opened message on
   demand — never for the whole thread. Keep in lockstep with MessageRow. */
const THREAD_MESSAGE_COLS =
  "id, legacy_id, conversation_id, channel, direction, body, attachments, " +
  "sender_name, sender_handle, linked_inquiry_id, linked_inquiry_legacy_id, " +
  "linked_ticket_id, ai_extract, ai_abbreviation, ai_abbreviation_lang, " +
  "ai_tags, ai_abbrev_at, skip_ai, sent_at, read_at, delivered_at, opened_at, " +
  "opened_count, clicked_at, external_id, starred_at, starred_by, " +
  "deleted_at, deleted_by, revoked_at, revoked_by, body_language, body_translations, data, created_at";

/** Narrow conversation slice for the filing tray's id→label map — the tray
    only needs entity + unlinked-sender for captioning, not the full record
    (its old fetchConversations(500) pulled ~1MB of select-star jsonb per
    inbox open — 2026-07-07 perf audit). Registered under BOTH the uuid and
    the legacy id so message rows resolve regardless of which id they carry. */
export type FilingConversationSlice = {
  id: string;
  uuid: string;
  entity?: string;
  primaryEntity?: string;
  unlinkedSender?: { handle?: string | null; name?: string | null } | null;
};
export async function fetchFilingConversationSlices(limit = 500): Promise<FilingConversationSlice[]> {
  /* Same dual-book scope as the full fetchConversations this replaces —
     official mode must not resolve red-book conversation labels into the
     tray's id→label map (Codex review 2026-07-07). */
  let q = supabase()
    .from("conversations")
    .select("id, legacy_id, entity, unlinkedSender:data->unlinkedSender");
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => {
    const row = r as {
      id: string;
      legacy_id: string | null;
      entity: string | null;
      unlinkedSender?: unknown;
    };
    /* Same sd→br legacy fold as rowToConversation. */
    const entity = row.entity === "sd" ? "br" : row.entity ?? undefined;
    return {
      id: row.legacy_id ?? row.id,
      uuid: row.id,
      entity,
      primaryEntity: entity,
      unlinkedSender: (row.unlinkedSender ?? null) as FilingConversationSlice["unlinkedSender"],
    };
  });
}

export async function fetchMessagesForConversation(
  conversationUuid: string,
  limit = 100,
  /* Optional abort — the thread-open loader (messagesStore) passes a signal it
     trips on a 12s stall OR a thread switch, so a dead-wifi fetch stops waiting
     and the socket is released instead of hanging forever. */
  signal?: AbortSignal,
): Promise<LegacyMessage[]> {
  let q = supabase()
    .from("messages")
    .select(THREAD_MESSAGE_COLS)
    .eq("conversation_id", conversationUuid)
    /* Soft-deleted internal comments stay out of the thread (their row
       survives in the DB — that's the safety, not a UI ghost). */
    .is("deleted_at", null)
    /* Secondary id order — EVERY query that can seed the older-paging cursor
       must use the same (sent_at, id) total order, or a page boundary cutting
       an equal-timestamp burst leaves the cursor pointing at an arbitrary
       uuid and tied rows above it are skipped forever (Codex review). */
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToMessage(r as unknown as MessageRow)).reverse();
}

/** Fetch the next stored page strictly older than the current top message.
 * Returns oldest→newest for the store's id-keyed merge. `exhausted` means the
 * database currently has no further rows; for WhatsApp the caller may then ask
 * the linked device for one ON_DEMAND page. */
export async function fetchOlderMessagesForConversation(
  conversationUuid: string,
  beforeSentAt: string,
  beforeId?: string,
  limit = 100,
): Promise<{ messages: LegacyMessage[]; exhausted: boolean }> {
  /* Compound (sent_at, id) cursor. WhatsApp bursts and imports share one
     timestamp (live data has tie groups dozens deep), so a bare
     sent_at < cursor would permanently skip boundary rows that tie with the
     current oldest. Values are quoted — timestamps carry ':'/'+'/'.', which
     would otherwise break PostgREST's or() grammar. */
  const base = supabase()
    .from("messages")
    .select(THREAD_MESSAGE_COLS)
    .eq("conversation_id", conversationUuid)
    .is("deleted_at", null);
  const paged = beforeId
    ? base.or(
        `sent_at.lt."${beforeSentAt}",and(sent_at.eq."${beforeSentAt}",id.lt."${beforeId}")`,
      )
    : base.lt("sent_at", beforeSentAt);
  const { data, error } = await paged
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = data ?? [];
  return {
    messages: rows
      .map((r: unknown) => rowToMessage(r as unknown as MessageRow))
      .reverse(),
    exhausted: rows.length < limit,
  };
}

/** Fetch a contiguous window of messages CENTERED on a target message, instead
    of the newest `limit`. Used by cross-section deep-links ("open in chat →
    exact message") so the `#msg-<id>` anchor is guaranteed present even when the
    target is hundreds of messages back in a long history-imported thread (where
    the newest-100 fetch would never include it, and the jump would silently
    fail). Loads `window` messages on each side by sent_at.

    The target id is the UI message id, which is `legacy_id ?? uuid` (see
    rowToMessage) — resolve the pivot by whichever the id looks like, mirroring
    resolveMessageUuid / updateMessageByKey. If the target row can't be found
    (unresolvable id, or RLS-hidden), fall back to the newest window so the
    thread still paints rather than showing an empty panel. Merge semantics in
    the store (HYDRATE_CONV_MESSAGES is id-keyed + the panel sorts on read) make
    the returned band render in order regardless of fetch order. */
export async function fetchMessagesAroundMessage(
  conversationUuid: string,
  messageId: string,
  window = 60,
  /* Same optional abort as fetchMessagesForConversation — threaded into every
     query of the deep-link window so a stall / thread switch releases them all. */
  signal?: AbortSignal,
): Promise<LegacyMessage[]> {
  const sb = supabase();
  let pivotQ = sb
    .from("messages")
    .select("sent_at")
    .eq("conversation_id", conversationUuid)
    .is("deleted_at", null);
  pivotQ = UUID_RE.test(messageId)
    ? pivotQ.eq("id", messageId)
    : pivotQ.eq("legacy_id", messageId);
  if (signal) pivotQ = pivotQ.abortSignal(signal);
  const { data: pivot, error: pivotErr } = await pivotQ.limit(1).maybeSingle();
  const pivotSentAt = (pivot as { sent_at?: string } | null)?.sent_at;
  if (pivotErr || !pivotSentAt) {
    // Target not resolvable here — don't leave the panel empty; give the newest
    // window (a wider one than usual, so a near-tail target still lands).
    return fetchMessagesForConversation(conversationUuid, Math.max(window * 2, 100), signal);
  }
  const older = sb
    .from("messages")
    .select(THREAD_MESSAGE_COLS)
    .eq("conversation_id", conversationUuid)
    .is("deleted_at", null)
    .lte("sent_at", pivotSentAt) // includes the pivot row itself
    /* Same (sent_at, id) total order as the older-paging cursor — this band
       can seed it too (deep-link opens page upward from here). */
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(window);
  const newer = sb
    .from("messages")
    .select(THREAD_MESSAGE_COLS)
    .eq("conversation_id", conversationUuid)
    .is("deleted_at", null)
    .gt("sent_at", pivotSentAt)
    .order("sent_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(window);
  const [olderRes, newerRes] = await Promise.all([
    signal ? older.abortSignal(signal) : older,
    signal ? newer.abortSignal(signal) : newer,
  ]);
  if (olderRes.error) throw olderRes.error;
  if (newerRes.error) throw newerRes.error;
  const rows = [...(olderRes.data ?? []), ...(newerRes.data ?? [])];
  return rows.map((r: unknown) => rowToMessage(r as unknown as MessageRow));
}

/* ─── v3 hover actions — star + comment delete (2026-07-06) ───
   Direct column updates on public.messages, keyed by uuid (the UI Message
   carries it as `uuid`; optimistic/seed rows without one can't persist these
   states and the callers guard that honestly). Errors are RETURNED, never
   swallowed — the caller only patches local state + toasts success when the
   write really landed (CONTRACT FORB-5/6). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Resolve a UI message id (uuid or legacy) to the row's uuid. Fresh local
    rows persist async with legacy_id = the UI id, so this also answers "has
    it persisted yet?" — null = not yet in Supabase. */
export async function resolveMessageUuid(idOrLegacy: string): Promise<string | null> {
  if (UUID_RE.test(idOrLegacy)) return idOrLegacy;
  const { data, error } = await supabase()
    .from("messages")
    .select("id")
    .eq("legacy_id", idOrLegacy)
    .maybeSingle();
  if (error) return null;
  return (data?.id as string | undefined) ?? null;
}

/* All three writers verify the write actually TOUCHED a row (.select) —
   an RLS-hidden row updates 0 rows with NO error, and a success toast on a
   0-row write is exactly the silent-fake the contract forbids (FORB-5). */
async function updateMessageByKey(
  idOrLegacy: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  let q = supabase().from("messages").update(payload);
  q = UUID_RE.test(idOrLegacy) ? q.eq("id", idOrLegacy) : q.eq("legacy_id", idOrLegacy);
  const { data, error } = await q.select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0)
    return { ok: false, error: "the message isn't saved (or isn't yours) — nothing changed" };
  return { ok: true };
}

export async function setMessageStar(
  messageKey: string,
  star: { starredAt: string; starredBy: string | null } | null,
): Promise<{ ok: boolean; error?: string }> {
  return updateMessageByKey(
    messageKey,
    star
      ? { starred_at: star.starredAt, starred_by: star.starredBy }
      : { starred_at: null, starred_by: null },
  );
}

/** Soft-delete an INTERNAL TEAM COMMENT. The DB trigger
    (messages_guard_soft_delete) rejects this for any client/channel row, so
    even a buggy caller can't delete business record — surface that error. */
export async function softDeleteComment(
  messageKey: string,
  deletedBy: string | null,
): Promise<{ ok: boolean; error?: string }> {
  return updateMessageByKey(messageKey, {
    deleted_at: new Date().toISOString(),
    deleted_by: deletedBy,
  });
}

/** Undo a comment soft-delete (the toast's Undo within its window). */
export async function restoreComment(
  messageKey: string,
): Promise<{ ok: boolean; error?: string }> {
  return updateMessageByKey(messageKey, { deleted_at: null, deleted_by: null });
}

/** Raw attachments[] for one message, resolved by its uuid OR legacy_id.
 *  Used by the movement→PI attachment copier (G3): a draft PI carries the
 *  source message's originMessageId, and we copy that message's stored files
 *  (email-attachments) onto the purchase doc. Returns [] when the message
 *  or its attachments are absent — never throws for a missing message. */
export async function fetchMessageAttachments(messageId: string): Promise<unknown[]> {
  if (!messageId) return [];
  /* `messages.id` is uuid; comparing it to a NON-uuid legacy id errors the whole
     query ("invalid input syntax for type uuid") before the legacy_id branch can
     match (Codex P2, 2026-07-02). So only include the id-column branch when the
     value is a real uuid; otherwise resolve by legacy_id alone (text column). */
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId);
  let q = supabase().from("messages").select("attachments");
  q = isUuid ? q.or(`id.eq.${messageId},legacy_id.eq.${messageId}`) : q.eq("legacy_id", messageId);
  const { data, error } = await q.limit(1).maybeSingle();
  if (error) throw error;
  const atts = (data as { attachments?: unknown[] } | null)?.attachments;
  return Array.isArray(atts) ? atts : [];
}

/** Batch variant of fetchMessageAttachments — attachments[] for MANY messages
 *  in one query (two at most: uuid ids and legacy ids read different columns).
 *  Returns a Map keyed by BOTH the uuid and the legacy_id, so a caller holding
 *  either id form resolves in place. Replaces the boot N+1 where a reconcile
 *  loop fetched attachments one message at a time (40+ requests on every app
 *  open — 2026-07-10 mount-storm audit). Never throws for missing rows. */
export async function fetchMessageAttachmentsMap(
  messageIds: string[],
): Promise<Map<string, unknown[]>> {
  const out = new Map<string, unknown[]>();
  const ids = Array.from(new Set(messageIds.filter(Boolean)));
  if (ids.length === 0) return out;
  const isUuid = (v: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const uuids = ids.filter(isUuid);
  const legacyIds = ids.filter((v) => !isUuid(v));
  const absorb = (data: unknown) => {
    for (const r of (data ?? []) as Array<{
      id?: string;
      legacy_id?: string;
      attachments?: unknown[];
    }>) {
      const atts = Array.isArray(r.attachments) ? r.attachments : [];
      if (r.id) out.set(r.id, atts);
      if (r.legacy_id) out.set(r.legacy_id, atts);
    }
  };
  const runs: Promise<void>[] = [];
  if (uuids.length) {
    runs.push(
      (async () => {
        const { data, error } = await supabase()
          .from("messages")
          .select("id, legacy_id, attachments")
          .in("id", uuids);
        if (error) throw error;
        absorb(data);
      })(),
    );
    /* A uuid-shaped input may live in the text `legacy_id` column, not `id` —
       so search there too, mirroring the single-message helper's
       `id.eq OR legacy_id.eq` for uuid values. absorb() keys by both columns,
       so a row matched by either query resolves; no double-count. Without this
       the batch would silently omit that row's attachments (Codex/Claude P2). */
    runs.push(
      (async () => {
        const { data, error } = await supabase()
          .from("messages")
          .select("id, legacy_id, attachments")
          .in("legacy_id", uuids);
        if (error) throw error;
        absorb(data);
      })(),
    );
  }
  if (legacyIds.length) {
    runs.push(
      (async () => {
        const { data, error } = await supabase()
          .from("messages")
          .select("id, legacy_id, attachments")
          .in("legacy_id", legacyIds);
        if (error) throw error;
        absorb(data);
      })(),
    );
  }
  await Promise.all(runs);
  return out;
}

export async function fetchAllMessages(limit = 500): Promise<LegacyMessage[]> {
  const { data, error } = await supabase()
    .from("messages")
    .select("*")
    .is("deleted_at", null)
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToMessage(r as MessageRow));
}

/* Narrow read for the "Needs filing" tray (useLiveInboundFiles). The filing
   projection (projectMessagesToFileItems) only needs INBOUND messages' metadata
   + attachments — never the email body. fetchAllMessages(800) select-* pulled
   `body` + `body_html` (full HTML mail) + `ai_extract` for every one of 800
   rows: a multi-MB boot read on the inbox landing that starved the code-split
   section chunks on slow links. This selects ONLY the columns the projection
   reads and filters to inbound at the DB, cutting the payload to a fraction. */
type InboundAttachmentRow = {
  id: string;
  legacy_id: string | null;
  conversation_id: string;
  data: Record<string, unknown> | null;
  channel: string | null;
  direction: string | null;
  sender_handle: string | null;
  sender_name: string | null;
  sent_at: string | null;
  created_at: string | null;
  attachments: unknown[] | null;
};

export async function fetchInboundAttachmentMessages(
  limit = 500,
): Promise<ProjectableMessage[]> {
  const { data, error } = await supabase()
    .from("messages")
    .select(
      "id, legacy_id, conversation_id, data, channel, direction, sender_handle, sender_name, sent_at, created_at, attachments",
    )
    .eq("direction", "in")
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: unknown) => {
    const row = r as InboundAttachmentRow;
    const blob = (row.data ?? {}) as Record<string, unknown>;
    /* Mirror rowToMessage exactly for the fields the projection reads:
       id = legacy_id ?? uuid; conversationId = data.conversationId ?? column. */
    return {
      id: (row.legacy_id ?? row.id) as string,
      conversationId: (blob.conversationId as string | undefined) ?? row.conversation_id,
      direction: row.direction ?? undefined,
      channel: row.channel ?? undefined,
      senderHandle: row.sender_handle,
      senderName: row.sender_name,
      sentAt: row.sent_at,
      createdAt: row.created_at,
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
    } satisfies ProjectableMessage;
  });
}

/* PostgrestError's message/code/details/hint are non-enumerable, so a bare
   console.error(err) prints `{}`. Wrap into a plain Error carrying the
   readable parts so the fire-and-forget `.catch` upstream (DeskStore's
   append-message mirror) logs something actionable instead of an empty
   object — which is exactly what hid the team-note check-constraint
   rejection for so long. */
function readableSupabaseError(
  where: string,
  id: string | number | null | undefined,
  error: { message?: string; code?: string; details?: string; hint?: string },
): Error {
  const detail = [error.message, error.code, error.details, error.hint]
    .filter(Boolean)
    .join(" · ");
  return new Error(`${where}(${id ?? "?"}): ${detail || "unknown supabase error"}`);
}

export async function upsertConversation(
  c: LegacyConversation,
  /* Self-echo suppression (round 2 — the diff-mirror path). DeskStore applies
     every conversation change to local state (UPDATE_CONVERSATION) BEFORE it
     calls this, so the row's realtime UPDATE echo needs no page-0 refetch —
     register it as self. Before this, that echo read as FOREIGN and drove a full
     page-0 select* + the 200-row loadRecent + counts on every non-worker chat
     open. `bucketMoving` is computed by the caller from prev-vs-next
     (conversationUpsertMovesBucket) so a chat-open mirror (unreadCount /
     lastReadAt only) skips the counts refresh too, while a state/tag/category/
     standing/owes change still refreshes the chips. Omitted → possibly
     bucket-moving (safe). registerSelfEcho:false opts a non-optimistic caller
     out (mirrors patchConversationFields). */
  opts: { registerSelfEcho?: boolean; bucketMoving?: boolean } = {},
): Promise<void> {
  /* Worker-created conversations (inbound from email / WhatsApp via
     sprks-worker) are owned by the worker's service-role client. The
     `data.autoCreatedByWorker` flag (set in inboundWriter.resolveConversation)
     rides into the UI via rowToConversation's `...base` spread.
     When DeskStore's diff effect sees a new conversation in state and
     tries to upsert it, the anon-role write is silently rejected by
     RLS — surfacing as an empty `{}` console error every time a fresh
     inbound lands. Skip here: the worker owns the row, the UI never
     needed to write it back. UI mutations on these rows still flow
     through narrower helpers (markConversationRead, updateConversation
     status fields) that target individual columns. */
  if ((c as { autoCreatedByWorker?: unknown }).autoCreatedByWorker === true) {
    return;
  }
  const row = conversationToRow(c);
  /* The registry keys on the row's uuid (the `id` column the realtime event
     carries). A persisted row holds it on `.uuid` (rowToConversation); a
     genuinely-new UI-origin conversation has none yet — its echo is an INSERT
     that MUST surface, so it is never registered. Registered BEFORE the write so
     a fast realtime echo that arrives before this await resolves is still
     classified self. */
  const convUuid =
    typeof (c as { uuid?: unknown }).uuid === "string" && (c as { uuid: string }).uuid
      ? (c as { uuid: string }).uuid
      : null;
  const registered = convUuid !== null && opts.registerSelfEcho !== false;
  if (registered) registerSelfWrite(convUuid as string, opts.bucketMoving ?? true);
  const { error } = await supabase()
    .from("conversations")
    .upsert(row, { onConflict: "legacy_id" });
  if (error) {
    /* No echo arrives for a failed / no-op write — drop the registration so it
       can't suppress a genuinely foreign write to this row inside the TTL. */
    if (registered) clearSelfWrite(convUuid as string);
    /* A 23505 (unique violation) on the thread_key OR brand_key index means a
       row with this identity already exists — the worker owns it; this FE
       object just wasn't flagged autoCreatedByWorker. The onConflict here is
       legacy_id, so a same-key / different-legacy_id worker row isn't
       matched and the insert collides. The "ensure it's persisted" goal is
       already met, so this is a no-op, NOT an error worth surfacing (it was
       spamming the dev overlay on every bootstrap). Real errors still throw. */
    if (
      error.code === "23505" &&
      /thread_key|brand_key/.test(`${error.message} ${error.details ?? ""}`)
    ) {
      return;
    }
    /* PostgrestError's `message` / `code` / `details` / `hint` are
       non-enumerable, so `console.error(err)` prints `{}`. Re-throw a
       plain Error with the readable parts so the catch upstream gets
       something it can actually log. */
    const detail = [error.message, error.code, error.details, error.hint]
      .filter(Boolean)
      .join(" · ");
    throw new Error(`upsertConversation(${c?.id ?? "?"}): ${detail || "unknown supabase error"}`);
  }
}

/** The persisted identity of a conversation, resolved by ensureConversation.
    Two ids because the app keys conversations two ways:
    - `uuid`  — the Supabase primary key. messages.conversation_id is a uuid
                FK, so appendMessage writes under this.
    - `key`   — the conversation's DISPLAY id (`legacy_id ?? uuid`), i.e. the
                same value as `conversation.id` in the UI. pending_messages
                .conversation_id is a TEXT column that stores this form, and
                usePendingStatusMap reads status by it — so an outbound enqueue
                must use `key` (not the raw uuid) to land where the thread
                reads its send-status, matching the existing-thread branch in
                ForwardToBuyerDialog. */
export interface EnsuredConversation {
  uuid: string;
  key: string;
}

/** Ensure a conversation exists in Supabase; return its uuid + display key.
    Accepts either a legacy_id string (lookup-only — throws if not
    found) or a full LegacyConversation object (upserts and returns
    the resulting ids). Used by appendMessage (uuid) and the forward path
    (key) so callers don't have to chain the upsert then message flow
    themselves. */
export async function ensureConversation(
  conversationOrLegacy: string | LegacyConversation,
): Promise<EnsuredConversation> {
  if (typeof conversationOrLegacy === "string") {
    const { data, error } = await supabase()
      .from("conversations")
      .select("id")
      .eq("legacy_id", conversationOrLegacy)
      .maybeSingle();
    if (error) throw error;
    if (!data?.id) {
      throw new Error(`Conversation not found: ${conversationOrLegacy}`);
    }
    // Looked up BY legacy_id, so the input string IS the display key.
    return { uuid: data.id as string, key: conversationOrLegacy };
  }
  /* Already-persisted conversations (worker-created inbound, or any row
     we've mirrored before) carry their Supabase uuid on `.uuid` via
     rowToConversation. Use it directly — no write. This keeps team-note
     persistence from depending on a conversation upsert succeeding, and
     avoids churning a worker-owned row on every single message append. */
  const knownUuid = (conversationOrLegacy as { uuid?: unknown }).uuid;
  if (typeof knownUuid === "string" && knownUuid) {
    /* `.id` is already the display id (legacy_id ?? uuid) via rowToConversation;
       fall back to the uuid if a caller passed an object without it. */
    const displayId =
      typeof conversationOrLegacy.id === "string" && conversationOrLegacy.id
        ? conversationOrLegacy.id
        : knownUuid;
    return { uuid: knownUuid, key: displayId };
  }
  /* No uuid in hand — look it up by legacy_id before writing, so a
     conversation that exists server-side (but whose in-memory copy lost
     its uuid) still resolves without a redundant upsert. */
  const legacyId =
    typeof conversationOrLegacy.id === "string" ? conversationOrLegacy.id : null;
  if (legacyId) {
    const { data: found, error: lookupErr } = await supabase()
      .from("conversations")
      .select("id")
      .eq("legacy_id", legacyId)
      .maybeSingle();
    if (lookupErr) throw readableSupabaseError("ensureConversation lookup", legacyId, lookupErr);
    // Found by legacy_id → that legacy_id is the display key.
    if (found?.id) return { uuid: found.id as string, key: legacyId };
  }
  /* Genuinely new (UI-origin) conversation — create it. */
  const row = conversationToRow(conversationOrLegacy);
  const { data, error } = await supabase()
    .from("conversations")
    .upsert(row, { onConflict: "legacy_id" })
    .select("id")
    .single();
  if (error) {
    /* A 23505 on the brand_key OR thread_key unique index means a row with
       this identity already exists — typically the worker's own row for this
       number/address (the contact messaged inbound before, possibly as an
       unlinked thread the operator can't see, so the caller's contact-keyed
       lookup didn't find it). The onConflict here is legacy_id, so that
       worker row (different legacy_id) isn't matched and the insert collides.
       Reusing it IS the correct dedup outcome — resolve that row by its
       identity key and return its ids, so the action (e.g. a forward-to-
       buyer) lands on the real thread instead of failing. Resolution order
       mirrors the worker's resolveConversation: brand_key first (the identity
       index for whatsapp/email — a brand-scoped insert can collide with a
       BACKFILLED legacy row whose 2-segment thread_key doesn't equal ours, so
       a thread_key lookup would miss it), then thread_key (voice + legacy
       shapes). The `key` returned is the winning row's OWN display id (its
       legacy_id ?? uuid), NOT this call's `row.legacy_id` — that one was
       never persisted (the upsert collided), so queueing under it would miss
       the operator's conversation keys and the pending_messages RLS would
       reject it. */
    if (
      error.code === "23505" &&
      /thread_key|brand_key/.test(`${error.message} ${error.details ?? ""}`)
    ) {
      const resolveBy = async (col: "brand_key" | "thread_key", key: string) => {
        const { data: existing, error: lookupErr } = await supabase()
          .from("conversations")
          .select("id, legacy_id, entity")
          .eq(col, key)
          .maybeSingle();
        if (lookupErr || !existing?.id) return null;
        return existing as { id: string; legacy_id: string | null; entity: string | null };
      };
      const ex =
        (typeof row.brand_key === "string"
          ? await resolveBy("brand_key", row.brand_key)
          : null) ??
        (typeof row.thread_key === "string"
          ? await resolveBy("thread_key", row.thread_key)
          : null);
      /* The keys are GLOBALLY unique, so a thread_key collision can still be
         another ENTITY's thread for the same handle (a legacy 2-segment key
         carries no brand). Only reuse the row when its entity matches the one
         this conversation is for — otherwise the forward would be filed under
         the wrong brand/book. A cross-entity collision falls through and fails
         closed (the pre-fix behaviour): safe, never mis-attributed. A
         brand_key match implies the entity matches (I8), but the check is
         kept unconditional — one rule, no special case to rot. */
      if (ex && ex.entity === (row.entity as string | undefined)) {
        return { uuid: ex.id, key: ex.legacy_id ?? ex.id };
      }
    }
    throw readableSupabaseError("ensureConversation upsert", legacyId, error);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const newUuid = (data as any).id as string;
  /* Freshly created under our own legacy_id → that legacy_id is the display
     key (falls back to the uuid for a legacy-less row). */
  const newLegacy = typeof row.legacy_id === "string" && row.legacy_id ? row.legacy_id : null;
  return { uuid: newUuid, key: newLegacy ?? newUuid };
}

/** Insert a new message. The second arg can be the parent conversation's
    uuid OR a full LegacyConversation object — the repo upserts the
    parent (idempotent on legacy_id) if needed, then inserts the message
    with the resolved uuid. */
export async function appendMessage(
  m: LegacyMessage,
  parentConversation: string | LegacyConversation,
): Promise<void> {
  const { uuid: convUuid } = await ensureConversation(parentConversation);
  const row = messageToRow(m, convUuid);
  const { error } = await supabase().from("messages").insert(row);
  if (error) throw readableSupabaseError("appendMessage", m?.id, error);
}

/** Send-later: the exact messages-table row THIS client would have written
 *  for the message — minus the time/delivery stamps. It rides the queue row
 *  as metadata.visible_payload; the WORKER inserts it at dispatch with
 *  sent_at = the real send moment (+ external_id for echo-listener dedup).
 *  Nothing enters public.messages until the send truly happens, so
 *  previews / answered-counters / matchers can never see an unsent reply.
 *  Ensures the parent conversation exists first (same as appendMessage) so
 *  the payload carries a valid conversation uuid. */
export async function buildScheduledVisiblePayload(
  m: LegacyMessage,
  parentConversation: string | LegacyConversation,
): Promise<Record<string, unknown>> {
  const { uuid: convUuid } = await ensureConversation(parentConversation);
  const row = messageToRow(m, convUuid);
  /* The worker stamps dispatch reality; compose-time values would lie. */
  delete row.sent_at;
  delete row.delivered_at;
  delete row.read_at;
  delete row.external_id;
  /* #6 — de-bloat the payload. messageToRow embeds attachments TWICE: the
     top-level `attachments` column (what the thread renderer reads back) AND a
     second full copy inside `data: m` (the legacy whole-message mirror; nothing
     reads data.attachments for rendering — fetchAllMessages selects the column).
     Composer attachments are base64 data-URLs, so a photo reply would otherwise
     write multi-MB base64 twice into pending_messages.metadata.visible_payload
     — a hot jsonb re-fetched on every realtime pending event and pushed through
     WAL/realtime on each status flip (Supabase silently DROPS oversize change
     events, so the claim→sent UPDATE could then never reach subscribers). Drop
     the redundant nested copy; the worker still inserts the top-level column. */
  if (row.data && typeof row.data === "object" && !Array.isArray(row.data)) {
    const d = row.data as Record<string, unknown>;
    if (Array.isArray(d.attachments) && d.attachments.length > 0) {
      row.data = { ...d, attachments: [] };
    }
  }
  return row;
}

/* ═══ Self-echo suppression registry ═══════════════════════════════════════
   A UI-initiated conversations UPDATE (mark-read, snooze, archive, assign,
   category move, star, …) bounces straight back to THIS tab over the unfiltered
   `conversations` realtime channel. Every such echo used to drive a full page-0
   refetch (`conversations select *`, ~460KB) + a bucket-counts refresh — on
   EVERY chat open. But the UI already applied the change optimistically to the
   local store, so that refetch is pure waste.

   Each self-write stamps its conversation uuid here right after a successful
   write; the realtime consumer (useInboxList's coalescer) asks
   consumeSelfWriteEcho() whether an incoming UPDATE is one of ours. When a
   coalesced batch is ONLY our own echoes it skips the refetch (local state is
   already right); a bucket-MOVING self-write additionally refreshes the cheap
   counts RPC so the pile chips stay honest while still skipping page-0.

   Consume-on-match (not pure-TTL): the entry is removed the instant its echo is
   seen, so any LATER foreign write to that same row refetches correctly, and a
   misclassified pre-echo foreign event still self-heals (our own echo then reads
   as foreign → full refetch → picks up everything). The 10s TTL is only a
   backstop for an echo that never arrives (write failed / RLS hid it). Per-tab
   by construction: another operator's / tab's write carries no local
   registration here → reads as foreign → refetch. Invariant mirrored in
   src/logic/desk/useInboxList.ts (the coalescer). Register ONLY writes the UI
   applies optimistically to local state — a non-optimistic write (e.g.
   moveSnoozeForScheduledSend on an unloaded thread) must NOT register, or the
   list would skip the refetch that would have surfaced it.

   Single CONSUMING reader by design: consumeSelfWriteEcho CONSUMES, so exactly
   ONE subscriber may consume (useInboxList's coalescer). DeskStore's 200-row
   loadRecent is the sanctioned SECOND reader via peekSelfWriteEcho — a
   non-consuming classification at event-arrival time (arrival always precedes
   both 1.5s flushes, so peek-then-consume ordering holds). SalesDashboard still
   always refetches (out of the inbox hot path). Don't add another CONSUMING
   caller — the first read would win and the second would see a foreign event.

   Known bounded race (accepted): a FOREIGN write to a row landing in the same
   debounce window as our own not-yet-consumed self-write peeks as "self" in
   DeskStore, so its 200-row convenience window skips one refresh. DeskStore
   catches up on the next any-event. useInboxList (the list itself) does NOT share
   this gap: it consumes ONE echo per UPDATE event, so a second UPDATE for the
   same row in the window finds no registration and forces the full refetch. Scope
   of the DeskStore gap: the cross-surface top-200 cache only, one event, rare
   double-writer timing. */
const SELF_WRITE_TTL_MS = 10_000;
type SelfWriteEntry = { at: number; bucketMoving: boolean };
const selfWriteRegistry = new Map<string, SelfWriteEntry>();

/** Stamp a UI-initiated conversation write so its realtime echo is recognised
 *  as self and doesn't trigger a redundant page-0 refetch. `bucketMoving` = the
 *  write changed a field bucketOfRow/effectiveCategory reads (state, tags,
 *  category, categoryConfirmed, senderStanding, owes), so the consumer must
 *  still refresh the counts chips even though page-0 is skipped. */
export function registerSelfWrite(conversationUuid: string, bucketMoving: boolean): void {
  if (!conversationUuid) return;
  const existing = selfWriteRegistry.get(conversationUuid);
  /* OR the flag: if any write in the window moved the row's bucket, the echo
     batch must refresh counts even if a later same-row write (e.g. a mark-read
     after a snooze) didn't. Newest write governs the TTL. */
  selfWriteRegistry.set(conversationUuid, {
    at: Date.now(),
    bucketMoving: bucketMoving || (existing?.bucketMoving ?? false),
  });
}

/** Classify + CONSUME a realtime UPDATE's conversation id. Returns whether it
 *  was one of our own recent writes and, if so, whether that write moved the
 *  row's bucket (→ the consumer refreshes counts). Consuming on match means a
 *  later foreign write to the same row is correctly seen as foreign. */
export function consumeSelfWriteEcho(id: string | null | undefined): {
  echo: boolean;
  bucketMoving: boolean;
} {
  if (!id) return { echo: false, bucketMoving: false };
  const entry = selfWriteRegistry.get(id);
  if (!entry) return { echo: false, bucketMoving: false };
  selfWriteRegistry.delete(id);
  /* Expired backstop — treat a stale registration as foreign so a genuinely new
     change isn't wrongly suppressed. */
  if (Date.now() - entry.at > SELF_WRITE_TTL_MS) return { echo: false, bucketMoving: false };
  return { echo: true, bucketMoving: entry.bucketMoving };
}

/** NON-consuming variant for the sanctioned second reader (DeskStore's
 *  loadRecent debounce — see the block comment above). Classifies an UPDATE's
 *  conversation id at event-ARRIVAL time without touching the entry, so the
 *  consuming reader (useInboxList) still sees it at its own flush. Never
 *  deletes — not even expired entries (cleanup belongs to the consumer). */
export function peekSelfWriteEcho(id: string | null | undefined): {
  echo: boolean;
  bucketMoving: boolean;
} {
  if (!id) return { echo: false, bucketMoving: false };
  const entry = selfWriteRegistry.get(id);
  if (!entry || Date.now() - entry.at > SELF_WRITE_TTL_MS) {
    return { echo: false, bucketMoving: false };
  }
  return { echo: true, bucketMoving: entry.bucketMoving };
}

/** Drop a registration WITHOUT classifying it. A write registered BEFORE it ran
 *  (upsertConversation) that then failed / no-op'd fires NO realtime echo, so its
 *  entry must be cleared — otherwise it would wrongly suppress a genuinely
 *  foreign write to the same row inside the 10s TTL. */
function clearSelfWrite(conversationUuid: string): void {
  if (conversationUuid) selfWriteRegistry.delete(conversationUuid);
}

/** The realtime descriptor subscribeToConversations hands its consumer: the
 *  change kind + the row's uuid, so an UPDATE can be matched against the
 *  self-write registry. Absent (undefined) on a reconnect catch-up / mode flip
 *  — the consumer treats that as "must refetch". */
export type ConversationChangeEvent = {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  id: string | null;
};

/* Does a patchConversationFields patch touch a field bucketOfRow /
   effectiveCategory reads? Those are: state + snoozed_until (snooze / close /
   reopen), tags (noise), category + categoryConfirmed (promote / demote /
   spam), senderStanding (known-sender gate), owes (ball-in-court). A move needs
   the counts refreshed even when page-0 is skipped; everything else (assign,
   star, aiDraft, releaseTrust, merge, aiProposalActions, promo-unmute) leaves
   the seven buckets untouched. Mirrored in migration 20260724090000 —
   change BOTH. */
const BUCKET_FIELDS_COLUMNS = new Set(["state", "snoozed_until", "tags"]);
const BUCKET_FIELDS_DATA = new Set([
  "state",
  "tags",
  "category",
  "categoryConfirmed",
  "senderStanding",
  "owes",
]);
function patchMovesBucket(patch: {
  columns?: Record<string, unknown>;
  data?: Record<string, unknown>;
}): boolean {
  for (const k of Object.keys(patch.columns ?? {})) if (BUCKET_FIELDS_COLUMNS.has(k)) return true;
  for (const k of Object.keys(patch.data ?? {})) if (BUCKET_FIELDS_DATA.has(k)) return true;
  return false;
}

/** Did a WHOLE-conversation diff-mirror upsert move the row's bucket? The
 *  diff-mirror (DeskStore) writes the full object, so patchMovesBucket's
 *  patch-shape can't classify it — this compares prev-vs-next on exactly the
 *  fields getConversationBucket / bucketOfRow read (state, snoozeUntil, tags,
 *  verdict, category, categoryConfirmed, owes, senderStanding.value). A
 *  chat-open mirror (only unreadCount / lastReadAt changed) reads as
 *  non-bucket-moving → the echo skips the counts refresh too; a real
 *  state/tag/category/standing/owes change still refreshes the chips. No prev
 *  baseline (a row appearing fresh in local state) → assume it could have moved
 *  (safe: refresh counts). Pure + exported for unit tests. */
export function conversationUpsertMovesBucket(
  prev: Record<string, unknown> | undefined | null,
  next: Record<string, unknown>,
): boolean {
  if (!prev) return true;
  const scalar = ["state", "snoozeUntil", "verdict", "category", "categoryConfirmed", "owes"];
  for (const k of scalar) if (prev[k] !== next[k]) return true;
  const pt = Array.isArray(prev.tags) ? (prev.tags as unknown[]) : [];
  const nt = Array.isArray(next.tags) ? (next.tags as unknown[]) : [];
  if (pt.length !== nt.length || pt.some((t, i) => t !== nt[i])) return true;
  const pv = (prev.senderStanding as { value?: unknown } | null | undefined)?.value ?? null;
  const nv = (next.senderStanding as { value?: unknown } | null | undefined)?.value ?? null;
  return pv !== nv;
}

export async function markConversationRead(conversationUuid: string): Promise<void> {
  const { error } = await supabase()
    .from("conversations")
    .update({ unread_count: 0 })
    .eq("id", conversationUuid);
  if (error) throw error;
  /* Read state doesn't drive bucketOfRow and unread_count is not one of the
     bucket counts, so this self-echo is non-bucket-moving → the consumer skips
     BOTH page-0 and the counts refetch. The UI zeroed unreadCount locally on
     open, so nothing on screen goes stale. This is the hot path — mark-read
     fires on EVERY chat open, so its echo is the loop this whole mechanism
     kills. */
  registerSelfWrite(conversationUuid, false);
}

/** Generic NARROW write-through for a single conversation, by uuid. This is the
    one helper that closes the inbox "operator action silently doesn't save"
    class: snooze / assign / merge / category-move / decline (and star) all only
    dispatched a local store patch and leaned on the whole-object upsert
    diff-mirror to persist — but that mirror early-returns on worker-created
    inbound rows (`data.autoCreatedByWorker === true`), which is 99% of the inbox.
    So the change never reached Supabase. This targets the ONE row by uuid and
    lands on those worker-owned rows too.

    - `patch.columns` → applied straight onto real table columns (e.g. snooze's
      `state` + `snoozed_until`).
    - `patch.data` → SHALLOW-merged into the existing `data` jsonb (read it first,
      spread the current keys, overlay the patch keys) so the worker's other data
      keys — autoCreatedByWorker, primaryChannel, thread metadata, ai fields —
      all survive. Only the keys in `patch.data` change.
    Both are written in ONE `.update(...).eq("id", uuid)`. The `data` read is
    skipped when only `columns` are supplied. */
export async function patchConversationFields(
  conversationUuid: string,
  patch: { columns?: Record<string, unknown>; data?: Record<string, unknown> },
  /* Self-echo suppression. Every DeskStore caller applies this patch
     optimistically to local state first (UPDATE_CONVERSATION), so its realtime
     echo needs no page-0 refetch → registered by default. A caller with NO
     optimistic local apply (moveSnoozeForScheduledSend on an unloaded thread)
     passes registerSelfEcho:false so its echo refetches as a foreign change. */
  opts: { registerSelfEcho?: boolean } = {},
): Promise<void> {
  const sb = supabase();
  const update: Record<string, unknown> = { ...(patch.columns ?? {}) };
  if (patch.data) {
    const { data: row, error: readErr } = await sb
      .from("conversations")
      .select("data")
      .eq("id", conversationUuid)
      .maybeSingle();
    if (readErr)
      throw readableSupabaseError("patchConversationFields read", conversationUuid, readErr);
    const prev = (row?.data as Record<string, unknown> | null) ?? {};
    update.data = { ...prev, ...patch.data };
  }
  if (Object.keys(update).length === 0) return;
  const { error } = await sb.from("conversations").update(update).eq("id", conversationUuid);
  if (error)
    throw readableSupabaseError("patchConversationFields write", conversationUuid, error);
  /* Registered AFTER a successful write (a failed / no-op write never suppresses
     a real refresh). bucketMoving is derived from the patch so a snooze / move /
     category change still refreshes the counts chips while skipping page-0. */
  if (opts.registerSelfEcho !== false) {
    registerSelfWrite(conversationUuid, patchMovesBucket(patch));
  }
}

/** Auto-stamp the derived sender standing onto a conversation — CONDITIONAL,
 *  mirroring moveSnoozeForScheduledSend's guarded-write pattern. The UPDATE's
 *  WHERE clause requires data.senderStanding.origin to be absent or "auto",
 *  so a human flip that lands between our read and our write survives (the
 *  stale auto write then matches 0 rows instead of clobbering it) — the spar's
 *  race finding, 2026-07-08. Also idempotent: no write at all when the stored
 *  auto value already matches (FORB-3 / AC-1). Never called with value "new"
 *  (the caller gates that — absence IS "new", so stamping it would be churn).
 *  Returns true when a row was actually written. */
export async function stampSenderStandingAuto(
  conversationUuid: string,
  standing: SenderStanding,
): Promise<boolean> {
  const sb = supabase();
  const { data: row, error: readErr } = await sb
    .from("conversations")
    .select("data")
    .eq("id", conversationUuid)
    .maybeSingle();
  if (readErr)
    throw readableSupabaseError("stampSenderStandingAuto read", conversationUuid, readErr);
  const prev = (row?.data as Record<string, unknown> | null) ?? {};
  const prevStanding = prev.senderStanding as Partial<SenderStanding> | undefined;
  if (prevStanding?.origin === "human") return false;
  if (prevStanding?.origin === "auto" && prevStanding?.value === standing.value) return false;
  const { data: updated, error } = await sb
    .from("conversations")
    .update({ data: { ...prev, senderStanding: standing } })
    .eq("id", conversationUuid)
    .or("data->senderStanding->>origin.is.null,data->senderStanding->>origin.neq.human")
    .select("id");
  if (error)
    throw readableSupabaseError("stampSenderStandingAuto write", conversationUuid, error);
  const wrote = (updated ?? []).length > 0;
  /* senderStanding gates the industry_outreach/bs_lookalike noise arm →
     bucket-moving. Register only when a row was actually written: a guarded-out
     no-op (0 rows — a human flip won the race) fires NO realtime echo, and the
     caller reverts its optimistic dispatch, so registering it would wrongly
     suppress the echo that delivers the winning value. */
  if (wrote) registerSelfWrite(conversationUuid, true);
  return wrote;
}

/** Move (or clear) the conversation snooze a scheduled send parked, addressed
 *  by the pending row's `conversation_id` — which is the conversation's
 *  legacy_id (browser-enqueued sends) or its uuid (server path). Used by the
 *  Outbound queue panel's Cancel / Send now / Change time when the conversation
 *  ISN'T loaded in the local DeskStore, so the optimistic in-store snooze path
 *  can't run and the thread would otherwise stay asleep until a now-dead wake.
 *
 *  CONDITIONAL — it only touches the row while it is STILL snoozed to exactly
 *  the wake this send set (`expectedWakeIso`); a manual snooze the operator
 *  applied afterwards is never clobbered. `newWakeIso = null` reopens the
 *  thread (Cancel / immediate Send now); a timestamp re-parks it (Change time,
 *  or Send now with a follow-up chase). Writes the same `state` +
 *  `snoozed_until` columns AND the `data` jsonb mirror that snoozeConversation
 *  does (via patchConversationFields), so the server bucketer and the
 *  Mine/page fetch both see it. No-op — never throws — when the conversation
 *  can't be resolved or has already moved on. */
export async function moveSnoozeForScheduledSend(
  convKey: string,
  expectedWakeIso: string,
  newWakeIso: string | null,
): Promise<void> {
  try {
    const sb = supabase();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(convKey);
    const { data: conv, error } = await sb
      .from("conversations")
      .select("id, state, snoozed_until")
      .eq(isUuid ? "id" : "legacy_id", convKey)
      .maybeSingle();
    if (error || !conv) return;
    const row = conv as { id: string; state: string | null; snoozed_until: string | null };
    /* Compare by INSTANT, not raw string: snoozed_until comes back as a Postgres
       timestamptz ("2026-07-08 17:58:12.956+00") which never string-equals the
       JS ISO wake ("2026-07-08T17:58:12.956Z") for the same moment — a raw
       compare would always miss and leave the thread asleep. */
    if (row.state !== "snoozed" || !row.snoozed_until) return;
    const cur = new Date(row.snoozed_until).getTime();
    const want = new Date(expectedWakeIso).getTime();
    if (!Number.isFinite(cur) || !Number.isFinite(want) || cur !== want) return;
    await patchConversationFields(
      row.id,
      {
        columns: newWakeIso
          ? { state: "snoozed", snoozed_until: newWakeIso }
          : { state: "active", snoozed_until: null },
        data: newWakeIso
          ? { state: "snoozed", snoozeUntil: newWakeIso }
          : { state: "active", snoozeUntil: null },
      },
      /* This runs only when the conversation is NOT loaded in DeskStore (the
         caller already handled the loaded case optimistically), so there is no
         local state to keep in sync — let the echo refetch as foreign so the
         reopened / re-parked thread actually surfaces in the list. */
      { registerSelfEcho: false },
    );
  } catch (err) {
    console.error("[inboxRepo] moveSnoozeForScheduledSend failed", err);
  }
}

/* ─── "Assign all chats on my own WhatsApp line to me" ─────────────────────
   Two no-arg, per-caller RPCs. ALL ownership resolution is server-side
   (migration 0119): a "personal" integration_connection owned by the caller
   (matched in BOTH the operator-id and auth-uuid space — that column is written
   in either), joined to each conversation's worker-stamped credential_id. The
   assign runs in ONE statement so it covers every matching row (the inbox list
   is paginated — a client loop would silently under-assign) and touches only
   UNASSIGNED threads, assigning them to the caller's own operator id. Dormant
   (count 0) until the worker stamps credential_id + a personal line is paired. */

/** Count unassigned conversations on a WhatsApp line the caller personally owns.
    Per-caller (resolved server-side); drives the hidden-until-nonzero nudge. */
export async function countMyLineUnassigned(): Promise<number> {
  const { data, error } = await supabase().rpc("count_my_line_unassigned");
  if (error) throw readableSupabaseError("countMyLineUnassigned", "", error);
  return typeof data === "number" ? data : 0;
}

/** Assign every unassigned conversation on the caller's own line(s) to the
    caller. Server-side across all rows; returns how many were assigned. */
export async function assignMyLineUnassignedToMe(): Promise<number> {
  const { data, error } = await supabase().rpc("assign_my_line_unassigned_to_me");
  if (error) throw readableSupabaseError("assignMyLineUnassignedToMe", "", error);
  return typeof data === "number" ? data : 0;
}

/** Persist the personal `starred` bookmark on a conversation. `starred` lives
    in the `data` jsonb (the inbox "Starred" filter reads `data->>starred`).
    Delegates to patchConversationFields — kept as a named helper so callers read
    intent-first. Lands on worker-created inbound rows too (see that function). */
export async function setConversationStarred(
  conversationUuid: string,
  starred: boolean,
): Promise<void> {
  await patchConversationFields(conversationUuid, { data: { starred } });
}

/* The "operator sees nothing" sentinel for the entity TEXT column — mirrors
   applyInboxFilters' empty-scope `q.eq("entity", "__none__")` so a see-nothing
   operator's realtime channel is likewise silent (never a real match). */
const NONE_ENTITY = "__none__";

/** Plan the server-side `postgres_changes` row filter for the inbox
 *  conversations channel from the operator's entity scope (W1.3). Returns a
 *  PostgREST filter string (e.g. `entity=in.(oj,aa,aj)`) that narrows the
 *  channel to the entities the operator can see — so a worker write to an entity
 *  they'll never list no longer wakes their inbox — or `null` to subscribe
 *  UNFILTERED (today's behaviour) when narrowing isn't feasible.
 *
 *  Feasibility, exactly mirroring applyInboxFilters' entity branch so the
 *  channel scope can NEVER be tighter than the paged list scope:
 *   - undefined / includes "*"  → admin, sees everything → no narrowing.
 *   - empty scope               → operator sees nothing → a never-match sentinel
 *       so the channel stays silent (the list forces zero rows the same way).
 *   - expanded set includes "br" → the paged query lets NULL-entity rows through
 *       (a null `entity` reads as "br"), and a realtime `in` filter CANNOT
 *       express "… OR entity IS NULL"; narrowing here would DROP null-entity
 *       events the operator's list actually shows → stay unfiltered.
 *   - otherwise (a non-"br" set, e.g. OJ + its brand storefronts) the paged
 *       query uses a plain `entity IN (codes)` with NO null pass-through, so the
 *       realtime filter matches the list scope EXACTLY.
 *
 *  Pure + exported for unit tests (inboxRepo.realtimeFilter.test.ts). Note: a
 *  realtime `in`/`eq` filter on a non-replica-identity column doesn't match
 *  DELETE events — acceptable here because conversations are archived via an
 *  UPDATE (state change), never hard-deleted, and a stray missed DELETE would
 *  only leave a row until the next event (the consumer still refetches on any
 *  foreign event). The consumer's self-echo classification is unchanged: the
 *  filter only reduces WHICH events arrive; each that arrives is classified
 *  exactly as before. */
export function planConversationsRealtimeFilter(
  allowedEntities: readonly string[] | undefined,
): string | null {
  if (!allowedEntities || allowedEntities.includes("*")) return null;
  const codes = Array.from(new Set(allowedEntities.flatMap((e) => expandEntity(e))));
  if (codes.length === 0) return `entity=eq.${NONE_ENTITY}`;
  if (codes.includes("br")) return null; // null-entity rows can't be captured by `in`
  return `entity=in.(${codes.join(",")})`;
}

/* Both subscriptions run through resilientSubscribe (see resilientChannel.ts):
   it reconnects on drop, re-establishes on tab/network wake, and runs the
   catch-up callback after recovering. Channel names are randomized per call
   so two consumers of the same table don't collide on the shared client —
   reusing a name fires "cannot add `postgres_changes` callbacks ... after
   `subscribe()`" and crashes the page (the bug that broke contactsRepo). */
export function subscribeToConversations(
  /* The event descriptor is OPTIONAL so existing consumers that ignore it
     (DeskStore, SalesDashboard) stay source- and type-compatible; useInboxList
     reads it for self-echo suppression. Called with NO event on a reconnect
     catch-up / mode flip, which the consumer treats as a forced refetch. */
  onChange: (event?: ConversationChangeEvent) => void,
  /* Optional server-side entity scope (W1.3). A PostgREST filter string from
     planConversationsRealtimeFilter, e.g. `entity=in.(oj,aa)` — narrows the
     channel to the operator's visible entities. Omit / null = unfiltered, which
     is what every other consumer (DeskStore, SalesDashboard) keeps. Changing it
     (an operator scope change) resubscribes: the caller re-runs its effect. */
  opts: { filter?: string | null } = {},
): () => void {
  const filter = opts.filter ?? undefined;
  const unsubChannel = resilientSubscribe({
    name: "conversations",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        filter
          ? { event: "*", schema: "public", table: "conversations", filter }
          : { event: "*", schema: "public", table: "conversations" },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (payload: any) => {
          /* Hand the consumer the change kind + row uuid so an UPDATE can be
             matched against the self-write registry (self-echo suppression).
             INSERT (new thread) / DELETE carry no self-registration → the
             consumer always refetches for them. */
          const eventType = payload?.eventType as
            | "INSERT"
            | "UPDATE"
            | "DELETE"
            | undefined;
          const id = (payload?.new?.id ?? payload?.old?.id ?? null) as string | null;
          onChange(eventType ? { eventType, id } : undefined);
        },
      ),
    // After a reconnect the list may have moved on while we were dark — force a
    // full refetch (no event descriptor = "unknown / foreign" to the consumer).
    onReconnect: () => onChange(),
  });
  /* A dual-book mode flip re-fires the refetch so the inbox re-filters live —
     no event descriptor: its blue scope changes which rows match, so it is
     always a full refetch, never a self-echo. */
  const unsubMode = subscribeOfficialModeChange(() => onChange());
  return () => {
    unsubChannel();
    unsubMode();
  };
}

/* Per-conversation message stream. Filtered to a single conversation so we
   carry the row delta straight to the caller instead of re-pulling every
   message (the old global version capped at 500 and was removed). Delivers
   the rehydrated message on INSERT (inbound + outbound echo) and on UPDATE
   (delivery receipts), so the open thread updates live with no refresh.
   `onReconnect` lets the caller re-fetch the thread after a drop. */
export function subscribeToMessages(
  conversationUuid: string,
  onMessage: (msg: LegacyMessage) => void,
  onReconnect?: () => void,
): () => void {
  return resilientSubscribe({
    name: `messages-${conversationUuid.slice(0, 8)}`,
    build: (ch) =>
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationUuid}`,
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (payload: any) => {
          const row = payload?.new as MessageRow | undefined;
          // DELETE payloads carry no `new` row — ignore; the next thread
          // open re-fetches and reconciles any removal.
          if (row && row.id) onMessage(rowToMessage(row));
        },
      ),
    onReconnect,
  });
}

/** A new inbound live-chat message, as surfaced to the Desk arrival-alert layer.
 *  Livechat is the ONE channel with a live visitor waiting for a reply, so it's
 *  the only channel that pings (email/WhatsApp arrive asynchronously). */
export type LivechatArrival = {
  /** Conversation uuid — used to focus/open the thread when a notification is clicked. */
  conversationId: string;
  messageId: string;
  /** Visitor's name (or the generic "Website visitor"). */
  senderName: string;
  /** Message body, for the notification preview. */
  preview: string;
  /** Owning entity code (br/oj/gd/aa/aj/hd/vh…) from the message provenance, for
   *  the brand label in the notification title. May be "" if not stamped. */
  entity: string;
};

/* Global stream of NEW inbound live-chat messages — the trigger for the Desk's
   subtle ping + browser notification. Subscribes to message INSERTs filtered to
   channel='livechat' (RLS still scopes it to what the operator may see), then
   keeps only direction='in' (a visitor message, not our reply/echo). Runs
   through resilientSubscribe like the other streams so it survives socket drops
   + tab wake. INSERT-only: an arrival is a brand-new message, so UPDATEs
   (receipts) never re-ping. */
export function subscribeToLivechatArrivals(
  onArrival: (arrival: LivechatArrival) => void,
): () => void {
  return resilientSubscribe({
    name: "livechat-arrivals",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: "channel=eq.livechat",
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (payload: any) => {
          const row = payload?.new as MessageRow | undefined;
          if (!row || !row.id || row.direction !== "in") return;
          const data = (row as { data?: Record<string, unknown> }).data ?? {};
          const raw = (data.raw as Record<string, unknown> | undefined) ?? {};
          onArrival({
            conversationId: row.conversation_id,
            messageId: row.id,
            senderName: (row.sender_name || "Website visitor").trim(),
            preview: (row.body || "").slice(0, 200),
            entity: typeof raw.entity === "string" ? raw.entity : "",
          });
        },
      ),
    // No catch-up refetch on reconnect: this is a live-ping stream, not a list.
    // Re-pinging every livechat message the operator missed while the tab slept
    // would be noise — the inbox list's own realtime brings the rows in.
  });
}

/* ── Per-number call history ────────────────────────────────────────────────
   Every logged call, regardless of which conversation it landed on, so the
   number drawer can show a caller's history WHOLE. The thread loader can't do
   this: a call is logged on one conversation and conversations key per person
   x brand line, so a number that rang two lines has its calls in two threads —
   and an unlinked caller has no contact to gather them by.

   Why a fetch rather than reading the store: the store only holds threads the
   operator happens to have opened, so filtering it would show an arbitrary
   subset and read as "that's all the calls there were" — the false-empty this
   codebase keeps having to fix. RLS scopes the rows to the operator's own
   entities, so this is the operator's calls, not everyone's.

   The read is NARROWED TO THE NUMBER in SQL (see numberSearchPattern), not
   globally fetched and filtered afterwards. A global read is capped, and the cap
   bites exactly where it hurts most — the older, infrequent number whose calls
   sit past the newest thousand would come back understated, or as a flat "no
   calls", which is the false-empty this codebase keeps fixing.

   The SQL narrow is deliberately LOOSE (digits interleaved with wildcards, so
   every spelling of a line matches); the exact "same number?" decision still
   belongs to the shared trailing-digits matcher in the pure selector. Over-match
   → the selector drops the strays. Under-match → a call disappears, so the
   pattern is built never to under-match. */
/** The read cap. It now bounds ONE number's history rather than the whole call
 *  log, so reaching it means a single line with more than this many calls —
 *  still reported honestly rather than silently trimmed. */
export const CALL_HISTORY_FETCH_CAP = 1000;

export type CallMessagePage = {
  messages: LegacyMessage[];
  /** The read hit its cap — this number has older calls that were not read.
   *  The caller MUST show this; without it a count reads as the whole truth. */
  truncated: boolean;
};

/** How many rows this number really has, and therefore whether we read them all.
 *
 *  ⚠ THE SENTINEL ROW DOES NOT WORK HERE, and the reason is invisible in the
 *  client code. Asking for CAP+1 rows to see one row past the cap assumes the
 *  server will hand back CAP+1 — but PostgREST clamps every response body to
 *  `db-max-rows`, which is set to 1000 on BOTH dev and prod
 *  (PGRST_DB_MAX_ROWS=1000 in the supabase-rest container). Proven live against
 *  dev-api.sprks.net: `?limit=1001` over 62 452 rows answered
 *  `content-range: 0-999/62452` with exactly 1000 rows in the body. So
 *  `rows.length > 1000` was permanently false and the flag could never fire —
 *  the drawer would print exactly 1000 calls and label that the whole truth,
 *  a more confident lie than the global-fetch bug it replaced.
 *
 *  The EXACT COUNT does see past that ceiling: it is computed server-side over
 *  the whole filtered set and returned in the Content-Range denominator, so the
 *  1000-row body cap never touches it (62 452 above, in that very response).
 *  One request, no extra round trip.
 *
 *  When the count is unavailable, fall back to "did we come back full?" — that
 *  can over-report truncation on an exactly-CAP number, and over-reporting is
 *  the safe direction: it says "at least N" instead of claiming a total we
 *  cannot prove. */
function callPageTruncated(count: number | null, rowsRead: number, limit: number): boolean {
  if (count != null) return count > rowsRead;
  return rowsRead >= limit;
}

export async function fetchCallMessagesForNumber(
  number: string | null | undefined,
  limit = CALL_HISTORY_FETCH_CAP,
): Promise<CallMessagePage> {
  const pattern = numberSearchPattern(number);
  /* No digits at all (a withheld CLI) — there is nothing to look up, and an
     unfiltered scan here would hand the drawer every caller's history. */
  if (!pattern) return { messages: [], truncated: false };
  /* Dual-book scope — official → blue only; red → the whole superset, exactly
     like every other read in this file. `messages` carries NO is_blue of its
     own (the book lives on the conversation), so official mode narrows through
     an INNER embed on conversations instead of withBlueScope's column filter.
     Without this the drawer was the one call-log read with no book scope at
     all: in official mode a red/simulation thread's calls appeared beside real
     ones, which is the dual-book lock inverted on a screen that reads as fact.
     FAIL CLOSED on purpose — in official mode a call whose conversation cannot
     be joined drops rather than showing unproven. Checked against dev: every
     logged call carries a conversation_id, so this drops nothing real. */
  const official = readOfficialMode();
  const cols = official ? `${THREAD_MESSAGE_COLS}, conversations!inner(is_blue)` : THREAD_MESSAGE_COLS;
  let q = supabase()
    .from("messages")
    /* count: exact — the ONLY thing here that can see past PostgREST's
       db-max-rows body cap. See callPageTruncated. */
    .select(cols, { count: "exact" })
    /* Voice AND WhatsApp: a WhatsApp call is a real call in the history, it
       simply never carries media. Both are narrowed to call events below. */
    .in("channel", ["voice", "whatsapp"])
    /* Narrow on the payload KIND, not the event type. The event type is
       directional (inbound_call / outbound_call), so matching one of them
       silently drops the other half of the history — verified against dev,
       where all 44 logged calls are inbound_call. `kind: "call"` is the single
       marker the pure selector also keys on, so the query and the selector can
       never disagree about what counts as a call. */
    .eq("data->eventPayload->>kind", "call")
    /* A preview/test ring is NOT real history: without this exclusion a
       simulated call sat in a number's history indistinguishable from a real
       one — on the screen an operator reads as the record of what happened. */
    .is("data->eventPayload->>simulated", null)
    /* Either side of the call: the caller for an inbound one, the callee for an
       outbound one. Missing one key would hide half a number's history. */
    .or(
      `data->eventPayload->>fromNumber.ilike.${pattern},` +
        `data->eventPayload->>toNumber.ilike.${pattern}`,
    )
    .is("deleted_at", null);
  /* The book filter targets the EMBEDDED conversation, so it must be applied
     while this is still a filter builder — before order/limit. */
  if (official) q = q.eq("conversations.is_blue", true);
  const { data, error, count } = await q
    .order("sent_at", { ascending: false })
    /* Exactly the cap. Asking for limit+1 as a truncation sentinel is the bug
       this replaced: the server's own row ceiling clamps the body first, so the
       extra row never arrives. The exact count above answers it instead. */
    .limit(limit);
  if (error) throw error;
  const rows = data ?? [];
  return {
    messages: rows.map((r: unknown) => rowToMessage(r as unknown as MessageRow)),
    truncated: callPageTruncated(count ?? null, rows.length, limit),
  };
}

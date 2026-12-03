"use client";

/* ═══ ContextPanel — contact/context card body ═══
   Shows: contact card, deal card, linked stones/mountings, actions.
   Pulls cross-section data into the conversation view.

   History: in v1 this rendered as a permanent 3rd column on the right
   of InboxV2. Per user feedback (2026-04-15, "confusing, unfusable")
   the permanent column was dropped and this body is now reused inside
   <ContactDrawer>, a 420px slide-in overlay that opens on demand from
   the conversation header. No structural change was needed — the body
   was already self-contained — only its mount point moved. */

import { useMemo, useState } from "react";
import { RoleChip } from "@/ui/shared/RoleChip";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useMessages } from "@/logic/stores/messagesStore";
import { useUndo } from "@/ui/chrome/UndoStore";
import { legalEntityOf } from "@/data/access-control";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import { selectConversationDisplayName } from "@/logic/desk/selectConversationDisplayName";
import { groupDisplayName, isGroupConversation } from "@/lib/inbox/groupName";
import { usableAiSummary } from "@/logic/desk/aiSummarySanity";
import { useToast } from "@/ui/Toast";
import { EntityBadge, Pill } from "@/ui/Shared";
import { ChannelIcon } from "@/ui/Icons";
import { ENTITY_META } from "@/ui/tokens";
import { getConnectionIdentity } from "@/data/integrations";
import { lineGateHidesConversation } from "@/data/line-access";
import type { Conversation, Message } from "@/data/conversations";
import { ContactPhoto } from "@/ui/desk/conversation/ContactPhoto";
import { waKeyFromThread } from "@/logic/desk/rowAvatar";
import { CallBackButton, type CallBackTarget } from "@/ui/chrome/softphone/CallBackButton";
import { NumberCallHistoryDrawer } from "@/ui/desk/conversation/NumberCallHistoryDrawer";
import { looksLikePhoneHandle } from "@/lib/inbox/phoneDisplay";
import { lineForExt } from "@/data/phone-lines";
import { voiceThreadMatchesNumber } from "@/logic/desk/callbackTarget";
import { contactNumbers, phoneDigits, sameNumber } from "@/logic/desk/phoneMatch";
import { TranslatedText } from "@/ui/desk/conversation/TranslatedText";

/* Unified-timeline view mode (Phase 9). Default is per-Conversation —
   the single thread you're actively working. "Unified" chronologically
   merges messages from every Conversation this contact has on any
   seller line within the current user's entityScope. Storage is
   unchanged; this is purely display-time. Brief §2 decision 17 +
   §5 criterion 11 + story C21. */
type TimelineView = "conversation" | "unified";

type ContextPanelProps = {
  conversation: Conversation;
  dealId?: string;
  onSnooze?: () => void;
  onClose?: () => void;
  onCreateDeal?: () => void;
  /** Navigate to another section (e.g. Pipeline) */
  onNavigate?: (section: string, filter?: string) => void;
};

/* Do two conversations belong to the same contact?
   UUID-linked contacts carry the real link in `contactUuid` — their legacy
   numeric `contactId` is null (inboxRepo: contact_legacy_id ?? base, both
   absent on new links). A plain `contactId === contactId` compare therefore
   treats every *unlinked* thread (null === null) as the same contact and
   floods the panel with ~2,000 phantom rows. So: prefer `contactUuid`, and
   fall back to the legacy id only when BOTH sides have one. Both-null never
   matches. */
function sameContact(a: Conversation, b: Conversation): boolean {
  if (a.contactUuid && b.contactUuid) return a.contactUuid === b.contactUuid;
  if (a.contactId != null && b.contactId != null) return a.contactId === b.contactId;
  return false;
}

export function ContextPanel({
  conversation,
  dealId,
  onSnooze,
  onClose,
  onCreateDeal,
  onNavigate,
}: ContextPanelProps) {
  const store = useDeskStore();
  const msgs = useMessages();
  const toast = useToast();
  const { pushUndo } = useUndo();

  /* View mode toggle — default to per-Conversation. Switching to
     "unified" swaps the mid-body sections for a cross-Conversation
     timeline while keeping contact card + action bar anchored. */
  const [timelineView, setTimelineView] = useState<TimelineView>("conversation");

  /* UUID-first contact resolution (uuid-only contacts have no numeric id). */
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const contact = resolveConversationContact(store.contacts, conversation) as any;
  const deal = dealId ? store.getDeal(dealId) : undefined;
  const primarySeller = store.users.find((u) => u.id === conversation.primarySellerUserId);
  /* The thread's WhatsApp line, resolved from the live connection (not the
     retired sellerLines): conversation.connectionId → integration_connections
     → its brand/entity identity. */
  const lineConn = conversation.connectionId
    ? store.connections.find((c) => c.id === conversation.connectionId)
    : undefined;
  const lineLabel = lineConn ? getConnectionIdentity(lineConn).displayName : "—";
  const currentUser = store.users.find((u) => u.id === store.currentUserId);

  /* All deals linked to this conversation (sub-threads) */
  const linkedDeals = useMemo(() => {
    const legal = legalEntityOf(conversation.primaryEntity);
    return store.deals.filter(
      (d) =>
        // Prefer the stored thread link so an inquiry stays attached to its
        // conversation even when the handling line (and thus entity) later
        // moves — see the inboundWriter entity self-heal (2026-07-04). Fall back
        // to the contact+entity heuristic for older unlinked inquiries, comparing
        // by LEGAL entity so OJ's brand tags (aa/aj/hd) roll up together and a
        // brand↔parent flip never drops the thread's real inquiries.
        (!!d.inboxThreadId && d.inboxThreadId === conversation.id) ||
        (d.contactName === contact?.name && legalEntityOf(d.entity) === legal),
    );
  }, [store.deals, contact, conversation.primaryEntity, conversation.id]);

  /* All other conversations for this contact (other seller lines) */
  const otherConversations = useMemo(
    () =>
      store.conversations.filter(
        (c) => sameContact(c, conversation) && c.id !== conversation.id,
      ),
    [store.conversations, conversation.contactUuid, conversation.contactId, conversation.id],
  );

  /* Numbers that more than one contact in the book carries — a switchboard, a
     shared mobile. Compared on digits so "+32 3 296 02 96" and "3232960296"
     count as the same line. */
  const sharedNumberValues = useMemo(() => {
    /* Key on the SAME tail the history query matches on, via the shared matcher
       — otherwise "0032…" on one contact and "+32…" on another read as two
       different lines and the shared case is missed entirely, which is exactly
       when the wrong-name label does damage. */
    const key = (v: unknown) => {
      const d = phoneDigits(typeof v === "string" ? v : "");
      return d.length >= 7 ? d.slice(-8) : "";
    };
    /* Contact rows are rehydrated without runtime validation; a legacy or
       imported one can carry a non-array additionalPhones. This scans EVERY
       contact, so one bad row would take the whole panel down rather than only
       its own card. */
    const numbersOf = (c: Record<string, unknown>) => contactNumbers(c);
    const contacts = (Array.isArray(store.contacts) ? store.contacts : []) as Array<Record<string, unknown>>;
    const owners = new Map<string, Set<string>>();
    for (const c of contacts) {
      const id = String(c.uuid ?? c.id ?? c.name ?? "");
      for (const n of numbersOf(c)) {
        const k = key(n);
        if (!k) continue;
        if (!owners.has(k)) owners.set(k, new Set());
        owners.get(k)!.add(id);
      }
    }
    const shared = new Set<string>();
    for (const c of contacts) {
      for (const n of numbersOf(c)) {
        const k = key(n);
        if (k && (owners.get(k)?.size ?? 0) > 1 && typeof n === "string") shared.add(n);
      }
    }
    return shared;
  }, [store.contacts]);

  /* Source handles — every way this contact reaches us: WhatsApp, emails,
     phones (primary + any additionals on the contact card). Each carries the
     count of THIS contact's conversations on that medium, and a "Split out"
     when a merged-in thread sits on that channel. Counts key on contactUuid
     via sameContact (the legacy id is null on new links). /preview Option 1,
     2026-06-09. */
  const sourceHandles = useMemo(() => {
    const convs = store.conversations.filter((c) => sameContact(c, conversation));
    const countByChannel: Record<string, number> = {};
    const mergedByChannel: Record<string, string> = {};
    for (const c of convs) {
      countByChannel[c.primaryChannel] = (countByChannel[c.primaryChannel] ?? 0) + 1;
      if (c.mergedIntoId) mergedByChannel[c.primaryChannel] = c.id;
    }
    /* This contact's VOICE threads, newest first — the ONLY place a call-back can
       originate (conversation_id is NOT NULL and the worker owns voice-thread
       creation, so we never mint one here; brief §11 / task note). */
    const voiceConvs = convs
      .filter((c) => c.primaryChannel === "voice")
      .sort((a, b) => (b.lastInboundAt ?? "").localeCompare(a.lastInboundAt ?? ""));
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const meUser = store.users.find((u) => u.id === store.currentUserId) as any;
    /** Resolve a call-back target for a phone number: an EXISTING voice thread
        for that number (thread_key voice:<digits> / the caller-pop handle), its
        line taken from the thread's stamped voice line (conn-voice-<ext>). Null
        when there's no voice thread → the number shows no call affordance
        (we never create a voice conversation from here). */
    const callBackFor = (numberValue: string): CallBackTarget | null => {
      if (voiceConvs.length === 0) return null;
      // EXACT match ONLY (finding 9) — no sole-conversation fallback. A number
      // gets a call control only when it truly belongs to a voice thread.
      const match = voiceConvs.find((c) => voiceThreadMatchesNumber(c, numberValue));
      if (!match) return null;
      const convUuid = (match as { uuid?: string }).uuid;
      if (!convUuid) return null;
      const connId = typeof match.connectionId === "string" ? match.connectionId : "";
      const ext = connId.startsWith("conn-voice-") ? connId.slice("conn-voice-".length) : "";
      const line = ext ? lineForExt(ext) : undefined;
      // CONTACT-NUMBER lane requires a BUILT table line (finding 14 arbitration):
      // there's no inbound-call payload backing this dial, so we hold the higher
      // bar. (The THREAD lane, driven by a real call payload, allows built:false.)
      const usableLine = line && line.built ? line : null;
      return {
        toNumber: numberValue,
        conversationUuid: convUuid,
        line: usableLine ? { ext: usableLine.ext, e164: usableLine.e164, label: usableLine.label } : null,
        contactName: (contact as { name?: string } | null)?.name ?? undefined,
        sender: {
          id: store.currentUserId,
          name: meUser?.name ?? null,
          handle: (meUser?.email as string | undefined) ?? null,
        },
      };
    };
    type SourceHandle = {
      kind: "whatsapp" | "email" | "phone";
      value: string;
      label?: string;
      count: number;
      mergedConvId?: string;
      /** For phone handles only: the resolved call-back target, or null when no
          voice thread exists for that number (then no call affordance shows). */
      callBack?: CallBackTarget | null;
    };
    const hs: SourceHandle[] = [];
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const c = contact as any;
    if (c?.whatsapp)
      hs.push({ kind: "whatsapp", value: c.whatsapp, count: countByChannel["whatsapp"] ?? 0, mergedConvId: mergedByChannel["whatsapp"] });
    if (c?.email)
      hs.push({ kind: "email", value: c.email, label: "primary", count: countByChannel["email"] ?? 0, mergedConvId: mergedByChannel["email"] });
    for (const e of (c?.additionalEmails ?? []) as Array<{ label?: string; address?: string }>)
      if (e?.address) hs.push({ kind: "email", value: e.address, label: e.label, count: 0 });
    if (c?.phone)
      hs.push({ kind: "phone", value: c.phone, count: countByChannel["sms"] ?? 0, callBack: callBackFor(c.phone) });
    for (const p of (c?.additionalPhones ?? []) as Array<{ label?: string; number?: string }>)
      if (p?.number) hs.push({ kind: "phone", value: p.number, label: p.label, count: 0, callBack: callBackFor(p.number) });
    /* Apple-imported contacts keep the whole list in `phones` and promote only
       the first into `phone`, so every secondary imported number was invisible
       here — unreachable, and with no way into its call history. */
    for (const n of contactNumbers(c)) {
      /* Raw equality FIRST: sameNumber needs eight digits, so a free-text or
         extension handle ("ask Dima", "7200") does not even match itself and
         would be listed a second time, labelled imported. */
      /* Suffix matching only against other NUMBERS. An email can be digit-heavy
         ("redacted@example.invalid") and reduce to the same eight digits, which
         would silently swallow a real second phone line. */
      if (hs.some((h) => h.value === n || (h.kind !== "email" && sameNumber(h.value, n)))) continue;
      hs.push({ kind: "phone", value: n, label: "imported", count: 0, callBack: callBackFor(n) });
    }
    return hs;
  }, [store.conversations, store.users, store.currentUserId, conversation, contact]);

  /* Unified timeline: every Conversation for this contact, scoped to the
     current user's entityScope, then every message inside them sorted
     chronologically desc. Each entry is enriched with its source
     Conversation so cross-brand rows carry their entity + seller line
     for disambiguation. Only client-visible messages are streamed —
     the unified timeline is for relationship context (story C21), and
     internal team chatter belongs to its originating Conversation. */
  type TimelineEntry = {
    message: Message;
    sourceConv: Conversation;
    sellerLineLabel: string;
  };
  const unifiedTimeline = useMemo<TimelineEntry[]>(() => {
    if (timelineView !== "unified") return [];
    const scope = currentUser?.entityScope ?? ["br", "oj", "gd", "gd"];
    /* Per-line scope — a contact reachable only via a line the operator isn't
       granted must not surface that thread here (honors "no contacts" of the
       hidden line). Mirrors the inbox gate (lineGateHidesConversation): only
       WhatsApp threads are line-gated — a call (its own conn-voice-<ext> line,
       0176), an email, or an unstamped null-line thread passes; undefined set =
       no narrowing (admins). */
    const lineIds = store.inboxAllowedLineIds;
    const contactConvs = store.conversations.filter(
      (c) =>
        sameContact(c, conversation) &&
        scope.includes(ENTITY_META[c.primaryEntity].acctEntity) &&
        !lineGateHidesConversation(lineIds, c, store.connections),
    );
    const convById = new Map(contactConvs.map((c) => [c.id, c]));
    const entries: TimelineEntry[] = [];
    for (const m of msgs.conversationMessages) {
      const src = convById.get(m.conversationId);
      if (!src) continue;
      if (m.visibility !== "client") continue;
      /* Line label from the live connection: the message's own delivery line
         when set (e.g. a release on a chosen line), else its thread's line. */
      const lineConnId = m.connectionId ?? src.connectionId;
      const lc = lineConnId
        ? store.connections.find((c) => c.id === lineConnId)
        : undefined;
      entries.push({
        message: m,
        sourceConv: src,
        sellerLineLabel: lc ? getConnectionIdentity(lc).displayName : "—",
      });
    }
    entries.sort(
      (a, b) =>
        new Date(b.message.createdAt).getTime() -
        new Date(a.message.createdAt).getTime(),
    );
    return entries;
  }, [
    timelineView,
    currentUser,
    store.conversations,
    msgs.conversationMessages,
    store.connections,
    store.inboxAllowedLineIds,
    conversation.contactUuid,
    conversation.contactId,
  ]);

  /* Distinct Conversations touched by the unified view (for the header
     count — C21 asks for "last 3 cross-brand Conversations" context). */
  const unifiedConvCount = useMemo(() => {
    const s = new Set(unifiedTimeline.map((e) => e.sourceConv.id));
    return s.size;
  }, [unifiedTimeline]);

  /* Attachments across the conversation */
  const allMessages = msgs.getConversationMessages(conversation.id);
  const allAttachmentIds = new Set<string>();
  for (const m of allMessages) {
    if (m.attachmentIds) for (const id of m.attachmentIds) allAttachmentIds.add(id);
  }
  const allAttachments = store.attachments.filter((a) => allAttachmentIds.has(a.id));

  /* WhatsApp window countdown */
  const waWindowMinutesRemaining = useMemo(() => {
    if (!conversation.whatsappWindowExpiresAt) return null;
    const ms = new Date(conversation.whatsappWindowExpiresAt).getTime() - Date.now();
    if (ms <= 0) return 0;
    return Math.floor(ms / 60000);
  }, [conversation.whatsappWindowExpiresAt]);

  /* GROUPS FIRST, before the contact-only branch. A group is permanently
     unlinked by design (whatsapp-groups-inbox.md), so it normally lands in the
     `!contact` case — but a row linked before that guard existed still carries
     a contact_id, and then the ordinary contact card rendered THAT person's
     company, phone and activity under the GROUP's name. */
  if (isGroupConversation(conversation)) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-4 text-center">
        <div className="text-[13px] font-semibold text-gray-900">
          {groupDisplayName(conversation as Parameters<typeof groupDisplayName>[0])}
        </div>
        <div className="text-[12px] text-gray-400">
          WhatsApp group · no single contact
        </div>
      </div>
    );
  }

  if (!contact) {
    return (
      <div className="w-full h-full flex items-center justify-center text-[12px] text-gray-400">
        No contact
      </div>
    );
  }

  /* Resolved display name — identical rule to the list + header (weak saved
     stub yields to the stored channel self-name). When it differs from the
     saved record name, a small "Saved as" line keeps the card honest. */
  const displayName = selectConversationDisplayName(conversation, contact);
  const savedNameDiffers =
    !!contact.name && String(contact.name).trim() !== displayName;

  return (
    <div className="w-full h-full overflow-y-auto bg-gray-50/50 border-l border-gray-200">
      {/* Action header */}
      <div className="sticky top-0 bg-white border-b border-gray-200 px-3 py-2 z-10 flex items-center gap-1">
        <button
          onClick={() => onNavigate?.("contacts")}
          className="text-[10px] text-gray-500 hover:text-gray-800 px-2 py-0.5 rounded border border-gray-200"
        >
          Open contact
        </button>
        <div className="flex-1" />
        {onSnooze && (
          <button
            onClick={onSnooze}
            className="text-[10px] text-gray-500 hover:text-gray-800 px-2 py-0.5 rounded border border-gray-200"
            title="Snooze this conversation"
          >
            ⏰ Snooze
          </button>
        )}
        {onClose && (
          <button
            onClick={onClose}
            className="text-[10px] text-gray-500 hover:text-red-500 px-2 py-0.5 rounded border border-gray-200"
          >
            Close
          </button>
        )}
      </div>

      {/* Contact card — same resolved name every other surface shows (a junk
          stub yields to the stored self-name); the saved record name stays
          visible right below when it differs, so the card never lies about
          what's actually on the contact. */}
      <div className="p-4 space-y-3 border-b border-gray-200">
        <div className="flex items-start gap-3">
          <ContactPhoto
            contactUuid={
              (contact.uuid as string | undefined) ??
              (typeof contact.id === "string" ? (contact.id as string) : null)
            }
            name={displayName}
            company={(contact.co as string | undefined) ?? null}
            email={(contact.email as string | undefined) ?? null}
            /* The THREAD's number first — the contact card's whatsapp field is
               blank on most records (the number lives in `phone` or only on the
               thread), which left synced faces unreachable here exactly as it
               did in the inbox row. Same helper, one rule. */
            whatsapp={waKeyFromThread(conversation) ?? contact.whatsapp}
            initials={
              displayName
                .split(" ")
                .map((w: string) => w[0])
                .join("")
                .slice(0, 2) || "?"
            }
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[14px] font-bold text-gray-900 truncate">
                {displayName}
              </span>
              <span className="text-[12px]">{contact.flag}</span>
              {contact.vip && (
                <span className="text-[9px] font-bold text-amber-600 border border-amber-300 rounded px-1 shrink-0">
                  VIP
                </span>
              )}
            </div>
            {savedNameDiffers && (
              <div className="text-[10px] text-gray-400 truncate">
                Saved as “{String(contact.name)}”
              </div>
            )}
            <div className="text-[11px] text-gray-500 truncate">
              {contact.roleDetail ?? contact.role} · {contact.co}
            </div>
            <div className="flex items-center gap-2 mt-1.5">
              <EntityBadge id={conversation.primaryEntity} />
              {contact.role && (
                <RoleChip label={String(contact.role)} size="sm" />
              )}
              {contact.rank && (
                <span className="text-[9px] text-gray-400">#{contact.rank}</span>
              )}
            </div>
          </div>
        </div>

        {contact.alert && (
          <div className="bg-red-50 text-red-700 text-[11px] rounded-md px-3 py-1.5">
            ⚠ {contact.alert}
          </div>
        )}

        {contact.ai && (
          <div className="bg-gray-50 border border-gray-200/60 rounded-md p-2">
            <div className="flex items-center gap-1.5 mb-1">
              <span className="text-[9px] font-bold text-gray-700 uppercase tracking-wider">
                ✦ AI Profile
              </span>
            </div>
            <div className="text-[11px] text-gray-700 leading-relaxed line-clamp-4">
              <TranslatedText text={contact.ai} />
            </div>
          </div>
        )}
      </div>

      {/* Timeline view toggle (Phase 9) — switches the mid-body between
          a per-Conversation summary (default) and a cross-Conversation
          client-message timeline scoped to the current user's entities.
          The contact card + action header above stay anchored in both
          modes so you never lose "who am I looking at". */}
      <div className="px-4 py-2 border-b border-gray-200">
        <div className="inline-flex rounded-md border border-gray-200 overflow-hidden">
          <button
            onClick={() => setTimelineView("conversation")}
            className={`px-2.5 py-1 text-[10px] font-medium ${
              timelineView === "conversation"
                ? "bg-gray-900 text-white"
                : "bg-white text-gray-600 hover:bg-gray-50"
            }`}
          >
            This conversation
          </button>
          <button
            onClick={() => setTimelineView("unified")}
            className={`px-2.5 py-1 text-[10px] font-medium border-l border-gray-200 ${
              timelineView === "unified"
                ? "bg-gray-900 text-white"
                : "bg-white text-gray-600 hover:bg-gray-50"
            }`}
            title="All conversations with this contact, chronological"
          >
            Unified history
          </button>
        </div>
        {timelineView === "unified" && (
          <div className="mt-1.5 text-[10px] text-gray-500">
            {unifiedTimeline.length} message{unifiedTimeline.length === 1 ? "" : "s"}
            {" · "}
            {unifiedConvCount} conversation{unifiedConvCount === 1 ? "" : "s"}
            {currentUser && currentUser.entityScope.length < 3 && (
              <span className="text-gray-400">
                {" · scoped to "}
                {currentUser.entityScope.map((e) => e.toUpperCase()).join(" · ")}
              </span>
            )}
          </div>
        )}
      </div>

      {timelineView === "unified" ? (
        <UnifiedTimeline entries={unifiedTimeline} currentConvId={conversation.id} />
      ) : (
      <>
      {/* Conversation meta */}
      <div className="px-4 py-3 border-b border-gray-200 space-y-2">
        <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
          Conversation
        </div>
        <Row label="Owner" value={primarySeller?.name ?? "—"} />
        <Row label="Line" value={lineLabel} />
        <Row label="Primary channel" value={<ChannelIcon channel={conversation.primaryChannel} mode="badge" />} />
        <Row
          label="Opened"
          value={new Date(conversation.openedAt).toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          })}
        />
        {waWindowMinutesRemaining !== null && conversation.primaryChannel === "whatsapp" && (
          <Row
            label="WA window"
            value={
              waWindowMinutesRemaining > 0 ? (
                <span
                  className={
                    waWindowMinutesRemaining < 240 ? "text-amber-600" : "text-emerald-600"
                  }
                  suppressHydrationWarning
                >
                  {Math.floor(waWindowMinutesRemaining / 60)}h {waWindowMinutesRemaining % 60}m
                </span>
              ) : (
                <span className="text-red-600">Expired — template only</span>
              )
            }
          />
        )}
      </div>

      {/* AI summary — usableAiSummary hides the summarizer's refusal strings
          so "Unable to generate summary…" never renders as a real summary. */}
      {usableAiSummary(conversation.aiSummary) && (
        <div className="px-4 py-3 border-b border-gray-200">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
            ✦ AI Rolling Summary
          </div>
          <div className="text-[11px] text-gray-600 leading-relaxed italic">
            <TranslatedText text={usableAiSummary(conversation.aiSummary) ?? ""} />
          </div>
        </div>
      )}

      {/* Deals in this conversation */}
      <div className="px-4 py-3 border-b border-gray-200">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
            Deals
          </span>
          {onCreateDeal && (
            <button
              onClick={onCreateDeal}
              className="ml-auto text-[10px] text-gray-500 hover:text-emerald-600 px-2 py-0.5 rounded border border-dashed border-gray-300"
            >
              + New
            </button>
          )}
        </div>
        {linkedDeals.length === 0 && (
          <div className="text-[11px] text-gray-400 italic">No inquiries yet in this conversation</div>
        )}
        <div className="space-y-1.5">
          {linkedDeals.slice(0, 5).map((d) => (
            <button
              key={d.id}
              onClick={() => onNavigate?.("sf-pipe")}
              className={`w-full text-left p-2 rounded border cursor-pointer hover:bg-white transition-colors ${
                d.id === dealId
                  ? "border-emerald-300 bg-emerald-50/50"
                  : "border-gray-200 bg-white"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-mono text-gray-500">{d.id}</span>
                <Pill t="gray">{d.stage}</Pill>
                <span className="text-[11px] font-bold text-gray-800 ml-auto">
                  {d.value || "—"}
                </span>
              </div>
              <div className="text-[11px] text-gray-600 truncate mt-0.5">
                {d.title}
              </div>
              {d.block && (
                <div
                  className={`text-[9px] mt-0.5 ${
                    d.block.color === "red" ? "text-red-500" : "text-amber-500"
                  }`}
                >
                  ⚠ {d.block.label}
                </div>
              )}
            </button>
          ))}
          {linkedDeals.length > 5 && (
            <div className="text-[10px] text-gray-400 text-center">
              + {linkedDeals.length - 5} more
            </div>
          )}
        </div>
      </div>

      {/* Attachments gallery */}
      {allAttachments.length > 0 && (
        <div className="px-4 py-3 border-b border-gray-200">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-2">
            Media & Documents ({allAttachments.length})
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {allAttachments.slice(0, 6).map((a) => (
              <div
                key={a.id}
                className="bg-white border border-gray-200 rounded p-1.5 flex items-center gap-1.5"
                title={a.fileName}
              >
                <span className="text-[10px] font-bold text-gray-400 uppercase">{a.type}</span>
                <span className="text-[10px] text-gray-600 truncate flex-1">
                  {a.fileName}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Other conversations with this contact (per-seller lines) */}
      {otherConversations.length > 0 && (
        <div className="px-4 py-3 border-b border-gray-200">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
            Other conversations
          </div>
          <div className="space-y-1">
            {otherConversations.map((c) => {
              const s = store.users.find((u) => u.id === c.primarySellerUserId);
              const lc = c.connectionId
                ? store.connections.find((cn) => cn.id === c.connectionId)
                : undefined;
              return (
                <div
                  key={c.id}
                  className="text-[11px] p-1.5 rounded bg-white border border-gray-200 flex items-center gap-1.5"
                >
                  <EntityBadge id={c.primaryEntity} />
                  <span className="text-gray-700 truncate">{s?.name}</span>
                  <span className="text-gray-400 ml-auto truncate max-w-[120px]">
                    {lc ? getConnectionIdentity(lc).displayName : ""}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sources — every handle this contact reaches us through (Option 1,
          /preview 2026-06-09). Hidden when the contact has no handle on file. */}
      {sourceHandles.length > 0 && (
        <div className="px-4 py-3 border-b border-gray-200">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
              Sources
            </span>
            <span className="text-[9px] text-gray-400">
              {sourceHandles.length} handle{sourceHandles.length === 1 ? "" : "s"}
            </span>
          </div>
          <SourcesList
            handles={sourceHandles}
            contactName={(contact as { name?: string } | null)?.name ?? null}
            sharedNumbers={sharedNumberValues}
            onSplit={(id) => {
              store.unmergeConversation(id);
              toast.show("Split into its own conversation", "success");
            }}
          />
        </div>
      )}
      </>
      )}

      {/* Quick actions */}
      <div className="px-4 py-3 space-y-1.5">
        <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
          Quick actions
        </div>
        <ActionButton
          label="→ Create Pro Forma"
          onClick={() => {
            if (!deal) {
              toast.show("Convert to inquiry first", "warn");
              return;
            }
            const doc = store.createDocument("PF", deal.entity, deal.contactName, deal.value || "—", deal.id);
            if (!doc) {
              toast.show("Document numbering is still loading — try again in a moment", "warn");
              return;
            }
            toast.show(`${doc.doc} created`, "success");
          }}
        />
        <ActionButton
          label="→ Open in Tickets"
          onClick={() => onNavigate?.("sf-pipe")}
        />
        <ActionButton
          label="→ Open contact profile"
          onClick={() => onNavigate?.("contacts")}
        />
        {conversation.state !== "closed" && (
          <ActionButton
            label="✓ Mark conversation closed"
            tone="gray"
            onClick={() => {
              /* Lifecycle helper = durable write-through (a bare
                 updateConversation close reverted on reload for worker rows). */
              const prev = store.setConversationLifecycle(conversation.id, "closed");
              toast.show("Conversation closed", "success");
              /* Undo parity with the keyboard close (audit inconsistency). */
              pushUndo({
                id: `conv-close:${conversation.id}`,
                label: "close conversation",
                undo: () =>
                  store.setConversationLifecycle(
                    conversation.id,
                    (prev?.prevState as "active" | "closed" | "snoozed" | "archived") ?? "active",
                    { owes: prev?.prevOwes ?? null, snoozeUntil: prev?.prevSnoozeUntil ?? null },
                  ),
              });
            }}
          />
        )}
      </div>
    </div>
  );
}

function Row({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-gray-400">{label}</span>
      <span className="text-gray-700 font-medium">{value}</span>
    </div>
  );
}

function ActionButton({
  label,
  onClick,
  tone = "default",
}: {
  label: string;
  onClick: () => void;
  tone?: "default" | "gray";
}) {
  const cls =
    tone === "gray"
      ? "text-gray-500 border-gray-200 hover:bg-gray-50"
      : "text-gray-700 border-gray-200 hover:bg-gray-50";
  return (
    <button
      onClick={onClick}
      className={`w-full text-left text-[11px] px-2.5 py-1.5 rounded border ${cls}`}
    >
      {label}
    </button>
  );
}

/* ─── SourcesList ───
   The contact's handles (WhatsApp / email / phone), each with the shared
   channel badge, optional label, this-contact conversation count, and a
   "Split out" button when a merged-in thread sits on that channel. */
function SourcesList({
  handles,
  onSplit,
  contactName,
  sharedNumbers,
}: {
  handles: Array<{
    kind: string;
    value: string;
    label?: string;
    count: number;
    mergedConvId?: string;
    callBack?: CallBackTarget | null;
  }>;
  onSplit: (id: string) => void;
  contactName?: string | null;
  /** Numbers that more than one contact carries — an office switchboard, a
   *  shared mobile. The drawer aggregates every call for a NUMBER, so labelling
   *  those with the contact whose card you happen to have open would file other
   *  people's calls under this person's name. */
  sharedNumbers?: ReadonlySet<string>;
}) {
  /* A contact with two numbers has its call history split across two threads.
     Opening the number shows everything that number ever did, whichever brand
     line it reached — the same drawer the call log's number opens. */
  const [numberDrawer, setNumberDrawer] = useState<string | null>(null);
  /* Derive rather than trust the state: if this panel is reused for a different
     contact while the drawer is open, the held number is no longer one of THIS
     contact's handles — showing it would put one person's call history under
     another person's name. */
  /* Kind alone is not enough — `phone` and `whatsapp` on a contact card are free
     text ("ask Dima", "+32 3 296 02 96 ext 4"), and linking those either opens a
     blank drawer or queries an unrelated digit tail. */
  const isNumberHandle = (kind: string, value: string) =>
    (kind === "phone" || kind === "whatsapp") && looksLikePhoneHandle(value);
  const openNumber =
    numberDrawer && handles.some((h) => isNumberHandle(h.kind, h.value) && h.value === numberDrawer) ? numberDrawer : null;
  return (
    <div className="space-y-1">
      {handles.map((h, i) => (
        <div
          key={i}
          className="flex items-center gap-2 rounded border border-gray-200 bg-white px-2 py-1.5"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-gray-800 truncate">
              {isNumberHandle(h.kind, h.value) ? (
                <button
                  type="button"
                  onClick={() => setNumberDrawer(h.value)}
                  className="underline decoration-dotted underline-offset-2 hover:text-gray-600"
                  title="See every call for this number"
                >
                  {h.value}
                </button>
              ) : (
                h.value
              )}
            </div>
            <div className="flex items-center gap-1 text-[9px] text-gray-400 uppercase tracking-wide">
              {h.label ? <span>{h.label} ·</span> : null}
              <ChannelIcon channel={h.kind} mode="badge" />
            </div>
          </div>
          {/* Call back (Lane B) — only when a voice thread for THIS number already
              exists (callBack resolved); no thread → no affordance (we never
              create a voice conversation from the contact card). */}
          {h.callBack && <CallBackButton target={h.callBack} compact />}
          {h.count > 0 && (
            <span className="text-[10px] text-gray-500 tabular-nums shrink-0">
              {h.count} conv{h.count === 1 ? "" : "s"}
            </span>
          )}
          {h.mergedConvId && (
            <button
              type="button"
              onClick={() => onSplit(h.mergedConvId!)}
              title="Split this handle into its own conversation"
              className="text-[9px] text-red-600 border border-red-200 rounded px-1.5 py-0.5 shrink-0 hover:bg-red-50"
            >
              Split out
            </button>
          )}
        </div>
      ))}
      {openNumber && (
        <NumberCallHistoryDrawer
          number={openNumber}
          contactName={sharedNumbers?.has(openNumber) ? null : (contactName ?? null)}
          sharedOwners={sharedNumbers?.has(openNumber) ?? false}
          onClose={() => setNumberDrawer(null)}
        />
      )}
    </div>
  );
}

/* ─── UnifiedTimeline ───
   Cross-Conversation client-message stream for the current contact.
   Grouped by calendar day for scannability; each row carries the entity
   pill + seller line so cross-brand context (e.g. Laurent's referral
   from Ben's BR line) is readable at a glance. The row for the
   currently-viewed Conversation is tinted gray to anchor "you are
   here" in the stream. */
function UnifiedTimeline({
  entries,
  currentConvId,
}: {
  entries: Array<{
    message: Message;
    sourceConv: Conversation;
    sellerLineLabel: string;
  }>;
  currentConvId: string;
}) {
  if (entries.length === 0) {
    return (
      <div className="px-4 py-6 text-[11px] text-gray-400 italic text-center">
        No client messages in scope.
      </div>
    );
  }

  /* Group by day. Keys are ISO yyyy-mm-dd so they sort naturally. */
  const groups: Array<{ dayKey: string; dayLabel: string; items: typeof entries }> =
    [];
  for (const e of entries) {
    const d = new Date(e.message.createdAt);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    const last = groups[groups.length - 1];
    if (last && last.dayKey === key) last.items.push(e);
    else groups.push({ dayKey: key, dayLabel: label, items: [e] });
  }

  const directionIcon: Record<string, string> = {
    in: "←",
    out: "→",
    internal: "·",
  };

  return (
    <div className="px-4 py-3 border-b border-gray-200">
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-2">
        Timeline
      </div>
      <div className="space-y-3">
        {groups.map((g) => (
          <div key={g.dayKey}>
            <div className="text-[10px] text-gray-400 font-medium mb-1 sticky">
              {g.dayLabel}
            </div>
            <div className="space-y-1">
              {g.items.map((e) => {
                const isCurrent = e.sourceConv.id === currentConvId;
                const time = new Date(e.message.createdAt).toLocaleTimeString(
                  "en-GB",
                  { hour: "2-digit", minute: "2-digit" },
                );
                return (
                  <div
                    key={e.message.id}
                    className={`rounded border px-2 py-1.5 ${
                      isCurrent
                        ? "bg-gray-100 border-gray-300"
                        : "bg-white border-gray-200"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <EntityBadge id={e.sourceConv.primaryEntity} />
                      <span className="text-[9px] text-gray-500 font-mono">
                        {directionIcon[e.message.direction] ?? "·"}
                      </span>
                      <span className="text-[9px] text-gray-500 truncate max-w-[140px]">
                        {e.sellerLineLabel}
                      </span>
                      <span
                        className="text-[9px] text-gray-400 ml-auto tabular-nums"
                        suppressHydrationWarning
                      >
                        {time}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-700 leading-snug line-clamp-2">
                      {e.message.body || (
                        <span className="italic text-gray-400">
                          [{e.message.eventType ?? "system"}]
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

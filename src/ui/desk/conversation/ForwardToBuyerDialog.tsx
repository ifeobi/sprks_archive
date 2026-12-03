"use client";

/* ═══ ForwardToBuyerDialog — forward a message to anyone, on their channel ═══

   Native-WhatsApp-style forward. Opened from a message's ⌄ menu (single or
   multi-select) or the conversation header. Forwards ANY content — text, voice
   note, photo, video, document, or a whole email — to any contact, sent on the
   destination's own channel (their WhatsApp or their email).

   - Files are RE-SENT by reference (their existing storagePath) — no re-upload.
   - Filenames are ALWAYS neutralised by buildForwardBundle so the sender's
     original (cost-leaking) filename never travels. Text/email body rides as the
     editable note, so the operator sees + can trim it before it goes.
   - Channel routing: the destination contact's channel decides. WhatsApp if they
     have a number, email if they have an address; when they have both it defaults
     to the SAME channel as the source message, with a switch.
   - Sender identity is HARD-GATED: every send goes out an explicitly-chosen
     connected line (a WhatsApp line or an email mailbox) of the SAME legal entity
     as the source thread, and enqueueOutbound is NEVER called without a real
     credentialId — so a BR-sourced item can't leave a GD/OJ number/address.
   - The whole message goes as ONE queued send: media first (note as the photo's
     caption), voice notes + documents after — the worker sends a message's
     attachments in array order.

   Mirrors ReleaseDialog (per-attachment selection + delivery-line picker). */

import { useEffect, useMemo, useState } from "react";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";
import { useContacts } from "@/lib/supabase/useContacts";
import { useAllConnections, getConnectionIdentity, connectionKeyBrand } from "@/data/integrations";
import { handleFromKey, keyHandle } from "@/lib/inbox/brandKey";
import { phoneDigits } from "@/logic/desk/phoneMatch";
import { legalEntityOf } from "@/data/access-control";
import { ContactPicker } from "@/ui/shared/ContactPicker";
import { enqueueOutbound } from "@/lib/supabase/pendingMessagesRepo";
import { ensureConversation } from "@/lib/supabase/inboxRepo";
import { markLocalSendFailure } from "@/lib/supabase/localSendFailures";
import { buildForwardBundle, type ForwardSourceAttachment } from "@/logic/desk/forwardBundle";
import { attKind, attImageSrc } from "@/ui/desk/conversation/AttachmentCard";
import type { Attachment, Channel, Conversation } from "@/data/conversations";

type ForwardChannel = "whatsapp" | "email";

type ForwardToBuyerDialogProps = {
  open: boolean;
  conversation: Conversation | null;
  /** The signed thread attachments (ConversationPanel already builds these). */
  attachments: Attachment[];
  onClose: () => void;
  /** Per-message forward (v3 hover menu): prefill the note with the message's
      own text. A TEXT-ONLY forward is legal — the note goes out as the body. */
  initialNote?: string;
  /** Per-message forward: pre-tick exactly these files (by storagePath). */
  preselectPaths?: string[];
  /** Channel of the source message(s). When the destination contact has both a
      number and an address, the forward defaults to this same channel. */
  sourceChannel?: Channel;
  /** Subject of the source email (email forwards only) — becomes "Fwd: …". */
  sourceSubject?: string;
  /** Fires ONCE per successful send, right before the dialog closes, with the
      ids a caller needs to record the send elsewhere (the Trading Relay's
      confirm contract): the destination conversation, the persisted message
      row, and the queue row. Function-only — no display change. Failures
      inside the callback must never block or un-send anything. */
  onSendComplete?: (info: {
    conversationId: string;
    messageId: string | null;
    queueId: string;
  }) => void;
  /** FUNCTION-ONLY preset (Trading Relay): open the dialog already pointed at a
      known recipient so the operator confirms + sends rather than searching for
      the contact. Display-neutral — the ContactPicker renders exactly as today,
      it just starts filled. Carries the handles directly (the agent payload has
      them), so the pick works without a contacts-list round-trip. Null / absent
      ⇒ the normal "pick a contact" flow, unchanged. */
  presetRecipient?: {
    id?: string | number;
    uuid?: string;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
  } | null;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function storagePathOf(a: Attachment): string {
  const sp = (a as any).storagePath;
  return typeof sp === "string" ? sp.trim() : "";
}
function isAudio(a: Attachment): boolean {
  return (a.mimeType || "").toLowerCase().startsWith("audio/");
}

export function ForwardToBuyerDialog({
  open,
  conversation,
  attachments,
  onClose,
  initialNote,
  preselectPaths,
  sourceChannel,
  sourceSubject,
  onSendComplete,
  presetRecipient,
}: ForwardToBuyerDialogProps) {
  const store = useDeskStore();
  const toast = useToast();
  const { contacts } = useContacts();
  const allConnections = useAllConnections();

  /* Forwardable = any stored file (has a storagePath): photos, videos, voice
     notes, documents. Voice notes now included — the worker sends audio with
     ptt:true so they render as a real voice note on the buyer's side. */
  const forwardable = useMemo(
    () => attachments.filter((a) => storagePathOf(a)),
    [attachments],
  );

  /* Eligible sender lines: connected lines the operator may use, of the SAME
     legal entity as the source thread (so a BR item can't be forwarded out a
     GD/OJ number/address). Split by channel — WhatsApp lines and email mailboxes
     are picked separately depending on how the destination is reached. */
  const legalEntity = legalEntityOf(conversation?.primaryEntity);
  const waLines = useMemo(
    () =>
      allConnections.filter(
        (c) =>
          c.catalogId === "whatsapp" &&
          c.status === "connected" &&
          store.canUseLine(c) &&
          (c.entityId ?? "") === legalEntity,
      ),
    [allConnections, store, legalEntity],
  );
  const emailLines = useMemo(
    () =>
      allConnections.filter(
        (c) =>
          c.catalogId === "email" &&
          c.status === "connected" &&
          store.canUseLine(c) &&
          (c.entityId ?? "") === legalEntity,
      ),
    [allConnections, store, legalEntity],
  );

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [buyerName, setBuyerName] = useState("");
  const [buyerContact, setBuyerContact] = useState<any>(null);
  const [priceText, setPriceText] = useState("");
  const [channel, setChannel] = useState<ForwardChannel>("whatsapp");
  const [deliveryConnectionId, setDeliveryConnectionId] = useState("");
  const [sending, setSending] = useState(false);

  const activeLines = channel === "email" ? emailLines : waLines;

  /* The chosen contact's handles for each channel. */
  const destPhone: string =
    (buyerContact?.whatsapp as string) || (buyerContact?.phone as string) || "";
  const destEmail: string = (buyerContact?.email as string) || "";
  const waOk = Boolean(destPhone) && waLines.length > 0;
  const emailOk = Boolean(destEmail) && emailLines.length > 0;

  const defaultLineFor = (ch: ForwardChannel): string => {
    const ls = ch === "email" ? emailLines : waLines;
    const convLine = conversation?.connectionId;
    return convLine && ls.some((c) => c.id === convLine) ? convLine : ls[0]?.id ?? "";
  };
  const chooseChannel = (ch: ForwardChannel) => {
    setChannel(ch);
    setDeliveryConnectionId(defaultLineFor(ch));
  };

  /* Re-init on every open/close transition (mirror ReleaseDialog). `key` is the
     thread id while open, "" while closed — so closing resets lastKey to "",
     and the NEXT open (even on the SAME thread) re-runs the init below. Without
     the close branch, a successful send left `sending` true and reopening the
     same thread skipped the reset, freezing the button at "Forwarding…". */
  const presetKey = presetRecipient
    ? String(presetRecipient.uuid ?? presetRecipient.id ?? presetRecipient.name ?? "preset")
    : "";
  const key = open ? `${conversation?.id ?? ""}|${presetKey}` : "";
  const [lastKey, setLastKey] = useState("");
  if (key !== lastKey) {
    setLastKey(key);
    if (key) {
      setSending(false);
      setSelected(new Set(preselectPaths ?? []));
      setPriceText(initialNote ?? "");
      if (presetRecipient) {
        /* Relay preset — open pointed at the known recipient (handles ride on
           the preset, so no contacts round-trip). Channel picked exactly like
           onPickBuyer: honor the source channel when reachable, else whatever
           the recipient can actually receive. */
        setBuyerContact(presetRecipient);
        setBuyerName(presetRecipient.name ?? "");
        const phone = (presetRecipient.whatsapp || presetRecipient.phone || "") as string;
        const email = (presetRecipient.email || "") as string;
        const canWa = Boolean(phone) && waLines.length > 0;
        const canEmail = Boolean(email) && emailLines.length > 0;
        const preferred: ForwardChannel =
          sourceChannel === "email" && canEmail
            ? "email"
            : sourceChannel === "whatsapp" && canWa
              ? "whatsapp"
              : canWa
                ? "whatsapp"
                : canEmail
                  ? "email"
                  : sourceChannel === "email"
                    ? "email"
                    : "whatsapp";
        setChannel(preferred);
        setDeliveryConnectionId(defaultLineFor(preferred));
      } else {
        setBuyerName("");
        setBuyerContact(null);
        /* Default to the source message's channel; corrected to what the picked
           contact can actually receive on the moment they're chosen. */
        const initCh: ForwardChannel = sourceChannel === "email" ? "email" : "whatsapp";
        setChannel(initCh);
        setDeliveryConnectionId(defaultLineFor(initCh));
      }
    }
  }

  /* Heal the send-from line whenever it is empty or no longer among the
     eligible lines while lines ARE available. The render-time init above runs
     on the dialog's very FIRST render — when this instance is mounted lazily
     (the relay flow mounts it at approve time), useAllConnections can still be
     empty on that render, so defaultLineFor picked "" and nothing ever re-ran:
     the Forward button stayed dead with "via —" (live-caught 2026-07-19, the
     relay's whole send leg was unreachable). This effect re-picks as soon as
     the lines land; it never overrides a valid operator choice. */
  useEffect(() => {
    if (!open) return;
    if (activeLines.length === 0) return;
    if (deliveryConnectionId && activeLines.some((c) => c.id === deliveryConnectionId)) return;
    setDeliveryConnectionId(defaultLineFor(channel));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeLines, channel, deliveryConnectionId]);

  if (!open || !conversation) return null;

  const toggle = (sp: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(sp)) next.delete(sp);
      else next.add(sp);
      return next;
    });

  const onPickBuyer = (c: { id?: string | number; name: string }) => {
    const full =
      contacts.find((x: any) => x?.id === c.id) ??
      contacts.find((x: any) => (x?.name ?? "") === c.name) ??
      null;
    setBuyerContact(full);
    setBuyerName(c.name);
    /* Pick the channel this contact can actually be reached on: prefer the
       source message's channel, else whichever is connectable. */
    const phone = (full?.whatsapp as string) || (full?.phone as string) || "";
    const email = (full?.email as string) || "";
    const canWa = Boolean(phone) && waLines.length > 0;
    const canEmail = Boolean(email) && emailLines.length > 0;
    const preferred: ForwardChannel =
      sourceChannel === "email" && canEmail
        ? "email"
        : sourceChannel === "whatsapp" && canWa
          ? "whatsapp"
          : canWa
            ? "whatsapp"
            : canEmail
              ? "email"
              : sourceChannel === "email"
                ? "email"
                : "whatsapp";
    chooseChannel(preferred);
  };

  const handle = channel === "email" ? destEmail : destPhone;
  const deliveryLine = activeLines.find((c) => c.id === deliveryConnectionId);
  const deliveryLabel = deliveryLine ? getConnectionIdentity(deliveryLine).displayName : "—";
  const channelWord = channel === "email" ? "Email" : "WhatsApp";
  const bothAvailable = waOk && emailOk;
  const hasAudioSelected = forwardable.some((a) => selected.has(storagePathOf(a)) && isAudio(a));

  const canSend =
    !sending &&
    Boolean(buyerContact) &&
    Boolean(handle) &&
    activeLines.length > 0 &&
    Boolean(deliveryConnectionId) &&
    (selected.size > 0 || priceText.trim().length > 0);

  const handleSend = async () => {
    if (!buyerContact) {
      toast.show("Pick who to forward to first.", "warn");
      return;
    }
    if (!handle) {
      toast.show(
        `${buyerContact?.name ?? "This contact"} has no ${
          channel === "email" ? "email address" : "WhatsApp/phone"
        } on file.`,
        "warn",
      );
      return;
    }
    const lineId = deliveryConnectionId;
    if (!lineId) {
      toast.show(`No ${channelWord} line to send from.`, "warn");
      return;
    }
    const picks = forwardable.filter((a) => selected.has(storagePathOf(a)));
    if (picks.length === 0 && priceText.trim().length === 0) {
      toast.show("Pick a file or write a note to forward.", "warn");
      return;
    }

    setSending(true);
    try {
      /* Find-or-create the destination's thread on this line so the forward
         lands in a real conversation the operator can see — AND so the queue
         insert below is accepted. enqueueOutbound runs in-browser under the
         operator's anon JWT, where the pending_messages INSERT RLS only admits a
         conversation_id already present in public.conversations. A synthetic,
         never-persisted id is rejected → "Couldn't queue the forward". So we
         persist the thread first.

         A contact may be keyed by EITHER a numeric legacy id OR, after a merge/
         import (legacy_id nulled), only a UUID. Resolve on the key we have. */
      const legacyId = Number(buyerContact?.id);
      const hasNumericId = Number.isFinite(legacyId);
      const buyerUuid: string | undefined =
        typeof buyerContact?.uuid === "string" ? buyerContact.uuid : undefined;

      let buyerConvId: string;
      let seedConv: Conversation;
      /* Reuse the buyer's thread by (channel × BRAND × HANDLE) — the full
         worker identity (per-brand keying, fdb2483) — not by exact line: one
         brand can own two lines, so a same-brand thread that arrived on the
         brand's OTHER line IS this forward's destination (each message still
         leaves on the picked line via its own per-message connectionId).
         Matching only on lineId would mint a phantom local duplicate that
         ensureConversation then resolves away server-side but leaves
         lingering in the open inbox list. The HANDLE must match too: a
         contact with two numbers/addresses has one thread PER handle under a
         brand, and the queue targets the picked handle — reusing a sibling
         handle's thread would store the visible record where the reply will
         never land (Codex review 2026-07-11). The brand comes from the
         line's raw non-secret mirror (credentials.brand), not the
         WhatsApp-only display field — the worker applies the OJ storefront
         override to email lines too. If the picked line isn't in the
         hydrated connections list, fall back to the old exact-line match —
         never guess a brand. */
      const destLine = allConnections.find((c) => c.id === lineId);
      /* Brand + handle both resolve through the SHARED definitions every
         conversation writer uses (connectionKeyBrand / keyHandle) so this reuse
         check can never disagree with the key the persist path mints. */
      const destBrand = destLine ? connectionKeyBrand(destLine) : null;
      const normHandle = (v: string | undefined | null): string | null =>
        keyHandle(channel, v, phoneDigits);
      const wantHandle = normHandle(handle);
      const threadHandles = (c: Conversation): (string | null)[] => {
        const anyC = c as unknown as {
          brandKey?: string;
          threadKey?: string;
          contactEmail?: string;
          contactWhatsapp?: string;
          contactPhone?: string;
          unlinkedSender?: { handle?: string };
        };
        const fromKey = anyC.brandKey ?? anyC.threadKey;
        return [
          fromKey ? normHandle(handleFromKey(fromKey)) : null,
          ...(channel === "email"
            ? [normHandle(anyC.contactEmail)]
            : [normHandle(anyC.contactWhatsapp), normHandle(anyC.contactPhone)]),
          normHandle(anyC.unlinkedSender?.handle),
        ];
      };
      const matches = (
        hasNumericId
          ? store.getConversationsForContact(legacyId)
          : buyerUuid
            ? store.getConversationsForContactUuid(buyerUuid)
            : []
      ).filter((c) =>
        destBrand && wantHandle
          ? c.primaryChannel === channel &&
            String(c.primaryEntity ?? "").toLowerCase() === destBrand &&
            threadHandles(c).includes(wantHandle)
          : c.connectionId === lineId,
      );
      /* Deterministic pick: when a brand-keyed row AND a not-yet-adopted legacy
         twin (same brand+handle, brand_key null) both match, prefer the
         brand-keyed one — it is the worker's canonical thread, so the customer's
         replies (brand_key-keyed) and this forward land in the SAME row. Store
         order is otherwise arbitrary (Codex review 2026-07-11). */
      const existing = [...matches].sort((a, b) => {
        const ak = (a as { brandKey?: string }).brandKey ? 0 : 1;
        const bk = (b as { brandKey?: string }).brandKey ? 0 : 1;
        return ak - bk;
      });

      if (existing[0]) {
        buyerConvId = existing[0].id;
        seedConv = existing[0];
      } else if (hasNumericId || buyerUuid) {
        /* Brand-new destination thread. createWalkInConversation only dispatches
           to local state — the public.conversations upsert otherwise runs LATER
           in a DeskStore effect, after this synchronous enqueue. So persist the
           row NOW and await it. Pass contactUuid (always available) so a
           UUID-only contact is properly linked; contactId only when a numeric
           mirror exists. Pass the channel handle so the new row gets a real
           thread_key (whatsapp:<digits> / email:<addr>) — without it the row is
           keyless and the contact's later inbound reply (deduped by thread_key
           in the worker) spawns a SECOND conversation instead of landing here. */
        const created = store.createWalkInConversation({
          contactId: hasNumericId ? legacyId : undefined,
          contactUuid: buyerUuid,
          connectionId: lineId,
          primaryEntity: conversation.primaryEntity,
          createdByUserId: store.currentUserId,
          primaryChannel: channel,
          ...(channel === "email" ? { contactEmail: handle } : { contactWhatsapp: handle }),
        });
        /* Queue under the RESOLVED conversation's display id (`key`), never the
           local created.id — if the contact messaged this line inbound before,
           the worker already owns a row for it and ensureConversation resolves
           that row (its key is what the pending_messages RLS accepts). */
        const persisted = await ensureConversation(created as any);
        buyerConvId = persisted.key;
        seedConv = created;
      } else {
        /* No usable contact key at all (shouldn't happen — every picked contact
           carries a UUID). Fail honestly instead of queueing a doomed send. */
        toast.show(
          "This contact can't receive a forward yet — open a conversation with them first.",
          "error",
        );
        setSending(false);
        return;
      }

      const sources: ForwardSourceAttachment[] = picks.map((a) => ({
        storagePath: storagePathOf(a),
        mimeType: a.mimeType || "application/octet-stream",
        sizeBytes: a.sizeBytes,
      }));
      const bundle = buildForwardBundle(sources, priceText);

      /* Email needs a subject. Reuse the source email's subject as "Fwd: …"
         (don't double-prefix an already Fwd:/Re: subject); fall back to a
         neutral label. WhatsApp carries no subject. */
      const emailSubject =
        channel === "email"
          ? (() => {
              const raw = (sourceSubject ?? "").trim() || "Forwarded message";
              /* Only skip prefixing when it's ALREADY a forward — a "Re: …"
                 reply subject must become "Fwd: Re: …" so it reads as a forward,
                 not another reply (native email clients do exactly this). */
              return /^fwd:/i.test(raw) ? raw : `Fwd: ${raw}`;
            })()
          : undefined;

      /* The visible record shows the SAME neutralised filenames the buyer
         receives — never the sender's cost-leaking original. Keep each picked
         file (so thumbnails render) but swap its name for the bundle's
         neutralised one, matched by storage path (bundle reorders media-first,
         so index matching wouldn't be safe). */
      const neutralNameByPath = new Map(
        bundle.attachments.map((b) => [b.storagePath, b.filename]),
      );
      const visibleAttachments = picks.map((a) => ({
        ...a,
        fileName: neutralNameByPath.get(storagePathOf(a)) ?? a.fileName,
      }));

      /* Mirror the normal outbound path: record a CLIENT-VISIBLE message in the
         destination thread FIRST, then key the queue row to it, so the forwarded
         bundle shows in the thread with a queued/sent/failed chip instead of
         vanishing into the send queue. */
      const seeded = store.seedForwardedMessage({
        conversation: seedConv,
        queuedKey: buyerConvId,
        body: bundle.body,
        attachments: visibleAttachments,
        connectionId: lineId,
        forwardedFromConversationId: conversation.id,
        channel,
        subject: emailSubject,
      });
      const clientMessageId = seeded?.id ?? null;

      /* The durable record must exist BEFORE anything is sent — if the message
         row failed to write, a sent forward would reach the recipient but
         vanish from the operator's thread on reload (a silent audit hole). So
         a failed persist ABORTS the send: the local copy is flipped to the
         honest "not sent" failure chip with Resend, and no queue row is made. */
      const persisted = seeded ? await seeded.persist : false;
      if (!persisted) {
        if (clientMessageId) {
          markLocalSendFailure({
            conversationId: buyerConvId,
            messageId: clientMessageId,
            channel,
            reason: "Not sent — couldn't save the message record. Try again.",
            at: Date.now(),
            targetHandle: handle,
            body: bundle.body,
            attachments: bundle.attachments,
            metadata: {
              allow_first_message: true,
              forwarded_from: conversation.id,
              ...(emailSubject ? { subject: emailSubject } : {}),
            },
            credentialId: lineId,
          });
        }
        toast.show("Couldn't save the forward — nothing was sent. Try again.", "error");
        setSending(false);
        return;
      }

      const queueId = await enqueueOutbound({
        conversationId: buyerConvId,
        channel,
        targetHandle: handle,
        body: bundle.body,
        attachments: bundle.attachments,
        credentialId: lineId,
        /* Deliberate operator-initiated forward to a chosen recipient — clear the
           anti-ban first-contact guard (WhatsApp; harmless on email), the thread
           is often brand-new. subject carries the email header; client_message_id
           ties the queue row to the visible message so its delivery chip flips. */
        metadata: {
          allow_first_message: true,
          forwarded_from: conversation.id,
          ...(emailSubject ? { subject: emailSubject } : {}),
          ...(clientMessageId ? { client_message_id: clientMessageId } : {}),
        },
      });

      if (!queueId) {
        /* Queue insert failed (network / RLS). Don't leave the visible message
           looking sent — mark it a local send failure so its chip shows
           "! send failed" with Resend, mirroring the composer's failure path. */
        if (clientMessageId) {
          markLocalSendFailure({
            conversationId: buyerConvId,
            messageId: clientMessageId,
            channel,
            reason: "Not sent — couldn't reach the send queue. Try again.",
            at: Date.now(),
            targetHandle: handle,
            body: bundle.body,
            attachments: bundle.attachments,
            metadata: {
              allow_first_message: true,
              forwarded_from: conversation.id,
              ...(emailSubject ? { subject: emailSubject } : {}),
            },
            credentialId: lineId,
          });
        }
        toast.show("Couldn't queue the forward — try again.", "error");
        setSending(false);
        return;
      }
      toast.show(`Forwarded to ${buyerContact?.name ?? "them"} — sending now.`, "success");
      /* The send is DONE (persisted + queued) — a listener's failure must not
         resurrect the dialog or imply the send failed. */
      try {
        onSendComplete?.({
          conversationId: buyerConvId,
          messageId: clientMessageId ?? null,
          queueId,
        });
      } catch {
        /* deliberately swallowed — tracking is the caller's problem */
      }
      onClose();
    } catch {
      toast.show("Forward failed — nothing was sent.", "error");
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[520px] bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-gray-200 bg-emerald-50/40">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-emerald-700">↗ Forward</span>
            <button
              onClick={onClose}
              className="ml-auto text-[14px] text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
          <div className="text-[11px] text-gray-500 mt-1">
            {buyerName ? buyerName : "Pick who to forward to"} · {channelWord} · via{" "}
            <strong>{deliveryLabel}</strong>
          </div>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Destination */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Forward to
            </div>
            <ContactPicker
              value={buyerName}
              onChange={(name) => {
                /* Any free-text edit invalidates a prior dropdown pick: clear the
                   structured contact so a stale contact (and its handle) can
                   never be sent to a newly-typed name. Re-set ONLY by onPick. */
                setBuyerName(name);
                setBuyerContact(null);
              }}
              onPick={onPickBuyer}
              allowQuickAdd={false}
              placeholder="Search a contact…"
              inputClassName="w-full px-3 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white outline-none focus:border-emerald-400"
            />
            {buyerContact && !waOk && !emailOk && (
              <div className="text-[10px] text-amber-600 mt-1">
                No WhatsApp/phone or email on file for this contact — add one on their Contact tab.
              </div>
            )}
          </div>

          {/* Channel switch — only when the contact can be reached BOTH ways */}
          {bothAvailable && (
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                Send on
              </div>
              <div className="flex items-center gap-1.5">
                {(["whatsapp", "email"] as ForwardChannel[]).map((ch) => (
                  <button
                    key={ch}
                    onClick={() => chooseChannel(ch)}
                    className={`px-3 py-1.5 rounded-md text-[11px] font-medium border ${
                      channel === ch
                        ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                        : "border-gray-200 text-gray-500 hover:bg-gray-50"
                    }`}
                  >
                    {ch === "email" ? "Email" : "WhatsApp"}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Files */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Files to forward ({selected.size} of {forwardable.length} selected)
            </div>
            {forwardable.length === 0 ? (
              <div className="text-[11px] text-gray-400 px-2.5 py-2 border border-dashed border-gray-200 rounded-md">
                No files in this thread — you can still forward the note below.
              </div>
            ) : (
              <div className="space-y-1.5">
                {forwardable.map((a) => {
                  const sp = storagePathOf(a);
                  const kind = attKind(a);
                  const isImg = kind === "image";
                  const imgSrc = isImg ? attImageSrc(a) : null;
                  const on = selected.has(sp);
                  const badge =
                    kind === "video"
                      ? "VID"
                      : kind === "audio"
                        ? "AUD"
                        : kind === "pdf"
                          ? "PDF"
                          : kind === "model"
                            ? "3D"
                            : "DOC";
                  const kindLabel = kind === "audio" ? "voice note" : kind;
                  return (
                    <label
                      key={sp}
                      className={`flex items-center gap-2.5 px-2.5 py-2 rounded-md border cursor-pointer ${
                        on
                          ? "border-emerald-300 bg-emerald-50"
                          : "border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggle(sp)}
                        className="accent-emerald-600"
                      />
                      {imgSrc ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imgSrc}
                          alt=""
                          className="w-9 h-9 rounded object-cover border border-gray-200 shrink-0"
                        />
                      ) : (
                        <span className="w-9 h-9 rounded border border-gray-200 flex items-center justify-center text-[9px] font-semibold text-gray-400 uppercase shrink-0">
                          {badge}
                        </span>
                      )}
                      <span className="text-[11px] text-gray-700 flex-1 truncate">
                        {a.fileName || "(file)"}
                      </span>
                      <span className="text-[9px] text-gray-400 uppercase">{kindLabel}</span>
                    </label>
                  );
                })}
              </div>
            )}
            {hasAudioSelected && (
              <div className="text-[10px] text-amber-600 mt-1.5">
                Heads-up: a voice note may name your cost or the sender — check it before sending.
              </div>
            )}
            <div className="text-[10px] text-gray-400 mt-1.5">
              The sender&rsquo;s filename is removed before forwarding.
            </div>
          </div>

          {/* Note / caption */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Note — the recipient sees this {channel === "email" ? "in the message" : "under the photo"}
            </div>
            <textarea
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              rows={3}
              placeholder="e.g. Round 1.01ct D VS1 — $4,500"
              className="w-full px-3 py-2 rounded-md border border-gray-200 text-[12px] outline-none focus:border-emerald-400 resize-y bg-white"
            />
          </div>

          {/* Delivery line */}
          {activeLines.length > 1 && (
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                Send from
              </div>
              <select
                value={deliveryConnectionId}
                onChange={(e) => setDeliveryConnectionId(e.target.value)}
                className="w-full px-3 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white"
              >
                {activeLines.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · {getConnectionIdentity(c).displayName}
                  </option>
                ))}
              </select>
            </div>
          )}
          {buyerContact && handle && activeLines.length === 0 && (
            <div className="text-[11px] text-amber-600">
              No {channelWord} line you can use for this entity — ask an admin for access.
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex items-center gap-2 bg-gray-50/50">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md text-[11px] text-gray-500 hover:bg-gray-100"
          >
            Cancel
          </button>
          <div className="flex-1" />
          <button
            onClick={handleSend}
            disabled={!canSend}
            className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {sending ? "Forwarding…" : "↗ Forward"}
          </button>
        </div>
      </div>
    </div>
  );
}

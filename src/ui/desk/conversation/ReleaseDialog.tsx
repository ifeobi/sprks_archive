"use client";

/* ═══ ReleaseDialog — atelier → client promotion ═══
   Per brief §5.4.
   Shown when a seller clicks "Release to client" on an internal message.
   AI drafts a caption in the client's language, in company voice.
   Atelier-only attachments are locked by default. */

import { useState, useMemo } from "react";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useMessages } from "@/logic/stores/messagesStore";
import { resolveConversationContact } from "@/logic/desk/resolveConversationContact";
import { useToast } from "@/ui/Toast";
import { channelWord } from "@/ui/Icons";
import { useAllConnections, getConnectionIdentity } from "@/data/integrations";
import type { Message, Attachment, Conversation } from "@/data/conversations";
import { draftReleaseCaption } from "@/logic/api/releaseCaption";
import { resolveClientLanguage } from "@/logic/lang/clientLanguage";

type ReleaseDialogProps = {
  open: boolean;
  sourceMessage: Message | null;
  conversation: Conversation | null;
  onClose: () => void;
};

export function ReleaseDialog({
  open,
  sourceMessage,
  conversation,
  onClose,
}: ReleaseDialogProps) {
  const store = useDeskStore();
  const msgs = useMessages();
  const toast = useToast();

  /* Hooks ALWAYS run before any early return */
  const sourceAtts = useMemo(
    () =>
      sourceMessage ? store.getAttachmentsForMessage(sourceMessage.id) : ([] as Attachment[]),
    [sourceMessage, store],
  );
  const sourceAuthor = useMemo(
    () => (sourceMessage?.fromUserId ? store.users.find((u) => u.id === sourceMessage.fromUserId) : null),
    [sourceMessage, store.users],
  );
  const contact = useMemo(
    () => resolveConversationContact(store.contacts, conversation),
    [conversation, store.contacts],
  ) as { name?: string; channel?: string } | null;

  /* The client's language — same resolver as the one-click release path
     in ConversationPanel (manual override > detected from their real
     messages), so both release paths always agree. */
  const detectedLang = useMemo(
    () =>
      resolveClientLanguage(
        contact,
        conversation ? msgs.getConversationMessages(conversation.id) : [],
      ),
    /* messages moved to messagesStore — depend on the array so a late hydrate /
       new inbound refreshes the detected language (Codex P2). */
    [contact, conversation, store, msgs.conversationMessages],
  );

  /* Eligible delivery lines — the LIVE WhatsApp connections the operator may
     use (per-line access), not the retired seller-lines. Hook runs before the
     early return; referenced by the init block's default below. */
  const allConnections = useAllConnections();
  const releaserLines = useMemo(
    () =>
      allConnections.filter(
        (c) =>
          c.catalogId === "whatsapp" &&
          c.status === "connected" &&
          store.canUseLine(c),
      ),
    [allConnections, store],
  );

  const [selectedAttIds, setSelectedAttIds] = useState<Set<string>>(new Set());
  const [caption, setCaption] = useState("");
  const [language, setLanguage] = useState(detectedLang);
  const [deliveryConnectionId, setDeliveryConnectionId] = useState("");

  /* Initialize state when dialog opens with a new source message */
  const key = sourceMessage?.id ?? "";
  const [lastKey, setLastKey] = useState("");
  if (key && key !== lastKey) {
    setLastKey(key);
    const initialAtts = new Set(
      sourceAtts.filter((a) => !a.atelierOnly).map((a) => a.id),
    );
    setSelectedAttIds(initialAtts);
    setLanguage(detectedLang);
    setCaption(
      draftReleaseCaption({
        sourceBody: sourceMessage?.body ?? "",
        signedByUserName: sourceAuthor?.name ?? "Team",
        entity: conversation?.primaryEntity ?? "br",
        language: detectedLang,
      }),
    );
    /* Default delivery line: the conversation's own line ONLY if it's one the
       operator may actually use (accessible + connected — i.e. present in
       releaserLines), else the first accessible line. Without the membership
       check a restricted operator opening Release on a forbidden-line thread
       would pre-select that forbidden line. */
    const convLine = conversation?.connectionId;
    const defaultLine =
      convLine && releaserLines.some((c) => c.id === convLine)
        ? convLine
        : releaserLines[0]?.id;
    setDeliveryConnectionId(defaultLine ?? "");
  }

  if (!open || !sourceMessage || !conversation) return null;

  const toggleAtt = (id: string) => {
    setSelectedAttIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const regenerateCaption = () => {
    setCaption(
      draftReleaseCaption({
        sourceBody: sourceMessage.body,
        signedByUserName: sourceAuthor?.name ?? "Team",
        entity: conversation.primaryEntity,
        language,
      }),
    );
  };

  const handleSend = () => {
    if (!caption.trim()) {
      toast.show("Caption cannot be empty", "warn");
      return;
    }
    store.releaseMessage(sourceMessage.id, {
      clientBody: caption,
      clientLanguage: language,
      clientChannel: conversation.primaryChannel,
      releasedByUserId: store.currentUserId,
      signedByUserId: sourceMessage.fromUserId ?? store.currentUserId,
      connectionId: deliveryConnectionId || conversation.connectionId,
      attachmentIds: Array.from(selectedAttIds),
    });
    toast.show("Released to client", "success");
    onClose();
  };

  const deliveryLine = allConnections.find((c) => c.id === deliveryConnectionId);
  const deliveryLineLabel = deliveryLine
    ? getConnectionIdentity(deliveryLine).displayName
    : "—";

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
            <span className="text-[14px] font-bold text-emerald-700">
              ↗ Release to client
            </span>
            <button
              onClick={onClose}
              className="ml-auto text-[14px] text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
          <div className="text-[11px] text-gray-500 mt-1">
            {contact?.name ?? "Client"} · {channelWord(conversation.primaryChannel)} · delivering via{" "}
            <strong>{deliveryLineLabel}</strong>
          </div>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* Attachments selector */}
          {sourceAtts.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                Attachments ({selectedAttIds.size} of {sourceAtts.length} selected)
              </div>
              <div className="space-y-1.5">
                {sourceAtts.map((a) => (
                  <label
                    key={a.id}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-md border cursor-pointer ${
                      selectedAttIds.has(a.id)
                        ? "border-emerald-300 bg-emerald-50"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedAttIds.has(a.id)}
                      onChange={() => toggleAtt(a.id)}
                      disabled={a.atelierOnly && !selectedAttIds.has(a.id)}
                      className="accent-emerald-600"
                    />
                    <span className="text-[11px] text-gray-700 flex-1 truncate">
                      {a.fileName}
                    </span>
                    <span className="text-[9px] text-gray-400 uppercase">{a.type}</span>
                    {a.atelierOnly && (
                      <span
                        className="text-[9px] text-amber-600 font-semibold"
                        title="Atelier-only — double-confirm before releasing"
                      >
                        🔒 ATELIER ONLY
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Language picker */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Caption language
            </div>
            <div className="flex items-center gap-1">
              {(["en", "fr", "de", "ru", "it"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => {
                    setLanguage(l);
                    setCaption(
                      draftReleaseCaption({
                        sourceBody: sourceMessage.body,
                        signedByUserName: sourceAuthor?.name ?? "Team",
                        entity: conversation.primaryEntity,
                        language: l,
                      }),
                    );
                  }}
                  className={`px-2.5 py-1 rounded text-[10px] font-medium uppercase transition-colors ${
                    language === l
                      ? "bg-gray-900 text-white"
                      : "text-gray-500 hover:bg-gray-100"
                  }`}
                >
                  {l}
                </button>
              ))}
              <button
                onClick={regenerateCaption}
                className="ml-auto text-[10px] text-gray-600 hover:text-gray-700 font-medium"
              >
                ✦ Re-draft
              </button>
            </div>
          </div>

          {/* Caption editor */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Caption — client sees this
            </div>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={7}
              className="w-full px-3 py-2 rounded-md border border-gray-200 text-[12px] outline-none focus:border-emerald-400 resize-y bg-white"
            />
          </div>

          {/* Delivery line picker */}
          {releaserLines.length > 1 && (
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                Delivery line
              </div>
              <select
                value={deliveryConnectionId}
                onChange={(e) => setDeliveryConnectionId(e.target.value)}
                className="w-full px-3 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white"
              >
                {releaserLines.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · {getConnectionIdentity(c).displayName}
                  </option>
                ))}
              </select>
              <div className="text-[10px] text-gray-400 mt-1">
                Client sees the message as signed by{" "}
                <strong>{sourceAuthor?.name ?? "Team"}</strong>, delivered via{" "}
                <strong>{deliveryLineLabel}</strong>.
              </div>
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
            className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700"
          >
            ↗ Send to client
          </button>
        </div>
      </div>
    </div>
  );
}

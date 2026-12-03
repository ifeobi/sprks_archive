"use client";

/* FilingDrawer — confirm WHO sent an inbound file, then file it to a contact
   + (optionally) a piece / inquiry. This is the promote-on-confirm step: the
   file has been sitting on its source conversation with only a raw sender
   handle; here a human confirms identity and the file gets real links.

   - File to client (REQUIRED): ContactPicker with inline quick-add — picking
     an existing contact OR creating a new lead on the spot both work, which is
     exactly the new-sender case (no contact existed yet).
   - Piece / Inquiry (optional): link the file to the workshop piece or the
     commercial inquiry it's about.

   420px slide-in scoped to the tray pane (the pane is `relative`). */

import { useEffect, useMemo, useState } from "react";
import type { Attachment } from "@/data/conversations";
import type { TrayItem, FilingDraft } from "@/data/filing";
import { cleanFilename, type FilingSuggestion, type Confidence } from "@/data/filing-suggest";
import { AttachmentCard } from "@/ui/desk/conversation/AttachmentCard";
import { useSignedAttachments } from "@/ui/desk/conversation/useSignedAttachments";
import { ContactPicker } from "@/ui/shared/ContactPicker";
import { CatalogPiecePicker } from "@/ui/shared/CatalogPiecePicker";
import { InquiryPicker } from "@/ui/shared/InquiryPicker";
import { ChannelIcon } from "@/ui/Icons";
import { EntityBadge } from "@/ui/Shared";
import { useContacts } from "@/lib/supabase/useContacts";

const INPUT_CLS =
  "w-full px-2.5 py-1.5 text-[12px] rounded-md border border-gray-300 bg-white text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-gray-400";

const LABEL_CLS = "text-[10px] font-semibold uppercase tracking-wide text-gray-400";

export function FilingDrawer({
  item,
  att,
  suggestion,
  onClose,
  onFile,
}: {
  item: TrayItem;
  /** The Attachment built from the item (used for the inline preview). */
  att: Attachment;
  /** Stage-4 AI suggestion — pre-fills the fields; the operator confirms/edits.
      Never files on its own. */
  suggestion?: FilingSuggestion;
  onClose: () => void;
  /** Commit — the parent persists the record + toasts + closes. */
  onFile: (draft: FilingDraft) => void;
}) {
  const { contacts } = useContacts();
  const existingIds = useMemo(
    () => new Set((contacts as Array<{ id?: unknown }>).map((c) => String(c?.id))),
    [contacts],
  );

  // Fields start empty; the AI suggestion is applied by the effect below (which
  // also catches a suggestion that arrives LATE — live contacts/pieces often load
  // after the drawer opens). Nothing is saved until "File this file".
  const [contactName, setContactName] = useState("");
  const [contactId, setContactId] = useState<number | string | null>(null);
  const [createdContact, setCreatedContact] = useState(false);
  const [pieceId, setPieceId] = useState("");
  const [pieceName, setPieceName] = useState("");
  const [inquiryId, setInquiryId] = useState("");
  const [inquiryTitle, setInquiryTitle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [note, setNote] = useState("");
  const [dismissedHint, setDismissedHint] = useState(false);
  /* Once the operator touches a field (or Clears), stop auto-applying the
     suggestion so a late recompute can never clobber their input. */
  const [userEdited, setUserEdited] = useState(false);

  // Apply the suggestion on mount AND when it changes — unless the operator has
  // edited or dismissed it. Keyed on the suggestion's values so it doesn't loop on
  // the per-render object identity.
  const sgKey = suggestion
    ? `${suggestion.contact?.value.id}|${suggestion.contact?.value.name}|${suggestion.piece?.value.id}|${suggestion.inquiry?.value.id}|${suggestion.name}`
    : "";
  useEffect(() => {
    if (!suggestion || userEdited || dismissedHint) return;
    setContactName(suggestion.contact?.value.name ?? "");
    setContactId(suggestion.contact?.value.id ?? null);
    setPieceId(suggestion.piece?.value.id ?? "");
    setPieceName(suggestion.piece?.value.name ?? "");
    setInquiryId(suggestion.inquiry?.value.id ?? "");
    setInquiryTitle(suggestion.inquiry?.value.title ?? "");
    // Only prefill the generated NAME when the suggestion is actually surfaced (has
    // a contact/piece/inquiry → the banner shows). For the honest tail (an unknown
    // sender + unparseable name) leave it blank so the file keeps its original name
    // instead of a silent "Ring"/"002" relabel.
    const surfaced = !!(suggestion.contact || suggestion.piece || suggestion.inquiry);
    setDisplayName(surfaced ? suggestion.name ?? "" : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sgKey, userEdited, dismissedHint]);

  /* Sign the preview attachment (no-op for inline/data-URI files). */
  const signed = useSignedAttachments(useMemo(() => [att], [att]));
  const previewAtt = signed[0] ?? att;

  /* The clean name WITHOUT a client prefix — used when the operator overrides the
     suggested client, so the old "Client · …" prefix doesn't survive. */
  const bareCleanName = useMemo(() => cleanFilename(item.file.filename).cleanName, [item.file.filename]);

  /* The operator changed the client → the suggested piece/inquiry + client-prefixed
     name were tied to the OLD client and must NOT carry into the filing. Clears them
     (a user-typed name is preserved; only the still-suggested prefixed name resets). */
  const onClientChanged = () => {
    setUserEdited(true);
    setPieceId("");
    setPieceName("");
    setInquiryId("");
    setInquiryTitle("");
    setDisplayName((d) => (suggestion && d === suggestion.name ? bareCleanName : d));
  };

  /* Escape closes — matches the canonical drawer behaviour. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canFile = contactName.trim().length > 0;

  const submit = () => {
    if (!canFile) return;
    onFile({
      contactId,
      contactName: contactName.trim(),
      catalogPieceId: pieceId || null,
      pieceName: pieceName || null,
      linkedInquiryId: inquiryId || null,
      inquiryTitle: inquiryTitle || null,
      createdContact,
      displayName: displayName.trim() || null,
      note: note.trim() || null,
    });
  };

  /* Clear everything the suggestion pre-filled — INCLUDING the suggested name (it's
     client-prefixed, so a stale "Peter · …" must not survive after clearing Peter)
     — so the operator starts clean. dismissedHint stops the effect re-applying. */
  const clearSuggestion = () => {
    setContactName("");
    setContactId(null);
    setCreatedContact(false);
    setPieceId("");
    setPieceName("");
    setInquiryId("");
    setInquiryTitle("");
    setDisplayName("");
    setDismissedHint(true);
  };

  const sg = suggestion;
  const hasSuggestion = !!(sg && (sg.contact || sg.piece || sg.inquiry));
  const CONF_DOT: Record<Confidence, string> = {
    high: "bg-emerald-500",
    medium: "bg-amber-500",
    low: "bg-gray-400",
  };
  const CONF_LABEL: Record<Confidence, string> = { high: "high", medium: "likely", low: "a guess" };

  const channel = item.source.channel;

  return (
    <>
      <div className="absolute inset-0 z-30 bg-black/10" onClick={onClose} aria-label="Close" />
      <div
        className="absolute top-0 right-0 bottom-0 z-40 w-[420px] bg-white border-l border-gray-200 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
        style={{ transition: "transform 180ms ease-out" }}
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-2.5 border-b border-gray-200 flex items-center gap-2 bg-gray-50/80">
          <span className="text-[13px] font-semibold text-gray-800">File this file</span>
          <EntityBadge id={item.entity} />
          <button
            type="button"
            onClick={onClose}
            className="ml-auto text-gray-400 hover:text-gray-700 text-[15px] leading-none px-1"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4">
          {/* File preview */}
          <div>
            <div className={LABEL_CLS}>The file</div>
            <div className="mt-1.5">
              <AttachmentCard att={previewAtt} />
            </div>
          </div>

          {/* Where it came from — raw sender identity, conversation-first */}
          <div className="rounded-md border border-gray-200 bg-gray-50/60 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] text-gray-700">
              <ChannelIcon channel={channel} mode="badge" />
              <span className="font-medium truncate">
                {item.senderName ?? item.senderHandle ?? "Unknown sender"}
              </span>
            </div>
            {item.senderName && item.senderHandle && (
              <div className="text-[10.5px] text-gray-500 mt-0.5 truncate">{item.senderHandle}</div>
            )}
            <div className="text-[10px] text-gray-400 mt-1 leading-snug">
              {item.source.kind === "message" ? (
                <>Stays on conversation <span className="font-mono">{item.source.conversationId}</span> until you confirm who sent it.</>
              ) : (
                <>Uploaded from {item.source.site} — confirm who sent it.</>
              )}
            </div>
          </div>

          {/* AI suggestion (Stage 4) — these fields are PRE-FILLED below; this
              banner shows what was guessed + why + how confident, so the operator
              confirms or changes. Nothing is filed until they click the button. */}
          {hasSuggestion && !dismissedHint && (
            <div className="rounded-md border border-indigo-200 bg-indigo-50/60 px-3 py-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-indigo-500">
                  Suggested — confirm or change
                </span>
                <button
                  type="button"
                  onClick={clearSuggestion}
                  className="ml-auto text-[10px] text-indigo-400 hover:text-indigo-700 underline"
                >
                  Clear
                </button>
              </div>
              <div className="mt-1.5 space-y-1">
                {sg?.contact && (
                  <div className="flex items-start gap-1.5 text-[11px] text-gray-700">
                    <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${CONF_DOT[sg.contact.confidence]}`} />
                    <span>
                      <b>Client:</b> {sg.contact.value.name}{" "}
                      <span className="text-gray-400">
                        ({CONF_LABEL[sg.contact.confidence]} — {sg.contact.reasons.join("; ")})
                      </span>
                    </span>
                  </div>
                )}
                {sg?.piece && (
                  <div className="flex items-start gap-1.5 text-[11px] text-gray-700">
                    <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${CONF_DOT[sg.piece.confidence]}`} />
                    <span>
                      <b>Piece:</b> {sg.piece.value.name}{" "}
                      <span className="text-gray-400">({sg.piece.reasons.join("; ")})</span>
                    </span>
                  </div>
                )}
                {sg?.inquiry && (
                  <div className="flex items-start gap-1.5 text-[11px] text-gray-700">
                    <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${CONF_DOT[sg.inquiry.confidence]}`} />
                    <span>
                      <b>Inquiry:</b> {sg.inquiry.value.title}{" "}
                      <span className="text-gray-400">({sg.inquiry.reasons.join("; ")})</span>
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* File to client — required, quick-add covers a new contact */}
          <div>
            <div className={LABEL_CLS}>
              File to client <span className="text-red-400">*</span>
            </div>
            <div className="mt-1.5">
              <ContactPicker
                value={contactName}
                onChange={(name) => {
                  // ContactPicker fires onChange BEFORE onPick, so reselecting the
                  // SUGGESTED client must NOT clear its links — only a name that
                  // diverges from the suggestion drops the old client's piece/inquiry.
                  const sc = suggestion?.contact?.value;
                  if (sc && name === sc.name) setUserEdited(true);
                  else onClientChanged();
                  setContactName(name);
                  setContactId(null);
                  setCreatedContact(false);
                }}
                onPick={(c) => {
                  // Picking a DIFFERENT client than suggested → drop the old links.
                  const sc = suggestion?.contact?.value;
                  const sameAsSuggested =
                    !!sc && sc.name === c.name && String(sc.id ?? "") === String(c.id ?? "");
                  if (!sameAsSuggested) onClientChanged();
                  else setUserEdited(true);
                  setContactName(c.name);
                  setContactId(c.id ?? null);
                  setCreatedContact(c.id != null && !existingIds.has(String(c.id)));
                }}
                placeholder="Search a client, or type a new name…"
                inputClassName={INPUT_CLS}
              />
            </div>
            {createdContact && (
              <div className="text-[10px] text-emerald-600 mt-1">New contact — created on filing.</div>
            )}
          </div>

          {/* Piece — optional */}
          <div>
            <div className={LABEL_CLS}>Piece (optional)</div>
            <div className="mt-1.5">
              <CatalogPiecePicker
                value={pieceId}
                onSelect={(p) => {
                  setUserEdited(true);
                  setPieceId(p.id);
                  setPieceName(p.name);
                }}
                onClear={() => {
                  setUserEdited(true);
                  setPieceId("");
                  setPieceName("");
                }}
                placeholder="Link a catalog piece…"
                inputClassName={INPUT_CLS}
              />
            </div>
          </div>

          {/* Inquiry — optional */}
          <div>
            <div className={LABEL_CLS}>Inquiry (optional)</div>
            <div className="mt-1.5">
              <InquiryPicker
                value={inquiryId}
                onSelect={(d) => {
                  setUserEdited(true);
                  setInquiryId(d.id);
                  setInquiryTitle(d.title);
                }}
                onClear={() => {
                  setUserEdited(true);
                  setInquiryId("");
                  setInquiryTitle("");
                }}
                placeholder="Link an open inquiry…"
                inputClassName={INPUT_CLS}
              />
            </div>
          </div>

          {/* File name — the Stage-4 auto-namer's clean label, pre-filled + editable.
              We never rename the file in Drive; this is a readable label for the
              filed file. */}
          <div>
            <div className={LABEL_CLS}>File name (optional)</div>
            <input
              value={displayName}
              onChange={(e) => {
                setUserEdited(true);
                setDisplayName(e.target.value);
              }}
              placeholder={item.file.filename}
              className={INPUT_CLS + " mt-1.5"}
            />
            <div className="text-[10px] text-gray-400 mt-1 truncate">
              Original: <span className="font-mono">{item.file.filename}</span>
            </div>
          </div>

          {/* Note — optional */}
          <div>
            <div className={LABEL_CLS}>Note (optional)</div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="e.g. ring reference for the Laurent commission"
              className={INPUT_CLS + " mt-1.5 resize-none"}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 px-4 py-3 border-t border-gray-200 flex items-center gap-2 bg-white">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canFile}
            className="ml-auto h-8 px-4 text-[11px] font-medium rounded-md bg-gray-900 text-white enabled:hover:bg-black disabled:bg-gray-200 disabled:text-gray-400"
          >
            File this file
          </button>
        </div>
      </div>
    </>
  );
}

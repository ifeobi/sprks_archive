"use client";

/* UnlinkedSenderBanner — resolves a worker-ingested conversation whose
 * sender doesn't match any existing contact (D1 from
 * email-inbox-flow-roadmap.md). Appears at the very top of the
 * conversation panel, ABOVE the collision banner + stage strip, so the
 * orphan state is the first thing the operator sees and can fix without
 * leaving the Inbox.
 *
 * Data: backed by `contactResolutionRepo.ts` (fetchCandidatesForConversation
 * scores existing contacts by email / phone / name similarity; link sets
 * contact_id on the conversation row; create mints + links in one call).
 * After a successful link/create, the realtime sub on the conversations
 * table fires and the parent rehydrates — banner disappears on the next
 * render with no manual refresh.
 *
 * Honest scope: only renders when the conversation is genuinely unlinked
 * AND a usable sender handle was captured. Anything else: render nothing
 * — silent is the right default. */

import { useEffect, useRef, useState, useCallback } from "react";
import {
  fetchCandidatesForConversation,
  linkConversationToContact,
  createContactAndLink,
  countHandleOwners,
  type ContactCandidate,
} from "@/lib/supabase/contactResolutionRepo";
import {
  fetchIdentityState,
  requestIdentityAsk,
  type IdentityState,
} from "@/lib/supabase/identityAutopilotRepo";
import { makeSharedRead } from "@/lib/supabase/sharedRead";
import { useToast } from "@/ui/Toast";

/* The banner reads sender_identity_state from two effects (mount + refresh) and
   re-mounts (StrictMode / rail re-render) — which fired the identity read ×2 per
   open. Share one in-flight result per conversation; refreshPipeline forces past
   the cache after an action that changed the state. */
const sharedIdentityState = makeSharedRead<IdentityState | null>(6000);
import { SecondaryEmailTag, SharedInboxTag } from "@/ui/Shared";
import { matchedSecondaryEmail } from "@/lib/contactMatchDisplay";
import { formatPhoneDisplay, looksLikePhoneHandle } from "@/lib/inbox/phoneDisplay";
import { NumberCallHistoryDrawer } from "@/ui/desk/conversation/NumberCallHistoryDrawer";

type EntityId = "br" | "oj" | "gd" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh";

interface Props {
  /** Supabase uuid of the conversation row — null when this is a
   *  local-only seed (skip the banner; nothing to resolve). */
  conversationUuid: string | undefined;
  senderName: string;
  senderHandle: string;
  channel: string;
  /** Default entity for a newly-created contact. Pull from the
   *  conversation's primaryEntity so the contact books at the right
   *  entity from the start. */
  defaultEntity: EntityId;
  /** Fired after a successful link/create so the parent updates its local
   *  store copy IMMEDIATELY (contactId + contactUuid). Without this the link
   *  lives only on the server until a realtime refresh, and the
   *  conversations→Supabase mirror can overwrite it with the stale unlinked
   *  copy (contact_legacy_id back to null) — the "link doesn't stick" bug. */
  onLinked?: (contactLegacyId: number | null, contactUuid: string) => void;
  /** "Not a contact" — parks the sender (reconcile_park) so it stops asking
   *  to be filed AND drops out of the Reconcile count. Handled by the parent
   *  (it owns the store patch + the real pushUndo take-back). Undefined = the
   *  action is hidden. */
  onNotContact?: () => void | Promise<void>;
  /** Single-slot header (2026-07-04): true right after the operator
   *  overrode the AI verdict with Keep — the title reframes as the natural
   *  next question ("Kept — now, who is this?") instead of the cold
   *  "Unlinked sender". Display-only. */
  keptFraming?: boolean;
}

const ENTITY_OPTIONS: { id: EntityId; label: string }[] = [
  { id: "br", label: "BR" },
  { id: "oj", label: "OJ" },
  { id: "gd", label: "GD" },
  { id: "aa", label: "AA" },
  { id: "aj", label: "AJ" },
  { id: "hd", label: "HD" },
  { id: "au", label: "AU" },
  { id: "rg", label: "RG" },
  { id: "ad", label: "AD" },
  { id: "vh", label: "VH" },
];

const MATCH_REASON_LABEL: Record<ContactCandidate["matchReason"], string> = {
  email_exact: "email match",
  email_domain: "same domain",
  phone_exact: "phone match",
  phone_partial: "phone tail match",
  name_similarity: "name match",
};

export function UnlinkedSenderBanner({
  conversationUuid,
  senderName,
  senderHandle,
  channel,
  defaultEntity,
  onLinked,
  onNotContact,
  keptFraming,
}: Props) {
  const toast = useToast();
  const [candidates, setCandidates] = useState<ContactCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedList, setExpandedList] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState(senderName);
  const [newEntity, setNewEntity] = useState<EntityId>(defaultEntity);
  const [busy, setBusy] = useState(false);
  const [sharedOwners, setSharedOwners] = useState(0);
  const [numberDrawer, setNumberDrawer] = useState<string | null>(null);
  /* Autopilot pipeline state (sender_identity_state) — drives the status line:
     asked / queued / answered / AI proposal / what the chat itself revealed. */
  const [pipeline, setPipeline] = useState<IdentityState | null>(null);
  const [asking, setAsking] = useState(false);
  /* Live conversation uuid — a late fetch/refresh compares its result against
     THIS ref (not a value captured when the callback was made), so a slow
     response for a previous sender can never land on the current banner. */
  const currentUuidRef = useRef(conversationUuid);
  currentUuidRef.current = conversationUuid;

  useEffect(() => {
    if (!conversationUuid) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void fetchCandidatesForConversation(conversationUuid).then((result) => {
      if (cancelled) return;
      if (!result.alreadyLinked) setCandidates(result.candidates);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationUuid]);

  const refreshPipeline = useCallback(() => {
    if (!conversationUuid) return;
    /* FORCE — a refresh after an ask/park action must read the fresh row, not a
       cached pre-action one. */
    void sharedIdentityState(
      conversationUuid,
      () => fetchIdentityState(conversationUuid),
      { force: true },
    )
      .then((st) => {
        /* Apply only if it's still THIS conversation's state — a slow fetch for
           a previous sender must never overwrite the current banner, or its
           stale AI proposal could be one-clicked onto the wrong thread. */
        if (st && st.conversationId !== currentUuidRef.current) return;
        setPipeline(st);
      })
      .catch(() => {});
  }, [conversationUuid]);

  useEffect(() => {
    /* Reset FIRST so switching senders never shows the previous sender's
       proposal during the fetch gap; a cancel guard stops a stale fetch from
       landing late and re-poisoning the banner. */
    setPipeline(null);
    if (!conversationUuid) return;
    let cancelled = false;
    /* Shared read — a re-mount / second effect for the same conversation rides
       this instead of firing a second sender_identity_state select. */
    void sharedIdentityState(conversationUuid, () => fetchIdentityState(conversationUuid))
      .then((st) => {
        if (cancelled) return;
        if (st && st.conversationId !== currentUuidRef.current) return;
        setPipeline(st);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [conversationUuid]);

  /* Shared-inbox check: how many contacts own this exact handle (migration 0170).
     >4 = a shared line (info@ / switchboard) the matcher won't auto-link to one
     person — surfaced in the header so the operator knows why no certain match shows. */
  useEffect(() => {
    if (!conversationUuid || !senderHandle) return;
    let cancelled = false;
    void countHandleOwners(senderHandle).then((n) => {
      if (!cancelled) setSharedOwners(n);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationUuid, senderHandle]);

  /* Guard: skip the whole banner if we don't have a uuid to act on.
     Local-only seed conversations don't round-trip through Supabase. */
  if (!conversationUuid) return null;

  const handleLink = async (candidate: ContactCandidate) => {
    if (busy) return;
    setBusy(true);
    try {
      const { legacyId } = await linkConversationToContact(
        conversationUuid,
        candidate.uuid,
      );
      onLinked?.(legacyId, candidate.uuid);
      toast.show(`Linked to ${candidate.name}`, "success");
    } catch (err) {
      toast.show(
        err instanceof Error ? err.message : "Link failed — try again",
        "warn",
      );
      setBusy(false);
    }
    /* Don't clear busy on success — the parent rehydrates from realtime
       and the banner unmounts within ~1s. Leaving busy true prevents a
       double-click race against the rehydrate. */
  };

  const handleCreate = async () => {
    if (busy) return;
    const trimmed = newName.trim();
    if (trimmed.length < 2) {
      toast.show("Name must be at least 2 characters", "warn");
      return;
    }
    setBusy(true);
    const isEmail = channel === "email" || senderHandle.includes("@");
    try {
      const { uuid, legacyId } = await createContactAndLink(conversationUuid, {
        name: trimmed,
        email: isEmail ? senderHandle : undefined,
        phone: !isEmail && channel === "voice" ? senderHandle : undefined,
        whatsapp: !isEmail && channel === "whatsapp" ? senderHandle : undefined,
        ents: [newEntity],
      });
      onLinked?.(legacyId, uuid);
      toast.show(`Created ${trimmed} + linked`, "success");
    } catch (err) {
      toast.show(
        err instanceof Error ? err.message : "Create failed — try again",
        "warn",
      );
      setBusy(false);
    }
  };

  /* Manual "Ask who they are" — the server door claims the once-ever marker and
     queues the locked, language-matched question with a 2-min cancel window. */
  const handleAsk = async () => {
    if (asking || !conversationUuid) return;
    setAsking(true);
    try {
      const res = await requestIdentityAsk(conversationUuid);
      if (res.ok) {
        toast.show("Queued — asks who they are in ~2 min (cancel in Outbound queue)", "success");
      } else {
        toast.show(
          res.reason === "already_asked"
            ? "They were already asked once — never twice."
            : `Couldn't ask — ${res.reason ?? "failed"}`,
          "warn",
        );
      }
    } finally {
      setAsking(false);
      refreshPipeline();
    }
  };

  /* One-click file to the AI's proposed match — same audited link path as the
     candidate buttons; the proposal is only ever a suggestion (never silent). */
  const handleAcceptProposal = async () => {
    const p = pipeline?.proposal;
    if (!p?.contactUuid || busy) return;
    /* Never file to a proposal that isn't for THIS conversation — final guard on
       the stale-state race so a previous sender's AI match can't be filed here. */
    if (pipeline && pipeline.conversationId !== conversationUuid) return;
    setBusy(true);
    try {
      const { legacyId } = await linkConversationToContact(conversationUuid!, p.contactUuid);
      onLinked?.(legacyId, p.contactUuid);
      toast.show(`Linked to ${p.contactName ?? "contact"}`, "success");
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Link failed — try again", "warn");
      setBusy(false);
    }
  };

  /* Display: top candidate inline (most common case = one obvious match);
     full list expands on click; create-new is always available. */
  const topCandidate = candidates[0];
  /* When the top match hit a SECONDARY email (0168), the shown contact email is the
     primary, not the address that matched — note the real one in the tooltip. */
  const topSecondaryEmail = topCandidate
    ? matchedSecondaryEmail({
        matchReason: topCandidate.matchReason,
        senderHandle,
        contactEmail: topCandidate.email,
      })
    : null;

  /* An unknown caller's number is the one handle worth looking up before
     deciding who they are — every earlier call from it, whichever brand line
     it reached. Only offer it when the handle really is a number.
     Count NORMALIZED digits, not a contiguous run: a real handle can arrive
     spaced ("+32 3 296 02 96"). And require a phone CHANNEL — a live-chat
     visitor id has no "@" and plenty of digits, so a shape test alone would
     offer call history for a handle that has never been a phone number. */
  const isPhoneHandle = (channel === "voice" || channel === "whatsapp" || channel === "sms") && looksLikePhoneHandle(senderHandle);

  return (
    <div className="shrink-0 border-b border-amber-100 bg-amber-50/60">
      <div className="px-4 py-2 flex items-start gap-2 flex-wrap">
        <span className="text-amber-700 text-[14px] leading-none mt-0.5" aria-hidden="true">
          ✦
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-[12px] font-medium text-amber-900">
            {keptFraming ? "Kept — now, who is this?" : "Unlinked sender"}
            <span className="text-gray-300 mx-1.5">·</span>
            <span className="text-gray-700">{senderName}</span>
            <span className="text-gray-400 ml-1.5">
              &lt;
              {isPhoneHandle ? (
                <button
                  type="button"
                  onClick={() => setNumberDrawer(senderHandle)}
                  className="underline decoration-dotted underline-offset-2 hover:text-gray-600"
                  title="See every call for this number"
                >
                  {formatPhoneDisplay(senderHandle)}
                </button>
              ) : (
                formatPhoneDisplay(senderHandle)
              )}
              &gt;
            </span>
            <SharedInboxTag owners={sharedOwners} className="ml-1.5 align-middle" />
          </div>
          <div className="text-[10px] text-amber-700/80 mt-0.5">
            Link to an existing contact or create a new one — the worker
            will route every future message from this {channel || "channel"}{" "}
            to the same record.
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {loading ? (
            <span className="text-[10px] text-gray-500">Looking for matches…</span>
          ) : (
            <>
              {topCandidate && !expandedList && (
                <button
                  type="button"
                  onClick={() => void handleLink(topCandidate)}
                  disabled={busy}
                  className="px-2 py-0.5 text-[10px] font-medium text-white bg-amber-700 rounded hover:bg-amber-800 disabled:opacity-40"
                  title={`${topCandidate.name} · ${MATCH_REASON_LABEL[topCandidate.matchReason]} · ${Math.round(topCandidate.confidence * 100)}%${topSecondaryEmail ? ` · matched their secondary email ${topSecondaryEmail}` : ""}`}
                >
                  Link to {topCandidate.name.split(" ")[0]}
                </button>
              )}
              {candidates.length > 1 && (
                <button
                  type="button"
                  onClick={() => setExpandedList((p) => !p)}
                  className="px-2 py-0.5 text-[10px] font-medium text-amber-800 border border-amber-300 bg-white rounded hover:bg-amber-50"
                >
                  {expandedList ? "Hide matches" : `${candidates.length} matches ▾`}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCreatingNew((p) => {
                    /* Pre-fill from what the chat itself revealed (extraction)
                       so "Create new" starts with the stated name, not the
                       push-name. Only on open, never while typing. */
                    if (!p && pipeline?.extraction?.name) setNewName(pipeline.extraction.name);
                    return !p;
                  });
                }}
                className="px-2 py-0.5 text-[10px] font-medium text-amber-800 border border-amber-300 bg-white rounded hover:bg-amber-50"
              >
                {creatingNew ? "Cancel" : "Create new"}
              </button>
              {channel === "whatsapp" &&
                candidates.length === 0 &&
                !pipeline?.askSentAt &&
                !pipeline?.askClaimedAt &&
                pipeline?.state !== "answered" &&
                !creatingNew && (
                  <button
                    type="button"
                    onClick={() => void handleAsk()}
                    disabled={asking}
                    title="Sends ONE polite message asking their name + company (their language, your line) — cancellable for 2 minutes in the Outbound queue, never asked twice"
                    className="px-2 py-0.5 text-[10px] font-medium text-amber-800 border border-amber-300 bg-white rounded hover:bg-amber-50 disabled:opacity-40"
                  >
                    {asking ? "Queuing…" : "Ask who they are"}
                  </button>
                )}
              {onNotContact && !creatingNew && (
                <button
                  type="button"
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onNotContact();
                      /* success: the parent flips reconcileParked, the link slot
                         advances and this banner unmounts — leave busy true so a
                         double-tap can't race the unmount. */
                    } catch {
                      /* park failed (parent toasts) — re-enable so the operator
                         can retry instead of being stuck behind a dead disable. */
                      setBusy(false);
                    }
                  }}
                  disabled={busy}
                  title="Not someone to file — stop asking and drop it from the match count (undoable)"
                  className="px-2 py-0.5 text-[10px] font-medium text-gray-500 border border-gray-200 bg-white rounded hover:bg-gray-50 hover:text-gray-700 disabled:opacity-40"
                >
                  Not a contact
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Autopilot status line — what the pipeline knows / did for this sender.
          Honest states only: queued (cancellable), asked (with when), answered,
          an AI match proposal (one click, never silent), or what the chat
          itself revealed (pre-fills Create new). */}
      {pipeline && (
        <>
          {pipeline.askClaimedAt && !pipeline.askSentAt && (
            <div className="px-4 pb-1.5 -mt-0.5 text-[10px] text-amber-700">
              ✦ Ask queued — the who-are-you message leaves in ~2 min ·{" "}
              <span className="text-gray-500">cancel it in the Outbound queue</span>
            </div>
          )}
          {pipeline.state === "asked" && pipeline.askSentAt && (
            <div className="px-4 pb-1.5 -mt-0.5 text-[10px] text-amber-700">
              ✦ Asked who they are ({new Date(pipeline.askSentAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              {pipeline.askLang && pipeline.askLang !== "en" ? ` · in ${pipeline.askLang.toUpperCase()}` : ""}) — awaiting their reply
            </div>
          )}
          {pipeline.state === "answered" && (
            <div className="px-4 pb-1.5 -mt-0.5 text-[10px] text-amber-700">
              ✦ They replied to our who-are-you ask — the reader picks it up shortly
            </div>
          )}
          {pipeline.state === "proposed" && pipeline.proposal?.contactUuid && (
            <div className="px-4 pb-1.5 -mt-0.5 flex items-center gap-2 flex-wrap text-[10px] text-amber-800">
              <span>
                ✦ AI read the chat — this looks like{" "}
                <span className="font-semibold">{pipeline.proposal.contactName ?? "an existing contact"}</span>
                {pipeline.proposal.rationale ? (
                  <span className="text-gray-500"> · {pipeline.proposal.rationale}</span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => void handleAcceptProposal()}
                disabled={busy}
                className="px-1.5 py-0.5 text-[10px] font-medium text-white bg-amber-700 rounded hover:bg-amber-800 disabled:opacity-40"
              >
                Link to {String(pipeline.proposal.contactName ?? "them").split(" ")[0]}
              </button>
            </div>
          )}
          {pipeline.state !== "proposed" &&
            pipeline.extraction &&
            (pipeline.extraction.name || pipeline.extraction.company) && (
              <div className="px-4 pb-1.5 -mt-0.5 text-[10px] text-amber-700">
                ✦ From the chat:{" "}
                <span className="font-medium text-gray-800">
                  {[pipeline.extraction.name, pipeline.extraction.company, pipeline.extraction.city]
                    .filter(Boolean)
                    .join(" · ")}
                </span>{" "}
                <span className="text-gray-500">— “Create new” starts pre-filled</span>
              </div>
            )}
        </>
      )}

      {/* Expanded candidate list — sorted by confidence desc, clickable */}
      {expandedList && candidates.length > 0 && (
        <div className="px-4 pb-2 pt-1 space-y-1 border-t border-amber-100">
          {candidates.map((c) => {
            const pct = Math.round(c.confidence * 100);
            const handle = c.email ?? c.phone ?? c.whatsapp ?? "—";
            return (
              <div
                key={c.uuid}
                className="flex items-center gap-2 px-2 py-1 bg-white border border-amber-100 rounded text-[11px]"
              >
                <span className="font-medium text-gray-800 truncate flex-1 min-w-0">
                  {c.name || "(unnamed)"}
                </span>
                <span className="text-[10px] text-gray-500 truncate min-w-0 max-w-[200px]">
                  {handle}
                </span>
                <span className="text-[9px] text-amber-700 tabular-nums shrink-0">
                  {MATCH_REASON_LABEL[c.matchReason]} · {pct}%
                </span>
                <SecondaryEmailTag
                  matchReason={c.matchReason}
                  senderHandle={senderHandle}
                  contactEmail={c.email}
                  className="shrink-0"
                />
                <button
                  type="button"
                  onClick={() => void handleLink(c)}
                  disabled={busy}
                  className="px-1.5 py-0.5 text-[10px] font-medium text-white bg-amber-700 rounded hover:bg-amber-800 disabled:opacity-40 shrink-0"
                >
                  Link
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline create form — name + entity, prefilled from sender */}
      {creatingNew && (
        <div className="px-4 pb-2 pt-1 border-t border-amber-100">
          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Contact name"
              className="flex-1 min-w-[140px] px-2 py-1 text-[11px] border border-amber-300 rounded bg-white focus:outline-none focus:border-amber-500"
            />
            <select
              value={newEntity}
              onChange={(e) => setNewEntity(e.target.value as EntityId)}
              className="px-2 py-1 text-[11px] border border-amber-300 rounded bg-white focus:outline-none focus:border-amber-500"
              title="Which entity books this contact"
            >
              {ENTITY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={busy || newName.trim().length < 2}
              className="px-2.5 py-1 text-[11px] font-medium text-white bg-amber-700 rounded hover:bg-amber-800 disabled:opacity-40"
            >
              Create + link
            </button>
          </div>
          <div className="text-[10px] text-amber-700/80 mt-1">
            {channel === "email"
              ? `Email ${senderHandle} pre-fills onto the new contact.`
              : channel === "whatsapp"
                ? `WhatsApp ${senderHandle} pre-fills onto the new contact.`
                : `Sender handle ${senderHandle} pre-fills based on channel.`}
          </div>
        </div>
      )}
      {numberDrawer && (
        <NumberCallHistoryDrawer
          number={numberDrawer}
          contactName={null}
          onClose={() => setNumberDrawer(null)}
        />
      )}
    </div>
  );
}

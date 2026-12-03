"use client";

/* ReconcilePanel — match a new client's imported history to their phonebook.
 *
 * When a client connects WhatsApp/email, the worker auto-backfills full history
 * as UNLINKED conversations. This surface bulk-matches that flood to the
 * phonebook. Per brief new-client-onboarding-reconcile.md.
 *
 * REDESIGN (2026-06-15): a shared email DOMAIN means "same COMPANY", not "same
 * person" — so domain-only hits no longer propose a single (repeated, wrong)
 * person. They're grouped by company ("New people at <company>") and become
 * create-new or link-to-an-existing-person actions. Lanes:
 *   • CERTAIN — exact email/number, same entity. Bulk-acceptable (one click,
 *     still an operator action — never silent; locked 0062).
 *   • LIKELY THE SAME PERSON — a real per-person match (a close name, or an
 *     exact identity in another entity). Hand-checked, link to that contact.
 *   • NEW PEOPLE AT COMPANIES YOU KNOW — domain-only hits, grouped by company.
 *     Add as new (pre-filled), or link to someone you already have there.
 *   • NO MATCH — nothing recognisable (incl. shared free-mail). Create or skip.
 *
 * Senders are DEDUPED by handle (the matcher returns one row per CONVERSATION;
 * one person can own several). Each person's actions cover ALL their threads, so
 * "Add new" mints ONE contact and links every thread — never a duplicate.
 *
 * Display names are derived from the email local-part when the sender carried no
 * real name, and marked "from email" so an inferred name never looks confirmed.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import {
  fetchReconcileQueue,
  acceptReconcileMatch,
  unlinkReconcileMatch,
  parkConversation,
  appendContactAddress,
  autolinkCertain,
  listRecentAutolinks,
  undoAutolink,
  type ReconcileCandidate,
  type ReconcileMatchReason,
  type RecentAutolink,
} from "@/lib/supabase/reconcileRepo";
import {
  fetchCandidatesForConversation,
  createContactAndLink,
  type ContactCandidate,
} from "@/lib/supabase/contactResolutionRepo";
import {
  listAskedRecently,
  listJunkParked,
  undoAutoCreatedLink,
  unparkJunk,
  type AskedDigestRow,
} from "@/lib/supabase/identityAutopilotRepo";
import {
  deriveReconcileLanes,
  nameFor,
  normHandle,
  type LanePerson,
  type CompanyGroup,
} from "@/lib/inbox/reconcileLanes";
import { createPortal } from "react-dom";
import { useFormat } from "@/lib/format";
import { SecondaryEmailTag, SharedInboxTag, EntityFilter } from "@/ui/Shared";
import { entityFilterOptions } from "@/ui/tokens";
import { useDuplicateReview } from "@/ui/desk/useDuplicateReview";
import { DuplicatesReviewDrawer } from "@/ui/desk/DuplicatesReviewDrawer";
import { ContactMergeDrawer } from "@/ui/desk/ContactMergeDrawer";
import { useHeaderSlot, HeaderTitle, HeaderDivider } from "@/ui/chrome/HeaderToolbar";
import { realEntityScope, type AllEntityId } from "@/ui/tokens";

type ReconcilePanelProps = {
  open: boolean;
  onClose: () => void;
  /** The operator's entity scope — the surface never shows or links beyond it. */
  allowedEntities: string[];
};

const ENTITY_NAME: Record<string, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

/* Entity filter options for the reconcile history header. Same inbox set the
   live Inbox uses, but we KEEP the "All" sentinel — reconcile history can span
   every entity at once (the Inbox is single-entity, so it drops "All"). Fed to
   the app's canonical <EntityFilter> chips so this header matches the Inbox
   instead of an OS-native <select> the dark theme can't reach. */
const RECONCILE_ENTITY_OPTIONS = entityFilterOptions("inbox");

const ENTITY_TONE: Record<string, string> = {
  br: "bg-emerald-50 text-emerald-700 border-emerald-200",
  oj: "bg-blue-50 text-blue-700 border-blue-200",
  gd: "bg-orange-50 text-orange-700 border-orange-200",
};

const REASON_LABEL: Record<ReconcileMatchReason, string> = {
  email_exact: "Same email",
  phone_exact: "Same number",
  email_domain: "Same email domain",
  name_similarity: "Similar name",
};

const CHANNEL_LABEL: Record<string, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  livechat: "Live chat",
  sms: "SMS",
  voice: "Call",
  meeting: "Meeting",
};

/** One page of the queue. If a fetch returns a full page there may be more —
 *  the panel refills when you clear the visible rows (onboarding can be 1000s). */
const RECONCILE_PAGE = 1000;

/* The reconcile "who is this sender?" brain — identity helpers + the four-lane
   classifier (deriveReconcileLanes) + the LanePerson / CompanyGroup shapes — now
   lives in the pure, unit-tested @/lib/inbox/reconcileLanes. Imported above. */

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const tone = value >= 0.8 ? "emerald" : value >= 0.55 ? "blue" : value >= 0.35 ? "amber" : "gray";
  const cls: Record<string, string> = {
    emerald: "bg-emerald-500",
    blue: "bg-accent",
    amber: "bg-amber-500",
    gray: "bg-gray-400",
  };
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-12 h-1 bg-gray-100 rounded overflow-hidden">
        <div className={`h-full ${cls[tone]}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[10px] tabular-nums text-gray-500 w-7">{pct}%</div>
    </div>
  );
}

function EntityChip({ entity }: { entity: string }) {
  const tone = ENTITY_TONE[entity] ?? "bg-gray-50 text-gray-600 border-gray-200";
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium uppercase ${tone}`}>
      {entity}
    </span>
  );
}

/** Display name + an "inferred" tag when the name came from the email address. */
function SenderName({ name, inferred }: { name: string; inferred: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1 min-w-0">
      <span className="text-gray-900 font-medium truncate">{name}</span>
      {inferred && (
        <span
          className="text-[10px] text-amber-600 shrink-0"
          title="Name read from the email address — confirm before saving"
        >
          · from email
        </span>
      )}
    </span>
  );
}

export function ReconcilePanel({ open, onClose, allowedEntities }: ReconcilePanelProps) {
  const toast = useToast();
  const fmt = useFormat();
  /* The panel's title + Back + its actions live IN the top-nav band (portaled),
     not in a strip of their own below it — so there's ONE bar, one Back, and the
     inbox's own conversation chips don't leak above it (InboxV2 yields the band
     while this panel is open). Mirrors NeedsFiling + the app's top-nav rule. */
  const headerSlot = useHeaderSlot();
  const [queue, setQueue] = useState<ReconcileCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entityFilter, setEntityFilter] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<string | null>(null); // person-lane review (conversationId)
  const [candidates, setCandidates] = useState<Record<string, ContactCandidate[] | "loading" | "error">>({});
  const [capped, setCapped] = useState(false);
  const [lastLinked, setLastLinked] = useState<string[]>([]);
  const [openGroup, setOpenGroup] = useState<string | null>(null); // company group (domain)
  const [picker, setPicker] = useState<string | null>(null); // link-to-existing open for handle
  const [recentAutolinks, setRecentAutolinks] = useState<RecentAutolink[]>([]); // auto-filed (0171 + autopilot)
  const [undoing, setUndoing] = useState<Record<string, boolean>>({});
  const [askedRows, setAskedRows] = useState<AskedDigestRow[]>([]); // autopilot: asked / answered
  const [junkRows, setJunkRows] = useState<AskedDigestRow[]>([]); // autopilot: junk parked

  /* The entity scope, with storefront leaves (ojs/aas/ojd) resolved to the REAL
     conversation-entity codes (oj/aa) the reconcile RPCs match on — else picking
     SampleJewelryCo.com / AntwerpAteliers.com queries a phantom entity → empty queue. */
  const scopeEntities = useMemo(
    () =>
      Array.from(
        new Set(
          (entityFilter ? [entityFilter] : allowedEntities).flatMap((e) =>
            realEntityScope(e as AllEntityId),
          ),
        ),
      ),
    [entityFilter, allowedEntities],
  );

  /* ── Phonebook duplicate review (the auto-dedup lane) ────────────────
     Reuses the SAME detection + review/merge drawers as the Contacts header chip
     (one engine via useDuplicateReview, no reimplementation) — surfaced here
     because a new client's import is exactly when duplicate PEOPLE get created.
     Scoped to the panel's entity scope; scanned on open + on demand (NOT after
     every bulk-create, so a 1000s-row import isn't re-scanned each time). It
     compares CONTACTS already in the phonebook — distinct from the sender-matching
     lanes above (which tie unlinked CONVERSATIONS to contacts) — so the two never
     present the same row in conflicting framings. */
  const dedup = useDuplicateReview({
    entities: scopeEntities,
    enabled: open,
  });
  /* Stable handle for the scan effect's dep (dedup is a fresh object each render;
     dedup.refresh is the memoised callback that changes only on scope/enable). */
  const dedupRefresh = dedup.refresh;
  const [dupReviewOpen, setDupReviewOpen] = useState(false);
  /* The merge launcher (which cluster is loaded + its computed draft) lives in
     useDuplicateReview now — dedup.mergeDraft / openMerge / closeMerge / notAMatch. */

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Scope to the operator's allowed entities (leaves already resolved to real
      // entity codes); a picked entity narrows further.
      const scope = scopeEntities;
      // Auto-link the certain matches first (0171) so they surface in "Auto-linked
      // recently" with Undo, not the manual Certain lane — then load the rest. force:
      // the explicit reconcile surface always runs fresh (the passive-trigger throttle
      // is for inbox loads, not for opening this panel).
      await autolinkCertain(scope, { force: true });
      const [rows, recent, asked, junk] = await Promise.all([
        fetchReconcileQueue({ entities: scope, limit: RECONCILE_PAGE }),
        listRecentAutolinks(scope),
        listAskedRecently({ entities: scope }).catch(() => [] as AskedDigestRow[]),
        listJunkParked({ entities: scope }).catch(() => [] as AskedDigestRow[]),
      ]);
      setQueue(rows);
      setRecentAutolinks(recent);
      setAskedRows(asked);
      setJunkRows(junk);
      setCapped(rows.length >= RECONCILE_PAGE);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the match queue.");
    } finally {
      setLoading(false);
    }
  }, [scopeEntities]);

  useEffect(() => {
    if (open) {
      load();
      setExpanded(null);
      setOpenGroup(null);
      setPicker(null);
      setCandidates({});
      setDupReviewOpen(false);
      dedup.closeMerge();
    }
  }, [open, load]);

  /* Scan the phonebook for duplicate people when the panel opens or the entity
     scope changes (dedupRefresh is stable per scope). Deliberately NOT re-run by
     the create/add handlers — a manual "Re-check" covers post-create duplicates. */
  useEffect(() => { if (open) dedupRefresh(); }, [open, dedupRefresh]);

  // Refill: when a full page is cleared, pull the next one so the empty state
  // never lies about senders still waiting beyond the page cap.
  useEffect(() => {
    if (open && !loading && capped && queue.length === 0) {
      setCapped(false);
      load();
    }
  }, [open, loading, capped, queue.length, load]);

  // Esc closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  /* ─── Lanes ──────────────────────────────────────────────────────── */

  // The four lanes come from one pure, total classifier (every queued sender
  // lands in exactly one lane; no-match is person-shaped so create can't
  // duplicate). The whole "who is this sender?" brain lives in
  // @/lib/inbox/reconcileLanes — see its tests for the edge cases.
  const { certain, people, companyGroups, noMatch } = useMemo(
    () => deriveReconcileLanes(queue),
    [queue],
  );

  /* ─── Mutations ──────────────────────────────────────────────────── */

  const removeRows = useCallback((conversationIds: string[]) => {
    const drop = new Set(conversationIds);
    setQueue((q) => q.filter((c) => !drop.has(c.conversationId)));
  }, []);

  const setRowBusy = useCallback((id: string, on: boolean) => {
    setBusy((b) => {
      if (on) return { ...b, [id]: true };
      const { [id]: _drop, ...rest } = b;
      return rest;
    });
  }, []);

  const acceptOne = useCallback(
    async (c: ReconcileCandidate, viaBulk = false) => {
      if (!c.bestContactId) return;
      setRowBusy(c.conversationId, true);
      try {
        await acceptReconcileMatch({
          conversationId: c.conversationId,
          contactId: c.bestContactId,
          confidence: c.confidence,
          reason: c.matchReason,
          viaBulk,
        });
        removeRows([c.conversationId]);
        if (!viaBulk) {
          setLastLinked([c.conversationId]);
          toast.show(`Linked to ${c.bestContactName ?? "contact"}.`, "success");
        }
      } catch (e) {
        toast.show(`Couldn't link — ${e instanceof Error ? e.message : "failed"}.`, "warn");
      } finally {
        setRowBusy(c.conversationId, false);
      }
    },
    [removeRows, setRowBusy, toast],
  );

  const acceptAllCertain = useCallback(() => {
    if (certain.length === 0) return;
    confirmDialog({
      title: `Link ${certain.length} certain match${certain.length === 1 ? "" : "es"}?`,
      body: "These are unique exact email or number matches to a contact in the same entity. Use “Undo last” in the header right after if you need to reverse them.",
      confirmLabel: "Link all",
      onConfirm: async () => {
        const linked: string[] = [];
        let fail = 0;
        for (const c of certain) {
          if (!c.bestContactId) continue;
          try {
            await acceptReconcileMatch({
              conversationId: c.conversationId,
              contactId: c.bestContactId,
              confidence: c.confidence,
              reason: c.matchReason,
              viaBulk: true,
            });
            linked.push(c.conversationId);
          } catch {
            fail += 1;
          }
        }
        removeRows(linked);
        setLastLinked(linked);
        toast.show(
          `${linked.length} linked${fail ? ` · ${fail} failed` : ""}.`,
          linked.length > 0 ? "success" : "warn",
        );
      },
    });
  }, [certain, removeRows, toast]);

  const undoLast = useCallback(async () => {
    if (lastLinked.length === 0) return;
    const ids = lastLinked;
    const failed: string[] = [];
    let ok = 0;
    for (const id of ids) {
      try {
        await unlinkReconcileMatch(id);
        ok += 1;
      } catch {
        failed.push(id);
      }
    }
    setLastLinked(failed);
    toast.show(
      failed.length
        ? `Undid ${ok} · ${failed.length} still linked — tap “Undo last” to retry.`
        : `Undid ${ok} link${ok === 1 ? "" : "s"}.`,
      failed.length ? "warn" : "info",
    );
    load();
  }, [lastLinked, toast, load]);

  // Undo ONE auto-filed row (guarded server-side: no-ops if it was changed since,
  // so a stale row can never erase a later manual fix). The reason picks the right
  // reverse: an exact auto-link just unlinks; a created-from-chat card unlinks AND
  // soft-deletes the AI-minted card (only while untouched + single-thread).
  const undoOneAutolink = useCallback(
    async (a: RecentAutolink) => {
      if (!a.contactId) return;
      setUndoing((u) => ({ ...u, [a.conversationId]: true }));
      try {
        const reversed =
          a.reason === "auto-create-extracted"
            ? await undoAutoCreatedLink(a.conversationId, a.contactId)
            : await undoAutolink(a.conversationId, a.contactId);
        toast.show(
          reversed
            ? `Unlinked from ${a.contactName ?? "contact"}.`
            : "That one was already changed — nothing to undo.",
          "info",
        );
        // Authoritative refresh either way (the undone row is now parked, so the
        // auto-link pass in load() can't re-grab it) — never optimistically drop a
        // row that the server may have left untouched.
        await load();
      } catch (e) {
        toast.show(`Couldn't undo — ${e instanceof Error ? e.message : "failed"}.`, "warn");
      } finally {
        setUndoing((u) => {
          const { [a.conversationId]: _drop, ...rest } = u;
          return rest;
        });
      }
    },
    [toast, load],
  );

  // Link every conversation of ONE handle to an existing contact (no new contact).
  // `sender` (the handle + channel) lets us also record that address ON the contact
  // card — so linking a second email/number actually adds it to the person, instead
  // of only tying the thread.
  const linkHandleToContact = useCallback(
    async (
      convIds: string[],
      contactId: string,
      contactName: string,
      confidence: number,
      reason: string | null,
      sender?: { handle: string; channel: string | null },
    ) => {
      convIds.forEach((id) => setRowBusy(id, true));
      const linked: string[] = [];
      try {
        for (const id of convIds) {
          await acceptReconcileMatch({ conversationId: id, contactId, confidence, reason, viaBulk: false });
          linked.push(id);
        }
        removeRows(convIds);
        setLastLinked(convIds);
        // Record the sender's address on the contact card (best-effort: the link is
        // the critical action; an address-save failure is surfaced, never fatal).
        let savedNote = "";
        if (sender?.handle) {
          const isEmail = sender.handle.includes("@");
          try {
            const { savedEmail, savedPhone } = await appendContactAddress(contactId, {
              email: isEmail ? sender.handle : null,
              phone: isEmail ? null : sender.handle,
            });
            if (savedEmail || savedPhone) savedNote = ` — saved their ${isEmail ? "email" : "number"} to the card`;
          } catch {
            savedNote = " — couldn't save the address to the card";
          }
        }
        toast.show(`Linked to ${contactName}${savedNote}.`, "success");
      } catch (e) {
        // Drop the threads that DID link so a retry can't hit an already-linked row
        // (reconcile_link rejects those) and strand the rest.
        if (linked.length) {
          removeRows(linked);
          setLastLinked(linked);
        }
        toast.show(`Couldn't fully link — ${e instanceof Error ? e.message : "failed"}.`, "warn");
      } finally {
        convIds.forEach((id) => setRowBusy(id, false));
      }
    },
    [removeRows, setRowBusy, toast],
  );

  const skipConversations = useCallback(
    async (convIds: string[]) => {
      convIds.forEach((id) => setRowBusy(id, true));
      try {
        for (const id of convIds) await parkConversation(id, true);
        removeRows(convIds);
      } catch (e) {
        toast.show(`Couldn't skip — ${e instanceof Error ? e.message : "failed"}.`, "warn");
      } finally {
        convIds.forEach((id) => setRowBusy(id, false));
      }
    },
    [removeRows, setRowBusy, toast],
  );

  const skipAllNoMatch = useCallback(() => {
    if (noMatch.length === 0) return;
    confirmDialog({
      title: `Skip ${noMatch.length} unmatched sender${noMatch.length === 1 ? "" : "s"}?`,
      body: "These have no phonebook match. Skipping keeps them out of this queue — you can still find them in the inbox.",
      confirmLabel: "Skip all",
      onConfirm: async () => {
        let ok = 0;
        let fail = 0;
        const cleared: string[] = [];
        // noMatch is person-shaped — park EVERY conversation each unmatched
        // sender owns (ok/fail count conversations, as before).
        for (const p of noMatch) {
          for (const cid of p.convIds) {
            try {
              await parkConversation(cid, true);
              cleared.push(cid);
              ok += 1;
            } catch {
              fail += 1;
            }
          }
        }
        removeRows(cleared);
        toast.show(`${ok} skipped${fail ? ` · ${fail} failed` : ""}.`, fail > 0 && ok === 0 ? "warn" : "success");
      },
    });
  }, [noMatch, removeRows, toast]);

  const loadCandidates = useCallback(
    async (id: string) => {
      setCandidates((m) => ({ ...m, [id]: "loading" }));
      try {
        const res = await fetchCandidatesForConversation(id);
        if (res.alreadyLinked) {
          removeRows([id]);
          setExpanded(null);
          setPicker(null);
          toast.show("That sender was just linked elsewhere — removed.", "info");
          return;
        }
        setCandidates((m) => ({ ...m, [id]: res.candidates }));
      } catch {
        setCandidates((m) => ({ ...m, [id]: "error" }));
      }
    },
    [removeRows, toast],
  );

  const toggleExpand = useCallback(
    (c: ReconcileCandidate) => {
      const id = c.conversationId;
      if (expanded === id) {
        setExpanded(null);
        return;
      }
      setExpanded(id);
      const cur = candidates[id];
      if (!cur || cur === "error") loadCandidates(id);
    },
    [expanded, candidates, loadCandidates],
  );

  const togglePicker = useCallback(
    (p: LanePerson) => {
      if (picker === p.key) {
        setPicker(null);
        return;
      }
      setPicker(p.key);
      const cur = candidates[p.sampleId];
      if (!cur || cur === "error") loadCandidates(p.sampleId);
    },
    [picker, candidates, loadCandidates],
  );

  // Create ONE new contact for a person and link ALL of their conversations to it.
  // Tracks which threads actually linked: on a partial failure we drop only those
  // from the queue (never leaving a linked-but-actionable row that a retry would
  // either re-create as a duplicate or fail to re-link).
  const addPersonAsNew = useCallback(
    async (p: LanePerson) => {
      p.convIds.forEach((id) => setRowBusy(id, true));
      const linked: string[] = [];
      try {
        const isEmail = p.handle.includes("@");
        const { uuid } = await createContactAndLink(p.convIds[0], {
          name: p.name,
          email: isEmail ? p.handle : undefined,
          phone: !isEmail ? p.handle : undefined,
          whatsapp: p.channel === "whatsapp" && !isEmail ? p.handle : undefined,
          ents: [p.entity],
        });
        linked.push(p.convIds[0]);
        // Link the person's remaining threads to the same new contact (no dupes).
        for (const id of p.convIds.slice(1)) {
          await acceptReconcileMatch({ conversationId: id, contactId: uuid, viaBulk: true });
          linked.push(id);
        }
        removeRows(p.convIds);
        return true;
      } catch (e) {
        // Contact + some threads may already be linked — clear exactly those so a
        // retry can't mint a second contact for the same person.
        if (linked.length) removeRows(linked);
        const note = linked.length ? ` (${linked.length}/${p.convIds.length} threads linked)` : "";
        toast.show(`Couldn't fully add ${p.name}${note} — ${e instanceof Error ? e.message : "failed"}.`, "warn");
        return false;
      } finally {
        p.convIds.forEach((id) => setRowBusy(id, false));
      }
    },
    [removeRows, setRowBusy, toast],
  );

  const addOnePerson = useCallback(
    async (p: LanePerson) => {
      const ok = await addPersonAsNew(p);
      if (ok) toast.show(`Created ${p.name} and linked.`, "success");
    },
    [addPersonAsNew, toast],
  );

  const addAllInGroup = useCallback(
    (g: CompanyGroup) => {
      if (g.people.length === 0) return;
      const entLabel = ENTITY_NAME[g.entity] ?? g.entity.toUpperCase();
      confirmDialog({
        title: `Add ${fmt.number(g.people.length)} new contact${g.people.length === 1 ? "" : "s"} at ${g.label}?`,
        body: `Each becomes a new contact in your phonebook (${entLabel}), with their imported chats linked. Anyone you already have here won't be touched — use “Link to someone” for those.`,
        confirmLabel: `Add all ${fmt.number(g.people.length)} as new`,
        onConfirm: async () => {
          let ok = 0;
          let fail = 0;
          for (const p of g.people) {
            const done = await addPersonAsNew(p);
            if (done) ok += 1;
            else fail += 1;
          }
          toast.show(`${ok} added${fail ? ` · ${fail} failed` : ""}.`, fail > 0 && ok === 0 ? "warn" : "success");
        },
      });
    },
    [addPersonAsNew, toast, fmt],
  );

  // No-match lane: create a single new contact for one conversation.
  const createAndLinkOne = useCallback(
    async (c: ReconcileCandidate) => {
      // Cover EVERY queued thread from the same person (entity+handle), not just this
      // row — so creating from the No-match or review lane mints ONE contact and links
      // all their threads, never a duplicate per sibling row (matches the group path).
      const hk = normHandle(c.senderHandle);
      const convIds = queue
        .filter((q) => q.entity === c.entity && normHandle(q.senderHandle) === hk)
        .map((q) => q.conversationId);
      const ids = convIds.length ? convIds : [c.conversationId];
      ids.forEach((id) => setRowBusy(id, true));
      const linked: string[] = [];
      try {
        const isEmail = c.senderHandle.includes("@");
        const nm = nameFor(c.senderName, c.senderHandle).name;
        const { uuid } = await createContactAndLink(c.conversationId, {
          name: nm,
          email: isEmail ? c.senderHandle : undefined,
          phone: !isEmail ? c.senderHandle : undefined,
          whatsapp: c.channel === "whatsapp" && !isEmail ? c.senderHandle : undefined,
          ents: [c.entity],
        });
        linked.push(c.conversationId);
        for (const id of ids.filter((i) => i !== c.conversationId)) {
          await acceptReconcileMatch({ conversationId: id, contactId: uuid, viaBulk: true });
          linked.push(id);
        }
        removeRows(ids);
        toast.show(`Created ${nm} and linked.`, "success");
      } catch (e) {
        if (linked.length) removeRows(linked);
        toast.show(`Couldn't fully create ${nameFor(c.senderName, c.senderHandle).name} — ${e instanceof Error ? e.message : "failed"}.`, "warn");
      } finally {
        ids.forEach((id) => setRowBusy(id, false));
      }
    },
    [queue, removeRows, setRowBusy, toast],
  );

  /* After a merge from the reconcile lane: re-scan dups + RELOAD the reconcile queue
     and drop the candidate cache. A merged-away (archived) loser may still be a
     queue row's bestContactId or a cached candidate; reconcile_link doesn't reject
     archived contacts, so without this reload a later "Link" could file a thread
     under the archived duplicate (Codex review). load() re-derives matches against
     live contacts only. */
  const handleDupMerged = (_winnerId: number, summary: string) => {
    dedup.closeMerge();
    toast.show(summary, "success");
    dedup.refresh();
    setCandidates({});
    load();
  };

  if (!open) return null;

  const groupPeopleCount = companyGroups.reduce((n, g) => n + g.people.length, 0);
  const anyBusyIn = (ids: string[]) => ids.some((id) => busy[id]);
  const dupCount = dedup.dupGroups.length;
  const dismissedCount = dedup.dismissedPairs.length;

  /* The band header (portaled): [← Back] Reconcile history | Name N matched ·
     Undo last · entity picker. ONE Back (this closes the panel); the app's
     greyed top-arrow sits beside it as on every screen. No separate strip, no
     leaked inbox chips (InboxV2 yields the band while open). */
  const headerLeftContent = (
    <>
      <button
        type="button"
        onClick={onClose}
        aria-label="Back to inbox"
        title="Back to inbox"
        className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-600 text-[12px] font-medium hover:bg-gray-50"
      >
        <span className="text-[15px] leading-none">←</span>
        Back
      </button>
      <HeaderTitle>Reconcile history</HeaderTitle>
      <HeaderDivider />
      <div
        className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
        {!loading && !error && certain.length > 0 && (
          <button
            type="button"
            onClick={acceptAllCertain}
            className="shrink-0 px-2.5 py-1 rounded-md bg-gray-900 text-white text-[12px] font-semibold hover:bg-gray-800 whitespace-nowrap"
          >
            Name {fmt.number(certain.length)} matched chat{certain.length === 1 ? "" : "s"}
          </button>
        )}
        {lastLinked.length > 0 && (
          <button
            type="button"
            onClick={undoLast}
            className="shrink-0 px-2 py-1 rounded-md border border-amber-200 bg-amber-50 text-amber-700 text-[12px] font-medium hover:bg-amber-100 whitespace-nowrap"
          >
            Undo last {fmt.number(lastLinked.length)}
          </button>
        )}
        {allowedEntities.length > 1 && (
          <EntityFilter
            options={RECONCILE_ENTITY_OPTIONS}
            value={entityFilter ?? "all"}
            onChange={(id) => setEntityFilter(id === "all" ? null : id)}
            allowedIds={allowedEntities}
          />
        )}
      </div>
    </>
  );

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white">
      {headerSlot && createPortal(headerLeftContent, headerSlot)}

      {/* Body */}
      <div className="flex-1 overflow-auto px-4 py-3">
        {/* AUTO-LINKED RECENTLY — certain matches we linked for you with no click
            (migration 0171). Sourced from the persisted audit, so it shows even when
            the auto-link happened on another screen / device. Each is reversible with
            a GUARDED undo that can't erase a later manual fix. Shown above the lanes
            and regardless of whether anything is still waiting to match. */}
        {!loading && !error && recentAutolinks.length > 0 && (
          <div className="mb-5 border border-gray-200 rounded-md bg-white overflow-hidden">
            <div className="px-3 py-2 border-b border-gray-200 bg-emerald-50/60 text-[12px]">
              <span className="font-medium text-gray-900">Filed for you recently</span>
              <span className="text-gray-500">
                {" "}
                — exact matches + cards created from what the chat said · undo any that look wrong
              </span>
            </div>
            <div className="divide-y divide-gray-50">
              {recentAutolinks.map((a) => (
                <div
                  key={a.conversationId}
                  className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/60"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <EntityChip entity={a.entity} />
                      <span className="text-gray-900 font-medium truncate max-w-[220px]">
                        {a.contactName ?? "—"}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-500 truncate max-w-[280px]">
                      {CHANNEL_LABEL[a.channel ?? ""] ?? a.channel} · {a.senderHandle}
                    </div>
                  </div>
                  <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 shrink-0">
                    {a.reason === "auto-create-extracted" ? "created from chat" : "auto-linked"}
                  </span>
                  <button
                    type="button"
                    disabled={!!undoing[a.conversationId] || !a.contactId}
                    onClick={() => undoOneAutolink(a)}
                    className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-700 text-[11px] font-medium hover:bg-amber-100 disabled:opacity-40 shrink-0"
                  >
                    Undo
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* ASKED WHO THEY ARE — the autopilot's once-ever question, per sender.
            Honest states: asked (awaiting reply) / answered. Plus the junk it
            parked, each reversible — a human unpark sticks (never re-parked). */}
        {!loading && !error && (askedRows.length > 0 || junkRows.length > 0) && (
          <div className="mb-5 border border-gray-200 rounded-md bg-white overflow-hidden">
            <div className="px-3 py-2 border-b border-gray-200 bg-amber-50/60 text-[12px]">
              <span className="font-medium text-gray-900">Asked who they are</span>
              <span className="text-gray-500">
                {" "}
                — total strangers we politely asked for a name + company (once, ever)
              </span>
            </div>
            <div className="divide-y divide-gray-50">
              {askedRows.map((a) => (
                <div key={a.conversationId} className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/60">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {a.entity && <EntityChip entity={a.entity} />}
                      <span className="text-gray-900 font-medium truncate max-w-[220px]">
                        {a.senderName ?? a.senderHandle ?? "—"}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-500 truncate max-w-[280px]">
                      {a.senderHandle ?? "—"}
                      {a.askSentAt
                        ? ` · asked ${new Date(a.askSentAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                        : ""}
                      {a.askLang && a.askLang !== "en" ? ` · in ${a.askLang.toUpperCase()}` : ""}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] rounded px-1.5 py-0.5 border shrink-0 ${
                      a.state === "answered"
                        ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                        : "text-amber-700 bg-amber-50 border-amber-200"
                    }`}
                  >
                    {a.state === "answered" ? "they replied" : "awaiting reply"}
                  </span>
                </div>
              ))}
              {junkRows.map((j) => (
                <div key={j.conversationId} className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/60">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {j.entity && <EntityChip entity={j.entity} />}
                      <span className="text-gray-700 truncate max-w-[220px]">
                        {j.senderName ?? j.senderHandle ?? "—"}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-500 truncate max-w-[280px]">{j.senderHandle ?? "—"}</div>
                  </div>
                  <span className="text-[10px] text-gray-500 bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5 shrink-0">
                    parked as junk
                  </span>
                  <button
                    type="button"
                    disabled={!!undoing[j.conversationId]}
                    onClick={async () => {
                      setUndoing((u) => ({ ...u, [j.conversationId]: true }));
                      try {
                        const res = await unparkJunk(j.conversationId);
                        toast.show(
                          res.ok
                            ? res.changed
                              ? "Un-parked — it won't be parked again."
                              : "That one already moved on — nothing to un-park."
                            : `Couldn't un-park — ${res.reason}`,
                          res.ok && res.changed ? "info" : "warn",
                        );
                        await load();
                      } finally {
                        setUndoing((u) => {
                          const { [j.conversationId]: _drop, ...rest } = u;
                          return rest;
                        });
                      }
                    }}
                    className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-700 text-[11px] font-medium hover:bg-amber-100 disabled:opacity-40 shrink-0"
                  >
                    Undo
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        {loading ? (
          <div className="text-center text-[12px] text-gray-500 py-16">Scanning unlinked history…</div>
        ) : error ? (
          <div className="border border-red-200 bg-red-50 rounded-md p-4 text-[12px] text-red-700">
            Couldn&apos;t load the match queue — {error}
            <button type="button" onClick={load} className="ml-2 underline">
              Retry
            </button>
          </div>
        ) : queue.length === 0 ? (
          <div className="border border-gray-200 rounded-md bg-white p-8 text-center">
            <div className="text-[13px] text-gray-700 font-medium">Nothing waiting to match.</div>
            <div className="text-[12px] text-gray-500 mt-1">
              Every imported chat &amp; email is already tied to a contact (or skipped). New unknown
              senders will appear here as they arrive.
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Summary */}
            <div className="flex items-center gap-3 text-[12px] text-gray-600 flex-wrap">
              <span>
                <span className="font-semibold text-gray-900 tabular-nums">{fmt.number(certain.length)}</span> certain
              </span>
              <span className="text-gray-300">·</span>
              <span>
                <span className="font-semibold text-gray-900 tabular-nums">{fmt.number(people.length)}</span> likely same person
              </span>
              <span className="text-gray-300">·</span>
              <span>
                <span className="font-semibold text-gray-900 tabular-nums">{fmt.number(groupPeopleCount)}</span> at known companies
              </span>
              <span className="text-gray-300">·</span>
              <span>
                <span className="font-semibold text-gray-900 tabular-nums">{fmt.number(noMatch.length)}</span> no match
              </span>
              {capped && (
                <span className="text-[11px] text-amber-600">
                  · showing the first batch — clear these and more load
                </span>
              )}
            </div>

            {/* CERTAIN — bulk-acceptable. No SharedInboxTag here BY CONSTRUCTION: a
                >4-owner address has its exact predicate dropped (0169), so it can
                never reach email_exact/phone_exact and thus never tiers 'certain' —
                a shared sender is structurally absent from this lane. */}
            {certain.length > 0 && (
              <div className="border border-gray-200 rounded-md bg-white overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-gray-200 bg-gray-50">
                  <div className="text-[12px] text-gray-700">
                    <span className="font-medium text-gray-900">Certain matches</span>
                    <span className="text-gray-500"> — exact email or number, same entity</span>
                  </div>
                  <button
                    type="button"
                    onClick={acceptAllCertain}
                    className="px-2 py-1 rounded-md bg-gray-900 text-white text-[11px] font-medium hover:bg-gray-800"
                  >
                    Link all {fmt.number(certain.length)} certain
                  </button>
                </div>
                <table className="w-full text-[12px]">
                  <thead className="bg-white border-b border-gray-200 text-[10px] uppercase text-gray-500 tracking-wider">
                    <tr>
                      <th className="px-3 py-2 text-left w-20">Match</th>
                      <th className="px-3 py-2 text-left">Sender</th>
                      <th className="px-3 py-2 text-left">Will link to</th>
                      <th className="px-3 py-2 text-left w-28">Why</th>
                      <th className="px-3 py-2 text-right w-28">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {certain.map((c) => (
                      <tr key={c.conversationId} className="border-b border-gray-50 hover:bg-gray-50/60">
                        <td className="px-3 py-2">
                          <ConfidenceBar value={c.confidence} />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <EntityChip entity={c.entity} />
                            <span className="text-gray-900 font-medium truncate max-w-[200px]">{c.senderName}</span>
                          </div>
                          <div className="text-[11px] text-gray-500 truncate max-w-[260px]">
                            {CHANNEL_LABEL[c.channel ?? ""] ?? c.channel} · {c.senderHandle}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="text-gray-900 truncate max-w-[200px]">{c.bestContactName ?? "—"}</div>
                          {c.bestContactCompany && (
                            <div className="text-[11px] text-gray-500 truncate max-w-[200px]">{c.bestContactCompany}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-gray-500">
                          <div className="flex flex-col gap-0.5">
                            <span>{c.matchReason ? REASON_LABEL[c.matchReason] : "—"}</span>
                            <SecondaryEmailTag
                              matchReason={c.matchReason}
                              senderHandle={c.senderHandle}
                              contactEmail={c.bestContactEmail}
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              disabled={!!busy[c.conversationId]}
                              onClick={() => acceptOne(c)}
                              className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40"
                            >
                              Link
                            </button>
                            <button
                              type="button"
                              disabled={!!busy[c.conversationId]}
                              onClick={() => skipConversations([c.conversationId])}
                              className="px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-600 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-40"
                            >
                              Skip
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* LIKELY THE SAME PERSON — real per-person match, hand-checked */}
            {people.length > 0 && (
              <div className="border border-gray-200 rounded-md bg-white overflow-hidden">
                <div className="px-3 py-2 border-b border-gray-200 bg-gray-50 text-[12px]">
                  <span className="font-medium text-gray-900">Likely the same person</span>
                  <span className="text-gray-500"> — a close match, check before linking</span>
                </div>
                <div className="divide-y divide-gray-50">
                  {people.map((c) => {
                    const isOpen = expanded === c.conversationId;
                    const cand = candidates[c.conversationId];
                    return (
                      <div key={c.conversationId}>
                        <div className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/60">
                          <div className="w-20 shrink-0">
                            <ConfidenceBar value={c.confidence} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <EntityChip entity={c.entity} />
                              <SenderName {...nameFor(c.senderName, c.senderHandle)} />
                              <SharedInboxTag owners={c.senderSharedOwners} className="ml-0.5" />
                            </div>
                            <div className="text-[11px] text-gray-500 truncate">
                              {CHANNEL_LABEL[c.channel ?? ""] ?? c.channel} · {c.senderHandle}
                            </div>
                          </div>
                          <div className="flex-1 min-w-0 text-[12px]">
                            <span className="text-gray-400">looks like </span>
                            <span className="text-gray-800 font-medium">{c.bestContactName ?? "—"}</span>
                            <span className="text-[11px] text-gray-400">
                              {" "}
                              ({c.matchReason ? REASON_LABEL[c.matchReason] : "—"})
                            </span>
                            <SecondaryEmailTag
                              matchReason={c.matchReason}
                              senderHandle={c.senderHandle}
                              contactEmail={c.bestContactEmail}
                              className="ml-1"
                            />
                          </div>
                          {/* One-click Link ONLY for an EXACT identity (just a different
                              entity). A fuzzy guess (close name / shared domain) must be
                              hand-checked in the expanded compare first — never linked from
                              the abbreviated row (brief D4/D7: fuzzy is always reviewed). */}
                          {(c.matchReason === "email_exact" || c.matchReason === "phone_exact") && (
                            <button
                              type="button"
                              disabled={!!busy[c.conversationId] || !c.bestContactId}
                              onClick={() => acceptOne(c)}
                              className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40 shrink-0"
                            >
                              Link
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleExpand(c)}
                            className="px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-600 text-[11px] font-medium hover:bg-gray-50 shrink-0"
                          >
                            {isOpen ? "Hide" : "Review"}
                          </button>
                          <button
                            type="button"
                            disabled={!!busy[c.conversationId]}
                            onClick={() => skipConversations([c.conversationId])}
                            className="px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-40 shrink-0"
                          >
                            Skip
                          </button>
                        </div>

                        {/* Side-by-side compare (the "split-screen") */}
                        {isOpen && (
                          <div className="px-3 pb-3 pt-1 bg-gray-50/50">
                            <div className="grid grid-cols-2 gap-3">
                              <div className="border border-gray-200 rounded-md bg-white p-3">
                                <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">This sender</div>
                                <div className="text-[13px] font-medium text-gray-900">{c.senderName}</div>
                                <div className="text-[12px] text-gray-600 mt-0.5">{c.senderHandle}</div>
                                <div className="text-[11px] text-gray-400 mt-1">
                                  {CHANNEL_LABEL[c.channel ?? ""] ?? c.channel} · <EntityChip entity={c.entity} />
                                </div>
                              </div>
                              <div className="space-y-2">
                                {cand === "loading" ? (
                                  <div className="text-[12px] text-gray-400 py-4 text-center">Finding candidates…</div>
                                ) : cand === "error" ? (
                                  <div className="border border-amber-200 bg-amber-50 rounded-md p-3 text-[12px] text-amber-800">
                                    Couldn&apos;t load candidates.
                                    <button type="button" onClick={() => loadCandidates(c.conversationId)} className="ml-2 underline">
                                      Retry
                                    </button>
                                  </div>
                                ) : !cand || cand.length === 0 ? (
                                  <div className="border border-gray-200 rounded-md bg-white p-3 text-[12px] text-gray-500">
                                    No other phonebook match. Create this sender as a new contact?
                                    <div className="mt-2">
                                      <button
                                        type="button"
                                        disabled={!!busy[c.conversationId]}
                                        onClick={() => createAndLinkOne(c)}
                                        className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40"
                                      >
                                        Create &amp; link
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    {cand.map((m) => (
                                      <div
                                        key={m.uuid}
                                        className="border border-gray-200 rounded-md bg-white p-2.5 flex items-center justify-between gap-2"
                                      >
                                        <div className="min-w-0">
                                          <div className="text-[13px] font-medium text-gray-900 truncate">{m.name}</div>
                                          <div className="text-[11px] text-gray-500 truncate">
                                            {[m.email, m.phone, m.whatsapp].filter(Boolean).join(" · ") || "—"}
                                          </div>
                                          <SecondaryEmailTag
                                            matchReason={m.matchReason}
                                            senderHandle={c.senderHandle}
                                            contactEmail={m.email}
                                          />
                                          <div className="mt-0.5">
                                            <ConfidenceBar value={m.confidence} />
                                          </div>
                                        </div>
                                        <button
                                          type="button"
                                          disabled={!!busy[c.conversationId]}
                                          onClick={() =>
                                            linkHandleToContact([c.conversationId], m.uuid, m.name, m.confidence, m.matchReason, {
                                              handle: c.senderHandle,
                                              channel: c.channel,
                                            })
                                          }
                                          className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40 shrink-0"
                                        >
                                          Link
                                        </button>
                                      </div>
                                    ))}
                                    <div className="text-right">
                                      <button
                                        type="button"
                                        disabled={!!busy[c.conversationId]}
                                        onClick={() => createAndLinkOne(c)}
                                        className="px-2 py-0.5 text-[11px] text-gray-500 hover:text-gray-700 underline disabled:opacity-40"
                                      >
                                        None of these — create new contact
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* NEW PEOPLE AT COMPANIES YOU KNOW — domain-only, grouped by company */}
            {companyGroups.length > 0 && (
              <div className="border border-gray-200 rounded-md bg-white overflow-hidden">
                <div className="px-3 py-2 border-b border-gray-200 bg-gray-50 text-[12px]">
                  <span className="font-medium text-gray-900">New people at companies you know</span>
                  <span className="text-gray-500"> — same email domain, but a new person each</span>
                </div>
                <div className="divide-y divide-gray-100">
                  {companyGroups.map((g) => {
                    // Key by entity+domain — the same domain can appear under two entities
                    // (separate groups/books); domain alone would collide their open-state + React keys.
                    const gkey = `${g.entity}:${g.domain}`;
                    const isOpen = openGroup === gkey;
                    const groupConvIds = g.people.flatMap((p) => p.convIds);
                    return (
                      <div key={gkey}>
                        <div
                          className="flex items-center gap-3 px-3 py-2.5 hover:bg-gray-50/60 cursor-pointer"
                          onClick={() => setOpenGroup(isOpen ? null : gkey)}
                        >
                          <span className={`text-gray-400 text-[10px] transition-transform ${isOpen ? "rotate-90" : ""}`}>▶</span>
                          <div className="h-7 w-7 rounded bg-gray-100 flex items-center justify-center text-[11px] font-semibold text-gray-500 shrink-0">
                            {g.label.slice(0, 2).toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <EntityChip entity={g.entity} />
                              <span className="text-gray-900 font-medium truncate">{g.label}</span>
                            </div>
                            <div className="text-[11px] text-gray-500 truncate">
                              {g.domain} · <span className="tabular-nums">{fmt.number(g.people.length)}</span> new{" "}
                              {g.people.length === 1 ? "person" : "people"}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={anyBusyIn(groupConvIds)}
                            onClick={(e) => {
                              e.stopPropagation();
                              addAllInGroup(g);
                            }}
                            className="px-2 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium shrink-0 hover:bg-emerald-100 disabled:opacity-40"
                          >
                            Add all {fmt.number(g.people.length)} as new
                          </button>
                        </div>

                        {isOpen && (
                          <div className="bg-gray-50/50 px-3 pb-2 pt-1">
                            <div className="rounded-md border border-gray-200 bg-white divide-y divide-gray-50">
                              {g.people.map((p) => {
                                const pickerOpen = picker === p.key;
                                const cand = candidates[p.sampleId];
                                const rowBusy = anyBusyIn(p.convIds);
                                return (
                                  <div key={p.key}>
                                    <div className="flex items-center gap-3 px-3 py-2">
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <SenderName name={p.name} inferred={p.inferred} />
                                          <SharedInboxTag owners={p.sharedOwners} className="ml-0.5" />
                                          {p.convIds.length > 1 && (
                                            <span className="text-[10px] text-gray-400 shrink-0">
                                              {fmt.number(p.convIds.length)} threads
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[11px] text-gray-500 truncate">
                                          {CHANNEL_LABEL[p.channel ?? ""] ?? p.channel} · {p.handle}
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => addOnePerson(p)}
                                        className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium shrink-0 hover:bg-emerald-100 disabled:opacity-40"
                                      >
                                        Add new
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => togglePicker(p)}
                                        className={`px-2 py-0.5 rounded border text-[11px] font-medium shrink-0 disabled:opacity-40 ${
                                          pickerOpen
                                            ? "border-gray-900 bg-gray-900 text-white"
                                            : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                                        }`}
                                      >
                                        Link to someone ▾
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => skipConversations(p.convIds)}
                                        className="px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-400 text-[11px] font-medium shrink-0 hover:bg-gray-50 disabled:opacity-40"
                                      >
                                        Skip
                                      </button>
                                    </div>

                                    {/* Inline "link to an existing person" picker */}
                                    {pickerOpen && (
                                      <div className="mx-3 mb-2 rounded-md border border-gray-200 bg-gray-50/70">
                                        <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-gray-400">
                                          This is the same person as…
                                        </div>
                                        {cand === "loading" ? (
                                          <div className="px-3 py-2 text-[12px] text-gray-400">Finding people you already have…</div>
                                        ) : cand === "error" ? (
                                          <div className="px-3 py-2 text-[12px] text-amber-800">
                                            Couldn&apos;t load contacts.
                                            <button type="button" onClick={() => loadCandidates(p.sampleId)} className="ml-2 underline">
                                              Retry
                                            </button>
                                          </div>
                                        ) : !cand || cand.length === 0 ? (
                                          <div className="px-3 py-2 text-[12px] text-gray-500">
                                            No one matches yet — “Add new” is the way.
                                          </div>
                                        ) : (
                                          cand.map((m) => (
                                            <button
                                              key={m.uuid}
                                              type="button"
                                              disabled={rowBusy}
                                              onClick={() => {
                                                linkHandleToContact(p.convIds, m.uuid, m.name, m.confidence, m.matchReason, {
                                                  handle: p.handle,
                                                  channel: p.channel,
                                                });
                                                setPicker(null);
                                              }}
                                              className="w-full text-left px-3 py-1.5 hover:bg-white flex items-center gap-2 disabled:opacity-40"
                                            >
                                              <span className="text-[12px] font-medium text-gray-900 truncate">{m.name}</span>
                                              <span className="text-[10px] text-gray-500 truncate">
                                                file {p.handle}&apos;s chats under them
                                              </span>
                                            </button>
                                          ))
                                        )}
                                        <div className="border-t border-gray-200 px-3 py-1.5">
                                          <button
                                            type="button"
                                            onClick={() => setPicker(null)}
                                            className="text-[11px] text-gray-500 hover:text-gray-700"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* NO MATCH — no recognisable contact; create or skip */}
            {noMatch.length > 0 && (
              <div className="border border-gray-200 rounded-md bg-white overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-gray-200 bg-gray-50 text-[12px]">
                  <div>
                    <span className="font-medium text-gray-900">No phonebook match</span>
                    <span className="text-gray-500"> — create a contact or skip</span>
                  </div>
                  <button
                    type="button"
                    onClick={skipAllNoMatch}
                    className="px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-600 text-[11px] font-medium hover:bg-gray-50"
                  >
                    Skip all {fmt.number(noMatch.length)}
                  </button>
                </div>
                <div className="divide-y divide-gray-50">
                  {noMatch.map((p) => {
                    const rowBusy = anyBusyIn(p.convIds);
                    return (
                      <div key={p.key} className="flex items-center gap-3 px-3 py-2 hover:bg-gray-50/60">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <EntityChip entity={p.entity} />
                            <SenderName name={p.name} inferred={p.inferred} />
                            <SharedInboxTag owners={p.sharedOwners} className="ml-0.5" />
                            {p.convIds.length > 1 && (
                              <span className="text-[10px] text-gray-400 shrink-0">
                                {fmt.number(p.convIds.length)} threads
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-500 truncate">
                            {CHANNEL_LABEL[p.channel ?? ""] ?? p.channel} · {p.handle}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => addOnePerson(p)}
                          className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40 shrink-0"
                        >
                          Create &amp; link
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => skipConversations(p.convIds)}
                          className="px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-500 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-40 shrink-0"
                        >
                          Skip
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* PHONEBOOK DUPLICATES — the auto-dedup lane. Same detection as the
            Contacts chip, surfaced here at onboarding-time (when imports create
            duplicate people). Below the sender lanes; compares existing contacts,
            scanned on open + on demand via "Re-check". Always shown while the panel
            is open (even at zero) so the Re-check is reachable after the operator
            creates new people above (Codex/Claude review). */}
        {!loading && !error && (
          <div className="mt-5 border border-gray-200 rounded-md bg-white overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-gray-200 bg-gray-50 text-[12px]">
              <div>
                <span className="font-medium text-gray-900">Possible duplicate people</span>
                <span className="text-gray-500"> — two contacts that look like the same person</span>
              </div>
              <button
                type="button"
                onClick={() => dedup.refresh()}
                disabled={dedup.dupLoading}
                className="px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-600 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-40"
                title="Re-scan the phonebook (e.g. after adding new people above)"
              >
                {dedup.dupLoading ? "Checking…" : "Re-check"}
              </button>
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="text-[12px] text-gray-600">
                {dupCount > 0 ? (
                  <>
                    <span className="font-semibold text-gray-900 tabular-nums">{fmt.number(dupCount)}</span>{" "}
                    possible duplicate{dupCount === 1 ? "" : "s"} in your phonebook
                    {dismissedCount > 0 && (
                      <span className="text-gray-400"> · {fmt.number(dismissedCount)} dismissed</span>
                    )}
                  </>
                ) : dismissedCount > 0 ? (
                  <>
                    No live duplicates ·{" "}
                    <span className="font-semibold text-gray-900 tabular-nums">{fmt.number(dismissedCount)}</span>{" "}
                    dismissed pair{dismissedCount === 1 ? "" : "s"} you can restore
                  </>
                ) : (
                  <span className="text-gray-400">No duplicate people found.</span>
                )}
              </div>
              {(dupCount > 0 || dismissedCount > 0) && (
                <button
                  type="button"
                  onClick={() => setDupReviewOpen(true)}
                  className="px-2.5 py-1 rounded-md bg-gray-900 text-white text-[11px] font-medium hover:bg-gray-800 shrink-0"
                >
                  Review
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Possible-duplicates review + merge — the SAME drawers as the Contacts chip. */}
      {dupReviewOpen && (
        <DuplicatesReviewDrawer
          groups={dedup.dupGroups}
          loading={dedup.dupLoading}
          onClose={() => setDupReviewOpen(false)}
          onReview={dedup.openMerge}
          onDismissCard={dedup.dismissCard}
          dismissed={dedup.dismissedPairs}
          dismissedLoading={dedup.dismissedLoading}
          onRestore={dedup.restore}
        />
      )}
      {dedup.mergeDraft && (
        <ContactMergeDrawer
          primary={dedup.mergeDraft.primary}
          contacts={[]}
          initialOthers={dedup.mergeDraft.others}
          allowAdd={false}
          cardSignals={dedup.mergeDraft.cardSignals}
          onClose={dedup.closeMerge}
          onMerged={handleDupMerged}
          onNotAMatch={dedup.notAMatch}
        />
      )}
    </div>
  );
}

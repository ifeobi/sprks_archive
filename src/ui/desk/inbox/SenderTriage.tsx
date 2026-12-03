"use client";

/* Unknown senders — the triage desk (brief: unknown-senders-cycle.md §4 / P2).
 *
 * The operator surface for the Contact Curator. The curator READS and PROPOSES;
 * every action that touches a record happens here, on a tap:
 *   · FILING GATE — "Link to <name>" (its fuzzy proposal) / "Create card"
 *     (pre-filled from what they stated) / "Not now". Nothing is filed until one
 *     of these is pressed; that gate is the dedupe safety the spar asked for.
 *   · JUNK tab — robots the deterministic lane already parked (reversible) plus
 *     the AI's park PROPOSALS, which sit here unparked until confirmed.
 *   · Multi-select — the same two verdicts applied to a batch (Option C folded
 *     into Option A, Ben's pick).
 * NOTHING here sends a message on its own. The ask is a visible draft with a
 * Release button, per the 2026-07-17 incident.
 *
 * Every data-changing action ships its take-back (UNDO_STANDARD, GREEN tier).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchTriageQueue,
  triageTake,
  triageKnownGaps,
  unparkJunk,
  undoAutoCreatedLink,
  requestIdentityAsk,
  cancelIdentityAsk,
  fetchIdentityAskDraft,
  fetchCheckLinkDraft,
  releaseCheckLink,
  cancelCheckLink,
  type TriageRow,
  type TriageTake,
} from "@/lib/supabase/identityAutopilotRepo";
import { useContactTypes, usePersonRoles, useTradeCatalogue } from "@/data/contactTaxonomy";
import { personRoleLabel, type TagTreeNode } from "@/data/contactTaxonomySeed";
import {
  linkConversationToContact,
  createContactAndLink,
  unlinkConversationFromContact,
} from "@/lib/supabase/contactResolutionRepo";
import { parkConversation } from "@/lib/supabase/reconcileRepo";
import { useToast } from "@/ui/Toast";
import { useUndo } from "@/ui/chrome/UndoStore";

type Bucket = "people" | "junk";

const TONE: Record<string, string> = {
  prop: "bg-emerald-50 text-emerald-700 border-emerald-200",
  miss: "bg-amber-50 text-amber-700 border-amber-200",
  junk: "bg-gray-100 text-gray-600 border-gray-200",
  sent: "bg-blue-50 text-blue-700 border-blue-200",
};

function initialOf(r: TriageRow): string {
  const s = (r.extraction?.name || r.senderName || r.extraction?.company || r.senderHandle || "?").trim();
  return (s[0] ?? "?").toUpperCase();
}

function displayName(r: TriageRow): string {
  return r.extraction?.name || r.senderName || r.extraction?.company || r.senderHandle || "Unknown sender";
}

function whenOf(r: TriageRow): string {
  if (!r.lastMessageAt) return "";
  const d = new Date(r.lastMessageAt);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "2-digit", month: "short" });
}

export default function SenderTriage({ entities }: { entities?: string[] | null }) {
  const toast = useToast();
  const { pushUndo } = useUndo();
  const [bucket, setBucket] = useState<Bucket>("people");
  const [rows, setRows] = useState<{ people: TriageRow[]; junk: TriageRow[] }>({ people: [], junk: [] });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [draftOpen, setDraftOpen] = useState(false);
  /* The released-but-not-yet-gone ask, held by the PARENT so the take-back
     survives the draft collapsing, the operator picking another sender, or the
     row being filed out of the list. Without this the handle died with the
     component while the worker still dispatched. */
  const [inFlightAsk, setInFlightAsk] = useState<{ conversationId: string; pendingId: string } | null>(null);
  /* Rows filed THIS session whose light-link release is still open (stage 4 of
     the cycle). The server queue drops a filed conversation on the next load —
     these overlay entries keep the sender on screen until the operator releases
     the link or closes the flow. Keyed by conversation. */
  const [filedFlow, setFiledFlow] = useState<Map<string, { row: TriageRow; contactName: string }>>(new Map());
  /* Released-but-still-cancellable link messages, held by the PARENT (same
     reasoning as inFlightAsk): the take-back must survive the panel unmounting
     — switching rows, closing the flow — and the FILE-UNDO must be able to stop
     a queued message carrying the now-wrong contact's link. */
  const [inFlightLink, setInFlightLink] = useState<Map<string, { pendingId: string; releasedAt: number }>>(
    new Map(),
  );
  /* Ref mirror: the file-UNDO closure is created BEFORE the release happens and
     fires long after — reading state through the closure would always see the
     pre-release (empty) map. The ref reads the live truth at undo time. */
  const inFlightLinkRef = useRef(inFlightLink);
  inFlightLinkRef.current = inFlightLink;
  const trackLink = (conversationId: string, entry: { pendingId: string; releasedAt: number } | null) => {
    setInFlightLink((m) => {
      const next = new Map(m);
      if (entry) next.set(conversationId, entry);
      else next.delete(conversationId);
      return next;
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      setRows(await fetchTriageQueue({ entities }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load the queue");
    } finally {
      setLoading(false);
    }
  }, [entities]);

  useEffect(() => {
    void load();
  }, [load]);

  const list = useMemo(() => {
    let base = bucket === "people" ? rows.people : rows.junk;
    /* Just-filed senders stay on screen while their light-link release is open
       (stage 4) — the server queue rightly no longer returns them, so overlay
       them here, at render, never by mutating fetched state. */
    if (bucket === "people" && filedFlow.size > 0) {
      const present = new Set(base.map((r) => r.conversationId));
      const overlay = [...filedFlow.values()].filter((f) => !present.has(f.row.conversationId)).map((f) => f.row);
      if (overlay.length > 0) base = [...overlay, ...base];
    }
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter((r) =>
      [displayName(r), r.extraction?.company, r.senderHandle, r.preview]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [bucket, rows, search, filedFlow]);

  const selected = useMemo(
    () => list.find((r) => r.conversationId === selectedId) ?? null,
    [list, selectedId],
  );

  useEffect(() => {
    setChecked(new Set());
    setDraftOpen(false);
  }, [bucket]);

  /* Collapse the draft when the operator moves to a different sender — an
     already-open outbound draft must never appear pre-opened against someone
     it wasn't written for. */
  useEffect(() => {
    setDraftOpen(false);
  }, [selectedId]);

  /* Drop the row from view immediately, with a take-back that restores it. The
     server call already happened; undo reverses it there too.

     `reverse` returns whether it ACTUALLY reversed. A false means the server
     declined — the thread moved on, or someone re-filed it since — and we must
     say so rather than print "Undone" over an unchanged database (ship gate
     2026-07-18: the old version always claimed success, so an operator who
     filed a thread to the wrong contact could press Undo, read "Undone", and
     leave the wrong link in place).

     The row is re-inserted into its OWN bucket rather than restoring a whole
     snapshot of the list — a snapshot taken before the undo would wipe any
     senders that arrived in between. */
  const settle = (
    id: string,
    label: string,
    reverse: () => Promise<boolean>,
    bucketOf: "people" | "junk",
  ) => {
    const row = rows[bucketOf].find((r) => r.conversationId === id);
    setRows((cur) => ({
      people: cur.people.filter((r) => r.conversationId !== id),
      junk: cur.junk.filter((r) => r.conversationId !== id),
    }));
    if (selectedId === id) setSelectedId(null);
    pushUndo({
      id: `triage-${id}-${label}`,
      label,
      suppressToast: true,
      undo: () => {
        void (async () => {
          try {
            const reversed = await reverse();
            if (!reversed) {
              toast.show(`Could not undo ${label} — this thread has moved on since`, "warn");
              return;
            }
            if (row) {
              setRows((cur) =>
                cur[bucketOf].some((r) => r.conversationId === id)
                  ? cur
                  : { ...cur, [bucketOf]: [row, ...cur[bucketOf]] },
              );
            }
            toast.show(`Undone: ${label}`, "success");
          } catch {
            toast.show("Could not undo — reload and check", "warn");
          }
        })();
      },
    });
  };

  /* Filing a sender must also stop a message that is still on its way to them —
     otherwise they get "who are you?" seconds after being filed.

     Returns whether the pending question was stopped, so the CALLER can compose
     one honest sentence after its own write lands. This used to toast "Filed —
     …" itself, before the link/create/park write had even run — so a failed
     file, or a Park, still announced "Filed". */
  async function stopAskFor(conversationId: string): Promise<{ stopped: boolean; reason?: string }> {
    if (!inFlightAsk || inFlightAsk.conversationId !== conversationId) return { stopped: true };
    const res = await cancelIdentityAsk(inFlightAsk.pendingId, conversationId);
    setInFlightAsk(null);
    return { stopped: res.ok, reason: res.ok ? undefined : (res.reason ?? "unknown") };
  }

  /* "not_cancellable" means the row was no longer in a cancellable state — it
     may have been sent, but it may equally have been claimed, replayed, or
     already cancelled in another tab. Asserting "it went out" states more than
     we know, on the one path where a false claim about a message reaching a
     real person matters most. Say what is certain: we can no longer stop it. */
  const askStopNote = (reason?: string) =>
    reason === "not_cancellable"
      ? "the question to them could no longer be stopped — check the outbound queue"
      : "the pending question could not be stopped";

  /* Filing no longer drops the row: it opens STAGE 4 — the light-link release —
     right where the operator already is (journey §3). The row leaves the screen
     when they release the link or close the flow; the take-back still fully
     unfiles. */
  function enterFiledFlow(r: TriageRow, contactName: string) {
    setFiledFlow((m) => new Map(m).set(r.conversationId, { row: r, contactName }));
    /* A filed row is out of verdict reach — a stale checkbox would let a bulk
       "Park as junk" park the just-linked person. */
    setChecked((cur) => {
      if (!cur.has(r.conversationId)) return cur;
      const next = new Set(cur);
      next.delete(r.conversationId);
      return next;
    });
  }
  function leaveFiledFlow(conversationId: string, alsoDropRow: boolean) {
    setFiledFlow((m) => {
      const next = new Map(m);
      next.delete(conversationId);
      return next;
    });
    if (alsoDropRow) {
      setRows((cur) => ({
        people: cur.people.filter((r) => r.conversationId !== conversationId),
        junk: cur.junk.filter((r) => r.conversationId !== conversationId),
      }));
      if (selectedId === conversationId) setSelectedId(null);
    }
  }

  function pushFileUndo(r: TriageRow, label: string, reverse: () => Promise<boolean>) {
    pushUndo({
      id: `triage-${r.conversationId}-${label}`,
      label,
      suppressToast: true,
      undo: () => {
        void (async () => {
          try {
            /* A released check-link still in its grace window carries the
               now-wrong contact's permanent URL — stop it FIRST, or the undo
               unfiles the thread while the message still goes out (review P1).
               A refused cancel is reported, never silently swallowed. */
            let linkNote = "";
            const inflight = inFlightLinkRef.current.get(r.conversationId);
            if (inflight) {
              const stop = await cancelCheckLink(inflight.pendingId, r.conversationId);
              trackLink(r.conversationId, null);
              linkNote = stop.ok
                ? " — their link message was stopped too"
                : " — but their link message could no longer be stopped; check the outbound queue";
            }
            const reversed = await reverse();
            if (!reversed) {
              toast.show(`Could not undo ${label} — this thread has moved on since${linkNote}`, "warn");
              return;
            }
            leaveFiledFlow(r.conversationId, false);
            toast.show(`Undone: ${label}${linkNote}`, linkNote.includes("could no longer") ? "warn" : "success");
            await load();
          } catch {
            toast.show("Could not undo — reload and check", "warn");
          }
        })();
      },
    });
  }

  async function doLink(r: TriageRow, contactUuid: string, contactName: string) {
    setBusy(true);
    const stop = await stopAskFor(r.conversationId);
    try {
      await linkConversationToContact(r.conversationId, contactUuid);
      toast.show(
        stop.stopped
          ? `Filed to ${contactName}`
          : `Filed to ${contactName} — but ${askStopNote(stop.reason)}`,
        stop.stopped ? "success" : "warn",
      );
      /* Undo must UNLINK. The old reverse only un-parked the thread, which left
         it filed to the wrong contact while the toast said "Undone". */
      pushFileUndo(r, `file to ${contactName}`, () => unlinkConversationFromContact(r.conversationId, contactUuid));
      enterFiledFlow(r, contactName);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not file", "warn");
    } finally {
      setBusy(false);
    }
  }

  async function doCreate(r: TriageRow) {
    const stop = await stopAskFor(r.conversationId);
    const name = r.proposal?.name || r.extraction?.name || r.senderName || "";
    if (!name.trim()) {
      toast.show("No name stated yet — open the chat and add one", "warn");
      return;
    }
    const isEmail = (r.senderHandle ?? "").includes("@");
    setBusy(true);
    try {
      const res = await createContactAndLink(r.conversationId, {
        name: name.trim(),
        email: isEmail ? (r.senderHandle ?? undefined) : undefined,
        phone: !isEmail ? (r.senderHandle ?? undefined) : undefined,
        whatsapp: !isEmail && r.channel === "whatsapp" ? (r.senderHandle ?? undefined) : undefined,
        ents: r.entity ? [r.entity] : undefined,
      });
      toast.show(
        stop.stopped
          ? `Card created for ${name}`
          : `Card created for ${name} — but ${askStopNote(stop.reason)}`,
        stop.stopped ? "success" : "warn",
      );
      /* Undo must unlink AND soft-delete the card we just minted — the repo's
         guarded reversal does both, and needs the new contact's id, which the
         old code discarded. Without it, undo left an orphan contact behind. */
      pushFileUndo(r, `create card for ${name.trim()}`, () => undoAutoCreatedLink(r.conversationId, res.uuid));
      enterFiledFlow(r, name.trim());
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not create the card", "warn");
    } finally {
      setBusy(false);
    }
  }

  async function doPark(r: TriageRow, label = "park as junk") {
    setBusy(true);
    const stop = await stopAskFor(r.conversationId);
    try {
      await parkConversation(r.conversationId, true);
      toast.show(
        stop.stopped ? "Parked" : `Parked — but ${askStopNote(stop.reason)}`,
        stop.stopped ? "success" : "warn",
      );
      settle(
        r.conversationId,
        label,
        async () => {
          await parkConversation(r.conversationId, false);
          return true; // throws on failure
        },
        "people",
      );
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not park", "warn");
    } finally {
      setBusy(false);
    }
  }

  async function doUnpark(r: TriageRow) {
    setBusy(true);
    try {
      const res = await unparkJunk(r.conversationId);
      if (!res.ok) {
        toast.show("Could not un-park", "warn");
        return;
      }
      if (res.changed === false) {
        toast.show("Already moved on — nothing to un-park", "warn");
        await load();
        return;
      }
      toast.show("Back in the people list", "success");
      settle(
        r.conversationId,
        "un-park sender",
        async () => {
          await parkConversation(r.conversationId, true);
          return true; // throws on failure
        },
        "junk",
      );
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not un-park", "warn");
    } finally {
      setBusy(false);
    }
  }

  async function bulk(action: "park" | "unpark") {
    const targets = list.filter((r) => checked.has(r.conversationId));
    if (targets.length === 0) return;
    setBusy(true);
    let done = 0;
    const changed: string[] = [];
    for (const r of targets) {
      try {
        if (action === "park") {
          await parkConversation(r.conversationId, true);
          done += 1;
          changed.push(r.conversationId);
        } else {
          /* unparkJunk RETURNS a failure rather than throwing, so counting it
             as done regardless reported "12 un-parked" over 12 rejections. */
          const res = await unparkJunk(r.conversationId);
          if (res.ok && res.changed !== false) {
            done += 1;
            changed.push(r.conversationId);
          }
        }
      } catch {
        /* keep going — report the honest count */
      }
    }
    setBusy(false);
    setChecked(new Set());
    toast.show(
      done === targets.length
        ? `${done} ${action === "park" ? "parked" : "un-parked"}`
        : `${done} of ${targets.length} ${action === "park" ? "parked" : "un-parked"} — the rest failed`,
      done === targets.length ? "success" : "warn",
    );
    /* A batch is still a data-changing action, so it owes a take-back like the
       single-row paths (UNDO_STANDARD, GREEN tier). Reverses ONLY the threads
       that actually changed — the failures never moved, so re-reversing them
       would park rows the operator never touched. */
    if (changed.length > 0) {
      pushUndo({
        id: `triage-bulk-${action}-${changed[0]}-${changed.length}`,
        label: `${action === "park" ? "park" : "un-park"} ${changed.length} sender${changed.length === 1 ? "" : "s"}`,
        suppressToast: true,
        undo: () => {
          void (async () => {
            let back = 0;
            for (const id of changed) {
              try {
                await parkConversation(id, action !== "park");
                back += 1;
              } catch {
                /* report the honest count below */
              }
            }
            await load();
            toast.show(
              back === changed.length
                ? `Undone: ${back} sender${back === 1 ? "" : "s"} put back`
                : `Only ${back} of ${changed.length} could be put back — reload and check`,
              back === changed.length ? "success" : "warn",
            );
          })();
        },
      });
    }
    await load();
  }

  const toggle = (id: string) =>
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col h-full min-h-0 text-[13px]">
      {/* Header + buckets */}
      <div className="px-4 py-2.5 border-b border-gray-200 flex items-center gap-3 shrink-0">
        <div className="font-medium text-gray-900">Unknown senders</div>
        <div className="inline-flex rounded-md border border-gray-200 overflow-hidden text-[11px]">
          {(["people", "junk"] as const).map((b) => (
            <button
              key={b}
              onClick={() => setBucket(b)}
              className={
                "px-2.5 py-1 border-r border-gray-200 last:border-r-0 " +
                (bucket === b ? "bg-gray-900 text-white font-medium" : "bg-white text-gray-600 hover:bg-gray-50")
              }
            >
              {b === "people" ? `Real people · ${rows.people.length}` : `Junk · ${rows.junk.length}`}
            </button>
          ))}
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search people or chats…"
          className="ml-auto w-56 px-2 py-1 border border-gray-200 rounded text-[12px] bg-white"
        />
        <button
          onClick={() => void load()}
          className="px-2 py-1 border border-gray-200 rounded text-[11px] text-gray-600 hover:bg-gray-50"
        >
          Refresh
        </button>
      </div>

      {/* Multi-select bar */}
      {checked.size > 0 && (
        <div className="px-4 py-1.5 border-b border-gray-200 bg-gray-50 flex items-center gap-2 text-[11px] shrink-0">
          <span className="text-gray-700 font-medium tabular-nums">{checked.size} selected</span>
          {bucket === "people" ? (
            <button
              disabled={busy}
              onClick={() => void bulk("park")}
              className="px-2 py-0.5 border border-gray-200 rounded bg-white hover:bg-gray-50 disabled:opacity-50"
            >
              Park as junk
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() => void bulk("unpark")}
              className="px-2 py-0.5 border border-gray-200 rounded bg-white hover:bg-gray-50 disabled:opacity-50"
            >
              Not junk — they&apos;re people
            </button>
          )}
          <button onClick={() => setChecked(new Set())} className="text-gray-500 hover:text-gray-800">
            Clear
          </button>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* List */}
        <div className="w-[380px] border-r border-gray-200 overflow-y-auto shrink-0">
          {loading && <div className="px-4 py-6 text-[12px] text-gray-400">Loading…</div>}
          {err && <div className="px-4 py-6 text-[12px] text-red-600">{err}</div>}
          {!loading && !err && list.length === 0 && (
            <div className="px-4 py-6 text-[12px] text-gray-400">
              {bucket === "people" ? "Nobody waiting — every sender is filed." : "No parked junk."}
            </div>
          )}
          {list.map((r) => {
            const take = triageTake(r);
            const isSel = r.conversationId === selectedId;
            return (
              <div
                key={r.conversationId}
                onClick={() => setSelectedId(r.conversationId)}
                className={
                  "px-3 py-2 border-b border-gray-100 cursor-pointer flex gap-2.5 " +
                  (isSel ? "bg-gray-50" : "hover:bg-gray-50/60")
                }
              >
                {filedFlow.has(r.conversationId) ? (
                  <span className="mt-1 w-[13px] shrink-0" aria-hidden />
                ) : (
                  <input
                    type="checkbox"
                    checked={checked.has(r.conversationId)}
                    onChange={() => toggle(r.conversationId)}
                    onClick={(e) => e.stopPropagation()}
                    className="mt-1 shrink-0"
                  />
                )}
                <div className="w-7 h-7 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center text-[11px] font-medium shrink-0">
                  {initialOf(r)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-900 truncate">{displayName(r)}</span>
                    <span className="ml-auto text-[10px] text-gray-400 tabular-nums shrink-0">{whenOf(r)}</span>
                  </div>
                  {r.extraction?.company && (
                    <div className="text-[11px] text-gray-500 truncate">{r.extraction.company}</div>
                  )}
                  <div className="text-[11px] text-gray-400 truncate">{r.preview ?? "—"}</div>
                  <span
                    className={
                      "inline-block mt-1 px-1.5 py-0.5 rounded border text-[10px] " +
                      (filedFlow.has(r.conversationId)
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : (TONE[take.tone] ?? TONE.miss))
                    }
                  >
                    {filedFlow.has(r.conversationId) ? "Filed ✓ — their link is ready" : take.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Detail */}
        <div className="flex-1 min-w-0 overflow-y-auto">
          {!selected && (
            <div className="h-full flex items-center justify-center text-[12px] text-gray-400 px-6 text-center">
              Pick someone on the left to see what we know — and file them.
            </div>
          )}
          {selected && <TriageDetail row={selected} busy={busy} draftOpen={draftOpen} setDraftOpen={setDraftOpen}
            onLink={doLink} onCreate={doCreate} onPark={doPark} onUnpark={doUnpark}
            filedAs={filedFlow.get(selected.conversationId)?.contactName ?? null}
            onCloseFiled={() => leaveFiledFlow(selected.conversationId, true)}
            linkInFlight={inFlightLink.get(selected.conversationId) ?? null}
            onLinkReleased={(pendingId) =>
              trackLink(selected.conversationId, pendingId ? { pendingId, releasedAt: Date.now() } : null)
            }
            onReleased={(pendingId) =>
              setInFlightAsk(pendingId ? { conversationId: selected.conversationId, pendingId } : null)
            } />}
        </div>
      </div>
    </div>
  );
}

/* Release the ask — the ONLY path by which a message ever leaves this surface.
 * Three deliberate stages, because this is the exact lane that misfired on
 * 2026-07-17: (1) the operator opens the draft and reads it, (2) a confirm step
 * naming the recipient, (3) a live take-back for the server's grace window —
 * the AMBER send-window tier of UNDO_STANDARD. The server refuses the cancel
 * once the worker has claimed the message, so "Cancelled" is never a lie. */
/* Exported for the send-path test: the 2026-07-17 invariant ("nothing leaves
   without an explicit operator tap") is asserted directly against this
   component, not inferred from the surrounding screen. */
export function ReleaseAsk({
  row,
  draft,
  onReleased,
}: {
  row: TriageRow;
  /** The server-resolved draft the operator is reading. Approval is bound to
   *  its language, so the transmitted body can never differ from this text. */
  draft: { lang: string; body: string } | null;
  /** Hand the take-back to the parent so it survives this component unmounting
   *  (filing the sender, switching rows, collapsing the draft). */
  onReleased?: (pendingId: string | null) => void;
}) {
  const toast = useToast();
  const [stage, setStage] = useState<"idle" | "confirm" | "sending" | "window" | "left" | "unknown">("idle");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (stage !== "window") return;
    if (left <= 0) {
      // The window closed. We did NOT observe a send — only that we can no
      // longer stop it. Say exactly that; never assert "Sent."
      setStage("left");
      return;
    }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [stage, left]);

  async function release() {
    setStage("sending");
    try {
      const res = await requestIdentityAsk(row.conversationId, draft?.lang ?? null);
      if (!res.ok) {
        if (res.reason === "draft_changed") {
          toast.show("Not sent — their message changed the draft. Re-read it first.", "warn");
        } else {
          toast.show(`Not sent — ${res.reason ?? "the server refused it"}`, "warn");
        }
        setStage("idle");
        return;
      }
      setPendingId(res.pendingId ?? null);
      onReleased?.(res.pendingId ?? null);
      setLeft(120);
      setStage(res.pendingId ? "window" : "left");
      toast.show("Released — leaves in about 2 minutes", "success");
    } catch {
      /* The request may have landed even though the response was lost — do NOT
         claim it wasn't sent. */
      setStage("unknown");
      toast.show("Lost contact with the server — check the outbox before retrying", "warn");
    }
  }

  async function cancel() {
    if (!pendingId || cancelling) return;
    setCancelling(true);
    const res = await cancelIdentityAsk(pendingId, row.conversationId);
    setCancelling(false);
    if (!res.ok) {
      if (res.reason === "not_cancellable") {
        /* "not_cancellable" only proves the row left the queue — sent, claimed,
           replayed, or cancelled in another tab all land here. Saying "it
           already went out" asserts delivery we cannot see, on the one path
           where wrongly telling the operator a stranger was messaged matters
           most. State the certain part and point at where the truth lives. */
        toast.show("Can no longer be stopped — check the outbound queue", "warn");
        setStage("left");
      } else {
        // Unknown outcome: it may still be queued. Keep the window open so the
        // operator can try again rather than being told a comforting lie.
        toast.show(`Could not cancel — ${res.reason ?? "unknown"}. It may still go.`, "warn");
      }
      return;
    }
    toast.show("Cancelled — nothing was sent", "success");
    onReleased?.(null);
    setStage("idle");
    setPendingId(null);
  }

  if (stage === "window") {
    return (
      <div className="flex items-center gap-2">
        <button
          disabled={cancelling}
          onClick={() => void cancel()}
          className="px-2.5 py-1 border border-amber-400 bg-white text-amber-900 rounded text-[11px] font-medium hover:bg-amber-50 disabled:opacity-50"
        >
          {cancelling ? "Cancelling…" : `Cancel — ${left}s`}
        </button>
        <span className="text-[10px] text-gray-600">Still yours to stop. Nothing has left yet.</span>
      </div>
    );
  }
  if (stage === "left") {
    return (
      <span className="text-[10px] text-gray-600">
        Out of your hands now — it&apos;s past the cancel window. The outbox shows whether it went.
      </span>
    );
  }
  if (stage === "unknown") {
    return (
      <span className="text-[10px] text-amber-700">
        Unclear whether it was released — check the outbox before trying again.
      </span>
    );
  }
  if (stage === "confirm") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-gray-700">
          Send this to {displayName(row)} ({row.senderHandle ?? "—"})?
        </span>
        <button
          onClick={() => void release()}
          className="px-2.5 py-1 border border-amber-400 bg-amber-100 text-amber-900 rounded text-[11px] font-medium hover:bg-amber-200"
        >
          Yes — send it
        </button>
        <button
          onClick={() => setStage("idle")}
          className="px-2 py-1 text-[11px] text-gray-500 hover:text-gray-800"
        >
          Keep it unsent
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <button
        disabled={stage === "sending" || !draft}
        onClick={() => setStage("confirm")}
        title={draft ? undefined : "Loading the exact message that would be sent…"}
        className="px-2.5 py-1 border border-amber-300 bg-amber-100 text-amber-900 rounded text-[11px] font-medium hover:bg-amber-200 disabled:opacity-40"
      >
        Release ↗
      </button>
      <span className="text-[10px] text-gray-500">Nothing sends on its own — releasing is always your tap.</span>
    </div>
  );
}

/* Human labels for the curator's vertical codes. */
const VERTICAL_LABELS: Record<string, string> = {
  dia: "Diamonds",
  lgd: "Lab-grown",
  gem: "Gems",
  jwl: "Jewelry",
  met: "Metals",
};

/** id → short label map over the trade tree (leaf + group ids). */
function tagLabelMap(nodes: TagTreeNode[]): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (list: TagTreeNode[], parent: string | null): void => {
    for (const n of list) {
      map.set(n.id, parent ? `${parent} · ${n.label}` : n.label);
      if (n.children?.length) walk(n.children, n.label);
    }
  };
  walk(nodes, null);
  return map;
}

/** The 4-layer "Our take" block (P3) — what the curator concluded, with the
 *  evidence that grounds it. Pure display; releasing it is a separate tap. */
function TakeBlock({ take }: { take: TriageTake }) {
  const types = useContactTypes();
  const roles = usePersonRoles();
  const trade = useTradeCatalogue();
  const labels = useMemo(() => tagLabelMap(trade), [trade]);

  const typeMain = types.find((t) => t.id === take.typeMain);
  const typeSub = typeMain?.subs?.find((s) => s.id === take.typeSub);
  const roleName = personRoleLabel(take.rolePrimary, roles);
  const hatNames = (take.roleHats ?? []).map((h) => personRoleLabel(h, roles)).filter(Boolean);
  const verticals = (take.verticals ?? []).map((v) => VERTICAL_LABELS[v] ?? v);
  const sell = (take.sellTagIds ?? []).map((id) => labels.get(id) ?? id);
  const buy = (take.buyTagIds ?? []).map((id) => labels.get(id) ?? id);
  const conf = take.confidence != null ? Math.round(Number(take.confidence) * 100) : null;

  const line = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2 text-[11px]">
      <span className="text-gray-400 w-[76px] shrink-0">{k}</span>
      <span className="text-gray-800 min-w-0">{v}</span>
    </div>
  );

  return (
    <div className="border border-gray-200 rounded-md bg-white">
      <div className="px-3 py-1.5 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
        <span className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider">Our take</span>
        <span className="text-[10px] text-gray-400">suggested — nothing saved until you act</span>
        {conf !== null && <span className="ml-auto text-[10px] text-gray-400 tabular-nums">{conf}%</span>}
      </div>
      <div className="p-3 space-y-1.5">
        {(typeMain || take.typeMain) &&
          line("Business", <>{typeMain?.label ?? take.typeMain}{typeSub ? ` · ${typeSub.label}` : ""}</>)}
        {(roleName || hatNames.length > 0) &&
          line("This person", <>{roleName ?? "—"}{hatNames.length > 0 ? ` (+ ${hatNames.join(", ")})` : ""}</>)}
        {verticals.length > 0 && line("World", verticals.join(" + "))}
        {sell.length > 0 && line("Offers", (
          <span className="flex flex-wrap gap-1">
            {sell.slice(0, 8).map((s, i) => (
              <span key={i} className="px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-700 text-[10px]">{s}</span>
            ))}
            {sell.length > 8 && <span className="text-[10px] text-gray-400">+{sell.length - 8} more</span>}
          </span>
        ))}
        {buy.length > 0 && line("Asks for", (
          <span className="flex flex-wrap gap-1">
            {buy.slice(0, 8).map((s, i) => (
              <span key={i} className="px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-700 text-[10px]">{s}</span>
            ))}
            {buy.length > 8 && <span className="text-[10px] text-gray-400">+{buy.length - 8} more</span>}
          </span>
        ))}
        {(take.rapnet === "mostly_on" || take.rapnet === "mostly_off") &&
          line("RapNet", take.rapnet === "mostly_on" ? "Mostly listed" : "Mostly off-RapNet")}
        {(take.evidence ?? []).length > 0 && (
          <div className="pt-1.5 border-t border-gray-100 space-y-0.5">
            {(take.evidence ?? []).map((e, i) => (
              <div key={i} className="text-[10px] text-gray-500 italic truncate">&ldquo;{e.quote}&rdquo;</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* STAGE 4 — the light-link release (P3/P4). Same three deliberate stages as the
 * ask (read the exact draft → confirm naming the recipient → live take-back for
 * the grace window), because this is the same class of lane: a message to a
 * real person. Behind the release the curator's take is STAGED as a
 * provenance=AI check-page revision — visible in Client updates either way.
 * Exported for the send-path test (the 2026-07-17 invariant is asserted
 * directly against this component). */
export function ReleaseLink({
  row,
  filedAs,
  onClose,
  inFlight,
  onReleased,
}: {
  row: TriageRow;
  filedAs: string;
  onClose: () => void;
  /** A release from THIS session still inside its grace window — survives the
   *  panel unmounting (row switch / close); the window restores from it. */
  inFlight?: { pendingId: string; releasedAt: number } | null;
  onReleased?: (pendingId: string | null) => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<{ lang: string; body: string; scope: "intro" | "person" } | null>(null);
  const [draftErr, setDraftErr] = useState<string | null>(null);
  /* Remount with a live release → restore the cancel window with the real
     remaining time instead of resetting to idle (review: the take-back was
     unreachable after a row switch). */
  const initial = (() => {
    if (!inFlight) return { stage: "idle" as const, pendingId: null as string | null, left: 0 };
    const remaining = Math.floor((inFlight.releasedAt + 120_000 - Date.now()) / 1000);
    if (remaining > 0) return { stage: "window" as const, pendingId: inFlight.pendingId, left: remaining };
    return { stage: "left" as const, pendingId: null, left: 0 };
  })();
  const [stage, setStage] = useState<
    "idle" | "confirm" | "sending" | "window" | "left" | "staged_only" | "unknown"
  >(initial.stage);
  const [pendingId, setPendingId] = useState<string | null>(initial.pendingId);
  const [left, setLeft] = useState(initial.left);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setDraft(null);
    setDraftErr(null);
    void (async () => {
      try {
        const res = await fetchCheckLinkDraft(row.conversationId);
        if (cancelled) return;
        if (res.ok && res.body) setDraft({ lang: res.lang ?? "en", body: res.body, scope: res.scope ?? "intro" });
        else setDraftErr(res.reason ?? "could not load the draft");
      } catch (e) {
        if (cancelled) return;
        setDraftErr(e instanceof Error ? e.message : "could not load the draft");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [row.conversationId]);

  useEffect(() => {
    if (stage !== "window") return;
    if (left <= 0) {
      // The window closed. We observed no send — only that we can no longer
      // stop it. Say exactly that.
      setStage("left");
      return;
    }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [stage, left]);

  async function release() {
    setStage("sending");
    try {
      const res = await releaseCheckLink(row.conversationId, draft?.lang ?? null, draft?.scope ?? null);
      if (!res.ok) {
        if (res.reason === "draft_changed") {
          toast.show("Not sent — their message changed the draft. Re-read it first.", "warn");
        } else if (res.reason === "already_queued") {
          toast.show("Their link is already on its way — nothing sent twice.", "warn");
        } else {
          toast.show(`Not sent — ${res.reason ?? "the server refused it"}`, "warn");
        }
        setStage("idle");
        return;
      }
      if (!res.sent) {
        /* Staged, deliberately not transmitted (non-live instance). Honest
           partial: the suggestions are in Client updates; no message left. */
        setStage("staged_only");
        toast.show("Suggestions staged for review — this test instance sends nothing.", "warn");
        return;
      }
      setPendingId(res.pendingId ?? null);
      if (res.pendingId) onReleased?.(res.pendingId);
      setLeft(120);
      setStage(res.pendingId ? "window" : "left");
      toast.show("Released — leaves in about 2 minutes", "success");
    } catch {
      /* The request may have landed even though the response was lost. */
      setStage("unknown");
      toast.show("Lost contact with the server — check the outbox before retrying", "warn");
    }
  }

  async function cancel() {
    if (!pendingId || cancelling) return;
    setCancelling(true);
    const res = await cancelCheckLink(pendingId, row.conversationId);
    setCancelling(false);
    if (!res.ok) {
      if (res.reason === "not_cancellable") {
        toast.show("Can no longer be stopped — check the outbound queue", "warn");
        setStage("left");
      } else {
        toast.show(`Could not cancel — ${res.reason ?? "unknown"}. It may still go.`, "warn");
      }
      return;
    }
    toast.show("Cancelled — nothing was sent. Their suggested profile stays in Client updates.", "success");
    onReleased?.(null);
    setStage("idle");
    setPendingId(null);
  }

  return (
    <div className="border border-emerald-200 rounded-md bg-emerald-50/40">
      <div className="px-3 py-2 border-b border-emerald-100 flex items-center gap-2">
        <span className="text-[11px] font-medium text-emerald-900">Filed to {filedAs} ✓ — now their check link</span>
        <button onClick={onClose} className="ml-auto text-[11px] text-gray-500 hover:text-gray-800">
          {stage === "idle" || stage === "confirm" ? "Close — maybe later" : "Done"}
        </button>
      </div>
      <div className="px-3 py-2.5 space-y-2">
        {draft?.scope === "person" && (
          <div className="text-[10px] text-emerald-800">
            Their company is already on file — this is the short personal link: they confirm just their name and
            their part in the company.
          </div>
        )}
        <div className="p-2 bg-white border border-emerald-200 rounded text-[11px] text-gray-700 whitespace-pre-wrap">
          {draft ? (
            draft.body
          ) : draftErr ? (
            <span className="text-amber-700">
              {draftErr === "no_take"
                ? "Nothing to pre-fill yet — the curator has no take on this sender. The plain check link lives on their contact card."
                : `Couldn't load the message — ${draftErr}`}
            </span>
          ) : (
            <span className="text-gray-400">Loading the exact message that would be sent…</span>
          )}
        </div>
        <div className="text-[10px] text-gray-500">
          Behind this link their profile is pre-staged as a suggestion — nothing is written to the card until you
          accept it in Client updates.
        </div>

        {stage === "window" ? (
          <div className="flex items-center gap-2">
            <button
              disabled={cancelling}
              onClick={() => void cancel()}
              className="px-2.5 py-1 border border-amber-400 bg-white text-amber-900 rounded text-[11px] font-medium hover:bg-amber-50 disabled:opacity-50"
            >
              {cancelling ? "Cancelling…" : `Cancel — ${left}s`}
            </button>
            <span className="text-[10px] text-gray-600">Still yours to stop. Nothing has left yet.</span>
          </div>
        ) : stage === "left" ? (
          <span className="text-[10px] text-gray-600 block">
            Out of your hands now — the outbox shows whether it went. Their answers will land in Client updates.
          </span>
        ) : stage === "staged_only" ? (
          <span className="text-[10px] text-amber-700 block">
            Staged for your review in Client updates — but this test instance never sends messages, so nothing was
            sent to {displayName(row)}.
          </span>
        ) : stage === "unknown" ? (
          <span className="text-[10px] text-amber-700 block">
            Unclear whether it was released — check the outbox before trying again.
          </span>
        ) : stage === "confirm" ? (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] text-gray-700">
              Send this to {displayName(row)} ({row.senderHandle ?? "—"})?
            </span>
            <button
              onClick={() => void release()}
              className="px-2.5 py-1 border border-amber-400 bg-amber-100 text-amber-900 rounded text-[11px] font-medium hover:bg-amber-200"
            >
              Yes — send it
            </button>
            <button onClick={() => setStage("idle")} className="px-2 py-1 text-[11px] text-gray-500 hover:text-gray-800">
              Keep it unsent
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              disabled={stage === "sending" || !draft}
              onClick={() => setStage("confirm")}
              title={draft ? undefined : "Loading the exact message that would be sent…"}
              className="px-2.5 py-1 border border-amber-300 bg-amber-100 text-amber-900 rounded text-[11px] font-medium hover:bg-amber-200 disabled:opacity-40"
            >
              Release their link ↗
            </button>
            <span className="text-[10px] text-gray-500">Nothing sends on its own — releasing is always your tap.</span>
          </div>
        )}
      </div>
    </div>
  );
}

function TriageDetail({
  row,
  busy,
  draftOpen,
  setDraftOpen,
  onLink,
  onCreate,
  onPark,
  onUnpark,
  onReleased,
  filedAs,
  onCloseFiled,
  linkInFlight,
  onLinkReleased,
}: {
  row: TriageRow;
  busy: boolean;
  draftOpen: boolean;
  setDraftOpen: (v: boolean) => void;
  onLink: (r: TriageRow, uuid: string, name: string) => Promise<void>;
  onCreate: (r: TriageRow) => Promise<void>;
  onPark: (r: TriageRow, label?: string) => Promise<void>;
  onUnpark: (r: TriageRow) => Promise<void>;
  onReleased?: (pendingId: string | null) => void;
  filedAs: string | null;
  onCloseFiled: () => void;
  linkInFlight: { pendingId: string; releasedAt: number } | null;
  onLinkReleased: (pendingId: string | null) => void;
}) {
  const take = triageTake(row);
  const { known, gaps } = triageKnownGaps(row);
  const isJunkSide = row.parked || row.state === "parked_junk" || row.junk?.proposed === true;
  const linkUuid = row.proposal?.contactUuid ?? null;
  const linkName = row.proposal?.contactName ?? "the existing contact";
  const createName = row.proposal?.name || row.extraction?.name || row.senderName || "";
  /* The draft comes from the SERVER — the same resolver the send uses. A local
     guess could show English while the server transmits another language, so
     the operator would approve text they never read. Until it loads, Release
     stays disabled. */
  const [draft, setDraft] = useState<{ lang: string; body: string } | null>(null);
  const [draftErr, setDraftErr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setDraft(null);
    setDraftErr(null);
    if (!draftOpen) return;
    void (async () => {
      /* The fetch THROWS on a transport failure rather than returning a
         reason, and this is fire-and-forget — so an uncaught rejection left
         the pane on "Loading the exact message…" forever, Release disabled,
         with nothing said to the operator. Never leave the draft pane in a
         state that neither resolves nor explains itself. */
      try {
        const res = await fetchIdentityAskDraft(row.conversationId);
        if (cancelled) return;
        if (res.ok && res.body) setDraft({ lang: res.lang ?? "en", body: res.body });
        else setDraftErr(res.reason ?? "could not load the draft");
      } catch (e) {
        if (cancelled) return;
        setDraftErr(e instanceof Error ? e.message : "could not load the draft");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [draftOpen, row.conversationId]);

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center text-[13px] font-medium">
          {initialOf(row)}
        </div>
        <div className="min-w-0">
          <div className="font-medium text-gray-900 truncate">{displayName(row)}</div>
          <div className="text-[11px] text-gray-500 truncate">
            {row.senderHandle ?? "—"}
            {row.entity ? ` · ${row.entity.toUpperCase()}` : ""}
          </div>
        </div>
        <span className={"ml-auto px-2 py-0.5 rounded border text-[10px] " + (TONE[take.tone] ?? TONE.miss)}>
          {take.label}
        </span>
      </div>

      {/* What we know */}
      <div className="border border-gray-200 rounded-md bg-white">
        <div className="px-3 py-1.5 border-b border-gray-100 bg-gray-50 text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
          What we know
        </div>
        <div className="p-3 space-y-2">
          <div className="flex flex-wrap gap-1">
            {known.map((k) => (
              <span key={k} className="px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px]">
                {k}
              </span>
            ))}
            {gaps.map((g) => (
              <span key={g} className="px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-400 text-[10px]">
                {g} — missing
              </span>
            ))}
          </div>
          {(row.extraction?.name || row.extraction?.company || row.extraction?.city) && (
            <div className="text-[11px] text-gray-700">
              {[row.extraction?.name, row.extraction?.company, row.extraction?.city].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      </div>

      {/* Our take — the 4-layer classification (P3) */}
      {row.take && <TakeBlock take={row.take} />}

      {/* Why it's here */}
      <div className="border border-gray-200 rounded-md bg-white">
        <div className="px-3 py-1.5 border-b border-gray-100 bg-gray-50 text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
          Why it&apos;s here
        </div>
        <div className="p-3 text-[11px] text-gray-700 space-y-1">
          <div>{take.label}</div>
          {row.proposal?.rationale && <div className="text-gray-500">{row.proposal.rationale}</div>}
          {row.junk?.reason && <div className="text-gray-500">{row.junk.reason}</div>}
          {row.junk?.proposed && (
            <div className="text-amber-700">Suggested only — nothing was hidden until you confirm.</div>
          )}
        </div>
      </div>

      {/* From the chat */}
      <div className="border border-gray-200 rounded-md bg-white">
        <div className="px-3 py-1.5 border-b border-gray-100 bg-gray-50 text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
          From the chat
        </div>
        <div className="p-3 text-[11px] text-gray-700 whitespace-pre-wrap">{row.preview ?? "—"}</div>
      </div>

      {/* Actions */}
      {filedAs ? (
        /* STAGE 4 — filed; now the light link is theirs to release. */
        <ReleaseLink
          key={row.conversationId}
          row={row}
          filedAs={filedAs}
          onClose={onCloseFiled}
          inFlight={linkInFlight}
          onReleased={onLinkReleased}
        />
      ) : !isJunkSide ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {linkUuid && (
              <button
                disabled={busy}
                onClick={() => void onLink(row, linkUuid, linkName)}
                className="px-2.5 py-1 border border-emerald-300 bg-emerald-50 text-emerald-800 rounded text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-50"
              >
                Link to {linkName}
              </button>
            )}
            <button
              disabled={busy || !createName.trim()}
              onClick={() => void onCreate(row)}
              className="px-2.5 py-1 border border-gray-300 bg-white rounded text-[11px] font-medium hover:bg-gray-50 disabled:opacity-40"
              title={createName.trim() ? undefined : "They haven't given a name yet"}
            >
              Create card{createName.trim() ? ` for ${createName}` : ""}
            </button>
            <button
              disabled={busy}
              onClick={() => void onPark(row, "park as junk")}
              className="px-2.5 py-1 border border-gray-200 bg-white rounded text-[11px] text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              Not now
            </button>
          </div>

          {/* Draft-first ask — nothing leaves without this tap */}
          <div className="border border-amber-200 rounded-md bg-amber-50/40">
            <button
              onClick={() => setDraftOpen(!draftOpen)}
              className="w-full px-3 py-1.5 text-left text-[11px] font-medium text-amber-800"
            >
              {draftOpen ? "▾" : "▸"} Ask them who they are — you release it
            </button>
            {draftOpen && (
              <div className="px-3 pb-3 space-y-2">
                <div className="p-2 bg-white border border-amber-200 rounded text-[11px] text-gray-700 whitespace-pre-wrap">
                  {draft ? (
                    draft.body
                  ) : draftErr ? (
                    <span className="text-red-600">Couldn&apos;t load the message — {draftErr}</span>
                  ) : (
                    <span className="text-gray-400">Loading the exact message that would be sent…</span>
                  )}
                </div>
                {/* keyed by conversation: React would otherwise REUSE this
                    instance when the operator picks a different sender, and a
                    live countdown / pendingId from the previous person would
                    carry over — Cancel would then act on the WRONG thread. */}
                <ReleaseAsk key={row.conversationId} row={row} draft={draft} onReleased={onReleased} />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            onClick={() => void onUnpark(row)}
            className="px-2.5 py-1 border border-gray-300 bg-white rounded text-[11px] font-medium hover:bg-gray-50 disabled:opacity-50"
          >
            Not junk — it&apos;s a person
          </button>
          {row.junk?.proposed && (
            <button
              disabled={busy}
              onClick={() => void onPark(row, "confirm junk")}
              className="px-2.5 py-1 border border-gray-300 bg-white rounded text-[11px] text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              Yes — park it
            </button>
          )}
        </div>
      )}
    </div>
  );
}

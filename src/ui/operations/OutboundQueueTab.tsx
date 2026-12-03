"use client";

/* Outbound Queue — everything still due to leave the building.
 *
 * Three sections, top to bottom:
 *   1. SCHEDULED — send-later rows (queued, future scheduled_for), soonest
 *      first, with Send now / Change time / Cancel. Cancel + Change time are
 *      conditional on the row still being 'queued' — if the worker claimed
 *      it in the meantime the action reports an honest "already sending"
 *      instead of pretending.
 *   2. SENDING NOW — rows the worker is about to claim or holds mid-flight
 *      (due queued + claimed). Transient; no actions (anything raceable
 *      resolves within seconds into sent or the problem pile).
 *   3. NEEDS ATTENTION — failed / dead-lettered rows with the worker's real
 *      error and Retry / Discard, exactly as before.
 *
 * All rows are real pending_messages state — no mock rows, and a failed
 * load renders an error state, never a fake "queue is clear". */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchOutboundQueue,
  retryPendingMessage,
  discardPendingMessage,
  isScheduledRow,
  type OutboundQueueRow,
} from "@/lib/supabase/pendingMessagesRepo";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useComposerDrafts } from "@/ui/desk/conversation/ComposerDrafts";
import { useToast } from "@/ui/Toast";
import { sendTimeLabel, toLocalInputValue } from "@/lib/sendTime";

function ago(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

const SECTION_LABEL = "px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400 bg-gray-50 border-t border-b border-gray-200 flex items-center gap-1.5";
const TH = "px-3 py-2 font-medium";
const BTN = "px-2.5 h-[26px] border border-gray-300 rounded text-[12px] font-medium hover:bg-gray-50 disabled:opacity-50";

export function OutboundQueueTab() {
  const toast = useToast();
  const store = useDeskStore();
  const composerDrafts = useComposerDrafts();
  const [rows, setRows] = useState<OutboundQueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Row whose inline "Change time" editor is open + its draft value. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      setRows(await fetchOutboundQueue());
    } catch (e) {
      console.error("[OutboundQueue] load failed", e);
      setRows([]);
      setLoadError(true);
    } finally {
      // Always clears the spinner — a slow/failed read can no longer
      // pin the panel on "Loading…" forever.
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { scheduled, inFlight, problems } = useMemo(() => {
    const scheduled = rows
      .filter(isScheduledRow)
      .sort((a, b) => a.next_attempt_at.localeCompare(b.next_attempt_at));
    const inFlight = rows.filter(
      (r) => (r.status === "queued" || r.status === "claimed") && !isScheduledRow(r),
    );
    const problems = rows.filter((r) => r.status === "failed" || r.status === "dead");
    return { scheduled, inFlight, problems };
  }, [rows]);

  const onRetry = async (id: string) => {
    setBusyId(id);
    const ok = await retryPendingMessage(id);
    if (!ok) toast.show("Couldn't requeue it — refresh and try again", "warn");
    await load();
    setBusyId(null);
  };

  const onDiscard = async (id: string) => {
    setBusyId(id);
    const ok = await discardPendingMessage(id);
    if (!ok) toast.show("Couldn't discard it — it may have moved on. Refreshed.", "warn");
    await load();
    setBusyId(null);
  };

  /* Scheduled-row take-backs route through the SAME DeskStore actions the
     thread strip uses, so the panel no longer diverges: Cancel un-snoozes the
     thread (instead of leaving it asleep until a now-dead wake), Change time
     moves the wake with the send, and every 0-row miss reports the honest
     reason instead of always claiming "already sending". */

  const onCancelScheduled = async (r: OutboundQueueRow) => {
    setBusyId(r.id);
    const res = await store.cancelScheduledSend(r);
    if (!res.ok) {
      if (res.missReason === "gone") toast.show("It was already cancelled.", "info");
      else if (res.missReason === "sending") toast.show("Too late — it's already on its way out.", "warn");
      else toast.show("Couldn't cancel it — refreshed.", "warn");
    } else {
      /* No composer in the Outbound panel — park the composed text as a draft
         on that conversation so it's recoverable when the thread is next
         opened. NEVER clobber a draft the operator may already be writing there:
         if one exists, MERGE below it (keeping both bodies + all files) rather
         than skipping — skipping silently dropped the recovered send text while
         still toasting "it won't be sent". */
      let parked = false;
      const restored = res.restored;
      if (restored && (restored.body.trim() || restored.attachments.length)) {
        const existing = composerDrafts.getDraft(r.conversation_id, "client");
        const had = Boolean(existing && (existing.body.trim() || existing.attachments.length));
        const base = existing ? existing.body.replace(/\s+$/, "") : "";
        composerDrafts.saveDraft(r.conversation_id, "client", {
          body: had && base ? `${base}\n\n${restored.body}` : restored.body,
          attachments: existing ? [...existing.attachments, ...restored.attachments] : restored.attachments,
          nextStep: existing?.nextStep ?? "wait_5d",
        });
        parked = true;
      }
      toast.show(
        parked ? "Cancelled — saved as a draft on that conversation." : "Cancelled — it won't be sent.",
        "info",
      );
    }
    await load();
    setBusyId(null);
  };

  const onSendNow = async (r: OutboundQueueRow) => {
    setBusyId(r.id);
    const res = await store.sendScheduledRowNow(r);
    if (!res.ok) {
      if (res.missReason === "gone") toast.show("It was already cancelled.", "info");
      else if (res.missReason === "sending") toast.show("It's already being sent.", "info");
      else toast.show("Couldn't send it now — refreshed.", "warn");
    } else toast.show("Sending now.", "info");
    await load();
    setBusyId(null);
  };

  const onApplyNewTime = async (r: OutboundQueueRow) => {
    const t = new Date(editValue);
    if (Number.isNaN(t.getTime()) || t.getTime() < Date.now() + 30_000) {
      toast.show("Pick a time in the future.", "warn");
      return;
    }
    setBusyId(r.id);
    const res = await store.rescheduleScheduledRow(r, t.toISOString());
    if (!res.ok) {
      if (res.missReason === "gone") toast.show("It was already cancelled.", "info");
      else if (res.missReason === "sending") toast.show("Too late to change — it's on its way out.", "warn");
      else toast.show("Couldn't change the time — refreshed.", "warn");
    } else toast.show(`Rescheduled — ${sendTimeLabel(t.toISOString())}.`, "info");
    setEditingId(null);
    await load();
    setBusyId(null);
  };

  const totalEmpty = scheduled.length === 0 && inFlight.length === 0 && problems.length === 0;

  return (
    <div className="text-[13px] text-gray-700">
      {/* No title/description here — the hosting PanelOverlay already renders
          the "Outbound queue" title + subtitle. Just the Refresh action. */}
      <div className="flex items-center justify-end mb-3">
        <button
          onClick={() => void load()}
          className="px-3 h-[30px] border border-gray-300 rounded text-[12px] font-medium hover:bg-gray-50"
        >
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="text-[13px] text-gray-400 py-10 text-center">
          Loading…
        </div>
      ) : loadError ? (
        <div className="text-[13px] text-gray-500 py-10 text-center border border-dashed border-gray-200 rounded">
          Couldn’t reach the server — the queue didn’t load.
          <button
            onClick={() => void load()}
            className="ml-1.5 underline underline-offset-2 hover:text-gray-700"
          >
            Try again
          </button>
        </div>
      ) : totalEmpty ? (
        <div className="text-[13px] text-gray-400 py-10 text-center border border-dashed border-gray-200 rounded">
          Nothing waiting to go out — no scheduled, sending, or failed messages.
        </div>
      ) : (
        <div className="border border-gray-200 rounded overflow-hidden">
          <table className="w-full border-collapse">
            {scheduled.length > 0 && (
              <>
                <thead>
                  <tr>
                    <td colSpan={5} className={`${SECTION_LABEL} border-t-0`}>
                      Scheduled
                      <span className="tabular-nums font-semibold text-gray-500">{scheduled.length}</span>
                      <span className="normal-case font-normal tracking-normal text-gray-400">— will send automatically</span>
                    </td>
                  </tr>
                  <tr className="bg-white text-left text-[11px] uppercase tracking-wide text-gray-500">
                    <th className={TH}>Channel</th>
                    <th className={TH}>To</th>
                    <th className={TH}>Sends</th>
                    <th className={TH}>Message</th>
                    <th className={`${TH} text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {scheduled.map((r) => (
                    <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50/60 align-top">
                      <td className="px-3 py-2 capitalize">{r.channel}</td>
                      <td className="px-3 py-2 font-mono text-[12px] text-gray-600">
                        {r.target_handle || <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="text-blue-700 font-medium tabular-nums">{sendTimeLabel(r.next_attempt_at)}</span>
                      </td>
                      <td className="px-3 py-2 text-[12px] text-gray-600 max-w-[300px]">
                        <span className="line-clamp-2">{r.body || "—"}</span>
                        {editingId === r.id && (
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <input
                              type="datetime-local"
                              value={editValue}
                              min={toLocalInputValue(new Date(Date.now() + 60_000))}
                              onChange={(e) => setEditValue(e.target.value)}
                              className="h-[26px] px-1.5 border border-gray-300 rounded text-[12px] bg-white text-gray-700"
                            />
                            <button disabled={busyId === r.id} onClick={() => void onApplyNewTime(r)} className={`${BTN} text-blue-700 border-blue-300`}>
                              Apply
                            </button>
                            <button onClick={() => setEditingId(null)} className={BTN}>
                              Keep
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1.5 justify-end">
                          <button
                            disabled={busyId === r.id}
                            onClick={() => void onSendNow(r)}
                            className={`${BTN} text-blue-700 border-blue-300`}
                          >
                            Send now
                          </button>
                          <button
                            disabled={busyId === r.id}
                            onClick={() => {
                              setEditingId(editingId === r.id ? null : r.id);
                              setEditValue(toLocalInputValue(new Date(r.next_attempt_at)));
                            }}
                            className={BTN}
                          >
                            Change time
                          </button>
                          <button
                            disabled={busyId === r.id}
                            onClick={() => void onCancelScheduled(r)}
                            className={`${BTN} text-gray-500`}
                          >
                            Cancel
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}

            {inFlight.length > 0 && (
              <>
                <thead>
                  <tr>
                    <td colSpan={5} className={`${SECTION_LABEL} ${scheduled.length === 0 ? "border-t-0" : ""}`}>
                      Sending now
                      <span className="tabular-nums font-semibold text-gray-500">{inFlight.length}</span>
                    </td>
                  </tr>
                </thead>
                <tbody>
                  {inFlight.map((r) => (
                    <tr key={r.id} className="border-t border-gray-100 align-top">
                      <td className="px-3 py-2 capitalize">{r.channel}</td>
                      <td className="px-3 py-2 font-mono text-[12px] text-gray-600">
                        {r.target_handle || <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-3 py-2">
                        <span className="text-blue-600 font-medium">
                          {r.status === "claimed" ? "sending…" : "queued"}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[12px] text-gray-600 max-w-[300px]">
                        <span className="line-clamp-1">{r.body || "—"}</span>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-gray-500 text-right">{ago(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}

            {problems.length > 0 && (
              <>
                <thead>
                  <tr>
                    <td colSpan={5} className={`${SECTION_LABEL} ${scheduled.length === 0 && inFlight.length === 0 ? "border-t-0" : ""}`}>
                      Needs attention
                      <span className="tabular-nums font-semibold text-red-600">{problems.length}</span>
                      <span className="normal-case font-normal tracking-normal text-gray-400">— Retry puts it back in line, Discard gives up on it</span>
                    </td>
                  </tr>
                  <tr className="bg-white text-left text-[11px] uppercase tracking-wide text-gray-500">
                    <th className={TH}>Channel</th>
                    <th className={TH}>To</th>
                    <th className={TH}>Reason</th>
                    <th className={`${TH} tabular-nums`}>Tries · Age</th>
                    <th className={`${TH} text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map((r) => (
                    <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50/60 align-top">
                      <td className="px-3 py-2 capitalize">{r.channel}</td>
                      <td className="px-3 py-2 font-mono text-[12px] text-gray-600">
                        {r.target_handle || <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-3 py-2 text-[12px] text-gray-600 max-w-[360px]">
                        <span className={r.status === "dead" ? "text-red-600 font-medium mr-1.5" : "text-amber-600 font-medium mr-1.5"}>
                          {r.status}
                        </span>
                        {r.last_error || <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-gray-500 whitespace-nowrap">
                        {r.attempt_count} · {ago(r.created_at)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1.5 justify-end">
                          <button
                            disabled={busyId === r.id}
                            onClick={() => void onRetry(r.id)}
                            className={BTN}
                          >
                            Retry
                          </button>
                          <button
                            disabled={busyId === r.id}
                            onClick={() => void onDiscard(r.id)}
                            className={`${BTN} text-gray-500`}
                          >
                            Discard
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
        </div>
      )}
    </div>
  );
}

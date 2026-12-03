"use client";

/* ═══ ScheduledSendsStrip — send-later rows pinned above the composer ═══
 *
 * A scheduled send has NO bubble in the thread until the worker dispatches
 * it (nothing unsent may exist in public.messages — previews, answered-
 * counters and matchers all read that table). Until then THIS strip is the
 * message's visible home: a quiet blue row per scheduled send with the
 * time, the text, and its three take-backs:
 *
 *   Send now    → make it due; the worker picks it up within seconds.
 *   Change time → inline picker; moves the send AND the thread's wake.
 *   Cancel      → delete the queue row + hand the text back to the composer.
 *
 * Every take-back routes through the DeskStore actions (cancelScheduledSend /
 * sendScheduledRowNow / rescheduleScheduledRow) — the ONE place that owns the
 * mutation PLUS its conversation snooze/wake bookkeeping, shared with the
 * Outbound queue panel so the two surfaces can't diverge. Each action reports
 * an honest miss reason on 0 rows (already cancelled elsewhere vs genuinely on
 * its way) so a ghost row can never trigger a lying "already sending" toast.
 *
 * Data comes from usePendingStatusMap's `scheduled` list (live realtime
 * refetch) — when the send fires, the row's status flips and the strip row
 * disappears in the same moment the real bubble lands in the feed. */

import { useState } from "react";
import { useDeskStore, restorableScheduledDraft, type RestoredScheduledDraft } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";
import { type PendingMessageRow } from "@/lib/supabase/pendingMessagesRepo";
import type { RestoreOutcome } from "@/ui/desk/conversation/ReplyBox";
import { usePendingStatusMap } from "@/lib/supabase/usePendingStatusMap";
import { markScheduledTakenBack } from "@/lib/supabase/scheduledTakebacks";
import { sendTimeLabel, toLocalInputValue } from "@/lib/sendTime";

export type { RestoredScheduledDraft };

export function ScheduledSendsStrip({
  conversationId,
  onRestoreToComposer,
}: {
  conversationId: string;
  /** Panel bridge: hand the cancelled text (+files) to the live composer.
      Returns what actually happened so the toast stays honest — "restored"
      into an empty composer, "merged" below a reply in progress, or "parked"
      as a draft when no composer is mounted (classic short layout). */
  onRestoreToComposer: (draft: RestoredScheduledDraft) => RestoreOutcome;
}) {
  const store = useDeskStore();
  const toast = useToast();
  /* Live scheduled rows for THIS conversation. Realtime UPDATEs stream fine, so
     the row flips away when the worker claims/sends it. DELETEs (a Cancel) and a
     Send-now flip from ANOTHER surface never reach this column-filtered channel,
     so usePendingStatusMap overlays the shared scheduledTakebacks tombstones —
     the store marks a row taken-back on success, hiding it here instantly. */
  const { scheduled: rows } = usePendingStatusMap(conversationId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  if (rows.length === 0) return null;

  const onCancel = async (row: PendingMessageRow) => {
    setBusyId(row.id);
    const res = await store.cancelScheduledSend(row);
    if (!res.ok) {
      if (res.missReason === "gone") {
        markScheduledTakenBack(row.id);
        toast.show("That send was already cancelled.", "info");
      } else if (res.missReason === "sending") {
        toast.show("Too late — it's already on its way out.", "warn");
      } else {
        toast.show("Couldn't cancel it — refresh and try again.", "warn");
      }
    } else {
      const outcome = res.restored ? onRestoreToComposer(res.restored) : "restored";
      toast.show(
        outcome === "merged"
          ? "Cancelled — its text added below your current draft."
          : outcome === "parked"
            ? "Cancelled — saved as a draft on this conversation."
            : "Cancelled — your text is back in the reply box.",
        "info",
      );
    }
    setBusyId(null);
  };

  const onSendNow = async (row: PendingMessageRow) => {
    setBusyId(row.id);
    const res = await store.sendScheduledRowNow(row);
    if (!res.ok) {
      if (res.missReason === "gone") {
        markScheduledTakenBack(row.id);
        toast.show("That send was already cancelled.", "info");
      } else if (res.missReason === "sending") {
        toast.show("It's already being sent.", "info");
      } else {
        toast.show("Couldn't send it now — refresh and try again.", "warn");
      }
    } else {
      toast.show("Sending now.", "info");
    }
    setBusyId(null);
  };

  const onApplyNewTime = async (row: PendingMessageRow) => {
    const t = new Date(editValue);
    if (Number.isNaN(t.getTime()) || t.getTime() < Date.now() + 30_000) {
      toast.show("Pick a time in the future.", "warn");
      return;
    }
    setBusyId(row.id);
    const iso = t.toISOString();
    const res = await store.rescheduleScheduledRow(row, iso);
    if (!res.ok) {
      if (res.missReason === "gone") {
        markScheduledTakenBack(row.id);
        toast.show("That send was already cancelled.", "info");
      } else if (res.missReason === "sending") {
        toast.show("Too late to change — it's on its way out.", "warn");
      } else {
        toast.show("Couldn't change the time — refresh and try again.", "warn");
      }
    } else {
      toast.show(`Rescheduled — ${sendTimeLabel(iso)}.`, "info");
    }
    setEditingId(null);
    setBusyId(null);
  };

  return (
    <div className="px-3 pb-1.5 space-y-1.5 shrink-0">
      {rows.map((row) => {
        const meta = (row.metadata ?? {}) as Record<string, unknown>;
        const toName = typeof meta.to_name === "string" ? meta.to_name : row.target_handle;
        const preview = restorableScheduledDraft(row).body.replace(/\s+/g, " ").trim();
        return (
          <div
            key={row.id}
            className="rounded-md border border-blue-200 bg-blue-50/60 px-2.5 py-1.5 text-[12px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <svg
                className="w-3.5 h-3.5 text-blue-600 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <span className="font-semibold text-blue-800 whitespace-nowrap tabular-nums">
                Scheduled · {sendTimeLabel(row.next_attempt_at)}
              </span>
              <span className="text-gray-500 truncate min-w-0">
                to {toName} — {preview || "(no text)"}
              </span>
              <div className="ml-auto flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={busyId === row.id}
                  onClick={() => void onSendNow(row)}
                  className="px-2 h-[24px] rounded border border-blue-300 bg-white text-blue-700 text-[11px] font-medium hover:bg-blue-50 disabled:opacity-50"
                >
                  Send now
                </button>
                <button
                  type="button"
                  disabled={busyId === row.id}
                  onClick={() => {
                    setEditingId(editingId === row.id ? null : row.id);
                    setEditValue(toLocalInputValue(new Date(row.next_attempt_at)));
                  }}
                  className="px-2 h-[24px] rounded border border-gray-300 bg-white text-gray-600 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-50"
                >
                  Change time
                </button>
                <button
                  type="button"
                  disabled={busyId === row.id}
                  onClick={() => void onCancel(row)}
                  className="px-2 h-[24px] rounded border border-gray-300 bg-white text-gray-500 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-50"
                  title="Cancel the send and put the text back in the reply box"
                >
                  Cancel
                </button>
              </div>
            </div>
            {editingId === row.id && (
              <div className="mt-1.5 pl-[22px] flex items-center gap-1.5">
                <input
                  type="datetime-local"
                  value={editValue}
                  min={toLocalInputValue(new Date(Date.now() + 60_000))}
                  onChange={(e) => setEditValue(e.target.value)}
                  className="h-[26px] px-1.5 border border-gray-300 rounded text-[12px] bg-white text-gray-700"
                />
                <button
                  type="button"
                  disabled={busyId === row.id}
                  onClick={() => void onApplyNewTime(row)}
                  className="px-2 h-[24px] rounded border border-blue-300 bg-white text-blue-700 text-[11px] font-medium hover:bg-blue-50 disabled:opacity-50"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="px-2 h-[24px] rounded border border-gray-300 bg-white text-gray-500 text-[11px] font-medium hover:bg-gray-50"
                >
                  Keep
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

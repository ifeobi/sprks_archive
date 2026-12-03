/* Send-later time helpers — shared by the composer picker, the thread's
 * Scheduled strip, and the Outbound queue panel so their labels can't
 * drift apart. Pure formatting, local timezone. */

/** "Today 17:00" / "Tomorrow 09:00" / "Wed 09:00" / "12 Jul 09:00" plus a
 *  relative tail ("· in 3h"), for a scheduled send time. */
export function sendTimeLabel(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "—";
  const now = new Date();
  const time = t.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(t) - startOfDay(now)) / 86_400_000);
  let day: string;
  if (dayDiff === 0) day = "Today";
  else if (dayDiff === 1) day = "Tomorrow";
  else if (dayDiff > 1 && dayDiff < 7)
    day = t.toLocaleDateString(undefined, { weekday: "short" });
  else day = t.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const inMs = t.getTime() - now.getTime();
  const rel =
    inMs <= 0
      ? "due"
      : inMs < 3_600_000
        ? `in ${Math.max(1, Math.round(inMs / 60000))}m`
        : inMs < 86_400_000
          ? `in ${Math.round(inMs / 3_600_000)}h`
          : `in ${Math.round(inMs / 86_400_000)}d`;
  return `${day} ${time} · ${rel}`;
}

/** Local-timezone value for an <input type="datetime-local">. */
export function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The after-send follow-up the operator can attach to a scheduled send. */
export type ScheduleNextStep = "none" | "wait_1d" | "wait_3d" | "wait_5d" | "wait_1w";

/** The conversation wake a scheduled send parks the thread on.
 *
 *  The reply leaves at `sendAtIso`, so the thread resurfaces then — unless the
 *  operator attached a follow-up chase, in which case it resurfaces N days
 *  after the send at 09:00 local. This is the ONE place that policy lives:
 *  scheduleClientSend (creating the send), the thread's Scheduled strip and the
 *  Outbound panel (moving / firing it) all call this, so a rescheduled or
 *  send-now'd message can never compute a wake that disagrees with how it was
 *  scheduled. Unknown / "none" → wake exactly at the send. */
export function wakeForSend(
  sendAtIso: string,
  nextStep: ScheduleNextStep | string | undefined | null,
): string {
  const days =
    nextStep === "wait_1d"
      ? 1
      : nextStep === "wait_3d"
        ? 3
        : nextStep === "wait_5d"
          ? 5
          : nextStep === "wait_1w"
            ? 7
            : 0;
  if (days === 0) return sendAtIso;
  const wake = new Date(sendAtIso);
  wake.setDate(wake.getDate() + days);
  wake.setHours(9, 0, 0, 0);
  return wake.toISOString();
}

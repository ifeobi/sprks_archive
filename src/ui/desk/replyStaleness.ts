/* Is this thread late on a reply? — the channel-aware answer.
 *
 * Every inbox channel used to be measured the same way: working minutes off the
 * responsible entity's calendar, eight working hours by default. That is right
 * for email and WhatsApp, which are asynchronous — a message at 20:00 is
 * answered in the morning and nobody was kept waiting.
 *
 * It is wrong for a live website chat, twice over. A visitor is standing on the
 * page with the window open: they are waiting at 20:00 exactly as much as at
 * 11:00, so pausing their clock overnight is a fiction. And they wait in
 * MINUTES, not business days, so even inside office hours an eight-hour budget
 * marks a long-abandoned chat "on time".
 *
 * Split out of InboxV2 so the boundary is provable rather than asserted — the
 * whole decision is one pure, explicitly-clocked function. */

import { LIVECHAT_REPLY_SLA_MINUTES } from "@/data/working-calendars";
import { isOverdueWorking, type WorkCalendar } from "@/ui/desk/overdue-clock";

/** The stored `primaryChannel` of a live website-chat thread.
 *
 *  NOT `web_chat` — that is the storefront/walk-in alias, where the order was
 *  already placed and nobody is sitting on the page waiting for a reply. Only a
 *  real live chat gets the minutes clock. */
export const LIVECHAT_PRIMARY_CHANNEL = "livechat";

export function isLivechatThread(primaryChannel: string | null | undefined): boolean {
  return primaryChannel === LIVECHAT_PRIMARY_CHANNEL;
}

/** True once the customer has been waiting longer than this channel allows.
 *
 *  Live chat: plain elapsed wall-clock against LIVECHAT_REPLY_SLA_MINUTES.
 *  Everything else: unchanged — working minutes off the entity's calendar. */
export function isReplyOverdue(args: {
  primaryChannel: string | null | undefined;
  /** When the customer's wait started (ms). */
  measuredFromMs: number;
  nowMs: number;
  /** The working calendar the non-livechat clock runs on. */
  calendar: WorkCalendar;
  /** The non-livechat budget, in working minutes. */
  slaMinutes: number;
}): boolean {
  if (isLivechatThread(args.primaryChannel)) {
    return args.nowMs - args.measuredFromMs >= LIVECHAT_REPLY_SLA_MINUTES * 60_000;
  }
  return isOverdueWorking(args.measuredFromMs, args.nowMs, args.calendar, args.slaMinutes);
}

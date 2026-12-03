"use client";

/* Per-user notifications for the bell — fetches the current operator's
   user_notifications + subscribes to realtime so a "you were mentioned"
   ping lands live (no reload) when a teammate addresses a team note to
   them. Backed by Supabase (notificationsRepo); honest no-op when Supabase
   isn't configured. Resolves the recipient from the SIGNED-IN operator
   (useCurrentOperatorId) — never a hardcoded id — so each teammate sees
   their own mentions and opening the bell can't clear someone else's. */

import { useCallback, useEffect, useState } from "react";
import { supabaseConfigured } from "@/lib/supabase/client";
import { useCurrentOperatorId } from "@/lib/auth/useCurrentOperatorId";
import {
  fetchUserNotifications,
  markUserNotificationsRead,
  subscribeUserNotifications,
  type UserNotification,
} from "@/lib/supabase/notificationsRepo";

export function useUserNotifications(explicitUserId?: string) {
  const sessionOperatorId = useCurrentOperatorId();
  /* null = the operator isn't resolved yet (auth loading, signed out, or a
     login mapped to no operator). A per-recipient bell must NOT guess: reading
     or writing under the seed operator's id would show one teammate's mentions
     to whoever happens to be at the browser, and mark them read. So every read,
     write and subscription below is gated on a real id. */
  const userId = explicitUserId ?? sessionOperatorId;
  const [items, setItems] = useState<UserNotification[]>([]);

  const refresh = useCallback(() => {
    if (!supabaseConfigured() || !userId) return;
    fetchUserNotifications(userId)
      .then(setItems)
      .catch((err) => console.error("[notifications] fetch", err));
  }, [userId]);

  useEffect(() => {
    if (!supabaseConfigured() || !userId) {
      setItems([]); // an unresolved operator shows an empty bell, never someone else's
      return;
    }
    /* Delay initial fetch by 2s — bell data is non-critical and the pool
       is already saturated by DeskStore + useOperations at mount. */
    const initTimer = setTimeout(() => refresh(), 2000);
    const unsub = subscribeUserNotifications(userId, refresh);
    return () => { clearTimeout(initTimer); unsub(); };
  }, [userId, refresh]);

  /* Mark every unread row read — optimistic locally, then server. */
  const markAllRead = useCallback(() => {
    if (!supabaseConfigured() || !userId) return;
    setItems((prev) =>
      prev.some((n) => !n.isRead)
        ? prev.map((n) => (n.isRead ? n : { ...n, isRead: true }))
        : prev,
    );
    markUserNotificationsRead(userId).catch((err) =>
      console.error("[notifications] markRead", err),
    );
  }, [userId]);

  const unreadCount = items.reduce((n, x) => n + (x.isRead ? 0 : 1), 0);
  return { items, unreadCount, markAllRead, refresh };
}

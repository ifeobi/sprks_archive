/* User-notifications repository — the per-recipient "ping a teammate" layer.
   Mirrors inboxRepo's shape: queryable columns, rowToX rehydration, a
   subscribe function for realtime. First consumer: team-note mentions.
   Schema: supabase/migrations/0095_user_notifications.sql */

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";

export type UserNotification = {
  id: string;
  recipientUserId: string;
  actorUserId?: string;
  kind: string;
  title: string;
  body?: string;
  /** Conversation uuid (FK) */
  conversationId?: string;
  /** Conversation legacy id — what the inbox's openConversation expects */
  conversationLegacyId?: string;
  messageLegacyId?: string;
  isRead: boolean;
  createdAt: string;
  readAt?: string;
};

type NotificationRow = {
  id: string;
  recipient_user_id: string;
  actor_user_id: string | null;
  kind: string;
  title: string;
  body: string | null;
  conversation_id: string | null;
  conversation_legacy_id: string | null;
  message_legacy_id: string | null;
  is_read: boolean;
  created_at: string;
  read_at: string | null;
};

function rowToNotification(r: NotificationRow): UserNotification {
  return {
    id: r.id,
    recipientUserId: r.recipient_user_id,
    actorUserId: r.actor_user_id ?? undefined,
    kind: r.kind,
    title: r.title,
    body: r.body ?? undefined,
    conversationId: r.conversation_id ?? undefined,
    conversationLegacyId: r.conversation_legacy_id ?? undefined,
    messageLegacyId: r.message_legacy_id ?? undefined,
    isRead: r.is_read,
    createdAt: r.created_at,
    readAt: r.read_at ?? undefined,
  };
}

export async function insertUserNotification(n: {
  recipientUserId: string;
  actorUserId?: string;
  kind: string;
  title: string;
  body?: string;
  conversationId?: string;
  conversationLegacyId?: string;
  messageLegacyId?: string;
}): Promise<void> {
  const { error } = await supabase()
    .from("user_notifications")
    .insert({
      recipient_user_id: n.recipientUserId,
      actor_user_id: n.actorUserId ?? null,
      kind: n.kind,
      title: n.title,
      body: n.body ?? null,
      conversation_id: n.conversationId ?? null,
      conversation_legacy_id: n.conversationLegacyId ?? null,
      message_legacy_id: n.messageLegacyId ?? null,
    });
  if (error) throw new Error(`insertUserNotification: ${error.message}`);
}

export async function fetchUserNotifications(
  recipientUserId: string,
  limit = 30,
): Promise<UserNotification[]> {
  const { data, error } = await supabase()
    .from("user_notifications")
    .select("*")
    .eq("recipient_user_id", recipientUserId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`fetchUserNotifications: ${error.message}`);
  return ((data ?? []) as NotificationRow[]).map(rowToNotification);
}

/** Mark every unread notification for this recipient as read. */
export async function markUserNotificationsRead(recipientUserId: string): Promise<void> {
  const { error } = await supabase()
    .from("user_notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("recipient_user_id", recipientUserId)
    .eq("is_read", false);
  if (error) throw new Error(`markUserNotificationsRead: ${error.message}`);
}

/** Live updates for one recipient — fires onChange on any insert/update of
    their rows so the bell re-fetches + re-pings. */
export function subscribeUserNotifications(
  recipientUserId: string,
  onChange: () => void,
): () => void {
  return resilientSubscribe({
    name: `user-notif-${recipientUserId}`,
    build: (ch) =>
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "user_notifications",
          filter: `recipient_user_id=eq.${recipientUserId}`,
        },
        () => onChange(),
      ),
  });
}

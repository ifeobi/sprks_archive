/* ═══ TEAM STORE — Supabase-backed state for the internal Team section ═══
 *
 * Mirrors the DeskStore pattern (hydrate → realtime subscribe → optimistic
 * mutate → reconcile) but scoped to the three internal team_* tables. Separate
 * store, separate tables: internal channel talk never touches DeskStore's
 * customer conversations.
 *
 * Unread is tracked per-operator in localStorage (last-read timestamp per
 * channel), the same lightweight model the inbox uses. */

"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  fetchChannels,
  fetchMembers,
  fetchAllVisibleMessages,
  insertChannel,
  patchChannel,
  softDeleteChannel,
  addMember as repoAddMember,
  removeMember as repoRemoveMember,
  insertMessage,
  updateMessageBody,
  softDeleteMessage,
  subscribeToChannels,
  subscribeToMembers,
  subscribeToMessages,
} from "@/lib/supabase/teamRepo";
import { insertUserNotification } from "@/lib/supabase/notificationsRepo";
import { useCurrentOperatorIdOrDefault } from "@/lib/auth/useCurrentOperatorId";
import {
  scheduleInboxHydration,
  HYDRATION_PRIORITY,
} from "@/logic/desk/inboxHydrationScheduler";
import { personDisplay, type PersonDisplay } from "@/ui/team/people";
import {
  BRAIN_AGENT,
  channelDisplayName,
  type TeamChannel,
  type TeamChannelKind,
  type TeamChannelMember,
  type TeamEntity,
  type TeamEntityRefs,
  type TeamForwardSource,
  type TeamMessage,
  type TeamMemberKind,
} from "@/data/teamChannels";

type CreateChannelInput = {
  kind: TeamChannelKind;
  name: string;
  topic?: string | null;
  entity?: TeamEntity | null;
  recordKind?: string | null;
  recordRef?: string | null;
  bridgeConversationId?: string | null;
  /** person operator ids to add (besides the creator) */
  memberOperatorIds?: string[];
  /** ai agent ids to add (Brain is always added) */
  agentIds?: string[];
};

type PostMessageInput = {
  body: string;
  entityRefs?: TeamEntityRefs;
  forwardSource?: TeamForwardSource | null;
  addressedToOperatorId?: string | null;
  inReplyToMessageId?: string | null;
  kind?: TeamMessage["kind"];
};

export type TeamStoreValue = {
  ready: boolean;
  currentOperatorId: string;
  channels: TeamChannel[]; // active (non-deleted)
  members: TeamChannelMember[];
  messagesByChannel: Record<string, TeamMessage[]>;
  // derived helpers
  membersOf: (channelId: string) => TeamChannelMember[];
  messagesOf: (channelId: string) => TeamMessage[];
  lastMessageOf: (channelId: string) => TeamMessage | undefined;
  /** For a NATIVE dm (member-pair, no bridge), the OTHER person — resolved
      per-viewer so both sides see each other, not a static stored name. */
  dmPeer: (channel: TeamChannel) => PersonDisplay | null;
  unreadCount: (channelId: string) => number;
  totalUnread: () => number;
  // read state
  markRead: (channelId: string) => void;
  // mutations
  createChannel: (input: CreateChannelInput) => Promise<TeamChannel | null>;
  /** Open (or create-then-open) a NATIVE person↔person DM. Deduped: one DM per
      pair. The Brain is NOT auto-added (quiet by default; @brain summons it). */
  startDM: (operatorId: string) => Promise<TeamChannel | null>;
  renameChannel: (id: string, name: string) => Promise<void>;
  archiveChannel: (id: string, archived: boolean) => Promise<void>;
  deleteChannel: (id: string) => Promise<void>;
  addMember: (channelId: string, m: { memberKind: TeamMemberKind; operatorId?: string; agentId?: string }) => Promise<void>;
  removeMember: (memberId: string) => Promise<void>;
  postMessage: (channelId: string, input: PostMessageInput) => Promise<void>;
  refetch: () => Promise<void>;
};

const TeamContext = createContext<TeamStoreValue | null>(null);

const lastReadKey = (op: string) => `sprks:team:lastread:${op || "anon"}`;

function loadLastRead(op: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(lastReadKey(op)) || "{}");
  } catch {
    return {};
  }
}

function groupByChannel(msgs: TeamMessage[]): Record<string, TeamMessage[]> {
  const out: Record<string, TeamMessage[]> = {};
  for (const m of msgs) (out[m.channelId] ||= []).push(m);
  return out;
}

export function TeamStoreProvider({ children }: { children: React.ReactNode }) {
  const currentOperatorId = useCurrentOperatorIdOrDefault();
  const [ready, setReady] = useState(false);
  const [channels, setChannels] = useState<TeamChannel[]>([]);
  const [members, setMembers] = useState<TeamChannelMember[]>([]);
  const [messagesByChannel, setMessagesByChannel] = useState<Record<string, TeamMessage[]>>({});
  const [lastRead, setLastRead] = useState<Record<string, string>>({});
  const opRef = useRef(currentOperatorId);
  opRef.current = currentOperatorId;

  const refetch = useCallback(async () => {
    try {
      const [chs, mem, msgs] = await Promise.all([
        fetchChannels(),
        fetchMembers(),
        fetchAllVisibleMessages(),
      ]);
      setChannels(chs);
      setMembers(mem);
      setMessagesByChannel(groupByChannel(msgs));
    } catch {
      /* Supabase not configured / offline → keep whatever we have, show empty. */
    } finally {
      setReady(true);
    }
  }, []);

  // Hydrate + realtime.
  useEffect(() => {
    setLastRead(loadLastRead(currentOperatorId));
    /* W1.6 — defer the initial channels+members+messages pull past first paint
       through the shared hydration scheduler (SECTION_STORE priority — the Team
       section isn't read by an inbox row at paint). The realtime subs below stay
       live immediately; a change before the gate opens still refetches via bump. */
    void scheduleInboxHydration({
      key: "boot:team:" + currentOperatorId,
      priority: HYDRATION_PRIORITY.SECTION_STORE,
      run: () => refetch(),
      /* App-global boot: must survive inbox unmount (a quick nav away before
         the gate opened would otherwise strand Team until a realtime bump). */
      sticky: true,
    });
    let t: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void refetch(), 250);
    };
    const unsub = [subscribeToChannels(bump), subscribeToMembers(bump), subscribeToMessages(bump)];
    return () => {
      if (t) clearTimeout(t);
      unsub.forEach((u) => u());
    };
  }, [refetch, currentOperatorId]);

  const membersOf = useCallback(
    (channelId: string) => members.filter((m) => m.channelId === channelId),
    [members],
  );
  const messagesOf = useCallback(
    (channelId: string) => messagesByChannel[channelId] ?? [],
    [messagesByChannel],
  );
  const lastMessageOf = useCallback(
    (channelId: string) => {
      const list = messagesByChannel[channelId];
      return list && list.length ? list[list.length - 1] : undefined;
    },
    [messagesByChannel],
  );

  const dmPeer = useCallback(
    (channel: TeamChannel): PersonDisplay | null => {
      if (channel.kind !== "dm" || channel.bridgeConversationId) return null; // native DMs only
      const peer = members.find(
        (m) => m.channelId === channel.id && m.memberKind === "person" && m.operatorId && m.operatorId !== currentOperatorId,
      );
      return peer?.operatorId ? personDisplay(peer.operatorId) : null;
    },
    [members, currentOperatorId],
  );

  const unreadCount = useCallback(
    (channelId: string) => {
      const list = messagesByChannel[channelId] ?? [];
      const since = lastRead[channelId];
      return list.filter(
        (m) =>
          m.authorOperatorId !== currentOperatorId &&
          (!since || (m.createdAt ?? "") > since),
      ).length;
    },
    [messagesByChannel, lastRead, currentOperatorId],
  );

  // Law 4 (Team v3): agent DESKS are silent by default — excluded from the nav
  // unread badge (store-level, not cosmetic). A desk never pings; only an @you
  // or an approval reaches a human, and those wait in Approvals.
  const totalUnread = useCallback(
    () => channels.reduce((sum, c) => sum + (c.kind === "desk" ? 0 : unreadCount(c.id)), 0),
    [channels, unreadCount],
  );

  const markRead = useCallback(
    (channelId: string) => {
      const now = new Date().toISOString();
      setLastRead((prev) => {
        const next = { ...prev, [channelId]: now };
        try {
          window.localStorage.setItem(lastReadKey(opRef.current), JSON.stringify(next));
        } catch {
          /* ignore quota */
        }
        return next;
      });
    },
    [],
  );

  const createChannel = useCallback(
    async (input: CreateChannelInput): Promise<TeamChannel | null> => {
      const op = opRef.current;
      try {
        const channel = await insertChannel({
          kind: input.kind,
          name: input.name,
          topic: input.topic ?? null,
          entity: input.entity ?? null,
          recordKind: input.recordKind ?? null,
          recordRef: input.recordRef ?? null,
          bridgeConversationId: input.bridgeConversationId ?? null,
          createdBy: op,
        });
        // Creator is always a member; Brain is always a member.
        await repoAddMember({ channelId: channel.id, memberKind: "person", operatorId: op, role: "admin", addedBy: op });
        const agentIds = new Set([BRAIN_AGENT.id, ...(input.agentIds ?? [])]);
        for (const agentId of agentIds) {
          await repoAddMember({ channelId: channel.id, memberKind: "ai", agentId, addedBy: op });
        }
        for (const opId of input.memberOperatorIds ?? []) {
          if (opId && opId !== op)
            await repoAddMember({ channelId: channel.id, memberKind: "person", operatorId: opId, addedBy: op });
        }
        await refetch();
        return channel;
      } catch {
        return null;
      }
    },
    [refetch],
  );

  const startDM = useCallback(
    async (operatorId: string): Promise<TeamChannel | null> => {
      const me = opRef.current;
      if (!operatorId || operatorId === me) return null;
      // Dedupe: one native DM per pair. A native DM is kind='dm' with NO bridge
      // and person-members that are EXACTLY {me, them}.
      const existing = channels.find((c) => {
        if (c.kind !== "dm" || c.bridgeConversationId) return false;
        const ppl = members
          .filter((m) => m.channelId === c.id && m.memberKind === "person" && m.operatorId)
          .map((m) => m.operatorId as string);
        return ppl.length === 2 && ppl.includes(me) && ppl.includes(operatorId);
      });
      if (existing) return existing;
      try {
        const peerName = personDisplay(operatorId).name;
        const channel = await insertChannel({
          kind: "dm",
          name: peerName, // display convenience; dmPeer() resolves per-viewer
          createdBy: me,
          data: { native: true, dmMembers: [me, operatorId].sort(), dmOperatorId: operatorId },
        });
        // Both people; NO Brain (native DMs are quiet by default — @brain summons it).
        await repoAddMember({ channelId: channel.id, memberKind: "person", operatorId: me, role: "admin", addedBy: me });
        await repoAddMember({ channelId: channel.id, memberKind: "person", operatorId, addedBy: me });
        await refetch();
        return channel;
      } catch {
        return null;
      }
    },
    [channels, members, refetch],
  );

  const renameChannel = useCallback(
    async (id: string, name: string) => {
      setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, name } : c))); // optimistic
      await patchChannel(id, { name });
    },
    [],
  );

  const archiveChannel = useCallback(
    async (id: string, archived: boolean) => {
      const at = archived ? new Date().toISOString() : null;
      setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, archivedAt: at } : c)));
      await patchChannel(id, { archivedAt: at });
    },
    [],
  );

  const deleteChannel = useCallback(
    async (id: string) => {
      setChannels((prev) => prev.filter((c) => c.id !== id)); // optimistic
      await softDeleteChannel(id);
      await refetch();
    },
    [refetch],
  );

  const addMember = useCallback(
    async (channelId: string, m: { memberKind: TeamMemberKind; operatorId?: string; agentId?: string }) => {
      await repoAddMember({ channelId, memberKind: m.memberKind, operatorId: m.operatorId ?? null, agentId: m.agentId ?? null, addedBy: opRef.current });
      await refetch();
    },
    [refetch],
  );

  const removeMember = useCallback(
    async (memberId: string) => {
      setMembers((prev) => prev.filter((m) => m.id !== memberId));
      await repoRemoveMember(memberId);
    },
    [],
  );

  const postMessage = useCallback(
    async (channelId: string, input: PostMessageInput) => {
      const op = opRef.current;
      const tempId = `temp-${Math.random().toString(36).slice(2)}`;
      const now = new Date().toISOString();
      const optimistic: TeamMessage = {
        id: tempId,
        channelId,
        authorKind: "person",
        authorOperatorId: op,
        body: input.body,
        kind: input.kind ?? "normal",
        entityRefs: input.entityRefs ?? {},
        forwardSource: input.forwardSource ?? null,
        addressedToOperatorId: input.addressedToOperatorId ?? null,
        inReplyToMessageId: input.inReplyToMessageId ?? null,
        createdAt: now,
        pending: true,
      };
      setMessagesByChannel((prev) => ({ ...prev, [channelId]: [...(prev[channelId] ?? []), optimistic] }));
      // Mark my own channel read (I've seen my own message).
      markRead(channelId);
      try {
        const saved = await insertMessage({
          channelId,
          authorOperatorId: op,
          body: input.body,
          kind: input.kind ?? "normal",
          entityRefs: input.entityRefs,
          forwardSource: input.forwardSource,
          addressedToOperatorId: input.addressedToOperatorId,
          inReplyToMessageId: input.inReplyToMessageId,
        });
        setMessagesByChannel((prev) => ({
          ...prev,
          [channelId]: (prev[channelId] ?? []).map((m) => (m.id === tempId ? saved : m)),
        }));
        // @mention → ping the teammate's notification bell (best-effort).
        if (input.addressedToOperatorId && input.addressedToOperatorId !== op) {
          const ch = channels.find((c) => c.id === channelId);
          try {
            await insertUserNotification({
              recipientUserId: input.addressedToOperatorId,
              actorUserId: op,
              kind: "team_channel_mention",
              title: ch ? `Mentioned you in ${channelDisplayName(ch)}` : "Mentioned you in Team",
              body: input.body.slice(0, 140),
            });
          } catch {
            /* notification is best-effort */
          }
        }
      } catch {
        // roll back the optimistic message on failure (honest UI — no fake send).
        setMessagesByChannel((prev) => ({
          ...prev,
          [channelId]: (prev[channelId] ?? []).filter((m) => m.id !== tempId),
        }));
      }
    },
    [channels, markRead],
  );

  const value = useMemo<TeamStoreValue>(
    () => ({
      ready,
      currentOperatorId,
      channels,
      members,
      messagesByChannel,
      membersOf,
      messagesOf,
      lastMessageOf,
      dmPeer,
      unreadCount,
      totalUnread,
      markRead,
      createChannel,
      startDM,
      renameChannel,
      archiveChannel,
      deleteChannel,
      addMember,
      removeMember,
      postMessage,
      refetch,
    }),
    [
      ready, currentOperatorId, channels, members, messagesByChannel, membersOf, messagesOf,
      lastMessageOf, dmPeer, unreadCount, totalUnread, markRead, createChannel, startDM, renameChannel,
      archiveChannel, deleteChannel, addMember, removeMember, postMessage, refetch,
    ],
  );

  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>;
}

export function useTeam(): TeamStoreValue {
  const ctx = useContext(TeamContext);
  if (!ctx) throw new Error("useTeam must be used within TeamStoreProvider");
  return ctx;
}

/** Non-throwing variant for chrome (nav badge) that may render outside the provider. */
export function useTeamOptional(): TeamStoreValue | null {
  return useContext(TeamContext);
}

/* ═══ Channel-line owners — default conversation owner per messaging line ══════
   The editable layer over the connected WhatsApp lines (integration_connections):
   a conversation BORN on a line listed here gets data.assignedToUserId stamped to
   the line's owner by the DB (trg_conversations_line_default_owner) — so the Inbox
   "Me" scope and Needs-owner triage have a real owner from the first message.
   Backed by the shared `channel_line_owners` table (channelLineOwnersRepo) so the
   whole team sees the same defaults — NOT per-browser.

   No implicit default: a line with no row starts its conversations unassigned
   (honest — only Ben's two BR lines are seeded). Distinct from a connection's
   ownership badge (personal vs shared device): a shared entity line can still
   default its conversations to one responsible operator. Ben's rule 2026-07-03. */

"use client";

import { useEffect, useState } from "react";
import {
  fetchChannelLineOwners,
  subscribeChannelLineOwners,
  upsertChannelLineOwner,
  deleteChannelLineOwner,
  type ChannelLineOwner,
} from "@/lib/supabase/channelLineOwnersRepo";

const EVENT = "sprks:channel-line-owners-changed";

/** Module cache (credentialId → owner row). null = not hydrated yet. */
let cache: Record<string, ChannelLineOwner> | null = null;

function dispatch() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

/** The default owner id for a line, or undefined when none is configured. */
export function getChannelLineOwnerId(credentialId: string): string | undefined {
  return cache?.[credentialId]?.ownerUserId;
}

/** Set (or change) a line's default owner. Optimistic cache update + app-wide
    notify on success; a server reject (non-admin RLS) returns ok:false so the
    UI shows an honest failure, never a placebo save. */
export async function setChannelLineOwner(
  credentialId: string,
  ownerUserId: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await upsertChannelLineOwner(credentialId, ownerUserId);
  if (res.ok) {
    cache = { ...(cache ?? {}), [credentialId]: { credentialId, ownerUserId } };
    dispatch();
  }
  return res;
}

/** Clear a line's default owner — new conversations on it start unassigned. */
export async function clearChannelLineOwner(
  credentialId: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await deleteChannelLineOwner(credentialId);
  if (res.ok && cache) {
    const next = { ...cache };
    delete next[credentialId];
    cache = next;
    dispatch();
  }
  return res;
}

/** Hydrate the cache from Supabase + keep it fresh (realtime + cross-tab event).
    Mount where the pickers render (Settings → Channel routing). */
export function useChannelLineOwners(): {
  owners: Record<string, ChannelLineOwner>;
  /** True when the last load FAILED (not merely empty) — surfaced so a config
      that couldn't be read isn't mistaken for "no defaults configured". */
  loadError: boolean;
} {
  const [, force] = useState(0);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const rows = await fetchChannelLineOwners();
      if (!alive) return;
      if (rows === null) {
        // Read failed — keep whatever we already had; don't clobber a known
        // config with an empty map.
        setLoadError(true);
        return;
      }
      setLoadError(false);
      cache = Object.fromEntries(rows.map((r) => [r.credentialId, r]));
      force((n) => n + 1);
    };
    void load();
    const onEvt = () => force((n) => n + 1);
    if (typeof window !== "undefined") window.addEventListener(EVENT, onEvt);
    const stop = subscribeChannelLineOwners(() => void load());
    return () => {
      alive = false;
      if (typeof window !== "undefined") window.removeEventListener(EVENT, onEvt);
      stop();
    };
  }, []);
  return { owners: cache ?? {}, loadError };
}

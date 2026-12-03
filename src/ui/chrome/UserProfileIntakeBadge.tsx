"use client";

/* ═══ UserProfileIntakeBadge — compact tiny-dot variant ═══
   Per rfid-visibility-finish.md Phase 1 (Q A1).

   History: originally a full pill badge below the avatar name. Deleted
   2026-04-20 at user request ("visual clutter"). Re-mounted here in a
   compact tiny-dot-plus-count form that takes ~1 line of vertical space
   and restores Ben's morning phone-glance surface.

   Count = AVL-DL stones across all entities + Stage 1-2 inbound
   OrderItems. Clicking navigates to BR → Singles with the "incoming"
   nav filter pre-applied. */

import { useEffect, useMemo, useState } from "react";
import { stonesData } from "@/data/stones";
import { useOrders } from "@/logic/stores/ordersStore";

type Props = {
  /** Optional click handler — typically navigates to Singles with filter. */
  onClick?: () => void;
};

export function UserProfileIntakeBadge({ onClick }: Props) {
  const flow = useOrders();

  /* `useOrders` is a Zustand store rehydrated from localStorage on
     the client, so both the items list and any derived count differ
     between SSR and client. Render nothing until mount — client-only. */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const avlDlCount = useMemo(() => {
    const stones = stonesData as { sc?: string }[];
    return stones.filter((s) => s.sc === "AVL-DL").length;
  }, []);

  const flowIncomingCount = useMemo(
    () =>
      flow.items.filter(
        (i) => i.direction === "in" && i.stage >= 1 && i.stage <= 2,
      ).length,
    [flow.items],
  );

  if (!mounted) return null;
  const count = avlDlCount + flowIncomingCount;
  if (count === 0) return null;

  return (
    <button
      onClick={onClick}
      title={`${count} incoming — ${avlDlCount} at gate, ${flowIncomingCount} in flow — click to open`}
      className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700 hover:text-amber-900 transition-colors whitespace-nowrap"
    >
      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
      <span className="tabular-nums">{count}</span>
      <span className="opacity-80">incoming</span>
    </button>
  );
}

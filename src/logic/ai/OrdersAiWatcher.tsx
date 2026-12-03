"use client";

/* ═══ OrdersAiWatcher — background mounter for the AI proposal stub ═══
   Per brief §J. When the "Orders AI watcher" is enabled (Cockpit → Orders
   settings) it sits globally mounted and ticks ordersInboxStub every N
   seconds. Proposals are SCOPED PER ENTITY — the watcher only emits
   proposals for entities whose toggle is on.

   State persists to localStorage:
     - sprks.flow.aiWatcherEnabled.v1        — master on/off
     - sprks.flow.aiWatcherEntities.v1        — { br: bool, oj: bool, gd: bool }

   Changing any flag fires a window event so this component re-mounts
   the interval without reload. In production, Ife replaces
   ordersInboxStub with real WhatsApp + email parsing + LLM classifier.
*/

import { useEffect, useRef } from "react";
import { useOrders } from "@/logic/stores/ordersStore";
import { generateProposal } from "@/logic/ai/ordersInboxStub";
import type { DocEntity } from "@/data/documents";

const MASTER_KEY = "sprks.flow.aiWatcherEnabled.v1";
const ENTITY_KEY = "sprks.flow.aiWatcherEntities.v1";
const DEFAULT_ENABLED = false;               // master default off
const DEFAULT_INTERVAL_MS = 45000;

type EntityFlags = Record<DocEntity, boolean>;
const DEFAULT_ENTITY_FLAGS: EntityFlags = { br: true, oj: true, gd: true };

function isMasterEnabled(): boolean {
  if (typeof window === "undefined") return DEFAULT_ENABLED;
  try {
    const raw = window.localStorage.getItem(MASTER_KEY);
    if (raw == null) return DEFAULT_ENABLED;
    return raw === "true";
  } catch {
    return DEFAULT_ENABLED;
  }
}

export function setAiWatcherEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(MASTER_KEY, String(enabled));
  window.dispatchEvent(new CustomEvent("sprks:ai-watcher-toggled"));
}

export function getAiWatcherEnabled(): boolean {
  return isMasterEnabled();
}

export function getEntityFlags(): EntityFlags {
  if (typeof window === "undefined") return { ...DEFAULT_ENTITY_FLAGS };
  try {
    const raw = window.localStorage.getItem(ENTITY_KEY);
    if (!raw) return { ...DEFAULT_ENTITY_FLAGS };
    const parsed = JSON.parse(raw) as Partial<EntityFlags>;
    return {
      br: parsed.br ?? DEFAULT_ENTITY_FLAGS.br,
      oj: parsed.oj ?? DEFAULT_ENTITY_FLAGS.oj,
      gd: parsed.gd ?? DEFAULT_ENTITY_FLAGS.gd,
    };
  } catch {
    return { ...DEFAULT_ENTITY_FLAGS };
  }
}

export function setEntityFlag(entity: DocEntity, enabled: boolean): void {
  if (typeof window === "undefined") return;
  const current = getEntityFlags();
  current[entity] = enabled;
  window.localStorage.setItem(ENTITY_KEY, JSON.stringify(current));
  window.dispatchEvent(new CustomEvent("sprks:ai-watcher-toggled"));
}

export function OrdersAiWatcher() {
  const flow = useOrders();
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const tick = () => {
      if (!isMasterEnabled()) return;
      const flags = getEntityFlags();
      const enabled = (Object.keys(flags) as DocEntity[]).filter((e) => flags[e]);
      if (enabled.length === 0) return;
      /* 50% emit chance per tick so inbox doesn't overflow instantly */
      if (Math.random() >= 0.5) return;
      const entity = enabled[Math.floor(Math.random() * enabled.length)];
      const proposal = generateProposal(entity);
      flow.createItem({ ...proposal, entity });
    };
    const start = () => {
      if (intervalRef.current) return;
      if (!isMasterEnabled()) return;
      intervalRef.current = setInterval(tick, DEFAULT_INTERVAL_MS);
    };
    const stop = () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    start();

    const onToggle = () => {
      stop();
      start();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("sprks:ai-watcher-toggled", onToggle as EventListener);
    }

    return () => {
      stop();
      if (typeof window !== "undefined") {
        window.removeEventListener("sprks:ai-watcher-toggled", onToggle as EventListener);
      }
    };
  }, [flow]);

  return null;
}

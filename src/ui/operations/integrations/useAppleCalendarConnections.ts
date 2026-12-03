"use client";

import { useEffect, useState, useCallback } from "react";
import {
  listAppleCalendarConnections,
  subscribeToAppleCalendarConnections,
  type AppleCalendarConnection,
} from "@/lib/supabase/appleCalendarRepo";

/* Hydrates Apple Calendar connections from Supabase + keeps them in
   sync via realtime. Mirror of useRapnetConnections. */
export function useAppleCalendarConnections() {
  const [connections, setConnections] = useState<AppleCalendarConnection[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const rows = await listAppleCalendarConnections();
      setConnections(rows);
    } catch (err) {
      console.error("[useAppleCalendarConnections] reload failed:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await listAppleCalendarConnections().catch((err) => {
        console.error("[useAppleCalendarConnections] initial load failed:", err);
        return [] as AppleCalendarConnection[];
      });
      if (!cancelled) {
        setConnections(rows);
        setLoading(false);
      }
    })();
    const unsubscribe = subscribeToAppleCalendarConnections(() => {
      void reload();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [reload]);

  return { connections, reload, loading };
}

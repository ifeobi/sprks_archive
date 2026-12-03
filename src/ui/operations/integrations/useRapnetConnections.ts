"use client";

import { useEffect, useState, useCallback } from "react";
import {
  listRapnetConnections,
  subscribeToRapnetConnections,
  type RapnetConnection,
} from "@/lib/supabase/rapnetRepo";

/* Hook that hydrates Rapnet connection records from Supabase + keeps
   them in sync via realtime. Used by the Integrations card.

   Returns { connections, reload, loading }. `connections` is in
   creation order (oldest first) so reordering on edits is stable. */
export function useRapnetConnections() {
  const [connections, setConnections] = useState<RapnetConnection[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const rows = await listRapnetConnections();
      setConnections(rows);
    } catch (err) {
      console.error("[useRapnetConnections] reload failed:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await listRapnetConnections().catch((err) => {
        console.error("[useRapnetConnections] initial load failed:", err);
        return [] as RapnetConnection[];
      });
      if (!cancelled) {
        setConnections(rows);
        setLoading(false);
      }
    })();
    const unsubscribe = subscribeToRapnetConnections(() => {
      void reload();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [reload]);

  return { connections, loading, reload };
}

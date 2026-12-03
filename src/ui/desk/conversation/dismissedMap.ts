/* ─── Per-conversation "No / dismiss" memory — shared helper ───
   One capped localStorage map per feature (auto-translate chip's "No",
   the handoff hint's dismiss). Permanent per conversation, survives
   reload, capped at 300 entries (oldest evicted) so it can never grow
   unbounded. ONE implementation so eviction/quota behavior can't drift
   between the composer-rail strips. */

export function makeDismissedMap(storageKey: string): {
  isDismissed: (conversationId: string) => boolean;
  dismiss: (conversationId: string) => void;
} {
  const read = (): Record<string, true> => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(
        window.localStorage.getItem(storageKey) ?? "{}",
      ) as Record<string, true>;
    } catch {
      return {};
    }
  };
  return {
    isDismissed: (conversationId) => read()[conversationId] === true,
    dismiss: (conversationId) => {
      if (typeof window === "undefined") return;
      try {
        const all = read();
        all[conversationId] = true;
        const keys = Object.keys(all);
        if (keys.length > 300)
          keys.slice(0, keys.length - 300).forEach((k) => delete all[k]);
        window.localStorage.setItem(storageKey, JSON.stringify(all));
      } catch {
        /* best-effort */
      }
    },
  };
}

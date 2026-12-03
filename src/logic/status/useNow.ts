"use client";

/* A ticking "now" that is safe to read during render.
 *
 * Status rows constantly need the current time ("last checked 4 min ago",
 * "is this stale?"). Calling Date.now() inside render is impure — the lint
 * rule react-hooks/purity rejects it, and under concurrent rendering two
 * passes can disagree. This keeps the clock in state and advances it on an
 * interval, so render is a pure function of that state.
 */

import { useEffect, useState } from "react";

export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

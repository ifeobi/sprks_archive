"use client";

/* useContacts — single React hook for contact data. Behaviour:

   - When Supabase is NOT configured (or user not signed in): falls
     back to the static seed in src/data/contacts.ts. Existing
     surfaces keep working unchanged — no setup required for legacy
     read paths.
   - When Supabase IS configured + user signed in: loads from
     Postgres on mount + subscribes to real-time changes. Edits flow
     back via createContact / updateContactByLegacyId.

   The returned shape matches the legacy contactsData array — drop-in
   replacement for callers that switch over. */

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/supabase/auth";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  fetchContactsShared,
  invalidateContactsCache,
  subscribeToContacts,
  type LegacyContact,
} from "@/lib/supabase/contactsRepo";
import { contactsData as seedContacts } from "@/data/contacts";

/* Re-exported so consumers in src/ui/** that legitimately need a
   *seed-only* fallback (e.g. utility functions outside of React
   components) can read it without bringing in the data/contacts
   import path directly. The live-vs-seed decision still lives in
   useContacts(); this is only for pre-render fallbacks. */
export { contactsData as contactsSeedFallback } from "@/data/contacts";

export type UseContactsResult = {
  contacts: LegacyContact[];
  loading: boolean;
  /** "supabase" when reads are live; "seed" when degraded to static. */
  source: "supabase" | "seed";
  /** THE LIVE READ FAILED — and `contacts` is therefore a fallback, not an
      answer. `source` cannot carry this: it reports whether we are CONFIGURED
      for live reads, so it stays "supabase" through a failed fetch, and the
      catch below lands on the static seed — which has been EMPTY since the
      demo data was removed. The result is a hook reporting "live, loaded, no
      contacts" when the truth is "we never found out". A caller that only
      reads a name off this list can live with that; a caller deciding whether
      a real document may name a real customer cannot, and every one of them
      was silently taking the empty list as fact. */
  failed: boolean;
  /** Manual re-fetch — useful after writes if the realtime sub is slow. */
  refresh: () => void;
};

export function useContacts(): UseContactsResult {
  const auth = useAuth();
  const live = supabaseConfigured() && Boolean(auth.session);

  const [contacts, setContacts] = useState<LegacyContact[]>(
    () => (live ? [] : (seedContacts as unknown as LegacyContact[])),
  );
  const [loading, setLoading] = useState<boolean>(live);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!live) {
      setContacts(seedContacts as unknown as LegacyContact[]);
      setLoading(false);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    /* Delay 1500ms — contacts is non-critical vs. DeskStore + InquiryStore at
       mount; staggering prevents pool exhaustion (PGRST003) on first load. */
    const timer = setTimeout(() => {
      if (cancelled) return;
      /* Shared boot read: dedupes against the Desk store's mount fetch + every
         other useContacts() consumer — one network round-trip, not one each. */
      fetchContactsShared()
        .then((rows) => {
          if (!cancelled) {
            setContacts(rows);
            setLoading(false);
            setFailed(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            console.error("[useContacts] fetch failed:", err);
            // Fall back to seed if the live fetch errors — better than
            // an empty screen while the operator figures it out. But SAY SO:
            // the seed is empty, so without this flag the failure is
            // indistinguishable from a database with no contacts in it.
            setContacts(seedContacts as unknown as LegacyContact[]);
            setLoading(false);
            setFailed(true);
          }
        });
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [live, tick]);

  useEffect(() => {
    if (!live) return;
    /* A realtime change must bypass the shared boot cache, else the refetch
       could be served stale rows from the <15 s TTL window. */
    return subscribeToContacts(() => {
      invalidateContactsCache();
      setTick((t) => t + 1);
    });
  }, [live]);

  return useMemo<UseContactsResult>(
    () => ({
      contacts,
      loading,
      failed,
      source: live ? "supabase" : "seed",
      /* Manual re-fetch (e.g. right after a write): force-fresh past the cache. */
      refresh: () => {
        invalidateContactsCache();
        setTick((t) => t + 1);
      },
    }),
    [contacts, loading, failed, live],
  );
}

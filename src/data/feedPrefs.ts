"use client";

/* Per-operator live-feed preferences (live-feeds Phase 4) — the client hook over
 * the owner-only `public.user_feed_prefs` table (RLS enforces one row per
 * operator). Subscriptions / pins / brief toggles are PRESENTATION ONLY: turning
 * a feed off hides it for THIS operator; it can NEVER reveal a row event-RLS
 * forbids (locked decision 6/7). Honest-empty when Supabase env is unwired. */

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

export type FeedPrefs = {
  disabledFeeds: string[];
  pinnedScopes: string[]; // encoded as `<label>␟<subjectKey>` (see encode/decodePin)
  briefOff: string[];
  complianceOn: boolean;
};

const EMPTY: FeedPrefs = {
  disabledFeeds: [],
  pinnedScopes: [],
  briefOff: [],
  complianceOn: false,
};

/* The feed catalog — the presentation surface each operator customises. `role`
 * marks a sensible default-off lane (compliance is Jun's KYC lane, not Ben's;
 * lock 7). Ids match the subject kinds / preset ids the feeds render. */
export type FeedCatalogEntry = {
  id: string;
  label: string;
  desc: string;
  kind: "feed" | "preset";
  complianceDefaultOff?: boolean;
};

export const FEED_CATALOG: FeedCatalogEntry[] = [
  { id: "contact", label: "Client feed", desc: "Everything with a client — offers, payments, shipments, one daily message line.", kind: "feed" },
  { id: "bank", label: "Bank feed", desc: "Money in and out on each bank account.", kind: "feed" },
  { id: "movements", label: "Movements feed", desc: "Consignments out/in and shipments.", kind: "feed" },
  { id: "stone", label: "Stone feed", desc: "Each stone's whole life.", kind: "feed" },
  { id: "production", label: "Production feed", desc: "The atelier journal per piece.", kind: "feed" },
  { id: "intake", label: "Intake", desc: "New inbound stock + submissions.", kind: "preset" },
  { id: "offers", label: "Offers", desc: "Offers going out with their price.", kind: "preset" },
  { id: "website", label: "Website", desc: "Website enquiries + uploads.", kind: "preset" },
  { id: "compliance", label: "Compliance (KYC)", desc: "KYC reviews + risk changes — off by default; Jun's lane.", kind: "feed", complianceDefaultOff: true },
];

/* A daily-brief line is a rollup a feed can fold to one line/day. */
export const DAILY_BRIEF_LINES: { id: string; label: string }[] = [
  { id: "messages", label: "Daily message rollup (N messages · M threads)" },
  { id: "money", label: "Daily money summary (payments in/out)" },
];

const PIN_SEP = "␟"; // unit separator — keeps label + scope in one text[] cell
export function encodePin(label: string, scope: string): string {
  return `${label}${PIN_SEP}${scope}`;
}
export function decodePin(encoded: string): { label: string; scope: string } {
  const i = encoded.indexOf(PIN_SEP);
  if (i < 0) return { label: encoded, scope: encoded };
  return { label: encoded.slice(0, i), scope: encoded.slice(i + 1) };
}

/* A feed is ON unless the operator disabled it — EXCEPT compliance, which is
 * default-OFF (must be explicitly enabled). */
export function feedEnabled(prefs: FeedPrefs, entry: FeedCatalogEntry): boolean {
  if (entry.complianceDefaultOff) return prefs.complianceOn;
  return !prefs.disabledFeeds.includes(entry.id);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToPrefs(data: any): FeedPrefs {
  return {
    disabledFeeds: Array.isArray(data?.disabled_feeds) ? data.disabled_feeds : [],
    pinnedScopes: Array.isArray(data?.pinned_scopes) ? data.pinned_scopes : [],
    briefOff: Array.isArray(data?.brief_off) ? data.brief_off : [],
    complianceOn: Boolean(data?.compliance_on),
  };
}

async function fetchPrefs(): Promise<FeedPrefs> {
  try {
    const { data, error } = await supabase()
      .from("user_feed_prefs")
      .select("disabled_feeds, pinned_scopes, brief_off, compliance_on")
      .maybeSingle();
    if (error || !data) return EMPTY;
    return rowToPrefs(data);
  } catch {
    return EMPTY;
  }
}

/* Upsert the caller's OWN row (RLS with_check user_id = auth.uid()). */
async function writePrefs(patch: Record<string, unknown>): Promise<void> {
  try {
    const { data: u } = await supabase().auth.getUser();
    const uid = u?.user?.id;
    if (!uid) return;
    await supabase()
      .from("user_feed_prefs")
      .upsert({ user_id: uid, ...patch }, { onConflict: "user_id" });
  } catch {
    /* honest-empty: a failed write leaves the optimistic UI; next load reconciles */
  }
}

export type UseFeedPrefs = {
  prefs: FeedPrefs;
  loading: boolean;
  setFeedEnabled: (id: string, on: boolean) => void;
  setComplianceOn: (on: boolean) => void;
  setBriefLine: (id: string, on: boolean) => void;
  addPin: (label: string, scope: string) => void;
  removePin: (scope: string) => void;
  hasPin: (scope: string) => boolean;
  reload: () => void;
};

export function useFeedPrefs(): UseFeedPrefs {
  const [prefs, setPrefs] = useState<FeedPrefs>(EMPTY);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setPrefs(await fetchPrefs());
    setLoading(false);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const setFeedEnabled = useCallback((id: string, on: boolean) => {
    setPrefs((p) => {
      const disabled = on
        ? p.disabledFeeds.filter((x) => x !== id)
        : [...new Set([...p.disabledFeeds, id])];
      void writePrefs({ disabled_feeds: disabled });
      return { ...p, disabledFeeds: disabled };
    });
  }, []);

  const setComplianceOn = useCallback((on: boolean) => {
    setPrefs((p) => {
      void writePrefs({ compliance_on: on });
      return { ...p, complianceOn: on };
    });
  }, []);

  const setBriefLine = useCallback((id: string, on: boolean) => {
    setPrefs((p) => {
      const off = on
        ? p.briefOff.filter((x) => x !== id)
        : [...new Set([...p.briefOff, id])];
      void writePrefs({ brief_off: off });
      return { ...p, briefOff: off };
    });
  }, []);

  const addPin = useCallback((label: string, scope: string) => {
    setPrefs((p) => {
      if (p.pinnedScopes.some((e) => decodePin(e).scope === scope)) return p;
      const pins = [...p.pinnedScopes, encodePin(label, scope)];
      void writePrefs({ pinned_scopes: pins });
      return { ...p, pinnedScopes: pins };
    });
  }, []);

  const removePin = useCallback((scope: string) => {
    setPrefs((p) => {
      const pins = p.pinnedScopes.filter((e) => decodePin(e).scope !== scope);
      void writePrefs({ pinned_scopes: pins });
      return { ...p, pinnedScopes: pins };
    });
  }, []);

  const hasPin = useCallback(
    (scope: string) => prefs.pinnedScopes.some((e) => decodePin(e).scope === scope),
    [prefs.pinnedScopes],
  );

  return { prefs, loading, setFeedEnabled, setComplianceOn, setBriefLine, addPin, removePin, hasPin, reload };
}

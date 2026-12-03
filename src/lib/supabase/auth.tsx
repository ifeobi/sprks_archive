"use client";

/* Auth context — wraps Supabase auth state in a simple React context.
   Components read `useAuth()` to get the current session / profile.
   Mounts an onAuthStateChange listener so every login / logout / token
   refresh flows back to the React tree automatically. */

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeToLegacyIdInvalidations } from "@/lib/supabase/legacyIdLookup";
import { subscribeToPerTypeIdInvalidations } from "@/lib/supabase/perTypeIdLookup";
import { clearOfficialMode } from "@/lib/mode/officialMode";

export type SprksProfile = {
  id: string;
  email: string;
  full_name: string | null;
  role: "operator" | "manager" | "admin";
  entity_access: ("br" | "oj" | "gd")[];
};

type AuthState = {
  /** True while we're loading the initial session from localStorage. */
  loading: boolean;
  /** True when env vars are missing — UI should render a clear setup
      message instead of pretending nothing's wrong. */
  configured: boolean;
  session: Session | null;
  user: User | null;
  profile: SprksProfile | null;
  signOut: () => Promise<void>;
};

const AuthCtx = createContext<AuthState>({
  loading: true,
  configured: false,
  session: null,
  user: null,
  profile: null,
  signOut: async () => undefined,
});

export function useAuth(): AuthState {
  return useContext(AuthCtx);
}

export function SupabaseAuthProvider({ children }: { children: ReactNode }) {
  const configured = supabaseConfigured();
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<SprksProfile | null>(null);

  useEffect(() => {
    if (!configured) {
      setLoading(false);
      return;
    }
    const client = supabase();

    /* Initial session — Supabase reads it from localStorage if a
       previous login persisted.

       We must ALWAYS clear the loading flag — even if getSession()
       rejects or never settles. Otherwise the AuthGate sticks on
       "Loading…" forever and the entire app is bricked with no
       recovery. (This bit us 2026-06-11: a wedged dev server left the
       client half-loaded and every browser hung on the spinner.)
       `.catch` covers a rejection; the timer covers a true hang. In
       either fallback the onAuthStateChange listener below still
       delivers a real session if one exists, so a slow-but-valid
       restore self-heals into the app. */
    let settled = false;
    const finish = (sess: Session | null) => {
      if (settled) return;
      settled = true;
      setSession(sess);
      setLoading(false);
    };
    client.auth
      .getSession()
      .then(({ data }: { data: { session: Session | null } }) => finish(data.session))
      .catch(() => finish(null));
    const stuckTimer = setTimeout(() => finish(null), 10000);

    /* Live updates on login / logout / token refresh. The FIRST event the
       listener delivers is authoritative — mark init settled + cancel the
       stuck-timer, so a slow-but-valid restore (getSession() hangs while the
       listener fires a real session) can't be clobbered back to null by the
       10s fallback. setSession stays outside the guard for live updates. */
    const { data: sub } = client.auth.onAuthStateChange((event: AuthChangeEvent, sess: Session | null) => {
      if (!settled) { settled = true; clearTimeout(stuckTimer); setLoading(false); }
      /* Every route out of a session, not just the button: an expired refresh
         token, a sign-out from another tab, a revoked session. The dual-book
         view flag is per-TAB sessionStorage, so without this it survives into
         whoever signs in next on this tab. */
      if (event === "SIGNED_OUT") clearOfficialMode();
      setSession(sess);
    });

    /* Mount the id-lookup cache invalidation subscriptions at app boot.
       Without these, the module-level caches in legacyIdLookup +
       perTypeIdLookup stay populated across user switches AND don't
       react to realtime row updates — stale uuids until page reload. */
    const unsubLegacy = subscribeToLegacyIdInvalidations();
    const unsubPerType = subscribeToPerTypeIdInvalidations();

    return () => {
      clearTimeout(stuckTimer);
      sub.subscription.unsubscribe();
      unsubLegacy();
      unsubPerType();
    };
  }, [configured]);

  /* When session changes, load the profile row from Postgres. */
  useEffect(() => {
    if (!configured || !session?.user) {
      setProfile(null);
      return;
    }
    const client = supabase();
    let cancelled = false;
    client
      .from("profiles")
      .select("id, email, full_name, role, entity_access")
      .eq("id", session.user.id)
      .single()
      .then(({ data }: { data: unknown }) => {
        if (!cancelled && data) {
          setProfile(data as SprksProfile);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [configured, session]);

  const value = useMemo<AuthState>(
    () => ({
      loading,
      configured,
      session,
      user: session?.user ?? null,
      profile,
      signOut: async () => {
        /* The dual-book VIEW flag lives in sessionStorage, which is scoped to
           the tab and outlives the auth session. Clear it here (both the flag
           and the red capability) so the next operator to sign in on this tab
           starts official — the invariant officialMode.ts states but, until
           2026-07-26, nothing enforced across a sign-out. Cleared BEFORE the
           network call so a failing sign-out can't leave red behind. */
        clearOfficialMode();
        if (configured) {
          /* signOut() resolves with { error } rather than throwing, so a
             network/server failure here was previously silent — the session
             stays live server-side with no SIGNED_OUT event to recover the
             local state, while the operator's console shows nothing wrong
             (Codex ship-gate finding, 2026-07-26). Logged, not re-thrown:
             red access was already cleared above and stays cleared — the
             safer default on a sign-out that may not have actually landed. */
          const { error } = await supabase().auth.signOut();
          if (error) console.warn("[auth] signOut reported an error", error);
        }
      },
    }),
    [loading, configured, session, profile],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

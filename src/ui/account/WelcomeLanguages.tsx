"use client";

/* ═══ First-run language prompt (v2 — three tiers, server-backed) ═══

   The first-open welcome card IS the signup question (SPRKS has no
   self-serve operator signup: admin invites → person sets a password →
   lands here — brief language-tiers-onboarding decision 15). Upgraded
   2026-07-16 from the shipped 2-tier card: mother tongue(s) REQUIRED
   (no preselection), fluent, getting-by, from the broad list, plus the
   arrival strip.

   This file also hosts the PREFS BOOT: the one place that turns the
   auth session into the store's identity —
     · auth loading            → resolving (nothing renders)
     · session + operator id   → server mode (row is truth)
     · session, no operator    → unlinked (defaults + card; saves fail
                                 honestly into the session-only path)
     · Supabase unconfigured   → local mode under the seed id (dev
                                 prototype behaves exactly as before)
   The card renders ONLY after identity + server row resolve (no flash,
   no wrong-person inherit — spar 1), and the store's generation guard
   discards results that land after an identity switch (spar 2).

   Mounted INSIDE .sprks-root (in Chrome, next to DialogHost) so the
   dark-mode variable-flip reaches it. 90vh scroll + never-trap stay:
   Continue always proceeds — a failed save marks a retry, never a gate. */

import { useEffect, useMemo, useState } from "react";
import { CURRENT_USER_ID } from "@/data/users.seed";
import { resolveOperatorId } from "@/lib/auth/operatorMap";
import { useAuth } from "@/lib/supabase/auth";
import {
  eligibleArrivals,
  preferredArrival,
  type Lang,
  type UserLanguagesV2,
} from "@/lib/lang/userLanguages";
import { setPrefsIdentity } from "@/lib/lang/prefsStore";
import { useUserLanguages } from "@/lib/lang/useUserLanguages";
import {
  ArrivalSummary,
  LanguageTierPicker,
  type TierValue,
} from "@/ui/account/LanguageTierPicker";

/** Renderless gate — mount once inside the authed shell (Chrome). */
export function FirstRunLanguages() {
  const { loading, configured, session } = useAuth();

  /* THE prefs boot — feed every auth change into the store. */
  useEffect(() => {
    if (loading) {
      setPrefsIdentity({ mode: "resolving", key: null });
      return;
    }
    if (!configured) {
      setPrefsIdentity({ mode: "local", key: CURRENT_USER_ID });
      return;
    }
    const user = session?.user;
    if (!user) {
      /* Configured + signed out: AuthGate keeps Chrome unmounted, but if
         this ever renders, nothing preference-dependent may resolve. */
      setPrefsIdentity({ mode: "resolving", key: null });
      return;
    }
    const opId = resolveOperatorId(user.email, user.app_metadata);
    if (opId) {
      setPrefsIdentity({ mode: "server", key: opId });
    } else {
      /* Mapped to no operator (brief §10): defaults + the card, keyed to
         the AUTH user so shared machines still separate people. */
      setPrefsIdentity({ mode: "unlinked", key: `auth:${user.id}` });
    }
  }, [loading, configured, session]);

  const prefs = useUserLanguages();
  const [done, setDone] = useState(false);
  if (done || prefs.status !== "ready" || !prefs.needsFirstRun) return null;
  return <WelcomeLanguages onDone={() => setDone(true)} />;
}

function WelcomeLanguages({ onDone }: { onDone: () => void }) {
  const { save } = useUserLanguages();
  /* Local until "Continue" — a deliberate first choice, not auto-apply.
     NO preselection: one honest tap minimum (decision 2). */
  const [tiers, setTiers] = useState<TierValue>({
    mothers: [],
    fluent: [],
    gettingBy: [],
  });
  const [arrivalPick, setArrivalPick] = useState<Lang | null>(null);
  const [saving, setSaving] = useState(false);

  const eligible = useMemo(() => eligibleArrivals(tiers), [tiers]);
  const arrival: Lang | null =
    arrivalPick && eligible.includes(arrivalPick)
      ? arrivalPick
      : preferredArrival(tiers);

  const canContinue = tiers.mothers.length > 0 && arrival !== null && !saving;
  const hint =
    tiers.mothers.length === 0
      ? "Tap at least one mother tongue to continue."
      : arrival === null
        ? "Pick one supported language above so SPRKS can write to you."
        : null;

  async function onContinue() {
    if (!canContinue || !arrival) return;
    const blob: UserLanguagesV2 = { ...tiers, arrival };
    setSaving(true);
    /* Best-effort persist, then ALWAYS proceed. The overlay is mandatory,
       so gating dismissal on a successful write would trap anyone whose
       network is down behind a screen they can't pass. A failed save is
       held honestly (session-only + retry marker) and retried/re-asked
       next launch — the store owns that contract. */
    await save(blob, "first-run");
    onDone();
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
      <div className="w-full max-w-[520px] max-h-[90vh] flex flex-col bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-200 shrink-0">
          <div className="text-[15px] font-bold text-gray-900">
            Welcome — which languages do you read?
          </div>
          <div className="text-[11px] text-gray-500 mt-1 leading-relaxed">
            Languages you grew up with or read fluently show exactly as
            written. A language you only get by in shows the translation and
            the original together. Everything else is translated — the
            original always one tap away. Replies go out in each
            client&apos;s language.
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto grow">
          <LanguageTierPicker
            value={tiers}
            onChange={setTiers}
            onArrival={setArrivalPick}
          />
          <ArrivalSummary value={tiers} arrival={arrival} onArrival={setArrivalPick} />
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[10px] text-gray-400 min-w-0">
            {hint ?? "You can change this anytime in Account."}
          </span>
          <button
            onClick={() => void onContinue()}
            disabled={!canContinue}
            className={
              "rounded-md px-4 py-1.5 text-[12px] font-medium transition-opacity shrink-0 " +
              (canContinue
                ? "bg-accent text-white hover:opacity-90"
                : "bg-gray-100 text-gray-400 cursor-not-allowed")
            }
          >
            {saving ? "Saving…" : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}

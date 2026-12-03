"use client";

/* ═══ Live full-book sight — the OPERATION-TIME authority ═══

   The money repair paths (books-out-of-sync retry, document void) must not
   trust a login-time cache: a grant revoked mid-session leaves a cache saying
   "sighted" while RLS already filters. And they must not trust a profiles
   read keyed on a client-held uid either — a session payload that disagrees
   with the JWT PostgREST actually evaluates could read ANOTHER operator's
   grant row (profiles are readable by all authenticated).

   So the answer comes from `current_user_red_entities()` — THE function the
   RLS policies themselves call, executed under the caller's real JWT. Same
   subject, same authority, no client-held identity in the path. Still no
   hidden-row oracle (the void-plan lock): it reports only the caller's own
   grants, never whether hidden rows exist.

   Three answers, deliberately — a failed check is NOT the same fact as a
   missing grant, and callers must not tell an authorized operator they lack
   access when the truth is "couldn't verify":
     "sighted"    — the JWT's grants include this company; both books visible.
     "unsighted"  — verified: no grant for this company. Fail closed.
     "unverified" — the check itself failed (offline, timeout, or a pre-dual-
                    book schema without the function). Fail closed, worded as
                    a verification failure.

   Comparison is EXACT — policies compare entity = ANY(red_entities)
   case-sensitively; folding case here could claim sight RLS does not give. */

import { supabase } from "@/lib/supabase/client";

export type BookSight = "sighted" | "unsighted" | "unverified";

export async function fetchLiveBookSight(entity: string): Promise<BookSight> {
  try {
    const { data, error } = await supabase().rpc("current_user_red_entities");
    if (error) {
      console.warn("[liveBookSight] grant check failed:", error.message ?? error);
      return "unverified";
    }
    return Array.isArray(data) && data.some((e) => e === entity) ? "sighted" : "unsighted";
  } catch (err) {
    console.warn("[liveBookSight] grant check failed:", err);
    return "unverified";
  }
}

/** Shared shape for a roster operator's live login / invite state. Lives here
 *  (frontend-safe, no React, no server-only imports) so BOTH the server route
 *  (/api/team/status) and the Operations → Team UI import it without the UI
 *  reaching into an app/api route module. */
export type OperatorInviteState = {
  operatorId: string;
  /** The address this operator signs in with, or null if no account yet. */
  loginEmail: string | null;
  /** none = no auth account · invited = exists, never signed in · active = has signed in. */
  state: "none" | "invited" | "active";
  /** Still owes first-run onboarding (server-set app_metadata.must_onboard). */
  mustOnboard: boolean;
  /** Login access revoked (auth account banned). */
  banned: boolean;
  lastSignInAt: string | null;
};

"use client";

/* EditPersonDrawer — full Add / Edit / Delete for a team member.
 *
 * One drawer, three sections (scrolled, no internal tabs to keep the
 * form simple):
 *   - Identity   → User record (name, email, title, role, color, scope)
 *   - Persona    → Dossier (oneLineWho, channels, devices, languages,
 *                  techComfort, timePressure, realityTest, openQuestions)
 *   - Permissions → Capability flag toggles
 *
 * Save persists to:
 *   - patchUser (existing in src/data/users.ts) for identity + permissions
 *   - patchPersona (added in src/data/personas.ts) for persona fields
 *
 * Add mode creates both: createUser + createPersona (auto-stub if persona
 * fields empty). Delete removes both via deleteUser + deletePersona.
 *
 * Pattern lifted from UserEditDrawer in settings; tuned for the
 * Operations team workflow.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useAllConnections,
  getConnectionIdentity,
  type IntegrationConnection,
} from "@/data/integrations";
import {
  getLineRule,
  setLineRule,
  emptyRule,
  mayAccessLine,
  type LineAccessRule,
  type LineAccessMode,
} from "@/data/line-access";
import { summarizeAccess } from "./accessSummary";
import {
  createUser,
  deleteUser,
  patchUser,
  usersData,
  getContactMethods,
  normalizeContactMethods,
  deriveContactMirrors,
  isValidContactMethod,
  type EntityScope,
  type OperatorBrand,
  type User,
} from "@/data/users";
import { diffUserAgainstSeed } from "@/logic/operations/diffUserAgainstSeed";
import {
  getAccessRule,
  emptyAccessRule,
  setAccessRule,
  useAccessRule,
  type OperatorAccessRule,
  type CostMode,
} from "@/data/access-control";
import { ContactMethodsEditor } from "@/ui/shared/ContactMethodsEditor";
import {
  createPersona,
  deletePersona,
  patchPersona,
  emptyPersona,
  type Persona,
  personas as seedPersonas,
} from "@/data/personas";
import { getRole, applyRoleDefaults, useAllRoles } from "@/data/roles";
import { getCountryCalendar } from "@/data/country-calendars";
import { useToast } from "@/ui/Toast";
import { entityColors } from "@/ui/tokens";
import { AvatarUploadField } from "@/ui/shared/AvatarUploadField";
import type { OperatorInviteState } from "@/lib/auth/teamStatus";
import { suggestUsername, validateUsername } from "@/lib/auth/username";
import { useOfficialMode } from "@/lib/mode";
import { supabase } from "@/lib/supabase/client";
import { useTeamLanguagePrefs } from "@/lib/lang/useTeamLanguagePrefs";
import { LanguageBadges } from "@/ui/shared/LanguageBadges";

const ENTITY_OPTIONS: Array<{ value: EntityScope; label: string }> = [
  { value: "br", label: "BR — SampleTradingCo" },
  { value: "oj", label: "OJ — SampleJewelryCo" },
  { value: "gd", label: "GD — SampleRetailCo" },
];

/* OJ brand tags for the Brands access layer. Colours match the brand profiles
   (AA purple, AJ pink, HD slate-pending). These are tags INSIDE SampleJewelryCo —
   only meaningful when OJ is in the person's Companies scope. */
const BRAND_OPTIONS: Array<{ value: OperatorBrand; label: string; hex: string }> = [
  { value: "AA", label: "AA — Antwerp Ateliers", hex: "#8b5cf6" },
  { value: "AJ", label: "AJ — Ajediam", hex: "#ec4899" },
  { value: "HD", label: "HD — Hartenstein", hex: "#64748b" },
];

/* Cost-visibility tiers (src/data/access-control.ts CostMode). Carried on the
   access rule today; masking on Documents lands in a later slice — the card SETS
   it and marks it "not enforced yet". */
const COST_MODE_OPTIONS: Array<{ value: CostMode; label: string; hint: string }> = [
  { value: "full", label: "Full", hint: "True buying price + margin." },
  {
    value: "company-markup",
    label: "Protected",
    hint: "A working floor (cost + company markup) — hides the real buy price + true margin.",
  },
  { value: "none", label: "Sales only", hint: "Selling prices only — no cost at all." },
];

/* Hard-coded fallback. Real list comes from `useAllRoles()` so new
 *  roles added via Settings → Roles surface here too. Kept as a
 *  back-stop for SSR / pre-mount renders. */
const ROLE_OPTIONS_FALLBACK = [
  "owner",
  "seller",
  "atelier",
  "designer",
  "support",
  "accounting",
];

const ACCESS_TIER_OPTIONS: Array<{
  value: User["accessTier"];
  label: string;
  description: string;
}> = [
  {
    value: "super-admin",
    label: "Super admin",
    description: "Every flag on. Can administer everything.",
  },
  {
    value: "admin",
    label: "Admin",
    description: "Manage Team, Roles, Stations. No Cockpit by default.",
  },
  {
    value: "normal-user",
    label: "Normal user",
    description: "Uses the app. No admin surfaces.",
  },
];

const COLOR_PRESETS = [
  "#10b981",
  "#3b82f6",
  "#f97316",
  "#8b5cf6",
  "#ec4899",
  "#64748b",
  "#06b6d4",
  "#d946ef",
  "#f59e0b",
  "#14b8a6",
  "#6366f1",
];

function emptyUser(): User {
  return {
    id: "",
    name: "",
    initials: "",
    email: "",
    whatsappNumber: "",
    contactMethods: [],
    avatarColor: COLOR_PRESETS[7],
    role: "seller",
    accessTier: "normal-user",
    title: "",
    hasOwnSellerLine: false,
    ownSellerLineId: null,
    allowOutboundMessaging: true,
    entityScope: ["br"],
    canSeeClientTrack: true,
    canSeeInternalTrack: true,
    canPostClientTrack: true,
    canPostInternalTrack: true,
    canRelease: false,
    canUsePins: false,
    canRunPayroll: false,
    canViewCockpit: false,
    canViewOperations: false,
    canCancelProduction: false,
    active: true,
  };
}

function deriveInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function deriveId(name: string, prefix: string, existingIds: Set<string>): string {
  const base =
    prefix +
    name.trim().toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, "");
  if (!existingIds.has(base)) return base;
  let i = 2;
  while (existingIds.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** Deep-copy an access rule so the editor's draft never mutates the shared
 *  live-cache / seed objects (their arrays are shared by reference otherwise). */
function cloneAccessRule(r: OperatorAccessRule): OperatorAccessRule {
  return {
    ...r,
    entities: [...r.entities],
    brands: [...r.brands],
    purposes: [...r.purposes],
    allowIds: [...r.allowIds],
    denyIds: [...r.denyIds],
  };
}

export type EditPersonMode =
  | { kind: "add" }
  | { kind: "edit"; user: User; persona: Persona };

type Props = {
  open: boolean;
  mode: EditPersonMode | null;
  onClose: () => void;
};

/** Read one operator's authoritative login/invite state from the server.
 *  Returns null on a load failure, or a synthetic "none" state when the
 *  operator has no auth account yet. */
async function fetchOperatorState(
  operatorId: string,
): Promise<OperatorInviteState | null> {
  try {
    const res = await fetch("/api/team/status", { cache: "no-store" });
    const json = (await res.json()) as {
      ok: boolean;
      operators?: OperatorInviteState[];
    };
    if (!json.ok) return null;
    return (
      json.operators?.find((o) => o.operatorId === operatorId) ?? {
        operatorId,
        loginEmail: null,
        state: "none",
        mustOnboard: false,
        banned: false,
        lastSignInAt: null,
      }
    );
  } catch {
    return null;
  }
}

/** One of the auth accounts a person might sign in with. Only ever more than
 *  one for the few operators who own several (Ben owns three). */
type UsernameCandidate = { authUserId: string; email: string | null; username: string | null };

type OperatorUsername = {
  username: string | null;
  /** none = no account yet · linked = exactly one · ambiguous = pick below. */
  accountState: "none" | "linked" | "ambiguous";
  candidates: UsernameCandidate[];
};

const NO_USERNAME: OperatorUsername = {
  username: null,
  accountState: "none",
  candidates: [],
};

/** The username this operator can sign in with. Admin-gated route — a non-admin
 *  simply gets nothing back, and the field stays empty rather than lying. */
async function fetchOperatorUsername(operatorId: string): Promise<OperatorUsername> {
  try {
    const res = await fetch(
      `/api/team/username?operatorId=${encodeURIComponent(operatorId)}`,
      { cache: "no-store" },
    );
    const json = (await res.json()) as {
      ok: boolean;
      username?: string | null;
      accountState?: OperatorUsername["accountState"];
      candidates?: UsernameCandidate[];
    };
    if (!json.ok) return NO_USERNAME;
    return {
      username: json.username ?? null,
      accountState: json.accountState ?? "none",
      candidates: json.candidates ?? [],
    };
  } catch {
    return NO_USERNAME;
  }
}

export function EditPersonDrawer({ open, mode, onClose }: Props) {
  const teamLangs = useTeamLanguagePrefs();
  const toast = useToast();
  const [userDraft, setUserDraft] = useState<User>(emptyUser());
  const [personaDraft, setPersonaDraft] = useState<Persona>(emptyPersona());
  const [confirmDelete, setConfirmDelete] = useState(false);

  /* Per-WhatsApp-line access (src/data/line-access.ts) — edited separately from
     the User record (it's a richer rule, kept out of the User shape). Seeded from
     the person's current rule on open; persisted on Save only if it changed. */
  const [lineDraft, setLineDraft] = useState<LineAccessRule>(() => emptyRule(""));
  const initialLineKeyRef = useRef<string>("");
  const allConnections = useAllConnections();

  /* Live login / invite state for this operator. Operations -> Team is the
     ONLY place a SPRKS login is created (public sign-up is removed); the
     invite goes through /api/team/invite. */
  const [inviteState, setInviteState] =
    useState<null | "loading" | "error" | OperatorInviteState>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);

  /* The short handle this person may sign in with INSTEAD of their email
     (src/docs/briefs/username-or-email-login.md). Admin-issued here and
     nowhere else. `savedUsername` is what the server confirmed — the field
     below is a draft until Save writes it, and the two are shown apart so an
     unsaved edit can never read as a live login. */
  const [username, setUsername] = useState("");
  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  const [usernameNote, setUsernameNote] = useState<string | null>(null);
  const [usernameBusy, setUsernameBusy] = useState(false);
  /* Several accounts can claim one person (Ben has three: his real login plus
     two verification accounts). A username is a credential, so which account it
     lands on is the admin's explicit pick — never the server's guess. */
  const [usernameAccounts, setUsernameAccounts] = useState<UsernameCandidate[]>([]);
  const [pickedAccount, setPickedAccount] = useState("");

  /* The VIEWER's own dual-book mode. The red-access layer below exists ONLY
     inside red mode: in the official (blue) view it does not render, leaves no
     gap or hint, and never even fetches — the private book must be invisible to
     anyone looking at the official one, including the admins who manage it. */
  const viewerInRed = !useOfficialMode();

  /* Red (private-book) access grant, PER ENTITY — SERVER-trusted
     (profiles.red_entities via /api/team/red-access), unlike the seed-backed
     flags below. Seeded from the live grant when a red-mode viewer opens the
     drawer; persisted on Save. Per-entity, not all-or-nothing: Dima holds only
     OJ, Laurent only GD. */
  const [redEntities, setRedEntities] = useState<string[]>([]);
  /* Which companies the SIGNED-IN admin may actually change — their own red
     grant, from the route. A tick is only ever offered where a tick would
     really save; anything the person holds outside it is reported, not editable
     (a GD-only admin cannot hand out or revoke BR/OJ red). */
  const [redManageable, setRedManageable] = useState<string[]>([]);
  /* The entities granted when the drawer opened — compared against the checked
     set on Save, so an untouched drawer never writes, and changing a person's
     companies re-syncs the grant to the new scope. */
  const redInitialRef = useRef<string[]>([]);
  const [redLoading, setRedLoading] = useState(false);
  /* True once THIS target's live grant has been read. Save refuses to POST while
     it is false, so switching people can never write the previous person's grant
     onto the new one, and an early save can never revoke a grant it hasn't seen. */
  const redSeededRef = useRef(false);
  /* Server says the stored state is internally wrong (sibling logins disagree,
     or a deny-listed AI account holds a stale grant) — Save then POSTs even
     with nothing visibly changed, because that write is what repairs it. */
  const redNeedsRepairRef = useRef(false);
  /* Why the grant couldn't be read, if it couldn't. "denied" = the route
     refused (in red mode but not a team admin — they may look at the private
     book without handing it out); "error" = the read failed. Either way a plain
     line replaces the ticks, which would otherwise save nothing (placebo). */
  const [redBlock, setRedBlock] = useState<null | "denied" | "error">(null);

  /* Whole-app access RULE (src/data/access-control.ts) — the cost-visibility +
     view-vs-act capability layer, edited separately from the User record (a
     richer rule with its own Supabase table). useAccessRule TRIGGERS hydration
     of the live rule from the DB (and is reactive), so getAccessRule returns the
     AUTHORITATIVE row before we seed the draft — never a stale seed we'd then
     overwrite. Re-seeded from the hydrated rule until the admin edits it. */
  const editUserId = mode && mode.kind === "edit" ? mode.user.id : undefined;
  const savedAccessRule = useAccessRule(editUserId);
  /* A STABLE content key for the rule. getAccessRule returns a fresh object every
     call on the localStorage path (JSON.parse), so depending on savedAccessRule's
     identity in the re-seed effect would re-fire it on every render → setState →
     infinite loop. Keying on the stringified content makes the effect fire only
     when the rule's CONTENT actually changes. */
  const savedAccessKey = savedAccessRule ? JSON.stringify(savedAccessRule) : "";
  const [accessDraft, setAccessDraft] = useState<OperatorAccessRule>(() =>
    emptyAccessRule(""),
  );
  const initialAccessKeyRef = useRef<string>("");
  const accessDirtyRef = useRef(false);

  /* Edit-mode "apply role defaults" offer. Picking a role on an EXISTING person
     never silently rewrites their access — it sets this pending role so the card
     surfaces an explicit Apply / Not-now banner. Add mode pre-fills instead. */
  const [pendingRoleDefaults, setPendingRoleDefaults] = useState<string | null>(
    null,
  );

  /* Live role list (incl. custom roles added in Roles) — so a role created or
     renamed in RoleTypesPanel is selectable here, and its edited defaults flow
     through the Apply-defaults offer. Falls back to the seed five pre-mount. */
  const allRoles = useAllRoles();

  /* Reset drafts whenever the drawer opens / mode changes. */
  useEffect(() => {
    if (!open || !mode) return;
    setConfirmDelete(false);
    setPendingRoleDefaults(null);
    accessDirtyRef.current = false;
    if (mode.kind === "add") {
      /* Seed from emptyUser() then overlay the default role's template (shared
         applyRoleDefaults — same helper the edit-mode offer uses, so the two can
         never drift), so a fresh form already reflects "this is what a Sales
         person looks like" instead of an arbitrary blank shell. */
      const blank = emptyUser();
      setUserDraft(applyRoleDefaults(blank, getRole(blank.role)?.defaults));
      setPersonaDraft(emptyPersona());
      /* Add mode: no operator id until saved → line + access rules are set after
         the first save (those sections only render in edit mode). */
      setLineDraft(emptyRule(""));
      initialLineKeyRef.current = "";
      const blankAccess = emptyAccessRule("");
      setAccessDraft(blankAccess);
      initialAccessKeyRef.current = JSON.stringify(blankAccess);
    } else {
      setUserDraft({
        ...mode.user,
        entityScope: [...mode.user.entityScope],
        brandScope: mode.user.brandScope ? [...mode.user.brandScope] : undefined,
        /* Hydrate the editable list — legacy rows synthesize one from their
           flat email + whatsappNumber so there's always something to edit. */
        contactMethods: getContactMethods(mode.user),
      });
      setPersonaDraft({
        ...mode.persona,
        channels: [...mode.persona.channels],
        devices: [...mode.persona.devices],
        languages: [...mode.persona.languages],
        openQuestions: [...mode.persona.openQuestions],
      });
      const r = getLineRule(mode.user.id) ?? emptyRule(mode.user.id);
      setLineDraft(r);
      initialLineKeyRef.current = JSON.stringify(r);
      /* Seed the access rule from the current best-known value (may be the seed
         / localStorage mirror pre-hydration); the re-seed effect below replaces
         it with the authoritative DB row once useAccessRule hydrates, as long as
         the admin hasn't started editing. cloneAccessRule deep-copies so edits
         never mutate the shared cache. */
      const ar = cloneAccessRule(
        getAccessRule(mode.user.id) ?? emptyAccessRule(mode.user.id),
      );
      setAccessDraft(ar);
      initialAccessKeyRef.current = JSON.stringify(ar);
    }
  }, [open, mode]);

  /* Re-seed the access draft from the AUTHORITATIVE rule once useAccessRule
     hydrates it from the DB — but only while the admin hasn't touched the
     cost/act controls (accessDirtyRef), so we never stomp on in-progress edits.
     This is the Codex-flagged fix: getAccessRule can be stale on a cold device
     until hydration lands, and seeding-then-overwriting would clobber a seeded
     operator's real scope/ownership. */
  useEffect(() => {
    if (!open || !mode || mode.kind !== "edit") return;
    if (accessDirtyRef.current) return;
    const ar = cloneAccessRule(
      savedAccessRule ?? emptyAccessRule(mode.user.id),
    );
    setAccessDraft(ar);
    initialAccessKeyRef.current = JSON.stringify(ar);
    /* Depend on the stable content key, NOT savedAccessRule's identity (which
       churns every render on the localStorage path → infinite loop). */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, savedAccessKey]);

  /* Load this operator's live login / invite state on open (edit mode only —
     add mode has no operator id until saved). */
  useEffect(() => {
    if (!open || !mode || mode.kind !== "edit") {
      setInviteState(null);
      setLoginEmail("");
      setUsername("");
      setSavedUsername(null);
      setUsernameNote(null);
      setUsernameAccounts([]);
      setPickedAccount("");
      return;
    }
    const operatorId = mode.user.id;
    let cancelled = false;
    setInviteState("loading");
    setUsernameNote(null);
    (async () => {
      const s = await fetchOperatorState(operatorId);
      if (cancelled) return;
      setInviteState(s ?? "error");
      setLoginEmail(s?.loginEmail ?? "");
      const live = await fetchOperatorUsername(operatorId);
      if (cancelled) return;
      setSavedUsername(live.username);
      setUsernameAccounts(live.candidates);
      setPickedAccount("");
      /* Only ever pre-fill with what is really stored. An untouched drawer
         showing a *suggestion* in the box invites a save that hands out a
         login handle nobody chose — and two people can share a name, so a
         name-derived handle is a guess until it's confirmed unique. The
         suggestion is offered as a button instead. */
      setUsername(live.username ?? "");
    })();
    return () => {
      cancelled = true;
    };
  }, [open, mode]);

  /* Seed the per-entity red checkboxes from the live grant (edit mode only) so
     they show the real state — never default to off and silently revoke on
     save. Gated on `viewerInRed`: in the official view this request is never
     sent, so the network tab of a blue-mode session shows no trace of a private
     book. */
  useEffect(() => {
    if (!open || !mode || mode.kind !== "edit" || !viewerInRed) {
      setRedEntities([]);
      setRedManageable([]);
      setRedBlock(null);
      redInitialRef.current = [];
      redSeededRef.current = false;
      redNeedsRepairRef.current = false;
      return;
    }
    const operatorId = mode.user.id;
    let cancelled = false;
    /* Clear the PREVIOUS target's grant before this one's read starts. Without
       this, switching from person A to person B left A's entities and a true
       seeded flag in place, and a Save during B's in-flight read would have
       written A's grant onto B. */
    setRedEntities([]);
    setRedManageable([]);
    redInitialRef.current = [];
    redSeededRef.current = false;
    redNeedsRepairRef.current = false;
    setRedLoading(true);
    setRedBlock(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/team/red-access?operatorId=${encodeURIComponent(operatorId)}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as {
          ok: boolean;
          entities?: string[];
          manageable?: string[];
          needsRepair?: boolean;
        };
        if (cancelled) return;
        const ents = json.ok && Array.isArray(json.entities) ? json.entities : [];
        setRedEntities(ents);
        setRedManageable(
          json.ok && Array.isArray(json.manageable) ? json.manageable : [],
        );
        setRedBlock(json.ok ? null : res.status === 403 ? "denied" : "error");
        redInitialRef.current = ents;
        redSeededRef.current = json.ok;
        redNeedsRepairRef.current = json.ok && json.needsRepair === true;
      } catch {
        if (!cancelled) {
          setRedEntities([]);
          setRedManageable([]);
          setRedBlock("error");
          redInitialRef.current = [];
          redSeededRef.current = false;
        }
      } finally {
        if (!cancelled) setRedLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, mode, viewerInRed]);

  async function handleSendInvite() {
    if (!mode || mode.kind !== "edit") return;
    const email = loginEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.show("Enter a valid login email first.");
      return;
    }
    setInviteBusy(true);
    try {
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operatorId: mode.user.id, email }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        state?: "invited" | "exists";
        error?: string;
      };
      if (!json.ok) {
        toast.show(
          json.error === "not_admin"
            ? "Only an admin can send invites."
            : json.error === "email_belongs_to_another_operator"
              ? "That email already belongs to another teammate."
              : `Invite failed: ${json.error ?? "unknown"}`,
        );
        return;
      }
      toast.show(
        json.state === "exists"
          ? `${mode.user.name} already has an account — linked. They can use “Forgot password”.`
          : `Invite sent to ${email}.`,
      );
      /* Re-read the authoritative state rather than guessing: the server's
         "exists" branch can be either already-active OR invited-not-signed-in. */
      const refreshed = await fetchOperatorState(mode.user.id);
      if (refreshed) {
        setInviteState(refreshed);
        setLoginEmail(refreshed.loginEmail ?? "");
      }
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setInviteBusy(false);
    }
  }

  /* Issue or change the sign-in username. The database is the judge of
     availability (its primary key covers live, retired and orphaned names), so
     this reports what the server decided rather than pre-deciding. */
  async function handleSaveUsername() {
    if (!mode || mode.kind !== "edit") return;
    const wanted = username.trim().toLowerCase();
    const local = validateUsername(wanted);
    if (!local.ok) {
      setUsernameNote(local.message);
      return;
    }
    if (local.username === savedUsername) {
      setUsernameNote("That's already their username.");
      return;
    }
    if (usernameAccounts.length > 1 && !pickedAccount) {
      setUsernameNote("Pick which of their accounts this username signs into.");
      return;
    }
    setUsernameBusy(true);
    setUsernameNote(null);
    try {
      const res = await fetch("/api/team/username", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operatorId: mode.user.id,
          username: local.username,
          ...(pickedAccount ? { authUserId: pickedAccount } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        username?: string;
        error?: string;
        message?: string;
      };
      if (!json.ok) {
        setUsernameNote(
          json.error === "not_admin"
            ? "Only an admin can set a username."
            : json.error === "taken"
              ? "That username is already in use."
              : json.error === "account_none"
                ? "Send them a login invite first — a username needs an account."
                : json.error === "account_ambiguous"
                  ? "Pick which of their accounts this username signs into."
                  : json.error === "account_mismatch"
                    ? "That account doesn't belong to this person."
                    : (json.message ?? "Couldn't save that username."),
        );
        return;
      }
      const wasChange = !!savedUsername;
      setSavedUsername(json.username ?? local.username);
      setUsername(json.username ?? local.username);
      toast.show(
        wasChange
          ? `${mode.user.name} now signs in as ${json.username}. The old one is retired for good.`
          : `${mode.user.name} can now sign in as ${json.username}.`,
      );
    } catch (e) {
      setUsernameNote((e as Error).message);
    } finally {
      setUsernameBusy(false);
    }
  }

  /* Resend invite / reset password — both send a recovery email (GoTrue mailer)
     that lands on /set-password. Existence-safe; client-side anon call. */
  async function handleResetEmail() {
    if (!mode || mode.kind !== "edit") return;
    const email = loginEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.show("No login email on file yet.");
      return;
    }
    setInviteBusy(true);
    try {
      const { error } = await supabase().auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/set-password`,
      });
      if (error) {
        toast.show(error.message || "Couldn't send the reset link — try again.");
        return;
      }
      toast.show(`A set-password link is on its way to ${email}.`);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setInviteBusy(false);
    }
  }

  /* Admin helpdesk actions on the auth account (re-onboard / revoke / restore). */
  async function handleAccountAction(action: "reonboard" | "deactivate" | "reactivate") {
    if (!mode || mode.kind !== "edit") return;
    setInviteBusy(true);
    try {
      const res = await fetch("/api/team/account-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operatorId: mode.user.id, action }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        toast.show(
          json.error === "not_admin"
            ? "Only an admin can do that."
            : `Couldn’t ${action}: ${json.error ?? "unknown"}`,
        );
        return;
      }
      toast.show(
        action === "reonboard"
          ? `${mode.user.name} will be walked through setup again on next sign-in.`
          : action === "deactivate"
            ? `${mode.user.name}’s login is revoked.`
            : `${mode.user.name}’s login is restored.`,
      );
      const refreshed = await fetchOperatorState(mode.user.id);
      if (refreshed) setInviteState(refreshed);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setInviteBusy(false);
    }
  }

  /* Esc closes (unless confirm-delete is open). */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (confirmDelete) setConfirmDelete(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirmDelete, onClose]);

  /* WhatsApp lines within the edited person's entity scope — the candidates for
     their line access. Branded OJ lines carry entity 'oj', so an OJ-scoped person
     sees AA/AJ/HD lines too. Declared BEFORE the early return so the hook order is
     identical whether the drawer renders open or closed — TeamTab keeps the drawer
     mounted while closed, so a hook after the early return would change the hook
     count on open and crash React ("rendered more hooks than previous render"). */
  const waLinesInScope = useMemo(
    () =>
      allConnections.filter(
        (c) =>
          c.catalogId === "whatsapp" &&
          c.entityId != null &&
          userDraft.entityScope.includes(c.entityId as EntityScope),
      ),
    [allConnections, userDraft.entityScope],
  );

  if (!open || !mode) return null;

  const isAdd = mode.kind === "add";

  function toggleEntity(e: EntityScope) {
    setUserDraft((d) => {
      const has = d.entityScope.includes(e);
      return {
        ...d,
        entityScope: has
          ? d.entityScope.filter((x) => x !== e)
          : [...d.entityScope, e],
      };
    });
  }

  /* Brands layer (User.brandScope). Empty/undefined = every OJ brand (default-
     open); a non-empty list narrows. Toggling the last one back off returns to
     undefined so "all brands" is the clean stored state, not an empty array. */
  function toggleBrand(b: OperatorBrand) {
    setUserDraft((d) => {
      const cur = d.brandScope ?? [];
      const next = cur.includes(b)
        ? cur.filter((x) => x !== b)
        : [...cur, b];
      return { ...d, brandScope: next.length > 0 ? next : undefined };
    });
  }

  /* Private-book layer (profiles.red_entities) — one checkbox per company the
     person is scoped to, so a grant can be narrow (Dima: OJ only). Nothing is
     written until Save. */
  function toggleRedEntity(e: EntityScope) {
    if (redLoading || !redManageable.includes(e)) return;
    setRedEntities((cur) =>
      cur.includes(e) ? cur.filter((x) => x !== e) : [...cur, e],
    );
  }
  /* The companies a tick is offered for: inside the PERSON's own scope and inside
     the SIGNED-IN admin's own grant. Anything the person holds beyond that is
     shown as a read-only line — never a control that wouldn't save. */
  const redOffered = ENTITY_OPTIONS.filter(
    (e) =>
      userDraft.entityScope.includes(e.value) && redManageable.includes(e.value),
  );
  const redBeyondReach = redEntities.filter((e) => !redManageable.includes(e));

  /* Cost-visibility + view-vs-act live on the access RULE, not the User record.
     Mark the draft dirty so the hydrate re-seed effect stops overwriting it. */
  function setCostMode(m: CostMode) {
    accessDirtyRef.current = true;
    setAccessDraft((r) => ({ ...r, costMode: m }));
  }
  function setCanAct(v: boolean) {
    accessDirtyRef.current = true;
    setAccessDraft((r) => ({ ...r, canAct: v }));
  }

  /* Role-as-dial (edit mode): apply the pending role's template to the draft —
     an explicit, non-silent action the admin opted into via the offer banner.
     Per-person edits made afterwards still win (this just fills the card). */
  function applyPendingRoleDefaults() {
    if (!pendingRoleDefaults) return;
    const def = getRole(pendingRoleDefaults)?.defaults;
    setUserDraft((d) => applyRoleDefaults(d, def));
    setPendingRoleDefaults(null);
  }

  async function handleSave() {
    const name = userDraft.name.trim();
    if (!name) {
      toast.show("Name is required.");
      return;
    }
    if (userDraft.entityScope.length === 0) {
      toast.show("At least one entity must be selected.");
      return;
    }
    const rawMethods = userDraft.contactMethods ?? [];
    if (rawMethods.some((m) => !isValidContactMethod(m))) {
      toast.show("Fix the highlighted phone or email before saving.");
      return;
    }
    const initials = userDraft.initials.trim() || deriveInitials(name);
    /* Normalise the contact list (drop blanks, one default + ≤1 backup per
       kind) and recompute the flat email / whatsappNumber mirrors from it so
       every consumer that reads user.email / user.whatsappNumber gets the
       default. */
    const contactMethods = normalizeContactMethods(rawMethods);
    const { email, whatsappNumber } = deriveContactMirrors(contactMethods);

    if (isAdd) {
      /* Derive paired user + persona ids from the same name slug. */
      const existingUserIds = new Set([
        ...usersData.map((u) => u.id),
        // (created users are caught by createUser's own collision check)
      ]);
      const userId =
        userDraft.id.trim() || deriveId(name, "u-", existingUserIds);
      const existingPersonaIds = new Set(seedPersonas.map((p) => p.id));
      const personaId =
        personaDraft.id.trim() || deriveId(name, "", existingPersonaIds);

      try {
        createUser({
          ...userDraft,
          id: userId,
          name,
          initials,
          contactMethods,
          email,
          whatsappNumber,
        });
        createPersona({
          ...personaDraft,
          id: personaId,
          displayName: name,
          userId: userId,
          entityScope: [...userDraft.entityScope],
          primaryEntity: userDraft.entityScope[0] ?? "br",
          lastUpdated: new Date().toISOString().slice(0, 10),
          dossierStatus: personaDraft.oneLineWho.trim() ? "draft" : "stub",
        });
        toast.show(`${name} added to the team.`);
        onClose();
      } catch (err) {
        toast.show((err as Error).message);
      }
      return;
    }

    /* Edit mode */
    const targetUserId = (mode as { kind: "edit"; user: User }).user.id;
    const targetPersonaId = (mode as { kind: "edit"; persona: Persona }).persona.id;

    /* User patch — for seed users diff vs seed; for created users overwrite whole.
       We rely on patchUser to do the right thing per-id. */
    const seedUser = usersData.find((u) => u.id === targetUserId);
    if (seedUser) {
      const clean: User = {
        ...userDraft,
        name,
        initials,
        contactMethods,
        email,
        whatsappNumber,
      };
      /* The seed-vs-draft diff lives in the pure, unit-tested
         diffUserAgainstSeed — including the contactMethods value-compare that
         avoids freezing an override on every save (normalizeContactMethods
         returns fresh objects, so a reference compare would mark an untouched
         list changed and shadow later seed corrections) and the non-empty-mirror
         guard (a blanked row never wipes a stored primary). */
      patchUser(targetUserId, diffUserAgainstSeed(clean, seedUser));
    } else {
      patchUser(targetUserId, {
        ...userDraft,
        name,
        initials,
        contactMethods,
        email,
        whatsappNumber,
      });
    }

    patchPersona(targetPersonaId, {
      ...personaDraft,
      displayName: name,
      entityScope: [...userDraft.entityScope],
      primaryEntity: userDraft.entityScope[0] ?? personaDraft.primaryEntity,
      lastUpdated: new Date().toISOString().slice(0, 10),
    });

    /* Persist per-line access if the admin changed it (separate store; the
       Messaging-lines section only renders in edit mode, so targetUserId is the
       stable operator id here). Awaited + server-first: if the DB rejects it
       (RLS today only lets u-ben write, or offline), surface that and keep the
       drawer open — never report a saved restriction that did not persist. */
    const nextLineRule: LineAccessRule = { ...lineDraft, operatorId: targetUserId };
    if (JSON.stringify(nextLineRule) !== initialLineKeyRef.current) {
      try {
        await setLineRule(nextLineRule);
      } catch (err) {
        toast.show(
          `Saved ${name}, but the messaging-line change didn't stick — ${
            (err as Error).message || "the server rejected it"
          }. Try again.`,
          "error",
        );
        return;
      }
    }

    /* Persist the access RULE (cost-visibility + view-vs-act) if the admin
       changed it. Server-first + awaited — same honesty contract as the line
       rule above: a rejected write (RLS today only lets u-ben write
       operator_access, or offline) surfaces and keeps the drawer open. We write
       the WHOLE rule seeded from the authoritative row, so the operator's
       scope / ownership (set elsewhere) are preserved untouched. */
    const nextAccessRule: OperatorAccessRule = {
      ...accessDraft,
      operatorId: targetUserId,
    };
    if (JSON.stringify(nextAccessRule) !== initialAccessKeyRef.current) {
      try {
        await setAccessRule(nextAccessRule);
      } catch (err) {
        toast.show(
          `Saved ${name}, but the cost / can-act change didn't stick — ${
            (err as Error).message || "the server rejected it"
          }. Try again.`,
          "error",
        );
        return;
      }
    }
    /* Persist the red-access grant if the admin changed it. SERVER-trusted
       (profiles.red_entities) — the checked entities are granted, an empty set
       revokes. Server-first + awaited, same honesty contract as the rules
       above: a rejected write surfaces and keeps the drawer open.

       Three hard guards, because a wrong write here silently takes away
       someone's private book: the section must have RENDERED (red mode), THIS
       person's live grant must have been READ (redSeededRef, reset on every
       target change), and the read must not still be in flight. A blue-mode
       save, or a save fired before the read answered, leaves the grant
       untouched.

       Only companies this admin may change are posted — the server preserves
       whatever the person holds outside that, and refuses a request naming a
       company the caller doesn't hold. The set is also intersected with the
       person's own Companies scope, so a company removed above drops its red
       grant with it. */
    const desiredRed = redEntities.filter(
      (e) =>
        redManageable.includes(e) &&
        userDraft.entityScope.includes(e as EntityScope),
    );
    const initialManaged = redInitialRef.current.filter((e) =>
      redManageable.includes(e),
    );
    const sameRed =
      desiredRed.length === initialManaged.length &&
      [...desiredRed].sort().join(",") === [...initialManaged].sort().join(",");
    if (
      viewerInRed &&
      !redLoading &&
      redSeededRef.current &&
      (!sameRed || redNeedsRepairRef.current)
    ) {
      try {
        const res = await fetch("/api/team/red-access", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operatorId: targetUserId, entities: desiredRed }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          error?: string;
          entities?: string[];
        };
        if (!json.ok) {
          toast.show(
            `Saved ${name}, but the red-access change didn't stick — ${
              json.error === "not_admin" ? "admin only" : json.error ?? "rejected"
            }. Try again.`,
            "error",
          );
          return;
        }
        /* Record the grant the SERVER settled on — it includes any company the
           person holds outside this admin's reach, which the write preserved. */
        redInitialRef.current = Array.isArray(json.entities)
          ? json.entities
          : desiredRed;
        redNeedsRepairRef.current = false;
      } catch (err) {
        toast.show(
          `Saved ${name}, but the red-access change didn't stick — ${
            (err as Error).message || "the server rejected it"
          }. Try again.`,
          "error",
        );
        return;
      }
    }

    toast.show(`${name} saved.`);
    onClose();
  }

  function handleDelete() {
    if (!mode || mode.kind !== "edit") return;
    const targetUserId = mode.user.id;
    const targetPersonaId = mode.persona.id;
    deleteUser(targetUserId);
    deletePersona(targetPersonaId);
    toast.show(`${mode.user.name} removed from the team.`);
    onClose();
  }

  const setLineMode = (m: LineAccessMode) =>
    setLineDraft((d) => {
      if (m === d.mode) return d;
      if (m === "restricted") {
        const fresh =
          d.entities.length === 0 &&
          d.brands.length === 0 &&
          d.purposes.length === 0 &&
          d.allowIds.length === 0 &&
          d.denyIds.length === 0;
        /* All → Specific starts from their CURRENT access (every line in their
           entity scope checked) so toggling is a restriction-down, never a
           surprise blackout. */
        return fresh
          ? { ...d, mode: "restricted", entities: userDraft.entityScope }
          : { ...d, mode: "restricted" };
      }
      return { ...d, mode: "all" };
    });

  /* Toggle one line: store only the DEVIATION from the rule (allow a
     non-matching line, deny a rule-matched line) so the rule stays the durable
     intent and overrides stay minimal. */
  const toggleLine = (c: IntegrationConnection) =>
    setLineDraft((d) => {
      const checked = mayAccessLine(d, c);
      const ruleMatch = mayAccessLine({ ...d, allowIds: [], denyIds: [] }, c);
      let allowIds = d.allowIds.filter((x) => x !== c.id);
      let denyIds = d.denyIds.filter((x) => x !== c.id);
      const next = !checked;
      if (next && !ruleMatch) allowIds = [...allowIds, c.id];
      if (!next && ruleMatch) denyIds = [...denyIds, c.id];
      return { ...d, allowIds, denyIds };
    });

  /* Editable list helper — comma-separated input maps to / from string[]. */
  const csv = (arr: string[]) => arr.join(", ");
  const fromCsv = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

  return (
    <>
      {/* Scrim */}
      <div
        className="fixed inset-0 bg-black/30 z-40"
        onClick={onClose}
      />
      {/* Drawer */}
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[440px] max-w-[95vw] bg-white border-l border-gray-200 shadow-xl z-50 flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div className="text-[14px] font-semibold text-gray-900">
            {isAdd ? "Add team member" : `Edit ${mode.user.name}`}
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[18px] leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Body — scrollable */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* ACCESS AT A GLANCE — the four-layer summary of what this person can
              reach (Companies · Brands · Inboxes · Can do), derived from their
              real data. Edit mode only (needs a saved person). */}
          {!isAdd && (() => {
            const sum = summarizeAccess(userDraft, lineDraft);
            const rows: Array<{ k: string; label: string; value: string }> = [
              { k: "co", label: "Companies", value: sum.companies },
              { k: "br", label: "Brands", value: sum.brands },
              { k: "in", label: "Inboxes", value: sum.inboxes },
              { k: "ab", label: "Can do", value: sum.abilities },
            ];
            return (
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3.5 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
                  Access at a glance
                </div>
                <div className="space-y-1.5">
                  {rows.map((r) => (
                    <div key={r.k} className="flex items-start gap-2 text-[12px]">
                      <span className="w-[68px] shrink-0 text-gray-500">{r.label}</span>
                      <span className="flex-1 text-gray-800">{r.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
          {/* IDENTITY */}
          <Section title="Identity">
            <Field label="Name">
              <input
                type="text"
                value={userDraft.name}
                onChange={(e) =>
                  setUserDraft((d) => ({ ...d, name: e.target.value }))
                }
                className={inputCls}
              />
            </Field>
            <Field label="Title">
              <input
                type="text"
                value={userDraft.title}
                onChange={(e) =>
                  setUserDraft((d) => ({ ...d, title: e.target.value }))
                }
                className={inputCls}
              />
            </Field>
            <Field
              label="Role"
              hint={
                isAdd
                  ? "Functional role — what this person does day-to-day. Picking a role pre-fills the Access card below from its template (Settings → Roles → Access defaults). Fine-tune any layer afterwards."
                  : "Functional role — what this person does day-to-day. Picking a different role offers to apply its access template — it never rewrites access silently."
              }
            >
              <select
                value={userDraft.role}
                onChange={(e) => {
                  const newRole = e.target.value as User["role"];
                  /* ADD mode: pre-fill the card from the role template (no
                     existing access to disturb). EDIT mode: set the role but
                     OFFER its template via the banner below — never silently
                     rewrite an existing person's access. */
                  if (isAdd) {
                    setUserDraft((d) =>
                      applyRoleDefaults({ ...d, role: newRole }, getRole(newRole)?.defaults),
                    );
                  } else {
                    setUserDraft((d) => ({ ...d, role: newRole }));
                    setPendingRoleDefaults(
                      getRole(newRole)?.defaults ? newRole : null,
                    );
                  }
                }}
                className={inputCls}
              >
                {(allRoles.length > 0
                  ? allRoles.map((r) => ({ id: r.id, label: r.label }))
                  : ROLE_OPTIONS_FALLBACK.map((r) => ({ id: r, label: r }))
                ).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            {/* Role-as-dial offer — edit mode only, shown after picking a role
                that has a template. Explicit Apply / Not now (never silent). */}
            {!isAdd && pendingRoleDefaults && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 -mt-1">
                <div className="text-[11px] text-amber-800 leading-snug mb-1.5">
                  Apply the{" "}
                  <span className="font-semibold">
                    {getRole(pendingRoleDefaults).label}
                  </span>{" "}
                  access template to this person? It fills Companies, Brands and
                  Can-do below from the role&apos;s defaults — your manual tweaks
                  still win.
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={applyPendingRoleDefaults}
                    className="px-2.5 py-1 text-[11px] font-medium text-white bg-amber-600 hover:bg-amber-700 rounded"
                  >
                    Apply defaults
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingRoleDefaults(null)}
                    className="px-2.5 py-1 text-[11px] text-amber-700 hover:bg-amber-100 rounded"
                  >
                    Not now
                  </button>
                </div>
              </div>
            )}
            <Field
              label="Access tier"
              hint="System access — what this person can administer. Orthogonal to role."
            >
              <select
                value={userDraft.accessTier}
                onChange={(e) =>
                  setUserDraft((d) => ({
                    ...d,
                    accessTier: e.target.value as User["accessTier"],
                  }))
                }
                className={inputCls}
              >
                {ACCESS_TIER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} — {opt.description}
                  </option>
                ))}
              </select>
            </Field>
            {userDraft.id ? (
              <Field label="Photo">
                <AvatarUploadField
                  userId={userDraft.id}
                  initials={userDraft.initials || deriveInitials(userDraft.name)}
                  color={userDraft.avatarColor}
                  name={userDraft.name}
                />
              </Field>
            ) : (
              <Field label="Photo">
                <p className="text-[11px] text-gray-400">
                  Save this person first, then reopen to add a photo.
                </p>
              </Field>
            )}
            <Field label="Avatar color" hint="Fallback when no photo is set.">
              <div className="flex flex-wrap gap-1.5">
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() =>
                      setUserDraft((d) => ({ ...d, avatarColor: c }))
                    }
                    className={
                      "w-7 h-7 rounded-full transition-all " +
                      (userDraft.avatarColor === c
                        ? "ring-2 ring-offset-2 ring-gray-900"
                        : "hover:scale-110")
                    }
                    style={{ backgroundColor: c }}
                    aria-label={`Color ${c}`}
                  />
                ))}
              </div>
            </Field>
            <Field label="Status">
              <PermToggle
                label={userDraft.active ? "Active team member" : "Inactive"}
                value={userDraft.active}
                onChange={(v) => setUserDraft((d) => ({ ...d, active: v }))}
              />
            </Field>
          </Section>

          {/* CONTACT — labelled phones + emails, with default + emergency backup */}
          <Section title="Contact">
            <p className="text-[10px] text-gray-400 leading-snug -mt-1 mb-1">
              Several numbers/emails per person. The Default is the everyday one;
              the Backup is the emergency fallback. (The sign-in address is set
              under Login &amp; onboarding below.)
            </p>
            <ContactMethodsEditor
              value={userDraft.contactMethods ?? []}
              onChange={(next) =>
                setUserDraft((d) => ({ ...d, contactMethods: next }))
              }
            />
          </Section>

          {/* LOGIN & ONBOARDING — invite-only account provisioning */}
          <Section title="Login & onboarding">
            {isAdd ? (
              <p className="text-[11px] text-gray-400 leading-snug">
                Save this person first, then reopen to send them a login invite.
              </p>
            ) : (
              <>
                <InviteStateLine state={inviteState} />
                <Field
                  label="Login email"
                  hint="The address they sign in with (their real inbox — not necessarily their display email above)."
                >
                  <input
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    className={inputCls}
                    placeholder="redacted@example.invalid"
                    autoComplete="off"
                  />
                </Field>

                <Field
                  label="Username"
                  hint="A short name they can type instead of their email. Either one signs them in."
                >
                  {usernameAccounts.length > 1 && (
                    <select
                      value={pickedAccount}
                      onChange={(e) => {
                        setPickedAccount(e.target.value);
                        setUsernameNote(null);
                        const chosen = usernameAccounts.find(
                          (c) => c.authUserId === e.target.value,
                        );
                        setSavedUsername(chosen?.username ?? null);
                        setUsername(chosen?.username ?? "");
                      }}
                      className={inputCls + " mb-1.5"}
                    >
                      <option value="">Which account? …</option>
                      {usernameAccounts.map((c) => (
                        <option key={c.authUserId} value={c.authUserId}>
                          {c.email ?? c.authUserId}
                          {c.username ? ` — ${c.username}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setUsernameNote(null);
                      }}
                      className={inputCls}
                      placeholder={suggestUsername(mode.user.name) || "jun"}
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      onClick={handleSaveUsername}
                      disabled={usernameBusy || !username.trim()}
                      className="shrink-0 px-2.5 py-1.5 text-[12px] font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-md transition-colors disabled:opacity-50"
                    >
                      {usernameBusy ? "Saving…" : savedUsername ? "Change" : "Set"}
                    </button>
                  </div>
                </Field>
                {usernameNote && (
                  <p className="text-[10px] text-red-600 leading-snug -mt-1.5">
                    {usernameNote}
                  </p>
                )}
                {usernameAccounts.length > 1 && !pickedAccount && (
                  <p className="text-[10px] text-gray-400 leading-snug -mt-1.5">
                    {usernameAccounts.length} accounts sign in as this person — choose
                    which one gets the username.
                  </p>
                )}
                {savedUsername ? (
                  <p className="text-[10px] text-gray-400 leading-snug -mt-1.5">
                    Signs in as <span className="text-gray-600">{savedUsername}</span> or
                    their email. Changing it retires the old one for good — it is never
                    given to anyone else.
                  </p>
                ) : (
                  suggestUsername(mode.user.name) && (
                    <button
                      type="button"
                      onClick={() => {
                        setUsername(suggestUsername(mode.user.name));
                        setUsernameNote(null);
                      }}
                      className="text-[10px] text-gray-400 hover:text-gray-600 leading-snug -mt-1.5 text-left"
                    >
                      Suggest “{suggestUsername(mode.user.name)}”
                    </button>
                  )
                )}
                {(() => {
                  const a =
                    inviteState &&
                    inviteState !== "loading" &&
                    inviteState !== "error"
                      ? inviteState
                      : null;
                  /* No account yet → create + email. */
                  if (!a || a.state === "none") {
                    return (
                      <>
                        <button
                          type="button"
                          onClick={handleSendInvite}
                          disabled={inviteBusy || inviteState === "loading"}
                          className="w-full px-3 py-1.5 text-[12px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md transition-colors disabled:opacity-50"
                        >
                          {inviteBusy ? "Sending…" : "Send invite"}
                        </button>
                        <p className="text-[10px] text-gray-400 leading-snug">
                          Creates their account and emails them to set their own
                          password. First sign-in walks them through setup.
                        </p>
                      </>
                    );
                  }
                  /* Existing account → admin helpdesk actions. */
                  return (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={handleResetEmail}
                        disabled={inviteBusy}
                        className="w-full px-3 py-1.5 text-[12px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md transition-colors disabled:opacity-50"
                      >
                        {inviteBusy
                          ? "Working…"
                          : a.state === "invited"
                            ? "Re-send invite"
                            : "Send password reset"}
                      </button>
                      {a.state === "active" && (
                        <button
                          type="button"
                          onClick={() => handleAccountAction("reonboard")}
                          disabled={inviteBusy}
                          className="w-full px-3 py-1.5 text-[12px] font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-md transition-colors disabled:opacity-50"
                        >
                          Force first-run setup again
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handleAccountAction(a.banned ? "reactivate" : "deactivate")
                        }
                        disabled={inviteBusy}
                        className={
                          "w-full px-3 py-1.5 text-[12px] font-medium rounded-md border transition-colors disabled:opacity-50 " +
                          (a.banned
                            ? "text-emerald-700 bg-white border-emerald-300 hover:bg-emerald-50"
                            : "text-red-600 bg-white border-red-200 hover:bg-red-50")
                        }
                      >
                        {a.banned ? "Restore login access" : "Revoke login access"}
                      </button>
                      <p className="text-[10px] text-gray-400 leading-snug">
                        Resend/reset emails a fresh set-password link. Revoking blocks
                        sign-in but keeps their history.
                      </p>
                    </div>
                  );
                })()}
              </>
            )}
          </Section>

          {/* PERSONA */}
          <Section title="Persona">
            <Field label="One-line who">
              <textarea
                value={personaDraft.oneLineWho}
                onChange={(e) =>
                  setPersonaDraft((d) => ({ ...d, oneLineWho: e.target.value }))
                }
                rows={2}
                className={textareaCls}
                placeholder="What this person does in one sentence."
              />
            </Field>
            <Field
              label="Channels (comma-sep)"
              hint="For reference only — how this person prefers to be reached. Not wired to messaging."
            >
              <input
                type="text"
                value={csv(personaDraft.channels)}
                onChange={(e) =>
                  setPersonaDraft((d) => ({
                    ...d,
                    channels: fromCsv(e.target.value),
                  }))
                }
                className={inputCls}
                placeholder="WhatsApp, Email, Phone"
              />
            </Field>
            <Field
              label="Devices (comma-sep)"
              hint="For reference only — what this person works on."
            >
              <input
                type="text"
                value={csv(personaDraft.devices)}
                onChange={(e) =>
                  setPersonaDraft((d) => ({
                    ...d,
                    devices: fromCsv(e.target.value),
                  }))
                }
                className={inputCls}
                placeholder="Desktop (macOS), iPhone"
              />
            </Field>
            <Field label="Languages (comma-sep)">
              <input
                type="text"
                value={csv(personaDraft.languages)}
                onChange={(e) =>
                  setPersonaDraft((d) => ({
                    ...d,
                    languages: fromCsv(e.target.value),
                  }))
                }
                className={inputCls}
                placeholder="English, German"
              />
            </Field>
            {/* Self-chosen reading tiers (server row, language-tiers
                decision 9) — read-only here: only the person themselves
                sets this, via their first-run card or Account. */}
            {mode?.kind === "edit" && (
              <Field label="Reading languages (set by them)">
                <div className="px-2 py-1.5 border border-gray-200 rounded-md bg-gray-50">
                  <LanguageBadges prefs={teamLangs.byUserId.get(mode.user.id)} />
                </div>
              </Field>
            )}
            <Field label="Tech comfort">
              <select
                value={personaDraft.technicalComfort}
                onChange={(e) => {
                  const v = e.target.value;
                  setPersonaDraft((d) => ({
                    ...d,
                    technicalComfort: Number(v) as Persona["technicalComfort"],
                  }));
                }}
                className={inputCls}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} / 5
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Time pressure">
              <textarea
                value={personaDraft.timePressure}
                onChange={(e) =>
                  setPersonaDraft((d) => ({
                    ...d,
                    timePressure: e.target.value,
                  }))
                }
                rows={2}
                className={textareaCls}
              />
            </Field>
            <Field label="Location (city / region)">
              <input
                type="text"
                value={userDraft.homeCity ?? ""}
                onChange={(e) =>
                  setUserDraft((d) => ({
                    ...d,
                    homeCity: e.target.value.trim() ? e.target.value : undefined,
                  }))
                }
                placeholder="e.g. Antwerp"
                className={inputCls}
              />
              <div className="mt-1 text-[11px] text-gray-400">
                Shown in the Team list next to this person&apos;s local clock.
                The country below drives the actual timezone + holidays.
              </div>
            </Field>
            <Field label="Timezone">
              <div className="text-[12px] text-gray-600 px-0.5 py-1">
                {userDraft.homeCountry ? (
                  <>
                    {getCountryCalendar(userDraft.homeCountry).timezone}{" "}
                    <span className="text-gray-400">· from home country — set it in Working Calendars</span>
                  </>
                ) : (
                  <span className="text-gray-400">— set a home country in Working Calendars to show this person&apos;s zone</span>
                )}
              </div>
            </Field>
            <Field label="Reality test">
              <textarea
                value={personaDraft.physicalRealityTest}
                onChange={(e) =>
                  setPersonaDraft((d) => ({
                    ...d,
                    physicalRealityTest: e.target.value,
                  }))
                }
                rows={2}
                className={textareaCls}
                placeholder='e.g. "Will this work on his phone, between meetings?"'
              />
            </Field>
            <Field label="Open questions (one per line)">
              <textarea
                value={personaDraft.openQuestions.join("\n")}
                onChange={(e) =>
                  setPersonaDraft((d) => ({
                    ...d,
                    openQuestions: e.target.value
                      .split("\n")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  }))
                }
                rows={3}
                className={textareaCls}
              />
            </Field>
          </Section>

          {/* ACCESS — the editable four-layer card. Same four labels as the
              read-only "Access at a glance" above: Companies · Brands · Inboxes ·
              Can do. Each layer is a labelled group; layers that are configured
              but not yet enforced on routes/records carry an honest badge. */}
          <Section title="Access">
            {/* Layer 1 — COMPANIES (entityScope). Enforced: left nav + boards +
                Desk inbox follow this. */}
            <LayerGroup
              label="Companies"
              hint="Which businesses this person sees in the left nav, books and boards."
            >
              <div className="flex flex-wrap gap-1.5">
                {ENTITY_OPTIONS.map((e) => {
                  const active = userDraft.entityScope.includes(e.value);
                  const hex = entityColors[e.value];
                  return (
                    <button
                      key={e.value}
                      type="button"
                      onClick={() => toggleEntity(e.value)}
                      className={
                        "px-2.5 py-1 text-[11px] rounded border transition-colors inline-flex items-center gap-1 " +
                        (active
                          ? "font-medium"
                          : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                      }
                      style={
                        active
                          ? { borderColor: hex, color: hex, backgroundColor: `${hex}14` }
                          : undefined
                      }
                    >
                      {active && <span aria-hidden>✓</span>}
                      {e.label}
                    </button>
                  );
                })}
              </div>
              {userDraft.entityScope.length === 0 && (
                <p className="text-[10px] text-red-500 leading-snug">
                  Pick at least one company — a person with none is saved blocked.
                </p>
              )}
            </LayerGroup>

            {/* Layer 2 — BRANDS (brandScope). Not enforced on routes yet. */}
            <LayerGroup
              label="Brands"
              badge="set · not enforced yet"
              hint="Which SampleJewelryCo brands this person is scoped to. Empty = every OJ brand."
            >
              {userDraft.entityScope.includes("oj") ? (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {BRAND_OPTIONS.map((b) => {
                      const active = (userDraft.brandScope ?? []).includes(b.value);
                      return (
                        <button
                          key={b.value}
                          type="button"
                          onClick={() => toggleBrand(b.value)}
                          className={
                            "px-2.5 py-1 text-[11px] rounded border transition-colors inline-flex items-center gap-1 " +
                            (active
                              ? "font-medium"
                              : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                          }
                          style={
                            active
                              ? { borderColor: b.hex, color: b.hex, backgroundColor: `${b.hex}14` }
                              : undefined
                          }
                        >
                          {active && <span aria-hidden>✓</span>}
                          {b.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-gray-400 leading-snug">
                    {(userDraft.brandScope?.length ?? 0) === 0
                      ? "All SampleJewelryCo brands (no narrowing)."
                      : "Only the selected brands once brand-level access is enforced."}
                  </p>
                </>
              ) : (
                <p className="text-[10px] text-gray-400 leading-snug">
                  Add SampleJewelryCo to Companies above to scope brands — they live
                  inside SampleJewelryCo.
                </p>
              )}
            </LayerGroup>

            {/* Layer 3 — INBOXES (WhatsApp line rule [enforced] + email). The
                line rule needs a saved operator id, so it's edit-mode only. */}
            <LayerGroup
              label="Inboxes"
              hint="Which messaging lines + mailboxes this person can open."
            >
              {isAdd ? (
                <p className="text-[10px] text-gray-400 leading-snug">
                  Save this person first, then reopen to set their WhatsApp-line
                  access.
                </p>
              ) : (
                <>
                  <div className="text-[11px] font-medium text-gray-600">
                    WhatsApp lines
                  </div>
                  <div className="flex gap-1.5">
                    {(["all", "restricted"] as const).map((m) => {
                      const active = lineDraft.mode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setLineMode(m)}
                          className={
                            "px-2.5 py-1 text-[11px] rounded border transition-colors " +
                            (active
                              ? "border-emerald-500 text-emerald-700 bg-emerald-50 font-medium"
                              : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                          }
                        >
                          {m === "all" ? "All lines" : "Specific lines"}
                        </button>
                      );
                    })}
                  </div>
                  {lineDraft.mode === "all" ? (
                    <p className="text-[11px] text-gray-500">
                      Sees every WhatsApp line in their companies (the default).
                    </p>
                  ) : waLinesInScope.length === 0 ? (
                    <p className="text-[11px] text-gray-400 leading-snug">
                      No WhatsApp lines exist in this person&apos;s companies yet.
                      Pair one in Settings → Channels; this rule applies the moment
                      it does.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {waLinesInScope.map((c) => {
                        const checked = mayAccessLine(lineDraft, c);
                        const id = getConnectionIdentity(c);
                        return (
                          <label
                            key={c.id}
                            className="flex items-center justify-between gap-2 cursor-pointer py-0.5"
                          >
                            <span className="text-[12px] text-gray-700 inline-flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: id.colour }}
                                aria-hidden
                              />
                              <span className="truncate">
                                {id.displayName} · {c.label}
                              </span>
                            </span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLine(c)}
                              className="shrink-0 accent-emerald-500"
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              <div className="pt-2 mt-1 border-t border-gray-100">
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="text-[11px] font-medium text-gray-600">
                    Email
                  </span>
                  <NotEnforcedBadge>per-mailbox coming</NotEnforcedBadge>
                </div>
                <p className="text-[10px] text-gray-400 leading-snug">
                  Shared mailboxes follow this person&apos;s Companies today.
                  Granting a single mailbox (admin@ / info@) without the rest of
                  the client mail is the next slice.
                </p>
              </div>
            </LayerGroup>

            {/* Layer 4 — CAN DO (capability flags [enforced] + cost-visibility /
                view-vs-act [carried, not enforced on docs yet]). */}
            <LayerGroup
              label="Can do"
              hint="What this person can do across SPRKS."
            >
              <PermToggle
                label="Has own seller line"
                value={userDraft.hasOwnSellerLine}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, hasOwnSellerLine: v }))
                }
              />
              <PermToggle
                label="Allow outbound messaging"
                value={userDraft.allowOutboundMessaging}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, allowOutboundMessaging: v }))
                }
              />
              <PermToggle
                label="Answer brand phone lines"
                value={userDraft.canAnswerCalls ?? userDraft.canSeeClientTrack}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canAnswerCalls: v }))
                }
              />
              <PermToggle
                label="See client track"
                value={userDraft.canSeeClientTrack}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canSeeClientTrack: v }))
                }
              />
              <PermToggle
                label="See internal track"
                value={userDraft.canSeeInternalTrack}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canSeeInternalTrack: v }))
                }
              />
              <PermToggle
                label="Post client track"
                value={userDraft.canPostClientTrack}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canPostClientTrack: v }))
                }
              />
              <PermToggle
                label="Post internal track"
                value={userDraft.canPostInternalTrack}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canPostInternalTrack: v }))
                }
              />
              <PermToggle
                label="Release messages"
                value={userDraft.canRelease}
                onChange={(v) => setUserDraft((d) => ({ ...d, canRelease: v }))}
              />
              <PermToggle
                label="Use feedback pins"
                value={userDraft.canUsePins}
                onChange={(v) => setUserDraft((d) => ({ ...d, canUsePins: v }))}
              />
              <PermToggle
                label="View Cockpit"
                value={userDraft.canViewCockpit}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canViewCockpit: v }))
                }
              />
              <PermToggle
                label="View Operations"
                value={userDraft.canViewOperations}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canViewOperations: v }))
                }
              />
              <PermToggle
                label="Stop / cancel production"
                value={userDraft.canCancelProduction}
                onChange={(v) =>
                  setUserDraft((d) => ({ ...d, canCancelProduction: v }))
                }
              />

              {/* Cost-visibility + view-vs-act — carried on the access rule;
                  masking on Documents/Inquiries lands in a later slice. */}
              <div className="pt-2 mt-1 border-t border-gray-100 space-y-2">
                {isAdd ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-gray-600">
                      Cost visibility &amp; view-only
                    </span>
                    <span className="text-[10px] text-gray-400">
                      — set after first save
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-gray-600">
                        Cost visibility
                      </span>
                      <NotEnforcedBadge>not enforced yet</NotEnforcedBadge>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {COST_MODE_OPTIONS.map((opt) => {
                        const active = accessDraft.costMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setCostMode(opt.value)}
                            title={opt.hint}
                            className={
                              "px-2.5 py-1 text-[11px] rounded border transition-colors " +
                              (active
                                ? "border-emerald-500 text-emerald-700 bg-emerald-50 font-medium"
                                : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                            }
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-gray-400 leading-snug">
                      {COST_MODE_OPTIONS.find((o) => o.value === accessDraft.costMode)?.hint}
                    </p>
                    <div className="flex items-center gap-1.5 pt-1">
                      <span className="text-[11px] font-medium text-gray-600">
                        Acting
                      </span>
                      <NotEnforcedBadge>not enforced yet</NotEnforcedBadge>
                    </div>
                    <PermToggle
                      label={accessDraft.canAct ? "Can act (reply / edit / send)" : "View-only"}
                      value={accessDraft.canAct}
                      onChange={setCanAct}
                    />
                  </>
                )}
              </div>
            </LayerGroup>

            {/* Layer 5 — PRIVATE BOOK (red). SERVER-enforced (profiles.red_entities
                via /api/team/red-access + dual-book RLS) — unlike most toggles
                above, this one actually bites at the DB. A checked company = this
                person can 1-2-1-2 into red mode and see + create unofficial
                records for THAT company; none checked = official only.

                RENDERED ONLY IN RED MODE. Managing the private book is itself
                part of the private book: in the official view this whole layer
                is absent — no disabled control, no "hidden" placeholder, no
                request on the wire — so the official view never hints that a
                second set of books exists. */}
            {viewerInRed && (
              <LayerGroup
                label="Private book (red)"
                hint="Which companies this person may open in red mode (the hidden 1-2-1-2 toggle) — seeing and creating unofficial records there. None = official only."
              >
                {isAdd ? (
                  <p className="text-[10px] text-gray-400 leading-snug">
                    Save this person first, then reopen to grant red access.
                  </p>
                ) : redLoading ? (
                  <p className="text-[10px] text-gray-400 leading-snug">
                    Checking the live grant…
                  </p>
                ) : redBlock === "denied" ? (
                  <p className="text-[10px] text-gray-400 leading-snug">
                    Red access can only be changed from an account that manages
                    the team — you can see the private book, not hand it out.
                  </p>
                ) : redBlock === "error" ? (
                  <p className="text-[10px] text-amber-600 leading-snug">
                    Couldn’t load the live grant — reopen to retry.
                  </p>
                ) : userDraft.entityScope.length === 0 ? (
                  <p className="text-[10px] text-gray-400 leading-snug">
                    Pick a company under Companies first — red access is granted
                    per company.
                  </p>
                ) : redOffered.length === 0 ? (
                  <p className="text-[10px] text-gray-400 leading-snug">
                    None of this person’s companies are ones you hold the private
                    book for, so there is nothing here you can change.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {redOffered.map((e) => {
                        const active = redEntities.includes(e.value);
                        const hex = entityColors[e.value];
                        return (
                          <button
                            key={e.value}
                            type="button"
                            onClick={() => toggleRedEntity(e.value)}
                            className={
                              "px-2.5 py-1 text-[11px] rounded border transition-colors inline-flex items-center gap-1 " +
                              (active
                                ? "font-medium"
                                : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                            }
                            style={
                              active
                                ? { borderColor: hex, color: hex, backgroundColor: `${hex}14` }
                                : undefined
                            }
                          >
                            {active && <span aria-hidden>✓</span>}
                            {e.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-gray-400 leading-snug">
                      {redOffered.some((e) => redEntities.includes(e.value))
                        ? "Red access for the ticked companies only."
                        : "No red access — official book only, like everyone else."}
                    </p>
                    {redBeyondReach.length > 0 && (
                      <p className="text-[10px] text-gray-400 leading-snug">
                        Also holds red for{" "}
                        {redBeyondReach.map((e) => e.toUpperCase()).join(" · ")} —
                        not yours to change, and left untouched when you save.
                      </p>
                    )}
                  </>
                )}
              </LayerGroup>
            )}
          </Section>
        </div>

        {/* Footer — Save / Cancel / Delete */}
        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between shrink-0 bg-white">
          {!isAdd && (
            <div>
              {confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleDelete}
                    className="px-3 py-1.5 text-[12px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors"
                  >
                    Confirm delete
                  </button>
                  <button
                    onClick={() => setConfirmDelete(false)}
                    className="px-2 py-1.5 text-[12px] text-gray-500 hover:text-gray-800"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="px-3 py-1.5 text-[12px] font-medium text-red-600 hover:bg-red-50 rounded-md transition-colors"
                >
                  Delete
                </button>
              )}
            </div>
          )}
          {isAdd && <div />}
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 text-[12px] font-medium text-gray-700 hover:bg-gray-50 rounded-md transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-1.5 text-[12px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md transition-colors"
            >
              {isAdd ? "Add" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function InviteStateLine({
  state,
}: {
  state: null | "loading" | "error" | OperatorInviteState;
}) {
  if (state === "loading") {
    return <div className="text-[11px] text-gray-400">Checking login status…</div>;
  }
  if (state === "error") {
    return (
      <div className="text-[11px] text-amber-600">
        Couldn’t load login status — reopen to retry.
      </div>
    );
  }
  if (!state || state.state === "none") {
    return (
      <div className="text-[11px] text-gray-500 flex items-center gap-1.5">
        <span className="inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-semibold bg-gray-100 text-gray-600 border border-gray-300">
          Not invited
        </span>
        No login yet.
      </div>
    );
  }
  if (state.state === "invited") {
    return (
      <div className="text-[11px] text-gray-600 flex items-center gap-1.5">
        <span className="inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-semibold bg-amber-100 text-amber-700 border border-amber-300">
          Invited
        </span>
        <span className="truncate">Sent to {state.loginEmail} — awaiting first sign-in.</span>
      </div>
    );
  }
  if (state.banned) {
    return (
      <div className="text-[11px] text-gray-600 flex items-center gap-1.5">
        <span className="inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-semibold bg-red-100 text-red-700 border border-red-300">
          No access
        </span>
        <span className="truncate">Login revoked for {state.loginEmail} — restore to re-enable.</span>
      </div>
    );
  }
  return (
    <div className="text-[11px] text-gray-600 flex items-center gap-1.5">
      <span className="inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-semibold bg-emerald-100 text-emerald-700 border border-emerald-300">
        Active
      </span>
      <span className="truncate">
        Signed in as {state.loginEmail}
        {state.mustOnboard ? " — onboarding pending" : ""}.
      </span>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
        {title}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <div className="text-[11px] text-gray-500 mb-1">{label}</div>
      {children}
      {hint && (
        <div className="text-[10px] text-gray-400 mt-0.5 leading-snug">{hint}</div>
      )}
    </label>
  );
}

function PermToggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 cursor-pointer">
      <div className="text-[12px] text-gray-700">{label}</div>
      <button
        type="button"
        onClick={() => onChange(!value)}
        className={
          "relative w-9 h-5 rounded-full transition-colors " +
          (value ? "bg-emerald-500" : "bg-gray-200")
        }
        role="switch"
        aria-checked={value}
      >
        <span
          className={
            "absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform " +
            (value ? "translate-x-4" : "")
          }
        />
      </button>
    </label>
  );
}

/** One labelled layer inside the Access card (Companies / Brands / Inboxes /
 *  Can do). Optional `badge` flags a layer that's configurable but not yet
 *  enforced — honest UI, never a placebo control. */
function LayerGroup({
  label,
  hint,
  badge,
  children,
}: {
  label: string;
  hint?: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-gray-200 bg-white px-3 py-2.5">
      <div className="flex items-center gap-1.5 mb-1">
        <span className="text-[11px] font-semibold text-gray-700">{label}</span>
        {badge && <NotEnforcedBadge>{badge}</NotEnforcedBadge>}
      </div>
      {hint && (
        <p className="text-[10px] text-gray-400 leading-snug mb-2">{hint}</p>
      )}
      <div className="space-y-2">{children}</div>
    </div>
  );
}

/** Small amber chip marking a control that's stored but not yet enforced on
 *  routes/records — keeps the card honest about what actually bites today. */
function NotEnforcedBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-medium bg-amber-50 text-amber-600 border border-amber-200">
      {children}
    </span>
  );
}

const inputCls =
  "w-full text-[12px] px-2.5 py-1.5 border border-gray-200 rounded-md focus:outline-none focus:border-gray-400 focus:ring-1 focus:ring-gray-400 bg-white text-gray-900";

const textareaCls =
  inputCls + " resize-none leading-relaxed";

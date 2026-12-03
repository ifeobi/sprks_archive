"use client";

/* AddEmailAccountDrawer — single-screen "wire an email account to SPRKS"
 * surface. Opens from the Inbox empty state (the most common entry
 * point for a fresh setup) and from the Inbox-settings cog (Channel
 * routing → + Add email account).
 *
 * Why this exists: the previous flow required the operator to navigate
 * Settings → Entities → click an entity → scroll Integrations
 * section → click "+ Add Email" → fill credentials. Five clicks deep,
 * zero signposting from the empty Inbox. Nobody finds it.
 *
 * This drawer collapses that flow into one form:
 *
 *   Label              → free text ("Ben — personal", "OJ admin inbox")
 *   Account belongs to → BR / OJ / GD (radio chips)
 *   Email address      → IMAP/SMTP username
 *   Password           → app password / IMAP password
 *   IMAP host + port   → defaults imap.ionos.com : 993
 *   SMTP host + port   → defaults smtp.ionos.com : 587
 *
 * Save = createConnection({ catalogId: "email", entityId }) then
 * patchConnection(id, { credentials }) — atomic from the user's POV.
 * The worker at worker.sprks.net picks up the row, opens IMAP IDLE,
 * authenticates SMTP, and flips status to 'connected' or 'error'.
 *
 * On Cancel nothing is created — the draft lives in component state
 * and is discarded. That avoids the junk-row problem of the
 * "create-then-edit" pattern in IntegrationsTab.
 */

import { useEffect, useMemo, useState } from "react";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import { TeammateLocalTime } from "@/ui/operations/TeammateLocalTime";
import {
  createConnection,
  patchConnection,
  type ChannelOwnership,
} from "@/data/integrations";
import {
  CHANNEL_PURPOSE_CHIP_CLS,
  type ChannelPurpose,
  getChannelPurpose,
  guessPurposeFromEmail,
  useChannelPurposes,
} from "@/data/channel-purposes";
import { type User } from "@/data/users";
import { useAllActiveUsers } from "@/data/usersHooks";
import {
  EMAIL_PROVIDERS,
  CUSTOM_PROVIDER_ID,
  detectEmailProvider,
  getEmailProvider,
  type EmailProvider,
} from "@/data/emailProviders";
import {
  entityList,
  ENTITY_META,
  BRAND_PARENT,
  allEntityIdToBrand,
  type AllEntityId,
} from "@/ui/tokens";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";

const inputCls =
  "w-full px-2 py-1.5 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-gray-400";

/* An email inbox can belong to any inbox-traffic entity or brand, sourced
   from the single source of truth (tokens.ts) so this stays in lock-step
   with the Inbox filter chips (BR · OJ · GD · AA · AJ · HD · AU). Brands
   (AA/AJ/HD/AU) file under their OWN inbox chip but book at their parent
   legal entity. SD is parked (no inbox traffic) so it never appears.
   Was hard-coded to br/oj/gd, which left brand inboxes — e.g.
   redacted@example.invalid — with nowhere to file. */
type Entity = AllEntityId;

/* Selected-chip Tailwind classes per entity. Literal strings (Tailwind
   can't resolve dynamically-built class names), aligned to the brand
   palette in tokens.ts. */
const ENTITY_CHIP_TONE: Record<AllEntityId, string> = {
  br: "border-emerald-300 bg-emerald-50 text-emerald-800",
  oj: "border-blue-300 bg-blue-50 text-blue-800",
  gd: "border-orange-300 bg-orange-50 text-orange-800",
  aa: "border-gray-300 bg-gray-50 text-gray-700",
  aj: "border-pink-300 bg-pink-50 text-pink-800",
  hd: "border-sky-300 bg-sky-50 text-sky-800",
  au: "border-yellow-300 bg-yellow-50 text-yellow-800",
  rg: "border-rose-300 bg-rose-50 text-rose-800",
  ad: "border-indigo-300 bg-indigo-50 text-indigo-800",
  vh: "border-teal-300 bg-teal-50 text-teal-800",
  /* Storefront-website leaves (SampleJewelryCo.com / AntwerpAteliers.com). Present
     for the AllEntityId map contract; filtered out of the picker below since an
     email account connects to the real entity (oj / aa), not the .com label. */
  ojs: "border-blue-300 bg-blue-50 text-blue-800",
  aas: "border-gray-300 bg-gray-50 text-gray-700",
  ojd: "border-blue-300 bg-blue-50 text-blue-800",
};

/* Placeholder address hint per entity (known canonical inboxes). */
const ENTITY_EXAMPLE: Partial<Record<AllEntityId, string>> = {
  br: "redacted@example.invalid",
  oj: "redacted@example.invalid",
  gd: "redacted@example.invalid",
  aa: "redacted@example.invalid",
  hd: "redacted@example.invalid",
};

const ENTITIES: { id: Entity; label: string; tone: string; example?: string }[] =
  entityList("inbox")
    /* SampleJewelryCo.com / AntwerpAteliers.com / SampleJewelryCo (direct) are inbox-display
       switcher rows, not connectable entities — an email account belongs to the
       real entity (oj / aa). Keep them out of this picker. */
    .filter((e) => e.id !== "ojs" && e.id !== "aas" && e.id !== "ojd")
    .map((e) => ({
      id: e.id,
      label: `${e.short} · ${e.label}`,
      tone: ENTITY_CHIP_TONE[e.id],
      example: ENTITY_EXAMPLE[e.id],
    }));

/** Infer entity/brand from a typed-in email address so the chip
 *  auto-picks. Each known domain maps to its OWN code — so
 *  antwerpateliers.com files under AA (its own inbox chip), not OJ.
 *  Falls back to undefined (let the user choose) for unknown domains. */
function guessEntity(email: string): Entity | undefined {
  const at = email.indexOf("@");
  if (at < 0) return undefined;
  const domain = email.slice(at + 1).toLowerCase().trim();
  if (!domain) return undefined;
  if (domain === "bigger.rocks") return "br";
  if (domain === "onlyjewels.com") return "oj";
  if (domain === "antwerpateliers.com") return "aa";
  if (domain === "gdparis.com") return "gd";
  if (domain === "hartenstein-diamonds.com") return "hd";
  return undefined;
}

type Props = {
  open: boolean;
  onClose: () => void;
  /** Optional — when the drawer is opened with a known entity (e.g. from
   *  the entity-edit drawer), preselect that chip. */
  defaultEntity?: Entity;
};

type OwnerSelection =
  | { kind: "shared" }
  | { kind: "personal"; userId: string };

export function AddEmailAccountDrawer({ open, onClose, defaultEntity }: Props) {
  const toast = useToast();
  const allUsers = useAllActiveUsers();

  const [label, setLabel] = useState("");
  const [labelTouched, setLabelTouched] = useState(false);
  const [entity, setEntity] = useState<Entity | undefined>(defaultEntity);
  const [owner, setOwner] = useState<OwnerSelection>({ kind: "shared" });
  /* Multi-select: one inbox often serves multiple purposes (admin +
     shipping + customer service all funnel through info@). Empty means
     "operator hasn't picked yet" — save is blocked until at least one
     chip is selected. */
  const [purposes, setPurposes] = useState<ChannelPurpose[]>([]);
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  /* Provider state. Starts undefined so the drawer doesn't pretend
     it knows IONOS; the operator types their email and the catalog
     detects the provider, OR they pick from the chip row. */
  const [providerId, setProviderId] = useState<string | undefined>(undefined);
  const [providerTouched, setProviderTouched] = useState(false);
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  /* Manual hosts only used when the operator picks "Custom" — for
     known providers the catalog values drive the worker config. */
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState<number | undefined>(993);
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState<number | undefined>(587);

  /* Reset state every time the drawer opens — so a previous draft
     doesn't bleed into the next add. */
  useEffect(() => {
    if (!open) return;
    setLabel("");
    setLabelTouched(false);
    setEntity(defaultEntity);
    setOwner({ kind: "shared" });
    setPurposes([]);
    setPurposesTouched(false);
    setUser("");
    setPassword("");
    setProviderId(undefined);
    setProviderTouched(false);
    setShowProviderPicker(false);
    setImapHost("");
    setImapPort(993);
    setSmtpHost("");
    setSmtpPort(587);
  }, [open, defaultEntity]);

  /* Teammate roster — members of the chosen inbox owner. A brand inbox
     (AA/AJ/HD/AU) is staffed by the team of the legal entity it books at
     (its acctEntity), since teammate scopes are the legal entities, not
     brand tags. */
  const eligibleTeammates: User[] = useMemo(() => {
    if (!entity) return [];
    const legal = ENTITY_META[entity].acctEntity;
    return allUsers.filter((u) => u.entityScope.includes(legal) && u.active);
  }, [allUsers, entity]);

  /* Fallback to Shared if the picked teammate isn't a member of the
     newly-selected entity. */
  useEffect(() => {
    if (owner.kind !== "personal") return;
    if (!entity) return;
    if (!eligibleTeammates.some((u) => u.id === owner.userId)) {
      setOwner({ kind: "shared" });
    }
  }, [entity, eligibleTeammates, owner]);

  /* Auto-derived label from entity + owner + first-purpose + (typed)
     email address. Address takes priority when present. With multi-
     select we only surface the first non-'other' purpose in the label
     so it stays scannable. */
  const autoLabel = useMemo(() => {
    if (!entity) return "";
    const primary = purposes.find((p) => p !== "other");
    const purposeMeta = primary ? getChannelPurpose(primary) : undefined;
    const purposePart = purposeMeta ? ` · ${purposeMeta.label}` : "";
    if (owner.kind === "personal") {
      const u = allUsers.find((x) => x.id === owner.userId);
      const who = u?.name?.split(" ")[0] ?? u?.name ?? "Teammate";
      return user.trim().length > 0
        ? `${who} · ${user.trim()}`
        : `${who}${purposePart || " · email"}`;
    }
    const ent = entity.toUpperCase();
    return user.trim().length > 0
      ? `${ent} · ${user.trim()}`
      : `${ent}${purposePart} (shared)`;
  }, [entity, owner, purposes, user, allUsers]);

  useEffect(() => {
    if (labelTouched) return;
    setLabel(autoLabel);
  }, [autoLabel, labelTouched]);

  /* Auto-pick entity from email domain when the user hasn't manually
     chosen one yet. Once they tap a chip, respect their choice. */
  const inferredEntity = useMemo(() => guessEntity(user), [user]);
  const [entityTouched, setEntityTouched] = useState(false);
  useEffect(() => {
    if (!entityTouched && inferredEntity) setEntity(inferredEntity);
  }, [inferredEntity, entityTouched]);

  /* Auto-pick the purpose from the address prefix (acc@→Accounting,
     ship@→Shipping, info@→General, auction@→Auction). Same respect-the-
     human rule as entity: once the operator taps a chip, stop guessing. */
  const inferredPurpose = useMemo(() => guessPurposeFromEmail(user), [user]);
  const [purposesTouched, setPurposesTouched] = useState(false);
  useEffect(() => {
    if (!purposesTouched && inferredPurpose) setPurposes([inferredPurpose]);
  }, [inferredPurpose, purposesTouched]);

  /* Auto-detect provider from email address. Same pattern as entity
     auto-detect: only override if the user hasn't manually picked one.
     Fires every time `user` changes so typing into the email field
     resolves the provider live. */
  const detectedProvider = useMemo(() => detectEmailProvider(user), [user]);
  useEffect(() => {
    if (providerTouched) return;
    if (detectedProvider) {
      setProviderId(detectedProvider.id);
      setShowProviderPicker(false);
    }
  }, [detectedProvider, providerTouched]);

  /* Resolved provider — either matched or manually picked. The "custom"
     pseudo-id is treated separately so the drawer falls back to manual
     host/port fields. */
  const provider: EmailProvider | undefined =
    providerId && providerId !== CUSTOM_PROVIDER_ID
      ? getEmailProvider(providerId)
      : undefined;
  const isCustom = providerId === CUSTOM_PROVIDER_ID;

  /* When a known provider is selected, the form uses the catalog
     host/port. When "Custom" is selected, the operator types them.
     Resolved values feed the createConnection call below. */
  const effectiveImapHost = provider ? provider.imapHost : imapHost.trim();
  const effectiveImapPort = provider ? provider.imapPort : imapPort ?? 993;
  const effectiveSmtpHost = provider ? provider.smtpHost : smtpHost.trim();
  const effectiveSmtpPort = provider ? provider.smtpPort : smtpPort ?? 587;

  function pickProvider(id: string) {
    setProviderId(id);
    setProviderTouched(true);
    setShowProviderPicker(false);
  }

  /* Test-connection state. Lives at the drawer level so the result
     persists between user edits — operator can see "✓ Test passed"
     above the Save button, then hit Save with confidence. */
  const [testState, setTestState] = useState<
    | { kind: "idle" }
    | { kind: "testing" }
    | { kind: "ok" }
    | { kind: "fail"; error: string; imapOk: boolean; smtpOk: boolean }
  >({ kind: "idle" });

  /* Any field edit invalidates the previous test result. */
  useEffect(() => {
    setTestState({ kind: "idle" });
  }, [
    user,
    password,
    providerId,
    imapHost,
    imapPort,
    smtpHost,
    smtpPort,
  ]);

  if (!open) return null;

  const hostsResolved =
    effectiveImapHost.length > 0 && effectiveSmtpHost.length > 0;

  const canSave =
    !!entity &&
    purposes.length > 0 &&
    !!providerId &&
    user.trim().length > 0 &&
    password.trim().length > 0 &&
    hostsResolved;

  const canTest = canSave && testState.kind !== "testing";

  /* Hit the worker's /api/email/test-credentials endpoint synchronously
     so the operator finds out in ~3s whether their creds work — instead
     of saving and waiting 60s for the manager's reconcile cycle. */
  async function handleTest() {
    if (!canTest) return;
    setTestState({ kind: "testing" });
    try {
      /* Same-origin proxy — the Next route auth-gates the call and
         forwards it to the worker (with the server-held secret when
         provisioned). The browser no longer talks to the worker host. */
      const res = await fetch(`/api/worker/email/test-credentials`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          imapHost: effectiveImapHost,
          imapPort: effectiveImapPort,
          smtpHost: effectiveSmtpHost,
          smtpPort: effectiveSmtpPort,
          user: user.trim(),
          password,
        }),
      });
      const body = await res.json();
      if (body.ok) {
        setTestState({ kind: "ok" });
        toast.show("Both IMAP + SMTP accepted — safe to save.", "success");
      } else {
        setTestState({
          kind: "fail",
          error: body.error ?? "Unknown error",
          imapOk: !!body.imapOk,
          smtpOk: !!body.smtpOk,
        });
      }
    } catch (err) {
      setTestState({
        kind: "fail",
        error: `Worker unreachable: ${err instanceof Error ? err.message : err}`,
        imapOk: false,
        smtpOk: false,
      });
    }
  }

  function handleSave() {
    if (!entity) {
      toast.show("Pick which entity this inbox belongs to.");
      return;
    }
    if (purposes.length === 0) {
      toast.show("Pick at least one purpose this inbox serves.");
      return;
    }
    if (!providerId) {
      toast.show("Pick your email provider so the host fields auto-fill.");
      return;
    }
    if (!user.trim() || !password.trim()) {
      toast.show("Email address and password are required.");
      return;
    }
    if (!hostsResolved) {
      toast.show("IMAP and SMTP hosts are required.");
      return;
    }
    try {
      const finalLabel =
        label.trim() ||
        autoLabel ||
        `${entity.toUpperCase()} · ${user.trim()}`;
      const ownership: ChannelOwnership =
        owner.kind === "personal"
          ? { kind: "personal", userId: owner.userId }
          : { kind: "shared" };
      const conn = createConnection({
        catalogId: "email",
        entityId: entity,
        label: finalLabel,
        ownership,
        purposes,
        _skipRemote: true,
      });
      patchConnection(conn.id, {
        credentials: {
          imapHost: effectiveImapHost,
          imapPort: effectiveImapPort,
          smtpHost: effectiveSmtpHost,
          smtpPort: effectiveSmtpPort,
          user: user.trim(),
          password,
          /* Persist provider id so the connection row remembers
             which catalog entry filled the values. Useful for
             re-rendering the chip on Edit. */
          providerId,
        },
        status: "disconnected",
        lastTestedAt: undefined,
      });
      toast.show(
        `${finalLabel}: saved. Worker will try to connect within a minute.`,
      );
      onClose();
    } catch (err) {
      toast.show(
        `Couldn't save: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return (
    <>
      {/* Scrim */}
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose} />

      {/* Drawer */}
      <div className="fixed top-0 right-0 bottom-0 w-[440px] bg-white border-l border-gray-200 shadow-xl z-50 flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div>
            <div className="text-[14px] font-semibold text-gray-900">
              Add an email account
            </div>
            <div className="text-[10px] text-gray-500 mt-0.5">
              IMAP + SMTP — the worker connects in real time.
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[16px] leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <Section title="Which entity is this inbox for?">
            <div className="flex flex-wrap gap-1.5">
              {ENTITIES.map((e) => {
                const selected = entity === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      setEntity(e.id);
                      setEntityTouched(true);
                    }}
                    className={
                      "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
                      (selected
                        ? e.tone
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
                    }
                  >
                    {e.label}
                  </button>
                );
              })}
            </div>
            <div className="text-[10px] text-gray-400 leading-relaxed mt-1">
              All conversations from this inbox will be filed under{" "}
              <span className="font-medium text-gray-600">
                {entity ? entity.toUpperCase() : "the chosen entity"}
              </span>{" "}
              in the Desk sidebar
              {entity && BRAND_PARENT[allEntityIdToBrand(entity)]
                ? ` (books at ${BRAND_PARENT[allEntityIdToBrand(entity)]}).`
                : "."}
            </div>
          </Section>

          <Section title="Who owns this inbox?">
            <EmailOwnerPicker
              owner={owner}
              setOwner={setOwner}
              entity={entity}
              teammates={eligibleTeammates}
            />
            <div className="text-[10px] text-gray-400 leading-relaxed mt-1">
              {owner.kind === "shared"
                ? "Anyone on the team can answer this inbox."
                : "Only the chosen teammate sees this thread in their Inbox."}
            </div>
          </Section>

          <Section title="What's this inbox for?">
            <EmailPurposePicker
              purposes={purposes}
              setPurposes={(next) => {
                setPurposesTouched(true);
                setPurposes(next);
              }}
            />
            <div className="text-[10px] text-gray-400 leading-relaxed mt-1">
              {purposes.length === 0
                ? "Pick any that apply — many inboxes serve more than one purpose."
                : purposes
                    .map((id) => getChannelPurpose(id)?.label)
                    .filter(Boolean)
                    .join(" · ")}
            </div>
          </Section>

          <Section title="Login">
            <Field label="Email address (IMAP username)">
              <input
                type="email"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                className={inputCls}
                placeholder={
                  (entity && ENTITIES.find((x) => x.id === entity)?.example) ||
                  "redacted@example.invalid"
                }
                autoComplete="off"
              />
              {/* Provider auto-detect feedback. Renders one of three
                  states: detected + locked, manually picked, or "no
                  match — pick from the list below". */}
              {user.trim().length > 0 && (
                <ProviderDetectFeedback
                  provider={provider}
                  isCustom={isCustom}
                  detected={!!detectedProvider && detectedProvider.id === providerId && !providerTouched}
                  onChange={() => {
                    setProviderTouched(true);
                    setShowProviderPicker(true);
                  }}
                />
              )}
            </Field>
            <Field label="Password (or app password)">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputCls}
                placeholder="••••••••••••"
                autoComplete="new-password"
              />
              {provider?.needsAppPassword && (
                <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1 leading-relaxed">
                  <strong>{provider.label}</strong> requires an{" "}
                  <a
                    href={provider.appPasswordUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-amber-900 font-medium"
                  >
                    app password
                  </a>{" "}
                  — your regular account password won&apos;t authenticate IMAP.
                </div>
              )}
              <div className="text-[10px] text-gray-400 mt-1 leading-relaxed">
                Saved to the SPRKS database with row-level access control —
                read only by the mail worker, never returned to the browser
                after you save.
              </div>
            </Field>
            <Field label="Display label (auto-fills, click to edit)">
              <input
                type="text"
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value);
                  setLabelTouched(true);
                }}
                className={inputCls}
                placeholder={autoLabel || "e.g. Asma · Shipping"}
              />
              {labelTouched && (
                <button
                  type="button"
                  onClick={() => {
                    setLabelTouched(false);
                    setLabel(autoLabel);
                  }}
                  className="text-[10px] text-gray-500 hover:text-gray-700 underline-offset-2 hover:underline mt-1"
                >
                  Reset to auto ({autoLabel || "—"})
                </button>
              )}
            </Field>
          </Section>

          {/* Provider picker — shown when no provider has been detected
              OR the operator clicked "change". Renders all known
              providers as chips plus a "Custom" fallback that reveals
              the manual host/port fields below. */}
          {(showProviderPicker || (!providerId && user.trim().length > 0)) && (
            <Section title="Pick your email provider">
              <div className="grid grid-cols-2 gap-1.5">
                {EMAIL_PROVIDERS.map((p) => {
                  const selected = providerId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => pickProvider(p.id)}
                      className={
                        "px-2.5 py-1.5 text-left text-[11px] font-medium rounded border transition-colors " +
                        (selected
                          ? "border-gray-900 bg-gray-900 text-white"
                          : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
                      }
                    >
                      <div>{p.label}</div>
                      {p.tagline && (
                        <div
                          className={
                            "text-[10px] mt-0.5 leading-relaxed " +
                            (selected ? "text-gray-300" : "text-gray-500")
                          }
                        >
                          {p.tagline}
                        </div>
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => pickProvider(CUSTOM_PROVIDER_ID)}
                  className={
                    "px-2.5 py-1.5 text-left text-[11px] font-medium rounded border border-dashed transition-colors " +
                    (isCustom
                      ? "border-gray-900 bg-gray-50 text-gray-900"
                      : "border-gray-300 bg-white text-gray-600 hover:bg-gray-50")
                  }
                >
                  <div>Custom / other</div>
                  <div
                    className={
                      "text-[10px] mt-0.5 leading-relaxed " +
                      (isCustom ? "text-gray-600" : "text-gray-500")
                    }
                  >
                    Enter IMAP + SMTP hosts manually.
                  </div>
                </button>
              </div>
            </Section>
          )}

          {/* Resolved provider summary — when a known provider is
              locked in, show the hosts as a read-only confirmation. No
              "Inbound (IMAP)" / "Outbound (SMTP)" form sections needed
              because the catalog values drive it. */}
          {provider && (
            <Section title="Server settings">
              <div className="space-y-1.5 text-[11px] text-gray-700 bg-gray-50/60 border border-gray-100 rounded px-3 py-2 font-mono">
                <div className="flex items-center justify-between">
                  <span className="text-gray-500">IMAP</span>
                  <span>
                    {provider.imapHost}:{provider.imapPort}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-500">SMTP</span>
                  <span>
                    {provider.smtpHost}:{provider.smtpPort}
                  </span>
                </div>
              </div>
              {provider.warning && (
                <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 leading-relaxed">
                  {provider.warning}
                </div>
              )}
            </Section>
          )}

          {/* Manual host/port fields — only when "Custom" is picked. */}
          {isCustom && (
            <>
              <Section title="Inbound (IMAP)">
                <Field label="Host">
                  <input
                    type="text"
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    className={inputCls}
                    placeholder="imap.example.com"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Port">
                  <NumberField
                    kind="plain"
                    decimals={0}
                    value={imapPort}
                    onChange={(n) => setImapPort(n ?? undefined)}
                    className={inputCls}
                    placeholder="993"
                  />
                </Field>
              </Section>

              <Section title="Outbound (SMTP)">
                <Field label="Host">
                  <input
                    type="text"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    className={inputCls}
                    placeholder="smtp.example.com"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Port">
                  <NumberField
                    kind="plain"
                    decimals={0}
                    value={smtpPort}
                    onChange={(n) => setSmtpPort(n ?? undefined)}
                    className={inputCls}
                    placeholder="587"
                  />
                </Field>
              </Section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-gray-200 shrink-0">
          {/* Test result strip — shows above the buttons after the
              operator hits Test now. Green ok, red fail with the
              worker's reason inline so the operator knows whether to
              fix the password or the host. Hidden when idle. */}
          {testState.kind === "testing" && (
            <div className="px-5 py-2 text-[11px] text-amber-800 bg-amber-50 border-b border-amber-100">
              Testing IMAP + SMTP… (up to 10s per protocol)
            </div>
          )}
          {testState.kind === "ok" && (
            <div className="px-5 py-2 text-[11px] text-emerald-800 bg-emerald-50 border-b border-emerald-100 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              IMAP + SMTP both accepted. Safe to save.
            </div>
          )}
          {testState.kind === "fail" && (
            <div className="px-5 py-2 text-[11px] text-red-800 bg-red-50 border-b border-red-100">
              <div className="font-semibold mb-0.5 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                <span>
                  Test failed
                  {testState.imapOk && !testState.smtpOk ? " — SMTP only" : ""}
                  {!testState.imapOk && testState.smtpOk ? " — IMAP only" : ""}
                </span>
              </div>
              <div className="font-mono text-[10px] text-red-700 break-words leading-relaxed">
                {testState.error}
              </div>
            </div>
          )}

          <div className="px-5 py-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={!canTest}
              className={
                "px-3 py-1.5 text-[11px] font-medium rounded border " +
                (canTest
                  ? "text-gray-700 bg-white border-gray-300 hover:bg-gray-50"
                  : "text-gray-400 bg-gray-50 border-gray-200 cursor-not-allowed")
              }
              title="Probe IMAP + SMTP synchronously so you know in seconds whether credentials work."
            >
              {testState.kind === "testing" ? "Testing…" : "Test now"}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={!canSave}
                className={
                  "px-3 py-1.5 text-[11px] font-medium rounded " +
                  (canSave
                    ? "text-white bg-gray-900 hover:bg-gray-800"
                    : "text-gray-400 bg-gray-100 cursor-not-allowed")
                }
              >
                Save and connect
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/* Inline feedback row that sits directly under the email-address
   field. Tells the operator whether their typed address resolved to a
   known provider, and offers a one-click "change" path so they can
   override the auto-detect (e.g. their custom domain is on Outlook
   365, not IONOS). */
function ProviderDetectFeedback({
  provider,
  isCustom,
  detected,
  onChange,
}: {
  provider: EmailProvider | undefined;
  isCustom: boolean;
  detected: boolean;
  onChange: () => void;
}) {
  if (provider) {
    return (
      <div className="flex items-center gap-1.5 text-[10px] mt-1">
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          {detected ? "Detected" : "Provider"}: {provider.label}
        </span>
        <button
          type="button"
          onClick={onChange}
          className="text-gray-500 underline hover:text-gray-900"
        >
          change
        </button>
      </div>
    );
  }
  if (isCustom) {
    return (
      <div className="flex items-center gap-1.5 text-[10px] mt-1">
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-gray-300 bg-gray-50 text-gray-700 font-medium">
          Custom host
        </span>
        <button
          type="button"
          onClick={onChange}
          className="text-gray-500 underline hover:text-gray-900"
        >
          change
        </button>
      </div>
    );
  }
  return (
    <div className="text-[10px] text-amber-700 mt-1">
      Provider not recognized — pick one from the list below.
    </div>
  );
}

/* ─── Owner + Purpose pickers (mirror AddWhatsAppDrawer) ──────────── */

function EmailOwnerPicker({
  owner,
  setOwner,
  entity,
  teammates,
}: {
  owner: OwnerSelection;
  setOwner: (o: OwnerSelection) => void;
  entity: Entity | undefined;
  teammates: User[];
}) {
  const isShared = owner.kind === "shared";
  const isPersonal = owner.kind === "personal";

  return (
    <div className="space-y-2">
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => setOwner({ kind: "shared" })}
          className={
            "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
            (isShared
              ? "border-gray-700 bg-gray-100 text-gray-900"
              : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
          }
        >
          Shared — entity team
        </button>
        <button
          type="button"
          onClick={() => {
            if (teammates.length === 0) return;
            const firstId =
              owner.kind === "personal" ? owner.userId : teammates[0].id;
            setOwner({ kind: "personal", userId: firstId });
          }}
          disabled={teammates.length === 0}
          className={
            "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
            (isPersonal
              ? "border-gray-700 bg-gray-100 text-gray-900"
              : teammates.length === 0
                ? "border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed"
                : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
          }
        >
          Personal — one teammate
        </button>
      </div>

      {isPersonal && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {teammates.map((u) => {
            const selected =
              owner.kind === "personal" && owner.userId === u.id;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => setOwner({ kind: "personal", userId: u.id })}
                className={
                  "px-2 py-0.5 text-[11px] font-medium rounded border transition-colors flex items-center gap-1.5 " +
                  (selected
                    ? "border-gray-700 bg-gray-100 text-gray-900"
                    : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
                }
              >
                <UserAvatar
                  id={u.id}
                  initials={u.initials ?? u.name?.slice(0, 2).toUpperCase() ?? "?"}
                  color="#9ca3af"
                  name={u.name}
                  size="xs"
                  px={16}
                />
                <span>{u.name?.split(" ")[0] ?? u.name}</span>
                {u.homeCountry && (
                  <TeammateLocalTime
                    homeCountry={u.homeCountry}
                    className="text-[10px] text-gray-400 tabular-nums"
                  />
                )}
              </button>
            );
          })}
          {teammates.length === 0 && (
            <span className="text-[10px] text-gray-400">
              {entity
                ? "No active teammates on this entity yet."
                : "Pick an entity first."}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function EmailPurposePicker({
  purposes,
  setPurposes,
}: {
  purposes: ChannelPurpose[];
  setPurposes: (next: ChannelPurpose[]) => void;
}) {
  const catalogue = useChannelPurposes();
  function toggle(p: ChannelPurpose) {
    const isOn = purposes.includes(p);
    if (isOn) {
      setPurposes(purposes.filter((x) => x !== p));
      return;
    }
    /* If the operator was only on 'other' and ticks a real purpose,
       drop 'other' so we don't end up with ['other','admin']. */
    const base =
      purposes.length === 1 && purposes[0] === "other" ? [] : purposes;
    setPurposes([...base, p]);
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {catalogue.map((p) => {
        const selected = purposes.includes(p.id);
        const cls = CHANNEL_PURPOSE_CHIP_CLS[p.tone];
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => toggle(p.id)}
            aria-pressed={selected}
            className={
              "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
              (selected ? cls.selected : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
            }
          >
            {selected ? "✓ " : ""}
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

/* ─── Local primitives (mirror EditChannelCredentialsDrawer) ──────── */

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
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <div className="text-[11px] text-gray-500 mb-1">{label}</div>
      {children}
    </label>
  );
}

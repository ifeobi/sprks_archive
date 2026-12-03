"use client";

/* EditChannelCredentialsDrawer — credential entry for per-entity comms
 * channels (Email, WhatsApp Business).
 *
 * Opens from the Configure button on an EntityIntegrationCard. Fields
 * vary per catalogId:
 *
 *   email     → IMAP host/port + SMTP host/port + username + password
 *   whatsapp  → QR pairing flow (Baileys; worker generates the QR)
 *
 * Saves to public.integration_connections via patchConnection — the
 * `credentials` JSONB column. RLS locks the table to authenticated
 * users so the secret blob is not readable by the anon role.
 *
 * IONOS defaults (per sprks-api-old/.env.example):
 *   imapHost: imap.ionos.com   imapPort: 993
 *   smtpHost: smtp.ionos.com   smtpPort: 587
 *
 * The Save button persists credentials + flips status to 'disconnected'
 * (un-tested). The worker at api.sprks.net picks them up, attempts to
 * connect, and writes back either 'connected' or 'error'.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NumberField } from "@/ui/shared/NumberField";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import {
  patchConnection,
  deleteConnectionAwaited,
  useAllConnections,
  getWaTransport,
  waRepairState,
  reconcileWaStatus,
  type IntegrationConnection,
  type ChannelOwnership,
  getCatalogEntry,
} from "@/data/integrations";
import {
  CHANNEL_PURPOSE_CHIP_CLS,
  type ChannelPurpose,
  getChannelPurpose,
  useChannelPurposes,
} from "@/data/channel-purposes";
import { type Entity, type User } from "@/data/users";
import { useAllActiveUsers } from "@/data/usersHooks";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";

const inputCls =
  "w-full px-2 py-1.5 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-gray-400";

type EmailCredentials = {
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  user?: string;
  password?: string;
};

type Props = {
  open: boolean;
  connection: IntegrationConnection | null;
  onClose: () => void;
};

export function EditChannelCredentialsDrawer({ open, connection, onClose }: Props) {
  const toast = useToast();

  /* Local draft state. Reset whenever the drawer opens with a new
     connection. WhatsApp has no draft fields (QR pairing); the
     WhatsAppPairingSection manages its own polling state. */
  const [emailDraft, setEmailDraft] = useState<EmailCredentials>({});
  /* True while the awaited channel delete is in flight (Remove button). */
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!open || !connection) return;
    if (connection.catalogId === "email") {
      const c = (connection.credentials ?? {}) as EmailCredentials;
      setEmailDraft({
        imapHost: c.imapHost ?? "imap.ionos.com",
        imapPort: typeof c.imapPort === "number" ? c.imapPort : 993,
        smtpHost: c.smtpHost ?? "smtp.ionos.com",
        smtpPort: typeof c.smtpPort === "number" ? c.smtpPort : 587,
        user: c.user ?? "",
        password: c.password ?? "",
      });
    }
  }, [open, connection]);

  if (!open || !connection) return null;

  const catalog = getCatalogEntry(connection.catalogId);
  const isEmail = connection.catalogId === "email";
  const isWhatsApp = connection.catalogId === "whatsapp";

  function handleSaveEmail() {
    if (!connection) return;
    /* Minimal validation — host + user + password required. Port has
       defaults; an empty port falls back to 993 / 587. */
    if (!emailDraft.imapHost?.trim() || !emailDraft.smtpHost?.trim()) {
      toast.show("IMAP and SMTP hosts are required.");
      return;
    }
    if (!emailDraft.user?.trim() || !emailDraft.password?.trim()) {
      toast.show("Email address and password are required.");
      return;
    }
    patchConnection(connection.id, {
      credentials: {
        imapHost: emailDraft.imapHost.trim(),
        imapPort: emailDraft.imapPort ?? 993,
        smtpHost: emailDraft.smtpHost.trim(),
        smtpPort: emailDraft.smtpPort ?? 587,
        user: emailDraft.user.trim(),
        password: emailDraft.password,
      },
      /* Reset to disconnected — the worker will flip to connected once
         it successfully opens IMAP IDLE and authenticates SMTP. */
      status: "disconnected",
      lastTestedAt: undefined,
    });
    toast.show(`${connection.label}: credentials saved. Worker will test on next pass.`);
    onClose();
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      {/* Backdrop — dims + blurs the whole screen, including the settings drawer behind */}
      <div className="absolute inset-0 scrim-modal" onClick={onClose} aria-hidden="true" />
      {/* Centered modal — replaces the old right-side drawer so it no longer
          stacks on top of the Inbox-settings drawer. WhatsApp gets a wide
          two-pane shell: settings on the left, the pairing QR beside them
          with real room — never below the fold. */}
      <div
        className={
          "relative max-w-full max-h-[86vh] bg-white border border-gray-200 rounded-xl shadow-2xl flex flex-col overflow-hidden animate-[popIn_140ms_ease-out] " +
          (isWhatsApp ? "w-[880px]" : "w-[440px]")
        }
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div>
            <div className="text-[14px] font-semibold text-gray-900">
              Configure {catalog?.name ?? connection.catalogId}
            </div>
            <div className="text-[10px] text-gray-500 mt-0.5">
              {connection.label}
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
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {isEmail && (
            <div className="space-y-5">
              <OwnerPurposeEditor connection={connection} />
              <Section title="Inbound (IMAP)">
                <Field label="IMAP host">
                  <input
                    type="text"
                    value={emailDraft.imapHost ?? ""}
                    onChange={(e) =>
                      setEmailDraft((d) => ({ ...d, imapHost: e.target.value }))
                    }
                    className={inputCls}
                    placeholder="imap.ionos.com"
                    autoComplete="off"
                  />
                </Field>
                <Field label="IMAP port">
                  <NumberField
                    kind="plain"
                    decimals={0}
                    value={emailDraft.imapPort}
                    onChange={(n) =>
                      setEmailDraft((d) => ({
                        ...d,
                        imapPort: n ?? undefined,
                      }))
                    }
                    className={inputCls}
                    placeholder="993"
                  />
                </Field>
              </Section>

              <Section title="Outbound (SMTP)">
                <Field label="SMTP host">
                  <input
                    type="text"
                    value={emailDraft.smtpHost ?? ""}
                    onChange={(e) =>
                      setEmailDraft((d) => ({ ...d, smtpHost: e.target.value }))
                    }
                    className={inputCls}
                    placeholder="smtp.ionos.com"
                    autoComplete="off"
                  />
                </Field>
                <Field label="SMTP port">
                  <NumberField
                    kind="plain"
                    decimals={0}
                    value={emailDraft.smtpPort}
                    onChange={(n) =>
                      setEmailDraft((d) => ({
                        ...d,
                        smtpPort: n ?? undefined,
                      }))
                    }
                    className={inputCls}
                    placeholder="587"
                  />
                </Field>
              </Section>

              <Section title="Login">
                <Field label="Email address (username)">
                  <input
                    type="email"
                    value={emailDraft.user ?? ""}
                    onChange={(e) =>
                      setEmailDraft((d) => ({ ...d, user: e.target.value }))
                    }
                    className={inputCls}
                    placeholder="redacted@example.invalid"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Password">
                  <input
                    type="password"
                    value={emailDraft.password ?? ""}
                    onChange={(e) =>
                      setEmailDraft((d) => ({ ...d, password: e.target.value }))
                    }
                    className={inputCls}
                    placeholder="••••••••••••"
                    autoComplete="new-password"
                  />
                </Field>
                <div className="text-[10px] text-gray-400 leading-relaxed">
                  Stored in Supabase (RLS-locked to authenticated users). The worker at
                  api.sprks.net reads credentials, opens an IMAP-IDLE connection to pull
                  new mail in real time, and authenticates SMTP for outbound replies.
                </div>
              </Section>
            </div>
          )}

          {isWhatsApp && (
            <div className="md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-6 space-y-5 md:space-y-0">
              <div className="space-y-5 min-w-0">
                <OwnerPurposeEditor connection={connection} />
                <WaTransportChooser connection={connection} />
              </div>
              {/* The pairing pane sits BESIDE the settings — the QR gets the
                  full column height instead of scrolling in under the fold. */}
              <div className="min-w-0 md:border-l md:border-gray-100 md:pl-6">
                <WaConnectPane connection={connection} />
              </div>
            </div>
          )}

          {!isEmail && !isWhatsApp && (
            <Section title="Generic credentials">
              <div className="text-[11px] text-gray-500 leading-relaxed">
                No specialised form for{" "}
                <span className="font-medium text-gray-700">{catalog?.name}</span> yet.
                Generic API-key / notes credential entry is on the integrations brief
                roadmap.
              </div>
            </Section>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-end gap-2 shrink-0">
          {(isEmail || isWhatsApp) && (
            <button
              type="button"
              disabled={removing}
              onClick={() => {
                if (!connection) return;
                const conn = connection;
                confirmDialog({
                  title: `Remove "${conn.label}"?`,
                  body: isWhatsApp
                    ? "This number stops syncing into SPRKS. Chats already in the Inbox stay."
                    : "The worker stops monitoring this inbox. Mail already in the Inbox stays.",
                  tone: "red",
                  confirmLabel: "Remove",
                  onConfirm: () => {
                    void (async () => {
                      setRemoving(true);
                      const res = await deleteConnectionAwaited(conn.id);
                      setRemoving(false);
                      if (!res.ok) {
                        toast.show(`Couldn't remove — ${res.error}`);
                        return;
                      }
                      /* Only claim the phone was unlinked when WhatsApp
                         actually confirmed it — otherwise say what's left. */
                      toast.show(
                        isWhatsApp && !res.deviceUnlinked
                          ? `Removed ${conn.label}. Unlink it on your phone too, under Linked devices.`
                          : `Removed ${conn.label}.`,
                      );
                      onClose();
                    })();
                  },
                });
              }}
              className="mr-auto px-3 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 disabled:opacity-50"
            >
              {removing
                ? "Removing…"
                : isWhatsApp
                  ? "Remove this number"
                  : "Remove this inbox"}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
          >
            Cancel
          </button>
          {isEmail && (
            <button
              type="button"
              onClick={handleSaveEmail}
              className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
            >
              Save credentials
            </button>
          )}
        </div>
      </div>
      <style>{`@keyframes popIn{from{opacity:0}to{opacity:1}}`}</style>
    </div>,
    /* Portal into `.sprks-root`, NOT document.body — the scrim's dim var
       (--scrim-modal-bg) and the dark-mode var-flip both live on .sprks-root,
       so a body-level portal blurs but never dims (and renders light in dark
       mode). Matches the Inquiries / Production / AttachmentChips portals. */
    document.querySelector(".sprks-root") ?? document.body,
  );
}

/* ─── Owner + Purpose editor ─────────────────────────────────────────
 *
 * Sits at the top of the Edit drawer body for messaging channels (email +
 * WhatsApp). Edits land instantly via patchConnection — no separate Save
 * button — because the underlying mutations are atomic and cheap, and the
 * pattern matches how the drawer's status / lastTestedAt flips already
 * work elsewhere.
 *
 * Owner downgrade (Personal → Shared) warns the operator before applying
 * because visibility scope widens — everyone on the entity team will
 * suddenly see the thread. Upgrade (Shared → Personal) is silent because
 * the visibility narrows safely.
 *
 * Purpose changes are non-destructive — just a tag flip — so no warning. */
function OwnerPurposeEditor({ connection }: { connection: IntegrationConnection }) {
  const toast = useToast();
  const allUsers = useAllActiveUsers();
  const allConnections = useAllConnections();
  const purposeCatalogue = useChannelPurposes();
  const [ownerSheetOpen, setOwnerSheetOpen] = useState(false);

  /* The parent passes `connection` once at open time; subsequent
     patchConnection calls update the global store but not this prop.
     Re-read from the live store every render so chip selection reflects
     the latest state immediately. */
  const live =
    allConnections.find((c) => c.id === connection.id) ?? connection;

  const entity = live.entityId as Entity | undefined;
  const teammates: User[] = useMemo(() => {
    if (!entity) return [];
    return allUsers.filter((u) => u.entityScope.includes(entity) && u.active);
  }, [allUsers, entity]);

  const ownership = live.ownership ?? { kind: "shared" };
  /* Multi-select: one inbox commonly serves multiple purposes
     (info@ runs admin + shipping + customer service). Empty array is
     treated as ['other'] downstream — never persisted empty. */
  const purposes: ChannelPurpose[] =
    live.purposes && live.purposes.length > 0 ? live.purposes : ["other"];

  const ownerLabel =
    ownership.kind === "personal"
      ? (allUsers.find((u) => u.id === ownership.userId)?.name?.split(" ")[0] ??
        "Teammate")
      : "Shared — entity team";

  function setOwnership(next: ChannelOwnership) {
    const apply = () => {
      patchConnection(live.id, { ownership: next });
      toast.show(
        next.kind === "personal"
          ? `Owner set to personal — only the chosen teammate sees this thread now.`
          : `Owner set to shared — anyone on the team can answer.`,
      );
      setOwnerSheetOpen(false);
    };
    if (ownership.kind === "personal" && next.kind === "shared") {
      confirmDialog({
        title: "Switch this channel to shared?",
        body: "Everyone on the entity team will see the thread.",
        confirmLabel: "Switch",
        onConfirm: apply,
      });
      return;
    }
    apply();
  }

  /* Toggle a single purpose on/off in the array. Last purpose can't
     be removed — every connection must have at least one (auto-falls
     back to 'other'). If the array is currently the default ['other']
     and the operator ticks a real purpose, 'other' is dropped so we
     don't end up with ['other','admin']. */
  function togglePurpose(p: ChannelPurpose) {
    const isOn = purposes.includes(p);
    let next: ChannelPurpose[];
    if (isOn) {
      next = purposes.filter((x) => x !== p);
      if (next.length === 0) next = ["other"];
    } else {
      const base = purposes.length === 1 && purposes[0] === "other"
        ? []
        : purposes;
      next = [...base, p];
    }
    patchConnection(live.id, { purposes: next });
    toast.show(
      isOn
        ? `Removed ${getChannelPurpose(p)?.label}.`
        : `Added ${getChannelPurpose(p)?.label}.`,
    );
  }

  return (
    <Section title="Ownership + purpose">
      <div className="space-y-3">
        {/* Owner row */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-gray-500">Owner</div>
            <div className="text-[12px] text-gray-900 mt-0.5 flex items-center gap-1.5">
              {ownership.kind === "personal" ? (
                <>
                  <UserAvatar
                    id={ownership.userId}
                    initials={
                      allUsers.find((u) => u.id === ownership.userId)
                        ?.initials ?? "··"
                    }
                    color="#9ca3af"
                    name={allUsers.find((u) => u.id === ownership.userId)?.name}
                    size="xs"
                    px={16}
                  />
                  <span>{ownerLabel} · personal</span>
                </>
              ) : (
                <span>{ownerLabel}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOwnerSheetOpen((o) => !o)}
            className="px-2 py-0.5 text-[10px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50 shrink-0"
          >
            {ownerSheetOpen ? "Done" : "Change"}
          </button>
        </div>

        {ownerSheetOpen && (
          <div className="border border-gray-200 rounded bg-gray-50/50 px-3 py-2 space-y-2">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setOwnership({ kind: "shared" })}
                className={
                  "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
                  (ownership.kind === "shared"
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
                    ownership.kind === "personal"
                      ? ownership.userId
                      : teammates[0].id;
                  setOwnership({ kind: "personal", userId: firstId });
                }}
                disabled={teammates.length === 0}
                className={
                  "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
                  (ownership.kind === "personal"
                    ? "border-gray-700 bg-gray-100 text-gray-900"
                    : teammates.length === 0
                      ? "border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed"
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
                }
              >
                Personal — one teammate
              </button>
            </div>
            {ownership.kind === "personal" && (
              <div className="flex flex-wrap gap-1.5">
                {teammates.map((u) => {
                  const selected = ownership.userId === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setOwnership({ kind: "personal", userId: u.id })
                      }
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
                    </button>
                  );
                })}
                {teammates.length === 0 && (
                  <span className="text-[10px] text-gray-400">
                    No active teammates on this entity yet.
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Purpose row — multi-select. Tap a chip to add, tap again to
            remove. At least one purpose is always selected. */}
        <div>
          <div className="text-[11px] text-gray-500 mb-1">
            Purpose <span className="text-gray-400">(pick any that apply)</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {purposeCatalogue.map((p) => {
              const selected = purposes.includes(p.id);
              const cls = CHANNEL_PURPOSE_CHIP_CLS[p.tone];
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => togglePurpose(p.id)}
                  aria-pressed={selected}
                  className={
                    "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
                    (selected
                      ? cls.selected
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
                  }
                >
                  {selected ? "✓ " : ""}
                  {p.label}
                </button>
              );
            })}
          </div>
          {purposes.length > 0 && (
            <div className="text-[10px] text-gray-400 leading-relaxed mt-1.5">
              {purposes
                .map((id) => getChannelPurpose(id)?.label)
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

/* ─── WhatsApp transport chooser ─────────────────────────────────────────
 * Lets an admin switch a WhatsApp number between "Linked phone" (QR —
 * free, works today, 24h advisory) and "Official business number"
 * (WhatsApp Business Platform — Meta-enforced 24h + templates; the
 * integration itself is a later paid piece, so that path is honestly
 * gated rather than showing a fake QR). Live-binds to the store so the
 * toggle reflects patchConnection immediately. Options only — the
 * pairing / official pane renders beside it in WaConnectPane. */
function WaTransportChooser({
  connection,
}: {
  connection: IntegrationConnection;
}) {
  const toast = useToast();
  const allConnections = useAllConnections();
  const live =
    allConnections.find((c) => c.id === connection.id) ?? connection;
  const transport = getWaTransport(live);

  function choose(next: "linked_phone" | "official") {
    if (next === transport) return;
    /* Flip the worker state alongside the transport choice. Official
       rests at 'disabled' so the worker stops/avoids a Baileys socket on
       it (its Cloud-API transport is a separate, not-yet-connected step);
       back to linked_phone goes 'disconnected' so the worker re-pairs. */
    patchConnection(connection.id, {
      waTransport: next,
      status: reconcileWaStatus(next, live.status),
    });
    toast.show(
      next === "official"
        ? "Set to Official business number. The official connection isn't set up yet — this number won't send until it is."
        : "Set to Linked phone — scan the QR to start messaging.",
    );
  }

  return (
    <Section title="How this number connects">
      <div className="space-y-1.5">
        {(
          [
            {
              id: "linked_phone" as const,
              title: "Linked phone",
              desc: "QR-paired. Free, message anytime, no 24h rule. Works today.",
            },
            {
              id: "official" as const,
              title: "Official business number",
              desc: "WhatsApp Business Platform. Per-conversation cost; 24h rule + approved templates enforced. Not connected yet.",
            },
          ]
        ).map((opt) => {
          const selected = transport === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => choose(opt.id)}
              className={
                "w-full text-left rounded border px-3 py-2 transition-colors " +
                (selected
                  ? "border-gray-700 bg-gray-50"
                  : "border-gray-200 bg-white hover:bg-gray-50")
              }
            >
              <div className="flex items-center gap-2">
                <span
                  className={
                    "w-3 h-3 rounded-full border " +
                    (selected
                      ? "border-gray-700 bg-gray-700"
                      : "border-gray-300")
                  }
                />
                <span className="text-[12px] font-medium text-gray-900">
                  {opt.title}
                </span>
                {opt.id === "official" && (
                  <span className="text-[9px] font-medium text-amber-700 border border-amber-300 rounded px-1 py-0.5">
                    coming later
                  </span>
                )}
              </div>
              <div className="text-[10px] text-gray-500 leading-relaxed mt-1">
                {opt.desc}
              </div>
            </button>
          );
        })}
      </div>
    </Section>
  );
}

/* The right-hand pane: QR pairing for a linked phone, or the honest
 * "official number isn't connected yet" explainer. Live-binds so a
 * transport flip on the left swaps this pane immediately. */
function WaConnectPane({ connection }: { connection: IntegrationConnection }) {
  const allConnections = useAllConnections();
  const live =
    allConnections.find((c) => c.id === connection.id) ?? connection;
  const transport = getWaTransport(live);

  if (transport === "linked_phone") {
    return <WhatsAppPairingSection connectionId={connection.id} />;
  }
  return (
    <Section title="Official business number">
      <div className="rounded border border-amber-200 bg-amber-50/60 px-3 py-3 space-y-2 text-[11px] text-amber-900/90 leading-relaxed">
        <div className="font-medium text-amber-900">
          Saved as an official number — not connected yet.
        </div>
        <div>
          Going live takes three steps: verify the business with Meta
          (your side, a few days), register a number to it, then connect
          it to SPRKS. That final connect step isn&apos;t available yet,
          so nothing sends on this number until it is.
        </div>
        <div>
          To message today instead, switch to{" "}
          <span className="font-medium">Linked phone</span> (scan a QR —
          free, works now).
        </div>
      </div>
    </Section>
  );
}

/* ─── WhatsApp pairing UI ───────────────────────────────────────────────
 *
 * Polls the worker at worker.sprks.net every 2 seconds while the drawer
 * is open. Shows:
 *   - "Waiting for QR..." spinner before the first QR arrives.
 *   - The QR image when status='disconnected' AND a QR is available.
 *   - "Paired with ..." confirmation when status='connected'.
 *   - "Re-pair needed" + button when status='needs_repair'.
 *   - Friendly error banner if the worker is unreachable.
 *
 * The worker URL comes from NEXT_PUBLIC_SPRKS_WORKER_URL, defaulting to
 * https://worker.sprks.net. Local-dev override possible by setting that
 * env to e.g. http://localhost:3000. */

const WORKER_URL =
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_SPRKS_WORKER_URL) ||
  "https://worker.sprks.net";

type QrPollResponse = {
  status: "connected" | "disconnected" | "needs_repair" | "error" | string;
  qr: string | null;
  qr_age_seconds: number | null;
  needs_scan: boolean;
};

export function WhatsAppPairingSection({ connectionId }: { connectionId: string }) {
  const toast = useToast();
  const allConnections = useAllConnections();
  const [pollState, setPollState] = useState<
    | { kind: "loading" }
    | { kind: "error"; error: string }
    | { kind: "ready"; resp: QrPollResponse }
  >({ kind: "loading" });
  /* The full session reset (/api/wa/repair) — parks the line, clears the dead
     Baileys auth on the worker, and releases it so a FRESH listener pairs from
     scratch. Runs server-side (~20-35 s), so closing the drawer mid-way is
     safe; this local state only covers the window before the server's own
     stamp is visible, and a failure this browser saw. */
  const [repair, setRepair] = useState<{
    phase: "idle" | "running" | "failed";
    error?: string;
  }>({ phase: "idle" });
  /* The AUTHORITATIVE running/stranded signal — the row's own repair stamp.
     Reading the server rather than local state means a drawer reopened
     mid-reset shows "Resetting…" instead of a stale failure, and a browser
     that gave up waiting doesn't claim a failure the server didn't have. */
  const liveRow = allConnections.find((c) => c.id === connectionId);
  const serverRepair = liveRow ? waRepairState(liveRow) : "none";
  const isResetting = repair.phase === "running" || serverRepair === "running";
  /* "Opening the socket…" with no QR for >30 s means the worker is almost
     certainly re-trying a DEAD session (it never emits a QR in that state) —
     surface the reset instead of spinning forever. */
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const waitingSinceRef = useRef<number | null>(null);

  useEffect(() => {
    const waiting =
      !isResetting &&
      repair.phase === "idle" &&
      pollState.kind === "ready" &&
      pollState.resp.status === "disconnected" &&
      !pollState.resp.qr;
    if (!waiting) {
      waitingSinceRef.current = null;
      if (waitedTooLong) setWaitedTooLong(false);
      return;
    }
    if (waitingSinceRef.current === null) {
      waitingSinceRef.current = Date.now();
    } else if (
      Date.now() - waitingSinceRef.current > 30_000 &&
      !waitedTooLong
    ) {
      setWaitedTooLong(true);
    }
  }, [pollState, repair.phase, isResetting, waitedTooLong]);

  async function startRepair() {
    setRepair({ phase: "running" });
    setWaitedTooLong(false);
    waitingSinceRef.current = null;
    /* No client-side abort: the sequence is deliberately slow and a browser
       timeout would report a failure the SERVER never had. If this request is
       lost, the row's own repair stamp still drives the panes below. */
    try {
      const res = await fetch(`/api/wa/repair/${connectionId}`, {
        method: "POST",
        credentials: "same-origin",
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      setRepair({ phase: "idle" });
      /* Report only what the request actually confirmed: the old session was
         cleared and the line released. It does NOT confirm the worker opened a
         listener or emitted anything — promising a QR here would be a claim the
         response can't back, and the QR pane's own poll is what proves arrival
         (Codex ship-gate, 2026-07-28). */
      toast.show("Old session cleared — watching for a fresh QR.");
    } catch (err) {
      setRepair({
        phase: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    // Poll fast (~600ms) while pairing so the QR appears ~as soon as
    // Baileys emits it, instead of up to 2s of dead wait. Self-scheduling
    // timeout (not setInterval) so a slow request never overlaps the next,
    // and so the cadence can change once the session connects.
    const POLL_MS = 600;
    // Grace before the "unreachable" banner: a (re)starting worker or a
    // just-created row can miss the first polls while Baileys opens its
    // socket. Ride out ~4.5s of misses before crying wolf; any success
    // resets it. (A 200 with no qr isn't a failure — it renders "Waiting".)
    const FAILURE_GRACE = Math.ceil(4500 / POLL_MS);

    async function tick() {
      let connected = false;
      try {
        const res = await fetch(`/api/worker/wa/qr/${connectionId}`, {
          method: "GET",
          // Same-origin proxy — send the Supabase session cookie so the
          // proxy can auth-gate the call.
          credentials: "same-origin",
          // Cache: never — we want fresh QR every poll.
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const resp = (await res.json()) as QrPollResponse;
        failures = 0;
        connected = resp.status === "connected";
        if (!cancelled) setPollState({ kind: "ready", resp });
      } catch (err) {
        failures++;
        if (!cancelled && failures >= FAILURE_GRACE) {
          setPollState({
            kind: "error",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      // Fast while pairing so the QR shows promptly; once connected, ease
      // off to a gentle keep-alive (still catches an unpair / dropped
      // session without reopening the drawer).
      if (!cancelled) {
        timer = setTimeout(tick, connected ? 3000 : POLL_MS);
      }
    }

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [connectionId]);

  function handleLogout() {
    confirmDialog({
      title: "Unpair this WhatsApp account?",
      body: "You'll need to scan a new QR to reconnect.",
      tone: "red",
      confirmLabel: "Unpair",
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/worker/wa/logout/${connectionId}`, {
            method: "POST",
            credentials: "same-origin",
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          toast.show("WhatsApp unpaired.");
        } catch (err) {
          toast.show(`Unpair failed: ${err instanceof Error ? err.message : err}`);
        }
      },
    });
  }

  /* Every pane shares one tall, centered stage so the right-hand column
     doesn't jump between states. */
  const stageCls =
    "flex flex-col items-center justify-center gap-3 min-h-[440px] text-center px-4";

  return (
    <Section title="WhatsApp pairing (Baileys)">
      <div className="text-[11px] text-gray-600 leading-relaxed">
        WhatsApp pairs via QR scan. On your phone: Settings → Linked devices → Link a
        device → scan the QR. The session persists so the worker reconnects after
        restarts.
      </div>

      {isResetting && (
        <div className={stageCls}>
          <span className="w-7 h-7 rounded-full border-2 border-gray-200 border-t-gray-500 animate-spin" />
          <div className="text-[12px] font-medium text-gray-900">
            Resetting this number&apos;s pairing…
          </div>
          <div className="text-[11px] text-gray-500 max-w-[300px] leading-relaxed">
            Clearing the old session first — your fresh QR appears here in about
            half a minute. Closing this window won&apos;t interrupt it.
          </div>
        </div>
      )}

      {!isResetting && repair.phase === "failed" && (
        <div className={stageCls}>
          <span className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[18px] font-semibold flex items-center justify-center">!</span>
          <div className="text-[12px] font-medium text-gray-900">
            The reset didn&apos;t finish
          </div>
          <div className="text-[11px] text-gray-500 max-w-[300px] leading-relaxed">
            {repair.error ?? "Something went wrong on the pairing service."}
          </div>
          <button
            type="button"
            onClick={() => void startRepair()}
            className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
          >
            Try again
          </button>
        </div>
      )}

      {!isResetting && repair.phase !== "failed" && pollState.kind === "loading" && (
        <div className={stageCls}>
          <span className="w-7 h-7 rounded-full border-2 border-gray-200 border-t-gray-500 animate-spin" />
          <div className="text-[12px] text-gray-500">Checking this number&apos;s pairing…</div>
        </div>
      )}

      {!isResetting && repair.phase !== "failed" && pollState.kind === "error" && (
        <div className={stageCls}>
          <span className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[18px] font-semibold flex items-center justify-center">!</span>
          <div className="text-[12px] font-medium text-gray-900">Can&apos;t reach the pairing service</div>
          <div className="text-[11px] text-gray-500 max-w-[300px] leading-relaxed">
            The worker isn&apos;t responding right now. Your QR code will appear here
            automatically the moment it&apos;s back — just keep this open.
          </div>
          <code className="text-[9px] text-gray-400">{WORKER_URL}</code>
        </div>
      )}

      {!isResetting && repair.phase !== "failed" && pollState.kind === "ready" && (() => {
        const { resp } = pollState;
        if (resp.status === "connected") {
          return (
            <>
              <div className="border border-emerald-200 bg-emerald-50 text-emerald-800 text-[12px] px-3 py-2 rounded flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>Connected — WhatsApp paired.</span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="mt-2 px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
              >
                Unpair this device
              </button>
            </>
          );
        }
        if (resp.status === "needs_repair") {
          return (
            <div className={stageCls}>
              <div className="border border-amber-200 bg-amber-50 text-amber-800 text-[12px] px-3 py-2 rounded text-left">
                <strong>Re-pair needed.</strong> The session was logged out (phone
                offline &gt;14 days, or unpaired from the phone). One click clears
                the old session and starts a fresh QR.
              </div>
              <button
                type="button"
                onClick={() => void startRepair()}
                className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
              >
                Generate new QR
              </button>
            </div>
          );
        }
        if (resp.status === "disabled") {
          /* A reset that was interrupted mid-way (or a line someone parked). */
          return (
            <div className={stageCls}>
              <div className="text-[12px] font-medium text-gray-900">
                This number is paused
              </div>
              <div className="text-[11px] text-gray-500 max-w-[300px] leading-relaxed">
                A reset was started but didn&apos;t finish. Start a fresh pairing to
                bring the number back.
              </div>
              <button
                type="button"
                onClick={() => void startRepair()}
                className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
              >
                Start fresh pairing
              </button>
            </div>
          );
        }
        if (resp.qr) {
          return (
            <div className="flex flex-col items-center justify-center gap-4 py-4 min-h-[440px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resp.qr}
                alt="WhatsApp pairing QR code"
                className="w-72 h-72 rounded-xl bg-white p-3 shadow-md"
              />
              {resp.qr_age_seconds !== null && (
                <QrCountdown qr={resp.qr} ageSeconds={resp.qr_age_seconds} />
              )}
              <div className="text-[11px] text-gray-500 text-center max-w-[300px] leading-relaxed">
                Scan with your phone — the code refreshes itself, so just leave this
                open until it connects.
              </div>
            </div>
          );
        }
        if (waitedTooLong) {
          /* >30 s at "opening the socket" with no QR. Worded for BOTH cases —
             a jammed stored session and a brand-new line that never had one —
             because this same pane renders inside the add-a-number flow, where
             claiming a stale session would be a lie. The reset is safe either
             way: on a new line it just restarts the pairing attempt. */
          return (
            <div className={stageCls}>
              <span className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[18px] font-semibold flex items-center justify-center">!</span>
              <div className="text-[12px] font-medium text-gray-900">
                Still no code
              </div>
              <div className="text-[11px] text-gray-500 max-w-[300px] leading-relaxed">
                The pairing service isn&apos;t handing one out. Starting the
                pairing over usually clears it.
              </div>
              <button
                type="button"
                onClick={() => void startRepair()}
                className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
              >
                Start the pairing over
              </button>
            </div>
          );
        }
        return (
          <div className={stageCls}>
            <span className="w-7 h-7 rounded-full border-2 border-gray-200 border-t-gray-500 animate-spin" />
            <div className="text-[12px] text-gray-500">Opening the WhatsApp socket…</div>
            <div className="text-[10px] text-gray-400">Your QR will appear in a moment.</div>
          </div>
        );
      })()}
    </Section>
  );
}

/* QR validity countdown — a depleting ring + seconds so the operator can see
   the code is live and rotating. WhatsApp rotates the linked-device QR every
   ~20s; the worker reports the current code's age so the ring stays honest. */
function QrCountdown({ qr, ageSeconds }: { qr: string; ageSeconds: number | null }) {
  const WINDOW = 20;
  const [left, setLeft] = useState(WINDOW);
  useEffect(() => {
    setLeft(Math.max(1, WINDOW - Math.min(WINDOW, ageSeconds ?? 0)));
    const id = setInterval(() => {
      setLeft((l) => (l > 1 ? l - 1 : WINDOW));
    }, 1000);
    return () => clearInterval(id);
    // Reseed only when the code itself changes — a fresh QR resets the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qr]);
  const R = 15;
  const C = 2 * Math.PI * R;
  const low = left <= 5;
  return (
    <div className="flex items-center gap-2 text-gray-500">
      <svg width="40" height="40" viewBox="0 0 40 40">
        <circle cx="20" cy="20" r={R} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="3" />
        <circle
          cx="20"
          cy="20"
          r={R}
          fill="none"
          stroke={low ? "#f59e0b" : "#10b981"}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - left / WINDOW)}
          transform="rotate(-90 20 20)"
          style={{ transition: "stroke-dashoffset 0.95s linear" }}
        />
        <text x="20" y="20" textAnchor="middle" dominantBaseline="central" fontSize="12" fontWeight="600" fill="currentColor">
          {left}
        </text>
      </svg>
      <span className="text-[11px]">Code refreshes in {left}s</span>
    </div>
  );
}

/* ─── Local helpers (mirror EntityEditDrawer's Section + Field) ──────── */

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

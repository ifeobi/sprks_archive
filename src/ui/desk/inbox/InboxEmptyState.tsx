"use client";

/* InboxEmptyState — surface rendered when the Inbox conversation list
 * is empty. Two flavours:
 *
 *  1. No channels connected ANYWHERE → onboarding: link an email /
 *     WhatsApp / live-chat from Settings.
 *  2. Channels connected, but no messages have arrived yet → patient-
 *     waiting state: "Worker is listening on N channels. First inbound
 *     will appear here."
 *
 * Without this, the operator on a fresh Inbox sees blank space. Now
 * the empty state tells them whether the system is waiting on them
 * (configure channels) or on the world (no inbound yet).
 */

import { useState } from "react";
import {
  useAllConnections,
  useConnectionsHydrated,
  retryConnection,
  isOfficialWhatsAppSetup,
  type IntegrationConnection,
} from "@/data/integrations";
import { useToast } from "@/ui/Toast";
import { ChannelIcon, channelWord } from "@/ui/Icons";
import { expandEntityFilter, type AllEntityId } from "@/ui/tokens";
import { AddEmailAccountDrawer } from "./AddEmailAccountDrawer";
import { AddWhatsAppDrawer } from "./AddWhatsAppDrawer";
import { EditChannelCredentialsDrawer } from "@/ui/operations/EditChannelCredentialsDrawer";

interface Props {
  onNavigate?: (id: string, filter?: string) => void;
  /** When set, the list was non-empty BEFORE filters were applied —
   *  the user is just looking at an over-narrow filter combo. */
  filtered?: boolean;
  /** Accounting entity of the Inbox's current top-nav filter (br/oj/gd —
   *  brands aa/aj/hd already rolled up to oj by the caller). Pre-selects
   *  the entity chip when the operator opens the Add-email drawer so it
   *  matches the inbox they're standing in. */
  defaultEntity?: "br" | "oj" | "gd";
  /** The EXACT top-nav entity/brand filter (br/oj/gd/aa/aj/…). Scopes the
   *  channel-health cards to the SAME set the conversation list shows, so a
   *  brand sub-filter (aj) doesn't surface parent-OJ channels. Distinct from
   *  defaultEntity, which rolls up to the legal entity for the Add-channel
   *  drawer's pre-select. */
  scopeEntity?: AllEntityId;
}

export function InboxEmptyState({ onNavigate, filtered, defaultEntity, scopeEntity }: Props) {
  const connections = useAllConnections();
  /* `hydrated` flips true only after the first Supabase fetch of
     integration_connections resolves. Used to keep the empty state on
     a neutral "loading" message during that ~1 s window instead of
     flashing the onboarding prompt — on an account that DOES have a
     channel the onboarding flash reads as wrong every single refresh. */
  const hydrated = useConnectionsHydrated();
  const [addEmailOpen, setAddEmailOpen] = useState(false);
  const [addWhatsAppOpen, setAddWhatsAppOpen] = useState(false);
  const [editing, setEditing] = useState<IntegrationConnection | null>(null);

  /* Scope the channel-health cards to the SAME set the conversation list is
     filtered to. The top-nav filter expands a parent legal entity (oj) to its
     brand storefronts (aa/aj/hd/…) but keeps a brand selection (aj) exact —
     identical to the inbox query's expandEntity(). A channel's "produced
     entity" is the brand it carries when it has one (a branded WhatsApp line
     stamps its conversations with that brand) else its legal entity. Matching
     on that keeps the cards consistent with the list: under an AJ filter a
     bare OJ email no longer makes the AJ inbox falsely claim it's "listening".
     scopeEntity unset → show all (defensive; the caller always passes one). */
  const scopeGroup = scopeEntity ? (expandEntityFilter(scopeEntity) as string[]) : null;
  const inSelectedEntity = (c: IntegrationConnection) => {
    if (!scopeGroup) return true;
    /* Key on the channel's LEGAL entity, NOT its brand. The conversation list
       stamps every row's `entity` with the legal entity (a branded OJ WhatsApp
       line writes entity="oj", never "aj"), so keying the card on the brand made
       it show under a brand sub-filter (AJ/AA/HD) where the list surfaces none of
       its traffic — a false "listening" card. A null entity_id reads as BR
       (the list folds NULL into the BR group), so a legacy row stays under BR. */
    const produced = (c.entityId ?? "br").toLowerCase();
    return scopeGroup.includes(produced);
  };

  /* Connected channels we care about for the listening-state. Email
     reads via IMAP-IDLE, WhatsApp via Baileys, live-chat via socket. */
  const connectedChannels = connections.filter(
    (c) =>
      c.status === "connected" &&
      inSelectedEntity(c) &&
      (c.catalogId === "email" ||
        c.catalogId === "whatsapp" ||
        c.catalogId === "livechat"),
  );
  /* Any messaging rows AT ALL — including disconnected-and-saving-creds —
     means setup is in flight; the worker will flip status to connected
     once it pulls the row. Surfacing this prevents the "I just saved
     credentials, why does the empty state still say zero?" confusion.
     Covers both email AND WhatsApp so a stuck WA pairing is just as
     visible as a failed IMAP login. */
  const pendingMessagingChannels = connections.filter(
    (c) =>
      (c.catalogId === "email" || c.catalogId === "whatsapp") &&
      c.status !== "connected" &&
      inSelectedEntity(c) &&
      /* An official WhatsApp number that's saved-but-not-connected isn't
         "setup in flight" — nothing is connecting until its Cloud-API
         transport is wired. Don't surface it as a pending/Connecting row
         or the empty state would falsely imply a channel is on its way. */
      !isOfficialWhatsAppSetup(c),
  );
  const hasAnyChannel = connectedChannels.length > 0;

  if (filtered) {
    return (
      <div className="text-center py-12 px-4 text-[11px] text-gray-500">
        No conversations match the current filter.
        <br />
        <span className="text-gray-400">Widen the filter or clear it.</span>
      </div>
    );
  }

  /* Hydration not done yet — keep the surface neutral. We don't yet
     know whether there's a connected channel; showing the onboarding
     prompt during this window is a false negative on every refresh
     for accounts that DO have a channel. */
  if (!hydrated) {
    return (
      <div className="text-center py-10 px-6">
        <div className="text-[14px] font-semibold text-gray-800 mb-2">
          Loading inbox…
        </div>
        <div className="text-[12px] text-gray-500 leading-relaxed max-w-sm mx-auto">
          Checking which channels are connected.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="text-center py-10 px-6">
        <div className="text-[14px] font-semibold text-gray-800 mb-2">
          {hasAnyChannel
            ? "Listening for the first message"
            : "Connect a channel to start"}
        </div>
        <div className="text-[12px] text-gray-500 leading-relaxed mb-4 max-w-sm mx-auto">
          {hasAnyChannel ? (
            <>
              Your worker is listening on{" "}
              <span className="font-medium text-gray-700">
                {connectedChannels.length} channel
                {connectedChannels.length === 1 ? "" : "s"}
              </span>
              . The first real inbound (email or WhatsApp) lands here within
              seconds.
            </>
          ) : (
            <>
              SPRKS Inbox shows real messages from your email, WhatsApp, and
              storefront live-chat. Pick a channel below — both wire in one
              drawer, no hunting through settings.
            </>
          )}
        </div>

        {/* Primary CTAs — give the operator a one-click path to the
            credentials form, not a deep-link to a hidden tab. */}
        {!hasAnyChannel && (
          <div className="inline-flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setAddEmailOpen(true)}
              className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
            >
              + Add email account
            </button>
            <button
              type="button"
              onClick={() => setAddWhatsAppOpen(true)}
              className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
            >
              + Pair WhatsApp
            </button>
          </div>
        )}

        {/* Channel chips — when channels exist, show which ones are live. */}
        {hasAnyChannel && (
          <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-1.5">
            {connectedChannels.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-[10px] font-medium text-emerald-700"
                title={`${channelWord(c.catalogId)} · ${c.label}`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                {channelWord(c.catalogId)}
              </span>
            ))}
          </div>
        )}

        {/* In-flight email accounts — credentials saved but worker
            hasn't confirmed connection yet. Per-account row so each
            pending account shows its own status + error reason + a
            Retry button. Without this, operators see a red dot with
            zero context and can't tell auth-failed from host-
            unreachable from SSL-failed. */}
        {pendingMessagingChannels.length > 0 && (
          <div className="mt-4 max-w-md mx-auto text-left">
            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-1.5 text-center">
              Connecting
            </div>
            <div className="space-y-2">
              {pendingMessagingChannels.map((c) => (
                <PendingChannelRow
                  key={c.id}
                  connection={c}
                  onEdit={() => setEditing(c)}
                />
              ))}
            </div>
            <div className="text-[10px] text-gray-400 mt-2 leading-relaxed text-center">
              Red means the last attempt failed — the worker stops retrying
              so it doesn&apos;t lock the account or session. Click{" "}
              <span className="font-medium">Retry</span> to try again,{" "}
              <span className="font-medium">Edit</span> to fix credentials, or{" "}
              <span className="font-medium">Re-pair</span> to scan a fresh
              WhatsApp QR.
            </div>
          </div>
        )}

        {/* Add-another shortcut once at least one channel exists. */}
        {hasAnyChannel && (
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setAddEmailOpen(true)}
              className="text-[11px] font-medium text-gray-600 underline hover:text-gray-900"
            >
              + Add another email account
            </button>
            <span className="text-gray-300">·</span>
            <button
              type="button"
              onClick={() => setAddWhatsAppOpen(true)}
              className="text-[11px] font-medium text-gray-600 underline hover:text-gray-900"
            >
              + Pair another WhatsApp number
            </button>
          </div>
        )}
      </div>

      <AddEmailAccountDrawer
        open={addEmailOpen}
        onClose={() => setAddEmailOpen(false)}
        defaultEntity={defaultEntity}
      />
      <AddWhatsAppDrawer
        open={addWhatsAppOpen}
        onClose={() => setAddWhatsAppOpen(false)}
      />
      <EditChannelCredentialsDrawer
        open={editing !== null}
        connection={editing}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

/* Per-account row for in-flight email connections. Surfaces the
   worker's error reason (from integration_connections.notes) plus
   Retry and Edit buttons so a failed connection has a clear recovery
   path. Without these, operators see a red chip with zero context.
*/
function PendingChannelRow({
  connection,
  onEdit,
}: {
  connection: IntegrationConnection;
  onEdit: () => void;
}) {
  const toast = useToast();
  const isError = connection.status === "error";
  const isNeedsRepair = connection.status === "needs_repair";
  const isProblem = isError || isNeedsRepair;
  const tone = isProblem
    ? "border-red-200 bg-red-50"
    : "border-amber-200 bg-amber-50/60";
  const dot = isProblem ? "bg-red-500" : "bg-amber-500 animate-pulse";
  const isWhatsApp = connection.catalogId === "whatsapp";
  const icon = <ChannelIcon channel={connection.catalogId} mode="icon" />;
  const statusLabel = isError
    ? isWhatsApp
      ? "Session error"
      : "Login failed"
    : isNeedsRepair
      ? "Re-pair needed"
      : "Connecting…";
  const reason = connection.notes?.trim();
  const lastTested = connection.lastTestedAt;

  function handleRetry() {
    retryConnection(connection.id);
    toast.show(
      `Retrying ${connection.label} — the worker will reconnect within a minute.`,
      "info",
    );
  }

  return (
    <div className={`rounded border ${tone} px-2.5 py-2`}>
      <div className="flex items-center gap-2">
        <span className="text-[12px] shrink-0">{icon}</span>
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
        <span className="text-[11px] font-medium text-gray-800 truncate flex-1">
          {connection.label}
        </span>
        <span
          className={
            "text-[10px] font-medium shrink-0 " +
            (isProblem ? "text-red-700" : "text-amber-700")
          }
        >
          {statusLabel}
        </span>
      </div>
      {isProblem && reason && (
        <div className="mt-1 text-[10px] text-red-800 leading-relaxed font-mono break-words">
          {reason}
        </div>
      )}
      {lastTested && (
        <div className="mt-1 text-[10px] text-gray-500">
          Last checked: {new Date(lastTested).toLocaleTimeString()}
        </div>
      )}
      {isProblem && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRetry}
            className="px-2 py-0.5 text-[10px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="px-2 py-0.5 text-[10px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
          >
            {isWhatsApp ? "Re-pair" : "Edit credentials"}
          </button>
        </div>
      )}
    </div>
  );
}

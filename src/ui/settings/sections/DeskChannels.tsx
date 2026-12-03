"use client";

/* DeskChannels — the "Channel routing" tab inside the Inbox-settings
 * cog drawer.
 *
 * Two sections:
 *
 *   1. Communication Channels — coarse on/off per category (Email,
 *      WhatsApp, Phone, Portal, AI Bot, Walk-in). Local UI preference
 *      only; doesn't tear down credentials. Useful for muting a noisy
 *      channel without losing its config.
 *
 *   2. Connected accounts — the real list of email inboxes + WhatsApp
 *      sessions wired through Operations → Integrations. Each row links
 *      to the credentials drawer so the operator can edit or remove
 *      from inside the Inbox without bouncing out.
 *
 * The "+ Add email account" button at the bottom opens the standalone
 * drawer — the same drawer the Inbox empty state opens. That's the
 * single canonical credential-entry surface; this section is just an
 * entry point so operators don't have to leave the Inbox to wire one.
 */

import { useState } from "react";
import { createPortal } from "react-dom";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import { useToast } from "@/ui/Toast";
import { ChannelIcon } from "@/ui/Icons";
import { confirmDialog } from "@/ui/confirm";
import {
  useAllConnections,
  deleteConnectionAwaited,
  retryConnection,
  connectionStatusPresentation,
  effectiveBrand,
  getConnectionIdentity,
  waRepairState,
  type IntegrationConnection,
} from "@/data/integrations";
import {
  getChannelPurpose,
  CHANNEL_PURPOSE_CHIP_CLS,
  useAllChannelPurposes,
} from "@/data/channel-purposes";
import { ChannelPurposeEditor } from "@/ui/settings/sections/ChannelPurposeEditor";
import { useAllActiveUsers } from "@/data/usersHooks";
import {
  useChannelLineOwners,
  setChannelLineOwner,
  clearChannelLineOwner,
} from "@/data/channel-line-owners";
import { AddEmailAccountDrawer } from "@/ui/desk/inbox/AddEmailAccountDrawer";
import { AddWhatsAppDrawer } from "@/ui/desk/inbox/AddWhatsAppDrawer";
import { WhatsAppZipImporter, type ImportLine } from "@/ui/desk/inbox/WhatsAppZipImporter";
import { EditChannelCredentialsDrawer } from "@/ui/operations/EditChannelCredentialsDrawer";

/* ─── Component ─── */

export function DeskChannels() {
  const toast = useToast();
  const allConnections = useAllConnections();
  /* Default conversation owner per WhatsApp line (channel_line_owners) — the
     DB stamps new conversations on an owned line to that operator at insert.
     Loaded once here; each WA row gets its value + a save handler. */
  const { owners: lineOwners, loadError: lineOwnersLoadError } = useChannelLineOwners();
  const saveLineOwner = async (credentialId: string, ownerUserId: string) => {
    const res = ownerUserId
      ? await setChannelLineOwner(credentialId, ownerUserId)
      : await clearChannelLineOwner(credentialId);
    if (res.ok) {
      toast.show(ownerUserId ? "New chats on this number now go to that teammate." : "New chats on this number start unassigned.");
    } else {
      toast.show(
        res.error?.toLowerCase().includes("policy") || res.error?.toLowerCase().includes("row-level")
          ? "Only the owner account can change line defaults."
          : `Couldn't save — ${res.error ?? "unknown error"}`,
      );
    }
  };

  /* Ids with a delete in flight — the awaited delete takes a moment (it also
     asks the worker to unlink the device), and a second click would fire a
     second delete and a second toast. */
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());

  const removeChannel = (c: IntegrationConnection) => {
    if (removingIds.has(c.id)) return;
    setRemovingIds((prev) => new Set(prev).add(c.id));
    void deleteConnectionAwaited(c.id)
      .then((res) => {
        if (!res.ok) {
          toast.show(`Couldn't remove — ${res.error}`);
          return;
        }
        /* Never claim the phone was unlinked unless WhatsApp confirmed it. */
        toast.show(
          c.catalogId === "whatsapp" && !res.deviceUnlinked
            ? `Removed ${c.label}. Unlink it on your phone too, under Linked devices.`
            : `Removed ${c.label}.`,
        );
      })
      .catch((err: unknown) => {
        toast.show(
          `Couldn't remove — ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        setRemovingIds((prev) => {
          const next = new Set(prev);
          next.delete(c.id);
          return next;
        });
      });
  };

  const [addEmailOpen, setAddEmailOpen] = useState(false);
  const [addWhatsAppOpen, setAddWhatsAppOpen] = useState(false);
  const [editing, setEditing] = useState<IntegrationConnection | null>(null);
  /* Per-channel ZIP importer target — opens scoped to one WA connection so
     imports default to that channel's entity tag. One-time onboarding tool;
     hidden until the operator explicitly asks for it from the WA row. */
  const [importTarget, setImportTarget] = useState<IntegrationConnection | null>(null);
  /* General "drop everything" import — line-agnostic; each export self-routes to
     the line whose number it ran on. Distinct from the per-line importTarget. */
  const [generalImport, setGeneralImport] = useState(false);

  const emailConnections = allConnections.filter((c) => c.catalogId === "email");
  const waConnections = allConnections.filter((c) => c.catalogId === "whatsapp");
  /* Connected lines fed to the general importer so each dropped zip can match
     its own "→ +NNN" number to the right line + entity. */
  const waLines: ImportLine[] = waConnections.map((c) => ({
    id: c.id,
    digits: String((c.credentials as Record<string, unknown> | undefined)?.waNumber ?? ""),
    entity: c.entityId ?? "oj",
    brand: effectiveBrand(c) ?? null,
    label: c.label,
  }));

  return (
    <>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="text-[11px] text-gray-500 leading-relaxed">
            Real inboxes the worker is monitoring. To stop ingesting from a
            channel, remove it here — there's no fake on/off switch.
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setAddEmailOpen(true)}
              className="px-2.5 py-1 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
            >
              + Add email
            </button>
            <button
              onClick={() => setAddWhatsAppOpen(true)}
              className="px-2.5 py-1 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
            >
              + Pair WhatsApp
            </button>
            {waConnections.length > 0 && (
              <button
                onClick={() => setGeneralImport(true)}
                className="px-2.5 py-1 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
                title="Drop many WhatsApp chat exports at once — each self-routes to the line it ran on"
              >
                + Import chats
              </button>
            )}
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {emailConnections.length === 0 && waConnections.length === 0 ? (
            <div className="px-4 py-6 text-center text-[11px] text-gray-500">
              No accounts wired yet. Click one of the buttons above to wire an
              email inbox or pair a WhatsApp number.
            </div>
          ) : (
            <>
              {emailConnections.map((c) => (
                <AccountRow
                  key={c.id}
                  connection={c}
                  onEdit={() => setEditing(c)}
                  removing={removingIds.has(c.id)}
                  onRemove={() => {
                    confirmDialog({
                      title: `Remove "${c.label}"?`,
                      body: "The worker will stop monitoring this inbox.",
                      tone: "red",
                      confirmLabel: "Remove",
                      onConfirm: () => removeChannel(c),
                    });
                  }}
                />
              ))}
              {waConnections.map((c) => (
                <AccountRow
                  key={c.id}
                  connection={c}
                  defaultOwnerUserId={lineOwners[c.id]?.ownerUserId}
                  defaultOwnerLoadFailed={lineOwnersLoadError}
                  onDefaultOwnerChange={(userId) => void saveLineOwner(c.id, userId)}
                  onEdit={() => setEditing(c)}
                  onImport={() => setImportTarget(c)}
                  removing={removingIds.has(c.id)}
                  onRemove={() => {
                    confirmDialog({
                      title: `Remove "${c.label}"?`,
                      body: "This number stops syncing into SPRKS. Chats already in the Inbox stay.",
                      tone: "red",
                      confirmLabel: "Remove",
                      onConfirm: () => removeChannel(c),
                    });
                  }}
                />
              ))}
            </>
          )}
        </div>

        <div className="pt-4 mt-1 border-t border-gray-100">
          <ChannelPurposeEditor />
        </div>
      </div>

      <AddEmailAccountDrawer
        open={addEmailOpen}
        onClose={() => setAddEmailOpen(false)}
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

      {/* WhatsApp chat-history importer — opens scoped to the WA row that
          launched it. Sliding drawer mirrors the same shell the Inbox
          empty-state used to render; importer body unchanged. */}
      {(importTarget || generalImport) && typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            {/* Backdrop — dims + blurs the settings drawer behind */}
            <div
              className="absolute inset-0 scrim-modal"
              onClick={() => { setImportTarget(null); setGeneralImport(false); }}
              aria-hidden="true"
            />
            {/* Centered modal — overflow-y-auto on the panel because the
                importer body has no internal scroll container. */}
            <div className="relative w-[440px] max-w-full max-h-[86vh] bg-white border border-gray-200 rounded-xl shadow-2xl flex flex-col overflow-y-auto animate-[popIn_140ms_ease-out]">
              <WhatsAppZipImporter
                onClose={() => { setImportTarget(null); setGeneralImport(false); }}
                defaultEntity={
                  /* General mode: first line's entity is only a fallback — each
                     zip self-routes by its own number. Per-line: that line's entity. */
                  ((generalImport ? waConnections[0]?.entityId : importTarget?.entityId) as
                    "br" | "oj" | "gd" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh" | null) ?? "oj"
                }
                lines={generalImport ? waLines : undefined}
                defaultLine={
                  importTarget
                    ? (waLines.find((line) => line.id === importTarget.id) ?? null)
                    : null
                }
              />
            </div>
            <style>{`@keyframes popIn{from{opacity:0}to{opacity:1}}`}</style>
          </div>,
          /* Portal into `.sprks-root`, NOT document.body — the scrim's dim var
             (--scrim-modal-bg) + the dark-mode var-flip live on .sprks-root, so
             a body-level portal blurs but never dims. Matches the Inquiries /
             Production / AttachmentChips portals. */
          document.querySelector(".sprks-root") ?? document.body,
        )}
    </>
  );
}

function AccountRow({
  connection,
  defaultOwnerUserId,
  defaultOwnerLoadFailed,
  onDefaultOwnerChange,
  onEdit,
  onImport,
  onRemove,
  removing,
}: {
  connection: IntegrationConnection;
  /** True while this row's delete is in flight — the × is disabled so a
      second click can't fire a second delete. */
  removing?: boolean;
  /** WhatsApp-only: the line's default conversation owner (channel_line_owners).
      New conversations born on this line are assigned to them by the DB. */
  defaultOwnerUserId?: string;
  /** True when the owners read failed — render an honest "?" instead of
      pretending the line has no default. */
  defaultOwnerLoadFailed?: boolean;
  /** WhatsApp-only: change/clear ("" = clear) the line's default owner. */
  onDefaultOwnerChange?: (userId: string) => void;
  onEdit: () => void;
  /** WhatsApp-only: opens the ZIP chat-history importer scoped to this
      channel. Undefined for email rows. */
  onImport?: () => void;
  onRemove: () => void;
}) {
  const allUsers = useAllActiveUsers();
  const purposeCatalogue = useAllChannelPurposes();
  const toast = useToast();
  const presentation = connectionStatusPresentation(connection);
  const isProblem = presentation.tone === "problem";
  /* A line whose pairing reset died mid-way is parked with its dead session
     possibly still in place. The generic Retry only flips the row back to
     'disconnected' and fires the integration test (which defaults a WhatsApp
     row to an IMAP probe) — it cannot clear dead credentials, so it can't
     recover this state and may even stamp an unrelated mail error on the row.
     Send this one action through the reset route instead (Codex ship-gate,
     2026-07-28). */
  const isStranded = waRepairState(connection) === "stranded";
  const [resettingStranded, setResettingStranded] = useState(false);
  const tone =
    presentation.tone === "ok"
      ? "bg-emerald-500"
      : presentation.tone === "problem"
        ? "bg-red-500"
        : presentation.tone === "idle"
          ? "bg-gray-300"
          : "bg-amber-500";
  const statusLabel = presentation.label;
  const entityLabel = connection.entityId
    ? connection.entityId.toUpperCase()
    : "Global";
  /* A branded OJ line shows its brand name + colour instead of bare "OJ";
     every other line keeps its short entity code. */
  const lineBrand = effectiveBrand(connection);
  const brandIdentity = lineBrand ? getConnectionIdentity(connection) : null;

  const ownership = connection.ownership ?? { kind: "shared" };
  const ownerUser =
    ownership.kind === "personal"
      ? allUsers.find((u) => u.id === ownership.userId)
      : undefined;
  const ownerBadge =
    ownership.kind === "personal"
      ? `${ownerUser?.name?.split(" ")[0] ?? "Teammate"} · personal`
      : "Shared";

  /* Render every purpose as its own tone-coloured chip — info@ that
     covers admin + shipping + customer service shows three chips.
     Skip the row entirely when the array is missing or empty. */
  const purposeChips = (connection.purposes ?? [])
    .map((id) => purposeCatalogue.find((p) => p.id === id) ?? getChannelPurpose(id))
    .filter((meta): meta is NonNullable<typeof meta> => Boolean(meta));

  return (
    <div className="flex flex-wrap items-center px-4 py-3 border-b border-gray-50 last:border-b-0 hover:bg-gray-50/50">
      <span className="w-8 shrink-0 inline-flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4">
        <ChannelIcon channel={connection.catalogId} mode="icon" />
      </span>
      <div className="flex-1 ml-2 min-w-0">
        <div className="text-[12px] font-medium text-gray-800 truncate">
          {connection.label}
        </div>
        <div className="text-[10px] text-gray-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
          <span
            className={`w-1.5 h-1.5 rounded-full ${tone}`}
            aria-label={connection.status}
          />
          <span>{statusLabel}</span>
          <span className="text-gray-300">·</span>
          {brandIdentity ? (
            <span className="inline-flex items-center gap-1" title="Books at SampleJewelryCo">
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: brandIdentity.colour }}
              />
              <span style={{ color: brandIdentity.colour }}>{brandIdentity.displayName}</span>
            </span>
          ) : (
            <span>{entityLabel}</span>
          )}
          <span className="text-gray-300">·</span>
          <span className="inline-flex items-center gap-1">
            {ownership.kind === "personal" && ownerUser && (
              <UserAvatar
                id={ownerUser.id}
                initials={
                  ownerUser.initials ??
                  ownerUser.name?.slice(0, 2).toUpperCase() ??
                  "?"
                }
                color="#9ca3af"
                name={ownerUser.name}
                size="xs"
                px={12}
              />
            )}
            <span>{ownerBadge}</span>
          </span>
          {onDefaultOwnerChange && (
            <>
              <span className="text-gray-300">·</span>
              <span
                className="inline-flex items-center gap-1"
                title="Who a NEW conversation on this number belongs to by default. Someone who starts a chat from SPRKS always owns their own thread; a manual re-assign always wins."
              >
                <span>New chats →</span>
                {defaultOwnerLoadFailed ? (
                  <span className="text-amber-600">couldn&rsquo;t load</span>
                ) : (
                  <select
                    value={defaultOwnerUserId ?? ""}
                    onChange={(e) => onDefaultOwnerChange(e.target.value)}
                    className="text-[10px] border border-gray-200 rounded px-1 py-0.5 bg-white text-gray-700 max-w-[110px]"
                    aria-label={`Default owner for new conversations on ${connection.label}`}
                  >
                    <option value="">Unassigned</option>
                    {allUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                )}
              </span>
            </>
          )}
          {purposeChips.length > 0 && (
            <>
              <span className="text-gray-300">·</span>
              {purposeChips.map((meta) => (
                <span
                  key={meta.id}
                  className={
                    "px-1.5 py-0.5 text-[9px] font-medium rounded border " +
                    CHANNEL_PURPOSE_CHIP_CLS[meta.tone].selected
                  }
                >
                  {meta.label}
                </span>
              ))}
            </>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {/* A line waiting to be scanned is NOT a problem row, so the action
            button below never rendered for it — the row just read "Connecting…"
            with no way in, while a fresh QR sat waiting in the pairing pane.
            That is the state a successful Re-pair leaves behind, so the one
            moment the operator most needs a way forward had none. */}
        {!isProblem && connection.catalogId === "whatsapp" && connection.status === "disconnected" && (
          <button
            onClick={onEdit}
            className="px-2 py-0.5 text-[10px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
            title="This number is waiting to be linked — open it to scan the QR code with your phone."
          >
            Scan QR
          </button>
        )}
        {isProblem && (
          <button
            disabled={resettingStranded}
            onClick={() => {
              if (!isStranded) {
                retryConnection(connection.id);
                return;
              }
              void (async () => {
                setResettingStranded(true);
                try {
                  const res = await fetch(`/api/wa/repair/${connection.id}`, {
                    method: "POST",
                    credentials: "same-origin",
                  });
                  const body = (await res.json().catch(() => null)) as
                    | { ok?: boolean; error?: string }
                    | null;
                  if (!res.ok || !body?.ok) {
                    toast.show(`Couldn't finish the reset — ${body?.error ?? `HTTP ${res.status}`}`);
                  } else {
                    /* The QR only appears in the pairing pane, and this row's
                       reset button disappears the moment the line leaves the
                       problem state — so open the pane, or the operator is
                       left watching nothing (Codex ship-gate round 2). */
                    toast.show("Old session cleared — the fresh QR opens here.");
                    onEdit();
                  }
                } catch (err) {
                  toast.show(
                    `Couldn't finish the reset — ${err instanceof Error ? err.message : String(err)}`,
                  );
                } finally {
                  setResettingStranded(false);
                }
              })();
            }}
            className="px-2 py-0.5 text-[10px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800 disabled:opacity-50"
            title={
              isStranded
                ? "Finish the pairing reset — clears the old WhatsApp session and releases the number so a fresh QR can appear."
                : "Re-attempt the worker connection — clears the error / re-pair state and the worker will try again on its next cycle."
            }
          >
            {resettingStranded
              ? "Resetting…"
              : isStranded
                ? "Finish reset"
                : connection.status === "needs_repair" && connection.catalogId === "whatsapp"
                  ? "Re-pair"
                  : "Retry"}
          </button>
        )}
        {onImport && (
          <button
            onClick={onImport}
            className="px-2 py-0.5 text-[10px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
            title="Import WhatsApp chat history (.zip) into this number"
          >
            Import history
          </button>
        )}
        <button
          onClick={onEdit}
          className="px-2 py-0.5 text-[10px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
        >
          Edit
        </button>
        <button
          onClick={onRemove}
          disabled={removing}
          className="px-1.5 py-0.5 text-[14px] leading-none text-gray-400 hover:text-red-600 disabled:opacity-40 disabled:hover:text-gray-400"
          aria-label="Remove account"
          title={removing ? "Removing…" : "Remove"}
        >
          ×
        </button>
      </div>
      {/* Error reason — the worker writes the failure message to
          integration_connections.notes. Surfacing it lets the operator
          tell auth-rejected from host-unreachable from SSL-failed
          without guessing. Position is below the status line so the
          row still scans in one glance. */}
      {isProblem && connection.notes && (
        <div className="basis-full pt-1 pl-8 text-[10px] text-red-700 font-mono leading-relaxed break-words">
          {connection.notes}
        </div>
      )}
    </div>
  );
}

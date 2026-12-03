"use client";

/* AddWhatsAppDrawer — one-click "pair a WhatsApp account" surface.
 *
 * Mirrors AddEmailAccountDrawer for parity. Opens from the Inbox empty
 * state and the Inbox-settings cog.
 *
 * ONE screen (no second step): the operator fills the setup (entity +
 * owner + purpose + label) and clicks Generate; the QR then opens INLINE
 * below the setup in the same pop-up — the panel grows to fit. The setup
 * stays visible + editable, and edits after generating keep the created
 * connection in sync.
 *
 * The setup captures FOUR fields (per the whatsapp-pairing-owner-purpose
 * brief, May 17):
 *
 *   Entity   — which legal entity speaks as (persona). BR / OJ / GD.
 *   Owner    — Shared (entity-wide) OR Personal (one teammate). Drives
 *              visibility + worker session scoping. Defaults to Shared
 *              per the channels-users-messaging lock (Apr 20).
 *   Purpose  — Admin / Sales / Shipping / Customer service / Atelier /
 *              Other. Drives routing rules + AI tone downstream.
 *   Label    — auto-fills from the three above ("Asma · Shipping" /
 *              "OJ · Admin (shared)"); operator can override.
 *
 * The WhatsApp QR is served by the worker per connection_id, so the row
 * MUST exist before the QR can render — Generate creates the row, then
 * reveals the QR inline. Backing out before Generate creates no row.
 *
 * Reuses WhatsAppPairingSection (re-exported from
 * EditChannelCredentialsDrawer) so the QR / connected / needs_repair
 * states stay in one place.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import { TeammateLocalTime } from "@/ui/operations/TeammateLocalTime";
import {
  createConnection,
  patchConnection,
  persistConnectionNow,
  deleteConnection,
  getAllConnections,
  reconcileWaStatus,
  type ChannelOwnership,
  type OjBrand,
} from "@/data/integrations";
import { BRAND_PROFILES } from "@/data/entity-profiles";
import {
  CHANNEL_PURPOSE_CHIP_CLS,
  type ChannelPurpose,
  getChannelPurpose,
  useChannelPurposes,
} from "@/data/channel-purposes";
import { useAllActiveUsers } from "@/data/usersHooks";
import type { User, Entity } from "@/data/users";
import { WhatsAppPairingSection } from "@/ui/operations/EditChannelCredentialsDrawer";
import { useToast } from "@/ui/Toast";

const inputCls =
  "w-full px-2 py-1.5 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-gray-400";

const ENTITIES: { id: Entity; label: string; tone: string; example: string }[] = [
  { id: "br", label: "BR · SampleTradingCo", tone: "border-emerald-300 bg-emerald-50 text-emerald-800", example: "+32 478 …" },
  { id: "oj", label: "OJ · SampleJewelryCo", tone: "border-blue-300 bg-blue-50 text-blue-800", example: "+32 478 …" },
  { id: "gd", label: "GD · SampleRetailCo", tone: "border-orange-300 bg-orange-50 text-orange-800", example: "+33 6 …" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  defaultEntity?: Entity;
};

/* Set once the operator clicks Generate — the connection row now exists and
   the QR (or the official-gate) opens inline below the setup. */
type PairState = { connectionId: string; label: string };

type OwnerSelection =
  | { kind: "shared" }
  | { kind: "personal"; userId: string };

/** Derive a sensible default label from the three structural fields. The
 *  operator can override; once they edit, the auto-derivation stops
 *  fighting them (controlled by labelTouched). */
function deriveLabel(opts: {
  entity: Entity | undefined;
  owner: OwnerSelection | undefined;
  purposes: ChannelPurpose[];
  users: User[];
  brand: OjBrand | undefined;
}): string {
  const { entity, owner, purposes, users, brand } = opts;
  if (!entity || !owner) return "";
  /* Use the first non-'other' purpose in the label — multi-select
     means we have an array; the label stays scannable by only
     surfacing the primary. */
  const primary = purposes.find((p) => p !== "other");
  const purposeMeta = primary ? getChannelPurpose(primary) : undefined;
  if (owner.kind === "shared") {
    /* A branded OJ line leads with the brand name ("Antwerp Ateliers · …"),
       otherwise the entity code ("OJ · …"). */
    const ident = brand ? BRAND_PROFILES[brand].displayName : entity.toUpperCase();
    if (!purposeMeta || purposeMeta.id === "other") return `${ident} · WhatsApp (shared)`;
    return `${ident} · ${purposeMeta.label} (shared)`;
  }
  const user = users.find((u) => u.id === owner.userId);
  const who = user?.name?.split(" ")[0] ?? user?.name ?? "Teammate";
  if (!purposeMeta || purposeMeta.id === "other") return `${who} · WhatsApp`;
  return `${who} · ${purposeMeta.label}`;
}

export function AddWhatsAppDrawer({ open, onClose, defaultEntity }: Props) {
  const toast = useToast();
  const allUsers = useAllActiveUsers();

  /* null = setup-only; set = connection created, QR/gate shown inline. */
  const [pair, setPair] = useState<PairState | null>(null);
  /* True only while the awaited Supabase save runs after Generate — keeps
     the button from double-creating and shows the operator it's saving. */
  const [generating, setGenerating] = useState(false);
  /* Live mirror of `open` so the awaited save's continuation can tell if the
     operator closed the drawer mid-save and skip opening a stale QR panel. */
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const [entity, setEntity] = useState<Entity | undefined>(defaultEntity);
  /* OJ brand override (Antwerp Ateliers / Ajediam / Hartenstein). Only ever
     set while entity is OJ; cleared otherwise by the effect below. */
  const [brand, setBrand] = useState<OjBrand | undefined>(undefined);
  const [owner, setOwner] = useState<OwnerSelection | undefined>({
    kind: "shared",
  });
  /* Multi-select. Empty array means "operator hasn't picked yet" —
     Generate button stays disabled until at least one is on. */
  const [purposes, setPurposes] = useState<ChannelPurpose[]>([]);
  /* How this number connects. 'linked_phone' (QR-paired, free, works
     today) vs 'official' (WhatsApp Business Platform — the choice is
     captured + drives the 24h behaviour, but the official integration
     itself isn't connected yet, so that path is honestly gated). */
  const [transport, setTransport] = useState<"linked_phone" | "official">(
    "linked_phone",
  );
  const [label, setLabel] = useState("");
  const [labelTouched, setLabelTouched] = useState(false);

  /* Reset every time the drawer opens. Keeps the back-out semantics
     clean — never re-render a stale pairing block from a previous session. */
  useEffect(() => {
    if (!open) return;
    setPair(null);
    setGenerating(false);
    setEntity(defaultEntity);
    setBrand(undefined);
    setOwner({ kind: "shared" });
    setPurposes([]);
    setTransport("linked_phone");
    setLabel("");
    setLabelTouched(false);
  }, [open, defaultEntity]);

  /* Brands belong to SampleJewelryCo only — drop any brand the moment the line's
     entity moves off OJ, so a BR/GD line can never carry an OJ brand. */
  useEffect(() => {
    if (entity !== "oj" && brand !== undefined) setBrand(undefined);
  }, [entity, brand]);

  /* Teammate roster — only members of the chosen entity, active users.
     The picker is greyed out until an entity is picked. */
  const eligibleTeammates: User[] = useMemo(() => {
    if (!entity) return [];
    return allUsers.filter((u) => u.entityScope.includes(entity) && u.active);
  }, [allUsers, entity]);

  /* If the operator switches entity and their picked teammate isn't a
     member of the new entity, fall back to Shared. */
  useEffect(() => {
    if (!owner || owner.kind !== "personal") return;
    if (!entity) return;
    if (!eligibleTeammates.some((u) => u.id === owner.userId)) {
      setOwner({ kind: "shared" });
    }
  }, [entity, eligibleTeammates, owner]);

  /* Auto-label whenever the operator hasn't manually edited it. */
  const autoLabel = useMemo(
    () => deriveLabel({ entity, owner, purposes, users: allUsers, brand }),
    [entity, owner, purposes, allUsers, brand],
  );

  useEffect(() => {
    if (labelTouched) return;
    setLabel(autoLabel);
  }, [autoLabel, labelTouched]);

  /* Once the QR is showing, keep the created connection in sync with any
     edits the operator makes to the still-visible setup (entity / owner /
     purpose / label / transport). The QR is tied to connection_id, which
     doesn't change, so the code stays valid while metadata updates. */
  useEffect(() => {
    if (!pair || !entity || !owner) return;
    const finalLabel =
      label.trim() || autoLabel || `${entity.toUpperCase()} · WhatsApp`;
    const ownership: ChannelOwnership =
      owner.kind === "personal"
        ? { kind: "personal", userId: owner.userId }
        : { kind: "shared" };
    /* Keep the worker-facing status in lock-step with the transport the
       operator can still toggle here: official → 'disabled' (worker skips
       it), switching back to linked → 'disconnected' so the QR/worker can
       pair. reconcileWaStatus reads the row's current status so a live
       'connected' pairing is never clobbered by an unrelated field edit. */
    const current = getAllConnections().find((c) => c.id === pair.connectionId);
    patchConnection(pair.connectionId, {
      entityId: entity,
      ownership,
      /* Every connection keeps at least one purpose — unticking the last chip
         after Generate falls back to 'other' (mirrors the Edit drawer). */
      purposes: purposes.length > 0 ? purposes : ["other"],
      label: finalLabel,
      waTransport: transport,
      /* effectiveBrand in the data layer drops this if the line isn't OJ. */
      brand,
      status: reconcileWaStatus(transport, current?.status ?? "disconnected"),
    });
  }, [pair, entity, owner, purposes, label, transport, autoLabel, brand]);

  if (!open) return null;

  const canGenerate = !!entity && !!owner && purposes.length > 0;

  async function handleGenerate() {
    if (generating) return; // guard against a double-click mid-save
    if (!entity) {
      toast.show("Pick which entity this number speaks as.");
      return;
    }
    if (!owner) {
      toast.show("Pick the owner (shared or a teammate).");
      return;
    }
    if (purposes.length === 0) {
      toast.show("Pick at least one purpose this phone serves.");
      return;
    }
    const finalLabel =
      label.trim() || autoLabel || `${entity.toUpperCase()} · WhatsApp`;
    const ownership: ChannelOwnership =
      owner.kind === "personal"
        ? { kind: "personal", userId: owner.userId }
        : { kind: "shared" };
    let conn;
    try {
      conn = createConnection({
        catalogId: "whatsapp",
        entityId: entity,
        label: finalLabel,
        ownership,
        purposes,
        waTransport: transport,
        brand,
        /* Create locally only; persistConnectionNow below owns the single
           authoritative (awaited) Supabase write, so a later edit's patch
           can't be overwritten by a stale fire-and-forget create upsert. */
        _skipRemote: true,
      });
    } catch (err) {
      toast.show(
        `Couldn't start pairing: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    /* The QR is served by the worker per connection_id, so the row MUST be
       in Supabase BEFORE we reveal the QR — otherwise the worker 404s every
       poll and the panel shows a misleading "Can't reach the pairing
       service". Persist + AWAIT here (robust to an un-hydrated cache that
       would otherwise drop the deferred write), and only open the QR panel
       once the line is genuinely saved. */
    setGenerating(true);
    /* persisted = the server confirmed the write. ambiguous = the save TIMED
       OUT (the server may or may not have committed). On a clean failure we
       roll the local row back; on a mere timeout we must NOT — that could
       delete a row the server actually wrote, and a retry would then stack a
       duplicate. Instead we open the QR and let the worker poll reconcile +
       self-heal (it reads the real row, or honestly says "can't reach"). */
    let persisted = false;
    let ambiguous = false;
    try {
      await persistConnectionNow(conn.id);
      persisted = true;
    } catch (err) {
      const isTimeout =
        err != null &&
        typeof err === "object" &&
        (err as { name?: unknown }).name === "AbortError";
      if (isTimeout) {
        ambiguous = true;
      } else {
        /* The save failed cleanly (the server said no), so the row never
           reached Supabase — roll back the local connection createConnection
           just published, or it lingers as a phantom line in Connected
           accounts and a retry stacks duplicates. */
        deleteConnection(conn.id);
        toast.show(
          `Couldn't save this line, so pairing can't start: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    } finally {
      /* ALWAYS clear the saving state — however the save settled, the button
         can never get stuck on "Saving…" again. */
      setGenerating(false);
    }
    if (!persisted && !ambiguous) return; // clean failure already handled
    /* Drawer closed mid-save: the line IS saved (real), but don't pop a stale
       QR panel for a drawer the operator already backed out of. */
    if (!openRef.current) return;
    if (ambiguous) {
      toast.show(
        "Saving is taking longer than usual — opening pairing; your QR will appear as soon as the line is ready.",
      );
    }
    setPair({ connectionId: conn.id, label: finalLabel });
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      {/* Backdrop — dims the whole screen, including the settings drawer behind */}
      <div className="absolute inset-0 scrim-modal" onClick={onClose} aria-hidden="true" />

      {/* Centered modal — ONE surface that WIDENS to the right when the QR
          opens (setup left · QR drawer right), staying centered the whole time. */}
      <div
        className={
          "relative max-w-full max-h-[88vh] bg-white border border-gray-200 rounded-xl shadow-2xl flex flex-col overflow-hidden animate-[popIn_140ms_ease-out] transition-[width] duration-200 ease-out " +
          (pair ? "w-[800px]" : "w-[440px]")
        }
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div>
            <div className="text-[14px] font-semibold text-gray-900">
              Pair a WhatsApp account
            </div>
            <div className="text-[10px] text-gray-500 mt-0.5">
              {pair
                ? "Scan the code on the right — your setup stays editable on the left."
                : "Link a phone via QR — works for personal or business."}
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

        {/* Body — flex row: setup on the LEFT; the QR drawer slides out to the
            RIGHT (the panel widens but stays centered) once Generate is clicked. */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Setup column — fixed width so it never reflows when the QR opens */}
          <div className="w-[440px] shrink-0 overflow-y-auto px-5 py-4 space-y-5">
          <Section title="How are you connecting this number?">
            <div className="space-y-1.5">
              {(
                [
                  {
                    id: "linked_phone" as const,
                    title: "Linked phone",
                    desc: "Scan a QR with a phone. Free, message anytime, no WhatsApp 24h rule. The phone must stay online; heavy automated use can get the number banned.",
                  },
                  {
                    id: "official" as const,
                    title: "Official business number",
                    desc: "Registered with WhatsApp/Meta. Per-conversation cost; the 24h rule + approved templates apply. Stable, scales, won't get banned. Not connected yet — choosing this records the choice; use Linked phone to start today.",
                  },
                ]
              ).map((opt) => {
                const selected = transport === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTransport(opt.id)}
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

          <Section title="Which entity is this number for?">
            <div className="flex flex-wrap gap-1.5">
              {ENTITIES.map((e) => {
                const selected = entity === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setEntity(e.id)}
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
              {brand ? (
                <>
                  Shown as{" "}
                  <span className="font-medium" style={{ color: BRAND_PROFILES[brand].colour }}>
                    {BRAND_PROFILES[brand].displayName}
                  </span>{" "}
                  — name, colour, and document letterhead. Books stay with SampleJewelryCo.
                </>
              ) : (
                <>
                  Conversations carry the{" "}
                  <span className="font-medium text-gray-600">
                    {entity ? entity.toUpperCase() : "chosen entity"}
                  </span>{" "}
                  identity — name, colour, letterhead.
                </>
              )}
            </div>
          </Section>

          {entity === "oj" && (
            <Section title="Brand (optional)">
              <BrandPicker brand={brand} setBrand={setBrand} />
              <div className="text-[10px] text-gray-400 leading-relaxed mt-1">
                Antwerp Ateliers and Ajediam are SampleJewelryCo brands. Tag the line so
                it shows as the brand — the books still roll to SampleJewelryCo.
              </div>
            </Section>
          )}

          <Section title="Who owns this phone?">
            <OwnerPicker
              owner={owner}
              setOwner={setOwner}
              entity={entity}
              teammates={eligibleTeammates}
            />
            <div className="text-[10px] text-gray-400 leading-relaxed mt-1">
              {owner?.kind === "shared"
                ? "Anyone on the team can answer this line."
                : "Only the chosen teammate sees this thread in their Inbox."}
            </div>
          </Section>

          <Section title="What's this phone for?">
            <PurposePicker purposes={purposes} setPurposes={setPurposes} />
            <div className="text-[10px] text-gray-400 leading-relaxed mt-1">
              {purposes.length === 0
                ? "Pick any that apply — a single number often serves multiple purposes."
                : purposes
                    .map((id) => getChannelPurpose(id)?.label)
                    .filter(Boolean)
                    .join(" · ")}
            </div>
          </Section>

          <Section title="Label (auto-fills, click to edit)">
            <Field label="Shown in the Inbox + Connected accounts list">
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
            </Field>
            {labelTouched && (
              <button
                type="button"
                onClick={() => {
                  setLabelTouched(false);
                  setLabel(autoLabel);
                }}
                className="text-[10px] text-gray-500 hover:text-gray-700 underline-offset-2 hover:underline"
              >
                Reset to auto ({autoLabel || "—"})
              </button>
            )}
          </Section>

          {!pair && (
            <div className="text-[10px] text-gray-500 leading-relaxed border border-blue-100 bg-blue-50/60 rounded px-3 py-2">
              <strong className="text-blue-900">How pairing works.</strong>{" "}
              Click Generate below and the QR code appears right here on this
              screen. On your phone open WhatsApp → Settings → Linked devices →
              Link a device, and scan. The session persists across worker
              restarts; you only need to re-pair if the phone goes offline for{" "}
              <span className="font-medium">14+ days</span>.
            </div>
          )}
          </div>

          {/* QR drawer — slides out to the RIGHT as its own column */}
          {pair && (
            <div className="w-[360px] shrink-0 border-l border-gray-200 overflow-y-auto px-5 py-4 animate-[drawerR_220ms_ease-out]">
              {transport === "linked_phone" ? (
                <WhatsAppPairingSection connectionId={pair.connectionId} />
              ) : (
                <Section title="Official WhatsApp Business — not connected yet">
                  <div className="rounded border border-amber-200 bg-amber-50/60 px-3 py-3 space-y-2.5">
                    <div className="text-[12px] font-medium text-amber-900">
                      Saved as an official number.
                    </div>
                    <div className="text-[11px] text-amber-900/90 leading-relaxed">
                      It won&apos;t send anything yet. Going live on the official
                      WhatsApp Business Platform takes three steps:
                    </div>
                    <ol className="text-[11px] text-amber-900/90 leading-relaxed list-decimal pl-4 space-y-0.5">
                      <li>Verify the business with Meta — your side, a few days.</li>
                      <li>Register a phone number to it.</li>
                      <li>
                        Connect it to SPRKS — this last step isn&apos;t
                        available yet. Once it is, the 24-hour rule + approved
                        templates are handled for you automatically.
                      </li>
                    </ol>
                    <div className="text-[11px] text-amber-900/90 leading-relaxed">
                      To message on this number today instead, switch to{" "}
                      <span className="font-medium">Linked phone</span> on the
                      left (scan a QR — free, works now).
                    </div>
                  </div>
                </Section>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-end gap-2 shrink-0">
          {!pair ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={!canGenerate || generating}
                className={
                  "px-3 py-1.5 text-[11px] font-medium rounded " +
                  (canGenerate && !generating
                    ? "text-white bg-gray-900 hover:bg-gray-800"
                    : "text-gray-400 bg-gray-100 cursor-not-allowed")
                }
              >
                {generating
                  ? "Saving…"
                  : transport === "linked_phone"
                    ? "Generate QR code →"
                    : "Save this number →"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
            >
              Done
            </button>
          )}
        </div>
      </div>
      <style>{`@keyframes popIn{from{opacity:0}to{opacity:1}}@keyframes drawerR{from{opacity:0;transform:translateX(18px)}to{opacity:1;transform:translateX(0)}}`}</style>
    </div>,
    /* Portal into `.sprks-root`, NOT document.body — the scrim's dim var
       (--scrim-modal-bg) and the dark-mode var-flip both live on .sprks-root,
       so a body-level portal blurs but never dims (and renders light in dark
       mode). Matches the Inquiries / Production / AttachmentChips portals. */
    document.querySelector(".sprks-root") ?? document.body,
  );
}

/* ─── Owner picker ──────────────────────────────────────────────── */

function OwnerPicker({
  owner,
  setOwner,
  entity,
  teammates,
}: {
  owner: OwnerSelection | undefined;
  setOwner: (o: OwnerSelection) => void;
  entity: Entity | undefined;
  teammates: User[];
}) {
  const isShared = owner?.kind === "shared";
  const isPersonal = owner?.kind === "personal";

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
              owner?.kind === "personal" ? owner.userId : teammates[0].id;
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
              owner?.kind === "personal" && owner.userId === u.id;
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

/* ─── Purpose picker ──────────────────────────────────────────── */

function PurposePicker({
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

/* ─── Brand picker (OJ only) ────────────────────────────────────── */

function BrandPicker({
  brand,
  setBrand,
}: {
  brand: OjBrand | undefined;
  setBrand: (b: OjBrand | undefined) => void;
}) {
  const options = [
    { id: "AA" as const, profile: BRAND_PROFILES.AA },
    { id: "AJ" as const, profile: BRAND_PROFILES.AJ },
    { id: "HD" as const, profile: BRAND_PROFILES.HD },
  ];
  return (
    <div className="flex flex-wrap gap-1.5">
      {/* None — the line stays plain SampleJewelryCo */}
      <button
        type="button"
        onClick={() => setBrand(undefined)}
        aria-pressed={brand === undefined}
        className={
          "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors " +
          (brand === undefined
            ? "border-blue-300 bg-blue-50 text-blue-800"
            : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
        }
      >
        SampleJewelryCo
      </button>
      {options.map((o) => {
        const selected = brand === o.id;
        return (
          <button
            key={o.id}
            type="button"
            onClick={() => setBrand(o.id)}
            aria-pressed={selected}
            className={
              "px-2.5 py-1 text-[11px] font-medium rounded border transition-colors flex items-center gap-1.5 " +
              (selected ? "" : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
            }
            style={
              selected
                ? {
                    borderColor: o.profile.colour,
                    backgroundColor: `${o.profile.colour}14`,
                    color: o.profile.colour,
                  }
                : undefined
            }
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: o.profile.colour }}
            />
            {o.profile.displayName}
          </button>
        );
      })}
    </div>
  );
}

/* ─── Local primitives ──────────────────────────────────────────── */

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

"use client";

/* ═══ NewDialog — unified [+ New] entry flow ═══
   Entity-unification brief (2026-04-19, redesigned per critique 2026-04-19).

   Purpose: log a conversation the platform can't see by itself — walk-ins,
   phone calls, trade-show encounters. Inbound WhatsApp / email / IG / web
   chat already stream into the unified inbox automatically, so a manual
   "Message" tile would duplicate that flow; it was removed. Proactive
   outbound WA lives on the Contact card / inbox composer, not here.

   Flow (top → bottom, one decision per step):
     1. Channel              Walk-in / Call / Encounter
     2. WhatsApp line        the live integration_connections the operator may
                             use (per-line access); picks legal-entity + the
                             line's own brand identity.
     3. Brand                only when the line's entity has sub-brands (OJ
                             family → OJ/AA/AJ/HD); skipped for BR and GD (one
                             brand each). Defaults to the line's own brand.
     4. Location             auto-derived, shown only for walk-ins.
     5. Contact              search existing or "+ New contact" inline.
     6. Opening note         channel-aware placeholder.

   Per CLAUDE.md: flat bordered mini-buttons, tabular-nums, no blue links. */

import { useState, useMemo, useEffect } from "react";
import { useDeskStore, type Entity } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";
import {
  useAllConnections,
  getConnectionIdentity,
  effectiveBrand,
} from "@/data/integrations";
import type { Channel } from "@/data/conversations";
import {
  ENTITY_META,
  ENTITY_ORDER,
  type AllEntityId,
  type EntityCapability,
} from "@/ui/tokens";

type NewDialogProps = {
  open: boolean;
  onClose: () => void;
  onCreated: (conversationId: string) => void;
};

/* ─── Channel tiles ──────────────────────────────────────────── */
type ChannelId = "walkin" | "call" | "encounter";
type ChannelOption = {
  id: ChannelId;
  label: string;
  icon: React.ReactNode;
  seedChannel: Channel;
  blurb: string;
  needsLocation: boolean;
  /** Filters brand options to those with `hasWalkIn: true` when true. */
  needsPhysicalLocation: boolean;
};

/* Inline SVGs — matches Icons.tsx styling (1.4 stroke, currentColor). */
const ICON_WALKIN = (
  <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16">
    <path d="M2 5l1-3h10l1 3" />
    <path d="M2 5v9h12V5" />
    <path d="M6 14V9h2v5" />
    <path d="M2 5h12" />
  </svg>
);
const ICON_CALL = (
  <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16">
    <path d="M3 3h3l1.5 3.5L6 8a8 8 0 0 0 2 2l1.5-1.5L13 10v3a1 1 0 0 1-1 1A10 10 0 0 1 2 4a1 1 0 0 1 1-1z" />
  </svg>
);
const ICON_ENCOUNTER = (
  <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16">
    <circle cx="5" cy="5" r="2" />
    <circle cx="11" cy="5" r="2" />
    <path d="M1.5 13c0-2 1.6-3.5 3.5-3.5s3.5 1.5 3.5 3.5" />
    <path d="M7.5 13c0-2 1.6-3.5 3.5-3.5s3.5 1.5 3.5 3.5" />
  </svg>
);

const CHANNEL_OPTIONS: ChannelOption[] = [
  {
    id: "walkin",
    label: "Walk-in",
    icon: ICON_WALKIN,
    seedChannel: "in_person",
    blurb: "Client walked into a physical location",
    needsLocation: true,
    needsPhysicalLocation: true,
  },
  {
    id: "call",
    label: "Call",
    icon: ICON_CALL,
    seedChannel: "voice",
    blurb: "Outbound call you just placed",
    needsLocation: false,
    needsPhysicalLocation: false,
  },
  {
    id: "encounter",
    label: "Encounter",
    icon: ICON_ENCOUNTER,
    seedChannel: "in_person",
    blurb: "Trade show, referral, hand-off — off-channel meeting",
    needsLocation: false,
    needsPhysicalLocation: false,
  },
];

const OPENING_PLACEHOLDERS: Record<ChannelId, string> = {
  walkin:
    "e.g. Mme Dubois dropped by about the eternity ring resize; fitted her finger, promised a photo of stock options by tomorrow.",
  call:
    "e.g. Called Goldberg re: the 1ct matched pair. He's reviewing with his client tonight; circle back Thursday AM.",
  encounter:
    "e.g. Ran into Max at the Antwerp show; he wants updates on lab-grown ovals for his Q3 buy.",
};

const CHANNEL_PRETTY_NAME: Record<Channel, string> = {
  in_person: "in-person",
  voice: "voice call",
  whatsapp: "WhatsApp",
  email: "email",
  instagram: "Instagram",
  web_chat: "web chat",
  system: "system",
  ai: "AI",
};

/* Loose contact row shape — contactsData has no strict type. */
type ContactRow = { id: number; name: string; city?: string; flag?: string; vip?: boolean; co?: string };

export function NewDialog({ open, onClose, onCreated }: NewDialogProps) {
  const store = useDeskStore();
  const toast = useToast();

  /* ─── Form state ─── */
  const [channelId, setChannelId] = useState<ChannelId>("walkin");
  const [connectionId, setConnectionId] = useState<string>("");
  const [entityId, setEntityId] = useState<AllEntityId | "">("");
  const [locationId, setLocationId] = useState<string>("");
  const [contactId, setContactId] = useState<number | null>(null);
  const [contactQuery, setContactQuery] = useState("");
  const [openingNote, setOpeningNote] = useState("");

  /* Inline contact-create state */
  const [createMode, setCreateMode] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newFlag, setNewFlag] = useState("");
  /* Lead source for the new contact — drives the Outreach > Acquire
     card chip + filter. Default "manual" matches the prior behaviour;
     selecting a different source attributes the prospect honestly. */
  const [newLeadSource, setNewLeadSource] = useState<
    "manual" | "web_form" | "rapnet_inbound" | "trade_show" | "referral"
  >("manual");

  const channel = CHANNEL_OPTIONS.find((c) => c.id === channelId)!;

  /* ─── Eligible WhatsApp lines for the current operator ───
     Sourced from the LIVE integration_connections (not the retired
     seller-lines), filtered by the per-line access predicate so a
     restricted operator is never offered a line they can't use. Disabled
     (worker-off) lines are excluded. */
  const allConnections = useAllConnections();
  const activeLines = useMemo(
    () =>
      allConnections.filter(
        (c) =>
          c.catalogId === "whatsapp" &&
          c.status === "connected" &&
          store.canUseLine(c),
      ),
    [allConnections, store],
  );

  /* Default line on first open — first accessible line. */
  useEffect(() => {
    if (activeLines.length === 0) {
      setConnectionId("");
      return;
    }
    if (connectionId && activeLines.some((c) => c.id === connectionId)) return;
    setConnectionId(activeLines[0].id);
  }, [activeLines, connectionId]);

  const currentConn = activeLines.find((c) => c.id === connectionId);

  /* ─── Brand options for the picked line + channel ───
     The line's legal entity (br/oj/gd) determines the brand options: the
     sub-brands under that entity that match the channel's capability
     (walk-in needs a physical location; call/encounter don't). */
  const brandOptions = useMemo<EntityCapability[]>(() => {
    if (!currentConn) return [];
    const acctEnt = (currentConn.entityId ?? "oj") as Entity;
    return ENTITY_ORDER
      .map((id) => ENTITY_META[id])
      .filter((c) => c.acctEntity === acctEnt)
      /* Only real bookable brands — the storefront-website leaves
         (SampleJewelryCo.com / AntwerpAteliers.com, hasDeals:false) are
         inbox-display-only and would otherwise show as duplicate OJ/AA chips. */
      .filter((c) => c.hasDeals)
      .filter((c) => (channel.needsPhysicalLocation ? c.hasWalkIn : true));
  }, [currentConn, channel.needsPhysicalLocation]);

  /* Keep entityId valid as brand options shift, defaulting to the LINE's own
     brand (a branded OJ line — AA/AJ/HD — pre-selects its brand) when that
     brand is a valid option, else the first option. */
  useEffect(() => {
    if (brandOptions.length === 0) {
      setEntityId("");
      return;
    }
    if (entityId && brandOptions.some((b) => b.id === entityId)) return;
    const lineBrand = currentConn ? effectiveBrand(currentConn) : undefined;
    const lineBrandOption = lineBrand
      ? brandOptions.find((b) => b.id === lineBrand.toLowerCase())
      : undefined;
    setEntityId((lineBrandOption ?? brandOptions[0]).id);
  }, [brandOptions, entityId, currentConn]);

  const currentMeta = entityId ? ENTITY_META[entityId] : undefined;

  /* Auto-location for walk-ins (most brands have exactly one location). */
  useEffect(() => {
    if (!currentMeta) return;
    if (currentMeta.locations.length === 1) {
      setLocationId(currentMeta.locations[0].id);
    } else if (!currentMeta.locations.some((l) => l.id === locationId)) {
      setLocationId(currentMeta.locations[0]?.id ?? "");
    }
  }, [currentMeta, locationId]);

  const currentLocation =
    currentMeta?.locations.find((l) => l.id === locationId) ??
    currentMeta?.locations[0];

  /* ─── Contact matching ─── */
  const matchingContacts = useMemo<ContactRow[]>(() => {
    const q = contactQuery.trim().toLowerCase();
    const all = store.contacts as ContactRow[];
    if (!q) return all.slice(0, 8);
    return all
      .filter(
        (c) =>
          c.name?.toLowerCase().includes(q) ||
          c.co?.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [store.contacts, contactQuery]);

  /* ─── Early return after hooks ─── */
  if (!open) return null;

  const canSubmit =
    contactId !== null &&
    connectionId.length > 0 &&
    currentMeta !== undefined &&
    !createMode;

  const resetForm = () => {
    setContactId(null);
    setContactQuery("");
    setOpeningNote("");
    setCreateMode(false);
    setNewName("");
    setNewPhone("");
    setNewFlag("");
  };

  const handleCreateContact = () => {
    if (!newName.trim()) {
      toast.show("Contact name required", "warn");
      return;
    }
    const id = store.createContact({
      name: newName.trim(),
      phone: newPhone.trim() || undefined,
      flag: newFlag.trim() || undefined,
      entity: currentMeta?.acctEntity as Entity | undefined,
      leadSource: newLeadSource,
    });
    setContactId(id);
    setContactQuery(newName.trim());
    setCreateMode(false);
    setNewName("");
    setNewPhone("");
    setNewFlag("");
    setNewLeadSource("manual");
    toast.show("Contact created", "success");
  };

  const handleSubmit = () => {
    if (!canSubmit || contactId === null || !currentMeta) return;
    /* For a CALL (voice seed) stamp the contact's number so the new thread keys
       as voice:<digits> — identical to the worker's inbound-call key — and this
       person's later callback dedupes onto THIS thread instead of spawning a
       second one. Walk-in / Encounter are in_person: no external inbound thread
       exists to collide with, so they carry no handle (correct). */
    const picked = (store.contacts as Array<{ id: number; phone?: string; whatsapp?: string }>).find(
      (c) => c.id === contactId,
    );
    const callPhone =
      channel.seedChannel === "voice"
        ? picked?.phone || picked?.whatsapp || undefined
        : undefined;
    const conversation = store.createWalkInConversation({
      contactId,
      connectionId,
      /* The picked brand IS the inbox tab (AA/AJ/HD are first-class entity
         values). Pass entityId (the brand the operator chose) — NOT
         currentMeta.acctEntity, which folds it to the legal entity (oj) and
         drops the brand, filing the thread under OJ instead of its brand tab.
         createWalkInConversation keeps the legal entity separately for books. */
      primaryEntity: entityId as AllEntityId,
      createdByUserId: store.currentUserId,
      openingNote: openingNote || undefined,
      primaryChannel: channel.seedChannel,
      ...(callPhone ? { contactPhone: callPhone } : {}),
    });
    toast.show(`${channel.label} opened for ${currentMeta.short}`, "success");
    onCreated(conversation.id);
    resetForm();
    onClose();
  };

  const footerNote = `Logged as ${channel.label.toLowerCase()} · ${CHANNEL_PRETTY_NAME[channel.seedChannel]} · internal note only.`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[580px] bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-gray-800">New</span>
            <span className="text-[11px] text-gray-500">
              · log a conversation the system can't see
            </span>
            <button
              onClick={onClose}
              className="ml-auto text-[14px] text-gray-400 hover:text-gray-600"
              title="Close"
              aria-label="Close"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto">
          {/* 1. Channel picker */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Channel
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {CHANNEL_OPTIONS.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setChannelId(c.id)}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded border text-left transition-colors ${
                    channelId === c.id
                      ? "bg-gray-900 text-white border-gray-900"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                  title={c.blurb}
                >
                  <span className="shrink-0">{c.icon}</span>
                  <span className="text-[11px] font-semibold">{c.label}</span>
                </button>
              ))}
            </div>
            <div className="text-[10px] text-gray-400 mt-1 italic">
              {channel.blurb}
            </div>
          </div>

          {/* 2. WhatsApp line */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              WhatsApp line
            </div>
            {activeLines.length === 0 ? (
              <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                No WhatsApp line you can use. Pair one in Settings → Channels first.
              </div>
            ) : (
              <select
                value={connectionId}
                onChange={(e) => setConnectionId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white focus:outline-none focus:border-gray-400"
              >
                {activeLines.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · {getConnectionIdentity(c).displayName}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* 3. Brand picker — only when the line's entity has > 1 brand */}
          {brandOptions.length > 1 && currentMeta && (
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5 flex items-center gap-2">
                <span>Brand</span>
                {channel.needsPhysicalLocation && (
                  <span className="text-[9px] font-normal text-gray-400 normal-case italic">
                    AJ and HD are online-only — no walk-in desk
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {brandOptions.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => setEntityId(b.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors ${
                      entityId === b.id
                        ? `${b.bgClass} border-transparent`
                        : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                    }`}
                    title={b.label}
                  >
                    {b.short}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 4. Location — walk-ins only */}
          {channel.needsLocation && currentLocation && (
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                Location
              </div>
              <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-gray-200 bg-gray-50 text-[11px] text-gray-700">
                <span>📍</span>
                <span className="font-medium">{currentLocation.label}</span>
                <span className="text-gray-400">· {currentLocation.city}</span>
              </div>
              {currentMeta && currentMeta.locations.length > 1 && (
                <div className="text-[10px] text-gray-400 mt-1 italic">
                  Multi-location picker coming in a follow-up.
                </div>
              )}
            </div>
          )}

          {/* 5. Contact — search + select or inline create */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5 flex items-center justify-between">
              <span>Contact</span>
              {contactId !== null && !createMode && (
                <button
                  onClick={() => {
                    setContactId(null);
                    setContactQuery("");
                  }}
                  className="text-[10px] font-normal text-gray-400 hover:text-gray-600 normal-case"
                >
                  change
                </button>
              )}
            </div>

            {createMode ? (
              <div className="space-y-1.5 border border-gray-200 rounded-md p-2.5 bg-gray-50">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Full name *"
                    className="flex-1 px-2.5 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white focus:outline-none focus:border-gray-400"
                    autoFocus
                  />
                  <input
                    type="text"
                    value={newFlag}
                    onChange={(e) => setNewFlag(e.target.value.slice(0, 4))}
                    placeholder="🇫🇷"
                    className="w-14 px-2 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white focus:outline-none focus:border-gray-400 text-center"
                    title="Country flag emoji"
                  />
                </div>
                <input
                  type="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="Phone · optional"
                  className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white focus:outline-none focus:border-gray-400"
                />
                <div className="flex items-center gap-1.5">
                  <label className="shrink-0 text-[10px] text-gray-500 uppercase tracking-wide">
                    How they reached you
                  </label>
                  <select
                    value={newLeadSource}
                    onChange={(e) =>
                      setNewLeadSource(
                        e.target.value as typeof newLeadSource,
                      )
                    }
                    className="flex-1 px-2 py-1.5 border border-gray-200 rounded-md text-[12px] bg-white focus:outline-none focus:border-gray-400"
                    title="Records how this contact was acquired (lead source)"
                  >
                    <option value="manual">Manual entry</option>
                    <option value="web_form">Web form</option>
                    <option value="rapnet_inbound">RapNet inbound</option>
                    <option value="trade_show">Trade show</option>
                    <option value="referral">Referral</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    onClick={() => { setCreateMode(false); setNewName(""); setNewPhone(""); setNewFlag(""); setNewLeadSource("manual"); }}
                    className="px-2.5 py-1 rounded-md border border-gray-200 text-[11px] text-gray-600 hover:bg-white"
                  >
                    Cancel
                  </button>
                  <div className="flex-1" />
                  <button
                    onClick={handleCreateContact}
                    disabled={!newName.trim()}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium text-white ${
                      newName.trim() ? "bg-gray-900 hover:bg-black" : "bg-gray-300 cursor-not-allowed"
                    }`}
                  >
                    Save contact
                  </button>
                </div>
                <div className="text-[10px] text-gray-400 italic">
                  Provisional — enrich with KYC, address and company later from Contacts.
                </div>
              </div>
            ) : contactId !== null ? (
              (() => {
                const picked = (store.contacts as ContactRow[]).find((c) => c.id === contactId);
                return picked ? (
                  <div className="flex items-center gap-2 px-2.5 py-1.5 border border-gray-200 rounded-md bg-blue-50">
                    <span className="text-[12px] font-medium text-gray-800">{picked.name}</span>
                    {picked.city && <span className="text-[10px] text-gray-500">· {picked.city}</span>}
                    {picked.flag && <span className="text-[11px]">{picked.flag}</span>}
                    {picked.vip && (
                      <span className="text-[9px] font-bold text-amber-600 border border-amber-300 rounded px-1 ml-auto">VIP</span>
                    )}
                  </div>
                ) : null;
              })()
            ) : (
              <>
                <input
                  type="text"
                  value={contactQuery}
                  onChange={(e) => setContactQuery(e.target.value)}
                  placeholder="Search name or company…"
                  className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-[12px] focus:outline-none focus:border-gray-400"
                  autoFocus
                />
                <div className="mt-1.5 max-h-[200px] overflow-y-auto border border-gray-100 rounded-md divide-y divide-gray-100">
                  {matchingContacts.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setContactId(c.id)}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-gray-50"
                    >
                      <span className="text-[11px] font-medium text-gray-800 truncate">
                        {c.name}
                      </span>
                      {c.city && <span className="text-[10px] text-gray-400">· {c.city}</span>}
                      {c.flag && <span className="text-[11px]">{c.flag}</span>}
                      {c.vip && (
                        <span className="ml-auto text-[9px] font-bold text-amber-600 border border-amber-300 rounded px-1">
                          VIP
                        </span>
                      )}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setCreateMode(true);
                      if (contactQuery.trim()) setNewName(contactQuery.trim());
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-gray-50 text-gray-600"
                  >
                    <span className="text-[13px] leading-none text-gray-400">+</span>
                    <span className="text-[11px] font-medium">
                      {contactQuery.trim()
                        ? `New contact: "${contactQuery.trim()}"`
                        : "New contact"}
                    </span>
                    <span className="ml-auto text-[10px] text-gray-400 italic">quick add</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* 6. Opening note */}
          <div>
            <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
              Opening note
              <span className="text-gray-400 font-normal normal-case"> · optional, team-internal</span>
            </div>
            <textarea
              value={openingNote}
              onChange={(e) => setOpeningNote(e.target.value)}
              placeholder={OPENING_PLACEHOLDERS[channelId]}
              rows={4}
              className="w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-[12px] focus:outline-none focus:border-gray-400 resize-none"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 bg-gray-50 flex items-center gap-2">
          <span className="text-[10px] text-gray-400">{footerNote}</span>
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-gray-200 text-[11px] text-gray-600 hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`px-3 py-1.5 rounded-md text-[11px] font-medium text-white ${
              canSubmit
                ? "bg-gray-900 hover:bg-black"
                : "bg-gray-300 cursor-not-allowed"
            }`}
          >
            Open {channel.label.toLowerCase()}
          </button>
        </div>
      </div>
    </div>
  );
}

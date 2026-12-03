"use client";

/* ═══ channels.ts — Cockpit Breakdown channels ═══
   Sales channels that break down each legal entity's Sales MTD in the
   Cockpit Breakdown card (entity lens + storefront lens).

   Shape today: seed + localStorage-backed mutable store, edited from
   Cockpit settings → Channels. No Zustand / Context — just a module-
   level store with a subscribe hook, matching entity-config.ts location.

   Shape tomorrow: replaced by an API endpoint once documents.ts carries
   per-line `storefront` field. Until then these numbers are illustrative
   and hand-tuned from the settings screen. */

import { useEffect, useState, useCallback } from "react";

export type EntityCode = "br" | "oj" | "gd";

export type ChannelKind =
  | "direct"      // B2B / wholesale, off-site
  | "storefront"  // .com website
  | "shop"        // physical retail / boutique
  | "auctions"    // auction channel
  | "brand";      // brand-direct (in-person, non-storefront)

export type Channel = {
  id: string;
  entity: EntityCode;
  code: string;          // first-column chip, e.g. "OJ direct"
  name: string;          // secondary label, e.g. "SampleJewelryCo B2B / wholesale"
  color: string;         // hex — defaults to entity color, override for brand channels
  kind: ChannelKind;
  domain?: string;       // optional — used when kind = "storefront"
  active: boolean;       // hide from breakdown if false
  order: number;         // display order within entity
  mockSalesK: number;    // illustrative €K — tune from settings until docs wire
  mockDeals: number;     // illustrative deal count
};

export const ENTITY_META: Record<EntityCode, {
  code: string;
  name: string;
  color: string;
  targetSalesK: number;
}> = {
  br: { code: "BR", name: "SampleTradingCo BV", color: "#10b981", targetSalesK: 52 },
  oj: { code: "OJ", name: "SampleJewelryCo BV",  color: "#3b82f6", targetSalesK: 29 },
  gd: { code: "GD", name: "SampleRetailCo",   color: "#f97316", targetSalesK: 7.5 },
};

export const SEED_CHANNELS: Channel[] = [
  /* BR — single channel (Ben: "only SampleTradingCo nothing else") */
  { id: "br-main",       entity: "br", code: "SampleTradingCo",            name: "SampleTradingCo all-channel",         color: "#10b981", kind: "direct",     active: true, order: 1, mockSalesK: 52,  mockDeals: 20 },

  /* OJ — 7 channels (brand-under-OJ channels use their own color) */
  { id: "oj-direct",     entity: "oj", code: "OJ direct",              name: "SampleJewelryCo B2B / wholesale",      color: "#3b82f6", kind: "direct",     active: true, order: 1, mockSalesK: 5,   mockDeals: 2 },
  { id: "oj-com",        entity: "oj", code: "onlyjewels.com",         name: "SampleJewelryCo storefront",           color: "#3b82f6", kind: "storefront", domain: "onlyjewels.com",         active: true, order: 2, mockSalesK: 7,   mockDeals: 8 },
  { id: "oj-auctions",   entity: "oj", code: "OJ auctions",            name: "SampleJewelryCo auctions channel",     color: "#3b82f6", kind: "auctions",   active: true, order: 3, mockSalesK: 3,   mockDeals: 3 },
  { id: "oj-ajediam",    entity: "oj", code: "ajediam.com",            name: "Ajediam brand storefront",        color: "#ec4899", kind: "storefront", domain: "ajediam.com",            active: true, order: 4, mockSalesK: 5,   mockDeals: 6 },
  { id: "oj-aa-direct",  entity: "oj", code: "Antwerp Ateliers",       name: "Antwerp Ateliers brand (direct)", color: "#8b5cf6", kind: "brand",      active: true, order: 5, mockSalesK: 2,   mockDeals: 1 },
  { id: "oj-aa-com",     entity: "oj", code: "antwerpateliers.com",    name: "Antwerp Ateliers storefront",     color: "#8b5cf6", kind: "storefront", domain: "antwerpateliers.com",    active: true, order: 6, mockSalesK: 4,   mockDeals: 4 },
  { id: "oj-hartenstein",entity: "oj", code: "hartenstein-diamonds.com",name: "Hartenstein Diamonds brand",      color: "#6366f1", kind: "storefront", domain: "hartenstein-diamonds.com",active: true, order: 7, mockSalesK: 3,   mockDeals: 3 },

  /* GD — 2 channels */
  { id: "gd-shop",       entity: "gd", code: "SampleRetailCo Shop",           name: "Paris boutique",          color: "#f97316", kind: "shop",       active: true, order: 1, mockSalesK: 5.5, mockDeals: 4 },
  { id: "gd-com",        entity: "gd", code: "gdparis.com",            name: "SampleRetailCo storefront",              color: "#f97316", kind: "storefront", domain: "gdparis.com",            active: true, order: 2, mockSalesK: 2,   mockDeals: 2 },
];

/* ─── Module-level store ─── */

const STORAGE_KEY = "sprks.channels.v1";

let _state: Channel[] = SEED_CHANNELS;
let _hydrated = false;
const _listeners = new Set<() => void>();

function hydrate() {
  if (_hydrated) return;
  _hydrated = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Channel[];
      if (Array.isArray(parsed) && parsed.every(isChannel)) {
        _state = parsed;
      }
    }
  } catch {
    /* ignore — fall back to seed */
  }
  notify();
}

function isChannel(x: unknown): x is Channel {
  if (!x || typeof x !== "object") return false;
  const c = x as Partial<Channel>;
  return typeof c.id === "string"
    && (c.entity === "br" || c.entity === "oj" || c.entity === "gd")
    && typeof c.code === "string"
    && typeof c.name === "string"
    && typeof c.color === "string"
    && typeof c.active === "boolean"
    && typeof c.order === "number"
    && typeof c.mockSalesK === "number"
    && typeof c.mockDeals === "number";
}

function persist() {
  if (typeof window !== "undefined") {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(_state)); } catch { /* quota — ignore */ }
  }
  notify();
}

function notify() {
  _listeners.forEach(l => l());
}

/* ─── Hook ─── */

export type ChannelPatch = Partial<Omit<Channel, "id" | "entity" | "order">>;
export type ChannelDraft = Omit<Channel, "id" | "order">;

export function useChannels() {
  const [, force] = useState(0);

  useEffect(() => {
    hydrate();
    const rerender = () => force(n => n + 1);
    _listeners.add(rerender);
    return () => { _listeners.delete(rerender); };
  }, []);

  const addChannel = useCallback((draft: ChannelDraft) => {
    const id = `${draft.entity}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    const order = _state.filter(x => x.entity === draft.entity).length + 1;
    _state = [..._state, { ...draft, id, order }];
    persist();
  }, []);

  const updateChannel = useCallback((id: string, patch: ChannelPatch) => {
    _state = _state.map(c => c.id === id ? { ...c, ...patch } : c);
    persist();
  }, []);

  const removeChannel = useCallback((id: string) => {
    _state = _state.filter(c => c.id !== id);
    /* Re-normalise order within the channel's entity */
    const grouped: Record<EntityCode, Channel[]> = { br: [], oj: [], gd: [] };
    _state.forEach(c => grouped[c.entity].push(c));
    (Object.keys(grouped) as EntityCode[]).forEach(e => {
      grouped[e].sort((a, b) => a.order - b.order).forEach((c, i) => { c.order = i + 1; });
    });
    persist();
  }, []);

  const moveChannel = useCallback((id: string, delta: -1 | 1) => {
    const ch = _state.find(c => c.id === id);
    if (!ch) return;
    const siblings = _state.filter(c => c.entity === ch.entity).sort((a, b) => a.order - b.order);
    const idx = siblings.findIndex(c => c.id === id);
    const swap = siblings[idx + delta];
    if (!swap) return;
    _state = _state.map(c => {
      if (c.id === ch.id)   return { ...c, order: swap.order };
      if (c.id === swap.id) return { ...c, order: ch.order };
      return c;
    });
    persist();
  }, []);

  const resetChannels = useCallback(() => {
    _state = SEED_CHANNELS;
    persist();
  }, []);

  return { channels: _state, addChannel, updateChannel, removeChannel, moveChannel, resetChannels };
}

/* ─── Selectors ─── */

export function channelsFor(channels: Channel[], entity: EntityCode, opts: { onlyActive?: boolean } = {}) {
  return channels
    .filter(c => c.entity === entity && (opts.onlyActive ? c.active : true))
    .sort((a, b) => a.order - b.order);
}

/* ─── Ingestion hint resolver (brief §11.5, locked 2026-04-22) ───
   Auto-resolve the channel a new inbound conversation belongs to,
   from signals the webhook consumer / walk-in form has on hand.
   Returns undefined when signals don't yield a confident match —
   caller should fall back to entity-only routing in that case
   (the Inbox bucketer + Channel filter already handle missing
   channelId by treating the row as un-channeled).

   The shape mirrors what an ingestion pipeline typically knows:
   - the entity (always known — derives from which seller line
     received the inbound, OR from which webhook endpoint fired);
   - optionally a sender domain (email From: domain, web origin);
   - optionally the channel kind hint (in-person / voice / web_chat
     / auctions / email / whatsapp / shop).

   Resolution order (most specific → least):
   1. Domain match — a Channel.domain that equals `inboundDomain`
      wins outright. This is the strongest signal we get for
      storefronts (`ajediam.com` clearly maps to `oj-ajediam`).
   2. Kind hint within entity — if `inboundChannel === "in_person"`
      and the entity has a `kind: "shop"` channel, use that. Same
      for auctions.
   3. Single active channel — if the entity has exactly one active
      channel (BR's case today), use it. No ambiguity.
   4. Direct channel — first `kind: "direct"` channel for that
      entity. Catch-all for "B2B / wholesale" attribution when no
      stronger signal exists.
   5. First active by order — last-resort entity-bound default. */
export type ChannelHint = {
  /** Explicit entity, OR derive from sellerLineId. At least one
      of `entity` or `sellerLineId` should be provided. */
  entity?: EntityCode;
  /** Seller line id like "line-ben-br". The trailing 2-letter
      segment is parsed as the entity if `entity` isn't set. */
  sellerLineId?: string;
  /** Sender domain — email From: domain, or web origin (without
      protocol, lowercased). e.g. "ajediam.com". */
  inboundDomain?: string;
  /** What kind of inbound created this conversation. */
  inboundChannel?:
    | "email"
    | "whatsapp"
    | "web_chat"
    | "in_person"
    | "voice"
    | "auctions";
};

/* Pull entity code out of a sellerLineId like "line-ben-br". The
   id convention is `line-<seller>-<entity>`; we read the last
   segment. Returns undefined for unrecognised shapes so callers
   can fall through. */
function entityFromSellerLine(sellerLineId: string): EntityCode | undefined {
  const last = sellerLineId.split("-").pop()?.toLowerCase();
  if (last === "br" || last === "oj" || last === "gd") return last;
  return undefined;
}

export function resolveChannelId(
  channels: Channel[],
  hint: ChannelHint,
): string | undefined {
  const entity =
    hint.entity ??
    (hint.sellerLineId ? entityFromSellerLine(hint.sellerLineId) : undefined);
  if (!entity) return undefined;

  const active = channels
    .filter((c) => c.entity === entity && c.active)
    .sort((a, b) => a.order - b.order);
  if (active.length === 0) return undefined;

  /* 1. Domain match — strongest signal. Cross-entity check guard:
        if a domain matches a channel from a different entity, we
        still trust the domain (e.g. an internal system message
        about ajediam.com that happened to come through a BR seller
        line should still attribute to oj-ajediam). */
  if (hint.inboundDomain) {
    const dom = hint.inboundDomain.toLowerCase();
    const byDomain = channels.find(
      (c) => c.active && c.domain && c.domain.toLowerCase() === dom,
    );
    if (byDomain) return byDomain.id;
  }

  /* 2. Kind hint within entity. */
  if (hint.inboundChannel === "in_person") {
    const shop = active.find((c) => c.kind === "shop");
    if (shop) return shop.id;
  }
  if (hint.inboundChannel === "auctions") {
    const auct = active.find((c) => c.kind === "auctions");
    if (auct) return auct.id;
  }
  if (hint.inboundChannel === "web_chat") {
    /* Web chat without a domain hint is rare but possible. Prefer
       the entity's `kind: "storefront"` channel if there's exactly
       one; ambiguous otherwise (entity has multiple storefronts and
       we don't know which). */
    const storefronts = active.filter((c) => c.kind === "storefront");
    if (storefronts.length === 1) return storefronts[0].id;
  }

  /* 3. Single active channel — only ambiguity-free fallback. */
  if (active.length === 1) return active[0].id;

  /* 4. Direct channel for the entity. */
  const direct = active.find((c) => c.kind === "direct");
  if (direct) return direct.id;

  /* 5. First active by order. */
  return active[0].id;
}

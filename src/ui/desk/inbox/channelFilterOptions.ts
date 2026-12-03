/* Connected-channel filter options for the Inbox Filters panel (2026-06-23).
   Turns the live integration_connections + the voice-line config into the
   tickable channel list shown under "Channel" — a WhatsApp number, an email
   mailbox, or a phone line. Pure + side-effect-free so it unit-tests without a
   browser (dev is sign-walled for headless preview).

   Scope rule MIRRORS the empty-state channel-health cards (commit be00438a):
   produced-entity (brand ?? entityId, null → br) tested against
   expandEntityFilter(entityFilter). Keeping the two identical means the filter
   list always matches the cards the operator already sees AND the conversation
   list the cards mirror. No separate permission filter here — the server's
   credential_id predicate ANDs with the entity + line gates, so a selected id
   the operator can't see returns zero rows, never another entity's data. */

import { expandEntityFilter, BRAND_COLORS, type AllEntityId, type Brand } from "@/ui/tokens";
import { VOICE_LINES } from "@/data/phone-lines";
import type { IntegrationConnection } from "@/data/integrations";

export type ChannelFilterKind = "whatsapp" | "email" | "voice" | "livechat";

/* Sentinel id for the "Website chat" (livechat) filter row. Unlike the other
   options this is NOT an integration_connections id — livechat is line-agnostic
   (no stamped credential_id), so it can't be matched on credential_id like a
   WhatsApp/email/voice line. InboxV2 detects this id, peels it off the picked
   channel ids, and filters livechat threads by channel (data->>primaryChannel)
   instead. Keep in sync with InboxV2's server-filter builder. */
export const LIVECHAT_CHANNEL_FILTER_ID = "channel:livechat";

export type ChannelFilterOption = {
  /** The value the filter matches on: the integration_connections id, matched
   *  server-side against the conversation's credential_id. For a phone line this
   *  is its voice connection id (conn-voice-<ext>, migration 0176). Also the React key. */
  id: string;
  kind: ChannelFilterKind;
  /** Human label as stored on the connection / voice line. */
  label: string;
  /** Secondary line — the channel's own identifier (WhatsApp number / email
   *  address / phone e164). The medium word now comes from the per-kind group
   *  header the list renders, so this is the raw identifier only. Empty string
   *  when we don't have one yet (e.g. a WhatsApp line whose number the worker
   *  hasn't stamped) — the renderer then shows the label alone. */
  detail: string;
  /** Brand the channel belongs to (drives the colour dot), if any. */
  brand?: Brand;
  /** Whether the row is tickable. Every current channel (WhatsApp, email, phone
   *  line) stamps a credential_id the server matches, so all are selectable; the
   *  flag stays for the generic renderer + any future inert channel. */
  selectable: boolean;
  /** Why a non-selectable row is inert (shown beside its detail). Unused while
   *  every channel is selectable; kept for a future inert option. */
  note?: string;
};

/* Live integration_connections in these catalogs become tickable rows from the
   connection list. Voice lines are tickable too but come from the static
   phone-lines config below (a fixed known set, not runtime-paired). Live-chat is
   a single static "Website chat" row (below) — it has no per-line connection to
   list, so it's matched by channel, not by credential_id. */
const SELECTABLE_CATALOGS = new Set(["whatsapp", "email"]);

/* Entities that can own a storefront live-chat thread (mirror of the worker's
   STOREFRONT_ENTITY_MAP values). The "Website chat" row shows whenever the
   current entity scope could contain any of these. */
const STOREFRONT_ENTITIES = new Set(["aj", "aa", "hd", "br", "oj", "gd", "vh"]);

const KIND_ORDER: Record<ChannelFilterKind, number> = { whatsapp: 0, email: 1, voice: 2, livechat: 3 };

function normBrand(b?: string | null): Brand | undefined {
  if (!b) return undefined;
  const up = b.toUpperCase();
  return up in BRAND_COLORS ? (up as Brand) : undefined;
}

export function buildChannelOptions(args: {
  connections: IntegrationConnection[];
  entityFilter: AllEntityId;
}): ChannelFilterOption[] {
  const scope = expandEntityFilter(args.entityFilter).map((e) => e.toLowerCase());
  const inScope = (producedRaw: string | null | undefined) =>
    scope.includes((producedRaw ?? "br").toLowerCase());

  const messaging = args.connections
    .filter(
      (c) =>
        c.status === "connected" &&
        SELECTABLE_CATALOGS.has(c.catalogId) &&
        inScope(c.brand ?? c.entityId),
    )
    .map<ChannelFilterOption>((c) => {
      const isWa = c.catalogId === "whatsapp";
      /* Both live on the browser-readable `data` mirror (projected into
         `credentials` by rowToConnection via NON_SECRET_CONFIG_KEYS — never the
         secret column): email keeps its IMAP/SMTP username = the address;
         WhatsApp carries `waNumber` (e164) once the worker stamps it on connect. */
      const address = typeof c.credentials?.user === "string" ? c.credentials.user : "";
      const waNumber = typeof c.credentials?.waNumber === "string" ? c.credentials.waNumber : "";
      return {
        id: c.id,
        kind: isWa ? "whatsapp" : "email",
        label: c.label,
        // Full identifier under the row's name — the raw address / number only.
        // Empty when we don't have one (a no-mailbox pseudo-channel like the Drive
        // 3D-files source, or a WhatsApp line the worker hasn't stamped yet): the
        // row then shows the name alone rather than echoing the label twice.
        detail: isWa ? waNumber : address,
        brand: normBrand(c.brand),
        selectable: true,
      };
    });

  /* Phone lines — tickable like a WhatsApp number or mailbox. A call stamps the
     line it arrived on (conversations.credential_id = conn-voice-<ext>, migration
     0176), so the id here is that SAME connection id. Every in-scope line shows,
     not just those with a live desk SIP account ('built'): calls arrive on the
     others too (a SampleTradingCo call already exists), and they must be filterable. */
  const voice = VOICE_LINES.filter((l) => inScope(l.brand ?? l.entity)).map<ChannelFilterOption>(
    (l) => ({
      id: `conn-voice-${l.ext}`,
      kind: "voice",
      label: l.label,
      // The line's number. The "Phone" group header carries the medium word, so
      // the old "Phone line · " prefix would just be noise here.
      detail: l.e164,
      brand: normBrand(l.brand),
      selectable: true,
    }),
  );

  /* Website chat — one static row (livechat is 1:1 storefront→entity, so there's
     no per-line connection to enumerate). Shown whenever the scope could contain
     a storefront thread; matched by channel server-side (see the sentinel note). */
  const livechat: ChannelFilterOption[] = scope.some((e) => STOREFRONT_ENTITIES.has(e))
    ? [
        {
          id: LIVECHAT_CHANNEL_FILTER_ID,
          kind: "livechat",
          label: "Website chat",
          detail: "",
          selectable: true,
        },
      ]
    : [];

  return [...messaging, ...voice, ...livechat].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label),
  );
}

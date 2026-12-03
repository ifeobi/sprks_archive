/* ═══ SELLER LINES — per-seller dedicated WhatsApp Business numbers ═══
   Per brief: src/docs/briefs/inbox-pipeline-rebuild.md §6

   Each number is configured as a Meta Cloud API sender. In Phase A these
   are mock configs; in Phase B they wire to real Meta Business Accounts.

   Numbers are fictional for security. */

import type { Entity } from "@/data/users";

export type SellerLine = {
  id: string;
  displayName: string;
  phoneNumber: string;
  entity: Entity | "shared";

  /** Meta Cloud API config (Phase B real values) */
  metaPhoneId: string;
  metaBusinessAccountId: string;
  metaAppId: string;
  /** Encrypted in real storage */
  metaAccessTokenRef: string;

  /** Which user owns this line primarily */
  ownerUserId: string;
  /** Users who can send outbound via this line (e.g. Mira/Jun routing) */
  sharedWithUserIds: string[];

  /** Is a seller also using the same number on their phone? (Meta coexistence) */
  coexistenceMode: boolean;

  /** Active status */
  active: boolean;
  /** Operational health */
  healthStatus: "healthy" | "degraded" | "down";
  lastHealthCheck: string;
};

/* Cleaned 2026-05-17 — fake seller numbers removed. Real WhatsApp lines
   come in via the worker's Baileys QR pairing in Settings → Integrations,
   not by hand-editing this seed. */
export const sellerLinesData: SellerLine[] = [];

/* Helper: get a line by ID */
export function getSellerLine(id: string | undefined): SellerLine | undefined {
  if (!id) return undefined;
  return sellerLinesData.find((l) => l.id === id);
}

/* Helper: which lines can a user send from? (own + shared) */
export function getLinesForUser(userId: string): SellerLine[] {
  return sellerLinesData.filter(
    (l) => l.ownerUserId === userId || l.sharedWithUserIds.includes(userId),
  );
}

/* Helper: get display string for a line (for rendering in message bubbles) */
export function formatLine(lineId: string | undefined): string {
  const l = getSellerLine(lineId);
  if (!l) return "";
  return `${l.displayName} · ${l.phoneNumber}`;
}

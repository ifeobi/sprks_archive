/* ═══ Brand sign-off — outbound WhatsApp message signature ═══
 *
 * A WhatsApp line whose entity is SampleJewelryCo can carry an OJ brand
 * (Antwerp Ateliers / Ajediam / Hartenstein) on its connection
 * (`integration_connections.credentials.brand`). When that line sends an
 * outbound message, it should SIGN as the brand — "— Antwerp Ateliers" —
 * while a plain OJ / SampleTradingCo / SampleRetailCo line signs exactly as today
 * (nothing appended).
 *
 * SINGLE SOURCE OF TRUTH: the brand of a line is resolved ONLY through the
 * connection it is paired on, via the same `effectiveBrand` /
 * `getConnectionIdentity` invariant the connected-accounts list + drawer
 * use (`src/data/integrations.ts`). There is no second brand path — the
 * dead `seller-lines` concept (empty since 2026-05-17) is not consulted,
 * and a conversation's legal entity ('oj') is never enough on its own.
 *
 * Pure + framework-free so it is unit-testable in isolation; the only
 * inputs are the connection's identity fields and the message body.
 */

import {
  effectiveBrand,
  getConnectionIdentity,
  type IntegrationConnection,
} from "@/data/integrations";

/** The connection fields the resolver reads. A `Pick` (not the full
 *  record) so a mock — or a partially-hydrated connection — can be passed
 *  in tests and at call sites without constructing the whole row. */
export type BrandSignoffConnection = Pick<
  IntegrationConnection,
  "catalogId" | "entityId" | "brand"
>;

/** The sign-off line a branded WhatsApp line appends, e.g.
 *  "— Antwerp Ateliers". Returns null when the line is NOT a validly
 *  branded OJ WhatsApp connection — a plain OJ / BR / GD line, a
 *  non-WhatsApp connection, a stray brand on a non-OJ row, or no
 *  connection at all — so those sign exactly as today (nothing).
 *  `effectiveBrand` enforces the WhatsApp + OJ invariant; the display
 *  name comes from the brand profile via `getConnectionIdentity`. */
export function brandSignoffLine(
  conn: BrandSignoffConnection | null | undefined,
): string | null {
  if (!conn) return null;
  if (!effectiveBrand(conn)) return null; // not a validly branded OJ WhatsApp line
  const name = getConnectionIdentity(conn).displayName;
  return name ? `— ${name}` : null;
}

/** Append the line's brand sign-off to an outbound message body, once.
 *
 *  - Non-branded line (or no connection) → body returned UNCHANGED.
 *  - Idempotent → if the body already ends with this exact brand sign-off
 *    (a re-send, an edited draft, or a body the operator typed the brand
 *    name into) it is returned unchanged, so a message is never
 *    double-signed.
 *  - A blank body (attachment-only send) → just the sign-off, with no
 *    leading blank line; otherwise the operator's text and the sign-off
 *    are separated by a blank line.
 *
 *  The brand name is appended AFTER any operator/persona closing (e.g.
 *  "À bientôt !") — the person's sign-off and the brand identity are
 *  different things and coexist. */
export function appendBrandSignoff(
  body: string,
  conn: BrandSignoffConnection | null | undefined,
): string {
  const line = brandSignoffLine(conn);
  if (!line) return body;
  const trimmed = body.trimEnd();
  if (trimmed.endsWith(line)) return body; // already signed — no double-sign
  return trimmed ? `${trimmed}\n\n${line}` : line;
}

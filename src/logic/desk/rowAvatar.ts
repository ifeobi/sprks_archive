/* ═══ Inbox row avatar — which image the row shows, and its shape ═══
   (inbox-row-redesign brief §2, amended 2026-07-18)

   The row avatar is the CONTACT, never the channel. The brief locked
   "company → squared logo, person → round" back when NO photo data existed at
   all; WhatsApp profile-photo sync (2026-07-08) changed that premise, so the
   rule now reads:

     WhatsApp thread → the PERSON's face leads, company or not. That is who
       you are talking to, and every WhatsApp client shows it. The company
       still leads the NAME line, so the list stays scannable by company.
     Anything else (email) → the company logo leads. There the counterparty
       reads as the organisation, and the brief's squared-logo identity holds.

   Before the amendment the company branch never consulted a face at all: any
   contact carrying a company name was locked out of their own photo, and
   Ismail Albastov's row showed his ISP's logo (Telenet, from his telenet.be
   address) instead of his face. 102 of the 145 WhatsApp threads holding a
   synced photo were hiding it.

   Sources are read from `avatarMap` (the known-resolved rows of
   contact_avatars) so an image renders straight from the CDN bucket with no
   round-trip and no empty-box flash. Only an as-yet-uncached COMPANY domain
   falls back to the lazy /api/avatar resolver, which resolves + caches for
   next time. A person with no known photo returns null → clean initials. */

import { isMailProviderDomain } from "@/lib/avatar/mailProviders";
import { handleFromKey } from "@/lib/inbox/brandKey";
import type { AvatarMap } from "@/logic/desk/useResolvedAvatars";

export type RowAvatarKind = "company" | "person" | "unknown";

/** The company domain to build a logo from — null when the address is a
    mailbox provider or an ISP, whose favicon would render as if it were the
    contact's company. */
export function domainFromEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  if (!domain || !domain.includes(".")) return null;
  if (isMailProviderDomain(domain)) return null;
  return domain;
}

/** WhatsApp identity key — digits only, the SAME shape the worker stores
    photos under, so the row and the worker agree on one key per number. The
    15-digit ceiling mirrors the worker's waAvatarKeyFromDigits (E.164
    maximum): a longer run is an @lid alias id, not a number, and looking it
    up risks pulling a STRANGER's photo onto the thread. */
export function normalizeWaKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 15 ? digits : null;
}

/** The WhatsApp number THIS thread is with, read off the thread's own key
    (`whatsapp:32…` and `whatsapp:aa:32…` both yield the digits). This is the
    authoritative identity for the row's face: the contact card's whatsapp
    field is blank on most rows — Ismail Albastov's number lived only in
    `phone` — so keying off the card alone left 27 synced photos unreachable.
    Gated on the whatsapp prefix so an email thread whose local part is
    numeric can never match a WA photo belonging to someone else. */
export function waKeyFromThread(conversation: unknown): string | null {
  const c = conversation as { threadKey?: unknown; brandKey?: unknown } | null;
  const raw = [c?.threadKey, c?.brandKey].find(
    (k): k is string => typeof k === "string" && !!k,
  );
  if (!raw || !raw.toLowerCase().startsWith("whatsapp:")) return null;
  return normalizeWaKey(handleFromKey(raw));
}

/** Company-logo src: a known-resolved cache hit, else the lazy resolver. */
export function companyAvatarSrc(
  email: unknown,
  name: string | null,
  avatarMap: AvatarMap,
): string | null {
  const domain = domainFromEmail(email);
  if (!domain) return null;
  const cached = avatarMap.get(`company:${domain}`);
  if (cached) return cached;
  const q = new URLSearchParams({ type: "company", key: domain });
  if (name) q.set("name", name);
  return `/api/avatar?${q.toString()}`;
}

/** Person-face src: operator-confirmed/uploaded photo first, then the
    WhatsApp profile photo. ONLY when known-resolved — no photo → null →
    initials, never a flashing empty box. */
export function personAvatarSrc(
  contactUuid: string | null,
  waKey: string | null,
  avatarMap: AvatarMap,
): string | null {
  if (contactUuid) {
    const c = avatarMap.get(`contact:${contactUuid}`);
    if (c) return c;
  }
  if (waKey) {
    const w = avatarMap.get(`wa:${waKey}`);
    if (w) return w;
  }
  return null;
}

/** The ONE precedence rule (see the file header). `kind` follows the image
    that actually renders, so the shape never lies: round for a face, squared
    for a logo. */
export function pickRowAvatar(o: {
  hasContact: boolean;
  isWhatsAppThread: boolean;
  companyName: string | null;
  contactEmail: unknown;
  contactUuid: string | null;
  waKey: string | null;
  avatarMap: AvatarMap;
}): { kind: RowAvatarKind; src: string | null } {
  /* Unlinked sender — not a known contact, but a WhatsApp number we may still
     have a photo for. */
  if (!o.hasContact) {
    return { kind: "unknown", src: personAvatarSrc(null, o.waKey, o.avatarMap) };
  }
  if (o.companyName) {
    const face = o.isWhatsAppThread
      ? personAvatarSrc(o.contactUuid, o.waKey, o.avatarMap)
      : null;
    return face
      ? { kind: "person", src: face }
      : {
          kind: "company",
          src: companyAvatarSrc(o.contactEmail, o.companyName, o.avatarMap),
        };
  }
  return {
    kind: "person",
    src: personAvatarSrc(o.contactUuid, o.waKey, o.avatarMap),
  };
}

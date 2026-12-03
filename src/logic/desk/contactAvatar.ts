/* ═══ Contact avatar — which image a CONTACT shows, anywhere outside a thread ═══

   The inbox row picks its avatar per CHANNEL (`rowAvatar.ts`): a WhatsApp thread
   leads with the person's face, an email thread with the company logo, because
   there you are looking at one conversation and the channel defines who the
   counterparty reads as.

   A Contacts row, the contact header and the incoming-call pop have no channel —
   they are the PERSON's record. So the precedence here is identity-first:

     1. the operator-confirmed / uploaded photo   (contact:<uuid>)
     2. the photo on their Apple contact card     (apple:<uuid>)
     3. their synced WhatsApp profile photo       (wa:<digits>)
     4. their company's logo                      (company:<domain>)
     5. nothing → initials

   Why the Apple card beats WhatsApp (Ben, 2026-07-25): a photo on his own card
   is one he CHOSE for that person; a WhatsApp profile picture is whatever the
   counterparty happens to have set today. Deliberate beats incidental — the
   same reason his own upload sits above both.

   Company still leads the NAME line everywhere, so lists stay scannable by
   company — only the picture is identity-first.

   Why this module exists at all: until 2026-07-25 every contact-facing surface
   read ONLY a manual `photoUrl` upload field. Zero of 3,615 contacts had one,
   while 327 WhatsApp faces + 41 company logos sat resolved in `contact_avatars`
   with the inbox as their only reader — 305 contacts had a picture nobody
   rendered.

   Sources come from the same `avatarMap` the inbox uses (the resolved rows of
   `contact_avatars`), so a known image paints straight from the CDN bucket with
   no round-trip. Only an as-yet-uncached COMPANY domain falls back to the lazy
   `/api/avatar` resolver, which resolves + caches for next time; that fallback
   is opt-in per surface because a 3,615-row list must not fire it for rows the
   operator never scrolls to. */

import { domainFromEmail, normalizeWaKey } from "@/logic/desk/rowAvatar";
import type { AvatarMap } from "@/logic/desk/useResolvedAvatars";

/** Which identity the shown image belongs to. `none` = no image, initials. */
export type ContactAvatarKind = "person" | "company" | "none";

export interface ContactAvatarSubject {
  /** contacts.id (the Supabase uuid). A localStorage-seed contact has none. */
  uuid?: string | null;
  email?: unknown;
  phone?: unknown;
  whatsapp?: unknown;
  additionalPhones?: Array<{ number?: string | null }> | null;
  /** Company NAME (used only to give the logo resolver a search hint). */
  company?: string | null;
}

export interface PickedContactAvatar {
  kind: ContactAvatarKind;
  src: string | null;
}

/** Every number this contact could hold a WhatsApp photo under, in confidence
    order: the explicit WhatsApp field, then the main phone, then the manually
    added extras. `whatsapp` is blank on ~97% of records (94 of 3,625 on
    2026-07-19) — Ismail Albastov's number lived only in `phone` — so keying off
    the WhatsApp field alone leaves most synced faces unreachable.
    Deduped, and each already capped at the 15-digit E.164 ceiling so an `@lid`
    alias id can never pull a stranger's face onto a contact. */
export function contactWaKeys(c: ContactAvatarSubject): string[] {
  const out: string[] = [];
  const push = (raw: unknown): void => {
    const k = normalizeWaKey(raw);
    if (!k) return;
    /* A human-typed "0032 494 70 89 00" is the SAME number as the E.164
       "32494708900" the worker keys photos under — an E.164 number never
       starts with 0, so a leading 00 is always the international prefix and
       stripping it can't collide with a real number. 56 phone values on the
       dev DB carry it; without this they silently miss their own face. */
    const key = k.startsWith("00") ? normalizeWaKey(k.slice(2)) ?? k : k;
    if (!out.includes(key)) out.push(key);
  };
  push(c.whatsapp);
  push(c.phone);
  for (const p of c.additionalPhones ?? []) push(p?.number);
  return out;
}

/** The person's face — confirmed/uploaded photo first, then any WhatsApp photo
    synced under one of their numbers. Known-resolved only: no photo → null →
    initials, never a flashing empty box. */
export function contactFaceSrc(
  c: ContactAvatarSubject,
  avatarMap: AvatarMap,
): string | null {
  const uuid = typeof c.uuid === "string" ? c.uuid.trim() : "";
  if (uuid) {
    const confirmed = avatarMap.get(`contact:${uuid}`);
    if (confirmed) return confirmed;
    /* The photo on their Apple card — chosen by Ben, so it outranks whatever
       the counterparty currently has on WhatsApp. */
    const apple = avatarMap.get(`apple:${uuid}`);
    if (apple) return apple;
  }
  for (const key of contactWaKeys(c)) {
    const wa = avatarMap.get(`wa:${key}`);
    if (wa) return wa;
  }
  return null;
}

/** The company logo for this contact's email domain. Returns a cached hit
    immediately; `lazy` additionally allows the on-demand resolver URL for a
    domain we have not resolved yet (the resolver caches it for next time).
    Mail-provider and ISP domains are refused upstream by `domainFromEmail`, so
    a Gmail glyph or a Telenet smiley can never stand in for a company. */
export function contactCompanySrc(
  c: ContactAvatarSubject,
  avatarMap: AvatarMap,
  lazy: boolean,
): string | null {
  const domain = domainFromEmail(c.email);
  if (!domain) return null;
  const cached = avatarMap.get(`company:${domain}`);
  if (cached) return cached;
  if (!lazy) return null;
  const q = new URLSearchParams({ type: "company", key: domain });
  const name = (c.company ?? "").trim();
  if (name) q.set("name", name);
  return `/api/avatar?${q.toString()}`;
}

/** The ONE precedence rule (see the file header). `kind` follows the image that
    actually renders, so the frame never lies: round for a face, squared for a
    logo — the same law as the inbox row. */
export function pickContactAvatar(
  c: ContactAvatarSubject,
  avatarMap: AvatarMap,
  opts?: { lazyCompany?: boolean },
): PickedContactAvatar {
  const face = contactFaceSrc(c, avatarMap);
  if (face) return { kind: "person", src: face };
  const logo = contactCompanySrc(c, avatarMap, opts?.lazyCompany ?? false);
  if (logo) return { kind: "company", src: logo };
  return { kind: "none", src: null };
}

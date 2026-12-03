"use client";

/* Client bridge for the Settings → Price Lists page.
 *
 * Uploads the weekly PDF via the service-role upload route (the worker's
 * email-attachments bucket is conversation-scoped for browser writes), asks the
 * server route for a recipient preview, fires the actual send, and reads the
 * send ledger for the archive list. All distribution + storage decisions happen
 * server-side under /api/price-list/* — this is just the thin client.
 *
 * Brief: src/docs/briefs/rapaport-pricelist-robot.md
 */

import { supabase } from "@/lib/supabase/client";
import {
  fetchContacts,
  updateContactColumns,
  updateContactColumnsByUuid,
  updateContactExtra,
  updateContactExtraByUuid,
  type LegacyContact,
} from "@/lib/supabase/contactsRepo";
import { resolveEmailDestinations, resolvePhoneDestinations } from "@/lib/priceList/buildSendPlan";

export type RapaportChannel = "email" | "whatsapp" | "both";

/** A contact id for a price-list WRITE. A numeric legacy_id where the contact has
    one; otherwise the row uuid (native, no-legacy contacts). The write helpers key
    the right column by the runtime type — number → legacy_id, string → id — so the
    ~13% of the book with no legacy_id can still join the weekly list. */
export type ContactWriteId = number | string;

/** One person on the weekly list, with everything the Participants tab needs. */
export interface PriceListParticipant {
  legacyId: number;
  /** The row uuid — present on EVERY contact. The stable identity the tab keys on
      (selection, busy state, last-send map) and the write id for no-legacy rows. */
  uuid: string;
  /** The id the write helpers use for THIS contact — legacyId when it's a real
      number, else the uuid. Pass straight to add/remove/destination calls. */
  writeId: ContactWriteId;
  name: string;
  company: string | null;
  channel: RapaportChannel;
  /** Every email / number the list will ACTUALLY go to — one copy each, resolved
      exactly as the server send resolves it. Empty = no copies on that channel. */
  emailDests: string[];
  phoneDests: string[];
  /** True once Ben has made an EXPLICIT selection on that channel (the stored
      array is non-null). false = legacy/default (channel gate + primary). Drives
      the strict "clearing every chip = send none" rule: a deselect on an explicit
      channel writes `[]`, never falls back. */
  emailExplicit: boolean;
  phoneExplicit: boolean;
  /** The contact's primary email / whatsapp column — badged "Primary" in the
      picker. */
  primaryEmail: string | null;
  primaryPhone: string | null;
  /** Every address/number on the contact (primary first, then extras), to pick
      from. */
  emailOptions: string[];
  phoneOptions: string[];
  /** Values that came from a phonebook sync (Apple / CardDAV). These get NO inline
      pencil — an in-place edit would be resurrected on the next sync — so the UI
      deep-links them to the contact instead. */
  syncedEmails: string[];
  syncedPhones: string[];
  /** RapNet add-on: this person ALSO receives the separate RapNet price list. A
      reversible per-person toggle in the expanded editor; membership stays the
      Rapaport `rapaportWeekly` flag. */
  rapnetWeekly: boolean;
}

/** A contact NOT yet on the list — the "Add participant" search result. Carries
    EVERY address/number so the add row can show all options to pick from. */
export interface ContactPick {
  legacyId: number;
  uuid: string;
  /** legacyId when numeric, else the uuid — the id to add this pick by. */
  writeId: ContactWriteId;
  name: string;
  company: string | null;
  email: string | null;
  whatsapp: string | null;
  emails: string[];
  phones: string[];
  /** True when the contact has at least one email or number — the add search
      surfaces reachable contacts first and dims the "no details yet" ones. */
  reachable: boolean;
  /** RapNet add-on flag (default false for a not-yet-added contact). Exposed for
      parity with the participant shape; the add-search UI stays Rapaport-only. */
  rapnetWeekly: boolean;
}

/** One recipient line of a past send (for the per-person history). */
export interface SendRecipient {
  name: string;
  handle: string;
  channel: string;
  status: string; // sent | failed | queued | claimed | dead
  sentAt: string | null;
  /** The worker's error for an OUTRIGHT failed/dead send (e.g. SMTP rejected,
      WhatsApp send error). Surfaced as the failure reason — NOT a soft-bounce or
      delivery-receipt signal, which SPRKS doesn't hold (those are out of scope). */
  lastError: string | null;
}

function asStr(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
}

/** The write id for a contact: its numeric legacy_id when it has one, else the row
    uuid. `c.id` is already `legacy_id ?? uuid` (contactsRepo), so this just picks
    the uuid when the legacy_id is absent. */
function writeIdOf(c: LegacyContact): ContactWriteId {
  return typeof c.id === "number" ? c.id : String(c.uuid ?? c.id);
}

/** Write promoted columns for a contact by whichever key fits — legacy_id for a
    numeric id, the row uuid for a native (no-legacy) contact. One dispatch point
    so every price-list write reaches no-legacy contacts too. */
function writeContactCols(id: ContactWriteId, columns: Partial<LegacyContact>): Promise<void> {
  return typeof id === "number"
    ? updateContactColumns(id, columns)
    : updateContactColumnsByUuid(id, columns);
}

function writeContactExtra(
  id: ContactWriteId,
  kind: "email" | "whatsapp",
  op: { add?: string; rename?: { from: string; to: string } },
): Promise<void> {
  return typeof id === "number"
    ? updateContactExtra(id, kind, op)
    : updateContactExtraByUuid(id, kind, op);
}

function emailsOf(c: LegacyContact): string[] {
  const out: string[] = [];
  const add = (v: string | null) => {
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  };
  add(asStr(c.email));
  /* Manually-typed extras (ContactEditDrawer) sit in additionalEmails[].address. */
  for (const e of Array.isArray(c.additionalEmails) ? c.additionalEmails : []) {
    add(asStr((e as { address?: string })?.address));
  }
  /* Phonebook-synced extras (Apple / CardDAV) sit in emails[].value — a DIFFERENT
     field, so without this a synced contact's 2nd/3rd address never appears in the
     picker even though it's on file. */
  for (const e of Array.isArray(c.emails) ? c.emails : []) {
    add(asStr((e as { value?: string; address?: string })?.value ?? (e as { address?: string })?.address));
  }
  return out;
}

function phonesOf(c: LegacyContact): string[] {
  const out: string[] = [];
  const add = (v: string | null) => {
    if (v && !out.some((x) => x.replace(/\s+/g, "") === v.replace(/\s+/g, ""))) out.push(v);
  };
  add(asStr(c.whatsapp));
  /* The Apple importer fills the primary `phone` column (never `whatsapp`), so a
     synced contact would otherwise show no number at all — and it's the send
     resolver's last-resort WhatsApp fallback, so it must be PICKABLE here too. */
  add(asStr(c.phone));
  /* Manually-typed extras: additionalPhones[].number. */
  for (const p of Array.isArray(c.additionalPhones) ? c.additionalPhones : []) {
    add(asStr((p as { number?: string })?.number));
  }
  /* Phonebook-synced extras: phones[].value (the field Apple / CardDAV writes —
     iPhone / mobile / other / per-country numbers all land here). */
  for (const p of Array.isArray(c.phones) ? c.phones : []) {
    add(asStr((p as { value?: string; number?: string })?.value ?? (p as { number?: string })?.number));
  }
  return out;
}

/* The values that came from a phonebook SYNC (Apple / CardDAV) — the emails[] /
   phones[] arrays only. Manual extras (additionalEmails/Phones) and the primary
   columns are NOT here: those are editable in place; a synced value would be
   resurrected by the next sync, so the UI deep-links it instead of pencil-editing. */
function syncedEmailsOf(c: LegacyContact): string[] {
  const out: string[] = [];
  for (const e of Array.isArray(c.emails) ? c.emails : []) {
    const v = asStr((e as { value?: string; address?: string })?.value ?? (e as { address?: string })?.address);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}
function syncedPhonesOf(c: LegacyContact): string[] {
  const out: string[] = [];
  for (const p of Array.isArray(c.phones) ? c.phones : []) {
    const v = asStr((p as { value?: string; number?: string })?.value ?? (p as { number?: string })?.number);
    if (v && !out.some((x) => x.replace(/\s+/g, "") === v.replace(/\s+/g, ""))) out.push(v);
  }
  return out;
}

export function toParticipant(c: LegacyContact): PriceListParticipant {
  const emails = emailsOf(c);
  const phones = phonesOf(c);
  const primaryEmail = asStr(c.email);
  const primaryPhone = asStr(c.whatsapp);
  const channel = ((c.rapaportChannel as string) || "email") as RapaportChannel;
  /* Explicit multi-selection arrays (null = legacy/default). Resolve through the
     SAME helpers the server send uses so the picker's chips are EXACTLY what
     Friday sends — one copy per selected destination; an explicit empty array
     sends nothing on that channel; a legacy null falls back to the channel gate
     + single override-else-primary. */
  const explicitEmails = Array.isArray(c.rapaportEmails) ? (c.rapaportEmails as string[]) : null;
  const explicitPhones = Array.isArray(c.rapaportPhones) ? (c.rapaportPhones as string[]) : null;
  const emailRes = resolveEmailDestinations(primaryEmail, asStr(c.rapaportEmail), channel, explicitEmails);
  const phoneRes = resolvePhoneDestinations(primaryPhone, asStr(c.rapaportPhone), channel, explicitPhones, asStr(c.phone));
  return {
    legacyId: Number(c.id),
    uuid: String(c.uuid ?? c.id),
    writeId: writeIdOf(c),
    name: (c.name as string) ?? "Contact",
    company: asStr(c.co),
    channel,
    emailDests: emailRes.dests,
    phoneDests: phoneRes.dests,
    emailExplicit: explicitEmails != null,
    phoneExplicit: explicitPhones != null,
    primaryEmail,
    primaryPhone,
    emailOptions: emails,
    phoneOptions: phones,
    syncedEmails: syncedEmailsOf(c),
    syncedPhones: syncedPhonesOf(c),
    rapnetWeekly: c.rapnetWeekly === true,
  };
}

/** Everyone currently opted into the weekly list. */
export async function fetchParticipants(): Promise<PriceListParticipant[]> {
  const all = await fetchContacts();
  return all
    /* Everyone flagged for the weekly list — INCLUDING native (no-legacy)
       contacts. The old `typeof c.id === "number"` gate silently dropped ~13% of
       the book from the roster even after they'd been added. */
    .filter((c) => c.rapaportWeekly === true)
    .map(toParticipant)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Contacts NOT yet on the list, matching a search query (name / company / email). */
export async function searchContactsForList(query: string): Promise<ContactPick[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const all = await fetchContacts();
  return (
    all
      /* Any contact not already on the list — native (no-legacy) rows INCLUDED.
         The old numeric-id gate hid ~13% of the book from the add search, so those
         contacts looked un-addable. */
      .filter((c) => c.rapaportWeekly !== true)
      .filter((c) => {
        /* Search name, company AND every address/number — so a contact is findable
           by an email that isn't the primary, not just the primary column. */
        const hay = `${c.name ?? ""} ${c.co ?? ""} ${emailsOf(c).join(" ")} ${phonesOf(c).join(" ")}`.toLowerCase();
        return hay.includes(q);
      })
      .map((c) => {
        const emails = emailsOf(c);
        const phones = phonesOf(c);
        return {
          legacyId: Number(c.id),
          uuid: String(c.uuid ?? c.id),
          writeId: writeIdOf(c),
          name: (c.name as string) ?? "Contact",
          company: asStr(c.co),
          email: asStr(c.email),
          whatsapp: asStr(c.whatsapp),
          emails,
          phones,
          reachable: emails.length > 0 || phones.length > 0,
          rapnetWeekly: c.rapnetWeekly === true,
        };
      })
      /* Reachable contacts first (Ben adds those), then A–Z within each group — no
         silent 8-cap, so the person typed is never hidden below the fold. The UI
         still shows a match count and scrolls; the caller may cap the RENDER but
         nothing is dropped here. */
      .sort((a, b) => {
        if (a.reachable !== b.reachable) return a.reachable ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
  );
}

/** Add someone to the weekly list. PRESERVES an existing recipient's channel +
    explicit destinations on a RE-add; only a genuinely-new recipient (nothing
    configured yet) gets the email default + clean arrays.

    Forcing channel='email' + null arrays for EVERY add silently dropped a
    WhatsApp-only recipient's WhatsApp copy on re-add: the send resolver then
    returned zero destinations with unreachable=false, so there was NO skip-alert
    and no amber row — the copy just stopped. We read the RAW rapaport_channel
    (the contacts read-mapper defaults null→"email", which would mask a WhatsApp
    recipient) to tell a configured participant from a never-configured one. */
export async function addParticipant(id: ContactWriteId): Promise<void> {
  const sel = supabase().from("contacts").select("rapaport_channel, rapaport_emails, rapaport_phones");
  const { data } = await (typeof id === "number" ? sel.eq("legacy_id", id) : sel.eq("id", id)).maybeSingle();
  const alreadyConfigured =
    !!data &&
    (data.rapaport_channel != null ||
      data.rapaport_emails != null ||
      data.rapaport_phones != null);
  if (alreadyConfigured) {
    // Re-add of a known recipient — keep their channel + destinations as-is.
    await writeContactCols(id, { rapaportWeekly: true });
    return;
  }
  // Genuinely new recipient — email default, clean explicit arrays.
  await writeContactCols(id, {
    rapaportWeekly: true,
    rapaportChannel: "email",
    rapaportEmails: null,
    rapaportPhones: null,
  });
}

/** Remove someone from the weekly list (keeps the contact). */
export async function removeParticipant(id: ContactWriteId): Promise<void> {
  await writeContactCols(id, { rapaportWeekly: false });
}

/** Everything a remove could disturb, captured BEFORE the write so Undo can put
    the person back exactly as they were — membership, channel, both explicit
    destination arrays (null = legacy/default, which is NOT the same as []), and
    the RapNet add-on. See src/docs/UNDO_STANDARD.md (GREEN: delete → restore the
    full snapshot, no new id, no re-inheritance). */
export interface ParticipantSnapshot {
  writeId: ContactWriteId;
  rapaportWeekly: boolean;
  channel: RapaportChannel;
  /** The EXPLICIT arrays exactly as stored — null when the person was still on
      the legacy/default resolution. Restoring [] instead of null would silently
      turn "send to primary" into "send nothing". */
  emails: string[] | null;
  phones: string[] | null;
  rapnetWeekly: boolean;
}

/** Snapshot a participant's full price-list state. Read at push time (never
    inside the undo closure, which would see the post-delete value). */
export function snapshotParticipant(p: PriceListParticipant): ParticipantSnapshot {
  return {
    writeId: p.writeId,
    rapaportWeekly: true,
    channel: p.channel,
    emails: p.emailExplicit ? [...p.emailDests] : null,
    phones: p.phoneExplicit ? [...p.phoneDests] : null,
    rapnetWeekly: p.rapnetWeekly,
  };
}

/** Put a snapshotted participant back — ONE column write through the same
    legacy-id/uuid dispatch every other price-list write uses, so it reaches
    no-legacy contacts too. Absolute (not a diff), so running it twice is
    harmless: the second write sets the same values. */
export async function restoreParticipant(snap: ParticipantSnapshot): Promise<void> {
  await writeContactCols(snap.writeId, {
    rapaportWeekly: snap.rapaportWeekly,
    rapaportChannel: snap.channel,
    rapaportEmails: snap.emails,
    rapaportPhones: snap.phones,
    rapnetWeekly: snap.rapnetWeekly,
  });
}

/** Turn the RapNet add-on on/off for a participant already on the weekly list — a
    single column-only write through the SAME legacy-id/uuid dispatch, so it reaches
    no-legacy contacts too. Reversible (its own undo); membership is untouched. */
export async function setParticipantRapnet(id: ContactWriteId, on: boolean): Promise<void> {
  await writeContactCols(id, { rapnetWeekly: on });
}

/** Set which addresses/numbers the list goes to — the EXPLICIT multi-selection.
    Strict three-state per channel (mirrors the migration + send resolver):
      • an array (incl. []) ⇒ explicit: send to exactly those ([] = send none)
      • null               ⇒ revert to legacy/default (channel gate + primary)
    Pass only the channel you're changing; the other stays untouched. */
export async function setParticipantDestinations(
  id: ContactWriteId,
  dest: { emails?: string[] | null; phones?: string[] | null },
): Promise<void> {
  const patch: Partial<LegacyContact> = {};
  /* Trim + drop blanks so a stray "" can never become a phantom copy; an array
     that cleans down to nothing is still an EXPLICIT empty (send none), distinct
     from null (use primary). */
  if (dest.emails !== undefined) {
    patch.rapaportEmails = dest.emails === null ? null : dest.emails.map((s) => s.trim()).filter(Boolean);
  }
  if (dest.phones !== undefined) {
    patch.rapaportPhones = dest.phones === null ? null : dest.phones.map((s) => s.trim()).filter(Boolean);
  }
  /* Column-only write — NEVER routes through the data-blob round-trip, which a
     sparse patch would clobber (wiping the contact's additionalEmails/Phones). */
  await writeContactCols(id, patch);
}

function dedupeDests(values: string[], kind: "email" | "whatsapp"): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const v = raw.trim();
    if (!v) continue;
    const key = kind === "email" ? v.toLowerCase() : v.replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** Inline "+ add": save a brand-new address/number ONTO the contact AND tick it
    for the list, in one action. Column-only where it can be (the primary column
    when empty), else a targeted, non-clobbering extras merge — never the full
    data-blob round-trip. Then the value is written into the explicit rapaport
    array so it's exactly what the send delivers. */
export async function addDestination(
  p: PriceListParticipant,
  kind: "email" | "whatsapp",
  value: string,
): Promise<void> {
  const v = value.trim();
  if (!v) return;
  const options = kind === "email" ? p.emailOptions : p.phoneOptions;
  const primary = kind === "email" ? p.primaryEmail : p.primaryPhone;
  const already = options.some((o) => (kind === "email" ? o.toLowerCase() === v.toLowerCase() : o.replace(/\s+/g, "") === v.replace(/\s+/g, "")));
  if (!already) {
    if (!primary) {
      // Empty primary column → the cleanest home (queryable, drawer-visible).
      await writeContactCols(p.writeId, kind === "email" ? { email: v } : { whatsapp: v });
    } else {
      // Already has a primary → a manual extra (drawer-visible, no clobber).
      await writeContactExtra(p.writeId, kind, { add: v });
    }
  }
  const current = kind === "email" ? p.emailDests : p.phoneDests;
  const next = dedupeDests([...current, v], kind);
  await setParticipantDestinations(p.writeId, kind === "email" ? { emails: next } : { phones: next });
}

/** Inline pencil: fix a typo in a MANUALLY-typed value (primary column or a manual
    extra) — the UI only shows the pencil on non-synced values. Updates the value
    where it lives on the contact AND swaps it inside the ticked array in one go. A
    custom (array-only) value has no contact home, so only the array is swapped. */
export async function renameDestination(
  p: PriceListParticipant,
  kind: "email" | "whatsapp",
  oldVal: string,
  newVal: string,
): Promise<void> {
  const nv = newVal.trim();
  if (!nv || nv === oldVal) return;
  const primary = kind === "email" ? p.primaryEmail : p.primaryPhone;
  const options = kind === "email" ? p.emailOptions : p.phoneOptions;
  const eq = (a: string, b: string) =>
    kind === "email" ? a.toLowerCase() === b.toLowerCase() : a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

  if (primary && eq(primary, oldVal)) {
    await writeContactCols(p.writeId, kind === "email" ? { email: nv } : { whatsapp: nv });
  } else if (options.some((o) => eq(o, oldVal))) {
    // A manual extra (synced values never reach here — the UI hides their pencil).
    await writeContactExtra(p.writeId, kind, { rename: { from: oldVal, to: nv } });
  }
  const current = kind === "email" ? p.emailDests : p.phoneDests;
  const next = dedupeDests(
    current.map((d) => (eq(d, oldVal) ? nv : d)),
    kind,
  );
  await setParticipantDestinations(p.writeId, kind === "email" ? { emails: next } : { phones: next });
}

/** The raw per-copy rows for one send, read via the server endpoint (service
 *  role) so the browser sees them at all — a direct table read is RLS-blinded
 *  (migration 0108 scopes pending_messages SELECT to real conversations, and the
 *  synthetic `pricelist-<id>` key matches none). Shared by the History expansion
 *  and the Participants per-person last-send chips. */
async function fetchSendCopyRows(sendId: string): Promise<Array<{
  handle: string;
  channel: string;
  status: string;
  sentAt: string | null;
  lastError: string | null;
}>> {
  const res = await fetch("/api/price-list/recipients", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sendId }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Couldn't load who it went to");
  return (json.recipients ?? []) as Array<{
    handle: string;
    channel: string;
    status: string;
    sentAt: string | null;
    lastError: string | null;
  }>;
}

/** Per-person delivery for one past send — reads the queued/sent rows via the
 *  server endpoint and maps each handle back to a contact name. */
export async function fetchSendRecipients(sendId: string): Promise<SendRecipient[]> {
  const rows = await fetchSendCopyRows(sendId);
  if (rows.length === 0) return [];

  /* Map handle → name (best effort; archived/edited contacts fall back to the handle). */
  const byHandle = new Map<string, string>();
  try {
    const contacts = await fetchContacts({ includeArchived: true });
    for (const c of contacts) {
      const name = (c.name as string) ?? "";
      for (const e of emailsOf(c)) byHandle.set(e.toLowerCase(), name);
      for (const p of phonesOf(c)) byHandle.set(p.replace(/\s+/g, ""), name);
      const oe = asStr(c.rapaportEmail);
      if (oe) byHandle.set(oe.toLowerCase(), name);
      const op = asStr(c.rapaportPhone);
      if (op) byHandle.set(op.replace(/\s+/g, ""), name);
    }
  } catch {
    /* name map is best-effort */
  }
  return rows.map((r) => {
    const key = r.channel === "email" ? r.handle.toLowerCase() : r.handle.replace(/\s+/g, "");
    return {
      name: byHandle.get(key) || r.handle,
      handle: r.handle,
      channel: r.channel,
      status: r.status,
      sentAt: r.sentAt,
      lastError: r.lastError ?? null,
    };
  });
}

export interface StoredPdf {
  storagePath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** The change-stamp hint shown on the Send tab after staging a PDF. Advisory — the
    real stamp is (re)computed + frozen server-side at send time. */
export type PriceChangeHint = "changed" | "unchanged" | null;

export interface SkippedRecipient {
  contactId: string;
  name: string;
  channel: "email" | "whatsapp";
  reason: string;
}

export interface SendPreview {
  recipientCount: number;
  emailCount: number;
  whatsappCount: number;
  /** RapNet add-on copies (the second PDF): extra email attachments + extra WhatsApp
      documents for flagged recipients. 0 when no one is flagged. */
  rapnetCount: number;
  skipped: SkippedRecipient[];
}

export interface SendResult extends SendPreview {
  ok: boolean;
  sendId?: string | null;
  alreadySent?: boolean;
  error?: string;
  /* Partial-success signals the send route returns WITH HTTP 200 — the primary
     Rapaport list went out, but something secondary didn't complete. The caller MUST
     surface these as a visible warning, NOT a green success toast:
       • rapnetWarning   — flagged recipients did NOT get the RapNet add-on PDF.
       • finalizeWarning — the send went out but its archive row didn't finalize. */
  rapnetWarning?: string;
  finalizeWarning?: string;
}

export interface PriceListSendRow {
  id: string;
  created_at: string;
  label: string;
  filename: string;
  storage_path: string;
  size_bytes: number;
  note: string | null;
  email_count: number;
  whatsapp_count: number;
  recipient_count: number;
  skipped_count: number;
  status: string;
  source: string;
  created_by: string | null;
  /* Delivery verdict — written by the verification sweep once every copy is
     terminal. null verified_at = still provisional (show a live count instead). */
  verified_at: string | null;
  verified_sent: number | null;
  verified_failed: number | null;
  /* Change stamp — 'changed' | 'unchanged' | null(unknown) vs the previous send. */
  price_change: string | null;
  /* Per-send metadata jsonb (pdf_sha256, skipped, and — when the RapNet add-on rode
     along — `rapnet: { count, people?, storagePath, sha256 }`). `count` is COPIES (one
     per delivery, so a person on both channels counts twice); `people` is the distinct
     headcount, present on sends completed normally and absent on a crash-retry resume
     (unrecoverable from the queue) and on rows written before it was recorded. History
     shows people when present and falls back to copies otherwise. */
  data: { rapnet?: { count?: number; people?: number } | null } | null;
}

/** Live per-send counts from the verification sweep (also finalizes any send whose
    copies are all terminal, so the verified stamp appears without waiting for the
    Friday cron). Keyed by sendId for the History rows. */
export interface SendVerifyCount {
  sendId: string;
  total: number;
  sent: number;
  failed: number;
  pending: number;
  verified: boolean;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Couldn't read the file"));
    reader.readAsDataURL(file);
  });
}

/** Upload the chosen PDF via the service-role route (the worker's bucket is
 *  conversation-scoped for browser writes, so a price-list upload must go
 *  server-side). Returns the stored descriptor the send route + worker use. */
export async function uploadPriceListPdf(file: File): Promise<{ attachment: StoredPdf; priceChange: PriceChangeHint }> {
  const dataBase64 = await fileToDataUrl(file);
  const res = await fetch("/api/price-list/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type || "application/pdf",
      dataBase64,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Upload failed");
  return {
    attachment: {
      storagePath: json.storagePath,
      filename: json.filename,
      mimeType: json.mimeType,
      sizeBytes: json.sizeBytes,
    },
    priceChange: (json.priceChange ?? null) as PriceChangeHint,
  };
}

/** Pull today's Rapaport list from the SERVER (it logs into Rapaport + downloads
 *  the combined PDF server-side — no browser/login from the operator) and return
 *  the staged descriptor, ready to send with no manual upload. */
export async function fetchTodayFromRapaport(): Promise<{ attachment: StoredPdf; label: string; priceChange: PriceChangeHint }> {
  const res = await fetch("/api/price-list/fetch", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Couldn't fetch from Rapaport");
  return {
    attachment: json.attachment as StoredPdf,
    label: (json.label as string) || "",
    priceChange: (json.priceChange ?? null) as PriceChangeHint,
  };
}

/** Preview who'd receive this week's list (no send). */
export async function previewPriceListSend(): Promise<SendPreview> {
  const res = await fetch("/api/price-list/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dryRun: true }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Couldn't load the recipient list");
  return {
    recipientCount: json.recipientCount ?? 0,
    emailCount: json.emailCount ?? 0,
    whatsappCount: json.whatsappCount ?? 0,
    rapnetCount: json.rapnetCount ?? 0,
    skipped: json.skipped ?? [],
  };
}

/** Fire the actual send. `idempotencyKey` makes a repeat call a no-op. */
export async function sendPriceList(input: {
  idempotencyKey: string;
  attachment: StoredPdf;
  label: string;
  note: string;
}): Promise<SendResult> {
  const res = await fetch("/api/price-list/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: input.idempotencyKey,
      attachment: input.attachment,
      label: input.label,
      note: input.note,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      error: json?.error || "Send failed",
      recipientCount: 0,
      emailCount: 0,
      whatsappCount: 0,
      rapnetCount: 0,
      skipped: [],
    };
  }
  return {
    ok: true,
    sendId: json.sendId ?? null,
    alreadySent: json.alreadySent ?? false,
    recipientCount: json.recipientCount ?? 0,
    emailCount: json.emailCount ?? 0,
    whatsappCount: json.whatsappCount ?? 0,
    rapnetCount: json.rapnetCount ?? 0,
    skipped: json.skipped ?? [],
    /* Carry the partial-result warnings through so the UI can show a partial-success
       state instead of a plain green toast. Dropping these here (the old bug) let the
       operator believe every flagged recipient got the RapNet add-on when they didn't. */
    ...(json.rapnetWarning ? { rapnetWarning: json.rapnetWarning as string } : {}),
    ...(json.finalizeWarning ? { finalizeWarning: json.finalizeWarning as string } : {}),
  };
}

/** The archive — every weekly send, newest first. */
export async function fetchPriceListSends(): Promise<PriceListSendRow[]> {
  const { data, error } = await supabase()
    .from("price_list_sends")
    .select(
      "id, created_at, label, filename, storage_path, size_bytes, note, email_count, whatsapp_count, recipient_count, skipped_count, status, source, created_by, verified_at, verified_sent, verified_failed, price_change, data",
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message || "Couldn't load the archive");
  return (data ?? []) as PriceListSendRow[];
}

/** Run the delivery-verification sweep server-side: finalizes the verdict for any
    send whose copies are all terminal (so the "N/N ✓" stamp appears) and returns
    the live counts for every send checked. Pass a sendId to check just one, else
    it sweeps the recent un-verified sends. Operator-gated server-side. */
export async function verifyPriceListSends(sendId?: string): Promise<SendVerifyCount[]> {
  const res = await fetch("/api/price-list/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(sendId ? { sendId } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Couldn't verify the send");
  return (json.verified ?? []) as SendVerifyCount[];
}

/** A short-lived signed URL to open an archived PDF — signed server-side (the
 *  bucket's read policy is conversation-scoped, so a browser sign is blocked). */
export async function priceListDownloadUrl(storagePath: string): Promise<string | null> {
  const res = await fetch("/api/price-list/file", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ storagePath }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return null;
  return json.url ?? null;
}

/** Weekend-line pool — the rotating Friday cover lines (one per week, same for
 *  everyone that week). `source` says whether the stored pool or the built-in
 *  defaults answered. */
export interface WeekendLinesPayload {
  lines: string[];
  source: "pool" | "default-unset" | "default-error";
  thisWeeksLine: string;
  nextWeeksLine: string;
}

export async function fetchWeekendLines(): Promise<WeekendLinesPayload> {
  const res = await fetch("/api/price-list/settings");
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Couldn't load the weekend lines");
  return json as WeekendLinesPayload;
}

/** Replace the pool. An empty list resets to the built-in defaults. */
export async function saveWeekendLinesApi(lines: string[]): Promise<WeekendLinesPayload> {
  const res = await fetch("/api/price-list/settings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || "Couldn't save the weekend lines");
  return json as WeekendLinesPayload;
}

/* Pure send-plan builder for the weekly Rapaport price list.
 *
 * Given the opted-in recipients + the two SampleTradingCo sender connections + a
 * base time, produce the exact `pending_messages` row inserts — each stamped
 * with a STAGGERED future `next_attempt_at` so the worker sends them
 * one-at-a-time, spaced like a human, never a simultaneous blast (which is
 * what gets a WhatsApp number flagged). The worker's claim RPC only picks up
 * rows whose `next_attempt_at <= now()`, so a future stamp = a paced send.
 *
 * No I/O here — this is a deterministic pure function (inject `nowMs` +
 * `random` in tests). The server route does the DB work; the math lives here
 * so it can be unit-tested in isolation.
 *
 * Brief: src/docs/briefs/rapaport-pricelist-robot.md
 */

export type RapaportChannel = "email" | "whatsapp" | "both";

export interface PriceListRecipient {
  /** Stable id for skip reporting (legacy numeric id as string, or uuid). */
  contactId: string;
  name: string;
  /** EXPLICIT, already-resolved email destinations — one copy each. Empty = no
      email copies. Resolved upstream through resolveEmailDestinations so UI,
      preview and send agree. */
  emails: string[];
  /** EXPLICIT, already-resolved WhatsApp destinations — one copy each. */
  whatsapps: string[];
  /** True when this channel is WANTED (legacy default / channel gate) but no
      handle was found — drives the skip+alert. An EXPLICIT empty selection ({})
      is a deliberate "no copies" and is NOT unreachable. */
  emailUnreachable?: boolean;
  whatsappUnreachable?: boolean;
  /** RapNet add-on: this recipient ALSO gets the separate RapNet price list. When
      true AND a rapnetAttachment is supplied, the second PDF rides along — one mail
      with BOTH attachments on email, a second document message right after the first
      on WhatsApp. Undefined/false = Rapaport list only (the default). */
  rapnet?: boolean;
}

export interface PriceListAttachment {
  storagePath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** One pending_messages insert (snake_case = the DB column names). */
export interface PendingInsert {
  conversation_id: string;
  channel: "email" | "whatsapp";
  target_handle: string;
  body: string;
  attachments: PriceListAttachment[];
  credential_id: string;
  metadata: Record<string, unknown>;
  next_attempt_at: string;
}

export interface SkippedRecipient {
  contactId: string;
  name: string;
  channel: "email" | "whatsapp";
  reason: string;
}

export interface SendPlan {
  rows: PendingInsert[];
  emailCount: number;
  /** Total WhatsApp rows queued = primary Rapaport docs + RapNet second-docs. This is
      the LEDGER/verify total (recipient_count reconciles against the real queue rows).
      For the operator-facing confirm + toast use `primaryWhatsappCount`, which
      excludes the RapNet second-docs so the numbers match the roster exactly. */
  whatsappCount: number;
  /** Total copies queued = emailCount + whatsappCount = rows.length. One per
      selected destination (a person on 2 emails + 1 number counts as 3), so the
      ledger + verify report the true queued-row volume. */
  recipientCount: number;
  /** PRIMARY (Rapaport) copy counts — what the Participants roster shows and what the
      pre-send confirm dialog must read, so the two always reconcile. These EXCLUDE the
      RapNet add-on entirely (the RapNet list is stated separately as "plus N RapNet"):
      • primaryEmailCount    = one per selected email address (RapNet rides as a silent
                               2nd attachment on the SAME mail, so it adds no email row —
                               this equals emailCount).
      • primaryWhatsappCount = one per selected number for the Rapaport doc ONLY
                               (excludes the RapNet second-doc that whatsappCount counts).
      • primaryCopyCount     = primaryEmailCount + primaryWhatsappCount. */
  primaryEmailCount: number;
  primaryWhatsappCount: number;
  primaryCopyCount: number;
  /** RapNet copies queued = the second-PDF deliveries: one per flagged recipient's
      email destination (an extra attachment on that mail) PLUS one per flagged
      recipient's WhatsApp destination (an extra document message). 0 when no one is
      flagged or no rapnetAttachment was supplied. Reported separately so preview +
      History can state "· N RapNet copies" without touching the Rapaport copy total. */
  rapnetCount: number;
  /** DISTINCT PEOPLE who actually receive the RapNet add-on on ≥1 channel — NOT copies.
      Someone reachable on both email and WhatsApp is 1 here but 2 in rapnetCount, so
      "N also got RapNet" is only truthful when it reads THIS number. Persisted on the
      ledger so History can state people and copies without conflating them. */
  rapnetPeopleCount: number;
  skipped: SkippedRecipient[];
}

export interface BuildSendPlanOpts {
  recipients: PriceListRecipient[];
  attachment: PriceListAttachment;
  /** The RapNet price-list PDF. Supplied only when ≥1 recipient is rapnet-flagged;
      omitted otherwise (a normal Rapaport-only run). A flagged recipient with no
      rapnetAttachment falls back to Rapaport-only — never a phantom empty copy. */
  rapnetAttachment?: PriceListAttachment;
  emailCredentialId: string;
  whatsappCredentialId: string;
  /** Ledger row id — tagged onto every message for traceability. */
  sendId: string;
  /** Email subject line. */
  label: string;
  /** Message body (the short note that rides with the PDF). */
  note: string;
  /** Caption for the SECOND WhatsApp document (the RapNet PDF), sent right after the
      first. Defaults to `note` when omitted. The email add-on rides silently in the
      one mail, so this only affects the WhatsApp second-doc caption. */
  rapnetNote?: string;
  /** Email "from" display name. Defaults to "SampleTradingCo". */
  fromName?: string;
  /** Synthetic conversation id (the worker never resolves it). */
  conversationId: string;
  /** Base time in ms. */
  nowMs: number;
  /** Injectable RNG for deterministic tests. Defaults to Math.random. */
  random?: () => number;
  /** [min,max] ms gap between consecutive EMAIL sends. */
  emailGapMs?: [number, number];
  /** [min,max] ms gap between consecutive WHATSAPP sends. */
  whatsappGapMs?: [number, number];
  /** [min,max] ms offset for the first send on each channel. */
  initialJitterMs?: [number, number];
}

const DEFAULT_EMAIL_GAP: [number, number] = [20_000, 45_000];
const DEFAULT_WHATSAPP_GAP: [number, number] = [45_000, 90_000];
const DEFAULT_INITIAL_JITTER: [number, number] = [5_000, 20_000];

function pick(range: [number, number], rng: () => number): number {
  const [min, max] = range;
  if (max <= min) return Math.max(0, Math.round(min));
  return Math.round(min + rng() * (max - min));
}

export function wantsEmail(c: RapaportChannel): boolean {
  return c === "email" || c === "both";
}
export function wantsWhatsapp(c: RapaportChannel): boolean {
  return c === "whatsapp" || c === "both";
}

/** The email a weekly price-list send actually uses for a contact: the
    per-recipient override if set (non-blank), else the contact's PRIMARY email
    column. NEVER a secondary / additional email — the server send reads only
    this. The Participants tab resolves destinations through this SAME function
    so what Ben sees on a row is exactly what Friday will send (a secondary
    email shows as a pickable option, but only becomes the destination once it's
    written to the override). Returns null = not reachable by email. */
export function resolvePriceListEmail(
  primaryEmail: string | null | undefined,
  override: string | null | undefined,
): string | null {
  const ov = (override ?? "").trim();
  if (ov) return ov;
  const primary = (primaryEmail ?? "").trim();
  return primary || null;
}

/** WhatsApp counterpart of resolvePriceListEmail — the override if set, else the
    PRIMARY whatsapp column, else (last resort) the contact's primary phone.
    Never a secondary number. Returns null = not reachable on WhatsApp. */
export function resolvePriceListPhone(
  primaryPhone: string | null | undefined,
  override: string | null | undefined,
  fallbackPhone?: string | null | undefined,
): string | null {
  const ov = (override ?? "").trim();
  if (ov) return ov;
  const primary = (primaryPhone ?? "").trim();
  if (primary) return primary;
  /* Last resort: the contact's PRIMARY phone (the synced Apple number). The
     Apple importer fills phone/phones_norm but NEVER the dedicated whatsapp
     field, so a ticked WhatsApp recipient whose number only lives in `phone`
     would otherwise be silently skipped. Falling back reaches them on their
     primary number; a landline-only contact still fails and the cron alerts —
     never a silent drop. Optional + last, so existing 2-arg callers (the
     Participants display) are byte-for-byte unchanged. */
  const fallback = (fallbackPhone ?? "").trim();
  return fallback || null;
}

/** Trim, drop blanks, de-dupe (case-insensitive for emails, whitespace-insensitive
    for numbers) while preserving order — so an explicit selection can never emit
    two identical copies. */
function cleanDests(values: readonly string[], kind: "email" | "whatsapp"): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const t = (v ?? "").trim();
    if (!t) continue;
    const key = kind === "email" ? t.toLowerCase() : t.replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** One channel's resolved destinations + whether it's an unreachable WANT.
    The STRICT three-state contract (see CONTRACT.md / the migration):
      • explicit != null  → send to EXACTLY those (after cleaning); never unreachable
                            ({} is a deliberate "no copies").
      • explicit == null  → legacy/default: the channel gate + single override-else-
                            primary. A wanted-but-empty channel is `unreachable`
                            (skip + alert), exactly as the single-dest path did. */
export interface ChannelResolution {
  dests: string[];
  unreachable: boolean;
}

export function resolveEmailDestinations(
  primaryEmail: string | null | undefined,
  legacyOverride: string | null | undefined,
  channel: RapaportChannel,
  explicit: readonly string[] | null | undefined,
): ChannelResolution {
  if (explicit != null) return { dests: cleanDests(explicit, "email"), unreachable: false };
  if (!wantsEmail(channel)) return { dests: [], unreachable: false };
  const one = resolvePriceListEmail(primaryEmail, legacyOverride);
  return one ? { dests: [one], unreachable: false } : { dests: [], unreachable: true };
}

export function resolvePhoneDestinations(
  primaryPhone: string | null | undefined,
  legacyOverride: string | null | undefined,
  channel: RapaportChannel,
  explicit: readonly string[] | null | undefined,
  fallbackPhone?: string | null | undefined,
): ChannelResolution {
  if (explicit != null) return { dests: cleanDests(explicit, "whatsapp"), unreachable: false };
  if (!wantsWhatsapp(channel)) return { dests: [], unreachable: false };
  const one = resolvePriceListPhone(primaryPhone, legacyOverride, fallbackPhone);
  return one ? { dests: [one], unreachable: false } : { dests: [], unreachable: true };
}

/** Build the full set of paced pending-message inserts for one weekly send. */
export function buildSendPlan(opts: BuildSendPlanOpts): SendPlan {
  const rng = opts.random ?? Math.random;
  const emailGap = opts.emailGapMs ?? DEFAULT_EMAIL_GAP;
  const whatsappGap = opts.whatsappGapMs ?? DEFAULT_WHATSAPP_GAP;
  const initialJitter = opts.initialJitterMs ?? DEFAULT_INITIAL_JITTER;
  const fromName = opts.fromName ?? "SampleTradingCo";

  const rows: PendingInsert[] = [];
  const skipped: SkippedRecipient[] = [];

  /* Independent cursors per channel so email + whatsapp interleave instead of
     one waiting on the other. First send on each lands a few seconds out so
     nothing is "due" at the exact insert instant. */
  let emailCursor = opts.nowMs + pick(initialJitter, rng);
  let whatsappCursor = opts.nowMs + pick(initialJitter, rng);

  let emailCount = 0;
  let whatsappCount = 0;
  /* Primary Rapaport WhatsApp docs only — the RapNet second-doc below is NOT counted
     here, so the confirm dialog reads the roster's number, never an inflated one. */
  let primaryWhatsappCount = 0;
  let rapnetCount = 0;
  /* DISTINCT people who got the add-on — incremented once per recipient, never per
     destination, so it can never drift into a copy count. */
  let rapnetPeopleCount = 0;

  /* RapNet add-on rides only when this recipient is flagged AND a RapNet PDF was
     fetched for the run. The worker sends multiple attachments in one email and
     sequential WhatsApp documents, so the plan just shapes the rows accordingly. */
  const rapnetAttachment = opts.rapnetAttachment;
  const rapnetNote = opts.rapnetNote ?? opts.note;

  for (const r of opts.recipients) {
    const withRapnet = Boolean(r.rapnet && rapnetAttachment);
    /* Snapshot so we can tell, after this person's destinations are queued, whether they
       actually received the add-on anywhere — a flagged person whose only handles are
       blank gets no copy and must not be counted as a person who got it. */
    const rapnetBefore = rapnetCount;
    /* EMAIL — one paced copy per selected address. cleanDests already trimmed +
       de-duped upstream, but re-guard the trim so a stray blank can't emit a
       send to "". A flagged recipient gets BOTH PDFs in the SAME mail (worker
       sends multiple attachments in one email). */
    for (const dest of r.emails) {
      const handle = (dest ?? "").trim();
      if (!handle) continue;
      rows.push({
        conversation_id: opts.conversationId,
        channel: "email",
        target_handle: handle,
        body: opts.note,
        attachments: withRapnet ? [opts.attachment, rapnetAttachment!] : [opts.attachment],
        credential_id: opts.emailCredentialId,
        metadata: {
          subject: opts.label,
          from_name: fromName,
          source: "price-list",
          price_list_send_id: opts.sendId,
          ...(withRapnet ? { rapnet_attached: true } : {}),
        },
        next_attempt_at: new Date(emailCursor).toISOString(),
      });
      emailCursor += pick(emailGap, rng);
      emailCount += 1;
      if (withRapnet) rapnetCount += 1;
    }
    /* Wanted-but-unreachable (legacy default, nothing on file) still alerts — an
       EXPLICIT empty selection sets emailUnreachable=false, so it never does. */
    if (r.emails.length === 0 && r.emailUnreachable) {
      skipped.push({ contactId: r.contactId, name: r.name, channel: "email", reason: "no email on file" });
    }

    /* WHATSAPP — one paced copy per selected number. A flagged recipient gets a
       SECOND document message (the RapNet PDF) queued right after the first, on the
       same number — a separate paced row, so the two docs arrive in order. */
    for (const dest of r.whatsapps) {
      const handle = (dest ?? "").trim();
      if (!handle) continue;
      rows.push({
        conversation_id: opts.conversationId,
        channel: "whatsapp",
        target_handle: handle,
        body: opts.note,
        attachments: [opts.attachment],
        credential_id: opts.whatsappCredentialId,
        metadata: {
          /* These are licensed colleagues; the worker's inbound-first
             anti-ban guard would otherwise dead-letter a first contact. */
          allow_first_message: true,
          source: "price-list",
          price_list_send_id: opts.sendId,
        },
        next_attempt_at: new Date(whatsappCursor).toISOString(),
      });
      whatsappCursor += pick(whatsappGap, rng);
      whatsappCount += 1;
      primaryWhatsappCount += 1;
      if (withRapnet) {
        rows.push({
          conversation_id: opts.conversationId,
          channel: "whatsapp",
          target_handle: handle,
          body: rapnetNote,
          attachments: [rapnetAttachment!],
          credential_id: opts.whatsappCredentialId,
          metadata: {
            allow_first_message: true,
            source: "price-list",
            price_list_send_id: opts.sendId,
            rapnet_copy: true,
          },
          next_attempt_at: new Date(whatsappCursor).toISOString(),
        });
        whatsappCursor += pick(whatsappGap, rng);
        whatsappCount += 1;
        rapnetCount += 1;
      }
    }
    if (r.whatsapps.length === 0 && r.whatsappUnreachable) {
      skipped.push({ contactId: r.contactId, name: r.name, channel: "whatsapp", reason: "no WhatsApp number on file" });
    }
    /* One increment per PERSON who got ≥1 RapNet copy on any channel. */
    if (rapnetCount > rapnetBefore) rapnetPeopleCount += 1;
  }

  /* recipientCount = the copy total (one per queued row), NOT distinct people:
     email + whatsapp must add up to it so the confirm + ledger never under-state
     how many real sends fire. The Participants roster shows the distinct-people
     count separately. */
  return {
    rows,
    emailCount,
    whatsappCount,
    recipientCount: rows.length,
    primaryEmailCount: emailCount,
    primaryWhatsappCount,
    primaryCopyCount: emailCount + primaryWhatsappCount,
    rapnetCount,
    rapnetPeopleCount,
    skipped,
  };
}

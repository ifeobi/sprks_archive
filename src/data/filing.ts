"use client";

/* ═══ FILING — the "needs filing" tray contract + store ═══════════════════
   Brief: src/docs/briefs/file-organizing-system.md (Stage 2) +
          src/docs/briefs/captures/2026-06-24-file-organizing-agent.md

   WHAT THIS OWNS
   The data CONTRACT for an "inbound file item" — the unit the Desk →
   "Needs filing" tray lists — plus the filing-overlay store that records
   where each item got filed. Stage 3 (website upload intake) creates items
   in this SAME shape, so the tray + filing flow are identical no matter
   which channel a file arrived on. Keep this clean + documented; it is a
   consumed contract, not a private type.

   CONVERSATION-FIRST, PROMOTE-ON-CONFIRM (architecture review, folded in)
   Inbound messages are written `contact_id = null` and linked to a contact
   LATER by the existing contact-resolution path — so a file's sender is
   often UNRESOLVED when it arrives. An InboundFileItem therefore keeps the
   RAW sender handle + its source conversation/message and NEVER carries a
   contact. Filing is a human (later an AI) confirming identity: it writes a
   FilingRecord that PROMOTES the file to a contact + piece/inquiry link. If
   the sender is a new lead, the contact is created at filing time.

   READ-ONLY ON THE WORKER'S DATA
   The attachment bytes + metadata already live on `messages.attachments`
   (worker NormalizedAttachment shape: { filename, mimeType, sizeBytes,
   url|null, storagePath?, … }). projectMessagesToFileItems() READS that
   verbatim and fans each inbound attachment out to one item — it never
   mutates the worker's rows. The filing decision is the only new state this
   module persists (localStorage overlay, mirrors src/data/jewels-brands.ts). */

import { useEffect, useRef, useState } from "react";
import type { Attachment, Channel } from "@/data/conversations";
import { classifyTrayNoise } from "@/data/filing-noise";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { useAuth } from "@/lib/supabase/auth";
import {
  fetchFilings,
  subscribeToFilings,
  postFiling,
  type HumanFilingRow,
} from "@/lib/supabase/filingRepo";

/* ─────────────────────────────────────────────────────────────────────────
   THE CONTRACT
   ───────────────────────────────────────────────────────────────────────── */

/** Where an inbound file came from. Two source kinds today; the union grows
    as channels are added (each new channel = a new member, same item shape). */
export type InboundFileSource =
  | {
      kind: "message";
      /** Legacy conversation id (Conversation.id) the file's message belongs to. */
      conversationId: string;
      /** Message id (Message.id) carrying the attachment. */
      messageId: string;
      /** Index into messages.attachments[] — makes the item id stable +
          dedup-able per (message, attachment). */
      attachmentIndex: number;
      /** Channel the message arrived on. */
      channel: Channel;
    }
  | {
      kind: "website";
      /** Which customer site the upload came from. */
      site: "antwerpateliers.com" | "dyj.one" | (string & {});
      /** The site/intake's own id for the upload. */
      uploadId: string;
      /** Always renders as a web-chat pill in the tray. */
      channel: Channel;
    };

/** The file reference carried on an inbound item — the worker
    NormalizedAttachment shape (the live messages.attachments shape) plus the
    couple of UI-Attachment hints a richer source (seed / AI) may add. Kept
    loose on purpose: this is a system-boundary record produced by the worker
    or a website intake, not by this UI. */
export type InboundFile = {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** Direct url when present (http / data:). null for bucket-stored files —
      those are signed on demand from `storagePath`. */
  url?: string | null;
  /** Path inside the private `email-attachments` bucket. The real handle to a
      worker-stored file; signed to a viewable URL by useSignedAttachments. */
  storagePath?: string;
  /** Inline bytes for small worker-ingested files (no url/storagePath yet). */
  inlineBase64?: string;
  /** Worker flagged the file over the 25 MB cap — metadata kept, no bytes. */
  tooLarge?: boolean;
  /** Optional UI hints when a richer Attachment is available. */
  type?: Attachment["type"];
  durationSec?: number;
  ai?: Attachment["ai"];
};

/** A file someone sent us that hasn't been filed yet — the unit the
    "Needs filing" tray lists. Source-agnostic by design: a WhatsApp/email
    attachment today, a website upload (Stage 3) tomorrow, the SAME shape. */
export type InboundFileItem = {
  /** Stable, dedup-able id.
      - message  → `${messageId}::${attachmentIndex}`
      - website  → `web::${site}::${uploadId}` */
  id: string;
  source: InboundFileSource;
  /** RAW sender identity, kept until filed (conversation-first rule). For an
      unresolved sender this is the ONLY identity we have — never a contact. */
  senderHandle: string | null; // phone / email / session id, verbatim
  senderName: string | null; // display name the channel provided, if any
  /** Entity scope (br / oj / gd). The tray + filing honor this so a file never
      leaks across books. */
  entity: string;
  /** The file itself (worker shape — see InboundFile). */
  file: InboundFile;
  /** ISO timestamp the file arrived — drives newest-first ordering. */
  receivedAt: string;
};

/** The decision recorded when an operator files an item — the promotion from
    "conversation + raw handle" to real links. The contact is the anchor of
    every filing; piece/inquiry are the optional "what it's about". */
export type FilingRecord = {
  itemId: string;
  /** Contact the file was filed to — may be a freshly-created lead. */
  contactId: number | string | null;
  contactName: string | null;
  /** Optional workshop/piece link (Catalog piece id, e.g. "PCE-001"). */
  catalogPieceId?: string | null;
  pieceName?: string | null;
  /** Optional inquiry link (Inquiry/Deal id, e.g. "D-1042"). */
  linkedInquiryId?: string | null;
  inquiryTitle?: string | null;
  /** True when the contact was created at filing time (new lead) vs picked. */
  createdContact?: boolean;
  /** A clean, human-readable label for the file (Stage 4 auto-namer proposes it,
      the operator confirms/edits). We NEVER rename the file in Drive/storage — this
      is a display name stored on the filing record only. */
  displayName?: string | null;
  filedAt: string;
  filedBy?: string | null;
  note?: string | null;
};

/** The filing form's payload — a FilingRecord without the fields the store
    stamps (itemId + filedAt). What the FilingDrawer collects and hands back. */
export type FilingDraft = Omit<FilingRecord, "itemId" | "filedAt"> & { filedAt?: string };

/** A tray item joined with its overlay state — what the UI renders. */
export type TrayItem = InboundFileItem & {
  filed: boolean;
  filing?: FilingRecord;
  /** Dismissed from the tray without filing (junk / handled elsewhere).
      Kept out of "Needs filing" but recoverable. */
  dismissed: boolean;
  /** Noise (sticker / voice note / logistics) auto-hidden from the active tray.
      Never deleted — surfaced in "Filtered out", recoverable via keepInTrayItem.
      A user "kept" item is never hidden even if it classifies as noise. */
  hidden: boolean;
  /** Plain-English why it was filtered out (null when visible). */
  hideReason?: string | null;
};

/* ─────────────────────────────────────────────────────────────────────────
   PROJECTION — read messages.attachments → InboundFileItem[]
   The load-bearing "READ it, don't change the worker" path. Pure + tested.
   ───────────────────────────────────────────────────────────────────────── */

/** The slice of a Message this projection reads. Loose by design — the live
    rows come from inboxRepo.rowToMessage (worker-written), the seed is built
    here; both satisfy this. */
export type ProjectableMessage = {
  id: string;
  conversationId: string;
  direction?: string; // "in" | "out" | "internal"
  channel?: string;
  senderHandle?: string | null;
  senderName?: string | null;
  sentAt?: string | null;
  createdAt?: string | null;
  attachments?: unknown[];
};

/** The slice of a Conversation the projection reads for entity scope + the
    unlinked sender's raw handle (when the message itself doesn't carry one). */
export type ProjectableConversation = {
  primaryEntity?: string;
  entity?: string;
  unlinkedSender?: { handle?: string | null; name?: string | null } | null;
};

/** Normalize one raw attachment (worker `filename`/`storagePath` shape OR UI
    `fileName`/`url` shape) into the contract InboundFile. Returns null for a
    non-object so a malformed row can't crash the tray. */
export function normalizeInboundFile(raw: unknown): InboundFile | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const filename =
    (typeof a.filename === "string" && a.filename) ||
    (typeof a.fileName === "string" && a.fileName) ||
    "file";
  const mimeType = typeof a.mimeType === "string" ? a.mimeType : "application/octet-stream";
  const sizeBytes = typeof a.sizeBytes === "number" ? a.sizeBytes : 0;
  return {
    filename,
    mimeType,
    sizeBytes,
    url: typeof a.url === "string" ? a.url : null,
    storagePath: typeof a.storagePath === "string" ? a.storagePath : undefined,
    inlineBase64: typeof a.inlineBase64 === "string" ? a.inlineBase64 : undefined,
    tooLarge: a.tooLarge === true,
    type: typeof a.type === "string" ? (a.type as Attachment["type"]) : undefined,
    durationSec: typeof a.durationSec === "number" ? a.durationSec : undefined,
    ai: a.ai && typeof a.ai === "object" ? (a.ai as Attachment["ai"]) : undefined,
  };
}

/** The ONE owner of the message-item id format. The conversation panel stamps
    this same id onto thread attachments (its "File this" resolves through it),
    so a format change here must go through this helper — never hand-build
    `${messageId}::${index}` elsewhere. */
export function messageAttachmentItemId(messageId: string, attachmentIndex: number): string {
  return `${messageId}::${attachmentIndex}`;
}

/** The ONE owner of the "Filed to …" label — the tray badge, the tray toast,
    the viewer's Filed ✓ tooltip and the in-chat toast all render this. */
export function filedWhereLabel(
  parts: { contactName?: string | null; pieceName?: string | null; inquiryTitle?: string | null },
): string {
  return [parts.contactName, parts.pieceName, parts.inquiryTitle].filter(Boolean).join(" · ");
}

/** Project real inbound messages (+ their conversations) into
    InboundFileItems. INBOUND attachments only — outbound/internal messages
    and attachment-less messages are skipped. Each inbound attachment fans out
    to exactly one item, carrying the raw sender handle (never a contact).

    Resolution ≠ filing: a thread that already resolved to a contact can still
    hold an UNFILED file, so we surface every inbound attachment and let the
    filing overlay decide what's done. */
export function projectMessagesToFileItems(
  messages: ProjectableMessage[],
  conversationsById: Record<string, ProjectableConversation | undefined> = {},
): InboundFileItem[] {
  const items: InboundFileItem[] = [];
  for (const m of messages) {
    if (m.direction !== "in") continue;
    const atts = Array.isArray(m.attachments) ? m.attachments : [];
    if (atts.length === 0) continue;
    const conv = m.conversationId ? conversationsById[m.conversationId] : undefined;
    const entity = (conv?.primaryEntity ?? conv?.entity ?? "br") as string;
    const handle = m.senderHandle ?? conv?.unlinkedSender?.handle ?? null;
    const name = m.senderName ?? conv?.unlinkedSender?.name ?? null;
    const channel = (m.channel ?? "email") as Channel;
    const receivedAt = m.sentAt ?? m.createdAt ?? new Date().toISOString();
    atts.forEach((raw, i) => {
      const file = normalizeInboundFile(raw);
      if (!file) return;
      items.push({
        id: messageAttachmentItemId(m.id, i),
        source: {
          kind: "message",
          conversationId: m.conversationId,
          messageId: m.id,
          attachmentIndex: i,
          channel,
        },
        senderHandle: handle,
        senderName: name,
        entity,
        file,
        receivedAt,
      });
    });
  }
  return items;
}

/** Adapt an InboundFileItem's file to the Attachment shape that AttachmentCard
    + useSignedAttachments consume. Carries storagePath / inlineBase64 / tooLarge
    through the loose fields those readers already understand, so a tray file
    renders + signs with the exact same code the conversation panel uses. */
export function inboundFileToAttachment(item: InboundFileItem): Attachment {
  const f = item.file;
  return {
    id: item.id,
    messageId: item.source.kind === "message" ? item.source.messageId : undefined,
    type: f.type ?? "other",
    fileName: f.filename,
    mimeType: f.mimeType,
    sizeBytes: f.sizeBytes,
    url: f.url ?? "",
    durationSec: f.durationSec,
    ai: f.ai,
    createdAt: item.receivedAt,
    ...(f.storagePath ? { storagePath: f.storagePath } : {}),
    ...(f.inlineBase64 ? { inlineBase64: f.inlineBase64 } : {}),
    ...(f.tooLarge ? { tooLarge: true } : {}),
  } as Attachment;
}

/* ─────────────────────────────────────────────────────────────────────────
   SEED — representative unfiled inbound files (prototype + verification)
   Stands in for messages.attachments when Supabase isn't configured. Built in
   the exact contract shape (worker file refs), spanning channels / entities /
   file kinds, with two inline images so a thumbnail actually renders.
   ───────────────────────────────────────────────────────────────────────── */

/** Tiny inline SVG thumbnail (renders without a network round-trip — small
    worker files arrive as inlineBase64 the same way). */
function svgThumb(inner: string, bg: string): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'>` +
    `<rect width='160' height='160' fill='${bg}'/>${inner}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
const RING_THUMB = svgThumb(
  `<circle cx='80' cy='92' r='34' fill='none' stroke='#b45309' stroke-width='9'/>` +
    `<path d='M80 30 l14 22 -28 0 z' fill='#38bdf8'/><path d='M66 52 l28 0 -14 16 z' fill='#0ea5e9'/>`,
  "#fff7ed",
);
const STONE_THUMB = svgThumb(
  `<path d='M48 60 h64 l20 22 -52 56 -52 -56 z' fill='#bae6fd' stroke='#0284c7' stroke-width='3'/>` +
    `<path d='M48 60 l32 22 32 -22 M28 82 h104 M80 82 v56' stroke='#0284c7' stroke-width='2' fill='none'/>`,
  "#eff6ff",
);

const HOUR = 60 * 60 * 1000;
function isoAgo(ms: number): string {
  return new Date(Date.parse("2026-06-24T09:00:00Z") - ms).toISOString();
}

/** Demo seed — unfiled inbound files from (mostly) unresolved senders. */
export const FILING_SEED: InboundFileItem[] = [
  {
    id: "seed-msg-501::0",
    source: { kind: "message", conversationId: "CV-WA-501", messageId: "seed-msg-501", attachmentIndex: 0, channel: "whatsapp" },
    senderHandle: "+32 478 22 51 09",
    senderName: null,
    entity: "oj",
    receivedAt: isoAgo(0.4 * HOUR),
    file: { filename: "ring-reference.svg", mimeType: "image/svg+xml", sizeBytes: 184_320, url: RING_THUMB, type: "image" },
  },
  {
    id: "seed-msg-502::0",
    source: { kind: "message", conversationId: "CV-EM-502", messageId: "seed-msg-502", attachmentIndex: 0, channel: "email" },
    senderHandle: "redacted@example.invalid",
    senderName: "Sophie Laurent",
    entity: "oj",
    receivedAt: isoAgo(1.5 * HOUR),
    file: { filename: "GIA-2384712.pdf", mimeType: "application/pdf", sizeBytes: 412_004, storagePath: "CV-EM-502/0_GIA-2384712.pdf", type: "pdf" },
  },
  {
    id: "seed-msg-503::0",
    source: { kind: "message", conversationId: "CV-WA-503", messageId: "seed-msg-503", attachmentIndex: 0, channel: "whatsapp" },
    senderHandle: "+971 50 113 8842",
    senderName: null,
    entity: "br",
    receivedAt: isoAgo(3 * HOUR),
    file: { filename: "voice-note.ogg", mimeType: "audio/ogg", sizeBytes: 96_500, storagePath: "CV-WA-503/0_voice-note.ogg", type: "audio", durationSec: 27 },
  },
  {
    id: "seed-msg-504::0",
    source: { kind: "message", conversationId: "CV-EM-504", messageId: "seed-msg-504", attachmentIndex: 0, channel: "email" },
    senderHandle: "redacted@example.invalid",
    senderName: "Atelier Dubois",
    entity: "oj",
    receivedAt: isoAgo(6 * HOUR),
    file: { filename: "pendant-v3.stl", mimeType: "model/stl", sizeBytes: 2_240_880, storagePath: "CV-EM-504/0_pendant-v3.stl", type: "model" },
  },
  {
    id: "seed-msg-505::0",
    source: { kind: "message", conversationId: "CV-WA-505", messageId: "seed-msg-505", attachmentIndex: 0, channel: "whatsapp" },
    senderHandle: "+33 6 14 88 20 77",
    senderName: "Marc Petit",
    entity: "gd",
    receivedAt: isoAgo(20 * HOUR),
    file: { filename: "stone-photo.svg", mimeType: "image/svg+xml", sizeBytes: 221_700, url: STONE_THUMB, type: "image" },
  },
  {
    id: "seed-msg-506::0",
    source: { kind: "message", conversationId: "CV-EM-506", messageId: "seed-msg-506", attachmentIndex: 0, channel: "email" },
    senderHandle: "redacted@example.invalid",
    senderName: null,
    entity: "oj",
    receivedAt: isoAgo(28 * HOUR),
    file: { filename: "invoice-scan.pdf", mimeType: "application/pdf", sizeBytes: 88_010, storagePath: "CV-EM-506/0_invoice-scan.pdf", type: "pdf" },
  },
];

/* ─────────────────────────────────────────────────────────────────────────
   OVERLAY STORE — filing decisions + website-intake items (localStorage)
   Mirrors src/data/jewels-brands.ts: read / write / dispatch + a React hook.
   ───────────────────────────────────────────────────────────────────────── */

type Overlay = {
  /** Items created directly (Stage 3 website intake, or any future
      non-message source) — appended to the projected/seed base. */
  created: InboundFileItem[];
  /** itemId → filing decision. Presence = filed. */
  filings: Record<string, FilingRecord>;
  /** itemIds dismissed from the tray without filing. */
  dismissed: string[];
  /** itemIds the user explicitly moved back into the tray from "Filtered out" —
      overrides the noise filter so a mis-hidden file shows in the active tray. */
  kept: string[];
};

const STORE_KEY = "sprks.filing.v1";
const EVENT = "sprks-filing-changed";
const EMPTY: Overlay = { created: [], filings: {}, dismissed: [], kept: [] };

function readOverlay(): Overlay {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<Overlay>;
    return {
      created: Array.isArray(parsed.created) ? parsed.created : [],
      filings: parsed.filings && typeof parsed.filings === "object" ? parsed.filings : {},
      dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed : [],
      kept: Array.isArray(parsed.kept) ? parsed.kept : [],
    };
  } catch {
    return EMPTY;
  }
}

function writeOverlay(next: Overlay) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow */
  }
}

/** Base items only (no overlay) — SSR/first-paint safe, no localStorage read.
    `base` is the live-projected list; falls back to the seed in the prototype. */
function baseTray(base?: InboundFileItem[]): TrayItem[] {
  /* Seed ONLY when base is absent (prototype). A defined-but-EMPTY base is an
     honest empty tray — the old `.length` check made a live install with zero
     pending files (or a loading window passing []) render the demo seed. */
  const list = base ?? FILING_SEED;
  return list
    .map((it) => {
      const noise = classifyTrayNoise(it);
      return { ...it, filed: false, dismissed: false, hidden: noise.hidden, hideReason: noise.reason };
    })
    .sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""));
}

/** Pure: join base items (live or seed) + created items with an overlay
    ({ created, filings, dismissed, kept }), newest first. Shared by the
    localStorage path (getTrayItems) and the DB-backed path (useFiling), so the
    join + noise filter behave identically no matter where the overlay came from. */
export function buildTrayItems(base: InboundFileItem[] | undefined, o: Overlay): TrayItem[] {
  /* Same seed rule as baseTray: absent = prototype seed; empty = honest empty. */
  const baseItems = base ?? FILING_SEED;
  const byId = new Map<string, InboundFileItem>();
  for (const it of o.created) byId.set(it.id, it);
  for (const it of baseItems) byId.set(it.id, it); // base overwrites a created dupe
  return Array.from(byId.values())
    .map((it) => {
      const filing = o.filings[it.id];
      // A user-"kept" item overrides the noise filter; otherwise classify.
      const noise = o.kept.includes(it.id)
        ? { hidden: false, reason: null }
        : classifyTrayNoise(it);
      return {
        ...it,
        filed: !!filing,
        filing,
        dismissed: o.dismissed.includes(it.id),
        hidden: noise.hidden,
        hideReason: noise.reason,
      };
    })
    .sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""));
}

/** The effective tray from the localStorage overlay (prototype / no-Supabase).
    The live path reads the DB overlay via useFiling instead. */
export function getTrayItems(base?: InboundFileItem[]): TrayItem[] {
  return buildTrayItems(base, readOverlay());
}

/** A DB human-filing row → the FilingRecord the tray renders. */
function humanRowToFilingRecord(r: HumanFilingRow): FilingRecord {
  return {
    itemId: r.id,
    contactId: r.contactId,
    contactName: r.contactName,
    catalogPieceId: r.catalogPieceId,
    pieceName: r.pieceName,
    linkedInquiryId: r.inquiryId,
    inquiryTitle: r.inquiryTitle,
    displayName: r.displayName,
    filedAt: r.filedAt ?? "",
    filedBy: r.filedBy,
    note: r.note,
  };
}

/** Build the Overlay shape from the DB human-filing rows, so buildTrayItems is
    identical no matter where the overlay came from. `created` is empty in the live
    path — website items arrive in `base` (useLiveInboundFiles), not here. */
export function overlayFromDbRows(rows: Record<string, HumanFilingRow>): Overlay {
  const filings: Record<string, FilingRecord> = {};
  const dismissed: string[] = [];
  const kept: string[] = [];
  for (const r of Object.values(rows)) {
    if (r.humanDecision === "filed") filings[r.id] = humanRowToFilingRecord(r);
    else if (r.humanDecision === "dismissed") dismissed.push(r.id);
    else if (r.humanDecision === "kept") kept.push(r.id);
  }
  return { created: [], filings, dismissed, kept };
}

/** Set `key` to `val` (when present) or remove it — returns a NEW map, never
    mutates `base`. The atom both the optimistic rollback and the confirmed-baseline
    promote are built from (live filing overlay, P2 fast-follow). */
export function applyOverlayEntry(
  base: Record<string, HumanFilingRow>,
  key: string,
  has: boolean,
  val: HumanFilingRow | undefined,
): Record<string, HumanFilingRow> {
  const next = { ...base };
  if (has && val !== undefined) next[key] = val;
  else delete next[key];
  return next;
}

/** Roll a single item back to the CONFIRMED DB baseline after an optimistic write
    fails. Restores the last DB-confirmed row for the item (hydrate/reload OR a prior
    awaited write success) — NEVER a prior in-flight optimistic value — so two writes
    on the same item that both fail land on DB truth, not a stranded optimistic
    "filed"/"dismissed" placebo. */
export function rollbackToConfirmed(
  current: Record<string, HumanFilingRow>,
  confirmed: Record<string, HumanFilingRow>,
  itemId: string,
): Record<string, HumanFilingRow> {
  const has = Object.prototype.hasOwnProperty.call(confirmed, itemId);
  return applyOverlayEntry(current, itemId, has, confirmed[itemId]);
}

/** File an item: write its FilingRecord (the promotion to real links). Filing
    also clears any dismiss — filing IS the resolution. */
export function fileInboundItem(
  itemId: string,
  rec: Omit<FilingRecord, "itemId" | "filedAt"> & { filedAt?: string },
): void {
  const o = readOverlay();
  o.filings[itemId] = { ...rec, itemId, filedAt: rec.filedAt ?? new Date().toISOString() };
  o.dismissed = o.dismissed.filter((id) => id !== itemId);
  writeOverlay(o);
}

/** Undo a filing — the item returns to "Needs filing". */
export function unfileInboundItem(itemId: string): void {
  const o = readOverlay();
  if (!o.filings[itemId]) return;
  delete o.filings[itemId];
  writeOverlay(o);
}

/** Dismiss an unfiled item from the tray (junk / handled elsewhere). */
export function dismissInboundItem(itemId: string): void {
  const o = readOverlay();
  if (o.dismissed.includes(itemId)) return;
  writeOverlay({ ...o, dismissed: [...o.dismissed, itemId] });
}

/** Bring a dismissed item back to "Needs filing". */
export function restoreInboundItem(itemId: string): void {
  const o = readOverlay();
  if (!o.dismissed.includes(itemId)) return;
  writeOverlay({ ...o, dismissed: o.dismissed.filter((id) => id !== itemId) });
}

/** Move an auto-filtered (noise) item back into the active tray — overrides the
    noise filter for this item. The recovery path for anything mis-hidden. */
export function keepInTrayItem(itemId: string): void {
  const o = readOverlay();
  if (o.kept.includes(itemId)) return;
  writeOverlay({ ...o, kept: [...o.kept, itemId] });
}

/** Stage 3 entry point — push a website upload into the tray as a new item.
    Same shape as a WhatsApp file, so the tray + filing flow are identical.
    Returns false if an item with this id already exists. */
export function addInboundFileItem(item: InboundFileItem): boolean {
  const o = readOverlay();
  if (o.created.some((c) => c.id === item.id)) return false;
  writeOverlay({ ...o, created: [...o.created, item] });
  return true;
}

/** Test/dev helper — wipe the filing overlay back to empty. */
export function resetFilingOverlay(): void {
  writeOverlay(EMPTY);
}

/* ─────────────────────────────────────────────────────────────────────────
   ONE-TIME localStorage → DB MIGRATION (Phase 4 cutover)
   The relief kept filing decisions in localStorage. On the first live load we
   push those into the durable casting_file_log via the route — but NEVER launder
   a stale browser guess: a `file` whose contactId no longer matches a LIVE
   contact is skipped (the name-only one-off case, contactId null, is kept). Runs
   exactly once per browser; a contacts-read failure aborts WITHOUT marking done,
   so a transient blip retries next load instead of silently dropping the overlay.
   ───────────────────────────────────────────────────────────────────────── */

const MIGRATED_KEY = "sprks.filing.migrated.v1";
// The set of localStorage ids already migrated (or permanently skipped), so a
// retry after a transient failure replays ONLY the stragglers — never an id that
// already landed (re-pushing one would bump its human_filed_at and could clobber a
// decision the user has since changed in the DB).
const MIGRATED_IDS_KEY = "sprks.filing.migrated.ids.v1";

function readMigratedIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MIGRATED_IDS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
function writeMigratedIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MIGRATED_IDS_KEY, JSON.stringify(ids));
  } catch {
    /* private mode / quota — swallow */
  }
}

export async function migrateLocalFilingsToDb(): Promise<{ wrote: boolean; retryable: boolean }> {
  if (typeof window === "undefined" || !supabaseConfigured()) return { wrote: false, retryable: false };
  if (window.localStorage.getItem(MIGRATED_KEY)) return { wrote: false, retryable: false };

  const o = readOverlay();
  const hasAny =
    Object.keys(o.filings).length > 0 || o.dismissed.length > 0 || o.kept.length > 0;
  if (!hasAny) {
    window.localStorage.setItem(MIGRATED_KEY, "1"); // nothing to carry — done
    return { wrote: false, retryable: false };
  }

  // Live contact ids, to avoid laundering a stale guess. The picker / useContacts
  // store contactId as `legacy_id ?? id`, so a saved filing's contactId is OFTEN a
  // legacy numeric id — load BOTH id forms or we'd wrongly treat real filings as
  // stale and drop them. A failed read aborts the run (no mark) so we retry.
  let validIds: Set<string>;
  try {
    const { data, error } = await supabase().from("contacts").select("id, legacy_id").limit(10000);
    if (error) return { wrote: false, retryable: true };
    validIds = new Set();
    for (const r of (data ?? []) as Array<{ id: unknown; legacy_id: unknown }>) {
      if (r.id != null) validIds.add(String(r.id));
      if (r.legacy_id != null) validIds.add(String(r.legacy_id));
    }
  } catch {
    return { wrote: false, retryable: true };
  }

  // A contact-bearing filing can only exist if its contact existed when it was
  // filed — so an EMPTY contacts read while we still hold contact-bearing filings
  // means the read was INCOMPLETE (e.g. the session wasn't warm yet → RLS returns
  // 0 rows with NO error: the documented RLS-blinded trap), NOT that every contact
  // vanished. Dropping them now (and sealing the one-time flag) would be permanent
  // data loss. Abort WITHOUT sealing so the carry retries once contacts resolve.
  const hasContactFilings = Object.values(o.filings).some((r) => r.contactId != null);
  if (validIds.size === 0 && hasContactFilings) return { wrote: false, retryable: true };

  // Each id migrates AT MOST ONCE — ever (tracked in MIGRATED_IDS_KEY). A TRANSIENT
  // write failure (network / 5xx) leaves only THAT id unmarked → retried next load;
  // every already-handled id is skipped, so a partial-failure retry can't re-push a
  // succeeded decision and clobber a since-changed DB row. A 4xx (source gone /
  // malformed) counts as permanently handled. The global flag seals only when no
  // transient failure remains.
  const done = new Set<string>(readMigratedIds());
  let posted = 0; // decisions that actually LANDED this run (drives the caller's refresh)
  let transientFailure = false;
  const isTransient = (e: unknown) => {
    const st = (e as { status?: number })?.status;
    // No status = network error; >=500 = server error; 401 = no/expired session
    // (auth still warming on first paint) — all retry next load, don't seal. A 403
    // (operator genuinely can't see the source line) stays permanent so it can't loop.
    return st === undefined || st >= 500 || st === 401;
  };
  const handle = async (id: string, run: () => Promise<void>) => {
    if (done.has(id)) return; // already migrated/skipped once — never touch again
    try {
      await run();
      done.add(id);
      posted++;
    } catch (e) {
      if (isTransient(e)) transientFailure = true;
      else done.add(id); // permanent (4xx) — don't retry forever
    }
  };

  // Plan EXACTLY ONE action per id, by precedence filed > dismissed > kept. An item
  // can sit in several localStorage buckets at once (e.g. moved from "Filtered out"
  // = kept, then filed — the kept flag is never cleared). Without this dedupe, a
  // transient failure on the real (file/dismiss) decision would let the later kept
  // loop write 'kept' + seal the id, permanently downgrading the final decision.
  const planned = new Set<string>();
  const plan: Array<{ id: string; run: () => Promise<void> }> = [];
  for (const [id, rec] of Object.entries(o.filings)) {
    if (planned.has(id)) continue;
    planned.add(id);
    const cid = rec.contactId != null ? String(rec.contactId) : null;
    if (cid && !validIds.has(cid)) {
      done.add(id); // stale contact → permanently skip (don't launder it, don't retry)
      continue;
    }
    plan.push({
      id,
      run: () =>
        postFiling("file", {
          id,
          contactId: rec.contactId ?? null,
          contactName: rec.contactName,
          catalogPieceId: rec.catalogPieceId ?? null,
          pieceName: rec.pieceName ?? null,
          linkedInquiryId: rec.linkedInquiryId ?? null,
          inquiryTitle: rec.inquiryTitle ?? null,
          note: rec.note ?? null,
          displayName: rec.displayName ?? null,
        }),
    });
  }
  for (const id of o.dismissed) {
    if (planned.has(id)) continue;
    planned.add(id);
    plan.push({ id, run: () => postFiling("dismiss", { id }) });
  }
  for (const id of o.kept) {
    if (planned.has(id)) continue;
    planned.add(id);
    plan.push({ id, run: () => postFiling("keep", { id }) });
  }
  for (const { id, run } of plan) await handle(id, run);

  writeMigratedIds([...done]); // persist progress so a retry only does the stragglers
  // Seal the one-time migration only when nothing transiently failed.
  if (!transientFailure) window.localStorage.setItem(MIGRATED_KEY, "1");
  return { wrote: posted > 0, retryable: transientFailure };
}

/* The migration is inherently GLOBAL (one localStorage overlay per browser),
   but useFiling now mounts per conversation panel as well as in the Inbox —
   without this latch every mount re-ran the whole pass (incl. the 10k-row
   contacts read on the unsealed-retry path). One attempt per page load; a
   retryable (transient) outcome clears the latch so a later mount retries. */
let migrationOnce: Promise<boolean> | null = null;
export function migrateLocalFilingsOnce(): Promise<boolean> {
  if (!migrationOnce) {
    migrationOnce = migrateLocalFilingsToDb().then(
      (r) => {
        if (r.retryable) migrationOnce = null;
        return r.wrote;
      },
      () => {
        migrationOnce = null;
        return false;
      },
    );
  }
  return migrationOnce;
}

/* ─────────────────────────────────────────────────────────────────────────
   REACT HOOK
   ───────────────────────────────────────────────────────────────────────── */

export type UseFiling = {
  /** True once the filed/dismissed states are TRUSTWORTHY: immediately in the
      prototype (localStorage is sync); on a Supabase install only after the
      first successful overlay fetch. Until then every item reads as unfiled —
      gate any "offer to (re)file this" affordance on it, or a slow hydrate
      window invites double-filing an already-filed item. */
  ready: boolean;
  /** Every item (filed + unfiled + dismissed), newest first. */
  items: TrayItem[];
  /** Unfiled, not dismissed, NOT auto-filtered — the actual "Needs filing" queue. */
  needsFiling: TrayItem[];
  /** Auto-filtered noise (sticker / voice note / logistics) — recoverable. */
  filteredOut: TrayItem[];
  /** Filed items — the audit/undo view. */
  filed: TrayItem[];
  /** Dismissed-without-filing items. */
  dismissed: TrayItem[];
  /** Mutators — localStorage in the prototype, the /api/filing route + an optimistic
      DB overlay when Supabase is live. They return a Promise in live mode (await to
      catch a write failure) and a sync void in the prototype. */
  fileItem: (itemId: string, rec: FilingDraft) => void | Promise<void>;
  unfileItem: (itemId: string) => void | Promise<void>;
  dismissItem: (itemId: string) => void | Promise<void>;
  restoreItem: (itemId: string) => void | Promise<void>;
  keepItem: (itemId: string) => void | Promise<void>;
};

/** Live tray state. Pass the live-projected base (from real messages) when
    available; omit it in the prototype to fall back to the seed.

    DURABILITY (Phase 4): when Supabase is configured the filing overlay is the
    durable casting_file_log human row — hydrated on mount, kept fresh by realtime,
    and mutated through /api/filing (which RLS-gates the source row, then writes
    service-role). Mutations apply OPTIMISTICALLY so the tray feels instant, and a
    failed write reverts to the authoritative DB state. In the prototype (no
    Supabase) it stays the localStorage overlay, unchanged — so tests + the
    no-backend preview keep working. */
export function useFiling(base?: InboundFileItem[]): UseFiling {
  // Gate the live DB path on an authenticated session, NOT just env config (mirrors
  // useContacts). Without the session check the one-time carry could run before auth
  // is warm, read 0 contacts under RLS (no error), and drop+seal real filings.
  const auth = useAuth();
  const live = supabaseConfigured() && Boolean(auth.session);
  /* On a Supabase-configured install the prototype SEED must NEVER render:
     while the (slow) live read is in flight `base` is undefined, and the seed
     fallback deep in baseTray/buildTrayItems painted demo files — Sophie
     Laurent, Atelier Dubois — as real, clickable rows for the whole load
     window (2026-07-02 audit). Resolving undefined→[] here keeps the seed
     for the true prototype (no Supabase env) only; the tray's empty state
     already says "Loading inbound files…" while `loading` is up. */
  const resolveBase = (b?: InboundFileItem[]) =>
    supabaseConfigured() ? (b ?? []) : b;
  const baseKey = (base ?? []).map((b) => b.id).join("|");
  const baseRef = useRef(resolveBase(base));
  baseRef.current = resolveBase(base);

  // The DB human-filing overlay (live mode). A ref so the optimistic mutators can
  // read + patch the latest set without waiting for a re-render.
  const dbRowsRef = useRef<Record<string, HumanFilingRow>>({});
  // The last DB-CONFIRMED overlay — set on hydrate/reload AND folded forward on each
  // awaited write SUCCESS. A failed optimistic write rolls back to THIS, never to a
  // prior in-flight optimistic value, so two same-item writes that both fail land on DB
  // truth rather than a stranded placebo. A landed write is folded in even when a newer
  // write superseded it (it really persisted, so it's the correct rollback baseline if
  // that newer write then fails) — but ONLY when no HIGHER-intent write has already
  // landed, so an out-of-order older success can't clobber a newer one. Intent order is
  // tracked per item in confirmedSeqRef. The promote never re-renders: the visible
  // overlay already shows the latest intent; a superseded success only moves the
  // rollback baseline, never the screen.
  const confirmedRowsRef = useRef<Record<string, HumanFilingRow>>({});
  const confirmedSeqRef = useRef<Record<string, number>>({}); // per item: seq now sitting in confirmedRowsRef
  const writeSeqRef = useRef(0); // monotonic intent counter — each write captures the next value
  const reloadGenRef = useRef(0); // bumped on each authoritative reload; a write that straddles a reload is stale
  // Per-item identity token for the latest in-flight optimistic write. A failed
  // write rolls back ONLY if its token is still the live one — so a newer write OR
  // a realtime reload (which clears tokens) supersedes it, and the rollback can't
  // resurrect a value over fresher truth (works for deletes too, where a value
  // comparison can't tell our optimistic delete from an external one).
  const writeTokenRef = useRef<Record<string, object>>({});

  const [items, setItems] = useState<TrayItem[]>(() => baseTray(resolveBase(base)));
  // Trustworthy-overlay flag (see UseFiling.ready). On a configured install it
  // flips only when the first fetchFilings lands — auth warm-up included.
  const [ready, setReady] = useState(() => !supabaseConfigured());

  /** Re-render the tray from the current base + the live DB overlay. */
  const renderLive = () =>
    setItems(buildTrayItems(baseRef.current, overlayFromDbRows(dbRowsRef.current)));

  useEffect(() => {
    // ── Prototype / no Supabase: the localStorage overlay (unchanged). ──
    if (!live) {
      const sync = () => setItems(getTrayItems(baseRef.current));
      sync();
      window.addEventListener(EVENT, sync);
      window.addEventListener("storage", sync);
      return () => {
        window.removeEventListener(EVENT, sync);
        window.removeEventListener("storage", sync);
      };
    }

    // ── Live: hydrate the durable overlay + realtime. ──
    let cancelled = false;
    const reload = async () => {
      try {
        const rows = await fetchFilings();
        if (cancelled) return;
        setReady(true);
        dbRowsRef.current = rows;
        confirmedRowsRef.current = { ...rows }; // authoritative DB truth — the rollback baseline (own object, never aliased to dbRowsRef)
        // Fresh server truth supersedes any in-flight optimistic write — drop their
        // tokens + intent seqs and bump the reload generation so a write that started
        // before this reload can't roll back / promote its now-stale outcome over what we
        // just loaded (and monotonic seqs mean post-reload writes still order correctly).
        writeTokenRef.current = {};
        confirmedSeqRef.current = {};
        reloadGenRef.current += 1;
        setItems(buildTrayItems(baseRef.current, overlayFromDbRows(rows)));
      } catch {
        /* a read blip must not blank the tray — keep the last good items */
      }
    };
    // Paint base immediately (the overlay fills in on load) so it's never empty.
    setItems(buildTrayItems(baseRef.current, overlayFromDbRows(dbRowsRef.current)));
    void reload();
    // One-time carry of any localStorage relief filings into the DB (shared
    // once-per-page-load latch — N mounts share one attempt), refreshing only
    // when it actually WROTE something (the sealed no-op path used to trigger
    // a pointless third full fetch on every mount).
    void migrateLocalFilingsOnce()
      .then((wrote) => {
        if (!cancelled && wrote) void reload();
      })
      .catch(() => {});
    const unsub = subscribeToFilings(() => void reload());
    return () => {
      cancelled = true;
      unsub();
    };
    // baseKey re-binds on a live-base change; live only flips across env configs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseKey, live]);

  /* ── Optimistic mutators (live) / localStorage mutators (prototype). ──
     Each write applies optimistically, and on failure rolls back synchronously to
     the CONFIRMED DB baseline (last reload + prior awaited successes) — so a failed
     write never leaves a placebo "filed"/"dismissed", even when two writes on the
     same item both fail and even when the reconcile fetch also fails. */
  const optimisticWrite = (
    itemId: string,
    mutate: (rows: Record<string, HumanFilingRow>) => Record<string, HumanFilingRow>,
    post: () => Promise<void>,
  ): Promise<void> => {
    // Apply optimistically. Capture what THIS write commits for the item (present or
    // absent) so a confirmed success can fold it into the confirmed baseline.
    const next = mutate(dbRowsRef.current);
    const committedHas = Object.prototype.hasOwnProperty.call(next, itemId);
    const committedVal = next[itemId];
    dbRowsRef.current = next;
    renderLive();
    // Stamp THIS write's identity + intent order. A newer write on the same item, or a
    // realtime reload, replaces/clears the token — so the rollback below only fires when
    // our write is still the latest, by IDENTITY not value (correct even for deletes).
    // The monotonic seq orders intents so a landed success can update the baseline
    // without an older one clobbering a newer one that already landed.
    const myToken = {};
    const mySeq = ++writeSeqRef.current;
    const myGen = reloadGenRef.current;
    writeTokenRef.current[itemId] = myToken;
    const clearMine = () => {
      if (writeTokenRef.current[itemId] === myToken) delete writeTokenRef.current[itemId];
    };
    return post().then(
      () => {
        // A realtime reload that ran since this write started has already loaded fresher,
        // authoritative truth — this write's outcome is stale, so it must not touch the
        // baseline or the screen (the reload already painted both).
        if (myGen !== reloadGenRef.current) { clearMine(); return; }
        // Settled OK — the server persisted this write, so its committed value is real DB
        // truth. Fold it into the confirmed baseline (the rollback target for a LATER
        // failed write) UNLESS a HIGHER-intent write for this item has already landed —
        // that newer landed write owns the baseline, and an out-of-order older success
        // must not overwrite it. Covers BOTH "file lands, then a newer unfile fails → roll
        // back to the landed file" (promote the superseded success) AND "unfile lands, then
        // the older file lands late → don't resurrect filed" (skip the lower-intent late).
        const lastSeq = confirmedSeqRef.current[itemId] ?? 0;
        if (mySeq >= lastSeq) {
          confirmedRowsRef.current = applyOverlayEntry(confirmedRowsRef.current, itemId, committedHas, committedVal);
          confirmedSeqRef.current[itemId] = mySeq;
        }
        clearMine();
        // If NO newer write is still in flight for this item and the screen has drifted
        // from the (now updated) confirmed baseline, re-render to match it. Covers a
        // same-item write that FAILED + rolled back to a pre-success baseline BEFORE this
        // success landed — without this the freshly-landed decision would stay hidden
        // until the next realtime reload. We render from the intent-ordered CONFIRMED
        // baseline, NEVER this write's own value, so a superseded success can't replay
        // over a higher-intent truth.
        if (writeTokenRef.current[itemId] === undefined) {
          const dbHas = Object.prototype.hasOwnProperty.call(dbRowsRef.current, itemId);
          const confHas = Object.prototype.hasOwnProperty.call(confirmedRowsRef.current, itemId);
          if (dbHas !== confHas || dbRowsRef.current[itemId] !== confirmedRowsRef.current[itemId]) {
            dbRowsRef.current = rollbackToConfirmed(dbRowsRef.current, confirmedRowsRef.current, itemId);
            renderLive();
          }
        }
      },
      (e) => {
        if (writeTokenRef.current[itemId] === myToken) {
          // Roll back to the CONFIRMED baseline (never a prior optimistic value) so
          // two same-item writes that both fail don't strand a placebo on screen.
          dbRowsRef.current = rollbackToConfirmed(dbRowsRef.current, confirmedRowsRef.current, itemId);
          delete writeTokenRef.current[itemId];
          renderLive();
        }
        throw e;
      },
    );
  };

  const filedRow = (itemId: string, rec: FilingDraft): HumanFilingRow => ({
    id: itemId,
    humanDecision: "filed",
    contactId: rec.contactId != null ? String(rec.contactId) : null,
    contactName: rec.contactName ?? null,
    catalogPieceId: rec.catalogPieceId ?? null,
    pieceName: rec.pieceName ?? null,
    inquiryId: rec.linkedInquiryId ?? null,
    inquiryTitle: rec.inquiryTitle ?? null,
    note: rec.note ?? null,
    displayName: rec.displayName ?? null,
    filedBy: null,
    filedAt: rec.filedAt ?? new Date().toISOString(),
  });
  const decisionRow = (itemId: string, decision: "dismissed" | "kept"): HumanFilingRow => ({
    id: itemId,
    humanDecision: decision,
    contactId: null,
    contactName: null,
    catalogPieceId: null,
    pieceName: null,
    inquiryId: null,
    inquiryTitle: null,
    note: null,
    displayName: null,
    filedBy: null,
    filedAt: null,
  });

  const fileItem = (itemId: string, rec: FilingDraft): void | Promise<void> => {
    if (!live) return fileInboundItem(itemId, rec);
    return optimisticWrite(
      itemId,
      (r) => ({ ...r, [itemId]: filedRow(itemId, rec) }),
      () =>
        postFiling("file", {
          id: itemId,
          contactId: rec.contactId ?? null,
          contactName: rec.contactName ?? null,
          catalogPieceId: rec.catalogPieceId ?? null,
          pieceName: rec.pieceName ?? null,
          linkedInquiryId: rec.linkedInquiryId ?? null,
          inquiryTitle: rec.inquiryTitle ?? null,
          note: rec.note ?? null,
          displayName: rec.displayName ?? null,
        }),
    );
  };

  // unfile / restore → clear the decision (the file returns to the tray).
  const clearDecision = (itemId: string, action: "unfile" | "restore"): void | Promise<void> => {
    if (!live) return action === "unfile" ? unfileInboundItem(itemId) : restoreInboundItem(itemId);
    return optimisticWrite(
      itemId,
      (r) => {
        const n = { ...r };
        delete n[itemId];
        return n;
      },
      () => postFiling(action, { id: itemId }),
    );
  };

  // dismiss / keep → set the decision (no promotion links).
  const setDecision = (
    itemId: string,
    decision: "dismissed" | "kept",
    action: "dismiss" | "keep",
    localFn: (id: string) => void,
  ): void | Promise<void> => {
    if (!live) return localFn(itemId);
    return optimisticWrite(
      itemId,
      (r) => ({ ...r, [itemId]: decisionRow(itemId, decision) }),
      () => postFiling(action, { id: itemId }),
    );
  };

  return {
    ready,
    items,
    needsFiling: items.filter((i) => !i.filed && !i.dismissed && !i.hidden),
    filteredOut: items.filter((i) => i.hidden && !i.filed && !i.dismissed),
    filed: items.filter((i) => i.filed),
    dismissed: items.filter((i) => i.dismissed && !i.filed),
    fileItem,
    unfileItem: (itemId: string) => clearDecision(itemId, "unfile"),
    dismissItem: (itemId: string) => setDecision(itemId, "dismissed", "dismiss", dismissInboundItem),
    restoreItem: (itemId: string) => clearDecision(itemId, "restore"),
    keepItem: (itemId: string) => setDecision(itemId, "kept", "keep", keepInTrayItem),
  };
}

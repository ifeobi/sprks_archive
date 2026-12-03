/* Casting@ → Drive routing brain — PURE, deterministic, no I/O, no LLM.
 *
 * Given one redacted@example.invalid attachment (its sender + filename +
 * mime), decide WHERE it belongs in the atelier's Google Drive and what to call
 * it. Grounded in the REAL casting@ inbox (2,192 attachments / 3,731 msgs) and
 * the 6,246-file Drive name study (.claude/audits/stage4-drive-filename-study-
 * 2026-06-24.md). The dominant signal is the SENDER → person-folder mapping
 * (the inbound analogue of the study's "folder = client").
 *
 * This module only CLASSIFIES. The orchestrator applies the policy (auto-file
 * the high-confidence ones; push uncertain ones to the "needs filing" tray;
 * skip logistics/junk) and does the actual Drive upload + verify. Keeping the
 * decision pure makes it fully unit-testable against real filenames.
 */

export type FilerDecision = "file" | "tray" | "skip";
export type FilerConfidence = "high" | "medium" | "low";
export type FilerCategory = "design" | "logistics" | "junk";

export type CastingSender = {
  /** Raw sender email (any case); null when unknown. */
  handle: string | null;
  /** Display name from the email, if any. */
  name: string | null;
};

export type CastingAttachmentInput = {
  filename: string;
  mimeType: string;
  sizeBytes?: number;
};

export type FilerVerdict = {
  /** What the orchestrator should do by default. */
  decision: FilerDecision;
  /** The atelier Drive person-folder this belongs in (null when unknown). */
  targetFolderName: string | null;
  /** Stable client key recorded on the ledger so SPRKS can group "this client's
   *  files" by an identity that survives a Drive folder rename. Null when the
   *  client is unknown (tray) or the file is logistics/junk (skip). */
  clientKey: string | null;
  /** Human display name for the matched client (null when unknown). */
  clientName: string | null;
  /** Cleaned, noise-stripped filename (extension kept). Never invents tokens. */
  cleanName: string;
  confidence: FilerConfidence;
  category: FilerCategory;
  /** Human-readable why, for the run summary + the tray card. */
  reasons: string[];
};

/* ── Client routing table — IDENTITY-AGNOSTIC. Each casting client maps a set of
 * identities (sender emails today; WhatsApp phone numbers next) to ONE Drive
 * person-folder + a stable `clientKey` we record on every filed file, so SPRKS
 * can group "this client's files" by a key that survives a Drive folder rename.
 * Verified live 2026-06-24 against the casting@ inbox top senders + the indexed
 * atelier folder names. `high` = an established account with a consistent naming
 * grammar; `medium` = a known sender whose exact folder is a touch less certain.
 *
 * NOTE: these clients are NOT in the SPRKS contacts table (0 of 14 resolve on
 * dev), so `clientKey` is a curated stable slug — NOT a contacts foreign key.
 * When they later become real contacts we link clientKey → contact id without
 * having to re-file anything. ─────────────────────────────────────────────── */
export type ClientRoute = {
  /** Stable slug recorded on every filed file (survives a folder rename). */
  clientKey: string;
  /** Human display name (today === the Drive folder name). */
  clientName: string;
  /** The atelier Drive person-folder this client's files belong in. */
  folder: string;
  confidence: Exclude<FilerConfidence, "low">;
  /** Sender email addresses that identify this client. */
  emails: string[];
  /** WhatsApp / phone identities (digits-only on match). EMPTY until the
   *  WhatsApp slice seeds real, verified numbers — the router already handles
   *  them so that slice is pure data-entry, not code. */
  phones: string[];
};

export const CLIENT_ROUTES: ClientRoute[] = [
  { clientKey: "sadeis", clientName: "SADEIS", folder: "SADEIS", confidence: "high", emails: ["redacted@example.invalid"], phones: [] }, // SR-####/MX-### SKUs
  { clientKey: "peter", clientName: "Peter", folder: "Peter", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "tata", clientName: "TATA", folder: "TATA", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "ywr", clientName: "YWR", folder: "YWR", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "tess", clientName: "TESS", folder: "TESS", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "samed", clientName: "SAMED", folder: "SAMED", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "menua", clientName: "MENUA", folder: "MENUA", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "aram", clientName: "ARAM", folder: "ARAM", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "kris", clientName: "Kris", folder: "Kris", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "jasmien", clientName: "JASMIEN", folder: "JASMIEN", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "marcel", clientName: "MARCEL", folder: "MARCEL", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "sulim", clientName: "SULIM", folder: "SULIM", confidence: "high", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "alex", clientName: "ALEX", folder: "ALEX", confidence: "medium", emails: ["redacted@example.invalid"], phones: [] },
  { clientKey: "stefan", clientName: "STEFAN", folder: "STEFAN", confidence: "medium", emails: ["redacted@example.invalid"], phones: [] },
];

/** Digits-only phone normalization. Strips spaces/punctuation and a leading '+'
 *  or international '00' prefix so '+32 475 12 34 56', '0032475123456' and
 *  '32475123456' collapse to the same key. (Local-trunk forms like BE '0475…'
 *  still differ — full E.164 with a country default lands with the WhatsApp
 *  slice, when real numbers are seeded; today phones[] is empty so this is
 *  machinery only.) Returns '' for anything without enough digits to be a phone. */
export function normalizePhone(handle: string | null | undefined): string {
  if (!handle) return "";
  const d = handle.replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^00/, "").replace(/\D/g, "");
  return d.length >= 7 ? d : "";
}

/* Build the normalized-handle → client lookup ONCE. CRITICAL SAFETY (Codex spar
 * 2026-06-25): if two clients ever share a normalized handle (a curation typo or
 * a genuinely shared number), that handle is AMBIGUOUS — the router refuses to
 * auto-file it (returns null → the file goes to the human tray) rather than
 * guess a folder. A unit test asserts AMBIGUOUS_HANDLES is empty for the curated
 * table, so a typo fails the build instead of silently mis-filing. */
const HANDLE_TO_CLIENT = new Map<string, ClientRoute>();
export const AMBIGUOUS_HANDLES = new Set<string>();
for (const route of CLIENT_ROUTES) {
  const handles = [
    ...route.emails.map((e) => e.trim().toLowerCase()).filter(Boolean),
    ...route.phones.map((p) => normalizePhone(p)).filter(Boolean),
  ];
  for (const h of handles) {
    const existing = HANDLE_TO_CLIENT.get(h);
    if (existing && existing.clientKey !== route.clientKey) AMBIGUOUS_HANDLES.add(h);
    else HANDLE_TO_CLIENT.set(h, route);
  }
}

/** Resolve a sender handle (email OR phone) to its client route. Returns null
 *  when unknown OR ambiguous — the caller trays rather than guessing. */
export function routeForHandle(handle: string | null | undefined): ClientRoute | null {
  if (!handle) return null;
  const email = handle.trim().toLowerCase();
  if (AMBIGUOUS_HANDLES.has(email)) return null;
  const byEmail = HANDLE_TO_CLIENT.get(email);
  if (byEmail) return byEmail;
  const phone = normalizePhone(handle);
  if (!phone || AMBIGUOUS_HANDLES.has(phone)) return null;
  return HANDLE_TO_CLIENT.get(phone) ?? null;
}

/* Back-compat: the old email→folder map, now DERIVED from CLIENT_ROUTES so any
 * existing consumer + test keeps working. New code should use routeForHandle. */
export type SenderRoute = { folder: string; confidence: Exclude<FilerConfidence, "low"> };
export const SENDER_FOLDER: Record<string, SenderRoute> = Object.fromEntries(
  CLIENT_ROUTES.flatMap((r) => r.emails.map((e) => [e, { folder: r.folder, confidence: r.confidence }] as const)),
);

/* Contractors / 3D modelers: their files are FOR a client, not them — the
 * client can't be known from the sender, so always suggest-first (tray). */
export const MODELER_SENDERS = new Set<string>([
  "redacted@example.invalid", // Vittorio Valenciano — Cyrillic descriptive names
  "redacted@example.invalid",
  "redacted@example.invalid",
]);

/* Couriers / logistics — shipping labels, invoices, tracking. NOT design files;
 * skip outright (don't file, don't spam the tray) but count them in the run. */
export const LOGISTICS_DOMAINS = new Set<string>([
  "cheapcargo.be", "cheapcargo.com", "dhl.com", "fedex.com", "ups.com",
]);

/* File-transfer services — clients DELIVER design files through these, but the
 * real file sits behind a download LINK, not as a mail attachment. The
 * notification mail itself has nothing to auto-file, so skip it — with an honest
 * reason so the link-delivery gap stays visible rather than hidden as a tray
 * pile or a vague "logistics" skip. */
export const TRANSFER_DOMAINS = new Set<string>([
  "wetransfer.com", "swisstransfer.com", "transfernow.net", "fromsmash.com", "smash.com",
]);

/* Extensions that are never a jewelry design file — software detritus, calendar
 * invites, bounce headers. Quarantine (skip). */
const JUNK_EXT = new Set<string>([
  "exe", "lnk", "ini", "ics", "bak", "3dmbak", "url", "vcf",
]);
const JUNK_MIME = new Set<string>([
  "text/calendar",
  "text/rfc822-headers",
  "message/rfc822-headers",
  "application/x-msdos-program",
  "application/x-ms-shortcut",
]);

/** lowercased domain of an email, or "". */
export function emailDomain(handle: string | null | undefined): string {
  if (!handle) return "";
  const at = handle.lastIndexOf("@");
  return at >= 0 ? handle.slice(at + 1).trim().toLowerCase() : "";
}

function normalizeEmail(handle: string | null | undefined): string {
  return (handle ?? "").trim().toLowerCase();
}

function splitExt(filename: string): { base: string; ext: string } {
  const clean = filename.trim();
  const dot = clean.lastIndexOf(".");
  // No dot, or a leading dot only → treat whole as base (no ext).
  if (dot <= 0) return { base: clean, ext: "" };
  return { base: clean.slice(0, dot), ext: clean.slice(dot + 1).toLowerCase() };
}

/** Replace ASCII control chars (NUL..US + DEL) with a space — done char-by-char
 *  so no literal control byte ever lives in this source. */
function stripControlChars(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 32;
    out += code < 0x20 || code === 0x7f ? " " : ch;
  }
  return out;
}

/* Noise patterns from the study §4.7: Google's (n) copy-counter, copy/kopie in
 * several languages, the redundant inline "stl"/"3dm" word. */
const COPY_COUNTER_RE = /\s*\((\d{1,3})\)\s*/g;
const COPY_WORD_RE = /\b(copy|kopie|копия|копии)\b/gi;
const INLINE_TYPE_WORD_RE = /\b(stl|3dm)\b/gi;
const MULTISPACE_RE = /\s{2,}/g;

/** Conservative filename cleaner: strips noise WITHOUT inventing tokens. Keeps
 *  the meaningful name (SKU, descriptor) + the real extension. Honest tail: a
 *  pure-noise name (e.g. "(2).stl") cleans to its bare extension form, which the
 *  caller treats as low-confidence. */
export function cleanCastingName(filename: string): string {
  const { base, ext } = splitExt(filename);
  let b = stripControlChars(base)
    .replace(COPY_COUNTER_RE, " ")
    .replace(COPY_WORD_RE, " ")
    .replace(INLINE_TYPE_WORD_RE, " ")
    .replace(MULTISPACE_RE, " ")
    .trim()
    // tidy dangling separators left by the strips
    .replace(/[\s_-]+$/g, "")
    .replace(/^[\s_-]+/g, "")
    .trim();
  if (!b) b = base.trim() || "file";
  return ext ? `${b}.${ext}` : b;
}

/** The classification. Pure: same inputs → same verdict. */
export function classifyCastingAttachment(
  sender: CastingSender,
  att: CastingAttachmentInput,
): FilerVerdict {
  const reasons: string[] = [];
  const email = normalizeEmail(sender.handle);
  const domain = emailDomain(email);
  const { ext } = splitExt(att.filename);
  const mime = (att.mimeType || "").toLowerCase();
  const cleanName = cleanCastingName(att.filename);

  // File-transfer services (WeTransfer & co): the design file is behind a
  // download link, not attached, so the notification mail has nothing to
  // auto-file. Skip it — but say so honestly so the gap stays visible.
  if (TRANSFER_DOMAINS.has(domain)) {
    reasons.push(`${domain} delivers files via a download link — nothing attached to auto-file (a human grabs the link)`);
    return {
      decision: "skip",
      targetFolderName: null,
      clientKey: null,
      clientName: null,
      cleanName,
      confidence: "high",
      category: "logistics",
      reasons,
    };
  }

  // 1. Logistics / couriers → skip (precise, by domain — both courier TLDs, so
  //    courier mail never spams the human tray).
  const isLogisticsAddr =
    LOGISTICS_DOMAINS.has(domain) ||
    /^(noreply|no-reply|finance|billing|tracking)@/.test(email);
  if (isLogisticsAddr) {
    reasons.push(`sender ${domain || email || "?"} is logistics/courier — not a design file`);
    return {
      decision: "skip",
      targetFolderName: null,
      clientKey: null,
      clientName: null,
      cleanName,
      confidence: "high",
      category: "logistics",
      reasons,
    };
  }

  // 2. Junk file types → skip (software detritus, calendar, bounce).
  if (JUNK_EXT.has(ext) || JUNK_MIME.has(mime)) {
    reasons.push(`file type .${ext || mime} is not a jewelry design file`);
    return {
      decision: "skip",
      targetFolderName: null,
      clientKey: null,
      clientName: null,
      cleanName,
      confidence: "high",
      category: "junk",
      reasons,
    };
  }

  // 3. Known client sender (email OR — once seeded — WhatsApp number) → file
  //    into their folder + stamp the stable client key on the verdict.
  const route = routeForHandle(sender.handle);
  if (route) {
    reasons.push(`sender ${email || sender.handle} → ${route.folder} folder (${route.confidence})`);
    // high → auto-file; medium → suggest-first (tray) to honor "confirm on doubt".
    const decision: FilerDecision = route.confidence === "high" ? "file" : "tray";
    return {
      decision,
      targetFolderName: route.folder,
      clientKey: route.clientKey,
      clientName: route.clientName,
      cleanName,
      confidence: route.confidence,
      category: "design",
      reasons,
    };
  }

  // 4. Known modeler/contractor → design file but client unknown → tray.
  if (MODELER_SENDERS.has(email)) {
    reasons.push(`sender ${email} is a 3D modeler — file is for an unknown client`);
    return {
      decision: "tray",
      targetFolderName: null,
      clientKey: null,
      clientName: null,
      cleanName,
      confidence: "low",
      category: "design",
      reasons,
    };
  }

  // 5. Unknown sender, design-looking file → tray (suggest-first).
  reasons.push(`sender ${email || "unknown"} not in the routing table — needs a human`);
  return {
    decision: "tray",
    targetFolderName: null,
    clientKey: null,
    clientName: null,
    cleanName,
    confidence: "low",
    category: "design",
    reasons,
  };
}

/* ── Folder resolution (PURE) — the server orchestrator (runCastingFiler in
 * castingDriveFiler.server.ts) loads the atelier folder tree ONCE per run via
 * loadAtelierFolders, then calls this inline for each attachment. Kept pure +
 * here so the wrong-folder safety is unit-testable without a database. ───────── */
export type DriveFolderRow = {
  source_file_id: string;
  parent_source_id: string | null;
  name: string;
};

/** From the indexed folder rows, return the SINGLE folder whose name EXACTLY
 *  (case-insensitively) matches AND is provably a descendant of `rootFolderId`.
 *  Returns null when there's no match OR more than one — the caller then trays
 *  the file rather than guess. This is what stops a casting file auto-landing in
 *  the wrong client folder when two folders share a name (a live one + an
 *  archived one). */
export function pickRootAnchoredFolder(
  folders: DriveFolderRow[],
  rootFolderId: string,
  folderName: string,
): string | null {
  const parentOf = new Map<string, string | null>();
  for (const f of folders) parentOf.set(f.source_file_id, f.parent_source_id ?? null);
  // Cycle- + depth-guarded ancestor walk (person-folders can be nested deep).
  const isUnderRoot = (id: string): boolean => {
    const seen = new Set<string>();
    let cur: string | null | undefined = id;
    for (let hops = 0; cur && hops < 64; hops++) {
      if (cur === rootFolderId) return true;
      if (seen.has(cur)) break;
      seen.add(cur);
      cur = parentOf.get(cur);
    }
    return false;
  };
  const want = folderName.trim().toLowerCase();
  const matches = folders.filter(
    (f) => f.name.trim().toLowerCase() === want && isUnderRoot(f.source_file_id),
  );
  if (matches.length === 1) return matches[0].source_file_id;
  // Depth tie-break: the LIVE bench folders sit DIRECTLY under the atelier root,
  // while older copies (an archive subtree, a leftover test area) are nested
  // deeper. So when a name matches more than once, a single direct child of the
  // root is the canonical live folder — prefer it. Still tray when even the
  // direct children are ambiguous (two live folders truly sharing a name).
  const directChildren = matches.filter(
    (f) => (f.parent_source_id ?? null) === rootFolderId,
  );
  return directChildren.length === 1 ? directChildren[0].source_file_id : null;
}

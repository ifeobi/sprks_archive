/* ═══ FILING SUGGEST — the AI auto-namer / sorter (file-organizing Stage 4) ═══
   Brief: src/docs/briefs/file-organizing-system.md (Stage 4)
   Grounded in: .claude/audits/stage4-drive-filename-study-2026-06-24.md (a real
   study of the 6,246 indexed atelier files — the regex battery + the matcher
   scoring below come from how the files are ACTUALLY named, not a clean-room guess).

   WHAT THIS DOES
   For one "needs filing" tray file, propose (a) a clean human-readable NAME, and
   (b) the most-likely CLIENT + PIECE + INQUIRY, each with a confidence and the
   REASONS it was suggested — so filing becomes confirm-not-type.

   SUGGEST-FIRST, HUMAN-CONFIRMS (locked): this NEVER files anything. It only
   pre-fills the FilingDrawer, which a human reviews + commits. Honesty is built
   in: every suggestion carries why it was made + a confidence; a weak guess is
   marked low (or omitted) rather than dressed up as certain.

   PURE + DETERMINISTIC: no LLM call, no network — a fixed token battery + a
   transparent scoring function. The hard ~15-20% tail (pure-number names,
   Cyrillic free-text, work-note-as-name) is left unparsed and surfaced to the
   human with the raw name, never an invented one. */

import type { InboundFileItem } from "@/data/filing";

/* ─────────────────────────── Filename → tokens ─────────────────────────── */

export type Color = "yellow" | "white" | "rose" | "silver" | "platinum";
/** Catalog piece categories (mirrors src/data/catalog.ts Category). */
export type PieceType = "Ring" | "Pendant" | "Earrings" | "Bracelet" | "Necklace" | "Brooch";

export type FileTokens = {
  /** Combined human metal label, e.g. "18K yellow". */
  metal?: string;
  karat?: "18k" | "14k" | "platinum";
  color?: Color;
  pieceType?: PieceType;
  shape?: string; // oval / round / cushion / radiant / …
  ringSize?: string; // "53"
  carat?: string; // "1.52ct"
  stoneDims?: string; // "8x6"
  modelId?: string; // "SR-0342" / "20722" / "Ring 1035"
  date?: string; // "dd.mm"
  /** A sub-part (litnik / kast / part N / build platform), NOT a whole piece. */
  isComponent: boolean;
  /** Non-jewelry file (exe/lnk/ini/…) — never auto-name. */
  quarantined: boolean;
  /** Remaining descriptive words after noise-strip (lowercased). */
  words: string[];
};

const QUARANTINE_EXT = new Set(["exe", "lnk", "ini", "ics", "3dmbak", "bak"]);

/** Lowercase extension without dot, or "". */
function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 || dot === name.length - 1 ? "" : name.slice(dot + 1).toLowerCase();
}

/* Lexicons as TOKEN lists (a trailing "*" = prefix match). Matched against the
   Unicode-tokenized filename — NOT \b regexes, which are ASCII-only and silently
   fail on Cyrillic (\bкольцо\b never matches). EN + the NL/RU/FR the multilingual
   bench actually uses. */
const PIECE_TYPE_TOK: Array<[PieceType, string[]]> = [
  ["Ring", ["ring", "rings", "кольцо", "кольца", "bague", "ringen"]],
  ["Earrings", ["earring", "earrings", "oorbel*", "серьг*", "stud", "studs", "puset*", "pusset*", "pussets", "boucle"]],
  ["Pendant", ["pendant", "hanger", "кулон", "подвес*", "colgante"]],
  ["Bracelet", ["bracelet", "armband", "браслет"]],
  ["Necklace", ["necklace", "chain", "collier", "ketting", "колье", "цепь"]],
  ["Brooch", ["brooch", "broche", "cufflink*", "cross", "кросс"]],
];

const SHAPE_TOK = [
  "oval", "овал", "round", "cushion", "кушон", "radiant", "радиант", "princess",
  "pear", "peer", "груш*", "emerald", "изумруд", "marquise", "solitaire", "soli",
  "солит*", "halo", "pave", "pavé", "baguette", "trillion", "heart",
];

const COLOR_TOK: Array<[Color, string[]]> = [
  ["yellow", ["yellow", "geel", "жел*", "жёлт*", "jaune"]],
  ["white", ["white", "wit", "бел*", "blanc"]],
  ["rose", ["rose", "roz*", "розов*", "pink"]],
  ["silver", ["silver", "zilver", "серебро"]],
  ["platinum", ["platinum", "plat", "платин*"]],
];

const NOISE_WORDS = [
  "copy", "kopie", "копия", "urgent", "need", "clean", "check", "change", "fix",
  "grief", "lost", "ok", "stl", "3dm", "print", "final", "new", "old", "test",
  "whatsapp", "img", "screenshot", "untitled", "image", "the", "and", "rest", "in",
];

/** Split into Unicode word tokens — works for Latin AND Cyrillic (unlike \w/\b). */
function uwordsOf(s: string): string[] {
  return s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Does any word match a token list? A trailing "*" entry matches by prefix. */
function wordsHit(words: string[], toks: string[]): boolean {
  return words.some((w) =>
    toks.some((t) => (t.endsWith("*") ? w.startsWith(t.slice(0, -1)) : w === t)),
  );
}

/** Strip Google copy-counters, redundant inline ext words, copy/note noise. */
function stripNoise(stem: string): string {
  return stem
    .replace(/\((\d+)\)/g, " ") // (2) copy counter
    .replace(/\b(copy|kopie|копия)\b/gi, " ")
    .replace(/\b(stl|3dm|3dprint)\b/gi, " ") // redundant inline type word
    .replace(/[_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Parse a raw filename into structured tokens (the deterministic spine). */
export function cleanFilename(raw: string): { cleanName: string; tokens: FileTokens } {
  const ext = extOf(raw);
  const quarantined = QUARANTINE_EXT.has(ext);
  const dot = raw.lastIndexOf(".");
  const stem0 = dot > 0 ? raw.slice(0, dot) : raw;
  const stem = stripNoise(stem0);
  const lower = stem.toLowerCase();
  const uwords = uwordsOf(stem); // Unicode word tokens (Latin + Cyrillic)

  const tokens: FileTokens = { isComponent: false, quarantined, words: [] };

  // metal / karat
  const karatM = lower.match(/\b(18|14)\s?(k|kt|кт|к)?\b/) || lower.match(/\b(18|14)(y|w|r)\b/);
  if (karatM) tokens.karat = karatM[1] === "18" ? "18k" : "14k";
  if (wordsHit(uwords, ["platinum", "plat", "платин*"])) tokens.karat = "platinum";

  // colour — a compact 18Y/18W/18R suffix, else a colour word (Unicode-aware)
  const compactColor = lower.match(/\b(?:18|14)\s?(y|w|r)\b/);
  if (compactColor) {
    tokens.color = compactColor[1] === "y" ? "yellow" : compactColor[1] === "w" ? "white" : "rose";
  } else {
    for (const [c, toks] of COLOR_TOK) {
      if (wordsHit(uwords, toks)) { tokens.color = c; break; }
    }
  }

  if (tokens.karat && tokens.karat !== "platinum") {
    tokens.metal = `${tokens.karat.toUpperCase()}${tokens.color ? " " + tokens.color : ""}`;
  } else if (tokens.karat === "platinum") {
    tokens.metal = "Platinum";
  } else if (tokens.color) {
    tokens.metal = tokens.color;
  }

  // piece-type (Unicode token match), + multi-word "tennis bracelet"
  for (const [t, toks] of PIECE_TYPE_TOK) {
    if (wordsHit(uwords, toks)) { tokens.pieceType = t; break; }
  }
  if (!tokens.pieceType && /tennis\s?br/i.test(lower)) tokens.pieceType = "Bracelet";

  // shape (Unicode token match)
  for (const s of SHAPE_TOK) {
    if (wordsHit(uwords, [s])) { tokens.shape = s.replace(/\*$/, ""); break; }
  }

  // carat (comma OR period decimal)
  const caratM = lower.match(/(\d+[.,]\d+)\s?(ct|crt|cts|kt\b)/) || lower.match(/(\d+[.,]\d+)\s?c\b/);
  if (caratM) tokens.carat = `${caratM[1].replace(",", ".")}ct`;

  // stone dimensions  8x6 / 6.96x4.90
  const dimM = lower.match(/(\d+(?:[.,]\d+)?\s?[x×]\s?\d+(?:[.,]\d+)?)/);
  if (dimM) tokens.stoneDims = dimM[1].replace(/\s/g, "").replace("×", "x");

  // model / SKU — explicit SKU forms are reliable. A number after "ring" must be
  // 3-4 digits (a 2-digit "ring 53" is a SIZE, not a model). A BARE 4-5 digit
  // number is only a model when the file ALSO has jewelry context (piece-type /
  // metal / shape) and isn't a year — otherwise "IMG_1234" / "2024" would
  // fabricate a model id. (Piece-type/metal/shape are already extracted above.)
  const isYear = (n: string) => /^(19|20)\d{2}$/.test(n);
  const sr = stem.match(/\bSR-\d{2,4}(?:_\d+)?\b/i);
  const jr = stem.match(/\bjr\d+\b/i);
  const ringM = stem.match(/\bring\s?#?\s?(\d{3,4})\b/i);
  if (sr) {
    tokens.modelId = sr[0].replace(/\s+/g, " ").trim();
  } else if (jr) {
    tokens.modelId = jr[0];
  } else if (ringM && !isYear(ringM[1])) {
    tokens.modelId = ringM[0].replace(/\s+/g, " ").trim();
  } else {
    const bare = stem.match(/\b\d{4,5}\b/);
    const hasJewelryContext = !!(tokens.pieceType || tokens.metal || tokens.shape);
    if (bare && hasJewelryContext && !isYear(bare[0])) tokens.modelId = bare[0];
  }

  // ring size — explicit, OR a standalone integer in 45–72
  const sizeM = lower.match(/\b(?:size|maat|sz)\s?(\d{2})\b/);
  if (sizeM) tokens.ringSize = sizeM[1];
  else {
    const bare = lower.match(/\b(4[5-9]|5\d|6\d|7[0-2])\b/);
    // don't claim a ring size if that same number is the model id
    if (bare && bare[1] !== tokens.modelId) tokens.ringSize = bare[1];
  }

  // date dd.mm(.yy)
  const dateM = lower.match(/\b(\d{1,2}\.\d{1,2}(?:\.\d{2,4})?)\b/);
  if (dateM) tokens.date = dateM[1];

  // component / sub-part. A hash-number is only a PART when it's small (#2, #3) —
  // "#1035" is a model number (see the SKU branch), not a component, so restrict
  // to 1-2 digit hash markers.
  tokens.isComponent =
    /(#\d{1,2}(?!\d)|part\s?\d|litnik|sprue|kast|корпус|corps|shank|prong|\bhead\b|\bbase\b|platform)/i.test(lower);

  // remaining descriptive words (for fuzzy client/piece matching)
  tokens.words = uwords.filter(
    (w) => w.length >= 3 && !NOISE_WORDS.includes(w) && !/^\d+$/.test(w),
  );

  // Build a slotted clean name (omit empty slots). Drop the piece-type slot when
  // the model id already carries the word (e.g. "Ring 1113" → no separate "Ring").
  const pieceTypeSlot =
    tokens.pieceType &&
    !(tokens.modelId && tokens.modelId.toLowerCase().includes(tokens.pieceType.toLowerCase()))
      ? tokens.pieceType
      : undefined;
  const slots = [
    tokens.modelId,
    pieceTypeSlot,
    tokens.shape ? cap(tokens.shape) : undefined,
    tokens.ringSize ? `size ${tokens.ringSize}` : undefined,
    tokens.carat,
    tokens.metal,
  ].filter(Boolean);
  const cleanName = slots.length ? slots.join(" · ") : stem || raw;

  return { cleanName, tokens };
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* ─────────────────────────── Suggestion model ──────────────────────────── */

export type Confidence = "high" | "medium" | "low";

export type SuggestPart<T> = { value: T; confidence: Confidence; reasons: string[] };

export type FilingSuggestion = {
  /** Proposed clean filename. */
  name: string;
  contact?: SuggestPart<{ id: number | string | null; name: string }>;
  piece?: SuggestPart<{ id: string; name: string }>;
  inquiry?: SuggestPart<{ id: string; title: string }>;
  /** Overall confidence (the contact match dominates). */
  overall: Confidence;
};

// Loose input shapes — the real contacts/pieces/inquiries are variably-typed
// (contactsData is any[]; pieces + deals are rich). Read defensively.
export type SuggestContact = {
  id?: number | string | null;
  name?: string;
  // Real contact rows store handles in MANY shapes — a plain string, an array of
  // strings, an array of { value | address | number } objects (iCloud import), and
  // editor-managed extras in additionalEmails[].address / additionalPhones[].number.
  // All are read defensively (non-strings ignored) — see contactHandles.
  email?: unknown;
  emails?: unknown;
  phone?: unknown;
  mobile?: unknown;
  wa?: unknown;
  whatsapp?: unknown;
  tel?: unknown;
  additionalEmails?: unknown;
  additionalPhones?: unknown;
};
export type SuggestPiece = {
  id: string;
  name: string;
  category?: string;
  source?: { customerName?: string; customerId?: string | number };
};
export type SuggestInquiry = {
  id: string;
  title?: string;
  contactName?: string;
  contactId?: number | string;
  /** Entity the inquiry books to — used to avoid suggesting a cross-book thread.
      The caller should ALSO pre-filter to "linkable" inquiries (open stage, no
      work order) so the suggestion never offers what the picker would exclude. */
  entity?: string;
};

export type SuggestCtx = {
  contacts: SuggestContact[];
  pieces: SuggestPiece[];
  inquiries: SuggestInquiry[];
};

/* ─────────────────────────── Matchers ─────────────────────────── */

const digits = (s: string) => s.replace(/\D+/g, "");
const normEmail = (s: string) => s.trim().toLowerCase();

/** Pull a usable string out of a handle entry that may be a string OR an object
    ({ value | address | number | email | phone }) — iCloud/editor shapes. */
function handleStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["value", "address", "number", "email", "phone"]) {
      if (typeof o[k] === "string") return o[k] as string;
    }
  }
  return "";
}
/** Flatten any string | array | object-array handle field into strings. */
function handleList(...fields: unknown[]): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (Array.isArray(f)) for (const x of f) out.push(handleStr(x));
    else out.push(handleStr(f));
  }
  return out.filter(Boolean);
}

function contactHandles(c: SuggestContact): { emails: string[]; phones: string[] } {
  const emails = handleList(c.email, c.emails, c.additionalEmails)
    .filter((e) => e.includes("@"))
    .map(normEmail);
  const phones = handleList(c.phone, c.mobile, c.wa, c.whatsapp, c.tel, c.additionalPhones)
    .map(digits)
    .filter((p) => p.length >= 8);
  return { emails, phones };
}

/** Match the file's RAW sender handle (email / phone) to a contact — the
    strongest signal for a tray file (the file came from this person). */
function matchBySender(item: InboundFileItem, contacts: SuggestContact[]): SuggestPart<{ id: number | string | null; name: string }> | undefined {
  const handle = (item.senderHandle ?? "").trim();
  if (!handle) return undefined;
  const isEmail = handle.includes("@");
  const h = isEmail ? normEmail(handle) : digits(handle);
  if (!h || (!isEmail && h.length < 8)) return undefined;
  // Match phones on the last 8 SIGNIFICANT digits — so an international handle
  // (+32 478…) matches the same number stored nationally (0478…), where the trunk
  // 0 + country code differ. Mirrors the line-match in src/data/phone-lines.ts.
  const tail = (d: string) => d.slice(-8);

  // Collect ALL contacts that carry this handle. A shared handle (info@ inbox, a
  // switchboard number, or duplicate contacts) matches >1 — that's AMBIGUOUS, not a
  // confident identity, so we refuse to guess rather than pre-fill the wrong client.
  const matched: SuggestContact[] = [];
  for (const c of contacts) {
    if (!c?.name) continue;
    const { emails, phones } = contactHandles(c);
    if (isEmail ? emails.includes(h) : phones.some((p) => p.length >= 8 && tail(p) === tail(h))) {
      matched.push(c);
    }
  }
  const distinct = new Map(matched.map((c) => [String(c.id ?? c.name), c]));
  if (distinct.size !== 1) return undefined; // 0 = no match; >1 = ambiguous shared handle
  const c = [...distinct.values()][0];
  return {
    value: { id: c.id ?? null, name: c.name as string },
    confidence: "high",
    reasons: [`sender ${isEmail ? "email" : "number"} matches ${c.name}`],
  };
}

/** Match the sender NAME (or filename words) to a contact name. */
function matchByName(
  item: InboundFileItem,
  tokens: FileTokens,
  contacts: SuggestContact[],
): SuggestPart<{ id: number | string | null; name: string }> | undefined {
  const named = contacts.filter((c) => typeof c?.name === "string" && c.name.length > 1);
  const senderName = (item.senderName ?? "").trim().toLowerCase();

  // 1. Exact-ish sender name → contact name.
  if (senderName) {
    const exact = named.find((c) => (c.name as string).toLowerCase() === senderName);
    if (exact) {
      return { value: { id: exact.id ?? null, name: exact.name as string }, confidence: "high", reasons: [`sender name matches ${exact.name}`] };
    }
    const partial = named.find((c) => {
      const n = (c.name as string).toLowerCase();
      return n.includes(senderName) || senderName.includes(n);
    });
    if (partial) {
      return { value: { id: partial.id ?? null, name: partial.name as string }, confidence: "medium", reasons: [`sender name ~ ${partial.name}`] };
    }
  }

  // 2. A filename word matches a contact's name token (e.g. "Peter - …").
  const fileWords = new Set(tokens.words);
  for (const c of named) {
    const nameTokens = (c.name as string).toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
    if (nameTokens.some((t) => fileWords.has(t))) {
      return { value: { id: c.id ?? null, name: c.name as string }, confidence: "low", reasons: [`filename mentions “${c.name}”`] };
    }
  }
  return undefined;
}

function matchPiece(
  tokens: FileTokens,
  contactName: string | null,
  pieces: SuggestPiece[],
): SuggestPart<{ id: string; name: string }> | undefined {
  if (!pieces.length || tokens.isComponent) return undefined;
  let best: { piece: SuggestPiece; score: number; reasons: string[] } | null = null;

  const cn = contactName?.toLowerCase() ?? null;
  for (const p of pieces) {
    const owner = p.source?.customerName?.toLowerCase();
    // A piece that is explicitly on a DIFFERENT client's record is not this file's
    // piece — never suggest it (cross-client mis-attribution). Pieces with no owner
    // are still eligible.
    if (cn && owner && owner !== cn) continue;

    let score = 0;
    const reasons: string[] = [];
    const pname = (p.name ?? "").toLowerCase();

    // model id appears in the piece name → strong, specific
    if (tokens.modelId && pname.includes(tokens.modelId.toLowerCase())) {
      score += 50;
      reasons.push(`model ${tokens.modelId} matches “${p.name}”`);
    }
    // descriptive word overlap with the piece name (≥2 real words)
    const overlap = tokens.words.filter((w) => pname.includes(w)).length;
    if (overlap >= 2) {
      score += 10 + overlap * 4;
      reasons.push(`name overlaps “${p.name}”`);
    }
    // category match — a weak signal on its own (every ring matches every ring),
    // so it only ADDS to a real match, never makes one.
    if (score > 0 && tokens.pieceType && p.category && p.category.toLowerCase() === tokens.pieceType.toLowerCase()) {
      score += 10;
      reasons.push(`${tokens.pieceType.toLowerCase()} matches type`);
    }
    // belongs to the matched client → boost
    if (cn && owner && owner === cn) {
      score += 20;
      reasons.push(`on ${contactName}'s record`);
    }
    if (score > 0 && (!best || score > best.score)) best = { piece: p, score, reasons };
  }
  // Only surface a piece at medium+ confidence — a weak category-only guess
  // mis-attributes more than it helps (exact-piece matching is genuinely hard;
  // see the filename study). Below threshold → let the operator pick.
  if (!best || best.score < 25) return undefined;
  const confidence: Confidence = best.score >= 50 ? "high" : "medium";
  return { value: { id: best.piece.id, name: best.piece.name }, confidence, reasons: best.reasons };
}

function matchInquiry(
  tokens: FileTokens,
  contact: { id: number | string | null; name: string } | undefined,
  entity: string,
  inquiries: SuggestInquiry[],
): SuggestPart<{ id: string; title: string }> | undefined {
  if (!contact || !inquiries.length) return undefined;
  // This client's inquiries, in the SAME book as the file — never suggest someone
  // else's thread or a cross-entity one. (The caller pre-filters to open/linkable.)
  const theirs = inquiries.filter(
    (d) =>
      (!d.entity || !entity || d.entity === entity) &&
      ((contact.id != null && d.contactId != null && String(d.contactId) === String(contact.id)) ||
        (d.contactName && d.contactName.toLowerCase() === contact.name.toLowerCase())),
  );
  if (!theirs.length) return undefined;
  // Prefer one whose title shares the piece-type / a descriptive word.
  const scored = theirs
    .map((d) => {
      const title = (d.title ?? "").toLowerCase();
      let s = 0;
      if (tokens.pieceType && title.includes(tokens.pieceType.toLowerCase())) s += 3;
      s += tokens.words.filter((w) => title.includes(w)).length;
      return { d, s };
    })
    .sort((a, b) => b.s - a.s);
  const top = scored[0];
  if (theirs.length === 1) {
    return { value: { id: top.d.id, title: top.d.title ?? top.d.id }, confidence: "medium", reasons: [`${contact.name}'s only open inquiry`] };
  }
  if (top.s > 0) {
    return { value: { id: top.d.id, title: top.d.title ?? top.d.id }, confidence: "low", reasons: [`matches ${contact.name}'s inquiry “${top.d.title}”`] };
  }
  return undefined;
}

/** The Stage-4 entry point: propose name + client + piece + inquiry for a tray
    item. Pure; pre-fills the FilingDrawer. Never files. */
export function suggestFiling(item: InboundFileItem, ctx: SuggestCtx): FilingSuggestion {
  const { cleanName, tokens } = cleanFilename(item.file.filename);

  // Quarantined (non-jewelry: .lnk/.exe/.ini/…) — never auto-name or match a
  // catalog piece from software detritus. Only an exact sender-handle match (the
  // file genuinely came from this person) is allowed; name stays the raw filename.
  if (tokens.quarantined) {
    const senderContact = matchBySender(item, ctx.contacts);
    return {
      name: item.file.filename,
      contact: senderContact,
      overall: senderContact ? senderContact.confidence : "low",
    };
  }

  // Client: sender-handle (strongest) → sender-name → filename mention.
  const contact = matchBySender(item, ctx.contacts) ?? matchByName(item, tokens, ctx.contacts);
  const contactName = contact?.value.name ?? null;

  const piece = matchPiece(tokens, contactName, ctx.pieces);
  const inquiry = matchInquiry(tokens, contact?.value, item.entity, ctx.inquiries);

  // A client-prefixed name reads best in the tray ("Peter · Ring 20722 · 18Y").
  const name = contactName ? `${contactName} · ${cleanName}` : cleanName;

  // Overall = the contact confidence (the load-bearing suggestion).
  const overall: Confidence = contact ? contact.confidence : "low";

  return { name, contact, piece, inquiry, overall };
}

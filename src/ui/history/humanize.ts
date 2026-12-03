/* Humanizer — turns a raw record_history row into a plain-language sentence
 * with SPRKS vocabulary. A port of the OLD SPRKS ActivityLog helpers' spirit:
 * per-section renderers for the tables people look at most, and a generic
 * field-name fallback so an uncovered table still reads fine (never a raw
 * column name in the UI). Locked decision 15.
 *
 * Pure + client-safe: no data fetching, no side effects — takes a row, returns
 * display strings. The drawer/page render from these. Imports only the app's
 * pure number formatters so a captured amount reads "36.590", not raw "36590". */

import { formatNumber } from "../../lib/format/format";

export type HistoryAction =
  | "create"
  | "update"
  | "delete"
  | "truncate"
  | "view"
  | "print"
  | "export"
  | "download"
  | "send"
  | "search"
  | "sign_in"
  | "sign_out";

export type ActorClass = "user" | "ai" | "agent" | "worker" | "system";

export type HistoryRow = {
  id: number;
  at: string;
  tableName: string;
  rowPk: string;
  action: HistoryAction | string;
  actorClass: ActorClass | string;
  actorId: string | null;
  actorLabel: string;
  onBehalfOf: string | null;
  source: string;
  entity: string[];
  adminOnly: boolean;
  changedFields: string[] | null;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  intent: string | null;
  targetLabel: string | null;
  context: Record<string, unknown> | null;
  txid: number | null;
};

/* ─── Section identity ────────────────────────────────────────────────────
   Map a table name (or the settings:<cat> / app pseudo-tables) to a friendly
   SPRKS section label + a nav id for the "Open in …" deep link. Unknown
   tables prettify their own name rather than showing a raw identifier. */
export type SectionMeta = { label: string; navId: string | null };

const SECTION_MAP: Record<string, SectionMeta> = {
  contacts: { label: "Contacts", navId: "desk-contacts" },
  stones: { label: "Stock", navId: "br-singles" },
  documents: { label: "Documents", navId: "documents" },
  inquiries: { label: "Inquiries", navId: "desk-inquiries" },
  conversations: { label: "Inbox", navId: "desk-inbox" },
  messages: { label: "Inbox", navId: "desk-inbox" },
  profiles: { label: "Team", navId: null },
  team_users: { label: "Team", navId: null },
  personas: { label: "Personas", navId: null },
  stations: { label: "Stations", navId: null },
  roles: { label: "Roles", navId: null },
  policy_overrides: { label: "Policy", navId: null },
  pricing_overrides: { label: "Pricing", navId: null },
  integration_connections: { label: "Integrations", navId: null },
  ai_agents: { label: "AI agents", navId: null },
  app: { label: "App", navId: null },
};

export function sectionFor(tableName: string): SectionMeta {
  if (SECTION_MAP[tableName]) return SECTION_MAP[tableName];
  if (tableName.startsWith("settings:")) {
    const cat = tableName.slice("settings:".length);
    return { label: "Settings — " + prettyWord(cat), navId: null };
  }
  return { label: prettyWord(tableName), navId: null };
}

/* snake_or_kebab → Title-ish words ("price_usd" → "Price usd"). */
function prettyWord(raw: string): string {
  const s = raw.replace(/[_-]+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* Field labels people recognise; fall back to the prettified column name so an
   unmapped field still reads as words, never `snake_case`. */
const FIELD_LABELS: Record<string, string> = {
  price_usd: "price",
  price: "price",
  cost_basis: "cost",
  name: "name",
  full_name: "name",
  status: "status",
  stage: "stage",
  entity: "entity",
  ents: "entities",
  entity_access: "entity access",
  red_entities: "red-book access",
  role: "role",
  doc_no: "document number",
  total_amount: "total",
  title: "title",
  enabled: "enabled",
  paused: "paused",
  autonomy: "autonomy",
  deleted_at: "deletion",
  credentials: "credentials",
  data: "details",
  body: "contents",
  spec: "spec",
  kyc: "KYC",
};

/* Sub-key labels for the jsonb-blob leaves the capture-time sub-diff (and the
   client-side object-diff) surface as `data.<leaf>` fields. Plain SPRKS words;
   an unmapped leaf prettifies its camelCase rather than leaking `camelCase`. */
const SUBKEY_LABELS: Record<string, string> = {
  // documents.data
  totalAmount: "total",
  totalCurrency: "currency",
  amountNum: "amount",
  amountCurrency: "currency",
  subtotal: "subtotal",
  vatAmount: "VAT",
  vatRate: "VAT rate",
  vatRegime: "VAT regime",
  shippingCost: "shipping",
  exchangeRate: "FX rate",
  amountPaid: "paid",
  discountAmount: "discount",
  discountPct: "discount %",
  bankCharges: "bank charges",
  status: "status",
  uiStatus: "status",
  lifecycle: "stage",
  stage: "stage",
  stageProposal: "proposed stage",
  assignedTo: "assigned to",
  lineItems: "lines",
  items: "items",
  note: "note",
  notes: "notes",
  docNo: "number",
  serverDocNo: "number",
  docNoProvisional: "draft number",
  dueDate: "due date",
  contact: "contact",
  contactName: "contact",
  shippingAddress: "shipping address",
  billingAddress: "billing address",
  shipmentStatus: "shipment",
  arrivalStatus: "arrival",
  shipTracking: "tracking",
  shipMethod: "ship method",
  shipEta: "ETA",
  closedAt: "closed",
  committedAt: "committed",
  cancelledAt: "cancelled",
  voidedAt: "voided",
  voidReason: "void reason",
  direction: "direction",
  files: "files",
  priority: "priority",
  unread: "unread",
  tickets: "tickets",
  title: "title",
  kind: "type",
  type: "type",
  curatorReason: "reason",
  // contacts.data
  firstName: "first name",
  lastName: "last name",
  name: "name",
  email: "email",
  phone: "phone",
  vat: "VAT no.",
  registration: "registration",
  risk: "risk",
  trustTier: "trust tier",
  creditLim: "credit limit",
  creditUsed: "credit used",
  consignLim: "consignment limit",
  consignUsed: "consignment used",
  stars: "stars",
  flag: "flag",
  role: "role",
  language: "language",
  currency: "currency",
  terms: "terms",
  blocked: "blocked",
  archived: "archived",
  kyc: "KYC",
  // conversations.data
  state: "state",
  tags: "tags",
  // stones.data (short codes)
  ct: "carat",
  clar: "clarity",
  color: "colour",
  cut: "cut",
  make: "make",
  shape: "shape",
  pol: "polish",
  sym: "symmetry",
  loc: "location",
  own: "owner",
  lab: "lab",
  rap: "Rapaport",
  disc: "discount",
  total: "total",
};

/* snake / kebab / camelCase → plain lower-case words: "totalAmount" →
   "total amount", "ship_from_entity" → "ship from entity". Never raw camelCase. */
function prettyCamel(raw: string): string {
  const s = raw
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return s || raw;
}

export function subKeyLabel(leaf: string): string {
  return SUBKEY_LABELS[leaf] ?? prettyCamel(leaf);
}

export function fieldLabel(field: string): string {
  // Dotted `data.totalAmount` (sub-diff leaf) → the leaf's plain label.
  if (field.includes(".")) {
    return subKeyLabel(field.slice(field.lastIndexOf(".") + 1));
  }
  return FIELD_LABELS[field] ?? prettyWord(field);
}

/* ─── Action verbs (tinted by intent in the UI) ───────────────────────────── */
export type ActionTone = "created" | "edited" | "deleted" | "viewed" | "sent" | "neutral";

const ACTION_TONE: Record<string, ActionTone> = {
  create: "created",
  update: "edited",
  delete: "deleted",
  truncate: "deleted",
  view: "viewed",
  print: "viewed",
  export: "viewed",
  download: "viewed",
  search: "viewed",
  send: "sent",
  sign_in: "neutral",
  sign_out: "neutral",
};

export function actionTone(action: string): ActionTone {
  return ACTION_TONE[action] ?? "neutral";
}

const ACTION_VERB: Record<string, string> = {
  create: "created",
  update: "changed",
  delete: "deleted",
  truncate: "cleared all rows in",
  view: "opened",
  print: "printed",
  export: "exported",
  download: "downloaded",
  send: "sent",
  search: "searched",
  sign_in: "signed in",
  sign_out: "signed out",
};

/* ─── Value formatting ────────────────────────────────────────────────────── */
const REDACTED = "[redacted]";
/* Capture-time markers: `[more]` = a size-capped sub-diff had further changed
   fields not individually recorded (the migration's 4 KB / 50-key guard);
   `[omitted]` = legacy per-leaf omission. */
const MORE = "[more]";
const OMITTED = "[omitted]";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* Numbers render through the app's shared formatter (grouped thousands, comma
   decimals on the European default) so a captured amount reads "36.590", never
   raw "36590". Pure — bound to the default locale, no hook. */
function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return formatNumber(n, { maxDecimals: 4 });
}

function fmtValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (v === REDACTED) return "hidden";
  if (v === MORE) return "+ more changed";
  if (v === OMITTED) return "…";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return fmtNumber(v);
  if (typeof v === "string") {
    // Raw machine ids never surface in operator UI (law #3) — a uuid-valued
    // leaf reads as a plain "updated", not a hex string.
    if (UUID_RE.test(v)) return "updated";
    if (v.length > 60) return v.slice(0, 57) + "…";
    return v;
  }
  // A whole nested object or a long array (e.g. a `data` jsonb that holds the
  // record) is noise in a one-line summary — never dump raw JSON. Show a short
  // marker; the field label already says WHAT changed.
  if (Array.isArray(v)) {
    const joined = v.map((x) => fmtValue(x)).join(", ");
    return joined.length > 48 ? `${v.length} items` : joined || "none";
  }
  if (typeof v === "object") return "updated";
  try {
    const s = JSON.stringify(v);
    return s.length > 48 ? "updated" : s;
  } catch {
    return "updated";
  }
}

/* One before→after row for the expand table. `redacted` = both sides hidden
   (a secret column, or a legacy row captured before detail was recorded) — the
   expand panel shows an honest line instead of a "hidden → hidden" table. */
export type FieldChange = {
  field: string;
  label: string;
  before: string;
  after: string;
  redacted?: boolean;
};

/* Leaf keys that never count as a real change (mirror the SQL sub-diff). */
const NOISE_LEAF = new Set(["updatedat", "updated_at", "createdat", "created_at"]);
/* Secret-named leaves — value hidden even inside a client-side object-diff (the
   backstop for un-redacted full-object fields like conversations.data), so e.g.
   a nested `kyc` never leaks. Longer, unambiguous roots only — short 3-letter
   roots (pin/otp/dob/cvv) are omitted to avoid substring collisions like
   "shippingcost" (which contains "pin"). */
const SECRET_LEAF_RE =
  /(kyc|credential|password|passwd|secret|token|apikey|api_key|privatekey|private_key|passport|passphrase|iban|swift|sortcode|sort_code|routing|nationalid|national_id|taxid|tax_id|sourceoffunds|source_of_funds|dateofbirth|blockreason|block_reason)/i;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stableEq(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return a === b;
  }
}

/* Diff two objects into leaf FieldChanges (`<parent>.<leaf>`). Used when a
   changed field carries the FULL jsonb object on both sides (e.g.
   conversations.data, which the spine stores un-redacted) — so the UI can show
   real sub-fields for records that were never capture-time sub-diffed. */
function objectLeafChanges(
  parent: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): FieldChange[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: FieldChange[] = [];
  for (const k of keys) {
    if (NOISE_LEAF.has(k.toLowerCase())) continue;
    const ov = before[k];
    const nv = after[k];
    if (stableEq(ov, nv)) continue;
    const secret = SECRET_LEAF_RE.test(k);
    out.push({
      field: parent + "." + k,
      label: subKeyLabel(k),
      before: secret ? "hidden" : fmtValue(ov),
      after: secret ? "hidden" : fmtValue(nv),
      redacted: secret,
    });
  }
  return out;
}

export function fieldChanges(row: HistoryRow): FieldChange[] {
  const fields = row.changedFields ?? [];
  const out: FieldChange[] = [];
  for (const f of fields) {
    if (f === "updated_at" || f === "created_at") continue;
    const before = row.oldData ? row.oldData[f] : undefined;
    const after = row.newData ? row.newData[f] : undefined;
    // A full-object field on both sides (un-redacted jsonb blob) → expand into
    // its changed leaves rather than one opaque "details → updated" row.
    if (!f.includes(".") && isPlainObject(before) && isPlainObject(after)) {
      const leaves = objectLeafChanges(f, before, after);
      out.push(...leaves); // (no real leaf change → contributes nothing)
      continue;
    }
    const beforeS = fmtValue(before);
    const afterS = fmtValue(after);
    out.push({
      field: f,
      label: fieldLabel(f),
      before: beforeS,
      after: afterS,
      redacted: beforeS === "hidden" && afterS === "hidden",
    });
  }
  return out;
}

/* True when a row's only changes are hidden on both sides (secret column, or a
   legacy row captured before detail recording) — the expand panel then shows
   one honest line, never a useless "hidden → hidden" table. */
export function rowIsOpaque(row: HistoryRow): boolean {
  const c = fieldChanges(row);
  return c.length > 0 && c.every((x) => x.redacted);
}

/* ─── Transport-keyed targets (inbox lane) ────────────────────────────────
   Conversation/message records are keyed by transport, so the raw DB label
   reads "Conversation · whatsapp:aa:31613953731" / "… · email:aa:redacted@example.invalid".
   A transport key is a machine value (law #3) — humanize it to plain words:
   whatsapp → "WhatsApp +31 613 953 731", email → "Email · redacted@example.invalid". The
   entity/brand segment stays out of the label (it lives in its own chip).
   whatsapp + email are brand-keyed (channel:brand:handle); voice/livechat/
   sms/phone/instagram key by channel:handle. Mirrors src/lib/inbox/brandKey.ts. */
const TRANSPORT_NAME: Record<string, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  voice: "Voice",
  phone: "Phone",
  sms: "SMS",
  livechat: "Live chat",
  instagram: "Instagram",
};
const TRANSPORT_BRAND_KEYED = new Set(["whatsapp", "email"]);
const TRANSPORT_PHONEISH = new Set(["whatsapp", "voice", "phone", "sms"]);
const TRANSPORT_KEY_RE = /(whatsapp|email|voice|phone|sms|livechat|instagram):\S+/i;

/* "31613953731" → "+31 613 953 731" (group the digits from the right in 3s). */
function formatPhoneDisplay(raw: string): string {
  const digits = raw.replace(/\D+/g, "");
  if (digits.length < 5) return raw;
  const groups: string[] = [];
  for (let i = digits.length; i > 0; i -= 3) groups.unshift(digits.slice(Math.max(0, i - 3), i));
  return "+" + groups.join(" ");
}

/* Drop the brand segment from a brand-keyed channel; keep the full tail for the
   others (livechat's own handle is "livechat:<visitor>"). */
function transportHandle(channel: string, token: string): string {
  const parts = token.split(":");
  if (parts.length <= 2) return parts[1] ?? token;
  return TRANSPORT_BRAND_KEYED.has(channel) ? parts.slice(2).join(":") : parts.slice(1).join(":");
}

/* Humanize a transport key wherever it sits in a label; null if none present. */
export function humanizeTransportLabel(label: string): string | null {
  const m = TRANSPORT_KEY_RE.exec(label);
  if (!m) return null;
  const token = m[0];
  const channel = token.slice(0, token.indexOf(":")).toLowerCase();
  const name = TRANSPORT_NAME[channel];
  if (!name) return null;
  const handle = transportHandle(channel, token);
  if (TRANSPORT_PHONEISH.has(channel)) return `${name} ${formatPhoneDisplay(handle)}`;
  return `${name} · ${handle}`;
}

/* Rows captured before a table had a label template carry the DB fallback
   "<table_name> <pk>" — for uuid pks that reads as a raw machine id, which
   operator UI never shows. Render those as "a conversation" / "a message"
   instead; the deep link still resolves the exact record. */
const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}/i;
const SINGULAR_NOUN: Record<string, string> = {
  conversations: "a conversation",
  messages: "a message",
  /* The audit registry ships these two with an EMPTY label template
     (20260712091300_audit_registry_all.sql:242 + :244), so every real offer row
     fell through to the uuid fallback and read "a offer ledger" — a raw table
     name AND a broken article. Named here instead (the registry is locked). */
  offer_ledger: "an offer",
  offers: "an offer",
};

/* "a" / "an" — the fallback used to hard-code "a", so a vowel-initial noun read
   "a offer". Sound-based enough for the nouns a table name can produce. */
function withArticle(noun: string): string {
  return (/^[aeiou]/i.test(noun) ? "an " : "a ") + noun;
}

/* A table name is plural; the fallback noun is singular. A blunt trailing-"s"
   strip turned "audit entries" into "audit entrie" — handle the -ies/-es cases. */
function singularize(words: string): string {
  if (/ies$/.test(words)) return words.replace(/ies$/, "y");
  if (/(ch|sh|x|z|ss)es$/.test(words)) return words.replace(/es$/, "");
  if (/ss$/.test(words)) return words;
  return words.replace(/s$/, "");
}

/* Friendly, never-raw record label from the raw fields (shared by the row
   humanizer and the Dossier card, which has no full HistoryRow). */
export function targetLabelFor(
  tableName: string,
  rowPk: string,
  targetLabel: string | null,
): string {
  const section = sectionFor(tableName);
  if (targetLabel) {
    const transport = humanizeTransportLabel(targetLabel);
    if (transport) return transport;
  }
  const dbFallback =
    !!targetLabel &&
    targetLabel.startsWith(tableName + " ") &&
    UUIDISH.test(targetLabel.slice(tableName.length + 1));
  if (targetLabel && !dbFallback) return targetLabel;
  if (dbFallback || UUIDISH.test(rowPk)) {
    return (
      SINGULAR_NOUN[tableName] ??
      withArticle(singularize(prettyWord(tableName).toLowerCase()))
    );
  }
  return `${section.label} ${rowPk}`;
}

/* Offer rows carry no label template, but the row itself knows what was
   offered — build the sibling-shaped "Offer <ref>" from its own captured data
   rather than settling for the generic noun. */
const OFFER_TABLES = new Set(["offer_ledger", "offers"]);
function offerLabel(row: HistoryRow): string | null {
  if (!OFFER_TABLES.has(row.tableName)) return null;
  const d = (row.newData ?? row.oldData ?? null) as Record<string, unknown> | null;
  if (!d) return null;
  const ref = d.stone_cert ?? d.cert ?? d.stockno ?? d.legacy_id;
  if (typeof ref === "string" && ref.trim() && !UUIDISH.test(ref)) {
    return `Offer on ${ref.trim()}`;
  }
  return null;
}

/* Strip the page's OWN subject out of a row's object label (brief §1's biggest
   finding): on Myroslova's page every row repeated "Myroslova Mira Atelier"
   inside its own sentence. Never applied on the global feed — there the name is
   the only thing telling you whose row it is.

   THIS OPERATES ON FIELD BOUNDARIES, NOT ON SUBSTRINGS. The audit registry
   composes every label from template fields joined by " — "
   (`Inquiry {legacy_id} — {title}`, `Contact {name}`), so a whole segment that
   EQUALS the subject is the subject field, and dropping it removes a field, not
   prose. A title that merely CONTAINS the name ("Notes about Myroslova's
   atelier") is a single segment that is not equal to the subject, so it is left
   exactly as captured — blind string splitting used to rewrite it, which
   altered an audited record label.

   Callers must keep the untouched captured label reachable (the row renders it
   as the cell's title), so nothing the spine recorded is ever destroyed. */
const LABEL_FIELD_SEP = " — ";

export function stripSubjectFromLabel(label: string, subject?: string | null): string {
  const s = (subject ?? "").trim();
  /* Case-INSENSITIVE, like every comparison below it. A case-sensitive early
     exit here let a label captured in another casing ("Contact MYROSLOVA MIRA
     ATELIER") skip the whole function, so the subject's name stayed repeated on
     every row of its own page — the exact noise this exists to remove. */
  if (!s || !label.toLowerCase().includes(s.toLowerCase())) return label;
  const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  // Drop only the template fields that ARE the subject, whole and exact.
  const kept = label.split(LABEL_FIELD_SEP).filter((seg) => !eq(seg, s));
  let out = kept.join(LABEL_FIELD_SEP).trim();

  /* Single-field labels of the shape "<Type> <subject>" (the `Contact {name}`
     template): the remainder is one type word, so read it as "this contact"
     rather than the broken "edited Contact". Requires the head to be a single
     word — "Notes about <name>" keeps its head and is left alone. */
  if (kept.length === 1 && out.length > s.length && out.toLowerCase().endsWith(" " + s.toLowerCase())) {
    const head = out.slice(0, out.length - s.length - 1).trim();
    if (head && !head.includes(" ")) out = `this ${head.toLowerCase()}`;
  }

  // The label was nothing but the subject field(s).
  if (!out || eq(out, s)) out = "this record";
  return out.replace(/\s{2,}/g, " ").trim() || label;
}

export function friendlyTarget(
  row: HistoryRow,
  _section: SectionMeta,
  subjectName?: string | null,
): string {
  const base = offerLabel(row) ?? targetLabelFor(row.tableName, row.rowPk, row.targetLabel);
  return stripSubjectFromLabel(base, subjectName);
}

/* ─── The headline sentence ───────────────────────────────────────────────
   "<Actor> changed price 8 200 → 7 900 on Stone 5231". Per-section polish for
   the common single-field edits; a clean generic sentence otherwise. Actor is
   rendered separately (chip) — this returns the predicate. */
export function summarize(row: HistoryRow): string {
  const section = sectionFor(row.tableName);
  const target = friendlyTarget(row, section);
  const verb = ACTION_VERB[row.action] ?? row.action;

  if (row.action === "sign_in" || row.action === "sign_out") {
    return verb;
  }

  if (["view", "print", "export", "download", "send", "search"].includes(row.action)) {
    return `${verb} ${target}`;
  }

  if (row.action === "create") {
    return `created ${target}`;
  }

  if (row.action === "delete") {
    return `deleted ${target}`;
  }

  if (row.action === "truncate") {
    return `cleared all ${section.label.toLowerCase()} records`;
  }

  // update — describe the field change(s) in words.
  const changes = fieldChanges(row);
  if (changes.length === 1) {
    const c = changes[0];
    // Only show a "before → after" when both sides are short, meaningful, and
    // actually differ. Redacted ("hidden → hidden"), blob ("updated"), or
    // equal renders collapse to a clean "changed X on Y".
    const showBoth =
      c.before !== "—" && c.after !== "—" &&
      c.before !== c.after &&
      c.before !== "hidden" && c.after !== "hidden" &&
      c.before !== "updated" && c.after !== "updated";
    if (showBoth) {
      return `changed ${c.label} ${c.before} → ${c.after} on ${target}`;
    }
    return `changed ${c.label} on ${target}`;
  }
  if (changes.length > 1) {
    const names = changes.slice(0, 3).map((c) => c.label).join(", ");
    const more = changes.length > 3 ? ` +${changes.length - 3} more` : "";
    return `changed ${names}${more} on ${target}`;
  }
  return `changed ${target}`;
}

/* Actor presentation: initials for people, a glyph hint for machines, and an
   on-behalf-of tail. The drawer renders the avatar/icon from actorKind. */
export type ActorKind = "person" | "ai" | "agent" | "worker" | "system-app" | "outside";

export function actorKind(row: HistoryRow): ActorKind {
  if (row.actorClass === "user") return "person";
  if (row.actorClass === "ai") return "ai";
  if (row.actorClass === "agent") return "agent";
  if (row.actorClass === "worker") return "worker";
  if (row.actorClass === "system") {
    return row.source === "sql" ? "outside" : "system-app";
  }
  return "system-app";
}

/* A human display name for a row sentence / "last by" / on-behalf line. Some
   actor_labels are email addresses, not names (law #3 + brief seed note) — turn
   "redacted@example.invalid" → "Charlotte", "redacted@example.invalid" → "Jan Towni";
   a proper name ("Ife Obijiofor") passes through unchanged. Never a raw email. */
export function humanActorName(label: string | null | undefined): string {
  const raw = (label ?? "").trim();
  if (!raw) return "Someone";
  if (!raw.includes("@")) return raw;
  const local = raw.split("@")[0];
  const words = local.split(/[._+-]+/).filter(Boolean);
  if (words.length === 0) return raw;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export function actorDisplay(row: HistoryRow): string {
  if (row.onBehalfOf) {
    return `${row.actorLabel}, for ${row.onBehalfOf}`;
  }
  return row.actorLabel;
}

export function initialsOf(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

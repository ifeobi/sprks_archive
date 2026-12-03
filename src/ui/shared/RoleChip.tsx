"use client";

/* ═══ RoleChip — the ONE chip that says what a contact is to us ═══════════════
 *
 * Until now four independent systems rendered a contact's standing or role, and
 * they disagreed about the same word. "Partner" was PINK in the conversation
 * context panel, GREY on the contact capability chips and EMERALD on the thread
 * header — three colours for one relationship, sometimes two of them on screen
 * at once. Colour is the fastest thing an operator reads; when the same word
 * changes colour by surface, the colour stops meaning anything and gets ignored,
 * which is how a real signal dies (briefs/live-attention-band.md D1).
 *
 * SO: one tone per meaning, decided here and nowhere else.
 *   partner   emerald   — a standing relationship, the "active / good" semantic
 *                         the whole app already gives emerald. (Was pink here,
 *                         grey there.)
 *   dealer    emerald   — trades with us on the same footing
 *   client    blue      — buys from us
 *   consumer  blue      — buys from us, retail
 *   supplier  amber     — we depend on them, so a supplier reads as a thing to
 *                         watch, not a thing that is fine
 *   agent     slate     — acts for someone else (buying / selling / referrer)
 *   jeweler   gray      — a trade counterpart with no standing of its own
 *   internal  gray      — us
 *   lab       cyan      — a measuring third party
 *   logistics orange    — movement
 *   neutral   gray      — anything unrecognised, rendered plainly rather than
 *                         guessed into a colour that would mean something
 *
 * Tailwind classes, not hex, so the dark-mode variable flip reaches them — the
 * house rule (globals.css redefines the gray/color vars inside `.dark`; a hex
 * literal stays light forever, which is what the old CAPABILITY_COLORS map did).
 *
 * ONE CHIP PER HEADER. A conversation header shows the RELATIONSHIP standing or
 * the job role, never both: two chips on one line was the visible symptom of the
 * four maps, and the standing is the one that changes how the thread is treated.
 */

/** The canonical tones. Adding a meaning means adding it HERE, once. */
export type RoleTone =
  | "partner"
  | "client"
  | "supplier"
  | "agent"
  | "internal"
  | "lab"
  | "logistics"
  | "neutral";

const TONE_CLASS: Record<RoleTone, string> = {
  partner: "bg-emerald-50 text-emerald-700 border-emerald-200",
  client: "bg-blue-50 text-blue-700 border-blue-200",
  supplier: "bg-amber-50 text-amber-700 border-amber-200",
  agent: "bg-slate-50 text-slate-600 border-slate-200",
  internal: "bg-gray-50 text-gray-600 border-gray-200",
  lab: "bg-cyan-50 text-cyan-700 border-cyan-200",
  logistics: "bg-orange-50 text-orange-700 border-orange-200",
  neutral: "bg-gray-50 text-gray-700 border-gray-200",
};

/** Just the text colour — for a caller that draws its own container (a filter
 *  dot beside a count, say) and only needs the hue. */
const TONE_TEXT_CLASS: Record<RoleTone, string> = {
  partner: "text-emerald-600",
  client: "text-blue-600",
  supplier: "text-amber-600",
  agent: "text-slate-500",
  internal: "text-gray-500",
  lab: "text-cyan-600",
  logistics: "text-orange-600",
  neutral: "text-gray-500",
};

/** Every spelling the app actually stores, mapped to its ONE meaning. Free-text
 *  contact roles ("Dealer", "Jeweler"), capability ids ("buying-agent"), and the
 *  standing words all land here.
 *
 *  An unrecognised word resolves to `neutral` — a plain grey chip that still
 *  shows the word. Never a guessed colour, and never a dropped chip: the label
 *  is real data even when its tone is not known. */
const TONE_BY_TOKEN: Record<string, RoleTone> = {
  partner: "partner",
  dealer: "partner",
  client: "client",
  consumer: "client",
  customer: "client",
  buyer: "client",
  supplier: "supplier",
  vendor: "supplier",
  agent: "agent",
  "buying-agent": "agent",
  "selling-agent": "agent",
  "buying agent": "agent",
  "selling agent": "agent",
  referrer: "agent",
  broker: "agent",
  internal: "internal",
  team: "internal",
  staff: "internal",
  jeweler: "neutral",
  jeweller: "neutral",
  lab: "lab",
  logistics: "logistics",
  other: "neutral",
};

/** The tone for a stored role / capability / standing word, however it is
 *  cased or spaced. */
export function roleTone(token: string | null | undefined): RoleTone {
  const key = (token ?? "").trim().toLowerCase();
  if (key === "") return "neutral";
  return TONE_BY_TOKEN[key] ?? "neutral";
}

/** The chip's text colour on its own — for callers drawing their own shape. */
export function roleToneTextClass(token: string | null | undefined): string {
  return TONE_TEXT_CLASS[roleTone(token)];
}

export function RoleChip({
  label,
  /** The stored word this chip is about. Defaults to the label, which is right
   *  whenever the label IS the word ("Partner", "Supplier"). Pass it explicitly
   *  when the label is a prettified form of a different token
   *  ("Buying agent" ← `buying-agent`). */
  token,
  size = "md",
  title,
  className = "",
}: {
  label: string;
  token?: string | null;
  /** `sm` matches the dense chip rows (9px); `md` the cards (10px). */
  size?: "sm" | "md";
  title?: string;
  className?: string;
}) {
  if (!label) return null;
  const tone = roleTone(token ?? label);
  const sizeCls =
    size === "sm" ? "text-[9px] px-1.5 py-[1px]" : "text-[10px] px-1.5 py-0.5";
  return (
    <span
      className={`inline-flex items-center rounded border font-semibold whitespace-nowrap leading-none ${sizeCls} ${TONE_CLASS[tone]} ${className}`}
      title={title}
    >
      {label}
    </span>
  );
}

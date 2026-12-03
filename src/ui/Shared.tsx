import { useState, type ReactNode } from "react";
import {
  allEntityNames,
  entityIconBgClass,
  entityNames,
  statusTones,
  BRAND_COLORS,
  ENTITY_META,
  isEntityOptionVisible,
  type AllEntityId,
  type Brand,
  type EntityId,
  type StatusTone,
} from "@/ui/tokens";
import { EntityGroupChip, type EntityGroupOption } from "@/ui/shared/EntityGroupChip";
import {
  matchedSecondaryEmail,
  secondaryEmailTitle,
  isSharedInbox,
  sharedInboxTitle,
} from "@/lib/contactMatchDisplay";

/* ═══ SHARED COMPONENTS — Pill, KPI, StatusBar, EntityBadge, StatusStripe, EntityIconBg, Toggle, EntityFilter, EmptyState, FilterChip ═══ */
/* Extracted from prototype. Styling preserved exactly as-is where legacy,
   new primitives added per status-indicators-unification brief (2026-04-15). */

/* ═══ Pill — tone palette ═══
   LEGACY tones (keep working — many existing call sites):
     "green"  = emerald (historical misnomer — kept for backward compat)
     "orange" = amber (historical misnomer — kept for backward compat)
     "red", "blue", "gray"  = their literal colors

   NEW tones (added by the unification brief):
     "softOrange" = #fb923c — soft hold / reserved / pro forma / memo out
     "teal"       = #14b8a6 — Carats VRT / DMDX virtual stock
     "darkGray"   = #374151 — Carats INC / broken-lost-stolen
*/
export type PillTone =
  | "green"
  | "orange"
  | "red"
  | "blue"
  | "gray"
  | "softOrange"
  | "teal"
  | "darkGray";

export function Pill({ t, children }: { t?: PillTone; children: ReactNode }) {
  const m: Record<PillTone, string> = {
    green:      "bg-emerald-50 text-emerald-700",
    orange:     "bg-amber-50 text-amber-700",
    red:        "bg-red-50 text-red-700",
    blue:       "bg-blue-50 text-blue-800",
    gray:       "bg-gray-100 text-gray-500",
    softOrange: "bg-orange-50 text-orange-700",
    teal:       "bg-teal-50 text-teal-700",
    darkGray:   "bg-gray-200 text-gray-700",
  };
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium ${t ? m[t] : m.gray}`}>
      {children}
    </span>
  );
}

/* ═══ IdentityMark — neutral identity avatar + optional entity dot ═══
   De-slop color law (2026-07-07/08): identity NEVER earns a color wash.
   Every brand/person/operator initial-mark renders as ONE neutral gray
   circle/square; entity identity survives ONLY as the small solid dot
   (BRAND_COLORS). Use this for every identity chip/avatar going forward;
   section passes migrate the old pastel call sites into it bucket-by-
   bucket (never blind-swap a REAL status pill into this — see the
   rollout brief §3 safety rule). */
export function IdentityMark({
  initials,
  brand,
  size = 24,
  rounded = "rounded-full",
  title,
  className = "",
}: {
  initials: ReactNode;
  /** Optional brand dot — the ONE surviving identity hue, dot only. */
  brand?: Brand | null;
  size?: number;
  rounded?: string;
  title?: string;
  className?: string;
}) {
  return (
    <span className={`relative inline-flex shrink-0 ${className}`} title={title}>
      <span
        className={`inline-flex items-center justify-center bg-gray-100 text-gray-600 font-semibold ${rounded}`}
        style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}
      >
        {initials}
      </span>
      {brand && (
        <span
          className="absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ring-1 ring-white"
          style={{ background: BRAND_COLORS[brand] }}
          aria-hidden="true"
        />
      )}
    </span>
  );
}

/* ═══ StatusChip — actionable status, squarish ═══
   The de-slop status chip: color ONLY when the tone carries action
   (emerald ok/paid, amber attention, orange soft-hold, red critical);
   done/idle stays quiet gray. Takes the canonical StatusTone so a
   section can't invent its own mapping. Squarish 4px radius per Ben's
   locked chip taste — never rounded-full. New call sites use this;
   legacy Pill stays untouched until its consumers are reclassified. */
export function StatusChip({
  tone,
  children,
  title,
  className = "",
}: {
  tone: StatusTone;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  const m: Record<StatusTone, string> = {
    emerald:  "bg-emerald-50 text-emerald-700",
    amber:    "bg-amber-50 text-amber-700",
    orange:   "bg-orange-50 text-orange-700",
    red:      "bg-red-50 text-red-700",
    gray:     "bg-gray-100 text-gray-500",
    incident: "bg-gray-200 text-gray-700",
    virtual:  "bg-teal-50 text-teal-700",
  };
  return (
    <span
      title={title}
      className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${m[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/* Map a canonical StatusTone to a legacy PillTone so existing Pill call
   sites can accept status tones without renaming. */
export function statusToneToPillTone(tone: StatusTone): PillTone {
  switch (tone) {
    case "emerald":  return "green";
    case "amber":    return "orange";
    case "orange":   return "softOrange";
    case "red":      return "red";
    case "gray":     return "gray";
    case "incident": return "darkGray";
    case "virtual":  return "teal";
  }
}

/* ═══ SecondaryEmailTag — clarity tag for a secondary-email reconcile match ═══
   Migration 0168 made a contact's SECONDARY emails reconcile-matchable, so an
   inbound message from a known person's non-primary address now tiers as an exact
   ('email_exact') match. Reconcile cards still show the contact's PRIMARY email, so
   the reason and the visible email can disagree and look like a mistake. Drop this
   beside the reason on any reconcile surface: it renders a small amber "secondary
   email" note (with the matched address in its tooltip) ONLY when the hit landed on
   a secondary address, and nothing at all for an ordinary primary-email match. The
   decision + wording live in contactMatchDisplay so every surface stays in sync. */
export function SecondaryEmailTag({
  matchReason,
  senderHandle,
  contactEmail,
  className = "",
}: {
  matchReason: string | null | undefined;
  /** The inbound sender handle — the address that actually matched. */
  senderHandle: string | null | undefined;
  /** The contact's primary / on-card email (what the surface displays). */
  contactEmail: string | null | undefined;
  className?: string;
}) {
  const matched = matchedSecondaryEmail({ matchReason, senderHandle, contactEmail });
  if (!matched) return null;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10px] text-amber-600 whitespace-nowrap ${className}`}
      title={secondaryEmailTitle(matched)}
    >
      <span aria-hidden="true">✦</span> secondary email
    </span>
  );
}

/* ═══ SharedInboxTag — clarity tag for a shared-mailbox / switchboard sender ═══
   Migrations 0169/0170: an address or number owned by >4 contacts (info@, a
   switchboard, a family gmail) is a shared line — the matcher deliberately won't
   auto-link it to one person, so it falls out of the confident lane. Drop this
   beside such a sender on any reconcile surface: it renders a small amber "shared
   inbox" note (the owner count in its tooltip) ONLY when the count crosses the
   shared-line threshold, and nothing otherwise. `owners` is `senderSharedOwners`
   from the reconcile queue, or contact_handle_owner_count for the banner. */
export function SharedInboxTag({
  owners,
  className = "",
}: {
  owners: number | null | undefined;
  className?: string;
}) {
  if (!isSharedInbox(owners)) return null;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10px] text-amber-600 whitespace-nowrap ${className}`}
      title={sharedInboxTitle(owners as number)}
    >
      <span aria-hidden="true">⚑</span> shared inbox
    </span>
  );
}

/* ═══ StatusStripe — the 3px left-edge status indicator ═══
   The primary urgency signal for any row in SPRKS. Rendered as a flex
   child inside a row container. Width is exactly 3px, height stretches
   to match the row. Pass `tone={null}` to render no stripe (row content
   sits flush).

   Width was originally 4px and shrunk to 3px (~75%) for a slimmer profile
   while staying legible — see the 2026-04-15 stripe-width reduction.

   Dark mode: the hex values in statusTones are NOT inverted by globals.css
   because they're inline styles — intentional, so stripes are equally
   loud in both modes (that's what "status at a glance" needs). */
export function StatusStripe({ tone }: { tone: StatusTone | null }) {
  if (!tone) return null;
  return (
    <div
      className="self-stretch shrink-0 rounded-l-sm"
      style={{ width: 2, backgroundColor: statusTones[tone] }}
      aria-hidden="true"
    />
  );
}

/* ═══ EntityIconBg — entity-colored background tint for a leading icon ═══
   Wraps a row's leading icon or avatar in a rounded square with a subtle
   Tailwind 100-level background tint in the entity's color. Replaces
   the old entity-colored left-edge stripe on cross-entity Desk lists.

   Dark mode: 100-level accent tints auto-invert to low-opacity overlays
   via the CSS variable inversion in globals.css — no dark: variants
   needed. */
export function EntityIconBg({
  entity,
  size = 32,
  rounded = "rounded-md",
  children,
}: {
  entity: AllEntityId | null;
  size?: number;
  rounded?: string;
  children: ReactNode;
}) {
  const cls = entity ? entityIconBgClass[entity] : "bg-gray-100 text-gray-500";
  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 ${rounded} ${cls}`}
      style={{ width: size, height: size }}
    >
      {children}
    </div>
  );
}

/* EntityBadge — short entity code (BR/OJ/GD/AA/AJ) */
export function EntityBadge({ id }: { id: EntityId | AllEntityId | string }) {
  const e = allEntityNames[id as AllEntityId] ?? entityNames[id as EntityId];
  if (!e) return null;
  return <span className="text-[11px] text-gray-400">{e.s}</span>;
}

/* KPI card — label, value, change indicator */
export function KPI({
  l,
  v,
  ch,
  up,
}: {
  l: ReactNode;
  v: ReactNode;
  ch?: ReactNode;
  up?: boolean;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{l}</div>
      <div className="text-xl font-bold mt-1.5">{v}</div>
      {ch && (
        <div
          className={`text-[11px] mt-1 ${
            up === true ? "text-emerald-500" : up === false ? "text-red-500" : "text-gray-400"
          }`}
        >
          {ch}
        </div>
      )}
    </div>
  );
}

/* KpiBlank — honest placeholder for a metric whose live source isn't wired
   yet. Shows an em-dash instead of a fabricated figure, with a muted reason
   line. Cockpit uses this (honest-blanks, 2026-07-20) so the money command-post
   never renders April seed data as if it were live — per CLAUDE.md rule 9
   (never ship a mock-up; an unwired surface must say what it's waiting on). */
export function KpiBlank({
  l,
  reason = "connecting to your books",
}: {
  l: ReactNode;
  reason?: string;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{l}</div>
      <div className="text-xl font-bold mt-1.5 text-gray-300 tabular-nums">—</div>
      <div className="text-[11px] mt-1 text-gray-400">{reason}</div>
    </div>
  );
}

/* StatusBar — segmented progress (done / active / pending) */
export function StatusBar({ d, t }: { d: number; t: number }) {
  return (
    <div className="flex gap-0.5 h-1.5 rounded-full overflow-hidden">
      {Array.from({ length: t }, (_, i) => (
        <div
          key={i}
          className={`flex-1 rounded-sm ${
            i < d ? "bg-emerald-400" : i === d ? "bg-amber-400" : "bg-gray-200"
          }`}
        />
      ))}
    </div>
  );
}

/* Toggle — universal on/off switch, two sizes.
   Default (settings rows):  w-8 h-[18px], dot w-3.5 h-3.5
   Small (table cells):      w-7 h-3.5,    dot w-2.5 h-2.5 */
export function Toggle({
  value,
  onChange,
  small = false,
}: {
  value: boolean;
  onChange: () => void;
  small?: boolean;
}) {
  return (
    <button
      onClick={onChange}
      className={
        "rounded-full transition-colors relative shrink-0 " +
        (small ? "w-7 h-3.5 " : "w-8 h-[18px] ") +
        (value ? "bg-emerald-500" : "bg-gray-200")
      }
    >
      <span
        className={
          "absolute rounded-full bg-white shadow-sm transition-all " +
          (small
            ? "w-2.5 h-2.5 top-[2px] " + (value ? "left-[14px]" : "left-[2px]")
            : "w-3.5 h-3.5 top-[2px] " + (value ? "left-[16px]" : "left-[2px]"))
        }
      />
    </button>
  );
}

/* EntityFilter — row of entity-scoped filter buttons (All/BR/OJ/GD/Sites/etc.).
   Chips render `label` (short code like "BR") and use `title` (full brand
   name like "SampleTradingCo") for hover tooltip + a11y.

   Hierarchy (2026-06-20; reworked 2026-06-24 to four chips). The row mirrors
   the app sidebar: BR · OJ · GD · Sites. Ids fold into a dropdown per
   ENTITY_META.navParent: "oj" → the OJ chip (Ateliers AA, Auctions AU),
   "sites" → a VIRTUAL Sites chip (the storefront websites Ajediam.com,
   Hartenstein-diamonds.com, RealGems.com, Antwerp-Diamonds.com, Vheny.com).
   Each dropdown opens with an "All …" row. Grouping is DERIVED here from the
   model keyed off the option ids, so a caller can't disable it by mapping its
   options down to {id,label}. Callers that pass only legal entities
   (Reconciliation, GdInventory) hit the flat path, untouched.

   Selection contract is unchanged — one id in `value`, one id out via
   `onChange`. Both "All OJ" and "All sites" select "oj" (every site rolls up to
   SampleJewelryCo), so a single value can't say which chip the user is "in". We hold
   a presentational `activeGroup` to break that tie for the highlight only; it
   never changes the scope id and resets to OJ on reload (all-sites == all-OJ,
   so OJ is the honest default). */
type EntityFilterOption = EntityGroupOption;

/* The virtual Sites group id (no entity of its own; "All sites" → "oj"). */
const SITES_GROUP_ID = "sites";

/* Which switcher chip owns a value, ignoring the shared "oj" tie. aa/au → OJ;
   the storefront sites → Sites; br/gd/all/oj → handled by activeChipFor. */
function chipGroupOfValue(value: string): "oj" | "sites" | null {
  const np = ENTITY_META[value as AllEntityId]?.navParent;
  if (np === "oj") return "oj";
  if (np === SITES_GROUP_ID) return "sites";
  return null;
}

/* The live chip. "oj" is shared by "All OJ" and "All sites", so a remembered
   activeGroup decides it; every other id is unambiguous from its own group. */
function activeChipFor(value: string, activeGroup: null | "oj" | "sites"): "oj" | "sites" | null {
  if (value === "oj") return activeGroup === "sites" ? "sites" : "oj";
  return chipGroupOfValue(value);
}
type EntityFilterProps = {
  options: EntityFilterOption[];
  value: string;
  onChange: (id: string) => void;
  /* Access filter (2026-06-20): the AllEntityIds the operator may see on THIS
     screen. When set, out-of-scope entities/brands are hidden; sentinels
     ("all"/"internal") always show; undefined = show all. Pass each screen's
     OWN scope (Inbox = entityScope; Inquiries/Contacts = restricted-rule
     entities, else undefined) — never borrow another screen's. UI convenience
     only; RLS is the real boundary. Callers also clamp the persisted `value`
     (clampEntityFilter) so a hidden scope can't filter a screen to empty. */
  allowedIds?: readonly string[];
};

function EntityChipButton({
  opt,
  active,
  onClick,
}: {
  opt: EntityFilterOption;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={opt.title ?? opt.label}
      aria-label={opt.title ?? opt.label}
      className={`inline-flex items-center justify-center h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors ${
        active ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"
      }`}
    >
      {opt.label}
    </button>
  );
}

export function EntityFilter({ options, value, onChange, allowedIds }: EntityFilterProps) {
  /* Presentational only — which chip is "active" when the value is the shared
     "oj" scope. Never feeds onChange. See the component header. */
  const [activeGroup, setActiveGroup] = useState<null | "oj" | "sites">(null);

  /* Hide entities/brands the current operator can't see (access-aware UI). */
  const visible = allowedIds
    ? options.filter((o) => isEntityOptionVisible(o.id, allowedIds))
    : options;

  /* Derive each option's nav group from the model. A real-entity parent ("oj")
     only groups when the parent chip is ALSO present in this row; the virtual
     "sites" group is always valid (it has no entity option of its own). */
  const presentIds = new Set(visible.map((o) => o.id));
  const parentOf = (id: string): string | null => {
    const pid = ENTITY_META[id as AllEntityId]?.navParent;
    if (!pid) return null;
    if (pid === SITES_GROUP_ID) return SITES_GROUP_ID;
    return presentIds.has(pid) ? pid : null;
  };

  const childrenByParent = new Map<string, EntityFilterOption[]>();
  for (const o of visible) {
    const pid = parentOf(o.id);
    if (pid) {
      const arr = childrenByParent.get(pid) ?? [];
      arr.push(o);
      childrenByParent.set(pid, arr);
    }
  }

  /* No grouping present → flat render, identical to the legacy row. */
  if (childrenByParent.size === 0) {
    return (
      <div className="flex items-center gap-1.5">
        {visible.map((e) => (
          <EntityChipButton key={e.id} opt={e} active={value === e.id} onClick={() => onChange(e.id)} />
        ))}
      </div>
    );
  }

  /* Grouped render — BR · OJ · GD · Sites. Top level is everything NOT absorbed
     into a group; the virtual Sites chip is appended after the legal entities. */
  const activeChip = activeChipFor(value, activeGroup);
  const ojChildren = childrenByParent.get("oj");
  /* The Brands chip (renamed from "Sites" 2026-07-06) lists the storefront
     brands. OJ's own business-unit brands — Ateliers + Auctions — stay under the
     OJ chip only (Ben 2026-07-06: not in Brands), so they are NOT folded here. */
  const siteChildren = childrenByParent.get(SITES_GROUP_ID);
  const topLevel = visible.filter((o) => !parentOf(o.id));

  const selectFlat = (id: string) => {
    setActiveGroup(id === "oj" ? "oj" : null);
    onChange(id);
  };

  return (
    <div className="flex items-center gap-1.5">
      {topLevel.map((e) => {
        if (e.id === "oj" && ojChildren && ojChildren.length > 0) {
          return (
            <EntityGroupChip
              key="oj"
              parentLabel={ENTITY_META.oj.short}
              allLabel="OJ All"
              allScopeId="oj"
              allTitle="All of SampleJewelryCo"
              childrenOpts={ojChildren}
              value={value}
              active={activeChip === "oj"}
              onChange={(id) => { setActiveGroup("oj"); onChange(id); }}
            />
          );
        }
        /* A top chip's own id may collide with the shared "oj" scope; keep it
           lit only when this chip — not Sites — owns the value. */
        const flatActive = e.id === "oj" ? activeChip === "oj" : value === e.id;
        return <EntityChipButton key={e.id} opt={e} active={flatActive} onClick={() => selectFlat(e.id)} />;
      })}
      {siteChildren && siteChildren.length > 0 && (
        <EntityGroupChip
          key="sites"
          parentLabel="Brands"
          allLabel="All brands"
          allScopeId="oj"
          allTitle="All SampleJewelryCo brands"
          childrenOpts={siteChildren}
          value={value}
          active={activeChip === "sites"}
          onChange={(id) => { setActiveGroup("sites"); onChange(id); }}
        />
      )}
    </div>
  );
}

/* EmptyState — placeholder when a filtered list returns zero results */
export function EmptyState({ title, message, action }: { title: string; message?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4">
      <div className="text-[12px] font-medium text-gray-400 mb-1">{title}</div>
      {message && <div className="text-[11px] text-gray-400">{message}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/* FilterChip — status/category toggle used in Findings, JewelsStock, Metals */
export function FilterChip({ label, active, onClick, count }: { label: string; active: boolean; onClick: () => void; count?: number }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center justify-center h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors ${
        active ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100 border border-gray-200"
      }`}
    >
      {label}
      {count !== undefined && (
        <span className={`ml-1 tabular-nums ${active ? "opacity-70" : "opacity-50"}`}>{count}</span>
      )}
    </button>
  );
}

/* ═══ TierChip — AI-draft approval tier indicator ═══
   One source of truth for the T1/T2 chip used on AI proposal cards
   (ProposalCard ActionBar, MessageBubble AIAgentBubble, CopilotRail
   DraftCard). Two variants:
     - Tier 1 (emerald) — translator, status_responder; auto-sends when
       the seller's trust dial is on for that agent.
     - Tier 2 (amber)   — stock matcher, quote composer, follow-up
       drafter, etc.; always requires human approval.

   `size` lets the CopilotRail rail use a tighter 8px variant while
   chat-stream bubbles use the regular 9px. `extraClass` lets callers
   append alignment utilities (e.g. `ml-auto`). 2026-04-19 inbox-
   refinement cleanup — before this the same class string was
   duplicated verbatim in three files. */
export function TierChip({
  tier,
  size = "md",
  extraClass = "",
}: {
  tier: "1" | "2";
  size?: "sm" | "md";
  extraClass?: string;
}) {
  const toneCls =
    tier === "1"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : "bg-amber-50 text-amber-700 border-amber-200";
  const sizeCls = size === "sm" ? "text-[8px] px-1" : "text-[9px] px-1.5";
  const hint =
    tier === "1"
      ? "Tier 1 · auto-sends when trust flags allow"
      : "Tier 2 · always requires approval";
  return (
    <span
      className={`font-bold uppercase tracking-wider py-[1px] rounded border leading-none ${sizeCls} ${toneCls} ${extraClass}`}
      title={hint}
    >
      {tier === "1" ? "T1 auto" : "T2 hold"}
    </span>
  );
}

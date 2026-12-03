/* ═══ Spotlight — shared types ═══
   Cross-module type contracts for the four pure Spotlight subsystems
   (insights / searchIndex / aiAnswer / help). Extracted verbatim from
   Spotlight.tsx 2026-06-17 (arch-spotlight-split) — the four subsystems
   were fused into the 2954-line client component; cracking them into
   sibling modules requires a shared type home so they can reference the
   same lightweight UI shapes without a circular dependency back through
   the React component.

   These are deliberately LIGHTWEIGHT views of the real data shapes — the
   underlying @/data/* seeds are richer, but Spotlight only reads a slice
   of each, so it casts the seed arrays to these narrow types for safe
   field access (`as TicketLite[]` etc.). Behaviour-preserving copy. */

/* ─── Lightweight data types for cross-module casts ─── */

export type TicketLite = {
  id: string; title: string; from: string; ch?: string; ent: string;
  stage: string; value?: string; time?: string; unread?: boolean;
  preview?: string; owner?: string; type?: string; stone?: string;
  margin?: string; dmdx?: string; design?: string; atelier?: string;
  block?: { color: string; label: string }; wo?: { s: number; t: number; step?: string; who?: string };
  hasSugg?: boolean;
};

export type StoneLite = {
  id: string; ct: number; shape: string; color: string; clar?: string;
  sc: string; total?: number; loc: string; flg: string; own?: string;
  lab?: string; rep?: string; purch?: { date: string };
};

export type ParcelLite = {
  id: string; ct: number; shape: string; color: string; clarity?: string;
  qlty: string; status: string;
};

/* WorkOrderLite is a file-local UI label for a production work-order row
   as Spotlight renders it (search hit + insight card). It is NOT the
   dissolved Job entity — `jobs:` parameter names below are just the
   variable Spotlight historically used. Do not rename toward "Job". */
export type WorkOrderLite = {
  id: string; product: string; client: string;
  opLabel: string; assigneeFull: string;
  /* Honest-late inputs — lateness is computed via cardSlack(), not stored. */
  dueAt?: string | null; done: number; total: number; status?: string;
};

export type ContactLite = {
  id: number; name: string; co: string; city: string; flag: string;
  vip?: boolean; kyc?: string | null; kycExp?: string | null; kycDocs?: { s: string }[];
  alert?: string | null; status?: string | null; roleDetail?: string;
  bal?: string | null; balUsd?: string | null; creditLim?: string | null; creditUsed?: string | null;
  consignLim?: string | null; consignUsed?: string | null; terms?: string | null; risk?: string | null;
  deals?: string | number; rev?: string; gm?: string; winRate?: string | null;
  responseSpd?: string | null; last?: string;
  rank?: number | null; rankPct?: string | null; stars?: number | null;
  role?: string;
};

export type FindingLite = {
  id: string; name: string; qty: number; reorder: number; unit: string;
  cat: string; supplier: string;
};

export type MetalLite = {
  id: string; name: string; priceG: number; reorder: number;
};

export type MountingLite = {
  style: string; type: string; qty: number; metal: string;
};

export type JewelLite = {
  id: string; product?: string; cat: string; metal: string;
  status: string; cost?: number;
};

export type DocLite = {
  doc: string; id?: string; entity: string; group: string; subtype: string;
  contact?: string; status: string; val?: string; date?: string;
};

export type ApptLite = {
  t: string; contact: string; d: string; dur: string; c: string;
  linkedDeal?: string; prep?: string[];
};

export type OpportunityLite = {
  contactName: string; stoneSpec?: string; stoneId?: string;
  score: number; scoreTier: string; source: string;
};

export type TeamTargetLite = { label: string; current: number; target: number };
export type TeamMemberLite = { name: string; role: string; targetPct: number };

/* ─── Insights (PART 1) ─── */

export type InsightItem = {
  label: string;
  sub?: string;
  time?: string;
  tone?: "red" | "orange" | "blue" | "green" | "gray";
  navId?: string;
  filter?: string;
};

export type InsightGroup = { title: string; items: InsightItem[] };
export type InsightData = {
  groups: InsightGroup[];
  actions?: { label: string; navId?: string; filter?: string }[];
};

/* ─── Search + AI (PART 2) ─── */

export type NavDef = { navId: string; label: string; iconKey: string; group: string };

export type SearchItem = { type: string; id: string; label: string; sub: string; navId: string; iconKey: string; docId?: string; isCommand?: boolean; commandKind?: "intake-diamond" | "intake-lab" | "intake-gem" | "intake-parcel" | "intake-auto"; /** When set, click routes via NavigationContext.navigate({kind,id}) so the target screen can pre-select the row. Currently unused — the Jobs entry that used this was retired 2026-04-24 (jobs-dissolution). Kept in the type so future rich-nav Spotlight items (e.g., a specific Inquiry) can opt in. */ navTarget?: { kind: "inquiry" | "doc" | "workorder"; id: string }; /** Settings deep-link: when set, click calls `onOpenSettings(screen, tab)` to navigate AND auto-open the drawer at the requested tab. `kind:"board-panel"` instead routes to a board + auto-opens a relocated monitoring panel (§3a) via nav `{kind:"board-panel"}`. */ settingsTarget?: { screen: string; tab: string; kind?: "board-panel" } };

export type AiAnswer = { text: string; navId?: string; filter?: string };

/* ─── Help mode (PART 3) ─── */

export type FaqSection = { id: string; title: string; body: string; tags: string[] };

/* Spotlight-local screen-tip shape — the value type of the SCREEN_TIPS
   map and the return type of findScreenTip(). Intentionally narrower than
   the canonical knowledge-base ScreenTip (which adds a `screen` key):
   Spotlight keys its map by screen id, so the value carries only title +
   tips. Convergence onto the canonical KB ScreenTip is a separate
   behaviour-changing task (the tip *content* differs between the two). */
export type ScreenTip = { title: string; tips: string[] };

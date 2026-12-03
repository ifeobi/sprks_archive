/* Client-safe shared types + constants for the Activity page's three lenses.
 * (The server reader activityRepo.server.ts is `server-only`, so shapes it
 * returns live here where both client and server can import them.) */

export type Lens = "logbook" | "ledger" | "dossier";
export const LENSES: { id: Lens; label: string }[] = [
  { id: "logbook", label: "Logbook" },
  { id: "ledger", label: "Ledger" },
  { id: "dossier", label: "Dossier" },
];

export type WhenRange = "today" | "7d" | "30d" | "custom";

export type ActivityFilter = {
  tables?: string[];
  rowPk?: string;
  actorClass?: string;
  actorIds?: string[];
  actions?: string[];
  buckets?: string[];
  q?: string;
  from?: string;
  to?: string;
  includeViews?: boolean;
  preset?: string;
  /** machine (non-person) scope: 'only' = Robots, 'exclude' = people only. */
  machine?: "only" | "exclude";
  /** live-feed subject scope — contact:<id> / bank_account:<id> / consignment:<doc_no>
   *  / stone:<stockno> / production:<card_id>. A row matches when its stamped
   *  subject_keys && these. FILTERS within the existing RLS, never grants; a
   *  reader passes every key form it knows (e.g. both contact uuid + legacy). */
  subjectKeys?: string[];
};

export type MachineSummary = {
  n: number;
  by?: { bucket: string; n: number }[];
  records?: number;
  /** daily message rollup — distinct threads (conversations) that day. */
  threads?: number;
};

export type FeedRow = {
  kind: "single" | "fold" | "machine_day" | "message_day";
  at: string;
  firstAt: string | null;
  lastAt: string | null;
  n: number;
  bizDay: string | null;
  headId: number;
  tableName: string | null;
  rowPk: string;
  action: string;
  actorClass: string;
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
  bucket: string;
  machineSummary: MachineSummary | null;
};

export type DossierCard = {
  kind: "record" | "machine_day";
  groupKey: string;
  tableName: string | null;
  rowPk: string;
  targetLabel: string | null;
  bucket: string;
  entity: string[];
  n: number;
  recordCount: number;
  firstAt: string | null;
  lastAt: string;
  bizDay: string | null;
  lastAction: string;
  lastActorId: string | null;
  lastActorLabel: string;
  machineSummary: MachineSummary | null;
  /** chunk-merge support (fold_machine=false server lane) — not rendered. */
  hasHuman?: boolean;
};

export type WhoFacet = {
  actorId: string | null;
  actorLabel: string;
  n: number;
  isMachine: boolean;
};

export type Facets = {
  who: WhoFacet[];
  what: Record<string, number>;
  total: number;
  machineTotal: number;
  since: string | null;
};

export type FeedCursor = { at: string; id: number } | null;
export type CardCursor = { at: string; key: string } | null;

/* "Worth a look" presets — deterministic, explainable rules (brief §presets). */
export type Preset = {
  id: string;
  label: string;
  rule: string; // stated on the empty state — no "suspicious" wording
  empty: string; // the honest "nothing found" line, stating this preset's rule
};
export const PRESETS: Preset[] = [
  { id: "deletions", label: "Deletions", rule: "Records deleted in this range.", empty: "Nothing was deleted in this range." },
  { id: "access", label: "Access & permissions", rule: "Sign-ins and role, permission or policy changes.", empty: "No sign-ins or role, permission or policy changes in this range." },
  { id: "money", label: "Money edits", rule: "Changes to money, price, value or metals weight.", empty: "No money, price, value or metals-weight changes in this range." },
  { id: "bulk", label: "Bulk changes", rule: "More than 25 changes by one person within 30 minutes.", empty: "No one made more than 25 changes within 30 minutes in this range." },
  { id: "after_hours", label: "After-hours", rule: "Activity outside 07:00–22:00 (Europe/Brussels).", empty: "Nothing happened outside 07:00–22:00 (Europe/Brussels) in this range." },
];

/* The honest empty-state line for an active preset (brief §presets: each preset
 * states its rule on its empty state). Null when no preset is active. */
export function presetEmpty(id: string | null | undefined): string | null {
  if (!id) return null;
  return PRESETS.find((p) => p.id === id)?.empty ?? null;
}

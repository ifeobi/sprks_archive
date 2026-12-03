"use client";

/* Client fetchers for the Activity page. Thin typed wrappers over
 * GET /api/record-history?resource=… (all RLS-scoped server-side). */

import type {
  ActivityFilter,
  FeedRow,
  DossierCard,
  Facets,
  FeedCursor,
  CardCursor,
} from "./activityTypes";
import type { HistoryRow } from "./humanize";

function buildParams(f: ActivityFilter, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (f.tables?.length) p.set("tables", f.tables.join(","));
  if (f.rowPk) p.set("rowPk", f.rowPk);
  if (f.actorClass) p.set("actorClass", f.actorClass);
  if (f.actorIds?.length) p.set("actorIds", f.actorIds.join(","));
  if (f.actions?.length) p.set("actions", f.actions.join(","));
  if (f.buckets?.length) p.set("buckets", f.buckets.join(","));
  if (f.q) p.set("q", f.q);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.includeViews) p.set("includeViews", "1");
  if (f.preset) p.set("preset", f.preset);
  if (f.machine) p.set("machine", f.machine);
  if (f.subjectKeys?.length) p.set("subjectKeys", f.subjectKeys.join(","));
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return p.toString();
}

/* Below this query-string length a plain GET is used (the byte-identical common
 * path). Above it the params are POSTed in the request body instead: a Movements
 * feed can supply thousands of consignment: subject keys, and joining them into
 * one GET query string overflows the request line (HTTP 414/431) and fails the
 * whole feed. The route parses BOTH transports identically (Finding 1). ~6 KB
 * keeps the GET request line well under the common 8 KB proxy/server limit. */
const MAX_GET_QS = 6000;
async function getJson(qs: string): Promise<{
  ok: boolean;
  data?: unknown[];
  facets?: Facets;
  nextCursor?: unknown;
  error?: string;
}> {
  const res =
    qs.length > MAX_GET_QS
      ? await fetch(`/api/record-history`, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: qs,
        })
      : await fetch(`/api/record-history?${qs}`, {
          headers: { accept: "application/json" },
        });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export async function fetchFeed(
  f: ActivityFilter,
  opts: { showMachine?: boolean; rollMessages?: boolean; cursor?: FeedCursor; limit?: number } = {},
): Promise<{ rows: FeedRow[]; nextCursor: FeedCursor }> {
  const extra: Record<string, string> = { resource: "feed" };
  if (opts.showMachine) extra.showMachine = "1";
  if (opts.rollMessages) extra.rollMessages = "1";
  if (opts.limit) extra.limit = String(opts.limit);
  if (opts.cursor) {
    extra.beforeAt = opts.cursor.at;
    extra.beforeId = String(opts.cursor.id);
  }
  const json = await getJson(buildParams(f, extra));
  return {
    rows: (json.data ?? []) as FeedRow[],
    nextCursor: (json.nextCursor ?? null) as FeedCursor,
  };
}

export async function fetchEvents(
  f: ActivityFilter,
  opts: { cursor?: FeedCursor; limit?: number } = {},
): Promise<{ rows: HistoryRow[]; nextCursor: FeedCursor }> {
  const extra: Record<string, string> = { resource: "events" };
  if (opts.limit) extra.limit = String(opts.limit);
  if (opts.cursor) {
    extra.beforeAt = opts.cursor.at;
    extra.beforeId = String(opts.cursor.id);
  }
  const json = await getJson(buildParams(f, extra));
  return {
    rows: (json.data ?? []) as HistoryRow[],
    nextCursor: (json.nextCursor ?? null) as FeedCursor,
  };
}

export async function fetchDossier(
  f: ActivityFilter,
  opts: { cursor?: CardCursor; limit?: number } = {},
): Promise<{ cards: DossierCard[]; nextCursor: CardCursor }> {
  const extra: Record<string, string> = { resource: "dossier" };
  if (opts.limit) extra.limit = String(opts.limit);
  if (opts.cursor) {
    extra.cardBeforeAt = opts.cursor.at;
    extra.cardBeforeKey = opts.cursor.key;
  }
  const json = await getJson(buildParams(f, extra));
  return {
    cards: (json.data ?? []) as DossierCard[],
    nextCursor: (json.nextCursor ?? null) as CardCursor,
  };
}

export async function fetchFacets(f: ActivityFilter): Promise<Facets> {
  const json = await getJson(buildParams(f, { resource: "facets" }));
  return json.facets ?? { who: [], what: {}, total: 0, machineTotal: 0, since: null };
}

/* Movement-doc subject keys for the Movements Feed lens — resolved SERVER-SIDE
   from the whole documents table (not the client's open-drafts store) so the
   feed sees the closed/historical movement docs that carry real events. */
export async function fetchMovementFeedKeys(
  entity: string,
  dir: "in" | "out",
): Promise<string[]> {
  const res = await fetch(
    `/api/record-history?resource=movementKeys&entity=${encodeURIComponent(entity)}&dir=${dir}`,
    { headers: { accept: "application/json" } },
  );
  const json = await res.json();
  if (!res.ok || !json.ok) {
    // Finding 6: surface the failure instead of masking an outage / RLS error as
    // an empty movements feed. The caller's catch renders an error state.
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return (json.keys ?? []) as string[];
}

/* Per-subject-kind cutover watermark (the deploy instant). The pre-cutover
   client-store lane owns events before it; the spine owns at/after. */
export async function fetchSubjectCutover(): Promise<Record<string, string>> {
  const res = await fetch(`/api/record-history?resource=cutover`, {
    headers: { accept: "application/json" },
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    // Finding 5: do NOT swallow the failure into an empty map — useSubjectCutover
    // module-caches the resolved value for the whole session, so a false "no
    // cutover" would permanently disable the spine feeds. Throw so the hook's
    // catch leaves the cache empty and the next mount retries.
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return (json.cutover ?? {}) as Record<string, string>;
}

/* The raw immutable events beneath a fold — every event of one (actor, action,
 * record) inside the fold's window. Reused by the fold + Dossier expansions. */
export async function fetchFoldChildren(
  base: ActivityFilter,
  fold: {
    tableName: string | null;
    rowPk: string;
    action: string;
    actorId: string | null;
    firstAt: string | null;
    lastAt: string | null;
  },
  cursor?: FeedCursor,
): Promise<{ rows: HistoryRow[]; nextCursor: FeedCursor }> {
  const to = fold.lastAt ? new Date(new Date(fold.lastAt).getTime() + 1000).toISOString() : undefined;
  return fetchEvents(
    {
      ...base,
      tables: fold.tableName ? [fold.tableName] : undefined,
      rowPk: fold.rowPk || undefined,
      actions: [fold.action],
      actorIds: fold.actorId ? [fold.actorId] : undefined,
      buckets: undefined, // the fold already fixes table+action; keep it exact
      preset: undefined,
      from: fold.firstAt ?? undefined,
      to,
      includeViews: true,
    },
    { cursor, limit: 100 },
  );
}

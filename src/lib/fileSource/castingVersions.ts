/* Version stacking for casting files — PURE, deterministic, no I/O.
 *
 * The bench never writes "v2 / final" (filename study §4.5), so versions cannot
 * be detected from a version word. What IS reliable is the per-client MODEL /
 * SKU number: Sadeis SR-####, "Ring ####", and a bare collection number when the
 * file also has jewelry context. Two files from the SAME client carrying the
 * SAME model number are the same piece — i.e. revisions of one model. We group
 * ONLY on that, never on loose name similarity, because a wrong key would
 * false-group two unrelated files. Files with no confident model key stay
 * standalone (a manual "this is a new version of X" link is a separate slice).
 */

import { cleanFilename } from "@/data/filing-suggest";

/** A stable model-group key from a casting filename, or null when no confident
 *  model number is present. DELEGATES to the vetted filing-suggest parser so we
 *  have ONE source of truth for "what is a model number" — it already rejects a
 *  bare ring SIZE (2-digit), a year, and a bare counter (IMG_1234) by requiring
 *  jewelry context, and recognises SR-####, JR####, and "Ring ###"/"Ring ####".
 *  We only normalise its modelId into a lowercase dash-joined key for grouping. */
export function extractModelKey(filename: string): string | null {
  const id = cleanFilename(filename).tokens.modelId;
  if (!id) return null;
  const key = id.trim().toLowerCase().replace(/\s+/g, "-").replace(/-+/g, "-");
  return key || null;
}

/** The stable version-group key for a row, or null when it can't be grouped
 *  (no client and/or no confident model key → standalone). Group = same entity +
 *  same client + same model number. */
export function versionGroupKey(
  entity: string,
  clientKey: string | null,
  modelKey: string | null,
): string | null {
  return clientKey && modelKey ? `${entity}:${clientKey}:${modelKey}` : null;
}

export type VersionRow = {
  id: string;
  entity: string;
  client_key: string | null;
  model_key: string | null;
  /** The client's SEND time (email date) — the true "which is newer" signal,
   *  NOT our processing/filed time (a backlog drain can file an older email
   *  after a newer one). */
  received_at: string | null;
};

/** Annotate each row with its version group and whether it is the CURRENT
 *  (newest) revision in that group. Current = latest received_at, tie-broken by
 *  id (descending) for determinism when two arrive in the same second. A row
 *  that can't be grouped (no model key) is its own standalone "current". Pure:
 *  same input → same output, fully unit-testable without a DB. */
export function markCurrentInGroups<T extends VersionRow>(
  rows: T[],
): Array<T & { versionGroup: string | null; isCurrent: boolean }> {
  const newestId = new Map<string, T>();
  for (const r of rows) {
    const g = versionGroupKey(r.entity, r.client_key, r.model_key);
    if (!g) continue;
    const cur = newestId.get(g);
    if (!cur || isNewer(r, cur)) newestId.set(g, r);
  }
  return rows.map((r) => {
    const g = versionGroupKey(r.entity, r.client_key, r.model_key);
    return { ...r, versionGroup: g, isCurrent: g ? newestId.get(g)!.id === r.id : true };
  });
}

function isNewer(a: VersionRow, b: VersionRow): boolean {
  const ta = a.received_at ?? "";
  const tb = b.received_at ?? "";
  if (ta !== tb) return ta > tb; // a later send time is newer; null sorts oldest
  return a.id > b.id; // deterministic tie-break
}

/* ─── Browse-side version map ───────────────────────────────────────────────
 *
 * The picker/attached-files UI joins indexed drive_files to this ledger to badge
 * each file "Current" vs "older (v2 of N)". The JOIN KEY is the bare Drive file
 * id: casting_file_log.drive_file_id === drive_files.source_file_id. (NOT the
 * composite "<connection>:<id>" — the filer writes under a different connection
 * than the indexer, so only the bare id matches.) Hence this map is keyed by it.
 */

/** A filed ledger row carrying everything the browse UI needs. Extends the
 *  grouping VersionRow with the Drive join key + the client display name. */
export type CastingFileRow = VersionRow & {
  /** Created Drive file id — joins to drive_files.source_file_id. */
  drive_file_id: string;
  /** Curated client display name, for the client chip. */
  client_name: string | null;
  /** True when the file is a 3D/CAD model (stl/3dm/…), from its filename. Lets
   *  the "older CAD" tile flag compare CAD-to-CAD and ignore newer reference
   *  PHOTOS in the same model group. */
  is_model: boolean;
};

/** Per-file badge facts, looked up by drive_files.source_file_id. */
export type FileVersionInfo = {
  clientKey: string | null;
  clientName: string | null;
  /** The version-group key, or null when the file is standalone (not grouped). */
  versionGroup: string | null;
  /** True when this is the newest revision in its group (a standalone is true). */
  isCurrent: boolean;
  /** 1-based position oldest→newest within the group; null when standalone. */
  version: number | null;
  /** Distinct-file count in the group; null when standalone. */
  total: number | null;
  /** True when the file is a 3D/CAD model. */
  isModel: boolean;
  /** True when this is the newest CAD in its group (CAD-vs-CAD, so a newer photo
   *  never makes the latest CAD read as stale). A standalone CAD is its own
   *  current; non-model files are always false. */
  isCurrentModel: boolean;
};

/** True when `a` is the EARLIER representative of a re-sent (byte-identical) file
 *  than `b`. The dedup filer can link a re-send to the SAME drive_file_id across
 *  rows; the file's place in the version order must be its FIRST arrival, so a
 *  later re-send can never become the representative (else it would flip which
 *  revision reads as "current" — a production lie). A real date beats null; ties
 *  break on the lower id for determinism. */
function isEarlierRep(a: CastingFileRow, b: CastingFileRow): boolean {
  const ta = a.received_at;
  const tb = b.received_at;
  if (ta !== tb) {
    if (ta == null) return false; // unknown send time is not "earlier" than a real one
    if (tb == null) return true;
    return ta < tb;
  }
  return a.id < b.id;
}

/** Ascending (oldest→newest) comparator that MIRRORS isNewer, so the row
 *  markCurrentInGroups calls "current" always sorts last → its ordinal === total. */
function compareForOrdinal(a: CastingFileRow, b: CastingFileRow): number {
  const ta = a.received_at ?? "";
  const tb = b.received_at ?? "";
  if (ta !== tb) return ta < tb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Build the per-file version map for the browse UI, keyed by drive_file_id
 *  (=== drive_files.source_file_id). Pure: collapses re-sends by drive_file_id
 *  (earliest representative), marks the current revision per group, and assigns a
 *  1-based oldest→newest ordinal + a distinct-file total. Standalone files (no
 *  model group) carry a client name but no version ordinal. */
export function buildVersionMap(rows: CastingFileRow[]): Map<string, FileVersionInfo> {
  // 1) One representative per distinct Drive file (collapse byte-identical re-sends).
  const repByFile = new Map<string, CastingFileRow>();
  for (const r of rows) {
    if (!r.drive_file_id) continue;
    const cur = repByFile.get(r.drive_file_id);
    if (!cur || isEarlierRep(r, cur)) repByFile.set(r.drive_file_id, r);
  }
  const marked = markCurrentInGroups(Array.from(repByFile.values()));

  // 2) Per-group ordinal (oldest→newest) + distinct-file total.
  const byGroup = new Map<string, Array<(typeof marked)[number]>>();
  for (const m of marked) {
    if (!m.versionGroup) continue;
    const arr = byGroup.get(m.versionGroup);
    if (arr) arr.push(m);
    else byGroup.set(m.versionGroup, [m]);
  }
  const ordinalByFile = new Map<string, { version: number; total: number }>();
  for (const arr of byGroup.values()) {
    const sorted = arr.slice().sort(compareForOrdinal);
    const total = sorted.length;
    sorted.forEach((m, i) => ordinalByFile.set(m.drive_file_id, { version: i + 1, total }));
  }

  // 2b) Newest MODEL (CAD) per group — compared CAD-to-CAD so a newer reference
  //     photo never makes the latest CAD read as stale.
  const newestModel = new Map<string, (typeof marked)[number]>();
  for (const m of marked) {
    if (!m.versionGroup || !m.is_model) continue;
    const cur = newestModel.get(m.versionGroup);
    if (!cur || isNewer(m, cur)) newestModel.set(m.versionGroup, m);
  }

  // 3) Project to the lookup map keyed by the Drive join id.
  const out = new Map<string, FileVersionInfo>();
  for (const m of marked) {
    const ord = ordinalByFile.get(m.drive_file_id);
    const isCurrentModel = m.is_model
      ? m.versionGroup
        ? newestModel.get(m.versionGroup)?.drive_file_id === m.drive_file_id
        : true // a standalone CAD is its own current
      : false;
    out.set(m.drive_file_id, {
      clientKey: m.client_key,
      clientName: m.client_name,
      versionGroup: m.versionGroup,
      isCurrent: m.isCurrent,
      version: ord ? ord.version : null,
      total: ord ? ord.total : null,
      isModel: m.is_model,
      isCurrentModel,
    });
  }
  return out;
}

/** True when, among the given attached files, some version-group has an OLDER CAD
 *  attached but NOT its current CAD — i.e. the record points at a stale CAD and is
 *  missing the newer one. Per-group: keeping BOTH the old and the current CAD never
 *  flags (you already have the latest). Ignores non-model files, standalone files,
 *  and files not in the casting ledger. */
export function hasStaleAttachedCad(
  sourceFileIds: Iterable<string>,
  map: Map<string, FileVersionInfo>,
): boolean {
  const byGroup = new Map<string, { old: boolean; cur: boolean }>();
  for (const sid of sourceFileIds) {
    const info = map.get(sid);
    if (!info || !info.isModel || !info.versionGroup) continue;
    const g = byGroup.get(info.versionGroup) ?? { old: false, cur: false };
    if (info.isCurrentModel) g.cur = true;
    else g.old = true;
    byGroup.set(info.versionGroup, g);
  }
  for (const g of byGroup.values()) if (g.old && !g.cur) return true;
  return false;
}

/* ─── Casting source link ───────────────────────────────────────────────────
 *
 * A piece/job can be tagged with the SUPPLIER + MODEL its CAD comes from
 * (e.g. SADEIS / sr-0451). Set once, the record then auto-tracks the CURRENT
 * CAD for that group — when the client sends a newer revision the same tag
 * resolves to it, no re-attaching. The casting suppliers are not SPRKS clients
 * and their model numbers are not piece ids, so this human-set tag is the only
 * reliable bridge between a supplier's CAD library and a SPRKS record. */
export type CastingSource = {
  /** Stable supplier key (casting_file_log.client_key), e.g. "sadeis". */
  clientKey: string;
  /** Supplier display name, e.g. "SADEIS". */
  clientName: string;
  /** Model/SKU key (casting_file_log.model_key), e.g. "sr-0451". */
  modelKey: string;
};

/** Resolve a casting source to its CURRENT CAD live from the version map: the
 *  newest model file in that (entity, client, model) group + a CAD-only count.
 *  Null when the group has no CAD (only photos, or nothing filed yet). */
export function currentCadForSource(
  entity: string,
  src: CastingSource,
  map: Map<string, FileVersionInfo>,
): { sourceFileId: string; cadTotal: number } | null {
  const group = versionGroupKey(entity, src.clientKey, src.modelKey);
  if (!group) return null;
  let currentId: string | null = null;
  let cadTotal = 0; // CAD-only count (the stored version/total also count photos)
  for (const [id, info] of map) {
    if (info.versionGroup !== group || !info.isModel) continue;
    cadTotal += 1;
    if (info.isCurrentModel) currentId = id;
  }
  return currentId ? { sourceFileId: currentId, cadTotal } : null;
}

/** Every casting (client, model) group that has at least one CAD — powering the
 *  "link a casting source" picker. Sorted by client then model for a stable list. */
export function listCastingGroups(
  map: Map<string, FileVersionInfo>,
): Array<{ clientKey: string; clientName: string; modelKey: string; cadCount: number }> {
  const byGroup = new Map<string, { clientKey: string; clientName: string; modelKey: string; cadCount: number }>();
  for (const info of map.values()) {
    if (!info.versionGroup || !info.isModel) continue;
    const parts = info.versionGroup.split(":");
    const modelKey = parts.slice(2).join(":");
    const g = byGroup.get(info.versionGroup) ?? {
      clientKey: info.clientKey ?? "",
      clientName: info.clientName ?? info.clientKey ?? "",
      modelKey,
      cadCount: 0,
    };
    g.cadCount += 1;
    byGroup.set(info.versionGroup, g);
  }
  return [...byGroup.values()]
    .filter((g) => g.cadCount > 0 && g.clientKey && g.modelKey)
    .sort((a, b) => a.clientName.localeCompare(b.clientName) || a.modelKey.localeCompare(b.modelKey));
}

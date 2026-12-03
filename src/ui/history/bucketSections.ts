/* Inside-a-bucket drill-down: a bucket's tables grouped into the SPRKS sections
 * they belong to (label from humanize's section map). Powers the WHAT chip's
 * "narrow to a section" popover — precision one level deeper, never 14 top-level
 * options again. Derived from the single classification source. */

import { TABLE_BUCKET, type Bucket } from "./classification.data";
import { sectionFor } from "./humanize";

export type BucketSection = { label: string; tables: string[] };

const CACHE = new Map<Bucket, BucketSection[]>();

export function bucketSections(bucket: Bucket): BucketSection[] {
  const cached = CACHE.get(bucket);
  if (cached) return cached;
  const byLabel = new Map<string, string[]>();
  for (const [table, b] of Object.entries(TABLE_BUCKET)) {
    if (b !== bucket) continue;
    const label = sectionFor(table).label;
    const arr = byLabel.get(label) ?? [];
    arr.push(table);
    byLabel.set(label, arr);
  }
  const out: BucketSection[] = Array.from(byLabel.entries())
    .map(([label, tables]) => ({ label, tables }))
    .sort((a, b) => a.label.localeCompare(b.label));
  CACHE.set(bucket, out);
  return out;
}

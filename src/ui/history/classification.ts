/* ── Activity classification — TypeScript classifier ──────────────────────
 *
 * The ordered, field-aware, single-source classifier (addendum 1). Consumes the
 * declarative data in classification.data.ts. The SQL twin (audit.event_bucket /
 * audit.event_never_fold) is generated from the SAME data by
 * scripts/gen-audit-classification.mjs, so the feed's server aggregation and the
 * client render agree by construction.
 *
 * Precedence (highest first):
 *   1. Money-field override → Money + never-fold (even on `documents`)
 *   2. Core money-ledger table → Money + never-fold
 *   3. Auth action (sign-in/out) → Access + never-fold
 *   4. Send action → Messages
 *   5. Table's declared bucket (TABLE_BUCKET) → Access/movement/void/delete may
 *      still force never-fold
 *   6. Unmapped table → Other
 */

import {
  type Bucket,
  TABLE_BUCKET,
  MONEY_FIELDS,
  MONEY_TABLES,
  MOVEMENT_TABLES,
  VOID_FIELDS,
  NEVER_FOLD_ACTIONS,
  ACCESS_ACTIONS,
  MESSAGE_ACTIONS,
  MACHINE_ACTOR_CLASSES,
} from "./classification.data";

export type { Bucket } from "./classification.data";
export { BUCKETS, BUCKET_LABEL, BUSINESS_TZ, BUSINESS_HOURS } from "./classification.data";

const MONEY_FIELD_SET = new Set(MONEY_FIELDS.map((f) => f.toLowerCase()));
const MONEY_TABLE_SET = new Set(MONEY_TABLES);
const MOVEMENT_TABLE_SET = new Set(MOVEMENT_TABLES);
const VOID_FIELD_SET = new Set(VOID_FIELDS.map((f) => f.toLowerCase()));
const ACCESS_ACTION_SET = new Set(ACCESS_ACTIONS);
const MESSAGE_ACTION_SET = new Set(MESSAGE_ACTIONS);
const NEVER_FOLD_ACTION_SET = new Set(NEVER_FOLD_ACTIONS);
const MACHINE_CLASS_SET = new Set(MACHINE_ACTOR_CLASSES);

function lowerFields(fields: string[] | null | undefined): string[] {
  return (fields ?? []).map((f) => f.toLowerCase());
}

/** Does this change touch a money/value/weight field? (money-field override) */
export function isMoneyFieldChange(fields: string[] | null | undefined): boolean {
  return lowerFields(fields).some((f) => MONEY_FIELD_SET.has(f));
}

/** The WHAT bucket for an event. Ordered + field-aware (addendum 1). */
export function bucketOf(
  tableName: string,
  action: string,
  fields: string[] | null | undefined,
): Bucket {
  // 1. money-field override wins everywhere
  if (isMoneyFieldChange(fields)) return "money";
  // 2. core money ledgers are always Money
  if (MONEY_TABLE_SET.has(tableName)) return "money";
  // 3. auth actions are Access
  if (ACCESS_ACTION_SET.has(action)) return "access";
  // 4. a send is comms
  if (MESSAGE_ACTION_SET.has(action)) return "messages";
  // 5. the table's declared bucket
  const declared = TABLE_BUCKET[tableName];
  if (declared) return declared;
  // settings:<category> pseudo-tables → Housekeeping (config with no real table)
  if (tableName.startsWith("settings:")) return "housekeeping";
  // 6. unmapped → Other (the runtime fallback; the test forbids relying on it
  //    for a *registered* audited table)
  return "other";
}

/** Never-fold classes (brief §Folding): deletes · access/role/permission ·
 * money-value · custody/movement · reversals/voids. Enforced identically in SQL
 * (audit.event_never_fold) so server folding and client render agree. */
export function isNeverFold(
  tableName: string,
  action: string,
  fields: string[] | null | undefined,
): boolean {
  if (NEVER_FOLD_ACTION_SET.has(action)) return true; // delete/truncate/sign-in/out
  if (isMoneyFieldChange(fields)) return true; // money-value change
  if (MONEY_TABLE_SET.has(tableName)) return true; // any ledger edit
  if (MOVEMENT_TABLE_SET.has(tableName)) return true; // custody/movement
  if (bucketOf(tableName, action, fields) === "access") return true; // role/permission/policy
  const lf = lowerFields(fields);
  if (lf.some((f) => VOID_FIELD_SET.has(f))) return true; // reversal/void
  return false;
}

/** Is this actor a machine (non-person)? Drives the Logbook per-day rollup +
 * the Robots facet. */
export function isMachineActor(actorClass: string): boolean {
  return MACHINE_CLASS_SET.has(actorClass);
}

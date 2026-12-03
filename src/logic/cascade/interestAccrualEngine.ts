/* ───────────────────────────────────────────────────────────────────────────
 * Interest accrual engine — ONE brain for what the posting jobs may charge.
 *
 * Both posting jobs (the in-app Period-Processes preview→commit path and the
 * secret-gated server cron route) call computeInterestPostings. The math is
 * the STATEMENT ENGINE's — per-invoice FIFO, daily accrual on outstanding
 * principal from each invoice's due date (buildContactStatement) — so the GL
 * and the customer statement can never disagree.
 *
 * Posting model (locked 2026-06-10, replaces the cumulative month-step
 * kernel): each run posts the DELTA between the interest accrued to date
 * (statement engine, lifetime — paid interest included, it was earned) and
 * the interest already posted to the GL for that contact + currency
 * (prior cascadeReasoning="cron-interest-accrual" rows). Consequences:
 *
 *   • Any repeat cadence is safe — daily, monthly, ad-hoc clicks: a re-run
 *     posts only what accrued since the last posting, a same-day re-run
 *     posts zero. The old code posted the full cumulative charge every run.
 *   • No compounding — the principal basis is the AR-TRADE ledger only.
 *     Posted interest lands in AR-OVERDUE, which is read here purely as
 *     "already posted", never as balance to charge interest on.
 *   • Self-healing — if a run is skipped or a posting is voided, the next
 *     run's delta covers the gap. If settings change downward (rate cut,
 *     interest disabled) the delta goes negative and we post NOTHING; we
 *     never auto-reverse income — that stays an operator decision.
 *
 * Pure core + two thin Supabase loaders (client passed in, so the browser
 * client and the service-role server client both work — same pattern as
 * glAccountMap: shared module, zero React/env baggage in the core).
 * ─────────────────────────────────────────────────────────────────────────── */

import type { SupabaseClient } from "@supabase/supabase-js";
import { docLateInterestOverride } from "@/data/lateInterest";
import {
  buildContactStatement,
  statementAppliedRates,
  DEFAULT_TERMS_DAYS,
  type LedgerEntryInput,
  type StatementCurrency,
} from "@/logic/desk/contactStatement";
import {
  parseInterestSettings,
  effectiveMonthlyRate,
  type ContactInterestSettings,
} from "@/logic/desk/contactInterest";
import { round2 } from "@/lib/money/round2";
import {
  arAccountsForEntity,
  arOverdueAccountForEntity,
  type CascadeEntity,
} from "@/logic/cascade/glAccountMap";

/** The cascadeReasoning tag on every interest GL pair — the engine reads it
 *  back to know what was already posted, so the tag is part of the money
 *  contract, not just a label. Never change it without a data migration. */
export const INTEREST_REASONING = "cron-interest-accrual";

/** The fields the engine reads off an accounting_entries row. A raw
 *  select("*") row satisfies this — both jobs pass rows straight through. */
export type ArEntryRow = {
  /** Row id + lineage (void-reversing-entries migration, 2026-07-27) —
      select("*") already returns these; declared here so callers can
      pass-through pair-suppression (contactStatement.ts's
      suppressReversedPairs) without an `as` cast. */
  id?: string;
  reversal_of?: string | null;
  transaction_id: string;
  event_date: string | null;
  posted_at?: string | null;
  amount: string | number;
  currency: StatementCurrency;
  direction: "debit" | "credit";
  account_code: string;
  description?: string | null;
  status?: string | null;
  counterparty_contact_id?: string | null;
  data?: Record<string, unknown> | null;
};

/** One GL pair to post: the interest newly owed by one contact in one
 *  currency. `interestDelta` is the amount — already rounded to cents. */
export type AccrualPosting = {
  /** uuid when the ledger rows carry one (preferred attribution key). */
  contactUuid: string | null;
  legacyContactId: number | undefined;
  contactName: string;
  currency: StatementCurrency;
  /** Outstanding principal per the statement engine (AR-TRADE basis). Can be
   *  0 with a positive delta: principal repaid but earned interest not yet
   *  posted to the GL — the income is still real. */
  openPrincipal: number;
  /** Lifetime interest accrued to asOf (statement engine, incl. interest the
   *  customer already paid — it was earned, so the GL must show it). */
  interestAccrued: number;
  /** Sum of prior cron-interest-accrual postings for this contact+currency. */
  interestPosted: number;
  /** What this run posts: round2(accrued − posted), only when ≥ 1 cent. */
  interestDelta: number;
  /** Days overdue of the oldest still-open invoice (display only). */
  daysOverdue: number;
  monthlyRate: number;
  termsDays: number;
  /** Every distinct rate actually applied (override-aware). One entry =
      monthlyRate is the whole story; several = mixed per-invoice rates,
      recorded in the GL data so the posting never misstates the charge. */
  appliedRates: number[];
};

/** "Today" for the accrual jobs — the CALENDAR DATE where the books live
 *  (all three entities are CET/CEST). The in-app job used the browser's
 *  local date and the server cron used UTC; in the late evening those
 *  disagree and the two jobs posted to different periods. One clock now. */
export function accrualTodayISO(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}


/* ─── grouping ───────────────────────────────────────────────────────────────
 * Rows attribute to a contact by uuid (counterparty_contact_id) or legacy id
 * (data.legacyContactId). The same contact can appear under either key across
 * its history — rows carrying both ids unify the two keys into one group, so
 * a prior posting keyed one way can never be missed (missing it would make
 * the delta over-charge). */

type ContactGroup = {
  keys: Set<string>;
  contactUuid: string | null;
  legacyContactId: number | undefined;
  contactName: string;
  statementRows: LedgerEntryInput[];
  postedByCurrency: Map<string, number>;
  currencies: Set<string>;
};

function rowKeys(row: ArEntryRow): string[] {
  const keys: string[] = [];
  if (row.counterparty_contact_id) keys.push(String(row.counterparty_contact_id));
  const legacy = row.data?.legacyContactId;
  if (legacy != null) keys.push(String(legacy));
  return keys.length > 0 ? keys : ["—"];
}

function groupRowsByContact(rows: ArEntryRow[], overdueCode: string): ContactGroup[] {
  const byKey = new Map<string, ContactGroup>();
  const groups: ContactGroup[] = [];

  for (const row of rows) {
    if (row.status === "void") continue;
    const keys = rowKeys(row);

    // Find every existing group any of this row's keys point at; merge if the
    // row bridges two groups that were keyed separately.
    const matched: ContactGroup[] = [];
    for (const k of keys) {
      const g = byKey.get(k);
      if (g && !matched.includes(g)) matched.push(g);
    }
    let group: ContactGroup;
    if (matched.length === 0) {
      group = {
        keys: new Set(),
        contactUuid: null,
        legacyContactId: undefined,
        contactName: "—",
        statementRows: [],
        postedByCurrency: new Map(),
        currencies: new Set(),
      };
      groups.push(group);
    } else {
      group = matched[0];
      for (const extra of matched.slice(1)) {
        // Re-point EVERY absorbed key — not just the bridging row's own keys.
        // A stale byKey pointer at the spliced-out group would silently drop
        // later rows (a dropped payment over-charges; a dropped prior posting
        // re-posts the full cumulative amount).
        for (const k of extra.keys) {
          group.keys.add(k);
          byKey.set(k, group);
        }
        group.statementRows.push(...extra.statementRows);
        for (const [cur, amt] of extra.postedByCurrency) {
          group.postedByCurrency.set(cur, (group.postedByCurrency.get(cur) ?? 0) + amt);
        }
        for (const cur of extra.currencies) group.currencies.add(cur);
        if (!group.contactUuid) group.contactUuid = extra.contactUuid;
        if (group.legacyContactId == null) group.legacyContactId = extra.legacyContactId;
        if (group.contactName === "—") group.contactName = extra.contactName;
        groups.splice(groups.indexOf(extra), 1);
      }
    }
    for (const k of keys) {
      group.keys.add(k);
      byKey.set(k, group);
    }

    if (row.counterparty_contact_id && !group.contactUuid) {
      group.contactUuid = String(row.counterparty_contact_id);
    }
    const legacy = row.data?.legacyContactId;
    if (legacy != null && group.legacyContactId == null) {
      group.legacyContactId = Number(legacy);
    }
    if (group.contactName === "—" && row.description) {
      const match = row.description.match(/\(counterparty:\s*([^)]+)\)/);
      if (match) group.contactName = match[1].trim();
    }

    const amount = typeof row.amount === "string" ? parseFloat(row.amount) : row.amount;
    const isPostedInterest =
      row.account_code === overdueCode &&
      row.data?.cascadeReasoning === INTEREST_REASONING;
    if (isPostedInterest) {
      const signed = row.direction === "debit" ? amount : -amount;
      group.postedByCurrency.set(
        row.currency,
        (group.postedByCurrency.get(row.currency) ?? 0) + signed,
      );
      group.currencies.add(row.currency);
    } else {
      // Everything else goes to the statement engine, which itself keeps only
      // AR-TRADE rows — so a manual journal parked on AR-OVERDUE is neither
      // principal nor "already posted". Same exclusion the statement applies.
      group.statementRows.push({
        transaction_id: row.transaction_id,
        event_date: row.event_date,
        posted_at: row.posted_at ?? null,
        amount,
        currency: row.currency,
        direction: row.direction,
        account_code: row.account_code,
        description: row.description ?? "",
        data: row.data ?? null,
      });
      group.currencies.add(row.currency);
    }
  }
  return groups;
}

/* ─── the decision function ─────────────────────────────────────────────── */

export function computeInterestPostings(args: {
  entity: CascadeEntity;
  /** All non-void AR rows (trade + overdue) for the entity. */
  arRows: ArEntryRow[];
  /** Per-contact settings keyed by uuid AND legacy id (loadInterestSettings). */
  settingsByKey: Map<string, ContactInterestSettings>;
  /** Accrue up to this calendar date (accrualTodayISO() in production). */
  asOf: string;
}): AccrualPosting[] {
  const { entity, arRows, settingsByKey, asOf } = args;
  const overdueCode = arOverdueAccountForEntity(entity);
  const postings: AccrualPosting[] = [];

  for (const group of groupRowsByContact(arRows, overdueCode)) {
    let settings: ContactInterestSettings | undefined;
    for (const k of group.keys) {
      settings = settingsByKey.get(k);
      if (settings) break;
    }
    // Interest is opt-in: unset, disabled, or rate 0 → this contact never
    // accrues, regardless of how overdue the balance is — UNLESS an invoice
    // carries an explicit per-invoice override (stamped at commit). The
    // override was agreed on the invoice itself, so it accrues even for a
    // contact whose settings are off; the statement engine applies it
    // per-invoice, so passing monthlyRate 0 here charges ONLY the
    // overridden invoices.
    const monthlyRate = settings ? effectiveMonthlyRate(settings) : 0;
    const hasOverride = group.statementRows.some((r) => {
      const o = docLateInterestOverride((r.data ?? {})["lateInterestMonthlyRate"]);
      return o != null && o > 0;
    });
    if (monthlyRate <= 0 && !hasOverride) continue;
    /* Fail closed on an unattributable group: with neither uuid nor legacy
       id the posting could never be matched by the delta read-back on the
       NEXT run, so it would re-post forever (the exact over-charge the
       delta contract exists to prevent). */
    if (hasOverride && monthlyRate <= 0 && !group.contactUuid && group.legacyContactId == null) continue;
    /* Same default the statement route uses for an unconfigured contact
       (DEFAULT_TERMS_DAYS) — a 0-vs-30 split here made the GL accrue from
       a different due date than the customer statement showed. */
    const termsDays = settings?.termsDays ?? DEFAULT_TERMS_DAYS;
    const interestStartDate = settings?.startDate ?? null;

    for (const currency of group.currencies) {
      const stmt = buildContactStatement(
        group.statementRows,
        currency as StatementCurrency,
        // Honor the enrolment startDate exactly as the statement route does, so
        // posted interest never predates enrolment while the customer statement
        // shows it only from startDate (GL and statement stay in parity). The
        // floor governs CONTACT-rate invoices only — the statement engine
        // accrues per-invoice overrides from their own due date (agreed on the
        // invoice itself), and monthlyRate may be 0 here when only overridden
        // invoices accrue (the widened gate above).
        { asOf, monthlyRate, termsDays, interestStartDate },
      );
      const interestAccrued = stmt.summary.interestAccrued;
      const interestPosted = group.postedByCurrency.get(currency) ?? 0;
      /* A malformed prior posting (NaN amount) poisons the delta — and
         NaN < 0.01 is false, so a NaN posting would sail through to the
         GL. Unreadable prior state = fail closed for this contact+currency
         (never fabricate, never NaN). */
      if (!Number.isFinite(interestAccrued) || !Number.isFinite(interestPosted)) continue;
      const interestDelta = round2(interestAccrued - interestPosted);
      if (interestDelta < 0.01) continue;

      let daysOverdue = 0;
      for (const inv of stmt.invoices) {
        if (inv.principalRemaining > 0.005 && inv.daysOverdue > daysOverdue) {
          daysOverdue = inv.daysOverdue;
        }
      }

      /* GL metadata must state the rate that was ACTUALLY applied: an
         override-only contact posts real interest — stamping the contact's
         0% would misrepresent the charge. One distinct applied rate → that
         rate; mixed rates → the contact rate stays (per-invoice truth
         lives on the statement, which display surfaces read). */
      const applied = statementAppliedRates(stmt).filter((r) => r > 0);
      postings.push({
        contactUuid: group.contactUuid,
        legacyContactId: group.legacyContactId,
        contactName: group.contactName,
        currency: currency as StatementCurrency,
        openPrincipal: round2(stmt.summary.principalRemaining),
        interestAccrued: round2(interestAccrued),
        interestPosted: round2(interestPosted),
        interestDelta,
        daysOverdue,
        monthlyRate: applied.length === 1 ? applied[0] : monthlyRate,
        termsDays,
        appliedRates: applied,
      });
    }
  }

  postings.sort((a, b) => b.interestDelta - a.interestDelta);
  return postings;
}

/* ─── the entry-fields builder ──────────────────────────────────────────────
 * Both posting jobs (the in-app commit path and the server cron route) turn an
 * AccrualPosting into a GL entry. The description "(counterparty: …)" suffix
 * and the data object below ARE the engine's delta read-back contract:
 * groupRowsByContact keys attribution on data.legacyContactId + the
 * counterparty uuid, and isPostedInterest keys on data.cascadeReasoning. If the
 * two jobs hand-built these separately, a one-sided edit could make a job's
 * postings invisible to the next run's "already posted" read — and the delta
 * would re-post the FULL accrued amount (the exact double-charge this delta
 * engine exists to kill). One builder, consumed by both, makes that drift
 * structurally impossible. Callers add only direction + account_code (from
 * glForInterestAccrual) and the txn id / event date — the plumbing that
 * legitimately differs between createEntryPair and the cron's raw insert. */
export function buildInterestEntryFields(
  posting: AccrualPosting,
  entity: CascadeEntity,
  asOf: string,
): {
  entity: CascadeEntity;
  type: "journal_auto";
  amount: number;
  currency: StatementCurrency;
  description: string;
  counterparty_contact_id: string | null;
  status: "posted";
  data: {
    cascadeReasoning: string;
    legacyContactId: number | undefined;
    accrualPeriod: string;
    daysOverdue: number;
    monthlyRate: number;
    appliedMonthlyRates?: number[];
    interestAccruedTotal: number;
    interestPostedBefore: number;
  };
} {
  return {
    entity,
    type: "journal_auto",
    amount: posting.interestDelta,
    currency: posting.currency,
    description: `Interest accrual to ${asOf} on ${posting.contactName} (counterparty: ${posting.contactName})`,
    status: "posted",
    // Attribution (uuid + legacy id) makes the posting findable on the next run.
    counterparty_contact_id: posting.contactUuid,
    data: {
      cascadeReasoning: INTEREST_REASONING,
      legacyContactId: posting.legacyContactId,
      accrualPeriod: asOf,
      daysOverdue: posting.daysOverdue,
      monthlyRate: posting.monthlyRate,
      /* Mixed per-invoice rates: record every applied rate so the GL row
         never claims a single rate it didn't charge. Omitted when uniform
         (monthlyRate already tells the whole story). */
      ...(posting.appliedRates.length > 1 ? { appliedMonthlyRates: posting.appliedRates } : {}),
      interestAccruedTotal: posting.interestAccrued,
      interestPostedBefore: posting.interestPosted,
    },
  };
}

/* ─── shared Supabase loaders ───────────────────────────────────────────────
 * Both posting jobs previously carried their own copies (which is how the
 * flat-1.5% drift survived once already). The client is a parameter so the
 * browser client (RLS) and the cron's service-role client both fit. Reads
 * paginate past PostgREST's 1000-row cap — silent truncation here would
 * mean charging interest off an incomplete ledger. */

const PAGE_SIZE = 1000;

/* Keyset pagination (.gt on the ordered id), NOT offset ranges: a concurrent
 * insert mid-scan shifts offsets, which can read the same ledger row twice —
 * a duplicated invoice over-charges. A cursor never re-reads; a row inserted
 * behind the cursor is simply picked up by the next run (the delta heals). */

export async function loadInterestSettings(
  sb: SupabaseClient,
): Promise<Map<string, ContactInterestSettings>> {
  const map = new Map<string, ContactInterestSettings>();
  let cursor: string | null = null;
  for (;;) {
    let q = sb
      .from("contacts")
      .select("id, legacy_id, interest_settings")
      .not("interest_settings", "is", null)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (cursor) q = q.gt("id", cursor);
    const { data, error } = await q;
    if (error) {
      // Pre-migration missing column = genuinely nobody configured → empty map
      // is the truth. Anything else must THROW: an empty map would silently
      // skip every accrual and report the run as a clean success.
      if (error.code === "42703") return map;
      throw new Error(`interest settings read failed: ${error.message}`);
    }
    for (const c of data ?? []) {
      const s = parseInterestSettings(c.interest_settings);
      map.set(String(c.id), s);
      if (c.legacy_id != null) map.set(String(c.legacy_id), s);
    }
    if (!data || data.length < PAGE_SIZE) break;
    cursor = String(data[data.length - 1].id);
  }
  return map;
}

/** Imported ledgers often carry no "(counterparty: …)" tag in descriptions,
 *  so a group's display name can come up "—" even though the uuid is known.
 *  Postings must carry the real name (it lands in the GL description), so
 *  resolve the gaps in one query before posting/previewing. */
export async function resolveMissingContactNames(
  sb: SupabaseClient,
  postings: AccrualPosting[],
): Promise<AccrualPosting[]> {
  const unnamed = postings.filter((p) => p.contactName === "—" && p.contactUuid);
  if (unnamed.length === 0) return postings;
  const ids = Array.from(new Set(unnamed.map((p) => p.contactUuid as string)));
  const { data, error } = await sb.from("contacts").select("id, name").in("id", ids);
  if (error || !data) return postings; // display fallback stays "—"; not fatal
  const names = new Map(data.map((c: { id: string; name: string | null }) => [String(c.id), c.name]));
  for (const p of unnamed) {
    const n = names.get(p.contactUuid as string);
    if (n) p.contactName = n;
  }
  return postings;
}

/** All non-void AR rows (trade + overdue buckets) for an entity. */
export async function fetchEntityArRows(
  sb: SupabaseClient,
  entity: CascadeEntity,
): Promise<ArEntryRow[]> {
  const rows: ArEntryRow[] = [];
  let cursor: string | null = null;
  for (;;) {
    let q = sb
      .from("accounting_entries")
      .select("*")
      .eq("entity", entity)
      .in("account_code", arAccountsForEntity(entity))
      .neq("status", "void")
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (cursor) q = q.gt("id", cursor);
    const { data, error } = await q;
    if (error) {
      throw new Error(`AR ledger read failed: ${error.message}`);
    }
    rows.push(...((data ?? []) as ArEntryRow[]));
    if (!data || data.length < PAGE_SIZE) break;
    cursor = String((data[data.length - 1] as { id: string }).id);
  }
  return rows;
}

/** All non-void AR rows for ONE contact, across the given account buckets.
 *
 *  This is the SQL twin of rowKeys(): a row belongs to a contact by its
 *  counterparty uuid OR its stamped data.legacyContactId — the SAME predicate
 *  the accrual engine groups on. The reason both halves must match: the cascade
 *  write path resolves counterparty_contact_id via lookupContactUuid, which
 *  returns null on a transient read failure or an unsynced contact, while
 *  data.legacyContactId is ALWAYS stamped. A row that lands with a null uuid is
 *  still attributed by the engine (via the legacy key) and accrues interest —
 *  so a uuid-only fetch would post a GL charge the customer statement can't
 *  reproduce. Fetching on either key keeps the GL and the statement in parity.
 *
 *  Both surfaces source contact AR through here so the predicate can't drift.
 *  Keyset pagination (.gt on the ordered id) for the same reason fetchEntityArRows
 *  uses it: offset ranges can re-read a row when a concurrent insert shifts the
 *  window, and a duplicated invoice over-charges. */
export async function loadContactArRows(
  sb: SupabaseClient,
  contact: { uuid: string | null; legacyId: number | null },
  accountCodes: string[],
  // blueOnly: restrict to official-book rows (is_blue = true). A service-role
  // caller bypasses the dual-book RLS, so a blue-tier computation must ask for
  // the filter explicitly — user-scoped callers are unaffected (RLS already
  // hides red rows they can't see, and their default stays the full set).
  opts: { blueOnly?: boolean } = {},
): Promise<ArEntryRow[]> {
  const { uuid, legacyId } = contact;
  if (!uuid && legacyId == null) return [];
  const rows: ArEntryRow[] = [];
  let cursor: string | null = null;
  for (;;) {
    let q = sb
      .from("accounting_entries")
      .select("*")
      .in("account_code", accountCodes)
      .neq("status", "void")
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (opts.blueOnly) q = q.eq("is_blue", true);
    // uuid OR legacy — mirrors rowKeys(). data->>legacyContactId is the JSONB
    // text accessor (same syntax the inbox filters use); legacyId is a number,
    // so there is nothing to escape.
    if (uuid && legacyId != null) {
      q = q.or(`counterparty_contact_id.eq.${uuid},data->>legacyContactId.eq.${legacyId}`);
    } else if (uuid) {
      q = q.eq("counterparty_contact_id", uuid);
    } else {
      q = q.eq("data->>legacyContactId", String(legacyId));
    }
    if (cursor) q = q.gt("id", cursor);
    const { data, error } = await q;
    if (error) {
      throw new Error(`contact AR read failed: ${error.message}`);
    }
    rows.push(...((data ?? []) as ArEntryRow[]));
    if (!data || data.length < PAGE_SIZE) break;
    cursor = String((data[data.length - 1] as { id: string }).id);
  }
  return rows;
}

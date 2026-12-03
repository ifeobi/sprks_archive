/* ── Activity classification — THE single declarative source ───────────────
 *
 * One data module drives BOTH the TypeScript classifier (classification.ts,
 * used by the UI) AND the SQL classifier (audit.event_bucket / event_never_fold,
 * generated into a migration by scripts/gen-audit-classification.mjs). Editing
 * the buckets here and re-running the generator keeps SQL and TS in lock-step —
 * addendum 1 ("classification is ordered, field-aware, single-source").
 *
 * WHAT buckets (brief §Filter band): Stock · Documents · Money · Messages ·
 * Access · Housekeeping · Other. Money is its OWN bucket by law — a value-field
 * change never hides inside Documents (addendum 1, _explorations 2026-07-14).
 *
 * Coverage law: EVERY audited (included) table has an explicit entry in
 * TABLE_BUCKET. A unit test (classification.test.ts) fails when the live
 * registry snapshot contains a table with no entry — the same spirit as the
 * audit-registry predev guard: a new audited table must get a conscious bucket,
 * never silently vanish into a catch-all. The runtime fallback is "other".
 */

export type Bucket =
  | "stock"
  | "documents"
  | "money"
  | "messages"
  | "access"
  | "housekeeping"
  | "other";

export const BUCKETS: Bucket[] = [
  "stock",
  "documents",
  "money",
  "messages",
  "access",
  "housekeeping",
  "other",
];

/* Friendly chip labels (de-slop copy — no raw machine words). */
export const BUCKET_LABEL: Record<Bucket, string> = {
  stock: "Stock",
  documents: "Documents",
  money: "Money",
  messages: "Messages",
  access: "Access",
  housekeeping: "Housekeeping",
  other: "Other",
};

/* Explicit bucket for every audited (included) public table. Grouped by bucket
 * for review; order inside a group is immaterial. Keep in sync with the live
 * registry via classification.test.ts. */
export const TABLE_BUCKET: Record<string, Bucket> = {
  // ── Stock — physical goods, stones/gems, inventory, RFID assets, catalog,
  //    parcels, equipment, movements/fulfillments, auction lots ─────────────
  stones: "stock",
  stone_registry: "stock",
  stone_aliases: "stock",
  stone_claims: "stock",
  stone_claim_actions: "stock",
  stone_events: "stock",
  stone_partners: "stock",
  stone_shown_events: "stock",
  stone_sightings: "stock",
  parcel_bags: "stock",
  catalog_pieces: "stock",
  cert_results: "stock",
  rfid_devices: "stock",
  rfid_tags: "stock",
  rfid_weigh_readings: "stock",
  equipment: "stock",
  auction_lots: "stock",
  consignor_submissions: "stock",
  movement_back_fills: "stock",
  fulfillments: "stock",
  fulfillment_lines: "stock",
  workshop_bag_events: "stock",

  // ── Documents — documents, drafts, offers, inquiries/leads, agreements ────
  documents: "documents",
  document_drafts: "documents",
  offers: "documents",
  offer_outcome_events: "documents",
  inquiries: "documents",
  leads: "documents",
  consignment_agreements: "documents",
  price_list_sends: "documents",

  // ── Money — ledgers, banking, cash, crypto, gold/metals value, payroll,
  //    accounting, billing, price config ─────────────────────────────────────
  accounting_entries: "money",
  accounting_journal_claims: "money",
  auction_journal_posts: "money",
  auction_bids: "money",
  auction_bidder_offers: "money",
  auction_purchases: "money",
  bank_accounts: "money",
  bank_import_batches: "money",
  bank_import_rows: "money",
  bank_statement_sources: "money",
  bank_transactions: "money",
  cash_accounts: "money",
  cash_transactions: "money",
  crypto_transactions: "money",
  crypto_wallets: "money",
  client_gold_ledger: "money",
  metal_transactions: "money",
  metal_pot_events: "money",
  journal_entries: "money",
  journal_lines: "money",
  offer_ledger: "money",
  chart_of_accounts: "money",
  import_account_map: "money",
  billing_periods: "money",
  pay_contracts: "money",
  pay_profiles: "money",
  pay_runs: "money",
  time_entries: "money",
  dunning_reminders: "money",
  consignor_settlements: "money",
  pricing_overrides: "money",

  // ── Messages — inbox conversations, calls, reactions, outreach, inbound ───
  conversations: "messages",
  messages: "messages",
  message_reactions: "messages",
  calls: "messages",
  outreach_intents: "messages",
  website_uploads: "messages",

  // ── Access — auth, roles, permissions, policy, line ownership ─────────────
  profiles: "access",
  team_users: "access",
  roles: "access",
  operator_access: "access",
  operator_capability_trust: "access",
  operator_line_access: "access",
  operator_sip_credentials: "access",
  restricted_operator_login: "access",
  channel_line_owners: "access",
  voice_line_owners: "access",
  policies: "access",
  policy_overrides: "access",
  approval_thresholds: "access",

  // ── Housekeeping — integration/AI/config/system churn ─────────────────────
  integration_connections: "housekeeping",
  ai_agents: "housekeeping",
  ai_billing_settings: "housekeeping",
  ai_capture_rules: "housekeeping",
  agent_feedback: "housekeeping",
  abbreviation_corrections: "housekeeping",
  apple_sync_credentials: "housekeeping",
  apple_pending_imports: "housekeeping",
  attachment_index: "housekeeping",
  inbox_index: "housekeeping",
  routines: "housekeeping",
  flows: "housekeeping",
  notification_rules: "housekeeping",
  cert_api_caps: "housekeeping",
  cert_api_pricing: "housekeeping",
  app_settings: "housekeeping",
  personas: "housekeeping",
  stations: "housekeeping",
  operator_working_hours: "housekeeping",
  working_calendars: "housekeeping",
  voice_lines: "housekeeping",
  seller_voice_profiles: "housekeeping",
  auction_increment_tiers: "housekeeping",

  // ── Other — CRM (contacts/companies), appointments, auctions meta,
  //    production/work-orders, KYC/compliance, contact-check, misc ──────────
  contacts: "other",
  companies: "other",
  contact_dedup_dismissed: "other",
  contact_marketing_opt_out: "other",
  contact_tag_catalogue: "other",
  contact_check_group_decision: "other",
  contact_check_locator: "other",
  contact_check_revision: "other",
  contact_confirmed_stamp: "other",
  contact_kyc_re_review: "other",
  appointments: "other",
  appointment_actions: "other",
  auctions: "other",
  auction_watches: "other",
  bidder_profiles: "other",
  consignor_applications: "other",
  consignor_profiles: "other",
  kyc_documents: "other",
  kyc_profiles: "other",
  production_cards: "other",
  production_step_executions: "other",
  casting_file_log: "other",
  work_orders: "other",
  feedback_pins: "other",
  pending_updates: "other",
};

/* Money-field override (addendum 1, highest precedence): a changed value/weight
 * field classifies the event Money AND makes it never-fold, even on `documents`.
 * Matched case-insensitively against changed_fields. Kept deliberately concrete
 * (real column names across the money-carrying tables) — not a loose substring
 * net that would catch e.g. "created_at". */
export const MONEY_FIELDS: string[] = [
  "total",
  "total_amount",
  "total_usd",
  "total_eur",
  "amount",
  "amount_usd",
  "amount_eur",
  "subtotal",
  "grand_total",
  "price",
  "price_usd",
  "price_eur",
  "unit_price",
  "list_price",
  "asking_price",
  "offer_price",
  "cost",
  "cost_basis",
  "cost_usd",
  "value",
  "value_usd",
  "value_eur",
  "balance",
  "paid_amount",
  "paid",
  "vat_amount",
  "tax_amount",
  "discount",
  "discount_amount",
  "margin",
  "commission",
  "premium",
  "payout",
  "payout_amount",
  "weight_g",
  "weight_grams",
  "gross_weight",
  "net_weight",
  "metal_weight",
  "gold_weight",
  "grams",
  "purity",
  "fineness",
  "karat",
  "carat_price",
  "ppc",
  "rap",
  "discount_pct",
];

/* Core financial ledgers: ANY change is money-sensitive → never-fold + Money
 * regardless of which fields changed. (A ledger row edit is always material.) */
export const MONEY_TABLES: string[] = [
  "accounting_entries",
  "accounting_journal_claims",
  "auction_journal_posts",
  "bank_transactions",
  "bank_import_rows",
  "cash_transactions",
  "crypto_transactions",
  "client_gold_ledger",
  "metal_transactions",
  "metal_pot_events",
  "journal_entries",
  "journal_lines",
  "offer_ledger",
  "pay_runs",
  "consignor_settlements",
  "auction_purchases",
];

/* Custody / movement tables — never-fold (a movement is always individually
 * meaningful; folding could mask a custody chain). */
export const MOVEMENT_TABLES: string[] = [
  "fulfillments",
  "fulfillment_lines",
  "movement_back_fills",
  "metal_pot_events",
  "workshop_bag_events",
];

/* Reversal / void markers — presence in changed_fields forces never-fold. */
export const VOID_FIELDS: string[] = [
  "voided_at",
  "void_reason",
  "voided",
  "reversed_at",
  "reversal_of",
  "reversed",
  "cancelled_at",
  "canceled_at",
];

/* Actions that never fold (discrete, evidentiary). Sign-in/out + deletes. */
export const NEVER_FOLD_ACTIONS: string[] = [
  "delete",
  "truncate",
  "sign_in",
  "sign_out",
];

/* Actions that always land in Access regardless of table (auth events). */
export const ACCESS_ACTIONS: string[] = ["sign_in", "sign_out"];

/* Actions that always land in Messages regardless of table (a send is comms). */
export const MESSAGE_ACTIONS: string[] = ["send"];

/* Actor classes that are "machine" (roll up in the Logbook's per-day line and
 * behave as the Robots facet). Everything that is not a signed-in person. */
export const MACHINE_ACTOR_CLASSES: string[] = [
  "worker",
  "system",
  "ai",
  "agent",
];

/* Business timezone — drives day rails, Today, After-hours, daily rollups,
 * the Ledger's tz label (addendum 5). */
export const BUSINESS_TZ = "Europe/Brussels";

/* After-hours window (local business hours are 07:00–22:00; outside = flagged
 * by the After-hours preset). */
export const BUSINESS_HOURS = { startHour: 7, endHour: 22 };

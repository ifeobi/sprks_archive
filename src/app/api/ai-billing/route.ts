/* /api/ai-billing — the billing-mode control endpoint for Settings → AI Budget.
 *
 * GET  — server-resolved billing picture: which mode is EFFECTIVE right now
 *        (env + toggle), whether the subscription token is even configured
 *        (the toggle renders disabled without it), the plan label, and WHICH
 *        ACCOUNT the plan belongs to (accountEmail / accountLabel — display
 *        strings only, never a credential).
 *        Any signed-in operator may read (mirrors the AI Budget screen's RLS).
 *
 * POST — set/clear the toggle (ai_billing_settings.mode_override), or store the
 *        one-time account label (accountLabel) when the token's own profile
 *        can't tell us the email.
 *        ADMIN-GATED (same bar as /api/team/*): flipping wallets is a
 *        money-path action. Writes via the service role — the tables have no
 *        authenticated write policy, so the API is the only door.
 *
 * The oauth token itself NEVER leaves the server env — this endpoint reports
 * presence as a boolean only (contract FORB-1). The identity fields are the
 * SAME contract: an email/label a human can read, never a token or a tail. */

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { resolveOperatorFromSession } from "@/lib/auth/operatorIdentity.server";
import { isAdminOperator } from "@/lib/auth/adminOperators";
import { uiBillingMode, uiBillingStamp } from "@/logic/agent/anthropicAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** How recent a worker heartbeat must be to trust it over UI-env guessing.
 *  The worker stamps every ~60s; 3 min tolerates a missed beat / redeploy. */
const HEARTBEAT_FRESH_MS = 3 * 60_000;

type WorkerHeartbeat = {
  worker_effective_mode: string | null;
  worker_can_subscription: boolean | null;
  worker_can_api: boolean | null;
  worker_heartbeat_at: string | null;
  mode_override: string | null;
  /* WHY the wallet is what it is (20260803120000). Non-null only while an
     AUTOMATIC switch is in effect — the worker flipping itself off a plan that
     was rejecting. Any manual change clears them (see POST), so these can never
     end up explaining a decision a person made. */
  auto_switched_at: string | null;
  auto_switched_from: string | null;
  auto_switch_reason: string | null;
  auto_switch_detail: string | null;
  auto_revert_after: string | null;
};

/* Same tolerance as readAccountIdentity: Postgres fails the WHOLE select on an
   unknown column, so a database that predates 20260803120000 would blank the
   billing card entirely. Try the full select, fall back to the pre-migration
   column set — a missing explanation is survivable, a blank wallet is not. */
const HEARTBEAT_BASE_COLUMNS =
  "worker_effective_mode, worker_can_subscription, worker_can_api, worker_heartbeat_at, mode_override";
const HEARTBEAT_AUTO_COLUMNS =
  "auto_switched_at, auto_switched_from, auto_switch_reason, auto_switch_detail, auto_revert_after";

async function readWorkerHeartbeat(): Promise<WorkerHeartbeat | null> {
  const admin = serviceClient();
  if (!admin) return null;
  const { data, error } = await admin
    .from("ai_billing_settings")
    .select(`${HEARTBEAT_BASE_COLUMNS}, ${HEARTBEAT_AUTO_COLUMNS}`)
    .eq("id", 1)
    .maybeSingle();
  if (!error) return (data as WorkerHeartbeat | null) ?? null;

  const { data: base } = await admin
    .from("ai_billing_settings")
    .select(HEARTBEAT_BASE_COLUMNS)
    .eq("id", 1)
    .maybeSingle();
  if (!base) return null;
  return {
    ...(base as Omit<
      WorkerHeartbeat,
      "auto_switched_at" | "auto_switched_from" | "auto_switch_reason" | "auto_switch_detail" | "auto_revert_after"
    >),
    auto_switched_at: null,
    auto_switched_from: null,
    auto_switch_reason: null,
    auto_switch_detail: null,
    auto_revert_after: null,
  };
}

/* The REPORTED mode carries codex too (Codex [P2], 2026-08-07). Dropping an
   unrecognised value to null made a codex-running worker read as "we don't
   know", and the card then fell back to its api wording — announcing
   pay-per-use over traffic that costs nothing per call. */
function asMode(v: string | null | undefined): "api" | "subscription" | "codex" | null {
  return v === "api" || v === "subscription" || v === "codex" ? v : null;
}

/* ── Account identity — WHICH Anthropic account the AI runs on ──────────────
 * Ben's ask (brief `ai-usage-visibility.md` §1): the wallet card said only
 * "Connected · key ••••tail" and nothing identified the owning account, so on a
 * machine juggling four Claude logins there was no way to tell which
 * subscription was being spent.
 *
 * Fill order (first non-empty wins):
 *   (a) the stored value on the ai_billing_status row — stamped by the worker
 *       from the token's own profile, or typed once by an admin as a label,
 *   (b) an env override on this service,
 *   (c) null — the card then offers the one-time label input rather than
 *       guessing. A guessed account is worse than an unknown one.
 *
 * The select is TOLERANT of a database that predates the identity columns
 * (20260802140000): Postgres fails the WHOLE select on an unknown column, which
 * would blank the billing card, so a failure falls back to nulls. */
type AccountIdentity = { email: string | null; label: string | null };

function envIdentity(): AccountIdentity {
  const email = process.env.ANTHROPIC_ACCOUNT_EMAIL?.trim();
  const label = process.env.ANTHROPIC_ACCOUNT_LABEL?.trim();
  return { email: email ? email : null, label: label ? label : null };
}

async function readAccountIdentity(): Promise<AccountIdentity> {
  const env = envIdentity();
  const admin = serviceClient();
  if (!admin) return env;
  const { data, error } = await admin
    .from("ai_billing_status")
    .select("account_email, account_label, updated_at")
    .order("updated_at", { ascending: false })
    .limit(5);
  if (error || !data) return env;
  const rows = data as Array<{ account_email: string | null; account_label: string | null }>;
  const stored: AccountIdentity = {
    email: rows.map((r) => r.account_email?.trim()).find((v) => !!v) ?? null,
    label: rows.map((r) => r.account_label?.trim()).find((v) => !!v) ?? null,
  };
  return { email: stored.email ?? env.email, label: stored.label ?? env.label };
}

function heartbeatFresh(hb: WorkerHeartbeat | null): boolean {
  if (!hb?.worker_heartbeat_at) return false;
  const t = Date.parse(hb.worker_heartbeat_at);
  return Number.isFinite(t) && Date.now() - t < HEARTBEAT_FRESH_MS;
}

/** Write the operator-typed account label onto the plan status row(s). Lands on
 *  every plan row so the label reads the same whichever bucket the card shows;
 *  with no status row yet (no subscription call has ever run) it seeds one under
 *  the current plan label carrying identity ONLY — no invented ceiling numbers,
 *  so the meter still honestly says it fills in on the first call. */
async function saveAccountLabel(label: string | null): Promise<NextResponse> {
  const admin = serviceClient();
  if (!admin) return NextResponse.json({ ok: false, error: "service_role_missing" }, { status: 503 });

  const { data: rows, error: readErr } = await admin.from("ai_billing_status").select("plan_label");
  if (readErr) {
    return NextResponse.json({ ok: false, error: `save_failed: ${readErr.message}` }, { status: 502 });
  }
  const labels = ((rows ?? []) as Array<{ plan_label: string }>).map((r) => r.plan_label);

  if (labels.length === 0) {
    const { error } = await admin
      .from("ai_billing_status")
      .upsert({ plan_label: uiBillingStamp().plan_label, account_label: label }, { onConflict: "plan_label" });
    if (error) return NextResponse.json({ ok: false, error: `save_failed: ${error.message}` }, { status: 502 });
    return NextResponse.json({ ok: true, accountLabel: label });
  }

  for (const plan of labels) {
    const { error } = await admin
      .from("ai_billing_status")
      .update({ account_label: label })
      .eq("plan_label", plan);
    if (error) {
      // An unmigrated database (no identity columns yet) fails here — say so
      // plainly instead of pretending the label was saved.
      return NextResponse.json({ ok: false, error: `save_failed: ${error.message}` }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true, accountLabel: label });
}

export async function GET(): Promise<NextResponse> {
  const op = await resolveOperatorFromSession();
  if (!op.ok) return NextResponse.json({ ok: false, error: "not_signed_in" }, { status: 401 });

  const stamp = uiBillingStamp();
  const [hb, identity] = await Promise.all([readWorkerHeartbeat(), readAccountIdentity()]);
  const fresh = heartbeatFresh(hb);

  // The WORKER holds the wallet for ~all AI spend, so its self-reported mode is
  // the truth for the headline when the heartbeat is fresh; the UI env is the
  // fallback only when the worker hasn't reported. Credential presence is OR'd
  // across both services so the toggle isn't falsely disabled when only the
  // worker (or only the UI) has a given credential.
  const effectiveMode = fresh
    ? ((hb?.worker_effective_mode as "api" | "subscription" | null) ?? uiBillingMode())
    : uiBillingMode();

  return NextResponse.json({
    ok: true,
    effectiveMode,
    planLabel: stamp.plan_label,
    subscriptionConfigured:
      Boolean(process.env.ANTHROPIC_OAUTH_TOKEN?.trim()) || (fresh && Boolean(hb?.worker_can_subscription)),
    apiKeyConfigured:
      Boolean(process.env.ANTHROPIC_API_KEY?.trim()) || (fresh && Boolean(hb?.worker_can_api)),
    workerReported: fresh,
    // The shared money header renders an HONEST, age-aware wallet chip from these:
    // what the operator asked for (requestedMode), what the worker last reported
    // running (workerEffectiveMode) and WHEN (workerHeartbeatAt) — so a switch shows
    // "requested X, worker still Y" and a stale/absent heartbeat looks wrong, never
    // quietly normal. The freshness the SERVER trusts for `effectiveMode` stays 3 min
    // (HEARTBEAT_FRESH_MS); the UI derives its own staleness escalation from the raw
    // timestamp. Raw fields only — no wallet-secret ever leaves the server.
    requestedMode: asMode(hb?.mode_override),
    workerEffectiveMode: asMode(hb?.worker_effective_mode),
    workerHeartbeatAt: hb?.worker_heartbeat_at ?? null,
    // Which account the plan belongs to. Both null = we genuinely don't know
    // (old worker, no profile scope, nothing typed) — the card asks rather than
    // inventing an owner.
    accountEmail: identity.email,
    accountLabel: identity.label,
    /* A wallet that changed on its own has to say so wherever it is shown —
       otherwise the next person to look sees an unexplained state change with
       no way to tell an automation from a colleague. All null unless an
       automatic switch is currently in effect. */
    autoSwitchedAt: hb?.auto_switched_at ?? null,
    autoSwitchedFrom: asMode(hb?.auto_switched_from),
    autoSwitchReason: hb?.auto_switch_reason ?? null,
    autoSwitchDetail: hb?.auto_switch_detail ?? null,
    autoRevertAfter: hb?.auto_revert_after ?? null,
  });
}

export async function POST(req: Request): Promise<NextResponse> {
  const op = await resolveOperatorFromSession();
  if (!op.ok) return NextResponse.json({ ok: false, error: "not_signed_in" }, { status: 401 });
  if (!isAdminOperator(op.operatorId)) {
    return NextResponse.json({ ok: false, error: "not_admin" }, { status: 403 });
  }

  let body: { modeOverride?: unknown; accountLabel?: unknown };
  try {
    body = (await req.json()) as { modeOverride?: unknown; accountLabel?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  /* The one-time account label — the guaranteed identity path when the token's
   * own profile endpoint yields no email (proven on Ben's switcher tokens).
   * Same door, same admin gate, same service-role write as the wallet toggle:
   * no second storage mechanism was invented for it. */
  if ("accountLabel" in body) {
    const raw = body.accountLabel;
    if (raw !== null && typeof raw !== "string") {
      return NextResponse.json({ ok: false, error: "accountLabel must be a string or null" }, { status: 400 });
    }
    const label = raw === null ? null : raw.trim().slice(0, 120);
    return saveAccountLabel(label === "" ? null : label);
  }

  const v = body.modeOverride;
  if (v !== null && v !== "api" && v !== "subscription") {
    return NextResponse.json({ ok: false, error: "modeOverride must be 'api' | 'subscription' | null" }, { status: 400 });
  }
  const override: "api" | "subscription" | null = v;

  /* Refuse an override whose credential isn't configured on EITHER service —
   * the worker (the dominant spender) is the one that must honor it, so its
   * heartbeat capability counts even when the UI's own env lacks the token.
   * (contract FORB-2/FORB-3: no silent wrong-wallet, no fake saved state.) */
  const hb = await readWorkerHeartbeat();
  const fresh = heartbeatFresh(hb);
  const canSub = Boolean(process.env.ANTHROPIC_OAUTH_TOKEN?.trim()) || (fresh && Boolean(hb?.worker_can_subscription));
  const canApi = Boolean(process.env.ANTHROPIC_API_KEY?.trim()) || (fresh && Boolean(hb?.worker_can_api));
  if (override === "subscription" && !canSub) {
    return NextResponse.json(
      { ok: false, error: "subscription_token_not_configured" },
      { status: 409 },
    );
  }
  if (override === "api" && !canApi) {
    return NextResponse.json({ ok: false, error: "api_key_not_configured" }, { status: 409 });
  }

  const admin = serviceClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "service_role_missing" }, { status: 503 });
  }
  /* A person choosing a wallet ENDS any automatic switch, full stop. Clearing
     these is what makes the worker's auto-revert refuse to fire (it requires
     auto_switched_at), so the automation can never undo a human — and what
     stops the UI captioning a hand-made choice "switched automatically".
     Cleared on every manual write, including back to "follow server".

     Written unconditionally: on a database that predates 20260803120000 this
     update fails, and failing LOUDLY is correct — a wallet change the operator
     believes was saved but wasn't is the worst outcome on this path. */
  const { error } = await admin
    .from("ai_billing_settings")
    .update({
      mode_override: override,
      auto_switched_at: null,
      auto_switched_from: null,
      auto_switch_reason: null,
      auto_switch_detail: null,
      auto_revert_after: null,
      updated_at: new Date().toISOString(),
      updated_by: op.operatorId,
    })
    .eq("id", 1);
  if (error) {
    return NextResponse.json({ ok: false, error: `save_failed: ${error.message}` }, { status: 502 });
  }
  return NextResponse.json({ ok: true, modeOverride: override });
}

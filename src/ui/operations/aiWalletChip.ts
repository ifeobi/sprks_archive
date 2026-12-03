/* Pure derivation for the AI money home's header wallet chip — no React, no
   client imports, so it unit-tests directly. Turns the raw billing picture into
   the HONEST, age-aware chip: what the worker is effectively running, whether it
   matches what was requested, and how fresh (or stale/absent) its last
   confirmation is. A permanently-pending chip must LOOK wrong, never quietly
   normal (brief acceptance check 8). */

/* `codex` is the ChatGPT-subscription OAuth wallet (2026-08-07). It is
   plan-covered like a subscription, NOT a flavour of the pay-per-use key —
   collapsing it made the chip read "Pay-per-use API" over traffic that costs
   nothing per call (Codex [P2]). */
export type WalletMode = "api" | "subscription" | "codex" | null;

/** The subset of the /api/ai-billing GET the chip reads (structurally compatible
 *  with BillingApiInfo). */
export type WalletChipInput = {
  effectiveMode: WalletMode;
  planLabel: string;
  requestedMode?: WalletMode;
  workerEffectiveMode?: WalletMode;
  workerHeartbeatAt?: string | null;
};

export type WalletChip = {
  tone: "ok" | "pending" | "stale" | "none";
  walletLabel: string;
  status: string;
  title: string;
};

/** Past this age, an unconfirmed switch / stale heartbeat escalates to amber. */
export const STALE_MS = 5 * 60_000;

function modeWord(m: WalletMode | undefined): string {
  return m === "api" ? "pay-per-use" : m === "subscription" ? "subscription" : m === "codex" ? "codex" : "—";
}
function hhmm(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
function ageWord(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 60 / 24)}d ago`;
}

export function deriveWalletChip(
  info: WalletChipInput | null,
  ceilingPct: number | null,
  now: number = Date.now(),
): WalletChip {
  if (!info) return { tone: "none", walletLabel: "AI billing", status: "checking…", title: "" };

  const effective = info.effectiveMode ?? null;
  const requested = info.requestedMode ?? null;
  const workerMode = info.workerEffectiveMode ?? null;
  const hbMs = info.workerHeartbeatAt ? Date.parse(info.workerHeartbeatAt) : NaN;
  const hasBeat = Number.isFinite(hbMs);
  const age = hasBeat ? now - hbMs : null;
  const fresh = age !== null && age < STALE_MS;

  // The wallet to DISPLAY: the worker's own recent report if we have one, else
  // the server-resolved effective (env) mode — labelled honestly either way.
  const shown = fresh && workerMode ? workerMode : effective;
  // A plan label that just says "subscription" would read "subscription
  // subscription" — only prefix a label that adds information.
  const plan = (info.planLabel ?? "").trim();
  const planPart = plan && plan.toLowerCase() !== "subscription" ? plan + " " : "";
  const walletLabel =
    shown === "subscription"
      ? `${planPart}subscription${ceilingPct != null ? ` · ceiling ${ceilingPct}%` : ""}`
      : shown === "codex"
        ? /* No ceiling on this label, deliberately (Codex [P2], 2026-08-07).
             ceilingPct is the MAXIMUM across every fresh plan row, with no
             filter for which plan it belongs to — so right after a switch, or
             whenever both rows are fresh, it would present a CLAUDE window as
             the ChatGPT subscription's ceiling. A number attributed to the
             wrong plan is worse than no number, and it also dodges the
             locale-formatting question the interpolation would raise. */
          "ChatGPT subscription (Codex)"
        : shown === "api"
          ? "Pay-per-use API"
          : "No AI billing configured";

  const confirmed = `confirmed ${hasBeat ? hhmm(info.workerHeartbeatAt!) : ""}`.trim();

  // Adopted: worker recently confirmed AND it matches what was requested (or
  // nothing was explicitly requested — "follow the server").
  if (fresh && (requested === null || requested === workerMode)) {
    return {
      tone: "ok",
      walletLabel,
      status: `worker agrees · ${confirmed}`,
      title: "The worker's ledger matches what the app shows.",
    };
  }

  // A switch was requested but the worker hasn't confirmed it (yet / at all).
  if (requested !== null) {
    const stillPart =
      fresh && workerMode
        ? `worker still ${modeWord(workerMode)}`
        : hasBeat
          ? `worker hasn’t confirmed · last seen ${ageWord(age!)}`
          : "worker hasn’t confirmed · no confirmation yet";
    return {
      tone: fresh ? "pending" : "stale",
      walletLabel,
      status: `switching… requested ${modeWord(requested)}, ${stillPart}`,
      title: "The worker adopts a wallet switch on its next heartbeat; until then this is pending.",
    };
  }

  // No explicit request, but the last worker confirmation is stale or absent —
  // that must look wrong (something's up with the worker), never quietly normal.
  return {
    tone: "stale",
    walletLabel,
    status: hasBeat
      ? `worker hasn’t confirmed — check the worker · last seen ${ageWord(age!)}`
      : "worker hasn’t confirmed yet — check the worker",
    title: "No fresh worker heartbeat — the shown wallet is the server's best guess.",
  };
}

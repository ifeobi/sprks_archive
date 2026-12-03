"use client";

/* AppleSyncStatusPanel — the connected-state status surface for Apple
   sync, split into a Contacts section and a Calendar section.

   Contacts:
     • Account card (who's connected, last sync, Pause / Disconnect / Import)
     • LIVE progress bar during an Import (driven by the active apple_sync_runs
       row over realtime — "Pulling 320 of 812…")
     • "What's being synced" — a field breakdown of the review pile + the
       static ownership table (what's two-way / push-only / never leaves SPRKS)
     • Run history — every past Import, expandable into its per-run manifest

   Calendar:
     • Honest READ-ONLY summary. Calendar uses a SEPARATE connection
       (Integrations → Apple Calendar) — connecting Contacts does NOT connect
       Calendar. This section never touches the calendar backend; it only
       reports state and points to where it's managed.

   Extracted out of AppleContactsTab (the ConnectForm stays there) so the
   connected-state restructure doesn't collide with the connect flow.
   Brief: src/docs/briefs/apple-contacts-sync-status-panel-2026-06-15.md */

import { useMemo, useState } from "react";
import type { useAppleSync, AppleSyncRun } from "@/lib/supabase/useAppleSync";
import { useAppleCalendarConnections } from "@/ui/operations/integrations/useAppleCalendarConnections";
import { useToast } from "@/ui/Toast";
import { useFormat } from "@/lib/format/useFormat";
import { confirmDialog } from "@/ui/confirm";

type SyncHook = ReturnType<typeof useAppleSync>;

function fmtDateTime(iso: string | null): string {
  if (!iso) return "Never";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function StatusChip({ status }: { status: string | null }) {
  if (!status || status === "idle") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-gray-200 bg-gray-50 text-[11px] text-gray-600">
        Idle
      </span>
    );
  }
  const tone = (() => {
    if (status === "success") return "emerald";
    if (status === "syncing") return "blue";
    if (status === "auth_failed") return "red";
    if (status === "rate_limited" || status === "network_error" || status === "parse_error")
      return "amber";
    return "gray";
  })();
  const cls: Record<string, string> = {
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
    blue: "border-blue-200 bg-blue-50 text-blue-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    red: "border-red-200 bg-red-50 text-red-700",
    gray: "border-gray-200 bg-gray-50 text-gray-600",
  };
  const label: Record<string, string> = {
    success: "Last sync OK",
    syncing: "Syncing…",
    auth_failed: "Auth failed",
    rate_limited: "Rate-limited",
    network_error: "Network error",
    parse_error: "Parse error",
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] ${cls[tone]}`}>
      {label[status] ?? status}
    </span>
  );
}

/* ── Live progress bar (active run) ─────────────────────────────────── */

const STAGE_LABEL: Record<string, string> = {
  queued: "Queued…",
  counting: "Counting contacts…",
  pulling: "Pulling contacts…",
  saving: "Saving contacts…",
};
/* An accept-all run (item 3) reuses the pull statuses, so label them for what
   they actually mean here ("Accepting…" not "Pulling…"). */
const ACCEPT_STAGE_LABEL: Record<string, string> = {
  queued: "Queued…",
  counting: "Starting…",
  pulling: "Accepting contacts…",
  saving: "Accepting contacts…",
};
function stageLabel(run: AppleSyncRun): string {
  const map = run.kind === "accept" ? ACCEPT_STAGE_LABEL : STAGE_LABEL;
  return map[run.status] ?? "Working…";
}

function LiveProgress({ run }: { run: AppleSyncRun }) {
  const fmt = useFormat();
  const total = run.total_count ?? 0;
  const processed = run.processed_count ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : null;
  const indeterminate = pct === null;
  return (
    <div className="mt-3 border-t border-gray-100 pt-3">
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
          <span className="text-[12px] font-medium text-gray-800">
            {stageLabel(run)}
          </span>
        </div>
        <span className="text-[11px] text-gray-500 tabular-nums">
          {total > 0 ? `${fmt.number(processed)} of ${fmt.number(total)}` : "…"}
          {pct !== null ? ` · ${fmt.percent(pct, { decimals: 0 })}` : ""}
        </span>
      </div>
      <div className="h-1.5 rounded bg-gray-100 overflow-hidden">
        <div
          className={
            "h-full bg-amber-400 transition-all duration-300 " +
            (indeterminate ? "w-1/3 animate-pulse" : "")
          }
          style={indeterminate ? undefined : { width: `${pct}%` }}
        />
      </div>
      {run.message && (
        <div className="mt-1.5 text-[11px] text-gray-500">{run.message}</div>
      )}
    </div>
  );
}

/* ── "What's being synced" breakdown ────────────────────────────────── */

function SyncingBreakdown({ sync }: { sync: SyncHook }) {
  const fmt = useFormat();
  const pile = sync.pendingImports;
  const agg = useMemo(() => {
    let phones = 0;
    let emails = 0;
    let withCompany = 0;
    let withCountry = 0;
    let vip = 0;
    for (const r of pile) {
      phones += r.phones?.length ?? 0;
      emails += r.emails?.length ?? 0;
      if (r.parsed_company_name) withCompany += 1;
      if (r.parsed_country_flag) withCountry += 1;
      if (r.parsed_vip) vip += 1;
    }
    return { count: pile.length, phones, emails, withCompany, withCountry, vip };
  }, [pile]);

  return (
    <div className="border border-gray-200 rounded-md p-4 bg-white">
      <div className="text-[12px] font-medium text-gray-900 mb-2">
        What&apos;s being synced
      </div>
      {agg.count === 0 ? (
        <div className="text-[12px] text-gray-500 italic mb-3">
          Your review pile is empty. Run an import to pull contacts from iCloud —
          they&apos;ll queue here for review.
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {[
            { label: "contacts", n: agg.count },
            { label: "phones", n: agg.phones },
            { label: "emails", n: agg.emails },
            { label: "with company", n: agg.withCompany },
            { label: "country-tagged", n: agg.withCountry },
            { label: "VIP", n: agg.vip },
          ].map((s) => (
            <span
              key={s.label}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-gray-200 bg-gray-50 text-[11px] text-gray-700"
            >
              <span className="font-medium tabular-nums text-gray-900">
                {fmt.number(s.n)}
              </span>
              {s.label}
            </span>
          ))}
        </div>
      )}
      <div className="text-[11px] text-gray-500 leading-relaxed space-y-1">
        <div>
          <span className="font-medium text-gray-700">From Apple → SPRKS:</span> names,
          phones, emails, addresses, and the structured TYPE field.
        </div>
        <div>
          <span className="font-medium text-gray-700">SPRKS → Apple (one-way):</span> the
          computed display name + company + Department badge — pushed only when you tap
          “Send names to iPhone”, never automatically on accept.
        </div>
        <div>
          <span className="font-medium text-gray-700">Never leaves SPRKS:</span> tags,
          KYC documents, financial events, reliability scores, and AI notes.
        </div>
      </div>
    </div>
  );
}

/* ── Run history (expandable per-run manifest) ──────────────────────── */

function RunHistoryRow({ run }: { run: AppleSyncRun }) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const isDone = run.status === "done";
  const isFailed = run.status === "failed";
  const dot = isDone ? "bg-emerald-500" : isFailed ? "bg-red-500" : "bg-amber-500";
  /* An accept-all run (item 3) reports accepted/linked/failed, not the pull's
     pulled/new/known. */
  const isAccept = run.kind === "accept";
  /* Rows the bulk loop couldn't dedup-check (JWT/RPC outage) are LEFT pending
     for retry — surface them in the collapsed summary so a wholly-deferred run
     never reads as a clean "0 accepted · 0 linked" success (Codex review). */
  const deferred = run.manifest?.couldntCheck ?? 0;
  const summary = isFailed
    ? run.last_error ?? "Failed"
    : isAccept
      ? `${fmt.number(run.new_count)} accepted · ${fmt.number(run.skipped_count)} linked` +
        (deferred ? ` · ${fmt.number(deferred)} left for retry` : "") +
        (run.error_count ? ` · ${fmt.number(run.error_count)} failed` : "")
      : `${fmt.number(run.pulled_count)} pulled · ${fmt.number(run.new_count)} new · ${fmt.number(run.skipped_count)} known` +
        (run.skipped_no_name_count
          ? ` · ${fmt.number(run.skipped_no_name_count)} no-name`
          : "") +
        (run.error_count ? ` · ${fmt.number(run.error_count)} unreadable` : "");
  const manifest = run.manifest ?? {};
  const manifestRows: Array<[string, number | undefined]> = isAccept
    ? [
        ["Accepted", manifest.accepted],
        ["Linked to existing", manifest.linked],
        ["Left for retry", manifest.couldntCheck],
        ["Already decided", manifest.alreadyDecided],
        ["Failed", manifest.failed],
      ]
    : [
        ["Contacts", manifest.contacts],
        ["Phone numbers", manifest.phones],
        ["Email addresses", manifest.emails],
        ["With a company", manifest.withCompany],
        ["Country-tagged", manifest.withCountry],
        ["VIP", manifest.vip],
        ["New to SPRKS", manifest.newCount],
        ["Already known", manifest.skipped],
        ["Skipped (no name)", manifest.skippedNoName],
        ["Unreadable", manifest.parseErrors],
      ];
  const hasManifest = manifestRows.some(([, v]) => typeof v === "number");

  return (
    <div className="border border-gray-200 rounded-md bg-white">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-gray-50/60"
      >
        <span className={"w-1.5 h-1.5 rounded-full shrink-0 " + dot} />
        <span className="text-[12px] text-gray-800 shrink-0 tabular-nums">
          {fmtDateTime(run.started_at)}
        </span>
        <span className="text-[11px] text-gray-500 flex-1 truncate" title={summary}>
          {summary}
        </span>
        {hasManifest && (
          <span className="text-[11px] text-gray-400 shrink-0">
            {open ? "Hide" : "Details"}
          </span>
        )}
      </button>
      {open && hasManifest && (
        <div className="px-3 pb-3 pt-1 border-t border-gray-100">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1">
            {manifestRows
              .filter(([, v]) => typeof v === "number")
              .map(([label, v]) => (
                <div key={label} className="flex items-center justify-between text-[11px]">
                  <span className="text-gray-500">{label}</span>
                  <span className="text-gray-900 tabular-nums">
                    {fmt.number(v as number)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Calendar section (honest read-only) ────────────────────────────── */

function CalendarSection({ onOpenIntegrations }: { onOpenIntegrations?: () => void }) {
  const fmt = useFormat();
  const { connections, loading } = useAppleCalendarConnections();
  const connected = connections.filter((c) => c.status === "connected");
  /* A connection that exists but errored (e.g. expired app password) must
     NOT read as "not connected" — that masks a broken link as absence. */
  const errored = connections.filter((c) => c.status === "error");
  const calendarCount = connected.reduce(
    (n, c) => n + (c.calendars?.length ?? 0),
    0,
  );
  const lastSync = connected
    .map((c) => c.lastSyncAt)
    .filter(Boolean)
    .sort()
    .pop();

  return (
    <div className="max-w-[720px]">
      <div className="text-[13px] font-medium text-gray-900 mb-2">Calendar</div>
      <div className="border border-gray-200 rounded-md p-4 bg-white">
        {loading ? (
          <div className="text-[12px] text-gray-500">Checking calendar connection…</div>
        ) : connected.length > 0 ? (
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span className="text-[13px] text-gray-900">
                Connected · {fmt.number(connected.length)} calendar account
                {connected.length === 1 ? "" : "s"}
                {calendarCount > 0
                  ? ` · ${fmt.number(calendarCount)} calendar${calendarCount === 1 ? "" : "s"}`
                  : ""}
              </span>
            </div>
            <div className="text-[11px] text-gray-500 leading-relaxed">
              Events are read live from iCloud — they aren&apos;t pulled into a review
              pile like contacts. Last checked {fmtDateTime(lastSync ?? null)}.
            </div>
          </div>
        ) : errored.length > 0 ? (
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
            <span className="text-[12px] text-amber-700">
              Apple Calendar connection needs attention — last check failed. Re-test it
              in Integrations.
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-gray-300 shrink-0" />
            <span className="text-[12px] text-gray-600">
              Apple Calendar isn&apos;t connected.
            </span>
          </div>
        )}
        <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between gap-3">
          <div className="text-[11px] text-gray-500">
            Contacts and Calendar use <span className="font-medium">separate</span>{" "}
            connections — connecting one doesn&apos;t connect the other. Calendar is
            managed under Integrations.
          </div>
          {onOpenIntegrations && (
            <button
              type="button"
              onClick={onOpenIntegrations}
              className="shrink-0 px-3 py-1.5 rounded-md border border-gray-200 text-gray-700 text-[12px] font-medium hover:bg-gray-50"
            >
              Open Integrations
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── The panel ──────────────────────────────────────────────────────── */

export function AppleSyncStatusPanel({
  sync,
  onOpenIntegrations,
}: {
  sync: SyncHook;
  onOpenIntegrations?: () => void;
}) {
  const toast = useToast();
  const fmt = useFormat();
  const [importing, setImporting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const cred = sync.credential;
  const activeRun = sync.activeRun;
  /* Past runs only — the active one renders as the live bar above. */
  const pastRuns = useMemo(
    () => sync.runs.filter((r) => r.status === "done" || r.status === "failed"),
    [sync.runs],
  );

  if (!cred) return null;

  /* One derived busy flag — covers both the click→run-row-appears gap and
     the run-done→refetch gap so the button never flashes intermediate
     labels. A run that the hook deems STALE is not in activeRun, so it won't
     keep the button busy. */
  const busy = importing || Boolean(activeRun);
  const importDisabled = busy || cred.paused;

  return (
    <div className="space-y-6">
      {/* ── Contacts ── */}
      <div className="max-w-[720px]">
        <div className="flex items-center justify-between mb-2">
          <div className="text-[13px] font-medium text-gray-900">
            Contacts — connected account
          </div>
          <StatusChip status={cred.last_sync_status} />
        </div>
        <div className="border border-gray-200 rounded-md p-4 bg-white">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="text-[14px] font-medium text-gray-900">{cred.apple_id}</div>
              <div className="text-[11px] text-gray-500">
                Connected {fmtDateTime(cred.connected_at)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await sync.actions.setPaused(!cred.paused);
                  if (res.ok) toast.show(cred.paused ? "Resumed." : "Paused.", "info");
                  else toast.show(`Toggle failed — ${res.error ?? "unknown"}`, "warn");
                }}
                className={`px-3 py-1.5 rounded-md border text-[12px] font-medium ${
                  cred.paused
                    ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                    : "border-gray-200 text-gray-700 hover:bg-gray-50"
                }`}
              >
                {cred.paused ? "Resume sync" : "Pause sync"}
              </button>
              <button
                type="button"
                onClick={() => {
                  confirmDialog({
                    title: `Disconnect ${cred.apple_id}?`,
                    body: "The encrypted password will be deleted, and your pending review pile is cleared too. Contacts you already accepted into SPRKS stay.",
                    confirmLabel: "Disconnect",
                    tone: "red",
                    onConfirm: async () => {
                      const res = await sync.actions.disconnect();
                      if (res.ok) toast.show("Disconnected.", "info");
                      else toast.show(`Disconnect failed — ${res.error ?? "unknown"}`, "warn");
                    },
                  });
                }}
                className="px-3 py-1.5 rounded-md border border-red-200 bg-red-50 text-red-700 text-[12px] font-medium hover:bg-red-100"
              >
                Disconnect
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-[12px] mb-3">
            <div>
              <div className="text-[10px] text-gray-500 uppercase tracking-wider">Last sync</div>
              <div className="text-gray-900 tabular-nums">{fmtDateTime(cred.last_sync_at)}</div>
            </div>
            <div>
              <div className="text-[10px] text-gray-500 uppercase tracking-wider">Pulled</div>
              <div className="text-gray-900 tabular-nums">{fmt.number(cred.last_sync_pulled_count)}</div>
            </div>
            <div>
              <div className="text-[10px] text-gray-500 uppercase tracking-wider">Pushed</div>
              <div className="text-gray-900 tabular-nums">{fmt.number(cred.last_sync_pushed_count)}</div>
            </div>
          </div>
          {cred.last_sync_message && !activeRun && (
            <div className="text-[11px] text-gray-500 mb-3 italic">{cred.last_sync_message}</div>
          )}

          {/* Live progress bar when a run is in flight — Import (pull) OR the
              server-side accept-all (kind-aware labels). Visible here even after
              the tab that started it was closed and reopened (run row + realtime). */}
          {activeRun && <LiveProgress run={activeRun} />}

          <div className="flex items-center gap-2 pt-3 mt-3 border-t border-gray-100">
            <button
              type="button"
              disabled={importDisabled}
              onClick={async () => {
                setImporting(true);
                try {
                  const res = await sync.actions.runImport();
                  if (res.ok) {
                    toast.show(
                      `Pulled ${fmt.number(res.pulled ?? 0)} · ${fmt.number(res.inserted ?? 0)} new in review pile · ${fmt.number(res.skipped ?? 0)} already known.`,
                      "success",
                    );
                  } else if (res.error === "already_running") {
                    toast.show("An import is already running.", "info");
                  } else {
                    toast.show(
                      `Import failed — ${res.error ?? "unknown"} ${res.detail ?? ""}`.trim(),
                      "warn",
                    );
                  }
                } finally {
                  setImporting(false);
                  /* Pull the terminal run state immediately instead of
                     waiting on the next realtime tick. */
                  sync.refresh();
                }
              }}
              className="px-3 py-1.5 rounded-md bg-gray-900 text-white text-[12px] font-medium hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {busy ? "Importing…" : "Import now"}
            </button>
            <button
              type="button"
              disabled={pushing || busy || cred.paused}
              onClick={async () => {
                setPushing(true);
                try {
                  const res = await sync.actions.pushAccepted();
                  const sent = res.pushed ?? 0;
                  const skipped = res.skipped ?? 0;
                  const skipNote =
                    skipped > 0
                      ? ` ${fmt.number(skipped)} no longer on your iPhone — skipped.`
                      : "";
                  if (!res.ok && res.error) {
                    toast.show(
                      `Couldn't send names — ${res.error} ${res.detail ?? ""}`.trim(),
                      "warn",
                    );
                  } else if ((res.total ?? 0) === 0) {
                    toast.show(
                      "No accepted contacts yet — accept some from the review pile first.",
                      "info",
                    );
                  } else if ((res.failed ?? 0) > 0) {
                    toast.show(
                      `Sent ${fmt.number(sent)} name${sent === 1 ? "" : "s"} · ${fmt.number(res.failed ?? 0)} couldn't reach iCloud.${skipNote}`,
                      "warn",
                    );
                  } else {
                    toast.show(
                      `Sent ${fmt.number(sent)} name${sent === 1 ? "" : "s"} to your iPhone.${skipNote}`,
                      "success",
                    );
                  }
                } finally {
                  setPushing(false);
                  sync.refresh();
                }
              }}
              className="px-3 py-1.5 rounded-md border border-gray-200 text-gray-700 text-[12px] font-medium hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {pushing ? "Sending…" : "Send names to iPhone"}
            </button>
            <div className="text-[11px] text-gray-500">
              Pulls every contact from iCloud → parses → queues new ones in the review pile. <span className="text-gray-400">“Send names” writes your accepted contacts’ rich names back to iCloud (your photos stay).</span>
            </div>
          </div>
        </div>
      </div>

      {/* What's being synced */}
      <div className="max-w-[720px]">
        <SyncingBreakdown sync={sync} />
      </div>

      {/* Run history */}
      {pastRuns.length > 0 && (
        <div className="max-w-[720px]">
          <div className="text-[13px] font-medium text-gray-900 mb-2">Import history</div>
          <div className="space-y-1.5">
            {pastRuns.map((r) => (
              <RunHistoryRow key={r.id} run={r} />
            ))}
          </div>
        </div>
      )}

      {/* ── Calendar ── */}
      <CalendarSection onOpenIntegrations={onOpenIntegrations} />
    </div>
  );
}

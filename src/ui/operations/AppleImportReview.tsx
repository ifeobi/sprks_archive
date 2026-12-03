"use client";

/* AppleImportReview — bulk-import review pile UI.
   Renders a dense table of pending Apple contact imports with:
     - confidence bar (so high-confidence rows draw the eye)
     - parsed first / last / company / country
     - phone count + email count
     - per-row Accept / Reject
     - top-bar: bulk-select + "Accept ≥ N% confidence" + Reject all

   Brief: src/docs/briefs/apple-contacts-sync-two-way.md §5 Increment 1
   ("dedicated import review for the first run, then Pending Updates
   for everything thereafter"). */

import { useState, useMemo, useCallback, memo } from "react";
import { useAppleSync, type ApplePendingImport } from "@/lib/supabase/useAppleSync";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import { useFormat } from "@/lib/format/useFormat";

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const tone = value >= 0.8 ? "emerald" : value >= 0.55 ? "blue" : value >= 0.35 ? "amber" : "gray";
  const cls: Record<string, string> = {
    emerald: "bg-emerald-500",
    blue: "bg-accent",
    amber: "bg-amber-500",
    gray: "bg-gray-400",
  };
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-12 h-1 bg-gray-100 rounded overflow-hidden">
        <div className={`h-full ${cls[tone]}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[10px] tabular-nums text-gray-500 w-7">{pct}%</div>
    </div>
  );
}

/* One review-pile row, memoized so toggling a single checkbox (or one row's
   busy state) re-renders ONLY that row — not the whole pile. With up to 5000
   rows on screen, props are kept to primitives + stable callbacks so memo's
   shallow compare holds for every untouched row. */
const ImportRow = memo(function ImportRow({
  row,
  isSelected,
  isBusy,
  keepPrivate,
  onToggle,
  onDecide,
}: {
  row: ApplePendingImport;
  isSelected: boolean;
  isBusy: boolean;
  keepPrivate: boolean;
  onToggle: (id: string) => void;
  onDecide: (id: string, decision: "accept" | "reject") => void;
}) {
  return (
    <tr
      className={`border-b border-gray-50 hover:bg-gray-50/60 ${
        isSelected ? "bg-gray-50" : ""
      }`}
      title={row.rationale}
    >
      <td className="px-3 py-2">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggle(row.id)}
        />
      </td>
      <td className="px-3 py-2">
        <ConfidenceBar value={row.confidence} />
      </td>
      <td className="px-3 py-2 text-gray-900 font-medium truncate" title={row.display_name}>
        {row.display_name}
      </td>
      <td className="px-3 py-2 text-gray-700 truncate" title={row.parsed_company_name ?? ""}>
        {row.parsed_company_name ?? "—"}
      </td>
      <td className="px-3 py-2 text-[15px]">{row.parsed_country_flag ?? ""}</td>
      <td className="px-3 py-2 text-[11px] text-gray-500">
        {row.parsed_vip ? "VIP" : ""}
      </td>
      <td className="px-3 py-2 text-[11px] text-gray-500 tabular-nums">
        {(row.phones?.length ?? 0)}p · {(row.emails?.length ?? 0)}e
      </td>
      <td className="px-3 py-2 text-right">
        <div className="inline-flex gap-1">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onDecide(row.id, "accept")}
            title={keepPrivate ? "Accept — kept private to you" : "Accept — shared with your team"}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40"
          >
            {keepPrivate && (
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            )}
            Accept
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onDecide(row.id, "reject")}
            className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-700 text-[11px] font-medium hover:bg-red-100 disabled:opacity-40"
          >
            Reject
          </button>
        </div>
      </td>
    </tr>
  );
});

export function AppleImportReview() {
  const sync = useAppleSync();
  const toast = useToast();
  const fmt = useFormat();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [threshold, setThreshold] = useState(0.8);
  /* Default OFF = accepted contacts land SHARED with the team (so teammates see
     them + they power inbox auto-matching). Flip ON to keep a batch private to
     the importer for personal/family contacts. Applies to every accept below. */
  const [keepPrivate, setKeepPrivate] = useState(false);

  const rows = sync.pendingImports;
  /* Any Apple run in flight (the server-side accept-all, or an Import pull)
     holds the single-active-run slot, so the bulk controls disable while one is
     going. The accept-all's own live progress shows below, driven by the run
     row over realtime — so it keeps advancing even after a tab close + reopen. */
  const activeRun = sync.activeRun;
  const acceptRun = activeRun?.kind === "accept" ? activeRun : null;
  const importing = Boolean(activeRun);

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someSelected = selected.size > 0 && !allSelected;

  const toggleAll = useCallback(() => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(rows.map((r) => r.id)));
  }, [allSelected, rows]);

  const toggleOne = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const decide = useCallback(
    async (id: string, decision: "accept" | "reject") => {
      setBusy((b) => ({ ...b, [id]: true }));
      try {
        const res = await sync.actions.decide(id, decision, undefined, keepPrivate);
        if (!res.ok) {
          toast.show(`Failed — ${res.error ?? "unknown"} ${res.detail ?? ""}`.trim(), "warn");
        } else if (res.linkedToExisting) {
          /* The card matched a contact already in SPRKS — linked to it instead
             of creating a duplicate (the whole point of dedup-on-import). */
          toast.show("Linked to an existing contact — no duplicate created.", "success");
        }
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      } finally {
        setBusy((b) => {
          const { [id]: _drop, ...rest } = b;
          return rest;
        });
      }
    },
    [sync.actions, toast, keepPrivate],
  );

  const acceptAboveThreshold = useCallback(async () => {
    const targets = rows.filter((r) => r.confidence >= threshold);
    if (targets.length === 0) {
      toast.show(`No contacts at or above ${Math.round(threshold * 100)}% confidence.`, "info");
      return;
    }
    confirmDialog({
      title: `Accept ${targets.length} contacts (≥${Math.round(threshold * 100)}% confidence)?`,
      body: keepPrivate
        ? "Kept private to you — teammates won't see them."
        : "Shared with your team — everyone sees them and they auto-match the inbox.",
      confirmLabel: "Accept",
      onConfirm: async () => {
        const r = await sync.actions.acceptAll(targets.map((t) => t.id), { keepPrivate });
        if (r.ok) {
          toast.show(
            `Accepting ${fmt.number(targets.length)} contacts in the background — you can close this tab.`,
            "success",
          );
        } else if (r.error === "already_running") {
          toast.show("An Apple sync is already running — try again when it finishes.", "info");
        } else {
          toast.show(`Couldn't start — ${r.error ?? "unknown"} ${r.detail ?? ""}`.trim(), "warn");
        }
      },
    });
  }, [rows, threshold, sync.actions, toast, keepPrivate]);

  const bulkAcceptSelected = useCallback(async () => {
    if (selected.size === 0) return;
    confirmDialog({
      title: `Accept ${selected.size} selected contacts?`,
      body: keepPrivate
        ? "Kept private to you — teammates won't see them."
        : "Shared with your team — everyone sees them and they auto-match the inbox.",
      confirmLabel: "Accept",
      onConfirm: async () => {
        const ids = [...selected];
        setSelected(new Set());
        const r = await sync.actions.acceptAll(ids, { keepPrivate });
        if (r.ok) {
          toast.show(
            `Accepting ${fmt.number(ids.length)} contacts in the background — you can close this tab.`,
            "success",
          );
        } else if (r.error === "already_running") {
          toast.show("An Apple sync is already running — try again when it finishes.", "info");
        } else {
          toast.show(`Couldn't start — ${r.error ?? "unknown"} ${r.detail ?? ""}`.trim(), "warn");
        }
      },
    });
  }, [selected, sync.actions, toast, keepPrivate]);

  const bulkRejectSelected = useCallback(async () => {
    if (selected.size === 0) return;
    confirmDialog({
      title: `Reject ${selected.size} selected contacts?`,
      body: "They stay marked rejected so the next pull won't re-propose them.",
      tone: "red",
      confirmLabel: "Reject",
      onConfirm: async () => {
        let okCount = 0;
        let failCount = 0;
        for (const id of selected) {
          const res = await sync.actions.decide(id, "reject");
          if (res.ok) okCount += 1;
          else failCount += 1;
        }
        setSelected(new Set());
        toast.show(`${okCount} rejected · ${failCount} failed.`, okCount > 0 ? "success" : "warn");
      },
    });
  }, [selected, sync.actions, toast]);

  const aboveThresholdCount = useMemo(
    () => rows.filter((r) => r.confidence >= threshold).length,
    [rows, threshold],
  );

  if (rows.length === 0) {
    return (
      <div className="border border-gray-200 rounded-md bg-white p-6 text-center text-[12px] text-gray-500 italic">
        {sync.pendingError
          ? "Couldn’t load the review pile — retrying automatically."
          : "No contacts waiting for review."}
      </div>
    );
  }

  return (
    <div className="border border-gray-200 rounded-md bg-white overflow-hidden">
      {/* Privacy note — accepted imports land SHARED with the team by default
          (so teammates see them + they power inbox auto-matching), with a
          per-batch "Keep private to me" escape for personal contacts.
          (migration 0122 + 2026-06-25 decision.) */}
      <div className="flex items-start justify-between gap-3 px-3 py-2 border-b border-gray-200 bg-gray-50/70">
        <div className="flex items-start gap-2 text-[11px] text-gray-600 leading-relaxed">
          {keepPrivate ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-px shrink-0 text-gray-400" aria-hidden>
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-px shrink-0 text-gray-400" aria-hidden>
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          )}
          <span>
            {keepPrivate ? (
              <>Accepted contacts are kept <span className="font-semibold text-gray-700">private to you</span> — teammates can&rsquo;t see them. Turn this off to add them to the team.</>
            ) : (
              <>Accepted contacts are <span className="font-semibold text-gray-700">shared with your team</span> — everyone sees them and they auto-match incoming WhatsApp &amp; email. Turn on <span className="font-medium text-gray-700">Keep private to me</span> for personal contacts.</>
            )}
          </span>
        </div>
        <label className="flex items-center gap-1.5 shrink-0 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={keepPrivate}
            disabled={importing}
            onChange={(e) => setKeepPrivate(e.target.checked)}
          />
          <span className="text-[11px] font-medium text-gray-700">Keep private to me</span>
        </label>
      </div>

      {/* Live accept-all progress — the loop now runs SERVER-SIDE, so this bar is
          driven by the apple_sync_runs row over realtime. It keeps advancing even
          after the tab is closed and reopened (that's the whole point of item 3). */}
      {acceptRun && (
        <div className="px-3 py-2 border-b border-gray-200 bg-emerald-50/60">
          <div className="flex items-center justify-between gap-3 text-[11px] mb-1">
            <span className="font-medium text-emerald-800 tabular-nums">
              Accepting {fmt.number(acceptRun.processed_count)}
              {acceptRun.total_count ? ` / ${fmt.number(acceptRun.total_count)}` : ""}…
              {acceptRun.error_count > 0 && (
                <span className="text-red-600"> · {fmt.number(acceptRun.error_count)} failed</span>
              )}
            </span>
            <span className="text-emerald-700/80">
              You can close this tab — it keeps going in the background.
            </span>
          </div>
          <div className="h-1.5 w-full bg-emerald-100 rounded overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-[width] duration-300"
              style={{
                width: `${acceptRun.total_count && acceptRun.total_count > 0 ? Math.round((acceptRun.processed_count / acceptRun.total_count) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Bulk action bar */}
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-gray-200 bg-gray-50">
        <div className="flex items-center gap-3 text-[12px]">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected;
              }}
              onChange={toggleAll}
            />
            <span className="text-gray-700">
              {selected.size > 0 ? `${selected.size} selected` : "Select all"}
            </span>
          </label>
          {selected.size > 0 && (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={bulkAcceptSelected}
                className="px-2 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Accept selected
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={bulkRejectSelected}
                className="px-2 py-1 rounded-md border border-red-200 bg-red-50 text-red-700 text-[11px] font-medium hover:bg-red-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Reject selected
              </button>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 text-[12px]">
          <span className="text-gray-600">Bulk accept at ≥</span>
          <select
            value={threshold}
            disabled={importing}
            onChange={(e) => {
              const v = e.target.value;
              setThreshold(parseFloat(v));
            }}
            className="text-[12px] border border-gray-200 rounded-md px-1.5 py-0.5 bg-white disabled:opacity-40"
          >
            <option value="0.9">90%</option>
            <option value="0.8">80%</option>
            <option value="0.7">70%</option>
            <option value="0.55">55%</option>
          </select>
          <button
            type="button"
            disabled={aboveThresholdCount === 0 || importing}
            onClick={acceptAboveThreshold}
            className="px-2 py-1 rounded-md bg-gray-900 text-white text-[11px] font-medium hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Accept {aboveThresholdCount} confident
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="max-h-[640px] overflow-auto">
        <table className="w-full table-fixed text-[12px]">
          <thead className="sticky top-0 bg-white border-b border-gray-200 text-[10px] uppercase text-gray-500 tracking-wider">
            <tr>
              <th className="px-3 py-2 text-left w-8"></th>
              <th className="px-3 py-2 text-left w-28">Confidence</th>
              <th className="px-3 py-2 text-left">Display name</th>
              <th className="px-3 py-2 text-left w-44">Company</th>
              <th className="px-3 py-2 text-left w-12">Flag</th>
              <th className="px-3 py-2 text-left w-12">VIP</th>
              <th className="px-3 py-2 text-left w-16">Channels</th>
              <th className="px-3 py-2 text-right w-32">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r: ApplePendingImport) => (
              <ImportRow
                key={r.id}
                row={r}
                isSelected={selected.has(r.id)}
                isBusy={!!busy[r.id]}
                keepPrivate={keepPrivate}
                onToggle={toggleOne}
                onDecide={decide}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

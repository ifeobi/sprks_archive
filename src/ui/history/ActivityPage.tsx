"use client";

/* Activity — one page, one engine, THREE switchable lenses (Logbook · Ledger ·
 * Dossier). The lens is pure presentation; the filter band, result set and
 * pagination discipline are shared. Lens + filters live in the URL. */

import { useEffect, useMemo, useState } from "react";
import { useSprksNavigate } from "@/ui/chrome/Chrome";
import type { ActivityFilter, Lens, WhenRange } from "./activityTypes";
import { LENSES } from "./activityTypes";
import type { HistoryRow } from "./humanize";
import {
  targetFor,
  consumeActivityScope,
  toggleSubjectScope,
  scopeSinceToDateInput,
  type PageSubjectScope,
} from "./historyNav";
import { useLogbook, useLedger, useDossier, useActivityFacets } from "./useActivity";
import { ActivityFilterBand } from "./ActivityFilterBand";
import { useFeedPrefs, decodePin } from "@/data/feedPrefs";
import { LogbookLens } from "./LogbookLens";
import { LedgerLens } from "./LedgerLens";
import { DossierLens } from "./DossierLens";
import { sinceLabel, fmtInt } from "./humanizeActivity";

/* ── URL state ───────────────────────────────────────────────────────────── */
type PageState = {
  lens: Lens;
  who: string;
  what: string;
  drillTables: string[] | null;
  when: WhenRange;
  from: string;
  to: string;
  q: string;
  preset: string | null;
  includeViews: boolean;
  /** Scope to ONE record — set by the per-record History drawer's "See all →".
      Empty = the normal all-records page. */
  rowPk: string;
};

const DEFAULT_STATE: PageState = {
  lens: "logbook",
  who: "everyone",
  what: "all",
  drillTables: null,
  when: "today",
  from: "",
  to: "",
  q: "",
  preset: null,
  includeViews: false,
  rowPk: "",
};

/* Read filter state from the URL. Called only AFTER mount (never during SSR /
 * the initial client render) so server + client first paint match. */
function readState(): PageState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  const p = new URLSearchParams(window.location.search);
  const lens = p.get("lens");
  const tables = p.get("tables");
  return {
    lens: lens === "ledger" || lens === "dossier" ? lens : "logbook",
    who: p.get("who") || "everyone",
    what: p.get("what") || "all",
    drillTables: tables ? tables.split(",").filter(Boolean) : null,
    when: (["today", "7d", "30d", "custom"].includes(p.get("when") || "") ? p.get("when") : "today") as WhenRange,
    from: p.get("from") || "",
    to: p.get("to") || "",
    q: p.get("q") || "",
    preset: p.get("preset") || null,
    includeViews: p.get("views") === "1",
    rowPk: p.get("rowPk") || "",
  };
}

function writeState(s: PageState) {
  if (typeof window === "undefined") return;
  const p = new URLSearchParams(window.location.search);
  const set = (k: string, v: string | null) => (v ? p.set(k, v) : p.delete(k));
  set("lens", s.lens === "logbook" ? null : s.lens);
  set("who", s.who === "everyone" ? null : s.who);
  set("what", s.what === "all" ? null : s.what);
  set("tables", s.drillTables?.length ? s.drillTables.join(",") : null);
  set("when", s.when === "today" ? null : s.when);
  set("from", s.when === "custom" ? s.from : null);
  set("to", s.when === "custom" ? s.to : null);
  set("q", s.q || null);
  set("preset", s.preset);
  set("views", s.includeViews ? "1" : null);
  set("rowPk", s.rowPk || null);
  const qs = p.toString();
  window.history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : ""));
}

/* Start of the Brussels business day, N days ago, as an ISO instant. Uses
 * Intl.formatToParts (DST-correct) — no Number.toLocaleString. */
const BRUSSELS_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Brussels",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
function startOfBrusselsDay(daysAgo = 0): string {
  // Whole-second precision on BOTH sides: formatToParts truncates to seconds,
  // so a millisecond timestamp would leak sub-second junk into the offset and
  // shift "midnight" off the true instant (same fix as activityRangeWalk.ts).
  const d = new Date(Math.floor((Date.now() - daysAgo * 86400000) / 1000) * 1000);
  const m: Record<string, string> = {};
  for (const p of BRUSSELS_PARTS.formatToParts(d)) m[p.type] = p.value;
  // The same wall-clock instant expressed as if it were UTC, minus the real
  // instant, gives the Brussels offset; subtract it from local midnight.
  const asUtcOfWall = Date.UTC(
    +m.year, +m.month - 1, +m.day,
    m.hour === "24" ? 0 : +m.hour, +m.minute, +m.second,
  );
  const offsetMs = asUtcOfWall - d.getTime();
  return new Date(Date.parse(`${m.year}-${m.month}-${m.day}T00:00:00Z`) - offsetMs).toISOString();
}

function rangeFor(when: WhenRange, fromDate: string, toDate: string): { from?: string; to?: string } {
  if (when === "today") return { from: startOfBrusselsDay(0) };
  if (when === "7d") return { from: new Date(Date.now() - 7 * 86400000).toISOString() };
  if (when === "30d") return { from: new Date(Date.now() - 30 * 86400000).toISOString() };
  // custom
  const from = fromDate ? new Date(fromDate).toISOString() : undefined;
  const to = toDate ? new Date(new Date(toDate).getTime() + 86400000).toISOString() : undefined;
  return { from, to };
}

const SUBTITLE: Record<Lens, string> = {
  logbook: "Who did what, across the records you can see — everything is recorded and can't be edited.",
  ledger: "Every change, one line each, across the records you can see — everything is recorded and can't be edited.",
  dossier: "Grouped by the record that changed, across the records you can see — everything is recorded and can't be edited.",
};

export function ActivityPage() {
  const [state, setState] = useState<PageState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [qDebounced, setQDebounced] = useState("");
  const [liveOn, setLiveOn] = useState(false);
  /* Per-user pinned scope chips (live-feeds Phase 4): a chip filters the whole
     Activity page to that subject. Presentation only — RLS still gates rows. */
  const feedPrefs = useFeedPrefs();
  /* Keys + the words that describe them, as ONE value (see PageSubjectScope):
     a label held separately outlived its scope and named the wrong record. */
  const [scope, setScope] = useState<PageSubjectScope | null>(null);
  const subjectScope = scope?.keys ?? null;
  const navigate = useSprksNavigate();

  // hydrate from URL after mount (SSR-safe — first paint uses DEFAULT_STATE).
  // Deferred out of the synchronous effect body (external-system read).
  useEffect(() => {
    const s = readState();
    /* A feed sent us here with "open the full history" — adopt ITS subject
       scope, so Priya's feed opens Priya's history and not everyone's. */
    const handoff = consumeActivityScope();
    queueMicrotask(() => {
      setState(s);
      setQDebounced(s.q.trim());
      if (handoff) {
        setScope({ keys: handoff.keys.join(" "), label: handoff.label });
        /* Adopt the FEED's own range, not a rolling window. The rows it showed
           span its whole history, so arriving on "Today" would read as an empty
           record — and arriving on a fixed 30 days would quietly drop every
           older event while the link that brought the reader here said "full
           history". A feed with no cutover hands over no bound: unbounded. */
        setState((prev) => ({
          ...prev,
          when: "custom",
          from: scopeSinceToDateInput(handoff.since),
          to: "",
        }));
      }
      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (hydrated) writeState(state);
  }, [state, hydrated]);

  useEffect(() => {
    const h = setTimeout(() => setQDebounced(state.q.trim()), 300);
    return () => clearTimeout(h);
  }, [state.q]);

  const update = (patch: Partial<PageState>) => setState((s) => ({ ...s, ...patch }));

  const range = useMemo(
    () => rangeFor(state.when, state.from, state.to),
    [state.when, state.from, state.to],
  );
  const personSelected = state.who !== "everyone" && state.who !== "robots";

  const baseFilter: ActivityFilter = useMemo(
    () => ({
      tables: state.drillTables ?? undefined,
      rowPk: state.rowPk || undefined,
      buckets: state.what !== "all" && !state.drillTables ? [state.what] : undefined,
      actorIds: personSelected ? [state.who] : undefined,
      q: qDebounced || undefined,
      from: range.from,
      to: range.to,
      includeViews: state.includeViews,
      preset: state.preset ?? undefined,
      // A pinned scope carries every subject-key form for the record space-joined
      // (Finding 7 — a contact pins BOTH contact:<uuid> and contact:<legacy_id>);
      // split it back into the key array the reader &&-matches. A legacy
      // single-key pin has no space and yields the same one-element array as before.
      subjectKeys: subjectScope ? subjectScope.split(/\s+/).filter(Boolean) : undefined,
    }),
    [state.drillTables, state.rowPk, state.what, state.who, personSelected, qDebounced, range, state.includeViews, state.preset, subjectScope],
  );

  const robots = state.who === "robots";
  const everyone = state.who === "everyone";

  const logbookFilter = useMemo<ActivityFilter>(
    () => ({ ...baseFilter, machine: robots ? "only" : undefined }),
    [baseFilter, robots],
  );
  const ledgerFilter = useMemo<ActivityFilter>(
    () => ({ ...baseFilter, machine: everyone ? "exclude" : robots ? "only" : undefined }),
    [baseFilter, everyone, robots],
  );
  const dossierFilter = useMemo<ActivityFilter>(
    () => ({ ...baseFilter, machine: robots ? "only" : undefined }),
    [baseFilter, robots],
  );
  const facetsFilter = useMemo<ActivityFilter>(
    () => ({ ...baseFilter, machine: robots ? "only" : undefined }),
    [baseFilter, robots],
  );

  const {
    facets,
    loading: facetsLoading,
    error: facetsError,
    reload: reloadFacets,
  } = useActivityFacets(facetsFilter);

  /* Load ONLY the active lens (+ facets) up front — firing all three lenses at
   * once was 4 concurrent heavy scans and the 30d statement-timeout cause. The
   * other two warm in the background AFTER the active lens has painted, so
   * switching still finds data ready (no blank flash). Warmth is keyed to the
   * CURRENT filters: a filter change makes the warm key stale, so only the
   * active lens + facets hit the database immediately; the others re-warm
   * 1.5s after the active lens paints (their stale rows stay visible until
   * then — the no-blank-flash behavior on switch). */
  const baseKey = JSON.stringify(baseFilter);
  const [warmKey, setWarmKey] = useState<string | null>(null);
  const warmOthers = warmKey === baseKey;

  const logbook = useLogbook(logbookFilter, {
    showMachine: !everyone,
    liveTail: liveOn && state.lens === "logbook",
    enabled: hydrated && (state.lens === "logbook" || warmOthers),
  });
  const ledger = useLedger(ledgerFilter, {
    liveTail: liveOn && state.lens === "ledger",
    enabled: hydrated && (state.lens === "ledger" || warmOthers),
  });
  const dossier = useDossier(dossierFilter, {
    liveTail: liveOn && state.lens === "dossier",
    enabled: hydrated && (state.lens === "dossier" || warmOthers),
  });

  const active =
    state.lens === "logbook" ? logbook : state.lens === "ledger" ? ledger : dossier;

  const activeLoading = active.loading;
  useEffect(() => {
    if (hydrated && !activeLoading && !warmOthers) {
      const h = setTimeout(() => setWarmKey(baseKey), 1500);
      return () => clearTimeout(h);
    }
  }, [hydrated, activeLoading, warmOthers, baseKey]);

  function onOpenLink(row: HistoryRow) {
    navigate(targetFor(row));
  }

  function exportCsv() {
    const p = new URLSearchParams();
    const f = { ...baseFilter, machine: robots ? "only" : undefined } as ActivityFilter;
    if (f.tables?.length) p.set("tables", f.tables.join(","));
    if (f.buckets?.length) p.set("buckets", f.buckets.join(","));
    if (f.actorIds?.length) p.set("actorIds", f.actorIds.join(","));
    if (f.q) p.set("q", f.q);
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
    if (f.includeViews) p.set("includeViews", "1");
    if (f.preset) p.set("preset", f.preset);
    if (f.machine) p.set("machine", f.machine);
    p.set("format", "csv");
    window.location.href = `/api/record-history?${p.toString()}`;
  }

  const since = sinceLabel(facets.since);

  return (
    <div className="px-6 py-6 max-w-5xl">
      {/* Header */}
      <div className="flex items-start justify-between mb-4 gap-4">
        <div>
          <div className="text-[15px] font-semibold text-gray-900 mb-1">Activity</div>
          <div className="text-[12px] text-gray-500">{SUBTITLE[state.lens]}</div>
          <div className="text-[10px] text-gray-400 mt-1 tabular-nums">
            {facetsError ? (
              <button
                onClick={reloadFacets}
                className="underline underline-offset-2 hover:text-gray-600"
                title={facetsError}
              >
                counts unavailable — retry
              </button>
            ) : facetsLoading ? (
              "counting\u2026"
            ) : (
              <>
                {fmtInt(facets.total)} event{facets.total === 1 ? "" : "s"} in view
                {since ? ` \u00b7 records available since ${since}` : ""}
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setLiveOn((v) => !v)}
            className={
              "px-3 py-1.5 text-[12px] font-medium rounded-md border transition-colors " +
              (liveOn
                ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")
            }
            title="Buffer new activity behind a pill — never yanks the page"
          >
            {liveOn ? "● Live tail" : "Live tail"}
          </button>
          <button
            onClick={exportCsv}
            className="px-3 py-1.5 text-[12px] font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
          >
            Export CSV
          </button>
        </div>
      </div>

      {/* Lens switcher */}
      <div className="flex items-center gap-2 mb-4">
        <div className="inline-flex rounded-md border border-gray-200 overflow-hidden" role="tablist" aria-label="Activity lens">
          {LENSES.map((l) => (
            <button
              key={l.id}
              role="tab"
              aria-selected={state.lens === l.id}
              onClick={() => update({ lens: l.id })}
              className={
                "px-3.5 py-1.5 text-[12px] font-medium transition-colors " +
                (state.lens === l.id
                  ? "bg-gray-900 text-white"
                  : "bg-white text-gray-600 hover:bg-gray-50")
              }
            >
              {l.label}
            </button>
          ))}
        </div>
        {liveOn && (
          <button
            onClick={() => active.setPaused(!active.paused)}
            className="px-2.5 py-1.5 text-[11px] rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
            title="Freeze new rows and fold boundaries"
          >
            {active.paused ? "▶ Resume" : "⏸ Pause"}
          </button>
        )}
      </div>

      {/* Record scope — arriving from a record's History drawer ("See all →")
          filters this whole page to that one record. Say so loudly and give a
          one-click way out: a silently-scoped Activity page reads as "the
          company did almost nothing today", which is a lie. */}
      {state.rowPk && (
        <div className="mb-3 flex items-center gap-2 px-3 py-2 rounded-md border border-gray-200 bg-gray-50 text-[11px] text-gray-700">
          <span className="shrink-0 text-gray-400">Showing one record only</span>
          <span className="font-medium truncate">
            {state.drillTables?.length ? `${state.drillTables[0]} · ` : ""}
            {state.rowPk}
          </span>
          <button
            type="button"
            onClick={() => update({ rowPk: "", drillTables: null })}
            className="ml-auto shrink-0 px-2 py-0.5 text-[10px] border border-gray-300 rounded bg-white text-gray-700 hover:bg-gray-100"
            title="Clear the record scope and show all activity"
          >
            Show everything
          </button>
        </div>
      )}

      {/* Subject scope — handed over from a feed's "open the full history", or
          tapped on a pinned chip. Same loudness rule as the record scope above:
          a silently-scoped page reads as "almost nothing happened", which is a
          lie. The name shown is the scope's OWN label, so it changes with it. */}
      {scope && (
        <div className="mb-3 flex items-center gap-2 px-3 py-2 rounded-md border border-gray-200 bg-gray-50 text-[11px] text-gray-700">
          <span className="shrink-0 text-gray-400">Showing one record only</span>
          <span className="font-medium truncate">{scope.label}</span>
          <button
            type="button"
            onClick={() => setScope(null)}
            className="ml-auto shrink-0 px-2 py-0.5 text-[10px] border border-gray-300 rounded bg-white text-gray-700 hover:bg-gray-100"
            title="Clear this record's scope and show all activity"
          >
            Show everything
          </button>
        </div>
      )}

      {/* Filter band */}
      {/* Pinned scope chips (live-feeds Phase 4) — the Discord channel-list
          feeling with no new surface: tap a pin to filter the whole page to
          that subject; tap again to clear. Manage pins in Account → My feeds. */}
      {feedPrefs.prefs.pinnedScopes.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap mb-3">
          <span className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mr-1">Pinned</span>
          {feedPrefs.prefs.pinnedScopes.map((enc) => {
            const pin = decodePin(enc);
            const active = subjectScope === pin.scope;
            return (
              <button
                key={pin.scope}
                onClick={() =>
                  setScope((cur) => toggleSubjectScope(cur, { keys: pin.scope, label: pin.label }))
                }
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${active ? "bg-gray-900 text-white border-gray-900" : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}
              >
                {pin.label}
              </button>
            );
          })}
          {scope && (
            <button
              onClick={() => setScope(null)}
              className="px-2 py-1 rounded-md text-[11px] text-gray-400 hover:text-gray-700"
            >
              clear
            </button>
          )}
        </div>
      )}

      <ActivityFilterBand
        facets={facets}
        facetsLoading={facetsLoading}
        who={state.who}
        setWho={(w) => update({ who: w })}
        what={state.what}
        setWhat={(b) => update({ what: b })}
        drillTables={state.drillTables}
        setDrillTables={(t) => update({ drillTables: t })}
        when={state.when}
        setWhen={(w) => update({ when: w })}
        from={state.from}
        to={state.to}
        setFrom={(v) => update({ from: v })}
        setTo={(v) => update({ to: v })}
        qRaw={state.q}
        setQRaw={(v) => update({ q: v })}
        preset={state.preset}
        setPreset={(pr) => update({ preset: pr })}
        includeViews={state.includeViews}
        setIncludeViews={(v) => update({ includeViews: v })}
      />

      {/* Live-tail pill (buffered — click to apply) */}
      {liveOn && active.pendingCount > 0 && (
        <div className="flex justify-center -mt-1 mb-2">
          <button
            onClick={active.applyPending}
            className="px-3 py-1 text-[11px] font-medium rounded-full border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 shadow-sm"
          >
            {active.pendingCount} new — show
          </button>
        </div>
      )}

      {/* The lens */}
      <div className="rounded-lg border border-gray-200 bg-white p-4 min-h-[220px]">
        {active.error ? (
          <div className="py-8 text-center">
            <div className="text-[12px] text-gray-600 mb-2">{active.error}</div>
            <button
              onClick={() => active.reload()}
              className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50"
            >
              Retry
            </button>
          </div>
        ) : active.loading && active.items.length === 0 ? (
          <div className="text-[12px] text-gray-400 py-8 text-center">Loading activity…</div>
        ) : (
          <>
            {state.lens === "logbook" && (
              <LogbookLens
                rows={logbook.items}
                baseFilter={logbookFilter}
                onOpenLink={onOpenLink}
                hasMore={logbook.hasMore}
              />
            )}
            {state.lens === "ledger" && (
              <LedgerLens
                rows={ledger.items}
                machineHiddenCount={everyone ? facets.machineTotal : 0}
                onShowMachine={() => update({ who: "robots" })}
                onOpenLink={onOpenLink}
                preset={state.preset}
              />
            )}
            {state.lens === "dossier" && (
              <DossierLens cards={dossier.items} baseFilter={dossierFilter} onOpenLink={onOpenLink} />
            )}

            {active.hasMore && (
              <div className="pt-3 text-center">
                <button
                  onClick={active.loadMore}
                  disabled={active.loading}
                  className="px-3 py-1.5 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-40"
                >
                  {active.loading ? "Loading…" : state.lens === "dossier" ? "Load older records" : "Load older"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}


"use client";

/* Logbook lens (default) — the doorman's logbook. ONE line per entry, ONE rail:
 * every row type (human single, fold, machine rollup, message rollup and the
 * expanded children) renders on the same `.feed-row` grid, so there is exactly
 * one left edge in the feed instead of the four the redesign started from.
 * Machine churn still collapses to one quiet line per day; folds show ×N +
 * first–last and expand to every immutable event, paged, never in a nested
 * scroller. Day boundaries are the only hard rules; rows band quietly.
 * Brief: briefs/activity-feed-one-line-rail-2026-07-25.md */

import { useEffect, useMemo, useRef, useState } from "react";
import type { FeedCursor, FeedRow, ActivityFilter } from "./activityTypes";
import { presetEmpty } from "./activityTypes";
import type { HistoryRow } from "./humanize";
import { actionTone, humanActorName } from "./humanize";
import {
  ToneDot,
  ActorAvatar,
  BookCell,
  MachineGlyph,
  ChildPager,
  CHILD_PAGE_FIRST,
  CHILD_PAGE_STEP,
  CHILD_FETCH_LIMIT,
  ExpandDiff,
  FoldChildren,
  RailRow,
  TONE_TEXT,
  useFeedSubject,
} from "./ActivityShared";
import {
  feedRowToHistory,
  verbFor,
  verbIsIntransitive,
  recordLabel,
  sectionLabelFor,
  machineWords,
  fmtInt,
  fmtTime,
  foldRange,
  dayKey,
  dayLabel,
} from "./humanizeActivity";
import { fetchEvents } from "./activityClient";

type OpenLink = (row: HistoryRow) => void;

/* The row sentence. The section word ("Inquiries") renders on the GLOBAL
 * Activity page only — on a subject feed the sentence already names the type
 * (11 of the 13 registered tables repeat it) and the SHOW chips above the feed
 * already carry the category affordance. */
function HeadSentence({ row, fold }: { row: FeedRow; fold?: boolean }) {
  const subject = useFeedSubject();
  const tone = actionTone(row.action);
  const verb = verbFor(row.action);
  const intransitive = verbIsIntransitive(row.action);
  const shownLabel = recordLabel(row, subject?.name);
  const capturedLabel = recordLabel(row);
  return (
    <>
      <span className="font-semibold text-gray-800">{humanActorName(row.actorLabel)}</span>{" "}
      <span className={TONE_TEXT[tone]}>{verb}</span>
      {!intransitive && (
        <>
          {" "}
          {/* The label as the spine captured it stays reachable on hover
              whenever the subject-field strip shortened it — the audited text
              is never destroyed, only shortened for reading. */}
          <span
            className="font-semibold text-gray-800"
            title={shownLabel !== capturedLabel ? capturedLabel : undefined}
          >
            {shownLabel}
          </span>
        </>
      )}
      {fold && (
        <>
          {" "}
          <span className="text-[10px] text-gray-400 tabular-nums">
            ×{row.n} · {foldRange(row.firstAt, row.lastAt)}
          </span>
        </>
      )}
      {row.adminOnly && (
        <>
          {" "}
          <span className="text-[10px] uppercase tracking-wide text-gray-400">admin</span>
        </>
      )}
      {/* The section word is demoted to the tail — so it is the FIRST thing the
          truncation drops when the container narrows — and it renders on the
          global Activity page ONLY (no subject in context). */}
      {subject === null && (
        <>
          {" "}
          <span className="text-[10px] uppercase tracking-wide text-gray-400">
            {sectionLabelFor(row.tableName)}
          </span>
        </>
      )}
    </>
  );
}

function SingleRow({
  row,
  zebra,
  onOpenLink,
}: {
  row: FeedRow;
  zebra: boolean;
  onOpenLink?: OpenLink;
}) {
  const [open, setOpen] = useState(false);
  const hist = feedRowToHistory(row);
  const expandable =
    (row.changedFields?.length ?? 0) > 0 || Boolean(row.intent) || Boolean(row.onBehalfOf);
  const canOpen = !expandable && Boolean(onOpenLink);
  const tone = actionTone(row.action);
  return (
    <div>
      <RailRow
        time={fmtTime(row.at)}
        dot={<ToneDot tone={tone} />}
        book={<BookCell entity={row.entity} />}
        face={<ActorAvatar row={hist} />}
        caret={expandable ? (open ? "▾" : "▸") : canOpen ? "›" : ""}
        zebra={zebra}
        onClick={
          expandable ? () => setOpen((v) => !v) : canOpen ? () => onOpenLink?.(hist) : undefined
        }
      >
        <HeadSentence row={row} />
      </RailRow>
      {open && <ExpandDiff row={hist} onOpenLink={onOpenLink} />}
    </div>
  );
}

function FoldRow({
  row,
  zebra,
  baseFilter,
  onOpenLink,
  onOpenFullHistory,
}: {
  row: FeedRow;
  zebra: boolean;
  baseFilter: ActivityFilter;
  onOpenLink?: OpenLink;
  onOpenFullHistory?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const tone = actionTone(row.action);
  return (
    <div>
      <RailRow
        time={fmtTime(row.lastAt)}
        dot={<ToneDot tone={tone} />}
        book={<BookCell entity={row.entity} />}
        face={<ActorAvatar row={feedRowToHistory(row)} />}
        caret={open ? "▾" : "▸"}
        zebra={zebra}
        onClick={() => setOpen((v) => !v)}
      >
        <HeadSentence row={row} fold />
      </RailRow>
      {open && (
        <FoldChildren
          fold={row}
          baseFilter={baseFilter}
          onOpenLink={onOpenLink}
          onOpenFullHistory={onOpenFullHistory}
        />
      )}
    </div>
  );
}

/* The quiet per-day machine rollup line + its (paged) child events. Same grid
 * as every other row — the ⚙ goes in the face cell, so machine text no longer
 * starts 20px left of every human row. */
function MachineDayRow({
  row,
  zebra,
  baseFilter,
  onOpenFullHistory,
}: {
  row: FeedRow;
  zebra: boolean;
  baseFilter: ActivityFilter;
  onOpenFullHistory?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <RailRow
        time="all day"
        timeItalic
        dot={
          <span
            className="w-2 h-2 rounded-full bg-gray-300 ring-2 ring-white shrink-0 inline-block"
            aria-hidden="true"
          />
        }
        book={<BookCell entity={row.entity} rollup />}
        face={<MachineGlyph />}
        caret={open ? "▾" : "▸"}
        zebra={zebra}
        onClick={() => setOpen((v) => !v)}
        muted
      >
        <span className="font-medium text-gray-500">Sprks background</span>{" "}
        kept things in sync — {machineWords(row.machineSummary, row.n)}
      </RailRow>
      {open && (
        <MachineDayChildren row={row} baseFilter={baseFilter} onOpenFullHistory={onOpenFullHistory} />
      )}
    </div>
  );
}

function MachineDayChildren({
  row,
  baseFilter,
  onOpenFullHistory,
}: {
  row: FeedRow;
  baseFilter: ActivityFilter;
  onOpenFullHistory?: () => void;
}) {
  const subject = useFeedSubject();
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [cursor, setCursor] = useState<FeedCursor>(null);
  const [loading, setLoading] = useState(true);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [shown, setShown] = useState(CHILD_PAGE_FIRST);
  const stopped = useRef(false);

  /* The day rollup's OWN count of machine events — authoritative. Truncation is
     read from the server's cursor, never inferred from how many rows a page
     happened to return (a client-side filter after the fetch would swallow the
     truncation signal entirely). */
  const total = row.machineSummary?.n ?? row.n;

  const childFilter = useMemo<ActivityFilter>(() => {
    const to = row.lastAt ? new Date(new Date(row.lastAt).getTime() + 1000).toISOString() : undefined;
    return {
      ...baseFilter,
      buckets: undefined,
      preset: undefined,
      from: row.firstAt ?? undefined,
      to,
      includeViews: true,
      /* Machine-only is a SERVER filter (p_machine='only' → actor_class <> 'user').
         Filtering client-side after a capped fetch is what made a truncated day
         look complete. */
      machine: "only",
    };
  }, [baseFilter, row.firstAt, row.lastAt]);

  useEffect(() => {
    stopped.current = false;
    setLoading(true);
    setRows([]);
    setCursor(null);
    setShown(CHILD_PAGE_FIRST);
    fetchEvents(childFilter, { limit: CHILD_FETCH_LIMIT })
      .then((r) => {
        if (stopped.current) return;
        setRows(r.rows);
        setCursor(r.nextCursor);
        setLoading(false);
      })
      .catch(() => {
        if (!stopped.current) setLoading(false);
      });
    return () => {
      stopped.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.headId, row.bizDay]);

  const showMore = () => {
    const next = shown + CHILD_PAGE_STEP;
    setShown(next);
    if (next > rows.length && cursor && rows.length < total && !fetchingMore) {
      setFetchingMore(true);
      fetchEvents(childFilter, { limit: CHILD_FETCH_LIMIT, cursor })
        .then((r) => {
          if (stopped.current) return;
          setRows((prev) => [...prev, ...r.rows]);
          setCursor(r.nextCursor);
          setFetchingMore(false);
        })
        .catch(() => {
          if (!stopped.current) setFetchingMore(false);
        });
    }
  };

  if (loading)
    return <div className="pl-3 py-1.5 text-[10px] text-gray-400">Loading background updates…</div>;
  if (rows.length === 0)
    return <div className="pl-3 py-1.5 text-[10px] text-gray-400">No background updates in range.</div>;
  return (
    <div>
      {rows.slice(0, shown).map((r) => (
        <RailRow
          key={r.id}
          time={fmtTime(r.at)}
          dot={<span className="w-px h-[34px] bg-gray-200 inline-block" aria-hidden="true" />}
          book={<BookCell entity={r.entity} />}
          face={null}
          muted
        >
          <span className="text-gray-400">{humanActorName(r.actorLabel)}</span>{" "}
          <span className="text-gray-400">{verbFor(r.action)}</span>{" "}
          <span className="text-gray-500">{recordLabel(r, subject?.name)}</span>
        </RailRow>
      ))}
      <ChildPager
        visible={shown}
        loaded={rows.length}
        total={total}
        canFetchMore={Boolean(cursor)}
        loading={fetchingMore}
        onMore={showMore}
        onOpenFullHistory={onOpenFullHistory}
      />
    </div>
  );
}

/* The daily message rollup (locked decision 2/6): one quiet line per business
 * day — "N messages · M threads". Full threads stay in the Inbox; nothing here
 * pings. Only appears in the per-subject feeds (p_roll_messages). */
function MessageDayRow({
  row,
  zebra,
  onOpenMessages,
}: {
  row: FeedRow;
  zebra: boolean;
  onOpenMessages?: () => void;
}) {
  const n = row.machineSummary?.n ?? row.n;
  const threads = row.machineSummary?.threads ?? 0;
  return (
    <RailRow
      time="day"
      timeItalic
      dot={
        <span
          className="w-2 h-2 rounded-full bg-accent/60 ring-2 ring-white shrink-0 inline-block"
          aria-hidden="true"
        />
      }
      book={<BookCell entity={row.entity} rollup />}
      face={<MachineGlyph />}
      caret={onOpenMessages ? "›" : ""}
      zebra={zebra}
      onClick={onOpenMessages}
      title={onOpenMessages ? "Open Inbox" : undefined}
    >
      <span className="font-medium text-gray-600">
        {fmtInt(n)} message{n === 1 ? "" : "s"}
      </span>
      {threads > 0 && (
        <span className="text-gray-400">
          {" "}
          · {fmtInt(threads)} thread{threads === 1 ? "" : "s"}
        </span>
      )}
      {onOpenMessages && <span className="text-gray-400"> — open Inbox</span>}
    </RailRow>
  );
}

/* How many immutable events a feed row stands for — used by the day rule's
   count so the divider states the day's real size, not the row count. */
function eventWeight(r: FeedRow): number {
  if (r.kind === "machine_day" || r.kind === "message_day") return r.machineSummary?.n ?? r.n;
  if (r.kind === "fold") return r.n;
  return 1;
}

/* The row list without day rules — reused verbatim by the Dossier card's inline
 * mini-timeline (brief §Dossier: "REUSES the Logbook's row + expand"). */
export function FeedRowList({
  rows,
  baseFilter,
  onOpenLink,
  onOpenMessages,
  onOpenFullHistory,
  zebraFrom = 0,
}: {
  rows: FeedRow[];
  baseFilter: ActivityFilter;
  onOpenLink?: OpenLink;
  onOpenMessages?: () => void;
  onOpenFullHistory?: () => void;
  /** banding phase, so zebra runs continuously across day groups */
  zebraFrom?: number;
}) {
  return (
    <>
      {rows.map((r, i) => {
        const zebra = (zebraFrom + i) % 2 === 1;
        return r.kind === "machine_day" ? (
          <MachineDayRow
            key={"M" + (r.bizDay ?? r.at)}
            row={r}
            zebra={zebra}
            baseFilter={baseFilter}
            onOpenFullHistory={onOpenFullHistory}
          />
        ) : r.kind === "message_day" ? (
          <MessageDayRow
            key={"MSG" + (r.bizDay ?? r.at)}
            row={r}
            zebra={zebra}
            onOpenMessages={onOpenMessages}
          />
        ) : r.kind === "fold" ? (
          <FoldRow
            key={"F" + r.headId}
            row={r}
            zebra={zebra}
            baseFilter={baseFilter}
            onOpenLink={onOpenLink}
            onOpenFullHistory={onOpenFullHistory}
          />
        ) : (
          <SingleRow key={"S" + r.headId} row={r} zebra={zebra} onOpenLink={onOpenLink} />
        );
      })}
    </>
  );
}

export function LogbookLens({
  rows,
  baseFilter,
  onOpenLink,
  onOpenMessages,
  onOpenFullHistory,
  hasMore = false,
}: {
  rows: FeedRow[];
  baseFilter: ActivityFilter;
  onOpenLink?: OpenLink;
  onOpenMessages?: () => void;
  onOpenFullHistory?: () => void;
  /** the feed has older pages left — the OLDEST day group is therefore still
   *  incomplete and its count must not be presented as that day's total. */
  hasMore?: boolean;
}) {
  if (rows.length === 0) {
    const msg = presetEmpty(baseFilter.preset) ?? "No activity matches these filters.";
    return <div className="feed-rail"><FeedEmptyRow>{msg}</FeedEmptyRow></div>;
  }

  // Day groups (contiguous, newest-first — rows already ordered).
  const groups: { key: string; label: string; rows: FeedRow[] }[] = [];
  let cur: { key: string; label: string; rows: FeedRow[] } | null = null;
  for (const r of rows) {
    const anchor =
      r.kind === "machine_day" || r.kind === "message_day"
        ? r.bizDay
          ? r.bizDay + "T00:00:00Z"
          : r.at
        : r.at;
    const k = dayKey(anchor);
    if (!cur || cur.key !== k) {
      cur = { key: k, label: dayLabel(anchor), rows: [] };
      groups.push(cur);
    }
    cur.rows.push(r);
  }

  let seen = 0;
  return (
    <div className="feed-rail">
      {groups.map((g, gi) => {
        const from = seen;
        seen += g.rows.length;
        const events = g.rows.reduce((sum, r) => sum + eventWeight(r), 0);
        /* Pagination appends OLDER rows, which can only extend the last (oldest)
           group — every group above it is closed and its count is that day's
           real total. The open one says "at least", because a number on an
           audit log must never silently grow under the reader. */
        const openEnded = hasMore && gi === groups.length - 1;
        return (
          <div key={g.key}>
            {/* The day boundary is the ONE hard rule in the feed — a real
                full-width line carrying the date and that day's event count,
                replacing the floating pl-[52px] label + the hardcoded 47px
                vertical rail that matched none of the old row edges. */}
            <div className="flex items-center gap-2.5 pt-3 pb-px first:pt-0">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 shrink-0">
                {g.label}
              </span>
              <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
              <span
                className="text-[10px] text-gray-400 tabular-nums shrink-0"
                title={
                  openEnded
                    ? "At least this many — older entries for this day are not loaded yet"
                    : undefined
                }
              >
                {openEnded ? "at least " : ""}
                {fmtInt(events)} event{events === 1 ? "" : "s"}
              </span>
            </div>
            <FeedRowList
              rows={g.rows}
              baseFilter={baseFilter}
              onOpenLink={onOpenLink}
              onOpenMessages={onOpenMessages}
              onOpenFullHistory={onOpenFullHistory}
              zebraFrom={from}
            />
          </div>
        );
      })}
    </div>
  );
}

/* One honest empty state — a single LEFT-ALIGNED line on the rail, never a
 * centred island inside a left-aligned feed. Callers pass real next actions;
 * nothing invented, no "coming soon". */
export function FeedEmptyRow({
  children,
  actions,
}: {
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="feed-row feed-row-open text-[12px] text-gray-400">
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span className="feed-row-say leading-[1.4]">
        {children}
        {actions ? <> {actions}</> : null}
      </span>
    </div>
  );
}

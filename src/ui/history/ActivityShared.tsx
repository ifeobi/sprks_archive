"use client";

/* Shared visual atoms for the three lenses — de-slop law compliant:
 *  - neutral text everywhere; colour ONLY on the tone dot + verb
 *  - entity = neutral squarish chip + tiny brand dot + short code (BR/OJ/GD)
 *  - ZERO raw machine values: no table names, uuids, ISO stamps, source strings
 */

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { HistoryRow, ActionTone } from "./humanize";
import {
  actionTone,
  actorKind,
  fieldChanges,
  humanActorName,
  initialsOf,
  sectionFor,
} from "./humanize";
import type { FeedCursor, FeedRow } from "./activityTypes";
import { fetchFoldChildren } from "./activityClient";
import type { ActivityFilter } from "./activityTypes";
import { fmtInt, fmtTime, verbFor } from "./humanizeActivity";

/* ─── The feed's subject (live-feeds one-rail brief §2/§3) ────────────────────
   A SubjectFeed knows WHOSE page it is. That single fact drives three rules the
   global Activity page must NOT get:
     · the subject's own name is stripped out of every row sentence,
     · the section word is dropped (the sentence already names the type),
     · the book chip declares once in the header and only flags the exception.
   No provider (the global Activity page, the Dossier cards, the Ledger lens) =
   audit view: section word stays, EVERY row carries its book. */
export type FeedSubject = {
  /** the page's own subject name — stripped out of row object labels */
  name?: string | null;
  /** the subject's OWN authoritative books, lower-case codes (e.g. ["oj","aa"]).
   *  Read from the subject record, never inferred from the visible rows, so
   *  paging or a SHOW filter can't change which rows are chipped. Empty/absent
   *  = we can't compute "differs", so every row keeps its chip. */
  books?: string[];
};

const FeedSubjectContext = createContext<FeedSubject | null>(null);

export function FeedSubjectProvider({
  subject,
  children,
}: {
  subject: FeedSubject;
  children: React.ReactNode;
}) {
  const value = useMemo(
    () => subject,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subject.name, (subject.books ?? []).join(",")],
  );
  return <FeedSubjectContext.Provider value={value}>{children}</FeedSubjectContext.Provider>;
}

export function useFeedSubject(): FeedSubject | null {
  return useContext(FeedSubjectContext);
}

export const TONE_DOT: Record<ActionTone, string> = {
  created: "bg-emerald-500",
  edited: "bg-amber-500",
  deleted: "bg-red-500",
  viewed: "bg-gray-300",
  sent: "bg-accent",
  neutral: "bg-gray-400",
};

export const TONE_TEXT: Record<ActionTone, string> = {
  created: "text-emerald-600",
  edited: "text-amber-600",
  deleted: "text-red-600",
  viewed: "text-gray-500",
  sent: "text-accent-ink",
  neutral: "text-gray-500",
};

/* Brand dot colours (documented in CLAUDE.md — the entity source of truth). */
const BRAND_DOT: Record<string, string> = {
  br: "#10b981",
  oj: "#3b82f6",
  gd: "#f97316",
};

const CHIP_BASE =
  "inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-1 h-[15px] text-[10px] font-semibold uppercase tracking-tight text-gray-500";

export function EntityChips({ entity }: { entity: string[] }) {
  if (!entity || entity.length === 0) return null;
  return (
    <>
      {entity.map((e) => (
        <span key={e} className={CHIP_BASE}>
          <span
            className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: BRAND_DOT[e] ?? "#9ca3af" }}
          />
          {e}
        </span>
      ))}
    </>
  );
}

/* Book codes arrive from several resolvers and are compared, never displayed
   raw — normalise case/whitespace and drop empties before ANY comparison, or
   'OJ' and 'oj' read as two different books. */
function normalizeBooks(codes: string[] | null | undefined): string[] {
  return [...new Set((codes ?? []).map((c) => String(c).trim().toLowerCase()).filter(Boolean))].sort();
}
function sameBooks(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/* ─── The book cell — declare once, flag the exception (brief §7) ─────────────
   On a subject feed whose own books are known, a row is chipped ONLY when its
   event-time book set is EXACTLY the page's — a subset is NOT a match. An event
   booked ['oj'] on a contact booked ['oj','gd'] must say OJ: in a dual-book
   business "which book did this hit" is the question, and a silent row would
   answer it wrong. When the sets differ we render the row's COMPLETE
   event-time set, never just the extras, so the chip always reads as the whole
   truth about that event.

   A row with NO book at all says UNBOOKED out loud — checked FIRST, before any
   subject branch, because a blank must never be readable as "same as this
   page". The spine collapses two different meanings into the same empty set
   (consciously-global, and fail-closed-unresolvable on a private contact);
   neither of them means "inherited".

   The chip always shows the row's OWN event-time book, preserved immutably —
   re-filing the contact today never relabels a historical row.
   Rollup rows (machine-day / message-day) carry a hardcoded '{}' from the RPC,
   which is an absence of DATA, not a bookless record — they render nothing. */
export function BookCell({
  entity,
  rollup = false,
}: {
  entity: string[];
  rollup?: boolean;
}) {
  const subject = useFeedSubject();
  const books = normalizeBooks(subject?.books);
  const own = normalizeBooks(entity);

  if (rollup) return <span aria-hidden="true" />;

  /* An event with no book of its own — said out loud, on every surface,
     whether or not the page declares books. */
  if (own.length === 0) {
    return (
      <span className="flex items-center overflow-hidden">
        <span
          className={CHIP_BASE + " border-dashed text-gray-400"}
          title="This event carries no book — it is either global or could not be resolved; it is NOT inherited from this page"
        >
          UNBOOKED
        </span>
      </span>
    );
  }

  // Audit view (no subject) or a subject with no declared books: every row
  // carries its own book, no inference.
  if (books.length === 0) {
    return (
      <span className="flex items-center gap-1 overflow-hidden" title={own.join(" · ").toUpperCase()}>
        <EntityChips entity={own} />
      </span>
    );
  }

  if (sameBooks(own, books)) return <span aria-hidden="true" />;
  return (
    <span
      className="flex items-center gap-1 overflow-hidden"
      title={`This event is booked ${own.join(" · ").toUpperCase()} — this page is ${books.join(" · ").toUpperCase()}`}
    >
      <EntityChips entity={own} />
    </span>
  );
}

export function ToneDot({ tone }: { tone: ActionTone }) {
  return (
    <span
      className={"w-2 h-2 rounded-full ring-2 ring-white shrink-0 " + TONE_DOT[tone]}
      aria-hidden="true"
    />
  );
}

/* ─── The one row engine ──────────────────────────────────────────────────────
   EVERY row in the feed — human, fold, machine rollup, message rollup and the
   expanded children — is this grid. `.feed-row` (globals.css) owns the fixed
   tracks + the 34px row law; the cells below are always emitted in the same
   order so the columns line up whatever the row is. Quiet zebra banding, never
   a hairline under every row (a rule per row across 956px reads as ledger
   noise; hard rules are reserved for day boundaries). */
export function RailRow({
  time,
  timeItalic = false,
  dot,
  book,
  face,
  children,
  caret,
  zebra = false,
  onClick,
  title,
  muted = false,
}: {
  time: string;
  timeItalic?: boolean;
  dot: React.ReactNode;
  book: React.ReactNode;
  face: React.ReactNode;
  children: React.ReactNode;
  caret?: React.ReactNode;
  zebra?: boolean;
  onClick?: () => void;
  title?: string;
  muted?: boolean;
}) {
  const cells = (
    <>
      <span
        className={
          "tabular-nums text-[10px] text-gray-400 text-right truncate " +
          (timeItalic ? "italic " : "")
        }
      >
        {time}
      </span>
      <span className="flex items-center justify-center">{dot}</span>
      {book}
      <span className="feed-row-face flex items-center justify-center">{face}</span>
      <span
        className={
          "text-[12px] leading-[1.3] truncate " + (muted ? "text-gray-400" : "text-gray-700")
        }
      >
        {children}
      </span>
      <span className="text-[10px] text-gray-400 text-right">{caret}</span>
    </>
  );
  const cls =
    "feed-row rounded-md " +
    (zebra ? "bg-gray-50/40 " : "") +
    (onClick ? "cursor-pointer hover:bg-gray-50/70 " : "");

  /* An actionable row is a REAL button — focusable, Enter/Space activated,
     announced as a control. A clickable <div> is reachable only by mouse. */
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick} title={title}>
        {cells}
      </button>
    );
  }
  return (
    <div className={cls} title={title}>
      {cells}
    </div>
  );
}

/* The machine rollup's face — machine rows used to skip the avatar cell, which
   shifted their text 20px left of every human row. They keep the cell now. */
export function MachineGlyph() {
  return (
    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-100 text-gray-400 text-[10px]">
      ⚙
    </span>
  );
}

/* Actor avatar — initials for people; a neutral glyph for machines. */
export function ActorAvatar({ row }: { row: HistoryRow }) {
  const kind = actorKind(row);
  if (kind === "person") {
    return (
      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-100 text-gray-600 text-[10px] font-semibold shrink-0">
        {initialsOf(row.actorLabel)}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-100 text-gray-400 text-[10px] shrink-0"
      title={row.actorLabel}
    >
      {"⚙"}
    </span>
  );
}

/* Plain-words origin (never the raw `source` string). */
const SOURCE_WORDS: Record<string, string> = {
  ui: "in the app",
  api: "via the system",
  rpc: "in the app",
  worker: "background job",
  sql: "direct database change",
  import: "system import",
};
export function sourceWords(source: string): string {
  return SOURCE_WORDS[source] ?? "in the app";
}

/* Humanized before→after diff panel — plain field labels + humanized values,
 * on-behalf-of, intent, an "Open in {section} →" deep link, and a plain-words
 * footer (origin + local time; no raw source/ISO). */
export function ExpandDiff({
  row,
  onOpenLink,
}: {
  row: HistoryRow;
  onOpenLink?: (row: HistoryRow) => void;
}) {
  const changes = fieldChanges(row);
  const section = sectionFor(row.tableName);
  return (
    <div className="mt-1 mb-1 mx-2 rounded-md border border-gray-100 bg-gray-50/60 p-2.5 text-[12px]">
      {changes.length > 0 && (
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-gray-400">
              <th className="text-left font-medium pb-1 pr-3">Field</th>
              <th className="text-left font-medium pb-1 pr-3">Before</th>
              <th className="text-left font-medium pb-1">After</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.field} className="align-top">
                <td className="pr-3 py-0.5 text-gray-500">{c.label}</td>
                <td className="pr-3 py-0.5 text-gray-400 line-through decoration-gray-300">{c.before}</td>
                <td className="py-0.5 text-gray-800">{c.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {row.onBehalfOf && (
        <div className="mt-1.5 text-gray-500">
          On behalf of <span className="text-gray-700">{humanActorName(row.onBehalfOf)}</span>
        </div>
      )}
      {row.intent && <div className="mt-1.5 text-gray-500 italic">“{row.intent}”</div>}
      <div className="mt-2 flex items-center gap-2">
        {section.navId && onOpenLink && (
          <button
            onClick={() => onOpenLink(row)}
            className="px-2 py-0.5 text-[10px] border border-gray-200 rounded-md text-gray-600 hover:bg-white"
          >
            Open in {section.label} →
          </button>
        )}
        <span className="text-[10px] text-gray-400">
          {sourceWords(row.source)} · {fmtTime(row.at)}
        </span>
      </div>
    </div>
  );
}

/* ─── Expanded children — paged, never a nested scroller (brief §Phase 4) ─────
   The old subtree was a 256px `max-h-64 overflow-y-auto` box that clipped rows
   mid-line and dumped up to 100 of them (~3,400px) into the page. Children now
   render on the SAME 34px grid, on a tree gutter drawn in the tone-dot column
   (so it can never disagree with the rail), 10 at a time. */
export const CHILD_PAGE_FIRST = 10;
export const CHILD_PAGE_STEP = 25;
/* Rows pulled per network page. The DISPLAYED total never comes from this —
   it comes from the spine's own count for the group. */
export const CHILD_FETCH_LIMIT = 100;

/* One continuous hairline in the dot column = the tree gutter. Aligned to the
   rail by construction — no magic left offset. */
function ChildGutter() {
  return <span className="w-px h-[34px] bg-gray-200 inline-block" aria-hidden="true" />;
}

/* The pager states the AUTHORITATIVE total (the fold's ×N / the day rollup's
 * own count), never the number of rows a fetch happened to return — a page cap
 * presented as a total would let a truncated view read as complete history. */
export function ChildPager({
  visible,
  loaded,
  total,
  canFetchMore,
  loading,
  onMore,
  onOpenFullHistory,
}: {
  /** rows currently on screen */
  visible: number;
  /** rows this client has actually pulled */
  loaded: number;
  /** the spine's own count for this group — authoritative */
  total: number;
  /** the server handed back a cursor: more rows are reachable from here */
  canFetchMore: boolean;
  loading?: boolean;
  onMore: () => void;
  onOpenFullHistory?: () => void;
}) {
  const shown = Math.min(visible, loaded);
  /* Never state a total below what we are actually holding — if the spine's
     count and the rows disagree, the rows win as the floor. */
  const knownTotal = Math.max(total, loaded);
  const moreInBuffer = shown < loaded;
  /* A cursor alone does not mean more rows exist (the reader hands one back off
     the last row it returned); it only means more are REACHABLE. Pair it with
     the group's own count so a fully-loaded group stops offering "more". */
  const moreOnServer = canFetchMore && loaded < knownTotal;
  const canShowMore = moreInBuffer || moreOnServer;
  if (!canShowMore && shown >= knownTotal) return null;
  /* We have pulled everything reachable here, yet the group's own count is
     higher — say so instead of quietly presenting a truncated list. */
  const stuckShort = !canShowMore && shown < knownTotal;
  return (
    <div className="flex items-center gap-2 pl-3 py-1 text-[10px] text-gray-400">
      <span className="tabular-nums">
        Showing {fmtInt(shown)} of {fmtInt(knownTotal)}
      </span>
      {loading && <span>loading…</span>}
      {!loading && canShowMore && (
        <button
          type="button"
          onClick={onMore}
          className="text-gray-600 hover:text-gray-800 underline underline-offset-2"
        >
          show {CHILD_PAGE_STEP} more
        </button>
      )}
      {(stuckShort || canShowMore) && onOpenFullHistory && (
        <button
          type="button"
          onClick={onOpenFullHistory}
          className="text-gray-600 hover:text-gray-800 underline underline-offset-2"
        >
          open the full history
        </button>
      )}
      {stuckShort && !onOpenFullHistory && (
        <span>the rest is in the Ledger lens + CSV</span>
      )}
    </div>
  );
}

/* The immutable child events beneath a fold — every event of one (actor,
 * action, record) inside the window, paged. Reused by Logbook folds + Dossier. */
export function FoldChildren({
  fold,
  baseFilter,
  onOpenLink,
  onOpenFullHistory,
}: {
  fold: FeedRow;
  baseFilter: ActivityFilter;
  onOpenLink?: (row: HistoryRow) => void;
  onOpenFullHistory?: () => void;
}) {
  const [shown, setShown] = useState(CHILD_PAGE_FIRST);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [cursor, setCursor] = useState<FeedCursor>(null);
  const [loading, setLoading] = useState(true);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stopped = useRef(false);

  /* The fold's ×N comes from the server fold key — it IS the number of
     immutable events behind this row. Never substitute a fetch page size. */
  const total = fold.n;

  const foldArgs = useMemo(
    () => ({
      tableName: fold.tableName,
      rowPk: fold.rowPk,
      action: fold.action,
      actorId: fold.actorId,
      firstAt: fold.firstAt,
      lastAt: fold.lastAt,
    }),
    [fold.tableName, fold.rowPk, fold.action, fold.actorId, fold.firstAt, fold.lastAt],
  );

  useEffect(() => {
    stopped.current = false;
    setLoading(true);
    setRows([]);
    setCursor(null);
    setShown(CHILD_PAGE_FIRST);
    fetchFoldChildren(baseFilter, foldArgs)
      .then((r) => {
        if (stopped.current) return;
        setRows(r.rows);
        setCursor(r.nextCursor);
        setLoading(false);
      })
      .catch((e) => {
        if (stopped.current) return;
        setError(e instanceof Error ? e.message : "load failed");
        setLoading(false);
      });
    return () => {
      stopped.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fold.headId, fold.firstAt, fold.lastAt]);

  const showMore = () => {
    const next = shown + CHILD_PAGE_STEP;
    setShown(next);
    /* Reveal from the buffer first; pull the next network page only when the
       buffer runs out, the server left a cursor, AND the group's own count says
       rows are still missing. */
    if (next > rows.length && cursor && rows.length < total && !fetchingMore) {
      setFetchingMore(true);
      fetchFoldChildren(baseFilter, foldArgs, cursor)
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
    return <div className="pl-3 py-1.5 text-[10px] text-gray-400">Loading every change…</div>;
  if (error) return <div className="pl-3 py-1.5 text-[10px] text-red-500">Couldn’t load: {error}</div>;

  return (
    <div>
      {rows.slice(0, shown).map((r) => (
        <ChildEventRow key={r.id} row={r} onOpenLink={onOpenLink} />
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

/* A child event, on the same rail. The tone dot's cell carries the tree gutter
   instead (the verb keeps the tone colour), the face cell stays empty — every
   child of a fold shares the parent's actor, so repeating the avatar is noise. */
export function ChildEventRow({
  row,
  onOpenLink,
  sentence,
}: {
  row: HistoryRow;
  onOpenLink?: (row: HistoryRow) => void;
  sentence?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const tone = actionTone(row.action);
  const changes = fieldChanges(row);
  const expandable = changes.length > 0 || Boolean(row.intent);
  return (
    <div>
      <RailRow
        time={fmtTime(row.at)}
        dot={<ChildGutter />}
        book={<BookCell entity={row.entity} />}
        face={null}
        caret={expandable ? (open ? "▾" : "▸") : ""}
        onClick={expandable ? () => setOpen((v) => !v) : undefined}
        muted
      >
        {sentence ?? (
          <>
            <span className={TONE_TEXT[tone]}>{verbFor(row.action)}</span>
            {changes.length > 0 && (
              <>
                {" "}
                <span className="text-gray-500">
                  {changes.slice(0, 3).map((c) => c.label).join(", ")}
                  {changes.length > 3 ? ` +${changes.length - 3}` : ""}
                </span>
              </>
            )}
          </>
        )}
      </RailRow>
      {open && <ExpandDiff row={row} onOpenLink={onOpenLink} />}
    </div>
  );
}

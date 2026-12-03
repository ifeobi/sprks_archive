/* ═══ briefing — the rail's answer, composed from verified facts ═══
   Per brief inbox-copilot-briefing decisions 1/2/3 + CONTRACT INV-1/2/7,
   FORB-1/2, EDGE-1..6, AC-1/2.

   The rail used to open with a hardcoded per-stage advice stub — the
   same fabricated "-24%" / "36h" numbers for every contact (FORB-1's
   reference). This module replaces it: templated sentences composed
   ONLY from checks that actually ran, each sentence bound to receipt
   anchors (INV-2), and a check that couldn't run surfaces as an honest
   "couldn't check" chip instead of silence or a guess (INV-7).

   PURE (INV-1): no React, no store, no fetch, no Date.now() — the
   clock, messages, stones, offer history and acted keys are all
   inputs. Deterministic: same input, same output (AC-1). The CALLER
   (CopilotRail) assembles inputs and owns all fetching/state.

   Money: asking-side only — stock asking prices and offer-ledger
   prices. Cost basis never enters this module (INV-5); currency symbol
   follows the stone/offer entity, mirroring askFacts' FORB-4 rule. */

import { matchStones } from "@/logic/inventory/stockMatch";
import { stonesForEntity } from "@/data/stones";
import { formatNumber, type LocaleConfig } from "@/lib/format";
import type { DiamondInquiry } from "@/data/inquiries";
import type { OutstandingAsk } from "@/logic/desk/outstandingAsks";
import { extractStoneToSpec } from "@/logic/desk/askFacts";
import {
  needsYouKey,
  isNeedsYouActionKey,
  NEEDSYOU_PREFIX,
} from "@/logic/desk/canonicalAsks";
import {
  harvestCertTokens,
  traceCertTokens,
  entryPriceLabel,
  type TraceFinding,
  type TraceMessage,
  type TraceOfferEntry,
} from "@/logic/desk/archiveTrace";

/* ─── Output shapes ─── */

export type BriefingCheckId =
  | "thread" /* owes / quiet state — conversation fields */
  | "stock" /* matchStones over the extracted spec */
  | "archive" /* cert trace over the contact's history */
  | "offers" /* offer-ledger history for this contact */
  | "inquiry"; /* linked inquiry state */

export interface BriefingReceipt {
  /** What kind of object anchors this claim. */
  kind: "message" | "stone" | "offer" | "inquiry" | "conversation";
  /** The anchoring id — message id (jumpable), stone id, ledger entry
      id, inquiry id, or the conversation id for thread-state facts. */
  id: string;
}

export interface BriefingSentence {
  check: BriefingCheckId;
  text: string;
  receipts: BriefingReceipt[];
  /** Message id to scroll-to when the sentence is clicked (optional). */
  jumpMessageId?: string;
}

export interface BriefingCheck {
  id: BriefingCheckId;
  label: string;
  status: "ran" | "unavailable";
  /** Honest reason when unavailable — rendered on the ○ chip. */
  reason?: string;
}

export interface NeedsYouOption {
  id: string;
  label: string;
}

export interface NeedsYouQuestion {
  /** Stable content key — answers/skips persist under it via the
      existing aiProposalActions map (PERS-1..3). */
  key: string;
  question: string;
  /** One-tap options; [] → Skip-only (still keeps it out of "They
      asked", which is the honesty half of the job). */
  options: NeedsYouOption[];
}

export interface BriefingDeadline {
  /** Rendered line — "needed Mon 13 Jul" / "was due Mon 13 Jul". */
  label: string;
  /** Countdown wording — "3 days away" / "today" / "2 days over". */
  distance: string;
  dueIso: string;
  overdue: boolean;
  /** The ask sentence the deadline came from (tooltip receipt). */
  sourceText: string;
  /** Jump target — the asking message (receipt, decision 8). */
  jumpMessageId?: string;
}

export interface Briefing {
  /** The thread's live question (latest client ask, verbatim) or null
      when nothing is open — the situation line then leads. */
  question: string | null;
  /** Additional open client questions beyond the lead one. */
  moreOpenAsks: number;
  sentences: BriefingSentence[];
  checks: BriefingCheck[];
  needsYou: NeedsYouQuestion[];
  /** Operator answers already given (from acted keys) — rendered as
      "You noted: …" memory lines. */
  noted: string[];
  /** Dated commitments from open asks — commitment-marker-gated (a
      date in a question is NOT automatically a deadline), nearest
      first, max 2 (copilot-adaptive-panel decision 8). */
  deadlines: BriefingDeadline[];
  /** Whether the NEWEST client inbound has been analyzed. Zero open
      asks only means "all answered" when the latest message was
      actually read by the worker — a fresh inbound still in the queue
      must render "not analyzed yet", never a false all-clear (spar
      fold, 2026-07-11). "none" = no client inbound exists at all. */
  askFreshness: AskFreshness;
}

export type AskFreshness = "analyzed" | "stale" | "none";

/** Freshness of the NEWEST client inbound: has the worker analyzed it?
    Presence of an extraction or triage tags counts as analyzed; a
    deliberate skip counts as analyzed too (nothing is pending — probe
    2026-07-11: 65/5,018 recent inbound are skips and would otherwise
    nag forever). Pure; same guarded-read discipline as the composer. */
export function inboundFreshness(
  threadMessages: readonly TraceMessage[],
): AskFreshness {
  const hasKeys = (o: unknown) =>
    !!o && typeof o === "object" && Object.keys(o as object).length > 0;
  for (let i = threadMessages.length - 1; i >= 0; i--) {
    const m = threadMessages[i] as TraceMessage & {
      aiExtract?: unknown;
      aiTags?: unknown;
      skipAi?: boolean;
    };
    if (m.direction !== "in" || m.visibility !== "client") continue;
    if (m.skipAi === true) return "analyzed";
    return hasKeys(m.aiExtract) || hasKeys(m.aiTags) ? "analyzed" : "stale";
  }
  return "none";
}

/* ─── Inputs ─── */

export interface BriefingConversation {
  id: string;
  owes?: string;
  lastMessageAt?: string;
  lastInboundAt?: string;
  lastOutboundAt?: string;
}

export interface BriefingInquiry {
  id: string;
  title?: string;
  stage?: string;
  value?: string;
}

export interface BriefingOffersInput {
  status: "ready" | "loading" | "error" | "skipped";
  entries: readonly TraceOfferEntry[];
}

export interface ComposeBriefingInput {
  conversation: BriefingConversation | null | undefined;
  clientAsks: readonly OutstandingAsk[];
  metaQuestions: readonly OutstandingAsk[];
  /** THIS thread's messages, chronological (spec + token harvest). */
  threadMessages: readonly TraceMessage[];
  /** ALL the contact's client-visible history (trace scope, AUTH-1). */
  contactMessages: readonly TraceMessage[];
  /** Whether contactMessages truly covers the contact's WHOLE history —
      messages load per-thread, so other threads may be unloaded. When
      false, the negative archive wording scopes itself to the loaded
      threads (brief §4E: per-loaded-scope wording, never "all"). */
  contactHistoryComplete: boolean;
  /** Whole stones dataset — entity-walled inside (AUTH-2). */
  stones: readonly unknown[];
  entity: "br" | "oj" | "gd";
  inquiry?: BriefingInquiry | null;
  /** The contact's other open inquiries — ≥2 with live asks triggers
      the which-inquiry Needs-you question. */
  openInquiries: readonly BriefingInquiry[];
  offers: BriefingOffersInput;
  /** Raw persisted actions map (untrusted) — read for needs-you answers. */
  proposalActions?: unknown;
  /** Injected clock (ms epoch) — INV-1. */
  now: number;
  /** The operator's active Regional-format preset — price labels must
      follow the picker, not the module default (review P2, 2026-07-08).
      Callers in React land pass useLocaleConfig()'s value. */
  locale: LocaleConfig;
}

/* ─── Guarded helpers ─── */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function agoLabel(now: number, iso: string | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const diff = now - t;
  if (diff < 0) return null;
  if (diff < HOUR_MS) return "under an hour ago";
  if (diff < DAY_MS) {
    const h = Math.floor(diff / HOUR_MS);
    return `${h}h ago`;
  }
  const d = Math.floor(diff / DAY_MS);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

function shortDate(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

/* Entity display names for the honest "no match in X stock" line. */
const ENTITY_STOCK_NAME: Record<"br" | "oj" | "gd", string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

/* Compact spec words for the no-match line, from the raw extract —
   guarded, only what's present ("6ct oval E IF"). */
function specWords(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const s = raw as { shape?: unknown; carat?: unknown; color?: unknown; clarity?: unknown };
  const parts: string[] = [];
  if (typeof s.carat === "number" || typeof s.carat === "string")
    parts.push(`${String(s.carat).replace(".", ",")}ct`);
  if (typeof s.shape === "string") parts.push(s.shape);
  if (typeof s.color === "string") parts.push(s.color.toUpperCase());
  if (typeof s.clarity === "string") parts.push(s.clarity.toUpperCase());
  return parts.join(" ");
}

/* Guarded read of aiExtract.stones off the latest client inbound(s). */
function latestExtractStones(threadMessages: readonly TraceMessage[]): unknown[] {
  for (let i = threadMessages.length - 1; i >= 0; i--) {
    const m = threadMessages[i];
    if (m.direction !== "in" || m.visibility !== "client") continue;
    const ex = (m as { aiExtract?: unknown }).aiExtract;
    if (!ex || typeof ex !== "object") continue;
    const stones = (ex as { stones?: unknown }).stones;
    if (Array.isArray(stones) && stones.length > 0) return stones;
  }
  return [];
}

/* Read persisted needs-you answers off the untrusted actions map:
   keys `needsyou:<hash>:<optionId>` with action "consumed". */
function readNeedsYouAnswers(raw: unknown): Map<string, string> {
  const out = new Map<string, string>(); // base key → optionId
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isNeedsYouActionKey(k)) continue;
    if (!v || typeof v !== "object") continue;
    if ((v as { action?: unknown }).action !== "consumed") continue;
    const parts = k.split(":");
    if (parts.length < 3) continue; // base-key consume (skip) — not an answer
    const base = parts.slice(0, 2).join(":");
    out.set(base, parts.slice(2).join(":"));
  }
  return out;
}

function readActedBaseKeys(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isNeedsYouActionKey(k)) continue;
    if (!v || typeof v !== "object") continue;
    const action = (v as { action?: unknown }).action;
    if (action !== "consumed" && action !== "dismissed") continue;
    const parts = k.split(":");
    out.add(parts.slice(0, 2).join(":"));
  }
  return out;
}

/* Options derivable for a meta question — conservative pattern list
   (brief §4B): only where the two answers are unambiguous. */
export function metaQuestionOptions(text: string): NeedsYouOption[] {
  if (/\bsent\b/i.test(text) && /\bsourc/i.test(text)) {
    return [
      { id: "we-sent", label: "We sent it earlier" },
      { id: "they-source", label: "They want us to source" },
    ];
  }
  return [];
}

/** Human line for a persisted answer — the "You noted:" memory. */
export function notedLabel(optionId: string, inquiries: readonly BriefingInquiry[]): string | null {
  if (optionId === "we-sent") return "You noted: we sent it earlier.";
  if (optionId === "they-source") return "You noted: they want us to source it.";
  if (optionId.startsWith("inq-")) {
    const id = optionId.slice(4);
    const inq = inquiries.find((i) => i.id === id);
    return `You noted: this is about ${inq?.title ?? id}.`;
  }
  return null;
}

const STOCK_MATCH_CAP = 2;
export const NEEDS_YOU_CAP = 2;

/* ─── Deadlines — dated commitments in open asks ───
   The honesty gate (Codex spar fold, 2026-07-10): a resolvable date is
   NOT enough — "resend the invoice from 12.06" must never become an
   overdue deadline. A date counts only when a commitment MARKER sits
   right next to it (before: "by/until/needed/ready for/due …"; or
   directly after: "Monday deadline"). Recall over precision is the
   wrong trade here: a missed real deadline is an honest gap, a
   fabricated one is a lie with a countdown on it. */

const DEADLINE_CAP = 2;
const OVERDUE_WINDOW_MS = 7 * DAY_MS;

/* Marker immediately BEFORE the date token (within a short window) —
   multilingual since 2026-07-11: Ben's threads run in EN/RU/DE/FR/NL
   and a promise inside an untranslated original never surfaced. Same
   conservative bar in every language: commitment words only, never a
   bare preposition that mostly means something else. NOTE: JS \b is
   ASCII-only, so Cyrillic markers get an explicit left boundary class
   instead of \b. */
const MARKER_BEFORE_RE = new RegExp(
  "(?:^|[\\s,;:.!?()\\-–—])(?:" +
    [
      /* EN (original set, unchanged) */
      "by|until|till|before|due(?:\\s+(?:by|on))?|need(?:ed|s)?(?:\\s+(?:it|them|this|these))?(?:\\s+(?:by|for|on))?|ready\\s+(?:by|for|on)|deliver(?:y|ed)?\\s+(?:by|on|for)|latest|no\\s+later\\s+than|deadline\\s+(?:is|of|on)?",
      /* RU — до/к + не позднее + крайний срок + нужно к + готово к +
         сдать/доставка/отправка до */
      "до|к|не\\s+позднее(?:\\s+чем)?|крайний\\s+срок|срок(?:\\s+до)?|нужн[оыа]?\\s+(?:к|до)|готов[оыа]?\\s+(?:к|до)|сда(?:ть|ча)\\s+до|доставк[аи]\\s+до|отправ(?:ить|ка)\\s+до",
      /* DE — bis (zum) / spätestens / Frist / benötigt bis / fertig bis /
         Lieferung bis */
      "bis(?:\\s+(?:zum|zur|sp[äa]testens))?|sp[äa]testens(?:\\s+(?:am|bis|zum))?|frist(?:\\s+(?:ist|am|bis))?|ben[öo]tigt\\s+bis|fertig\\s+(?:bis|zum)|liefer(?:ung|n|bar)?\\s+bis",
      /* FR — avant (le) / d'ici (le) / au plus tard / échéance / date
         limite / prêt pour / livraison avant|pour / besoin avant|pour */
      "avant(?:\\s+le)?|d['’]ici(?:\\s+le)?|au\\s+plus\\s+tard(?:\\s+le)?|[ée]ch[ée]ance|date\\s+limite|pr[êe]ts?\\s+pour|livraison\\s+(?:avant|pour)|besoin\\s+(?:avant|pour)",
      /* NL — uiterlijk / vóór / tegen / klaar voor / nodig voor /
         levering voor */
      "uiterlijk(?:\\s+op)?|v[oó][oó]r|tegen|klaar\\s+v[oó][oó]r|nodig\\s+v[oó][oó]r|levering\\s+v[oó][oó]r",
    ].join("|") +
    ")\\s*$",
  "iu",
);
/* Marker directly AFTER the date token — "Monday deadline" / "… ist die
   Deadline". The word "deadline" is used verbatim across all five. */
const MARKER_AFTER_RE =
  /^\s*(?:deadline|is\s+the\s+deadline|ist\s+die\s+deadline)\b/iu;

/* Weekday forms per index — full inflected forms, never open stems (an
   open Cyrillic stem like сред- would swallow средство). ONE source for
   both the token pattern and the resolver. */
const WEEKDAY_FORMS: string[][] = [
  ["sunday", "sonntag", "dimanche", "zondag", "воскресенье", "воскресенья", "воскресенью"],
  ["monday", "montag", "lundi", "maandag", "понедельник", "понедельника", "понедельнику"],
  ["tuesday", "dienstag", "mardi", "dinsdag", "вторник", "вторника", "вторнику"],
  ["wednesday", "mittwoch", "mercredi", "woensdag", "среда", "среду", "среды", "среде"],
  ["thursday", "donnerstag", "jeudi", "donderdag", "четверг", "четверга", "четвергу"],
  ["friday", "freitag", "vendredi", "vrijdag", "пятница", "пятницу", "пятницы", "пятнице"],
  ["saturday", "samstag", "sonnabend", "samedi", "zaterdag", "суббота", "субботу", "субботы", "субботе"],
];
const WEEKDAY_ALT = WEEKDAY_FORMS.flat().join("|");
function weekdayIndex(tokenRaw: string): number {
  const t = tokenRaw.toLowerCase();
  return WEEKDAY_FORMS.findIndex((forms) => forms.includes(t));
}

const TODAY_WORDS = new Set(["today", "heute", "aujourd'hui", "aujourd’hui", "vandaag", "сегодня"]);
const TOMORROW_WORDS = new Set(["tomorrow", "morgen", "demain", "завтра"]);
const REL_ALT = [...TODAY_WORDS, ...TOMORROW_WORDS].join("|");

/* Month forms per index — EXPLICIT full inflected forms, never an open
   stem (review 2026-07-11: the old prefix+greedy-suffix read "3 marked"
   as March, "3 mails" as May — an ordinary phrase minting a fabricated
   deadline, the exact dishonesty decision-8 bans). Same design as the
   weekday list: exact whole-word match, and the token pattern bounds the
   month with a non-letter lookahead so a real word starting with a month
   name ("marked", "novels", "mails") can never be read as a date. */
const MONTH_FORMS: string[][] = [
  ["jan", "january", "januar", "januari", "janvier", "январь", "января", "январе", "январю"],
  ["feb", "february", "februar", "februari", "février", "fevrier", "февраль", "февраля", "феврале"],
  ["mar", "march", "märz", "marz", "maart", "mars", "март", "марта", "марте"],
  ["apr", "april", "avril", "апрель", "апреля", "апреле"],
  ["may", "mai", "mei", "май", "мая", "мае"],
  ["jun", "june", "juni", "juin", "июнь", "июня", "июне"],
  ["jul", "july", "juli", "juillet", "июль", "июля", "июле"],
  ["aug", "august", "augustus", "août", "aout", "август", "августа", "августе"],
  ["sep", "sept", "september", "septembre", "сентябрь", "сентября", "сентябре"],
  ["oct", "october", "okt", "oktober", "octobre", "октябрь", "октября", "октябре"],
  ["nov", "november", "novembre", "ноябрь", "ноября", "ноябре"],
  ["dec", "december", "dez", "dezember", "décembre", "decembre", "декабрь", "декабря", "декабре"],
];
/* Longest forms first so "july" wins over "jul" (the non-letter lookahead
   in the token then makes the shorter form fail against a longer word). */
const MONTH_ALT = MONTH_FORMS.flat()
  .sort((a, b) => b.length - a.length)
  .join("|");
function monthIndex(tokenRaw: string): number {
  const t = tokenRaw.toLowerCase();
  return MONTH_FORMS.findIndex((forms) => forms.includes(t));
}

/* One date-token pattern per alternative; group INDICES (not names —
   named groups need the ES2018 target) map to the resolver:
   1=weekday 2=today/tomorrow 3=dd.mm 4=day-month 5=month-day.
   'u' flag so /i case-folds Cyrillic too. The `(?![a-zа-яё])` after the
   month name is the whole-word guard — it must not sit mid-word. */
const DATE_TOKEN_RE = new RegExp(
  [
    `(${WEEKDAY_ALT})`,
    `(${REL_ALT})`,
    /([0-3]?\d[./][01]?\d)(?![./\d])/.source,
    /* "13 Jul" / "13. Juli" / "1er juillet" / "13 июля" */
    `([0-3]?\\d(?:st|nd|rd|th|\\.|er)?\\s+(?:${MONTH_ALT})(?![a-zа-яё]))`,
    /* "Jul 13" (month-first stays available in every language) */
    `((?:${MONTH_ALT})(?![a-zа-яё])\\s+[0-3]?\\d(?:st|nd|rd|th)?)`,
  ].join("|"),
  "giu",
);

/* Russian range guard — «с понедельника до пятницы» / «с 1 до 5» is a
   SPAN, not a deadline; the trailing «до <date>» must not mint a
   countdown (review 2026-07-11). Fires only for the RU until-markers
   (до/к) when a «с <date>» range-opener precedes them. "с данными"
   (with data) doesn't match — the opener must be followed by a real
   date word/number, so genuine "…до понедельника" deadlines survive. */
const RU_UNTIL_TAIL_RE = /(?:^|[\s,;:.!?()–—-])(?:до|к)\s*$/iu;
const RU_RANGE_OPENER_RE = new RegExp(
  `(?:^|[\\s,;(])с\\s+(?:${WEEKDAY_ALT}|${MONTH_ALT}|[0-3]?\\d)`,
  "iu",
);
/* The month form, whole-word bounded — extracts the exact month token
   from a matched date so the resolver can index it (handles accents). */
const MONTH_TOKEN_RE = new RegExp(`(?:${MONTH_ALT})(?![a-zа-яё])`, "iu");

/* Anchor-date helpers — all math on LOCAL calendar days at noon so a
   timezone hop can't slide the day. */
function atNoon(y: number, m: number, d: number): Date {
  return new Date(y, m, d, 12, 0, 0, 0);
}
function fromIsoNoon(iso: string): Date | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return atNoon(d.getFullYear(), d.getMonth(), d.getDate());
}

function resolveToken(
  m: RegExpExecArray,
  anchor: Date,
): Date | null {
  const weekday = m[1];
  const rel = m[2];
  const ddmm = m[3];
  if (weekday) {
    const target = weekdayIndex(weekday);
    if (target < 0) return null;
    /* "by Monday" asked ON a Monday means today; otherwise the next
       occurrence after the asking message. */
    const delta = (target - anchor.getDay() + 7) % 7;
    return atNoon(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + delta);
  }
  if (rel) {
    const add = TOMORROW_WORDS.has(rel.toLowerCase()) ? 1 : 0;
    return atNoon(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + add);
  }
  if (ddmm) {
    const [dd, mm] = ddmm.split(/[./]/).map((n) => parseInt(n, 10));
    if (!dd || !mm || dd > 31 || mm > 12) return null;
    return resolveDayMonth(anchor, mm - 1, dd);
  }
  const dmon = m[4] ?? m[5];
  if (dmon) {
    const dayMatch = dmon.match(/[0-3]?\d/);
    /* Match the month against the SAME form list, not a generic letter
       run — the old `[a-zа-яё]{3,}` excluded accented Latin, so "août",
       "février", "märz", "décembre" matched the date pattern but then
       failed extraction and silently dropped (review 2026-07-11). */
    const monMatch = dmon.toLowerCase().match(MONTH_TOKEN_RE);
    if (!dayMatch || !monMatch) return null;
    const dd = parseInt(dayMatch[0], 10);
    const mm = monthIndex(monMatch[0]);
    if (!dd || dd > 31 || mm < 0) return null;
    return resolveDayMonth(anchor, mm, dd);
  }
  return null;
}

/* Resolve a day-in-month to a real calendar date, dropping IMPOSSIBLE
   dates (31.02, 31 Apr) instead of letting the JS Date constructor roll
   them into the next month — a fabricated deadline on the wrong day is
   exactly the dishonesty decision 8 bans (break-it test, 2026-07-10). A
   date that lands well before the asking message — or 29 Feb in a non-leap
   year — rolls to the next year when it falls inside the 3-month window. */
function resolveDayMonth(anchor: Date, monthIdx: number, day: number): Date | null {
  const make = (year: number): Date | null => {
    const d = atNoon(year, monthIdx, day);
    /* Round-trip: if the constructor rolled over (Feb 31 → Mar 3), the
       month/day won't match what we asked for — reject. */
    if (d.getMonth() !== monthIdx || d.getDate() !== day) return null;
    return d;
  };
  const thisYear = make(anchor.getFullYear());
  /* Use this year's date if it exists and hasn't already passed; else roll
     to next year. 29 Feb in a non-leap year has NO this-year date, so it must
     resolve to the next leap year — don't bail before trying. Impossible dates
     (31 Feb) fail make() in every year; the window below caps the roll. */
  if (thisYear && thisYear.getTime() >= anchor.getTime() - DAY_MS) return thisYear;
  const nextYear = make(anchor.getFullYear() + 1);
  if (!nextYear) return null;
  const monthsAhead = (nextYear.getTime() - anchor.getTime()) / (30 * DAY_MS);
  return monthsAhead <= 3 ? nextYear : null;
}

function deadlineDayLabel(d: Date): string {
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
}

export interface DeriveDeadlinesInput {
  asks: readonly OutstandingAsk[];
  threadMessages: readonly TraceMessage[];
  now: number;
}

/**
 * Dated commitments from OPEN client asks — marker-gated, anchored to
 * the asking message's timestamp (no anchor → honest drop), future or
 * ≤7 days overdue, nearest first, max 2. Pure + deterministic.
 */
export function deriveDeadlines(input: DeriveDeadlinesInput): BriefingDeadline[] {
  const byId = new Map<string, TraceMessage>();
  for (const m of input.threadMessages) byId.set(m.id, m);
  const out: BriefingDeadline[] = [];
  const seenDays = new Set<string>();

  for (const ask of input.asks) {
    const msg = byId.get(ask.messageId);
    const anchor = msg?.createdAt ? fromIsoNoon(msg.createdAt) : null;
    if (!anchor) continue;

    DATE_TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DATE_TOKEN_RE.exec(ask.text)) !== null) {
      /* Strip a trailing colon/dash between the marker and the date so
         "Delivery is due: Monday" / "The deadline: Monday" still read as
         commitments (break-it test, 2026-07-10). */
      const before = ask.text
        .slice(Math.max(0, m.index - 30), m.index)
        .replace(/[:–—-]\s*$/, " ");
      const after = ask.text.slice(m.index + m[0].length);
      if (!MARKER_BEFORE_RE.test(before) && !MARKER_AFTER_RE.test(after))
        continue;
      /* RU span guard: a «до/к <date>» whose clause opened with «с <date>»
         is the end of a range, not a deadline — skip it. Scope the opener search
         to the CURRENT clause only (text after the last sentence/clause break), so
         an earlier unrelated «с <date>» in a different clause can't suppress a real
         later deadline — e.g. «работаем с пн по ср, доставьте до пятницы» must keep
         Friday (ship-gate #7). */
      /* Clause breaks are . ! ? ; , newline — BUT a "." flanked by digits is a
         dd.mm date separator (e.g. the opener's own «01.12»), NOT a sentence end:
         treating it as a break cuts the «с» opener out of preText and would mint
         the range's END date as a false deadline (e.g. «с 01.12 до 31.12»). */
      const preFull = ask.text.slice(0, m.index);
      let clauseBreak = -1;
      for (let k = preFull.length - 1; k >= 0; k--) {
        const ch = preFull[k];
        if (ch === "!" || ch === "?" || ch === ";" || ch === "," || ch === "\n") { clauseBreak = k; break; }
        if (ch === "." && !(/\d/.test(preFull[k - 1] ?? "") && /\d/.test(preFull[k + 1] ?? ""))) { clauseBreak = k; break; }
      }
      const preText = clauseBreak >= 0 ? preFull.slice(clauseBreak + 1) : preFull;
      if (RU_UNTIL_TAIL_RE.test(before) && RU_RANGE_OPENER_RE.test(preText))
        continue;
      const due = resolveToken(m, anchor);
      if (!due) continue;
      const diff = due.getTime() - input.now;
      if (diff < -OVERDUE_WINDOW_MS) continue; /* stale — not a live countdown */
      const dayKey = due.toDateString();
      if (seenDays.has(dayKey)) continue;
      seenDays.add(dayKey);
      const overdue = diff < -HOUR_MS * 12; /* past its day (noon-anchored) */
      const days = Math.round(Math.abs(diff) / DAY_MS);
      const distance = overdue
        ? `${days} day${days === 1 ? "" : "s"} over`
        : days === 0
          ? "today"
          : days === 1
            ? "tomorrow"
            : `${days} days away`;
      out.push({
        label: overdue
          ? `was due ${deadlineDayLabel(due)}`
          : `needed ${deadlineDayLabel(due)}`,
        distance,
        dueIso: due.toISOString(),
        overdue,
        sourceText: ask.text,
        jumpMessageId: ask.messageId,
      });
    }
  }

  out.sort((a, b) => (a.dueIso < b.dueIso ? -1 : 1));
  return out.slice(0, DEADLINE_CAP);
}

/**
 * Compose the briefing. Deterministic; every sentence carries at least
 * one receipt (AC-2); a check that can't run is an explicit
 * "unavailable" chip, never silence (INV-7).
 */
export function composeBriefing(input: ComposeBriefingInput): Briefing {
  const {
    conversation,
    clientAsks,
    metaQuestions,
    threadMessages,
    contactMessages,
    contactHistoryComplete,
    stones,
    entity,
    inquiry,
    openInquiries,
    offers,
    proposalActions,
    now,
    locale,
  } = input;

  const sentences: BriefingSentence[] = [];
  const checks: BriefingCheck[] = [];
  const needsYou: NeedsYouQuestion[] = [];
  const noted: string[] = [];

  if (!conversation) {
    return {
      question: null,
      moreOpenAsks: 0,
      sentences,
      checks,
      needsYou,
      noted,
      deadlines: [],
      askFreshness: inboundFreshness(threadMessages),
    };
  }

  const answers = readNeedsYouAnswers(proposalActions);
  const actedBase = readActedBaseKeys(proposalActions);

  /* ── Question line — the latest open client ask, verbatim ── */
  const question =
    clientAsks.length > 0 ? clientAsks[clientAsks.length - 1].text : null;
  const moreOpenAsks = Math.max(0, clientAsks.length - 1);

  /* ── THREAD check — who owes whom, how quiet ── */
  {
    const lastIn = conversation.lastInboundAt;
    const lastOut = conversation.lastOutboundAt;
    let text: string | null = null;
    if (conversation.owes === "us") {
      const ago = agoLabel(now, lastIn ?? conversation.lastMessageAt);
      text = ago ? `You owe them a reply — their message was ${ago}.` : "You owe them a reply.";
    } else if (conversation.owes === "them") {
      const ago = agoLabel(now, conversation.lastMessageAt ?? lastOut);
      text = ago ? `Waiting on them — quiet since your reply ${ago}.` : "Waiting on them to reply.";
    } else if (lastIn || lastOut) {
      const inT = lastIn ? Date.parse(lastIn) : NaN;
      const outT = lastOut ? Date.parse(lastOut) : NaN;
      if (Number.isFinite(inT) && (!Number.isFinite(outT) || inT > outT)) {
        const ago = agoLabel(now, lastIn);
        text = ago ? `You owe them a reply — their message was ${ago}.` : null;
      } else if (Number.isFinite(outT)) {
        const ago = agoLabel(now, lastOut);
        text = ago ? `Waiting on them — you replied ${ago}.` : null;
      }
    }
    if (text) {
      sentences.push({
        check: "thread",
        text,
        receipts: [{ kind: "conversation", id: conversation.id }],
      });
    }
    checks.push({ id: "thread", label: "Thread", status: "ran" });
  }

  /* ── STOCK check — the extracted spec against OUR stock ── */
  {
    const rawStones = latestExtractStones(threadMessages);
    const specs = rawStones
      .map((raw) => ({ raw, spec: extractStoneToSpec(raw) }))
      .filter((s): s is { raw: unknown; spec: Partial<DiamondInquiry> } => s.spec !== null)
      .slice(0, STOCK_MATCH_CAP);
    if (specs.length > 0) {
      let ran = true;
      try {
        const entityStones = stonesForEntity(
          stones as Array<{ entity?: string }>,
          entity,
        );
        for (const { raw, spec } of specs) {
          const matches = matchStones(spec as DiamondInquiry, entityStones).slice(
            0,
            STOCK_MATCH_CAP,
          );
          if (matches.length === 0) {
            const words = specWords(raw);
            sentences.push({
              check: "stock",
              text: `No matching stone in ${ENTITY_STOCK_NAME[entity]} stock${words ? ` (${words})` : ""}.`,
              receipts: [{ kind: "conversation", id: conversation.id }],
            });
          } else {
            for (const match of matches) {
              const st = match.stone as {
                id?: string;
                ct?: number;
                shp?: string;
                shape?: string;
                color?: string;
                clar?: string;
                total?: number;
                entity?: string;
              };
              if (!st.id) continue;
              const label = [
                st.ct != null ? `${String(st.ct).replace(".", ",")}ct` : null,
                st.shp ?? st.shape,
                st.color,
                st.clar,
              ]
                .filter(Boolean)
                .join(" ");
              const sym = (st.entity ?? "br") === "br" ? "$" : "€";
              const price = st.total
                ? ` — asking ${sym}${formatNumber(st.total, { locale })}`
                : "";
              sentences.push({
                check: "stock",
                text: `In stock: ${st.id} (${label})${price}.`,
                receipts: [{ kind: "stone", id: st.id }],
              });
            }
          }
        }
      } catch {
        ran = false;
      }
      checks.push(
        ran
          ? { id: "stock", label: "Stock", status: "ran" }
          : {
              id: "stock",
              label: "Stock",
              status: "unavailable",
              reason: "couldn't check stock",
            },
      );
    }
  }

  /* ── ARCHIVE check — did we send / offer this before? ── */
  {
    const tokens = harvestCertTokens(threadMessages);
    if (tokens.length > 0) {
      /* The negative verdict ("no record we sent or offered it") claims
         across BOTH halves of the archive — the message history AND the
         offer ledger. While the ledger read is still loading (including
         first render) or failed, that claim is UNCHECKED: tracing an
         empty [] would fabricate the exact false-negative INV-7 bans
         (review P1, 2026-07-08). Positive findings stay renderable —
         a found outbound / ledger row is true regardless of the other
         half. "skipped" (fully unlinked sender) is different: no ledger
         row can be keyed to them, so the message half IS the whole
         checkable record — the sentence then drops the "offered" claim
         it couldn't check. */
      const ledgerReady = offers.status === "ready";
      /* Fully unlinked sender — no ledger row can be keyed to them, so
         the message half is the whole checkable record. */
      const ledgerSkipped = offers.status === "skipped";
      const findings: TraceFinding[] = traceCertTokens({
        tokens,
        contactMessages,
        offerEntries: ledgerReady ? offers.entries : [],
        locale,
      });
      let verdictPending = false;
      let unconfirmedPending = false;
      for (const f of findings) {
        const certLabel =
          f.token.lab === "CERT"
            ? `cert ${f.token.value}`
            : `${f.token.lab} ${f.token.value}`;
        if (f.kind === "offered") {
          const when = shortDate(f.at);
          const bits = [
            when ? `on ${when}` : null,
            f.priceLabel ? `at ${f.priceLabel}` : null,
          ]
            .filter(Boolean)
            .join(" ");
          sentences.push({
            check: "archive",
            text: `You already offered this stone to them${bits ? ` ${bits}` : ""}${f.outcome ? ` (${f.outcome})` : ""} — ${certLabel}.`,
            receipts: [{ kind: "offer", id: f.offerEntryId ?? certLabel }],
          });
        } else if (f.kind === "we-sent") {
          const when = shortDate(f.at);
          sentences.push({
            check: "archive",
            text: `You sent ${certLabel} to them before${when ? ` (${when})` : ""}.`,
            receipts: f.messageId
              ? [{ kind: "message", id: f.messageId }]
              : [{ kind: "conversation", id: conversation.id }],
            jumpMessageId: f.messageId,
          });
        } else if (f.unconfirmedLedgerHit) {
          /* An unconfirmed AI-captured ledger row matches this cert —
             it can't be stated as "offered" (unreviewed), but "no
             record" would be false too. Claim omitted; chip says why. */
          unconfirmedPending = true;
        } else if (ledgerReady || ledgerSkipped) {
          /* Wording scopes to what was actually searched: the ledger
             claim only when the ledger was checked; "loaded threads"
             when the contact's other conversations aren't in memory
             (brief §4E — never claim more scope than the scan had). */
          const sendClaim = contactHistoryComplete
            ? "no record we sent it"
            : "no send in the threads loaded here";
          sentences.push({
            check: "archive",
            text: ledgerSkipped
              ? `${certLabel} came from THEM — ${sendClaim}.`
              : contactHistoryComplete
                ? `${certLabel} came from THEM — no record we sent or offered it.`
                : `${certLabel} came from THEM — no offer on the ledger; ${sendClaim}.`,
            receipts: f.messageId
              ? [{ kind: "message", id: f.messageId }]
              : [{ kind: "conversation", id: conversation.id }],
            jumpMessageId: f.messageId,
          });
        } else {
          /* from-them while the ledger is loading/errored — the claim
             is omitted (brief §4E) and the chip below says so. */
          verdictPending = true;
        }
      }
      checks.push(
        unconfirmedPending
          ? {
              id: "archive",
              label: "Archive",
              status: "unavailable",
              reason:
                "an unconfirmed offer capture for this cert needs review first",
            }
          : verdictPending
            ? {
                id: "archive",
                label: "Archive",
                status: "unavailable",
                reason:
                  offers.status === "loading"
                    ? "couldn't check the archive yet — offer history still loading"
                    : "couldn't fully check the archive — offer history unavailable",
              }
            : { id: "archive", label: "Archive", status: "ran" },
      );
    }
  }

  /* ── OFFERS check — this contact's offer history ── */
  {
    if (offers.status === "error") {
      checks.push({
        id: "offers",
        label: "Offers",
        status: "unavailable",
        reason: "couldn't check offer history",
      });
    } else if (offers.status === "loading") {
      checks.push({
        id: "offers",
        label: "Offers",
        status: "unavailable",
        reason: "still checking offer history…",
      });
    } else if (offers.status === "ready") {
      const confirmed = offers.entries.filter((e) => !e.needsConfirm);
      if (confirmed.length > 0) {
        const latest = [...confirmed].sort((a, b) =>
          a.offeredAt < b.offeredAt ? 1 : -1,
        )[0];
        const when = shortDate(latest.offeredAt);
        /* Same label the archive trace renders — one formatter, no drift. */
        const label = entryPriceLabel(latest, locale);
        const priceBit = label ? ` at ${label}` : "";
        sentences.push({
          check: "offers",
          text: `${confirmed.length} prior offer${confirmed.length === 1 ? "" : "s"} to this contact — last${when ? ` ${when}` : ""}${priceBit}${latest.outcome ? ` (${latest.outcome})` : ""}.`,
          receipts: [{ kind: "offer", id: latest.id }],
        });
      }
      checks.push({ id: "offers", label: "Offers", status: "ran" });
    }
    /* status "skipped" (unlinked contact, nothing to key on) → no chip:
       the check is inapplicable, not failed. */
  }

  /* ── INQUIRY check — linked inquiry state ── */
  {
    /* Which-inquiry override: a persisted answer re-scopes the line. */
    const whichKey = `${NEEDSYOU_PREFIX}whichinq-${conversation.id}`;
    const chosen = answers.get(whichKey);
    const effective =
      chosen && chosen.startsWith("inq-")
        ? openInquiries.find((i) => i.id === chosen.slice(4)) ?? inquiry
        : inquiry;
    if (effective) {
      const bits = [
        effective.stage ? effective.stage : null,
        effective.value ? effective.value : null,
      ]
        .filter(Boolean)
        .join(" · ");
      sentences.push({
        check: "inquiry",
        text: `Inquiry ${effective.id} is open${bits ? ` — ${bits}` : ""}.`,
        receipts: [{ kind: "inquiry", id: effective.id }],
      });
      checks.push({ id: "inquiry", label: "Inquiry", status: "ran" });
    }

    /* Which-inquiry ambiguity → a real one-tap question (options are
       derivable: the open inquiries themselves). Only with live asks —
       nothing to scope otherwise. */
    if (
      openInquiries.length >= 2 &&
      clientAsks.length > 0 &&
      !actedBase.has(whichKey)
    ) {
      needsYou.push({
        key: whichKey,
        question: "Which inquiry is this about?",
        options: openInquiries.slice(0, 3).map((i) => ({
          id: `inq-${i.id}`,
          label: i.title ? `${i.id} · ${i.title}` : i.id,
        })),
      });
    }
  }

  /* ── Meta questions → Needs-you (the honesty half: they NEVER render
        as client asks; the teaching half: one-tap where derivable) ── */
  for (const q of metaQuestions) {
    const base = needsYouKey(q.text);
    if (actedBase.has(base)) continue;
    needsYou.push({
      key: base,
      question: q.text,
      options: metaQuestionOptions(q.text),
    });
  }

  /* ── Persisted answers → memory lines ── */
  for (const [, optionId] of answers) {
    const line = notedLabel(optionId, openInquiries);
    if (line) noted.push(line);
  }

  return {
    question,
    moreOpenAsks,
    sentences,
    checks,
    needsYou: needsYou.slice(0, NEEDS_YOU_CAP),
    noted,
    deadlines: deriveDeadlines({ asks: clientAsks, threadMessages, now }),
    askFreshness: inboundFreshness(threadMessages),
  };
}

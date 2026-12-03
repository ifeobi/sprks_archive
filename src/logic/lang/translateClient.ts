/* ═══ translateClient — browser side of /api/translate ═══

   One door for every UI translation fetch (message bodies, AI
   abbreviations, rail/briefing texts, outbound compose). Owns:

   - in-flight dedupe: concurrent asks for the same (source, target)
     share ONE request (CONTRACT FORB-3)
   - a small concurrency queue (MAX_PARALLEL) so opening a long foreign
     thread streams translations instead of bursting the API
   - a session memory cache + a capped localStorage LRU for TEXT-mode
     results (message-mode results are cached server-side on the row —
     the memory layer just avoids re-fetching within the session)

   Never throws: every failure resolves to { ok: false } and callers
   fall back to the original text (FORB-2 direction of failure). */

import type { Lang } from "@/lib/lang/userLanguages";

export type TranslateOk = {
  ok: true;
  text: string;
  sourceLang: string | null;
  backTranslation?: string;
  cached?: boolean;
  /** MESSAGE mode: detected language was in the viewer's set — `text`
      is the original, untranslated. */
  skipped?: boolean;
};
export type TranslateErr = {
  ok: false;
  /** "guard" = translation refused (numbers/codes didn't survive);
      anything else = transport/upstream trouble. */
  reason: "guard" | "unavailable";
  sourceLang?: string | null;
};
export type TranslateResult = TranslateOk | TranslateErr;

type MessageReq = {
  messageId: string;
  kind: "body" | "abbrev";
  targetLang: Lang;
  sourceLangHint?: string | null;
  /** Viewer's language set — server skips (and stamps) when the detected
      source is one of these. Part of the dedupe key: a set change must
      re-ask. */
  skipIfLangIn?: string[];
};
type TextReq = {
  text: string;
  targetLang: Lang;
  sourceLangHint?: string | null;
  wantBackTranslation?: boolean;
};

/* ── Session memory cache + in-flight dedupe ── */

const memory = new Map<string, TranslateOk>();
const inFlight = new Map<string, Promise<TranslateResult>>();

function msgKey(r: MessageReq): string {
  return `m:${r.messageId}:${r.kind}:${r.targetLang}:${(r.skipIfLangIn ?? []).join(",")}`;
}
/* djb2 — tiny, stable, good enough for a cache key of arbitrary text. */
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
function textKey(r: TextReq): string {
  return `t:${hash(r.text)}:${r.text.length}:${r.targetLang}:${r.wantBackTranslation ? 1 : 0}`;
}

/* ── localStorage LRU for TEXT-mode results (AI panel texts) ── */

const LS_KEY = "sprks.translations.v1";
const LS_CAP = 400;

type LsEntry = { text: string; sourceLang: string | null; at: number };

function lsRead(): Record<string, LsEntry> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(LS_KEY) ?? "{}") as Record<
      string,
      LsEntry
    >;
  } catch {
    return {};
  }
}
function lsWrite(all: Record<string, LsEntry>): void {
  if (typeof window === "undefined") return;
  try {
    const keys = Object.keys(all);
    if (keys.length > LS_CAP) {
      keys
        .sort((a, b) => (all[a].at ?? 0) - (all[b].at ?? 0))
        .slice(0, keys.length - LS_CAP)
        .forEach((k) => delete all[k]);
    }
    window.localStorage.setItem(LS_KEY, JSON.stringify(all));
  } catch {
    /* quota — cache is best-effort */
  }
}

/* ── Concurrency queue with TWO priority lanes ──
   "high" = what the operator is looking AT (open-conversation bodies,
   abbreviations, outbound compose). "low" = ambient text (list preview
   lines, rail/briefing panels). A first-time inbox paint can queue
   dozens of low-lane preview translations — without lanes they starved
   the open thread's bubbles for ~a minute (verified 2026-07-11). High
   waiters always run first. */

const MAX_PARALLEL = 3;
let running = 0;
const highWaiters: Array<() => void> = [];
const lowWaiters: Array<() => void> = [];

function release(): void {
  running--;
  const next = highWaiters.shift() ?? lowWaiters.shift();
  next?.();
}

async function slot<T>(fn: () => Promise<T>, lane: "high" | "low" = "high"): Promise<T> {
  if (running >= MAX_PARALLEL) {
    await new Promise<void>((res) =>
      (lane === "high" ? highWaiters : lowWaiters).push(res),
    );
  }
  running++;
  try {
    return await fn();
  } finally {
    release();
  }
}

/* ── Transport ── */

async function post(body: Record<string, unknown>): Promise<TranslateResult> {
  try {
    /* A hung request must never wedge a queue slot — hard 30s abort. */
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30_000);
    const res = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const j = (await res.json()) as {
      sourceLang: string | null;
      text: string | null;
      backTranslation?: string;
      guard: "ok" | "failed";
      cached?: boolean;
      skipped?: boolean;
    };
    if (j.guard === "failed" || typeof j.text !== "string") {
      return { ok: false, reason: "guard", sourceLang: j.sourceLang };
    }
    return {
      ok: true,
      text: j.text,
      sourceLang: j.sourceLang,
      backTranslation: j.backTranslation,
      cached: j.cached,
      skipped: j.skipped,
    };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

function dedupe(
  key: string,
  run: () => Promise<TranslateResult>,
): Promise<TranslateResult> {
  const hit = memory.get(key);
  if (hit) return Promise.resolve(hit);
  const flying = inFlight.get(key);
  if (flying) return flying;
  const p = run().then((r) => {
    inFlight.delete(key);
    if (r.ok) memory.set(key, r);
    return r;
  });
  inFlight.set(key, p);
  return p;
}

/* ── Public API ── */

/** Translate a stored message's body or abbreviation into the viewer's
    language. Server-cached per (message, language); this adds session
    memory + dedupe on top. */
export function translateMessage(req: MessageReq): Promise<TranslateResult> {
  return dedupe(msgKey(req), () =>
    slot(() =>
      post({
        messageId: req.messageId,
        kind: req.kind,
        targetLang: req.targetLang,
        sourceLangHint: req.sourceLangHint ?? undefined,
        skipIfLangIn: req.skipIfLangIn?.length ? req.skipIfLangIn : undefined,
      }),
    ),
  );
}

/** Translate a loose text (AI panel content, outbound compose). Panel
    calls persist in a capped localStorage LRU so a reopened conversation
    renders instantly; compose calls (wantBackTranslation) skip the LRU. */
export function translateText(req: TextReq): Promise<TranslateResult> {
  const key = textKey(req);
  if (!req.wantBackTranslation) {
    const ls = lsRead()[key];
    if (ls) {
      return Promise.resolve({
        ok: true,
        text: ls.text,
        sourceLang: ls.sourceLang,
        cached: true,
      });
    }
  }
  return dedupe(key, () =>
    slot(async () => {
      const r = await post({
        text: req.text,
        targetLang: req.targetLang,
        sourceLangHint: req.sourceLangHint ?? undefined,
        wantBackTranslation: req.wantBackTranslation ?? undefined,
      });
      if (r.ok && !req.wantBackTranslation) {
        const all = lsRead();
        all[key] = { text: r.text, sourceLang: r.sourceLang, at: Date.now() };
        lsWrite(all);
      }
      return r;
    }, req.wantBackTranslation ? "high" : "low"),
  );
}

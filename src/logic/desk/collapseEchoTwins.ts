/* ═══ Combined-thread same-send twin collapse ═══

   A send made FROM a combined thread leaves two copies of one real message:
   the local optimistic bubble (CM-/MSG- id, minted on the open merge-target
   at send time) and the worker's echo row, which files into the merged-in
   sub-thread that owns the channel's thread key. On a single thread the echo
   collapses by id (the worker stamps data.client_message_id and rowToMessage
   adopts it) — but a cross-thread send loses that stamp, the ids differ, and
   the combined stream rendered the same send twice (2026-07-08, one DB row
   verified). Collapse at render: pair each LOCAL outbound client copy with
   at most ONE server row of the same channel + normalized body, nearest-in-
   time first, and drop the local copy — the server row carries the real
   delivery state. The window is DIRECTIONAL: an echo can only sit at/after
   its send (90s clock slack, 10 min worker lag), so an OLDER server row can
   never swallow a fresh local bubble — a pending or failed send stays
   visible. Server rows are never dropped, team notes and empty bodies never
   match, so a genuinely repeated identical send (two echoes) still shows
   twice. Used by ConversationPanel's merged-stream assembly only; non-merged
   threads never enter here. */

const ECHO_TWIN_LAG_MS = 10 * 60 * 1000;
const ECHO_TWIN_SLACK_MS = 90 * 1000;

/* Local (optimistic, this-browser-minted) ids: the plain counter shapes
   `CM-0042` / `MSG-7`, plus the collision-proof forward/walk-in shape
   `CM-0042W<time+random>` (mintConvMsgId, 2026-07-11 — unique by construction
   so a cold session can't 23505 the global legacy_id index). Worker/server
   records use uuid / CV-scoped shapes and must never match. */
const isLocalMsgId = (id: string): boolean => /^(CM|MSG)-\d+(W[0-9A-Z]+)?$/.test(id);

const echoTwinKey = (m: { channel: string; body: string }): string | null => {
  const body = m.body.replace(/\s+/g, " ").trim();
  return body ? `${m.channel}|${body}` : null;
};

export type EchoTwinMessage = {
  id: string;
  direction: string;
  visibility: string;
  channel: string;
  body: string;
  createdAt: string;
};

export function collapseEchoTwins<M extends EchoTwinMessage>(msgs: M[]): M[] {
  const isCandidate = (m: M): boolean =>
    m.direction === "out" && m.visibility !== "team" && echoTwinKey(m) != null;
  /* Server copies (non-local ids) by twin key. */
  const serverPool = new Map<string, { at: number; used: boolean }[]>();
  for (const m of msgs) {
    if (!isCandidate(m) || isLocalMsgId(m.id)) continue;
    const key = echoTwinKey(m) as string;
    const arr = serverPool.get(key) ?? [];
    arr.push({ at: new Date(m.createdAt).getTime(), used: false });
    serverPool.set(key, arr);
  }
  if (serverPool.size === 0) return msgs;
  /* All eligible (local copy ↔ server copy) pairs, then greedy-assign by
     smallest time gap so a resent identical text pairs with ITS echo, not
     an earlier send's. */
  const pairs: {
    localId: string;
    server: { at: number; used: boolean };
    gap: number;
  }[] = [];
  for (const m of msgs) {
    if (!isCandidate(m) || !isLocalMsgId(m.id)) continue;
    const pool = serverPool.get(echoTwinKey(m) as string);
    if (!pool) continue;
    const at = new Date(m.createdAt).getTime();
    for (const s of pool) {
      const lag = s.at - at; /* echo minus send */
      if (lag < -ECHO_TWIN_SLACK_MS || lag > ECHO_TWIN_LAG_MS) continue;
      pairs.push({ localId: m.id, server: s, gap: Math.abs(lag) });
    }
  }
  pairs.sort((a, b) => a.gap - b.gap);
  const dropLocalIds = new Set<string>();
  for (const p of pairs) {
    if (p.server.used || dropLocalIds.has(p.localId)) continue;
    p.server.used = true;
    dropLocalIds.add(p.localId);
  }
  if (dropLocalIds.size === 0) return msgs;
  return msgs.filter((m) => !dropLocalIds.has(m.id));
}

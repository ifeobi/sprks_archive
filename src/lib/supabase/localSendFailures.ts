/* Offline outbox — durable record of outbound messages whose SEND-QUEUE
 * INSERT itself failed (network drop / RLS denial → enqueueOutbound returned
 * null).
 *
 * Why this is separate from pending_messages: when that insert fails, writing a
 * dead-letter row to the SAME table fails too — so nothing DB-backed can catch
 * it, and the message would sit in the thread looking sent. This registry is
 * the always-reliable signal: usePendingStatusMap overlays it as the red
 * "! send failed" chip with ZERO dependency on the database that just rejected
 * the write.
 *
 * It is **persisted to localStorage** so the failure survives a reload — a
 * dropped reply must never re-appear as "sent" the next time the page loads.
 * Each entry also carries the original payload (recipient + body + attachments
 * + threading) so the dead-letter banner can RESEND it (re-enqueue) without the
 * operator retyping. Entries self-clear the moment a real pending row for the
 * message is observed (the ambiguous committed-but-response-lost case), are
 * capped + TTL'd so storage can't grow without bound, and are dropped on a
 * successful resend or an explicit Discard. */

"use client";

export interface LocalSendFailure {
  /** Conversation legacy id (CV-… form), matches pending_messages.conversation_id. */
  conversationId: string;
  /** The on-screen message id (public.messages.id / store id) the chip keys off. */
  messageId: string;
  /** Channel the send was attempted on. */
  channel: string;
  /** Operator-facing reason, shown as the chip title + banner line. */
  reason: string;
  /** Epoch ms recorded — orders entries + drives the TTL. */
  at: number;
  /* ── Resend payload. Stored so a failed send is resendable even after a
     reload in the both-failed offline case (the message-row insert AND the
     queue insert both dropped, so the message isn't on the server to pull from).
     Consistent with the app's existing client-side draft persistence
     (ComposerDrafts keeps outbound bodies in IndexedDB + localStorage). Bounded
     by the TTL + cap below. ── */
  /** Recipient handle (email / phone / livechat id) the send targeted. */
  targetHandle: string;
  body: string;
  attachments?: unknown[];
  /** Threading / subject metadata to preserve on resend. */
  metadata?: Record<string, unknown>;
  /** The WhatsApp line the send was pinned to (pending_messages.credential_id),
   *  preserved so Resend re-pins the SAME line instead of dropping to the
   *  worker's first-connected fallback (= the wrong number on a multi-line
   *  thread). Null/undefined = no pin (worker fallback), as before. */
  credentialId?: string | null;
}

const STORAGE_KEY = "sprks.outbox.v1";
const MAX_ENTRIES = 200;
const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — bounds how long resend content lingers

const byMessageId = new Map<string, LocalSendFailure>();
const listeners = new Set<() => void>();
let hydrated = false;

/** Lazily load persisted failures from localStorage on first access (client
 *  only — guarded so a server import is a no-op). Drops anything past the TTL. */
function ensureHydrated(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw) as LocalSendFailure[];
    const cutoff = Date.now() - TTL_MS;
    let dropped = false;
    for (const f of arr) {
      if (
        f &&
        typeof f.messageId === "string" &&
        typeof f.at === "number" &&
        f.at >= cutoff
      ) {
        byMessageId.set(f.messageId, f);
      } else {
        dropped = true;
      }
    }
    /* Rewrite storage if we dropped expired / invalid entries, so a stale
       payload (sensitive outbound content) never lingers past the 14-day TTL
       even when no later outbox mutation triggers a write. */
    if (dropped) persist();
  } catch {
    /* corrupt / unavailable storage — start clean rather than throw */
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    const all = [...byMessageId.values()]
      .sort((a, b) => b.at - a.at) // newest first
      .slice(0, MAX_ENTRIES);
    if (all.length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* quota exceeded / storage disabled — best-effort, the in-memory map still works */
  }
}

function emit(): void {
  for (const l of listeners) l();
}

/** Record (and persist) that a send-queue insert failed for this message. */
export function markLocalSendFailure(failure: LocalSendFailure): void {
  ensureHydrated();
  byMessageId.set(failure.messageId, failure);
  persist();
  emit();
}

/** Drop a mark once real truth supersedes it — a successful resend, a real
 *  pending row that later landed, or an explicit Discard. */
export function clearLocalSendFailure(messageId: string): void {
  ensureHydrated();
  if (byMessageId.delete(messageId)) {
    persist();
    emit();
  }
}

/** One failure by message id — the banner uses it to re-enqueue on Resend. */
export function getLocalSendFailure(messageId: string): LocalSendFailure | undefined {
  ensureHydrated();
  return byMessageId.get(messageId);
}

/** Every persisted failure for a conversation. */
export function getLocalSendFailures(conversationId: string): LocalSendFailure[] {
  ensureHydrated();
  const out: LocalSendFailure[] = [];
  for (const f of byMessageId.values()) {
    if (f.conversationId === conversationId) out.push(f);
  }
  return out;
}

/** Subscribe to changes (a new failure recorded, resent, or cleared). */
export function subscribeLocalSendFailures(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

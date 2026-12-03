"use client";

/* ═══ chatHistory — localStorage persistence for chat threads ═══
   SPRKS AI v5 · brief §10. Phase E: store per-user threads locally
   so users can resume, rename, or delete. Phase G swaps localStorage
   for Ife's `/api/ai/threads` endpoints (same TypeScript shapes). */

import type { ChatMessage } from "@/logic/ai/chatTypes";

export type ChatThread = {
  id: string;
  title: string; // derived from first user turn, editable
  createdAt: string; // ISO
  lastMessageAt: string; // ISO
  messages: ChatMessage[];
  /** Screen the thread was started on. */
  originScreen: string;
};

const STORAGE_KEY = "sprks.chat.threads.v1";
const MAX_THREADS = 50; // evict oldest after this
const AUTO_ARCHIVE_DAYS = 90;

function now(): string {
  return new Date().toISOString();
}

function uid(): string {
  return `thr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Deterministic title from first user turn. Trimmed to 48 chars. */
export function deriveThreadTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  if (!first) return "New chat";
  const text = first.text.trim();
  if (!text && first.files && first.files.length > 0) {
    return `${first.files.length} file${first.files.length === 1 ? "" : "s"} attached`;
  }
  if (!text) return "New chat";
  /* Strip markdown-ish + truncate to 48 chars. */
  const clean = text.replace(/\s+/g, " ").slice(0, 48);
  return clean + (text.length > 48 ? "…" : "");
}

/** Load all threads from localStorage, newest first. Archived threads
 *  (no activity for AUTO_ARCHIVE_DAYS) are still returned but callers
 *  may filter them out of the recent list. Returns [] on parse error. */
export function loadThreads(): ChatThread[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatThread[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && t.id && Array.isArray(t.messages))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  } catch {
    return [];
  }
}

function writeThreads(threads: ChatThread[]): void {
  if (typeof window === "undefined") return;
  try {
    /* Evict oldest beyond MAX_THREADS. */
    const sorted = [...threads].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
    const kept = sorted.slice(0, MAX_THREADS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    /* quota — silently drop. Phase G moves this to server side. */
  }
}

/** Save or update a thread. If `id` is new, inserts; else updates
 *  and bumps lastMessageAt. Returns the full saved thread. */
export function saveThread(input: {
  id?: string;
  messages: ChatMessage[];
  originScreen: string;
  title?: string;
}): ChatThread {
  const threads = loadThreads();
  const existingIdx = input.id ? threads.findIndex((t) => t.id === input.id) : -1;
  const existing = existingIdx >= 0 ? threads[existingIdx] : null;

  const thread: ChatThread = {
    id: existing?.id ?? input.id ?? uid(),
    title: input.title ?? existing?.title ?? deriveThreadTitle(input.messages),
    createdAt: existing?.createdAt ?? now(),
    lastMessageAt: now(),
    messages: input.messages,
    originScreen: existing?.originScreen ?? input.originScreen,
  };

  if (existingIdx >= 0) {
    threads[existingIdx] = thread;
  } else {
    threads.unshift(thread);
  }
  writeThreads(threads);
  return thread;
}

export function deleteThread(id: string): void {
  const threads = loadThreads().filter((t) => t.id !== id);
  writeThreads(threads);
}

export function renameThread(id: string, newTitle: string): void {
  const threads = loadThreads();
  const idx = threads.findIndex((t) => t.id === id);
  if (idx >= 0) {
    threads[idx] = { ...threads[idx], title: newTitle.trim() || threads[idx].title };
    writeThreads(threads);
  }
}

/** Hide threads with no activity for > AUTO_ARCHIVE_DAYS from the
 *  recent list. Still loadable; just not shown under RECENT CHATS. */
export function isArchived(t: ChatThread): boolean {
  const ageDays = (Date.now() - new Date(t.lastMessageAt).getTime()) / 86_400_000;
  return ageDays > AUTO_ARCHIVE_DAYS;
}

/** Format a thread timestamp as relative short text ("2h", "1d"). */
export function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const d = Math.floor(hr / 24);
  if (d < 30) return `${d}d`;
  const mo = Math.floor(d / 30);
  return `${mo}mo`;
}

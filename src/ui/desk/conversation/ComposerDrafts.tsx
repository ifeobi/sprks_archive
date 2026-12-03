"use client";

/* ═══ ComposerDrafts — the ONE durable composer store ═══
   Holds the full composer content — { body, attachments, nextStep } — for every
   conversation's Client tab AND Team Note tab, keyed by (conversation, mode), so:
   - switching chats (any pile) never drops the typed text OR the staged files
   - both tabs keep independent content per conversation
   - everything survives a full reload

   STORAGE — split text vs blobs (2026-06-07 hardening):
   - In-memory map → instant switching (no async on every chat change).
   - IndexedDB, ONE db connection cached, with TEXT and ATTACHMENTS under
     SEPARATE keys per draft: text (body + nextStep) is small and saves often
     (debounced by the composer); attachments (the heavy data-URI blobs) save
     IMMEDIATELY when added/removed and are NOT rewritten on every keystroke.
     This stops a 4MB photo being re-serialized on each character typed, and
     means a just-attached file can't be lost in a crash before a debounce.
   - A synchronous localStorage text cache (the SAME key the composer always
     used) gives an instant first paint of the body before IndexedDB hydrates.

   ONE SYSTEM, NOT TWO: the held-send provider (PendingSend) writes a cancelled
   or interrupted send's draft back HERE, so the composer always restores from a
   single place. Legacy v1 full-record keys are read + migrated on first load. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Attachment } from "@/data/conversations";
import type { ReplyNextStep } from "@/ui/desk/conversation/ReplyBox";

export type ComposerMode = "client" | "team";

export type ComposerDraft = {
  body: string;
  attachments: Attachment[];
  nextStep: ReplyNextStep;
};

/** A short read-only summary for the inbox list "Draft" marker. */
export type DraftPreview = {
  hasText: boolean;
  snippet: string;
  attCount: number;
};

type StoredDraft = ComposerDraft & { updatedAt: number };

const keyOf = (conversationId: string, mode: ComposerMode) =>
  `${conversationId}::${mode}`;
/* The composer already wrote the body to this localStorage key; keep using it as
   the synchronous first-paint cache (nothing regresses, old drafts still load). */
const textCacheKey = (conversationId: string, mode: ComposerMode) =>
  `sprks.inbox.draft.${conversationId}.${mode}`;

/* IndexedDB record keys, derived from the base `${conv}::${mode}` key. */
const textRecKey = (base: string) => `${base}::t`;
const blobRecKey = (base: string) => `${base}::a`;

/* Housekeeping — keep the most-recently-touched drafts; LRU-drop the rest. */
const MAX_DRAFTS = 80;
const MAX_TOTAL_BYTES = 150_000_000; /* ~150MB attachment budget across all drafts */

/* ─── IndexedDB (raw, promise-wrapped, ONE cached connection) ─── */
const DB_NAME = "sprks-composer";
const STORE = "drafts";
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

type RawEntry = { key: string; value: unknown };

async function idbReadAllRaw(): Promise<RawEntry[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const out: RawEntry[] = [];
    try {
      const tx = db.transaction(STORE, "readonly");
      const cur = tx.objectStore(STORE).openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (c) {
          out.push({ key: String(c.key), value: c.value });
          c.continue();
        } else {
          resolve(out);
        }
      };
      cur.onerror = () => resolve(out);
    } catch {
      resolve(out);
    }
  });
}

/** Resolves true ONLY when the write actually commits (tx.oncomplete). No
    IndexedDB / quota overflow / private-mode all resolve false, so a caller can
    tell whether the durable copy really landed before dropping its own fallback
    copy. Existing fire-and-forget callers `void` the result, so the added
    boolean is backward-compatible. */
async function idbPut(key: string, val: unknown): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      keys.forEach((k) => store.delete(k));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function bytesOf(d: StoredDraft): number {
  let n = d.body.length * 2;
  for (const a of d.attachments) n += (a.url?.length ?? 0) + (a.fileName?.length ?? 0);
  return n;
}

/* ─── Cross-tab sync ───
   All SPRKS tabs share one IndexedDB but each has its OWN in-memory map. Without
   this, a draft edited in tab A is stale in tab B until B reloads — B could show
   an old draft or overwrite A's newer one. On every save/clear a tab writes a
   tiny localStorage signal; OTHER tabs receive a `storage` event (it never fires
   in the tab that wrote it) and re-read just that one conversation's records from
   IndexedDB into their map, last-write-wins by updatedAt. The map update is
   silent (no re-render) — it keeps every tab's drafts consistent so opening a
   conversation always shows the latest, without re-rendering the live list. */
const SYNC_KEY = "sprks.inbox.draft-sync";
function pingSync(op: "save" | "clear", base: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SYNC_KEY, JSON.stringify({ op, base, at: Date.now() }));
  } catch {
    /* private mode / quota — cross-tab sync is best-effort */
  }
}

/** Read a single draft (text + attachments) for one base key straight from
    IndexedDB. Used by the cross-tab listener to refresh just the conversation
    another tab touched. Returns null when neither record exists. */
async function idbGetOne(base: string): Promise<StoredDraft | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const s = tx.objectStore(STORE);
      const d: StoredDraft = { body: "", attachments: [], nextStep: "wait_5d", updatedAt: 0 };
      let got = false;
      const tReq = s.get(textRecKey(base));
      tReq.onsuccess = () => {
        const v = tReq.result as Record<string, unknown> | undefined;
        if (v) {
          got = true;
          d.body = typeof v.body === "string" ? v.body : d.body;
          d.nextStep = (v.nextStep as ReplyNextStep) ?? d.nextStep;
          d.updatedAt = Math.max(d.updatedAt, (v.updatedAt as number) ?? 0);
        }
      };
      const aReq = s.get(blobRecKey(base));
      aReq.onsuccess = () => {
        const v = aReq.result as Record<string, unknown> | undefined;
        if (v && Array.isArray(v.attachments)) {
          got = true;
          d.attachments = v.attachments as Attachment[];
          d.updatedAt = Math.max(d.updatedAt, (v.updatedAt as number) ?? 0);
        }
      };
      tx.oncomplete = () => resolve(got ? d : null);
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

type ComposerDraftsContextValue = {
  /** True once the IndexedDB load has populated memory. */
  hydrated: boolean;
  /** Full draft (incl. attachments) from memory, or undefined if none. */
  getDraft: (conversationId: string, mode: ComposerMode) => ComposerDraft | undefined;
  /** Synchronous text-only value for instant first paint before hydration. */
  getTextFast: (conversationId: string, mode: ComposerMode) => string;
  /** A short summary for the inbox list "Draft" marker (checks both tabs). null
      when there's no draft for this conversation. */
  getDraftPreview: (conversationId: string) => DraftPreview | null;
  /** Save just the TEXT (body + nextStep) — cheap, called debounced; does NOT
      touch the heavy attachment record. */
  saveText: (
    conversationId: string,
    mode: ComposerMode,
    text: { body: string; nextStep: ReplyNextStep },
  ) => void;
  /** Save just the ATTACHMENTS — called immediately on add/remove. */
  saveAttachments: (
    conversationId: string,
    mode: ComposerMode,
    attachments: Attachment[],
  ) => void;
  /** Save the whole draft at once (used by PendingSend when parking a cancelled
      / interrupted held send). */
  saveDraft: (
    conversationId: string,
    mode: ComposerMode,
    draft: ComposerDraft,
  ) => void;
  /** Like saveDraft, but resolves only once the write is CONFIRMED committed to
      the durable store (IndexedDB) — true on success, false when it's
      unavailable / quota / private-mode. A caller holding the only OTHER copy
      (e.g. PendingSend's localStorage mirror of a queued send) uses this to avoid
      dropping that copy before the draft is safely persisted on its own. */
  saveDraftDurable: (
    conversationId: string,
    mode: ComposerMode,
    draft: ComposerDraft,
  ) => Promise<boolean>;
  /** Remove a draft entirely (after send, or an explicit discard). */
  clearDraft: (conversationId: string, mode: ComposerMode) => void;
};

const ComposerDraftsContext = createContext<ComposerDraftsContextValue>({
  hydrated: false,
  getDraft: () => undefined,
  getTextFast: () => "",
  getDraftPreview: () => null,
  saveText: () => {},
  saveAttachments: () => {},
  saveDraft: () => {},
  saveDraftDurable: async () => false,
  clearDraft: () => {},
});

export function ComposerDraftsProvider({ children }: { children: ReactNode }) {
  /* The map lives in a ref so a keystroke autosave never re-renders the app the
     provider wraps. `hydrated` is the only reactive bit (flips once) — it lets
     the open composer + the list fill in what wasn't loaded yet at first paint. */
  const mapRef = useRef<Record<string, StoredDraft>>({});
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const raws = await idbReadAllRaw();
      if (!alive) return;
      const loaded: Record<string, StoredDraft> = {};
      const legacyKeys: string[] = [];
      const ensure = (base: string): StoredDraft =>
        (loaded[base] ??= { body: "", attachments: [], nextStep: "wait_5d", updatedAt: 0 });
      for (const { key, value } of raws) {
        if (!value || typeof value !== "object") continue;
        const v = value as Record<string, unknown>;
        if (key.endsWith("::t")) {
          const d = ensure(key.slice(0, -3));
          d.body = typeof v.body === "string" ? v.body : d.body;
          d.nextStep = (v.nextStep as ReplyNextStep) ?? d.nextStep;
          d.updatedAt = Math.max(d.updatedAt, (v.updatedAt as number) ?? 0);
        } else if (key.endsWith("::a")) {
          const d = ensure(key.slice(0, -3));
          d.attachments = Array.isArray(v.attachments) ? (v.attachments as Attachment[]) : d.attachments;
          d.updatedAt = Math.max(d.updatedAt, (v.updatedAt as number) ?? 0);
        } else {
          /* Legacy v1 full record `${conv}::${mode}` → split + migrate. */
          const d = ensure(key);
          d.body = typeof v.body === "string" ? v.body : d.body;
          d.attachments = Array.isArray(v.attachments) ? (v.attachments as Attachment[]) : d.attachments;
          d.nextStep = (v.nextStep as ReplyNextStep) ?? d.nextStep;
          d.updatedAt = Math.max(d.updatedAt, (v.updatedAt as number) ?? 0);
          legacyKeys.push(key);
        }
      }
      /* Merge UNDER anything written during the async load (e.g. PendingSend
         parking an interrupted send on startup) — newer in-memory writes win. */
      mapRef.current = { ...loaded, ...mapRef.current };
      setHydrated(true);
      /* Best-effort migrate legacy full records into the split keys, then drop
         the legacy key so it isn't read again. */
      for (const base of legacyKeys) {
        const d = mapRef.current[base];
        if (!d) continue;
        void idbPut(textRecKey(base), { body: d.body, nextStep: d.nextStep, updatedAt: d.updatedAt });
        if (d.attachments.length) {
          void idbPut(blobRecKey(base), { attachments: d.attachments, updatedAt: d.updatedAt });
        }
      }
      if (legacyKeys.length) void idbDelete(legacyKeys);
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* Cross-tab listener — keep THIS tab's in-memory map fresh when ANOTHER tab
     edits a draft (storage events fire only in other tabs). Re-reads just the
     touched conversation; last-write-wins by updatedAt so a newer local edit is
     never clobbered. Silent (no re-render): the value lands so opening that
     conversation shows the latest, and the list marker refreshes on its next
     natural re-render — no list-wide re-render on every cross-tab keystroke. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SYNC_KEY || !e.newValue) return;
      let msg: { op?: string; base?: string };
      try {
        msg = JSON.parse(e.newValue);
      } catch {
        return;
      }
      const base = msg.base;
      if (!base) return;
      if (msg.op === "clear") {
        if (mapRef.current[base]) {
          const m = { ...mapRef.current };
          delete m[base];
          mapRef.current = m;
        }
        return;
      }
      void idbGetOne(base).then((fresh) => {
        if (!fresh) return;
        const existing = mapRef.current[base];
        if (existing && existing.updatedAt > fresh.updatedAt) return; /* ours is newer */
        mapRef.current = { ...mapRef.current, [base]: fresh };
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /* Same-tab seed listener — storage events never fire in the tab that
     wrote them, so an outside seeder (the Outreach verbs prefill a
     conversation draft before deep-linking here) dispatches this custom
     event after writing IndexedDB. Same last-write-wins re-read as the
     cross-tab path; a newer local edit is never clobbered. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSeeded = (e: Event) => {
      const base = (e as CustomEvent<{ base?: string }>).detail?.base;
      if (!base) return;
      void idbGetOne(base).then((fresh) => {
        if (!fresh) return;
        const existing = mapRef.current[base];
        if (existing && existing.updatedAt > fresh.updatedAt) return;
        mapRef.current = { ...mapRef.current, [base]: fresh };
      });
    };
    window.addEventListener("sprks:draft-seeded", onSeeded);
    return () => window.removeEventListener("sprks:draft-seeded", onSeeded);
  }, []);

  /* LRU eviction — by count then by total attachment bytes. */
  const evict = useCallback(() => {
    const entries = Object.entries(mapRef.current);
    const drop = new Set<string>();
    if (entries.length > MAX_DRAFTS) {
      const oldest = [...entries].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
      for (let i = 0; i < entries.length - MAX_DRAFTS; i++) drop.add(oldest[i][0]);
    }
    let total = entries.reduce((s, [, d]) => s + bytesOf(d), 0);
    if (total > MAX_TOTAL_BYTES) {
      const oldest = [...entries].filter(([k]) => !drop.has(k)).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
      for (const [k, d] of oldest) {
        if (total <= MAX_TOTAL_BYTES) break;
        drop.add(k);
        total -= bytesOf(d);
      }
    }
    if (drop.size) {
      const next = { ...mapRef.current };
      const idbKeys: string[] = [];
      drop.forEach((k) => {
        delete next[k];
        idbKeys.push(textRecKey(k), blobRecKey(k));
      });
      mapRef.current = next;
      void idbDelete(idbKeys);
    }
  }, []);

  const cur = (base: string): StoredDraft =>
    mapRef.current[base] ?? { body: "", attachments: [], nextStep: "wait_5d", updatedAt: 0 };

  const saveText = useCallback(
    (conversationId: string, mode: ComposerMode, text: { body: string; nextStep: ReplyNextStep }) => {
      if (conversationId.startsWith("demo-")) return;
      const base = keyOf(conversationId, mode);
      const prev = cur(base);
      const next: StoredDraft = { ...prev, body: text.body, nextStep: text.nextStep, updatedAt: Date.now() };
      const empty = !next.body.trim() && next.attachments.length === 0;
      if (empty) {
        if (mapRef.current[base]) {
          const m = { ...mapRef.current };
          delete m[base];
          mapRef.current = m;
          void idbDelete([textRecKey(base), blobRecKey(base)]);
        }
        try { if (typeof window !== "undefined") window.localStorage.removeItem(textCacheKey(conversationId, mode)); } catch { /* */ }
        pingSync("clear", base);
        return;
      }
      mapRef.current = { ...mapRef.current, [base]: next };
      evict();
      void idbPut(textRecKey(base), { body: next.body, nextStep: next.nextStep, updatedAt: next.updatedAt });
      try {
        if (typeof window !== "undefined") {
          if (next.body.trim()) window.localStorage.setItem(textCacheKey(conversationId, mode), next.body);
          else window.localStorage.removeItem(textCacheKey(conversationId, mode));
        }
      } catch { /* quota — IndexedDB is the durable copy */ }
      pingSync("save", base);
    },
    [evict],
  );

  const saveAttachments = useCallback(
    (conversationId: string, mode: ComposerMode, attachments: Attachment[]) => {
      if (conversationId.startsWith("demo-")) return;
      const base = keyOf(conversationId, mode);
      const prev = cur(base);
      const next: StoredDraft = { ...prev, attachments, updatedAt: Date.now() };
      const empty = !next.body.trim() && next.attachments.length === 0;
      if (empty) {
        if (mapRef.current[base]) {
          const m = { ...mapRef.current };
          delete m[base];
          mapRef.current = m;
          void idbDelete([textRecKey(base), blobRecKey(base)]);
        }
        pingSync("clear", base);
        return;
      }
      mapRef.current = { ...mapRef.current, [base]: next };
      evict();
      if (attachments.length) {
        void idbPut(blobRecKey(base), { attachments, updatedAt: next.updatedAt });
      } else {
        void idbDelete([blobRecKey(base)]);
      }
      pingSync("save", base);
    },
    [evict],
  );

  const saveDraft = useCallback(
    (conversationId: string, mode: ComposerMode, draft: ComposerDraft) => {
      saveText(conversationId, mode, { body: draft.body, nextStep: draft.nextStep });
      saveAttachments(conversationId, mode, draft.attachments);
    },
    [saveText, saveAttachments],
  );

  const saveDraftDurable = useCallback(
    async (
      conversationId: string,
      mode: ComposerMode,
      draft: ComposerDraft,
    ): Promise<boolean> => {
      /* Demo drafts never persist — nothing to confirm, so the caller is free to
         drop its mirror copy. */
      if (conversationId.startsWith("demo-")) return true;
      const base = keyOf(conversationId, mode);
      const updatedAt = Date.now();
      const next: StoredDraft = {
        body: draft.body,
        attachments: draft.attachments,
        nextStep: draft.nextStep,
        updatedAt,
      };
      /* An empty draft has nothing to persist — clear any record and report it as
         durably handled so the caller stops mirroring it. */
      if (!next.body.trim() && next.attachments.length === 0) {
        if (mapRef.current[base]) {
          const m = { ...mapRef.current };
          delete m[base];
          mapRef.current = m;
        }
        void idbDelete([textRecKey(base), blobRecKey(base)]);
        try { if (typeof window !== "undefined") window.localStorage.removeItem(textCacheKey(conversationId, mode)); } catch { /* */ }
        pingSync("clear", base);
        return true;
      }
      /* Update memory + the synchronous first-paint caches right away so an open
         composer re-reads the parked draft immediately (same as saveText /
         saveAttachments) — THEN await the IndexedDB writes and report whether
         they actually committed. The blob (attachment) record is the one that can
         silently fail on quota / private-mode, so its result gates the caller's
         decision to drop its own durable mirror copy. */
      mapRef.current = { ...mapRef.current, [base]: next };
      evict();
      try {
        if (typeof window !== "undefined") {
          if (next.body.trim()) window.localStorage.setItem(textCacheKey(conversationId, mode), next.body);
          else window.localStorage.removeItem(textCacheKey(conversationId, mode));
        }
      } catch { /* quota — IndexedDB is the durable copy */ }
      pingSync("save", base);
      const okText = await idbPut(textRecKey(base), { body: next.body, nextStep: next.nextStep, updatedAt });
      let okBlob = true;
      if (next.attachments.length) {
        okBlob = await idbPut(blobRecKey(base), { attachments: next.attachments, updatedAt });
      } else {
        void idbDelete([blobRecKey(base)]);
      }
      return okText && okBlob;
    },
    [evict],
  );

  const clearDraft = useCallback((conversationId: string, mode: ComposerMode) => {
    const base = keyOf(conversationId, mode);
    if (mapRef.current[base]) {
      const m = { ...mapRef.current };
      delete m[base];
      mapRef.current = m;
    }
    void idbDelete([textRecKey(base), blobRecKey(base), base /* legacy */]);
    try { if (typeof window !== "undefined") window.localStorage.removeItem(textCacheKey(conversationId, mode)); } catch { /* */ }
    pingSync("clear", base);
  }, []);

  const getDraft = useCallback((conversationId: string, mode: ComposerMode): ComposerDraft | undefined => {
    const d = mapRef.current[keyOf(conversationId, mode)];
    if (!d) return undefined;
    return { body: d.body, attachments: d.attachments, nextStep: d.nextStep };
  }, []);

  const getTextFast = useCallback((conversationId: string, mode: ComposerMode): string => {
    if (typeof window === "undefined") return "";
    if (conversationId.startsWith("demo-")) return "";
    try {
      return window.localStorage.getItem(textCacheKey(conversationId, mode)) ?? "";
    } catch {
      return "";
    }
  }, []);

  const getDraftPreview = useCallback((conversationId: string): DraftPreview | null => {
    if (conversationId.startsWith("demo-")) return null;
    const client = mapRef.current[keyOf(conversationId, "client")];
    const team = mapRef.current[keyOf(conversationId, "team")];
    if (!client && !team) return null;
    const body = client?.body.trim() || team?.body.trim() || "";
    const attCount = (client?.attachments.length ?? 0) + (team?.attachments.length ?? 0);
    if (!body && attCount === 0) return null;
    return { hasText: !!body, snippet: body.replace(/\s+/g, " ").slice(0, 80), attCount };
  }, []);

  const value: ComposerDraftsContextValue = {
    hydrated,
    getDraft,
    getTextFast,
    getDraftPreview,
    saveText,
    saveAttachments,
    saveDraft,
    saveDraftDurable,
    clearDraft,
  };

  return (
    <ComposerDraftsContext.Provider value={value}>
      {children}
    </ComposerDraftsContext.Provider>
  );
}

/** Access composer drafts from any component inside the provider. Outside it
    (e.g. a standalone preview route) it's a safe no-op. */
export function useComposerDrafts(): ComposerDraftsContextValue {
  return useContext(ComposerDraftsContext);
}

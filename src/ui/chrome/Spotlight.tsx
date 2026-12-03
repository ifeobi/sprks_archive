"use client";

/* ═══ Spotlight — unified SPRKS AI surface ═══
   Merges PulseDetail (screen insights) + CommandBar (search + AI chat)
   into one component. Opens via pulse click OR ⌘K.

   Three states:
   1. EMPTY INPUT → screen-specific insights + frecency quick-nav
   2. TYPING → search results + AI answer row
   3. AI ANSWER → inline data-driven response

   Replaces: PulseDetail.tsx, CommandBar.tsx (both now unused).
   Positioned: centered modal overlay with backdrop.

   The four PURE (zero-hook) subsystems this used to inline — the insight
   engine, the search index, the AI-answer NL engine, and the FAQ/help
   knowledge base — were cracked out into sibling modules in this folder
   2026-06-17 (arch-spotlight-split). This file keeps React only and
   imports their entry points. Shared types live in ./types. */

import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useContext,
} from "react";
import { icons } from "@/ui/Icons";
import { topByFrecency } from "@/ui/chrome/frecency";
import { resolveScan } from "@/logic/scanResolver";

/* ── Data imports (component-only; the pure subsystems carry their own) ── */
import { useContacts } from "@/lib/supabase/useContacts";
import { useProduction } from "@/logic/stores/productionStore";
import { documentsData } from "@/data/documents";
import { generatePDFHTML, getPDFTitle } from "@/ui/documents/pdf/PDFTemplates";
import { printHTML } from "@/ui/documents/pdf/pdfUtils";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useJewelsCatalogs } from "@/data/jewels-overrides";
import { usePendingDrafts, type PendingDraft } from "@/logic/ai/pendingDrafts";
import { activityLog, type ActivityEntry } from "@/data/activity-log";
import {
  evaluateDraft,
  TRIGGER_KEY,
  isQuietHoursActive,
  type DraftSuggestion,
} from "@/ui/chrome/DraftCard";
import { useSprksSettings, NavigationContext } from "@/ui/chrome/Chrome";
/* Jobs removed from Spotlight 2026-04-24 — see jobs-dissolution plan. */
import { getCurrentUser } from "@/data/users";
import { ChatCanvas } from "@/ui/chrome/spotlight/ChatCanvas";
import type { AttachedFile, ChatMessage, EntityId } from "@/logic/ai/chatTypes";
import { mockTranscribe } from "@/logic/ai/mockChat";
import {
  loadThreads,
  saveThread,
  deleteThread,
  isArchived,
  relativeTime,
  type ChatThread,
} from "@/logic/ai/chatHistory";
import { useToast } from "@/ui/Toast";
import { readOfficialMode } from "@/lib/mode/officialMode";

/* ── Pure subsystems (extracted 2026-06-17 — arch-spotlight-split) ── */
import { computeInsights } from "@/ui/chrome/spotlight/insights";
import { useMetalLedgerVersion } from "@/data/metal-ledger-live";
import {
  buildSearchIndex,
  searchItems,
  groupResults,
  ALL_SECTIONS,
  DEFAULT_ORDER,
} from "@/ui/chrome/spotlight/searchIndex";
import { computeAiAnswer, IS_QUESTION } from "@/ui/chrome/spotlight/aiAnswer";
import { findScreenTip, findRelevantFaq, FAQ_SECTIONS } from "@/ui/chrome/spotlight/help";
import type {
  WorkOrderLite,
  InsightItem,
  NavDef,
  SearchItem,
  FaqSection,
  AiAnswer,
} from "@/ui/chrome/spotlight/types";

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   PART 4 — COMPONENT
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */

type SpotlightProps = {
  open: boolean;
  onClose: () => void;
  active: string;
  onNavigate: (id: string, filter?: string) => void;
  /** Fires the same create-intent signal the chrome header + button fires.
      Used by Spotlight "add stone / add diamond / add parcel / add gem"
      commands — they navigate to the section AND bump the counter. */
  onCreateIntent?: () => void;
  /** Deep-link to a Settings drawer + tab. Wired from Chrome.openSettings.
      Used by the Spotlight settings search results — type a setting
      name, hit enter, land on the screen with the drawer open at the
      right tab. Replaces a global Settings page (find-by-name, not
      navigate-by-hierarchy). */
  onOpenSettings?: (screen: string, tab?: string) => void;
  /** "default" — insights + search + AI + drafts + activity + jump-to.
      "help" — Spotlight swaps content body to the scoped FAQ (⌘?).
      The modal shell stays the same; only the content swaps. */
  mode?: "default" | "help";
};

/* Infer the current entity from the active screen id. Used ONLY
 * internally by proposal cards that need an entity (brief §6
 * multi-entity disambiguation). Not shown in the chat header —
 * chat is entity-agnostic by default. The proposal card surfaces
 * the inference with a change-link so the user can override before
 * accepting.
 *
 * Desk-wide screens (inbox, sf-*, appointments, contacts, cockpit)
 * intentionally DON'T infer an entity — they fall through to "br"
 * as a neutral default. This prevents "I'm on Inbox so everything
 * is about OJ" false assumptions. */
function inferEntityFromScreen(active: string): EntityId {
  if (active.startsWith("oj-")) return "oj";
  if (active.startsWith("gd-")) return "gd";
  if (active.startsWith("br-")) return "br";
  /* Desk-wide / non-entity screens — no reliable entity signal,
     default to BR (users can change per proposal card). */
  return "br";
}

function uid(prefix = "msg"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function Spotlight({ open, onClose, active, onNavigate, onCreateIntent, onOpenSettings, mode = "default" }: SpotlightProps) {
  const [query, setQuery] = useState("");
  const [focusIdx, setFocusIdx] = useState(0);
  const [aiAnswer, setAiAnswer] = useState<AiAnswer | null>(null);
  const [faqExpanded, setFaqExpanded] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  /* ══════════════ v5 Phase A — chat canvas state ══════════════
     Triggered by (a) query length > 20, (b) files attached, (c) slash
     command, (d) voice submit. Transitions Spotlight from compact
     (540px) to chat canvas (900px). Local state — resets on modal
     close. Phase E adds persistence. */
  const [chatMode, setChatMode] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingFiles, setPendingFiles] = useState<AttachedFile[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);
  const entity = useMemo(() => inferEntityFromScreen(active), [active]);
  /* Ref to the current chat-submit fn — lets handleKeyDown fire it
     without a declaration-order circular dep (the submit fn is
     declared later in the component body). */
  const chatSubmitRef = useRef<() => void>(() => { /* no-op until wired */ });

  /* ══ Phase E — chat history (localStorage) ══
     Thread list loaded on modal open; stays in sync as user submits.
     Current active thread tracked so saves update rather than insert. */
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null);
  useEffect(() => {
    if (open) setThreads(loadThreads());
  }, [open]);

  const { contacts: liveContacts } = useContacts();
  /* Live production cards — the static seed array was wiped (real-cards-only,
     brief item 3), so Production search/insights/answers read the shared
     board, with lateness computed from real due dates (honest-late, item 4). */
  const prodStore = useProduction();
  const liveWorkOrders = useMemo(() => prodStore.workOrders as unknown as WorkOrderLite[], [prodStore.workOrders]);
  /* Rebuild the index when the runtime operator changes (Acting-as / scope
     edit) too — buildSearchIndex applies the company-scope filter from the live
     operator, so the memo must invalidate on operator change, not only on
     contacts/work-orders, or Cmd+K would keep advertising the prior operator's
     company sections (Codex review). */
  const operatorId = getCurrentUser().id;
  /* Gated on `open`: the palette is CLOSED ~100% of the time, but this memo
     used to rebuild the full ~3,000-item index on every contacts / work-order
     tick in the background (2026-07-07 perf audit). Closed → empty index;
     opening recomputes it fresh (deps include `open`, so the flip fires it). */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const searchIndex = useMemo(
    () => (open ? buildSearchIndex(liveContacts, liveWorkOrders) : []),
    [open, liveContacts, liveWorkOrders, operatorId],
  );
  /* `jewelsVersion` bumps on every catalog write — so reopening the palette
     after a mounting/finding edit or a committed sale recomputes the screen
     insights instead of serving the stale memo (insightsMountings / Findings
     read the override-backed getters). */
  const { version: jewelsVersion } = useJewelsCatalogs();
  /* metalVersion: the metals insights read the shared live ledger + spot prices
     inside computeInsights — this dep refreshes them when the DB fetch or a
     DMDX price hydration lands (otherwise they'd keep seed numbers until an
     unrelated dep happened to change). */
  const metalVersion = useMetalLedgerVersion();
  /* Same gate as the search index — screen insights only compute while the
     palette is actually open. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const insights = useMemo(
    () => (open ? computeInsights(active, liveContacts, liveWorkOrders) : null),
    [open, active, liveContacts, liveWorkOrders, jewelsVersion, metalVersion],
  );

  /* Pending AI drafts — source of truth for DRAFTS section. */
  const pendingDrafts = usePendingDrafts();

  /* "Done for you" — the AI's OWN background runs, newest first.
     NOT the team activity feed (that lived here until 2026-07-18 and was
     removed per the AI 2.0 experience brief §2.2: palette rows must answer
     "what did SPRKS do for me", never "what did colleagues do"). System-actor
     rows are the honest proxy for agent-performed work until the Routines
     run-ledger lands; when it does, this reads the ledger instead. */
  const aiDidForYou = useMemo(
    (): ActivityEntry[] =>
      activityLog.filter((a) => a.actor === "System").slice(0, 3),
    [],
  );

  /* NUDGES — rule-based DraftCard suggestions that are configured
     as "quiet" (or "popup" during quiet-hours). These don't interrupt
     with a popup; they surface here when the user opens Spotlight.
     Skip entirely in help mode. */
  const sprksSettings = useSprksSettings();
  const deskStore = useDeskStore();
  const nudge = useMemo((): DraftSuggestion | null => {
    if (mode === "help") return null;
    const raw = evaluateDraft(active, deskStore.deals, deskStore.contacts as ReadonlyArray<Record<string, unknown>>, liveWorkOrders as unknown as ReadonlyArray<Record<string, unknown>>, jewelsVersion > 0);
    if (!raw) return null;
    const key = TRIGGER_KEY[raw.id];
    if (!key) return null;
    const state = sprksSettings.draftTriggers[key];
    if (state === "off") return null;
    /* When the DraftCard would fire (state === "popup" AND not quiet
       hours), the popup handles it — don't duplicate in Spotlight.
       Otherwise it's a quiet nudge. */
    if (state === "popup" && !isQuietHoursActive(sprksSettings.quietHours)) {
      return null;
    }
    return raw;
    // jewelsVersion: the nudge's evaluateDraft reads getFindings()/getMountings() — refresh on a catalog write
  }, [mode, active, sprksSettings.draftTriggers, sprksSettings.quietHours, deskStore.deals, deskStore.contacts, liveWorkOrders, jewelsVersion]);

  /* Help-mode FAQ: screen tip + filtered FAQ list. */
  const screenTip = useMemo(
    () => (mode === "help" ? findScreenTip(active) : null),
    [mode, active],
  );
  const filteredFaq = useMemo(() => {
    if (mode !== "help") return [] as FaqSection[];
    const q = query.toLowerCase().trim();
    if (!q) return FAQ_SECTIONS;
    return FAQ_SECTIONS.filter(
      (s) => s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q),
    );
  }, [mode, query]);

  /* Frecency quick-nav */
  const quickNav = useMemo((): NavDef[] => {
    if (!open) return [];
    const topIds = topByFrecency(6);
    const result: NavDef[] = [];
    const seen = new Set<string>();
    for (const id of topIds) { const def = ALL_SECTIONS.find((s) => s.navId === id); if (def) { result.push(def); seen.add(id); } }
    for (const id of DEFAULT_ORDER) { if (result.length >= 6) break; if (seen.has(id)) continue; const def = ALL_SECTIONS.find((s) => s.navId === id); if (def) { result.push(def); seen.add(id); } }
    return result;
  }, [open]);

  /* Search results */
  const results = useMemo(() => query.trim() ? searchItems(searchIndex, query).slice(0, 15) : [], [searchIndex, query]);
  const grouped = useMemo(() => groupResults(results), [results]);
  const flatResults = useMemo(() => grouped.flatMap(([, items]) => items), [grouped]);


  /* AI answer candidate */
  const aiCandidate = useMemo(() => {
    if (!query.trim()) return null;
    return (IS_QUESTION(query) || flatResults.length === 0) ? computeAiAnswer(query, liveContacts, liveWorkOrders) : null;
    // jewelsVersion: computeAiAnswer answers "mountings stock" / "findings critical" from the getters — refresh on a catalog write
    // metalVersion: it also reads the shared metal ledger — refresh on a reserve/purchase/spot write so a metals answer isn't stale
  }, [query, flatResults, liveContacts, liveWorkOrders, jewelsVersion, metalVersion]);

  const aiRowPresent = !!aiCandidate && !aiAnswer;

  /* Reset on open */
  useEffect(() => {
    if (open) {
      setQuery("");
      setFocusIdx(0);
      setAiAnswer(null);
      /* Help mode: auto-expand the FAQ most relevant to the current
         screen so the user lands on something useful without typing. */
      setFaqExpanded(mode === "help" ? findRelevantFaq(active) : null);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open, mode, active]);

  useEffect(() => { setFocusIdx(0); setAiAnswer(null); }, [query]);

  const nav = useContext(NavigationContext);

  /* Universal scan entry — a USB scanner (or paste) can drop a sticker's
     payload straight into Spotlight: a deep-link URL, a bag/stone/equipment
     id, or a raw tag EPC. When the query IS such a payload, the top row
     becomes "Open <record>" (replacing the Ask row — a scanned code is a
     lookup, not a question) and Enter fires it, so scan → Enter lands on the
     record with zero extra keys. */
  const scanHit = useMemo(() => resolveScan(query), [query]);
  const handleScanHit = useCallback(() => {
    if (!scanHit) return;
    if (scanHit.kind === "bag") nav.navigate({ kind: "bag", id: scanHit.id });
    else if (scanHit.kind === "equipment")
      nav.navigate({ kind: "equipment", id: scanHit.id, entity: scanHit.section === "br-equip" ? "br" : "oj" });
    else if (scanHit.kind === "tag")
      nav.navigate({ kind: "board-panel", screen: "oj-prd", panel: "rfid-live" });
    else onNavigate(scanHit.section);
    onClose();
  }, [scanHit, nav, onNavigate, onClose]);
  /* Unified click handler for any search result. If the item carries a
     `navTarget` (e.g. a specific Job id), route via NavigationContext
     so the target screen picks up the pending target and pre-selects
     the row. Falls back to a plain navId route otherwise. */
  const handleResult = useCallback((item: SearchItem) => {
    if (item.settingsTarget) {
      /* Board-panel targets are relocated monitoring panels (§3a), not
         Settings drawer tabs — route to the board and auto-open the panel
         overlay (the board reads nav.pending). */
      if (item.settingsTarget.kind === "board-panel") {
        nav.navigate({ kind: "board-panel", screen: item.settingsTarget.screen, panel: item.settingsTarget.tab });
        onClose();
        return;
      }
      /* Operations-screen settings have no per-screen drawer for
         onOpenSettings to forward a tab into — route them straight to the
         Settings screen at the requested tab (Operations reads
         nav.pending.tab). Module-backed settings still open their drawer. */
      if (item.settingsTarget.screen === "operations") {
        nav.navigate({ kind: "operations", tab: item.settingsTarget.tab });
        onClose();
        return;
      }
      if (onOpenSettings) {
        onOpenSettings(item.settingsTarget.screen, item.settingsTarget.tab);
        onClose();
        return;
      }
    }
    if (item.navTarget) {
      nav.navigate(item.navTarget);
      onClose();
      return;
    }
    onNavigate(item.navId);
    onClose();
  }, [nav, onNavigate, onClose, onOpenSettings]);

  const handleNav = useCallback((navId: string, filter?: string) => {
    onNavigate(navId, filter);
    onClose();
  }, [onNavigate, onClose]);

  const handleCommand = useCallback((item: SearchItem) => {
    /* Navigate first so the target screen is mounted, then fire
       createIntent on the next tick so the target's useEffect sees
       the bump after it has mounted. The intake-command target screens
       (BrStockMaterial / OrdersTab) are kept EAGERLY imported in
       app/page.tsx precisely so this next-tick bump always lands on a
       freshly-mounted pane — a code-split (lazy) target would mount after
       the bump and silently swallow the intent. */
    onNavigate(item.navId);
    onClose();
    if (onCreateIntent) {
      setTimeout(() => onCreateIntent(), 0);
    }
  }, [onNavigate, onClose, onCreateIntent]);

  const handleAskAi = useCallback(() => { if (aiCandidate) setAiAnswer(aiCandidate); }, [aiCandidate]);

  /* Keyboard */
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (aiAnswer) { setAiAnswer(null); return; } onClose(); return; }
    /* Help mode only owns the FAQ search input + expand-on-click.
       No arrow-row cycling — keep keyboard minimal to avoid crossing
       wires with default-mode focus index math. */
    if (mode === "help") return;
    /* 1-6 shortcuts for quick nav */
    if (!query.trim() && !aiAnswer) {
      const n = parseInt(e.key);
      if (n >= 1 && n <= quickNav.length) { e.preventDefault(); handleNav(quickNav[n - 1].navId); return; }
    }
    const insightItems = !query.trim() && insights ? insights.groups.flatMap((g) => g.items.filter((i) => i.navId)) : [];
    /* v5 — Ask SPRKS row is ALWAYS present when query has any text. */
    const askRowPresent = !!query.trim();
    /* A scan payload renders ONLY its one row (results are hidden), so the
       keyboard space must match — otherwise ArrowDown walks into invisible
       result rows and Enter fires an off-screen record. */
    const totalItems = scanHit
      ? 1
      : query.trim()
        ? 1 + flatResults.length  // 1 for Ask row + search hits
        : insightItems.length + quickNav.length;
    if (e.key === "ArrowDown") { e.preventDefault(); setFocusIdx((i) => Math.min(i + 1, totalItems - 1)); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); setFocusIdx((i) => Math.max(i - 1, 0)); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      if (aiAnswer?.navId) { handleNav(aiAnswer.navId, aiAnswer.filter); return; }
      if (query.trim()) {
        /* Scanned payload: the top row is "Open <record>" — Enter opens it
           (a scanner sends its text + Enter in one burst; zero extra keys). */
        if (scanHit && focusIdx === 0) {
          handleScanHit();
          return;
        }
        /* Ask row is index 0 — Enter on default focus always fires chat.
           User must explicitly arrow-down to navigate a search result. */
        if (askRowPresent && focusIdx === 0) {
          /* Hand off to chat canvas + auto-submit. Same payload as
             clicking the Ask SPRKS row. */
          const queryValue = query;
          setChatMode(true);
          setChatInput(queryValue);
          setQuery("");
          setMessages([]);
          setCurrentThreadId(null);
          setTimeout(() => { chatSubmitRef.current(); }, 60);
          return;
        }
        const ri = askRowPresent ? focusIdx - 1 : focusIdx;
        if (flatResults[ri]) {
          const item = flatResults[ri];
          if (item.isCommand) { handleCommand(item); return; }
          handleResult(item); return;
        }
      } else {
        /* Insights first, then quick nav */
        if (focusIdx < insightItems.length) {
          const item = insightItems[focusIdx];
          if (item.navId) handleNav(item.navId, item.filter);
          return;
        }
        const qIdx = focusIdx - insightItems.length;
        if (quickNav[qIdx]) handleNav(quickNav[qIdx].navId);
      }
    }
  }, [mode, query, flatResults, focusIdx, handleNav, handleResult, handleCommand, onClose, quickNav, aiAnswer, insights, scanHit, handleScanHit]);

  /* ══════════════ v5 Phase A — chat handlers ══════════════ */

  /* Reset chat state on modal close. Threads stay persisted; just
     the in-memory active thread + pending input are cleared.
     Note: pendingFiles intentionally read stale via closure — the
     effect already calls setPendingFiles([]) which would create a
     new [] reference on every run, looping forever if listed in deps. */
  useEffect(() => {
    if (!open) {
      /* Release any image object URLs from the prior session before clearing. */
      pendingFiles.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      setChatMode(false);
      setMessages([]);
      setPendingFiles([]);
      setChatInput("");
      setIsThinking(false);
      setCurrentThreadId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* Transition compact → chat when the user types beyond the search
     threshold, starts a slash command, or attaches files. A scanned payload
     is EXEMPT: a sticker URL / long bag id blasts in well past 20 chars in
     one burst, and it's a record lookup, not a chat prompt — flipping to
     chat mode would swallow the scan before its Enter arrives. */
  useEffect(() => {
    if (mode === "help" || chatMode) return;
    const q = query;
    const shouldEnter = (q.startsWith("/") || q.length > 20) && !scanHit;
    if (shouldEnter) {
      setChatMode(true);
      setChatInput(q);
      setQuery("");
    }
  }, [query, mode, chatMode, scanHit]);

  const handleAttachFiles = useCallback((files: File[]) => {
    const attached: AttachedFile[] = files.map((f) => {
      const af: AttachedFile = {
        id: uid("file"),
        name: f.name,
        type: f.type,
        size: f.size,
        blob: f,
      };
      if (f.type.startsWith("image/")) {
        af.previewUrl = URL.createObjectURL(f);
      }
      return af;
    });
    setPendingFiles((prev) => [...prev, ...attached]);
    if (!chatMode) setChatMode(true);
  }, [chatMode]);

  const handleRemoveFile = useCallback((id: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  }, []);

  /* Run a capability the operator approved from a proposal card.
     Posts the approved action back to the engine, which honours the
     kill switch but treats the click as the required human approval. */
  const approveAndRun = useCallback(
    /* `key` = the proposal message's stable id: a double-click or network
       retry resends the SAME key, so id-minting capabilities (parcel/stone
       create) upsert one row instead of duplicating inventory. */
    async (capability: string, input: Record<string, unknown>, key?: string) => {
      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            runApproved: { capability, input, key },
            actingOperatorId: getCurrentUser().id,
            entity,
            isBlue: readOfficialMode(),
            source: "chat",
          }),
        });
        const data = await res.json();
        const r = data?.result as
          | { ok: boolean; summary?: string; error?: string }
          | undefined;
        const okRun = Boolean(data?.ok && r && r.ok);
        const msg: ChatMessage = {
          id: uid("ai"),
          role: "ai",
          text: okRun
            ? `Done — ${r?.summary ?? "action completed."}`
            : `Couldn't run it: ${
                (r && r.error) || data?.error || "unknown error"
              }. Nothing was changed.`,
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => {
          const next = [...prev, msg];
          const saved = saveThread({
            id: currentThreadId ?? undefined,
            messages: next,
            originScreen: active,
          });
          setCurrentThreadId(saved.id);
          setThreads(loadThreads());
          return next;
        });
        toast.show(okRun ? "Done" : "Action failed", okRun ? "success" : "info");
      } catch {
        toast.show("Sprks AI unreachable", "info");
      }
    },
    [entity, currentThreadId, active, toast],
  );

  const handleChatSubmit = useCallback(() => {
    const text = chatInput.trim();
    if (!text && pendingFiles.length === 0) return;

    const userMsg: ChatMessage = {
      id: uid("user"),
      role: "user",
      text,
      files: pendingFiles.length > 0 ? pendingFiles : undefined,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setChatInput("");
    setPendingFiles([]);
    setIsThinking(true);

    /* Real engine — call the capability spine. No mock fallback: if the
       engine errors or isn't wired, the chat says so honestly. */
    const history = [...messages, userMsg]
      .filter((m) => m.role === "user" || m.role === "ai")
      .map((m) => ({
        role: m.role === "user" ? ("user" as const) : ("assistant" as const),
        content: m.text,
      }));

    void (async () => {
      let aiMsg: ChatMessage;
      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: history,
            /* Stable per-send key: a network replay of THIS send re-derives
               the same per-tool idempotency keys server-side, so id-minting
               writes (stone/parcel create at supervised+) don't duplicate. */
            requestKey: userMsg.id,
            actingOperatorId: getCurrentUser().id,
            entity,
            isBlue: readOfficialMode(),
            source: "chat",
          }),
        });
        const data = await res.json();
        if (data?.ok && data.kind === "answer") {
          aiMsg = {
            id: uid("ai"),
            role: "ai",
            text: data.text || "(no response)",
            // Jump chips: the conversations/messages the tools grounded this
            // answer in (inbox-memory find → read → take-the-user-there flow).
            openTargets: Array.isArray(data.openTargets) ? data.openTargets : undefined,
            createdAt: new Date().toISOString(),
          };
        } else if (data?.ok && data.kind === "proposal" && data.proposed) {
          const p = data.proposed as {
            capability: string;
            label: string;
            input: Record<string, unknown>;
            reason: string;
            redZone: boolean;
          };
          const killed = p.reason === "kill-switch";
          /* Dismiss / Reject buttons used to just toast "Dismissed" with
             no state change — the proposal card stayed put. Now they
             remove the proposal message from the thread so the user
             actually sees the decision land. Placebo fix 2026-05-21. */
          const aiMsgId = uid("ai");
          const dismissThis = () =>
            setMessages((prev) => prev.filter((m) => m.id !== aiMsgId));
          aiMsg = {
            id: aiMsgId,
            role: "ai",
            text: data.text || "Here's what I propose:",
            proposal: {
              kind: "proposal",
              title: p.label,
              body: killed
                ? "The kill switch is engaged — this will not run."
                : p.reason === "red-zone"
                  ? "This is a sensitive action — approve to run it."
                  : "Approve to run this action.",
              entity,
              entityChangeable: false,
              actions: killed
                ? [
                    {
                      label: "Dismiss",
                      variant: "secondary",
                      onClick: dismissThis,
                    },
                  ]
                : [
                    {
                      label: p.redZone ? "Approve & run" : "Approve",
                      variant: "primary",
                      onClick: () => approveAndRun(p.capability, p.input, aiMsgId),
                    },
                    {
                      label: "Reject",
                      variant: "secondary",
                      onClick: dismissThis,
                    },
                  ],
            },
            createdAt: new Date().toISOString(),
          };
        } else {
          aiMsg = {
            id: uid("ai"),
            role: "ai",
            text:
              (data && (data.error as string)) ||
              "Sprks AI couldn't complete that. Nothing was done.",
            createdAt: new Date().toISOString(),
          };
        }
      } catch (err) {
        aiMsg = {
          id: uid("ai"),
          role: "ai",
          text: `Sprks AI is unreachable right now (${
            err instanceof Error ? err.message : String(err)
          }). Nothing was done.`,
          createdAt: new Date().toISOString(),
        };
      }
      setMessages((prev) => {
        const next = [...prev, aiMsg];
        const saved = saveThread({
          id: currentThreadId ?? undefined,
          messages: next,
          originScreen: active,
        });
        setCurrentThreadId(saved.id);
        setThreads(loadThreads());
        return next;
      });
      setIsThinking(false);
    })();
  }, [
    chatInput,
    pendingFiles,
    active,
    entity,
    toast,
    currentThreadId,
    messages,
    approveAndRun,
  ]);

  /* Keep the submit ref fresh so Spotlight's key handler can fire it
     without a forward reference. */
  useEffect(() => {
    chatSubmitRef.current = handleChatSubmit;
  }, [handleChatSubmit]);

  /* Resume an existing thread — load into chat canvas state. */
  const handleResumeThread = useCallback((thread: ChatThread) => {
    setMessages(thread.messages);
    setCurrentThreadId(thread.id);
    setChatMode(true);
    setChatInput("");
    setPendingFiles([]);
  }, []);

  const handleDeleteThread = useCallback((id: string) => {
    deleteThread(id);
    setThreads(loadThreads());
    if (currentThreadId === id) {
      /* If user deletes the thread they're currently viewing, bounce
         them back to compact mode with a fresh empty thread. */
      setMessages([]);
      setChatMode(false);
      setCurrentThreadId(null);
    }
    toast.show("Chat deleted", "info");
  }, [currentThreadId, toast]);

  const handleVoiceSubmit = useCallback(
    (_blob: Blob, durationSec: number) => {
      /* Phase A: mock transcription. Phase F wires Whisper. The user
         can edit the transcribed text before pressing Send. */
      const text = mockTranscribe(durationSec);
      setChatInput(text);
      if (!chatMode) setChatMode(true);
      toast.show("Transcribed (mock) — edit if needed, then Send", "info");
    },
    [chatMode, toast],
  );

  const handleChangeEntity = useCallback(
    (next: EntityId, messageId: string) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.proposal
            ? { ...m, proposal: { ...m.proposal, entity: next } }
            : m,
        ),
      );
      toast.show(`Entity switched to ${next.toUpperCase()}`, "info");
    },
    [toast],
  );

  if (!open) return null;

  /* Dot color helper */
  const dot = (tone?: string) =>
    tone === "red" ? "bg-red-500"
    : tone === "orange" ? "bg-amber-400"
    : tone === "green" ? "bg-emerald-400"
    : tone === "blue" ? "bg-blue-400"
    : "bg-gray-300";

  /* Section accent */
  const accent = (items: InsightItem[]) => {
    const p: Record<string, number> = { red: 4, orange: 3, blue: 2, green: 1, gray: 0 };
    let best = "gray";
    for (const i of items) if (i.tone && (p[i.tone] ?? 0) > (p[best] ?? 0)) best = i.tone;
    return best === "red" ? "border-l-red-400" : best === "orange" ? "border-l-amber-400" : best === "green" ? "border-l-emerald-400" : best === "blue" ? "border-l-blue-400" : "border-l-gray-200";
  };

  /* Flat index counter for keyboard nav in insight+quicknav mode */
  let flatIdx = 0;
  let searchRunIdx = 0;

  /* v5 Phase A — modal dimensions expand when chat canvas is active */
  const modalWidth = chatMode ? "w-[900px]" : "w-[540px]";
  /* Chat mode wants the full 720px on roomy screens for thread breathing
     room, but pt-[10vh] above + h-[720px] busts past the viewport on
     anything shorter than ~800px and parks the input bar below the
     fold (modal is overflow-hidden so you can't even scroll to it).
     min(720,88vh) caps at 720 + shrinks gracefully on short viewports. */
  const modalMaxHeight = chatMode
    ? "h-[min(720px,88vh)]"
    : "max-h-[520px]";

  return (
    <>
      <div className="fixed inset-0 bg-black/20 z-[70]" onClick={onClose} />
      <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[10vh] pointer-events-none">
        <div
          className={
            modalWidth + " " + modalMaxHeight +
            " bg-white rounded-xl shadow-2xl border border-gray-200 overflow-hidden pointer-events-auto flex flex-col transition-[width,max-height] duration-150"
          }
          style={{ animation: "spotIn .12s ease-out" }}
          onKeyDown={handleKeyDown}
        >
          <style>{`@keyframes spotIn{from{transform:translateY(-8px) scale(.98);opacity:0}to{transform:translateY(0) scale(1);opacity:1}}`}</style>

          {/* v5 Phase A — chat canvas takes over the modal body when active */}
          {chatMode ? (
            <ChatCanvas
              active={active}
              entity={entity}
              messages={messages}
              inputValue={chatInput}
              onInputChange={setChatInput}
              pendingFiles={pendingFiles}
              onAttachFiles={handleAttachFiles}
              onRemoveFile={handleRemoveFile}
              onSubmit={handleChatSubmit}
              onVoiceSubmit={handleVoiceSubmit}
              onClose={onClose}
              onChangeEntity={handleChangeEntity}
              isThinking={isThinking}
            />
          ) : (
          <>
          {/* ── Compact-mode body below (unchanged from v4) ── */}

          {/* ── Search input ── */}
          <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100 shrink-0">
            <span className="text-gray-300 shrink-0">{aiAnswer ? icons.ai : icons.search}</span>
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="flex-1 text-[14px] outline-none placeholder-gray-400 bg-transparent"
              placeholder={
                mode === "help"
                  ? "Search the SPRKS FAQ..."
                  : aiAnswer
                    ? "Ask a follow-up..."
                    : "Ask, search, or type / — anywhere in SPRKS"
              }
            />
            <kbd className="text-[10px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded font-mono shrink-0">{mode === "help" ? "⌘?" : "⌘K"}</kbd>
          </div>

          {/* ── Content ── */}
          <div className="flex-1 overflow-y-auto">

            {/* HELP MODE — FAQ list + screen tips. Swaps entire content body. */}
            {mode === "help" && (
              <div className="p-3 space-y-2">
                {!query.trim() && screenTip && (
                  <div className="bg-blue-50/60 border border-blue-100 rounded-lg px-4 py-3 mb-1">
                    <div className="text-[10px] font-semibold text-blue-400 uppercase tracking-wider mb-1.5">
                      On this screen — {screenTip.title}
                    </div>
                    <ul className="space-y-1">
                      {screenTip.tips.map((tip, i) => (
                        <li key={i} className="text-[11px] text-blue-700 leading-relaxed flex gap-2">
                          <span className="text-blue-300 shrink-0 mt-0.5">·</span>
                          <span>{tip}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {query.trim() && (
                  <div className="text-[10px] text-gray-500 px-1">
                    {filteredFaq.length} of {FAQ_SECTIONS.length} topics match &ldquo;{query}&rdquo;
                  </div>
                )}
                {filteredFaq.length === 0 && (
                  <div className="text-[12px] text-gray-400 text-center py-8">
                    No topics match your search.
                  </div>
                )}
                {filteredFaq.map((section) => {
                  const isExpanded = faqExpanded === section.id;
                  return (
                    <div
                      key={section.id}
                      className="bg-gray-50 rounded-lg border border-gray-100 overflow-hidden"
                    >
                      <button
                        onClick={() => setFaqExpanded(isExpanded ? null : section.id)}
                        className="w-full px-4 py-2 text-left flex items-start gap-2 hover:bg-gray-100 transition-colors"
                      >
                        <span
                          className={
                            "text-gray-300 text-[10px] shrink-0 mt-0.5 transition-transform " +
                            (isExpanded ? "" : "rotate-[-90deg]")
                          }
                        >
                          {icons.chev}
                        </span>
                        <span className="text-[12px] font-semibold text-gray-800 flex-1">
                          {section.title}
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="px-4 pb-3 pl-8 text-[11px] text-gray-600 leading-relaxed">
                          {section.body}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="px-1 pt-2 text-[10px] text-gray-400">
                  Full FAQ:{" "}
                  <code className="bg-gray-100 px-1 py-0.5 rounded text-[9px]">
                    src/docs/SPRKS_FAQ.md
                  </code>
                </div>
              </div>
            )}

            {/* AI ANSWER */}
            {mode !== "help" && aiAnswer && (
              <div className="px-4 py-4">
                <div className="flex items-start gap-2.5 mb-3">
                  <span className="text-gray-300 mt-0.5 shrink-0">{icons.ai}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">SPRKS AI</div>
                    <div className="text-[12px] text-gray-700 leading-relaxed whitespace-pre-line font-mono bg-gray-50 rounded-lg px-3 py-2.5 border border-gray-100">
                      {aiAnswer.text}
                    </div>
                  </div>
                </div>
                {aiAnswer.navId && (
                  <div className="flex justify-end">
                    <button onClick={() => handleNav(aiAnswer.navId!, aiAnswer.filter)} className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 transition-colors">
                      Go to {ALL_SECTIONS.find((s) => s.navId === aiAnswer.navId)?.label || aiAnswer.navId}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* SEARCH MODE */}
            {mode !== "help" && !aiAnswer && query.trim() && scanHit && (
              /* ⌸ Scanned code — the query IS a sticker payload (deep-link
                 URL / bag / stone / equipment id / tag EPC). The top row
                 opens the record; Enter fires it (scanners send text+Enter
                 in one burst). Replaces the Ask row — a code is a lookup,
                 not a question. */
              <button
                onClick={handleScanHit}
                onMouseEnter={() => setFocusIdx(0)}
                className={
                  "w-full flex items-center gap-3 px-4 py-3 text-left transition-colors border-b border-gray-100 " +
                  (focusIdx === 0 ? "bg-gray-50" : "hover:bg-gray-50")
                }
              >
                <span className="text-gray-400 text-[16px] shrink-0">⌸</span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] text-gray-900 truncate">
                    <span className="font-semibold">
                      {scanHit.kind === "bag" && `Open bag ${scanHit.id}`}
                      {scanHit.kind === "stone" && `Open Singles — find ${scanHit.id}`}
                      {scanHit.kind === "gem" && `Open Gems — find ${scanHit.id}`}
                      {scanHit.kind === "equipment" && `Open equipment ${scanHit.id}`}
                      {scanHit.kind === "tag" && `RFID tag ${scanHit.id.slice(-8)}`}
                      {scanHit.kind === "section" && "Open scanned link"}
                    </span>
                  </div>
                  <div className="text-[10px] text-gray-500 leading-tight mt-0.5">
                    {scanHit.kind === "tag"
                      ? "Unknown chip? It lands in RFID Live → Unknown tags — bind it there"
                      : scanHit.kind === "stone" || scanHit.kind === "gem"
                        ? "Opens the stock list — search the id there"
                        : "Scanned code recognized — jump straight to the record"}
                  </div>
                </div>
                <span className="text-[10px] text-gray-600 shrink-0 font-medium">↵ Open</span>
              </button>
            )}
            {mode !== "help" && !aiAnswer && query.trim() && !scanHit && (
              <>
                {/* ✦ Ask SPRKS about "{query}" — ALWAYS shown first when
                    any text is typed. Clicking opens the chat canvas with
                    the query pre-filled and auto-submits so the user gets
                    an AI response immediately. This makes chat feel like
                    the default interaction for typing. Search results
                    below remain available for direct navigation. */}
                <button
                  onClick={() => {
                    /* Hand off the typed query to the chat canvas. */
                    setChatMode(true);
                    setChatInput(query);
                    setQuery("");
                    setMessages([]);
                    setCurrentThreadId(null);
                    /* Fire submit right away on next tick so the user
                       sees the AI response appearing without another
                       keystroke. Uses the existing handleChatSubmit
                       path so proposal actions are wired consistently. */
                    setTimeout(() => { chatSubmitRef.current(); }, 60);
                  }}
                  onMouseEnter={() => setFocusIdx(0)}
                  className={
                    "w-full flex items-center gap-3 px-4 py-3 text-left transition-colors border-b border-gray-100 " +
                    (focusIdx === 0 ? "bg-gray-50" : "hover:bg-gray-50")
                  }
                >
                  <span className="text-gray-400 text-[16px] shrink-0">✦</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] text-gray-900 truncate">
                      <span className="font-semibold">Ask SPRKS</span>
                      <span className="text-gray-400"> about </span>
                      <span className="text-gray-700">&ldquo;{query}&rdquo;</span>
                    </div>
                    <div className="text-[10px] text-gray-500 leading-tight mt-0.5">
                      Open a chat and let SPRKS draft, match, or answer
                    </div>
                  </div>
                  <span className="text-[10px] text-gray-600 shrink-0 font-medium">↵ Chat</span>
                </button>
                {flatResults.length === 0 && (
                  <div className="px-4 py-6 text-center text-[11px] text-gray-400">
                    No screens / records match &ldquo;{query}&rdquo; — press <kbd className="bg-gray-100 px-1 py-0.5 rounded text-[10px] font-mono">↵</kbd> to chat
                  </div>
                )}
                {grouped.map(([type, items]) => (
                  <div key={type}>
                    <div className="px-4 pt-3 pb-1"><span className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider">{type}</span></div>
                    {items.map((item) => {
                      /* v5: Ask SPRKS row is ALWAYS at index 0 when query
                         has text, so every search row shifts by +1. */
                      const idx = 1 + searchRunIdx++;
                      const focused = idx === focusIdx;
                      return (
                        /* Key is composite — command ids are not unique across
                           groups (two rows minted `set-contacts-contacts`,
                           React dup-key error 2026-07-24). idx is the stable
                           render position within this result set. */
                        <button key={`${item.id}:${idx}`} onClick={() => {
                          if (item.isCommand) {
                            handleCommand(item);
                            return;
                          }
                          handleResult(item);
                          /* Open PDF preview for document results */
                          if (item.docId) {
                            const docData = (documentsData as Array<{ doc: string; entity: string; subtype: string }>).find((d) => d.doc === item.docId);
                            if (docData) {
                              setTimeout(() => printHTML(generatePDFHTML(docData as Parameters<typeof generatePDFHTML>[0], false), getPDFTitle(docData as Parameters<typeof getPDFTitle>[0])), 300);
                            }
                          }
                        }} onMouseEnter={() => setFocusIdx(idx)}
                          className={"w-full flex items-center gap-3 px-4 py-2 text-left transition-colors " + (focused ? "bg-gray-50" : "hover:bg-gray-50/60")}>
                          <span className="w-4 shrink-0 text-gray-400 opacity-70">{icons[item.iconKey] || null}</span>
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] text-gray-800 truncate">{item.label}</div>
                            <div className="text-[11px] text-gray-400 truncate">{item.sub}</div>
                          </div>
                          {item.docId && <span className="text-[9px] text-red-400 font-bold shrink-0 mr-1">PDF</span>}
                          {focused && <span className="text-[10px] text-gray-300 shrink-0">↵</span>}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </>
            )}

            {/* INSIGHTS + QUICK NAV (empty input) */}
            {mode !== "help" && !aiAnswer && !query.trim() && (
              <div className="p-3 space-y-2">
                {/* ── SPRKS AI mini dashboard (2026-07-18, AI 2.0 §2.2) ──
                    Three bordered sections, always in this order:
                      1. Working on · for you  — what needs the operator now
                      2. Done for you         — what the AI did in the background
                      3. Conversations        — resume a thread / start a new one
                    Replaces the old chat-ad banner + TEAM activity feed (the feed
                    answered "what did colleagues do", never "what did SPRKS do for
                    me"). Screen insights follow below, unchanged. 13px content rows
                    with real borders — quiet means clean structure, not faint. */}

                {/* 1 — WORKING ON · FOR YOU */}
                <div className="rounded-lg border border-gray-200 overflow-hidden bg-gray-50">
                  <div className="px-3 pt-2.5 pb-1 flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-gray-700 uppercase tracking-wider">Working on · for you</span>
                    {(pendingDrafts.length > 0 || nudge) && (
                      <span className="text-[10px] text-gray-700 bg-white border border-gray-200 px-1.5 rounded font-medium tabular-nums">
                        {pendingDrafts.length + (nudge ? 1 : 0)}
                      </span>
                    )}
                  </div>
                  <div className="pb-1.5">
                    {pendingDrafts.length === 0 && !nudge && (
                      <div className="px-3 py-1.5 text-[13px] text-gray-400">
                        Nothing waiting — all handled.
                      </div>
                    )}
                    {pendingDrafts.map((d: PendingDraft) => (
                      <div key={d.id} className="flex items-center gap-2.5 px-3 py-1.5">
                        <span className="text-gray-400 text-[11px] shrink-0">✦</span>
                        <span className="text-[13px] text-gray-800 truncate flex-1 leading-tight">
                          <span className="font-medium">{d.agentName}</span>
                          <span className="text-gray-400"> — </span>
                          {d.preview}
                        </span>
                        <button
                          onClick={() => handleNav("inbox")}
                          className="text-[11px] text-gray-700 border border-gray-200 bg-white rounded px-2 py-0.5 hover:bg-gray-50 transition-colors shrink-0"
                        >
                          Review
                        </button>
                      </div>
                    ))}
                    {nudge && (
                      <div className="flex items-center gap-2.5 px-3 py-1.5">
                        <span className="text-amber-500 text-[11px] shrink-0">✦</span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] text-gray-800 truncate leading-tight font-medium">{nudge.title}</span>
                          {nudge.body && (
                            <span className="block text-[11px] text-gray-400 truncate leading-tight mt-0.5">{nudge.body}</span>
                          )}
                        </span>
                        {nudge.actions
                          .filter((a) => a.navId)
                          .slice(0, 1)
                          .map((a, i) => (
                            <button
                              key={i}
                              onClick={() => handleNav(a.navId!, a.filter)}
                              className="text-[11px] text-gray-700 border border-gray-200 bg-white rounded px-2 py-0.5 hover:bg-gray-50 transition-colors shrink-0"
                            >
                              {a.label}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* 2 — DONE FOR YOU (the AI's own background runs) */}
                {aiDidForYou.length > 0 && (
                  <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                    <div className="px-3 pt-2.5 pb-1 flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-gray-700 uppercase tracking-wider">Done for you</span>
                      <span className="text-[10px] text-gray-400">in the background</span>
                    </div>
                    <div className="pb-1.5">
                      {aiDidForYou.map((a) => {
                        const row = (
                          <div className="flex items-center gap-2.5 px-3 py-1.5">
                            <span className="text-gray-400 text-[11px] shrink-0">✦</span>
                            <span className="flex-1 min-w-0">
                              <span className="block text-[13px] text-gray-800 truncate leading-tight">
                                {a.action} <span className="font-medium">{a.target}</span>
                              </span>
                              {a.detail && (
                                <span className="block text-[11px] text-gray-400 truncate leading-tight mt-0.5">{a.detail}</span>
                              )}
                            </span>
                            <span className="text-[10px] text-gray-400 tabular-nums shrink-0">{a.timeAgo}</span>
                          </div>
                        );
                        return a.navId ? (
                          <button
                            key={a.id}
                            onClick={() => handleNav(a.navId!)}
                            className="w-full text-left transition-colors hover:bg-gray-50"
                          >
                            {row}
                          </button>
                        ) : (
                          <div key={a.id}>{row}</div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 3 — CONVERSATIONS (resume a thread, or start a new one) */}
                <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                  <div className="px-3 pt-2.5 pb-1">
                    <span className="text-[10px] font-semibold text-gray-700 uppercase tracking-wider">Conversations</span>
                  </div>
                  <div className="pb-1.5">
                    {threads
                      .filter((t) => !isArchived(t))
                      .slice(0, 3)
                      .map((t) => (
                        <div key={t.id} className="group relative">
                          <button
                            onClick={() => handleResumeThread(t)}
                            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-gray-50"
                          >
                            <span className="text-gray-400 text-[11px] shrink-0">⏱</span>
                            <span className="text-[13px] text-gray-800 truncate flex-1 leading-tight">{t.title}</span>
                            <span className="text-[10px] text-gray-400 tabular-nums shrink-0 mr-4">
                              {relativeTime(t.lastMessageAt)}
                            </span>
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteThread(t.id);
                            }}
                            className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-50 text-gray-400 hover:text-red-500 transition-opacity"
                            aria-label={`Delete thread: ${t.title}`}
                            title="Delete"
                          >
                            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                              <path d="M3 4h8M5 4V2.5a1 1 0 011-1h2a1 1 0 011 1V4M4 4v8a1 1 0 001 1h4a1 1 0 001-1V4" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    <button
                      onClick={() => {
                        setChatMode(true);
                        setChatInput("");
                        setMessages([]);
                        setCurrentThreadId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-gray-50"
                    >
                      <span className="text-gray-600 text-[13px] shrink-0 leading-none">＋</span>
                      <span className="text-[13px] font-medium text-gray-800 flex-1 leading-tight">New conversation</span>
                      <span className="text-[10px] text-gray-400 shrink-0">↵</span>
                    </button>
                  </div>
                </div>

                {/* Screen insights — section-specific, below the AI's own work.
                    Empty groups are dropped: a labelled box with no rows reads
                    as broken (honest-UI). */}
                {insights && insights.groups.some((g) => g.items.length > 0) && (
                  <>
                    {insights.groups.filter((g) => g.items.length > 0).map((group, gi) => (
                      <div key={gi} className={"rounded-lg border border-gray-100 border-l-[2px] overflow-hidden " + accent(group.items)}>
                        <div className="px-3 pt-2.5 pb-1">
                          <span className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider">{group.title}</span>
                        </div>
                        <div className="pb-1">
                          {group.items.map((item, ii) => {
                            const isNav = !!item.navId;
                            if (isNav) {
                              const idx = flatIdx++;
                              const focused = idx === focusIdx;
                              return (
                                <button key={ii} onClick={() => handleNav(item.navId!, item.filter)}
                                  onMouseEnter={() => setFocusIdx(idx)}
                                  className={"w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition-colors " + (focused ? "bg-gray-50" : "hover:bg-gray-50/80")}>
                                  <span className={`w-[6px] h-[6px] rounded-full shrink-0 ${dot(item.tone)}`} />
                                  <div className="flex-1 min-w-0">
                                    <div className="text-[12px] text-gray-800 truncate leading-tight">{item.label}</div>
                                    {item.sub && <div className="text-[10px] text-gray-400 truncate leading-tight mt-0.5">{item.sub}</div>}
                                  </div>
                                  {item.time && <span className="text-[10px] text-gray-300 tabular-nums shrink-0">{item.time}</span>}
                                </button>
                              );
                            }
                            /* Non-navigable stat items — plain div, not a disabled button */
                            return (
                              <div key={ii} className="flex items-center gap-2.5 px-3 py-1.5">
                                <span className={`w-[6px] h-[6px] rounded-full shrink-0 ${dot(item.tone)}`} />
                                <div className="flex-1 min-w-0">
                                  <div className="text-[12px] text-gray-500 truncate leading-tight">{item.label}</div>
                                  {item.sub && <div className="text-[10px] text-gray-400 truncate leading-tight mt-0.5">{item.sub}</div>}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    {/* Actions from insights */}
                    {insights.actions && insights.actions.length > 0 && (
                      <div className="flex items-center gap-2 px-1 pt-1">
                        <span className="text-gray-200 shrink-0">{icons.ai}</span>
                        <span className="text-[10px] text-gray-400 flex-1">SPRKS</span>
                        {insights.actions.map((a, i) => (
                          <button key={i} onClick={() => handleNav(a.navId!, a.filter)}
                            className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 transition-colors">
                            {a.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {/* Footer hints — the quiet ask affordance. Replaces the
                    old "Ask SPRKS — start a chat" billboard (AI 2.0 §2.6:
                    discoverability without banners). */}
                <div className="flex items-center gap-4 px-1 pt-1 pb-0.5">
                  <span className="text-[10px] text-gray-400">↵ ask SPRKS</span>
                  <span className="text-[10px] text-gray-400">/ commands</span>
                  <span className="text-[10px] text-gray-400">drop a file to intake</span>
                </div>
              </div>
            )}
          </div>
          </>
          )}
        </div>
      </div>
    </>
  );
}

"use client";

/* ═══ ReplyBox — dual-mode reply composer with slash commands ═══
   Modes: Client (sends to WA/email/web) vs Team (internal chat only).
   Slash commands: /stone /mount /quote /template /translate /cert /render */

import { useState, useRef, useEffect, useLayoutEffect, useMemo, useImperativeHandle, forwardRef } from "react";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";
import { formatNumber, formatMoney, readLocaleFromStorage } from "@/lib/format";
import { findTemplates, fillTemplate, type WhatsAppTemplate } from "@/data/whatsapp-templates";
import { stonesData } from "@/data/stones";
import { getMountings } from "@/data/mountings";
import { ENTITY_META } from "@/ui/tokens";
import {
  CANONICAL_CHIPS,
  rankChipsForInbound,
  type ShortComposerDraftRequest,
} from "@/ui/desk/conversation/ShortComposer";
import type {
  Conversation,
  Channel,
  Attachment,
  AttachmentType,
  Message,
} from "@/data/conversations";
import { SendCountdownButton } from "@/ui/desk/conversation/SendCountdownButton";
import { usePendingSend } from "@/ui/desk/conversation/PendingSend";
import { useComposerDrafts } from "@/ui/desk/conversation/ComposerDrafts";
import { askCoverage, type OutstandingAsk } from "@/logic/desk/outstandingAsks";
import type { AskFacts } from "@/logic/desk/askFacts";
import {
  publishDraftBody,
  clearDraftBody,
} from "@/ui/desk/conversation/draftBodyStore";
import { AskChecklist } from "@/ui/desk/conversation/AskChecklist";

type ReplyMode = "client" | "team";

type SlashCommand =
  | "stone"
  | "mount"
  | "quote"
  | "template"
  | "translate"
  | "cert"
  | "render"
  | "summarize"
  | null;

/* Next-step intent picked alongside the send. Replaces the per-row
   snooze button: the seller decides at send-time what should happen
   if the counterparty doesn't reply. `wait_*` variants move the
   conversation into the Waiting bucket for N days; `none` leaves
   the state untouched. 2026-04-22. */
export type ReplyNextStep =
  | "wait_1d"
  | "wait_3d"
  | "wait_5d"
  | "wait_1w"
  | "none";

type ReplyBoxProps = {
  conversation: Conversation;
  dealId?: string;
  /** Whether the WhatsApp 24h window is open — controls template-only mode */
  whatsappWindowOpen: boolean;
  /** True when the governing WhatsApp number is an official WhatsApp
   *  Business connection (Meta-enforced 24h window → hard block +
   *  templates outside it). False/undefined = linked phone (advisory,
   *  send always allowed). */
  whatsappOfficial?: boolean;
  /** When the WhatsApp 24h window closes (ISO). Drives the Send-later
   *  picker's heads-up: a time past this may not deliver unless the
   *  client writes again first. */
  whatsappWindowExpiresAt?: string;
  /** Hand a client send to the panel: it preflights the channel handle, applies
      any auto-translate, and queues it into the PendingSend provider. Returns
      `false` if preflight blocked it (no handle on file) so the composer keeps
      the text; `true`/void when accepted. With `sendAt` set (Send later) the
      panel schedules instead of queueing — async, so it resolves a Promise:
      await it and only clear the composer on a non-false result. */
  onSendClient: (opts: {
    body: string;
    channel: Channel;
    sellerLineId: string;
    attachmentIds?: string[];
    attachments?: Attachment[];
    nextStep: ReplyNextStep;
    sendAt?: string;
  }) => boolean | void | Promise<boolean>;
  onSendInternal: (opts: {
    body: string;
    attachmentIds?: string[];
    attachments?: Attachment[];
    nextStep: ReplyNextStep;
    /** Teammate this note is addressed to (mention/notify). */
    addressedToUserId?: string;
    /** Client message this note comments on (anchor / "re:"). */
    inReplyToMessageId?: string;
  }) => void;
  /** Slash command handlers (each returns a string to insert into reply box) */
  onInsertStone?: (stoneId: string) => string;
  onInsertMount?: (mountId: string) => string;
  onAskForTemplate?: () => void;
  /** ✦ Smart Chat — fires an AI draft-expansion request (a reply-intent
      chip OR "expand what I typed"). The conversation panel turns it into
      the DraftPreviewBanner above the composer. When omitted, the ✦
      Smart Chat button is hidden. */
  onDraftRequest?: (request: ShortComposerDraftRequest) => void | Promise<boolean>;
  /** Latest inbound AI kind / confidence — highlights the suggested reply
      intents inside the ✦ Smart Chat menu. */
  latestInboundKind?: string;
  latestInboundConfidence?: "low" | "medium" | "high";
  /** True while a draft preview is active — disables the ✦ button so
      there's one job at a time. */
  draftActive?: boolean;
  /** Model B — the pre-written voice-clone draft, rendered as an inline
      ghost INSIDE the composer (replaces the old banner above). When set,
      it shows below the input: type to steer (re-expand), or Tab / Accept
      to take it. */
  pendingDraftBody?: string;
  /** True while the voice-clone expansion is in flight → shows "✦ writing…". */
  pendingDraftLoading?: boolean;
  /** Hint line above the ghost, e.g. "✦ Ready from Melka's last mail". */
  pendingDraftLabel?: string;
  /** True only when the draft came from a mock/template model (worker
      flagged its model that way). Real Sonnet drafts pass false → the
      "Demo" badge is hidden. Undefined ⇒ treated as real (no badge). */
  pendingDraftIsDemo?: boolean;
  /** True only for the worker auto-draft (source "auto"). Starts the ghost
      COLLAPSED — a one-line "✦ Suggested reply ready" pill instead of dumping
      the full body open the instant a thread opens. Operator-initiated Smart
      Chat drafts pass false/undefined and render expanded as before. */
  pendingDraftStartCollapsed?: boolean;
  /** Stable identity of the current draft (worker messageId, or a
      source+conversation fallback). When it changes, the ghost re-collapses so
      a NEW auto-draft never inherits the previous one's expanded state — even
      if the body text happens to match. */
  pendingDraftKey?: string;
  /** Accept the ghost as-is → approve + send. */
  onAcceptDraft?: () => void;
  /** Take the ghost into the editable composer to tweak before sending. */
  onEditDraft?: () => void;
  /** Discard the ghost. */
  onDismissDraft?: () => void;
  /** Quote-reply target — the specific message this reply answers. When
      set (operator clicked "↩ Reply" on a bubble) the composer shows a
      quoted strip above the input and the send stamps `inReplyToMessageId`.
      Null/undefined = a normal reply to the latest. */
  replyingTo?: Message | null;
  /** Clear the quote-reply target (× on the strip). */
  onCancelReply?: () => void;
  /** The client's still-unanswered questions (derived by the panel via
      deriveOutstandingAsks). Renders the "They asked" coverage strip in
      client mode — a per-ask covered/open hint read live off the draft.
      Informational only: it never gates or blocks send (contract INV-2). */
  outstandingAsks?: OutstandingAsk[];
  /** Grounded facts per ask key (in-stock matches + the linked
      inquiry's stated value) — real data only, derived by the panel.
      A stone chip inserts the /stone palette snippet into the draft. */
  askFacts?: ReadonlyMap<string, AskFacts>;
};

/* Picker options for the next-step chip. Order matters — shorter
   chases first, then the default wait, then "no follow-up" as the
   explicit opt-out. */
const NEXT_STEP_OPTIONS: { id: ReplyNextStep; label: string; hint: string }[] = [
  { id: "wait_1d", label: "Chase 1d", hint: "Move to Waiting · chase tomorrow" },
  { id: "wait_3d", label: "Chase 3d", hint: "Move to Waiting · chase in 3 days" },
  { id: "wait_5d", label: "Waiting 5d", hint: "Move to Waiting · chase in 5 days (default)" },
  { id: "wait_1w", label: "Chase 1w", hint: "Move to Waiting · chase in a week" },
  { id: "none", label: "No follow-up", hint: "Leave the conversation in Needs action" },
];
const NEXT_STEP_LABEL: Record<ReplyNextStep, string> = Object.fromEntries(
  NEXT_STEP_OPTIONS.map((o) => [o.id, o.label]),
) as Record<ReplyNextStep, string>;
/* Compact value printed on the split Send button ("Send · 5d"). The menu
   keeps the full labels + hints; the button just wears the choice. */
const NEXT_STEP_COMPACT: Record<ReplyNextStep, string> = {
  wait_1d: "1d",
  wait_3d: "3d",
  wait_5d: "5d",
  wait_1w: "1w",
  none: "–",
};

/* Imperative handle — lets the parent drop draft text into the composer
   (Edit action on an AI draft). Kept as a ref so we don't have to plumb
   setState through every caller. 2026-04-20 next-inbox. */
/** What restoring a cancelled scheduled send actually did to the composer, so
 *  the caller can toast the honest thing:
 *    "restored" — the composer was empty, its text is now IN the reply box.
 *    "merged"   — a reply was already being typed, so the cancelled text was
 *                 appended below it (nothing overwritten).
 *    "parked"   — no live composer (classic "short" layout), so it was saved
 *                 as a durable draft on the conversation (bridge-side). */
export type RestoreOutcome = "restored" | "merged" | "parked";

export type ReplyBoxHandle = {
  /** Replace the body with `text` and focus the textarea. */
  loadDraft: (text: string) => void;
  /** Restore a full draft — body AND attachments — into the client composer
      (cancel of a scheduled send hands its content back live). NEVER
      overwrites a reply in progress: if the composer already has text/files it
      APPENDS below and returns "merged"; on an empty composer it replaces and
      returns "restored". */
  restoreDraft: (draft: { body: string; attachments: Attachment[] }) => RestoreOutcome;
  /** Flip the composer to team-note mode + focus, for "Comment on this"
      on a client message. The anchor (the commented-on message) is set by
      the parent via the `replyingTo` prop. */
  startTeamComment: () => void;
  /** Flip the composer to CLIENT-reply mode + focus, for "Reply" on a
      specific message / picture. Without this, a Reply fired while the
      composer is still in team mode (e.g. after a prior Comment) would
      submit as an internal note. The quoted anchor is set by the parent
      via the `replyingTo` prop. */
  startClientReply: () => void;
  /** Insert a grounded snippet (a stock fact) into the client composer —
      the Copilot rail's checklist chips call this so a rail-side tap
      lands in the REAL reply box (copilot-adaptive-panel decision 6).
      Flips to client mode first; never sends. */
  insertSnippet: (text: string) => void;
};

/* ─── Slash command palette ───
   Releasing a team note to the client is NOT a slash command — it's the
   per-note two-click Release button in the chat stream (which shows the
   cleaned client text before sending). The old /release discoverability
   stub (an info blurb that just pointed at that button) was removed. */
const SLASH_ITEMS: { cmd: SlashCommand; label: string; desc: string }[] = [
  { cmd: "stone", label: "/stone", desc: "Search stones (BR Singles + RapNet)" },
  { cmd: "mount", label: "/mount", desc: "Search OJ Mountings" },
  { cmd: "quote", label: "/quote", desc: "Generate Pro Forma from current matches" },
  { cmd: "template", label: "/template", desc: "Insert Meta-approved WhatsApp template" },
  { cmd: "translate", label: "/translate", desc: "Translate selected text" },
  { cmd: "cert", label: "/cert", desc: "Attach a cert PDF from the inquiry" },
  { cmd: "render", label: "/render", desc: "Request a CAD render from Atelier" },
  { cmd: "summarize", label: "/summarize", desc: "AI summary of the thread so far" },
];

/* ─── Model D — shorthand detection ───
   "ok wed 3pm" is shorthand to expand; a full typed reply is not. Short
   (≤6 words, ≤40 chars) non-slash text is treated as shorthand: it
   auto-expands into the ghost and Tab accepts. Anything longer is the
   operator's own reply — the ghost steps aside. */
function isShorthand(text: string): boolean {
  const t = text.trim();
  if (!t || t.startsWith("/")) return false;
  return t.length <= 40 && t.split(/\s+/).length <= 6;
}

/* Executable / script / shortcut extensions never allowed as attachments —
   email + WhatsApp bounce them and they're a malware vector. Comprehensive
   on purpose: with accept-by-default, the block-list IS the safety net. */
const EXECUTABLE_EXT =
  /\.(exe|msi|msp|mst|com|scr|pif|cpl|msc|reg|inf|scf|lnk|url|gadget|application|dll|sys|drv|ocx|dmg|pkg|app|scpt|workflow|terminal|command|bat|cmd|sh|bash|zsh|ksh|csh|run|bin|appimage|deb|rpm|apk|jar|jnlp|vb|vbs|vbe|js|mjs|cjs|jse|ws|wsf|wsh|ps1|psm1|ps1xml|hta|py|pyc|pyw|php|phar|rb|pl|pm|lua)$/;

/* ─── "+ Insert" menu items ───
   The four commands with a REAL palette behind them. The stub commands
   (/translate /cert /render /summarize) stay reachable by typing "/" but
   don't earn a menu row until they do something. */
const INSERT_ITEMS: {
  cmd: Exclude<SlashCommand, null>;
  label: string;
  hint: string;
}[] = [
  { cmd: "stone", label: "Stone", hint: "search your diamonds" },
  { cmd: "mount", label: "Mounting", hint: "search ring designs" },
  { cmd: "template", label: "Template", hint: "saved reply texts" },
  { cmd: "quote", label: "Quote", hint: "make a price offer" },
];

/* Video extensions — routed to the large-file delivery path, kept out of the
   embed-on-message composer until that lands. Shared so the accept-check and
   the reject-reason classifier can't drift. */
const VIDEO_EXT =
  /\.(mp4|m4v|mov|avi|mkv|webm|wmv|flv|3gp|3g2|mpe?g|m2v|ogv|mts|m2ts|asf|vob|rm|rmvb|divx)$/;

export const ReplyBox = forwardRef<ReplyBoxHandle, ReplyBoxProps>(function ReplyBox({
  conversation,
  dealId,
  whatsappWindowOpen,
  whatsappOfficial,
  whatsappWindowExpiresAt,
  onSendClient,
  onSendInternal,
  onDraftRequest,
  latestInboundKind,
  latestInboundConfidence,
  draftActive,
  pendingDraftBody,
  pendingDraftLoading,
  pendingDraftLabel,
  pendingDraftIsDemo,
  pendingDraftStartCollapsed,
  pendingDraftKey,
  onAcceptDraft,
  onEditDraft,
  onDismissDraft,
  replyingTo,
  onCancelReply,
  outstandingAsks,
  askFacts,
}, ref) {
  const store = useDeskStore();
  const toast = useToast();

  const [mode, setMode] = useState<ReplyMode>("client");

  /* Counterparty first name for the placeholder — "Reply to Ismail…" reads
     as a person, not a form. Same contact lookup the quote strip uses.
     Stored names carry marker junk in two shapes: separate marker tokens
     ("★ Ismail", "(AJ) Marc") AND markers glued to the name ("★Ismail").
     So: strip non-letter edges off every token, then prefer the first
     token that reads like a name (2+ chars, not an all-caps badge like
     "AJ"/"VIP"); fall back to the first cleaned token (all-caps real
     names like "LI WEI" still greet as "LI"). */
  const counterpartyFirstName = useMemo(() => {
    const c = store.contacts.find(
      (x) => (x as { id: number }).id === conversation.contactId,
    ) as { name?: string } | undefined;
    const cleaned = (c?.name ?? "")
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""))
      .filter(Boolean);
    return (
      cleaned.find((t) => t.length > 1 && t !== t.toUpperCase()) ??
      cleaned[0] ??
      null
    );
  }, [store.contacts, conversation.contactId]);

  /* Worker auto-drafts open COLLAPSED (Ben 2026-06-15) — a one-line pill, not
     the full body dumped open on every thread open. Click/Enter expands to the
     full read/edit view below; Tab still takes the draft into the composer. */
  const [draftExpanded, setDraftExpanded] = useState(false);
  useEffect(() => {
    /* Re-collapse whenever the draft's identity flips (a new worker slot, or a
       different conversation) so a fresh auto-draft never inherits a stale
       expanded state — keyed on the stable draft key, not the body text. */
    setDraftExpanded(false);
  }, [pendingDraftKey, pendingDraftStartCollapsed]);
  const draftCollapsed = !!pendingDraftStartCollapsed && !draftExpanded;

  /* Team-note address — the teammate this internal note is aimed at
     ("address it to a user"). A mention/notify flag, NOT a reassignment of
     the conversation. Cleared after each post + when leaving team mode. */
  const [addressedToUserId, setAddressedToUserId] = useState<string | undefined>(
    undefined,
  );
  const [addressMenuOpen, setAddressMenuOpen] = useState(false);
  const addressCandidates = useMemo(() => {
    const others = store.users.filter((u) => u.id !== store.currentUserId);
    const scoped = others.filter(
      (u) =>
        Array.isArray(u.entityScope) &&
        u.entityScope.includes(conversation.primaryEntity as never),
    );
    return scoped.length ? scoped : others;
  }, [store.users, store.currentUserId, conversation.primaryEntity]);
  const addressee = addressedToUserId
    ? store.users.find((u) => u.id === addressedToUserId)
    : undefined;
  useEffect(() => {
    if (mode === "client") {
      setAddressedToUserId(undefined);
      setAddressMenuOpen(false);
    }
  }, [mode]);

  /* ── Undo-send window (AMBER tier of Back & Undo) ──
     A client Send doesn't fire immediately: it's held for the operator's
     chosen delay behind a visible countdown, during which they can Undo
     (restore the text) or Send now. The held send lives in the app-level
     PendingSend provider — keyed by THIS conversation — so switching threads
     leaves it counting in the background instead of bleeding onto the next
     one (the bug this replaced), and the provider's one timer fires it even
     when this composer is showing a different conversation. Team notes are
     internal: no window, they post instantly. */
  const pendingSend = usePendingSend();
  const pending = pendingSend.getPending(conversation.id);
  /* While THIS conversation's on-button countdown is genuinely VISIBLE, it
     covers undo — tell the provider so the floating strip doesn't show the
     same send twice (calm composer, 2026-07-05). Visibility is MEASURED
     (topmost element at the button's center), not inferred from mount: a
     full-screen viewer / dialog / drawer over the composer must bring the
     strip back, or a held send has no take-back anywhere on screen (review
     gate 2026-07-05). Layout-effect first check = no both-surfaces flash;
     a slow tick re-checks while the send is held. */
  const countdownWrapRef = useRef<HTMLDivElement>(null);
  const registerCountdownSurface = pendingSend.registerCountdownSurface;
  useLayoutEffect(() => {
    if (!pending) return;
    let release: (() => void) | null = null;
    const check = () => {
      const el = countdownWrapRef.current;
      let visible = false;
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          /* Sample five points (center + inset corners). A point counts as
             clear when the countdown itself is on top there — or when the
             thing on top is a TOAST: toasts stack over this exact corner for
             ~3s, and treating that flicker as "buried" would resurrect the
             double undo bar every time a toast fires. Real covers (dialogs,
             drawers, viewers) blanket all five points and aren't toasts. */
          const pts: [number, number][] = [
            [r.left + r.width / 2, r.top + r.height / 2],
            [r.left + 3, r.top + 3],
            [r.right - 3, r.top + 3],
            [r.left + 3, r.bottom - 3],
            [r.right - 3, r.bottom - 3],
          ];
          visible = pts.some(([px, py]) => {
            /* A point OUTSIDE the viewport is simply not visible — never
               clamp it onto foreign pixels (a toast at the clamped edge
               would count an off-screen button as visible; gap sweep
               2026-07-05). */
            if (px < 0 || py < 0 || px > window.innerWidth - 1 || py > window.innerHeight - 1) {
              return false;
            }
            const top = document.elementFromPoint(px, py);
            if (!top) return false;
            if (el === top || el.contains(top)) return true;
            return !!top.closest("[aria-live]");
          });
        }
      }
      if (visible && !release) {
        release = registerCountdownSurface(conversation.id);
      } else if (!visible && release) {
        release();
        release = null;
      }
    };
    check();
    const handle = window.setInterval(check, 300);
    return () => {
      window.clearInterval(handle);
      if (release) release();
    };
  }, [pending, conversation.id, registerCountdownSurface]);
  /* The ONE durable composer store — body + attachments + follow-up step per
     (conversation, mode). Replaces the old text-only localStorage draft + the
     attachments-as-shared-component-state bleed. Survives switching AND reload
     (attachments live in the browser file store). */
  const drafts = useComposerDrafts();

  /* Draft autosave — when the operator types a long reply then closes
     the conversation by accident, the body is lost. Persist to
     localStorage keyed by (conversation, mode) so the same person's
     half-typed reply survives navigation. Cleared on send. */
  const isDemoConv = conversation.id.startsWith("demo-");
  /* Body seeds synchronously from the text cache for an instant first paint;
     the full draft (attachments + follow-up step) comes from the durable store
     — in memory, hydrated from the browser file store — via the effects below.
     Demo conversations always open blank so the Smart Chat ghost is never
     suppressed by a stale test draft. */
  const [body, setBody] = useState<string>(() =>
    drafts.getTextFast(conversation.id, mode),
  );
  /* Compose-time attachments (data-URI on Attachment.url, embed-on-message) and
     the follow-up step. Declared up here — before the draft effects below — so
     the autosave can depend on them and a chat switch reseeds them per chat. */
  const [pendingAtts, setPendingAtts] = useState<Attachment[]>([]);
  /* Latest-committed mirror of pendingAtts so addFiles() enforces the
     count/size caps against the freshest list even across its await (and so
     back-to-back paste/drop batches see each other's staged files). */
  const pendingAttsRef = useRef<Attachment[]>([]);
  useEffect(() => {
    pendingAttsRef.current = pendingAtts;
  }, [pendingAtts]);
  /* Where the composer is pointed RIGHT NOW — checked after the async file
     conversion so a batch dropped in one chat can never stage into another
     (operator switches conversation / Client↔Team while images downscale).
     Misdirected attachments are the worst failure mode of paste/drop, so this
     is assigned DURING RENDER (not in a passive effect): a conversion that
     resolves in the gap between a switch's commit and an effect flush would
     otherwise still read the old target. Render-assignment is the documented
     "latest value" ref pattern — idempotent, no external side effect. */
  const composerTargetRef = useRef("");
  composerTargetRef.current = `${conversation.id}::${mode}`;
  /* In-flight conversion counter — handleSend refuses while > 0 so a fast
     Send can't ship the text without the files still downscaling, and a
     visible "Attaching…" hint replaces silent dead time. */
  const convertingRef = useRef(0);
  const [convertingCount, setConvertingCount] = useState(0);
  const markConverting = (delta: number) => {
    convertingRef.current = Math.max(0, convertingRef.current + delta);
    setConvertingCount(convertingRef.current);
  };
  const [nextStep, setNextStep] = useState<ReplyNextStep>("wait_5d");
  /* ─── "They asked" coverage (inbox-ai-deal-memory later slices) ───
     Live per-ask covered/open hints against the CURRENT draft. Pure
     string work over a handful of asks — cheap enough per keystroke.
     Row cap keeps the strip calm on ask-heavy threads (the overflow
     count stays honest). */
  /* The client's open asks now live in the Copilot rail's To-answer
     checklist (copilot-adaptive-panel decision 6) — the composer keeps
     only the "n of m answered" counter by Send, which opens the SAME
     checklist as a popover. Publish body+mode so the rail's live ticks
     and the counter track what Ben types, without lifting body state up
     into the 4k-line panel (draftBodyStore). */
  useEffect(() => {
    publishDraftBody({ conversationId: conversation.id, mode, body });
  }, [conversation.id, mode, body]);
  useEffect(() => {
    const id = conversation.id;
    return () => clearDraftBody(id);
  }, [conversation.id]);
  const coveredCount = useMemo(() => {
    if (mode !== "client" || !body.trim() || !outstandingAsks) return 0;
    let n = 0;
    for (const a of outstandingAsks) if (askCoverage(body, a)) n++;
    return n;
  }, [outstandingAsks, body, mode]);
  const totalAsks = outstandingAsks?.length ?? 0;
  const allCovered = totalAsks > 0 && coveredCount >= totalAsks;
  /* Counter popover — the same checklist, anchored above the composer,
     for narrow screens / mid-typing glances (spar fold). */
  const [askPopoverOpen, setAskPopoverOpen] = useState(false);
  const askPopoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!askPopoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!askPopoverRef.current?.contains(e.target as Node))
        setAskPopoverOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAskPopoverOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onEsc);
    };
  }, [askPopoverOpen]);
  useEffect(() => setAskPopoverOpen(false), [conversation.id]);
  /* Guard so the autosaves NEVER fire for the transitional render right after a
     conversation/mode switch (where the box still briefly holds the previous
     chat's text/files before the reseed lands). Set true on every reseed,
     cleared a tick later — genuine edits, which only come from async user
     events, always land after the reset. This removes the mis-key race for both
     the debounced text save AND the immediate attachment save. */
  const skipSaveRef = useRef(false);
  /* Latest body + follow-up step, render-assigned so the reseed effect's cleanup
     can flush the OUTGOING draft with current values (its own closure's
     body/nextStep are stale — that effect re-runs only on switch, not per key). */
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const latestNextStepRef = useRef(nextStep);
  latestNextStepRef.current = nextStep;
  /* Render-assigned so the imperative restoreDraft (handle memoised with []
     deps) reads the CURRENT mode / drafts store / conversation id, never a
     mount-time stale copy — needed to route a team-mode restore through the
     draft store instead of setBody (see restoreDraft). */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const convIdRef = useRef(conversation.id);
  convIdRef.current = conversation.id;
  /* Re-hydrate the WHOLE composer when the conversation OR mode changes — text,
     attachments, and follow-up step, each kept independent per (conversation,
     tab). This is ALSO what stops staged attachments bleeding into the next
     chat: they're reset to this chat's own saved set (or none) on every switch.
     Demo conversations always open blank. A held send cancelled from the strip
     is parked into this same store, so a reopen restores it (files included). */
  useEffect(() => {
    skipSaveRef.current = true;
    const release = window.setTimeout(() => { skipSaveRef.current = false; }, 0);
    if (isDemoConv) {
      setBody("");
      setPendingAtts([]);
      setNextStep("wait_5d");
      return () => window.clearTimeout(release);
    }
    const d = drafts.getDraft(conversation.id, mode);
    if (d) {
      setBody(d.body);
      setPendingAtts(d.attachments);
      setNextStep(d.nextStep);
    } else {
      setBody(drafts.getTextFast(conversation.id, mode));
      setPendingAtts([]);
      setNextStep("wait_5d");
    }
    return () => {
      window.clearTimeout(release);
      /* Flush the latest text to the OUTGOING (conversation, mode) before it's
         reseeded — the 400ms autosave debounce may not have fired, so a fast
         switch or a continuous typing burst would otherwise drop the tail.
         bodyRef/latestNextStepRef hold the current values; saveText turns an
         empty body into a delete, so a post-send switch won't resurrect a
         cleared draft. Runs only on switch/unmount (deps), never per keystroke. */
      drafts.saveText(conversation.id, mode, { body: bodyRef.current, nextStep: latestNextStepRef.current });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id, mode]);
  /* Autosave the TEXT (body + follow-up step) — cheap, debounced so a fast
     typist doesn't thrash it. The heavy attachment blobs are saved separately
     (below) so they're never re-serialized on a keystroke. */
  useEffect(() => {
    if (isDemoConv || skipSaveRef.current) return;
    const handle = window.setTimeout(() => {
      drafts.saveText(conversation.id, mode, { body, nextStep });
    }, 400);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, nextStep, conversation.id, mode]);
  /* Autosave the ATTACHMENTS immediately on add/remove — attaching is a
     deliberate act, so a just-attached file can't be lost in a crash before a
     debounce, and text keystrokes never rewrite the blob record. */
  useEffect(() => {
    if (isDemoConv || skipSaveRef.current) return;
    drafts.saveAttachments(conversation.id, mode, pendingAtts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAtts, conversation.id, mode]);

  /* When a held send for THIS conversation is cancelled from the global strip
     while its composer is open, the provider parks the full draft (incl.
     attachments) into the drafts store but can't reach into this live composer.
     Catch the pending → cleared edge and pull the parked draft back in. A fired
     send clears the draft first, so this never re-fills after a real send. */
  const bodyEmptyRef = useRef(true);
  bodyEmptyRef.current = !body.trim() && pendingAtts.length === 0;
  const hadPendingRef = useRef(Boolean(pending));
  useEffect(() => {
    const has = Boolean(pending);
    const had = hadPendingRef.current;
    hadPendingRef.current = has;
    if (!had || has) return; /* only on the set → cleared edge */
    if (!bodyEmptyRef.current) return;
    const d = drafts.getDraft(conversation.id, "client");
    if (d) {
      setMode("client");
      setBody(d.body);
      setPendingAtts(d.attachments);
      setNextStep(d.nextStep);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, conversation.id]);

  /* First IndexedDB load completes after the synchronous first paint — fill in
     this chat's follow-up step (and attachments) that weren't in memory yet,
     but only if the operator hasn't already started staging something. Never
     touches the body, so a reply typed before hydration is never clobbered.
     The follow-up step is restored whenever a draft exists — INCLUDING a
     text-only one with no attachments — so a reloaded draft sends with the chase
     the operator actually picked ("Chase 1d" / "No follow-up"), not the wait_5d
     default the picker resets to on load. */
  useEffect(() => {
    if (!drafts.hydrated || isDemoConv) return;
    if (pendingAtts.length > 0) return;
    const d = drafts.getDraft(conversation.id, mode);
    if (d) {
      if (d.attachments.length > 0) setPendingAtts(d.attachments);
      setNextStep(d.nextStep);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.hydrated]);

  /* Durability for a held send (crash backstop + tab-close flush) now lives in
     the PendingSend provider, keyed per conversation — not here. The composer
     only autosaves the unsent DRAFT (above); once a send is queued it's the
     provider's responsibility. */

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /* Live snapshot of "is a reply in progress" for the imperative restoreDraft:
     its handle is memoised with [] deps, so reading `body`/`pendingAtts`
     directly would go stale. Updated after every commit — a user's Cancel
     click always happens post-commit, so this is current when it's read. */
  const composerHasContentRef = useRef(false);
  useEffect(() => {
    composerHasContentRef.current = body.trim().length > 0 || pendingAtts.length > 0;
  }, [body, pendingAtts]);
  /* Compose-time attachments — embedded on the message (data-URI on
     Attachment.url) so they ride the message Supabase mirror and
     survive reload with no separate store / bucket. Locked 2026-05-18
     (Ben: embed-on-message). Images are downscaled; total payload is
     capped so the message row stays sane. */
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ATT_MAX_BYTES = 4_000_000; /* per-file cap after downscale */
  /* Aggregate guards so paste / drag-drop can't bloat one message row:
     attachments embed as data-URI ON the message (locked 2026-05-18), so a
     fat batch would blow the Supabase mirror. Cap count + total payload. */
  const ATT_MAX_COUNT = 25; /* files per reply */
  const ATT_MAX_TOTAL_BYTES = 25_000_000; /* ~25MB total staged per reply */

  /* Drag-over state for the drop overlay. A depth counter survives the
     dragenter/dragleave churn that fires as the cursor crosses child nodes. */
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  /* Window-level drag guard, active while the composer is mounted.
     (1) Stray-drop protection: a file dropped anywhere OUTSIDE the composer
     would make the browser navigate to the file and dump the operator out of
     the app mid-draft — preventDefault on window dragover+drop makes a missed
     drop harmless. The composer's own onDrop runs first (deeper target) and
     stages the files before the window handler sees the same event.
     (2) Stuck-overlay reset: a drag that ends without a container dragleave
     (dropped elsewhere, or Escape-cancelled) never fires the handlers that
     clear dragActive — reset on window drop + dragend. */
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types || []).includes("Files");
    const onWindowDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onWindowDrop = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
    };
    const onWindowDragEnd = () => {
      dragDepthRef.current = 0;
      setDragActive(false);
    };
    window.addEventListener("dragover", onWindowDragOver);
    window.addEventListener("drop", onWindowDrop);
    window.addEventListener("dragend", onWindowDragEnd);
    return () => {
      window.removeEventListener("dragover", onWindowDragOver);
      window.removeEventListener("drop", onWindowDrop);
      window.removeEventListener("dragend", onWindowDragEnd);
    };
  }, []);

  /* Some OSes hand paste/drop a File with an empty `type` — infer it from the
     extension so a dropped .jpg/.pdf still downscales + previews correctly
     (without this, blank-MIME files fall through to a generic "other"). */
  const inferMimeFromName = (name: string): string => {
    const n = name.toLowerCase();
    if (/\.jpe?g$/.test(n)) return "image/jpeg";
    if (n.endsWith(".png")) return "image/png";
    if (n.endsWith(".gif")) return "image/gif";
    if (n.endsWith(".webp")) return "image/webp";
    if (/\.hei[cf]$/.test(n)) return "image/heic";
    if (n.endsWith(".bmp")) return "image/bmp";
    if (/\.tiff?$/.test(n)) return "image/tiff";
    if (n.endsWith(".pdf")) return "application/pdf";
    return "";
  };

  const fileToAttachment = (file: File): Promise<Attachment | null> =>
    new Promise<Attachment | null>((resolve) => {
      /* Trust the declared MIME only when it's a supported type; otherwise
         (blank OR generic like application/octet-stream) prefer what the
         extension says — a photo.jpg from a zip/FTP client must still hit
         the image downscale path, a cert.pdf must still preview as a PDF. */
      const declared = (file.type || "").toLowerCase();
      const declaredSupported =
        declared.startsWith("image/") || declared === "application/pdf";
      const effType = declaredSupported
        ? declared
        : inferMimeFromName(file.name) || declared;
      const isImage = effType.startsWith("image/");
      const finish = (rawUrl: string, mime: string, bytes: number) => {
        /* A blank-MIME file reads as data:application/octet-stream;… — re-tag
           the data-URL prefix with the effective MIME so downstream previews
           (PDF iframe, img) treat it as what it really is. */
        const url =
          mime && rawUrl.startsWith("data:")
            ? rawUrl.replace(/^data:[^;,]*/, `data:${mime}`)
            : rawUrl;
        if (bytes > ATT_MAX_BYTES) {
          toast.show(
            `${file.name} is too large to attach (max ~4MB per file)`,
            "warn",
          );
          resolve(null);
          return;
        }
        const type: AttachmentType = isImage
          ? "image"
          : effType === "application/pdf"
            ? "pdf"
            : "other";
        resolve({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          type,
          fileName: file.name,
          mimeType: mime,
          sizeBytes: bytes,
          url,
          createdAt: new Date().toISOString(),
        });
      };
      const reader = new FileReader();
      reader.onerror = () => {
        toast.show(`Couldn't read ${file.name}`, "warn");
        resolve(null);
      };
      if (isImage) {
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const max = 1200;
            const scale = Math.min(1, max / Math.max(img.width, img.height));
            const w = Math.round(img.width * scale);
            const h = Math.round(img.height * scale);
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              finish(String(reader.result), effType, file.size);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const out = canvas.toDataURL("image/jpeg", 0.8);
            finish(out, "image/jpeg", Math.round((out.length * 3) / 4));
          };
          img.onerror = () => finish(String(reader.result), effType, file.size);
          img.src = String(reader.result);
        };
      } else {
        reader.onload = () =>
          finish(String(reader.result), effType, file.size);
      }
      reader.readAsDataURL(file);
    });

  /* Accept-all EXCEPT two families. The per-file + per-reply size caps are the
     real guard, so we don't keep a positive allow-list — photos, PDFs, Office
     docs (Excel / Word / PowerPoint / CSV), text, archives, etc. all ride.
     Excluded:
       • video — too big for the embed-on-message model; rides the large-file
         storage path that the delivery work adds (kept out until then).
       • executables / scripts — email + WhatsApp bounce them and they're a
         security risk; never attach. */
  const isAttachableType = (file: File): boolean => {
    const t = (file.type || "").toLowerCase();
    const n = (file.name || "").toLowerCase();
    if (t.startsWith("video/") || VIDEO_EXT.test(n)) return false;
    if (EXECUTABLE_EXT.test(n)) return false;
    return true;
  };
  const blockedReason = (file: File): "video" | "program" => {
    const t = (file.type || "").toLowerCase();
    const n = (file.name || "").toLowerCase();
    return t.startsWith("video/") || VIDEO_EXT.test(n) ? "video" : "program";
  };

  /* The ONE intake path for every source — picker, paste, drag-drop. Filters
     to photos/PDFs, enforces the per-reply count + total-size caps, downscales
     via fileToAttachment, and stages what fits. Honest toast on every skip. */
  const addFiles = async (incoming: File[]) => {
    if (incoming.length === 0) return;
    /* Pin the batch to the (conversation, tab) it was dropped into. */
    const target = `${conversation.id}::${mode}`;

    const accepted = incoming.filter(isAttachableType);
    const rejected = incoming.filter((f) => !isAttachableType(f));
    if (rejected.length > 0) {
      const vids = rejected.filter((f) => blockedReason(f) === "video").length;
      const progs = rejected.length - vids;
      const parts: string[] = [];
      if (vids > 0) parts.push(`${vids} video${vids > 1 ? "s" : ""} (coming with the delivery update)`);
      if (progs > 0) parts.push(`${progs} program file${progs > 1 ? "s" : ""}`);
      toast.show(`Can't attach ${parts.join(" and ")} — skipped`, "warn");
    }
    if (accepted.length === 0) return;

    /* Never convert more than the per-reply cap (downscaling is the costly
       step). Real admission happens after, against the CURRENT staged list. */
    const toConvert = accepted.slice(0, ATT_MAX_COUNT);
    markConverting(1);
    let converted: Attachment[];
    try {
      const results = await Promise.all(toConvert.map((f) => fileToAttachment(f)));
      converted = results.filter((a): a is Attachment => a !== null);
    } finally {
      markConverting(-1);
    }
    if (converted.length === 0) return;

    /* The operator may have moved on while files were converting — never
       stage a batch into a different conversation or tab than it was
       dropped into. Drop it with an honest toast instead. */
    if (composerTargetRef.current !== target) {
      toast.show(
        "Files weren't attached — you switched conversations while they were processing. Drop them again here if this is the right chat.",
        "warn",
      );
      return;
    }

    /* Admit against pendingAttsRef (always the latest committed list) rather
       than the closure snapshot, so two batches fired back-to-back — e.g. a
       paste while a big drop is still downscaling — can't each read a stale
       count/total and slip past the caps. */
    const current = pendingAttsRef.current;
    const slotsLeft = Math.max(0, ATT_MAX_COUNT - current.length);
    let total = current.reduce((sum, a) => sum + a.sizeBytes, 0);
    const admitted: Attachment[] = [];
    let skippedSize = 0;
    for (const a of converted) {
      if (admitted.length >= slotsLeft) continue; // count cap reached
      if (total + a.sizeBytes > ATT_MAX_TOTAL_BYTES) {
        skippedSize += 1;
        continue;
      }
      total += a.sizeBytes;
      admitted.push(a);
    }
    /* Count-cap skips = files sliced off before conversion + converted files
       that didn't fit the remaining slots (conversion failures self-toast). */
    const skippedCount =
      accepted.length - toConvert.length +
      (converted.length - admitted.length - skippedSize);

    if (admitted.length > 0) {
      /* Sync the ref immediately so a follow-up batch sees these as staged
         before React commits the state update. */
      pendingAttsRef.current = [...current, ...admitted];
      setPendingAtts((prev) => [...prev, ...admitted]);
    }
    if (skippedCount > 0) {
      toast.show(
        slotsLeft === 0
          ? `Already at the ${ATT_MAX_COUNT}-file limit for this reply — remove one first`
          : `Up to ${ATT_MAX_COUNT} files per reply — kept ${admitted.length}, skipped ${skippedCount}`,
        "warn",
      );
    }
    if (skippedSize > 0) {
      toast.show(
        `Attachments are capped at ~25MB per reply — skipped ${skippedSize} file${skippedSize > 1 ? "s" : ""}`,
        "warn",
      );
    }
  };

  const handleFilesPicked = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await addFiles(Array.from(files));
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  /* Paste — only hijack when the clipboard carries files / a screenshot;
     plain text + HTML fall through to the default textarea paste. Attached
     to the composer ROOT (paste bubbles up from whichever child has focus),
     so ⌘V works right after clicking a chip / button too, not only with the
     cursor parked inside the textarea. */
  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const files: File[] = [];
    if (dt.files && dt.files.length > 0) {
      files.push(...Array.from(dt.files));
    } else if (dt.items && dt.items.length > 0) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    /* A pasted screenshot has no real filename ("image.png") — synthesize a
       unique one so the chip + outbound message carry a sensible name. Index
       suffix keeps names distinct when one ⌘V carries several images. */
    const named = files.map((f, i) => {
      if (f.name && f.name !== "image.png") return f;
      const ext = (f.type.split("/")[1] || "png").toLowerCase();
      const suffix = files.length > 1 ? `-${i + 1}` : "";
      return new File([f], `pasted-image-${Date.now()}${suffix}.${ext}`, {
        type: f.type,
      });
    });
    void addFiles(named);
  };

  /* Drag-drop onto the whole composer card. The depth counter keeps the
     overlay stable while the cursor crosses child nodes. Only react to a
     drag that actually carries files (not text selections). */
  const dragHasFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes("Files");
  const handleDragEnter = (e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };
  const handleDragOver = (e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) void addFiles(files);
  };

  const [activeSlash, setActiveSlash] = useState<SlashCommand>(null);
  const [slashQuery, setSlashQuery] = useState("");
  /* "+ Insert" menu — the one toolbar entry point to the slash palettes. */
  const [insertOpen, setInsertOpen] = useState(false);
  const openSlashFromInsert = (cmd: Exclude<SlashCommand, null>) => {
    setBody((prev) => (prev ? prev + `\n/${cmd} ` : `/${cmd} `));
    setActiveSlash(cmd);
    setSlashQuery(cmd);
    setInsertOpen(false);
  };
  /* Escape closes the Insert menu — parity with the slash palette (the
     backdrop only offers a mouse exit; keyboard users need one too). */
  useEffect(() => {
    if (!insertOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInsertOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [insertOpen]);
  /* Next-step intent (declared above with the composer draft state) — set at
     send-time, applied by the parent after the message is created. The picker is
     only shown in Client mode — internal Team notes don't advance the
     ball-in-court state. 2026-04-22. */
  const [nextStepOpen, setNextStepOpen] = useState(false);
  /* Close every composer popup whenever its anchor leaves the screen — mode
     flips, a countdown replaces the split button, or the operator switches
     CONVERSATION (this one ReplyBox instance is reused across all of them; a
     popup left open in chat A would float over chat B's fresh composer and
     silently write B's state — gap sweep 2026-07-05). */
  useEffect(() => {
    setNextStepOpen(false);
    setInsertOpen(false);
    setSmartOpen(false);
    setSmartParamChip(null);
    setAddressMenuOpen(false);
    setScheduleOpen(false);
    setScheduleCustom("");
  }, [mode, pending, conversation.id]);
  const nextStepMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!nextStepOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!nextStepMenuRef.current?.contains(e.target as Node)) {
        setNextStepOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [nextStepOpen]);

  /* ─── Send later — the schedule picker behind the split button's ▾ ───
     One extra row in the existing send-options menu (never a new toolbar
     control — calm composer). Picking a time SCHEDULES the current draft:
     the panel plans it and parks it on the send queue for that moment; the
     thread's Scheduled strip carries Send now / Change time / Cancel until
     it goes. Email + WhatsApp only. */
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleCustom, setScheduleCustom] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const scheduleMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scheduleOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!scheduleMenuRef.current?.contains(e.target as Node)) {
        setScheduleOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [scheduleOpen]);

  /* Auto-resize textarea */
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
  }, [body]);

  /* Focus textarea when mode changes */
  useEffect(() => {
    textareaRef.current?.focus();
  }, [mode]);

  /* ─── Model D — auto-expand shorthand into the ghost ───
     The heart of D: type tiny shorthand ("ok wed 3pm") and, after a short
     pause, the AI expansion ghosts in below — no button. Debounced so it
     never fires mid-keystroke; gated to shorthand so a real typed reply is
     left alone; deduped so the same text doesn't re-expand on every render. */
  const lastAutoExpandedRef = useRef("");
  /* Keep the latest onDraftRequest in a ref so the debounce effect below
     doesn't re-run (and reset its 800ms timer) every time the parent hands
     down a fresh callback on re-render — that was silently stopping the
     auto-expand from ever firing. */
  const onDraftRequestRef = useRef(onDraftRequest);
  useEffect(() => {
    onDraftRequestRef.current = onDraftRequest;
  }, [onDraftRequest]);
  useEffect(() => {
    if (mode !== "client" || !onDraftRequestRef.current) return;
    const t = body.trim();
    if (!t) {
      lastAutoExpandedRef.current = "";
      return;
    }
    if (!isShorthand(body)) return;
    if (t === lastAutoExpandedRef.current) return;
    const handle = window.setTimeout(() => {
      lastAutoExpandedRef.current = t;
      onDraftRequestRef.current?.({
        chipId: "freeform",
        intent: `Expand "${t}" into a full polite reply`,
        freeformText: t,
      });
    }, 800);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, mode]);

  /* Imperative handle — parent calls loadDraft(text) when the seller
     hits "Edit" on an AI draft. Fills the composer, switches to client
     mode (drafts are client-facing), and focuses the textarea. */
  useImperativeHandle(
    ref,
    () => ({
      loadDraft: (text: string) => {
        setMode("client");
        setBody(text);
        setActiveSlash(null);
        setSlashQuery("");
        /* Defer focus to after the mode/body setState flush so the
           textarea exists and the caret lands at the end. */
        setTimeout(() => {
          const ta = textareaRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(ta.value.length, ta.value.length);
          }
        }, 0);
      },
      restoreDraft: (draft: { body: string; attachments: Attachment[] }): RestoreOutcome => {
        const d = draftsRef.current;
        const convId = convIdRef.current;
        if (modeRef.current !== "client") {
          /* Restoring while the composer is in TEAM-note mode. Do NOT setBody
             here: flipping mode to "client" fires the [conversation.id, mode]
             reseed effect, whose cleanup would flush the just-restored text into
             the TEAM draft and then reseed the composer from the empty client
             draft — losing the reply AND polluting the note. Instead MERGE into
             the client DRAFT STORE, then switch mode: the reseed hydrates the
             composer FROM that draft. */
          const existing = d.getDraft(convId, "client");
          const had = Boolean(existing && (existing.body.trim() || existing.attachments.length));
          const base = existing ? existing.body.replace(/\s+$/, "") : "";
          d.saveDraft(convId, "client", {
            body: had && base ? `${base}\n\n${draft.body}` : draft.body,
            attachments: existing ? [...existing.attachments, ...draft.attachments] : draft.attachments,
            nextStep: existing?.nextStep ?? "wait_5d",
          });
          setMode("client");
          setActiveSlash(null);
          setSlashQuery("");
          setTimeout(() => {
            const ta = textareaRef.current;
            if (ta) {
              ta.focus();
              ta.setSelectionRange(ta.value.length, ta.value.length);
            }
          }, 0);
          return had ? "merged" : "restored";
        }
        /* Already in client mode — operate on the LIVE composer. */
        const hadContent = composerHasContentRef.current;
        if (hadContent) {
          /* #3 — a reply is already being typed: NEVER overwrite it. Append the
             cancelled send's text below the current draft and keep both sets of
             files, so neither what the operator wrote nor the scheduled text is
             lost. (The old code unconditionally setBody/setPendingAtts over the
             live composer, then autosave persisted the clobber — unrecoverable.) */
          setBody((prev) => {
            const base = prev.replace(/\s+$/, "");
            return base ? `${base}\n\n${draft.body}` : draft.body;
          });
          if (draft.attachments.length) {
            setPendingAtts((prev) => [...prev, ...draft.attachments]);
          }
        } else {
          setBody(draft.body);
          setPendingAtts(draft.attachments);
        }
        /* Reflect the new content synchronously so a SECOND cancel in the same
           commit window merges instead of overwriting (the post-commit effect
           that refreshes this ref hasn't run yet). */
        composerHasContentRef.current = true;
        setActiveSlash(null);
        setSlashQuery("");
        setTimeout(() => {
          const ta = textareaRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(ta.value.length, ta.value.length);
          }
        }, 0);
        return hadContent ? "merged" : "restored";
      },
      startTeamComment: () => {
        setMode("team");
        setActiveSlash(null);
        setSlashQuery("");
        setTimeout(() => textareaRef.current?.focus(), 0);
      },
      startClientReply: () => {
        setMode("client");
        setActiveSlash(null);
        setSlashQuery("");
        setTimeout(() => textareaRef.current?.focus(), 0);
      },
      insertSnippet: (text: string) => {
        const append = (prev: string) => {
          const t = prev.trimEnd();
          return t ? `${t}\n${text}` : text;
        };
        if (modeRef.current === "client") {
          /* Already on the client reply — append to the live body directly. */
          setBody(append);
        } else {
          /* In team-note mode: switching modes re-hydrates the body from the
             client draft, so a synchronous append would land on the TEAM body
             (polluting the note) and then be discarded when the client draft
             loads. Switch first, then append once the client draft has hydrated
             (macrotask runs after the mode-change effect's re-seed). */
          setMode("client");
          setTimeout(() => setBody(append), 0);
        }
        setActiveSlash(null);
        setSlashQuery("");
        setTimeout(() => {
          const ta = textareaRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(ta.value.length, ta.value.length);
          }
        }, 0);
      },
    }),
    [],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    /* Cmd/Ctrl + Enter to send */
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSend();
      return;
    }
    /* Tab takes the pending ghost draft into the composer (Model B) — only
       when the operator hasn't started typing their own reply, so it never
       steals a real keystroke. */
    if (pendingDraftBody && (!body.trim() || isShorthand(body)) && e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      onEditDraft?.();
      return;
    }
    /* Escape closes slash palette */
    if (e.key === "Escape" && activeSlash) {
      e.preventDefault();
      setActiveSlash(null);
      setSlashQuery("");
      return;
    }
  };

  const handleChange = (v: string) => {
    setBody(v);
    /* Detect slash command at start of line */
    const lines = v.split("\n");
    const last = lines[lines.length - 1];
    if (last.startsWith("/") && !last.includes(" ")) {
      const query = last.slice(1);
      const match = SLASH_ITEMS.find((i) => i.cmd?.startsWith(query));
      if (match) {
        setActiveSlash(match.cmd);
        setSlashQuery(query);
      } else {
        setActiveSlash(null);
      }
    } else if (activeSlash && !last.startsWith("/")) {
      setActiveSlash(null);
    }
  };

  const handleSend = () => {
    /* Close an open After-send listbox on ANY send attempt — Send now sits
       INSIDE the listbox's outside-click ref (split button), so a click on
       it no longer counts as "outside", and a stale open state would make
       the listbox pop back open uninvited when the countdown resolves and
       the split button remounts (review gate 2026-07-05). */
    setNextStepOpen(false);
    if (pending) return; /* a send is already counting down for this conversation */
    if (convertingRef.current > 0) {
      /* A paste/drop batch is still downscaling — sending now would ship the
         text WITHOUT the files (they'd stage into the next empty draft). */
      toast.show("Attaching files… one second, then send", "warn");
      return;
    }
    if (!body.trim() && pendingAtts.length === 0) {
      toast.show("Type a message or attach a file first", "warn");
      return;
    }
    if (mode === "client") {
      if (!whatsappWindowOpen && conversation.primaryChannel === "whatsapp") {
        if (whatsappOfficial) {
          /* Official WhatsApp Business: Meta enforces the 24h window —
             a free-text send outside it is rejected at their end.
             Hard block + steer to an approved template so it doesn't
             fail silently after the operator thinks it sent. */
          toast.show(
            "24h window closed. On an official business number you must send a pre-approved template (/template) until the client messages again.",
            "warn",
          );
          return;
        }
        /* Linked phone (QR-paired): Meta's 24h rule does NOT apply — the
           message delivers like typing on the phone. No block and no
           24h heads-up (that framing is for official numbers only). */
      }
    }

    const outBody = body.trim();
    const outAtts = pendingAtts;
    const outNext = nextStep;

    if (mode === "client") {
      /* Hand the send to the conversation panel, which preflights the channel
         handle, applies any auto-translate, and hands it to the PendingSend
         provider — held behind the countdown for THIS conversation, or fired
         now if the operator's delay is Off. A `false` return means preflight
         blocked it (e.g. no email on file) → leave the composer untouched so
         nothing is lost. */
      const accepted = onSendClient({
        body: outBody,
        channel: conversation.primaryChannel,
        sellerLineId: conversation.sellerLineId,
        attachments: outAtts.length ? outAtts : undefined,
        nextStep: outNext,
      });
      if (accepted === false) return;
    } else {
      /* Team notes don't move ball-in-court state — force `none`. They post
         instantly, no undo window. */
      onSendInternal({
        body: outBody,
        attachments: outAtts.length ? outAtts : undefined,
        nextStep: "none",
        addressedToUserId,
        inReplyToMessageId: replyingTo?.id,
      });
    }

    /* Accepted — free the composer + clear the saved draft. If the operator
       Undoes during the window the provider parks body + attachments back into
       the drafts store and the composer pulls them in. */
    clearComposerAfterAccept();
  };

  /** Shared post-accept reset — the immediate send and the scheduled send
      free the composer identically. */
  const clearComposerAfterAccept = () => {
    setBody("");
    setPendingAtts([]);
    setAddressedToUserId(undefined);
    drafts.clearDraft(conversation.id, mode);
    setActiveSlash(null);
    setNextStep("wait_5d");
  };

  /* Send later — schedule the current draft for `sendAtIso`. Same guards as
     handleSend, then hands off to the panel WITH sendAt: the panel plans +
     parks it on the send queue (no visible message until it really goes).
     Async — only clears the composer on a confirmed ok, so a failed
     schedule can never eat the text. Deliberately NO WhatsApp hard-block
     here even when the 24h window is closed now: the window may reopen
     before the chosen time (client writes again); the picker showed the
     heads-up, and a real failure surfaces honestly in the strip + queue. */
  const submitSchedule = (sendAtIso: string) => {
    if (pending) return;
    if (scheduling) return;
    if (convertingRef.current > 0) {
      toast.show("Attaching files… one second, then schedule", "warn");
      return;
    }
    if (!body.trim() && pendingAtts.length === 0) {
      toast.show("Type a message or attach a file first", "warn");
      return;
    }
    if (mode !== "client") return; // team notes post instantly, never scheduled

    const outBody = body.trim();
    const outAtts = pendingAtts;
    const outNext = nextStep;
    setScheduling(true);
    void (async () => {
      try {
        const accepted = await onSendClient({
          body: outBody,
          channel: conversation.primaryChannel,
          sellerLineId: conversation.sellerLineId,
          attachments: outAtts.length ? outAtts : undefined,
          nextStep: outNext,
          sendAt: sendAtIso,
        });
        if (accepted !== false) {
          setScheduleOpen(false);
          setScheduleCustom("");
          clearComposerAfterAccept();
        }
      } catch (err) {
        /* #13 — a throw before onSendClient resolves (contact resolve /
           planOutbound raising instead of returning ok:false) would otherwise
           be an unhandled rejection: no toast, popover stuck open, composer
           frozen. Surface it and close the picker; the text stays put (we only
           clear on a confirmed accept), so nothing is lost. */
        console.error("[ReplyBox] schedule threw", err);
        toast.show("Couldn't schedule the send — try again.", "warn");
        setScheduleOpen(false);
      } finally {
        setScheduling(false);
      }
    })();
  };

  /* Operator pulled the held send back (in-composer Undo): cancel it and
     restore what they typed so they can keep editing. The provider also writes
     the text back to this conversation's draft, so a global-strip Undo from
     elsewhere reappears here on next open. */
  const undoQueued = () => {
    const restored = pendingSend.cancelSend(conversation.id);
    if (restored) {
      /* cancelSend parked the full draft (incl. attachments) into the drafts
         store; we also restore it straight into the live composer here so the
         operator can keep editing immediately. */
      setMode("client");
      setBody(restored.body);
      setPendingAtts(restored.attachments);
      setNextStep(restored.nextStep);
      setTimeout(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      }, 0);
    }
    toast.show("Send cancelled — back to draft", "info");
  };

  const dismissSlash = () => {
    /* Remove the /query from the end of the body */
    const lines = body.split("\n");
    const last = lines[lines.length - 1];
    if (last.startsWith("/")) {
      lines[lines.length - 1] = "";
      setBody(lines.join("\n"));
    }
    setActiveSlash(null);
    setSlashQuery("");
  };

  const insertText = (text: string) => {
    /* Replace the /slash query with the inserted text */
    const lines = body.split("\n");
    const last = lines[lines.length - 1];
    if (last.startsWith("/")) {
      lines[lines.length - 1] = text;
    } else {
      lines.push(text);
    }
    setBody(lines.join("\n"));
    setActiveSlash(null);
    setSlashQuery("");
    textareaRef.current?.focus();
  };

  /* ─── ✦ Smart Chat (command-menu model) ───
     One ✦ button opens a popover of reply intents + "Expand what I
     typed". The intents cost zero permanent space until the button is
     clicked. Each fires the same onDraftRequest the conversation panel
     turns into the DraftPreviewBanner above the composer. Client mode
     only — internal team notes don't get a voice-clone expansion. */
  type SmartChip = (typeof CANONICAL_CHIPS)[number];
  const [smartOpen, setSmartOpen] = useState(false);
  const [smartParamChip, setSmartParamChip] = useState<SmartChip | null>(null);
  const [smartParamValue, setSmartParamValue] = useState("");
  /* Suggested intents for the latest inbound — highlighted (not isolated)
     inside the menu so the smart ranking survives without a permanent
     strip. */
  const smartRankedIds = useMemo(
    () => rankChipsForInbound(latestInboundKind, latestInboundConfidence),
    [latestInboundKind, latestInboundConfidence],
  );
  const fireSmartDraft = (req: ShortComposerDraftRequest) => {
    const outcome = onDraftRequest?.(req);
    setSmartOpen(false);
    setSmartParamChip(null);
    setSmartParamValue("");
    return outcome;
  };
  const handleSmartChip = (chip: SmartChip) => {
    if (chip.param === "none") {
      fireSmartDraft({ chipId: chip.id, intent: chip.intent });
      return;
    }
    /* Parameterized chips (date / price / stone / photo) swap the grid
       for a focused mini-form before firing. */
    setSmartParamChip(chip);
    setSmartParamValue("");
  };
  const handleSmartParamSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!smartParamChip) return;
    const trimmed = smartParamValue.trim();
    if (!trimmed) return;
    fireSmartDraft({
      chipId: smartParamChip.id,
      intent: smartParamChip.intent,
      param: { kind: smartParamChip.param, value: trimmed },
    });
  };
  const handleExpandTyped = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    /* Remember which composer we fired from — the expansion is a real multi-second
       fetch, and the operator may switch conversation (or keep typing) before it
       resolves. */
    const target = composerTargetRef.current;
    const ok = await fireSmartDraft({
      chipId: "freeform",
      intent: `Expand "${trimmed}" into a full polite reply`,
      freeformText: trimmed,
    });
    /* Clear the shorthand ONLY when the expansion succeeded AND the composer is
       STILL pointed at the same conversation/mode AND still holds exactly that
       shorthand. Without the target+text guard, a switch (or extra typing)
       during the await would make setBody("") wipe the OTHER conversation's
       reply — and the autosave then deletes its stored draft too. A failed
       expansion returns false and keeps the text. Stamping lastAutoExpandedRef
       stops the 800ms auto-expand re-firing the same text. */
    if (ok && composerTargetRef.current === target && bodyRef.current.trim() === trimmed) {
      lastAutoExpandedRef.current = trimmed;
      setBody("");
    }
  };

  /* While a client send is counting down we no longer replace the whole
     composer — the conversation stays in view and the held send shows as an
     on-button countdown in the action bar (Send → "↶ Undo · Ns" + "Send now").
     See the action-bar Send slot below. */

  return (
    <div
      className={`shrink-0 border-t border-gray-200 bg-white relative ${
        dragActive ? "ring-2 ring-inset ring-[#B8D6F5]" : ""
      }`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPaste={handlePaste}
    >
      {/* Drop overlay — covers the composer while files are dragged over it.
          pointer-events-none so the drop lands on the container, not here. */}
      {dragActive && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#0A84FF]/10 border-2 border-dashed border-[#0A84FF] pointer-events-none">
          <div className="flex items-center gap-2 text-[12px] font-medium text-white bg-[#0A84FF] px-3 py-1.5 rounded-md shadow-sm">
            <span aria-hidden="true">📎</span>
            Drop files to attach
          </div>
        </div>
      )}
      {/* Mode toggle */}
      <div className="flex items-center gap-0 px-2 pt-2 pb-1">
        <button
          onClick={() => setMode("client")}
          className={`px-3 py-1 rounded-t-md text-[10px] font-bold uppercase tracking-wider transition-colors ${
            mode === "client"
              ? "bg-[#0A84FF] text-white"
              : "bg-gray-100 text-gray-500 hover:bg-gray-200"
          }`}
        >
          Client
        </button>
        <button
          onClick={() => setMode("team")}
          className={`px-3 py-1 rounded-t-md text-[10px] font-bold uppercase tracking-wider transition-colors ${
            mode === "team"
              ? "bg-amber-500 text-white"
              : "bg-gray-100 text-gray-500 hover:bg-gray-200"
          }`}
        >
          Team note
        </button>
        {mode === "team" && (
          <div className="relative ml-2">
            <button
              type="button"
              onClick={() => setAddressMenuOpen((o) => !o)}
              className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border transition-colors ${
                addressee
                  ? "bg-amber-50 text-amber-700 border-amber-200"
                  : "bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100"
              }`}
              title="Address this note to a teammate — notifies them; does not reassign the conversation"
            >
              <span aria-hidden="true">→</span>
              {addressee ? addressee.name : "Address to…"}
              {addressee && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAddressedToUserId(undefined);
                  }}
                  className="ml-0.5 text-amber-500 hover:text-amber-700"
                  aria-label="Clear addressee"
                >
                  ✕
                </span>
              )}
            </button>
            {addressMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setAddressMenuOpen(false)}
                  aria-hidden="true"
                />
                <div className="absolute left-0 bottom-full mb-1 z-20 w-44 max-h-56 overflow-y-auto rounded-md border border-gray-200 bg-white shadow-lg py-1">
                  {addressCandidates.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setAddressedToUserId(u.id);
                        setAddressMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] hover:bg-gray-50"
                    >
                      <UserAvatar
                        id={u.id}
                        initials={u.initials}
                        color={u.avatarColor}
                        name={u.name}
                        size="xs"
                        px={16}
                      />
                      <span className="flex-1 min-w-0 truncate text-gray-700">{u.name}</span>
                      {addressedToUserId === u.id && (
                        <span className="text-amber-600 text-[10px]">✓</span>
                      )}
                    </button>
                  ))}
                  {addressCandidates.length === 0 && (
                    <div className="px-2.5 py-1.5 text-[11px] text-gray-400">No teammates</div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
        <div className="flex-1" />
        {/* Status chip ONLY when something actually limits sending (calm
            composer, 2026-07-05): official WhatsApp number outside the 24h
            window → amber "Template only". The old green "24h window open"
            and gray "Linked phone · message anytime" chips said "nothing is
            wrong" in permanent ink — silence means free to type now. */}
        {mode === "client" &&
          conversation.primaryChannel === "whatsapp" &&
          whatsappOfficial &&
          !whatsappWindowOpen && (
            <span
              title="Official business number — outside the 24h window only approved templates can be sent until the client messages again"
              className="text-[9px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200"
            >
              Template only
            </span>
          )}
      </div>

      {/* Slash command palette */}
      {activeSlash && (
        <SlashPalette
          activeSlash={activeSlash}
          query={slashQuery}
          conversation={conversation}
          dealId={dealId}
          onInsert={insertText}
          onClose={dismissSlash}
        />
      )}

      {/* Quote/anchor strip — pins the specific message the operator picked.
          CLIENT mode (↩ Reply): the message being answered, violet, sent as
          inReplyToMessageId. TEAM mode (Comment on this): the client line
          being commented on, amber, rides the note as its `re:` anchor. */}
      {replyingTo && (
        <div
          className={`mx-2 mb-1 flex items-stretch gap-2 rounded-md border overflow-hidden ${
            mode === "team"
              ? "border-amber-200 bg-amber-50"
              : "border-blue-200 bg-blue-50"
          }`}
        >
          <span
            className={`w-[3px] shrink-0 ${mode === "team" ? "bg-amber-400" : "bg-blue-400"}`}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 py-1.5">
            <div
              className={`flex items-center gap-1 text-[10px] font-semibold ${
                mode === "team" ? "text-amber-700" : "text-blue-700"
              }`}
            >
              <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 4L3 8l4 4" />
                <path d="M3 8h7a4 4 0 0 1 4 4v1" />
              </svg>
              {mode === "team" ? "Commenting on" : "Replying to"}{" "}
              {replyingTo.direction === "out"
                ? "your message"
                : ((store.contacts.find(
                    (c) =>
                      (c as { id: number }).id ===
                      (replyingTo.fromContactId ?? conversation.contactId),
                  ) as { name?: string } | undefined)?.name ??
                  "this message")}
              <span
                className={`uppercase tracking-wider ${mode === "team" ? "text-amber-400" : "text-gray-400"}`}
              >
                · {replyingTo.channel === "whatsapp" ? "WhatsApp" : replyingTo.channel === "email" ? "Email" : replyingTo.channel}
              </span>
            </div>
            <div className="text-[11px] text-gray-500 truncate">
              {(replyingTo.body ?? "").replace(/\s+/g, " ").trim().slice(0, 100) || "(no text)"}
            </div>
          </div>
          {onCancelReply && (
            <button
              type="button"
              onClick={onCancelReply}
              className="shrink-0 px-2 text-gray-400 hover:text-gray-700"
              title="Cancel reply"
              aria-label="Cancel reply"
            >
              ×
            </button>
          )}
        </div>
      )}

      {/* The "They asked" strip that used to sit here dissolved into the
          Copilot rail's To-answer checklist (copilot-adaptive-panel
          decision 6) — one list, one render. The composer now carries
          only the "n of m answered" counter next to Send, which opens
          the SAME checklist as a popover for narrow screens / glances. */}

      {/* Textarea */}
      <div
        className={`mx-2 mb-2 border rounded-lg ${
          mode === "client"
            ? "border-blue-300"
            : "border-amber-300 bg-amber-50/30"
        }`}
      >
        <textarea
          ref={textareaRef}
          value={body}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          placeholder={
            mode === "client"
              ? `Reply to ${counterpartyFirstName ?? "client"}…  / for tools`
              : "Write internal note…  / for tools"
          }
          className="w-full px-3 py-2 bg-transparent text-[13px] outline-none resize-none leading-relaxed text-gray-800 placeholder-gray-400"
        />
        {/* Pending attachments — staged before send, removable. */}
        {pendingAtts.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap px-2 pb-1.5">
            {pendingAtts.map((a) => (
              <span
                key={a.id}
                className="inline-flex items-center gap-1 text-[10px] text-gray-600 border border-gray-200 bg-gray-50 rounded pl-1 pr-0.5 py-0.5 max-w-[180px]"
                title={`${a.fileName} · ${Math.round(a.sizeBytes / 1024)} KB`}
              >
                {a.type === "image" ? (
                  <img
                    src={a.url}
                    alt=""
                    className="w-5 h-5 rounded object-cover shrink-0"
                  />
                ) : (
                  <span className="shrink-0" aria-hidden="true">
                    {a.type === "pdf" ? "📄" : "📎"}
                  </span>
                )}
                <span className="truncate">{a.fileName}</span>
                <button
                  type="button"
                  onClick={() =>
                    setPendingAtts((prev) => prev.filter((x) => x.id !== a.id))
                  }
                  className="shrink-0 w-4 h-4 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-200"
                  aria-label={`Remove ${a.fileName}`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        {/* In-flight paste/drop conversion — visible hint while images
            downscale; Send politely refuses during this window. */}
        {convertingCount > 0 && (
          <div className="flex items-center gap-1.5 px-3 pb-1.5 text-[10px] text-gray-500">
            <svg className="animate-spin w-3 h-3 shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            Attaching files…
          </div>
        )}
        {/* ─── Model B — pre-written voice-clone draft as an inline ghost ───
            Replaces the old banner above. Sits right below the input: type to
            steer (re-expand via ✦), Tab to take it into the box, or Approve +
            Send. Client mode only. */}
        {mode === "client" && pendingDraftLoading && (
          <div className="px-3 py-2 border-t border-gray-100 bg-gray-50 flex items-center gap-2 text-[11px] text-gray-500">
            <svg className="animate-spin w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            ✦ Writing reply in your voice…
          </div>
        )}
        {/* The Smart Chat suggestion lives INSIDE the one composer — a tinted
            zone below the input, NOT a bordered card (no "composer in a
            composer"). Just a top divider, a faint violet wash, and a left
            accent on the draft text. */}
        {mode === "client" && !pendingDraftLoading && pendingDraftBody && (() => {
          /* The operator is writing their OWN long reply → the ghost shrinks to
             a one-liner so two full replies never stack (existing Model D). */
          const typingOwnReply = !!body.trim() && !isShorthand(body);
          /* Default-collapsed (Ben 2026-06-15): the worker auto-draft opens as a
             one-line "✦ Suggested reply ready" pill instead of the full body.
             Click/Enter reads it; Tab still takes it into the composer. */
          const showCollapsedPill = draftCollapsed && !typingOwnReply;
          return (
          <div className="px-3 py-2 border-t border-gray-100 bg-gray-50">
            <div className={`flex items-center justify-between gap-2 ${showCollapsedPill ? "" : "mb-1.5"}`}>
              {showCollapsedPill ? (
                /* Collapsed pill — whole row is the click target that expands to
                   the full draft. ✕ stays a separate dismiss action. */
                <button
                  type="button"
                  onClick={() => setDraftExpanded(true)}
                  className="flex items-center gap-2 min-w-0 text-left leading-snug group"
                  title="Read the suggested reply"
                  aria-expanded={false}
                >
                  {pendingDraftIsDemo && (
                    <span className="shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 py-px rounded bg-amber-100 text-amber-700 border border-amber-200">Demo</span>
                  )}
                  <span className="shrink-0 text-[11px] font-medium text-blue-700">✦ Suggested reply ready</span>
                  <span className="truncate text-[10px] text-gray-400 group-hover:text-gray-600">click to read · ⇥ Tab to accept</span>
                </button>
              ) : (
                <span className="flex items-center gap-1.5 min-w-0 text-[10px] font-medium text-blue-700 leading-snug">
                  {/* Honest-UI: only badge the draft "Demo" when it actually
                      came from a mock/template model. Real Sonnet drafts (the
                      worker's voice-clone path) are NOT demo — labelling them
                      so was a stale leftover from before that path was wired. */}
                  {pendingDraftIsDemo && (
                    <span className="shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 py-px rounded bg-amber-100 text-amber-700 border border-amber-200">Demo</span>
                  )}
                  <span className="truncate">{pendingDraftLabel ?? "✦ Smart Chat reply — type to steer, or ⇥ Tab to accept"}</span>
                </span>
              )}
              <button
                type="button"
                onClick={onDismissDraft}
                className="shrink-0 text-[11px] text-gray-400 hover:text-gray-600 leading-none"
                aria-label="Dismiss the suggested reply"
              >
                ✕
              </button>
            </div>
            {/* Collapsed → just the pill above. Expanded (or operator-initiated)
                → the full draft (or the "hidden while you write" note) plus the
                accept / edit actions. */}
            {!showCollapsedPill && (
              <>
                {typingOwnReply ? (
                  <div className="text-[11px] text-gray-400 italic border-l-2 border-blue-300 pl-2">
                    Suggested reply hidden while you write your own — Approve + Send to use it instead.
                  </div>
                ) : (
                  <div className="text-[13px] leading-relaxed italic text-gray-400 border-l-2 border-blue-300 pl-2 whitespace-pre-line max-h-40 overflow-y-auto">
                    {pendingDraftBody}
                  </div>
                )}
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={onAcceptDraft}
                    className="px-2.5 py-1 rounded-md bg-[#0A84FF] text-white text-[11px] font-medium hover:bg-[#0071E3] leading-none"
                  >
                    ✓ Approve + Send
                  </button>
                  <button
                    type="button"
                    onClick={onEditDraft}
                    className="text-[11px] text-blue-700 hover:underline leading-none"
                  >
                    ✎ Edit
                  </button>
                  <span className="ml-auto text-[9px] text-gray-400">
                    {typingOwnReply ? "type to steer" : "⇥ Tab to accept · type to steer"}
                  </span>
                </div>
              </>
            )}
          </div>
          );
        })()}
        <div className="flex items-center gap-1.5 px-2 py-1.5 border-t border-gray-100">
          {/* ✦ Smart Chat — one button opens the reply-intent menu +
              "Expand what I typed". Client mode only. Hidden while a draft
              ghost is showing (the ghost IS the Smart Chat surface then) so
              it never sits greyed-out next to the slash chips. */}
          {mode === "client" && onDraftRequest && !draftActive && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setSmartOpen((o) => !o)}
                disabled={draftActive}
                className="px-2 py-0.5 text-[11px] rounded-md border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1 leading-none"
                title={
                  draftActive
                    ? "Finish the draft above first"
                    : "Smart Chat — AI writes the full reply in your voice"
                }
                aria-haspopup="menu"
                aria-expanded={smartOpen}
              >
                ✦ Smart Chat
              </button>
              {smartOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => {
                      setSmartOpen(false);
                      setSmartParamChip(null);
                    }}
                    aria-hidden="true"
                  />
                  <div className="absolute left-0 bottom-full mb-1 z-30 w-[280px] bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden">
                    <div className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-blue-700 border-b border-gray-100 bg-gray-50">
                      ✦ Smart Chat
                    </div>
                    {smartParamChip ? (
                      <form onSubmit={handleSmartParamSubmit} className="p-2.5 space-y-2">
                        <div className="text-[10px] text-blue-700 font-medium">
                          {smartParamChip.emoji} {smartParamChip.label}
                        </div>
                        <input
                          type={
                            smartParamChip.param === "date"
                              ? "date"
                              : smartParamChip.param === "price"
                                ? "number"
                                : "text"
                          }
                          value={smartParamValue}
                          onChange={(e) => setSmartParamValue(e.target.value)}
                          autoFocus
                          placeholder={
                            smartParamChip.param === "date"
                              ? "Pick a date"
                              : smartParamChip.param === "price"
                                ? "Counter price (e.g. 4200)"
                                : smartParamChip.param === "stone"
                                  ? "Stone ID or reference"
                                  : "Photo or cert name"
                          }
                          className="w-full text-[12px] px-2 py-1.5 border border-blue-200 rounded bg-white focus:outline-none focus:border-[#0A84FF]"
                        />
                        <div className="flex items-center gap-1.5">
                          <button
                            type="submit"
                            disabled={!smartParamValue.trim()}
                            className="text-[11px] px-2.5 py-1 rounded-md bg-[#0A84FF] text-white hover:bg-[#0071E3] disabled:opacity-50 disabled:cursor-not-allowed leading-none"
                          >
                            ✦ Draft reply
                          </button>
                          <button
                            type="button"
                            onClick={() => setSmartParamChip(null)}
                            className="text-[11px] px-2 py-1 rounded-md border border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100 leading-none"
                          >
                            Back
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-1 p-2">
                          {CANONICAL_CHIPS.map((chip) => (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => handleSmartChip(chip)}
                              title={chip.aria}
                              className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded border text-[11px] leading-none hover:bg-gray-50 text-gray-700 ${
                                smartRankedIds.includes(chip.id)
                                  ? "border-blue-300 bg-gray-50"
                                  : "border-gray-200"
                              }`}
                            >
                              <span aria-hidden="true">{chip.emoji}</span>
                              <span className="truncate">{chip.label}</span>
                            </button>
                          ))}
                        </div>
                        <div className="border-t border-gray-100" />
                        <button
                          type="button"
                          onClick={handleExpandTyped}
                          disabled={!body.trim()}
                          className="w-full px-3 py-2 text-left text-[11px] text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                          title={
                            body.trim()
                              ? "Expand your typed shorthand into a full reply"
                              : "Type a few words first, then expand"
                          }
                        >
                          <span aria-hidden="true">✎</span>
                          Expand what I typed
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {/* + Insert — ONE entry point for dropping data into the message
              (calm composer, 2026-07-05). Replaces the three /stone /mount
              /template buttons; routes to the SAME slash palettes, and typed
              "/" commands keep working for all eight. Only the four real
              palettes are listed — the stub commands stay typed-only. */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setInsertOpen((o) => !o)}
              className="px-1.5 py-0.5 text-[10px] rounded text-gray-500 hover:bg-gray-100 inline-flex items-center gap-1"
              title="Insert a stone, mounting, template or quote — or type / in the message"
              aria-haspopup="menu"
              aria-expanded={insertOpen}
            >
              <span aria-hidden="true">+</span>
              Insert
            </button>
            {insertOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setInsertOpen(false)}
                  aria-hidden="true"
                />
                <div
                  role="menu"
                  aria-label="Insert into the message"
                  className="absolute left-0 bottom-full mb-1 z-30 w-[230px] bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden py-1"
                >
                  {INSERT_ITEMS.map((item) => (
                    <button
                      key={item.cmd}
                      type="button"
                      role="menuitem"
                      onClick={() => openSlashFromInsert(item.cmd)}
                      className="w-full flex items-baseline gap-2 px-3 py-1.5 text-left hover:bg-gray-50"
                    >
                      <span className="text-[11px] font-medium text-gray-700">
                        {item.label}
                      </span>
                      <span className="ml-auto text-[10px] text-gray-400">
                        {item.hint}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {/* Attach a file — embedded on the message (data-URI), survives
              reload. Images downscaled to ~1200px. No `accept` filter: the
              picker offers everything, exactly like paste / drag-drop, and
              isAttachableType is the single gate (rejects video + executables
              with an honest toast) — keeps all three intake paths consistent. */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFilesPicked(e.target.files)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-1.5 py-0.5 text-[10px] rounded text-gray-500 hover:bg-gray-100 inline-flex items-center gap-1"
            title="Attach files — photos, PDFs, docs, sheets (or paste ⌘V / drag-drop onto the box)"
          >
            <span aria-hidden="true">📎</span>
            Attach
          </button>
          {/* Discard draft — only shown when there's something to clear, kept
              away from Send + tinted rose on hover so it reads as destructive
              and isn't a stray misclick. Clears this (conversation, tab)'s draft
              text + attachments from the durable store. */}
          {(body.trim() || pendingAtts.length > 0) && !pending && (
            <button
              type="button"
              onClick={() => {
                setBody("");
                setPendingAtts([]);
                setNextStep("wait_5d");
                setActiveSlash(null);
                drafts.clearDraft(conversation.id, mode);
                textareaRef.current?.focus();
              }}
              className="px-1.5 py-0.5 text-[10px] rounded text-gray-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
              title="Discard this draft — clears the text and any attached files"
            >
              <svg
                className="w-3 h-3"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6" />
              </svg>
              Discard
            </button>
          )}
          <div className="flex-1" />
          {/* "n of m answered" counter — the composer's glance at the
              Copilot's To-answer list (copilot-adaptive-panel decision 7).
              Client mode, only with open asks. Tap → the SAME checklist as
              a popover above the composer (the rail may be closed or off-
              screen). All-covered flips it emerald. Never gates Send. */}
          {mode === "client" && totalAsks > 0 && (
            <div className="relative inline-flex mr-2" ref={askPopoverRef}>
              <button
                type="button"
                onClick={() =>
                  setAskPopoverOpen((o) => {
                    /* Engagement telemetry on FIRST open per conversation
                       ("opened the list in N threads") — skipped once
                       recorded so repeat opens don't round-trip to the
                       server or churn the capped actions map (hardening,
                       2026-07-11). Measurement only, no behavior change. */
                    const acted = (
                      conversation as {
                        aiProposalActions?: Record<string, { action?: string }>;
                      }
                    ).aiProposalActions;
                    if (!o && acted?.["engaged:asklist"]?.action !== "consumed")
                      store.recordAiProposalAction(
                        conversation.id,
                        "engaged:asklist",
                        "consumed",
                      );
                    return !o;
                  })
                }
                aria-haspopup="dialog"
                aria-expanded={askPopoverOpen}
                className={`inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-md border tabular-nums transition-colors ${
                  allCovered
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                }`}
                title="The client's open questions — click to see them and what your draft covers"
              >
                <span aria-hidden="true">{allCovered ? "✓" : "○"}</span>
                <span>
                  {coveredCount} of {totalAsks} answered
                </span>
              </button>
              {askPopoverOpen && (
                <div
                  role="dialog"
                  aria-label="Open questions"
                  className="absolute bottom-full right-0 mb-2 w-80 max-w-[calc(100vw-2rem)] rounded-md border border-gray-200 bg-white shadow-lg p-2.5 z-30"
                >
                  <div className="text-[9px] font-semibold uppercase tracking-wider text-gray-400 mb-1">
                    To answer · {totalAsks}
                  </div>
                  <AskChecklist
                    conversationId={conversation.id}
                    asks={outstandingAsks ?? []}
                    askFacts={askFacts}
                    onInsert={(t) => {
                      insertText(t);
                      setAskPopoverOpen(false);
                    }}
                    onFactInserted={(k) => {
                      /* Once per ask — see the counter button's guard. */
                      const acted = (
                        conversation as {
                          aiProposalActions?: Record<string, { action?: string }>;
                        }
                      ).aiProposalActions;
                      if (acted?.[`askfact:${k}`]?.action === "consumed") return;
                      store.recordAiProposalAction(
                        conversation.id,
                        `askfact:${k}`,
                        "consumed",
                      );
                    }}
                  />
                </div>
              )}
            </div>
          )}
          {/* Send — or, while a client send is held in its undo window, the
              on-button countdown (Send → "↶ Undo · Ns" + "Send now"). The held
              send lives in the PendingSend provider keyed by THIS conversation,
              so this only shows for the conversation that owns it.

              Client mode sends via a SPLIT button (calm composer, 2026-07-05):
              the left zone sends, the right zone wears the after-send follow-up
              ("Send · 5d") and opens the picker that used to sit as a separate
              permanent "Waiting 5d" dropdown in the toolbar. Team notes keep the
              plain Post button — they never move ball-in-court state. */}
          {pending ? (
            /* The wrapper ref is what the visibility probe measures — the
               strip only stands down while THIS is the topmost thing at its
               own center (not buried under a viewer/dialog). */
            <div ref={countdownWrapRef} className="inline-flex">
              <SendCountdownButton
                firesAt={pending.firesAt}
                durationMs={pending.durationMs}
                onSendNow={() => pendingSend.sendNow(conversation.id)}
                onUndo={undoQueued}
              />
            </div>
          ) : mode === "client" ? (
            <div className="relative inline-flex" ref={nextStepMenuRef}>
              <button
                onClick={handleSend}
                /* Enabled when there's text OR at least one attachment — a
                   photo-only reply (paste/drop, no caption) is valid and is the
                   common case for drag-drop. Greyed while files are still
                   converting so the button matches the "Attaching files…" hint. */
                disabled={(!body.trim() && pendingAtts.length === 0) || convertingCount > 0}
                title="⌘+Enter"
                className="px-3 py-1 rounded-l-md text-[11px] font-medium bg-accent text-white hover:opacity-90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Send
              </button>
              <button
                type="button"
                onClick={() => setNextStepOpen((o) => !o)}
                /* Shares Send's disabled state so the fused control never
                   renders half-dead (one dimmed zone + one saturated zone
                   reads as a glitch). The follow-up is adjustable again the
                   moment there's something to send. */
                disabled={(!body.trim() && pendingAtts.length === 0) || convertingCount > 0}
                title={`After send: ${NEXT_STEP_LABEL[nextStep]} — click to change`}
                aria-haspopup="listbox"
                aria-expanded={nextStepOpen}
                className="pl-2 pr-1.5 py-1 min-w-[38px] justify-center rounded-r-md border-l border-blue-500/70 text-[11px] font-medium bg-blue-700 text-white hover:bg-blue-800 transition-colors inline-flex items-center gap-1 tabular-nums disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span>{NEXT_STEP_COMPACT[nextStep]}</span>
                <span aria-hidden="true" className="text-blue-200 text-[9px]">▾</span>
              </button>
              {nextStepOpen && (
                <div
                  role="listbox"
                  aria-label="Next step after send"
                  className="absolute right-0 bottom-full mb-1 w-56 rounded-md border border-gray-200 bg-white shadow-lg z-20 py-1"
                >
                  <div className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                    After send
                  </div>
                  {NEXT_STEP_OPTIONS.map((opt) => {
                    const active = opt.id === nextStep;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setNextStep(opt.id);
                          setNextStepOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 text-[11px] flex items-start justify-between gap-2 hover:bg-gray-50 ${
                          active ? "bg-blue-50/60 text-blue-800" : "text-gray-700"
                        }`}
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="font-medium truncate">{opt.label}</span>
                          <span className="text-[9px] text-gray-500 leading-snug">
                            {opt.hint}
                          </span>
                        </div>
                        {active && (
                          <span className="text-blue-600 text-[11px] leading-none" aria-hidden="true">
                            ●
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {/* Send later — one extra row behind the SAME ▾ (never a new
                      toolbar control). Email + WhatsApp only: livechat dies
                      with the visitor's session, notes post instantly. */}
                  {(conversation.primaryChannel === "email" ||
                    conversation.primaryChannel === "whatsapp") && (
                    <button
                      type="button"
                      onClick={() => {
                        setNextStepOpen(false);
                        setScheduleOpen(true);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[11px] flex items-start gap-2 hover:bg-gray-50 text-gray-700 border-t border-gray-100 mt-1"
                    >
                      <svg
                        className="w-3.5 h-3.5 text-gray-400 mt-[1px] shrink-0"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-medium">Send later…</span>
                        <span className="text-[9px] text-gray-500 leading-snug">
                          Pick a time — it sends by itself, cancellable until then
                        </span>
                      </div>
                    </button>
                  )}
                </div>
              )}
              {scheduleOpen && (
                <SchedulePopover
                  popoverRef={scheduleMenuRef}
                  channel={conversation.primaryChannel}
                  whatsappOfficial={whatsappOfficial}
                  whatsappWindowOpen={whatsappWindowOpen}
                  whatsappWindowExpiresAt={whatsappWindowExpiresAt}
                  scheduling={scheduling}
                  customValue={scheduleCustom}
                  onCustomChange={setScheduleCustom}
                  onPick={(iso) => submitSchedule(iso)}
                  onClose={() => setScheduleOpen(false)}
                />
              )}
            </div>
          ) : (
            <button
              onClick={handleSend}
              disabled={(!body.trim() && pendingAtts.length === 0) || convertingCount > 0}
              title="⌘+Enter"
              className="px-3 py-1 rounded-md text-[11px] font-medium bg-amber-500 text-white hover:bg-amber-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Post
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

/* ═══ SchedulePopover — the Send-later time picker ═══
   Three ready-made moments + a custom date-time. Picking one schedules the
   current draft immediately (no second confirm) — the strip above the
   composer is the ongoing take-back surface, so the pick itself can be
   one-click. Presets that are already in the past hide themselves. */
function SchedulePopover({
  popoverRef,
  channel,
  whatsappOfficial,
  whatsappWindowOpen,
  whatsappWindowExpiresAt,
  scheduling,
  customValue,
  onCustomChange,
  onPick,
  onClose,
}: {
  popoverRef: React.RefObject<HTMLDivElement | null>;
  channel: Channel;
  whatsappOfficial?: boolean;
  whatsappWindowOpen?: boolean;
  whatsappWindowExpiresAt?: string;
  scheduling: boolean;
  customValue: string;
  onCustomChange: (v: string) => void;
  onPick: (iso: string) => void;
  onClose: () => void;
}) {
  const now = new Date();
  const at = (base: Date, h: number) => {
    const d = new Date(base);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const nextMonday = new Date(now);
  nextMonday.setDate(nextMonday.getDate() + ((8 - nextMonday.getDay()) % 7 || 7));

  const candidates: { label: string; when: Date }[] = [
    { label: "Later today", when: at(now, 17) },
    { label: "This evening", when: at(now, 19) },
    { label: "Tomorrow morning", when: at(tomorrow, 9) },
    { label: "Monday morning", when: at(nextMonday, 9) },
  ];
  /* Keep only future moments, drop same-moment duplicates (e.g. tomorrow IS
     Monday), cap at three so the list stays glanceable. */
  const seen = new Set<number>();
  const presets = candidates
    .filter((c) => c.when.getTime() > now.getTime() + 5 * 60_000)
    .filter((c) => (seen.has(c.when.getTime()) ? false : (seen.add(c.when.getTime()), true)))
    .slice(0, 3);

  const minLocal = (() => {
    const d = new Date(Date.now() + 5 * 60_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  })();

  const timeLabel = (d: Date) =>
    d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const dayLabel = (d: Date) => {
    const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);
    if (diff === 0) return "today";
    if (diff === 1) return "tomorrow";
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  };

  const customDate = customValue ? new Date(customValue) : null;
  const customValid =
    customDate != null &&
    !Number.isNaN(customDate.getTime()) &&
    customDate.getTime() > Date.now() + 60_000;

  /* WhatsApp reality check: past the 24h reply window a message may not
     deliver unless the client writes again. Soft heads-up, never a block —
     a real failure surfaces honestly in the strip + outbound queue. */
  const waExpiry = channel === "whatsapp" && whatsappWindowExpiresAt
    ? new Date(whatsappWindowExpiresAt)
    : null;
  /* #8 — official WhatsApp Business line with NO open window and NO expiry
     timestamp = the client has never messaged, so there's nothing to reopen.
     The immediate-send path HARD-BLOCKS free text here (Meta rejects it);
     scheduling deliberately doesn't block (the window may open before the
     send), but the expiry-based heads-up above never renders (no timestamp),
     leaving zero warning. Show the strongest heads-up in exactly this case. */
  const waOfficialNoWindow =
    channel === "whatsapp" && !!whatsappOfficial && !whatsappWindowOpen && !whatsappWindowExpiresAt;

  return (
    <div
      ref={popoverRef}
      className="absolute right-0 bottom-full mb-1 w-64 rounded-md border border-gray-200 bg-white shadow-lg z-20 py-1"
    >
      <div className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100 flex items-center justify-between">
        <span>Send later</span>
        <button
          type="button"
          onClick={onClose}
          className="text-gray-400 hover:text-gray-600 text-[11px] leading-none"
          aria-label="Close"
        >
          ✕
        </button>
      </div>
      {presets.map((p) => (
        <button
          key={p.label}
          type="button"
          disabled={scheduling}
          onClick={() => onPick(p.when.toISOString())}
          className="w-full text-left px-3 py-1.5 text-[11px] flex items-center justify-between gap-2 hover:bg-gray-50 text-gray-700 disabled:opacity-50"
        >
          <span className="font-medium">{p.label}</span>
          <span className="text-gray-400 tabular-nums">
            {dayLabel(p.when)} {timeLabel(p.when)}
          </span>
        </button>
      ))}
      <div className="px-3 pt-1.5 pb-2 border-t border-gray-100 mt-1">
        <div className="text-[9px] font-bold uppercase tracking-wider text-gray-400 mb-1">
          Pick date &amp; time
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="datetime-local"
            value={customValue}
            min={minLocal}
            onChange={(e) => onCustomChange(e.target.value)}
            className="h-[26px] px-1.5 border border-gray-300 rounded text-[11px] bg-white text-gray-700 min-w-0 flex-1"
          />
          <button
            type="button"
            disabled={!customValid || scheduling}
            onClick={() => customDate && onPick(customDate.toISOString())}
            className="px-2 h-[26px] rounded border border-blue-300 bg-white text-blue-700 text-[11px] font-medium hover:bg-blue-50 disabled:opacity-40 shrink-0"
          >
            {scheduling ? "Scheduling…" : "Schedule"}
          </button>
        </div>
        {waExpiry && (
          <div className="mt-1.5 text-[10px] leading-snug text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            WhatsApp heads-up: replies only deliver within 24h of their last
            message (until {waExpiry.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}).
            A send after that may not arrive unless they write again first.
          </div>
        )}
        {waOfficialNoWindow && (
          <div className="mt-1.5 text-[10px] leading-snug text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            WhatsApp heads-up: this client hasn&apos;t messaged on this official
            number, so a scheduled free-text reply may be rejected by WhatsApp
            unless they write first (or you send an approved template).
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══ SlashPalette — inline picker for /stone /mount /template etc. ═══ */
function SlashPalette({
  activeSlash,
  query,
  conversation,
  dealId,
  onInsert,
  onClose,
}: {
  activeSlash: SlashCommand;
  query: string;
  conversation: Conversation;
  dealId?: string;
  onInsert: (text: string) => void;
  onClose: () => void;
}) {
  if (activeSlash === "stone") {
    return <StoneSearchPalette onInsert={onInsert} onClose={onClose} />;
  }
  if (activeSlash === "mount") {
    return <MountSearchPalette onInsert={onInsert} onClose={onClose} />;
  }
  if (activeSlash === "template") {
    return <TemplatePalette conversation={conversation} onInsert={onInsert} onClose={onClose} />;
  }
  if (activeSlash === "quote") {
    return <QuotePalette conversation={conversation} dealId={dealId} onInsert={onInsert} onClose={onClose} />;
  }
  if (
    activeSlash === "cert" ||
    activeSlash === "render" ||
    activeSlash === "summarize" ||
    activeSlash === "translate"
  ) {
    return (
      <GenericPalette
        title={`/${activeSlash}`}
        hint={
          activeSlash === "cert"
            ? "Attach a cert PDF — coming in a follow-up"
            : activeSlash === "render"
            ? "Request a CAD render from Atelier — coming in a follow-up"
            : activeSlash === "summarize"
            ? "AI summary of the thread — coming in a follow-up"
            : "Translate text — coming in a follow-up"
        }
        onClose={onClose}
      />
    );
  }
  return null;
}

function StoneSearchPalette({
  onInsert,
  onClose,
}: {
  onInsert: (t: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const allStones = stonesData as any[];
  const matches = useMemo(() => {
    if (!q.trim()) return allStones.slice(0, 5);
    const needle = q.toLowerCase();
    return allStones
      .filter((s) => {
        const text = `${s.id} ${s.shape} ${s.color} ${s.clar} ${s.ct}`.toLowerCase();
        return text.includes(needle);
      })
      .slice(0, 8);
  }, [q, allStones]);
  return (
    <div className="mx-2 mb-1 border border-gray-200 rounded-lg bg-white overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
          /stone
        </span>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. 2.5 oval D VVS2"
          className="flex-1 text-[12px] outline-none bg-transparent text-gray-800"
        />
        <button onClick={onClose} className="text-[10px] text-gray-400 hover:text-gray-600">✕</button>
      </div>
      <div className="max-h-60 overflow-y-auto">
        {matches.map((s) => (
          <button
            key={s.id}
            onClick={() => {
              const snippet = `◆ ${s.id} · ${s.ct}ct ${s.shape} ${s.color} ${s.clar} ${s.lab}\nCost ${s.total ? "$" + formatNumber(s.total) : "—"}`;
              onInsert(snippet);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-gray-50 border-b border-gray-50 last:border-0"
          >
            <span className="text-[11px] font-mono text-gray-500">{s.id}</span>
            <span className="text-[12px] font-medium text-gray-800">
              {formatNumber(s.ct, { maxDecimals: 2, locale: readLocaleFromStorage() })}ct {s.shape} {s.color} {s.clar}
            </span>
            <span className="text-[10px] text-gray-400">{s.lab}</span>
            {s.total && (
              <span className="text-[11px] font-bold text-gray-700 ml-auto">
                {formatMoney(s.total, "USD", { decimals: 0, locale: readLocaleFromStorage() })}
              </span>
            )}
          </button>
        ))}
        {matches.length === 0 && (
          <div className="text-center py-4 text-[11px] text-gray-400">No stones match &quot;{q}&quot;</div>
        )}
      </div>
    </div>
  );
}

function MountSearchPalette({
  onInsert,
  onClose,
}: {
  onInsert: (t: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const allMounts = getMountings() as any[];
  const matches = useMemo(() => {
    if (!q.trim()) return allMounts.slice(0, 5);
    const needle = q.toLowerCase();
    return allMounts
      .filter((m) => {
        const text = `${m.id} ${m.style ?? ""} ${m.type ?? ""} ${m.metal ?? ""}`.toLowerCase();
        return text.includes(needle);
      })
      .slice(0, 8);
  }, [q, allMounts]);
  return (
    <div className="mx-2 mb-1 border border-gray-200 rounded-lg bg-white overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
          /mount
        </span>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. solitaire platinum 1ct"
          className="flex-1 text-[12px] outline-none bg-transparent text-gray-800"
        />
        <button onClick={onClose} className="text-[10px] text-gray-400 hover:text-gray-600">✕</button>
      </div>
      <div className="max-h-60 overflow-y-auto">
        {matches.map((m) => (
          <button
            key={m.id}
            onClick={() => {
              const snippet = `💍 ${m.id} · ${m.style ?? ""} ${m.type ?? ""}\nMetal: ${m.metal ?? "—"} · Sell: €${m.sell ?? "—"}`;
              onInsert(snippet);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-gray-50 border-b border-gray-50 last:border-0"
          >
            <span className="text-[11px] font-mono text-gray-500">{m.id}</span>
            <span className="text-[12px] font-medium text-gray-800">
              {m.style} {m.type ?? ""}
            </span>
            <span className="text-[10px] text-gray-400">{m.metal}</span>
            {m.sell && (
              <span className="text-[11px] font-bold text-gray-700 ml-auto">
                {formatMoney(m.sell, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}
              </span>
            )}
          </button>
        ))}
        {matches.length === 0 && (
          <div className="text-center py-4 text-[11px] text-gray-400">No mountings match &quot;{q}&quot;</div>
        )}
      </div>
    </div>
  );
}

function TemplatePalette({
  conversation,
  onInsert,
  onClose,
}: {
  conversation: Conversation;
  onInsert: (t: string) => void;
  onClose: () => void;
}) {
  const [lang, setLang] = useState<"en" | "fr" | "de" | "ru">("en");
  /* Templates are keyed by legal entity (br/oj/gd) — a brand-tagged
     conversation falls back to its host entity (AA/AJ/HD → OJ). */
  const templates = findTemplates({
    language: lang,
    entity: ENTITY_META[conversation.primaryEntity].acctEntity,
  });
  return (
    <div className="mx-2 mb-1 border border-gray-200 rounded-lg bg-white overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
          /template
        </span>
        <div className="flex-1 flex items-center gap-1">
          {(["en", "fr", "de", "ru"] as const).map((l) => (
            <button
              key={l}
              onClick={() => setLang(l)}
              className={`px-2 py-0.5 rounded text-[10px] font-medium uppercase ${
                lang === l
                  ? "bg-gray-900 text-white"
                  : "text-gray-400 hover:bg-gray-100"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
        <button onClick={onClose} className="text-[10px] text-gray-400 hover:text-gray-600">✕</button>
      </div>
      <div className="max-h-60 overflow-y-auto">
        {templates.map((t) => (
          <TemplateRow key={t.id} template={t} onPick={(filled) => onInsert(filled)} />
        ))}
        {templates.length === 0 && (
          <div className="text-center py-4 text-[11px] text-gray-400">
            No approved templates in {lang.toUpperCase()} for this entity
          </div>
        )}
      </div>
    </div>
  );
}

function TemplateRow({
  template,
  onPick,
}: {
  template: WhatsAppTemplate;
  onPick: (filled: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [vars, setVars] = useState<string[]>(() => template.variableLabels.map(() => ""));

  const filled = fillTemplate(template, vars);

  return (
    <div className="border-b border-gray-50 last:border-0">
      <button
        onClick={() => setExpanded((p) => !p)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-gray-50"
      >
        <span className="text-[11px] font-medium text-gray-700">
          {template.name}
        </span>
        <span className="text-[9px] px-1.5 py-0 rounded bg-gray-100 text-gray-500 uppercase">
          {template.category}
        </span>
        <span className="text-[9px] text-gray-400 uppercase">{template.language}</span>
        <span className="text-[10px] text-gray-400 ml-auto">{expanded ? "▴" : "▾"}</span>
      </button>
      {expanded && (
        <div className="px-3 pb-2 space-y-2">
          <div className="text-[11px] text-gray-500 italic bg-gray-50 rounded p-2 whitespace-pre-wrap">
            {filled}
          </div>
          {template.variableLabels.map((label, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <span className="text-[10px] text-gray-400 w-24 shrink-0">{label}</span>
              <input
                value={vars[idx]}
                onChange={(e) => {
                  const next = [...vars];
                  next[idx] = e.target.value;
                  setVars(next);
                }}
                className="flex-1 text-[11px] border border-gray-200 rounded px-2 py-0.5 outline-none focus:border-gray-400 bg-white"
              />
            </div>
          ))}
          <button
            onClick={() => onPick(filled)}
            disabled={vars.some((v) => !v.trim())}
            className="px-2.5 py-1 rounded-md bg-gray-900 text-white text-[10px] font-medium disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Insert template
          </button>
        </div>
      )}
    </div>
  );
}

function QuotePalette({
  conversation,
  dealId,
  onInsert,
  onClose,
}: {
  conversation: Conversation;
  dealId?: string;
  onInsert: (t: string) => void;
  onClose: () => void;
}) {
  const store = useDeskStore();
  const toast = useToast();
  const deal = dealId ? store.getDeal(dealId) : undefined;
  return (
    <div className="mx-2 mb-1 border border-gray-200 rounded-lg bg-white overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">/quote</span>
        <button onClick={onClose} className="ml-auto text-[10px] text-gray-400 hover:text-gray-600">✕</button>
      </div>
      <div className="p-3">
        <div className="text-[11px] text-gray-500 mb-2">
          Generate a Pro Forma from the currently-linked deal.
        </div>
        <div className="bg-gray-50 rounded p-2 text-[11px] text-gray-700">
          {deal ? (
            <>
              <div>
                <strong>Deal:</strong> {deal.id} · {deal.title}
              </div>
              <div>
                <strong>Contact:</strong> {deal.contactName}
              </div>
              <div>
                <strong>Value:</strong> {deal.value || "—"}
              </div>
            </>
          ) : (
            <div>No linked inquiry. Convert this conversation to an inquiry first.</div>
          )}
        </div>
        {deal && (
          <button
            onClick={() => {
              const doc = store.createDocument("PF", deal.entity, deal.contactName, deal.value || "—", deal.id);
              if (!doc) {
                toast.show("Document numbering is still loading — try again in a moment", "warn");
                return;
              }
              onInsert(`📄 Pro Forma ${doc.doc} created — ${deal.value || "—"}`);
            }}
            className="mt-2 px-3 py-1 rounded-md bg-gray-900 text-white text-[11px] font-medium"
          >
            Create Pro Forma
          </button>
        )}
      </div>
    </div>
  );
}

function GenericPalette({
  title,
  hint,
  onClose,
}: {
  title: string;
  hint: string;
  onClose: () => void;
}) {
  return (
    <div className="mx-2 mb-1 border border-gray-200 rounded-lg bg-white overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">{title}</span>
        <button onClick={onClose} className="ml-auto text-[10px] text-gray-400 hover:text-gray-600">✕</button>
      </div>
      <div className="p-3 text-[11px] text-gray-500 italic">{hint}</div>
    </div>
  );
}

/* ═══ Feedback Pin Tool — types ═══ */
/* All types for the in-app annotation system. Pure data, no React. */

/** Lifecycle status of a saved pin. Open pins count as the bug inbox;
    resolved/dismissed pins stay in history so references to "#47" never
    break, but are hidden from the default drawer view.
    needs_review = Claude (or another collaborator) shipped a fix but
    Ben hasn't verified yet. Sits between open and resolved as a
    one-click confirm step. */
export type PinStatus = "open" | "needs_review" | "resolved" | "dismissed";

/** Drawer filter chip for status. "all" shows every status. */
export type PinStatusFilter = PinStatus | "all";

/** @deprecated v4 (2026-05-15) — the Frontend / Backend classification
    is gone from the UI. The field stays on Pin for back-compat with
    pre-v4 data but is never read or written after v4. Will be dropped
    from the schema in a follow-up migration once Ben's pin backlog has
    cycled through. */
export type PinKind = "frontend" | "backend";

/** A pin in mid-creation — captured at click time, before the user types/speaks. */
export type PinDraft = {
  /** Active screen ID at click time, e.g. "cockpit", "br-d-s". */
  screenId: string;
  /** Human-readable screen label, e.g. "Cockpit", "BR · Diamonds · Singles". */
  screenLabel: string;
  /** CSS selector path of the clicked element (tag + nth-of-type, max 12 levels). */
  elementSelector: string;
  /** First ~80 chars of the element's text content at click time. Used as a
      signature so a pin only renders when the selector resolves to the same
      element it was attached to. Without this, structural selectors like
      `div > section:nth-of-type(2) > h3` can match similarly-positioned
      headings on the wrong sub-tab and render the pin in the wrong place. */
  elementText?: string;
  /** Bounding rect of the clicked element in viewport coordinates at click time. */
  elementRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  /** Page scroll-Y at click time. Useful when reproducing the view later. */
  scrollY: number;
  /** Click coordinates in viewport. */
  clickX: number;
  clickY: number;
};

/** A saved pin — draft + transcript + identity + timestamp + lifecycle. */
export type Pin = PinDraft & {
  /** Stable id — `${Date.now()}-${random}`. */
  id: string;
  /** Monotonic sequence number for human reference — "#47". Persistent
      across delete/resolve, never reused. Assigned from a counter at save. */
  seq: number;
  /** User.id of the pin's author. Resolved to name + color via data/users.ts. */
  authorId: string;
  /** Date.now() at save time. */
  createdAt: number;
  /** The user's comment (voice-derived, typed, or both). */
  transcript: string;
  /** Lifecycle status. Default "open" at creation. */
  status: PinStatus;
  /** Date.now() when the pin was resolved or dismissed. Undefined while open. */
  closedAt?: number;
  /** Optional short note written when the pin was closed (≤120 chars UI-enforced). */
  closeNote?: string;
  /** @deprecated v4 — Frontend / Backend classification removed from UI.
      Field retained for back-compat with pre-v4 rows; never read after v4. */
  kind?: PinKind;
  /** Short note from Claude describing what was changed when this pin
      was flipped to needs_review. Rendered inline below the transcript
      so Ben can verify without re-reading chat. Cleared on reopen. */
  claudeNote?: string;
};

/** Context value exposed by FeedbackProvider. */
export type FeedbackContextValue = {
  /** All saved pins, in insertion order (oldest first). */
  pins: Pin[];
  /** Whether pin mode is active (click-to-pin). */
  isPinMode: boolean;
  /** A pin being drafted right now (popover is open). null when no popover. */
  activePinDraft: PinDraft | null;
  /** Whether the queue drawer is open. */
  isDrawerOpen: boolean;
  /** Last-used SpeechRecognition language code. */
  language: string;
  /** Whether the current user is allowed to see + drop pins (User.canUsePins). */
  canUsePins: boolean;
  /** Personal show/hide for the entire tool. When false the header
      buttons, markers, drawer, and popover all render nothing. Toggled
      from the avatar popup or with ⌘P. Persisted per-user. */
  pinsVisible: boolean;
  /** Next sequence number the provider will hand to the next saved pin. */
  nextSeq: number;

  /* ── Drawer filters (drawer-local state lifted to provider for marker sync) ── */

  /** Status filter chip — "open" by default so resolved/dismissed stay out of sight.
      v4 collapses the four-status model down to two filter buckets:
      "open" maps to {open, needs_review}; "resolved" maps to {resolved, dismissed}. */
  statusFilter: PinStatusFilter;
  /** Screen filter — screen id or "all". */
  screenFilter: string;

  /* ── Actions ── */

  /** Toggle pin mode on/off. Closes the drawer if open. */
  togglePinMode: () => void;
  /** Force pin mode off (also clears any active draft). */
  exitPinMode: () => void;
  /** Open a popover for a fresh draft from a captured element click. */
  startPinDraft: (data: Omit<PinDraft, "screenId" | "screenLabel">) => void;
  /** Discard the active draft and exit pin mode. */
  cancelPinDraft: () => void;
  /** Commit the active draft as a saved pin. */
  savePinDraft: (transcript: string) => void;
  /** Remove a pin by id (hard delete — only for unwanted creations). */
  deletePin: (id: string) => void;
  /** Wipe every saved pin. */
  clearAll: () => void;
  /** Wipe only pins in the resolved/dismissed buckets — active pins
      (open / needs_review) stay put. The safer companion to clearAll
      for daily drawer pruning. */
  clearClosed: () => void;

  /* ── Capture-time duplicate confirmation ── */

  /** Set when savePinDraft detected a similar live pin on the same
      screen. Resolves via resolvePendingDuplicate. Null when no
      confirmation is pending. */
  pendingDuplicate: { draftTranscript: string; existing: Pin } | null;
  /** Close the pending-duplicate confirmation. `useExisting=true`
      drops the draft and focuses the existing pin in the drawer;
      `useExisting=false` saves the draft as a new pin anyway. */
  resolvePendingDuplicate: (useExisting: boolean) => void;
  /** Flip a pin's lifecycle status, optionally attaching a close note. */
  setPinStatus: (id: string, status: PinStatus, closeNote?: string) => void;
  /** Toggle the queue drawer. */
  toggleDrawer: () => void;
  /** Force the drawer closed. */
  closeDrawer: () => void;
  /** Open the drawer and scroll a specific pin into view (used by markers). */
  focusPin: (id: string) => void;
  /** The pin id the drawer should scroll to on next open, or null. */
  focusedPinId: string | null;
  /** Set the SpeechRecognition language. */
  setLanguage: (lang: string) => void;
  /** Toggle the whole feedback tool's visibility (per-user). */
  togglePinsVisible: () => void;
  /** Set the drawer filter chips. */
  setStatusFilter: (v: PinStatusFilter) => void;
  setScreenFilter: (v: string) => void;

  /* ── v3: anchor-lost detection + re-anchor flow ── */

  /** The id of a pin currently being re-anchored. While non-null, the
      overlay's click-capture treats the next click as a re-anchor target
      (replacing the pin's selector + text + rect) instead of opening a
      fresh draft popover. Null in normal pin-mode flow. */
  reAnchoringPinId: string | null;
  /** Begin re-anchoring an existing pin. Closes the drawer, activates
      pin mode, remembers the pin id. Cancel with Esc (also clears the
      remembered id). */
  reAnchor: (id: string) => void;
  /** Cancel an in-flight re-anchor (Esc from the overlay). Clears the
      remembered id without mutating the pin. */
  cancelReAnchor: () => void;
  /** Apply a captured click target to the re-anchoring pin. Called by
      the overlay when a click lands on a non-feedback element while a
      re-anchor is in flight. Preserves the pin's status, transcript,
      seq, author, kind — only the anchor coords change. */
  applyReAnchor: (
    id: string,
    captured: {
      elementSelector: string;
      elementText?: string;
      elementRect: { x: number; y: number; width: number; height: number };
      scrollY: number;
      clickX: number;
      clickY: number;
    },
  ) => void;
  /** Set of pin ids whose stored selector or text signature no longer
      resolves on the current screen. Computed by FeedbackMarkers during
      its position pass and reported up so the drawer can render the
      "Anchor lost" pile. Empty set when every pin anchors cleanly. */
  anchorLostIds: ReadonlySet<string>;
  /** Setter used by FeedbackMarkers to publish the latest anchor-lost
      set on each position recompute. Not for general use. */
  setAnchorLostIds: (ids: ReadonlySet<string>) => void;
  /** Count of pins for the current screen that ARE rendering markers
      (anchor resolved + visible). Used by the header dot to surface a
      mismatch when rendered < eligible. */
  anchorsRenderedCount: number;
  /** Setter for the rendered-count, paired with setAnchorLostIds. */
  setAnchorsRenderedCount: (n: number) => void;

  /* ── Navigation hook (for cross-screen Jump) ── */

  /** Current screen id passed in from Chrome. Mirrors the value used to
      stamp new pins so the drawer can compare a pin's home screen to
      "right now" and decide whether to navigate before scrolling. */
  activeScreen: string;
  /** Imperative navigation back-channel. Optional — when absent, Jump
      falls back to a toast asking the user to navigate manually.
      Provided by Chrome via the `onNavigateToScreen={setActive}` prop. */
  navigateToScreen?: (screenId: string) => void;
};

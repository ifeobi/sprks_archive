/* ═══ Feedback Pin Tool — utilities ═══ */
/* DOM path extraction, time formatting, screen labelling. All pure
   functions. No React, no side effects beyond what's documented. */

/* ─── Normalize a string for text-content comparison ───
   The same normalization the pin capture uses (matches FeedbackOverlay
   and the resolver in FeedbackMarkers). Collapses whitespace, trims,
   slices to 80 chars — the size of the stored `elementText` snapshot. */
export function normalizeAnchorText(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/* ─── Text-content fallback resolver ───
   Selector-based pin anchoring is brittle: a single new wrapper div
   or a reordered sibling tree breaks the nth-of-type path even though
   the user-visible element is still on screen. This finder hunts the
   DOM for any element whose normalized textContent EQUALS the pin's
   stored elementText. Returns the deepest (tightest) match so we
   prefer the leaf button over its outer container.

   Returns null when no match OR when multiple distinct candidates tie
   for tightest — ambiguity is safer than a wrong jump.

   Cost: O(N) tree walk. Called only when a pin's stored selector
   fails outright OR returns a text-mismatched element. Skipped for
   pins without elementText (legacy v1). */
export function findElementByAnchorText(elementText: string | undefined | null): Element | null {
  const target = normalizeAnchorText(elementText);
  if (!target) return null;
  if (typeof document === "undefined") return null;
  const candidates: Element[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const el = node as Element;
    /* Skip feedback-tool's own DOM so we never anchor onto a marker
       or the drawer itself when the pinned text happens to repeat
       inside it. */
    if (el.closest("[data-feedback-ui]")) continue;
    const text = normalizeAnchorText(el.textContent);
    if (text === target) candidates.push(el);
  }
  if (candidates.length === 0) return null;
  /* Prefer the tightest match — fewest descendants. Ties broken by
     document position (first one wins). */
  candidates.sort(
    (a, b) =>
      a.getElementsByTagName("*").length - b.getElementsByTagName("*").length,
  );
  /* If the top two are tied AND distinct (not ancestor/descendant of
     each other), it's genuinely ambiguous — bail. */
  if (candidates.length > 1) {
    const a = candidates[0];
    const b = candidates[1];
    if (
      a.getElementsByTagName("*").length === b.getElementsByTagName("*").length &&
      !a.contains(b) &&
      !b.contains(a)
    ) {
      return null;
    }
  }
  return candidates[0];
}

/* ─── Duplicate-pin detection at capture time ───
   Same screen + similar transcript OR same anchor element. Catches
   the common "I already pinned this" mistake AND the re-anchor cycle
   that pre-text-fallback used to mint a second pin each time the
   DOM shifted. Returns the FIRST live (open / needs_review) candidate
   that satisfies any of:
     - identical normalized transcript (collapsed whitespace, lowercased)
     - draft transcript is a substring of an existing one (or vice versa, ≥15 chars)
     - same elementText
     - same elementSelector
   Closed pins (resolved / dismissed) are NOT considered duplicates —
   they're history; if the user is re-pinning a previously-resolved
   issue it's probably regression, not duplication. */
type PinLike = {
  id: string;
  seq: number;
  status: string;
  screenId: string;
  transcript: string;
  elementText?: string;
  elementSelector: string;
};
type PinDraftLike = {
  transcript: string;
  elementText?: string;
  elementSelector: string;
  screenId: string;
};
function normalizeTranscript(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}
export function findDuplicatePin(
  pins: readonly PinLike[],
  draft: PinDraftLike,
): PinLike | null {
  const draftText = normalizeTranscript(draft.transcript);
  if (!draftText) return null;
  const draftAnchorText = normalizeAnchorText(draft.elementText);
  for (const p of pins) {
    if (p.screenId !== draft.screenId) continue;
    if (p.status !== "open" && p.status !== "needs_review") continue;
    const pText = normalizeTranscript(p.transcript);
    if (pText === draftText) return p;
    /* Substring containment — handles "remove" → "remove completely" and
       the reverse. Guard against trivially-short matches: require at
       least 15 chars so a one-word "yes" doesn't shadow every pin. */
    if (
      draftText.length >= 15 &&
      pText.length >= 15 &&
      (pText.includes(draftText) || draftText.includes(pText))
    ) {
      return p;
    }
    const pAnchor = normalizeAnchorText(p.elementText);
    if (pAnchor && draftAnchorText && pAnchor === draftAnchorText) return p;
    if (p.elementSelector && p.elementSelector === draft.elementSelector) return p;
  }
  return null;
}

/* ─── DOM path extraction ───
   Walk an element up to the document body, building a CSS selector string
   that targets it unambiguously. Uses :nth-of-type when there are multiple
   siblings of the same tag. Stops if we hit an id or after 12 levels. */

export function getDomPath(el: Element): string {
  const path: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && current !== document.body && depth < 12) {
    let segment = current.tagName.toLowerCase();

    /* If the element has an id starting with a letter, use it and stop —
       ids are globally unique and short-circuit the walk. */
    const id = current.getAttribute("id");
    if (id && /^[a-zA-Z][\w-]*$/.test(id)) {
      segment += `#${id}`;
      path.unshift(segment);
      return path.join(" > ");
    }

    /* Otherwise compute :nth-of-type relative to siblings of the same tag. */
    const parent = current.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter(
        (c) => c.tagName === current!.tagName,
      );
      if (sameTag.length > 1) {
        const index = sameTag.indexOf(current) + 1;
        segment += `:nth-of-type(${index})`;
      }
    }

    path.unshift(segment);
    current = current.parentElement;
    depth++;
  }

  return path.join(" > ");
}

/* ─── Relative time formatting ───
   "just now" / "5s ago" / "12 min ago" / "3h ago" / "2d ago".
   Used in the drawer pin list. */

export function formatRelative(ts: number): string {
  const diffMs = Date.now() - ts;
  if (diffMs < 5000) return "just now";
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}

/* `exportToMarkdown` retired in v4 — the "Copy N for Claude" footer
   button is gone. `/pins` now curls the live API instead of asking the
   user to paste a markdown bundle. The function was dead code; removed. */

/* ─── Screen ID → human label lookup ───
   Mirrors the routing in src/app/page.tsx. When the user pins on the Cockpit
   screen we want the export to say "Cockpit", not "cockpit". This list must
   stay in sync with the routing — if a new screen is added, add it here too. */

const SCREEN_LABELS: Record<string, string> = {
  /* Standalone */
  cockpit: "Cockpit",
  settings: "Settings",

  /* Desk */
  inbox: "Desk · Inbox",
  "sf-dash": "Desk · Overview",
  "sf-pipe": "Desk · Tickets",
  "sf-opps": "SampleTradingCo · Trade",
  appointments: "Desk · Appointments",
  contacts: "Desk · Contacts",

  /* BR */
  "br-dash": "BR · Overview",
  "br-d-s": "BR · Diamonds · Singles",
  "br-d-p": "BR · Diamonds · Parcels",
  "br-l-s": "BR · Lab-grown · Singles",
  "br-l-p": "BR · Lab-grown · Parcels",
  "br-g-s": "BR · Gems · Singles",
  "br-g-p": "BR · Gems · Parcels",
  "br-equip": "BR · Equipment",
  "br-docs": "BR · Documents",
  "br-books": "BR · Books",
  "br-bank": "BR · Bank Ledger",
  "br-cash": "BR · Cash Ledger",
  "br-crypto": "BR · Crypto Wallet",
  "br-journal": "BR · Journal",

  /* OJ */
  "oj-dash": "OJ · Overview",
  "oj-jew": "OJ · Jewels Stock",
  "oj-mnt": "OJ · Mountings",
  "oj-fnd": "OJ · Findings",
  "oj-mat": "OJ · Materials",
  "oj-met": "OJ · Metals",
  "oj-equip": "OJ · Equipment",
  "oj-cat": "OJ · Catalog",
  "oj-docs": "OJ · Documents",
  "oj-books": "OJ · Books",
  "oj-bank": "OJ · Bank Ledger",
  "oj-cash": "OJ · Cash Ledger",
  "oj-crypto": "OJ · Crypto Wallet",
  "oj-journal": "OJ · Journal",

  /* Production folded back into SampleJewelryCo 2026-06-22. Workshop + Work Orders
     keep their legacy oj-prd / oj-wo ids; prd-overview was dropped. */
  "oj-prd": "SampleJewelryCo · Workshop",
  "oj-wo": "SampleJewelryCo · Work Orders",

  /* Auctions folded back into SampleJewelryCo 2026-06-22 as a sub-group. Lots keeps
     the legacy oj-auc id; the auc-* surfaces book into SampleJewelryCo. */
  "oj-auc": "SampleJewelryCo · Auctions · Lots",
  "auc-overview": "SampleJewelryCo · Auctions · Overview",
  "auc-marketplaces": "SampleJewelryCo · Auctions · Marketplaces",
  "auc-consignments": "SampleJewelryCo · Auctions · Consignments",
  "auc-settlement": "SampleJewelryCo · Auctions · Settlement",

  /* GD */
  "gd-dash": "GD · Overview",
  "gd-inv": "GD · Inventory",
  "gd-wo": "GD · Work Orders",
  "gd-docs": "GD · Documents",
  "gd-bank": "GD · Bank Ledger",
  "gd-cash": "GD · Cash Ledger",
  "gd-journal": "GD · Journal",
};

export function findScreenLabel(screenId: string): string {
  return SCREEN_LABELS[screenId] ?? screenId;
}

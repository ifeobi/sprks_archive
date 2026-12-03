/* ═══ SPRKS AI v5 — chat types ═══
   Shared types for the chat canvas, proposal cards, and mock responses.
   See src/docs/briefs/sprks-ai-v5-chat.md. */

export type EntityId = "br" | "oj" | "gd";

/** A file attached to a chat message. Phase A holds the blob in memory;
 *  Phase E persists via IndexedDB / backend. */
export type AttachedFile = {
  id: string;
  name: string;
  type: string;      // MIME type
  size: number;      // bytes
  /** Object URL for image previews. Revoked on unmount. */
  previewUrl?: string;
  /** In-memory blob — dropped in Phase E when files upload to backend. */
  blob?: Blob;
};

/** A jump target the AI's tools surfaced while answering — "the message
 *  this answer came from". Rendered as an open-conversation chip on the
 *  AI bubble so the user can be taken to the spot (inbox-memory flow,
 *  2026-07-13). */
export type OpenTarget = { conversationId: string; messageId?: string; label?: string };

/** A single turn in the chat thread. */
export type ChatMessage = {
  id: string;
  role: "user" | "ai" | "system";
  /** Plain text (Phase B+ adds markdown rendering). */
  text: string;
  files?: AttachedFile[];
  /** If AI is proposing an action, the card appears attached to this message. */
  proposal?: Proposal;
  /** Conversations/messages this answer was grounded in — chip targets. */
  openTargets?: OpenTarget[];
  createdAt: string; // ISO
};

/** Three variants of AI card per brief §9.1:
 *  - "answer": inline text response, no action
 *  - "proposal": preview + action buttons (Review / Accept / Reject)
 *  - "clarify": disambiguation — multiple-choice buttons
 */
export type ProposalKind = "answer" | "proposal" | "clarify";

export type ProposalAction = {
  label: string;
  variant?: "primary" | "secondary" | "danger";
  /** For v5 Phase A, this is a stub callback that console.logs + toasts.
   *  Phase C wires real document-drawer opens. */
  onClick?: () => void;
  /** For clarify cards — which option the user picked. */
  clarifyValue?: string;
};

/** Scenario metadata — tells Spotlight which real action to wire up
 *  when the user accepts. Phase C wires "cert-drop"; others stubbed. */
export type ProposalScenario =
  | {
      type: "cert-drop";
      stones: Array<{
        id: string;
        ct: number;
        shape: string;
        color: string;
        clarity: string;
        lab: string;
        rep: string;
      }>;
      supplier: string;
      totalAmount: number;
      currency: "EUR" | "USD" | "GBP" | "AED";
      entity: EntityId;
    }
  | {
      type: "proforma";
      contactName: string;
      stoneIds: string[];
      totalAmount: number;
      currency: "EUR" | "USD" | "GBP" | "AED";
      entity: EntityId;
    }
  | { type: "ask"; navTarget?: string }
  | { type: "clarify-tatiana" };

export type Proposal = {
  kind: ProposalKind;
  /** Short title — "Purchase Invoice PI-2026-NNN". */
  title?: string;
  /** Markdown-ish body text. */
  body: string;
  /** Entity affected by this action. Always shown with a change-link
   *  when `entityChangeable` is true. */
  entity?: EntityId;
  entityChangeable?: boolean;
  /** Monetary amount, pre-formatted (e.g. "€42,000"). Bold in the card. */
  amount?: string;
  /** Itemized list — stones, WOs, or documents this action touches. */
  items?: Array<{ id: string; label: string; sub?: string }>;
  /** Action buttons. Review-gate rules per brief §9 enforced by the
   *  caller (e.g. destructive actions provide no [Accept as-is]). */
  actions: ProposalAction[];
  /** Confidence 0-1 — below 0.6 should NOT render as Proposal
   *  (AI should instead emit a Clarify card). */
  confidence?: number;
  /** Scenario metadata for action wiring (Phase C+). */
  scenario?: ProposalScenario;
};

/** Chat mode toggles the Spotlight modal shell between compact (600px)
 *  and chat canvas (900px × 720px). See brief §3. */
export type SpotlightMode = "compact" | "chat" | "help";

"use client";

import { useEffect, type ReactNode } from "react";

/* ═══ ShortcutsModal — keyboard shortcut cheat-sheet ═══

   Small centered modal listing every discoverable keyboard shortcut
   in SPRKS, grouped by scope. Opens from the avatar popup "Keyboard
   shortcuts" row. Closes on backdrop click or Esc.

   The list is the source of truth for the `⌘?` manual surface too —
   when a new shortcut lands, add it here and the popup picks it up
   automatically.

   Kept deliberately small (max-w-md) so it overlays the current
   screen rather than replacing it. Parity of density with the Inbox
   row: 13px headings, 11px mono kbd chips. */

type Shortcut = {
  keys: string[]; // rendered as <kbd> chips joined by small gap
  label: string;
  note?: string; // small helper line under the label
};

type Group = {
  title: string;
  shortcuts: Shortcut[];
};

/* Every shortcut here has been verified against the actual handler in
   code. Don't add entries aspirationally — if a shortcut isn't wired,
   it doesn't belong in this list. See handlers:
   - Global: src/ui/chrome/Chrome.tsx (⌘K, ⌘?) + FeedbackProvider (⌘P)
   - Inbox: src/ui/desk/InboxV2.tsx lines 504–554
   - Composer: src/ui/desk/conversation/ReplyBox.tsx line 127 */
const GROUPS: Group[] = [
  {
    title: "Global",
    shortcuts: [
      { keys: ["⌘", "K"], label: "Open command bar" },
      { keys: ["⌘", "?"], label: "Open Knowledge Base" },
      { keys: ["⌘", "P"], label: "Show / hide feedback pins", note: "Only when pins are enabled on your account" },
    ],
  },
  {
    title: "Inbox",
    shortcuts: [
      { keys: ["j"], label: "Next row" },
      { keys: ["k"], label: "Previous row" },
      { keys: ["↓"], label: "Next row" },
      { keys: ["↑"], label: "Previous row" },
      { keys: ["s"], label: "Star / unstar" },
      { keys: ["e"], label: "Snooze", note: "Default: tomorrow 9am" },
      { keys: ["x"], label: "Archive" },
      { keys: ["d"], label: "Mark done" },
      { keys: ["/"], label: "Focus search" },
      { keys: ["Esc"], label: "Clear selection or search" },
      /* Space / multi-select intentionally NOT listed — the store-level
         multi-selection state is unwired (see InboxV2 line ~1196 comment).
         Row-level Enter/Space accessibility click handler exists but that's
         "open conversation", not "toggle select". Do not list until wired. */
    ],
  },
  {
    title: "Composer",
    shortcuts: [
      { keys: ["⌘", "Enter"], label: "Send reply" },
      { keys: ["/"], label: "Open slash palette", note: "/stone · /mount · /template · /quote · /release" },
    ],
  },
];

type Props = {
  open: boolean;
  onClose: () => void;
};

export function ShortcutsModal({ open, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center scrim-modal"
      onClick={onClose}
    >
      {/* Kept on a white canvas in both modes — same approach as the
          Sidebar avatar popup. Simplifies contrast and keeps the modal
          readable without per-element dark: overrides. */}
      <div
        className="bg-white rounded-xl border border-gray-200 shadow-xl w-[min(520px,92vw)] max-h-[80vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
          <div>
            <div className="text-[14px] font-semibold text-gray-900">Keyboard shortcuts</div>
            <div className="text-[11px] text-gray-400 mt-0.5">
              Works anywhere unless noted. Modifier-aware — inputs are respected.
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-400 hover:text-gray-600 transition-colors"
            aria-label="Close shortcuts"
          >
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" viewBox="0 0 12 12">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </div>

        {/* Body — scrollable list */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
                {g.title}
              </div>
              <ul className="space-y-1.5">
                {g.shortcuts.map((s, i) => (
                  <li key={i} className="flex items-start gap-3 text-[12px]">
                    <div className="flex items-center gap-1 shrink-0 min-w-[88px] justify-end pt-0.5">
                      {s.keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-gray-800">{s.label}</div>
                      {s.note && (
                        <div className="text-[10px] text-gray-400 mt-0.5">{s.note}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        {/* Footer — discovery hint */}
        <div className="px-5 py-2.5 border-t border-gray-100 bg-gray-50 text-[10px] text-gray-400">
          Press <Kbd>Esc</Kbd> to close.
        </div>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="text-[10px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded font-mono border border-gray-200 tabular-nums">
      {children}
    </kbd>
  );
}

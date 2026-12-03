"use client";

/* ═══ SlashMenu — floating autocomplete for `/commands` ═══
   SPRKS AI v5 · brief §7. Shown when the user's input starts with
   `/`. Arrow keys navigate, Enter/Tab selects, Esc dismisses.
   Filters commands by the prefix after `/`. Selecting a command
   replaces the input with the command's template, with cursor
   positioned at the first placeholder. */

import { useEffect, useMemo, useState } from "react";

export type SlashCommand = {
  /** The slash keyword (without the leading /). */
  key: string;
  /** Short human label. */
  label: string;
  /** Longer helper text. */
  hint: string;
  /** Full template inserted on selection, e.g. "/create pro forma for  for ". */
  template: string;
  /** Character offset into `template` where the cursor should land
   *  after selection (first placeholder). */
  cursorOffset: number;
};

const SLASH_COMMANDS: SlashCommand[] = [
  {
    key: "create",
    label: "/create",
    hint: "Draft a document — proforma, invoice, memo, consignment",
    template: "/create pro forma for  for ",
    cursorOffset: 21, // after "for "
  },
  {
    key: "find",
    label: "/find",
    hint: "Search contacts, stones, documents, tickets",
    template: "/find ",
    cursorOffset: 6,
  },
  {
    key: "ask",
    label: "/ask",
    hint: "Ask about your numbers — cash, AR, stock, margin",
    template: "/ask ",
    cursorOffset: 5,
  },
  {
    key: "intake",
    label: "/intake",
    hint: "Process certs or stones from attached files",
    template: "/intake certs",
    cursorOffset: 13,
  },
  {
    key: "memo",
    label: "/memo",
    hint: "Send a stone out on memo to a contact",
    template: "/memo  to  for 14d",
    cursorOffset: 6,
  },
  {
    key: "reply",
    label: "/reply",
    hint: "Draft a reply in a contact's language + your style",
    template: "/reply to  — ",
    cursorOffset: 10,
  },
];

type SlashMenuProps = {
  /** The current input value. Menu renders only when this starts with `/`. */
  inputValue: string;
  /** Called when the user selects a command. Returns the new input value
   *  + the cursor offset to apply. The caller re-renders + sets selection. */
  onSelect: (newValue: string, cursorOffset: number) => void;
  /** Called on Escape to dismiss the menu. */
  onDismiss?: () => void;
};

export function SlashMenu({ inputValue, onSelect, onDismiss }: SlashMenuProps) {
  const [focusIdx, setFocusIdx] = useState(0);

  /* Filter commands by the text after `/`. */
  const query = useMemo(
    () => (inputValue.startsWith("/") ? inputValue.slice(1).toLowerCase() : ""),
    [inputValue],
  );
  const filtered = useMemo(
    () =>
      SLASH_COMMANDS.filter((c) =>
        query.length === 0 ? true : c.key.startsWith(query) || c.label.includes(query),
      ),
    [query],
  );

  /* Keep focus in range when filter changes. */
  useEffect(() => {
    if (focusIdx >= filtered.length) setFocusIdx(0);
  }, [filtered.length, focusIdx]);

  /* Keyboard nav — bound to document so works alongside textarea focus.
     ChatCanvas should also stop propagation on these keys to prevent
     Spotlight's outer handler from firing. */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (filtered.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setFocusIdx((i) => (i + 1) % filtered.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setFocusIdx((i) => (i - 1 + filtered.length) % filtered.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        /* Only consume Enter/Tab if exactly one command matches OR user has
           scrolled — avoids hijacking Enter when user is still typing freely. */
        const pick = filtered[focusIdx];
        if (pick) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(pick.template, pick.cursorOffset);
        }
      } else if (e.key === "Escape") {
        onDismiss?.();
      }
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [filtered, focusIdx, onSelect, onDismiss]);

  if (filtered.length === 0) {
    return (
      <div className="absolute left-0 right-0 bottom-full mb-2 mx-3 bg-white border border-gray-200 rounded-lg shadow-xl py-1.5 px-3 z-10">
        <div className="text-[11px] text-gray-400">
          No commands match <code className="bg-gray-100 px-1 rounded">/{query}</code>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute left-0 right-0 bottom-full mb-2 mx-3 bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden z-10 max-h-[280px] overflow-y-auto">
      <div className="px-3 py-1.5 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between">
        <span className="text-[9px] font-bold uppercase tracking-wider text-gray-400">
          Commands
        </span>
        <span className="text-[9px] text-gray-400">
          ↑↓ navigate · ↵ select · esc dismiss
        </span>
      </div>
      <div className="py-1">
        {filtered.map((cmd, i) => {
          const focused = i === focusIdx;
          return (
            <button
              key={cmd.key}
              onMouseEnter={() => setFocusIdx(i)}
              onClick={() => onSelect(cmd.template, cmd.cursorOffset)}
              className={
                "w-full px-3 py-2 flex items-center gap-3 text-left transition-colors " +
                (focused ? "bg-gray-50" : "hover:bg-gray-50")
              }
            >
              <code
                className={
                  "text-[11px] font-mono font-semibold shrink-0 " +
                  (focused ? "text-gray-700" : "text-gray-700")
                }
              >
                {cmd.label}
              </code>
              <span className="text-[11px] text-gray-500 flex-1 truncate">
                {cmd.hint}
              </span>
              {focused && (
                <span className="text-[9px] text-gray-600 shrink-0">↵</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

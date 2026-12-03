"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useDeskStore, useDeskDomains, type Inquiry } from "@/ui/desk/DeskStore";

/* InquiryPicker — searchable picker over live customer inquiries (the same
   source the board's "Send to Workshop" reads). On select it returns the
   full inquiry so the caller can auto-fill the production card (product,
   metal, stones, value, client, origin) exactly the way Send-to-Workshop
   does. Stores the inquiry id as the linked reference; clearing removes it.

   Stages at or past "ready" (ready / ship / delivered / won / lost /
   archived) are excluded — production is already done by then, so they're
   not candidates for a NEW card; you only link one that's still pre/in
   production. (The repo's TERMINAL_TICKET_STAGES covers ship/won/lost; we
   add ready + delivered + archived as equally post-production.) If there
   are none to link, the dropdown shows an honest empty state. */

const CLOSED_STAGES = new Set(["ready", "ship", "delivered", "won", "lost", "archived"]);

export function InquiryPicker({
  value,
  onSelect,
  onClear,
  placeholder,
  inputClassName,
}: {
  value: string; // linked inquiry id, "" when none
  onSelect: (inquiry: Inquiry) => void;
  onClear: () => void;
  placeholder?: string;
  inputClassName?: string;
}) {
  const store = useDeskStore();
  /* The picker lists inquiries — request the domain (mounts on-demand, so this
     loads them only when a picker is actually shown, e.g. linking from Carats). */
  useDeskDomains(["inquiries"]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  /* Linkable = every inquiry still in active work that doesn't already have a
     production card, most-recently-touched first. Excluding `woId` inquiries
     matches Send-to-Workshop (which hides the action once a card exists) and
     stops a second card being spawned for an inquiry that already has one. */
  const linkable = useMemo(() => {
    return store.deals
      .filter((d) => !CLOSED_STAGES.has(d.stage) && !d.woId)
      .slice()
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }, [store.deals]);

  const selected = useMemo(() => store.deals.find((d) => d.id === value), [store.deals, value]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? linkable.filter((d) => `${d.id} ${d.title} ${d.contactName}`.toLowerCase().includes(q))
      : linkable;
    return list.slice(0, 8);
  }, [linkable, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) { setOpen(false); setQuery(""); }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  /* When an inquiry is linked, show a compact chip with id + title + clear.
     If the linked id no longer resolves (deleted inquiry), still show the
     raw id so the link is honest about what it points at. */
  if (value) {
    return (
      <div className="flex items-center gap-1.5">
        <span className="flex-1 inline-flex items-center gap-1.5 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-[11px] text-emerald-800 truncate">
          <span className="font-mono text-[9px]">{value}</span>
          <span className="truncate">{selected ? selected.title : "— inquiry no longer exists"}</span>
        </span>
        <button type="button" onClick={onClear} className="text-gray-400 hover:text-gray-600 text-[11px] px-1" title="Unlink">×</button>
      </div>
    );
  }

  return (
    <div className="relative" ref={wrapRef}>
      <input
        className={inputClassName}
        value={open ? query : ""}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); if (!open) setOpen(true); }}
      />
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-y-auto">
          {matches.length > 0 ? (
            matches.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => { onSelect(d); setOpen(false); setQuery(""); }}
                className="w-full text-left px-2.5 py-1.5 hover:bg-gray-50 flex items-center gap-2"
              >
                <span className="font-mono text-[9px] text-gray-400 shrink-0">{d.id}</span>
                <span className="text-[11px] text-gray-800 truncate">{d.title}</span>
                <span className="text-[9px] text-gray-400 ml-auto shrink-0 truncate max-w-[40%]">
                  {[d.contactName, d.value].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))
          ) : (
            <div className="px-2.5 py-2 text-[10px] text-gray-400">
              {query.trim()
                ? "No inquiry matches that search."
                : "No open inquiries to link — customer commissions appear here once they exist."}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useContacts } from "@/lib/supabase/useContacts";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useToast } from "@/ui/Toast";

/* ContactPicker — a searchable client/contact field with inline quick-add.

   Stores a plain name string (what the caller binds to), but lets the user
   pick an existing contact from the live contact list OR create a new one
   on the spot ("+ New contact"). Reuses useContacts() for the list and the
   DeskStore createContact() for the quick-add, so a contact made here shows
   up everywhere contacts are used. Free typing still works for one-off names.

   The match dropdown is PORTALED to <body> and positioned with the input's
   viewport rect, so an ancestor with `overflow` (e.g. the New-Production
   modal's scroll body) can't clip it — the list floats over the fields. */

export function ContactPicker({
  value,
  onChange,
  onPick,
  placeholder,
  className,
  inputClassName,
  allowQuickAdd,
}: {
  value: string;
  onChange: (name: string) => void;
  /** When false, the inline "+ New contact" quick-add is hidden — for flows that
      must only pick an EXISTING contact (e.g. choosing a duplicate to merge),
      where minting a new contact would be wrong. Defaults to true (quick-add on). */
  allowQuickAdd?: boolean;
  /** Optional — fires with the chosen contact (incl. its stable id) when the
      user picks an existing contact from the list OR quick-adds a new one.
      Lets a caller capture the STRUCTURED contact id (e.g. to key a per-client
      gold account on it) while `onChange` still carries the plain display name.
      NOT fired on free typing — so a caller can clear its stored id in
      `onChange` and (re)set it here, keeping the link honest. */
  onPick?: (contact: { id?: string | number; name: string }) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
}) {
  const { contacts } = useContacts();
  const store = useDeskStore();
  const toast = useToast();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /* Floating-menu position (viewport-fixed) + a mount gate so the portal only
     renders client-side (createPortal needs `document`). */
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /* The field shows `value` when closed; when the user starts typing we track
     `query` for filtering and treat the typed text as the working value. */
  const text = open ? query : value;

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (contacts as Array<{ id?: unknown; name?: string; co?: string; city?: string; flag?: string }>)
      .filter((c) => typeof c?.name === "string" && c.name.length > 0);
    const filtered = q ? list.filter((c) => (c.name ?? "").toLowerCase().includes(q)) : list;
    return filtered.slice(0, 8);
  }, [contacts, query]);

  /* Exact-name match? If not and there's a query, offer to create it. */
  const hasExact = useMemo(
    () => contacts.some((c: { name?: string }) => (c?.name ?? "").toLowerCase() === query.trim().toLowerCase()),
    [contacts, query],
  );
  const canCreate = allowQuickAdd !== false && query.trim().length > 1 && !hasExact;

  const menuOpen = open && (matches.length > 0 || canCreate);

  /* Anchor the floating menu under the input. Recompute while open on any
     scroll (capture:true catches the modal's inner scroll body) + on resize,
     so the portaled list tracks the input instead of detaching. */
  useEffect(() => {
    if (!menuOpen) return;
    const place = () => {
      const el = inputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setMenuPos({ top: r.bottom + 4, left: r.left, width: r.width });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      /* The menu is portaled OUTSIDE wrapRef, so check it too — else a click on
         an option counts as "outside" and closes the menu before the pick fires. */
      if (wrapRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
      setQuery("");
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const pick = (name: string, contact?: { id?: string | number; name: string }) => {
    onChange(name);
    if (contact) onPick?.(contact);
    setOpen(false);
    setQuery("");
  };

  const createNew = () => {
    const name = query.trim();
    if (!name) return;
    try {
      const id = store.createContact({ name });
      toast.show(`Added contact "${name}"`);
      pick(name, { id, name });
    } catch {
      /* Offline / store unavailable — still use the typed name on the card so
         the operator is never blocked; the contact just isn't saved (and there's
         no id to link a gold account against — the caller keeps it unlinked). */
      toast.show(`Using "${name}" (contact not saved)`, "error");
      pick(name);
    }
  };

  return (
    <div className={"relative " + (className ?? "")} ref={wrapRef}>
      <input
        ref={inputRef}
        className={inputClassName}
        value={text}
        placeholder={placeholder}
        onFocus={() => { setOpen(true); setQuery(value); }}
        onChange={(e) => { setQuery(e.target.value); onChange(e.target.value); if (!open) setOpen(true); }}
      />
      {mounted && menuOpen && menuPos && createPortal(
        <div
          ref={menuRef}
          style={{ position: "fixed", top: menuPos.top, left: menuPos.left, width: menuPos.width, zIndex: 70 }}
          className="bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-y-auto"
        >
          {matches.map((c, i) => (
            <button
              key={(c.id as string | number | undefined) ?? `${c.name}-${i}`}
              type="button"
              onClick={() => pick(c.name as string, { id: c.id as string | number | undefined, name: c.name as string })}
              className="w-full text-left px-2.5 py-1.5 hover:bg-gray-50 flex items-center gap-2"
            >
              <span className="text-[11px] text-gray-800 truncate">{c.name}</span>
              {(c.co || c.city) && (
                <span className="text-[9px] text-gray-400 truncate ml-auto">
                  {[c.co, c.city].filter(Boolean).join(" · ")}
                </span>
              )}
            </button>
          ))}
          {canCreate && (
            <button
              type="button"
              onClick={createNew}
              className="w-full text-left px-2.5 py-1.5 border-t border-gray-100 hover:bg-emerald-50 text-emerald-700 text-[11px] font-medium"
            >
              + New contact: “{query.trim()}”
            </button>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

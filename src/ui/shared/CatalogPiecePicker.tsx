"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAllPieces, ALL_CATEGORIES, type CatalogPiece, type Category } from "@/data/catalog";

/* CatalogPiecePicker — searchable + browsable picker over the OJ catalog. On
   select it returns the full CatalogPiece so the caller can auto-fill (product,
   metal, stones, size, value). Stores the piece id as the linked reference.
   Clearing removes the link. Reuses useAllPieces() (seed + overrides + Supabase).

   The open dropdown offers category filter chips (Rings / Earrings / Bracelet …)
   and, when browsing, groups results under category headers — so a piece type can
   be found by KIND, not only by typing its name. The panel flips upward when there
   isn't room below (it lives inside a scrolling modal, and a lower batch row would
   otherwise clip it). */

const MAX_RESULTS = 40;

export function CatalogPiecePicker({
  value,
  onSelect,
  onClear,
  placeholder,
  inputClassName,
}: {
  value: string; // linked piece id, "" when none
  onSelect: (piece: CatalogPiece) => void;
  onClear: () => void;
  placeholder?: string;
  inputClassName?: string;
}) {
  const pieces = useAllPieces();
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<Category | "">(""); // active category filter; "" = All
  const wrapRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(() => pieces.find((p) => p.id === value), [pieces, value]);

  /* Categories that actually have pieces, ordered by the canonical list — the
     chip row only ever offers types the catalog can deliver. */
  const presentCats = useMemo(() => {
    const have = new Set(pieces.filter((p) => !p.archived).map((p) => p.category));
    return ALL_CATEGORIES.filter((c) => have.has(c));
  }, [pieces]);

  const q = query.trim().toLowerCase();

  /* Filtered list — text query (id / name / category / subcategory) AND the active
     category chip. Capped so a large catalog can't render thousands of rows. */
  const matches = useMemo(() => {
    let list = pieces.filter((p) => !p.archived); // never offer an archived piece for a new link
    if (cat) list = list.filter((p) => p.category === cat);
    if (q) list = list.filter((p) => `${p.id} ${p.name} ${p.category} ${p.subcategory ?? ""}`.toLowerCase().includes(q));
    return list.slice(0, MAX_RESULTS);
  }, [pieces, cat, q]);

  /* Browse view — no text and no chip: group results under category headers so the
     catalog reads as Rings / Earrings / Bracelet …. Otherwise a flat filtered list. */
  const grouped = !q && !cat;
  const groups = useMemo(() => {
    if (!grouped) return [] as { cat: Category; items: CatalogPiece[] }[];
    const byCat = new Map<Category, CatalogPiece[]>();
    for (const p of matches) {
      const arr = byCat.get(p.category) ?? [];
      arr.push(p);
      byCat.set(p.category, arr);
    }
    return presentCats.filter((c) => byCat.has(c)).map((c) => ({ cat: c, items: byCat.get(c)! }));
  }, [grouped, matches, presentCats]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) { setOpen(false); setQuery(""); setCat(""); }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  /* Open the panel; flip it upward when there isn't enough room below (the picker
     sits in a scrolling modal — a lower batch row clips a downward dropdown). */
  const openPanel = () => {
    const r = wrapRef.current?.getBoundingClientRect();
    setOpenUp(r ? window.innerHeight - r.bottom < 300 : false);
    setOpen(true);
  };

  /* When a piece is linked, show a compact chip with the name + clear. */
  if (selected) {
    return (
      <div className="flex items-center gap-1.5">
        <span className="flex-1 inline-flex items-center gap-1.5 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-[11px] text-emerald-800 truncate">
          <span className="font-mono text-[9px]">{selected.id}</span>
          <span className="truncate">{selected.name}</span>
        </span>
        <button type="button" onClick={onClear} className="text-gray-400 hover:text-gray-600 text-[11px] px-1" title="Unlink">×</button>
      </div>
    );
  }

  const pieceRow = (p: CatalogPiece) => (
    <button
      key={p.id}
      type="button"
      onClick={() => { onSelect(p); setOpen(false); setQuery(""); setCat(""); }}
      className="w-full text-left px-2.5 py-1.5 hover:bg-gray-50 flex items-center gap-2"
    >
      <span className="font-mono text-[9px] text-gray-400 shrink-0">{p.id}</span>
      <span className="text-[11px] text-gray-800 truncate">{p.name}</span>
      <span className="text-[9px] text-gray-400 ml-auto shrink-0">
        {[p.subcategory ?? p.category, p.baseSpec?.metal].filter(Boolean).join(" · ")}
      </span>
    </button>
  );

  return (
    <div className="relative" ref={wrapRef}>
      <input
        className={inputClassName}
        value={open ? query : ""}
        placeholder={placeholder}
        onFocus={openPanel}
        onChange={(e) => { setQuery(e.target.value); if (!open) openPanel(); }}
      />
      {open && (
        <div className={"absolute left-0 right-0 z-50 bg-white border border-gray-200 rounded-lg shadow-lg max-h-72 overflow-y-auto " + (openUp ? "bottom-full mb-1" : "top-full mt-1")}>
          {/* Category filter chips — find pieces by type, not just by name. */}
          {presentCats.length > 0 && (
            <div className="sticky top-0 z-10 flex flex-wrap gap-1 px-2 py-1.5 bg-white border-b border-gray-100">
              <button
                type="button"
                onClick={() => setCat("")}
                className={"px-2 py-0.5 rounded-md text-[10px] font-medium border " + (cat === "" ? "bg-gray-100 border-gray-400 text-gray-900" : "bg-white border-gray-200 text-gray-500 hover:bg-gray-50")}
              >All</button>
              {presentCats.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCat((prev) => (prev === c ? "" : c))}
                  className={"px-2 py-0.5 rounded-md text-[10px] font-medium border " + (cat === c ? "bg-gray-100 border-gray-400 text-gray-900" : "bg-white border-gray-200 text-gray-500 hover:bg-gray-50")}
                >{c}</button>
              ))}
            </div>
          )}

          {/* Results — grouped by category when browsing, else flat. */}
          {matches.length === 0 ? (
            <div className="px-2.5 py-3 text-center text-[11px] text-gray-400">No catalog pieces match.</div>
          ) : grouped ? (
            groups.map((g) => (
              <div key={g.cat}>
                <div className="px-2.5 pt-1.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wide text-gray-400 bg-gray-50/60">{g.cat}</div>
                {g.items.map(pieceRow)}
              </div>
            ))
          ) : (
            matches.map(pieceRow)
          )}
        </div>
      )}
    </div>
  );
}

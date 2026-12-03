"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { alertDialog } from "@/ui/confirm";
import { icons } from "@/ui/Icons";
import { AltSvg } from "@/ui/AltSvg";
import { NavIcon } from "@/ui/NavIcon";
import {
  ICON_ALTS,
  findAltById,
  readOverrides,
  writeOverrides,
  type IconOverrides,
  type IconAlt,
} from "@/data/icon-alternatives";

/* IconsTab — sidebar icon picker + curation surface, lives at
   Settings → Systems → Icons.

   Three actions per alternative tile:
     • Click body  → PICK (live override, persists in localStorage,
                     applies instantly to the sidebar in this browser)
     • Hover ✓ (top-right) → mark as preferred ("more like this")
     • Hover ✕ (top-left)  → mark for removal ("don't show me this again")

   ✓ / ✕ are mutually exclusive per tile and persist in localStorage.

   Per-row inspiration: 📎 button at the end of each row expands an inline
   panel where Ben can paste / drop / upload reference screenshots.
   Inspirations are auto-compressed to ≤512px JPEG, persist in
   localStorage, and are draggable directly into chat as image attachments.

   Use "Copy guidance" to dump picks + likes + dislikes + inspiration
   counts as a paste-back block for Claude to refine the alternatives
   source. Multiple paste rounds supported — Claude removes flagged alts,
   logs them in src/docs/icon-rejection-history.md so they don't get
   resuggested, and seeds new ones in the style of liked picks +
   inspiration screenshots. */

type RowGroup = "standalone" | "desk" | "br-entity";
type Row = {
  id: string;
  label: string;
  currentKey: string;
  group: RowGroup;
  indent?: 0 | 1 | 2 | 3;
  topGroup?: boolean;
};

const ROWS: Row[] = [
  { id: "cockpit",      label: "Cockpit",       currentKey: "cockpit",    group: "standalone", topGroup: true },
  { id: "sf-dash",      label: "Overview",      currentKey: "dash",       group: "desk", topGroup: true },
  { id: "inbox",        label: "Inbox",         currentKey: "inbox",      group: "desk" },
  { id: "team",         label: "Team",          currentKey: "team",       group: "desk" },
  { id: "sf-pipe",      label: "Inquiries",     currentKey: "funnel",     group: "desk" },
  { id: "sf-opps",      label: "Trade",      currentKey: "agents",     group: "desk" },
  { id: "appointments", label: "Appointments",  currentKey: "cal",        group: "desk" },
  { id: "contacts",     label: "Contacts",      currentKey: "contacts",   group: "desk" },
  { id: "br-dash",      label: "Overview",      currentKey: "dash",       group: "br-entity", indent: 1, topGroup: true },
  { id: "br-movements", label: "Movements",     currentKey: "orders",     group: "br-entity", indent: 1 },
  { id: "br-stock",     label: "Stock",         currentKey: "inventory",  group: "br-entity", indent: 1 },
  { id: "br-natural",   label: "Natural",       currentKey: "diamond",    group: "br-entity", indent: 2 },
  { id: "br-lab",       label: "Lab-Grown",     currentKey: "lab",        group: "br-entity", indent: 2 },
  { id: "br-gems",      label: "Gems",          currentKey: "gem",        group: "br-entity", indent: 2 },
  { id: "br-prod",      label: "Production",    currentKey: "production", group: "br-entity", indent: 1 },
  { id: "br-docs",      label: "Documents",     currentKey: "docs",       group: "br-entity", indent: 1 },
  { id: "br-acct",      label: "Books",         currentKey: "accounting", group: "br-entity", indent: 1 },
];

const ENTITY_DOT = "#10b981";
/* Storage keys bumped to v2 when the chooser switched from index-based
   to id-based marks. v1 data is orphaned (different key, never read). */
const LIKES_KEY = "sprks-icon-likes-v2";
const DISLIKES_KEY = "sprks-icon-dislikes-v2";
const INSPIRATION_KEY = "sprks-icon-inspiration-v1";
const MAX_INSPIRATION_PX = 512;
const INSPIRATION_LIMIT = 3;

/** Map of rowKey → array of alt IDs (NOT indices). Marks survive
    source-file edits because they're tied to permanent ids. */
type RatingMap = Record<string, string[]>;
type InspirationMap = Record<string, string[]>;

function readRating(storageKey: string): RatingMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeRating(storageKey: string, value: RatingMap) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {}
}

function readInspiration(): InspirationMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(INSPIRATION_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeInspiration(value: InspirationMap) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(INSPIRATION_KEY, JSON.stringify(value));
  } catch (err) {
    // Quota exceeded — most likely cause. Surface it so user knows.
    alertDialog({
      title: "Couldn't save reference image",
      body: "localStorage is full. Remove some inspirations first.",
      tone: "red",
    });
    throw err;
  }
}

/* Compress a pasted/dropped/uploaded image to a small JPEG data URL so
   localStorage doesn't fill up. Aspect ratio preserved, longest edge
   capped at MAX_INSPIRATION_PX, JPEG quality 0.85. */
async function compressToDataUrl(file: File | Blob): Promise<string> {
  const sourceUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(
        1,
        MAX_INSPIRATION_PX / Math.max(img.width, img.height),
      );
      const w = Math.round(img.width * ratio);
      const h = Math.round(img.height * ratio);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(sourceUrl);
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = sourceUrl;
  });
}

/* Render a composite "review sheet" PNG: one row per nav entry that has
   any marked content, with sections for ✓ liked, ✕ disliked, ⭐ picked,
   and 📎 inspiration screenshots. Each tile is framed in its category
   colour and labeled with name + index for unambiguous reference back to
   icon-alternatives.ts. Returns a data: URL for use in <img>. */
async function renderReviewSheet(
  rows: { id: string; label: string; currentKey: string }[],
  state: {
    likes: RatingMap;
    dislikes: RatingMap;
    inspiration: InspirationMap;
    choices: IconOverrides;
  },
): Promise<string> {
  const TILE = 56;
  const TILE_GAP = 10;
  const LABEL_W = 160;
  const ROW_PAD_Y = 14;
  const TILE_LABEL_H = 18;
  const ROW_H = TILE + TILE_LABEL_H + ROW_PAD_Y * 2;
  const HEADER_H = 56;
  const FOOTER_H = 28;
  const SIDE_PAD = 20;

  type Cell =
    | { kind: "like" | "dislike" | "pick"; alt: IconAlt }
    | { kind: "inspiration"; dataUrl: string; idx: number };

  const rowCells: { row: typeof rows[number]; cells: Cell[] }[] = rows.map((r) => {
    const k = r.currentKey;
    const cells: Cell[] = [];
    const pickId = state.choices[k];
    if (pickId) {
      const alt = findAltById(k, pickId);
      if (alt) cells.push({ kind: "pick", alt });
    }
    for (const altId of state.likes[k] ?? []) {
      const alt = findAltById(k, altId);
      if (alt) cells.push({ kind: "like", alt });
    }
    for (const altId of state.dislikes[k] ?? []) {
      const alt = findAltById(k, altId);
      if (alt) cells.push({ kind: "dislike", alt });
    }
    (state.inspiration[k] ?? []).forEach((dataUrl, idx) =>
      cells.push({ kind: "inspiration", dataUrl, idx }),
    );
    return { row: r, cells };
  });

  const maxCells = Math.max(1, ...rowCells.map((r) => r.cells.length));
  const W = SIDE_PAD * 2 + LABEL_W + maxCells * (TILE + TILE_GAP);
  const H = HEADER_H + FOOTER_H + rowCells.length * ROW_H;

  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.scale(dpr, dpr);

  // Background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = "#0f172a";
  ctx.font = "600 16px Inter, system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("Sidebar Icons — review sheet", SIDE_PAD, 28);
  ctx.fillStyle = "#64748b";
  ctx.font = "12px Inter, system-ui, sans-serif";
  ctx.fillText(
    "Frames: ⭐ blue = picked  ✓ green = liked  ✕ red = remove  📎 amber = inspiration",
    SIDE_PAD,
    46,
  );

  const drawSvgInner = async (
    inner: string,
    x: number,
    y: number,
    size: number,
    filled: boolean,
    viewboxSize: number,
  ) => {
    const stroke = "currentColor";
    const fill = filled ? "currentColor" : "none";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${viewboxSize} ${viewboxSize}" fill="${fill}" stroke="${stroke}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" color="#111827">${inner}</svg>`;
    const url = "data:image/svg+xml;base64," + btoa(svg);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("svg load failed"));
      img.src = url;
    });
    ctx.drawImage(img, x, y, size, size);
  };

  const drawRasterImg = async (
    dataUrl: string,
    x: number,
    y: number,
    size: number,
  ) => {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("img load failed"));
      img.src = dataUrl;
    });
    // Object-fit: contain
    const scale = Math.min(size / img.width, size / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
  };

  // Rows
  for (let r = 0; r < rowCells.length; r++) {
    const { row, cells } = rowCells[r];
    const yTop = HEADER_H + r * ROW_H;
    const yTile = yTop + ROW_PAD_Y;

    // Row separator
    if (r > 0) {
      ctx.strokeStyle = "#e5e7eb";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(SIDE_PAD, yTop);
      ctx.lineTo(W - SIDE_PAD, yTop);
      ctx.stroke();
    }

    // Row label
    ctx.fillStyle = "#0f172a";
    ctx.font = "600 13px Inter, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(row.label, SIDE_PAD, yTile + TILE / 2 + 4);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.fillText(`(${row.currentKey})`, SIDE_PAD, yTile + TILE / 2 + 20);

    // Cells
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      const x = SIDE_PAD + LABEL_W + c * (TILE + TILE_GAP);

      // Frame colour by kind
      const frame =
        cell.kind === "pick"
          ? "#2563eb"
          : cell.kind === "like"
            ? "#10b981"
            : cell.kind === "dislike"
              ? "#ef4444"
              : "#f59e0b";

      // Tile background
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, yTile, TILE, TILE);

      // Frame
      ctx.strokeStyle = frame;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, yTile + 1, TILE - 2, TILE - 2);

      // Render the icon / image
      const innerPadding = 8;
      try {
        if (cell.kind === "inspiration") {
          await drawRasterImg(
            cell.dataUrl,
            x + 2,
            yTile + 2,
            TILE - 4,
          );
        } else {
          const viewboxSize = cell.alt.size ?? 16;
          await drawSvgInner(
            cell.alt.inner,
            x + innerPadding,
            yTile + innerPadding,
            TILE - innerPadding * 2,
            !!cell.alt.filled,
            viewboxSize,
          );
        }
      } catch {
        // skip on error
      }

      // Strike-through overlay for dislikes
      if (cell.kind === "dislike") {
        ctx.strokeStyle = "rgba(239, 68, 68, 0.7)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 4, yTile + 4);
        ctx.lineTo(x + TILE - 4, yTile + TILE - 4);
        ctx.stroke();
      }

      // Label below
      const tag =
        cell.kind === "pick"
          ? "⭐"
          : cell.kind === "like"
            ? "✓"
            : cell.kind === "dislike"
              ? "✕"
              : "📎";
      const name =
        cell.kind === "inspiration"
          ? `ref ${cell.idx + 1}`
          : `${cell.alt.name} (${cell.alt.id})`;
      ctx.fillStyle = "#475569";
      ctx.font = "10px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      const labelY = yTile + TILE + 12;
      const labelText = `${tag} ${name}`;
      // Truncate label if too wide
      const maxW = TILE + TILE_GAP - 2;
      let toDraw = labelText;
      while (ctx.measureText(toDraw).width > maxW && toDraw.length > 4) {
        toDraw = toDraw.slice(0, -1);
      }
      if (toDraw !== labelText) toDraw = toDraw.slice(0, -1) + "…";
      ctx.fillText(toDraw, x + TILE / 2, labelY);
    }
  }

  // Footer
  ctx.fillStyle = "#94a3b8";
  ctx.font = "10px Inter, system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(
    "Generated by Settings → Icons · drag this image into chat",
    W - SIDE_PAD,
    H - 10,
  );

  return canvas.toDataURL("image/png");
}

/* Dark-mode density preview — renders every sidebar icon at its actual 16px
   sidebar size on a dark sidebar-mimicking strip. Catches the case where one
   icon is denser or visually heavier than its neighbors (e.g. a base64 photo
   alt rendering as a black silhouette before the global invert filter ships).
   No interaction; visual proof only. */
function DarkModeDensityStrip({ rows, choices }: { rows: Row[]; choices: IconOverrides }) {
  return (
    <div className="mb-4 rounded-lg border border-gray-200 overflow-hidden">
      <div className="px-3 py-2 text-[11px] font-medium text-gray-600 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
        <span>Dark-mode density check — every icon at sidebar size (16px). Anything that pops as heavier or filled is a problem.</span>
        <span className="text-gray-400">All 16×16 · stroke-width 1.3</span>
      </div>
      <div className="px-3 py-3" style={{ background: "#0a0f1a", color: "#f3f4f6" }}>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          {rows.map((row) => {
            const altId = choices[row.currentKey];
            const alt = altId ? findAltById(row.currentKey, altId) : null;
            return (
              <div key={row.id} className="flex flex-col items-center gap-1" style={{ minWidth: 48 }}>
                <span className="opacity-[0.85] h-4 flex items-center justify-center">
                  {alt ? <AltSvg alt={alt} /> : <>{icons[row.currentKey] ?? null}</>}
                </span>
                <span className="text-[9px]" style={{ color: "#9ca3af" }}>{row.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function IconsTab() {
  const [mounted, setMounted] = useState(false);
  const [choices, setChoices] = useState<IconOverrides>({});
  const [likes, setLikes] = useState<RatingMap>({});
  const [dislikes, setDislikes] = useState<RatingMap>({});
  const [inspiration, setInspiration] = useState<InspirationMap>({});
  /* Which row's paste-slot is "armed" — i.e. the next ⌘V anywhere on the
     page drops the image into that row. Set when user clicks an empty
     slot. Reset after a successful paste so each paste is intentional. */
  const [armedPasteRow, setArmedPasteRow] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInputForRow = useRef<string | null>(null);

  useEffect(() => {
    setChoices(readOverrides());
    setLikes(readRating(LIKES_KEY));
    setDislikes(readRating(DISLIKES_KEY));
    setInspiration(readInspiration());
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    writeOverrides(choices);
  }, [choices, mounted]);

  useEffect(() => {
    if (!mounted) return;
    writeRating(LIKES_KEY, likes);
  }, [likes, mounted]);

  useEffect(() => {
    if (!mounted) return;
    writeRating(DISLIKES_KEY, dislikes);
  }, [dislikes, mounted]);

  useEffect(() => {
    if (!mounted) return;
    try {
      writeInspiration(inspiration);
    } catch {
      // already alerted in writeInspiration; ignore
    }
  }, [inspiration, mounted]);

  const changedCount = useMemo(
    () => Object.values(choices).filter((v) => typeof v === "string" && v.length > 0).length,
    [choices],
  );
  const likedCount = useMemo(
    () => Object.values(likes).reduce((acc, arr) => acc + arr.length, 0),
    [likes],
  );
  const dislikedCount = useMemo(
    () => Object.values(dislikes).reduce((acc, arr) => acc + arr.length, 0),
    [dislikes],
  );

  const setChoice = (key: string, altId: string) =>
    setChoices((c) => ({ ...c, [key]: altId }));
  const revertOne = (key: string) =>
    setChoices((c) => {
      const n = { ...c };
      delete n[key];
      return n;
    });

  const removeFromMap = (map: RatingMap, key: string, altId: string): RatingMap => {
    const cur = map[key] ?? [];
    if (!cur.includes(altId)) return map;
    const next = { ...map };
    const filtered = cur.filter((i) => i !== altId);
    if (filtered.length) next[key] = filtered;
    else delete next[key];
    return next;
  };
  const toggleInMap = (map: RatingMap, key: string, altId: string): RatingMap => {
    const cur = map[key] ?? [];
    if (cur.includes(altId)) return removeFromMap(map, key, altId);
    return { ...map, [key]: [...cur, altId] };
  };

  const toggleLike = (key: string, altId: string) => {
    setLikes((prev) => toggleInMap(prev, key, altId));
    setDislikes((prev) => removeFromMap(prev, key, altId));
  };
  const toggleDislike = (key: string, altId: string) => {
    setDislikes((prev) => toggleInMap(prev, key, altId));
    setLikes((prev) => removeFromMap(prev, key, altId));
  };

  const reset = () => setChoices({});
  const resetRatings = () => {
    setLikes({});
    setDislikes({});
  };

  const addInspiration = async (key: string, file: File | Blob) => {
    if (!file.type.startsWith("image/")) return false;
    try {
      const dataUrl = await compressToDataUrl(file);
      let added = false;
      setInspiration((prev) => {
        const cur = prev[key] ?? [];
        if (cur.length >= INSPIRATION_LIMIT) return prev;
        added = true;
        return { ...prev, [key]: [...cur, dataUrl] };
      });
      return added;
    } catch (err) {
      console.error("Failed to compress inspiration image", err);
      return false;
    }
  };
  const removeInspiration = (key: string, idx: number) => {
    setInspiration((prev) => {
      const cur = prev[key] ?? [];
      const next = { ...prev };
      const filtered = cur.filter((_, i) => i !== idx);
      if (filtered.length) next[key] = filtered;
      else delete next[key];
      return next;
    });
  };
  const totalInspiration = useMemo(
    () => Object.values(inspiration).reduce((acc, arr) => acc + arr.length, 0),
    [inspiration],
  );

  /* Review-sheet generator — composes a single PNG showing every marked
     tile (✓ green, ✕ red, picked blue) plus inspiration thumbnails per
     row. Ben drags this image into chat so Claude sees everything
     visually in one gesture. Re-renders whenever any input changes. */
  const [reviewSheetUrl, setReviewSheetUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!mounted) {
      setReviewSheetUrl(null);
      return;
    }
    let cancelled = false;
    const rowsWithContent = ROWS.filter((r) => {
      const k = r.currentKey;
      const liked = likes[k]?.length ?? 0;
      const disliked = dislikes[k]?.length ?? 0;
      const insp = inspiration[k]?.length ?? 0;
      const hasPick = !!choices[k];
      return liked || disliked || insp || hasPick;
    });
    if (!rowsWithContent.length) {
      setReviewSheetUrl(null);
      return;
    }
    (async () => {
      try {
        const url = await renderReviewSheet(rowsWithContent, {
          likes,
          dislikes,
          inspiration,
          choices,
        });
        if (!cancelled) setReviewSheetUrl(url);
      } catch (err) {
        console.error("Review-sheet render failed", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [likes, dislikes, inspiration, choices, mounted]);

  /* Global paste handler — when a row's slot is "armed", a ⌘V anywhere
     on the page drops the clipboard image into that row. Cleans up when
     the tab unmounts or the armed row changes. */
  useEffect(() => {
    if (!armedPasteRow) return;
    const handler = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      // Don't intercept paste into actual text inputs.
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const items = Array.from(e.clipboardData?.items ?? []);
      let didAdd = false;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            const ok = await addInspiration(armedPasteRow, blob);
            if (ok) didAdd = true;
          }
        }
      }
      if (didAdd) {
        e.preventDefault();
        setArmedPasteRow(null);
      }
    };
    window.addEventListener("paste", handler);
    return () => window.removeEventListener("paste", handler);
    // addInspiration is stable enough — it only depends on state setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armedPasteRow]);

  const handleSlotClick = (key: string) => {
    setArmedPasteRow(key);
    fileInputForRow.current = key;
    fileInputRef.current?.click();
  };
  const handleSlotDrop = async (key: string, files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) {
      if ((inspiration[key]?.length ?? 0) >= INSPIRATION_LIMIT) break;
      if (f.type.startsWith("image/")) await addInspiration(key, f);
    }
  };

  /* Push the entire chooser state to Claude via /api/icons-state.

     Two-mode response from the route:
     • mode "file" (local dev): server wrote icons-state.json at the
       repo root. Claude reads it via filesystem when Ben says "go".
     • mode "client-download" (Vercel / read-only filesystem): server
       sends the payload back; we trigger a browser download of
       icons-state.json. Ben drops the file into Claude chat manually.

     Either way, no error alert. The hand-off works on both surfaces. */
  const [pushBusy, setPushBusy] = useState(false);
  const [lastPushAt, setLastPushAt] = useState<string | null>(null);
  const pushToClaude = async () => {
    setPushBusy(true);
    try {
      const res = await fetch("/api/icons-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          choices,
          likes,
          dislikes,
          inspiration,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        const now = new Date();
        setLastPushAt(now.toLocaleTimeString());
        if (data.mode === "client-download" && data.payload) {
          /* Vercel / read-only filesystem: download the JSON locally
             so Ben can drop it into Claude chat. */
          const blob = new Blob(
            [JSON.stringify(data.payload, null, 2)],
            { type: "application/json" },
          );
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = data.filename ?? "icons-state.json";
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          alertDialog({
            title: "✓ icons-state.json downloaded.",
            body: `Drop the file into Claude chat and say "go" or "process my marks". (Vercel can't write the file server-side, so we download it instead — same hand-off, one extra drag.)`,
            tone: "emerald",
          });
        } else {
          alertDialog({
            title: "✓ Sent to Claude.",
            body: `Written to icons-state.json at the repo root. In chat, just say "go" or "process my marks" — Claude will read your latest state directly. No paste needed.`,
            tone: "emerald",
          });
        }
      } else {
        alertDialog({ title: `Push failed: ${data.error ?? "unknown error"}`, tone: "red" });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown";
      alertDialog({ title: `Push failed: ${msg}`, tone: "red" });
    } finally {
      setPushBusy(false);
    }
  };

  const exportGuidance = () => {
    const lines: string[] = [
      "ICON GUIDANCE — paste back to Claude to refine alternatives:",
      "",
    ];
    let hasContent = false;
    const altLabel = (key: string, altId: string) => {
      const alt = findAltById(key, altId);
      return alt ? `${alt.name} (${alt.id})` : `unknown (${altId})`;
    };
    ROWS.forEach((row) => {
      const key = row.currentKey;
      const liked = likes[key] ?? [];
      const disliked = dislikes[key] ?? [];
      const pickedId = choices[key];
      const hasPick = !!pickedId && !!findAltById(key, pickedId);
      const inspirationCount = inspiration[key]?.length ?? 0;
      if (!liked.length && !disliked.length && !hasPick && !inspirationCount) return;
      hasContent = true;
      lines.push(`${row.label} (${key}):`);
      if (hasPick && pickedId) {
        lines.push(`  PICKED: ${altLabel(key, pickedId)}`);
      }
      if (liked.length) {
        lines.push(
          `  ✓ MORE LIKE: ${liked.map((id) => altLabel(key, id)).join(", ")}`,
        );
      }
      if (disliked.length) {
        lines.push(
          `  ✕ REMOVE: ${disliked.map((id) => altLabel(key, id)).join(", ")}`,
        );
      }
      if (inspirationCount) {
        lines.push(
          `  📎 INSPIRATION: ${inspirationCount} image${inspirationCount === 1 ? "" : "s"} attached — drag from the panel into chat`,
        );
      }
      lines.push("");
    });
    if (!hasContent) {
      alertDialog({
        title: "Nothing to copy yet",
        body: "Pick a tile, mark ✓ / ✕ on hover, or attach inspiration via 📎 first.",
      });
      return;
    }
    const text = lines.join("\n").trimEnd();
    const trailer = totalInspiration
      ? `\n\nIMPORTANT: ${totalInspiration} inspiration image(s) attached across rows. Drag the thumbnails from the Icons panel into chat after pasting this text so Claude can see them.`
      : "";
    navigator.clipboard?.writeText(text).then(
      () =>
        alertDialog({
          title: "Copied to clipboard.",
          body: `Paste this back to Claude in chat — multiple paste rounds OK. Claude removes ✕ alts (logging them to icon-rejection-history.md so they don't return) and generates new ones in the style of your ✓ picks${totalInspiration ? " + inspiration screenshots" : ""}.${trailer}\n\n${text}`,
          tone: "emerald",
        }),
      () => alertDialog({ title: "Copy the guidance manually", body: text + trailer }),
    );
  };

  return (
    <div className="px-6 py-5">
      <div className="flex items-center justify-between mb-4 gap-6">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-gray-900">Sidebar Icons</div>
          <div className="text-[12px] text-gray-500 mt-0.5">
            <span className="font-medium text-gray-700">Click a tile</span> to pick (applies{" "}
            <span className="font-medium text-emerald-700">live</span>). On hover, click{" "}
            <span className="text-emerald-700 font-medium">✓</span> for{" "}
            <span className="font-medium">more like this</span> or{" "}
            <span className="text-red-600 font-medium">✕</span> to{" "}
            <span className="font-medium">remove</span>. Then{" "}
            <span className="font-medium text-gray-700">Copy guidance</span> and paste back to Claude — multiple rounds OK.
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[12px] text-gray-500 mr-2 whitespace-nowrap">
            {changedCount > 0 ? `${changedCount} live` : "Original set"}
            {(likedCount > 0 || dislikedCount > 0) && " · "}
            {likedCount > 0 && (
              <span className="text-emerald-700 font-medium">{likedCount} ✓</span>
            )}
            {likedCount > 0 && dislikedCount > 0 && " · "}
            {dislikedCount > 0 && (
              <span className="text-red-600 font-medium">{dislikedCount} ✕</span>
            )}
          </span>
          <button
            type="button"
            onClick={resetRatings}
            disabled={!likedCount && !dislikedCount}
            title="Clear all ✓ / ✕ marks"
            className="h-8 px-3 rounded-lg border border-gray-200 text-[12px] text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Clear marks
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={!changedCount}
            title="Revert all live picks"
            className="h-8 px-3 rounded-lg border border-gray-200 text-[12px] text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Reset picks
          </button>
          <button
            type="button"
            onClick={exportGuidance}
            title="Copy a text-only summary of marks (fallback if Update Claude isn't available)"
            className="h-8 px-3 rounded-lg border border-gray-300 bg-white text-[12px] text-gray-700 hover:bg-gray-50"
          >
            Copy text
          </button>
          <button
            type="button"
            onClick={pushToClaude}
            disabled={pushBusy}
            title="Send the full state (picks · ✓ · ✕ · inspiration images) directly to Claude via the dev server. No paste needed."
            className="h-8 px-3 rounded-lg border border-emerald-700 bg-emerald-600 text-[12px] text-white hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <span>{pushBusy ? "…sending" : "📤 Update Claude"}</span>
            {lastPushAt && !pushBusy && (
              <span className="text-[10px] opacity-80 ml-1">{lastPushAt}</span>
            )}
          </button>
        </div>
      </div>

      {reviewSheetUrl && (
        <div className="mb-4 flex items-start gap-3 p-3 border border-amber-200 bg-amber-50/40 rounded-lg">
          <img
            src={reviewSheetUrl}
            alt="Review sheet — drag into chat for Claude"
            draggable
            title="Drag this image into the chat textbox to share it with Claude"
            className="max-h-44 max-w-[60%] rounded border border-gray-200 bg-white object-contain cursor-grab active:cursor-grabbing"
          />
          <div className="text-[12px] text-gray-700 leading-snug min-w-0">
            <div className="font-medium text-gray-900 mb-0.5">📤 Drag this into chat</div>
            <div className="text-gray-600">
              One image showing every ✓ liked, ✕ removed, ⭐ picked tile + 📎 inspiration screenshots, framed and labeled. Drop it into the Claude chat textbox in one gesture, then paste the text guidance underneath. Updates live as you mark tiles.
            </div>
          </div>
        </div>
      )}

      <DarkModeDensityStrip rows={ROWS} choices={choices} />

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {ROWS.map((row, rowIdx) => {
          const alts = ICON_ALTS[row.currentKey] ?? [];
          const chosenId = choices[row.currentKey];
          const chosenAlt = chosenId ? findAltById(row.currentKey, chosenId) : undefined;
          const isChanged = !!chosenAlt;
          const liked = likes[row.currentKey] ?? [];
          const disliked = dislikes[row.currentKey] ?? [];
          const showDivider = row.topGroup && row.id !== "cockpit";
          const showEntityHeader = row.id === "br-dash";
          const isLast = rowIdx === ROWS.length - 1;
          return (
            <div key={row.id}>
              {showDivider && <div className="h-px bg-gray-100" />}
              {showEntityHeader && (
                <div className="px-3 pt-2 pb-1.5 flex items-center gap-2 border-b border-gray-50">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: ENTITY_DOT }} />
                  <span className="text-[11px] font-bold tracking-wide text-gray-700">BIGGERROCKS</span>
                  <span className="text-[10px] text-gray-400">— OJ + GD share these icons</span>
                </div>
              )}
              <div className={"flex items-center hover:bg-gray-50/50 " + (isLast ? "" : "border-b border-gray-50")}>
                <div className="w-[224px] shrink-0 px-1.5 py-1 bg-white border-r border-gray-100">
                  <div
                    className={
                      "w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-left text-[13px] " +
                      (isChanged ? "bg-blue-50 text-blue-700 font-medium" : "text-gray-800 hover:bg-gray-50 hover:text-gray-900")
                    }
                    style={{ paddingLeft: `${12 + (row.indent ?? 0) * 16}px` }}
                  >
                    <span className={"w-4 flex items-center justify-center shrink-0 " + (isChanged ? "opacity-100" : "opacity-[0.85]")}>
                      {mounted ? <NavIcon iconKey={row.currentKey} /> : icons[row.currentKey]}
                    </span>
                    <span className="flex-1 truncate min-w-0">{row.label}</span>
                    {isChanged && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); revertOne(row.currentKey); }}
                        title="Revert to current"
                        className="text-[10px] text-blue-600 hover:text-blue-900 underline-offset-2 hover:underline"
                      >
                        revert
                      </button>
                    )}
                  </div>
                </div>
                <span className="text-gray-300 px-2 shrink-0">→</span>
                <div className="flex items-center gap-2 py-2 pr-3 flex-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => revertOne(row.currentKey)}
                    title="Current — click to revert"
                    className={
                      "h-9 w-9 flex items-center justify-center rounded-md border transition-colors " +
                      (!isChanged
                        ? "border-gray-900 bg-gray-100 text-gray-900"
                        : "border-gray-200 bg-white text-gray-500 hover:border-gray-300 hover:bg-gray-50")
                    }
                  >
                    <span className="w-4 flex items-center justify-center opacity-[0.85]">
                      {icons[row.currentKey]}
                    </span>
                  </button>
                  <span className="text-gray-200 px-0.5 text-[11px]">|</span>
                  {alts.map((alt) => {
                    const active = chosenId === alt.id;
                    const isLiked = liked.includes(alt.id);
                    const isDisliked = disliked.includes(alt.id);
                    return (
                      <div key={alt.id} className="relative group">
                        <button
                          type="button"
                          title={alt.name}
                          onClick={() => setChoice(row.currentKey, alt.id)}
                          className={
                            "h-9 w-9 flex items-center justify-center rounded-md border transition-colors " +
                            (active
                              ? "border-blue-600 bg-blue-50 text-blue-700"
                              : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:bg-gray-50") +
                            (isLiked ? " ring-2 ring-emerald-400 ring-offset-0" : "") +
                            (isDisliked ? " ring-2 ring-red-300 ring-offset-0 opacity-40" : "")
                          }
                        >
                          <span className="w-4 flex items-center justify-center opacity-[0.85]">
                            <AltSvg alt={alt} />
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleDislike(row.currentKey, alt.id);
                          }}
                          title={isDisliked ? "Unmark — currently flagged for removal" : "Flag for removal"}
                          aria-label={isDisliked ? "Remove flag" : "Flag for removal"}
                          className={
                            "absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full border bg-white text-[10px] leading-none flex items-center justify-center transition-opacity z-10 " +
                            (isDisliked
                              ? "opacity-100 border-red-500 text-red-600"
                              : "opacity-0 group-hover:opacity-100 border-gray-300 text-gray-400 hover:border-red-400 hover:text-red-500")
                          }
                        >
                          ✕
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleLike(row.currentKey, alt.id);
                          }}
                          title={isLiked ? "Unmark — currently flagged as preferred" : "Mark preferred (more like this)"}
                          aria-label={isLiked ? "Remove preferred" : "Mark preferred"}
                          className={
                            "absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full border bg-white text-[10px] leading-none flex items-center justify-center transition-opacity z-10 " +
                            (isLiked
                              ? "opacity-100 border-emerald-500 text-emerald-600"
                              : "opacity-0 group-hover:opacity-100 border-gray-300 text-gray-400 hover:border-emerald-400 hover:text-emerald-500")
                          }
                        >
                          ✓
                        </button>
                      </div>
                    );
                  })}
                  {chosenAlt && (
                    <span className="ml-2 text-[11px] text-blue-700 font-medium">{chosenAlt.name}</span>
                  )}
                  <div
                    className="ml-auto flex items-center gap-1.5 pl-3 border-l border-gray-100"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleSlotDrop(row.currentKey, e.dataTransfer.files);
                    }}
                  >
                    {(inspiration[row.currentKey] ?? []).map((dataUrl, idx) => (
                      <div key={idx} className="relative group/insp">
                        <img
                          src={dataUrl}
                          alt={`Reference ${idx + 1} for ${row.label}`}
                          draggable
                          title={`Reference ${idx + 1} — drag into chat to share with Claude`}
                          className="h-9 w-9 rounded-md border border-amber-200 bg-white object-contain p-0.5 cursor-grab active:cursor-grabbing"
                        />
                        <button
                          type="button"
                          onClick={() => removeInspiration(row.currentKey, idx)}
                          title="Remove reference"
                          aria-label="Remove reference"
                          className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full border border-red-400 bg-white text-red-600 text-[10px] leading-none flex items-center justify-center opacity-0 group-hover/insp:opacity-100"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    {(inspiration[row.currentKey]?.length ?? 0) < INSPIRATION_LIMIT && (
                      <button
                        type="button"
                        onClick={() =>
                          armedPasteRow === row.currentKey
                            ? setArmedPasteRow(null)
                            : setArmedPasteRow(row.currentKey)
                        }
                        title={
                          armedPasteRow === row.currentKey
                            ? "Press ⌘V now to paste, or click again to cancel"
                            : `Add reference (up to ${INSPIRATION_LIMIT}) — click then ⌘V, or click 📂 to upload, or drop an image here`
                        }
                        aria-label="Arm paste slot for this row"
                        className={
                          "h-9 px-2 flex items-center gap-1 rounded-md border border-dashed text-[10px] transition-colors leading-none " +
                          (armedPasteRow === row.currentKey
                            ? "border-emerald-500 bg-emerald-100 text-emerald-700 ring-2 ring-emerald-300 animate-pulse"
                            : "border-amber-400 bg-amber-100 text-amber-700 hover:border-amber-500 hover:bg-amber-200")
                        }
                      >
                        {armedPasteRow === row.currentKey ? (
                          <>
                            <span className="text-[11px]">⌘V</span>
                            <span>ready</span>
                          </>
                        ) : (
                          <>
                            <span className="text-[12px]">＋</span>
                            <span>paste</span>
                          </>
                        )}
                      </button>
                    )}
                    {(inspiration[row.currentKey]?.length ?? 0) < INSPIRATION_LIMIT && (
                      <button
                        type="button"
                        onClick={() => handleSlotClick(row.currentKey)}
                        title="Upload reference image"
                        aria-label="Upload reference image"
                        className="h-9 w-9 flex items-center justify-center rounded-md border border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600 text-[12px]"
                      >
                        📂
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {/* Single hidden file input shared across rows — fileInputForRow.current
          decides which row receives the upload. */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          const target = fileInputForRow.current;
          if (target && e.target.files) {
            handleSlotDrop(target, e.target.files);
          }
          e.target.value = "";
          fileInputForRow.current = null;
        }}
      />
      <div className="pt-3 pb-2 text-[11px] text-gray-400">
        Sidebar replica is a 1:1 copy of the production NavItem (same width, same 16px icon container, same text size).
      </div>
    </div>
  );
}


"use client";

/* ContactAvatar — photo-first avatar with click-to-upload.

   Two image sources, in order:
     1. `photoUrl` — this contact's own uploaded photo.
     2. `resolved` — the shared avatar cache the inbox reads (their WhatsApp
        face, else their company's logo). Picked by pickContactAvatar.
   Neither → the entity-colored initials block, as before.

   Before 2026-07-25 only source 1 existed and NOT ONE of the 3,615 contacts
   had one, so every contact-facing surface showed initials while the inbox
   rendered real faces from source 2. `resolved` is what closed that gap.

   The frame follows the image that actually renders (`shapeFollowsImage`):
   round for a person's face, squared for a company logo — the same law as the
   inbox row, so the shape never claims the wrong identity. A logo sits
   contained on white (logos have their own padding + backdrop); a face is
   cover-cropped.

   When an onUpload handler is provided, the avatar itself is the upload
   control: click opens a file picker, drag-drop also works. Uploaded images
   are resized to 256×256 max (cover crop) before being handed back as a data
   URL. */

import { useRef, useState, type DragEvent } from "react";
import { EntityIconBg } from "@/ui/Shared";
import { entityIconBgClass, type AllEntityId } from "@/ui/tokens";
import type { PickedContactAvatar } from "@/logic/desk/contactAvatar";

type Props = {
  photoUrl?: string | null;
  /** The shared-cache pick (face / company logo). Used when photoUrl is unset. */
  resolved?: PickedContactAvatar | null;
  name: string;
  entity?: AllEntityId | null;
  /** Pixel size of the rendered square. Ignored when `fill` is true. */
  size?: number;
  /** When true, the avatar fills its parent container (w-full h-full). */
  fill?: boolean;
  /** Tailwind rounding class. Default rounded-md (square-ish). */
  rounded?: string;
  /** Round the frame when the shown image is a PERSON's face (inbox law).
      Off by default so a surface with its own frame (the call pop) keeps it. */
  shapeFollowsImage?: boolean;
  /** When provided, the avatar acts as an upload trigger. */
  onUpload?: (dataUrl: string) => void;
  /** Forwarded title/tooltip — falls back to a sensible default. */
  title?: string;
  /** Tailwind text-size class for the initials fallback. */
  initialsSizeClass?: string;
};

const MAX_DIM = 256;

async function readAndResize(file: File): Promise<string> {
  /* Read file → load into <img> → draw to a 256-square canvas (cover
     crop) → toDataURL. Produces a small, square JPEG suitable for
     mock storage. */
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const img = new Image();
      img.onerror = () => reject(new Error("Image decode failed"));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        const canvas = document.createElement("canvas");
        canvas.width = MAX_DIM;
        canvas.height = MAX_DIM;
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve(dataUrl); return; }
        ctx.drawImage(img, sx, sy, side, side, 0, 0, MAX_DIM, MAX_DIM);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function initials(name: string): string {
  return name.split(" ").map(w => w[0] ?? "").join("").slice(0, 2).toUpperCase();
}

export function ContactAvatar({
  photoUrl,
  resolved,
  name,
  entity,
  size = 64,
  fill = false,
  rounded = "rounded-md",
  shapeFollowsImage = false,
  onUpload,
  title,
  initialsSizeClass,
}: Props) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  /* The contact's OWN photo wins; the shared cache backs it up. */
  const shownSrc = photoUrl || resolved?.src || null;
  const shownKind = photoUrl ? "person" : (resolved?.kind ?? "none");
  const isLogo = shownKind === "company";

  /* An image can 404 (a logo domain with no icon, a photo since deleted) —
     fall back to initials. The row outlives its source: the avatar map
     refreshes on an interval, so without the render-phase reset below a source
     that failed ONCE latches and the face that syncs in later never renders
     until the row unmounts (the bug fixed in the inbox 2026-07-19). Reset in
     render, not an effect — the repo bans setState-in-effect and an effect
     would paint the stale frame first. */
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [srcSeen, setSrcSeen] = useState(shownSrc);
  if (srcSeen !== shownSrc) {
    setSrcSeen(shownSrc);
    setFailed(false);
    setLoaded(false);
  }
  const showImage = !!shownSrc && !failed;

  const handleFile = async (file: File | null | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const dataUrl = await readAndResize(file);
      onUpload?.(dataUrl);
    } catch {
      /* swallow — keep silent in mock context. */
    }
  };

  const onClick = (e: React.MouseEvent) => {
    if (!onUpload) return;
    e.stopPropagation();
    fileRef.current?.click();
  };
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!onUpload) return;
    e.preventDefault();
    setDragOver(true);
  };
  const onDragLeave = () => setDragOver(false);
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!onUpload) return;
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    void handleFile(f);
  };

  const effectiveSize = fill ? 64 : size;
  const initialsClass = initialsSizeClass ?? (effectiveSize >= 56 ? "text-[18px]" : effectiveSize >= 40 ? "text-[13px]" : "text-[10px]");

  const tooltip = title ?? (onUpload
    ? (showImage ? "Click to replace photo" : "Click to upload photo")
    : name);

  const interactive = !!onUpload;
  const sizeStyle = fill ? undefined : { width: size, height: size };
  const containerClass = fill ? "w-full h-full" : "";
  /* Round for a face, keep the caller's frame for a logo — decided from the
     KIND, not from load state, so the frame doesn't pop shape mid-load. */
  const frame =
    shapeFollowsImage && showImage && shownKind === "person" ? "rounded-full" : rounded;
  /* A logo carries its own padding/backdrop: contain it on white rather than
     cover-cropping a wordmark. A face fills the frame. */
  const imgFit = isLogo
    ? "object-contain bg-white border border-gray-200"
    : "object-cover";

  return (
    <div
      className={`relative shrink-0 group ${containerClass} ${interactive ? "cursor-pointer" : ""} ${dragOver ? "ring-2 ring-blue-400 ring-offset-1" : ""}`}
      style={sizeStyle}
      onClick={onClick}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      title={tooltip}
    >
      {/* Initials HOLD the slot until the image has really loaded. A lazily
          fetched avatar (and a first-hit company resolve, which can take
          seconds) would otherwise leave an empty framed box in the row — which
          reads as broken, not as loading. Same rule as the inbox row. */}
      {fill ? (
        <div className={`w-full h-full flex items-center justify-center ${frame} ${entity ? entityIconBgClass[entity] : "bg-gray-100 text-gray-500"}`}>
          <span className={`font-semibold ${initialsClass}`}>{initials(name)}</span>
        </div>
      ) : (
        <EntityIconBg entity={entity ?? null} size={size} rounded={frame}>
          <span className={`font-semibold ${initialsClass}`}>{initials(name)}</span>
        </EntityIconBg>
      )}
      {showImage && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={shownSrc!}
          alt={name}
          /* Only fetch when the row is near the viewport: the contacts list
             keeps every revealed row mounted (60 at a time, 3,615 total) and an
             uncached company domain costs a full resolve on first hit. */
          loading="lazy"
          className={`absolute inset-0 ${frame} ${imgFit} w-full h-full ${loaded ? "" : "opacity-0"}`}
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}
      {interactive && (
        <>
          <div
            className={`absolute inset-0 ${frame} bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center`}
          >
            <span className="text-white text-[10px] font-medium opacity-0 group-hover:opacity-100 transition-opacity tracking-wide">
              {showImage ? "Replace" : "Add photo"}
            </span>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ""; }}
          />
        </>
      )}
    </div>
  );
}

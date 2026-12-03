"use client";

/* FileThumb — a compact square preview for one inbound file in the tray row.
   Shows the real image when we have pixels (inline data-URI or a signed URL
   already injected onto `.url`); otherwise a kind glyph (pdf / audio / model /
   doc) tinted by type. Reuses AttachmentCard's classifier so a tray thumb and
   the full card never disagree about what a file is. */

import { useState } from "react";
import type { Attachment } from "@/data/conversations";
import { attKind, attImageSrc, attName } from "@/ui/desk/conversation/AttachmentCard";

const GLYPH = {
  pdf: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16"><path d="M4 2h6l3 3v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" /><path d="M10 2v3h3" /></svg>,
  audio: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16"><path d="M8 2v12M5 5v6M11 5v6M2 7v2M14 7v2" /></svg>,
  model: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16"><path d="M8 2l6 3v6l-6 3-6-3V5z" /><path d="M2 5l6 3 6-3M8 8v7" /></svg>,
  video: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1" /><path d="M7 6l4 2-4 2z" fill="currentColor" /></svg>,
  other: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16"><path d="M4 2h8v12H4z" /><path d="M6 6h4M6 9h4M6 12h3" /></svg>,
  image: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1" /><circle cx="6" cy="7" r="1" /><path d="M14 11l-4-4-6 6" /></svg>,
} as const;

const TINT: Record<string, string> = {
  pdf: "bg-red-50 text-red-500",
  audio: "bg-gray-50 text-gray-500",
  model: "bg-sky-50 text-sky-600",
  video: "bg-gray-100 text-gray-500",
  image: "bg-gray-100 text-gray-400",
  other: "bg-gray-100 text-gray-400",
};

export function FileThumb({ att, size = 44 }: { att: Attachment; size?: number }) {
  const kind = attKind(att);
  const src = attImageSrc(att);
  const [failed, setFailed] = useState(false);

  if (kind === "image" && src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={attName(att)}
        onError={() => setFailed(true)}
        className="rounded-md object-cover border border-gray-200 bg-gray-50 shrink-0"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div
      className={`rounded-md flex items-center justify-center shrink-0 ${TINT[kind] ?? TINT.other}`}
      style={{ width: size, height: size }}
      title={kind.toUpperCase()}
    >
      {GLYPH[kind as keyof typeof GLYPH] ?? GLYPH.other}
    </div>
  );
}

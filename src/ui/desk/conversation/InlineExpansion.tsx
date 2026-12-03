"use client";

/* ═══ InlineExpansion — a document/3D preview that opens IN the feed ═══
   Tapping a 3D / PDF / Office / text chip expands this bounded panel right below
   the chip row — the same live viewers the full-screen lightbox uses, but in
   place, so an operator glances at a cert PDF or spins an STL without the modal
   taking over the screen. The ⤢ button still opens full-screen; × collapses.

   COST DISCIPLINE: the heavy viewers (three.js · occt · docx-preview · xlsx ·
   pptx) load ONLY when a chip is expanded — next/dynamic(ssr:false) splits each
   into its own async chunk, so the message feed never pays for them until a tap. */

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { Attachment } from "@/data/conversations";
import { attName, attDownloadHref } from "@/ui/desk/conversation/AttachmentCard";
import { inlineExpandKind } from "@/ui/desk/conversation/attachmentKinds";

function PanelSpinner({ label }: { label: string }) {
  return (
    <div className="grid place-items-center h-full text-[11px] text-gray-400">
      <span className="animate-pulse">{label}</span>
    </div>
  );
}

const ModelViewerLazy = dynamic(
  () => import("@/ui/desk/conversation/ModelViewer").then((m) => m.ModelViewer),
  { ssr: false, loading: () => <PanelSpinner label="Loading 3D model…" /> },
);
const OfficeViewLazy = dynamic(
  () => import("@/ui/desk/conversation/OfficeView").then((m) => m.OfficeView),
  { ssr: false, loading: () => <PanelSpinner label="Loading document…" /> },
);

/* Inline text viewer — fetch + show read-only, capped, rendered as text content
   (never innerHTML) so an inbound file can't inject markup. */
const TEXT_MAX = 200_000; // ~200 KB — enough to read; bounds a giant log
function InlineText({ href }: { href: string }) {
  const [text, setText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [errored, setErrored] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(href)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        if (!active) return;
        setTruncated(t.length > TEXT_MAX);
        setText(t.slice(0, TEXT_MAX));
      })
      .catch(() => active && setErrored(true));
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <div className="h-full flex flex-col bg-white">
      <pre className="flex-1 overflow-auto p-3 m-0 text-[11.5px] leading-relaxed text-gray-800 whitespace-pre-wrap break-words font-mono">
        {errored ? "Couldn't load this file." : text ?? "Loading…"}
      </pre>
      {truncated && (
        <div className="shrink-0 text-[10px] text-amber-700 bg-amber-50 border-t border-amber-100 px-3 py-1">
          Showing the first part — open full-screen or download for the whole file.
        </div>
      )}
    </div>
  );
}

export function InlineExpansion({
  att,
  onOpenFull,
  onClose,
}: {
  att: Attachment;
  onOpenFull: () => void;
  onClose: () => void;
}) {
  const kind = inlineExpandKind(att);
  const href = attDownloadHref(att);
  /* Gentle fade + slide-in on open (keyed per attachment upstream, so switching
     chips re-animates). */
  const [show, setShow] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setShow(true));
    return () => cancelAnimationFrame(r);
  }, []);
  /* A PDF renders in an <iframe> only from a real http(s) URL — a data: pdf
     (inline-base64 fallback) won't render there, so it drops to Download. */
  const pdfIframeOk = kind === "pdf" && !!href && /^https?:/i.test(href);
  const bodyH = kind === "text" ? 260 : 380;

  let body: React.ReactNode;
  if (kind === "model" && href) body = <ModelViewerLazy att={att} />;
  else if (kind === "pdf" && pdfIframeOk)
    body = <iframe title={attName(att)} src={href ?? undefined} className="w-full h-full border-0 bg-white" />;
  else if (kind === "office" && href) body = <OfficeViewLazy att={att} />;
  else if (kind === "text" && href) body = <InlineText href={href} />;
  else
    body = (
      <div className="grid place-items-center h-full text-center px-4">
        <div>
          <div className="text-[12px] text-gray-600 mb-2">Can&apos;t preview this one in place.</div>
          {href && (
            <a href={href} download={attName(att)} className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50">
              Download
            </a>
          )}
        </div>
      </div>
    );

  return (
    <div
      className="mt-1.5 rounded-lg border border-gray-200 bg-gray-50 overflow-hidden"
      style={{
        maxWidth: 560,
        opacity: show ? 1 : 0,
        transform: show ? "translateY(0)" : "translateY(-4px)",
        transition: "opacity 0.16s ease-out, transform 0.16s ease-out",
      }}
    >
      <div className="flex items-center gap-2 px-2.5 h-8 border-b border-gray-200 bg-white">
        <span className="text-[11px] font-medium text-gray-700 truncate flex-1" title={attName(att)}>{attName(att)}</span>
        <button
          type="button"
          onClick={onOpenFull}
          title="Open full screen"
          aria-label="Open full screen"
          className="grid place-items-center w-6 h-6 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close preview"
          aria-label="Close preview"
          className="grid place-items-center w-6 h-6 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 text-lg leading-none transition-colors"
        >
          ×
        </button>
      </div>
      <div style={{ height: bodyH }} className="bg-white">
        {body}
      </div>
    </div>
  );
}

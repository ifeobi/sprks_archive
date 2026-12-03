"use client";

/* ═══ OfficeView — in-app preview of everyday Office files ═══
   Opens a Word / Excel / PowerPoint attachment as readable content INSIDE the
   full-screen AttachmentViewer — Tatiana reads a client's spec sheet, Dima
   checks a bench order, Ben skims a pricing deck, without leaving SPRKS or
   opening a new tab.

   Rendered CLIENT-SIDE, lazily — every heavy parser loads with dynamic import()
   the first time a doc is OPENED, never on the conversation feed (mirrors the
   ModelViewer three.js discipline):
     • Word  (.docx) → docx-preview   → real document HTML (styles, tables, images)
     • Excel (.xlsx) → xlsx (SheetJS, already a dep) → a scrollable sheet table,
                       with a tab per sheet
     • PowerPoint (.pptx) → pptx-preview → the slides, paged ‹ ›

   These OOXML formats parse fully in the browser. Legacy BINARY Office (.doc /
   .xls / .ppt, pre-2007) and OpenDocument (.odt / .ods / .odp) have no faithful
   client parser → they fall to the honest Download / Open-in-tab card, same as
   any other undecodable file (the server convert-to-PDF path, when enabled, is
   the eventual 1:1 route for those).

   Honest ceiling: a corrupt / password-protected / unexpected file that won't
   parse falls back to the same Download card the rest of the viewer uses —
   never a blank box. A size cap stops a hostile multi-hundred-MB file from
   freezing the tab. */

import { useEffect, useRef, useState } from "react";
import type { Attachment } from "@/data/conversations";
import { attDownloadHref, attName, formatBytes } from "@/ui/desk/conversation/AttachmentCard";

type Phase = "loading" | "ready" | "error";

/* Which everyday Office family a file belongs to — EXTENSION first, then MIME (a
   worker file may arrive mime-classified without the matching extension). Only
   the OOXML members ("docx"/"xlsx"/"pptx") render client-side; the legacy binary
   + ODF members resolve to "other" so the caller shows the honest fallback. */
export type OfficeFormat = "docx" | "xlsx" | "pptx" | "other";

function extOf(name: string): string {
  const n = name.toLowerCase();
  return n.includes(".") ? n.slice(n.lastIndexOf(".") + 1) : "";
}

export function officeFormat(src: { name: string; mimeType?: string }): OfficeFormat {
  const ext = extOf(src.name);
  const mime = (src.mimeType ?? "").toLowerCase();
  if (ext === "docx" || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (ext === "xlsx" || mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (ext === "pptx" || mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "pptx";
  return "other";
}

/* A doc bigger than this isn't previewed inline — straight to Download, so a
   hostile / accidental huge file can't lock the tab while a parser chews it. */
const OFFICE_MAX_BYTES = 80 * 1024 * 1024;

/* Honest fallback card — mirrors the viewer's generic undecodable panel so an
   Office file that can't render inline still offers Download + Open-in-tab. */
function OfficeFallback({
  name,
  sizeBytes,
  href,
  reason,
}: {
  name: string;
  sizeBytes?: number | null;
  href: string | null;
  reason: string;
}) {
  return (
    <div className="text-center px-6 py-10 bg-white rounded-lg shadow-2xl">
      <div className="w-16 h-16 rounded-xl bg-gray-100 grid place-items-center mx-auto mb-3 text-gray-400 text-2xl">◈</div>
      <div className="text-[13px] font-medium text-gray-800 break-all max-w-[360px] mx-auto">{name}</div>
      <div className="text-[11px] text-gray-400 mt-0.5">{formatBytes(sizeBytes ?? undefined)} · {reason}</div>
      {href && (
        <div className="mt-3 flex items-center justify-center gap-2">
          <a href={href} download={name} className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50">
            Download
          </a>
          <a href={href} target="_blank" rel="noopener noreferrer" className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50">
            Open in new tab
          </a>
        </div>
      )}
    </div>
  );
}

/* Quiet loading placeholder — same shape/copy family as the ModelViewer +
   decode-photo spinners so paging through a bundle stays visually consistent. */
function OfficeSpinner({ label }: { label: string }) {
  return (
    <div className="px-6 py-10 bg-white rounded-lg shadow-2xl text-[12px] text-gray-400 flex items-center gap-2">
      <span className="w-3 h-3 rounded-full border-2 border-gray-300 border-t-gray-500 animate-spin" /> {label}
    </div>
  );
}

/* ── Sandboxed HTML host ── SheetJS builds a spreadsheet's HTML table straight
   from the file's OWN bytes. Rather than inject that untrusted markup into our
   origin (where a crafted cell could run as the signed-in operator), it goes
   into an ISOLATED iframe with `sandbox` empty (NO allow-scripts, NO
   allow-same-origin) plus a script-blocking CSP: the table still renders, but
   any injected script/event handler never executes. Verified empirically that a
   locked srcdoc iframe does not fire an injected <img onerror=…>, whereas a
   plain in-origin container does. (Word/.docx can't use this path — docx-preview
   renders into the parent document, so it needs full frame isolation; see
   DocxView.) */
const XLSX_CSS =
  "html,body{margin:0}" +
  "body{padding:12px;font:12px/1.4 Inter,system-ui,sans-serif;color:#1f2937;font-variant-numeric:tabular-nums}" +
  "table{border-collapse:collapse}" +
  "td,th{border:1px solid #e5e7eb;padding:4px 8px;white-space:nowrap}" +
  "th{background:#f9fafb;font-weight:500;text-align:left}";

function SandboxedDocHtml({ html, title, css }: { html: string; title: string; css: string }) {
  const srcDoc =
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:">` +
    `<style>${css}</style></head><body>${html}</body></html>`;
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={srcDoc}
      className="w-full h-full border-0 bg-white"
    />
  );
}

/* ── Word (.docx) ── SECURITY: docx-preview renders untrusted document markup
   into a LIVE DOM (its symbol path does `span.innerHTML = <file value>`), so a
   crafted .docx can carry `<img onerror=…>` that runs as script — in the app's
   own window that is a confirmed stored-XSS under the signed-in operator. A
   sandboxed *container* does NOT help: the library builds the nodes in the parent
   document before they reach our element.

   Fix — run the renderer OFF our origin. The bytes are handed to an
   `<iframe sandbox="allow-scripts">` with NO `allow-same-origin`: an opaque,
   cookie-less origin that cannot touch the parent sprks.net document. That frame
   loads the vendored renderer from `/office-sandbox/` under a locked CSP
   (`script-src <origin>/office-sandbox/; connect-src 'none'`) — an injected
   `onerror` matches no script source and there is no 'unsafe-inline', so the
   browser refuses to run it; even if it ran, there's no cookie to read, no parent
   to reach, and no network to exfiltrate to. The document renders; the payload is
   inert. Bytes cross via postMessage once the frame signals ready; any failure or
   stall (20s) falls back to the honest Download card. Full threat model:
   `public/office-sandbox/render.js`. (.xlsx stays inline via SandboxedDocHtml;
   .pptx renders to canvas.) */
function DocxView({ href, name, sizeBytes }: { href: string; name: string; sizeBytes?: number | null }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bufRef = useRef<ArrayBuffer | null>(null);

  useEffect(() => {
    let live = true;
    setPhase("loading");
    setSrcDoc(null);
    bufRef.current = null;

    const base = `${window.location.origin}/office-sandbox`;
    const csp =
      `default-src 'none'; ` +
      `script-src ${base}/; ` +
      `style-src 'unsafe-inline'; ` +
      `img-src data: blob:; ` +
      // blob: because docx-preview registers a document's embedded fonts as
      // blob: URLs (its useBase64URL flag is off in the vendored bundle) —
      // same trust level as data:, the bytes come from the .docx itself.
      // Without it every embedded font is CSP-refused and documents silently
      // render in fallback fonts.
      `font-src data: blob:; ` +
      `connect-src 'none'; ` +
      `base-uri 'none'; form-action 'none'`;
    const doc =
      `<!doctype html><html><head><meta charset="utf-8">` +
      `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
      `<style>html,body{margin:0;background:#fff}` +
      `body{padding:16px;font:13px/1.5 Inter,system-ui,sans-serif;color:#1f2937}` +
      `.docx-wrapper{background:transparent!important;padding:0!important}` +
      `.docx-wrapper>section.docx{box-shadow:none!important;margin:0 auto 16px!important}</style>` +
      `</head><body><div id="docx-root"></div>` +
      `<script src="${base}/jszip.min.js"></script>` +
      `<script src="${base}/docx-preview.min.js"></script>` +
      `<script src="${base}/render.js"></script>` +
      `</body></html>`;

    function onMsg(e: MessageEvent) {
      const ifr = iframeRef.current;
      if (!ifr || e.source !== ifr.contentWindow) return;
      const d = e.data as { __office?: boolean; kind?: string } | null;
      if (!d || d.__office !== true) return;
      if (d.kind === "ready") {
        const buf = bufRef.current;
        if (buf && ifr.contentWindow) {
          ifr.contentWindow.postMessage({ __office: true, kind: "doc", buf }, "*", [buf]);
          bufRef.current = null;
        }
      } else if (d.kind === "ok") {
        if (live) setPhase("ready");
      } else if (d.kind === "err") {
        if (live) setPhase("error");
      }
    }
    window.addEventListener("message", onMsg);

    (async () => {
      try {
        const res = await fetch(href);
        if (!res.ok) throw new Error(`fetch ${res.status}`);
        const buf = await res.arrayBuffer();
        if (!live) return;
        bufRef.current = buf;
        setSrcDoc(doc); // mounts the iframe; its render.js posts "ready" when loaded
      } catch {
        if (live) setPhase("error");
      }
    })();

    const timer = window.setTimeout(() => {
      if (live) setPhase((p) => (p === "ready" ? p : "error"));
    }, 20000);

    return () => {
      live = false;
      window.removeEventListener("message", onMsg);
      window.clearTimeout(timer);
    };
  }, [href]);

  if (phase === "error")
    return <OfficeFallback name={name} sizeBytes={sizeBytes} href={href} reason="couldn't preview this document" />;

  return (
    <div className="relative bg-white rounded-lg shadow-2xl overflow-hidden" style={{ width: "min(960px, 100%)", height: "100%" }}>
      {srcDoc && (
        <iframe
          ref={iframeRef}
          title={name}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          className="w-full h-full border-0 bg-white"
        />
      )}
      {phase === "loading" && (
        <div className="absolute inset-0 grid place-items-center bg-white">
          <OfficeSpinner label="Opening document…" />
        </div>
      )}
    </div>
  );
}

/* ── Excel (.xlsx) ── SheetJS parses the workbook; we render the active sheet as
   an HTML table (sheet_to_html) and offer a tab per sheet. Read-only. Styled to
   SPRKS table conventions (tabular numbers, light borders, sticky-ish header). */
function XlsxView({ href, name, sizeBytes }: { href: string; name: string; sizeBytes?: number | null }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [html, setHtml] = useState("");
  /* Keep the parsed workbook so switching tabs doesn't re-fetch/re-parse. Typed
     loose because xlsx's WorkBook is only imported lazily inside the effect. */
  const wbRef = useRef<{ Sheets: Record<string, unknown>; SheetNames: string[] } | null>(null);
  const xlsxRef = useRef<typeof import("xlsx") | null>(null);

  useEffect(() => {
    let live = true;
    setPhase("loading");
    (async () => {
      try {
        const res = await fetch(href);
        if (!res.ok) throw new Error(`fetch ${res.status}`);
        const buf = await res.arrayBuffer();
        if (!live) return;
        const XLSX = await import("xlsx");
        xlsxRef.current = XLSX;
        const wb = XLSX.read(buf, { type: "array" }) as unknown as { Sheets: Record<string, unknown>; SheetNames: string[] };
        if (!live) return;
        wbRef.current = wb;
        const names = wb.SheetNames ?? [];
        setSheetNames(names);
        setActive(0);
        const first = names[0];
        if (first) {
          const sheet = wb.Sheets[first];
          setHtml(XLSX.utils.sheet_to_html(sheet as never));
        }
        setPhase("ready");
      } catch {
        if (live) setPhase("error");
      }
    })();
    return () => {
      live = false;
    };
  }, [href]);

  function selectSheet(idx: number) {
    const wb = wbRef.current;
    const XLSX = xlsxRef.current;
    if (!wb || !XLSX) return;
    const sn = wb.SheetNames[idx];
    if (!sn) return;
    setActive(idx);
    setHtml(XLSX.utils.sheet_to_html(wb.Sheets[sn] as never));
  }

  if (phase === "loading")
    return <OfficeSpinner label="Opening spreadsheet…" />;
  if (phase === "error")
    return <OfficeFallback name={name} sizeBytes={sizeBytes} href={href} reason="couldn't preview this spreadsheet" />;

  return (
    <div className="bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col" style={{ width: "min(960px, 100%)", height: "100%" }}>
      <div className="flex-1 overflow-hidden">
        <SandboxedDocHtml title={name} html={html} css={XLSX_CSS} />
      </div>
      {sheetNames.length > 1 && (
        <div className="shrink-0 flex items-center gap-1 px-2 py-1.5 border-t border-gray-100 bg-gray-50 overflow-x-auto">
          {sheetNames.map((sn, idx) => (
            <button
              key={sn + idx}
              type="button"
              onClick={() => selectSheet(idx)}
              className={`text-[11px] px-2.5 py-1 rounded-md border whitespace-nowrap ${
                idx === active
                  ? "border-gray-300 bg-white text-gray-800 font-medium"
                  : "border-transparent text-gray-500 hover:bg-white hover:border-gray-200"
              }`}
              title={sn}
            >
              {sn}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── PowerPoint (.pptx) ── pptx-preview renders the deck into a container we own
   and pages slides with its own ‹ › controls. We give it the card frame; it owns
   the slide canvas + pagination inside. */
function PptxView({ href, name, sizeBytes }: { href: string; name: string; sizeBytes?: number | null }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");

  useEffect(() => {
    let live = true;
    setPhase("loading");
    (async () => {
      try {
        const res = await fetch(href);
        if (!res.ok) throw new Error(`fetch ${res.status}`);
        const buf = await res.arrayBuffer();
        if (!live) return;
        const host = hostRef.current;
        if (!host) return;
        host.innerHTML = "";
        const { init } = await import("pptx-preview");
        /* Size the renderer to the host's box; pptx-preview scales slides to it.
           Fall back to a sane 16:9 if layout hasn't settled. */
        const w = host.clientWidth || 900;
        const h = host.clientHeight || Math.round((w * 9) / 16);
        const previewer = init(host, { width: w, height: h, mode: "slide" });
        await previewer.preview(buf);
        if (live) setPhase("ready");
      } catch {
        if (live) setPhase("error");
      }
    })();
    return () => {
      live = false;
    };
  }, [href]);

  if (phase === "error")
    return <OfficeFallback name={name} sizeBytes={sizeBytes} href={href} reason="couldn't preview this presentation" />;

  return (
    <div className="relative bg-white rounded-lg shadow-2xl overflow-hidden grid place-items-center" style={{ width: "min(960px, 100%)", height: "100%" }}>
      <div ref={hostRef} className="w-full h-full [&_canvas]:max-w-full [&_canvas]:max-h-full" />
      {phase === "loading" && (
        <div className="absolute inset-0 grid place-items-center bg-white">
          <OfficeSpinner label="Opening presentation…" />
        </div>
      )}
    </div>
  );
}

/* Open a Word / Excel / PowerPoint attachment as readable in-app content.
   Routes OOXML to the matching client renderer; everything else (legacy binary
   Office, ODF, no-bytes-yet, oversized) gets the honest Download fallback. */
export function OfficeView({ att }: { att: Attachment }) {
  const href = attDownloadHref(att);
  const name = attName(att);
  const sizeBytes = att.sizeBytes;
  const mimeType = (att as Attachment & { mimeType?: string }).mimeType;
  const fmt = officeFormat({ name, mimeType });

  if (!href)
    return <OfficeFallback name={name} sizeBytes={sizeBytes} href={null} reason="still processing — preview soon" />;

  /* `data:` URLs are the storage-outage inline-base64 path — fetch() handles them
     fine, so no special-case needed; only guard the size. */
  if (typeof sizeBytes === "number" && sizeBytes > OFFICE_MAX_BYTES)
    return <OfficeFallback name={name} sizeBytes={sizeBytes} href={href} reason="too large to preview here" />;

  if (fmt === "docx") return <DocxView href={href} name={name} sizeBytes={sizeBytes} />;
  if (fmt === "xlsx") return <XlsxView href={href} name={name} sizeBytes={sizeBytes} />;
  if (fmt === "pptx") return <PptxView href={href} name={name} sizeBytes={sizeBytes} />;

  /* Legacy binary Office (.doc/.xls/.ppt) + OpenDocument (.odt/.ods/.odp) — no
     faithful client parser. Honest fallback (the server PDF path covers these
     once enabled). */
  return <OfficeFallback name={name} sizeBytes={sizeBytes} href={href} reason="can't preview this document format here" />;
}

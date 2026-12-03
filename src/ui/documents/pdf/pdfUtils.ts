/* ═══ PDF Utility Functions ═══
   Number formatting, currency helpers, number-to-words conversion.
   Used by all PDF templates.

   Locale (added 2026-05-26): every numeric helper accepts an optional
   `locale` arg so PDFs render in the RECIPIENT's locale (resolved from
   bill-to country via resolvePdfLocale). Default falls back to en-US
   grouping + period decimal to preserve legacy behaviour for callers
   that haven't been wired through yet. */

import { formatNumber, formatCarat, formatPercent, DEFAULT_LOCALE, type LocaleConfig } from "@/lib/format";

/* ─── PDF render-scoped locale ───────────────────────────────────
   Each PDF render is synchronous (one HTML string built top-to-
   bottom). The render harness (`generatePDFHTML`) sets the locale
   once at the start via `setPdfRenderLocale`, then every helper
   that doesn't get an explicit `locale` arg reads from this slot.
   Synchronous use only — do NOT call this from async code. */

let _pdfRenderLocale: LocaleConfig | null = null;

export function setPdfRenderLocale(locale: LocaleConfig | null): void {
  _pdfRenderLocale = locale;
}

function effectiveLocale(explicit?: LocaleConfig): LocaleConfig | undefined {
  return explicit ?? _pdfRenderLocale ?? undefined;
}

/* ─── Number Formatting ─── */

/** Format a number with thousands grouping. With `locale`, respects
    EU (1.000) vs US (1,000); without, falls back to en-US grouping. */
export function fmtNum(n: number, decimals = 0, locale?: LocaleConfig): string {
  const loc = effectiveLocale(locale);
  if (loc) return formatNumber(n, { decimals, locale: loc });
  return formatNumber(n, { decimals, locale: DEFAULT_LOCALE });
}

/** Format carats: 3.01 → "3,01" (EU) or "3.01" (US). */
export function fmtCarats(n: number, locale?: LocaleConfig): string {
  const loc = effectiveLocale(locale);
  if (loc) return formatCarat(n, { decimals: 2, unit: false, locale: loc });
  return formatCarat(n, { decimals: 2, unit: false, locale: DEFAULT_LOCALE });
}

/** Format currency symbol + amount: ("USD", 9200) → "$9,200" */
/* Document currency \u2014 kept verbatim from the source (no conversion on a draft).
   Currencies with a glyph get one; others (AED\u2026) render as their ISO code. */
type DocCurrency = "EUR" | "USD" | "GBP" | "AED";
const PDF_CURR_SYM: Record<string, string> = { USD: "$", EUR: "\u20AC", GBP: "\u00A3" };

export function fmtCurrency(currency: DocCurrency, amount: number, decimals = 0, locale?: LocaleConfig): string {
  const sym = PDF_CURR_SYM[currency] ?? currency;
  const numStr = fmtNum(amount, decimals, locale);
  const loc = effectiveLocale(locale);
  /* A multi-char symbol is an ISO code (AED\u2026) \u2014 always after the amount. */
  const isCode = sym.length > 1;
  const isEu = !!loc && (loc.preset === "european"
    || (loc.preset === "custom" && loc.custom?.currencyPosition === "after"));
  return isCode || isEu ? `${numStr} ${sym}` : `${sym}${numStr}`;
}

/** Short currency symbol (ISO code for currencies without a glyph). */
export function currSym(currency: DocCurrency): string {
  return PDF_CURR_SYM[currency] ?? currency;
}

/* ─── Number to Words ─── */

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion"];

function threeDigitWords(n: number): string {
  if (n === 0) return "";
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const t = n % 100;
  if (h > 0) parts.push(`${ONES[h]} hundred`);
  if (t > 0) {
    if (t < 20) {
      parts.push(ONES[t]);
    } else {
      const tens = TENS[Math.floor(t / 10)];
      const ones = ONES[t % 10];
      parts.push(ones ? `${tens}-${ones}` : tens);
    }
  }
  return parts.join(" ");
}

/** Convert an integer to English words: 9320 → "nine thousand three hundred twenty".
    Module-private: consumed by amountInWords below. */
function numberToWords(n: number): string {
  if (n === 0) return "zero";
  if (n < 0) return `minus ${numberToWords(-n)}`;
  const integer = Math.floor(Math.abs(n));
  const parts: string[] = [];
  let remaining = integer;
  let scaleIdx = 0;
  while (remaining > 0) {
    const chunk = remaining % 1000;
    if (chunk > 0) {
      const words = threeDigitWords(chunk);
      const scale = SCALES[scaleIdx];
      parts.unshift(scale ? `${words} ${scale}` : words);
    }
    remaining = Math.floor(remaining / 1000);
    scaleIdx++;
  }
  return parts.join(" ");
}

/** Full amount in words: (9320, "USD") → "Nine thousand three hundred twenty US Dollars" */
export function amountInWords(amount: number, currency: DocCurrency): string {
  const integer = Math.floor(amount);
  const CURR_WORDS: Record<string, string> = { USD: "US Dollars", EUR: "Euros", GBP: "Pounds Sterling", AED: "UAE Dirhams" };
  const currLabel = CURR_WORDS[currency] ?? currency;
  let words = numberToWords(integer);
  words = words.charAt(0).toUpperCase() + words.slice(1);
  return `${words} ${currLabel}`;
}

/* ─── Date Formatting ─── */

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

/** Format ISO date for PDF: "2026-04-02" → "April 2, 2026" */
export function fmtPDFDate(iso: string): string {
  /* Parse the books date label directly — no Date object, so the printed
     date can't drift to the viewer's browser zone. */
  const [y, mo, day] = iso.slice(0, 10).split("-").map(Number);
  return `${MONTHS[mo - 1]} ${day}, ${y}`;
}

/** Format discount: -25.2 → "-25.2%" */
export function fmtDisc(d: number, locale?: LocaleConfig): string {
  if (d === 0) return "\u2014";
  const loc = effectiveLocale(locale) ?? DEFAULT_LOCALE;
  return formatPercent(d, { decimals: 1, sign: "explicit", locale: loc });
}

/* ─── Print / Download helpers ─── */

/* ─── Shared paper geometry — ONE source for on-screen preview AND print ─── */

/** A4 at 96dpi. The on-screen sheet renders at this TRUE print size, then the
    viewer scales it to fit the pane — so preview proportions match the PDF. */
export const SHEET_W = 794;
export const SHEET_H = 1123;

/** ONE page margin, shared by the on-screen sheet padding AND the printed
    `@page` margin, so the preview matches the PDF and the top gap is intentional.
    Balanced — tighter than the old divergent values (preview 40px / editor
    32px / print 18mm). Tune here once; both surfaces follow. */
export const PAGE_MARGIN_MM = { top: 12, side: 13, bottom: 13 };
const MM_TO_PX = 3.7795;
export const PAGE_MARGIN_PX = {
  top: Math.round(PAGE_MARGIN_MM.top * MM_TO_PX),
  side: Math.round(PAGE_MARGIN_MM.side * MM_TO_PX),
  bottom: Math.round(PAGE_MARGIN_MM.bottom * MM_TO_PX),
};
/** Same margin in points, for the react-pdf vector download (UniversalDocPdf)
    so the saved PDF matches the on-screen sheet + the HTML print — one source. */
const MM_TO_PT = 2.83465;
export const PAGE_MARGIN_PT = {
  top: Math.round(PAGE_MARGIN_MM.top * MM_TO_PT * 10) / 10,
  side: Math.round(PAGE_MARGIN_MM.side * MM_TO_PT * 10) / 10,
  bottom: Math.round(PAGE_MARGIN_MM.bottom * MM_TO_PT * 10) / 10,
};

/** The page-break seam emitted by multi-page templates (packing list, photo
    page, appraisal continuation). The printed PDF breaks on the `.page-break`
    CSS below; the on-screen viewer splits the body on this EXACT marker so each
    logical page becomes its own A4 sheet. ONE definition, imported by the
    templates — so there is no second, drifting marker to forge or mismatch. */
export const PAGE_BREAK_HTML = '<div class="page-break"></div>';

/** CSS shared between in-app preview and print window. */
export const PDF_CSS = `
  body { font-family: Helvetica, Arial, sans-serif; font-size: 9pt; color: #1f2937; line-height: 1.3; margin: 20px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @page { margin: ${PAGE_MARGIN_MM.top}mm ${PAGE_MARGIN_MM.side}mm ${PAGE_MARGIN_MM.bottom}mm; size: A4; }
  table { border-collapse: collapse; width: 100%; }
  th, td { padding: 3px 6px; text-align: left; }
  th { font-size: 7pt; text-transform: uppercase; color: #6b7280; font-weight: 600; }
  .right { text-align: right; }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .mono { font-family: 'Courier New', monospace; }
  .small { font-size: 7pt; }
  .xsmall { font-size: 6pt; }
  .gray { color: #6b7280; }
  .border { border: 0.5pt solid #d1d5db; }
  .border-b { border-bottom: 0.5pt solid #d1d5db; }
  .border-t { border-top: 0.5pt solid #d1d5db; }
  .bg-gray { background: #f9fafb; }
  .mt { margin-top: 12px; }
  .mb { margin-bottom: 8px; }
  h1 { font-size: 14pt; text-align: center; margin: 0 0 12px 0; letter-spacing: 0.5px; }
  h2 { font-size: 10pt; margin: 0 0 4px 0; text-transform: uppercase; letter-spacing: 0.5px; }
  .flex { display: flex; gap: 12px; }
  .flex-1 { flex: 1; }
  .box { border: 0.5pt solid #d1d5db; border-radius: 2px; padding: 8px; }
  .sig-box { position: relative; border: 0.5pt solid #d1d5db; height: 100px; padding: 8px; }
  .sig-corner { position: absolute; width: 10px; height: 10px; }
  .sig-tl { top: 4px; left: 4px; border-top: 1pt solid #1f2937; border-left: 1pt solid #1f2937; }
  .sig-tr { top: 4px; right: 4px; border-top: 1pt solid #1f2937; border-right: 1pt solid #1f2937; }
  .sig-bl { bottom: 4px; left: 4px; border-bottom: 1pt solid #1f2937; border-left: 1pt solid #1f2937; }
  .sig-br { bottom: 4px; right: 4px; border-bottom: 1pt solid #1f2937; border-right: 1pt solid #1f2937; }
  .sig-label { position: absolute; bottom: 8px; left: 0; right: 0; text-align: center; font-size: 6.5pt; color: #6b7280; }
  .legal { font-size: 6.5pt; color: #4b5563; line-height: 1.25; text-align: justify; }
  .page-break { page-break-before: always; margin: 24px 0; border-top: 2px dashed #d1d5db; padding-top: 16px; }
  @media print { body { margin: 0; } .page-break { border-top: none; margin: 0; padding: 0; } .no-print { display: none !important; } }
`;

/** Build the on-screen "stack of A4 sheets" HTML for the live paper preview.
    Splits the doc body on the explicit page-break seam so each logical page
    becomes its OWN real A4 sheet (never a dashed line mid-sheet). Sheets are
    white; the gaps between them are transparent so the host desk colour shows
    through (dark-mode safe). Each sheet carries its own DRAFT / VOID watermark,
    and a "Page i of n" caption appears only when there is more than one page.
    Shares PAGE_MARGIN with the printed PDF so the preview matches print. */
export function buildPaperHtml(
  bodyHtml: string,
  opts: { watermark?: "draft" | "void" | null } = {},
): string {
  const pages = bodyHtml
    .split(PAGE_BREAK_HTML)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const n = pages.length || 1;
  const wm =
    opts.watermark === "draft"
      ? '<div class="paper-wm draft">DRAFT</div>'
      : opts.watermark === "void"
        ? '<div class="paper-wm void">VOID</div>'
        : "";
  const sheets = (pages.length ? pages : [""])
    .map((p, i) => {
      const cap = n > 1 ? `<div class="page-cap">Page ${i + 1} of ${n}</div>` : "";
      return `<div class="page">${cap}<div class="sheet">${wm}${p}</div></div>`;
    })
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${PDF_CSS}
  html, body { margin: 0; padding: 0; background: transparent; }
  .page { width: ${SHEET_W}px; margin: 0 auto; }
  .page + .page { margin-top: 28px; }
  .page-cap { text-align: center; font-size: 11px; line-height: 1; color: #9ca3af; margin: 0 0 8px; font-family: Inter, Helvetica, Arial, sans-serif; letter-spacing: 0.3px; }
  .sheet { position: relative; width: ${SHEET_W}px; min-height: ${SHEET_H}px; box-sizing: border-box; padding: ${PAGE_MARGIN_PX.top}px ${PAGE_MARGIN_PX.side}px ${PAGE_MARGIN_PX.bottom}px; background: #fff; border-radius: 2px; box-shadow: 0 1px 3px rgba(16,14,10,0.10), 0 14px 40px rgba(16,14,10,0.13); overflow: hidden; }
  .paper-wm { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-30deg); font-size: 96pt; font-weight: 900; letter-spacing: 8px; pointer-events: none; user-select: none; z-index: 100; }
  .paper-wm.draft { color: #ef4444; opacity: 0.08; }
  .paper-wm.void { color: #6b7280; opacity: 0.10; }
  </style></head><body>${sheets}</body></html>`;
}

/** Open a new window with the given HTML content and trigger print dialog. */
export function printHTML(html: string, title: string): void {
  const win = window.open("", "_blank", "width=800,height=1100");
  if (!win) return;
  // Escape the title before it is written into <title>/<span> via document.write.
  // It can carry an untrusted contact name (e.g. an imported contact), and the
  // document body is already escaped upstream by generatePDFHTML — the title was
  // the one un-escaped sink.
  const safeTitle = title
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  win.document.write(`<!DOCTYPE html><html><head><title>${safeTitle}</title>
<style>${PDF_CSS}
  .download-bar { position: fixed; top: 0; left: 0; right: 0; background: #1f2937; color: white; padding: 8px 16px; display: flex; align-items: center; gap: 12px; z-index: 999; font-size: 11px; }
  .download-bar button { background: white; color: #1f2937; border: none; padding: 6px 16px; border-radius: 4px; cursor: pointer; font-weight: 600; font-size: 11px; }
  .download-bar button:hover { background: #e5e7eb; }
  @media print { .download-bar { display: none !important; } }
  .pdf-body { margin-top: 44px; }
  @media print { .pdf-body { margin-top: 0; } }
</style></head><body>
<div class="download-bar no-print">
  <span>${safeTitle}</span><div style="flex:1"></div>
  <button onclick="window.print()">Save as PDF / Print</button>
  <button onclick="window.close()">Close</button>
</div>
<div class="pdf-body">${html}</div>
</body></html>`);
  win.document.close();
}

/** CSS for the small label format (100x150mm shipping labels).
    Module-private: consumed by printLabel below. */
const LABEL_CSS = `
  body { font-family: Helvetica, Arial, sans-serif; font-size: 9pt; color: #1f2937; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @page { margin: 0; size: 100mm 150mm; }
  @media print { .download-bar { display: none !important; } body { margin: 0; } }
`;

/** Open a new window sized for a 100x150mm shipping label and trigger print. */
export function printLabel(html: string, title = "Shipping Label"): void {
  const win = window.open("", "_blank", "width=420,height=620");
  if (!win) return;
  win.document.write(`<!DOCTYPE html><html><head><title>${title}</title>
<style>${LABEL_CSS}
  .download-bar { position: fixed; top: 0; left: 0; right: 0; background: #1f2937; color: white; padding: 6px 12px; display: flex; align-items: center; gap: 10px; z-index: 999; font-size: 11px; }
  .download-bar button { background: white; color: #1f2937; border: none; padding: 5px 14px; border-radius: 4px; cursor: pointer; font-weight: 600; font-size: 11px; }
  .download-bar button:hover { background: #e5e7eb; }
  .label-body { margin-top: 38px; display: flex; justify-content: center; }
  @media print { .label-body { margin-top: 0; } }
</style></head><body>
<div class="download-bar">
  <span>${title}</span><div style="flex:1"></div>
  <button onclick="window.print()">Print Label</button>
  <button onclick="window.close()">Close</button>
</div>
<div class="label-body">${html}</div>
</body></html>`);
  win.document.close();
}

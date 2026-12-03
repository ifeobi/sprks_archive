"use client";

import { PhaseBBanner } from "./PhaseBBanner";

/* ─── Constants ─── */

const PDF_BLOCKS = [
  "Header",
  "Contact",
  "Items",
  "Totals",
  "Payment",
  "Signature",
  "Legal",
  "PackList",
  "ConsTerms",
] as const;

type PdfBlockKey = (typeof PDF_BLOCKS)[number];

const PDF_TEMPLATE_MAP: Record<string, PdfBlockKey[]> = {
  SI: ["Header", "Contact", "Items", "Totals", "Payment", "Signature", "Legal", "PackList"],
  PF: ["Header", "Contact", "Items", "Totals", "Payment", "Signature", "Legal", "PackList"],
  CN: ["Header", "Contact", "Items", "Totals", "Payment", "Signature", "Legal"],
  PI: ["Header", "Contact", "Items", "Totals", "Legal"],
  PS: ["Header", "Contact", "Items", "Totals"],
  CI: ["Header", "Contact", "Items", "Totals", "Signature", "Legal", "ConsTerms"],
  CO: ["Header", "Contact", "Items", "Totals", "Signature", "Legal", "PackList", "ConsTerms"],
  WO: ["Header", "Items", "Signature"],
  CWR: ["Header", "Contact", "Items", "Totals", "Signature"],
  DN: ["Header", "Contact", "Items", "PackList"],
  RN: ["Header", "Contact", "Items", "PackList"],
  SS: ["Header", "Items", "PackList"],
  VR: ["Header", "Contact", "Items", "Totals", "Signature", "Legal"],
  ST: ["Header", "Contact", "Items", "Totals", "Payment", "Legal"],
};

/* ─── Component ─── */

export function DocumentsTemplates() {
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Which content blocks appear in each document type&rsquo;s PDF output.
        Checkmarks indicate which blocks are included by default.
      </div>
      <PhaseBBanner reason="Read-only register — the table reflects DocumentBuilder defaults but isn't editable from here. Block edits land in the next DocumentBuilder pass." />

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100">
          <span className="w-12 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">Type</span>
          {PDF_BLOCKS.map((b) => (
            <span
              key={b}
              className="flex-1 text-center text-[8px] font-semibold text-gray-400 uppercase tracking-wider"
            >
              {b}
            </span>
          ))}
        </div>

        {/* Rows */}
        {Object.keys(PDF_TEMPLATE_MAP).map((typeCode) => {
          const blocks = PDF_TEMPLATE_MAP[typeCode];
          return (
            <div
              key={typeCode}
              className="flex items-center px-4 py-2 border-b border-gray-50 hover:bg-gray-50/50"
            >
              <span className="w-12 font-mono text-[11px] font-semibold text-gray-700">{typeCode}</span>
              {PDF_BLOCKS.map((b) => (
                <span key={b} className="flex-1 text-center text-[12px]">
                  {blocks.includes(b) ? (
                    <span className="text-emerald-500">&#10003;</span>
                  ) : (
                    <span className="text-gray-200">&mdash;</span>
                  )}
                </span>
              ))}
            </div>
          );
        })}
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Template blocks are configured per document type. Header always includes entity logo, address,
        and document metadata. Contact includes buyer/recipient details. Items Table shows line items
        with descriptions and amounts. Consignment Terms appear only on memo documents (CI, CO).
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-[11px] text-blue-800">
        <strong>Phase B:</strong> Visual PDF template editor with drag-and-drop block ordering,
        custom blocks, and per-entity branding overrides.
      </div>
    </div>
  );
}

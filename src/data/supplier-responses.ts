/* ═══ Supplier Responses — replies to outreach ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §3.3.

   When an outreach is sent to N suppliers (WA / email / insta), each
   reply lands as a SupplierResponse row. AI attribution picks which
   line item the reply is answering; AI filtering classifies it as
   main / fallback / off_spec.

   The raw payload is preserved verbatim so reclassification is
   non-destructive. */

import type { ItemSpec } from "@/data/inquiry-items";

export type ResponseFit = "main" | "fallback" | "off_spec";
export type ResponseStatus = "new" | "saved" | "rejected" | "offered_to_client";
export type ResponseChannel = "whatsapp" | "email" | "insta" | "manual";

export type SupplierResponse = {
  id: string;
  outreachId: string;
  /** Set by attribution. Null/undefined = ambiguous; surfaces at ticket level. */
  inquiryItemId?: string;
  supplierContactId: number | string;
  channel: ResponseChannel;
  receivedAt: string;
  rawPayload: string;
  parsedSpec?: Partial<ItemSpec>;
  parsedPrice?: { perCarat?: number; total?: number; currency: string };
  attachmentIds?: string[];
  certParsed?: CertParseResult;
  fit: ResponseFit;
  status: ResponseStatus;
  notes?: string;
};

export type CertParseResult = {
  source: "GIA" | "IGI" | "HRD" | "GRS" | "Gübelin" | "SSEF" | "manual" | "unknown";
  certNumber?: string;
  shape?: string;
  carat?: number;
  color?: string;
  clarity?: string;
  cut?: string;
  polish?: string;
  symmetry?: string;
  fluorescence?: string;
  measurements?: string;
  /** 0–1 confidence per parsed field. */
  confidence?: Record<string, number>;
  /** Original PDF attachment id. */
  certPdfAttachmentId?: string;
};

export function newSupplierResponse(
  outreachId: string,
  supplierContactId: number | string,
  channel: ResponseChannel,
  rawPayload: string,
): SupplierResponse {
  const now = new Date().toISOString();
  return {
    id: `SR-${now.slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    outreachId,
    supplierContactId,
    channel,
    receivedAt: now,
    rawPayload,
    fit: "off_spec",
    status: "new",
  };
}

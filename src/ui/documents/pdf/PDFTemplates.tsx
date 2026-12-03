/* ═══ PDF Templates — all 14 document types ═══
   Renders HTML strings styled to look like real PDFs.
   - In-app preview: rendered inside an iframe in the Preview tab
   - Download/print: opened in new window via printHTML()

   Structure: Summary page (bookkeeper-detachable) + Packing list (detail)
   No page numbers on either section. */

import type { Document, DocSubtype, DocumentLineItem } from "@/data/documents";
import { paperLineOrder, isBomComponentLine, paperMoneyBand, packSelection, summaryCategory, invoiceFaceMode, paperLateInterestPctPerMonth } from "@/data/documents";
import { entityProfiles, getBankForCurrency, BRAND_PROFILES } from "@/data/entity-profiles";
import { localTodayISO, BOOKS_TZ } from "@/lib/time";
import type { EntityProfile, BrandProfile } from "@/data/entity-profiles";
import { fmtNum, fmtCarats, fmtDisc, fmtPDFDate, amountInWords, currSym, fmtCurrency, setPdfRenderLocale, PAGE_BREAK_HTML } from "./pdfUtils";
import { resolvePdfLocale } from "@/lib/format";
import { escapeHtml } from "@/lib/htmlEscape";
import { isPerCaratPriced } from "@/ui/documents/itemRowFormat";

/* ─── Shared blocks ─── */

const DOC_TITLE: Record<DocSubtype, string> = {
  SI: "SALES INVOICE", PF: "PRO FORMA INVOICE", PI: "PURCHASE INVOICE",
  PS: "PURCHASE SLIP", BQ: "BUY QUOTE",
  PO: "PURCHASE ORDER", SCN: "SUPPLIER CREDIT NOTE",
  CO: "CONSIGNMENT OUT", CI: "CONSIGNMENT IN",
  CN: "CREDIT NOTE", WO: "WORK ORDER",
  /* CWR retired 2026-05-05 — folded into unified WO. */
  /* SN retired 2026-05-06 — folded into CO with optional memoExpiry. */
  VR: "VALUATION REPORT", ST: "ACCOUNT STATEMENT",
  DN: "DELIVERY NOTE", RN: "RETURN NOTE", SS: "SHIPPING SLIP",
  PR: "PICKUP RECEIPT", WF: "WRITE-OFF NOTICE", INS: "INSURANCE CLAIM",
};

/* Brand-aware header \u2014 when the doc carries a `brand` tag (Q2.7),
   the header swaps to the brand's display name + colour + tagline.
   Legal block (entity profile) is unchanged downstream. The thin
   colour band tints the page top so the brand identity reads at a
   glance; the entity name still appears in the legal footer for
   accounting clarity. */
function header(p: EntityProfile, brand?: Document["brand"]): string {
  const bp: BrandProfile | undefined = brand ? BRAND_PROFILES[brand] : undefined;
  /* No brand override \u2192 entity-only header. Falls back to the
     entity's own BrandProfile (BR / OJ / GD) for its monogram logo. */
  if (!bp || bp.brand === p.entity.toUpperCase()) {
    const entityBrand = BRAND_PROFILES[p.entity.toUpperCase() as "BR" | "OJ" | "GD"];
    const logo = entityBrand?.logoSvg ?? "";
    return `<div style="display:flex;align-items:center;gap:14px;margin-bottom:6px">
  ${logo ? `<div style="flex-shrink:0;line-height:0">${logo}</div>` : ""}
  <div style="flex:1">
    <h1 style="margin:0">${p.companyName}\u2122</h1>
    ${entityBrand?.tagline ? `<div class="small gray" style="margin-top:2px">${entityBrand.tagline}</div>` : ""}
  </div>
</div>`;
  }
  /* Brand override \u2014 logo + coloured band + brand name; small subline
     shows the legal entity so the bookkeeper still sees who's actually
     issuing the doc. */
  const logo = bp.logoSvg ?? "";
  return `
<div style="border-top:6px solid ${bp.colour};padding-top:10px;margin-bottom:6px">
  <div style="display:flex;align-items:center;gap:14px">
    ${logo ? `<div style="flex-shrink:0;line-height:0">${logo}</div>` : ""}
    <div style="flex:1">
      <h1 style="color:${bp.colour};margin:0">${bp.displayName}</h1>
      ${bp.tagline ? `<div class="small gray" style="margin-top:2px">${bp.tagline}</div>` : ""}
      <div class="xsmall gray" style="margin-top:4px">
        Issued by <span class="bold">${p.fullLegalName}</span>${bp.website ? ` \u00b7 <span>${bp.website}</span>` : ""}${bp.email ? ` \u00b7 <span>${bp.email}</span>` : ""}
      </div>
    </div>
  </div>
</div>`;
}

function docBox(doc: Document, extra = ""): string {
  const date = doc.dateISO ? fmtPDFDate(doc.dateISO) : doc.date;
  return `<div class="box" style="width:30%">
  <h2>${DOC_TITLE[doc.subtype] ?? doc.type.toUpperCase()}</h2>
  <table><tbody>
    <tr><td class="small gray">Number</td><td class="bold">${doc.doc}</td></tr>
    <tr><td class="small gray">Date</td><td>${date}</td></tr>
    ${doc.dueDate ? `<tr><td class="small gray">Due Date</td><td>${fmtPDFDate(doc.dueDate)}</td></tr>` : ""}
    ${doc.termsOfDelivery ? `<tr><td class="small gray">Terms</td><td>${doc.termsOfDelivery}</td></tr>` : ""}
    ${doc.goodsOrigin ? `<tr><td class="small gray">Origin</td><td>${doc.goodsOrigin}</td></tr>` : ""}
    ${extra}
  </tbody></table>
</div>`;
}

function contactBlock(doc: Document): string {
  const a = doc.billingAddress;
  const s = doc.shippingAddress;
  return `<div class="box" style="flex:1"><div class="flex">
  <div class="flex-1">
    <div class="small gray bold" style="margin-bottom:4px">TO</div>
    <div class="bold">${doc.contact}</div>
    ${a ? `<div class="small">${a.street}</div><div class="small">${a.postcode} ${a.city}, ${a.country}</div>
    ${a.vatNo ? `<div class="small">VAT: ${a.vatNo}</div>` : ""}
    ${a.phone ? `<div class="small">Tel: ${a.phone}</div>` : ""}
    ${a.email ? `<div class="small">${a.email}</div>` : ""}` : ""}
  </div>
  ${s ? `<div class="flex-1">
    <div class="small gray bold" style="margin-bottom:4px">SHIP TO</div>
    <div class="bold">${s.company ?? doc.contact}</div>
    <div class="small">${s.street}</div>
    <div class="small">${s.postcode} ${s.city}, ${s.country}</div>
    ${s.phone ? `<div class="small">Tel: ${s.phone}</div>` : ""}
  </div>` : ""}
</div></div>`;
}

/* mode "detail" = today's render (identity subline under each description).
   mode "summary" = de-identified page-1 table for the invoice family: generic
   category text, NO lab/cert subline. Columns + the ENTIRE totals band are the
   same code path in both modes — money output is byte-identical.
   mode "noprices" = the jewelry-quote face (round 4 P7, old-SPRKS parity):
   design columns only — NO per-line money, and the totals band collapses to
   ONE total. Rows still print 1:1 with line items (in paperLineOrder) so the
   on-paper editor's row hotspots keep mapping.
   BOM grouping (round 4 P6): rows print in paperLineOrder — component lines
   indent under their parent piece, the parent description goes bold when it
   heads a group. Money is untouched (subtotal = Σ ALL line amounts, exactly
   as stored). Docs without bomParentLineNo render byte-identically. */
function itemsTable(doc: Document, mode: "detail" | "summary" | "noprices" = "detail"): string {
  const lines = doc.lineItems ?? [];
  const cur = doc.amountCurrency ?? "EUR";
  const sym = currSym(cur);
  if (lines.length === 0) {
    /* noprices (hidden quote): the design face must not expose doc.val as
       a per-line price — description + qty only, ONE total. */
    if (mode === "noprices") {
      return `<table class="border mt mb">
      <thead><tr class="bg-gray border-b"><th>Description</th><th class="right">Qty</th></tr></thead>
      <tbody><tr><td>${doc.items}</td><td class="right">1</td></tr></tbody>
      <tfoot><tr class="border-t bg-gray"><td class="right bold">TOTAL</td><td class="right bold">${doc.val}</td></tr></tfoot>
    </table>`;
    }
    return `<table class="border mt mb">
      <thead><tr class="bg-gray border-b"><th>Description</th><th class="right">Qty</th><th class="right">Amount</th></tr></thead>
      <tbody><tr><td>${doc.items}</td><td class="right">1</td><td class="right bold">${doc.val}</td></tr></tbody>
      <tfoot><tr class="border-t bg-gray"><td colspan="2" class="right bold">GRAND TOTAL</td><td class="right bold">${doc.val}</td></tr></tfoot>
    </table>`;
  }
  /* Rows print in paperLineOrder: BOM component lines indent under their
     parent piece (jewelry invoices, round 4). Identity order for docs with
     no BOM links — every existing paper renders byte-identically. */
  const ordered = paperLineOrder(lines);
  const rows = ordered.map((li, i) => {
    const isComp = isBomComponentLine(li, lines);
    const headsGroup = !isComp && ordered.some((c) => c.bomParentLineNo === li.lineNo && c.lineNo !== li.lineNo);
    const descCls = isComp ? `style="padding-left:14px"` : "";
    const descTxt = (t: string) => (headsGroup ? `<span class="bold">${t}</span>` : isComp ? `<span class="gray">${t}</span>` : t);
    /* noprices: the jewelry-quote face — design text + photos, NO money cells. */
    if (mode === "noprices") {
      const photos = (li.photos ?? []).slice(0, 2).map((src) => `<img src="${src}" style="height:52px;border-radius:3px;margin:3px 6px 0 0;border:1px solid #e5e7eb"/>`).join("");
      return `<tr class="border-b"><td class="center small">${i + 1}</td><td ${descCls}>${descTxt(li.description)}${photos ? `<div>${photos}</div>` : ""}</td><td class="right">${li.quantity ?? 1}</td><td class="right">${li.caratWeight ? fmtCarats(li.caratWeight) : "\u2014"}</td></tr>`;
    }
    /* detail: lab + report number ride under the description — the cert ref is
       the goods identifier where goods TRAVEL with the paper. summary: the
       invoice family's page 1 stays de-identified (old-SPRKS parity). */
    return mode === "summary"
      ? `<tr class="border-b"><td class="center small">${i + 1}</td><td ${descCls}>${descTxt(summaryCategory(li))}</td><td class="right">${li.quantity ?? 1}</td><td class="right">${li.caratWeight ? fmtCarats(li.caratWeight) : "\u2014"}</td><td class="right">${isPerCaratPriced(li) && li.pricePerCarat ? `${fmtCurrency(cur,li.pricePerCarat)}` : "\u2014"}</td><td class="right bold">${fmtCurrency(cur,li.amount)}</td></tr>`
      : `<tr class="border-b"><td class="center small">${i + 1}</td><td ${descCls}>${descTxt(li.description)}${li.lab || li.reportNo ? `<div class="small gray mono">${[li.lab, li.reportNo].filter(Boolean).join(" ")}</div>` : ""}</td><td class="right">${li.quantity ?? 1}</td><td class="right">${li.caratWeight ? fmtCarats(li.caratWeight) : "\u2014"}</td><td class="right">${isPerCaratPriced(li) && li.pricePerCarat ? `${fmtCurrency(cur,li.pricePerCarat)}` : "\u2014"}</td><td class="right bold">${fmtCurrency(cur,li.amount)}</td></tr>`;
  }).join("");
  /* The ENTIRE money band — subtotal, extras, VAT row(s), exchange rate,
     grand total — comes from the shared paperMoneyBand computation (one
     home with the vector PDF, so the download can never print different
     figures than this paper). This template only renders the strings; it
     computes no money of its own. */
  const band = paperMoneyBand(doc);
  const sub = band.subtotal;
  const extras: string[] = [];
  if (band.shipping != null) extras.push(`<tr class="border-b"><td colspan="5" class="right small gray">Shipping</td><td class="right">${fmtCurrency(cur,band.shipping)}</td></tr>`);
  if (band.bankCharges != null) extras.push(`<tr class="border-b"><td colspan="5" class="right small gray">Bank Charges</td><td class="right">${fmtCurrency(cur,band.bankCharges)}</td></tr>`);
  if (band.discount != null) extras.push(`<tr class="border-b"><td colspan="5" class="right small gray">Discount</td><td class="right">- ${fmtCurrency(cur,band.discount)}</td></tr>`);

  /* VAT row — regime-aware. Always print so customer sees it even at 0%.
     Collected separately from the other extras: the noprices face suppresses
     the money BREAKDOWN (subtotal / shipping / bank / discount) but must
     still state the VAT treatment — a quote printing one VAT-inclusive
     total with no VAT line tells the customer nothing. The split's printed
     stone-supply figure already carries the kernel clamp (paperMoneyBand),
     so the stated base times the rate equals the amount printed beside it. */
  const vatRows: string[] = [];
  if (band.vat.kind === "margin") {
    vatRows.push(`<tr class="border-b"><td colspan="5" class="right small gray">VAT (margin scheme — implicit)</td><td class="right">included</td></tr>`);
  } else if (band.vat.kind === "zero") {
    vatRows.push(`<tr class="border-b"><td colspan="5" class="right small gray">VAT 0% — ${band.vat.regime === "intra-eu-rc" ? "Intra-EU reverse charge" : "Export"}</td><td class="right">${fmtCurrency(cur,0, 2)}</td></tr>`);
  } else if (band.vat.kind === "split") {
    vatRows.push(`<tr class="border-b"><td colspan="5" class="right small gray">Fabrication ${fmtCurrency(cur,band.vat.fabrication)} — VAT exempt, Art. 44 §1 WBTW</td><td class="right">${fmtCurrency(cur,0, 2)}</td></tr>`);
    vatRows.push(`<tr class="border-b"><td colspan="5" class="right small gray">Stone supply ${fmtCurrency(cur,band.vat.shownStoneSupply)} · VAT ${fmtNum(band.vat.rate * 100, band.vat.decimals)}%</td><td class="right">${fmtCurrency(cur,band.vat.amount)}</td></tr>`);
  } else if (band.vat.kind === "standard") {
    vatRows.push(`<tr class="border-b"><td colspan="5" class="right small gray">VAT ${fmtNum(band.vat.rate * 100, band.vat.decimals)}%</td><td class="right">${fmtCurrency(cur,band.vat.amount)}</td></tr>`);
  }
  extras.push(...vatRows);
  if (band.exchangeRate) {
    extras.push(`<tr><td colspan="6" class="right xsmall gray">Exchange rate: ${band.exchangeRate.rate} · ${band.exchangeRate.source}</td></tr>`);
  }

  const total = band.grandTotal;

  /* Legal note rendered as a full-width row below the grand total. */
  const noteRow = doc.vatNote
    ? `<tr><td colspan="6" class="xsmall gray" style="padding-top:6px;font-style:italic">${doc.vatNote}</td></tr>`
    : "";

  /* noprices (jewelry quote): 4 columns, no money per line, ONE total —
     PLUS the VAT statement. The design face hides the per-line and
     breakdown money on purpose, but the VAT treatment is not decoration:
     without it the customer reads a bare total and cannot tell whether VAT
     is included or still to come, and an OJ jewelry quote loses its
     Art. 44 §1 WBTW exemption mention entirely. Suppressing prices must
     never suppress the tax statement. */
  if (mode === "noprices") {
    const vatBand = vatRows.map((r) => r.replace('colspan="5"', 'colspan="3"')).join("");
    return `<table class="border mt mb">
    <thead><tr class="bg-gray border-b"><th class="center" style="width:5%">#</th><th>Description</th><th class="right" style="width:10%">Qty</th><th class="right" style="width:12%">Ct</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot>
      ${vatBand}
      <tr class="border-t bg-gray"><td colspan="3" class="right bold">TOTAL</td><td class="right bold" style="font-size:10pt">${fmtCurrency(cur,total)}</td></tr>
      ${noteRow ? noteRow.replace('colspan="6"', 'colspan="4"') : ""}
    </tfoot></table>`;
  }
  return `<table class="border mt mb">
    <thead><tr class="bg-gray border-b"><th class="center" style="width:5%">#</th><th>Description</th><th class="right" style="width:8%">Qty</th><th class="right" style="width:10%">Ct</th><th class="right" style="width:12%">${sym}/Ct</th><th class="right" style="width:15%">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot>
      <tr class="border-t"><td colspan="5" class="right small gray">Subtotal</td><td class="right">${fmtCurrency(cur,sub)}</td></tr>
      ${extras.join("")}
      <tr class="border-t bg-gray"><td colspan="5" class="right bold">GRAND TOTAL</td><td class="right bold" style="font-size:10pt">${fmtCurrency(cur,total)}</td></tr>
      ${noteRow}
    </tfoot></table>`;
}

function sigBox(p: EntityProfile): string {
  return `<div class="sig-box" style="width:45%">
  <div class="sig-corner sig-tl"></div><div class="sig-corner sig-tr"></div>
  <div class="sig-corner sig-bl"></div><div class="sig-corner sig-br"></div>
  <div class="sig-label">${p.signatureLabel}</div>
</div>`;
}

function payBox(doc: Document, p: EntityProfile): string {
  const cur = doc.amountCurrency ?? p.defaultCurrency;
  const bank = getBankForCurrency(p.entity, cur);
  /* Amount Due must equal the printed GRAND TOTAL: a draft with no stored
     amountNum used to print "Amount Due 0" beside a nonzero total. The
     committed amountNum still wins (the books' truth); the shared band
     covers drafts. */
  const total = doc.amountNum ?? paperMoneyBand(doc).grandTotal;
  const words = total > 0 ? amountInWords(total, cur) : "";
  const sym = currSym(cur);
  /* No account in the invoice currency → NEVER print a wrong-currency IBAN
     (the customer would wire to the wrong-currency account). Show a clear
     notice and route them to the entity for correct <CUR> details. */
  const bankRows = bank
    ? `<tr><td class="gray" style="width:90px">Account Holder</td><td>${bank.accountHolder}</td></tr>
    <tr><td class="gray">Bank</td><td>${bank.bankName}</td></tr>
    <tr><td class="gray">IBAN</td><td class="mono">${bank.iban}</td></tr>
    <tr><td class="gray">SWIFT/BIC</td><td class="mono">${bank.swift}</td></tr>`
    : "";
  return `<div class="box" style="flex:1">
  <div class="small bold gray" style="margin-bottom:4px">PAYMENT INSTRUCTIONS</div>
  ${bank ? "" : `<div class="small bold" style="margin-bottom:4px;color:#b91c1c">No ${cur} bank account on file — contact ${p.email} for ${cur} payment details before remitting.</div>`}
  <table class="small"><tbody>
    ${bankRows}
    <tr><td class="gray" style="width:90px">Reference</td><td class="bold">${doc.doc}</td></tr>
    <tr><td class="gray">Amount Due</td><td class="bold">${fmtCurrency(cur,total)}</td></tr>
  </tbody></table>
  ${words ? `<div class="xsmall gray" style="margin-top:6px;font-style:italic">${words}</div>` : ""}
  <div class="xsmall gray" style="margin-top:4px">All bank charges for account of buyer.${(() => { const r = paperLateInterestPctPerMonth(doc, p.lateInterestPctPerMonth ?? 1); return r != null ? ` Late payment interest: ${fmtNum(r, Number.isInteger(r) ? 0 : Number.isInteger(r * 10) ? 1 : 2)}% per month.` : ""; })()}</div>
</div>`;
}

function legalFoot(doc: Document, p: EntityProfile): string {
  const date = doc.dateISO ? fmtPDFDate(doc.dateISO) : doc.date;
  return `<div class="border mt" style="padding:8px"><div class="flex">
  <div style="width:35%">
    <div class="small">${date} \u00B7 ${p.address.city}</div>
    <div class="small bold">${p.fullLegalName}</div>
    <div class="xsmall gray">VAT: ${p.vatNumber}</div>
    ${p.diamondLicense ? `<div class="xsmall gray">License: ${p.diamondLicense}</div>` : ""}
    <div class="xsmall gray">${p.address.street}</div>
    <div class="xsmall gray">${p.address.postcode} ${p.address.city}, ${p.address.country}</div>
    <div class="xsmall gray">${p.phone} \u00B7 ${p.email}</div>
  </div>
  <div style="flex:1">${p.legalText.map((t) => `<div class="legal" style="margin-bottom:4px">${t}</div>`).join("")}</div>
</div></div>`;
}

function consTerms(p: EntityProfile): string {
  return `<div class="box mt">
  <div class="small bold gray" style="margin-bottom:4px">CONSIGNMENT TERMS & CONDITIONS</div>
  ${p.consignmentTerms.map((t, i) => `<div class="legal" style="margin-bottom:3px">${i + 1}. ${t}</div>`).join("")}
</div>`;
}

/* ─── Packing lists ─── */

function diamondPack(doc: Document, p: EntityProfile, lines: DocumentLineItem[]): string {
  if (!lines.length) return "";
  const cur = doc.amountCurrency ?? "USD";
  const sym = currSym(cur);
  const rows = lines.map((li, i) =>
    `<tr class="border-b"><td class="center">${i + 1}</td><td class="mono">${li.singleId ?? "\u2014"}</td><td class="center">${li.lab ?? "\u2014"}</td><td class="mono">${li.reportNo ?? "\u2014"}</td><td>${li.shape ?? "\u2014"}</td><td class="right">${li.caratWeight ? fmtCarats(li.caratWeight) : "\u2014"}</td><td class="center">${li.color ?? "\u2014"}</td><td class="center">${li.clarity ?? "\u2014"}</td><td class="center">${li.cut ?? "\u2014"}</td><td class="center">${li.fluorescence ?? "\u2014"}</td><td class="right">${li.rapPrice ? fmtNum(li.rapPrice) : "\u2014"}</td><td class="right">${li.discount != null ? fmtDisc(li.discount) : "\u2014"}</td><td class="right">${isPerCaratPriced(li) && li.pricePerCarat ? fmtNum(li.pricePerCarat) : "\u2014"}</td><td class="right bold">${fmtCurrency(cur,li.amount ?? 0)}</td></tr>`
  ).join("");
  const tw = lines.reduce((s, l) => s + (l.caratWeight ?? 0), 0);
  const ta = lines.reduce((s, l) => s + (l.amount ?? 0), 0);
  return `${PAGE_BREAK_HTML}${header(p, doc.brand)}
<div class="small gray mb">Ref: ${doc.doc}</div>
<table class="border" style="font-size:6pt">
  <thead><tr class="bg-gray border-b"><th class="center" style="width:3%">NO</th><th style="width:7%">ID</th><th class="center" style="width:4%">LAB</th><th style="width:9%">REPORT NO.</th><th style="width:6%">SHAPE</th><th class="right" style="width:6%">WT</th><th class="center" style="width:4%">COL</th><th class="center" style="width:5%">CLR</th><th class="center" style="width:5%">MAKE</th><th class="center" style="width:5%">FL</th><th class="right" style="width:7%">RAP</th><th class="right" style="width:6%">DISC%</th><th class="right" style="width:7%">${sym}/CT</th><th class="right" style="width:14%">AMOUNT</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr class="border-t bg-gray bold"><td class="center">${lines.length}</td><td colspan="4">GOODS TOTAL</td><td class="right">${fmtCarats(tw)} ct</td><td colspan="6"></td><td class="right">${fmtCurrency(cur,ta)}</td></tr></tfoot>
</table>`;
}

function jewelPack(doc: Document, p: EntityProfile, lines: DocumentLineItem[]): string {
  const all = doc.lineItems ?? [];
  if (!lines.length) return "";
  const cur = doc.amountCurrency ?? "EUR";
  const rows = lines.map((li, i) => {
    const comp = isBomComponentLine(li, all);
    return `<tr class="border-b"><td class="center">${i + 1}</td><td${comp ? ` style="padding-left:14px"` : ""}>${comp ? `<span class="gray">${li.description}</span>` : li.description}</td><td>${li.jewelryType ?? "\u2014"}</td><td>${li.metalType ?? "\u2014"}</td><td class="right">${li.quantity ?? 1}</td><td class="right">${li.caratWeight ? fmtCarats(li.caratWeight) : "\u2014"}</td><td class="right bold">${fmtCurrency(cur,li.amount ?? 0)}</td></tr>`;
  }).join("");
  const ta = lines.reduce((s, l) => s + (l.amount ?? 0), 0);
  return `${PAGE_BREAK_HTML}${header(p, doc.brand)}
<div class="small gray mb">Ref: ${doc.doc}</div>
<table class="border">
  <thead><tr class="bg-gray border-b"><th class="center" style="width:5%">#</th><th style="width:30%">DESCRIPTION</th><th style="width:15%">TYPE</th><th style="width:15%">METAL</th><th class="right" style="width:8%">QTY</th><th class="right" style="width:10%">CT</th><th class="right" style="width:15%">AMOUNT</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr class="border-t bg-gray bold"><td class="center">${lines.length}</td><td colspan="5">GOODS TOTAL</td><td class="right">${fmtCurrency(cur,ta)}</td></tr></tfoot>
</table>`;
}

function pack(doc: Document, p: EntityProfile): string {
  /* Which pack (if any) + exactly which lines — the SHARED packSelection
     rule (one home with the vector PDF). It also owns the hidden-quote
     suppression: a price-hidden PF selects NO pack, so page 2 can never
     leak what the noprices face hides. */
  const sel = packSelection(doc);
  if (sel.kind === "diamond") return diamondPack(doc, p, sel.lines);
  if (sel.kind === "jewel") return jewelPack(doc, p, sel.lines);
  return "";
}

/* ═══ Per-type templates ═══ */

function tSI(d: Document, p: EntityProfile): string {
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="flex mt">${sigBox(p)}<div style="width:12px"></div>${payBox(d, p)}</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tPF(d: Document, p: EntityProfile): string {
  const face = invoiceFaceMode(d);
  const extra = `<tr><td class="small gray">Valid Until</td><td>${d.dueDate ? fmtPDFDate(d.dueDate) : "14 days"}</td></tr>`;
  /* Price-hidden jewelry quote: pack() itself selects NO pack page for a
     hidden PF (packSelection, the shared rule) — page 2 can never leak
     per-line amounts the noprices face hides. */
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, extra)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, face)}<div class="flex mt">${sigBox(p)}<div style="width:12px"></div>${payBox(d, p)}</div><div class="small gray center mt" style="font-style:italic">This is a quotation, not an invoice. Subject to acceptance and availability.</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tPI(d: Document, p: EntityProfile): string {
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="flex mt">${sigBox(p)}</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tPS(d: Document, p: EntityProfile): string {
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="small gray mt">This purchase slip is for internal reference only.</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tBQ(d: Document, p: EntityProfile): string {
  const extra = `<tr><td class="small gray">Valid Until</td><td>${d.dueDate ? fmtPDFDate(d.dueDate) : "14 days"}</td></tr>`;
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, extra)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="flex mt">${sigBox(p)}<div style="width:12px"></div>${payBox(d, p)}</div><div class="small gray center mt" style="font-style:italic">This is our offer to purchase the goods listed above. Subject to physical inspection and your acceptance.</div>${legalFoot(d, p)}${pack(d, p)}`;
}
/* PO + SCN added 2026-05-17 to complete the PDF coverage for all 17 types. */
function tPO(d: Document, p: EntityProfile): string {
  const extra = `<tr><td class="small gray">Delivery</td><td>${d.dueDate ? fmtPDFDate(d.dueDate) : "TBD"}</td></tr>${d.termsOfDelivery ? `<tr><td class="small gray">Terms</td><td>${d.termsOfDelivery}</td></tr>` : ""}`;
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, extra)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="flex mt">${sigBox(p)}<div style="width:12px"></div>${payBox(d, p)}</div><div class="small gray center mt" style="font-style:italic">Please acknowledge receipt of this order and confirm the delivery date above.</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tSCN(d: Document, p: EntityProfile): string {
  const ref = d.parentDoc ?? "—";
  return `${header(p, d.brand)}<div class="box mt" style="border-color:#fbbf24;background:#fef3c7"><div class="small bold" style="color:#92400e">SELF-BILLED — issued on the seller's behalf</div></div><div class="flex mt">${docBox(d, `<tr><td class="small gray">Reverses PI</td><td class="bold">${ref}</td></tr>`)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="box mt"><div class="small bold">This supplier credit note reverses ${ref}.</div><div class="small gray mt">${d.detail ?? ""}</div></div><div class="flex mt">${sigBox(p)}</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tCO(d: Document, p: EntityProfile): string {
  /* Short-term memo ("on approval") = CO with memoExpiry set. The banner makes
     the paper say so — goods remain ours until purchase confirmation. */
  const memoBanner = d.memoExpiry
    ? `<div class="box mt" style="border-color:#fbbf24;background:#fef3c7"><div class="small bold" style="color:#92400e">MEMO / ON APPROVAL \u2014 goods remain the property of ${p.fullLegalName} until purchase confirmation. Return or confirm by ${fmtPDFDate(d.memoExpiry)}.</div></div>`
    : "";
  return `${header(p, d.brand)}${memoBanner}<div class="flex mt">${docBox(d)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d)}<div class="flex mt">${sigBox(p)}<div style="width:12px"></div><div style="flex:1"><div class="small bold">${p.fullLegalName}</div><div class="xsmall gray">${p.vatNumber} \u00B7 ${p.address.street}, ${p.address.postcode} ${p.address.city}</div><div class="xsmall gray">${p.phone} \u00B7 ${p.email}</div></div></div>${consTerms(p)}${legalFoot(d, p)}${pack(d, p)}`;
}
function tCI(d: Document, p: EntityProfile): string {
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d)}<div class="box mt"><div class="small bold gray mb">ACKNOWLEDGEMENT OF RECEIPT</div><div class="small">We hereby confirm receipt of the above goods for inspection purposes.</div><div class="small gray mt">Condition upon receipt: ________________________________</div></div><div class="flex mt">${sigBox(p)}</div>${legalFoot(d, p)}${pack(d, p)}`;
}
/* tSN retired 2026-05-06 — short-term memos use CO (tCO) with optional memoExpiry.
   The "MEMO / ON APPROVAL" banner can be added conditionally to tCO when memoExpiry is set. */
function tCN(d: Document, p: EntityProfile): string {
  const ref = d.parentDoc ?? "\u2014";
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, `<tr><td class="small gray">Ref. Invoice</td><td class="bold">${ref}</td></tr>`)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d, invoiceFaceMode(d))}<div class="box mt"><div class="small bold">This credit note is issued against ${ref}.</div><div class="small gray mt">${d.detail ?? ""}</div></div><div class="flex mt">${sigBox(p)}</div>${legalFoot(d, p)}${pack(d, p)}`;
}
function tWO(d: Document, p: EntityProfile): string {
  const lines = d.lineItems ?? [];
  const stoneInfo = lines.map((li) => [li.singleId && `ID: ${li.singleId}`, li.reportNo && `GIA: ${li.reportNo}`, li.caratWeight && `${fmtCarats(li.caratWeight)} ct`, li.shape, li.color, li.clarity].filter(Boolean).join(" \u00B7 ")).filter(Boolean);
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div><div class="box" style="flex:1"><div class="small bold gray mb">ASSIGNMENT</div><table class="small"><tbody><tr><td class="gray" style="width:90px">Assigned To</td><td class="bold">${d.contact}</td></tr>${d.dueDate ? `<tr><td class="gray">Due Date</td><td class="bold">${fmtPDFDate(d.dueDate)}</td></tr>` : ""}</tbody></table></div></div>
${stoneInfo.length ? `<div class="box mt"><div class="small bold gray mb">STONE SPECIFICATIONS</div>${stoneInfo.map((s) => `<div class="small">${s}</div>`).join("")}</div>` : ""}
<div class="box mt"><div class="small bold gray mb">WORK INSTRUCTIONS</div><div class="small" style="line-height:1.5;white-space:pre-wrap">${d.detail}</div></div>
${d.woTargetSpecs ? `<div class="box mt"><div class="small bold gray mb">TARGET SPECIFICATIONS</div><div class="small">${d.woTargetSpecs}</div></div>` : ""}
<div class="flex mt">${sigBox(p)}<div style="width:12px"></div><div class="sig-box" style="flex:1"><div class="sig-corner sig-tl"></div><div class="sig-corner sig-tr"></div><div class="sig-corner sig-bl"></div><div class="sig-corner sig-br"></div><div class="sig-label">Received by (worker signature)</div></div></div>`;
}
/* tCWR retired 2026-05-05 \u2014 client-property work uses tWO with a `clientProperty` flag.
   The amber "CLIENT'S PROPERTY" banner can move into tWO conditionally on the flag. */
function tVR(d: Document, p: EntityProfile): string {
  const lines = d.lineItems ?? [];
  const cur = d.amountCurrency ?? "EUR";
  const sym = currSym(cur);
  const rows = lines.map((li, i) => `<tr class="border-b"><td class="center">${i + 1}</td><td>${li.description}</td><td class="center">${li.lab ?? "\u2014"}</td><td class="mono">${li.reportNo ?? "\u2014"}</td><td>${li.shape ?? "\u2014"}</td><td class="right">${li.caratWeight ? fmtCarats(li.caratWeight) : "\u2014"}</td><td class="center">${li.color ?? "\u2014"}</td><td class="center">${li.clarity ?? "\u2014"}</td><td class="right bold">${fmtCurrency(cur,li.amount)}</td></tr>`).join("");
  const tv = lines.reduce((s, l) => s + l.amount, 0);

  /* Real appraisal fields from the editor (deep-audit #1) — was
     hardcoded "Insurance / 12 months". */
  const PURPOSE: Record<string, string> = {
    insurance: "Insurance / Replacement",
    estate: "Estate / Probate",
    sale: "Sale / Market value",
    customs: "Customs declaration",
    other: "Other",
  };
  const purpose =
    PURPOSE[(d as { appraisalPurpose?: string }).appraisalPurpose ?? "insurance"] ??
    "Insurance / Replacement";
  const months = (d as { validityMonths?: number }).validityMonths ?? 12;
  const issuedISO = d.dateISO ?? localTodayISO();
  const expiryISO = (() => {
    /* Pure UTC date-math on the label — no browser-zone drift, and Date.UTC
       normalises month + day overflow (e.g. Jan 31 + 1mo → Mar 3). */
    const [y, mo, day] = issuedISO.split("-").map(Number);
    return new Date(Date.UTC(y, mo - 1 + months, day)).toISOString().slice(0, 10);
  })();
  const appraiserName =
    (d as { appraiser?: string }).appraiser || p.fullLegalName;
  const replacementVal = (d as { replacementValue?: number }).replacementValue;
  const appraisedTotal = typeof replacementVal === "number" && replacementVal > 0 ? replacementVal : tv;
  const certs = lines
    .filter((li) => li.lab && li.reportNo)
    .map((li) => `${li.lab} ${li.reportNo}`);

  /* Photographs section \u2014 one row per line item that has photos.
     Photos render as a horizontal strip (max 4 per row at thumb size,
     then wraps). Skipped entirely when no line carries a photo. */
  const linesWithPhotos = lines.filter((li) => Array.isArray(li.photos) && li.photos.length > 0);
  const photoSection = linesWithPhotos.length === 0 ? "" :
    `${PAGE_BREAK_HTML}
${header(p, d.brand)}
<div class="center small gray mb">Photographs &mdash; ${d.doc}</div>
${linesWithPhotos.map((li) => {
  const photos = (li.photos ?? []).map((src) =>
    `<div style="display:inline-block;margin:4px;border:1pt solid #d1d5db;padding:4px;background:white"><img src="${src}" alt="" style="display:block;width:160px;height:160px;object-fit:cover" /></div>`
  ).join("");
  const idxNum = lines.indexOf(li) + 1;
  return `<div class="box mt">
  <div class="small bold gray mb">Item #${idxNum} &mdash; ${li.description}${li.lab && li.reportNo ? ` &middot; ${li.lab} ${li.reportNo}` : ""}</div>
  <div style="text-align:center">${photos}</div>
</div>`;
}).join("")}`;

  return `${header(p, d.brand)}<div class="center small gray mb">Independent Gemological Valuation</div>
<div class="flex mt">${docBox(d, `<tr><td class="small gray">Purpose</td><td class="bold">${purpose}</td></tr><tr><td class="small gray">Issued</td><td>${fmtPDFDate(issuedISO)}</td></tr><tr><td class="small gray">Valid For</td><td>${months} months</td></tr><tr><td class="small gray">Expires</td><td class="bold">${fmtPDFDate(expiryISO)}</td></tr><tr><td class="small gray">Appraiser</td><td>${appraiserName}</td></tr>`)}<div style="width:12px"></div>${contactBlock(d)}</div>
<table class="border mt mb"><thead><tr class="bg-gray border-b"><th class="center" style="width:5%">#</th><th style="width:20%">Description</th><th class="center" style="width:6%">Lab</th><th style="width:12%">Report No.</th><th style="width:10%">Shape</th><th class="right" style="width:8%">Weight</th><th class="center" style="width:5%">Col</th><th class="center" style="width:5%">Clr</th><th class="right" style="width:15%">Replacement Value</th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="border-t bg-gray bold"><td colspan="8" class="right">TOTAL APPRAISED / REPLACEMENT VALUE</td><td class="right" style="font-size:10pt">${fmtCurrency(cur,appraisedTotal)}</td></tr></tfoot></table>
${certs.length ? `<div class="box mt"><div class="small bold gray mb">CERTIFICATES REFERENCED</div><div class="small">${certs.join(" &middot; ")}</div><div class="xsmall gray mt">Original laboratory certificates accompany this valuation.</div></div>` : ""}
<div class="box mt"><div class="small bold gray mb">APPRAISER'S NOTES</div><div class="small" style="line-height:1.5">${d.detail}</div></div>
<div class="flex mt">${sigBox(p)}<div style="width:12px"></div><div class="box" style="flex:1"><div class="small bold gray mb">APPRAISER CREDENTIALS</div><div class="small">${p.fullLegalName}</div><div class="xsmall gray">${p.vatNumber}</div>${p.diamondLicense ? `<div class="xsmall gray">License: ${p.diamondLicense}</div>` : ""}<div class="xsmall gray">${p.address.city}, ${p.address.country}</div></div></div>${legalFoot(d, p)}${photoSection}`;
}
function tST(d: Document, p: EntityProfile): string {
  /* Line semantics (locked decision #10, fixed 2026-06-12):
       li.amount    = GROSS document total (CN rows carry negative)
       li.unitPrice = PAID so far          (CN rows carry negative)
     Outstanding is computed HERE, exactly once: amount \u2212 paid. The
     generator must never pre-subtract payments into `amount` (the old
     double-subtraction bug). PI never appears on a customer statement;
     open memos render in their own section below, never in the balance. */
  const lines = d.lineItems ?? [];
  const cur = d.amountCurrency ?? "EUR";
  const sym = currSym(cur);
  const rows = lines.map((li) => `<tr class="border-b"><td class="mono small">${li.singleId ?? "\u2014"}</td><td class="small">${li.description}</td><td class="right">${fmtCurrency(cur,li.amount)}</td><td class="right">${fmtCurrency(cur,li.unitPrice ?? 0)}</td><td class="right bold">${fmtCurrency(cur,li.amount - (li.unitPrice ?? 0))}</td><td class="right small gray">${li.quantity ?? 0}d</td></tr>`).join("");
  const totalOpen = d.amountNum ?? lines.reduce((s, l) => s + l.amount - (l.unitPrice ?? 0), 0);
  /* Goods on memo \u2014 separate informational section (locked #10): memo
     goods remain our property; their value is an insurance value, not
     an amount due, so they NEVER sum into the balance. */
  const memos = d.memoLines ?? [];
  const memoRows = memos.map((m) => `<tr class="border-b"><td class="mono small">${m.docNumber}</td><td class="small">${m.description}</td><td class="right">${fmtCurrency(m.currency ?? cur, m.value)}</td><td class="right small gray">${m.expiry ? fmtPDFDate(m.expiry) : "open"}</td></tr>`).join("");
  const memoSection = memos.length === 0 ? "" : `
<div class="small bold mt mb">GOODS ON MEMO / CONSIGNMENT \u2014 NOT INCLUDED IN THE BALANCE</div>
<table class="border"><thead><tr class="bg-gray border-b"><th style="width:15%">Doc #</th><th style="width:47%">Description</th><th class="right" style="width:19%">Memo Value</th><th class="right" style="width:19%">Return / Settle By</th></tr></thead><tbody>${memoRows}</tbody></table>
<div class="xsmall gray" style="margin-top:4px">Goods on memo remain the property of ${p.fullLegalName} until purchased or returned. Values shown are insurance values, not amounts due.</div>`;
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, `<tr><td class="small gray">Period</td><td class="bold">${d.items}</td></tr>`)}<div style="width:12px"></div>${contactBlock(d)}</div>
<div class="small bold mt mb">OPEN ITEMS</div>
<table class="border"><thead><tr class="bg-gray border-b"><th style="width:15%">Doc #</th><th style="width:30%">Description</th><th class="right" style="width:14%">Amount</th><th class="right" style="width:12%">Paid</th><th class="right" style="width:14%">Outstanding</th><th class="right" style="width:10%">Age</th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="border-t bg-gray bold"><td colspan="4" class="right">NET OPEN BALANCE</td><td class="right" style="font-size:10pt">${fmtCurrency(cur,totalOpen)}</td><td></td></tr></tfoot></table>${memoSection}
<div class="box mt"><div class="small">${d.detail}</div></div>${totalOpen > 0 ? payBox(d, p) : ""}${legalFoot(d, p)}`;
}
function tDN(d: Document, p: EntityProfile): string {
  const extra = d.parentDoc ? `<tr><td class="small gray">Parent Doc</td><td class="bold">${d.parentDoc}</td></tr>` : "";
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, extra)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d)}<div class="box mt"><div class="small bold gray mb">SHIPPING DETAILS</div><div class="small" style="line-height:1.5">${d.detail}</div></div><div class="flex mt">${sigBox(p)}<div style="width:12px"></div><div class="sig-box" style="flex:1"><div class="sig-corner sig-tl"></div><div class="sig-corner sig-tr"></div><div class="sig-corner sig-bl"></div><div class="sig-corner sig-br"></div><div class="sig-label">Received by (recipient signature)</div></div></div>${pack(d, p)}`;
}
function tRN(d: Document, p: EntityProfile): string {
  const extra = d.parentDoc ? `<tr><td class="small gray">Original Doc</td><td class="bold">${d.parentDoc}</td></tr>` : "";
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, extra)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d)}<div class="box mt"><div class="small bold gray mb">RETURN DETAILS</div><div class="small" style="line-height:1.5">${d.detail}</div><div class="small gray mt">Condition upon return: ________________________________</div><div class="small gray mt">Reason: ________________________________</div></div><div class="flex mt">${sigBox(p)}<div style="width:12px"></div><div class="sig-box" style="flex:1"><div class="sig-corner sig-tl"></div><div class="sig-corner sig-tr"></div><div class="sig-corner sig-bl"></div><div class="sig-corner sig-br"></div><div class="sig-label">Returned by (signature)</div></div></div>`;
}
function tSS(d: Document, p: EntityProfile): string {
  const extra = d.parentDoc ? `<tr><td class="small gray">Parent Doc</td><td class="bold">${d.parentDoc}</td></tr>` : "";
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d, extra)}<div style="width:12px"></div>${contactBlock(d)}</div><div class="box mt"><div class="small bold gray mb">CARRIER & TRACKING</div><div class="small" style="line-height:1.5">${d.detail}</div></div>
<div class="box mt"><div class="small bold gray mb">PACKAGE DETAILS</div><table class="small"><tbody><tr><td class="gray" style="width:120px">Contents</td><td>${d.items}</td></tr><tr><td class="gray">Declared Value</td><td class="bold">${d.val}</td></tr><tr><td class="gray">Insurance</td><td>Included</td></tr></tbody></table></div>`;
}
/* Pickup Receipt — issued when a client drops off a piece for service.
   Both copies signed; the customer leaves with one (signed-paper
   liability flag set on the doc). */
function tPR(d: Document, p: EntityProfile): string {
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div>${contactBlock(d)}</div>${itemsTable(d)}<div class="box mt"><div class="small bold gray mb">SERVICE DETAILS</div><div class="small" style="line-height:1.5">${d.detail}</div><div class="small gray mt">Piece condition at drop-off: ________________________________</div><div class="small gray mt">Estimated turnaround: ________________________________</div><div class="small gray mt">Quote (if known): ________________________________</div></div><div class="flex mt">${sigBox(p)}<div style="width:12px"></div><div class="sig-box" style="flex:1"><div class="sig-corner sig-tl"></div><div class="sig-corner sig-tr"></div><div class="sig-corner sig-bl"></div><div class="sig-corner sig-br"></div><div class="sig-label">Dropped off by (customer signature)</div></div></div>`;
}
/* Write-Off — internal reports doc. Non-reversible.
   Carries reason code + reference to the originating reconciliation
   run + insurance-claim flag. */
function tWF(d: Document, p: EntityProfile): string {
  const REASON: Record<string, string> = {
    loss: "Loss / disappearance",
    theft: "Theft",
    damage: "Damage",
    destroyed: "Destroyed beyond repair",
    other: "Other",
  };
  const reason =
    REASON[(d as { writeOffReason?: string }).writeOffReason ?? "loss"] ??
    "Loss / disappearance";
  const recon = (d as { reconciliationRunId?: string }).reconciliationRunId;
  const insClaim = Boolean((d as { insuranceClaim?: boolean }).insuranceClaim);
  const lines = d.lineItems ?? [];
  const cur = (d.amountCurrency ?? "EUR") as "EUR" | "USD";
  const sym = currSym(cur);
  const writtenOff = d.amountNum ?? lines.reduce((s, l) => s + l.amount, 0);
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div><div class="contact-box" style="flex:1"><div class="small bold gray mb">INTERNAL</div><div class="small">${d.contact}</div></div></div>${itemsTable(d)}<div class="box mt"><div class="small bold gray mb">WRITE-OFF DETAILS</div><table class="small"><tbody><tr><td class="gray" style="width:160px">Reason code</td><td class="bold">${reason}</td></tr><tr><td class="gray">Reconciliation run</td><td class="bold">${recon ? recon : "— (ad-hoc, not from a run)"}</td></tr><tr><td class="gray">Insurance claim filed</td><td class="bold">${insClaim ? "Yes — see paired INS" : "No"}</td></tr><tr><td class="gray">Value written off</td><td class="bold" style="font-size:10pt">${fmtCurrency(cur,writtenOff)}</td></tr></tbody></table>${d.detail ? `<div class="small mt" style="line-height:1.5">${d.detail}</div>` : ""}<div class="small gray mt"><strong>Non-reversible.</strong> ${fmtCurrency(cur,writtenOff)} removed from the books for this entity. Items found later re-register as new stock with an audit link back to this write-off.</div></div><div class="flex mt">${sigBox(p)}</div>`;
}
/* Insurance Claim — narrative-heavy doc. Header + counterparty (insurer
   contact) + items (the lost stone) + INSURANCE CLAIM DETAILS block
   pulled from d.detail. Footer signature + claim status. Re-uses the
   tWF write-off layout for visual consistency — the legal/narrative
   blocks differ but the structural shape is identical. */
function tINS(d: Document, p: EntityProfile): string {
  return `${header(p, d.brand)}<div class="flex mt">${docBox(d)}<div style="width:12px"></div><div class="contact-box" style="flex:1"><div class="small bold gray mb">CLAIM AGAINST</div><div class="small">${d.contact}</div></div></div>${itemsTable(d)}<div class="box mt"><div class="small bold gray mb">INSURANCE CLAIM DETAILS</div><div class="small" style="line-height:1.5">${d.detail}</div><div class="small gray mt"><strong>Attachments:</strong> GIA cert · last PI · courier waybill · police report (if applicable). Settlement amount reverses inventory at insured value; the residual gap chains to a Write-Off (WF) after the insurer closes.</div></div><div class="flex mt">${sigBox(p)}</div>`;
}

/* ═══ Factory ═══ */

const TEMPLATES: Record<DocSubtype, (d: Document, p: EntityProfile) => string> = {
  SI: tSI, PF: tPF, PI: tPI, PS: tPS, BQ: tBQ, PO: tPO, SCN: tSCN,
  CO: tCO, CI: tCI, CN: tCN,
  /* SN retired 2026-05-06 — folded into tCO with optional memoExpiry. */
  WO: tWO, VR: tVR, ST: tST, DN: tDN, RN: tRN, SS: tSS,
  PR: tPR, WF: tWF, INS: tINS,
  /* CWR retired 2026-05-05 — folded into unified WO with clientProperty flag. */
};

/** Generate the full PDF HTML for any document type.
    Pass summaryOnly=true to get just the first section (bookkeeper copy). */
function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Deep-clone the document with EVERY string value HTML-escaped before the
    template renders it. Field-by-field escaping kept leaking new operator-text
    vectors (addresses, exchange-rate note, goods origin, more line-item text…);
    escaping the whole tree is the only complete fix. It is safe to escape
    everything because escaping only changes strings that contain `< > &`, and
    those characters never appear in the structured keys the templates look up
    by (entity / subtype / status / currency / ISO dates / ids) — so profile and
    template lookups are unaffected. The win: no user-typed field can carry a
    literal page-break div into the body, so the on-screen page split
    (buildPaperHtml) can never be forged into a fake sheet, and no pasted markup
    can alter the paper — in either the preview or the printed PDF. The template
    code emits the real `<div class="page-break"></div>` seams itself (from a
    constant, not from doc data), so they survive untouched. */
function deepEscapeStrings<T>(v: T): T {
  if (typeof v === "string") {
    // Only run the escape passes when there is actually something to escape.
    // A string with no < > & is returned byte-for-byte by escHtml anyway, so
    // skipping it is a provable no-op — this keeps the per-render cost low on
    // big base64 photo data-URIs (no special chars) WITHOUT a `data:`-prefix
    // bypass that a crafted field could ride through unescaped.
    return (/[<>&]/.test(v) ? escHtml(v) : v) as unknown as T;
  }
  if (Array.isArray(v)) return v.map((x) => deepEscapeStrings(x)) as unknown as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>)) {
      out[k] = deepEscapeStrings((v as Record<string, unknown>)[k]);
    }
    return out as T;
  }
  return v;
}
function escapePaperText(doc: Document): Document {
  return deepEscapeStrings(doc);
}

export function generatePDFHTML(doc: Document, summaryOnly = false): string {
  const profile = entityProfiles[doc.entity];
  if (!profile) return `<p>Unknown entity: ${doc.entity}</p>`;
  const fn = TEMPLATES[doc.subtype];
  if (!fn) return `<p>No template for type: ${doc.subtype}</p>`;
  /* Resolve the recipient locale BEFORE the template renders, set it as
     module state, then clear after. Templates + helpers read this via
     `fmtNum`/`fmtCarats`/`fmtCurrency` without needing the locale
     threaded through every call site. Synchronous render only — safe
     because PDF HTML is built top-to-bottom in one tick. */
  const recipientCountry = doc.billingAddress?.country ?? doc.shippingAddress?.country;
  const locale = resolvePdfLocale(recipientCountry);
  setPdfRenderLocale(locale);
  try {
    let html = fn(escapePaperText(doc), profile);
    if (summaryOnly) {
      const idx = html.indexOf(PAGE_BREAK_HTML);
      if (idx > 0) html = html.substring(0, idx);
    }
    return html;
  } finally {
    setPdfRenderLocale(null);
  }
}

/** Get a human-readable title for the PDF download. */
export function getPDFTitle(doc: Document): string {
  return `${doc.subtype}_${doc.doc}`;
}

/* ═══ Standalone print templates — Certificate, Packing Slip, Shipping Label ═══
   These are NOT tied to the DocSubtype system. They are invoked directly
   from stone detail views, shipment prep screens, and logistics actions.
   Each returns a self-contained HTML string styled for print. */

/* ─── Types for standalone templates ─── */

export type CertificateStone = {
  /** Internal stone ID (e.g., "BR-2441") */
  stoneId: string;
  caratWeight: number;
  shape: string;
  color: string;
  clarity: string;
  cut?: string;
  fluorescence?: string;
  measurements?: string;
  lab?: string;
  reportNo?: string;
  /** Entity key — determines company branding */
  entity: "br" | "oj" | "gd";
  /** Optional certificate number override; auto-generated if omitted */
  certificateNo?: string;
};

export type PackingSlipItem = {
  description: string;
  quantity: number;
  /** Declared value per unit (for customs) */
  declaredValue: number;
  currency: "EUR" | "USD";
};

export type PackingSlipParams = {
  /** Parent document (invoice/consignment) */
  doc: Document;
  items: PackingSlipItem[];
  /** Handling instructions override */
  handlingInstructions?: string;
  /** Shipper reference (e.g., carrier booking ID) */
  shipperRef?: string;
  /** Insurance included? */
  insured?: boolean;
};

export type ShippingLabelParams = {
  to: {
    company: string;
    name?: string;
    street: string;
    city: string;
    postcode: string;
    country: string;
    phone?: string;
  };
  from: {
    company: string;
    street: string;
    city: string;
    postcode: string;
    country: string;
    phone?: string;
  };
  /** Weight in grams */
  weightGrams?: number;
  /** Dimensions "L x W x H" in mm */
  dimensions?: string;
  /** Real shipper reference (printed as "Ref:" when supplied). */
  shipperRef?: string;
  /** Real carrier barcode / tracking value. Rendered ONLY when supplied —
      the label never prints placeholder bars (honesty fix 2026-06-12). */
  barcodeValue?: string;
};

/* ─── 1. Diamond Certificate ─── */

/** Generate a printable diamond certificate HTML.
    Branded per entity (SampleTradingCo / SampleJewelryCo / SampleRetailCo). */
export function generateCertificateHTML(stone: CertificateStone): string {
  const profile = entityProfiles[stone.entity];
  if (!profile) return `<p>Unknown entity: ${stone.entity}</p>`;

  const certNo = stone.certificateNo ?? `CERT-${stone.stoneId}-${Date.now().toString(36).toUpperCase()}`;
  const dateStr = new Date(`${localTodayISO()}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: BOOKS_TZ, year: "numeric", month: "long", day: "numeric" });

  return `
<div style="border:2pt solid #1f2937;padding:28px;max-width:700px;margin:0 auto;">
  <!-- Header -->
  <div style="text-align:center;border-bottom:1pt solid #d1d5db;padding-bottom:14px;margin-bottom:18px;">
    <h1 style="font-size:18pt;margin:0 0 2px 0;letter-spacing:1px;">${profile.companyName}\u2122</h1>
    <div style="font-size:7pt;color:#6b7280;text-transform:uppercase;letter-spacing:2px;">Diamond Grading Certificate</div>
  </div>

  <!-- Certificate info -->
  <div style="display:flex;justify-content:space-between;margin-bottom:18px;">
    <div>
      <div class="small gray">Certificate Number</div>
      <div class="bold" style="font-size:10pt;font-family:'Courier New',monospace;">${certNo}</div>
    </div>
    <div style="text-align:right;">
      <div class="small gray">Date of Issue</div>
      <div>${dateStr}</div>
    </div>
  </div>

  <!-- Stone details table -->
  <table class="border" style="margin-bottom:18px;">
    <thead><tr class="bg-gray border-b">
      <th colspan="4" style="text-align:center;font-size:8pt;padding:6px;">DIAMOND SPECIFICATIONS</th>
    </tr></thead>
    <tbody>
      <tr class="border-b">
        <td class="small gray" style="width:25%">Stone ID</td>
        <td class="bold mono" style="width:25%">${stone.stoneId}</td>
        <td class="small gray" style="width:25%">Carat Weight</td>
        <td class="bold" style="width:25%">${fmtCarats(stone.caratWeight)} ct</td>
      </tr>
      <tr class="border-b">
        <td class="small gray">Shape &amp; Cut</td>
        <td class="bold">${stone.shape}</td>
        <td class="small gray">Color Grade</td>
        <td class="bold">${stone.color}</td>
      </tr>
      <tr class="border-b">
        <td class="small gray">Clarity Grade</td>
        <td class="bold">${stone.clarity}</td>
        <td class="small gray">Cut Grade</td>
        <td class="bold">${stone.cut ?? "\u2014"}</td>
      </tr>
      <tr class="border-b">
        <td class="small gray">Fluorescence</td>
        <td>${stone.fluorescence ?? "None"}</td>
        <td class="small gray">Measurements</td>
        <td class="mono small">${stone.measurements ?? "\u2014"}</td>
      </tr>
      ${stone.lab || stone.reportNo ? `<tr class="border-b bg-gray">
        <td class="small gray">Lab Report</td>
        <td class="bold">${stone.lab ?? "\u2014"}</td>
        <td class="small gray">Report Number</td>
        <td class="bold mono">${stone.reportNo ?? "\u2014"}</td>
      </tr>` : ""}
    </tbody>
  </table>

  <!-- QR code placeholder -->
  <div style="display:flex;align-items:flex-start;gap:18px;margin-bottom:18px;">
    <div style="width:80px;height:80px;border:1pt solid #d1d5db;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
      <div style="font-size:6pt;color:#9ca3af;text-align:center;">QR CODE<br/>VERIFY</div>
    </div>
    <div style="flex:1;">
      <div class="xsmall gray" style="line-height:1.4;">
        This certificate confirms that the above diamond has been examined and graded by ${profile.fullLegalName}
        in accordance with international gemological standards. Verify authenticity by scanning the QR code
        or contacting ${profile.email}.
      </div>
    </div>
  </div>

  <!-- Signature -->
  <div style="display:flex;gap:18px;margin-bottom:14px;">
    <div class="sig-box" style="width:45%;height:70px;">
      <div class="sig-corner sig-tl"></div><div class="sig-corner sig-tr"></div>
      <div class="sig-corner sig-bl"></div><div class="sig-corner sig-br"></div>
      <div class="sig-label">${profile.signatureLabel}</div>
    </div>
    <div style="flex:1;display:flex;align-items:flex-end;">
      <div class="xsmall gray">Date: ${dateStr}</div>
    </div>
  </div>

  <!-- Footer -->
  <div style="border-top:1pt solid #d1d5db;padding-top:8px;">
    <div class="xsmall gray" style="text-align:center;">
      ${profile.fullLegalName} \u00B7 ${profile.address.street}, ${profile.address.postcode} ${profile.address.city}, ${profile.address.country}
      \u00B7 VAT: ${profile.vatNumber}
      ${profile.diamondLicense ? `\u00B7 License: ${profile.diamondLicense}` : ""}
      \u00B7 ${profile.phone} \u00B7 ${profile.email}
    </div>
  </div>
</div>`;
}

/* ─── 2. Packing Slip ─── */

/** Generate a packing slip HTML for shipment preparation.
    Shows from/to addresses, item list with declared values, and handling instructions. */
export function generatePackingSlipHTML({ doc, items, handlingInstructions, shipperRef, insured = true }: PackingSlipParams): string {
  const profile = entityProfiles[doc.entity];
  if (!profile) return `<p>Unknown entity: ${doc.entity}</p>`;
  /* Same recipient-locale set as generatePDFHTML so packing slip numbers
     respect the recipient's locale (set here too because callers may go
     direct to this function for label-only renders). */
  const recipientCountry = doc.billingAddress?.country ?? doc.shippingAddress?.country;
  setPdfRenderLocale(resolvePdfLocale(recipientCountry));

  const date = doc.dateISO ? fmtPDFDate(doc.dateISO) : doc.date;
  const cur = doc.amountCurrency ?? profile.defaultCurrency;
  const sym = currSym(cur);
  /* Escape all attacker-influenceable free text (contact/company/address/
     line-item/handling/ref can carry markup pasted via a self-book link or a
     WhatsApp display name). Static app strings (entity profile, doc number,
     numbers, dates) are left untouched. Uses the shared @/lib/htmlEscape. */
  const handling = escapeHtml(handlingInstructions ?? "FRAGILE \u2014 LOOSE DIAMONDS");
  const ref = escapeHtml(shipperRef ?? doc.doc);

  const itemRows = items.map((item, i) =>
    `<tr class="border-b">
      <td class="center">${i + 1}</td>
      <td>${escapeHtml(item.description)}</td>
      <td class="center">${item.quantity}</td>
      <td class="right">${currSym(item.currency)}${fmtNum(item.declaredValue)}</td>
      <td class="right bold">${currSym(item.currency)}${fmtNum(item.declaredValue * item.quantity)}</td>
    </tr>`
  ).join("");

  const totalDeclared = items.reduce((s, item) => s + item.declaredValue * item.quantity, 0);

  const shipAddr = doc.shippingAddress ?? doc.billingAddress;

  return `
${header(profile, doc.brand)}
<div class="center small gray mb">PACKING SLIP</div>

<!-- Reference box -->
<div class="flex mt">
  <div class="box" style="width:30%">
    <h2>PACKING SLIP</h2>
    <table><tbody>
      <tr><td class="small gray">Reference</td><td class="bold">${doc.doc}</td></tr>
      <tr><td class="small gray">Date</td><td>${date}</td></tr>
      <tr><td class="small gray">Shipper Ref</td><td class="mono">${ref}</td></tr>
    </tbody></table>
  </div>
  <div style="width:12px"></div>

  <!-- Address blocks -->
  <div class="box" style="flex:1"><div class="flex">
    <div class="flex-1">
      <div class="small gray bold" style="margin-bottom:4px">FROM</div>
      <div class="bold">${profile.companyName}</div>
      <div class="small">${profile.address.street}</div>
      <div class="small">${profile.address.postcode} ${profile.address.city}, ${profile.address.country}</div>
      <div class="small">Tel: ${profile.phone}</div>
      <div class="small">${profile.email}</div>
    </div>
    <div class="flex-1">
      <div class="small gray bold" style="margin-bottom:4px">TO</div>
      <div class="bold">${escapeHtml(doc.contact)}</div>
      ${shipAddr ? `
        <div class="small">${escapeHtml(shipAddr.street)}</div>
        <div class="small">${escapeHtml(shipAddr.postcode)} ${escapeHtml(shipAddr.city)}, ${escapeHtml(shipAddr.country)}</div>
        ${shipAddr.phone ? `<div class="small">Tel: ${escapeHtml(shipAddr.phone)}</div>` : ""}
        ${shipAddr.email ? `<div class="small">${escapeHtml(shipAddr.email)}</div>` : ""}
      ` : ""}
    </div>
  </div></div>
</div>

<!-- Items table -->
<table class="border mt mb">
  <thead><tr class="bg-gray border-b">
    <th class="center" style="width:5%">#</th>
    <th>Description</th>
    <th class="center" style="width:8%">Qty</th>
    <th class="right" style="width:15%">Unit Value</th>
    <th class="right" style="width:18%">Total Value</th>
  </tr></thead>
  <tbody>${itemRows}</tbody>
  <tfoot>
    <tr class="border-t bg-gray">
      <td colspan="4" class="right bold">DECLARED VALUE FOR CUSTOMS</td>
      <td class="right bold" style="font-size:10pt">${fmtCurrency(cur,totalDeclared)}</td>
    </tr>
  </tfoot>
</table>

<!-- Insurance + handling -->
<div class="flex mt">
  <div class="box" style="flex:1">
    <div class="small bold gray mb">INSURANCE &amp; DECLARED VALUE</div>
    <table class="small"><tbody>
      <tr><td class="gray" style="width:120px">Declared Value</td><td class="bold">${fmtCurrency(cur,totalDeclared)}</td></tr>
      <tr><td class="gray">Insurance</td><td class="bold">${insured ? "Included" : "Not included"}</td></tr>
      <tr><td class="gray">Shipper Reference</td><td class="mono">${ref}</td></tr>
      <tr><td class="gray">Tracking</td><td class="mono" style="color:#9ca3af;">________________</td></tr>
    </tbody></table>
  </div>
  <div style="width:12px"></div>
  <div class="box" style="flex:1;background:#fef3c7;border-color:#f59e0b;">
    <div class="small bold" style="color:#92400e;margin-bottom:4px;">HANDLING INSTRUCTIONS</div>
    <div style="font-size:11pt;font-weight:700;color:#92400e;text-align:center;padding:8px 0;">${handling}</div>
    <div class="xsmall" style="color:#92400e;text-align:center;">Handle with extreme care. Do not expose to impact or vibration.</div>
  </div>
</div>

<!-- Footer -->
<div class="border mt" style="padding:8px">
  <div class="xsmall gray" style="text-align:center;">
    ${profile.fullLegalName} \u00B7 ${profile.address.street}, ${profile.address.postcode} ${profile.address.city}, ${profile.address.country}
    \u00B7 VAT: ${profile.vatNumber} \u00B7 ${profile.phone} \u00B7 ${profile.email}
  </div>
</div>`;
}

/* ─── 3. Shipping Label ─── */

/** Generate a shipping label HTML (100x150mm label format).
    ANONYMOUS outer label (locked 2026-06-12, documents-consolidation-
    program.md step 1): large TO address, small FROM address — and
    nothing that advertises the contents. No brand name and no "insured
    valuables" banner (diamond-trade practice is unmarked parcels —
    branding lives on the papers INSIDE the box), and no fake barcode:
    the tracking block renders ONLY when a real value is supplied. */
export function generateShippingLabelHTML(params: ShippingLabelParams): string {
  const { to, from, weightGrams, dimensions, shipperRef, barcodeValue } = params;
  /* Same recipient-locale set as generatePDFHTML \u2014 the label is read by
     the recipient, so the weight decimal follows their locale. Resolved
     from the TO country. */
  setPdfRenderLocale(resolvePdfLocale(to.country));
  // Reset the module locale after building (try/finally like generatePDFHTML)
  // so later standalone templates don't inherit this label's recipient locale.
  // (Codex ship-gate P2, 2026-06-03.)
  try {
  const weightStr = weightGrams ? `${fmtNum(weightGrams / 1000, 2)} kg` : "\u2014";

  return `
<div style="width:100mm;height:150mm;border:1pt solid #1f2937;padding:6mm;box-sizing:border-box;font-family:Helvetica,Arial,sans-serif;position:relative;page-break-inside:avoid;">
  <!-- Anonymous outer label: no brand header, no contents hint. -->
  <!-- TO address (large) -->
  <div style="margin-bottom:4mm;">
    <div style="font-size:6pt;color:#6b7280;text-transform:uppercase;letter-spacing:1px;margin-bottom:2mm;">DELIVER TO</div>
    <div style="font-size:14pt;font-weight:700;line-height:1.3;">${escapeHtml(to.company)}</div>
    ${to.name ? `<div style="font-size:10pt;font-weight:600;">${escapeHtml(to.name)}</div>` : ""}
    <div style="font-size:10pt;line-height:1.4;">${escapeHtml(to.street)}</div>
    <div style="font-size:10pt;font-weight:700;">${escapeHtml(to.postcode)} ${escapeHtml(to.city)}</div>
    <div style="font-size:10pt;font-weight:700;text-transform:uppercase;">${escapeHtml(to.country)}</div>
    ${to.phone ? `<div style="font-size:8pt;color:#6b7280;margin-top:1mm;">Tel: ${escapeHtml(to.phone)}</div>` : ""}
  </div>

  <!-- Divider -->
  <div style="border-top:1pt dashed #d1d5db;margin-bottom:3mm;"></div>

  <!-- FROM address (small) -->
  <div style="margin-bottom:3mm;">
    <div style="font-size:6pt;color:#6b7280;text-transform:uppercase;letter-spacing:1px;margin-bottom:1mm;">FROM</div>
    <div style="font-size:7pt;line-height:1.3;">
      <span style="font-weight:600;">${from.company}</span><br/>
      ${from.street}, ${from.postcode} ${from.city}, ${from.country}
      ${from.phone ? `<br/>Tel: ${from.phone}` : ""}
    </div>
  </div>

  ${
    /* Tracking / reference block \u2014 honest-only. A real barcode value
       prints large; a shipper reference prints as a labelled mono line.
       Neither supplied \u2192 no block at all (no placeholder bars, no fake
       "TRACKING NUMBER" text). */
    barcodeValue
      ? `<div style="border:1pt solid #d1d5db;padding:3mm;text-align:center;margin-bottom:3mm;">
    <div style="font-family:'Courier New',monospace;font-size:14pt;letter-spacing:3px;${shipperRef ? "margin-bottom:1mm;" : ""}">${escapeHtml(barcodeValue)}</div>
    ${shipperRef ? `<div style="font-size:7pt;font-family:'Courier New',monospace;color:#6b7280;">Ref: ${escapeHtml(shipperRef)}</div>` : ""}
  </div>`
      : shipperRef
        ? `<div style="font-size:7pt;color:#6b7280;margin-bottom:3mm;">Ref: <span style="font-family:'Courier New',monospace;">${escapeHtml(shipperRef)}</span></div>`
        : ""
  }
  <!-- Weight + dimensions -->
  <div style="display:flex;justify-content:space-between;font-size:7pt;">
    <div><span style="color:#6b7280;">Weight:</span> <span style="font-weight:600;">${weightStr}</span></div>
    <div><span style="color:#6b7280;">Dimensions:</span> <span style="font-weight:600;">${escapeHtml(dimensions ?? "\u2014")}</span></div>
  </div>
</div>`;
  } finally {
    setPdfRenderLocale(null);
  }
}

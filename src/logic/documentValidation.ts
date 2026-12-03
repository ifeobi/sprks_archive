"use client";

/* ═══ documentCommitErrors — single source of truth for "can this
   document be committed?" ═══

   Before this existed the rules lived inline in DocumentBuilder's
   `commitErrors` memo and NOTHING else enforced them. The Documents
   convenience paths (Convert to invoice / Issue credit note / Convert
   to PI / Convert to sale) called createDocument / createDraft +
   commit directly and bypassed every check — an SI with no
   counterparty or a CN with no parent could go straight onto the
   books. The draft-commit chokepoint and those shortcuts now all run
   this, so the gate can't be walked around.

   Also folds in the period lock: posting into a closed fiscal period
   is blocked here (was display-only chips before — `computePeriodState`
   coloured the row but nothing stopped the commit). */

import type { CreditNoteVatAnchor, DocSubtype, DocEntity, DocumentLineItem } from "@/data/documents";
import { isDocPeriodLocked } from "@/data/locked-periods";
import { isBookingSubtype } from "@/logic/documents/commitSignal";
import { maxCreditStoneSupply, vatTreatmentUnresolved } from "@/logic/documents/creditNoteVat";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";

export type CommitCandidate = {
  subtype: DocSubtype;
  entity: DocEntity;
  contact?: string;
  /** The contact RECORD behind the name — the numeric legacy id the picker
      hands over, or a uuid from a surface that works in those. A booking
      document needs this, not just the words (see the rule below). */
  contactId?: number | string;
  counterpartyUuid?: string;
  /** OUR OWN OTHER COMPANY as the counterparty. An intercompany transfer,
      a fulfillment pair and a paired consignment all know exactly who the
      other side is — it is an entity in the register, not a person in the
      contact list — so naming it satisfies this rule as fully as a contact
      id does. What stays refused is a typed NAME with nothing behind it. */
  counterpartyEntity?: DocEntity;
  lineItems?: DocumentLineItem[];
  vatRegime?: string;
  marginBasis?: number;
  /** The Belgian jewelry split's declared stone-supply portion — checked
      against the anchor below on a credit note. */
  stoneSupplySubtotal?: number;
  /** CREDIT NOTES: the parent invoice this reverses, as the ratio needs it.
      See Document.creditVatAnchor. */
  creditVatAnchor?: CreditNoteVatAnchor;
  dueDate?: string;
  parentDoc?: string;
  memoExpiry?: string;
  note?: string;
  dateISO?: string;
  consolidationId?: string;
  /** Set by a creation path with no parent document to inherit VAT from —
      see Document.vatUnresolved. Blocks the commit until a regime is chosen. */
  vatUnresolved?: boolean;
};

/* Fail-closed stamp for "we could not verify this draft's consolidation link"
   (network / RLS / query error while syncing the server-authoritative link).
   It is deliberately NOT a real shipment id: it blocks the solo commit — an
   unverified draft must never be sent on its own — while the message below
   tells the operator the truth rather than pointing at a shipment that does
   not exist. Defined here, next to the rule that reads it, so the producer
   (MovementConsumer's link sync) and this consumer can never drift apart. */
export const CONSOLIDATION_LINK_UNVERIFIED = "CS-LINK-UNVERIFIED";

const NO_LINE_OK: DocSubtype[] = ["ST", "WF", "VR"];
const NEEDS_POSITIVE_TOTAL: DocSubtype[] = ["SI", "PI", "PF", "BQ", "PO", "CO", "PS"];
/* Subtypes that actually post into the ledger for their period — only
   these are blocked by a closed period. Statements / valuations /
   quotes / orders / shipping notes don't post, so generating one that
   references a closed month is fine. CN/SCN are the correction path
   and are dated in an open period, so they're never blocked here. */
const POSTS_TO_LEDGER: DocSubtype[] = ["SI", "PF", "PI", "PS", "CO", "CI", "WF"];

/** The one refusal a caller may recognise by identity rather than by
    sniffing its words — a system creator that builds its own paper needs to
    tell the operator WHICH fact is missing on ITS surface, not send them to
    a contact list that surface never shows. */
export const NEEDS_COUNTERPARTY_RECORD =
  "Pick the counterparty from the contact list — a typed name isn't enough on a document that books money.";

/** Does this candidate name a real contact RECORD, not just a string? A
    zero id is not an id — it is the shape a missing number takes. */
function hasCounterpartyRecord(d: CommitCandidate): boolean {
  /* Our own other company IS a record — see counterpartyEntity. */
  if (typeof d.counterpartyEntity === "string" && d.counterpartyEntity.trim() !== "") return true;
  if (typeof d.counterpartyUuid === "string" && d.counterpartyUuid.trim() !== "") return true;
  const raw = d.contactId;
  if (typeof raw === "number") return Number.isFinite(raw) && raw !== 0;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (s === "" || s === "0") return false;
    return true;
  }
  return false;
}

/** Money inside a refusal message: cents only when there are cents, and no
    currency symbol (the document's own currency is on screen next to it).

    IN THE READER'S OWN FORMAT. `String()` and `toFixed()` are always
    period-decimal and never group, so a Belgian desk — whose every other
    figure in this app reads "12.500,00" — was told to lower a value to
    "12500.5" in the one place the app is refusing to do something. A number
    punctuated the wrong way in a refusal is a number the operator has to stop
    and decode, in exactly the moment they are already blocked. */
function plainMoney(n: number): string {
  const cents = Math.round(n * 100) / 100;
  return formatNumber(cents, {
    decimals: Number.isInteger(cents) ? 0 : 2,
    locale: readLocaleFromStorage(),
  });
}

export function documentCommitErrors(d: CommitCandidate): string[] {
  const errs: string[] = [];
  const lines = d.lineItems ?? [];
  const subtotal = lines.reduce((s, li) => s + (li.amount ?? 0), 0);
  const regime = d.vatRegime ?? "standard";

  /* Link-not-move safety rule (2026-07-24): a draft gathering in a
     consolidation can never be sent on its own — only the shipment's Release
     mints the one outgoing doc. This is what closes the double-invoice hole. */
  if (d.consolidationId) {
    /* The link-sync marker is NOT a real shipment id — it's the fail-closed
       stamp written when we could not confirm with the server whether this
       draft belongs to a consolidation (network / RLS / query error). Blocking
       is correct (an unverified draft must never be sent solo), but naming a
       shipment that doesn't exist sends the operator hunting for it on the
       Consolidation tab. Say what actually happened instead. */
    errs.push(
      d.consolidationId === CONSOLIDATION_LINK_UNVERIFIED
        ? "We couldn't confirm whether this draft is part of a shipment, so sending it on its own is blocked until we can. Reload — if it clears, send as normal; if it stays, it belongs to a shipment and goes out with that one."
        : `This draft is gathering in consolidation ${d.consolidationId} — it can't be sent on its own. Release the shipment from Movements → Consolidation to make the one final invoice.`,
    );
  }

  if (!d.contact || !d.contact.trim()) errs.push("Pick a counterparty.");
  else if (isBookingSubtype(d.subtype) && !hasCounterpartyRecord(d)) {
    /* A NAME IS NOT A COUNTERPARTY on a document that books money.

       Measured on dev: 1 of 369 live documents carries a counterparty id,
       while 365 carry a typed name — so "who is this with?" was answerable
       by a human reading the paper and by nothing else. Nothing could chase
       it, reconcile it, score the payment behind it, or — the reason this
       rule lands now — prove that a purchase and a sale were with two
       different houses.

       This is a COMMIT-time rule, and only for the subtypes that book:
       every existing document keeps its name and stays exactly as it is
       (there is no back-fill and no NOT NULL behind this — a legacy row is
       not retro-broken). What it stops is a new one going on the books with
       a counterparty nobody can look up. */
    errs.push(NEEDS_COUNTERPARTY_RECORD);
  }

  if (lines.length === 0 && !NO_LINE_OK.includes(d.subtype)) {
    errs.push("Add at least one line item.");
  }

  if (NEEDS_POSITIVE_TOTAL.includes(d.subtype) && subtotal <= 0) {
    errs.push("Subtotal must be greater than zero.");
  }

  /* VAT treatment not decided → the document cannot post. This is the ONE path
     where a blank regime is not "standard": the draft was created with no
     parent invoice to inherit from (the consolidation short-count supplier
     credit), so the entity default would be a guess at the supplier's VAT
     status — and the VAT reclassification leg turns that guess into a real GL
     row reclaiming tax that may never have been charged. Blocking is the honest
     answer; every other draft is untouched and keeps today's default-fill. */
  if (vatTreatmentUnresolved(d)) {
    errs.push(
      "Set the VAT treatment before posting — there's no source invoice to copy it from. In the money section, use Charge VAT to pick the regime and rate (turning it on and then off records no VAT).",
    );
  }

  /* A negative weight is never a real line, and it does real damage: the
     free-carat gate sums the document's asks per parcel, so a −2 ct line
     CANCELLED 2 ct of demand and let a +12 ct line through against 10 ct free
     — the parcel then moved the 10 it had while the invoice billed 12 (review
     round 2, 2026-07-26). The aggregation floors each line at zero as its own
     safety net; this is the rule the operator actually sees. Returns go back
     through a credit note, which restores stock properly, not through a
     negative line on an outbound document. */
  for (const li of lines) {
    if (typeof li.caratWeight === "number" && li.caratWeight < 0) {
      const named = li.description?.trim() ? ` (${li.description.trim()})` : "";
      errs.push(`Line ${li.lineNo}${named}: carats can't be negative. Use a credit note to return goods.`);
    }
  }

  if (regime === "margin") {
    if (!d.marginBasis || d.marginBasis <= 0) {
      errs.push("Margin scheme: enter the cost basis.");
    } else if (d.marginBasis > subtotal) {
      errs.push("Margin scheme: cost basis can't exceed the sale price.");
    }
  }

  /* A CREDIT NOTE may not declare MORE stone supply than the slice of the
     invoice it is actually reversing. The base is what Belgian jewelry VAT is
     charged on (Art. 44 §1 WBTW — fabrication is exempt), so an over-declared
     base on a partial credit reverses output VAT that was never charged: a
     real GL row (Dr VAT-payable / Cr Sales) claiming money back from the tax
     authority. The draft money sync re-scales this automatically whenever the
     lines move, so the only ways to reach this gate are a hand-typed figure
     and a document edited by a path that never ran the sync — exactly the two
     the sync alone cannot cover. Under-declaring is NOT blocked: it credits
     the customer less VAT than they paid, which is wrong for them but invents
     nothing against the state, and can be a deliberate operator call. */
  const maxStoneSupply = maxCreditStoneSupply(d);
  if (
    maxStoneSupply != null &&
    d.stoneSupplySubtotal != null &&
    d.stoneSupplySubtotal - maxStoneSupply > 0.01
  ) {
    errs.push(
      `Stone supply is higher than this credit note can reverse. It credits ${plainMoney(subtotal)} of an invoice of ${plainMoney(d.creditVatAnchor?.parentSubtotal ?? 0)}, so at most ${plainMoney(maxStoneSupply)} of it is stone supply — the rest is VAT-exempt fabrication. Lower the stone supply to ${plainMoney(maxStoneSupply)}.`,
    );
  }

  switch (d.subtype) {
    case "PO":
      if (!d.dueDate) errs.push("Purchase order needs a delivery date.");
      break;
    case "CN":
      if (!d.parentDoc) errs.push("Credit note needs the parent sales invoice (the SI being reversed).");
      break;
    case "SCN":
      if (!d.parentDoc) errs.push("Supplier credit note needs the parent self-billed PI (the PI being reversed).");
      break;
    case "CO":
      /* Memo expiry is OPTIONAL (Ben 2026-07-18): a CO with a date is a
         short-term memo (prints the ON APPROVAL banner, return-by shown);
         without one it commits as an OPEN-ENDED consignment — the
         long-term state statements list as "open". Requiring the date made
         that state unreachable. */
      break;
    case "PF":
    case "BQ":
      if (!d.dueDate) errs.push(`${d.subtype === "PF" ? "Pro forma" : "Buy quote"} needs a valid-until date.`);
      break;
    case "WO":
      if (!d.dueDate) errs.push("Work order needs a return-by date.");
      break;
    case "WF":
      if (!d.note?.trim()) errs.push("Write-off needs a reason in the notes.");
      break;
    case "VR":
      if (subtotal <= 0) errs.push("Valuation report needs at least one valued line.");
      break;
  }

  /* A ledger-posting doc needs a real date BEFORE the period check — report the
     missing date as itself, not as a misleading "period closed" (which fires
     because a dateless doc now fails the closed-period gate closed). */
  if (POSTS_TO_LEDGER.includes(d.subtype)) {
    if (!d.dateISO) {
      errs.push("Enter a document date before posting.");
    } else if (isDocPeriodLocked({ entity: d.entity, dateISO: d.dateISO })) {
      errs.push(
        "This fiscal period is closed — it can't take new postings. Issue a Credit Note to correct it instead.",
      );
    }
  }

  return errs;
}

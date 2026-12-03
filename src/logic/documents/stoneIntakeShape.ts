/* ═══ Does this intake line stock a loose stone? — ONE answer, two callers ═══

   `commitDraft` decides whether an inbound line MINTS a single stone. The
   void's stock reversal has to ask the mirror-image question: would this line
   have minted one? Before this module the mint test lived inline inside
   commitDraft as a wall of regex + conjunctions, so the void could only guess
   — and its guess was "nothing", which is how a legacy intake document (lines
   from before `mintedStoneId` existed) produced ZERO expected actions and let
   an empty, unhydrated browser clear the document's stock claim having
   restored nothing at all.

   So the predicate lives here, exported, and commitDraft calls it. Forking it
   would have been the whole bug again in slow motion: the day the two copies
   disagree is the day a void either abandons real stock or blocks forever on
   stock that was never minted.

   PURE. No React, no stores, no side effects — importable from either graph. */

import type { DocumentLineItem } from "@/data/documents";

/** Stone facts parsed out of a free-text line description.
 *  Historically these lines are typed by hand ("GIA [1234567] 1.51 RBC G VS1"),
 *  so the description is real evidence, not decoration. */
export type StoneDescriptionHints = {
  /** Grading lab named in the text. */
  dLab?: string;
  /** Report number — bracketed form first, then a bare 7-10 digit run. */
  dRep?: string;
  /** Shape code. */
  dShape?: string;
  /** Carat weight. */
  dCt?: number;
  /** Clarity grade. */
  dClar?: string;
  /** Colour grade D-N, read after bracketed segments are stripped. */
  dColor?: string;
};

/** Parse the stone hints out of one line description. Extracted verbatim from
    commitDraft's intake block — every regex is unchanged, including the order
    of the two report-number alternatives and the bracket-stripping before the
    colour probe. */
export function parseStoneDescriptionHints(description: string): StoneDescriptionHints {
  const desc = description ?? "";
  const dCt = (() => {
    const m = /\b(\d{1,3})[.,](\d{1,2})\b/.exec(desc);
    return m ? Number(`${m[1]}.${m[2]}`) : undefined;
  })();
  return {
    dLab: /\b(GIA|IGI|HRD|GCAL|AGS|SSEF|GUBELIN|AGL)\b/i.exec(desc)?.[1]?.toUpperCase(),
    dRep: /\[([A-Za-z0-9-]{4,})\]/.exec(desc)?.[1] ?? /\b(\d{7,10})\b/.exec(desc)?.[1],
    dShape: /\b(RBC|OVL|OV|EM|CUS|CU|PS|PB|RA|AS|MQ|MAR|PEA|PR|HS|BR|SQ-EM)\b/.exec(desc)?.[1],
    dCt,
    dClar: /\b(FL|IF|VVS1|VVS2|VS1|VS2|SI1|SI2|SI3|I1|I2|I3)\b/.exec(desc)?.[1],
    dColor: /(?:^|\s)([D-N])(?=\s)/.exec(desc.replace(/\[[^\]]*\]/g, ""))?.[1],
  };
}

/** Is this inbound line shaped like a loose single stone arriving?
 *
 *  Deliberately narrow. It excludes every line that already names an existing
 *  object (a single, a parcel, a sub-parcel, a gem), every coloured-gem line
 *  (a received sapphire once minted as a DIAMOND single), every jewellery /
 *  raw-metal line, and any quantity above one. What is left has to carry
 *  STRONG evidence: a report number, a real carat weight, or a lab/shape/
 *  clarity signal backed by a report-or-carat — "Invoice 12345678" used to
 *  mint a fabricated stone off the bare number alone. Parcel/melee/lot wording
 *  disqualifies outright.
 *
 *  Caller supplies the parsed hints so commitDraft, which needs `dColor` for
 *  the stone it mints, parses the description exactly once. */
export function isStoneShapedIntakeLine(
  line: DocumentLineItem,
  hints: StoneDescriptionHints,
): boolean {
  const desc = line.description ?? "";
  return (
    !line.draftStoneId &&
    !line.singleId &&
    !line.parcelId &&
    !line.subParcelId &&
    !line.gemSingleId &&
    /* Colored-gem lines (species/report set, not yet in stock) must stay on
       the Gems path — without this a received sapphire minted as a DIAMOND
       single (Codex P2, 2026-07-02). */
    !line.gemSpecies &&
    !line.gemReportNo &&
    !line.jewelryType &&
    !line.metalType &&
    (line.quantity == null || line.quantity <= 1) &&
    /* Parsed-only evidence must be STRONG: a stone-ish signal (lab / shape /
       clarity) AND a cert-or-carat. dRep alone let "Invoice 12345678" mint a
       fabricated stone (Codex P2, 2026-07-02). */
    (!!line.reportNo ||
      (line.caratWeight ?? 0) > 0 ||
      ((!!hints.dLab || !!hints.dShape || !!hints.dClar) &&
        (!!hints.dRep || (hints.dCt ?? 0) > 0))) &&
    !/\b\d+\s*pcs\b|\bparcel\b|\bmelee\b|\blot\b/i.test(desc)
  );
}

/** THE MINT TEST, whole: would committing this inbound line stock a stone?
 *
 *  `draftStoneId` is the explicit path (the line already points at a stone the
 *  draft promised to create); the shape predicate is the inferred one. Note
 *  they are mutually exclusive by construction — the predicate refuses a line
 *  carrying draftStoneId — so this is the union, exactly as commitDraft reads
 *  it: `line.draftStoneId || stoneShapedIntake`.
 *
 *  Says nothing about whether the mint ALREADY happened; `line.mintedStoneId`
 *  is that answer, and every caller checks it separately. */
export function intakeLineMintsStone(line: DocumentLineItem): boolean {
  if (line.draftStoneId) return true;
  return isStoneShapedIntakeLine(line, parseStoneDescriptionHints(line.description ?? ""));
}

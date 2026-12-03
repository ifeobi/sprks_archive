/* ═══ Document item-row formatting + money coupling ═══════════════════════
   Powers the two-line item row in the document editor (DocumentBuilder's
   LineItemRow): line 1 = the stone spec in the LONGER house forms, line 2 =
   the editable money (discount · price/ct · total).

   Ben's locked rules (2026-06-13, "Documents" design sessions):
   - The editor has the width, so spell the make OUT ("EX EX EX" / "EX VG EX",
     not "3X"/"XVX"), show full fluorescence ("MED" / "NON" / "FNT"), and the
     FULL lab cert number.
   - Discount is a negative percent when priced below rap; a stone priced ABOVE
     rap shows a positive PREMIUM instead (read-only, derived from the price —
     the discount field only types reductions). Max magnitude 99,99 (2 digits
     each side). Rap stones derive price/ct from rap × (1 + disc/100); non-rap
     lines show "—" for discount and take price/ct + total directly.
   All money carries 2 decimals; editing any of disc / price-ct / total keeps
   the other two in sync. */

import type { DocumentLineItem } from "@/data/documents";
import { formatWhiteDiamond, formatColoredDiamond, formatGem } from "@/data/formatStoneSpec";
import { getSpecFormatSnapshot, type SpecFormatStore } from "@/data/spec-format-settings";
import { SHAPES } from "@/data/carats-settings";
import { formatCarat, readLocaleFromStorage } from "@/lib/format";

/* ─── longer-form helpers ─── */

/** A grade slot that is empty or a dash placeholder ("—" / "–" / "-" / "")
 *  carries no real grade — treat it as absent so it never prints as a stray
 *  dash (the bug that put a lone "—" where a fancy stone's make should be). */
const isGradePlaceholder = (s?: string) => !s || /^[—–-]+$/.test(s.trim());

/** Spell the make out: "EX/EX/EX" → "EX EX EX", "EX-VG" → "EX VG". A bare
 *  placeholder ("—") yields no make at all (a fancy stone with no cut grade). */
export function makeSpelled(make?: string): string | undefined {
  if (isGradePlaceholder(make)) return undefined;
  const segs = make!.trim().toUpperCase().split(/[/\-\s]+/).filter(Boolean);
  return segs.length ? segs.join(" ") : undefined;
}
/** Full fluorescence as stored: NON / FNT / MED / STG / VST (placeholder → none). */
export const fluoFull = (f?: string) =>
  isGradePlaceholder(f) ? undefined : f!.trim().toUpperCase();

/** Join individual grade slots (cut / polish / symmetry) into a make string
 *  like "EX-EX-VG", dropping any empty or "—" placeholder slot. Used by the
 *  intake constructors, which carry the grades separately. */
export function joinGrades(parts: Array<string | undefined>): string | undefined {
  const xs = parts.filter((p) => !isGradePlaceholder(p)).map((p) => p!.trim());
  return xs.length ? xs.join("-") : undefined;
}

/** Clone the spec-format settings with the cert slot forced to the full number. */
function certFull(s: SpecFormatStore): SpecFormatStore {
  return {
    white: { ...s.white, cert: "full" },
    colored: { ...s.colored, cert: "full" },
    gem: { ...s.gem, cert: "full" },
  };
}

/* Shape → short trade code, sourced from the canonical SHAPES catalogue so the
   editor speaks the same vocabulary as the rest of SPRKS (Emerald → "EM",
   Round → "RBC", …). Keyed by both the display name and the RapNet name.
   Unknown shapes fall back to the full name uppercased — never a truncated
   3-letter guess (which used to turn "Shield Emerald" into "SHI"). */
const SHAPE_CODE: Map<string, string> = (() => {
  const m = new Map<string, string>();
  // Catalogue first, FIRST-WRITE-WINS so a later duplicate rapnetName
  // (e.g. "Asscher" / "Cushion Brilliant" appear on two rows) can't clobber
  // an earlier, more-specific code.
  for (const s of SHAPES) {
    for (const key of [s.name, s.rapnetName]) {
      const k = key.trim().toLowerCase();
      if (!m.has(k)) m.set(k, s.code);
    }
  }
  // Common trade names that aren't an exact catalogue name/rapnetName — stock
  // stores e.g. shape "Cushion" while the catalogue name is "Cushion (All)".
  // These force the canonical short code so the spec never falls through to a
  // spelled-out name.
  const ALIASES: Record<string, string> = {
    round: "RBC", "round brilliant": "RBC", cushion: "CU", emerald: "EM",
    oval: "OV", pear: "PS", marquise: "MQ", heart: "HS", radiant: "RA",
    princess: "PR", asscher: "AS", trilliant: "TL", baguette: "BG",
  };
  for (const [k, code] of Object.entries(ALIASES)) m.set(k, code);
  return m;
})();
const abbrevShape = (s?: string) =>
  s ? (SHAPE_CODE.get(s.trim().toLowerCase()) ?? s.trim().toUpperCase()) : undefined;

const isFancyColor = (l: DocumentLineItem) =>
  !!l.color && /^F/i.test(l.color) && l.color.length > 3;
const isLabGrown = (l: DocumentLineItem) =>
  (l.lab ?? "").toUpperCase() === "IGI" || /\bLG\b/i.test(l.description ?? "");

/* ** FLAG FOR BEN (re-home): Ife 2026-07-17 — jewellery-vs-stone rendering.
   The editor ITEMS panel + card were stone-only (OJ rings showed "RBC 1,00").
   Added jewel-detection so jewellery renders its description (not a diamond
   spec) and skips the €/ct + ct-total footer. This is display LOGIC, not
   pixels — the row markup is untouched. If you want a different jewel spec
   format (e.g. "Ring · 18K · Solitaire" instead of the raw description), that's
   yours to shape in editorSpec's jewel branch below. */
/** A finished-jewellery line: a piece (ring/pendant/earrings/…) or any stone
 *  SET INTO a piece. Detected by the jewellery fields the extractor/consumer
 *  fills for OJ/GD goods. A jewel that references its centre stone still carries
 *  a cert/carat, so jewel-detection must WIN over stone-detection below — else a
 *  ring with a mounted GIA stone renders as a loose "RBC 1,00". */
export const isJewelLine = (l: DocumentLineItem) =>
  !!(l.jewelryType || l.metalType || l.settingType || l.jewelId || l.mountingId || l.findingId);

/** A line that carries stone/parcel/gem identity (vs. a free manual OR jewel
 *  line). A finished piece with a mounted centre stone is a JEWEL, not a stone,
 *  so it takes the editable-description row and unit (not per-carat) pricing. */
export const isStoneLine = (l: DocumentLineItem) =>
  !isJewelLine(l) &&
  !!(l.singleId || l.reportNo || l.draftStoneId || l.parcelId || l.gemParcelId || l.gemSingleId);

/** One-line spec in the editor's longer house forms. */
export function editorSpec(
  line: DocumentLineItem,
  locale = readLocaleFromStorage(),
): string {
  const cfg = certFull(getSpecFormatSnapshot());
  const ct = line.caratWeight != null ? formatCarat(line.caratWeight, { unit: false, decimals: 2, locale }) : "—";

  /* Finished jewellery / mounted-stone piece: never a diamond spec. Prefer the
     rich human description (matches the PDF), falling back to type · metal ·
     setting when the line was extracted as structured jewel fields only. */
  if (isJewelLine(line)) {
    if (line.description?.trim()) return line.description.trim();
    const bits = [line.jewelryType, line.metalType, line.settingType].filter(Boolean);
    return bits.length ? bits.join(" · ") : "—";
  }

  if (line.parcelId || line.gemParcelId) {
    const pcs = line.quantity != null ? `${line.quantity} pcs` : null;
    const band = line.color && line.clarity ? `${line.color} ${line.clarity}` : null;
    return ["PCL", `${ct} ct`, pcs, band].filter(Boolean).join(" ");
  }
  if (line.gemSingleId) {
    return formatGem(
      {
        lab: line.lab,
        variety: (line.description?.split(" ")[0]?.toLowerCase() ?? "sapphire") as never,
        shape: (line.shape ?? "oval") as never,
        carat: ct,
        tradeCall: line.color,
        treatment: fluoFull(line.fluorescence),
        cert: line.reportNo,
      },
      cfg.gem,
    );
  }
  if (isFancyColor(line)) {
    const s = formatColoredDiamond(
      {
        lab: line.lab, shape: abbrevShape(line.shape), carat: ct, fancyAbbrev: line.color,
        clarity: line.clarity, cut: makeSpelled(line.make ?? line.cut), fluo: fluoFull(line.fluorescence), cert: line.reportNo,
      },
      cfg.colored,
    );
    return isLabGrown(line) ? `${s} LG` : s;
  }
  const s = formatWhiteDiamond(
    {
      lab: line.lab, shape: abbrevShape(line.shape), carat: ct, color: line.color,
      clarity: line.clarity, cut: makeSpelled(line.make ?? line.cut), fluo: fluoFull(line.fluorescence), cert: line.reportNo,
    },
    cfg.white,
  );
  return isLabGrown(line) ? `${s} LG` : s;
}

/* ─── money coupling (disc ↔ $/ct ↔ total), rap-aware, 2-decimal ─── */

export const hasRap = (l: DocumentLineItem) => l.rapPrice != null && l.rapPrice > 0;
/** A line whose total is driven by $/ct × carat: a stock / cert / parcel / gem
 *  stone carrying a real weight. Manual, jewelry, metal and unit-priced lines
 *  are flat/unit priced — they show "—" for $/ct and take the Total directly,
 *  so a price edit never multiplies by a missing carat (which would silently
 *  zero the line). */
export const isPerCaratPriced = (l: DocumentLineItem) =>
  isStoneLine(l) && l.caratWeight != null && l.caratWeight > 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Negative = discount (below rap); positive = premium (above rap). Magnitude
 *  capped at 99,99 (2 digits each side). User-typed discounts stay negative
 *  (onDiscEdit forces -abs); only price-derived values can go positive. */
export const clampDisc = (d: number) => Math.max(-99.99, Math.min(99.99, r2(d)));

export function onDiscEdit(l: DocumentLineItem, raw: number): Partial<DocumentLineItem> {
  const disc = clampDisc(-Math.abs(raw));
  if (!hasRap(l)) return { discount: disc };
  const ppc = r2((l.rapPrice ?? 0) * (1 + disc / 100));
  const out: Partial<DocumentLineItem> = { discount: disc, pricePerCarat: ppc };
  // No carat ⇒ $/ct can't define a total; never overwrite the amount with 0
  // (mirrors onPpcEdit — a rap-priced line mid-entry without a weight yet).
  const ct = l.caratWeight ?? 0;
  if (isPerCaratPriced(l)) out.amount = r2(ppc * ct);
  return out;
}
export function onPpcEdit(l: DocumentLineItem, ppc: number): Partial<DocumentLineItem> {
  const ct = l.caratWeight ?? 0;
  const out: Partial<DocumentLineItem> = { pricePerCarat: ppc };
  // No carat ⇒ $/ct can't define a total; never overwrite the amount with 0.
  if (isPerCaratPriced(l)) out.amount = r2(ppc * ct);
  if (hasRap(l)) out.discount = clampDisc((ppc / (l.rapPrice ?? 1) - 1) * 100);
  return out;
}
export function onTotalEdit(l: DocumentLineItem, total: number): Partial<DocumentLineItem> {
  const out: Partial<DocumentLineItem> = { amount: total };
  if (isPerCaratPriced(l)) {
    const ppc = r2(total / (l.caratWeight ?? 1));
    out.pricePerCarat = ppc;
    if (hasRap(l)) out.discount = clampDisc((ppc / (l.rapPrice ?? 1) - 1) * 100);
  } else if (l.pricePerCarat != null) {
    /* A flat / unit-priced line (manual, jewelry, metal) must never carry a
       per-carat price: the PDF and read-only views print a stored pricePerCarat
       as if it were real. Clear any stale value instead of deriving a phantom
       one from total ÷ carat. */
    out.pricePerCarat = undefined;
  }
  return out;
}

/* ─── stones summary (footer aggregates) ─── */

export interface StonesSummary {
  positions: number;       // line-item count (all positions on the document)
  totalCt: number;         // Σ carat over weighed stone lines
  totalAmount: number;     // Σ line total over weighed stone lines (signed)
  avgPpc: number | null;   // Σ amount ÷ Σ carat — value-weighted price/ct
  avgDisc: number | null;  // carat-weighted mean discount over rap-priced lines
  hasStones: boolean;
}

/** Footer aggregates for the editor's stone lines: how many positions, the
 *  total carat, the value-weighted average price-per-carat (Σ amount ÷ Σ ct),
 *  and the carat-weighted average discount. The discount is averaged over the
 *  per-line stored discount — the same value each row shows — so the footer can
 *  never contradict the rows, and only over rap-priced lines (the ones that
 *  actually carry a discount rather than a "—"). */
export function stonesSummary(lines: DocumentLineItem[]): StonesSummary {
  const stoneLines = lines.filter((l) => isStoneLine(l) && (l.caratWeight ?? 0) > 0);
  let totalCt = 0, totalAmt = 0, totalSigned = 0, discNum = 0, discWt = 0;
  for (const l of stoneLines) {
    const ct = l.caratWeight ?? 0;
    totalCt += ct;
    totalAmt += Math.abs(l.amount ?? 0);
    totalSigned += l.amount ?? 0;
    if (hasRap(l) && l.discount != null) {
      discNum += l.discount * ct;
      discWt += ct;
    }
  }
  return {
    positions: lines.length,
    totalCt,
    totalAmount: totalSigned,
    avgPpc: totalCt > 0 ? totalAmt / totalCt : null,
    avgDisc: discWt > 0 ? discNum / discWt : null,
    hasStones: stoneLines.length > 0,
  };
}

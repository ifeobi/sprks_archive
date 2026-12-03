/* ═══ stockMatch — inquiry × stonesData matcher ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §2 decision 6.

   Pure function. Given a matchable diamond spec + the stones array,
   return the subset that fit — ranked by how close they are. Empty
   spec fields = "any".

   v1 scope (conservative):
   - Shape: exact (accepting BR = RBC alias)
   - Carat: range inclusive (caratMin .. caratMax). Open-ended OK.
   - Color: ladder-position inclusive between colorMin and colorMax.
     Missing min = D. Missing max = Z. Fancy colors excluded unless
     fancyOk.
   - Clarity: ladder inclusive (best = FL, worst = I3).
   - Availability: only stones with status code starting "AVL-" (any
     available bucket: INS, DL, etc).

   Ranked score = sum of:
   - exact-shape hit: +30
   - carat inside range: +25
   - color inside window: +20
   - clarity inside window: +20
   - cert == requested set: +5
   The caller can surface just count ("! 3 matches") or the sorted
   list. Not wire to the UI anywhere else. */

import {
  COLOR_LADDER,
  CLARITY_LADDER,
  FANCY_INTENSITY_LEVELS,
  FLOUR_LEVELS,
  FANCY_PRIMARY_HUES,
  type DiamondInquiry,
  type StoneSourcing,
  type DiamondColor,
  type DiamondClarity,
  type FancyIntensityLevel,
  type FancyPrimary,
  type FlourLevel,
} from "@/data/inquiries";

/* The seed data has dozens of fields; we pick only what we need to
   match + surface. `any` is used intentionally on the import side —
   stonesData is `eslint-disable`d upstream and forcing a full type
   here would require touching the entire file. */
export type StoneRow = {
  id: string;
  lab?: string;
  rep?: string;
  shp?: string;
  ct?: number;
  color?: string;
  clar?: string;
  cut?: string;
  pol?: string;
  sym?: string;
  /** Composite make grade "EX-EX-EX" / "EX-VG-VG" / etc. */
  make?: string;
  fl?: string;
  sc?: string;
  total?: number;
  own?: string;
  shape?: string;
  media?: Array<{ t: string; l: string }>;
  ln?: number;
  wd?: number;
  dp?: number;
  depthPct?: number;
  tablePct?: number;
  /** Lab-grown flag + growth method. When `synthetic === true` the
      stone is lab-grown; natural inquiries exclude it. */
  synthetic?: boolean;
  growthMethod?: "CVD" | "HPHT";
};

export type StockMatch = {
  stone: StoneRow;
  score: number;
  reasons: string[];
};

/** Is this stone currently available for a match offer? Status codes
    starting with "AVL-" + the RFID "AVL-DL" (at-gate) are all
    sellable candidates. */
export function isAvailable(sc: string | undefined): boolean {
  if (!sc) return false;
  return sc.startsWith("AVL-");
}

/** Map stone's `shp` (seed code) to the canonical inquiry shape code.
    The seed uses "RBC" (round brilliant) interchangeably with "BR",
    and a few verbose variants like "SQ-EM" we collapse for matching. */
export function normalizeShape(shp: string | undefined): string {
  if (!shp) return "";
  const up = shp.toUpperCase();
  if (up === "RBC") return "BR";
  if (up === "SQ-EM") return "EMS";
  return up;
}

/** Color rank — 0 = D (best), 22 = Z. Returns null for fancy / unknown. */
export function colorRank(c: string | undefined): number | null {
  if (!c) return null;
  const up = c.toUpperCase();
  /* Fancy colors start with "F" followed by letters, e.g. "FVPk",
     "FIBl". Also "FGyshY" for Gray-Yellow etc. We exclude them from
     the D-Z ladder. */
  if (up.startsWith("F") && up.length > 1 && !/^F[0-9]?$/.test(up)) return null;
  /* Some seed values have trailing modifiers like "M-" or "D-". Strip
     anything after the first letter. */
  const letter = up[0] as DiamondColor;
  const idx = COLOR_LADDER.indexOf(letter);
  return idx >= 0 ? idx : null;
}

export function clarityRank(c: string | undefined): number | null {
  if (!c) return null;
  const up = c.toUpperCase().replace(/[+-]$/g, ""); // strip trailing +/-
  const idx = CLARITY_LADDER.indexOf(up as DiamondClarity);
  return idx >= 0 ? idx : null;
}

/** Is the stone's color fancy (outside D-Z white scale)? */
export function isFancyColor(c: string | undefined): boolean {
  if (!c) return false;
  const up = c.toUpperCase();
  return up.startsWith("F") && up.length > 1 && !/^F[0-9]?$/.test(up);
}

/* Heuristic primary-hue extraction from a GIA abbreviation like
   "FVPk" (Fancy Vivid Pink), "FIBl" (Fancy Intense Blue), "FGyshY"
   (Fancy Grayish Yellow). The last 1-2 chars typically encode the
   primary letter — Pk, Bl, Y, R, Or, Gn, Pu, Vi, Br, Gy, Bk, W.
   Returns null when we can't map confidently. */
const PRIMARY_SUFFIX_MAP: Array<[string, FancyPrimary]> = [
  ["PK", "pink"],
  ["BL", "blue"],
  ["GN", "green"],
  ["BR", "brown"],
  ["GY", "gray"],
  ["BK", "black"],
  ["OR", "orange"],
  ["VI", "violet"],
  ["PU", "purple"],
  ["Y", "yellow"],
  ["R", "red"],
  ["W", "white"],
];
export function fancyPrimaryOf(c: string | undefined): FancyPrimary | null {
  if (!c) return null;
  const up = c.toUpperCase();
  for (const [suffix, primary] of PRIMARY_SUFFIX_MAP) {
    if (up.endsWith(suffix)) return primary;
  }
  return null;
}

/* Intensity abbreviations used in GIA cert codes. "F" (Fancy),
   "FI" (Fancy Intense), "FV" (Fancy Vivid), "FL" (Fancy Light),
   "FDp" (Fancy Deep), "FDk" (Fancy Dark), "Lt" (Light), "VL"
   (Very Light), "Fnt" (Faint). Matched longest-first. */
const INTENSITY_PREFIX_MAP: Array<[string, FancyIntensityLevel]> = [
  ["FDp", "Fancy Deep"],
  ["FDk", "Fancy Dark"],
  ["FI", "Fancy Intense"],
  ["FV", "Fancy Vivid"],
  ["FL", "Fancy Light"],
  ["F", "Fancy"],
  ["Lt", "Light"],
  ["VL", "Very Light"],
  ["Fnt", "Faint"],
];
function fancyIntensityOf(c: string | undefined): FancyIntensityLevel | null {
  if (!c) return null;
  for (const [prefix, level] of INTENSITY_PREFIX_MAP) {
    if (c.startsWith(prefix)) return level;
  }
  return null;
}

/* Normalize a stone's `fl` column onto the FLOUR_LEVELS ladder.
   The seed uses GIA shorthand (N, FNT, FAINT, MED, STG, STR, VSLT,
   NON, SLT). Map everything confidently-named to one of the four
   canonical buckets. Returns null when unrecognized. */
function stoneFlourLevel(fl: string | undefined): FlourLevel | null {
  if (!fl) return null;
  const up = fl.toUpperCase();
  if (up === "N" || up === "NON" || up === "NONE") return "None";
  if (up.startsWith("FNT") || up.startsWith("FAINT") || up === "VSLT" || up === "SLT")
    return "Faint";
  if (up.startsWith("MED") || up === "M") return "Medium";
  if (up.startsWith("STG") || up.startsWith("STR") || up.startsWith("STRONG") || up === "VSTR")
    return "Strong";
  return null;
}

/* Silence TS "unused import" when FANCY_PRIMARY_HUES only shows up
   in the type position above — referencing it here keeps the tree-
   shake boundary stable if we add runtime uses later. */
void FANCY_PRIMARY_HUES;

/** Main entry — returns matches sorted by score desc. */
export function matchStones(
  spec: DiamondInquiry | StoneSourcing,
  stones: readonly unknown[],
): StockMatch[] {
  const out: StockMatch[] = [];
  /* Resolve thresholds once so we don't recompute per row. */
  const colorMinRank = spec.colorMin ? COLOR_LADDER.indexOf(spec.colorMin) : 0;
  const colorMaxRank = spec.colorMax
    ? COLOR_LADDER.indexOf(spec.colorMax)
    : COLOR_LADDER.length - 1;
  const clarityMinRank = spec.clarityMin
    ? CLARITY_LADDER.indexOf(spec.clarityMin)
    : 0;
  const clarityMaxRank = spec.clarityMax
    ? CLARITY_LADDER.indexOf(spec.clarityMax)
    : CLARITY_LADDER.length - 1;
  const shapeSet = spec.shape && spec.shape.length > 0 ? new Set(spec.shape) : null;
  const certSet = spec.cert && spec.cert.length > 0 ? new Set(spec.cert) : null;

  /* Material filter — natural excludes lab-grown rows, lab-grown
     requires them. When material is unset (legacy seed rows), default
     to natural. */
  const wantsLab = spec.material === "lab";
  const wantedGrowth = spec.growthMethod && spec.growthMethod !== "any"
    ? spec.growthMethod
    : null;

  for (const raw of stones) {
    const stone = raw as StoneRow;
    if (!isAvailable(stone.sc)) continue;
    /* Lab vs natural. Stones without the synthetic flag are
       natural; the check compares both sides explicitly to avoid
       accidental undefined === false matches. */
    const stoneIsLab = stone.synthetic === true;
    if (wantsLab && !stoneIsLab) continue;
    if (!wantsLab && stoneIsLab) continue;
    if (wantedGrowth && stone.growthMethod !== wantedGrowth) continue;

    const reasons: string[] = [];
    let score = 0;
    let accept = true;

    /* Shape */
    if (shapeSet) {
      const shp = normalizeShape(stone.shp);
      if (!shapeSet.has(shp as never)) {
        accept = false;
      } else {
        score += 30;
        reasons.push("shape");
      }
    }
    if (!accept) continue;

    /* Carat */
    if (spec.caratMin !== undefined || spec.caratMax !== undefined) {
      const ct = stone.ct ?? -1;
      const min = spec.caratMin ?? 0;
      const max = spec.caratMax ?? Number.POSITIVE_INFINITY;
      if (ct < min || ct > max) accept = false;
      else {
        score += 25;
        reasons.push("carat");
      }
    }
    if (!accept) continue;

    /* Color — two code paths. Fancy mode matches on primary hue +
       intensity threshold; white mode matches on D-Z ladder window. */
    const fancy = isFancyColor(stone.color);
    const wantsFancy = spec.colorMode === "fancy" || !!spec.fancyOk;
    if (wantsFancy) {
      /* Stone must itself be fancy. */
      if (!fancy) {
        accept = false;
      } else {
        /* Primary match — if the seller specified primaries, the
           stone's primary must be in the set. Empty set = any. */
        if (spec.fancyPrimaries && spec.fancyPrimaries.length > 0) {
          const sp = fancyPrimaryOf(stone.color);
          if (!sp || !spec.fancyPrimaries.includes(sp)) {
            accept = false;
          } else {
            score += 15;
            reasons.push("fancyPrimary");
          }
        }
        /* Intensity threshold — stone's intensity must be ≥ the min. */
        if (accept && spec.fancyIntensityMin) {
          const si = fancyIntensityOf(stone.color);
          const minIdx = FANCY_INTENSITY_LEVELS.indexOf(spec.fancyIntensityMin);
          const siIdx = si ? FANCY_INTENSITY_LEVELS.indexOf(si) : -1;
          if (siIdx < minIdx) {
            accept = false;
          } else {
            score += 10;
            reasons.push("fancyIntensity");
          }
        }
      }
    } else {
      /* White mode — fancy stones excluded. D-Z window when set. */
      if (fancy) {
        accept = false;
      } else {
        const rank = colorRank(stone.color);
        if (spec.colorMin || spec.colorMax) {
          if (rank === null || rank < colorMinRank || rank > colorMaxRank) {
            accept = false;
          } else {
            score += 20;
            reasons.push("color");
          }
        }
      }
    }
    if (!accept) continue;

    /* Clarity */
    if (spec.clarityMin || spec.clarityMax) {
      const rank = clarityRank(stone.clar);
      if (rank === null || rank < clarityMinRank || rank > clarityMaxRank) {
        accept = false;
      } else {
        score += 20;
        reasons.push("clarity");
      }
    }
    if (!accept) continue;

    /* Ratio (length / width) window — only meaningful for shapes
       with real length-to-width spread. Skip when the seed doesn't
       carry both ln + wd, otherwise reject stones outside the
       inclusive range. */
    if (spec.ratioMin !== undefined || spec.ratioMax !== undefined) {
      const ln = typeof stone.ln === "number" ? stone.ln : null;
      const wd = typeof stone.wd === "number" ? stone.wd : null;
      if (ln && wd && wd > 0) {
        const ratio = ln / wd;
        const min = spec.ratioMin ?? 0;
        const max = spec.ratioMax ?? Number.POSITIVE_INFINITY;
        if (ratio < min || ratio > max) {
          accept = false;
        } else {
          score += 8;
          reasons.push("ratio");
        }
      }
    }
    if (!accept) continue;

    /* Fluorescence range — stones outside the None (best) →
       Strong (worst) window are excluded. When only min is set,
       max defaults to Strong (any); when only max is set, min
       defaults to None. */
    if (spec.flourMin || spec.flourMax) {
      const stoneFl = stoneFlourLevel(stone.fl);
      const minIdx = spec.flourMin ? FLOUR_LEVELS.indexOf(spec.flourMin) : 0;
      const maxIdx = spec.flourMax
        ? FLOUR_LEVELS.indexOf(spec.flourMax)
        : FLOUR_LEVELS.length - 1;
      if (!stoneFl) {
        /* Unknown fluorescence — don't fail on it, seed data is
           sometimes empty. But don't award points either. */
      } else {
        const idx = FLOUR_LEVELS.indexOf(stoneFl);
        if (idx < minIdx || idx > maxIdx) {
          accept = false;
        } else {
          score += 10;
          reasons.push("flour");
        }
      }
    }
    if (!accept) continue;

    /* Cert (soft — missing cert info doesn't disqualify unless the
       seller explicitly said NoCert-OK vs GIA-only). */
    if (certSet && stone.lab) {
      const lab = stone.lab.toUpperCase();
      if (certSet.has(lab as never)) {
        score += 5;
        reasons.push("cert");
      } else if (!certSet.has("NoCert" as never)) {
        /* If the seller specified cert labs and this stone doesn't
           match any of them (and NoCert wasn't allowed), skip. */
        accept = false;
      }
    }
    if (!accept) continue;

    /* Make preset — decode stone.make ("EX-EX-EX" / "EX-VG-VG" /
       "VG-G-VG" etc) into [cut, polish, sym] and enforce the
       preset's rule. */
    if (spec.makePreset && spec.makePreset !== "any") {
      const parts = (stone.make ?? "").split("-").map((s) => s.trim().toUpperCase());
      const [cut, pol, sym] = [parts[0] ?? "", parts[1] ?? "", parts[2] ?? parts[1] ?? ""];
      const isEx = (g: string) => g === "EX" || g === "EXC";
      const isVgOrBetter = (g: string) => isEx(g) || g === "VG" || g === "VG+";
      if (spec.makePreset === "3ex") {
        if (!(isEx(cut) && isEx(pol) && isEx(sym))) accept = false;
        else {
          score += 12;
          reasons.push("make");
        }
      } else if (spec.makePreset === "cut_ex_1vg") {
        /* Cut MUST be EX. Exactly one of polish/sym may drop to VG
           — the other must be EX. */
        const cutOk = isEx(cut);
        const polEx = isEx(pol);
        const symEx = isEx(sym);
        const oneDrop = (polEx && isVgOrBetter(sym)) || (symEx && isVgOrBetter(pol));
        if (!(cutOk && oneDrop)) accept = false;
        else {
          score += 10;
          reasons.push("make");
        }
      } else if (spec.makePreset === "cut_ex_2vg") {
        /* Cut MUST be EX. Polish AND Symmetry may both be VG. */
        if (!(isEx(cut) && isVgOrBetter(pol) && isVgOrBetter(sym))) accept = false;
        else {
          score += 8;
          reasons.push("make");
        }
      } else if (spec.makePreset === "custom") {
        /* Per-axis acceptance — each axis optional (empty array / unset
           = any). Stone's grade on that axis must be in the accepted
           set. Normalize "EX" and "EXC" for compat with both seed
           conventions. */
        const norm = (g: string) => (g === "EX" ? "EXC" : g);
        const cutNorm = norm(cut);
        const polNorm = norm(pol);
        const symNorm = norm(sym);
        const axisOk = (
          picks: ReadonlyArray<string> | undefined,
          stoneGrade: string,
        ) => !picks || picks.length === 0 || picks.includes(stoneGrade);
        const ok =
          axisOk(spec.cutGrades, cutNorm) &&
          axisOk(spec.polishGrades, polNorm) &&
          axisOk(spec.symmetryGrades, symNorm);
        if (!ok) accept = false;
        else {
          score += 10;
          reasons.push("make");
        }
      }
    }
    if (!accept) continue;

    out.push({ stone, score, reasons });
  }

  out.sort((a, b) => b.score - a.score);
  return out;
}

/** Convenience — count only. Used by the "! N matches" badge. */
export function countMatches(
  spec: DiamondInquiry | StoneSourcing,
  stones: readonly unknown[],
): number {
  return matchStones(spec, stones).length;
}

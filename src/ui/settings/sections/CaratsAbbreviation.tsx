"use client";

/* ═══ Carats → Abbreviation ═══════════════════════════════════════
   Drawer section that exposes the abbreviation format settings for
   white diamonds and colored diamonds. Uses the shared
   AbbreviationEditor for both — the difference is the field set,
   labels, and sample stone. */

import { AbbreviationEditor } from "./AbbreviationEditor";
import type {
  WhiteDiamondInput,
  ColoredDiamondInput,
} from "@/data/formatStoneSpec";

const WHITE_FIELD_LABELS: Record<string, string> = {
  lab: "Lab (GIA / HRD / IGI)",
  shape: "Shape (RBC / OV / CU / EM)",
  carat: "Carats (4,22)",
  color: "Colour (D-Z)",
  clarity: "Clarity (FL / VS1)",
  cut: "Cut / Make (3X)",
  fluo: "Fluorescence (N / F)",
  treatment: "Treatment (HPHT / IRR)",
  cert: "Certificate number",
};

const COLORED_FIELD_LABELS: Record<string, string> = {
  lab: "Lab (GIA / HRD / IGI)",
  shape: "Shape (RBC / OV / CU / EM)",
  carat: "Carats (1,52)",
  fancyColor: "Fancy colour code (FVY / FLP)",
  clarity: "Clarity (VS1)",
  cut: "Cut / Make (3X)",
  fluo: "Fluorescence (N / F)",
  treatment: "Treatment (HPHT / IRR)",
  cert: "Certificate number",
};

const SAMPLE_WHITE: WhiteDiamondInput = {
  lab: "GIA",
  shape: "RBC",
  carat: 2.01,
  color: "D",
  clarity: "VS2",
  cut: "3X",
  fluo: "N",
  cert: "2528823920",
};

const SAMPLE_COLORED: ColoredDiamondInput = {
  lab: "GIA",
  shape: "RBC",
  carat: 1.52,
  fancyAbbrev: "FVY",
  clarity: "VS1",
  cut: "3X",
  fluo: "N",
  cert: "5174214471",
};

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="mb-3">
      <div className="text-[14px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
    </div>
  );
}

export function CaratsAbbreviation() {
  return (
    <div className="space-y-8">
      {/* Intro */}
      <div className="border-l-2 border-emerald-300 pl-3 py-1">
        <div className="text-[12px] text-gray-700 leading-relaxed">
          Defines how diamonds are abbreviated on Tickets cards, Singles
          lists, and anywhere else a stone needs a one-line identity.
          Defaults match the Movements brief format —
          <span className="font-mono text-emerald-700"> GIA RBC 2,01 D VS2 3X N [3920]</span>.
          Toggle, reorder, and tweak the format independently for white
          and colored stones.
        </div>
      </div>

      {/* White diamond config */}
      <section>
        <SectionHeader
          title="White diamond"
          desc="D-Z color stones. Default order: lab · shape · carat · colour · clarity · cut · fluo · cert."
        />
        <AbbreviationEditor
          klass="white"
          fieldLabels={WHITE_FIELD_LABELS}
          sample={SAMPLE_WHITE}
        />
      </section>

      {/* Colored diamond config */}
      <section>
        <SectionHeader
          title="Colored diamond (Fancy)"
          desc="Fancy color stones use the picker's compact code (FVY = Fancy Vivid Yellow, FLP = Fancy Light Pink) in the colour slot instead of the D-Z grade."
        />
        <AbbreviationEditor
          klass="colored"
          fieldLabels={COLORED_FIELD_LABELS}
          sample={SAMPLE_COLORED}
        />
      </section>
    </div>
  );
}

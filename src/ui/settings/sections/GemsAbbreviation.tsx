"use client";

/* ═══ Gems → Abbreviation ═══════════════════════════════════════
   Drawer section that exposes the abbreviation format settings for
   colored stones (corundum, beryl, tourmaline, garnet, spinel, etc.).
   Uses the shared AbbreviationEditor with gem-specific field labels
   and a sapphire sample. */

import { AbbreviationEditor } from "./AbbreviationEditor";
import type { GemInput } from "@/data/formatStoneSpec";

const GEM_FIELD_LABELS: Record<string, string> = {
  lab: "Lab (SSEF / GUB / GRS / AGL / GIA)",
  type: "Gem type (SPH / RBY / EMR / TZN)",
  shape: "Shape (OV / CU / EM / PR)",
  carat: "Carats (2,30)",
  color: "Colour (RB / PG / CW / PP)",
  treatment: "Treatment (N / H / F1 / O)",
  origin: "Origin (Sri Lanka / Burma)",
  cert: "Certificate number",
};

const SAMPLE_GEM: GemInput = {
  lab: "SSEF",
  variety: "sapphire",
  shape: "oval",
  carat: 2.30,
  tradeCall: "royal-blue",
  treatment: "N",
  origin: "Sri Lanka",
  cert: "10859821",
};

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="mb-3">
      <div className="text-[14px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
    </div>
  );
}

export function GemsAbbreviation() {
  return (
    <div className="space-y-6">
      <div className="border-l-2 border-gray-200 pl-3 py-1">
        <div className="text-[12px] text-gray-700 leading-relaxed">
          Defines how coloured stones are abbreviated on Tickets cards,
          Singles lists, and across the app. Default format —
          <span className="font-mono text-gray-700"> SSEF SPH OV 2,30 RB N · Sri Lanka [9821]</span>.
          Trade colour codes (RB Royal Blue, PG Pigeon Blood, MUZ Muzo
          Green, PP Padparadscha) come from the same lab-issued calls
          recognised by SSEF, GRS, Gübelin, and GIA-CS.
        </div>
      </div>

      <section>
        <SectionHeader
          title="Coloured stone"
          desc="Sapphire / ruby / emerald / tanzanite / spinel / tourmaline / garnet / topaz / etc. Default order: lab · type · shape · carat · colour · treatment · origin · cert."
        />
        <AbbreviationEditor
          klass="gem"
          fieldLabels={GEM_FIELD_LABELS}
          sample={SAMPLE_GEM}
        />
      </section>
    </div>
  );
}

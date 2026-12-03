/* ═══ SPRKS GEMS SETTINGS ═══
   All configurable catalogues for the colored-stone (Gems) section.
   Separate from carats-settings.ts because gems are NOT diamonds:
   different classification (species → variety), different color system
   (GIA Munsell hue/tone/saturation + trade calls), different clarity
   types (I/II/III), different treatments (CIBJO codes), and origin is
   a first-class pricing lever.

   Phase A: mock data. Phase B: replaced by API / Settings CRUD.

   All data follows AGTA/CIBJO/ICA disclosure standards and GIA colored
   stone grading conventions. See src/docs/briefs/gems-section.md §3 for
   the full research background. */

/* ─── Species (mineral group) ─── */

export type GemSpecies =
  | "corundum"
  | "beryl"
  | "tourmaline"
  | "garnet"
  | "spinel"
  | "chrysoberyl"
  | "zoisite"
  | "topaz"
  | "peridot"
  | "zircon"
  | "quartz"
  | "opal"
  | "jadeite"
  | "nephrite"
  | "feldspar"
  | "diopside"
  | "apatite"
  | "iolite"
  | "sphene"
  | "kyanite"
  | "benitoite"
  | "other";

export type SpeciesDef = {
  species: GemSpecies;
  label: string;
  chemistry: string;
  crystalSystem: string;
  moh: string;      // Mohs hardness range, e.g. "9"  or "7.5–8"
  sg: string;       // Specific gravity range
  /* Bench setting risk (form-rethink 2026-06-12) — drives the per-stone
     setting price's risk factor. NOT the same as Mohs: it encodes
     toughness / cleavage / brittleness. Beryl is moh 7.5–8 yet emerald
     is high-risk (brittle, included); jade is moh 6.5–7 yet low-risk
     (toughest gem there is). Diamond + corundum = low. */
  settingRisk: "low" | "medium" | "high";
};

export const GEM_SPECIES: SpeciesDef[] = [
  { species: "corundum",    label: "Corundum",      chemistry: "Al₂O₃",                                crystalSystem: "Trigonal",     moh: "9",       sg: "3.97–4.05" , settingRisk: "low" },
  { species: "beryl",       label: "Beryl",         chemistry: "Be₃Al₂(SiO₃)₆",                        crystalSystem: "Hexagonal",    moh: "7.5–8",   sg: "2.66–2.87" , settingRisk: "medium" },
  { species: "tourmaline",  label: "Tourmaline",    chemistry: "Complex borosilicate",                  crystalSystem: "Trigonal",     moh: "7–7.5",   sg: "3.00–3.26" , settingRisk: "medium" },
  { species: "garnet",      label: "Garnet",        chemistry: "X₃Y₂(SiO₄)₃ (isomorphous group)",       crystalSystem: "Cubic",        moh: "6.5–7.5", sg: "3.47–4.30" , settingRisk: "medium" },
  { species: "spinel",      label: "Spinel",        chemistry: "MgAl₂O₄",                              crystalSystem: "Cubic",        moh: "8",       sg: "3.58–3.61" , settingRisk: "low" },
  { species: "chrysoberyl", label: "Chrysoberyl",   chemistry: "BeAl₂O₄",                              crystalSystem: "Orthorhombic", moh: "8.5",     sg: "3.70–3.73" , settingRisk: "low" },
  { species: "zoisite",     label: "Zoisite",       chemistry: "Ca₂Al₃(SiO₄)₃(OH)",                    crystalSystem: "Orthorhombic", moh: "6–7",     sg: "3.35" , settingRisk: "high" },
  { species: "topaz",       label: "Topaz",         chemistry: "Al₂SiO₄(F,OH)₂",                       crystalSystem: "Orthorhombic", moh: "8",       sg: "3.49–3.57" , settingRisk: "medium" },
  { species: "peridot",     label: "Peridot",       chemistry: "(Mg,Fe)₂SiO₄",                         crystalSystem: "Orthorhombic", moh: "6.5–7",   sg: "3.27–3.37" , settingRisk: "medium" },
  { species: "zircon",      label: "Zircon",        chemistry: "ZrSiO₄",                               crystalSystem: "Tetragonal",   moh: "6–7.5",   sg: "3.93–4.73" , settingRisk: "medium" },
  { species: "quartz",      label: "Quartz",        chemistry: "SiO₂",                                 crystalSystem: "Trigonal",     moh: "7",       sg: "2.65" , settingRisk: "low" },
  { species: "opal",        label: "Opal",          chemistry: "SiO₂·nH₂O",                            crystalSystem: "Amorphous",    moh: "5–6.5",   sg: "1.98–2.25" , settingRisk: "high" },
  { species: "jadeite",     label: "Jadeite (jade)", chemistry: "NaAlSi₂O₆",                           crystalSystem: "Monoclinic",   moh: "6.5–7",   sg: "3.30–3.38" , settingRisk: "low" },
  { species: "nephrite",    label: "Nephrite (jade)", chemistry: "Ca₂(Mg,Fe)₅Si₈O₂₂(OH)₂",             crystalSystem: "Monoclinic",   moh: "6–6.5",   sg: "2.90–3.03" , settingRisk: "low" },
  { species: "feldspar",    label: "Feldspar",      chemistry: "(K,Na,Ca)Al(Al,Si)Si₂O₈",              crystalSystem: "Triclinic/Monoclinic", moh: "6–6.5", sg: "2.55–2.76" , settingRisk: "high" },
  { species: "diopside",    label: "Diopside",      chemistry: "CaMgSi₂O₆",                            crystalSystem: "Monoclinic",   moh: "5.5–6",   sg: "3.22–3.38" , settingRisk: "high" },
  { species: "apatite",     label: "Apatite",       chemistry: "Ca₅(PO₄)₃(F,Cl,OH)",                   crystalSystem: "Hexagonal",    moh: "5",       sg: "3.16–3.22" , settingRisk: "high" },
  { species: "iolite",      label: "Iolite",        chemistry: "(Mg,Fe)₂Al₄Si₅O₁₈",                    crystalSystem: "Orthorhombic", moh: "7–7.5",   sg: "2.58–2.66" , settingRisk: "high" },
  { species: "sphene",      label: "Sphene (titanite)", chemistry: "CaTiSiO₅",                         crystalSystem: "Monoclinic",   moh: "5–5.5",   sg: "3.48–3.60" , settingRisk: "high" },
  { species: "kyanite",     label: "Kyanite",       chemistry: "Al₂SiO₅",                              crystalSystem: "Triclinic",    moh: "4.5–7",   sg: "3.53–3.67" , settingRisk: "high" },
  { species: "benitoite",   label: "Benitoite",     chemistry: "BaTi(Si₃O₉)",                          crystalSystem: "Hexagonal",    moh: "6–6.5",   sg: "3.64–3.68" , settingRisk: "medium" },
  { species: "other",       label: "Other",         chemistry: "—",                                    crystalSystem: "—",            moh: "—",       sg: "—" , settingRisk: "medium" },
];

/* ─── Variety (commercial name inside a species) ─── */

export type GemVariety =
  // corundum
  | "ruby" | "sapphire" | "star-ruby" | "star-sapphire" | "padparadscha"
  | "pink-sapphire" | "yellow-sapphire" | "green-sapphire"
  | "orange-sapphire" | "purple-sapphire" | "white-sapphire" | "parti-sapphire"
  // beryl
  | "emerald" | "aquamarine" | "morganite" | "heliodor"
  | "red-beryl" | "goshenite" | "green-beryl"
  // chrysoberyl
  | "alexandrite" | "cats-eye-chrysoberyl" | "chrysoberyl"
  // tourmaline
  | "paraiba" | "rubellite" | "indicolite" | "chrome-tourmaline"
  | "watermelon-tourmaline" | "bicolor-tourmaline" | "green-tourmaline"
  | "pink-tourmaline" | "yellow-tourmaline" | "cats-eye-tourmaline"
  // garnet
  | "tsavorite" | "demantoid" | "rhodolite" | "spessartine" | "mandarin-garnet"
  | "pyrope" | "almandine" | "mali-garnet" | "color-change-garnet"
  // spinel
  | "red-spinel" | "pink-spinel" | "cobalt-spinel" | "mahenge-spinel"
  | "grey-spinel" | "flame-spinel" | "black-spinel"
  // zoisite
  | "tanzanite" | "thulite" | "green-zoisite"
  // topaz
  | "imperial-topaz" | "blue-topaz" | "pink-topaz" | "sherry-topaz" | "white-topaz"
  // other singletons
  | "peridot" | "blue-zircon" | "white-zircon" | "yellow-zircon"
  | "amethyst" | "citrine" | "rose-quartz" | "smoky-quartz" | "rock-crystal" | "prasiolite" | "ametrine"
  | "black-opal" | "white-opal" | "boulder-opal" | "fire-opal" | "welo-opal" | "crystal-opal"
  | "imperial-jadeite" | "lavender-jadeite" | "jadeite" | "nephrite"
  | "moonstone" | "labradorite" | "sunstone" | "amazonite"
  | "chrome-diopside" | "apatite" | "iolite" | "sphene" | "kyanite" | "benitoite"
  | "other-gem";

export type SpeciesVarietyDef = {
  species: GemSpecies;
  variety: GemVariety;
  label: string;
  /** GIA clarity type for this variety (I = usually eye-clean, II = usually included, III = always included). */
  clarityType: 1 | 2 | 3;
  /** Typical cut style for this variety. */
  defaultCutStyle: "brilliant" | "step" | "mixed" | "cabochon" | "mixed-or-cabochon" | "fancy" | "carving";
  /** Trace element / colour cause, shown as an info tooltip. */
  colorCause?: string;
  /** Phenomena this variety can show. */
  phenomenaPossible?: GemPhenomenon[];
  /** Countries commonly producing this variety (pre-filters origin picker). */
  defaultOriginCountries?: string[];  // ISO-2
  /** Short market note shown in the picker. */
  note?: string;
  /** Override of the species-level bench setting risk (e.g. emerald is
      high while the beryl family base is medium). */
  settingRisk?: "low" | "medium" | "high";
};

/* Canonical species → variety catalogue. Used everywhere a gem is classified. */
export const GEM_SPECIES_VARIETIES: SpeciesVarietyDef[] = [
  /* ── Corundum (ruby + sapphire family) ── */
  { species: "corundum", variety: "ruby",              label: "Ruby",              clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Chromium (Cr³⁺)", phenomenaPossible: [],                defaultOriginCountries: ["MM","MZ","TZ","KE","LK","MG","TH","AF","PK"], note: "Red corundum. Premium: Burma (Mogok). Trade: Pigeon Blood." },
  { species: "corundum", variety: "sapphire",          label: "Sapphire (Blue)",   clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Iron + Titanium",  phenomenaPossible: [],                defaultOriginCountries: ["IN","MM","LK","MG","AU","US","TH","KH","CN","TZ"], note: "Benchmark blue. Premium: Kashmir > Burma > Ceylon." },
  { species: "corundum", variety: "padparadscha",      label: "Padparadscha",      clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Cr + Fe balance",  phenomenaPossible: [],                defaultOriginCountries: ["LK","MG","TZ"], note: "Pink-orange lotus flower hue. Rare. Usually Ceylon." },
  { species: "corundum", variety: "pink-sapphire",     label: "Pink Sapphire",     clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Chromium (low)",   phenomenaPossible: [],                defaultOriginCountries: ["LK","MM","MG","MZ"], note: "Distinguished from ruby by low-Cr/pink tone." },
  { species: "corundum", variety: "yellow-sapphire",   label: "Yellow Sapphire",   clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Iron (Fe³⁺)",      phenomenaPossible: [],                defaultOriginCountries: ["LK","AU","MM","TH"], note: "Ceylon natural yellow is benchmark." },
  { species: "corundum", variety: "green-sapphire",    label: "Green Sapphire",    clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Iron mix",         phenomenaPossible: [],                defaultOriginCountries: ["AU","LK","MG","TH"], note: "Often Australian origin." },
  { species: "corundum", variety: "orange-sapphire",   label: "Orange Sapphire",   clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Cr + Fe",          phenomenaPossible: [],                defaultOriginCountries: ["LK","MG","TZ"] },
  { species: "corundum", variety: "purple-sapphire",   label: "Purple Sapphire",   clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Cr + Fe + Ti",     phenomenaPossible: [],                defaultOriginCountries: ["LK","MG"] },
  { species: "corundum", variety: "white-sapphire",    label: "White Sapphire",    clarityType: 1, defaultCutStyle: "brilliant",          colorCause: "None (pure Al₂O₃)", phenomenaPossible: [],                defaultOriginCountries: ["LK","MG","TZ"] },
  { species: "corundum", variety: "parti-sapphire",    label: "Parti Sapphire",    clarityType: 2, defaultCutStyle: "mixed",              colorCause: "Zoned Fe + Ti",    phenomenaPossible: [],                defaultOriginCountries: ["AU","MG"], note: "Zoned multi-colour — often Australian." },
  { species: "corundum", variety: "star-ruby",         label: "Star Ruby",         clarityType: 2, defaultCutStyle: "cabochon",           colorCause: "Cr + rutile silk",  phenomenaPossible: ["asterism-6","asterism-12"], defaultOriginCountries: ["MM","LK","MG","TH"], note: "6-ray star; best from Burma." },
  { species: "corundum", variety: "star-sapphire",     label: "Star Sapphire",     clarityType: 2, defaultCutStyle: "cabochon",           colorCause: "Fe + Ti + rutile",  phenomenaPossible: ["asterism-6","asterism-12"], defaultOriginCountries: ["MM","LK","TH","AU","US"], note: "6-ray typical; black star from Thailand." },

  /* ── Beryl ── */
  { species: "beryl", variety: "emerald",      label: "Emerald",       clarityType: 3, defaultCutStyle: "step",   colorCause: "Cr + V (Chromium, Vanadium)", phenomenaPossible: ["cats-eye"], defaultOriginCountries: ["CO","ZM","BR","AF","ZW","ET","RU","PK","MG"], note: "Colombian (Muzo, Chivor) is benchmark. Always treat the oiling grade.", settingRisk: "high" },
  { species: "beryl", variety: "aquamarine",   label: "Aquamarine",    clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Iron (Fe²⁺)",            phenomenaPossible: ["cats-eye"], defaultOriginCountries: ["BR","MZ","PK","MG","NG"], note: "Santa Maria (Brazil) is the classic blue call." },
  { species: "beryl", variety: "morganite",    label: "Morganite",     clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Manganese (Mn²⁺)",       phenomenaPossible: [],             defaultOriginCountries: ["BR","MG","US","AF"] },
  { species: "beryl", variety: "heliodor",     label: "Heliodor",      clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Iron (Fe³⁺)",             phenomenaPossible: [],             defaultOriginCountries: ["BR","UA","NA"] },
  { species: "beryl", variety: "red-beryl",    label: "Red Beryl",     clarityType: 3, defaultCutStyle: "mixed",  colorCause: "Manganese (Mn³⁺)",          phenomenaPossible: [],             defaultOriginCountries: ["US"], note: "Extremely rare — Wah Wah Mts, Utah." , settingRisk: "high" },
  { species: "beryl", variety: "green-beryl",  label: "Green Beryl",   clarityType: 2, defaultCutStyle: "step",   colorCause: "Iron (Fe²⁺)",               phenomenaPossible: [],             defaultOriginCountries: ["BR","MG","MZ"] },
  { species: "beryl", variety: "goshenite",    label: "Goshenite",     clarityType: 1, defaultCutStyle: "brilliant", colorCause: "None",                    phenomenaPossible: [],             defaultOriginCountries: ["BR","RU","US"] },

  /* ── Chrysoberyl ── */
  { species: "chrysoberyl", variety: "alexandrite",          label: "Alexandrite",          clarityType: 2, defaultCutStyle: "mixed",      colorCause: "Chromium (Cr³⁺)",   phenomenaPossible: ["color-change","cats-eye"], defaultOriginCountries: ["RU","BR","LK","TZ","IN","MG"], note: "Day→green, night→red. Russian Ural is benchmark." },
  { species: "chrysoberyl", variety: "cats-eye-chrysoberyl", label: "Cat's Eye Chrysoberyl", clarityType: 2, defaultCutStyle: "cabochon",   colorCause: "Iron + silk",       phenomenaPossible: ["cats-eye"],               defaultOriginCountries: ["LK","BR","IN","MG","CN"], note: "Sharp single line — the benchmark cat's eye." },
  { species: "chrysoberyl", variety: "chrysoberyl",          label: "Chrysoberyl",          clarityType: 1, defaultCutStyle: "brilliant",  colorCause: "Iron (Fe³⁺)",        phenomenaPossible: [],                            defaultOriginCountries: ["BR","LK","MG"] },

  /* ── Tourmaline ── */
  { species: "tourmaline", variety: "paraiba",               label: "Paraíba Tourmaline", clarityType: 2, defaultCutStyle: "mixed",     colorCause: "Copper (Cu) + Manganese", phenomenaPossible: [],          defaultOriginCountries: ["BR","MZ","NG"], note: "Neon blue-green from copper. Brazilian is benchmark." },
  { species: "tourmaline", variety: "rubellite",             label: "Rubellite",          clarityType: 2, defaultCutStyle: "mixed",     colorCause: "Manganese",                phenomenaPossible: [],          defaultOriginCountries: ["BR","NG","MZ","US","MG"] },
  { species: "tourmaline", variety: "indicolite",            label: "Indicolite",         clarityType: 2, defaultCutStyle: "mixed",     colorCause: "Iron",                     phenomenaPossible: [],          defaultOriginCountries: ["BR","AF","NG","NA"] },
  { species: "tourmaline", variety: "chrome-tourmaline",     label: "Chrome Tourmaline",  clarityType: 1, defaultCutStyle: "mixed",     colorCause: "Chromium + Vanadium",      phenomenaPossible: [],          defaultOriginCountries: ["TZ","KE"] },
  { species: "tourmaline", variety: "watermelon-tourmaline", label: "Watermelon Tourmaline", clarityType: 2, defaultCutStyle: "step",    colorCause: "Zoned Fe + Mn",            phenomenaPossible: [],          defaultOriginCountries: ["BR","AF","NG","MZ"] },
  { species: "tourmaline", variety: "bicolor-tourmaline",    label: "Bi-color Tourmaline",  clarityType: 2, defaultCutStyle: "step",    colorCause: "Zoned Fe + Mn",            phenomenaPossible: [],          defaultOriginCountries: ["BR","AF","MZ"] },
  { species: "tourmaline", variety: "green-tourmaline",      label: "Green Tourmaline",     clarityType: 2, defaultCutStyle: "mixed",   colorCause: "Iron",                     phenomenaPossible: [],          defaultOriginCountries: ["BR","NG","AF","MG"] },
  { species: "tourmaline", variety: "pink-tourmaline",       label: "Pink Tourmaline",      clarityType: 2, defaultCutStyle: "mixed",   colorCause: "Manganese",                phenomenaPossible: [],          defaultOriginCountries: ["BR","NG","MZ","US","AF"] },
  { species: "tourmaline", variety: "yellow-tourmaline",     label: "Yellow Tourmaline",    clarityType: 2, defaultCutStyle: "mixed",   colorCause: "Manganese",                phenomenaPossible: [],          defaultOriginCountries: ["KE","TZ","BR","ZM"] },
  { species: "tourmaline", variety: "cats-eye-tourmaline",   label: "Cat's Eye Tourmaline", clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Silk inclusions",         phenomenaPossible: ["cats-eye"], defaultOriginCountries: ["BR","MZ","AF"] },

  /* ── Garnet ── */
  { species: "garnet", variety: "tsavorite",           label: "Tsavorite",          clarityType: 2, defaultCutStyle: "mixed",    colorCause: "Chromium + Vanadium",  phenomenaPossible: [],          defaultOriginCountries: ["KE","TZ","MG"], note: "Green grossular garnet. Discovered 1967 in Tsavo, Kenya." },
  { species: "garnet", variety: "demantoid",           label: "Demantoid",          clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Chromium (andradite)", phenomenaPossible: [],          defaultOriginCountries: ["RU","NA","MG","IT","IR"], note: "Russian Ural with horsetail inclusions is benchmark." },
  { species: "garnet", variety: "rhodolite",           label: "Rhodolite",          clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Fe + Mg (pyrope-almandine)", phenomenaPossible: [],    defaultOriginCountries: ["TZ","MZ","IN","LK","US"] },
  { species: "garnet", variety: "spessartine",         label: "Spessartine",        clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Manganese",            phenomenaPossible: [],          defaultOriginCountries: ["NG","NA","MZ","MG"] },
  { species: "garnet", variety: "mandarin-garnet",     label: "Mandarin Garnet",    clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Mn-rich spessartine",   phenomenaPossible: [],          defaultOriginCountries: ["NA","NG","MZ"], note: "Orange spessartine branded as Mandarin." },
  { species: "garnet", variety: "pyrope",              label: "Pyrope",             clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Magnesium",            phenomenaPossible: [],          defaultOriginCountries: ["CZ","ZA","US","AU"] },
  { species: "garnet", variety: "almandine",           label: "Almandine",          clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Iron",                 phenomenaPossible: [],          defaultOriginCountries: ["IN","MG","US","BR"] },
  { species: "garnet", variety: "mali-garnet",         label: "Mali Garnet",        clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Grossular-andradite mix", phenomenaPossible: [],       defaultOriginCountries: ["ML"] },
  { species: "garnet", variety: "color-change-garnet", label: "Color-Change Garnet", clarityType: 2, defaultCutStyle: "mixed",    colorCause: "Pyrope-spessartine + V", phenomenaPossible: ["color-change"], defaultOriginCountries: ["TZ","MG","KE"] },

  /* ── Spinel ── */
  { species: "spinel", variety: "red-spinel",      label: "Red Spinel",      clarityType: 2, defaultCutStyle: "mixed", colorCause: "Chromium",   phenomenaPossible: [], defaultOriginCountries: ["MM","TJ","VN","TZ","LK"], note: "Historically confused with ruby. Burma (Mogok) is top." },
  { species: "spinel", variety: "pink-spinel",     label: "Pink Spinel",     clarityType: 2, defaultCutStyle: "mixed", colorCause: "Chromium",   phenomenaPossible: [], defaultOriginCountries: ["MM","TZ","VN","TJ"] },
  { species: "spinel", variety: "cobalt-spinel",   label: "Cobalt Spinel",   clarityType: 2, defaultCutStyle: "mixed", colorCause: "Cobalt",     phenomenaPossible: [], defaultOriginCountries: ["VN","LK","TZ"], note: "Rare deep blue. Vietnam (Luc Yen) is the benchmark." },
  { species: "spinel", variety: "mahenge-spinel",  label: "Mahenge Spinel",  clarityType: 2, defaultCutStyle: "mixed", colorCause: "Cr + Fe",     phenomenaPossible: [], defaultOriginCountries: ["TZ"], note: "Hot pink-red from Mahenge, Tanzania. Discovered 2007." },
  { species: "spinel", variety: "grey-spinel",     label: "Grey Spinel",     clarityType: 2, defaultCutStyle: "mixed", colorCause: "Iron",        phenomenaPossible: [], defaultOriginCountries: ["LK","MM","VN"] },
  { species: "spinel", variety: "flame-spinel",    label: "Flame Spinel",    clarityType: 2, defaultCutStyle: "mixed", colorCause: "Cr + Fe",     phenomenaPossible: [], defaultOriginCountries: ["MM","VN"] },
  { species: "spinel", variety: "black-spinel",    label: "Black Spinel",    clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Fe-rich", phenomenaPossible: [], defaultOriginCountries: ["TH","MG","BR"] },

  /* ── Zoisite ── */
  { species: "zoisite", variety: "tanzanite",    label: "Tanzanite",    clarityType: 1, defaultCutStyle: "mixed",     colorCause: "Vanadium",   phenomenaPossible: [],           defaultOriginCountries: ["TZ"], note: "Only from Merelani, Tanzania. Routinely heat-treated." },
  { species: "zoisite", variety: "thulite",      label: "Thulite",      clarityType: 2, defaultCutStyle: "cabochon",  colorCause: "Manganese",  phenomenaPossible: [],           defaultOriginCountries: ["NO","US","AU"] },
  { species: "zoisite", variety: "green-zoisite", label: "Green Zoisite", clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Vanadium",  phenomenaPossible: [],           defaultOriginCountries: ["TZ","KE"] },

  /* ── Topaz ── */
  { species: "topaz", variety: "imperial-topaz", label: "Imperial Topaz", clarityType: 1, defaultCutStyle: "mixed",     colorCause: "Cr + natural colour", phenomenaPossible: [], defaultOriginCountries: ["BR","RU","PK"], note: "Pink-orange sherry. Ouro Preto, Brazil is benchmark." },
  { species: "topaz", variety: "blue-topaz",     label: "Blue Topaz",     clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Irradiation + heat (not natural)", phenomenaPossible: [], defaultOriginCountries: ["BR","NG","ZA","LK"], note: "Almost always irradiated + heated. London/Swiss/Sky." },
  { species: "topaz", variety: "pink-topaz",     label: "Pink Topaz",     clarityType: 1, defaultCutStyle: "mixed",     colorCause: "Cr",                 phenomenaPossible: [], defaultOriginCountries: ["BR","RU","PK"] },
  { species: "topaz", variety: "sherry-topaz",   label: "Sherry Topaz",    clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Natural",           phenomenaPossible: [], defaultOriginCountries: ["BR","MX","US"] },
  { species: "topaz", variety: "white-topaz",    label: "White Topaz",    clarityType: 1, defaultCutStyle: "brilliant", colorCause: "None",                phenomenaPossible: [], defaultOriginCountries: ["BR","NG","MG"] },

  /* ── Other species singletons ── */
  { species: "peridot",  variety: "peridot",       label: "Peridot",         clarityType: 1, defaultCutStyle: "mixed",     colorCause: "Iron",          phenomenaPossible: [],            defaultOriginCountries: ["MM","PK","US","EG","CN","VN","TZ"], note: "Burma (Pyaung Gaung) top origin. Pakistan (Sapat) also premium." },
  { species: "zircon",   variety: "blue-zircon",   label: "Blue Zircon",     clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Heat treated",   phenomenaPossible: [],            defaultOriginCountries: ["KH","MM","TZ","MG"] },
  { species: "zircon",   variety: "white-zircon",  label: "White Zircon",    clarityType: 1, defaultCutStyle: "brilliant", colorCause: "None",            phenomenaPossible: [],            defaultOriginCountries: ["KH","MG","LK"] },
  { species: "zircon",   variety: "yellow-zircon", label: "Yellow Zircon",   clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Natural",         phenomenaPossible: [],            defaultOriginCountries: ["KH","TZ","MG"] },
  { species: "quartz",   variety: "amethyst",      label: "Amethyst",        clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Fe + irradiation",phenomenaPossible: [],            defaultOriginCountries: ["BR","UY","ZM","MG"] },
  { species: "quartz",   variety: "citrine",       label: "Citrine",         clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Iron",            phenomenaPossible: [],            defaultOriginCountries: ["BR","MG"] },
  { species: "quartz",   variety: "rose-quartz",   label: "Rose Quartz",     clarityType: 1, defaultCutStyle: "cabochon",  colorCause: "Ti + Mn traces",  phenomenaPossible: ["asterism-6"], defaultOriginCountries: ["BR","MG","NA"] },
  { species: "quartz",   variety: "smoky-quartz",  label: "Smoky Quartz",    clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Natural irradiation", phenomenaPossible: [],        defaultOriginCountries: ["BR","CH","MG"] },
  { species: "quartz",   variety: "rock-crystal",  label: "Rock Crystal",    clarityType: 1, defaultCutStyle: "brilliant", colorCause: "None",            phenomenaPossible: [],            defaultOriginCountries: ["BR","CH","US","MG"] },
  { species: "quartz",   variety: "prasiolite",    label: "Prasiolite",      clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Heat-treated amethyst", phenomenaPossible: [],      defaultOriginCountries: ["BR","ZM"] },
  { species: "quartz",   variety: "ametrine",      label: "Ametrine",        clarityType: 1, defaultCutStyle: "step",      colorCause: "Zoned Fe",         phenomenaPossible: [],            defaultOriginCountries: ["BO","BR"] },
  { species: "opal",     variety: "black-opal",    label: "Black Opal",      clarityType: 2, defaultCutStyle: "cabochon",  colorCause: "Silica spheres",   phenomenaPossible: ["play-of-color"], defaultOriginCountries: ["AU"], note: "Lightning Ridge, Australia." },
  { species: "opal",     variety: "white-opal",    label: "White Opal",      clarityType: 2, defaultCutStyle: "cabochon",  colorCause: "Silica spheres",   phenomenaPossible: ["play-of-color"], defaultOriginCountries: ["AU","ET"] },
  { species: "opal",     variety: "boulder-opal",  label: "Boulder Opal",    clarityType: 2, defaultCutStyle: "fancy",     colorCause: "Silica + ironstone", phenomenaPossible: ["play-of-color"], defaultOriginCountries: ["AU"], note: "Queensland." },
  { species: "opal",     variety: "fire-opal",     label: "Fire Opal",       clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Iron",             phenomenaPossible: [],            defaultOriginCountries: ["MX","ET","BR"] },
  { species: "opal",     variety: "welo-opal",     label: "Welo Opal",       clarityType: 1, defaultCutStyle: "cabochon",  colorCause: "Silica spheres",   phenomenaPossible: ["play-of-color"], defaultOriginCountries: ["ET"], note: "Ethiopian Welo, 2008 discovery." },
  { species: "opal",     variety: "crystal-opal",  label: "Crystal Opal",    clarityType: 1, defaultCutStyle: "cabochon",  colorCause: "Silica spheres",   phenomenaPossible: ["play-of-color"], defaultOriginCountries: ["AU","ET"] },
  { species: "jadeite",  variety: "imperial-jadeite", label: "Imperial Jadeite", clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Cr",             phenomenaPossible: [],            defaultOriginCountries: ["MM"], note: "Top-grade translucent emerald-green from Burma." },
  { species: "jadeite",  variety: "lavender-jadeite", label: "Lavender Jadeite", clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Mn + Fe",        phenomenaPossible: [],            defaultOriginCountries: ["MM"] },
  { species: "jadeite",  variety: "jadeite",          label: "Jadeite",          clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Varies",         phenomenaPossible: [],            defaultOriginCountries: ["MM","GT","JP"] },
  { species: "nephrite", variety: "nephrite",         label: "Nephrite",          clarityType: 2, defaultCutStyle: "carving",  colorCause: "Fe",             phenomenaPossible: [],            defaultOriginCountries: ["CN","NZ","RU","CA","US"] },
  { species: "feldspar", variety: "moonstone",        label: "Moonstone",         clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Alkali feldspar layering", phenomenaPossible: ["adularescence"], defaultOriginCountries: ["LK","IN","MM","MG","BR","TZ"], note: "Sri Lankan blue sheen is benchmark." },
  { species: "feldspar", variety: "labradorite",      label: "Labradorite",       clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Lamellar structure", phenomenaPossible: ["labradorescence"], defaultOriginCountries: ["MG","CA","FI","RU"] },
  { species: "feldspar", variety: "sunstone",         label: "Sunstone",          clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Hematite inclusions", phenomenaPossible: ["aventurescence"], defaultOriginCountries: ["US","IN","NO","TZ"] },
  { species: "feldspar", variety: "amazonite",        label: "Amazonite",         clarityType: 2, defaultCutStyle: "cabochon", colorCause: "Lead + water",    phenomenaPossible: [],            defaultOriginCountries: ["BR","US","RU","MG"] },
  { species: "diopside", variety: "chrome-diopside",  label: "Chrome Diopside",   clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Cr",            phenomenaPossible: [],            defaultOriginCountries: ["RU","PK","FI"] },
  { species: "apatite",  variety: "apatite",          label: "Apatite",           clarityType: 1, defaultCutStyle: "brilliant", colorCause: "Mn (blue)",      phenomenaPossible: ["cats-eye"], defaultOriginCountries: ["MG","BR","MX"], note: "Neon blue from Madagascar is premium." },
  { species: "iolite",   variety: "iolite",           label: "Iolite",            clarityType: 2, defaultCutStyle: "mixed",     colorCause: "Fe",              phenomenaPossible: [],            defaultOriginCountries: ["IN","LK","TZ","MG"] },
  { species: "sphene",   variety: "sphene",           label: "Sphene",            clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Fe + Ti",         phenomenaPossible: [],            defaultOriginCountries: ["PK","MG","IT","BR"], note: "High dispersion > diamond." },
  { species: "kyanite",  variety: "kyanite",          label: "Kyanite",           clarityType: 1, defaultCutStyle: "step",      colorCause: "Fe + Ti",         phenomenaPossible: [],            defaultOriginCountries: ["NP","MM","KE","BR"] },
  { species: "benitoite", variety: "benitoite",       label: "Benitoite",         clarityType: 2, defaultCutStyle: "brilliant", colorCause: "Fe + Ti",         phenomenaPossible: [],            defaultOriginCountries: ["US"], note: "State gem of California. Extremely rare." },
];

/** Quick lookup by variety code. */
export const VARIETY_BY_CODE: Record<string, SpeciesVarietyDef> = Object.fromEntries(
  GEM_SPECIES_VARIETIES.map((v) => [v.variety, v]),
) as Record<string, SpeciesVarietyDef>;

/** Bench setting risk for a stone — variety override first (emerald is
    high while beryl's base is medium), then the species base, then
    medium for unknowns. Diamond isn't a gem species: callers treat
    diamonds as "low" themselves (hardest + toughest thing on the bench). */
export function gemSettingRisk(
  species: GemSpecies | string | null | undefined,
  variety?: GemVariety | string | null,
): "low" | "medium" | "high" {
  if (variety) {
    const v = VARIETY_BY_CODE[variety as string];
    if (v?.settingRisk) return v.settingRisk;
    if (v) species = v.species;
  }
  const sp = GEM_SPECIES.find((s) => s.species === species);
  return sp?.settingRisk ?? "medium";
}

/* ─── Free-text → bench setting risk ─── */

function escapeRegExpGem(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* Colour qualifiers / colour-ambiguous words that show up as parenthetical
   "aliases" in gem labels ("Sapphire (Blue)") but are NOT safe to match on
   their own — a bare "blue" / "jade" in free text is almost never the
   stone. Real synonyms (e.g. "titanite" for sphene) are NOT in this set, so
   they stay matchable. */
const GEM_ALIAS_STOPWORDS = new Set([
  "blue", "green", "pink", "red", "yellow", "orange", "purple", "violet",
  "white", "black", "brown", "grey", "gray", "jade",
]);

/* Match phrases for a gem name/label: lowercased, hyphens → spaces. A
   "(parenthetical)" alias is kept ONLY when it's a real synonym (e.g.
   "titanite" for sphene), and dropped when it's a colour-ambiguous word
   ("Blue" / "jade") — promoting those re-introduced colour-word false
   matches. Phrases match whole (word-boundaried), never by sub-word, so a
   colour word inside a compound variety ("green-beryl") can't false-match a
   bare "green". */
function gemNamePhrases(name: string): string[] {
  const phrases: string[] = [];
  const push = (s: string) => {
    const cleaned = s.toLowerCase().replace(/-/g, " ").replace(/\s+/g, " ").trim();
    if (cleaned.length >= 3) phrases.push(cleaned);
  };
  const paren = name.match(/\(([^)]+)\)/);
  if (paren && !GEM_ALIAS_STOPWORDS.has(paren[1].toLowerCase().trim())) push(paren[1]);
  push(name.replace(/\([^)]*\)/g, " "));
  return phrases;
}

/* Whole-word matcher for a gem name, tolerant of the common plural
   ("opal" → opals, "garnet" → garnets, "ruby" → rubies) — the bench
   types "2 emeralds", and missing the plural under-prices the job. */
function gemWordRegex(phrase: string): RegExp {
  if (/y$/.test(phrase)) {
    return new RegExp(`\\b${escapeRegExpGem(phrase.slice(0, -1))}(?:y|ies)\\b`);
  }
  return new RegExp(`\\b${escapeRegExpGem(phrase)}(?:e?s)?\\b`);
}

const RISK_RANK: Record<"low" | "medium" | "high", number> = { low: 0, medium: 1, high: 2 };

/* Precompiled once at module load: every recognised gem name → its bench
   setting risk. Built from the variety labels/codes first (a variety can
   override its species — emerald is high while beryl is medium) then the
   bare species names. */
const GEM_RISK_MATCHERS: { re: RegExp; risk: "low" | "medium" | "high" }[] = (() => {
  const out: { re: RegExp; risk: "low" | "medium" | "high" }[] = [];
  const add = (name: string, risk: "low" | "medium" | "high") => {
    for (const p of gemNamePhrases(name)) out.push({ re: gemWordRegex(p), risk });
  };
  /* Diamond isn't a gem species here — the bench treats it as low. */
  out.push({ re: /\bdiam(?:ond)?s?\b/, risk: "low" });
  for (const v of GEM_SPECIES_VARIETIES) {
    const r = gemSettingRisk(v.species, v.variety);
    add(v.label, r);
    add(v.variety, r);
  }
  for (const s of GEM_SPECIES) {
    if (s.species === "other") continue;
    add(s.label, gemSettingRisk(s.species));
    add(s.species, gemSettingRisk(s.species));
  }
  return out;
})();

/** Scan a free-text stones string (e.g. "Emerald 2,01 ct", "2 emeralds +
    diamonds") for any recognised gem and return the HIGHEST bench setting
    risk among the matches — the most fragile stone drives the bench.
    Diamond counts as "low", and an "emerald cut" diamond is a shape, not a
    high-risk emerald. Returns null when nothing is recognised, so the
    caller can fall back to a baseline (no regression vs. the old
    linked-diamond-only behaviour). */
export function gemRiskFromText(
  text: string | null | undefined,
): "low" | "medium" | "high" | null {
  if (!text || !text.trim()) return null;
  /* Hyphens → spaces, then neutralise "emerald cut" — a diamond shape that
     would otherwise match the emerald gem and win on highest-risk. */
  const hay = ` ${text
    .toLowerCase()
    .replace(/-/g, " ")
    .replace(/\bemerald\s+cut\b/g, " ")
    .replace(/\s+/g, " ")} `;
  let best: "low" | "medium" | "high" | null = null;
  for (const m of GEM_RISK_MATCHERS) {
    if (m.re.test(hay) && (best === null || RISK_RANK[m.risk] > RISK_RANK[best])) best = m.risk;
  }
  return best;
}

/* ─── Trade colour calls ─── */

export type GemPhenomenon =
  | "asterism-6"
  | "asterism-12"
  | "cats-eye"
  | "color-change"
  | "adularescence"
  | "labradorescence"
  | "play-of-color"
  | "iridescence"
  | "aventurescence";

export const PHENOMENA_LABELS: Record<GemPhenomenon, string> = {
  "asterism-6": "6-Ray Star",
  "asterism-12": "12-Ray Star",
  "cats-eye": "Cat's Eye",
  "color-change": "Color-Change",
  "adularescence": "Adularescence",
  "labradorescence": "Labradorescence",
  "play-of-color": "Play-of-Color",
  "iridescence": "Iridescence",
  "aventurescence": "Aventurescence",
};

export type TradeColorCall = {
  code: string;
  label: string;
  description: string;
  issuedBy: string[]; // lab codes that issue this call
  appliesTo: GemVariety[];
  swatchColor: string; // rough CSS colour for the picker swatch
};

/** Lab-issued trade colour calls. Dealers talk in these names; labs grade the
    Munsell values and decide whether the stone earns the call. */
export const TRADE_COLOR_CALLS: TradeColorCall[] = [
  { code: "pigeon-blood",    label: "Pigeon Blood",     description: "Vivid red with slight fluorescent reaction, high Cr, low Fe. GRS criterion 1996, updated 2017.",                               issuedBy: ["GRS", "SSEF", "GUB", "LOTUS", "AIGS"],           appliesTo: ["ruby","star-ruby"],                                      swatchColor: "#B71C1C" },
  { code: "royal-blue",      label: "Royal Blue",       description: "Strong saturation blue, pure or very slight purplish. Slight inky reflectance in dim light.",                                    issuedBy: ["GRS", "SSEF", "GUB", "GIA_GEM", "AGL"],          appliesTo: ["sapphire"],                                              swatchColor: "#1A237E" },
  { code: "cornflower-blue", label: "Cornflower Blue",  description: "Velvety medium-light blue with slight violetish modifier. Classic Kashmir descriptor.",                                          issuedBy: ["SSEF", "GUB", "GIA_GEM", "GRS"],                 appliesTo: ["sapphire"],                                              swatchColor: "#3F51B5" },
  { code: "padparadscha",    label: "Padparadscha",      description: "Pinkish-orange to orangey-pink. Both pink and orange must be clearly present (lotus flower).",                                  issuedBy: ["SSEF", "GUB", "GIA_GEM", "AGL", "LOTUS"],        appliesTo: ["padparadscha","pink-sapphire","orange-sapphire"],        swatchColor: "#FF8A65" },
  { code: "muzo-green",      label: "Muzo Green",       description: "Slightly bluish-green, medium to medium-dark tone, vivid saturation. Classic Colombian (Muzo) description.",                    issuedBy: ["GUB", "SSEF"],                                    appliesTo: ["emerald"],                                               swatchColor: "#00796B" },
  { code: "vivid-green",     label: "Vivid Green",      description: "Strong saturation green without brown overtone. Lotus/GRS call for top-tier emerald and tsavorite.",                            issuedBy: ["LOTUS", "GRS"],                                   appliesTo: ["emerald","tsavorite","chrome-tourmaline"],              swatchColor: "#2E7D32" },
  { code: "santa-maria",     label: "Santa Maria",      description: "Strong saturation medium-dark blue aquamarine. Classic Brazilian (Santa Maria) descriptor.",                                    issuedBy: ["SSEF", "GRS"],                                    appliesTo: ["aquamarine"],                                            swatchColor: "#0277BD" },
  { code: "imperial",        label: "Imperial (Topaz)", description: "Orange-pink to sherry. Specifically for natural-colour topaz, typically Ouro Preto, Brazil.",                                    issuedBy: ["GRS", "GUB"],                                     appliesTo: ["imperial-topaz"],                                        swatchColor: "#EF6C00" },
  { code: "neon-blue",       label: "Neon Blue",        description: "Highly saturated, electric blue-green from copper. Classic GRS call for Paraíba tourmaline.",                                   issuedBy: ["GRS", "SSEF", "GUB", "GIA_GEM"],                 appliesTo: ["paraiba"],                                               swatchColor: "#00BCD4" },
  { code: "mahenge-pink",    label: "Mahenge Pink",     description: "Hot pink-red spinel from Mahenge, Tanzania (discovered 2007). GRS call.",                                                        issuedBy: ["GRS"],                                            appliesTo: ["mahenge-spinel","red-spinel","pink-spinel"],            swatchColor: "#E91E63" },
  { code: "jedi-red",        label: "Jedi Red (Spinel)", description: "Pure vivid red spinel with no brown or orange. Informal trade call for Burma spinel.",                                           issuedBy: ["GRS"],                                            appliesTo: ["red-spinel"],                                            swatchColor: "#D32F2F" },
  { code: "cobalt-blue",     label: "Cobalt Blue",      description: "Deeply saturated neon blue spinel caused by cobalt. Vietnamese Luc Yen or Sri Lankan.",                                          issuedBy: ["GRS", "SSEF", "GUB"],                             appliesTo: ["cobalt-spinel"],                                         swatchColor: "#283593" },
  { code: "russian-green",   label: "Russian Green",    description: "Strong green demantoid with horsetail inclusions. Exclusively Russian (Ural) origin.",                                            issuedBy: ["GUB", "SSEF"],                                    appliesTo: ["demantoid"],                                             swatchColor: "#388E3C" },
];

/* ─── GIA Munsell colour system ─── */

/** GIA uses 31 hue positions around the colour wheel. We include the commonly
    used subset for speed; the picker adds uncommon positions on demand. */
export type GemColorHue =
  | "R" | "rO" | "O" | "yO" | "Y" | "gY"
  | "ygG" | "sgG" | "G" | "bG"
  | "gB" | "vB" | "B"
  | "bP" | "V" | "bV" | "P" | "rP" | "RP" | "stgRP"
  | "brR" | "pR";

export type HueDef = {
  code: GemColorHue;
  label: string;
  family: "warm" | "cool" | "neutral";
  swatch: string;  // CSS colour approximating a vivid (tone 5, sat 6) stone
};

export const GEM_HUES: HueDef[] = [
  { code: "R",     label: "Red",                    family: "warm", swatch: "#D32F2F" },
  { code: "rO",    label: "Reddish Orange",         family: "warm", swatch: "#E64A19" },
  { code: "O",     label: "Orange",                 family: "warm", swatch: "#F57C00" },
  { code: "yO",    label: "Yellowish Orange",       family: "warm", swatch: "#FF9800" },
  { code: "Y",     label: "Yellow",                 family: "warm", swatch: "#FDD835" },
  { code: "gY",    label: "Greenish Yellow",        family: "warm", swatch: "#CDDC39" },
  { code: "ygG",   label: "Yellowish Green",        family: "cool", swatch: "#9CCC65" },
  { code: "sgG",   label: "Strongly Green",         family: "cool", swatch: "#4CAF50" },
  { code: "G",     label: "Green",                  family: "cool", swatch: "#2E7D32" },
  { code: "bG",    label: "Bluish Green",           family: "cool", swatch: "#00796B" },
  { code: "gB",    label: "Greenish Blue",          family: "cool", swatch: "#0097A7" },
  { code: "vB",    label: "Very Slightly Greenish Blue", family: "cool", swatch: "#0288D1" },
  { code: "B",     label: "Blue",                   family: "cool", swatch: "#1565C0" },
  { code: "bP",    label: "Bluish Purple",          family: "cool", swatch: "#512DA8" },
  { code: "V",     label: "Violet",                 family: "cool", swatch: "#6A1B9A" },
  { code: "bV",    label: "Bluish Violet",          family: "cool", swatch: "#4527A0" },
  { code: "P",     label: "Purple",                 family: "cool", swatch: "#8E24AA" },
  { code: "rP",    label: "Reddish Purple",         family: "warm", swatch: "#AD1457" },
  { code: "RP",    label: "Red-Purple",             family: "warm", swatch: "#C2185B" },
  { code: "stgRP", label: "Strongly Reddish Purple", family: "warm", swatch: "#E91E63" },
  { code: "brR",   label: "Brownish Red",           family: "warm", swatch: "#BF360C" },
  { code: "pR",    label: "Purplish Red",           family: "warm", swatch: "#880E4F" },
];

/** Tone scale 2–8 (GIA uses only these seven values). */
export const GEM_TONES = [2, 3, 4, 5, 6, 7, 8] as const;
export type GemColorTone = typeof GEM_TONES[number];

export const TONE_LABELS: Record<GemColorTone, string> = {
  2: "Very Light",
  3: "Light",
  4: "Medium Light",
  5: "Medium",
  6: "Medium Dark",
  7: "Dark",
  8: "Very Dark",
};

/** Saturation 1–6 — meaning differs for warm vs cool hues. */
export const GEM_SATURATIONS = [1, 2, 3, 4, 5, 6] as const;
export type GemColorSaturation = typeof GEM_SATURATIONS[number];

export const SATURATION_LABELS_WARM: Record<GemColorSaturation, string> = {
  1: "Brownish",
  2: "Slightly Brownish",
  3: "Very Slightly Brownish",
  4: "Moderately Strong",
  5: "Strong",
  6: "Vivid",
};

export const SATURATION_LABELS_COOL: Record<GemColorSaturation, string> = {
  1: "Grayish",
  2: "Slightly Grayish",
  3: "Very Slightly Grayish",
  4: "Moderately Strong",
  5: "Strong",
  6: "Vivid",
};

/** Build the GIA-style colour code from hue/tone/saturation, e.g. `slR 5/5`. */
export function buildMunsellCode(hue: GemColorHue, tone: GemColorTone, saturation: GemColorSaturation): string {
  return `${hue} ${tone}/${saturation}`;
}

/* ─── Clarity ─── */

/** GIA clarity types for coloured stones — inclusion expectation by variety. */
export type ClarityType = 1 | 2 | 3;

export const CLARITY_TYPE_LABELS: Record<ClarityType, string> = {
  1: "Type I — usually eye-clean",
  2: "Type II — usually included",
  3: "Type III — always included",
};

export const CLARITY_TYPE_DESCRIPTIONS: Record<ClarityType, string> = {
  1: "Gems that are expected to be inclusion-free (aquamarine, morganite, blue topaz, tanzanite). SI on a Type I stone is a big disclosure.",
  2: "Gems that usually contain some inclusions (ruby, sapphire, alexandrite, spinel, garnet). SI is the market standard.",
  3: "Gems that almost always contain eye-visible inclusions (emerald, red beryl, watermelon tourmaline). Eye-clean is extraordinary.",
};

/** Clarity grades for coloured stones. No VVS1/VVS2 split like diamonds. */
export type GemClarityGrade =
  | "LC"   // Loupe Clean
  | "EC"   // Eye Clean
  | "VVS"
  | "VS"
  | "SI1" | "SI2"
  | "I1" | "I2" | "I3";

export const GEM_CLARITY_GRADES: Array<{ code: GemClarityGrade; label: string; short: string }> = [
  { code: "LC",  label: "Loupe Clean", short: "LC" },
  { code: "EC",  label: "Eye Clean", short: "EC" },
  { code: "VVS", label: "Very Very Slightly Included", short: "VVS" },
  { code: "VS",  label: "Very Slightly Included", short: "VS" },
  { code: "SI1", label: "Slightly Included 1", short: "SI1" },
  { code: "SI2", label: "Slightly Included 2", short: "SI2" },
  { code: "I1",  label: "Included 1", short: "I1" },
  { code: "I2",  label: "Included 2", short: "I2" },
  { code: "I3",  label: "Included 3", short: "I3" },
];

/* ─── Treatments (CIBJO / AGTA disclosure codes) ─── */

export type TreatmentCode =
  | "N"
  | "H"
  | "H(a)"
  | "H(b)"
  | "HF"
  | "O"
  | "F1" | "F2" | "F3"
  | "F"
  | "R"
  | "U"
  | "C"
  | "D"
  | "W"
  | "B"
  | "LD";

export type TreatmentSummary = "none" | "minor" | "moderate" | "significant";

export const TREATMENT_SUMMARY_LABELS: Record<TreatmentSummary, string> = {
  none: "None / Untreated",
  minor: "Minor enhancement",
  moderate: "Moderate enhancement",
  significant: "Significant enhancement",
};

export const TREATMENT_SUMMARY_TONE: Record<TreatmentSummary, "green" | "blue" | "orange" | "red"> = {
  none: "green",
  minor: "blue",
  moderate: "orange",
  significant: "red",
};

export type TreatmentDef = {
  code: TreatmentCode;
  label: string;
  description: string;
  /** Which species/varieties this treatment commonly applies to. */
  commonFor: GemVariety[] | "all";
  /** Default severity if selected without an explicit tier. */
  defaultSeverity: TreatmentSummary;
  /** Is this the "no enhancement" state? */
  isUntreated: boolean;
};

export const GEM_TREATMENTS: TreatmentDef[] = [
  { code: "N",    label: "None / Untreated",        description: "No enhancement. Natural state. Premium multiplier for rubies, sapphires, emeralds.",                              commonFor: "all",                                                                                        defaultSeverity: "none",        isUntreated: true  },
  { code: "H",    label: "Heating (Standard)",      description: "Thermal enhancement to improve color and/or clarity. Standard disclosure — permanent and stable.",                 commonFor: ["ruby","sapphire","pink-sapphire","yellow-sapphire","tanzanite","aquamarine","blue-zircon"], defaultSeverity: "minor",       isUntreated: false },
  { code: "H(a)", label: "Heat — Low Temperature",  description: "Mild thermal treatment (~1200–1400°C). Disclosed as low-temp heat. Common Bangkok heat for ruby/sapphire.",         commonFor: ["ruby","sapphire","padparadscha","pink-sapphire"],                                           defaultSeverity: "minor",       isUntreated: false },
  { code: "H(b)", label: "Heat — High Temperature", description: "Aggressive thermal treatment (>1600°C) often in a reducing atmosphere. Disclosed as high-temp heat.",               commonFor: ["ruby","sapphire"],                                                                          defaultSeverity: "moderate",    isUntreated: false },
  { code: "HF",   label: "Heat + Flux / Residue",   description: "Heated with borax/flux inside fractures — leaves visible residue under 10× magnification. Significant disclosure.", commonFor: ["ruby","sapphire"],                                                                          defaultSeverity: "moderate",    isUntreated: false },
  { code: "O",    label: "Oiling (Generic)",         description: "Colourless oils/waxes/resins filling surface-breaking fissures. For emerald use F1/F2/F3 tiers instead.",           commonFor: ["emerald","ruby","rubellite","indicolite"],                                                   defaultSeverity: "minor",       isUntreated: false },
  { code: "F1",   label: "Oil — Minor (F1)",        description: "Minor oiling: small amount of cedar wood oil or similar in minor fissures. Eye-observable difference minimal.",    commonFor: ["emerald"],                                                                                  defaultSeverity: "minor",       isUntreated: false },
  { code: "F2",   label: "Oil — Moderate (F2)",     description: "Moderate oiling: noticeable filler presence, more extensive fissure filling. Market standard for commercial emerald.", commonFor: ["emerald"],                                                                             defaultSeverity: "moderate",    isUntreated: false },
  { code: "F3",   label: "Oil — Significant (F3)",  description: "Significant oiling: extensive filler, often polymer resin (Palma, OptiCoat, ExCel). Major value impact.",          commonFor: ["emerald"],                                                                                  defaultSeverity: "significant", isUntreated: false },
  { code: "F",    label: "Filling — Glass / Resin", description: "Non-colourless filling (lead glass, polymer, epoxy). Major disclosure. 'Composite ruby' is in this category.",      commonFor: ["ruby","sapphire","emerald"],                                                                defaultSeverity: "significant", isUntreated: false },
  { code: "R",    label: "Irradiation",             description: "Electron, gamma, or neutron bombardment to change colour. Standard for blue topaz, some sapphires.",                commonFor: ["blue-topaz","yellow-sapphire","blue-zircon"],                                               defaultSeverity: "minor",       isUntreated: false },
  { code: "U",    label: "Diffusion",               description: "Surface or beryllium (Be) lattice diffusion. Major disclosure — alters colour via chemical diffusion under heat.",  commonFor: ["sapphire","padparadscha","yellow-sapphire"],                                                defaultSeverity: "significant", isUntreated: false },
  { code: "C",    label: "Coating",                 description: "Surface coating (metallic, organic) to alter colour or appearance. Not permanent.",                                  commonFor: ["blue-topaz","rock-crystal","amethyst","citrine"],                                            defaultSeverity: "moderate",    isUntreated: false },
  { code: "D",    label: "Dyeing",                  description: "Addition of colouring agent. Standard for some jade, chalcedony, pearls.",                                          commonFor: ["jadeite","nephrite"],                                                                       defaultSeverity: "moderate",    isUntreated: false },
  { code: "W",    label: "Waxing / Impregnation",   description: "Wax or polymer impregnation to improve surface appearance. Standard for B-jade and some turquoise.",                commonFor: ["jadeite","nephrite"],                                                                       defaultSeverity: "moderate",    isUntreated: false },
  { code: "B",    label: "Bleaching",               description: "Chemical removal of colour (acid, peroxide). Often combined with polymer impregnation on jadeite.",                 commonFor: ["jadeite"],                                                                                  defaultSeverity: "significant", isUntreated: false },
  { code: "LD",   label: "Laser Drilling",          description: "Laser bore-hole to reach and remove dark inclusions. More common on diamonds; occasional on coloured stones.",      commonFor: [],                                                                                           defaultSeverity: "minor",       isUntreated: false },
];

export const TREATMENT_BY_CODE: Record<string, TreatmentDef> = Object.fromEntries(
  GEM_TREATMENTS.map((t) => [t.code, t]),
);

/* ─── Origin (country → region → mine) ─── */

/** Minimal country table with flag emoji. Only countries relevant to
    coloured-stone production are listed — expand via Settings. */
export type GemCountry = {
  code: string;  // ISO-2
  name: string;
  flag: string;
};

export const GEM_COUNTRIES: GemCountry[] = [
  { code: "MM", name: "Myanmar (Burma)", flag: "🇲🇲" },
  { code: "LK", name: "Sri Lanka (Ceylon)", flag: "🇱🇰" },
  { code: "IN", name: "India (Kashmir)",   flag: "🇮🇳" },
  { code: "CO", name: "Colombia",           flag: "🇨🇴" },
  { code: "ZM", name: "Zambia",             flag: "🇿🇲" },
  { code: "BR", name: "Brazil",             flag: "🇧🇷" },
  { code: "MZ", name: "Mozambique",         flag: "🇲🇿" },
  { code: "TZ", name: "Tanzania",           flag: "🇹🇿" },
  { code: "KE", name: "Kenya",              flag: "🇰🇪" },
  { code: "MG", name: "Madagascar",         flag: "🇲🇬" },
  { code: "TH", name: "Thailand",           flag: "🇹🇭" },
  { code: "AF", name: "Afghanistan",        flag: "🇦🇫" },
  { code: "PK", name: "Pakistan",           flag: "🇵🇰" },
  { code: "RU", name: "Russia",             flag: "🇷🇺" },
  { code: "TJ", name: "Tajikistan",         flag: "🇹🇯" },
  { code: "VN", name: "Vietnam",            flag: "🇻🇳" },
  { code: "KH", name: "Cambodia",           flag: "🇰🇭" },
  { code: "AU", name: "Australia",          flag: "🇦🇺" },
  { code: "US", name: "USA",                flag: "🇺🇸" },
  { code: "NG", name: "Nigeria",            flag: "🇳🇬" },
  { code: "ZW", name: "Zimbabwe",           flag: "🇿🇼" },
  { code: "ZA", name: "South Africa",       flag: "🇿🇦" },
  { code: "NA", name: "Namibia",            flag: "🇳🇦" },
  { code: "ML", name: "Mali",               flag: "🇲🇱" },
  { code: "ET", name: "Ethiopia",           flag: "🇪🇹" },
  { code: "EG", name: "Egypt",              flag: "🇪🇬" },
  { code: "CN", name: "China",              flag: "🇨🇳" },
  { code: "JP", name: "Japan",              flag: "🇯🇵" },
  { code: "GT", name: "Guatemala",          flag: "🇬🇹" },
  { code: "MX", name: "Mexico",             flag: "🇲🇽" },
  { code: "BO", name: "Bolivia",            flag: "🇧🇴" },
  { code: "UY", name: "Uruguay",            flag: "🇺🇾" },
  { code: "IR", name: "Iran",               flag: "🇮🇷" },
  { code: "IT", name: "Italy",              flag: "🇮🇹" },
  { code: "CZ", name: "Czech Republic",     flag: "🇨🇿" },
  { code: "FI", name: "Finland",            flag: "🇫🇮" },
  { code: "NO", name: "Norway",             flag: "🇳🇴" },
  { code: "CH", name: "Switzerland",        flag: "🇨🇭" },
  { code: "CA", name: "Canada",             flag: "🇨🇦" },
  { code: "NZ", name: "New Zealand",        flag: "🇳🇿" },
  { code: "UA", name: "Ukraine",            flag: "🇺🇦" },
  { code: "NP", name: "Nepal",              flag: "🇳🇵" },
];

export const COUNTRY_BY_CODE: Record<string, GemCountry> = Object.fromEntries(
  GEM_COUNTRIES.map((c) => [c.code, c]),
);

/** Region / mine catalogue — keyed by country. */
export type GemRegion = {
  country: string;
  region: string;
  mines?: string[];
  premium: "standard" | "premium" | "benchmark";
  varieties: GemVariety[];
  note?: string;
};

export const GEM_ORIGINS: GemRegion[] = [
  /* Corundum — Myanmar */
  { country: "MM", region: "Mogok", mines: ["Mogok Valley", "Man Sin (spinel)"], premium: "benchmark", varieties: ["ruby","star-ruby","sapphire","red-spinel","pink-spinel"], note: "Pigeon Blood rubies. Historical benchmark for red corundum." },
  { country: "MM", region: "Mong Hsu", mines: ["Mong Hsu"],                       premium: "premium",   varieties: ["ruby"], note: "Discovered 1992, commercial ruby source, heat-treated routinely." },
  { country: "MM", region: "Namya",    mines: ["Namya"],                          premium: "premium",   varieties: ["ruby","sapphire"] },

  /* Corundum — Kashmir, India */
  { country: "IN", region: "Kashmir", mines: ["Padar", "Jammu & Kashmir"], premium: "benchmark", varieties: ["sapphire"], note: "Extinct production. Velvety cornflower blue — highest prices at auction." },
  { country: "IN", region: "Orissa",  mines: ["Kalahandi"],                 premium: "standard",  varieties: ["ruby","sapphire"] },

  /* Corundum — Sri Lanka (Ceylon) */
  { country: "LK", region: "Ratnapura",  mines: ["Elahera","Ratnapura gravels"], premium: "premium", varieties: ["sapphire","padparadscha","ruby","star-sapphire","moonstone","red-spinel","alexandrite"] },
  { country: "LK", region: "Balangoda",  mines: ["Balangoda"],                    premium: "premium", varieties: ["sapphire","padparadscha","pink-sapphire"] },
  { country: "LK", region: "Elahera",    mines: ["Elahera"],                       premium: "standard", varieties: ["sapphire","chrysoberyl","alexandrite"] },

  /* Corundum — Madagascar */
  { country: "MG", region: "Ilakaka",     mines: ["Ilakaka"],                     premium: "standard", varieties: ["sapphire","pink-sapphire","yellow-sapphire"], note: "Discovered 1998, now major world source of blue sapphire." },
  { country: "MG", region: "Andranondambo", mines: ["Andranondambo"],             premium: "premium",   varieties: ["sapphire"], note: "Discovered 1993, dark blue sapphire." },

  /* Corundum — Mozambique */
  { country: "MZ", region: "Montepuez",   mines: ["Montepuez"],                   premium: "premium",  varieties: ["ruby"], note: "Since 2009; now the world's largest ruby producer. Heated routinely." },

  /* Corundum — Tanzania */
  { country: "TZ", region: "Longido",     mines: ["Longido"],                     premium: "standard", varieties: ["ruby"] },
  { country: "TZ", region: "Winza",       mines: ["Winza"],                       premium: "premium",  varieties: ["ruby"], note: "Discovered 2007 — pure vivid red with low Fe." },
  { country: "TZ", region: "Merelani",    mines: ["Merelani Hills"],              premium: "benchmark", varieties: ["tanzanite","tsavorite","green-zoisite"], note: "Only known source of tanzanite." },
  { country: "TZ", region: "Mahenge",     mines: ["Mahenge"],                     premium: "benchmark", varieties: ["mahenge-spinel","pink-spinel","red-spinel"], note: "Hot pink-red spinel discovered 2007." },
  { country: "TZ", region: "Umba Valley", mines: ["Umba"],                        premium: "standard", varieties: ["sapphire","pink-sapphire","ruby"] },

  /* Corundum — Thailand */
  { country: "TH", region: "Chanthaburi", mines: ["Chanthaburi","Trat"],          premium: "standard", varieties: ["ruby","sapphire","black-spinel"], note: "Chanthaburi is Thailand's gem trading capital." },

  /* Corundum — Australia */
  { country: "AU", region: "Anakie",      mines: ["Anakie","Rubyvale","Sapphire"], premium: "standard", varieties: ["sapphire","parti-sapphire","star-sapphire"] },
  { country: "AU", region: "New England", mines: ["Inverell"],                     premium: "standard", varieties: ["sapphire","parti-sapphire"] },
  { country: "AU", region: "Lightning Ridge", mines: ["Lightning Ridge"],          premium: "benchmark", varieties: ["black-opal"] },
  { country: "AU", region: "Coober Pedy", mines: ["Coober Pedy"],                  premium: "premium",   varieties: ["white-opal","crystal-opal"] },
  { country: "AU", region: "Queensland",  mines: ["Koroit","Yowah"],              premium: "premium",   varieties: ["boulder-opal"] },

  /* Beryl — Colombia */
  { country: "CO", region: "Muzo",         mines: ["Muzo","La Pita"],              premium: "benchmark", varieties: ["emerald"], note: "Benchmark for bluish-green emerald." },
  { country: "CO", region: "Chivor",       mines: ["Chivor"],                       premium: "benchmark", varieties: ["emerald"], note: "Slightly lighter, more bluish-green than Muzo." },
  { country: "CO", region: "Coscuez",      mines: ["Coscuez"],                      premium: "premium",   varieties: ["emerald"] },

  /* Beryl — Zambia */
  { country: "ZM", region: "Kagem",        mines: ["Kagem Kafubu"],                 premium: "premium", varieties: ["emerald","aquamarine"], note: "World's largest single emerald mine (Gemfields)." },
  { country: "ZM", region: "Musakashi",    mines: ["Musakashi"],                    premium: "standard", varieties: ["emerald"] },

  /* Beryl — Brazil */
  { country: "BR", region: "Itabira",     mines: ["Belmont","Itabira"],            premium: "premium",   varieties: ["emerald"] },
  { country: "BR", region: "Nova Era",    mines: ["Nova Era"],                     premium: "standard",  varieties: ["emerald","alexandrite"] },
  { country: "BR", region: "Santa Maria", mines: ["Santa Maria de Itabira"],       premium: "benchmark", varieties: ["aquamarine"], note: "Classic Santa Maria aquamarine." },
  { country: "BR", region: "Batalha",     mines: ["Batalha"],                      premium: "premium",   varieties: ["paraiba"], note: "Original paraíba discovery, 1987." },
  { country: "BR", region: "Ouro Preto",  mines: ["Ouro Preto"],                   premium: "benchmark", varieties: ["imperial-topaz"] },
  { country: "BR", region: "Cruzeiro",    mines: ["Cruzeiro"],                     premium: "premium",   varieties: ["rubellite","green-tourmaline","indicolite","watermelon-tourmaline"] },
  { country: "BR", region: "Hematita",    mines: ["Hematita"],                     premium: "premium",   varieties: ["alexandrite"], note: "Only world-class alexandrite source since Ural decline." },
  { country: "BR", region: "Minas Gerais", mines: ["Minas Gerais (general)"],      premium: "standard",  varieties: ["amethyst","citrine","morganite","aquamarine"] },

  /* Beryl — Afghanistan */
  { country: "AF", region: "Panjshir",    mines: ["Panjshir Valley"],              premium: "premium",  varieties: ["emerald"] },
  { country: "AF", region: "Jegdalek",    mines: ["Jegdalek"],                     premium: "premium",  varieties: ["ruby"] },

  /* Tourmaline — Paraíba */
  { country: "MZ", region: "Mavuco",      mines: ["Mavuco","Namanhumbir"],        premium: "premium",  varieties: ["paraiba"] },
  { country: "NG", region: "Ofiki",       mines: ["Ofiki","Ilorin"],              premium: "standard", varieties: ["paraiba"] },

  /* Garnet — Tsavorite */
  { country: "KE", region: "Tsavo",       mines: ["Kuranze","Taita-Taveta"],      premium: "benchmark", varieties: ["tsavorite"], note: "Discovered 1967 by Campbell Bridges." },

  /* Garnet — Demantoid Russia */
  { country: "RU", region: "Ural Mountains", mines: ["Bobrovka","Sissertsky"],    premium: "benchmark", varieties: ["demantoid","alexandrite"], note: "Classic horsetail demantoid; historical alexandrite." },

  /* Spinel — Tajikistan */
  { country: "TJ", region: "Pamir",       mines: ["Kuh-i-Lal"],                   premium: "benchmark", varieties: ["red-spinel","pink-spinel"], note: "Historic 'Balas ruby' source." },

  /* Spinel — Vietnam */
  { country: "VN", region: "Luc Yen",     mines: ["Luc Yen","An Phu"],            premium: "benchmark", varieties: ["cobalt-spinel","red-spinel"], note: "Discovered 1987. World-class cobalt spinel." },

  /* Nigeria generic */
  { country: "NG", region: "Edoukou",     mines: ["Edoukou"],                     premium: "standard",  varieties: ["rubellite","mandarin-garnet","spessartine"] },
  { country: "NG", region: "Ilorin",      mines: ["Ilorin"],                      premium: "standard",  varieties: ["paraiba"] },

  /* Pakistan */
  { country: "PK", region: "Swat",        mines: ["Swat Valley"],                 premium: "premium",   varieties: ["emerald"] },
  { country: "PK", region: "Sapat",       mines: ["Sapat"],                       premium: "benchmark", varieties: ["peridot"], note: "World's finest peridot, discovered 1990s." },
  { country: "PK", region: "Katlang",     mines: ["Katlang"],                     premium: "benchmark", varieties: ["pink-topaz"], note: "Katlang pink topaz." },

  /* USA */
  { country: "US", region: "Montana",     mines: ["Yogo Gulch"],                  premium: "premium",   varieties: ["sapphire"], note: "Yogo cornflower-blue sapphire — Montana benchmark." },
  { country: "US", region: "Utah",        mines: ["Wah Wah Mts"],                 premium: "benchmark", varieties: ["red-beryl"], note: "Only world source of red beryl." },
  { country: "US", region: "California",  mines: ["San Benito County"],           premium: "benchmark", varieties: ["benitoite"], note: "State gem; only source of gem benitoite." },

  /* Ethiopia */
  { country: "ET", region: "Welo",        mines: ["Welo"],                        premium: "benchmark", varieties: ["welo-opal","white-opal","crystal-opal"], note: "Discovered 2008." },
  { country: "ET", region: "Shakiso",     mines: ["Shakiso"],                     premium: "premium",   varieties: ["emerald"] },
];

/* ─── Gem grading labs ─── */

export type GemLab = {
  code: string;
  name: string;
  country: string;
  specialty: string;
  isActive: boolean;
};

/** Gem grading labs. Labs relevant to coloured stones only — diamond labs
    (GIA, HRD, IGI, AGS) live in carats-settings.ts. GIA_GEM is a distinct
    entry because GIA's gem-identification/origin service is separate from
    their diamond grading. */
export const GEM_LABS: GemLab[] = [
  { code: "SSEF",        name: "Swiss Gemmological Institute (SSEF)",       country: "Switzerland", specialty: "Origin determination, treatment detection — auction-standard Swiss reference.",              isActive: true },
  { code: "GUB",         name: "Gübelin Gem Lab",                           country: "Switzerland", specialty: "Origin reports, research. Gübelin + SSEF = 'Swiss double' for auction stones.",              isActive: true },
  { code: "GRS",         name: "GRS GemResearch Swisslab",                  country: "Switzerland", specialty: "Color grading (Pigeon Blood, Royal Blue, Vivid), origin. Dominant in Asian market.",         isActive: true },
  { code: "GIA_GEM",     name: "GIA Gem Identification & Origin",           country: "USA",         specialty: "Gem ID, origin, treatment. Same GIA as diamonds but separate coloured-stone service.",        isActive: true },
  { code: "AIGS",        name: "Asian Institute of Gemological Sciences",   country: "Thailand",    specialty: "Bangkok hub — ruby/sapphire origin and treatment, strong Thai-Burmese coverage.",             isActive: true },
  { code: "LOTUS",       name: "Lotus Gemology",                            country: "Thailand",    specialty: "Independent Bangkok lab — detailed origin and treatment reports; Richard Hughes.",            isActive: true },
  { code: "AGL",         name: "American Gemological Laboratories",         country: "USA",         specialty: "Prestige Report with grading; strong US / auction market presence.",                         isActive: true },
  { code: "MSU",         name: "MSU Gemmology (Mahidol University)",        country: "Thailand",    specialty: "Academic lab — affordable gem testing, Thai market.",                                          isActive: false },
  { code: "CDTEC",       name: "CDTEC Gem Lab",                             country: "Belgium",     specialty: "Antwerp-based — colored stones and diamonds, European trade.",                                isActive: false },
  { code: "FGL",         name: "Laboratoire Français de Gemmologie (LFG)",  country: "France",      specialty: "LFG Paris — French market standard for coloured stones.",                                     isActive: false },
  { code: "DSEF",        name: "German Gemmological Association (DSEF)",    country: "Germany",     specialty: "Idar-Oberstein — strong in German/European market.",                                           isActive: false },
  { code: "GAAJ",        name: "Gemmological Association of All Japan",     country: "Japan",       specialty: "Japanese market standard — pearls, jadeite, colored stones.",                                  isActive: false },
  { code: "BELLEROPHON", name: "Bellerophon Gemlab",                        country: "Thailand",    specialty: "Independent Bangkok lab — research-driven, detailed reports.",                                 isActive: false },
];

export const GEM_LAB_BY_CODE: Record<string, GemLab> = Object.fromEntries(
  GEM_LABS.map((l) => [l.code, l]),
);

/* ─── Shape and cut style ─── */

export type GemShape =
  | "round"
  | "oval"
  | "cushion"
  | "emerald-cut"
  | "octagon"
  | "pear"
  | "marquise"
  | "heart"
  | "trillion"
  | "princess"
  | "asscher"
  | "radiant"
  | "baguette"
  | "portrait"
  | "rose-cut"
  | "cabochon-oval"
  | "cabochon-round"
  | "cabochon-sugarloaf"
  | "fancy"
  | "carving"
  | "bead"
  | "other";

export const GEM_SHAPES: Array<{ code: GemShape; label: string; isCabochon: boolean }> = [
  { code: "round",             label: "Round",             isCabochon: false },
  { code: "oval",              label: "Oval",              isCabochon: false },
  { code: "cushion",           label: "Cushion",           isCabochon: false },
  { code: "emerald-cut",       label: "Emerald Cut",       isCabochon: false },
  { code: "octagon",           label: "Octagon",           isCabochon: false },
  { code: "pear",              label: "Pear",              isCabochon: false },
  { code: "marquise",          label: "Marquise",          isCabochon: false },
  { code: "heart",             label: "Heart",             isCabochon: false },
  { code: "trillion",          label: "Trillion",          isCabochon: false },
  { code: "princess",          label: "Princess",          isCabochon: false },
  { code: "asscher",           label: "Asscher",           isCabochon: false },
  { code: "radiant",           label: "Radiant",           isCabochon: false },
  { code: "baguette",          label: "Baguette",          isCabochon: false },
  { code: "portrait",          label: "Portrait",          isCabochon: false },
  { code: "rose-cut",          label: "Rose Cut",          isCabochon: false },
  { code: "cabochon-oval",     label: "Cabochon Oval",     isCabochon: true  },
  { code: "cabochon-round",    label: "Cabochon Round",    isCabochon: true  },
  { code: "cabochon-sugarloaf", label: "Cabochon Sugarloaf", isCabochon: true },
  { code: "fancy",             label: "Fancy",             isCabochon: false },
  { code: "carving",           label: "Carving",           isCabochon: false },
  { code: "bead",              label: "Bead",              isCabochon: false },
  { code: "other",             label: "Other",             isCabochon: false },
];

export type GemCutStyle = "brilliant" | "step" | "mixed" | "cabochon" | "fancy" | "fantasy";
export const GEM_CUT_STYLES: Array<{ code: GemCutStyle; label: string; description: string }> = [
  { code: "brilliant", label: "Brilliant",  description: "Triangular / kite-shaped facets, round rules. Max light return." },
  { code: "step",      label: "Step",       description: "Rectangular facets parallel to the girdle. Standard for emerald." },
  { code: "mixed",     label: "Mixed",      description: "Brilliant crown + step pavilion. Market standard for ruby, sapphire, tourmaline." },
  { code: "cabochon",  label: "Cabochon",   description: "Smooth domed top, flat bottom. For phenomenal / translucent stones." },
  { code: "fancy",     label: "Fancy",      description: "Modified shapes, portrait, rose cut, etc." },
  { code: "fantasy",   label: "Fantasy",    description: "Freeform / sculptural / designer cut." },
];

/* ─── Price tiers (wholesale quality bands) ─── */

export type PriceTier = "commercial" | "good" | "fine" | "extra-fine";

export const PRICE_TIERS: Array<{ code: PriceTier; label: string; description: string; tone: "gray"|"blue"|"green"|"orange" }> = [
  { code: "commercial", label: "Commercial",   description: "Entry-level market quality. Lower color saturation or noticeable inclusions.",                 tone: "gray"   },
  { code: "good",       label: "Good",          description: "Mid-market. Typical retail-grade stone with balanced color and clarity.",                     tone: "blue"   },
  { code: "fine",       label: "Fine",          description: "High-end retail / lower auction. Strong color, clean appearance, good cut.",                  tone: "green"  },
  { code: "extra-fine", label: "Extra Fine",    description: "Top of market. Auction-grade colour, exceptional clarity for species, premium origin.",       tone: "orange" },
];

export const PRICE_TIER_BY_CODE: Record<PriceTier, (typeof PRICE_TIERS)[number]> = Object.fromEntries(
  PRICE_TIERS.map((t) => [t.code, t]),
) as Record<PriceTier, (typeof PRICE_TIERS)[number]>;

/* ─── Statuses (supersets diamond with gem-specific codes) ─── */

export type GemStatusGroup = "AVL" | "HLD" | "WRK" | "SLD" | "INC";

export type GemStatusDef = {
  code: string;
  label: string;
  group: GemStatusGroup;
  color: string;     // hex
  description: string;
};

export const GEM_STATUSES: GemStatusDef[] = [
  /* Available */
  { code: "AVL-INS", label: "Available — In Stock",              group: "AVL", color: "#10b981", description: "In own stock, ready to sell." },
  { code: "AVL-CI",  label: "Available — Consignment In",        group: "AVL", color: "#10b981", description: "On memo from another dealer, ready to show." },
  { code: "AVL-PN",  label: "Available — Purchase Negotiation",  group: "AVL", color: "#10b981", description: "Offered to us, price negotiation pending." },
  { code: "AVL-OJ",  label: "Available — OJ Stock",              group: "AVL", color: "#3b82f6", description: "Transferred to SampleJewelryCo inventory (component stone for jewellery)." },
  { code: "AVL-GD",  label: "Available — GD Stock",              group: "AVL", color: "#f97316", description: "Transferred to SampleRetailCo boutique inventory." },

  /* Hold */
  { code: "HLD-US",  label: "Hold — User",                       group: "HLD", color: "#fb923c", description: "Held for an internal review / decision." },
  { code: "HLD-SN",  label: "Hold — Sales Negotiation",          group: "HLD", color: "#fb923c", description: "Active price negotiation in progress." },
  { code: "HLD-PF",  label: "Hold — Pro Forma",                  group: "HLD", color: "#fb923c", description: "Pro-forma invoice issued to a buyer; awaiting payment or confirmation." },
  { code: "HLD-CO",  label: "Hold — Consignment Out",            group: "HLD", color: "#ef4444", description: "On memo / consignment with a client or retailer. Hard hold — stripe red, at risk of not returning." },
  { code: "HLD-CRT", label: "Hold — Cert Decision",              group: "HLD", color: "#fb923c", description: "Awaiting decision on cert upgrade or second opinion." },
  { code: "HLD-SP",  label: "Hold — Shipping Pickup",            group: "HLD", color: "#fb923c", description: "Ready for courier pickup." },

  /* Work */
  { code: "WRK-CRT", label: "Work — At Lab (Certification)",     group: "WRK", color: "#f59e0b", description: "At SSEF / Gübelin / GRS / GIA / Lotus for grading or origin report." },
  { code: "WRK-RECUT", label: "Work — Recut / Repolish",         group: "WRK", color: "#f59e0b", description: "With cutter for recut, repolish, or facet adjustment." },
  { code: "WRK-STD", label: "Work — Study",                      group: "WRK", color: "#f59e0b", description: "Internal study / appraisal / photography." },
  { code: "WRK-BOI", label: "Work — Boiling",                    group: "WRK", color: "#f59e0b", description: "Chemical cleaning prior to sale (emerald re-oiling etc.)." },
  { code: "WRK-LAB", label: "Work — Lab (Identification)",       group: "WRK", color: "#f59e0b", description: "At lab for identification only (not grading)." },

  /* Sold */
  { code: "SLD",     label: "Sold",                              group: "SLD", color: "#9ca3af", description: "Sale complete, paid, delivered." },
  { code: "SLD-AP",  label: "Sold — Awaiting Payment",           group: "SLD", color: "#9ca3af", description: "Invoice issued, awaiting payment." },
  { code: "SLD-SP",  label: "Sold — Shipping Pickup",            group: "SLD", color: "#9ca3af", description: "Paid; awaiting shipment." },

  /* Incident */
  { code: "INC-BR",  label: "Incident — Broken",                 group: "INC", color: "#374151", description: "Stone broken during setting, handling, or transit." },
  { code: "INC-LS",  label: "Incident — Lost / Stolen",          group: "INC", color: "#374151", description: "Missing from inventory." },
  { code: "INC-TRT", label: "Incident — Undisclosed Treatment",  group: "INC", color: "#374151", description: "Discovered undisclosed treatment; price reset pending." },
];

export const GEM_STATUS_BY_CODE: Record<string, GemStatusDef> = Object.fromEntries(
  GEM_STATUSES.map((s) => [s.code, s]),
);

export const GEM_STATUS_GROUP_META: Record<GemStatusGroup, { label: string; color: string }> = {
  AVL: { label: "Available", color: "#10b981" },
  HLD: { label: "Hold",       color: "#fb923c" },
  WRK: { label: "Work",       color: "#f59e0b" },
  SLD: { label: "Sold",       color: "#9ca3af" },
  INC: { label: "Incident",   color: "#374151" },
};

/* ─── Actions ─── */

export type GemActionId =
  | "cart"
  | "sale"
  | "proforma"
  | "consign_out"
  | "hold"
  | "work"
  | "to_lab"
  | "release"
  | "label";

export type GemActionDef = {
  id: GemActionId;
  label: string;
  targetStatus: string; // "picker" | direct status code
  validFromGroups: GemStatusGroup[];
  /** Specific status codes where this action is BLOCKED even within a valid group */
  blockedFrom?: string[];
};

/* 2026-05-21: Sell-family actions (Sale/ProForma/ConsignOut) now valid from
   both AVL and HLD groups — see comment on STONE_ACTIONS in carats-settings.ts
   for reasoning. Specific HLD sub-states are blocked: HLD-CO (already at
   client), HLD-SP (in pickup transit), HLD-PF (would overwrite existing PF). */
export const GEM_ACTIONS: GemActionDef[] = [
  { id: "cart",         label: "Cart",          targetStatus: "HLD-PF", validFromGroups: ["AVL","HLD"], blockedFrom: ["HLD-CO","HLD-SP","HLD-PF"] },
  { id: "sale",         label: "Sale",          targetStatus: "SLD",    validFromGroups: ["AVL","HLD"], blockedFrom: ["HLD-CO","HLD-SP"] },
  { id: "proforma",     label: "Pro Forma",     targetStatus: "HLD-PF", validFromGroups: ["AVL","HLD"], blockedFrom: ["HLD-CO","HLD-SP","HLD-PF"] },
  { id: "consign_out",  label: "Consign Out",   targetStatus: "HLD-CO", validFromGroups: ["AVL","HLD"], blockedFrom: ["HLD-CO","HLD-SP"] },
  /* "Status" picker — manual-flag holds only (HLD-US, HLD-SN). Doc-driven
     sub-states (HLD-PF / HLD-CO / HLD-CRT / HLD-SP) are NEVER picker-set;
     they are consequences of committing a Sell-family doc. Locked
     2026-05-22 in briefs/stone-action-semantics.md. Action id stays "hold"
     for backward-compat with persisted prefs. */
  { id: "hold",         label: "Status",        targetStatus: "picker", validFromGroups: ["AVL","WRK","HLD"], blockedFrom: ["HLD-CO","HLD-SP","HLD-PF","HLD-CRT"] },
  { id: "work",         label: "Work",          targetStatus: "picker", validFromGroups: ["AVL","HLD"], blockedFrom: ["HLD-CO","HLD-SP"] },
  { id: "to_lab",       label: "To Lab",        targetStatus: "WRK-CRT", validFromGroups: ["AVL","HLD"], blockedFrom: ["HLD-CO","HLD-SP"] },
  { id: "release",      label: "Release",       targetStatus: "AVL-INS", validFromGroups: ["HLD","WRK"] },
  /* No sister-entity "transfer" picks (deleted 2026-07-26). There is no transfer
     verb — BR / OJ / GD are separate legal + VAT persons, so a move between them
     is an ordinary Sale / Pro Forma / Consign Out naming that company as the
     counterparty, exactly as in Singles. Lock: HANDOFF-transfer-audit-2026-07-25
     §4b, restoring briefs/stone-action-semantics.md §4. */
  { id: "label",        label: "Label",         targetStatus: "picker",  validFromGroups: ["AVL","HLD","WRK"] },
];

export function isGemActionValid(action: GemActionDef, statusCode: string): boolean {
  const status = GEM_STATUS_BY_CODE[statusCode];
  if (!status) return false;
  if (!action.validFromGroups.includes(status.group)) return false;
  if (action.blockedFrom?.includes(statusCode)) return false;
  return true;
}

/* ─── ID presets (per-variety prefixes) ─── */

export type GemIdPreset = {
  code: string;
  prefix: string;
  label: string;
  appliesTo: GemVariety[];
  example: string;
  isActive: boolean;
};

/** Per-variety prefix — scannable dealer shorthand. Configurable in Settings. */
export const GEM_ID_PRESETS: GemIdPreset[] = [
  { code: "ruby",        prefix: "GR", label: "Ruby",             appliesTo: ["ruby","star-ruby"],                                                  example: "GR25-0001", isActive: true },
  { code: "sapphire",    prefix: "GS", label: "Sapphire",         appliesTo: ["sapphire","pink-sapphire","yellow-sapphire","green-sapphire","orange-sapphire","purple-sapphire","white-sapphire","parti-sapphire","star-sapphire"], example: "GS25-0001", isActive: true },
  { code: "emerald",     prefix: "GE", label: "Emerald",          appliesTo: ["emerald"],                                                           example: "GE25-0001", isActive: true },
  { code: "padparadscha", prefix: "GP", label: "Padparadscha",     appliesTo: ["padparadscha"],                                                      example: "GP25-0001", isActive: true },
  { code: "tourmaline",  prefix: "GT", label: "Tourmaline",       appliesTo: ["paraiba","rubellite","indicolite","chrome-tourmaline","watermelon-tourmaline","bicolor-tourmaline","green-tourmaline","pink-tourmaline","yellow-tourmaline","cats-eye-tourmaline"], example: "GT25-0001", isActive: true },
  { code: "alexandrite", prefix: "GA", label: "Alexandrite",      appliesTo: ["alexandrite","cats-eye-chrysoberyl","chrysoberyl"],                  example: "GA25-0001", isActive: true },
  { code: "garnet",      prefix: "GG", label: "Garnet",           appliesTo: ["tsavorite","demantoid","rhodolite","spessartine","mandarin-garnet","pyrope","almandine","mali-garnet","color-change-garnet"], example: "GG25-0001", isActive: true },
  { code: "spinel",      prefix: "GN", label: "Spinel",           appliesTo: ["red-spinel","pink-spinel","cobalt-spinel","mahenge-spinel","grey-spinel","flame-spinel","black-spinel"], example: "GN25-0001", isActive: true },
  { code: "tanzanite",   prefix: "GZ", label: "Zoisite (Tanzanite)", appliesTo: ["tanzanite","thulite","green-zoisite"],                             example: "GZ25-0001", isActive: true },
  { code: "topaz",       prefix: "GC", label: "Chrysoberyl/Topaz/Other", appliesTo: ["imperial-topaz","blue-topaz","pink-topaz","sherry-topaz","white-topaz","peridot","blue-zircon","white-zircon","yellow-zircon","amethyst","citrine","other-gem"], example: "GC25-0001", isActive: true },
  { code: "opal",        prefix: "GO", label: "Opal",             appliesTo: ["black-opal","white-opal","boulder-opal","fire-opal","welo-opal","crystal-opal"], example: "GO25-0001", isActive: true },
  { code: "jade",        prefix: "GJ", label: "Jade",             appliesTo: ["imperial-jadeite","lavender-jadeite","jadeite","nephrite"],           example: "GJ25-0001", isActive: true },
];

export function getGemIdPrefix(variety: GemVariety): string {
  const preset = GEM_ID_PRESETS.find((p) => p.appliesTo.includes(variety));
  return preset?.prefix ?? "GM";
}

/* ─── Abbreviation codes (compact spec format) ───
   2026-05-05: short trade abbreviations used by formatStoneSpec().
   Each is a small lookup map separate from the canonical type defs so
   the rich data above stays untouched and Settings can override these
   without touching the catalog. Edited via Settings → Gems → Abbreviation
   (and matching Carats tab for diamond shapes / fancy intensities). */

/** 2-3 letter trade code per variety. Used as the "type" slot in the
    gem spec format: `SSEF SPH OV 2,30 RB N · Sri Lanka [9821]`. */
export const GEM_VARIETY_ABBREV: Record<GemVariety, string> = {
  // corundum
  "ruby":              "RBY",
  "sapphire":          "SPH",
  "star-ruby":         "SRBY",
  "star-sapphire":     "SSPH",
  "padparadscha":      "PAD",
  "pink-sapphire":     "PSP",
  "yellow-sapphire":   "YSP",
  "green-sapphire":    "GSP",
  "orange-sapphire":   "OSP",
  "purple-sapphire":   "PRSP",
  "white-sapphire":    "WSP",
  "parti-sapphire":    "PTS",
  // beryl
  "emerald":           "EMR",
  "aquamarine":        "AQM",
  "morganite":         "MGN",
  "heliodor":          "HEL",
  "red-beryl":         "REB",
  "goshenite":         "GOS",
  "green-beryl":       "GBR",
  // chrysoberyl
  "alexandrite":       "ALX",
  "cats-eye-chrysoberyl": "CCB",
  "chrysoberyl":       "CBR",
  // tourmaline
  "paraiba":           "PRB",
  "rubellite":         "RUB",
  "indicolite":        "IND",
  "chrome-tourmaline": "CRTM",
  "watermelon-tourmaline": "WTM",
  "bicolor-tourmaline": "BTM",
  "green-tourmaline":  "GTM",
  "pink-tourmaline":   "PTM",
  "yellow-tourmaline": "YTM",
  "cats-eye-tourmaline": "CETM",
  // garnet
  "tsavorite":         "TSV",
  "demantoid":         "DEM",
  "rhodolite":         "RHD",
  "spessartine":       "SPS",
  "mandarin-garnet":   "MAN",
  "pyrope":            "PYR",
  "almandine":         "ALM",
  "mali-garnet":       "MLG",
  "color-change-garnet": "CCG",
  // spinel
  "red-spinel":        "RSP",
  "pink-spinel":       "PSL",
  "cobalt-spinel":     "CSP",
  "mahenge-spinel":    "MSP",
  "grey-spinel":       "GSL",
  "flame-spinel":      "FSL",
  "black-spinel":      "BSP",
  // zoisite
  "tanzanite":         "TZN",
  "thulite":           "THL",
  "green-zoisite":     "GZS",
  // topaz
  "imperial-topaz":    "ITP",
  "blue-topaz":        "BTP",
  "pink-topaz":        "PTP",
  "sherry-topaz":      "STP",
  "white-topaz":       "WTP",
  // singletons
  "peridot":           "PRD",
  "blue-zircon":       "BZR",
  "white-zircon":      "WZR",
  "yellow-zircon":     "YZR",
  "amethyst":          "AMT",
  "citrine":           "CIT",
  "rose-quartz":       "RQZ",
  "smoky-quartz":      "SMQ",
  "rock-crystal":      "RCR",
  "prasiolite":        "PRAS",
  "ametrine":          "AMR",
  "black-opal":        "BOP",
  "white-opal":        "WOP",
  "boulder-opal":      "BLO",
  "fire-opal":         "FOP",
  "welo-opal":         "WLO",
  "crystal-opal":      "COP",
  "imperial-jadeite":  "IJD",
  "lavender-jadeite":  "LJD",
  "jadeite":           "JAD",
  "nephrite":          "NEP",
  "moonstone":         "MNS",
  "labradorite":       "LAB",
  "sunstone":          "SUN",
  "amazonite":         "AMZ",
  "chrome-diopside":   "CDI",
  "apatite":           "APT",
  "iolite":            "IOL",
  "sphene":            "SPN",
  "kyanite":           "KYA",
  "benitoite":         "BEN",
  "other-gem":         "OTH",
};

/** Short code per trade colour call, used as the "colour" slot.
    Keyed by the existing TradeColorCall.code (kebab slug). */
export const GEM_TRADE_CALL_ABBREV: Record<string, string> = {
  "pigeon-blood":    "PG",
  "royal-blue":      "RB",
  "cornflower-blue": "CW",
  "padparadscha":    "PP",
  "muzo-green":      "MUZ",
  "vivid-green":     "VG",
  "santa-maria":     "SM",
  "imperial":        "IMP",
  "neon-blue":       "NB",
  "mahenge-pink":    "MHP",
  "jedi-red":        "JDR",
  "cobalt-blue":     "CB",
  "russian-green":   "RUG",
};

/** Short shape codes for gems — mirrors the diamond convention
    (BR, OV, CU, EM, PS, ...) with cabochon variants suffixed CB. */
export const GEM_SHAPE_ABBREV: Record<GemShape, string> = {
  "round":              "RD",
  "oval":               "OV",
  "cushion":            "CU",
  "emerald-cut":        "EM",
  "octagon":            "OCT",
  "pear":               "PS",
  "marquise":           "MQ",
  "heart":              "HS",
  "trillion":           "TR",
  "princess":           "PR",
  "asscher":            "AS",
  "radiant":            "RA",
  "baguette":           "BG",
  "portrait":           "PT",
  "rose-cut":           "RC",
  "cabochon-oval":      "CB-OV",
  "cabochon-round":     "CB-RD",
  "cabochon-sugarloaf": "CB-SL",
  "fancy":              "FCY",
  "carving":            "CRV",
  "bead":               "BD",
  "other":              "OTH",
};

/** Short treatment codes — the gems-settings TreatmentCode is already
    a compact CIBJO code (N, H, F1, etc.) so the lookup is the identity
    of code → code. The map exists for symmetry with variety/colour/
    shape so Settings can render and override all four uniformly. */
export const GEM_TREATMENT_ABBREV: Record<string, string> = Object.fromEntries(
  GEM_TREATMENTS.map((t) => [t.code, t.code]),
);

/* ─── Convenience getters ─── */

export function getVarietyAbbrev(variety: GemVariety): string {
  return GEM_VARIETY_ABBREV[variety] ?? variety.slice(0, 3).toUpperCase();
}

export function getTradeCallAbbrev(code: string): string {
  return GEM_TRADE_CALL_ABBREV[code] ?? code.slice(0, 3).toUpperCase();
}

export function getGemShapeAbbrev(shape: GemShape): string {
  return GEM_SHAPE_ABBREV[shape] ?? shape.slice(0, 2).toUpperCase();
}

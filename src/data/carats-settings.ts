/* Phase A mock data. Phase B: replace with API endpoint. */
/* ═══ Carats grading & taxonomy defaults ═══
   The canonical value lists for diamond grading, configurable per-entity
   via Settings → Carats. These are the DEFAULTS — users can toggle
   values on/off, reorder, and add custom entries. Overrides persist in
   localStorage for the mockup; Phase B reads/writes via API.

   Three layers:
   Layer 1 — Industry standard values (per cert lab)
   Layer 2 — Ben's business classification (quality categories for parcels)
   Layer 3 — Size taxonomy + price ladders (sieve/mm/carat mapping)

   Structured to match what the backend will eventually store in
   GradingLab / GradingLabFinishScale / GradingLabFluorescence /
   QualityCategory / ShapeConfig tables. */

/* ─── Layer 1: Grading Labs ─── */

export type GradingLabCode =
  | "GIA" | "GIA_DOR" | "HRD" | "IGI" | "AGS"
  | "CGL" | "DBIOD" | "GCAL" | "GHI" | "GII" | "GSI"
  | "NGTC" | "PGS" | "RAP" | "RDC" | "SGL" | "NONE";

export type GradingLab = {
  code: GradingLabCode;
  name: string;
  isActive: boolean;
  /** Has custom per-lab scales defined (finish + fluorescence). */
  hasCustomScales: boolean;
};

export const GRADING_LABS: GradingLab[] = [
  { code: "GIA", name: "Gemological Institute of America", isActive: true, hasCustomScales: true },
  { code: "GIA_DOR", name: "GIA Diamond Origin Report", isActive: true, hasCustomScales: false },
  { code: "HRD", name: "Hoge Raad voor Diamant (Antwerp)", isActive: true, hasCustomScales: true },
  { code: "IGI", name: "International Gemological Institute", isActive: true, hasCustomScales: true },
  { code: "AGS", name: "American Gem Society", isActive: true, hasCustomScales: false },
  { code: "CGL", name: "Central Gem Laboratory (Japan)", isActive: false, hasCustomScales: false },
  { code: "DBIOD", name: "Diamond Bourse of India", isActive: false, hasCustomScales: false },
  { code: "GCAL", name: "Gem Certification & Assurance Lab", isActive: false, hasCustomScales: false },
  { code: "GHI", name: "Gemological & Hallmarking Institute", isActive: false, hasCustomScales: false },
  { code: "GII", name: "Gemmological Institute of India", isActive: false, hasCustomScales: false },
  { code: "GSI", name: "Gemological Science International", isActive: false, hasCustomScales: false },
  { code: "NGTC", name: "National Gem Testing Center (China)", isActive: false, hasCustomScales: false },
  { code: "PGS", name: "Professional Gem Sciences", isActive: false, hasCustomScales: false },
  { code: "RAP", name: "RapNet", isActive: true, hasCustomScales: false },
  { code: "RDC", name: "Russian Diamond Chamber", isActive: false, hasCustomScales: false },
  { code: "SGL", name: "Solitaire Gemmological Labs", isActive: false, hasCustomScales: false },
  { code: "NONE", name: "No certification", isActive: true, hasCustomScales: false },
];

/* ─── Gem grading labs ─── */
/* Colored gemstone certification is a different world from diamonds.
   These labs specialize in origin determination, treatment disclosure,
   and color grading for rubies, sapphires, emeralds, etc. The major
   ones command premiums on auction stones (SSEF/Gubelin origin reports
   can add 10-30% to a Kashmir sapphire or Burmese ruby). */

export type GemGradingLab = {
  code: string;
  name: string;
  country: string;
  specialty: string;
  isActive: boolean;
};

export const GEM_GRADING_LABS: GemGradingLab[] = [
  { code: "SSEF",    name: "Swiss Gemmological Institute",              country: "Switzerland", specialty: "Origin determination, treatment detection — top auction standard", isActive: true },
  { code: "GUB",     name: "Gubelin Gem Lab",                           country: "Switzerland", specialty: "Origin reports, research — Gubelin + SSEF = 'Swiss double' for auctions", isActive: true },
  { code: "GRS",     name: "GRS GemResearch Swisslab",                  country: "Switzerland", specialty: "Color grading (Pigeon Blood, Royal Blue, Vivid), origin — dominant in Asia market", isActive: true },
  { code: "GIA_GEM", name: "GIA Gem Identification & Origin",           country: "USA",         specialty: "Gem identification, origin, treatment — same GIA but gem-specific reports", isActive: true },
  { code: "AIGS",    name: "Asian Institute of Gemological Sciences",   country: "Thailand",    specialty: "Bangkok hub — ruby/sapphire origin and treatment, strong in Thai/Burmese trade", isActive: true },
  { code: "LOTUS",   name: "Lotus Gemology",                            country: "Thailand",    specialty: "Independent Bangkok lab — detailed origin and treatment reports", isActive: true },
  { code: "MSU",     name: "MSU Gemmology (Mahidol University)",        country: "Thailand",    specialty: "Academic lab — affordable gem testing, Thai market", isActive: false },
  { code: "CDTEC",   name: "CDTEC Gem Lab",                             country: "Belgium",     specialty: "Antwerp-based — colored stones and diamonds, European trade", isActive: false },
  { code: "FGL",     name: "French Gemmological Laboratory",            country: "France",      specialty: "LFG Paris — French market standard for colored stones", isActive: false },
  { code: "DSEF",    name: "German Gemmological Association (DSEF)",     country: "Germany",     specialty: "Idar-Oberstein gem testing — strong in German/European market", isActive: false },
  { code: "GAAJ",    name: "Gemmological Association of All Japan",     country: "Japan",       specialty: "Japanese market standard — pearls, jadeite, colored stones", isActive: false },
  { code: "BELLEROPHON", name: "Bellerophon Gemlab",                    country: "Thailand",    specialty: "Independent Bangkok lab — research-driven, detailed reports", isActive: false },
];

/* ─── Per-lab finish grades ─── */

export type FinishField = "cut" | "polish" | "symmetry";

export type FinishGrade = {
  code: string;   // always 2 letters: EX, VG, GD, FR, PR
  label: string;  // full name
  isActive: boolean;
};

export type LabFinishScale = {
  lab: string;     // GIA | HRD | IGI
  field: FinishField;
  grades: FinishGrade[];
};

/** Per-lab finish grade definitions. Only labs with `hasCustomScales: true`
    appear here. Other labs fall back to the GIA scale (the most universal). */
export const LAB_FINISH_SCALES: LabFinishScale[] = [
  // GIA — Cut (rounds only) / Polish / Symmetry
  { lab: "GIA", field: "cut", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
  { lab: "GIA", field: "polish", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
  { lab: "GIA", field: "symmetry", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},

  // HRD — Proportions (HRD's term for Cut). All 5 grades confirmed from
  // real HRD certificate data (ProportionsCode: "F" exists in logs).
  // HRD sometimes uses "EXC" instead of "EX" — normalized on import.
  { lab: "HRD", field: "cut", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
  { lab: "HRD", field: "polish", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
  { lab: "HRD", field: "symmetry", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},

  // IGI — has "Ideal" above Excellent (verified from IGI official grading system)
  { lab: "IGI", field: "cut", grades: [
    { code: "ID", label: "Ideal", isActive: true },
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
  { lab: "IGI", field: "polish", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
  { lab: "IGI", field: "symmetry", grades: [
    { code: "EX", label: "Excellent", isActive: true },
    { code: "VG", label: "Very Good", isActive: true },
    { code: "GD", label: "Good", isActive: true },
    { code: "FR", label: "Fair", isActive: true },
    { code: "PR", label: "Poor", isActive: true },
  ]},
];

/* ─── Per-lab fluorescence ─── */

export type FluorescenceGrade = {
  code: string;   // always 3 letters: NON, FNT, SLT, MED, STG, VST, VSL
  label: string;
  isActive: boolean;
};

export type LabFluorescenceScale = {
  lab: string;
  grades: FluorescenceGrade[];
};

export const LAB_FLUORESCENCE_SCALES: LabFluorescenceScale[] = [
  { lab: "GIA", grades: [
    { code: "NON", label: "None", isActive: true },
    { code: "FNT", label: "Faint", isActive: true },
    { code: "MED", label: "Medium", isActive: true },
    { code: "STG", label: "Strong", isActive: true },
    { code: "VST", label: "Very Strong", isActive: true },
  ]},
  { lab: "HRD", grades: [
    { code: "NON", label: "None", isActive: true },
    { code: "SLT", label: "Slight", isActive: true },
    { code: "MED", label: "Medium", isActive: true },
    { code: "STG", label: "Strong", isActive: true },
  ]},
  { lab: "IGI", grades: [
    { code: "NON", label: "None", isActive: true },
    { code: "VSL", label: "Very Slight", isActive: true },
    { code: "SLT", label: "Slight", isActive: true },
    { code: "MED", label: "Medium", isActive: true },
    { code: "STG", label: "Strong", isActive: true },
  ]},
];

/* ─── Color system ─── */

export type WhiteColorGrade = {
  code: string;       // D through Z
  cibjo: string;      // CIBJO/IDC official name
  tradeName: string;  // Old Scan D.N. trade name (River, Wesselton, etc.)
  giaDesc: string;    // GIA descriptive group (Colorless, Near Colorless, etc.)
  isActive: boolean;
};

export const WHITE_COLOR_GRADES: WhiteColorGrade[] = [
  // D-F: Colorless
  { code: "D", cibjo: "Exceptional White +",     tradeName: "River",          giaDesc: "Colorless",        isActive: true },
  { code: "E", cibjo: "Exceptional White",        tradeName: "River",          giaDesc: "Colorless",        isActive: true },
  { code: "F", cibjo: "Rare White +",             tradeName: "Top Wesselton",  giaDesc: "Colorless",        isActive: true },
  // G-J: Near Colorless
  { code: "G", cibjo: "Rare White",               tradeName: "Top Wesselton",  giaDesc: "Near Colorless",   isActive: true },
  { code: "H", cibjo: "White",                    tradeName: "Wesselton",      giaDesc: "Near Colorless",   isActive: true },
  { code: "I", cibjo: "Slightly Tinted White +",  tradeName: "Top Crystal",    giaDesc: "Near Colorless",   isActive: true },
  { code: "J", cibjo: "Slightly Tinted White",    tradeName: "Crystal",        giaDesc: "Near Colorless",   isActive: true },
  // K-M: Faint Yellow
  { code: "K", cibjo: "Tinted White +",           tradeName: "Top Cape",       giaDesc: "Faint",            isActive: true },
  { code: "L", cibjo: "Tinted White",             tradeName: "Cape",           giaDesc: "Faint",            isActive: true },
  { code: "M", cibjo: "Tinted 1",                 tradeName: "Light Cape",     giaDesc: "Faint",            isActive: true },
  // N-R: Very Light Yellow
  { code: "N", cibjo: "Tinted 2",                 tradeName: "Very Light Yellow", giaDesc: "Very Light",    isActive: true },
  { code: "O", cibjo: "Tinted 3",                 tradeName: "Very Light Yellow", giaDesc: "Very Light",    isActive: true },
  { code: "P", cibjo: "Tinted 3",                 tradeName: "Very Light Yellow", giaDesc: "Very Light",    isActive: true },
  { code: "Q", cibjo: "Tinted 4",                 tradeName: "Light Yellow",      giaDesc: "Very Light",    isActive: true },
  { code: "R", cibjo: "Tinted 4",                 tradeName: "Light Yellow",      giaDesc: "Very Light",    isActive: true },
  // S-Z: Light Yellow
  { code: "S", cibjo: "Tinted",                   tradeName: "Light Yellow",      giaDesc: "Light",         isActive: true },
  { code: "T", cibjo: "Tinted",                   tradeName: "Light Yellow",      giaDesc: "Light",         isActive: true },
  { code: "U", cibjo: "Tinted",                   tradeName: "Light Yellow",      giaDesc: "Light",         isActive: true },
  { code: "V", cibjo: "Tinted",                   tradeName: "Yellow",            giaDesc: "Light",         isActive: false },
  { code: "W", cibjo: "Tinted",                   tradeName: "Yellow",            giaDesc: "Light",         isActive: false },
  { code: "X", cibjo: "Tinted",                   tradeName: "Yellow",            giaDesc: "Light",         isActive: false },
  { code: "Y", cibjo: "Tinted",                   tradeName: "Yellow",            giaDesc: "Light",         isActive: false },
  { code: "Z", cibjo: "Tinted",                   tradeName: "Yellow",            giaDesc: "Light",         isActive: false },
];

export type FancyIntensity = {
  code: string;         // compact abbreviation for tables
  label: string;        // full GIA name
  hasFancyPrefix: boolean;  // first 3 grades (Faint/VL/Light) do NOT carry "Fancy"
  group: string;        // "sub-fancy" | "standard" | "high-sat" | "dark-tone"
  groupLabel: string;   // human-readable group name
  desc: string;         // educational description
  /** Which primary colors CANNOT receive this grade */
  excludedPrimaries: string[];
  isActive: boolean;
};

/** GIA fancy grade terms — 9 grades organized by tone/saturation.
    CORRECT ORDER per GIA: Faint → Very Light → Light → Fancy Light → Fancy
    → Fancy Intense → Fancy Vivid → Fancy Deep → Fancy Dark.

    Key rules:
    - First 3 grades (Faint, Very Light, Light) have NO "Fancy" prefix.
      On a GIA report it says "Light Pink", NOT "Fancy Light Pink".
    - "Fancy Light" (grade 4) is the first grade with the "Fancy" prefix.
    - Grades 7-8-9 are NOT linear — they represent different positions
      on the tone/saturation grid (Vivid=bright, Deep=dark+saturated, Dark=dark).
    - Faint/VL/Light do NOT apply to yellow in practice (those are D-Z scale)
      and do NOT apply to brown or gray as primary color.
    - Brown/Gray cannot reach Fancy Intense or Fancy Vivid (by definition). */
export const FANCY_INTENSITIES: FancyIntensity[] = [
  // ── Sub-fancy: below the "Fancy" threshold ──
  { code: "Fnt", label: "Faint",         hasFancyPrefix: false, group: "sub-fancy", groupLabel: "Below Fancy",
    desc: "Barely perceptible body color. On a GIA report: \"Faint Pink\", \"Faint Blue\". Not for Yellow (D-Z scale), Brown/Gray (start at Light), Red (only Fancy), Black/White/Chameleon.",
    excludedPrimaries: ["Y", "Br", "Gy", "R", "Bk", "W", "Ch"], isActive: true },
  { code: "VL",  label: "Very Light",    hasFancyPrefix: false, group: "sub-fancy", groupLabel: "Below Fancy",
    desc: "Subtle body color visible under controlled conditions. \"Very Light Blue\", \"Very Light Pink\".",
    excludedPrimaries: ["Y", "Br", "Gy", "R", "Bk", "W", "Ch"], isActive: true },
  { code: "Lt",  label: "Light",         hasFancyPrefix: false, group: "sub-fancy", groupLabel: "Below Fancy",
    desc: "Definite but soft color. \"Light Green\", \"Light Pink\". Lowest grade for Brown/Gray. Not for Yellow (D-Z) or Red (only Fancy).",
    excludedPrimaries: ["Y", "R", "Bk", "W", "Ch"], isActive: true },
  // ── Standard Fancy ──
  { code: "FL",  label: "Fancy Light",   hasFancyPrefix: true,  group: "standard", groupLabel: "Standard Fancy",
    desc: "First grade where Yellow qualifies. Not for Red (only Fancy), Black, White, Chameleon.",
    excludedPrimaries: ["R", "Bk", "W", "Ch"], isActive: true },
  { code: "F",   label: "Fancy",         hasFancyPrefix: true,  group: "standard", groupLabel: "Standard Fancy",
    desc: "The baseline \"Fancy\" grade. The ONLY valid grade for Red, Black, White. Also valid for Chameleon.",
    excludedPrimaries: [], isActive: true },
  // ── High saturation ──
  { code: "FI",  label: "Fancy Intense", hasFancyPrefix: true,  group: "high-sat", groupLabel: "High Saturation",
    desc: "Strong color at medium tone. Not for Brown/Gray (desaturated by definition), Red (only Fancy), Black, White, Chameleon.",
    excludedPrimaries: ["Br", "Gy", "R", "Bk", "W", "Ch"], isActive: true },
  { code: "FV",  label: "Fancy Vivid",   hasFancyPrefix: true,  group: "high-sat", groupLabel: "High Saturation",
    desc: "Maximum saturation — the most desirable grade for most hues. Not for Brown/Gray/Red/Black/White/Chameleon.",
    excludedPrimaries: ["Br", "Gy", "R", "Bk", "W", "Ch"], isActive: true },
  // ── Dark tone (separate axis from saturation) ──
  { code: "FDp", label: "Fancy Deep",    hasFancyPrefix: true,  group: "dark-tone", groupLabel: "Dark Tone",
    desc: "High saturation + medium-to-dark tone. Rich, deep color. Valid for Chameleon. Not for Red/Black/White.",
    excludedPrimaries: ["R", "Bk", "W"], isActive: true },
  { code: "FDk", label: "Fancy Dark",    hasFancyPrefix: true,  group: "dark-tone", groupLabel: "Dark Tone",
    desc: "Darkest tone, moderate saturation. Common for dark brown and gray. Valid for Chameleon. Not for Red/Black/White.",
    excludedPrimaries: ["R", "Bk", "W"], isActive: true },
];

/** Argyle Mine brown diamond classification (C1–C7).
    Proprietary scale from Rio Tinto's Argyle Mine (closed 2020).
    GIA NEVER uses these terms — they are trade/marketing names.
    Stored separately from GIA grades. */
export const ARGYLE_BROWN_SCALE = [
  { code: "C1", tradeName: "Light Champagne",       giaEquiv: "K–M on D-Z scale",                    desc: "Very light brown, nearly colorless — GIA would give a letter grade" },
  { code: "C2", tradeName: "Light Champagne",       giaEquiv: "N–R on D-Z scale",                    desc: "Light brown tint — still on the D-Z letter scale" },
  { code: "C3", tradeName: "Medium Champagne",      giaEquiv: "S–U on D-Z scale",                    desc: "Noticeable warm brown — upper end of D-Z scale" },
  { code: "C4", tradeName: "Medium Champagne",      giaEquiv: "V–Z on D-Z scale",                    desc: "Warm brown — at the boundary of D-Z and fancy" },
  { code: "C5", tradeName: "Dark Champagne",        giaEquiv: "Fancy Light Yellowish Brown",          desc: "Crosses into fancy territory — GIA uses color terminology" },
  { code: "C6", tradeName: "Cognac",                giaEquiv: "Fancy Brown / Fancy Yellowish Brown",  desc: "Rich brown — clearly in the fancy color system" },
  { code: "C7", tradeName: "Deep Cognac",           giaEquiv: "Fancy Dark Brown / Fancy Deep Brown",  desc: "Deep rich brown — the darkest Argyle category" },
];

/** @deprecated Use FANCY_COLOR_COMPONENTS (defined below in the builder section)
    instead — kept for backward compat. Initialized after FANCY_COLOR_COMPONENTS. */
export type FancyColor = { name: string; isActive: boolean };
export let FANCY_COLORS: FancyColor[] = []; // set after FANCY_COLOR_COMPONENTS

export type Overtone = {
  name: string;
  isActive: boolean;
};

export const OVERTONES: Overtone[] = [
  { name: "None", isActive: true },
  { name: "Yellow", isActive: true },
  { name: "Yellowish", isActive: true },
  { name: "Pink", isActive: true },
  { name: "Pinkish", isActive: true },
  { name: "Blue", isActive: true },
  { name: "Bluish", isActive: true },
  { name: "Red", isActive: true },
  { name: "Reddish", isActive: true },
  { name: "Green", isActive: true },
  { name: "Greenish", isActive: true },
  { name: "Brown", isActive: true },
  { name: "Brownish", isActive: true },
  { name: "Orange", isActive: true },
  { name: "Orangy", isActive: true },
  { name: "Gray", isActive: true },
  { name: "Grayish", isActive: true },
  { name: "Purple", isActive: true },
  { name: "Purplish", isActive: true },
  { name: "Violet", isActive: true },
];

/* ─── Fancy Color Builder — GIA 27-hue system + abbreviation engine ─── */

/** The 27 GIA hue positions around the color wheel, from the official
    GIA Colored Diamond Reference Charts (John M. King, 2006).
    Each position has a display CSS color for the UI hue circle. */
export type GiaHuePosition = {
  name: string;
  abbrev: string;
  /** CSS color approximation for UI visualization */
  cssColor: string;
};

export const GIA_27_HUES: GiaHuePosition[] = [
  { name: "Red",               abbrev: "R",      cssColor: "#dc2626" },
  { name: "Orangy Red",        abbrev: "OryR",   cssColor: "#e53e0e" },
  { name: "Reddish Orange",    abbrev: "RdshOr", cssColor: "#ea580c" },
  { name: "Orange",            abbrev: "Or",     cssColor: "#f97316" },
  { name: "Yellowish Orange",  abbrev: "YshOr",  cssColor: "#fb923c" },
  { name: "Yellow-Orange",     abbrev: "YOr",    cssColor: "#fdba74" },
  { name: "Orange-Yellow",     abbrev: "OrY",    cssColor: "#fbbf24" },
  { name: "Orangy Yellow",     abbrev: "OryY",   cssColor: "#f59e0b" },
  { name: "Yellow",            abbrev: "Y",      cssColor: "#eab308" },
  { name: "Greenish Yellow",   abbrev: "GnshY",  cssColor: "#a3e635" },
  { name: "Green-Yellow",      abbrev: "GnY",    cssColor: "#84cc16" },
  { name: "Yellow-Green",      abbrev: "YGn",    cssColor: "#65a30d" },
  { name: "Yellowish Green",   abbrev: "YshGn",  cssColor: "#4d7c0f" },
  { name: "Green",             abbrev: "Gn",     cssColor: "#16a34a" },
  { name: "Bluish Green",      abbrev: "BlshGn", cssColor: "#0d9488" },
  { name: "Blue-Green",        abbrev: "BlGn",   cssColor: "#0891b2" },
  { name: "Green-Blue",        abbrev: "GnBl",   cssColor: "#0284c7" },
  { name: "Greenish Blue",     abbrev: "GnshBl", cssColor: "#2563eb" },
  { name: "Blue",              abbrev: "Bl",     cssColor: "#3b82f6" },
  { name: "Violetish Blue",    abbrev: "VshBl",  cssColor: "#6366f1" },
  { name: "Bluish Violet",     abbrev: "BlshV",  cssColor: "#7c3aed" },
  { name: "Violet",            abbrev: "V",      cssColor: "#8b5cf6" },
  { name: "Purple",            abbrev: "Pp",     cssColor: "#a855f7" },
  { name: "Reddish Purple",    abbrev: "RdshPp", cssColor: "#c026d3" },
  { name: "Red-Purple",        abbrev: "RPp",    cssColor: "#db2777" },
  { name: "Purple-Red",        abbrev: "PpR",    cssColor: "#e11d48" },
  { name: "Purplish Red",      abbrev: "PpshR",  cssColor: "#be123c" },
];

/** Color components for the fancy color builder.
    Primary colors are the main body color of the diamond.
    Modifiers describe secondary color influence.
    GIA rule: modifier always precedes the primary color on the cert.
    Build formula: [Intensity] [Modifier(s)] [Primary]
    Abbreviation:  intensity + modifier abbrevs + primary abbrev (compact) */
export type FancyColorComponent = {
  name: string;
  abbrev: string;         // compact code for tables
  /** CSS swatch color for the builder UI */
  cssColor: string;
  /** Can this be used as a primary (body) color? */
  asPrimary: boolean;
  /** Can this be used as a modifier? */
  asModifier: boolean;
  /** The modifier form name (e.g., Yellow → Yellowish) */
  modifierName?: string;
  /** The modifier abbreviation */
  modifierAbbrev?: string;
  isActive: boolean;
};

export const FANCY_COLOR_COMPONENTS: FancyColorComponent[] = [
  // Warm hues
  { name: "Yellow",    abbrev: "Y",   cssColor: "#eab308", asPrimary: true,  asModifier: true,  modifierName: "Yellowish",  modifierAbbrev: "Ysh",  isActive: true },
  { name: "Orange",    abbrev: "Or",  cssColor: "#f97316", asPrimary: true,  asModifier: true,  modifierName: "Orangy",     modifierAbbrev: "Ory",  isActive: true },
  { name: "Red",       abbrev: "R",   cssColor: "#dc2626", asPrimary: true,  asModifier: true,  modifierName: "Reddish",    modifierAbbrev: "Rdsh", isActive: true },
  { name: "Pink",      abbrev: "Pk",  cssColor: "#ec4899", asPrimary: true,  asModifier: true,  modifierName: "Pinkish",    modifierAbbrev: "Pksh", isActive: true },
  { name: "Brown",     abbrev: "Br",  cssColor: "#92400e", asPrimary: true,  asModifier: true,  modifierName: "Brownish",   modifierAbbrev: "Brsh", isActive: true },
  // Cool hues
  { name: "Green",     abbrev: "Gn",  cssColor: "#16a34a", asPrimary: true,  asModifier: true,  modifierName: "Greenish",   modifierAbbrev: "Gnsh", isActive: true },
  { name: "Blue",      abbrev: "Bl",  cssColor: "#3b82f6", asPrimary: true,  asModifier: true,  modifierName: "Bluish",     modifierAbbrev: "Blsh", isActive: true },
  { name: "Violet",    abbrev: "V",   cssColor: "#8b5cf6", asPrimary: true,  asModifier: true,  modifierName: "Violetish",  modifierAbbrev: "Vsh",  isActive: true },
  { name: "Purple",    abbrev: "Pp",  cssColor: "#a855f7", asPrimary: true,  asModifier: true,  modifierName: "Purplish",   modifierAbbrev: "Ppsh", isActive: true },
  // Neutral hues
  { name: "Gray",      abbrev: "Gy",  cssColor: "#6b7280", asPrimary: true,  asModifier: true,  modifierName: "Grayish",    modifierAbbrev: "Gysh", isActive: true },
  { name: "Black",     abbrev: "Bk",  cssColor: "#1f2937", asPrimary: true,  asModifier: false,                                                     isActive: true },
  { name: "White",     abbrev: "W",   cssColor: "#f9fafb", asPrimary: true,  asModifier: false,                                                     isActive: true },
  // Specialty
  { name: "Chameleon", abbrev: "Ch",  cssColor: "#65a30d", asPrimary: true,  asModifier: false,                                                     isActive: true },
  { name: "Champagne", abbrev: "Chm", cssColor: "#d4a76a", asPrimary: true,  asModifier: false,                                                     isActive: true },
];

// Wire up the deprecated FANCY_COLORS from the new components
FANCY_COLORS = FANCY_COLOR_COMPONENTS.map((c) => ({ name: c.name, isActive: c.isActive }));

/** Build a compact abbreviation from fancy color components.
    Example: buildFancyAbbrev("FV", ["Gnsh"], "Br", "Y") → "FVGnshBrY" */
export function buildFancyAbbrev(
  intensityCode: string,
  modifierAbbrevs: string[],
  ...primaryAbbrevs: string[]
): string {
  return intensityCode + modifierAbbrevs.join("") + primaryAbbrevs.join("");
}

/** Build the full GIA name from fancy color components.
    Example: buildFancyFullName("Fancy Vivid", ["Greenish"], "Brown", "Yellow")
             → "Fancy Vivid Greenish Brown-Yellow" */
export function buildFancyFullName(
  intensityLabel: string,
  modifierNames: string[],
  ...primaryNames: string[]
): string {
  const parts = [intensityLabel, ...modifierNames, primaryNames.join("-")];
  return parts.filter(Boolean).join(" ");
}

/* ─── GIA Fancy Color Validation ───
   Based on GIA GTL color grading methodology (King et al., Gems & Gemology, 1994)
   and the GIA Colored Diamond Reference Charts (King, 2006).

   Key GIA rules:
   1. The 27 hue positions form a continuous circle — modifiers must be
      ADJACENT to the primary color on the hue wheel. Complementary
      colors (e.g., Yellowish Blue) cannot be combined.
   2. "Pink" substitutes for "Red" at lighter tones (GIA standard).
   3. Brown/Brownish = neutral modifier for warm colors losing saturation.
      Gray/Grayish = neutral modifier for cool colors losing saturation.
   4. Not all intensity grades apply to all colors (e.g., no Fancy Vivid Brown).
   5. Black, White, Chameleon are special — limited intensity/modifier options.

   IGI follows GIA's methodology closely. HRD may use non-standard
   combinations that don't appear on GIA's hue circle. */

export type FancyColorValidation = {
  status: "gia" | "non-standard" | "impossible";
  /** Which labs would grade this way */
  labs: string[];
  /** Short explanation for the UI */
  reason: string;
  /** Educational note — why this is/isn't valid */
  educationalNote: string;
};

/** Modifier → valid primary color combinations per GIA hue circle.
    Only colors ADJACENT on the 27-hue wheel can be combined.
    Brown/Gray are "neutral modifiers" with broader applicability. */
const GIA_VALID_MODIFIER_PRIMARY: Record<string, Set<string>> = {
  // Warm-to-warm adjacency + neutral primaries (Brown/Gray accept chromatic modifiers
  // because they sit outside the 27-hue wheel — the modifier describes the TINT of the neutral)
  Ysh:  new Set(["Or", "Gn", "Br", "Gy"]),          // Yellowish Orange/Green + Yellowish Brown/Gray
  Ory:  new Set(["Y", "R", "Pk", "Br"]),             // Orangy Yellow/Red/Pink + Orangy Brown
  Rdsh: new Set(["Or", "Pp", "Br"]),                 // Reddish Orange/Purple + Reddish Brown
  Pksh: new Set(["Br", "Pp", "Or"]),                 // Pinkish Brown/Purple/Orange
  // Cool-to-cool adjacency + neutral primaries
  Gnsh: new Set(["Y", "Bl", "Br", "Gy"]),           // Greenish Yellow/Blue + Greenish Brown/Gray
  Blsh: new Set(["Gn", "V", "Gy"]),                 // Bluish Green/Violet + Bluish Gray
  Vsh:  new Set(["Bl", "Gy"]),                       // Violetish Blue + Violetish Gray
  Ppsh: new Set(["R", "Pk"]),                        // Purplish Red/Pink
  // Neutral modifiers — broader range (desaturation)
  Brsh: new Set(["Y", "Or", "Pk", "Gn", "R", "Gy"]),  // Brownish + warm + green + Gray
  Gysh: new Set(["Bl", "Gn", "V", "Pp", "Y", "Br"]),  // Grayish + cool + yellow + Brown
};

/** Valid two-primary (hyphenated) combinations per GIA.
    Format: "A-B" where both orderings imply validity. Encoded as a Set of
    sorted pair strings. Used by validateFancyColor() to block non-adjacent
    hyphenated primaries like "Blue-Yellow" (complementary) or "Red-Pink"
    (same hue family at different tones).

    Confirmed from GIA Colored Diamond Reference Charts (King, 2006). */
const GIA_HYPHENATED_PAIRS: Set<string> = new Set([
  // Warm wheel positions
  "Or-Y",   // Orange-Yellow / Yellow-Orange
  "Or-R",   // Orange-Red / Red-Orange
  // Warm-to-cool transition
  "Gn-Y",   // Green-Yellow / Yellow-Green
  // Cool wheel positions
  "Bl-Gn",  // Blue-Green / Green-Blue
  "Bl-V",   // Blue-Violet / Violet-Blue
  "Pp-V",   // Purple-Violet / Violet-Purple
  // Neutrals with adjacent chromatic primaries (Brown warm, Gray cool)
  "Br-Y",   // Brown-Yellow / Yellow-Brown
  "Br-Or",  // Brown-Orange / Orange-Brown
  "Br-Pk",  // Brown-Pink / Pink-Brown
  "Br-R",   // Brown-Red / Red-Brown (rare, documented)
  "Gy-Bl",  // Gray-Blue / Blue-Gray
  "Gy-V",   // Gray-Violet / Violet-Gray
  "Gy-Gn",  // Gray-Green / Green-Gray
  "Gy-Pp",  // Gray-Purple / Purple-Gray
]);

/** Normalize a pair to the canonical "A-B" key format (alphabetical). */
function pairKey(a: string, b: string): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/** Check whether a hyphenated two-primary pair is GIA-valid. */
export function checkHyphenatedPair(priA: string, priB: string): "gia" | "non-standard" {
  return GIA_HYPHENATED_PAIRS.has(pairKey(priA, priB)) ? "gia" : "non-standard";
}

/* ─── Color Origin (GIA Colored Diamond Grading Report field) ─── */

export type ColorOrigin = {
  code: "natural" | "hpht" | "irradiated" | "coated" | "multi";
  label: string;
  shortLabel: string;
  badgeColor: string;
  desc: string;
  isDefault: boolean;
};

export const COLOR_ORIGINS: ColorOrigin[] = [
  { code: "natural",    label: "Natural",          shortLabel: "Natural", badgeColor: "#10b981", desc: "Color is untreated — formed naturally in the earth",                               isDefault: true  },
  { code: "hpht",       label: "HPHT Treated",     shortLabel: "HPHT",    badgeColor: "#f59e0b", desc: "High-Pressure High-Temperature processed — permanent but disclosed as treated",    isDefault: false },
  { code: "irradiated", label: "Irradiated",       shortLabel: "Irrad",   badgeColor: "#ef4444", desc: "Neutron/electron irradiation + annealing — permanent color alteration",            isDefault: false },
  { code: "coated",     label: "Coated",           shortLabel: "Coated",  badgeColor: "#ef4444", desc: "Surface coating applied — may wear or scratch off over time",                       isDefault: false },
  { code: "multi",      label: "Multi-Process",    shortLabel: "Multi",   badgeColor: "#dc2626", desc: "Combination of treatments (HPHT + irradiation, etc.)",                             isDefault: false },
];

/* ─── Color Distribution (GIA Colored Diamond field) ─── */

export type ColorDistribution = {
  code: "even" | "uneven";
  label: string;
  desc: string;
  isDefault: boolean;
};

export const COLOR_DISTRIBUTIONS: ColorDistribution[] = [
  { code: "even",   label: "Even",   desc: "Color is uniformly distributed throughout the stone",            isDefault: true  },
  { code: "uneven", label: "Uneven", desc: "Color is concentrated in zones or graining — affects value",    isDefault: false },
];

/* ─── Fluorescence Color (separate from intensity) ─── */

export type FluorescenceColor = {
  code: "blue" | "yellow" | "orange" | "green" | "white";
  label: string;
  cssColor: string;
  desc: string;
  isDefault: boolean;
};

export const FLUORESCENCE_COLORS: FluorescenceColor[] = [
  { code: "blue",   label: "Blue",   cssColor: "#3b82f6", desc: "Most common — boosts face-up whiteness on near-colorless stones",  isDefault: true  },
  { code: "yellow", label: "Yellow", cssColor: "#eab308", desc: "Rare — can flatten the look of yellow diamonds under UV",          isDefault: false },
  { code: "orange", label: "Orange", cssColor: "#f97316", desc: "Rare — warm reaction, may reduce pink face-up",                    isDefault: false },
  { code: "green",  label: "Green",  cssColor: "#16a34a", desc: "Very rare — associated with Type IaB stones",                      isDefault: false },
  { code: "white",  label: "White",  cssColor: "#f3f4f6", desc: "Uncommon — chalky reaction, typically hurts face-up",              isDefault: false },
];

/** Intensity grades that are IMPOSSIBLE for certain primary colors.
    Based on GIA's tone/saturation grid (Figure 20, 22 in King et al.). */
const GIA_IMPOSSIBLE_INTENSITY_COLOR: Record<string, Set<string>> = {
  // Yellow: below Fancy Light = D-Z scale, not fancy grading
  "Y":  new Set(["Fnt", "VL", "Lt"]),
  // Brown: no Faint/VL (those are D-Z Cape grades), no Vivid/Intense (desaturated by nature)
  "Br": new Set(["Fnt", "VL", "FV", "FI"]),
  // Gray: same pattern as Brown — desaturated, can't reach Vivid/Intense
  "Gy": new Set(["Fnt", "VL", "FV", "FI"]),
  // Black: ONLY "Fancy Black" — every other intensity blocked
  "Bk": new Set(["Fnt", "VL", "Lt", "FL", "FDk", "FI", "FV", "FDp"]),
  // White: ONLY "Fancy White"
  "W":  new Set(["Fnt", "VL", "Lt", "FL", "FDk", "FI", "FV", "FDp"]),
  // Chameleon: Fancy, Fancy Deep, Fancy Dark only (observed grades)
  "Ch": new Set(["Fnt", "VL", "Lt", "FL", "FI", "FV"]),
  // Red: ONLY "Fancy Red" — no other intensity has ever been graded by GIA.
  // At lighter tones Red becomes Pink. At higher sat it's still just Fancy Red.
  "R":  new Set(["Fnt", "VL", "Lt", "FL", "FI", "FV", "FDp", "FDk"]),
};

/** Check if a single modifier → primary pair is GIA-valid.
    Returns "gia" | "non-standard" | "unknown" (if no rule exists). */
export function checkModifierPrimaryPair(modAbbrev: string, priAbbrev: string): "gia" | "non-standard" | "unknown" {
  const validSet = GIA_VALID_MODIFIER_PRIMARY[modAbbrev];
  if (!validSet) return "unknown"; // modifier not in our rules
  return validSet.has(priAbbrev) ? "gia" : "non-standard";
}

/** Check if an intensity is valid for a given primary color.
    Uses the excludedPrimaries field on FANCY_INTENSITIES (primary source)
    and falls back to GIA_IMPOSSIBLE_INTENSITY_COLOR (legacy).
    Returns "gia" | "impossible". */
export function checkIntensityPrimary(intensityCode: string, priAbbrev: string): "gia" | "impossible" {
  // Check new system: intensity → excluded primaries
  const intensity = FANCY_INTENSITIES.find(i => i.code === intensityCode);
  if (intensity && intensity.excludedPrimaries.includes(priAbbrev)) return "impossible";
  // Fallback to old system: primary → excluded intensities
  const blocked = GIA_IMPOSSIBLE_INTENSITY_COLOR[priAbbrev];
  return blocked?.has(intensityCode) ? "impossible" : "gia";
}

/** Validate a fancy color combination against GIA standards.
    Returns status + educational explanation. Does NOT block the user. */
export function validateFancyColor(
  intensityCode: string | null,
  modifierAbbrevs: string[],
  primaryAbbrevs: string[],
): FancyColorValidation {
  if (!intensityCode || primaryAbbrevs.length === 0) {
    return { status: "gia", labs: [], reason: "", educationalNote: "" };
  }

  // 1. Check intensity + primary color compatibility
  for (const pri of primaryAbbrevs) {
    const blocked = GIA_IMPOSSIBLE_INTENSITY_COLOR[pri];
    if (blocked?.has(intensityCode)) {
      const colorName = FANCY_COLOR_COMPONENTS.find(c => c.abbrev === pri)?.name || pri;
      const intName = FANCY_INTENSITIES.find(i => i.code === intensityCode)?.label || intensityCode;
      if (pri === "Bk" || pri === "W" || pri === "Ch") {
        return {
          status: "impossible",
          labs: [],
          reason: `${colorName} only exists as "Fancy ${colorName}"`,
          educationalNote: `${colorName} diamonds are special cases in the GIA system. ${colorName === "Black" ? "Black diamonds have no hue — only the term \"Fancy\" applies." : colorName === "White" ? "White (opalescent) diamonds are extremely rare. GIA uses only \"Fancy\" for these." : "Chameleon diamonds change color — GIA typically grades them as \"Fancy\" only."}`,
        };
      }
      return {
        status: "impossible",
        labs: [],
        reason: `"${intName} ${colorName}" contradicts GIA definitions`,
        educationalNote: pri === "Br"
          ? "Brown is by definition a desaturated warm color (dark yellow/orange). It cannot reach the high saturation required for Vivid or Intense grades. At higher saturations, the color would be graded as Yellow or Orange instead."
          : pri === "Gy"
          ? "Gray represents the absence of saturation. A \"Vivid Gray\" is a contradiction — at higher saturations, the stone would be graded by its actual hue (Blue, Green, etc.)."
          : `Red diamonds are among the rarest in nature. GIA has only ever graded them as "Fancy Red" — the color requires a very specific combination of tone and saturation that doesn't exist at other intensity levels.`,
      };
    }
  }

  // 2. Check hyphenated two-primary validity (NEW)
  if (primaryAbbrevs.length === 2) {
    const [a, b] = primaryAbbrevs;

    // 2a. Specials (Black/White/Chameleon/Champagne) are NEVER hyphenated
    const SPECIALS = new Set(["Bk", "W", "Ch", "Chm"]);
    if (SPECIALS.has(a) || SPECIALS.has(b)) {
      const nameOf = (x: string) => FANCY_COLOR_COMPONENTS.find(c => c.abbrev === x)?.name || x;
      const special = SPECIALS.has(a) ? nameOf(a) : nameOf(b);
      return {
        status: "impossible",
        labs: [],
        reason: `${special} is never hyphenated with another primary color`,
        educationalNote: `${special} diamonds are always graded with a single hue term on GIA reports. The stone is either ${special.toLowerCase()} or it isn't — GIA does not use "${nameOf(a)}-${nameOf(b)}" combinations for these special categories.`,
      };
    }

    // 2b. Red-Pink same-family ban — Pink substitutes for Red at lighter tones,
    //     never combined as hyphenated primaries
    const redPink = new Set(["R", "Pk"]);
    if (redPink.has(a) && redPink.has(b)) {
      return {
        status: "impossible",
        labs: [],
        reason: "Red and Pink are the same hue family at different tones",
        educationalNote: "In the GIA system, Pink IS the lighter-tone form of Red — they are never combined as hyphenated primaries. A stone showing both characteristics would be graded as \"Fancy Red\" (high sat) or as one of the Pink intensity grades (Fancy Light Pink through Fancy Vivid Pink).",
      };
    }

    // 2c. Must be an adjacent pair on the GIA hue wheel
    if (checkHyphenatedPair(a, b) !== "gia") {
      const nameA = FANCY_COLOR_COMPONENTS.find(c => c.abbrev === a)?.name || a;
      const nameB = FANCY_COLOR_COMPONENTS.find(c => c.abbrev === b)?.name || b;
      return {
        status: "non-standard",
        labs: ["HRD"],
        reason: `"${nameA}-${nameB}" is not an adjacent hue pair on the GIA wheel`,
        educationalNote: `GIA only hyphenates primary colors that sit next to each other on the 27-hue wheel (e.g., Brown-Yellow, Blue-Green). "${nameA}" and "${nameB}" are too far apart — GIA would grade the stone with one primary and a modifier for any secondary influence. Some labs may still use this description.`,
      };
    }
  }

  // 3. Check modifier + primary adjacency on the hue wheel
  for (const mod of modifierAbbrevs) {
    const validPrimaries = GIA_VALID_MODIFIER_PRIMARY[mod];
    if (validPrimaries) {
      for (const pri of primaryAbbrevs) {
        if (!validPrimaries.has(pri)) {
          const modName = FANCY_COLOR_COMPONENTS.find(c => c.modifierAbbrev === mod)?.modifierName || mod;
          const priName = FANCY_COLOR_COMPONENTS.find(c => c.abbrev === pri)?.name || pri;
          return {
            status: "non-standard",
            labs: ["HRD"],
            reason: `"${modName} ${priName}" is not on the GIA hue circle`,
            educationalNote: `GIA's 27-hue system only combines colors that are ADJACENT on the color wheel. "${modName}" and "${priName}" are too far apart — you'd need to pass through other hues to get there. However, some labs (notably HRD) may still use this description. If you see this on a certificate, verify the color independently.`,
          };
        }
      }
    }
  }

  // 4. Champagne as single primary is non-GIA trade term
  if (primaryAbbrevs.length === 1 && primaryAbbrevs[0] === "Chm") {
    return {
      status: "non-standard",
      labs: ["HRD", "Argyle"],
      reason: "Champagne is a trade term, not GIA terminology",
      educationalNote: "Champagne is an Argyle Mine / HRD marketing term for light-to-medium brown diamonds. GIA would grade this stone as a form of Fancy Brown (e.g., Fancy Light Yellowish Brown). If your cert says Champagne, it's not from GIA.",
    };
  }

  // 5. Valid GIA combination
  return {
    status: "gia",
    labs: ["GIA"],
    reason: "Standard GIA color description",
    educationalNote: "This is a valid color description per GIA's 27-hue system. You can expect this exact terminology on a GIA Colored Diamond Grading Report.",
  };
}

/* ─── Size Categorization — from Diamond Size Taxonomy reference ─── */

export type SizeCategory = {
  code: string;
  name: string;
  umbrella: string;          // SML, DOS, CNT, LRG, SPC
  umbrellaName: string;      // Smalls, Dossiers, Centers, Large, Specials
  ctFrom: number;
  ctTo: number;
  sieveFrom?: string;        // sieve range if applicable
  sieveTo?: string;
  mmFrom?: string;
  mmTo?: string;
  isActive: boolean;
};

/** Diamond size categories from the SPRKS Size Taxonomy reference chart.
    Maps carat ranges to trade categories used across parcels and singles. */
export const SIZE_CATEGORIES: SizeCategory[] = [
  // SMALLS — Umbrella < 0.300 ct
  { code: "MICRO", name: "Micro",          umbrella: "SML", umbrellaName: "Smalls",    ctFrom: 0,      ctTo: 0.0059,  sieveFrom: "S-3",   sieveTo: "+2",     mmFrom: "0.60", mmTo: "1.24",  isActive: true },
  { code: "STAR",  name: "Stars",          umbrella: "SML", umbrellaName: "Smalls",    ctFrom: 0.0060, ctTo: 0.0200,  sieveFrom: "+2",    sieveTo: "+6.5",   mmFrom: "0.60", mmTo: "1.70",  isActive: true },
  { code: "FMEL",  name: "Fine Melee",     umbrella: "SML", umbrellaName: "Smalls",    ctFrom: 0.0201, ctTo: 0.0800,  sieveFrom: "+6.5",  sieveTo: "+11",    mmFrom: "1.80", mmTo: "2.70",  isActive: true },
  { code: "CMEL",  name: "Classic Melee",  umbrella: "SML", umbrellaName: "Smalls",    ctFrom: 0.0801, ctTo: 0.1500,  sieveFrom: "+11",   sieveTo: "+14",    mmFrom: "2.70", mmTo: "3.75",  isActive: true },
  { code: "LMEL",  name: "Large Melee",    umbrella: "SML", umbrellaName: "Smalls",    ctFrom: 0.1501, ctTo: 0.1999,  sieveFrom: "+14",   sieveTo: "+16.5",  mmFrom: "3.30", mmTo: "3.75",  isActive: true },
  { code: "SMNM",  name: "Smalls (nm)",    umbrella: "SML", umbrellaName: "Smalls",    ctFrom: 0.2000, ctTo: 0.2999,  sieveFrom: "+16.5", sieveTo: "+19.5",  mmFrom: "3.75", mmTo: "4.30",  isActive: true },
  // DOSSIERS — 0.300–0.990 ct
  { code: "DOS",   name: "Dossiers",       umbrella: "DOS", umbrellaName: "Dossiers",  ctFrom: 0.3000, ctTo: 0.6900,                                                                        isActive: true },
  { code: "DOS+",  name: "Dossiers+",      umbrella: "DOS", umbrellaName: "Dossiers",  ctFrom: 0.7000, ctTo: 0.9900,                                                                        isActive: true },
  // CENTERS — 1.000–4.990 ct
  { code: "CNT",   name: "Centers",        umbrella: "CNT", umbrellaName: "Centers",   ctFrom: 1.0000, ctTo: 2.9900,                                                                        isActive: true },
  { code: "CNT+",  name: "Centers+",       umbrella: "CNT", umbrellaName: "Centers",   ctFrom: 3.0000, ctTo: 4.9900,                                                                        isActive: true },
  // LARGE — 5.000–9.990 ct
  { code: "LRG",   name: "Large",          umbrella: "LRG", umbrellaName: "Large",     ctFrom: 5.0000, ctTo: 6.9900,                                                                        isActive: true },
  { code: "LRG+",  name: "Large+",         umbrella: "LRG", umbrellaName: "Large",     ctFrom: 7.0000, ctTo: 9.9900,                                                                        isActive: true },
  // SPECIALS — 10.000+ ct
  { code: "SPC",   name: "Specials",       umbrella: "SPC", umbrellaName: "Specials",  ctFrom: 10.000, ctTo: 29.990,                                                                        isActive: true },
  { code: "SPC+",  name: "Specials+",      umbrella: "SPC", umbrellaName: "Specials",  ctFrom: 30.000, ctTo: 999,                                                                           isActive: true },
];

/* ─── Clarity ─── */

export type ClarityGrade = {
  code: string;
  label: string;
  group: string;          // "Flawless" | "VVS" | "VS" | "SI" | "Included"
  desc: string;           // short educational description
  /** HRD/European alias (P1/P2/P3 for I1/I2/I3, LC for IF) */
  alias?: string;
  isActive: boolean;
};

export const CLARITY_GRADES: ClarityGrade[] = [
  { code: "FL",   label: "Flawless",                        group: "Flawless", desc: "No inclusions or blemishes under 10× magnification", isActive: true },
  { code: "IF",   label: "Internally Flawless",             group: "Flawless", desc: "No inclusions, only insignificant blemishes under 10×", alias: "LC", isActive: true },
  { code: "VVS1", label: "Very Very Slightly Included 1",   group: "VVS",      desc: "Minute inclusions, extremely difficult to see under 10×", isActive: true },
  { code: "VVS2", label: "Very Very Slightly Included 2",   group: "VVS",      desc: "Minute inclusions, very difficult to see under 10×", isActive: true },
  { code: "VS1",  label: "Very Slightly Included 1",        group: "VS",       desc: "Minor inclusions, difficult to see under 10×", isActive: true },
  { code: "VS2",  label: "Very Slightly Included 2",        group: "VS",       desc: "Minor inclusions, somewhat easy to see under 10×", isActive: true },
  { code: "SI1",  label: "Slightly Included 1",             group: "SI",       desc: "Noticeable inclusions, easy to see under 10×", isActive: true },
  { code: "SI2",  label: "Slightly Included 2",             group: "SI",       desc: "Noticeable inclusions, very easy to see under 10×, may be eye-visible", isActive: true },
  { code: "SI3",  label: "Slightly Included 3",             group: "SI",       desc: "Used by EGL/some labs — not a GIA grade. Inclusions eye-visible", isActive: true },
  { code: "I1",   label: "Included 1",                      group: "Included", desc: "Obvious inclusions under 10×, may affect transparency and brilliance", alias: "P1", isActive: true },
  { code: "I2",   label: "Included 2",                      group: "Included", desc: "Obvious inclusions, easily visible to the naked eye", alias: "P2", isActive: true },
  { code: "I3",   label: "Included 3",                      group: "Included", desc: "Very obvious inclusions, affect brilliance significantly", alias: "P3", isActive: false },
];

/** +/- sub-grade modifiers used in the Indian sightholder trade
    (KGK, SRK, Hari Krishna, etc.) to indicate borderline grades.
    A VS2- means "low VS2, borderline SI1". */
export const CLARITY_SUBGRADE_MODIFIERS = {
  enabled: true,
  options: [
    { code: "+", label: "Strong (high end of grade)", desc: "Closer to the next better grade" },
    { code: "",  label: "Standard (center of grade)", desc: "Typical for this clarity grade" },
    { code: "-", label: "Low (low end of grade)", desc: "Closer to the next lower grade — borderline" },
  ],
};

export type EyeCleanOption = {
  code: string;
  label: string;
  desc: string;
  isActive: boolean;
};

/** Eye-clean scale — follows RapNet's 5-value system, the B2B standard.
    Assessment at 6-12 inches, face-up, 20/20 vision, daylight equivalent. */
export const EYE_CLEAN_OPTIONS: EyeCleanOption[] = [
  { code: "EC",  label: "Eye Clean",  desc: "No inclusions visible to the naked eye at arm's length", isActive: true },
  { code: "BDL", label: "Borderline", desc: "Inclusions at the threshold of visibility — depends on viewing angle", isActive: true },
  { code: "E1",  label: "E1",         desc: "Minor inclusions faintly visible — only noticeable if you know where to look", isActive: true },
  { code: "E2",  label: "E2",         desc: "Inclusions visible to the naked eye — noticeable upon inspection", isActive: true },
  { code: "NEC", label: "Not EC",     desc: "Inclusions clearly visible without magnification", isActive: true },
];

/** Inclusion types — GIA "Key to Symbols" canonical list.
    Used for clarity characteristics tracking on individual stones. */
export type InclusionType = {
  code: string;
  name: string;
  category: "internal" | "external";
  isActive: boolean;
};

export const INCLUSION_TYPES: InclusionType[] = [
  // Internal (inclusions)
  { code: "Xtl",   name: "Crystal",           category: "internal", isActive: true },
  { code: "Ndl",   name: "Needle",            category: "internal", isActive: true },
  { code: "PP",    name: "Pinpoint",          category: "internal", isActive: true },
  { code: "Cld",   name: "Cloud",             category: "internal", isActive: true },
  { code: "Ftr",   name: "Feather",           category: "internal", isActive: true },
  { code: "TW",    name: "Twinning Wisp",     category: "internal", isActive: true },
  { code: "IntGr", name: "Internal Graining", category: "internal", isActive: true },
  { code: "K",     name: "Knot",              category: "internal", isActive: true },
  { code: "Cv",    name: "Cavity",            category: "internal", isActive: true },
  { code: "Br",    name: "Bruise",            category: "internal", isActive: true },
  { code: "IndN",  name: "Indented Natural",  category: "internal", isActive: true },
  { code: "LDH",   name: "Laser Drill Hole",  category: "internal", isActive: true },
  // External (blemishes)
  { code: "N",     name: "Natural",           category: "external", isActive: true },
  { code: "EF",    name: "Extra Facet",       category: "external", isActive: true },
  { code: "Nik",   name: "Nick",              category: "external", isActive: false },
  { code: "Scr",   name: "Scratch",           category: "external", isActive: false },
  { code: "Pit",   name: "Pit",               category: "external", isActive: false },
  { code: "Chp",   name: "Chip",              category: "external", isActive: false },
  { code: "PL",    name: "Polish Lines",      category: "external", isActive: false },
  { code: "Abr",   name: "Abrasion",          category: "external", isActive: false },
];

/** Black/White inclusion mapping — RapNet standard.
    Position = Table (T) or Crown (C). Severity 0-3.
    Also tracks Open inclusions at Table/Crown/Pavilion/Girdle. */
export type InclusionSeverity = { code: string; label: string };
export const INCLUSION_SEVERITIES: InclusionSeverity[] = [
  { code: "0", label: "None / Meaningless" },
  { code: "1", label: "Small" },
  { code: "2", label: "Medium" },
  { code: "3", label: "Large" },
];

export const INCLUSION_POSITIONS = {
  black: ["Table", "Crown"] as const,
  white: ["Table", "Crown"] as const,
  open:  ["Table", "Crown", "Pavilion", "Girdle"] as const,
};

/** Table inclusion position — Gharenu DGS scale */
export const TABLE_INCLUSION_POSITIONS = [
  { code: "TO", label: "Outside table",  desc: "Inclusions mostly outside the table facet" },
  { code: "T1", label: "Low in table",   desc: "Small proportion of inclusions in the table area" },
  { code: "T2", label: "Medium in table", desc: "Moderate inclusions visible through the table" },
  { code: "T3", label: "High in table",  desc: "Significant inclusions concentrated in/under the table" },
  { code: "T4", label: "Full table",     desc: "Almost all inclusions visible directly through the table" },
];

/* ─── Shapes ─── */

export type ShapeConfig = {
  code: string;         // GIA abbreviation (RBC, PS, OV, etc.)
  name: string;         // GIA full name (Round Brilliant, Pear, etc.)
  rapnetName: string;   // RapNet upload name (Round, Pear, etc.)
  /** true for Round Brilliant only — other shapes have no CUT grade. */
  hasCutGrade: boolean;
  /** "LxWxD" for fancies, "D1xD2xD" for round. */
  measurementFormat: "LxWxD" | "D1xD2xD";
  isActive: boolean;
};

export const SHAPES: ShapeConfig[] = [
  // Round — the only shape with a CUT grade
  { code: "RBC", name: "Round Brilliant", rapnetName: "Round", hasCutGrade: true, measurementFormat: "D1xD2xD", isActive: true },

  // Primary fancy shapes (most traded)
  { code: "PS",  name: "Pear",                    rapnetName: "Pear",              hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "OV",  name: "Oval",                    rapnetName: "Oval",              hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "MQ",  name: "Marquise",                rapnetName: "Marquise",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "HS",  name: "Heart",                   rapnetName: "Heart",             hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "RA",  name: "Radiant",                 rapnetName: "Radiant",           hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "PR",  name: "Princess",                rapnetName: "Princess",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "EM",  name: "Emerald",                 rapnetName: "Emerald",           hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "AS",  name: "Asscher",                 rapnetName: "Asscher",           hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "SEM", name: "Sq. Emerald",             rapnetName: "Square Emerald",    hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "ASE", name: "Asscher & Sq. Emerald",   rapnetName: "Asscher",           hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "SQR", name: "Square Radiant",          rapnetName: "Square Radiant",    hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "CU",  name: "Cushion (All)",           rapnetName: "Cushion Brilliant", hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },

  // Secondary fancy shapes
  { code: "CB",  name: "Cushion Brilliant",  rapnetName: "Cushion Brilliant",  hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "CM",  name: "Cushion Modified",   rapnetName: "Cushion Modified",   hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "BG",  name: "Baguette",           rapnetName: "Baguette",           hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "EC",  name: "European Cut",       rapnetName: "European Cut",       hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "OM",  name: "Old Miner",          rapnetName: "Old Miner",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "BR",  name: "Briolette",          rapnetName: "Briolette",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "BU",  name: "Bullets",            rapnetName: "Bullets",            hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "CF",  name: "Calf",               rapnetName: "Calf",               hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "CRB", name: "Circular Brilliant", rapnetName: "Circular Brilliant", hasCutGrade: false, measurementFormat: "D1xD2xD", isActive: false },
  { code: "EP",  name: "Epaulette",          rapnetName: "Epaulette",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "FL",  name: "Flanders",           rapnetName: "Flanders",           hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "HM",  name: "Half Moon",          rapnetName: "Half Moon",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "HX",  name: "Hexagonal",          rapnetName: "Hexagonal",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "KT",  name: "Kite",               rapnetName: "Kite",               hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "LZ",  name: "Lozenge",            rapnetName: "Lozenge",            hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "OC",  name: "Octagonal",          rapnetName: "Octagonal",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "PN",  name: "Pentagonal",         rapnetName: "Pentagonal",         hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "RS",  name: "Rose",               rapnetName: "Rose",               hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "SH",  name: "Shield",             rapnetName: "Shield",             hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "SQ",  name: "Square",             rapnetName: "Square",             hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "ST",  name: "Star",               rapnetName: "Star",               hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "TB",  name: "Tapered Baguette",   rapnetName: "Tapered Baguette",   hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "TBU", name: "Tapered Bullet",     rapnetName: "Tapered Bullet",     hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "TP",  name: "Trapezoid",          rapnetName: "Trapezoid",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "TRI", name: "Triangular",         rapnetName: "Triangular",         hasCutGrade: false, measurementFormat: "LxWxD", isActive: false },
  { code: "TL",  name: "Trilliant",          rapnetName: "Trilliant",          hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
  { code: "OTH", name: "Other",              rapnetName: "Other",              hasCutGrade: false, measurementFormat: "LxWxD", isActive: true },
];

/* ─── Shade / Tinge / Milky / Luster ─── */

/* ─── Stone Statuses (Singles) ─── */

/* The status system tracks where a stone is in its lifecycle. Based on
   the SampleTradingCo status flow diagram and the full status code table.

   6 groups: AVL (Available/sellable), WRK (Work/hold but sellable),
   HLD (Hold/reserved), SLD (Sold/outbound), INC (Incident).

   Color coding follows the bar color on the left side of the Singles list
   (unified canonical palette per src/docs/STATUS_SEMANTICS.md, 2026-04-15):
   - Emerald (#10b981) = Available — stone can be sold
   - Amber   (#f59e0b) = Work — being processed, but still sellable
   - Orange  (#fb923c) = Soft hold — reserved but release possible
   - Red     (#ef4444) = Hard hold — not available for sale
   - Gray    (#9ca3af) = Sold — outbound or completed
   - Dark    (#374151) = Incident — broken, lost, stolen
   - Teal    (#14b8a6) = Virtual — DMDX-aggregated lab-grown (VRT only)

   Direction: INB = stone coming to us, OUB = stone going to client.
   Trigger: how the status gets set (manual, document, API, etc.). */

export type StatusGroup = "AVL" | "PRT" | "WRK" | "HLD" | "SLD" | "INC" | "VRT";
export type StatusDirection = "INB" | "OUB" | null;

export type StoneStatusDef = {
  code: string;
  label: string;
  group: StatusGroup;
  color: string;
  direction: StatusDirection;
  trigger: string;
  isDefault: boolean;
  isActive: boolean;
  /** Deprecated codes per the 2026-04-25 taxonomy lock (see
   *  src/docs/STATUS_SEMANTICS.md §8). They stay in the array so existing
   *  screens that reference them resolve cleanly; UI surfaces them with a
   *  legacy badge + the `replacedBy` target so users + code can migrate. */
  deprecated?: {
    /** ISO date when the code was deprecated. */
    since: string;
    /** Plain-English reason. */
    reason: string;
    /** New code to migrate to. `null` if the concept is gone entirely
     *  (e.g. VRT-* became the `isVirtual` flag, not a code). */
    replacedBy: string | null;
  };
};

/** Stone-level flags — orthogonal to status. Locked 2026-04-25 (see
 *  src/docs/STATUS_SEMANTICS.md §8.3). A stone can carry zero, one, or
 *  many flags simultaneously; they don't fight with the lifecycle code. */
export type StoneFlagDef = {
  code: "dmdxListed" | "rapnetListed" | "isVirtual" | "forwardSold";
  label: string;
  /** Which stone categories the flag applies to. DMDX/RapNet are
   *  per-cert markets, so they're singles-only. isVirtual + forwardSold
   *  apply to both singles and parcels. */
  scope: "singles" | "both";
  desc: string;
};

export const STONE_FLAGS: StoneFlagDef[] = [
  {
    code: "dmdxListed",
    label: "DMDX listed",
    scope: "singles",
    desc: "Published on DMDX storefronts. Singles only — DMDX is a per-stone-cert market.",
  },
  {
    code: "rapnetListed",
    label: "RapNet listed",
    scope: "singles",
    desc: "Published on RapNet. Singles only — RapNet trades by GIA/IGI cert, not by parcel.",
  },
  {
    code: "isVirtual",
    label: "Virtual",
    scope: "both",
    desc: "Lab-grown / DMDX-fulfilled. On sale, system fires a PO to the underlying supplier instead of pulling from physical inventory. Applies to singles and lab-grown parcels.",
  },
  {
    code: "forwardSold",
    label: "Forward-sold",
    scope: "both",
    desc: "Already promised to a downstream buyer while still being acquired (AVL-PN). Carries linkedSaleRef → PF/SI/Inquiry. AI auto-flips when a matching sell-side commitment lands in another conversation. Surfaces stone in Movements incoming columns even pre-AVL-INS.",
  },
];

/* STATUS_GROUP_META hex values — unified to the canonical status palette
   per the status-indicators-unification brief (2026-04-15).
   - AVL: #22c55e → #10b981 (emerald, matches entity BR + canonical "OK")
   - VRT: #6366f1 → #14b8a6 (teal, distinct from AA purple / OJ blue)
   All other groups unchanged. */
export const STATUS_GROUP_META: Record<StatusGroup, { label: string; color: string; desc: string }> = {
  AVL: { label: "Available",  color: "#10b981", desc: "Stone can be sold — in stock or inbound" },
  PRT: { label: "At Partner", color: "#f59e0b", desc: "External service — stone has left the premises (lab, polisher, treatment, inscription)" },
  WRK: { label: "Work",       color: "#f59e0b", desc: "In-house operation — never leaves the premises (boiling, study, return-leg QC)" },
  HLD: { label: "Hold",       color: "#fb923c", desc: "Reserved — soft hold (sellable) or hard hold (blocked)" },
  SLD: { label: "Sold",       color: "#9ca3af", desc: "Sold — outbound to client" },
  INC: { label: "Incident",   color: "#374151", desc: "Broken, lost, or stolen" },
  VRT: { label: "Virtual",    color: "#14b8a6", desc: "DMDX-aggregated virtual stock — not physically held, dropship-on-sale (lab-grown only)" },
};

export const STONE_STATUSES: StoneStatusDef[] = [
  /* ── Available ── */
  { code: "AVL-INS", label: "In Stock",              group: "AVL", color: "#10b981", direction: null,  trigger: "Manual",              isDefault: true,  isActive: true },
  { code: "AVL-CI",  label: "Consignment In",        group: "AVL", color: "#10b981", direction: "INB", trigger: "Consignment In",      isDefault: true,  isActive: true },
  { code: "AVL-PN",  label: "Purchase Negotiations",  group: "AVL", color: "#10b981", direction: "INB", trigger: "WhatsApp / Manual",   isDefault: true,  isActive: true },
  { code: "AVL-AI",  label: "Awaiting Invoice",       group: "AVL", color: "#10b981", direction: "INB", trigger: "Purchase Slip / Invoice", isDefault: true, isActive: true },
  { code: "AVL-AP",  label: "Awaiting Payment",       group: "AVL", color: "#10b981", direction: "INB", trigger: "PI or Manual",         isDefault: true,  isActive: true },
  /* New 2026-04-25: collapses AVL-SP/ST/SD/SR/SO/SC/SE into one inbound-transit code with sub-chip showing the leg. */
  { code: "AVL-TRN", label: "In Transit (inbound)",   group: "AVL", color: "#10b981", direction: "INB", trigger: "Carrier API or Manual",isDefault: true,  isActive: true },
  /* DEPRECATED — Shipping sub-states (inbound). Replaced by AVL-TRN with sub-chip showing leg. Kept for migration. */
  { code: "AVL-SP",  label: "Shipping Pickup",        group: "AVL", color: "#10b981", direction: "INB", trigger: "Label email / WhatsApp", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },
  { code: "AVL-ST",  label: "Shipping Transit",       group: "AVL", color: "#10b981", direction: "INB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },
  { code: "AVL-SD",  label: "Shipping Depot",          group: "AVL", color: "#10b981", direction: "INB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },
  { code: "AVL-SR",  label: "Shipping Return",         group: "AVL", color: "#10b981", direction: "INB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },
  { code: "AVL-SO",  label: "Shipping Out for Delivery", group: "AVL", color: "#10b981", direction: "INB", trigger: "API / Email",      isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },
  { code: "AVL-DL",  label: "Delivered (paper) — awaiting RFID or manual confirm", group: "AVL", color: "#10b981", direction: "INB", trigger: "Carrier API or Manual", isDefault: true, isActive: true },
  { code: "AVL-SC",  label: "Shipping Customs",        group: "AVL", color: "#10b981", direction: "INB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },
  { code: "AVL-SE",  label: "Shipping Exception",      group: "AVL", color: "#f59e0b", direction: "INB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into AVL-TRN with sub-chip", replacedBy: "AVL-TRN" } },

  /* ── At Partner ── DEPRECATED 2026-04-25
     The PRT group is folded into WRK. The status code says WHAT is being
     done; the location field says WHERE physically. "At partner" vs
     "in-house" was a location distinction masquerading as a status
     distinction. Open follow-up: PRT-INS (inscription) has no clean new
     home — flag for next session (probably folds into WRK-LAB when done
     by the grading lab, or WRK-TRT when done by an external laser shop). */
  { code: "PRT-LAB", label: "Lab",                    group: "PRT", color: "#f59e0b", direction: null,  trigger: "Work Order or Manual", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "PRT folded into WRK; location field handles partner-vs-inhouse", replacedBy: "WRK-LAB" } },
  { code: "PRT-POL", label: "Polisher",               group: "PRT", color: "#f59e0b", direction: null,  trigger: "Work Order or Manual", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "PRT folded into WRK", replacedBy: "WRK-POL" } },
  { code: "PRT-TRT", label: "Treatment",              group: "PRT", color: "#f59e0b", direction: null,  trigger: "Work Order or Manual", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "PRT folded into WRK", replacedBy: "WRK-TRT" } },
  { code: "PRT-INS", label: "Inscription",            group: "PRT", color: "#f59e0b", direction: null,  trigger: "Work Order or Manual", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "PRT folded into WRK; inscription home open — see STATUS_SEMANTICS.md §8.10", replacedBy: null } },

  /* ── Work ── locked 2026-04-25
     7 codes covering all work activity. Status says WHAT is happening;
     the location field says WHERE. Sub-chip carries time-in-status or
     leg detail when the stone is in transit during a WRK-* trip.
     Returns from any work (lab / polisher / treatment / media) AND
     from any HLD-CO / HLD-SN converge into WRK-RCV (universal QC gate). */
  { code: "WRK-LAB", label: "Lab",                    group: "WRK", color: "#f59e0b", direction: null,  trigger: "WO or Manual",         isDefault: true,  isActive: true },
  { code: "WRK-POL", label: "Polishing",              group: "WRK", color: "#f59e0b", direction: null,  trigger: "WO or Manual",         isDefault: true,  isActive: true },
  { code: "WRK-TRT", label: "Treatment",              group: "WRK", color: "#f59e0b", direction: null,  trigger: "WO or Manual",         isDefault: true,  isActive: true },
  { code: "WRK-MED", label: "Media",                  group: "WRK", color: "#f59e0b", direction: null,  trigger: "WO or Manual",         isDefault: true,  isActive: true },
  { code: "WRK-BOI", label: "Boiling",                group: "WRK", color: "#f59e0b", direction: null,  trigger: "WO or Manual",         isDefault: true,  isActive: true },
  { code: "WRK-STD", label: "Study",                  group: "WRK", color: "#f59e0b", direction: null,  trigger: "WO or Manual",         isDefault: true,  isActive: true },
  { code: "WRK-RCV", label: "Received · QC",          group: "WRK", color: "#f59e0b", direction: null,  trigger: "RFID enter / RN / Manual", isDefault: true, isActive: true },
  /* DEPRECATED 2026-04-25 — return leg now collapses into HLD-TRN (inbound) → WRK-RCV. */
  { code: "WRK-RET", label: "Return Transit",         group: "WRK", color: "#f59e0b", direction: "INB", trigger: "RFID / Manual",       isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Return-leg state collapses into HLD-TRN inbound, then WRK-RCV on receipt", replacedBy: "HLD-TRN" } },
  { code: "WRK-SP",  label: "Shipping Pickup",        group: "WRK", color: "#f59e0b", direction: "OUB", trigger: "Label email / WhatsApp", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "Outbound transit during WRK lives on HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "WRK-ST",  label: "Shipping Transit",       group: "WRK", color: "#f59e0b", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Outbound transit during WRK lives on HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "WRK-SD",  label: "Shipping Depot",          group: "WRK", color: "#f59e0b", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Outbound transit during WRK lives on HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "WRK-SC",  label: "Shipping Customs",        group: "WRK", color: "#f59e0b", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Outbound transit during WRK lives on HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "WRK-SE",  label: "Shipping Exception",      group: "WRK", color: "#f59e0b", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Outbound transit during WRK lives on HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },

  /* ── Hold ── locked 2026-04-25
     5 codes. HLD-CO kept orange (group default) per §8.2 — overdue/risk
     escalation lives in the sub-chip text, not in tone. HLD-TRN is the
     single outbound-transit code with sub-chip showing the leg. */
  { code: "HLD-US",  label: "User",                   group: "HLD", color: "#fb923c", direction: null,  trigger: "Manual",              isDefault: true,  isActive: true },
  { code: "HLD-SN",  label: "Sales Negotiations",     group: "HLD", color: "#fb923c", direction: null,  trigger: "SN or Manual",        isDefault: true,  isActive: true },
  { code: "HLD-PF",  label: "Pro Forma",              group: "HLD", color: "#fb923c", direction: null,  trigger: "PF or Manual",        isDefault: true,  isActive: true },
  { code: "HLD-PC",  label: "Reserved · Production",  group: "HLD", color: "#3b82f6", direction: null,  trigger: "Production card",     isDefault: true,  isActive: true },
  { code: "HLD-CO",  label: "Consignment Out",        group: "HLD", color: "#fb923c", direction: "OUB", trigger: "CO or Manual",        isDefault: true,  isActive: true },
  { code: "HLD-TRN", label: "In Transit (outbound)",  group: "HLD", color: "#fb923c", direction: "OUB", trigger: "Carrier API or Manual", isDefault: true, isActive: true },
  /* DEPRECATED 2026-04-25 — fan-out collapses into HLD-TRN with sub-chip showing the leg. */
  { code: "HLD-SP",  label: "Shipping Pickup",        group: "HLD", color: "#fb923c", direction: "OUB", trigger: "Label email / WhatsApp", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "HLD-ST",  label: "Shipping Transit",       group: "HLD", color: "#fb923c", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "HLD-SD",  label: "Shipping Depot",          group: "HLD", color: "#fb923c", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "HLD-SR",  label: "Shipping Return",         group: "HLD", color: "#fb923c", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN inbound (returns), then WRK-RCV", replacedBy: "HLD-TRN" } },
  { code: "HLD-SO",  label: "Shipping Out for Delivery", group: "HLD", color: "#fb923c", direction: "OUB", trigger: "API / Email",      isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN with sub-chip", replacedBy: "HLD-TRN" } },
  { code: "HLD-DL",  label: "Shipping Delivered (memo on site)", group: "HLD", color: "#fb923c", direction: "OUB", trigger: "API / Email", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "Memo arriving at customer = HLD-CO with sub showing 'delivered, on memo'", replacedBy: "HLD-CO" } },
  { code: "HLD-SC",  label: "Shipping Customs",        group: "HLD", color: "#ef4444", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN with sub-chip 'customs'", replacedBy: "HLD-TRN" } },
  { code: "HLD-SE",  label: "Shipping Exception",      group: "HLD", color: "#ef4444", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into HLD-TRN with sub-chip 'exception'", replacedBy: "HLD-TRN" } },

  /* ── Sold ── locked 2026-04-25
     3 codes. SLD-AP opens on SI commit (was incorrectly "Bank or Manual"
     before). Bank reconciliation match closes it → SLD. SLD-TRN is the
     single outbound-transit code for sold-and-shipping stones. */
  { code: "SLD",     label: "Sold",                   group: "SLD", color: "#9ca3af", direction: null,  trigger: "SI + Bank match or Manual", isDefault: true, isActive: true },
  { code: "SLD-AP",  label: "Awaiting Payment",       group: "SLD", color: "#9ca3af", direction: null,  trigger: "SI or Manual",        isDefault: true,  isActive: true },
  { code: "SLD-TRN", label: "In Transit (to buyer)",  group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "Carrier API or Manual", isDefault: true, isActive: true },
  /* DEPRECATED 2026-04-25 — fan-out collapses into SLD-TRN with sub-chip showing the leg. */
  { code: "SLD-SP",  label: "Shipping Pickup",        group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "Label email / WhatsApp", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into SLD-TRN with sub-chip", replacedBy: "SLD-TRN" } },
  { code: "SLD-ST",  label: "Shipping Transit",       group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into SLD-TRN with sub-chip", replacedBy: "SLD-TRN" } },
  { code: "SLD-SD",  label: "Shipping Depot",          group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into SLD-TRN with sub-chip", replacedBy: "SLD-TRN" } },
  { code: "SLD-SR",  label: "Shipping Return",         group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Buyer rejecting back is rare; CN issues + SLD-TRN inbound + WRK-RCV", replacedBy: "SLD-TRN" } },
  { code: "SLD-SO",  label: "Shipping Out for Delivery", group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",      isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into SLD-TRN with sub-chip", replacedBy: "SLD-TRN" } },
  { code: "SLD-DL",  label: "Shipping Delivered",      group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Buyer received → SLD (with bank match) or stays in SLD-TRN sub='delivered' until bank match", replacedBy: "SLD" } },
  { code: "SLD-SC",  label: "Shipping Customs",        group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into SLD-TRN with sub-chip 'customs'", replacedBy: "SLD-TRN" } },
  { code: "SLD-SE",  label: "Shipping Exception",      group: "SLD", color: "#9ca3af", direction: "OUB", trigger: "API / Email",         isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "Collapsed into SLD-TRN with sub-chip 'exception'", replacedBy: "SLD-TRN" } },

  /* ── Incident ── locked 2026-04-25
     ST commit drives INC-BR or INC-LS per `ST.incidentType` (required
     radio at commit). Manual is always available as a fallback. */
  { code: "INC-BR",  label: "Broken / Damaged",       group: "INC", color: "#374151", direction: null,  trigger: "ST or Manual",        isDefault: true,  isActive: true },
  { code: "INC-LS",  label: "Lost / Stolen",           group: "INC", color: "#374151", direction: null,  trigger: "ST or Manual",        isDefault: true,  isActive: true },

  /* ── Virtual (DMDX-aggregated, lab-grown only) ── DEPRECATED 2026-04-25
     The whole VRT group is gone. DMDX-fulfilled state is now the
     `isVirtual` stone-level flag (see STONE_FLAGS), orthogonal to the
     lifecycle code. A virtual stone goes through the regular AVL → SLD
     flow with the flag set; on sale, the order routes to the underlying
     supplier instead of to physical inventory. */
  { code: "VRT-LST", label: "Listed",                 group: "VRT", color: "#14b8a6", direction: null,  trigger: "DMDX inbound sync",   isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "VRT group removed; isVirtual flag covers DMDX-fulfilled state. Listed stones use AVL-INS + isVirtual flag.", replacedBy: null } },
  { code: "VRT-RSV", label: "Reserved",               group: "VRT", color: "#fb923c", direction: null,  trigger: "Hartenstein/GD order webhook", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "VRT group removed; HLD-PF + isVirtual covers reserved-virtual", replacedBy: "HLD-PF" } },
  { code: "VRT-PO",  label: "Archived",               group: "VRT", color: "#9ca3af", direction: "INB", trigger: "Stone archived",       isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "VRT group removed; VRT-PO repurposed as the Singles archive sentinel (maps to DB enum 'archived')", replacedBy: null } },
  { code: "VRT-IT",  label: "In Transit",             group: "VRT", color: "#f59e0b", direction: "INB", trigger: "DMDX shipment update", isDefault: true,  isActive: false, deprecated: { since: "2026-04-25", reason: "VRT group removed; AVL-TRN or SLD-TRN + isVirtual flag covers transit", replacedBy: "SLD-TRN" } },
  { code: "VRT-DLV", label: "Delivered",              group: "VRT", color: "#9ca3af", direction: "OUB", trigger: "DMDX delivery confirm", isDefault: true, isActive: false, deprecated: { since: "2026-04-25", reason: "VRT group removed; SLD + isVirtual flag covers delivered-virtual", replacedBy: "SLD" } },
];

/* ─── Status → canonical StatusTone mapping ─── */

/* Map a Carats status group to a StatusTone from the canonical palette.
   Used by Singles, Parcels, GemsSingles to resolve the stripe color
   without hand-maintaining hex values per screen.
   Reference: src/docs/STATUS_SEMANTICS.md §Carats. */
export function statusGroupToTone(group: StatusGroup): "emerald" | "amber" | "orange" | "gray" | "incident" | "virtual" {
  switch (group) {
    case "AVL": return "emerald";
    case "PRT": return "amber";    // at partner — same tone as in-house work
    case "WRK": return "amber";
    case "HLD": return "orange";   // soft hold default — overridden for hard holds in statusCodeToTone
    case "SLD": return "gray";
    case "INC": return "incident";
    case "VRT": return "virtual";
  }
}

/** Hard-hold status codes — groups HLD/AVL/WRK/SLD can each have shipping
    exceptions or customs blocks that escalate to red. Same for HLD-CO
    (consignment out) which is always treated as red (at risk of not
    returning). */
const HARD_HOLD_CODES = new Set<string>([
  "HLD-CO",
  "HLD-SC",
  "HLD-SE",
  "AVL-SE",
  "WRK-SE",
  "SLD-SE",
]);

/* Resolve a specific status code (e.g. "HLD-CO", "AVL-SE") to a canonical
   StatusTone. Returns red for hard holds, otherwise falls back to the
   group default. Returns "gray" if the code is unknown. */
export function statusCodeToTone(code: string): "emerald" | "amber" | "orange" | "red" | "gray" | "incident" | "virtual" {
  if (HARD_HOLD_CODES.has(code)) return "red";
  const def = STONE_STATUSES.find((s) => s.code === code);
  if (!def) return "gray";
  /* VRT sub-states have their own nuance — VRT-LST is the "main" virtual
     color, VRT-RSV is reserved (orange), VRT-IT is amber, VRT-DLV and
     VRT-PO (the archive sentinel) are gray/done. Use the hex from the
     definition to pick the tone. */
  if (def.group === "VRT") {
    if (code === "VRT-LST") return "virtual";
    if (code === "VRT-RSV") return "orange";
    if (code === "VRT-IT") return "amber";
    if (code === "VRT-DLV" || code === "VRT-PO") return "gray";
    return "virtual";
  }
  return statusGroupToTone(def.group);
}

/* ─── Status Transition Rules ─── */

/* Which toolbar actions are valid for each status group.
   Based on Ben's status flow diagrams:
   - AVL stones can be: sold, held, sent to work, consigned out, carted
   - WRK stones can be: returned to stock (AVL), sold, held
   - HLD stones can be: released (AVL), sold (if soft hold), sent to work
   - SLD stones can be: NONE (terminal — only reverse via credit note)
   - INC stones can be: NONE (terminal — only resolve via incident report)

   Each action maps to a target status code or status picker. */

/* cart removed — was a duplicate of proforma. sale/proforma/consign_out
   restored as quick-status actions (they change stone status with 1 click,
   complementary to the Orders system which builds draft documents). */
export type StoneAction = "sale" | "proforma" | "consign_out" | "return" | "hold" | "work" | "label" | "release";

export type ActionDef = {
  id: StoneAction;
  label: string;
  /** Target status code, or "picker" if user must choose sub-type */
  targetStatus: string | "picker";
  /** Which status groups this action is valid FROM */
  validFromGroups: StatusGroup[];
  /** Specific status codes where this action is BLOCKED even within a valid group */
  blockedFrom?: string[];
  /** Is this a bulk action (works on multi-select)? */
  bulk: boolean;
};

/* 2026-05-21: Sell-family actions (Sale/ProForma/ConsignOut) now valid from
   both AVL and HLD groups — held stones are usually held FOR a specific client
   and the natural next step is to quote (PF) or ship on memo (CO) them. The
   prior "AVL-only" rule forced an unnecessary release-then-act dance.
   Specific HLD sub-states are blocked where the action would be physically
   impossible or would silently overwrite an existing state:
     • HLD-CO: stone is at a client — can't ship/quote/re-memo it
     • HLD-TRN: stone is mid-transit — destination would be ambiguous
     • HLD-PF: re-Pro-Forma would silently overwrite the existing quote */
export const STONE_ACTIONS: ActionDef[] = [
  /* Quick-outtake: fast status change on selected stones (1 click) */
  { id: "sale",        label: "Sale",        targetStatus: "SLD",      validFromGroups: ["AVL", "HLD"],          bulk: true,  blockedFrom: ["HLD-CO", "HLD-TRN"] },
  { id: "proforma",    label: "Pro Forma",   targetStatus: "HLD-PF",   validFromGroups: ["AVL", "HLD"],          bulk: true,  blockedFrom: ["HLD-CO", "HLD-TRN", "HLD-PF"] },
  { id: "consign_out", label: "Consign Out", targetStatus: "HLD-CO",   validFromGroups: ["AVL", "HLD"],          bulk: true,  blockedFrom: ["HLD-CO", "HLD-TRN"] },
  /* NO separate "transfer" action — deleted 2026-07-26 (Ben's lock, in
     HANDOFF-transfer-audit-2026-07-25.md §4b). BR / OJ / GD are separate legal
     and VAT persons, so a move between them is an ORDINARY sale or memo with the
     sister company named as the counterparty — never a third verb. The paired
     document at the destination still auto-drafts (draftDocumentStore reads
     entityCodeFromCounterparty on the committed doc), which is the only thing
     that ever made these moves special. This restores the original lock in
     briefs/stone-action-semantics.md §4 ("no new doc type, no special path")
     that the 2026-07-02 standalone Transfer control drifted away from.
     Antwerp Ateliers is NOT a destination at all — it is a brand/workshop
     inside SampleJewelryCo; bench work is a Work order, not a document. */
  /* Return — drafts CN on a sold stone, RN on a memo-out (auto-pick by status). */
  { id: "return",      label: "Return",      targetStatus: "AVL-INS",  validFromGroups: ["SLD", "HLD"],          bulk: true,  blockedFrom: ["HLD-US", "HLD-SN", "HLD-PF", "HLD-TRN"] },
  /* Status changes */
  /* "Status" picker — manual-flag holds only (HLD-US, HLD-SN). Doc-driven
     sub-states (HLD-PF / HLD-CO / HLD-TRN) are NEVER picker-set; they are
     consequences of committing a doc via Sell. Locked 2026-05-22 in
     briefs/stone-action-semantics.md. The action id stays "hold" for
     backward-compat with persisted prefs + Settings matrix lookups. */
  { id: "hold",        label: "Status",      targetStatus: "picker",   validFromGroups: ["AVL", "WRK", "HLD"],   bulk: true,  blockedFrom: ["HLD-CO", "HLD-TRN", "HLD-PF"] },
  { id: "work",        label: "Work",        targetStatus: "picker",   validFromGroups: ["AVL", "HLD"],          bulk: true,  blockedFrom: ["HLD-CO", "HLD-TRN"] },
  { id: "release",     label: "Release",     targetStatus: "AVL-INS",  validFromGroups: ["HLD", "WRK", "PRT"],   bulk: true },
  { id: "label",       label: "Label",       targetStatus: "picker",   validFromGroups: ["AVL", "HLD", "WRK", "PRT", "SLD"], bulk: true },
];

/** Check if an action is valid for a given status code. */
export function isActionValid(action: ActionDef, statusCode: string): boolean {
  /* A stone hydrated from a row written by a non-Singles path can carry no
     sc at all — undefined here used to throw on .split and take the whole
     screen down with it (audit 2026-07-02). No status = nothing provably
     valid; the operator sets a status first. */
  if (typeof statusCode !== "string" || statusCode === "") return false;
  const group = statusCode.split("-")[0] as StatusGroup;
  // Check if the group is in the valid list
  // Handle bare codes like "SLD" or "WRK" where group IS the code
  const effectiveGroup = (["AVL", "PRT", "WRK", "HLD", "SLD", "INC", "VRT"].includes(group) ? group : null) as StatusGroup | null;
  if (!effectiveGroup) return false;
  if (!action.validFromGroups.includes(effectiveGroup)) return false;
  if (action.blockedFrom?.includes(statusCode)) return false;
  return true;
}

/* ─── Growth Method Taxonomy (lab-grown only) ─── */

export type GrowthMethod = "HPHT" | "CVD";
export type ParcelGrowthMethod = "HPHT" | "CVD" | "Mixed";

export type GrowthMethodOption = {
  code: GrowthMethod;
  label: string;
  /** Short technical description shown in tooltips */
  desc: string;
  /** 2-letter pill abbreviation for list TYPE column */
  pill: string;
  isActive: boolean;
};

export const GROWTH_METHOD_OPTIONS: GrowthMethodOption[] = [
  {
    code: "HPHT",
    label: "HPHT — High Pressure High Temperature",
    desc: "Diamond grown by mimicking natural Earth conditions (~5 GPa, 1500°C). The historical method, still ~40% of new lab supply. Tends to produce yellow/brown undertone unless treated; many HPHT stones are post-treated to improve color.",
    pill: "HP",
    isActive: true,
  },
  {
    code: "CVD",
    label: "CVD — Chemical Vapor Deposition",
    desc: "Diamond grown by depositing carbon atoms layer by layer from methane gas in a vacuum chamber at ~700-1300°C. Now ~60% of new lab supply globally. Often requires HPHT post-treatment to remove brown undertone.",
    pill: "CV",
    isActive: true,
  },
];

/* ─── Lab-grown defaults (Settings → Carats → Lab-grown) ─── */

export type LabGrownDefaults = {
  defaultLab: "IGI" | "GIA" | "GCAL";
  defaultGrowthMethod: GrowthMethod;
  hartensteinMarkupMultiplier: number;
  gdMarkupMultiplier: number;
  b2bWholesaleMarginFloorPct: number;
  fxDriftThresholdPct: number;
  gdAllocationWindowDays: number;
  dmdxOutboundForSyntheticsEnabled: boolean;
  dmdxInboundEnabled: boolean;
  ftcDisclosureRequired: boolean;
  /** Default Hartenstein markup explanation shown in Settings tooltip */
  hartensteinMarkupDesc: string;
  gdMarkupDesc: string;
};

export const labGrownDefaults: LabGrownDefaults = {
  defaultLab: "IGI",
  defaultGrowthMethod: "CVD",
  hartensteinMarkupMultiplier: 2.5,
  gdMarkupMultiplier: 2.8,
  b2bWholesaleMarginFloorPct: 15,
  fxDriftThresholdPct: 2,
  gdAllocationWindowDays: 30,
  dmdxOutboundForSyntheticsEnabled: false,
  dmdxInboundEnabled: true,
  ftcDisclosureRequired: true,
  hartensteinMarkupDesc:
    "Default retail markup applied when publishing a BR labgrown stone to hartenstein-diamonds.com. 2.5× = ~150% markup. Editable per stone.",
  gdMarkupDesc:
    "Default retail markup applied when allocating a BR labgrown stone to SampleRetailCo Paris counter. 2.8× reflects physical-shop overhead vs online.",
};

/* ─── Parcel Statuses ─── */

/* Parcels have a simpler lifecycle — no shipping sub-states, no direction.
   Lifecycle operations (split/merge/allocate) create new parcels rather
   than changing status of existing ones. */

export type ParcelStatusDef = {
  code: string;
  label: string;
  color: string;
  desc: string;
  isDefault: boolean;
  isActive: boolean;
};

export const PARCEL_STATUSES: ParcelStatusDef[] = [
  { code: "ACTIVE",     label: "Active",              color: "#10b981", desc: "In stock, available for sale or allocation",          isDefault: true, isActive: true },
  { code: "ON_MEMO",    label: "On Memo",             color: "#f59e0b", desc: "Sent out on consignment / memo for approval",        isDefault: true, isActive: true },
  { code: "RESERVED",   label: "Reserved",            color: "#fb923c", desc: "Reserved for a client or jewel production",          isDefault: true, isActive: true },
  { code: "PART_ALLOC", label: "Partially Allocated",  color: "#3b82f6", desc: "Some carats allocated to jewels, remainder available", isDefault: true, isActive: true },
  { code: "FULL_ALLOC", label: "Fully Allocated",      color: "#3b82f6", desc: "All carats allocated to jewels — nothing remaining",  isDefault: true, isActive: true },
  { code: "CONSIGNED",  label: "Consigned Out",        color: "#fb923c", desc: "Full parcel sent on consignment",                   isDefault: true, isActive: true },
  { code: "SOLD",       label: "Sold",                color: "#9ca3af", desc: "Fully sold — all carats invoiced",                   isDefault: true, isActive: true },
  { code: "SPLIT",      label: "Split",               color: "#6b7280", desc: "Parent parcel split into child parcels",             isDefault: true, isActive: true },
  { code: "MERGED",     label: "Merged",              color: "#6b7280", desc: "Merged into another parcel",                         isDefault: true, isActive: true },
  { code: "ARCHIVED",   label: "Archived",            color: "#d1d5db", desc: "No longer active — historical record",               isDefault: true, isActive: true },
];

/* ─── Stock ID Format ─── */

/* How stock IDs are generated for new singles and parcels. Configurable
   per entity (SampleTradingCo vs SampleJewelryCo may use different formats).

   Format is built from segments: PREFIX + SEPARATOR + YEAR + SEPARATOR + SUFFIX.
   Each segment is optional. The suffix is the auto-incrementing part.

   Common industry patterns:
   - DS25-HXL1  → prefix "DS" + year "25" + sep "-" + 4 alphanum
   - BR-25-0001 → prefix "BR" + sep "-" + year "25" + sep "-" + 4 digit sequential
   - 250001     → year "25" + 4 digit sequential (no prefix, no separator)
   - DIA-0001   → prefix "DIA" + sep "-" + 4 digit sequential (no year)
   - GIA-93020939 → cert-based (no auto-generation) */

export type IdSuffixType =
  | "alphanum"    // Random uppercase alphanumeric (HXL1, 2U2A, RCWX)
  | "sequential"  // Zero-padded sequential (0001, 0002, 0003)
  | "cert";       // Use cert number as ID (no auto-generation)

export type IdYearFormat = "YY" | "YYYY" | "none";

export type StockIdFormat = {
  label: string;
  prefix: string;
  year: IdYearFormat;
  separator: string;
  suffixType: IdSuffixType;
  suffixLength: number;
  example: string;
  nextSequential?: number;
};

/** Preset templates — users pick one and customize. */
export type IdPreset = {
  id: string;
  label: string;
  desc: string;
  format: StockIdFormat;
};

export const SINGLES_ID_PRESETS: IdPreset[] = [
  {
    id: "br-default",
    label: "SampleTradingCo Default",
    desc: "2-letter prefix + 2-digit year + 4 random alphanumeric",
    format: { label: "DS{YY}-{XXXX}", prefix: "DS", year: "YY", separator: "-", suffixType: "alphanum", suffixLength: 4, example: "DS25-HXL1" },
  },
  {
    id: "entity-year-seq",
    label: "Entity + Year + Sequential",
    desc: "Entity code + year + zero-padded number",
    format: { label: "{ENT}-{YY}-{0001}", prefix: "BR", year: "YY", separator: "-", suffixType: "sequential", suffixLength: 4, example: "BR-25-0142", nextSequential: 143 },
  },
  {
    id: "year-seq",
    label: "Year + Sequential",
    desc: "Compact: 2-digit year + 4-digit sequential, no prefix",
    format: { label: "{YY}{0001}", prefix: "", year: "YY", separator: "", suffixType: "sequential", suffixLength: 4, example: "250001", nextSequential: 1 },
  },
  {
    id: "prefix-seq",
    label: "Prefix + Sequential",
    desc: "Fixed prefix + sequential number, no year",
    format: { label: "{PRE}-{0001}", prefix: "DIA", year: "none", separator: "-", suffixType: "sequential", suffixLength: 4, example: "DIA-0001", nextSequential: 1 },
  },
  {
    id: "cert-based",
    label: "Certificate-Based",
    desc: "Use lab + cert number as stock ID (no auto-generation)",
    format: { label: "{LAB}-{CERT}", prefix: "", year: "none", separator: "-", suffixType: "cert", suffixLength: 0, example: "GIA-93020939" },
  },
];

export const PARCELS_ID_PRESETS: IdPreset[] = [
  {
    id: "br-parcel-default",
    label: "SampleTradingCo Default",
    desc: "2-letter prefix + 2-digit year + 4 random alphanumeric",
    format: { label: "PL{YY}-{XXXX}", prefix: "PL", year: "YY", separator: "-", suffixType: "alphanum", suffixLength: 4, example: "PL25-C7FL" },
  },
  {
    id: "parcel-year-seq",
    label: "Year + Sequential",
    desc: "Prefix + year + zero-padded number",
    format: { label: "PL-{YY}-{0001}", prefix: "PL", year: "YY", separator: "-", suffixType: "sequential", suffixLength: 4, example: "PL-25-0001", nextSequential: 1 },
  },
  {
    id: "parcel-seq-only",
    label: "Sequential Only",
    desc: "Simple prefix + counter, no year",
    format: { label: "P-{00001}", prefix: "P", year: "none", separator: "-", suffixType: "sequential", suffixLength: 5, example: "P-00001", nextSequential: 1 },
  },
  {
    id: "parcel-sieve-based",
    label: "Sieve-Based",
    desc: "Prefix + sieve code + sequential (groups by size range)",
    format: { label: "PL{SIEVE}-{001}", prefix: "PL", year: "none", separator: "-", suffixType: "sequential", suffixLength: 3, example: "PL11-001", nextSequential: 1 },
  },
];

/** Active format — stored separately for singles and parcels.
    Phase B persists this in the database per entity. */
export const DEFAULT_SINGLES_ID_FORMAT: StockIdFormat = SINGLES_ID_PRESETS[0].format;
export const DEFAULT_PARCELS_ID_FORMAT: StockIdFormat = PARCELS_ID_PRESETS[0].format;

/* Shade (= tinge) describes the CHARACTER of body color undertone in
   white-range (D-Z) diamonds. Separate from the D-Z color grade which
   measures AMOUNT of color. Two stones can both grade "H" but one has
   a yellow tinge and the other brown — same cert grade, different shade.

   "Shade" and "tinge" are industry synonyms — RapNet uses "Shade",
   dealers on the floor say "tinge".

   Values match the RapNet upload API exactly (13 accepted values,
   confirmed in rapnet.service.ts and RapNet field docs). No invented
   values — every code here is a real RapNet shade value. */

export const SHADE_OPTIONS = [
  { code: "NONE",        label: "None",         isActive: true },
  { code: "WHITE",       label: "White",        isActive: true },
  { code: "YELLOW",      label: "Yellow",       isActive: true },
  { code: "BROWN",       label: "Brown",        isActive: true },
  { code: "FAINT_BROWN", label: "Faint Brown",  isActive: true },
  { code: "GREEN",       label: "Green",        isActive: true },
  { code: "FAINT_GREEN", label: "Faint Green",  isActive: true },
  { code: "GREY",        label: "Grey",         isActive: true },
  { code: "BLACK",       label: "Black",        isActive: true },
  { code: "PINK",        label: "Pink",         isActive: true },
  { code: "BLUE",        label: "Blue",         isActive: true },
  { code: "MIXED",       label: "Mixed",        isActive: true },
  { code: "OTHER",       label: "Other",        isActive: true },
];

export const MILKY_OPTIONS = [
  { code: "NONE", label: "None", isActive: true },
  { code: "M1", label: "m1 (Light)", isActive: true },
  { code: "M2", label: "m2 (Medium)", isActive: true },
  { code: "M3", label: "m3 (Heavy)", isActive: true },
];

/* Luster is a DEALER visual assessment of surface reflection quality
   as seen by the naked eye. It is NOT on any lab cert (GIA/HRD/IGI)
   and NOT a RapNet field. It captures what polish grading misses:
   sub-surface cloudiness, crystal strain, and transparency issues that
   affect how "alive" the stone looks.

   Two diamonds with identical "Excellent Polish" on their GIA reports
   can have different luster due to crystal quality differences.

   4-grade scale (no "Poor" — a stone with PR-level surface quality
   would be described via milky grade or BGM, not luster). */

export const LUSTER_OPTIONS = [
  { code: "EX", label: "Excellent", isActive: true },
  { code: "VG", label: "Very Good", isActive: true },
  { code: "GD", label: "Good", isActive: true },
  { code: "FR", label: "Fair", isActive: true },
];

/* ─── Layer 2: Quality categories (Parcels) ─── */

export type QualityCategory = {
  code: string;   // A, B+, B-, C, R
  label: string;  // Top, Nice, Commercial, Budget, Rejection
  colorRange: string[];      // which white colors qualify
  clarityDesc: string;       // human-readable clarity criteria
  makeDesc: string;          // human-readable make criteria
  bgmAllowed: boolean;
  notes: string;
  isActive: boolean;
};

export const QUALITY_CATEGORIES: QualityCategory[] = [
  {
    code: "A",
    label: "Top",
    colorRange: ["D", "E", "F"],
    clarityDesc: "VVS/IF (if VS1 than side white)",
    makeDesc: "TOP Make (Top symmetry)",
    bgmAllowed: false,
    notes: "NoBGM, no broken culets",
    isActive: true,
  },
  {
    code: "B+",
    label: "Nice",
    colorRange: ["F", "G", "H"],
    clarityDesc: "VS to Top SI1 (no black, clean table)",
    makeDesc: "Nice Make",
    bgmAllowed: false,
    notes: "NoBGM, no broken",
    isActive: true,
  },
  {
    code: "B-",
    label: "Commercial",
    colorRange: ["F", "G", "H", "I"],
    clarityDesc: "SI1/SI2 (EyeClean, no center black)",
    makeDesc: "Ok to nice Make",
    bgmAllowed: false,
    notes: "NoBGM, no broken",
    isActive: true,
  },
  {
    code: "C",
    label: "Budget",
    colorRange: ["F", "G", "H", "I", "J"],
    clarityDesc: "SI/PIQUE (up to Semi EyeClean)",
    makeDesc: "Ok to lower Make",
    bgmAllowed: true,
    notes: "BGM Ok, very small nick",
    isActive: true,
  },
  {
    code: "R",
    label: "Rejection",
    colorRange: [],
    clarityDesc: "Heavy inclusions visible with the eye",
    makeDesc: "Very bad make",
    bgmAllowed: true,
    notes: "Strong BGM, broken",
    isActive: true,
  },
];

/* ─── Layer 3: Size taxonomy ─── */

export type SieveTaxonomyEntry = {
  rating: string;        // ++, +, +++, ´+
  pcsPerCarat: string;   // "1/800", "1/650", ...
  caratWeight: string;   // "0,0012", "0,0013", ...
  mmRange: string;       // "0.60 - 0.65", ...
  sieveFrom: string;     // "-0000", "+0000", ...
  sieveTo: string;       // "", "-000", ...
  /** Price per carat by quality tier (Layer 2 categories drive these columns). */
  priceDefVvs: number | null;
  priceFghVs: number | null;
  priceFghSi: number | null;
  priceFghSiP1: number | null;
};

/** Ben's complete melee size taxonomy — the spreadsheet from his screenshot.
    This is the DEFAULT for SPRKS. SaaS customers can customize via Settings. */
export const SIEVE_TAXONOMY: SieveTaxonomyEntry[] = [
  { rating: "++",  pcsPerCarat: "1/800", caratWeight: "0,0012", mmRange: "0.60 - 0.65", sieveFrom: "-0000", sieveTo: "", priceDefVvs: 1075, priceFghVs: 1015, priceFghSi: 890, priceFghSiP1: 595 },
  { rating: "+",   pcsPerCarat: "1/650", caratWeight: "0,0013", mmRange: "0.65 - 0.70", sieveFrom: "", sieveTo: "", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "++",  pcsPerCarat: "1/525", caratWeight: "0,0014", mmRange: "0.70 - 0.75", sieveFrom: "", sieveTo: "", priceDefVvs: 900, priceFghVs: 850, priceFghSi: 745, priceFghSiP1: 500 },
  { rating: "+",   pcsPerCarat: "1/435", caratWeight: "0,0015", mmRange: "0.75 - 0.80", sieveFrom: "", sieveTo: "", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "++",  pcsPerCarat: "1/330", caratWeight: "0,0035", mmRange: "0.80 - 0.85", sieveFrom: "+0000", sieveTo: "-000", priceDefVvs: 780, priceFghVs: 735, priceFghSi: 645, priceFghSiP1: 435 },
  { rating: "+",   pcsPerCarat: "",      caratWeight: "0,0038", mmRange: "0.85 - 0.90", sieveFrom: "", sieveTo: "", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "++",  pcsPerCarat: "1/215", caratWeight: "0,0040", mmRange: "0.90 - 0.95", sieveFrom: "+000", sieveTo: "-00", priceDefVvs: 700, priceFghVs: 660, priceFghSi: 580, priceFghSiP1: 390 },
  { rating: "+",   pcsPerCarat: "",      caratWeight: "0,0042", mmRange: "0.95 - 1.00", sieveFrom: "", sieveTo: "", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+++", pcsPerCarat: "1/200", caratWeight: "0,0045", mmRange: "1.00 - 1.05", sieveFrom: "+00", sieveTo: "-0", priceDefVvs: 660, priceFghVs: 650, priceFghSi: 560, priceFghSiP1: 375 },
  { rating: "+",   pcsPerCarat: "",      caratWeight: "0,0050", mmRange: "1.05 - 1.10", sieveFrom: "", sieveTo: "", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+",   pcsPerCarat: "1/175", caratWeight: "0,0063", mmRange: "1.10 - 1.15", sieveFrom: "+0", sieveTo: "-1", priceDefVvs: 635, priceFghVs: 600, priceFghSi: 550, priceFghSiP1: 375 },
  { rating: "+",   pcsPerCarat: "1/150", caratWeight: "0,0074", mmRange: "1.15 - 1.20", sieveFrom: "+1", sieveTo: "-1,5", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "++",  pcsPerCarat: "1/120", caratWeight: "0,0083", mmRange: "1.20 - 1.25", sieveFrom: "+1,5", sieveTo: "-2", priceDefVvs: 605, priceFghVs: 615, priceFghSi: 530, priceFghSiP1: 370 },
  { rating: "++",  pcsPerCarat: "1/110", caratWeight: "0,0091", mmRange: "1.25 - 1.30", sieveFrom: "+2", sieveTo: "-2,5", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+++", pcsPerCarat: "1/100", caratWeight: "0,0103", mmRange: "1.30 - 1.35", sieveFrom: "+2,5", sieveTo: "-3", priceDefVvs: 595, priceFghVs: 600, priceFghSi: 520, priceFghSiP1: 365 },
  { rating: "+",   pcsPerCarat: "1/90",  caratWeight: "0,0115", mmRange: "1.35 - 1.40", sieveFrom: "+3", sieveTo: "-3,5", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+",   pcsPerCarat: "1/80",  caratWeight: "0,0135", mmRange: "1.40 - 1.45", sieveFrom: "+3,5", sieveTo: "-4", priceDefVvs: 605, priceFghVs: 580, priceFghSi: 530, priceFghSiP1: 370 },
  { rating: "++",  pcsPerCarat: "1/75",  caratWeight: "0,0145", mmRange: "1.45 - 1.50", sieveFrom: "+4", sieveTo: "-4,5", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+++", pcsPerCarat: "1/70",  caratWeight: "0,0159", mmRange: "1.50 - 1.55", sieveFrom: "+4,5", sieveTo: "-5", priceDefVvs: 560, priceFghVs: 600, priceFghSi: 495, priceFghSiP1: 350 },
  { rating: "+",   pcsPerCarat: "1/60",  caratWeight: "0,0172", mmRange: "1.55 - 1.60", sieveFrom: "+5", sieveTo: "-5,5", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+",   pcsPerCarat: "1/50",  caratWeight: "0,0195", mmRange: "1.60 - 1.65", sieveFrom: "+5,5", sieveTo: "-5,75", priceDefVvs: 575, priceFghVs: 550, priceFghSi: 515, priceFghSiP1: 360 },
  { rating: "+",   pcsPerCarat: "",      caratWeight: "0,0210", mmRange: "1.65 - 1.70", sieveFrom: "+5,75", sieveTo: "-6", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "+",   pcsPerCarat: "1/48",  caratWeight: "0,0215", mmRange: "1.70 - 1.75", sieveFrom: "+6", sieveTo: "-6,25", priceDefVvs: 575, priceFghVs: 550, priceFghSi: 505, priceFghSiP1: 365 },
  { rating: "++",  pcsPerCarat: "",      caratWeight: "0,0240", mmRange: "1.75 - 1.80", sieveFrom: "+6,25", sieveTo: "-6,5", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
  { rating: "++",  pcsPerCarat: "1/40",  caratWeight: "0,0267", mmRange: "1.80 - 1.85", sieveFrom: "+6,5", sieveTo: "-6,75", priceDefVvs: 590, priceFghVs: 565, priceFghSi: 520, priceFghSiP1: 375 },
  { rating: "+",   pcsPerCarat: "",      caratWeight: "0,0280", mmRange: "1.85 - 1.90", sieveFrom: "+6,75", sieveTo: "-7", priceDefVvs: null, priceFghVs: null, priceFghSi: null, priceFghSiP1: null },
];

/* ─── Singles carat group ranges (for sidebar signals + search filters) ─── */

export type SinglesCaratRange = {
  label: string;
  from: number;
  to: number;
  isActive: boolean;
};

export const SINGLES_CARAT_RANGES: SinglesCaratRange[] = [
  { label: "0.30 - 0.39", from: 0.30, to: 0.39, isActive: true },
  { label: "0.40 - 0.49", from: 0.40, to: 0.49, isActive: true },
  { label: "0.50 - 0.69", from: 0.50, to: 0.69, isActive: true },
  { label: "0.70 - 0.89", from: 0.70, to: 0.89, isActive: true },
  { label: "0.90 - 0.99", from: 0.90, to: 0.99, isActive: true },
  { label: "1.00 - 1.49", from: 1.00, to: 1.49, isActive: true },
  { label: "1.50 - 1.99", from: 1.50, to: 1.99, isActive: true },
  { label: "2.00 - 2.99", from: 2.00, to: 2.99, isActive: true },
  { label: "3.00 - 3.99", from: 3.00, to: 3.99, isActive: true },
  { label: "4.00 - 4.99", from: 4.00, to: 4.99, isActive: true },
  { label: "5.00 - 5.99", from: 5.00, to: 5.99, isActive: true },
  { label: "6.00 - 9.99", from: 6.00, to: 9.99, isActive: true },
  { label: "10.00 - 10.99", from: 10.00, to: 10.99, isActive: true },
  { label: "11.00+", from: 11.00, to: 999, isActive: true },
];

/* ─── Display conventions ─── */

export const DISPLAY_CONVENTIONS = {
  /** Finish grade abbreviation: always 2 letters. G → GD, etc. */
  finishGradeLetters: 2,
  /** Fluorescence abbreviation: always 3 letters. N → NON, etc. */
  fluorescenceLetters: 3,
  /** Make display: CUT · POL · SYM with — for missing CUT (fancies). */
  makeSeparator: " · ",
  makeMissingCut: "—",
  /** Carat decimal: comma for EU format (3,01 not 3.01). */
  caratDecimal: ",",
  /** Price currency in Carats sections: USD. */
  caratsCurrency: "USD",
};

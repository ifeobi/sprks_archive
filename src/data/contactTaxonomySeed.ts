/* ═══ Contact Taxonomy — PURE seed data (React-free) ═══
   The seeds, presets, types + their build helpers, split out of contactTaxonomy.ts so
   SERVER modules (the contact-check portal DTO loader + contactCatalogueRepo.server)
   can import them WITHOUT pulling contactTaxonomy.ts's client React hooks into a Server
   Component graph (Next forbids that). contactTaxonomy.ts re-exports everything here,
   so every existing client importer is unaffected. Do NOT add React or localStorage. */

/* ─── Types ──────────────────────────────────────────────────────── */

export type ContactTypeSub = {
  /** Stable id, kebab-case. Survives label edits. */
  id: string;
  /** Display label. Editable in Settings. */
  label: string;
};

export type ContactType = {
  id: string;
  label: string;
  /** Optional second level. If absent, this TYPE is "flat". */
  subs?: ContactTypeSub[];
  /** Optional helper for Apple sync — overrides "label · subLabel". */
  appleLabel?: string;
};

export type TagTreeNode = {
  /** Namespaced machine id. Leaves are `sec.key.value`; group nodes
   *  use `sec.key` / `sec`. Survives label edits. */
  id: string;
  /** Display label. */
  label: string;
  /** Optional hint shown next to the label (e.g. "1.00–4.99 ct"). */
  hint?: string;
  /** Optional children — recursive. A node WITHOUT children is a
   *  selectable leaf (a tag). A node WITH children is a group. */
  children?: TagTreeNode[];
};

/* ─── Person-role (what the INDIVIDUAL does inside their company) ───
   Brief: unknown-senders-cycle.md §3 (layer 4 of the identity model).

   Distinct from ContactType (what the COMPANY is) and from the internal
   capability layer (supplier / client / agent — system-inferred, never
   asked). A person-role answers "who at this company am I talking to",
   which is what makes "your messages reach the right person" true:
   invoices route to Accounting, rough offers to the rough buyer.

   Single PRIMARY + optional extra HATS (Ben's locked pick) + an optional
   free-text detail line. The contact stores
   `personRole: { primary, hats?, detail? }`. */

export type PersonRole = {
  /** Stable id, kebab-case. Survives label edits. */
  id: string;
  /** Display label. Editable in Settings. */
  label: string;
};

export const SEED_PERSON_ROLES: PersonRole[] = [
  { id: "owner-gm", label: "Owner / General Manager" },
  { id: "sales", label: "Sales" },
  { id: "buying-rough", label: "Buying — Rough" },
  { id: "buying-polished", label: "Buying — Polished" },
  { id: "buying-gems", label: "Buying — Gems" },
  { id: "accounting", label: "Accounting / Finance" },
  { id: "admin-back-office", label: "Admin / Back-office" },
  { id: "logistics", label: "Logistics / Shipping" },
  { id: "production", label: "Production / Workshop" },
  { id: "grading-qc", label: "Grading / QC" },
];

/* ─── Legacy free-text role → person-role id ──────────────────────────
   The old `role` field was free text and conflated TWO ideas: what the
   person DOES ("Owner", "Sales") and what the company IS TO US
   ("Supplier", "Internal", "Consumer" — a RELATIONSHIP, which now belongs
   to the capability layer). Only the first kind maps here.

   Deliberately ABSENT: "Supplier" / "Internal" / "Consumer". They are not
   person-roles, they are relationship classifications, and GD retail still
   filters its client list on them (src/data/contacts.ts gdClients, and
   auctionContactsResolver stamps "Supplier"). Mapping them would silently
   break that filter and lose the relationship fact. The legacy `role`
   string therefore STAYS on the contact untouched; person-role is additive.
   Migrating the relationship values into the capability layer is a separate
   pass (see unknown-senders-cycle.md §2.3 — capabilities stay internal). */
const LEGACY_ROLE_TO_PERSON_ROLE: Record<string, string> = {
  owner: "owner-gm",
  "owner/manager": "owner-gm",
  ceo: "owner-gm",
  founder: "owner-gm",
  director: "owner-gm",
  manager: "owner-gm",
  "general manager": "owner-gm",
  gm: "owner-gm",
  partner: "owner-gm",
  sales: "sales",
  salesperson: "sales",
  "sales rep": "sales",
  "account manager": "sales",
  buyer: "buying-polished",
  "buyer - rough": "buying-rough",
  "rough buyer": "buying-rough",
  "buyer - polished": "buying-polished",
  "polished buyer": "buying-polished",
  "gem buyer": "buying-gems",
  accounting: "accounting",
  accountant: "accounting",
  finance: "accounting",
  bookkeeper: "accounting",
  admin: "admin-back-office",
  "back office": "admin-back-office",
  assistant: "admin-back-office",
  secretary: "admin-back-office",
  logistics: "logistics",
  shipping: "logistics",
  courier: "logistics",
  production: "production",
  workshop: "production",
  polisher: "production",
  setter: "production",
  goldsmith: "production",
  grading: "grading-qc",
  grader: "grading-qc",
  qc: "grading-qc",
  gemologist: "grading-qc",
};

/** Best-effort map of a legacy free-text role to a person-role id.
 *  Returns null when the value is not a person-role (e.g. "Supplier",
 *  "Internal", "Contact") — the caller keeps the legacy string as-is and
 *  simply shows no person-role chip until someone sets one. NEVER throws
 *  away the original value. */
export function derivePersonRolePrimary(legacyRole: string | null | undefined): string | null {
  const key = (legacyRole ?? "").trim().toLowerCase();
  if (!key) return null;
  return LEGACY_ROLE_TO_PERSON_ROLE[key] ?? null;
}

/** Resolve a person-role id to its label against a live catalogue. */
export function personRoleLabel(id: string | null | undefined, catalogue: PersonRole[]): string | null {
  if (!id) return null;
  return catalogue.find((r) => r.id === id)?.label ?? null;
}

/* ─── Seed: TYPE catalogue (UNCHANGED) ───────────────────────────── */

export const SEED_CONTACT_TYPES: ContactType[] = [
  {
    id: "dealer-trader",
    label: "Dealer/Trader",
    subs: [
      { id: "investment", label: "Investment" },
      { id: "diamonds", label: "Diamonds" },
      { id: "gems", label: "Gems" },
      { id: "jewellery", label: "Jewellery" },
      { id: "watch", label: "Watch" },
      { id: "labgrown", label: "Labgrown" },
      { id: "precious-metals", label: "Precious Metals" },
    ],
  },
  {
    id: "manufacturer",
    label: "Manufacturer",
    subs: [
      { id: "diamonds", label: "Diamonds" },
      { id: "gems", label: "Gems" },
      { id: "jewellery", label: "Jewellery" },
      { id: "labgrown", label: "Labgrown" },
    ],
  },
  {
    id: "broker",
    label: "Broker",
    subs: [
      { id: "investment-diamonds", label: "Investment Diamonds" },
      { id: "diamonds", label: "Diamonds" },
      { id: "watch", label: "Watch" },
      { id: "gems", label: "Gems" },
      { id: "jewellery", label: "Jewellery" },
      { id: "labgrown", label: "Labgrown" },
    ],
  },
  {
    id: "mining",
    label: "Mining",
    subs: [
      { id: "diamonds", label: "Diamonds" },
      { id: "gems", label: "Gems" },
    ],
  },
  { id: "private-customer", label: "Private Customer" },
  { id: "private-seller", label: "Private Seller" },
  {
    id: "art-dealer",
    label: "Art Dealer",
    subs: [
      { id: "retail", label: "Retail" },
      { id: "online", label: "Online" },
      { id: "r-o", label: "R+O" },
    ],
  },
  {
    id: "antique-dealer",
    label: "Antique Dealer",
    subs: [
      { id: "retail", label: "Retail" },
      { id: "online", label: "Online" },
      { id: "r-o", label: "R+O" },
    ],
  },
  {
    id: "auction",
    label: "Auction",
    subs: [
      { id: "retail", label: "Retail" },
      { id: "online", label: "Online" },
      { id: "r-o", label: "R+O" },
    ],
  },
  {
    id: "pawnshop",
    label: "Pawnshop",
    subs: [
      { id: "retail", label: "Retail" },
      { id: "online", label: "Online" },
      { id: "r-o", label: "R+O" },
    ],
  },
  {
    id: "jeweler",
    label: "Jeweler",
    subs: [
      { id: "retail", label: "Retail" },
      { id: "online", label: "Online" },
      { id: "r-o", label: "R+O" },
    ],
  },
  { id: "polisher", label: "Polisher" },
  { id: "grading-laboratory", label: "Grading Laboratory" },
  { id: "tax-lawyer", label: "Tax Lawyer" },
  { id: "accountant", label: "Accountant" },
  { id: "bank", label: "Bank / Banker" },
  { id: "family-office", label: "Family Office" },
  { id: "wealth-manager", label: "Wealth Manager" },
  { id: "xec", label: "XEC" },
  { id: "diamonds-service", label: "Diamonds Service" },
];

/* ─── Seed helpers ───────────────────────────────────────────────── */

const v = (id: string, label: string, hint?: string): TagTreeNode =>
  hint ? { id, label, hint } : { id, label };

/* Diamond size taxonomy (GPT brief §9.4) — group → bins. */
const DIA_SIZE: TagTreeNode = {
  id: "dia.size",
  label: "Size",
  children: [
    {
      id: "dia.size.sml",
      label: "SML",
      hint: "< 0.30 ct",
      children: [
        v("dia.size.sml_micro", "Micro", "< 0.009"),
        v("dia.size.sml_stars", "Stars", "0.009–0.020"),
        v("dia.size.sml_fine", "Fine Melee", "0.0201–0.080"),
        v("dia.size.sml_classic", "Melee", "0.0801–0.150"),
        v("dia.size.sml_large", "Large Melee", "0.1501–0.1999"),
        v("dia.size.sml_smalls", "Smalls", "0.200–0.2999"),
      ],
    },
    {
      id: "dia.size.dos",
      label: "DOS",
      hint: "0.30–0.69 ct",
      children: [
        v("dia.size.dos_30_39", "0.30–0.39"),
        v("dia.size.dos_40_49", "0.40–0.49"),
        v("dia.size.dos_50_59", "0.50–0.59"),
        v("dia.size.dos_60_69", "0.60–0.69"),
      ],
    },
    {
      id: "dia.size.dosp",
      label: "DOS+",
      hint: "0.70–0.99 ct",
      children: [
        v("dia.size.dosp_70_79", "0.70–0.79"),
        v("dia.size.dosp_80_89", "0.80–0.89"),
        v("dia.size.dosp_90_99", "0.90–0.99"),
      ],
    },
    {
      id: "dia.size.cnt",
      label: "CNT",
      hint: "1.00–2.99 ct",
      children: [
        v("dia.size.cnt_100_119", "1.00–1.19"),
        v("dia.size.cnt_120_149", "1.20–1.49"),
        v("dia.size.cnt_150_169", "1.50–1.69"),
        v("dia.size.cnt_170_199", "1.70–1.99"),
        v("dia.size.cnt_200_249", "2.00–2.49"),
        v("dia.size.cnt_250_299", "2.50–2.99"),
      ],
    },
    {
      id: "dia.size.cntp",
      label: "CNT+",
      hint: "3.00–4.99 ct",
      children: [
        v("dia.size.cntp_300_349", "3.00–3.49"),
        v("dia.size.cntp_350_399", "3.50–3.99"),
        v("dia.size.cntp_400_449", "4.00–4.49"),
        v("dia.size.cntp_450_499", "4.50–4.99"),
      ],
    },
    {
      id: "dia.size.lrg",
      label: "LRG",
      hint: "5.00–6.99 ct",
      children: [
        v("dia.size.lrg_500_599", "5.00–5.99"),
        v("dia.size.lrg_600_699", "6.00–6.99"),
      ],
    },
    {
      id: "dia.size.lrgp",
      label: "LRG+",
      hint: "7.00–9.99 ct",
      children: [
        v("dia.size.lrgp_700_799", "7.00–7.99"),
        v("dia.size.lrgp_800_899", "8.00–8.99"),
        v("dia.size.lrgp_900_999", "9.00–9.99"),
      ],
    },
    {
      id: "dia.size.spc",
      label: "SPC",
      hint: "10.00–29.99 ct",
      children: [
        v("dia.size.spc_1000_1199", "10.00–11.99"),
        v("dia.size.spc_1200_1499", "12.00–14.99"),
        v("dia.size.spc_1500_1999", "15.00–19.99"),
        v("dia.size.spc_2000_2999", "20.00–29.99"),
      ],
    },
    {
      id: "dia.size.spcp",
      label: "SPC+",
      hint: "≥ 30 ct",
      children: [
        v("dia.size.spcp_3000_4999", "30.00–49.99"),
        v("dia.size.spcp_5000", "50.00+"),
      ],
    },
  ],
};

/* Gem variety builder — each variety carries its own Color / Origin /
   Treatment lists (GPT brief Appendix A). */
function gemVariety(
  vid: string,
  label: string,
  colors: [string, string][],
  origins: [string, string][],
  treats: [string, string][],
): TagTreeNode {
  return {
    id: `gem.variety.${vid}`,
    label,
    children: [
      {
        id: `gem.${vid}.color`,
        label: "Color",
        children: colors.map(([id, l]) => v(`gem.${vid}.color.${id}`, l)),
      },
      {
        id: `gem.${vid}.origin`,
        label: "Origin",
        children: origins.map(([id, l]) => v(`gem.${vid}.origin.${id}`, l)),
      },
      {
        id: `gem.${vid}.treat`,
        label: "Treatment",
        children: treats.map(([id, l]) => v(`gem.${vid}.treat.${id}`, l)),
      },
    ],
  };
}

/* ─── Seed: TRADE catalogue (Buys + Sells) ───────────────────────── */

export const SEED_TRADE_CATALOGUE: TagTreeNode[] = [
  {
    id: "dia",
    label: "Diamonds",
    children: [
      {
        id: "dia.type",
        label: "Type",
        children: [v("dia.type.nat", "Natural"), v("dia.type.lgd", "Lab-grown")],
      },
      {
        /* Goods — WHAT FORM the contact trades (Ben, 2026-07-16). Contact
           intent only for now: stones/parcels do NOT stamp goods ids yet,
           so this key must never join the engine's matching dimensions
           (it would veto every match). Same intent-only status as several
           gem/jewel keys. Brief: tag-editor-inline-rework.md */
        id: "dia.goods",
        label: "Goods",
        children: [
          v("dia.goods.single", "Single stones"),
          v("dia.goods.pair", "Couples", "matching pairs"),
          v("dia.goods.layout", "Layouts"),
          v("dia.goods.line", "Lines"),
        ],
      },
      {
        id: "dia.color",
        label: "Color",
        children: [
          {
            /* White is now a GROUP: discrete range leaves stones can stamp
               (letter grade → leaf). The group id itself stays a valid,
               stamped "any white" tag, so old contacts keep matching.
               Picker shortcuts (F and better / H and better / Cape)
               compile onto these leaves — see tagDisplayModel.ts. */
            id: "dia.color.white",
            label: "White",
            hint: "D–Z",
            children: [
              v("dia.color.wht_df", "D–F"),
              v("dia.color.wht_gh", "G–H"),
              v("dia.color.wht_il", "I–L"),
              v("dia.color.wht_mz", "M–Z", "Cape"),
            ],
          },
          {
            id: "dia.color.fancy",
            label: "Fancy Color",
            children: [
              v("dia.color.fcy_yellow", "Yellow"),
              v("dia.color.fcy_pink", "Pink"),
              v("dia.color.fcy_blue", "Blue"),
              v("dia.color.fcy_green", "Green"),
              v("dia.color.fcy_cognac", "Cognac / Brown"),
              v("dia.color.fcy_orange", "Orange"),
              v("dia.color.fcy_purple", "Purple"),
            ],
          },
        ],
      },
      {
        id: "dia.shape",
        label: "Shape",
        children: [
          v("dia.shape.round", "Round"),
          v("dia.shape.cushion", "Cushion"),
          v("dia.shape.oval", "Oval"),
          v("dia.shape.pear", "Pear"),
          v("dia.shape.emerald", "Emerald"),
          v("dia.shape.princess", "Princess"),
          v("dia.shape.radiant", "Radiant"),
          v("dia.shape.marquise", "Marquise"),
          v("dia.shape.heart", "Heart"),
          v("dia.shape.asscher", "Asscher"),
          v("dia.shape.fancy", "Other Fancy"),
        ],
      },
      {
        id: "dia.clarity",
        label: "Clarity",
        children: [
          v("dia.clarity.if", "IF", "internally flawless"),
          v("dia.clarity.vvs", "VVS", "VVS1–VVS2"),
          v("dia.clarity.vs", "VS", "VS1–VS2"),
          v("dia.clarity.si", "SI", "SI1–SI2"),
          v("dia.clarity.i", "I", "I1–I3"),
        ],
      },
      {
        id: "dia.lab",
        label: "Lab",
        children: [
          v("dia.lab.gia", "GIA"),
          v("dia.lab.hrd", "HRD"),
          v("dia.lab.igi", "IGI"),
          /* "None" returned 2026-07-16 (Ben's dictated Lab row) — means
             "buys uncertified". Stones with NO cert stamp this id, so the
             pick genuinely matches (never a phantom). The old drop-mapping
             in LEGACY_TAG_MAP was removed the same day. */
          v("dia.lab.none", "None", "no certificate"),
        ],
      },
      DIA_SIZE,
    ],
  },
  {
    id: "gem",
    label: "Gems",
    children: [
      {
        id: "gem.type",
        label: "Type",
        children: [v("gem.type.nat", "Natural"), v("gem.type.lgg", "Lab-grown")],
      },
      {
        id: "gem.form",
        label: "Form",
        children: [v("gem.form.faceted", "Faceted"), v("gem.form.cabochon", "Cabochon")],
      },
      {
        id: "gem.variety",
        label: "Variety",
        children: [
          gemVariety(
            "emerald",
            "Emerald",
            [["green", "Green"], ["blue_green", "Blue-Green"], ["yellow_green", "Yellow-Green"]],
            [["colombia", "Colombia (Muzo/Chivor)"], ["zambia", "Zambia"], ["brazil", "Brazil"], ["ethiopia", "Ethiopia (Shakiso)"], ["afghanistan", "Afghanistan (Panjshir)"], ["russia", "Russia"]],
            [["no", "No Oil"], ["mo", "Minor Oil"], ["mod", "Moderate Oil"], ["so", "Significant Oil"], ["rp", "Resin/Polymer"]],
          ),
          gemVariety(
            "sapphire",
            "Sapphire",
            [["rb", "Royal Blue"], ["cf", "Cornflower"], ["blue", "Blue"], ["teal", "Teal"], ["yellow", "Yellow"], ["pink", "Pink"], ["pad", "Padparadscha"], ["green", "Green"], ["purple", "Purple"], ["orange", "Orange"], ["leuco", "Leuco"]],
            [["kashmir", "Kashmir"], ["burma", "Burma"], ["sri_lanka", "Sri Lanka"], ["madagascar", "Madagascar"], ["thailand", "Thailand"], ["cambodia", "Cambodia"], ["australia", "Australia"], ["montana", "Montana"]],
            [["nh", "No Heat"], ["h", "Heated"], ["bed", "Be-Diffused"], ["sd", "Surface Diffused"], ["gf", "Glass-Filled"]],
          ),
          gemVariety(
            "ruby",
            "Ruby",
            [["red", "Red"], ["pb", "Pigeon Blood"], ["vivid", "Vivid Red"], ["purplish", "Purplish Red"]],
            [["burma", "Burma"], ["mozambique", "Mozambique"], ["thailand", "Thailand"], ["sri_lanka", "Sri Lanka"], ["madagascar", "Madagascar"], ["tanzania", "Tanzania"]],
            [["nh", "No Heat"], ["h", "Heated"], ["lgf", "Lead Glass-Filled"], ["fh", "Flux-Healed"], ["ff", "Fracture-Filled"], ["bed", "Be-Diffused"]],
          ),
          gemVariety(
            "tourmaline",
            "Tourmaline",
            [["paraiba", "Paraiba"], ["indicolite", "Indicolite"], ["rubellite", "Rubellite"], ["chrome", "Chrome"], ["green", "Green"], ["watermelon", "Watermelon"], ["yellow", "Yellow"]],
            [["brazil", "Brazil"], ["mozambique", "Mozambique"], ["nigeria", "Nigeria"], ["afghanistan", "Afghanistan"]],
            [["n", "None"], ["h", "Heated"], ["ir", "Irradiated"], ["ce", "Clarity Enhanced"]],
          ),
          gemVariety(
            "tanzanite",
            "Tanzanite",
            [["blue_violet", "Blue-Violet"], ["aaa", "AAA"], ["aa", "AA"], ["a", "A"]],
            [["tanzania", "Tanzania (Merelani)"]],
            [["h", "Heated"]],
          ),
          gemVariety(
            "tsavorite",
            "Tsavorite",
            [["green", "Green"], ["vivid", "Vivid Green"]],
            [["kenya", "Kenya"], ["tanzania", "Tanzania"], ["madagascar", "Madagascar"]],
            [["n", "None"]],
          ),
          gemVariety(
            "spinel",
            "Spinel",
            [["red", "Red"], ["blue", "Blue"], ["cobalt", "Cobalt Blue"], ["pink", "Pink"], ["lavender", "Lavender"], ["purple", "Purple"], ["gray", "Gray"]],
            [["burma", "Burma (Mogok)"], ["vietnam", "Vietnam (Luc Yen)"], ["sri_lanka", "Sri Lanka"], ["tanzania", "Tanzania (Mahenge)"], ["madagascar", "Madagascar"]],
            [["n", "None"], ["h", "Heated"]],
          ),
        ],
      },
      {
        id: "gem.cert",
        label: "Certification",
        children: [
          v("gem.cert.ssef", "SSEF"),
          v("gem.cert.gub", "Gübelin"),
          v("gem.cert.grs", "GRS"),
          v("gem.cert.agl", "AGL"),
          v("gem.cert.gia", "GIA"),
          v("gem.cert.oth", "Other"),
          v("gem.cert.none", "None"),
        ],
      },
      {
        id: "gem.clarity",
        label: "Clarity",
        children: [
          v("gem.clarity.eye_clean", "Eye Clean"),
          v("gem.clarity.mod_incl", "Moderately Included"),
          v("gem.clarity.heavy_incl", "Heavily Included"),
        ],
      },
      {
        id: "gem.size",
        label: "Size",
        children: [
          {
            id: "gem.size.cal",
            label: "Calibrated (mm)",
            children: [
              v("gem.size.cal_s", "Small"),
              v("gem.size.cal_m", "Medium"),
              v("gem.size.cal_l", "Large"),
              v("gem.size.cal_xl", "X-Large"),
            ],
          },
          {
            id: "gem.size.ct",
            label: "Singles (ct)",
            children: [
              v("gem.size.ct_001_029", "0.01–0.29"),
              v("gem.size.ct_030_099", "0.30–0.99"),
              v("gem.size.ct_100_299", "1.00–2.99"),
              v("gem.size.ct_300_499", "3.00–4.99"),
              v("gem.size.ct_500_999", "5.00–9.99"),
              v("gem.size.ct_1000", "10.00+"),
            ],
          },
        ],
      },
    ],
  },
  {
    id: "jwl",
    label: "Jewels",
    children: [
      {
        id: "jwl.category",
        label: "Category",
        children: [
          v("jwl.category.jewelry", "Jewelry"),
          v("jwl.category.watch", "Watch"),
          v("jwl.category.object", "Object"),
        ],
      },
      {
        id: "jwl.type",
        label: "Type",
        children: [
          v("jwl.type.ring", "Ring"),
          v("jwl.type.earrings", "Earrings"),
          v("jwl.type.necklace", "Necklace"),
          v("jwl.type.bracelet", "Bracelet"),
          v("jwl.type.pendant", "Pendant"),
          v("jwl.type.brooch", "Brooch"),
          v("jwl.type.cufflinks", "Cufflinks"),
          v("jwl.type.chain", "Chain"),
          v("jwl.type.charm", "Charm"),
          v("jwl.type.tennis", "Tennis"),
          v("jwl.type.other", "Other"),
        ],
      },
      {
        id: "jwl.metal",
        label: "Metal",
        children: [
          v("jwl.metal.18k_yellow", "18k Yellow"),
          v("jwl.metal.18k_white", "18k White"),
          v("jwl.metal.18k_rose", "18k Rose"),
          v("jwl.metal.14k", "14k"),
          v("jwl.metal.10k", "10k"),
          v("jwl.metal.9k", "9k"),
          v("jwl.metal.plat_950", "Platinum 950"),
          v("jwl.metal.silver", "Silver"),
        ],
      },
      {
        id: "jwl.setting",
        label: "Setting",
        children: [
          v("jwl.setting.prong", "Prong"),
          v("jwl.setting.bezel", "Bezel"),
          v("jwl.setting.pave", "Pavé"),
          v("jwl.setting.channel", "Channel"),
          v("jwl.setting.tension", "Tension"),
          v("jwl.setting.invisible", "Invisible"),
        ],
      },
      {
        id: "jwl.style",
        label: "Style",
        children: [
          v("jwl.style.originals", "Originals"),
          v("jwl.style.historic", "Historic"),
          v("jwl.style.exclusive", "Exclusive"),
          v("jwl.style.copies", "Copies", "Cartier Love etc."),
        ],
      },
      {
        id: "jwl.watch_brand",
        label: "Watch Brand",
        children: [
          v("jwl.watch_brand.rolex", "Rolex"),
          v("jwl.watch_brand.patek", "Patek Philippe"),
          v("jwl.watch_brand.ap", "Audemars Piguet"),
          v("jwl.watch_brand.other", "Other"),
        ],
      },
      {
        id: "jwl.object",
        label: "Object",
        children: [v("jwl.object.hermes_bag", "Hermès Bags")],
      },
    ],
  },
  {
    id: "met",
    label: "Metals",
    children: [
      {
        id: "met.metal",
        label: "Metal",
        children: [
          v("met.metal.gold", "Gold"),
          v("met.metal.silver", "Silver"),
          v("met.metal.platinum", "Platinum"),
          v("met.metal.palladium", "Palladium"),
          v("met.metal.rhodium", "Rhodium"),
          v("met.metal.iridium", "Iridium"),
        ],
      },
      {
        id: "met.form",
        label: "Form",
        children: [
          v("met.form.dore", "Doré / Scrap"),
          v("met.form.bullion", "Bullion (bar)"),
          v("met.form.coins", "Coins"),
          v("met.form.grain", "Grain"),
          v("met.form.refined", "Refined"),
        ],
      },
      {
        id: "met.coin_type",
        label: "Coin Type",
        children: [
          v("met.coin_type.investment", "Investment"),
          v("met.coin_type.historical", "Historical"),
        ],
      },
    ],
  },
];

/* ─── Seed: SERVICE catalogue (Services lane) ────────────────────── */

export const SEED_SERVICE_CATALOGUE: TagTreeNode[] = [
  {
    id: "svc.polish",
    label: "Polishing & Make Quality",
    children: [
      v("svc.polish.triple_ex", "Triple Excellent", "3 Ex make"),
      v("svc.polish.ex", "Excellent"),
      v("svc.polish.vg", "Very Good"),
      v("svc.polish.melee_round", "Melee — Round"),
      v("svc.polish.melee_fancy", "Melee — Fancy"),
      v("svc.polish.centers", "Centers 1–9.99 ct"),
      v("svc.polish.specials", "Specials 10 ct+"),
      v("svc.polish.fancy_colors", "Fancy Colors"),
      v("svc.polish.old_cuts", "Old Cuts"),
      v("svc.polish.recut", "Recut / Make Upgrade"),
      v("svc.polish.repairs", "Repairs"),
    ],
  },
  {
    id: "svc.diamond",
    label: "Diamond Services",
    children: [
      v("svc.diamond.planning", "Rough Planning"),
      v("svc.diamond.scan", "Scanning", "Galaxy / Helium"),
      v("svc.diamond.freeline", "Treatment", "Freeline / Drilling"),
      v("svc.diamond.yehuda", "Treatment", "Yehuda / Filling"),
      v("svc.diamond.hpht", "HPHT / Radiation"),
      v("svc.diamond.boil", "Boiling / Deep"),
      v("svc.diamond.laser_cut", "Laser Cutting"),
      v("svc.diamond.brute", "Bruting"),
      v("svc.diamond.laser_drill", "Laser Drilling"),
      v("svc.diamond.sort", "Sorting"),
      v("svc.diamond.grade", "Grading / Gemmology"),
    ],
  },
  {
    id: "svc.prod",
    label: "Production",
    children: [
      v("svc.prod.atelier", "Atelier", "full workshop"),
      v("svc.prod.cast", "Casting"),
      v("svc.prod.print_3d", "3D Printing"),
      v("svc.prod.goldsmith", "Goldsmith"),
      v("svc.prod.goldsmith_hand", "Goldsmith Hand"),
      v("svc.prod.clean", "Cleaning"),
      v("svc.prod.laser", "Laser / Welding"),
      v("svc.prod.poro", "PoRo", "Polish / Rhodium"),
      v("svc.prod.cnc", "CNC"),
      v("svc.prod.engrave", "Engraving"),
      v("svc.prod.hallmark", "Hallmarking"),
    ],
  },
  {
    id: "svc.setting",
    label: "Setting",
    children: [
      v("svc.setting.smalls", "Smalls"),
      v("svc.setting.watch", "Watch"),
      v("svc.setting.large", "Large Diamonds"),
      v("svc.setting.gems", "Gems"),
    ],
  },
  {
    id: "svc.lab",
    label: "Lab Submission",
    children: [
      v("svc.lab.gia", "GIA"),
      v("svc.lab.hrd", "HRD"),
      v("svc.lab.igi", "IGI"),
      v("svc.lab.ssef", "SSEF"),
      v("svc.lab.gubelin", "Gübelin"),
      v("svc.lab.grs", "GRS"),
      v("svc.lab.agl", "AGL"),
    ],
  },
  {
    id: "svc.logistics",
    label: "Logistics & Security",
    children: [
      v("svc.logistics.malca", "Malca Amit"),
      v("svc.logistics.brinks", "Brinks"),
      v("svc.logistics.ferrari", "Ferrari"),
      v("svc.logistics.other", "Other"),
    ],
  },
  {
    id: "svc.finance",
    label: "Finance & Trade",
    children: [
      v("svc.finance.consignment", "Consignment Finance"),
      v("svc.finance.trade", "Trade Finance"),
      v("svc.finance.escrow", "Escrow"),
    ],
  },
  {
    id: "svc.appraisal",
    label: "Appraisal",
    children: [
      v("svc.appraisal.trade", "Trade Appraisal"),
      v("svc.appraisal.insurance", "Insurance Appraisal"),
    ],
  },
  {
    id: "svc.misc",
    label: "Misc",
    children: [
      v("svc.misc.shipping", "Shipping"),
      v("svc.misc.driver", "Driver"),
      v("svc.misc.financing", "Financing"),
      v("svc.misc.equipment", "Equipment"),
    ],
  },
];

/* ─── One-time stored-catalogue upgrade (2026-07-16 tag-editor rework) ──
   The shared catalogue lives in the `contact_tag_catalogue` DB row and
   MASKS seed changes for every client that hydrates. This pure, ADD-ONLY,
   idempotent transform brings a stored TRADE tree up to the 2026-07-16
   baseline (white/fancy color leaves + Goods key + Lab "None"). It is
   deliberately NOT applied on reads — a read-time merge would resurrect
   nodes an operator deletes in Settings (Codex spar catch, 2026-07-16).
   Run it exactly once per stored copy via scripts/upgrade-tag-catalogue.mjs;
   fresh installs get the new seed directly. Re-running is a no-op. */

export function upgradeTradeCatalogue(tree: TagTreeNode[]): {
  tree: TagTreeNode[];
  changed: boolean;
} {
  const next: TagTreeNode[] = structuredClone(tree);
  let changed = false;

  const dia = next.find((s) => s.id === "dia");
  if (!dia?.children) return { tree: next, changed };

  const seedDia = SEED_TRADE_CATALOGUE.find((s) => s.id === "dia")!;
  const seedKey = (id: string) => seedDia.children!.find((k) => k.id === id)!;

  /* Goods key — insert after dia.type (or first) if absent. */
  if (!dia.children.some((k) => k.id === "dia.goods")) {
    const typeIdx = dia.children.findIndex((k) => k.id === "dia.type");
    dia.children.splice(typeIdx + 1, 0, structuredClone(seedKey("dia.goods")));
    changed = true;
  }

  /* White + Fancy become groups: graft the seed leaves onto childless
     stored nodes. Nodes that already have children are left untouched
     (operator-authored state wins). */
  const color = dia.children.find((k) => k.id === "dia.color");
  const seedColor = seedKey("dia.color");
  for (const groupId of ["dia.color.white", "dia.color.fancy"]) {
    const node = color?.children?.find((c) => c.id === groupId);
    const seedNode = seedColor.children!.find((c) => c.id === groupId)!;
    if (node && !node.children?.length) {
      node.children = structuredClone(seedNode.children);
      changed = true;
    }
  }

  /* Lab "None" — append if absent. */
  const lab = dia.children.find((k) => k.id === "dia.lab");
  if (lab?.children && !lab.children.some((c) => c.id === "dia.lab.none")) {
    lab.children.push(v("dia.lab.none", "None", "no certificate"));
    changed = true;
  }

  /* Smalls display rename — only when the label is still the old seed
     default (an operator-edited label stays). */
  const size = dia.children.find((k) => k.id === "dia.size");
  const sml = size?.children?.find((b) => b.id === "dia.size.sml");
  const classic = sml?.children?.find((c) => c.id === "dia.size.sml_classic");
  if (classic && classic.label === "Classic Melee") {
    classic.label = "Melee";
    changed = true;
  }

  return { tree: next, changed };
}

/* ─── Tag PRESETS — one-click multi-tag fills ─────────────────────────
   A preset is a canonical bundle of tag ids that captures a common
   buyer/seller/service profile. Clicking a preset in the picker fills
   its tagIds into the current lane in one shot — fastest path to a
   tagged contact for the 80% case.

   Locked 2026-05-27 (Phase 2b of the Contact Tags rebrainstorm).
   Trade presets apply to Buys + Sells lanes (same catalogue); service
   presets apply to the Services lane only. */

export type TagPreset = {
  id: string;
  label: string;
  /** Plain-English caption shown under the label on hover. */
  hint?: string;
  /** Which lane this preset fills. "trade" works for both Buys + Sells. */
  scope: "trade" | "service";
  /** The tag ids the preset toggles on. */
  tagIds: string[];
};

export const TAG_PRESETS: TagPreset[] = [
  /* ─── Trade presets ─── */
  {
    id: "preset.round-gia-white",
    label: "Round GIA white",
    hint: "Natural round, white D–Z, GIA — the bread-and-butter dealer profile",
    scope: "trade",
    tagIds: [
      "dia.type.nat",
      "dia.shape.round",
      "dia.color.white",
      "dia.lab.gia",
    ],
  },
  {
    id: "preset.cert-dealer-1ct",
    label: "Cert dealer 1 ct+",
    hint: "GIA, 1.00–4.99 ct, VS+ clarity — typical investment-grade buyer",
    scope: "trade",
    tagIds: [
      "dia.type.nat",
      "dia.lab.gia",
      "dia.color.white",
      "dia.size.cnt",
      "dia.size.cntp",
      "dia.clarity.vvs",
      "dia.clarity.vs",
    ],
  },
  {
    id: "preset.fancy-shapes",
    label: "Fancy-shape buyer",
    hint: "Cushion / Oval / Pear / Emerald — typical fancy-cut dealer",
    scope: "trade",
    tagIds: [
      "dia.type.nat",
      "dia.shape.cushion",
      "dia.shape.oval",
      "dia.shape.pear",
      "dia.shape.emerald",
      "dia.color.white",
    ],
  },
  {
    id: "preset.fancy-color",
    label: "Fancy color collector",
    hint: "Natural fancy-color stones — pinks / yellows / blues",
    scope: "trade",
    tagIds: ["dia.type.nat", "dia.color.fancy"],
  },
  {
    id: "preset.melee",
    label: "Melee buyer",
    hint: "Small stones under 0.30 ct — setters / production melee",
    scope: "trade",
    tagIds: ["dia.type.nat", "dia.shape.round", "dia.size.sml"],
  },
  {
    id: "preset.lab-grown",
    label: "Lab-grown dealer",
    hint: "LGD stones only — separate buyer pool",
    scope: "trade",
    tagIds: ["dia.type.lgd"],
  },
  {
    id: "preset.gems-broad",
    label: "Coloured-stone dealer",
    hint: "Broad gem coverage — emerald / sapphire / ruby",
    scope: "trade",
    tagIds: [
      "gem.type.nat",
      "gem.variety.emerald",
      "gem.variety.sapphire",
      "gem.variety.ruby",
    ],
  },
  {
    id: "preset.metals-bullion",
    label: "Metals / bullion",
    hint: "Gold + silver + platinum bullion + scrap",
    scope: "trade",
    tagIds: ["met.metal.gold", "met.metal.silver", "met.metal.platinum"],
  },

  /* ─── Service presets ─── */
  {
    id: "preset.polisher-top",
    label: "Top polisher (Triple Ex)",
    hint: "Can deliver 3 Excellent on rounds 0.30 ct+",
    scope: "service",
    tagIds: [
      "svc.polish.triple_ex",
      "svc.polish.ex",
      "svc.polish.centers",
    ],
  },
  {
    id: "preset.polisher-melee",
    label: "Melee polisher",
    hint: "Specialist on small stones — rounds + fancies",
    scope: "service",
    tagIds: ["svc.polish.melee_round", "svc.polish.melee_fancy"],
  },
  {
    id: "preset.lab-all",
    label: "Lab submission agent",
    hint: "Submits to all three majors",
    scope: "service",
    tagIds: ["svc.lab.gia", "svc.lab.hrd", "svc.lab.igi"],
  },
  {
    id: "preset.logistics",
    label: "Armoured logistics",
    hint: "All three major carriers",
    scope: "service",
    tagIds: [
      "svc.logistics.malca",
      "svc.logistics.brinks",
      "svc.logistics.ferrari",
    ],
  },
  {
    id: "preset.atelier",
    label: "Full atelier",
    hint: "Casting / 3D / goldsmith / setting",
    scope: "service",
    tagIds: [
      "svc.prod.atelier",
      "svc.prod.cast",
      "svc.prod.print_3d",
      "svc.prod.goldsmith",
      "svc.setting.large",
    ],
  },
];

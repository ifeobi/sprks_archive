/* Extracted verbatim from archive/sprks-board-v0.57.jsx. Will be replaced by live API data later. */
/* Phase A mock data. Phase B: replace with API endpoint. */
/* eslint-disable */

import type { JewelsEvent } from "@/data/jewels-shared";

/* ─── Watch-specific status set (cat === "Watch") ───
   Watches have lifecycle states jewels don't — a piece can be out on memo,
   with a client for try-on, or away at a watchmaker, all of which are
   "soft holds" distinct from Reserved (deposit held). Kept as plain strings
   so the existing `status: string` field stays compatible; the values below
   are the canonical set for watch rows. */
export const WATCH_STATUSES = [
  "In Stock",
  "Reserved",
  "On Memo",
  "With Client",
  "In for Service",
  "Sold",
] as const;
export type WatchStatus = (typeof WATCH_STATUSES)[number];

export type BpState = "yes" | "partial" | "no";
export type WatchPhotoSlot =
  | "dial" | "caseback" | "caliber" | "crown"
  | "box" | "papers" | "warrantyCard" | "bracelet" | "extras";

export type WatchAuthOutcome = "authentic" | "concern" | "fake" | "inconclusive";

export type WatchServiceTrip = {
  id: string;
  watchmaker: string;
  sentDate: string;
  returnedDate?: string;
  reason: string;             // "polish" | "full service" | "authentication" | "repair"
  partsReplaced?: string;
  invoice?: string;
  conditionDelta?: string;
  cost?: number;
};

export type WatchOffer = {
  id: string;
  contact: string;
  contactId?: string;
  channel: "whatsapp" | "email" | "phone" | "in-person";
  date: string;
  amount: number;
  response: "accepted" | "countered" | "declined" | "no-response" | "withdrawn";
  counterAmount?: number;
  note?: string;
};

export type JewelRecord = {
  id: string; cat: string; product: string; metal: string; size: string;
  wt: string; stones: string | null; cost: number; market: number;
  status: string; loc: string; dmdx: string; wo: string | null; img: string;
  brand?: string; model?: string; ref?: string; movement?: string;
  caseMat?: string; caseDia?: string; wr?: string; condition?: string; boxPapers?: string;
  createdAt: string;
  updatedAt: string;
  events: JewelsEvent[];
  locationHistory: Array<{ loc: string; note: string; date: string }>;
  costBreakdown: { metal: number; stones: number; labor: number; services: number };
  /* ─── Goods In/Out Phase A — paper trail flags ─── */
  pendingOutOn?: string;     // doc this jewel is on as outbound draft
  fromDoc?: string;          // doc this jewel came in on (CI / WO completion / IT-in)
  lockedByDraft?: boolean;   // locked while on a draft
  /* WHICH credit note put this piece back in stock. Stamped when a CN commits
     its return, cleared the moment any outbound document takes the piece out
     again. Two credit notes can name the same piece, and voiding one of them
     must not send back out goods the OTHER one still holds returned — the
     status alone cannot tell them apart. Stones and gems carry the same field
     on their (loose) records. */
  cnReturnDoc?: string;
  /* ─── Watch-specific extensions (cat === "Watch") ───
     All optional — non-watch rows leave them undefined.
     Added for the OJ watches stock surface: richer identity (serial, year
     source), tri-state provenance, photo slots, commercial snapshot,
     authentication record, service trips, offer history, and consignment.
     `movement` (free-text) is superseded by `caliber` in the UI — both
     fields kept so legacy rows still render. */
  serial?: string;
  year?: string;
  yearSource?: "papers" | "serial" | "features" | "unknown";
  caliber?: string;
  polishStatus?: "Unpolished" | "Lightly polished" | "Polished" | "Refinished" | "Unknown";
  boxPapersBreakdown?: { box: BpState; papers: BpState; warrantyCard: BpState };
  watchPhotos?: Partial<Record<WatchPhotoSlot, string>>;
  commercial?: {
    floor?: number;
    ask?: number;
    marketRef?: { amount: number; source: string; capturedAt: string };
  };
  authentication?: {
    authenticatedBy: string;
    date: string;
    method: "visual" | "case-opening" | "external";
    outcome: WatchAuthOutcome;
    notes?: string;
  };
  serviceHistory?: WatchServiceTrip[];
  watchOffers?: WatchOffer[];
  consignment?: {
    type: "owned" | "client-consigned-in" | "partner-consigned-in" | "partner-memo-in" | "partner-memo-out";
    ownerContact?: string;
    returnDate?: string;
    splitPct?: number;
  };
  dwellAlertDays?: number;
  attachments?: Array<{ id: string; label: string; kind: string; date?: string }>;
};

/* ─── Sample watch photo thumbnails (inline SVG data URIs) ───
   Swapped in for the "📷" emoji so the PhotoSlotGrid + Overview
   header render real images in the prototype. Each brand gets its
   own accent colour so photos for one watch share a family look.
   Replaced with real upload URLs once the intake/capture flow
   lands on the API. */
const watchThumb = (brand: string, slot: string, bg: string): string => {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'>" +
      "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>" +
        `<stop offset='0' stop-color='${bg}' stop-opacity='0.95'/>` +
        `<stop offset='1' stop-color='${bg}' stop-opacity='0.55'/>` +
      "</linearGradient></defs>" +
      "<rect width='200' height='200' fill='url(#g)'/>" +
      "<circle cx='100' cy='85' r='42' fill='none' stroke='white' stroke-opacity='0.35' stroke-width='2'/>" +
      "<circle cx='100' cy='85' r='3' fill='white'/>" +
      "<line x1='100' y1='85' x2='100' y2='52' stroke='white' stroke-width='2.5' stroke-linecap='round'/>" +
      "<line x1='100' y1='85' x2='124' y2='85' stroke='white' stroke-width='2' stroke-linecap='round' opacity='0.9'/>" +
      `<text x='100' y='155' font-family='Inter,sans-serif' font-size='14' font-weight='700' fill='white' text-anchor='middle'>${brand}</text>` +
      `<text x='100' y='178' font-family='Inter,sans-serif' font-size='11' fill='white' text-anchor='middle' opacity='0.85'>${slot}</text>` +
    "</svg>";
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const BRAND_BG: Record<string, string> = {
  Cartier: "#C8102E",
  Rolex: "#006039",
  IWC: "#0b3d91",
  "Patek Philippe": "#1E2A4A",
  Omega: "#1a1a1a",
};

const watchPhotoSet = (
  brand: keyof typeof BRAND_BG,
  slots: readonly string[],
) => {
  const bg = BRAND_BG[brand];
  return slots.reduce<Record<string, string>>((acc, s) => {
    const label =
      s === "warrantyCard" ? "Warranty" :
      s === "caliber" ? "Caliber" :
      s === "caseback" ? "Caseback" :
      s === "bracelet" ? "Bracelet" :
      s === "extras" ? "Extras" :
      s === "papers" ? "Papers" :
      s === "crown" ? "Crown" :
      s === "box" ? "Box" :
      "Dial";
    acc[s] = watchThumb(brand, label, bg);
    return acc;
  }, {});
};

export const jewelsStock: JewelRecord[] = [
  /* ── JW-001 ── Halo Engagement Ring ── */
  {
    id:"JW-001",cat:"Ring",product:"Halo Engagement Ring",metal:"18W",size:"52",wt:"4.2g",
    stones:"1.01ct G VS1 GIA + 28 melee",cost:2850,market:4200,status:"In Stock",
    loc:"Antwerp Safe",dmdx:"Active",wo:"WO26-112",img:"Ring",
    createdAt:"2026-02-18",updatedAt:"2026-03-22",
    events:[
      {date:"2026-02-18",type:"created",detail:"Received from WO26-112 — Antwerp Ateliers",actor:"DP",ref:"WO26-112",refType:"wo"},
      {date:"2026-02-19",type:"qc",detail:"QC passed — GIA cert verified, 4-prong tension OK",actor:"MV"},
      {date:"2026-02-20",type:"location",detail:"Moved to Antwerp Safe from workshop bench",actor:"DP"},
      {date:"2026-03-01",type:"dmdx",detail:"Published to DMDX — all connected sites",actor:"BL"},
      {date:"2026-03-15",type:"price_change",detail:"Market adjusted +200 € per comparable sales",value:"4.000 € → 4.200 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Current storage — vault A3",date:"2026-02-20"},
      {loc:"Antwerp Ateliers",note:"Final polish & QC",date:"2026-02-18"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-112",date:"2026-01-28"},
    ],
    costBreakdown:{metal:420,stones:1680,labor:550,services:200},
  },

  /* ── JW-002 ── Art Deco Emerald Ring ── */
  {
    id:"JW-002",cat:"Ring",product:"Art Deco Emerald Ring",metal:"PT",size:"53",wt:"6.7g",
    stones:"1.03ct Emerald + 22 melee",cost:3100,market:4800,status:"In Stock",
    loc:"Antwerp Safe",dmdx:"Active",wo:"WO26-125",img:"Ring",
    createdAt:"2026-02-25",updatedAt:"2026-03-20",
    events:[
      {date:"2026-02-25",type:"created",detail:"Received from WO26-125 — Art Deco commission",actor:"DP",ref:"WO26-125",refType:"wo"},
      {date:"2026-02-26",type:"qc",detail:"QC passed — emerald origin cert (Colombia), milgrain check OK",actor:"MV"},
      {date:"2026-02-27",type:"location",detail:"Moved to Antwerp Safe — vault A3",actor:"DP"},
      {date:"2026-03-05",type:"dmdx",detail:"Published to DMDX — premium tier listing",actor:"BL"},
      {date:"2026-03-20",type:"price_change",detail:"Market adjusted +300 € emerald index rise",value:"4.500 € → 4.800 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Current storage — vault A3",date:"2026-02-27"},
      {loc:"Antwerp Ateliers",note:"Milgrain engraving & final polish",date:"2026-02-25"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-125",date:"2026-02-05"},
    ],
    costBreakdown:{metal:680,stones:1620,labor:580,services:220},
  },

  /* ── JW-003 ── Pear Solitaire Pendant ── */
  {
    id:"JW-003",cat:"Pendant",product:"Pear Solitaire Pendant",metal:"18W",size:"—",wt:"2.1g",
    stones:"0.80ct Pear E VS2",cost:1900,market:2800,status:"In Stock",
    loc:"Antwerp Display",dmdx:"Active",wo:"WO26-098",img:"Pend",
    createdAt:"2026-01-22",updatedAt:"2026-03-10",
    events:[
      {date:"2026-01-22",type:"created",detail:"Received from WO26-098 — pear solitaire build",actor:"DP",ref:"WO26-098",refType:"wo"},
      {date:"2026-01-23",type:"qc",detail:"QC passed — bail tension & chain drop test OK",actor:"MV"},
      {date:"2026-01-24",type:"location",detail:"Moved to Antwerp Display — cabinet B1",actor:"DP"},
      {date:"2026-02-10",type:"dmdx",detail:"Published to DMDX — featured on homepage",actor:"BL"},
      {date:"2026-03-10",type:"price_change",detail:"Market adjusted +100 € per pear index",value:"2.700 € → 2.800 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Display",note:"Display cabinet B1 — client viewings",date:"2026-01-24"},
      {loc:"Antwerp Ateliers",note:"Chain attachment & QC",date:"2026-01-22"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-098",date:"2026-01-08"},
    ],
    costBreakdown:{metal:180,stones:1280,labor:320,services:120},
  },

  /* ── JW-004 ── Diamond Studs ── */
  {
    id:"JW-004",cat:"Earrings",product:"Diamond Studs 1.00ctw",metal:"18W",size:"—",wt:"1.8g",
    stones:"2\u00d70.50ct F VS1",cost:2200,market:3400,status:"In Stock",
    loc:"Antwerp Safe",dmdx:"Active",wo:null,img:"Ear",
    createdAt:"2026-01-15",updatedAt:"2026-03-08",
    events:[
      {date:"2026-01-15",type:"created",detail:"Purchased from De Rycke & Fils — matched pair studs",actor:"BL"},
      {date:"2026-01-16",type:"qc",detail:"QC passed — symmetry check, screw-back torque OK",actor:"MV"},
      {date:"2026-01-17",type:"location",detail:"Moved to Antwerp Safe — vault A2",actor:"DP"},
      {date:"2026-02-01",type:"dmdx",detail:"Published to DMDX — paired with pendant listing",actor:"BL"},
      {date:"2026-03-08",type:"price_change",detail:"Market adjusted +200 € matched-pair premium",value:"3.200 € → 3.400 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Current storage — vault A2",date:"2026-01-17"},
      {loc:"Antwerp Ateliers",note:"Screw-back fitting & QC",date:"2026-01-16"},
      {loc:"De Rycke & Fils",note:"Purchased — external acquisition",date:"2026-01-15"},
    ],
    costBreakdown:{metal:160,stones:1680,labor:240,services:120},
  },

  /* ── JW-005 ── Tennis Bracelet ── */
  {
    id:"JW-005",cat:"Bracelet",product:"Tennis Bracelet 5.00ctw",metal:"18W",size:"18cm",wt:"11.2g",
    stones:"42\u00d70.12ct FG VS",cost:4800,market:7200,status:"Reserved",
    loc:"Antwerp Safe",dmdx:"Active",wo:"WO26-089",img:"Brac",
    createdAt:"2026-01-10",updatedAt:"2026-04-02",
    events:[
      {date:"2026-01-10",type:"created",detail:"Received from WO26-089 — 42-stone tennis build",actor:"DP",ref:"WO26-089",refType:"wo"},
      {date:"2026-01-11",type:"qc",detail:"QC passed — all 42 prongs inspected, clasp safety OK",actor:"MV"},
      {date:"2026-01-12",type:"location",detail:"Moved to Antwerp Safe — vault A1",actor:"DP"},
      {date:"2026-02-15",type:"dmdx",detail:"Published to DMDX — high-value featured piece",actor:"BL"},
      {date:"2026-03-28",type:"reserved",detail:"Reserved for Mme Lefebvre — viewing 5 April",value:"7.200 €",actor:"BL",ref:"CL-0042"},
      {date:"2026-04-02",type:"price_change",detail:"Hold price confirmed at 7.200 € for reservation",value:"7.200 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Current — vault A1, reserved hold",date:"2026-01-12"},
      {loc:"Antwerp Ateliers",note:"Final clasp fitting & polish",date:"2026-01-10"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-089",date:"2025-12-18"},
    ],
    costBreakdown:{metal:960,stones:2640,labor:880,services:320},
  },

  /* ── JW-006 ── Cartier Santos ── */
  {
    id:"JW-006",cat:"Watch",product:"Cartier Santos Medium",metal:"SS/18Y",size:"—",wt:"98g",
    stones:null,cost:6200,market:7800,status:"On Memo",
    loc:"With partner · Mercier Horlogerie",dmdx:"Not Listed",wo:null,img:"Watch",
    brand:"Cartier",model:"Santos Medium",ref:"WSSA0029",movement:"Auto",
    caseMat:"SS/18Y Gold",caseDia:"35.1mm",wr:"100m",condition:"Excellent",boxPapers:"Yes",
    serial:"8512XC2945",year:"2021",yearSource:"papers",
    caliber:"Automatic Cal. 1847 MC",polishStatus:"Lightly polished",
    boxPapersBreakdown:{ box:"yes",papers:"yes",warrantyCard:"partial" },
    watchPhotos:watchPhotoSet("Cartier",["dial","caseback","caliber","box","papers"]),
    commercial:{ floor:7000,ask:7800,marketRef:{ amount:7650,source:"Chrono24",capturedAt:"2026-04-08" } },
    authentication:{
      authenticatedBy:"MV",date:"2026-02-06",method:"case-opening",
      outcome:"authentic",notes:"Movement serial verified against papers; case stamps consistent with 2021 Santos Medium reference.",
    },
    serviceHistory:[],
    watchOffers:[
      { id:"off-006-1",contact:"Mme Dujardin",channel:"whatsapp",date:"2026-03-22",amount:7400,response:"declined" },
      { id:"off-006-2",contact:"M. Laurent Beaumont",channel:"email",date:"2026-04-01",amount:7500,response:"countered",counterAmount:7700 },
    ],
    consignment:{ type:"owned" },
    dwellAlertDays:90,
    createdAt:"2026-02-05",updatedAt:"2026-04-10",
    events:[
      {date:"2026-02-05",type:"created",detail:"Purchased from Van Clerc Timepieces, Brussels — full set",actor:"BL"},
      {date:"2026-02-06",type:"qc",detail:"QC passed — movement service check, bracelet links inspected",actor:"MV"},
      {date:"2026-02-07",type:"location",detail:"Moved to Antwerp Safe — watch drawer W1",actor:"DP"},
      {date:"2026-03-18",type:"price_change",detail:"Market adjusted per Chrono24 index Q1-2026",value:"7.600 € → 7.800 €",actor:"BL"},
      {date:"2026-04-10",type:"transferred",detail:"On memo to Mercier Horlogerie, Brussels — return by 2026-04-24",actor:"BL",ref:"Mercier"},
    ],
    locationHistory:[
      {loc:"With partner · Mercier Horlogerie",note:"Memo out · Brussels · return by 2026-04-24",date:"2026-04-10"},
      {loc:"Antwerp Safe",note:"Watch drawer W1",date:"2026-02-07"},
      {loc:"Antwerp Ateliers",note:"Movement inspection & polish",date:"2026-02-06"},
      {loc:"Van Clerc Timepieces",note:"Purchased — Brussels dealer",date:"2026-02-05"},
    ],
    costBreakdown:{metal:0,stones:0,labor:400,services:5800},
  },

  /* ── JW-007 ── Silver Coffee Set ── */
  {
    id:"JW-007",cat:"Object",product:"Silver Coffee Set",metal:"925 Ag",size:"—",wt:"1240g",
    stones:null,cost:890,market:1400,status:"In Stock",
    loc:"Antwerp Display",dmdx:"Not Listed",wo:null,img:"Obj",
    createdAt:"2025-12-10",updatedAt:"2026-03-01",
    events:[
      {date:"2025-12-10",type:"created",detail:"Acquired from estate — Famille Peeters, Bruges",actor:"BL"},
      {date:"2025-12-12",type:"qc",detail:"QC passed — hallmark verified 925, no dents, complete 5-piece set",actor:"MV"},
      {date:"2025-12-13",type:"location",detail:"Moved to Antwerp Display — shelf D2",actor:"DP"},
      {date:"2026-03-01",type:"price_change",detail:"Silver spot adjustment +60 €",value:"1.340 € → 1.400 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Display",note:"Display shelf D2 — silverware section",date:"2025-12-13"},
      {loc:"Antwerp Ateliers",note:"Cleaning & hallmark verification",date:"2025-12-12"},
      {loc:"Estate Peeters",note:"Acquired from Bruges estate sale",date:"2025-12-10"},
    ],
    costBreakdown:{metal:520,stones:0,labor:220,services:150},
  },

  /* ── JW-008 ── Signet Ring (Sold) ── */
  {
    id:"JW-008",cat:"Ring",product:"Signet Ring Custom",metal:"18Y",size:"62",wt:"14.2g",
    stones:null,cost:1100,market:2200,status:"Sold",
    loc:"Shipped",dmdx:"Removed",wo:"WO26-136",img:"Ring",
    createdAt:"2026-03-01",updatedAt:"2026-04-05",
    events:[
      {date:"2026-03-01",type:"created",detail:"Received from WO26-136 — custom signet, initials LVB",actor:"DP",ref:"WO26-136",refType:"wo"},
      {date:"2026-03-02",type:"qc",detail:"QC passed — engraving depth check, hallmark stamped",actor:"MV"},
      {date:"2026-03-03",type:"dmdx",detail:"Published to DMDX — bespoke section",actor:"BL"},
      {date:"2026-03-28",type:"sold",detail:"Sold to M. Van Brussel — invoice SI26-0147",value:"2.200 €",actor:"BL",ref:"SI26-0147",refType:"invoice"},
      {date:"2026-04-02",type:"location",detail:"Shipped via Malca-Amit to Brussels — tracking MA-88412",actor:"DP"},
      {date:"2026-04-05",type:"dmdx",detail:"Removed from DMDX — item sold",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Shipped",note:"Malca-Amit — tracking MA-88412",date:"2026-04-02"},
      {loc:"Antwerp Safe",note:"Vault A3 — awaiting shipment",date:"2026-03-03"},
      {loc:"Antwerp Ateliers",note:"Engraving & final polish",date:"2026-03-01"},
    ],
    costBreakdown:{metal:680,stones:0,labor:320,services:100},
  },

  /* ── JW-009 ── Rose Gold Eternity Band ── */
  {
    id:"JW-009",cat:"Ring",product:"Rose Gold Eternity Band",metal:"18R",size:"54",wt:"3.6g",
    stones:"24\u00d70.05ct DEF VS melee — full eternity",cost:1950,market:3100,status:"In Stock",
    loc:"Antwerp Safe",dmdx:"Active",wo:"WO26-148",img:"Ring",
    createdAt:"2026-03-08",updatedAt:"2026-04-01",
    events:[
      {date:"2026-03-08",type:"created",detail:"Received from WO26-148 — 24-stone eternity band",actor:"DP",ref:"WO26-148",refType:"wo"},
      {date:"2026-03-09",type:"qc",detail:"QC passed — micro-pave alignment verified, rhodium dip OK",actor:"MV"},
      {date:"2026-03-10",type:"location",detail:"Moved to Antwerp Safe — vault A2",actor:"DP"},
      {date:"2026-03-18",type:"dmdx",detail:"Published to DMDX — bridal collection",actor:"BL"},
      {date:"2026-04-01",type:"price_change",detail:"Market adjusted +100 € per bridal index Q2",value:"3.000 € → 3.100 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Current storage — vault A2",date:"2026-03-10"},
      {loc:"Antwerp Ateliers",note:"Micro-pave setting & polish",date:"2026-03-08"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-148",date:"2026-02-20"},
    ],
    costBreakdown:{metal:380,stones:1020,labor:400,services:150},
  },

  /* ── JW-010 ── Platinum Three-Stone Ring ── */
  {
    id:"JW-010",cat:"Ring",product:"Platinum Three-Stone Ring",metal:"PT",size:"51",wt:"7.8g",
    stones:"1.50ct H VS2 GIA center + 2\u00d70.40ct F VS1 sides",cost:5200,market:7800,
    status:"In Stock",loc:"Antwerp Safe",dmdx:"Active",wo:"WO26-155",img:"Ring",
    createdAt:"2026-03-15",updatedAt:"2026-04-08",
    events:[
      {date:"2026-03-15",type:"created",detail:"Received from WO26-155 — three-stone platinum commission",actor:"DP",ref:"WO26-155",refType:"wo"},
      {date:"2026-03-16",type:"qc",detail:"QC passed — GIA report 2267410385 verified, prong security OK",actor:"MV"},
      {date:"2026-03-17",type:"location",detail:"Moved to Antwerp Safe — vault A1 high-value",actor:"DP"},
      {date:"2026-03-25",type:"dmdx",detail:"Published to DMDX — premium engagement listing",actor:"BL"},
      {date:"2026-04-05",type:"price_change",detail:"Market adjusted +300 € platinum index rise",value:"7.500 € → 7.800 €",actor:"BL"},
      {date:"2026-04-08",type:"location",detail:"Confirmed in vault A1 — quarterly audit",actor:"MV"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Vault A1 — high-value section",date:"2026-03-17"},
      {loc:"Antwerp Ateliers",note:"Three-stone setting & final inspection",date:"2026-03-15"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-155",date:"2026-02-28"},
    ],
    costBreakdown:{metal:1280,stones:2880,labor:720,services:320},
  },

  /* ── JW-011 ── Rolex Submariner ── */
  {
    id:"JW-011",cat:"Watch",product:"Rolex Submariner Date",metal:"SS",size:"—",wt:"155g",
    stones:null,cost:9400,market:12600,status:"In Stock",
    loc:"Antwerp Safe",dmdx:"Active",wo:null,img:"Watch",
    brand:"Rolex",model:"Submariner Date",ref:"126610LN",movement:"Auto Cal.3235",
    caseMat:"Oystersteel",caseDia:"41mm",wr:"300m",condition:"Unworn",boxPapers:"Full Set 2025",
    serial:"M2Y7H923",year:"2025",yearSource:"papers",
    caliber:"Automatic Cal. 3235",polishStatus:"Unpolished",
    boxPapersBreakdown:{ box:"yes",papers:"yes",warrantyCard:"yes" },
    watchPhotos:watchPhotoSet("Rolex",["dial","caseback","caliber","crown","box","papers","warrantyCard","bracelet"]),
    commercial:{ floor:11800,ask:12600,marketRef:{ amount:12400,source:"Subdial index",capturedAt:"2026-04-06" } },
    authentication:{
      authenticatedBy:"MV",date:"2026-03-03",method:"external",
      outcome:"authentic",notes:"Rolex registry verified (M2Y7H923). Chromalight lume intact, bezel click count correct.",
    },
    serviceHistory:[],
    watchOffers:[
      { id:"off-011-1",contact:"Mr. Vollenhoven · Amsterdam",channel:"in-person",date:"2026-03-20",amount:12000,response:"declined" },
      { id:"off-011-2",contact:"K. Nakamura · Tokyo",channel:"whatsapp",date:"2026-04-02",amount:12200,response:"no-response" },
      { id:"off-011-3",contact:"B. Ozturk · Istanbul",channel:"email",date:"2026-04-09",amount:12500,response:"countered",counterAmount:12400 },
    ],
    consignment:{ type:"owned" },
    dwellAlertDays:60,
    createdAt:"2026-03-02",updatedAt:"2026-04-09",
    events:[
      {date:"2026-03-02",type:"created",detail:"Purchased from Mercier Horlogerie, Brussels — full set unworn",actor:"BL"},
      {date:"2026-03-03",type:"qc",detail:"QC passed — serial verified with Rolex registry, bezel click test OK",actor:"MV"},
      {date:"2026-03-04",type:"location",detail:"Moved to Antwerp Safe — watch drawer W2",actor:"DP"},
      {date:"2026-03-12",type:"dmdx",detail:"Published to DMDX — watches section, featured",actor:"BL"},
      {date:"2026-04-06",type:"price_change",detail:"Market adjusted per Subdial index April 2026",value:"12.200 € → 12.600 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Watch drawer W2 — high-value",date:"2026-03-04"},
      {loc:"Antwerp Ateliers",note:"Serial verification & condition report",date:"2026-03-03"},
      {loc:"Mercier Horlogerie",note:"Purchased — Brussels AD allocation",date:"2026-03-02"},
    ],
    costBreakdown:{metal:0,stones:0,labor:600,services:8800},
  },

  /* ── JW-012 ── Diamond Riviere Necklace ── */
  {
    id:"JW-012",cat:"Necklace",product:"Diamond Riviere Necklace",metal:"18W",size:"42cm",wt:"18.4g",
    stones:"35\u00d70.25ct DEF VVS graduated — 8.75ctw",cost:9800,market:14500,
    status:"Reserved",loc:"Antwerp Safe",dmdx:"Active",wo:"WO26-160",img:"Neck",
    createdAt:"2026-03-20",updatedAt:"2026-04-10",
    events:[
      {date:"2026-03-20",type:"created",detail:"Received from WO26-160 — graduated riviere, 35 stones",actor:"DP",ref:"WO26-160",refType:"wo"},
      {date:"2026-03-21",type:"qc",detail:"QC passed — all stones GIA-cert checked, clasp box snap test OK",actor:"MV"},
      {date:"2026-03-22",type:"location",detail:"Moved to Antwerp Safe — vault A1 high-value",actor:"DP"},
      {date:"2026-03-28",type:"dmdx",detail:"Published to DMDX — highlight piece, homepage feature",actor:"BL"},
      {date:"2026-04-08",type:"reserved",detail:"Reserved for Mme Dujardin — appointment 15 April",value:"14.500 €",actor:"BL",ref:"CL-0068"},
      {date:"2026-04-10",type:"price_change",detail:"Reservation price locked at 14.500 €",value:"14.500 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe",note:"Vault A1 — reserved hold for Mme Dujardin",date:"2026-03-22"},
      {loc:"Antwerp Ateliers",note:"Clasp fitting & final polish",date:"2026-03-20"},
      {loc:"Antwerp Ateliers",note:"Production — WO26-160",date:"2026-03-01"},
    ],
    costBreakdown:{metal:1560,stones:6240,labor:1400,services:600},
  },

  /* ── JW-013 ── Gold Chain Bracelet ── */
  {
    id:"JW-013",cat:"Bracelet",product:"Gourmette Chain Bracelet",metal:"18Y",size:"20cm",wt:"28.6g",
    stones:null,cost:2400,market:3800,status:"In Stock",
    loc:"Antwerp Display",dmdx:"Active",wo:null,img:"Brac",
    createdAt:"2026-02-12",updatedAt:"2026-03-28",
    events:[
      {date:"2026-02-12",type:"created",detail:"Purchased from Maison Verbeke, Ghent — hand-finished gourmette",actor:"BL"},
      {date:"2026-02-13",type:"qc",detail:"QC passed — link solder check, clasp mechanism OK, hallmark 750",actor:"MV"},
      {date:"2026-02-14",type:"location",detail:"Moved to Antwerp Display — cabinet B2",actor:"DP"},
      {date:"2026-03-01",type:"dmdx",detail:"Published to DMDX — men's collection",actor:"BL"},
      {date:"2026-03-28",type:"price_change",detail:"Gold spot adjustment +150 €",value:"3.650 € → 3.800 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Display",note:"Cabinet B2 — men's jewelry section",date:"2026-02-14"},
      {loc:"Antwerp Ateliers",note:"Hallmark verification & polish",date:"2026-02-13"},
      {loc:"Maison Verbeke",note:"Purchased — Ghent artisan goldsmith",date:"2026-02-12"},
    ],
    costBreakdown:{metal:1680,stones:0,labor:520,services:200},
  },

  /* ── JW-014 ── Sapphire Drop Earrings (Sold) ── */
  {
    id:"JW-014",cat:"Earrings",product:"Sapphire Drop Earrings",metal:"18W",size:"—",wt:"5.4g",
    stones:"2\u00d71.20ct Ceylon Sapphire + 20 melee",cost:3600,market:5400,status:"Sold",
    loc:"Shipped",dmdx:"Removed",wo:"WO26-142",img:"Ear",
    createdAt:"2026-02-28",updatedAt:"2026-04-08",
    events:[
      {date:"2026-02-28",type:"created",detail:"Received from WO26-142 — sapphire drop pair, Ceylon origin",actor:"DP",ref:"WO26-142",refType:"wo"},
      {date:"2026-03-01",type:"qc",detail:"QC passed — Gubelin cert verified, lever-back spring test OK",actor:"MV"},
      {date:"2026-03-02",type:"location",detail:"Moved to Antwerp Safe — vault A2",actor:"DP"},
      {date:"2026-03-10",type:"dmdx",detail:"Published to DMDX — colored stones collection",actor:"BL"},
      {date:"2026-03-30",type:"sold",detail:"Sold to Mme Fontaine, Paris — invoice SI26-0162",value:"5.400 €",actor:"BL",ref:"SI26-0162",refType:"invoice"},
      {date:"2026-04-05",type:"location",detail:"Shipped via Malca-Amit to Paris — tracking MA-88530",actor:"DP"},
      {date:"2026-04-08",type:"dmdx",detail:"Removed from DMDX — item sold",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Shipped",note:"Malca-Amit — tracking MA-88530, Paris",date:"2026-04-05"},
      {loc:"Antwerp Safe",note:"Vault A2 — awaiting shipment",date:"2026-03-02"},
      {loc:"Antwerp Ateliers",note:"Lever-back fitting & QC",date:"2026-02-28"},
    ],
    costBreakdown:{metal:480,stones:2280,labor:600,services:240},
  },

  /* ── JW-015 ── Art Deco Silver Candelabra ── */
  {
    id:"JW-015",cat:"Object",product:"Art Deco Candelabra Pair",metal:"925 Ag",size:"—",wt:"2800g",
    stones:null,cost:1650,market:2800,status:"In Stock",
    loc:"Antwerp Display",dmdx:"Not Listed",wo:null,img:"Obj",
    createdAt:"2026-01-05",updatedAt:"2026-03-15",
    events:[
      {date:"2026-01-05",type:"created",detail:"Acquired from estate — Succession Delvaux, Liege",actor:"BL"},
      {date:"2026-01-07",type:"qc",detail:"QC passed — hallmark 925 verified, patina intact, no repair marks",actor:"MV"},
      {date:"2026-01-08",type:"location",detail:"Moved to Antwerp Display — shelf D1",actor:"DP"},
      {date:"2026-03-15",type:"price_change",detail:"Revalued after Art Deco auction comparables",value:"2.500 € → 2.800 €",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Display",note:"Display shelf D1 — decorative arts",date:"2026-01-08"},
      {loc:"Antwerp Ateliers",note:"Cleaning & photography",date:"2026-01-07"},
      {loc:"Succession Delvaux",note:"Acquired from Liege estate auction",date:"2026-01-05"},
    ],
    costBreakdown:{metal:980,stones:0,labor:380,services:290},
  },

  /* ── JW-017 ── IWC Portugieser (In for Service) ── */
  {
    id:"JW-017",cat:"Watch",product:"IWC Portugieser Chronograph",metal:"SS",size:"—",wt:"142g",
    stones:null,cost:5800,market:7400,status:"In for Service",
    loc:"At watchmaker · Stefan Mueller",dmdx:"Not Listed",wo:null,img:"Watch",
    brand:"IWC",model:"Portugieser Chronograph",ref:"IW371491",movement:"Auto 69355",
    caseMat:"Stainless Steel",caseDia:"41mm",wr:"30m",condition:"Good",boxPapers:"Box only",
    serial:"7842310",year:"2019",yearSource:"serial",
    caliber:"In-house 69355",polishStatus:"Polished",
    boxPapersBreakdown:{ box:"yes",papers:"no",warrantyCard:"no" },
    watchPhotos:watchPhotoSet("IWC",["dial","caseback"]),
    commercial:{ floor:6800,ask:7400,marketRef:{ amount:7100,source:"Chrono24",capturedAt:"2026-03-28" } },
    authentication:{
      authenticatedBy:"MV",date:"2026-03-15",method:"visual",
      outcome:"authentic",notes:"Consistent with IWC Portugieser 41mm. Service recommended — crown pushers stiff.",
    },
    serviceHistory:[
      {
        id:"svc-017-1",watchmaker:"Stefan Mueller · Antwerp",
        sentDate:"2026-04-05",reason:"Full service — chronograph pushers + movement clean",
        partsReplaced:"Crown gasket, mainspring",cost:620,
      },
    ],
    watchOffers:[],
    consignment:{ type:"owned" },
    dwellAlertDays:120,
    createdAt:"2026-03-12",updatedAt:"2026-04-05",
    events:[
      {date:"2026-03-12",type:"created",detail:"Purchased at estate auction — Horlogerie Delacroix",actor:"BL"},
      {date:"2026-03-15",type:"qc",detail:"QC — service flagged (stiff pushers, crown click irregular)",actor:"MV"},
      {date:"2026-03-16",type:"location",detail:"Moved to Antwerp Safe — awaiting service slot",actor:"DP"},
      {date:"2026-04-05",type:"transferred",detail:"Sent to Stefan Mueller · full service, ETA 6 weeks",actor:"DP",ref:"SVC-0412"},
    ],
    locationHistory:[
      {loc:"At watchmaker · Stefan Mueller",note:"Full service — ETA 6 weeks",date:"2026-04-05"},
      {loc:"Antwerp Safe",note:"Watch drawer W3 — service queue",date:"2026-03-16"},
      {loc:"Horlogerie Delacroix",note:"Acquired at estate auction",date:"2026-03-12"},
    ],
    costBreakdown:{metal:0,stones:0,labor:300,services:5500},
  },

  /* ── JW-018 ── Patek Philippe Nautilus (Reserved, consigned-in) ── */
  {
    id:"JW-018",cat:"Watch",product:"Patek Philippe Nautilus",metal:"SS",size:"—",wt:"148g",
    stones:null,cost:0,market:98000,status:"Reserved",
    loc:"Antwerp Safe · High-value vault",dmdx:"Not Listed",wo:null,img:"Watch",
    brand:"Patek Philippe",model:"Nautilus 5711/1A",ref:"5711/1A-010",movement:"Auto 26-330 S C",
    caseMat:"Stainless Steel",caseDia:"40mm",wr:"120m",condition:"Mint",boxPapers:"Full Set 2021",
    serial:"7265894",year:"2021",yearSource:"papers",
    caliber:"Cal. 26-330 S C",polishStatus:"Unpolished",
    boxPapersBreakdown:{ box:"yes",papers:"yes",warrantyCard:"yes" },
    watchPhotos:watchPhotoSet("Patek Philippe",["dial","caseback","caliber","crown","box","papers","warrantyCard","bracelet","extras"]),
    commercial:{
      floor:92000,ask:98000,
      marketRef:{ amount:95500,source:"WatchCharts · Q1-2026",capturedAt:"2026-04-01" },
    },
    authentication:{
      authenticatedBy:"MV + external",date:"2026-03-25",method:"external",
      outcome:"authentic",notes:"Verified through Patek Philippe certified service centre · Antwerp. All hallmarks + movement stamps correct.",
    },
    serviceHistory:[],
    watchOffers:[
      { id:"off-018-1",contact:"HNWI — pending ID",channel:"whatsapp",date:"2026-04-10",amount:95000,response:"countered",counterAmount:97500 },
    ],
    consignment:{
      type:"client-consigned-in",
      ownerContact:"M. Delacroix · Brussels",
      returnDate:"2026-06-30",
      splitPct:12,
    },
    dwellAlertDays:45,
    createdAt:"2026-03-22",updatedAt:"2026-04-12",
    events:[
      {date:"2026-03-22",type:"created",detail:"Received on consignment from M. Delacroix · 6-month memo",actor:"BL",ref:"CONSIGN-0118"},
      {date:"2026-03-25",type:"qc",detail:"External authentication via Patek service centre — authentic",actor:"MV"},
      {date:"2026-03-26",type:"location",detail:"Moved to Antwerp Safe · high-value vault",actor:"DP"},
      {date:"2026-04-12",type:"reserved",detail:"Reserved for HNWI (pending ID check) — deposit 10 €k held",value:"97.500 €",actor:"BL",ref:"DEP-0044"},
    ],
    locationHistory:[
      {loc:"Antwerp Safe · High-value vault",note:"On reservation hold",date:"2026-04-12"},
      {loc:"Antwerp Safe · High-value vault",note:"Vault V1 · high-value section",date:"2026-03-26"},
      {loc:"M. Delacroix · Brussels",note:"Consigned in — 6-month memo",date:"2026-03-22"},
    ],
    costBreakdown:{metal:0,stones:0,labor:0,services:0},
  },

  /* ── JW-019 ── Omega Speedmaster (With Client · try-on) ── */
  {
    id:"JW-019",cat:"Watch",product:"Omega Speedmaster Professional",metal:"SS",size:"—",wt:"138g",
    stones:null,cost:4200,market:5800,status:"With Client",
    loc:"With client · Mme Devreux · 72h viewing",dmdx:"Not Listed",wo:null,img:"Watch",
    brand:"Omega",model:"Speedmaster Professional Moonwatch",ref:"310.30.42.50.01.001",movement:"Manual 3861",
    caseMat:"Stainless Steel",caseDia:"42mm",wr:"50m",condition:"Excellent",boxPapers:"Box + Papers",
    serial:"92847621",year:"2023",yearSource:"papers",
    caliber:"Co-Axial Master Chrono Cal. 3861",polishStatus:"Unpolished",
    boxPapersBreakdown:{ box:"yes",papers:"yes",warrantyCard:"partial" },
    watchPhotos:watchPhotoSet("Omega",["dial","caseback","caliber","box","papers"]),
    commercial:{ floor:5400,ask:5800,marketRef:{ amount:5600,source:"Chrono24",capturedAt:"2026-04-05" } },
    authentication:{
      authenticatedBy:"MV",date:"2026-03-08",method:"visual",
      outcome:"authentic",notes:"Hesalite crystal correct, step dial consistent with 2023 production.",
    },
    serviceHistory:[],
    watchOffers:[
      { id:"off-019-1",contact:"Mme Devreux",channel:"in-person",date:"2026-04-14",amount:5500,response:"countered",counterAmount:5700,note:"Try-on at Antwerp HQ · 72h memo extended" },
    ],
    consignment:{ type:"owned" },
    dwellAlertDays:75,
    createdAt:"2026-03-05",updatedAt:"2026-04-14",
    events:[
      {date:"2026-03-05",type:"created",detail:"Purchased from Omega boutique Brussels — full set",actor:"BL"},
      {date:"2026-03-08",type:"qc",detail:"QC passed — hesalite + dial stamps consistent",actor:"MV"},
      {date:"2026-03-09",type:"location",detail:"Moved to Antwerp Display — case W4",actor:"DP"},
      {date:"2026-04-14",type:"transferred",detail:"Out with Mme Devreux · 72h try-on · return by 2026-04-17",actor:"BL",ref:"TRY-0021"},
    ],
    locationHistory:[
      {loc:"With client · Mme Devreux · 72h viewing",note:"Try-on · return by 2026-04-17",date:"2026-04-14"},
      {loc:"Antwerp Display",note:"Display case W4 · watch section",date:"2026-03-09"},
      {loc:"Antwerp Ateliers",note:"Intake QC",date:"2026-03-08"},
      {loc:"Omega Boutique Brussels",note:"Purchased",date:"2026-03-05"},
    ],
    costBreakdown:{metal:0,stones:0,labor:200,services:4000},
  },

  /* ── JW-016 ── Ruby Cluster Ring (In Production) ── */
  {
    id:"JW-016",cat:"Ring",product:"Ruby Cluster Cocktail Ring",metal:"18Y",size:"55",wt:"8.1g",
    stones:"1.80ct Burmese Ruby center + 16 diamond melee",cost:6400,market:9200,
    status:"In Production",loc:"Antwerp Ateliers",dmdx:"Pending",wo:"WO26-172",img:"Ring",
    createdAt:"2026-04-01",updatedAt:"2026-04-12",
    events:[
      {date:"2026-04-01",type:"created",detail:"WO26-172 opened — ruby cluster cocktail ring, Burmese origin",actor:"DP",ref:"WO26-172",refType:"wo"},
      {date:"2026-04-05",type:"location",detail:"Stones received at Antwerp Ateliers — bench 3",actor:"MV"},
      {date:"2026-04-08",type:"qc",detail:"Interim QC — wax model approved, stone layout confirmed",actor:"MV"},
      {date:"2026-04-12",type:"dmdx",detail:"Pre-listed on DMDX as Pending — available on completion",actor:"BL"},
    ],
    locationHistory:[
      {loc:"Antwerp Ateliers",note:"Bench 3 — stone setting in progress",date:"2026-04-05"},
      {loc:"Antwerp Ateliers",note:"Casting received — WO26-172",date:"2026-04-01"},
    ],
    costBreakdown:{metal:840,stones:4120,labor:1040,services:400},
  },
];

/* ─── Supabase mirror layer (kind='jewel' / 'watch' in stones table) ───
   Jewels + watches live in the universal stones table. New intakes +
   field edits inside JewelsStock fire-and-forget through these helpers
   so the next session in any browser sees them. The full JewelRecord
   round-trips through stones.data (jsonb).

   STATUS CONTRACT (2026-07-07): pass the RICH display status ("With Client",
   "In for Service", …) straight through. stoneToRow stamps it verbatim into
   data.uiStatus and normaliseStoneStatus picks the queryable CHECK bucket —
   one mapping home. The old local pre-map here handed stoneToRow the CODE, so
   uiStatus preserved "memo-out" instead of the real status and every reload
   rendered raw codes + merged On Memo/With Client irreversibly. */

export function mirrorJewelUpsert(
  j: JewelRecord,
  onError?: (err: unknown) => void,
  /** Fired ONLY after the server upsert is confirmed committed. The durable
      retry queue removes a parked piece here — never optimistically before the
      write lands — so a tab close mid-flush can't drop an unconfirmed piece. */
  onSuccess?: () => void,
): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { upsertStone } = await import("@/lib/supabase/stonesRepo");
      await upsertStone({
        ...j,
        kind: j.cat?.toLowerCase() === "watch" ? "watch" : "jewel",
        entity: "oj",
        costBasis: typeof j.cost === "number" ? j.cost : null,
        costCurrency: "EUR",
        listedPrice: typeof j.market === "number" ? j.market : null,
        listedCurrency: "EUR",
        brandTag: j.brand ?? "none",
      });
      onSuccess?.();
    } catch (err) {
      console.warn("[jewels-stock] mirror upsert failed", err);
      onError?.(err);
    }
  })();
}

export function mirrorJewelDelete(id: string, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { softDeleteStone } = await import("@/lib/supabase/stonesRepo");
      await softDeleteStone(id);
    } catch (err) {
      console.warn("[jewels-stock] mirror delete failed", err);
      onError?.(err);
    }
  })();
}

/* One-shot fetch for the hydrate-on-mount path in JewelsStock.
   Returns full JewelRecord objects (whatever was last stored in
   stones.data); seed pieces with no Supabase counterpart are left
   to the screen's seed import. */
export async function fetchJewelsFromSupabase(): Promise<JewelRecord[]> {
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return [];
    const { fetchStonesByKind } = await import("@/lib/supabase/stonesRepo");
    const { isStoneStorageCode, decodeJewelStatus } = await import("@/lib/supabase/stoneRowMap");
    const rows = await fetchStonesByKind(["jewel", "watch"]);
    /* rowToStone in stonesRepo spreads the full `data` jsonb back, so
       each row already has the JewelRecord shape. Trim to ones that
       look like JewelRecord (have a product field). Rows written before
       the status contract (2026-07-07) come back with a storage code as
       their status — decode those to the display vocabulary so no screen
       ever sees "avl-ins"/"memo-out" (With-client memo-outs recovered via
       the loc line). New writes carry data.uiStatus and skip this. */
    return rows
      .filter((s: { product?: unknown; id?: unknown }) => typeof s.product === "string" && typeof s.id === "string")
      .map((s: unknown) => {
        const rec = s as JewelRecord;
        /* `events` is required on JewelRecord and the detail pane filters it
           during render, but only product + id are validated above — a
           mirrored row without it would blank the section. */
        const withEvents = Array.isArray(rec.events) ? rec : { ...rec, events: [] };
        return isStoneStorageCode(withEvents.status)
          ? { ...withEvents, status: decodeJewelStatus(withEvents.status, withEvents.loc) }
          : withEvents;
      });
  } catch (err) {
    console.warn("[jewels-stock] fetch failed", err);
    return [];
  }
}

export function subscribeToJewelChanges(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  /* Lazy-load the subscribe helper; if Supabase isn't configured
     the subscribe call no-ops via the repo's try/catch chain. */
  let unsub: (() => void) | undefined;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { subscribeToStones } = await import("@/lib/supabase/stonesRepo");
      unsub = subscribeToStones(onChange);
    } catch {
      /* silent */
    }
  })();
  return () => { if (unsub) unsub(); };
}

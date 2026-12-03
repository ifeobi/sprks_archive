/* Workflow-anchored appointment seeds — 8 entries across the 5 kinds
   (Viewing · Fitting · Retail · Supplier · Sales).

   Real appointments persist via the DeskStore action path + a Supabase
   mirror (Phase 7 of briefs/appointments-workflow-anchored.md). This
   seed exists so a fresh dev environment shows realistic kind variety
   on first load without DB hydration. Wiped on first server-mirror
   hydrate. */

import type { AppointmentKind, AppointmentStatus, AppointmentSelfBookSource, RetailSubKind } from "@/ui/desk/DeskStore";

type Seed = {
  t: string;             /* time HH:MM */
  dur: string;
  d: string;             /* title */
  c: string;             /* callType */
  e: string | null;      /* entity */
  contact: string;
  company: string;
  agenda: string;
  prep: string[];
  history: string[];
  linkedDeal?: string;
  /* Workflow-anchored fields (Phase 1) */
  kind?: AppointmentKind;
  stoneIds?: string[];
  workOrderId?: string;
  documentId?: string;
  retailSubKind?: RetailSubKind;
  supplierIntent?: string;
  linkedInquiryId?: string;
  /* Self-bookings (Phase 7) */
  status?: AppointmentStatus;
  selfBookSource?: AppointmentSelfBookSource;
};

export const appts: Seed[] = [
  {
    /* OJ · sales meeting linked to an inquiry — earliest of the day */
    kind: "sales",
    t: "09:30",
    dur: "30 min",
    d: "Goldberg & Co — bracelet inquiry call",
    c: "Video call",
    e: "oj",
    contact: "Daniel Goldberg",
    company: "Goldberg & Co, London",
    agenda: "Talk through bracelet build — confirm budget, design direction, lead time.",
    prep: ["Pull Phase-1 sketches", "Have ballpark price ready"],
    history: ["First contact 2026-05-15 via WhatsApp", "Sent intro deck same day"],
    linkedInquiryId: "I-2401",
    linkedDeal: "I-2401 · ~42 K €",
  },
  {
    /* BR · stone viewing — flagship */
    kind: "viewing",
    t: "10:30",
    dur: "45 min",
    d: "Tatiana Volkov — RBC 2-3ct viewing",
    c: "In person",
    e: "br",
    contact: "Tatiana Volkov",
    company: "Volkov Jewellers, NYC",
    agenda: "Show round brilliants 2-3ct D-F VS or better — building a 5-stone bracelet.",
    prep: [
      "Pull cert PDFs for the 5 strongest matches",
      "Confirm RAP discount band 25-30%",
      "Print stone list",
    ],
    history: [
      "Bought RBC 1,52 D VS1 in Feb",
      "Last viewing 2026-03-18 — left interested in cushions",
    ],
    stoneIds: ["STN-RBC-201D", "STN-RBC-205E", "STN-RBC-218F", "STN-CU-152F", "STN-CU-187D"],
  },
  {
    /* OJ · atelier fitting */
    kind: "fitting",
    t: "11:15",
    dur: "30 min",
    d: "Maison Aurum — ring set fitting",
    c: "In person",
    e: "oj",
    contact: "Camille Aurum",
    company: "Maison Aurum (private client)",
    agenda: "Try-on set of three stacking rings — confirm size 54, check stone seats.",
    prep: ["Have ring sizer ready", "Bring loose CZ for comparison"],
    history: ["First fitting last week — size felt tight on middle finger"],
    workOrderId: "WO-308",
  },
  {
    /* OJ · supplier visit for findings — over lunch */
    kind: "supplier",
    t: "13:00",
    dur: "45 min",
    d: "Verra Findings — quarterly check",
    c: "In person",
    e: "oj",
    contact: "Marco Verra",
    company: "Verra Findings, Vicenza",
    agenda: "Walk through Q3 mounting samples + price update on platinum heads.",
    prep: ["Print current stock list", "Pull last invoice for comparison"],
    history: ["Supplier since 2023", "Last visit 2026-02-18"],
    supplierIntent: "Quarterly samples + platinum head price update. Bringing 12 prototype mountings.",
  },
  {
    /* GD · retail pickup */
    kind: "retail",
    retailSubKind: "pickup",
    t: "14:00",
    dur: "20 min",
    d: "Mme Lefèvre — repair pickup",
    c: "In person",
    e: "gd",
    contact: "Sophie Lefèvre",
    company: "Walk-in client",
    agenda: "Collect resized eternity band (PR-1187). Confirm clasp tension.",
    prep: ["Have piece in display tray", "Print collection receipt"],
    history: ["Dropped off 2026-05-12 for size adjustment 53 → 54"],
    documentId: "PR-1187",
  },
  {
    /* GD · retail drop-off */
    kind: "retail",
    retailSubKind: "drop-off",
    t: "15:00",
    dur: "30 min",
    d: "Dr. Petit — solitaire intake",
    c: "In person",
    e: "gd",
    contact: "Antoine Petit",
    company: "Walk-in client",
    agenda: "Take in solitaire ring for prong tightening + ultrasonic clean. Quote on-the-spot.",
    prep: ["Loupe", "Quote template handy"],
    history: ["New client — first visit"],
  },
  {
    /* BR · supplier visit */
    kind: "supplier",
    t: "16:00",
    dur: "60 min",
    d: "Kfir Diamonds — incoming parcel review",
    c: "In person",
    e: "br",
    contact: "Yossi Kfir",
    company: "Kfir Diamonds Ltd, Ramat Gan",
    agenda: "Review incoming parcel — 22 stones, mixed RBC + cushions, ~38ct total.",
    prep: ["Loupe + scale calibrated", "Empty consolidation row ready", "Block 60 min uninterrupted"],
    history: ["Last shipment 2026-04-09 — 18 stones, ~31ct, 3 declined"],
    supplierIntent: "22 stones approx 38ct (mostly RBC 1-2ct + 4 cushions). Will need cert match for 6 GIA-papered pieces.",
  },
  {
    /* BR · second stone viewing later in the day */
    kind: "viewing",
    t: "16:45",
    dur: "30 min",
    d: "Almazov — fancy yellow viewing",
    c: "In person",
    e: "br",
    contact: "Igor Almazov",
    company: "Almazov Private Office, Geneva",
    agenda: "Show 3 fancy intense yellow cushions 4-6ct.",
    prep: ["UV light", "Pull HRD certs"],
    history: ["Bought FIY 5,08 in Dec 2025"],
    stoneIds: ["STN-CU-FIY-501", "STN-CU-FIY-444", "STN-CU-FIY-612"],
  },
  {
    /* Pending self-booking from the portal — drives the
       AwaitingConfirmBand demo on Today view. Operator confirms /
       suggests other time / declines. */
    kind: "viewing",
    t: "11:00",
    dur: "30 min",
    d: "Rosenberg — viewing request",
    c: "In person",
    e: "br",
    contact: "Hadar Rosenberg",
    company: "Rosenberg & Sons, Antwerp",
    agenda: "Looking for round 0,8-1,2ct E/F VVS for an eternity band — six matched stones.",
    prep: [],
    history: ["First contact — found us via the portal"],
    status: "pending-confirmation",
    selfBookSource: {
      requestedAt: "2026-05-21T18:42:00Z",
      requestedVia: "portal",
      requestMessage: "Hi Ben — would love to come by tomorrow morning if you can squeeze me in. Looking to build a 6-stone eternity band.",
    },
  },
];

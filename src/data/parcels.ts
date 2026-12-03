/* Extracted verbatim from archive/sprks-board-v0.57.jsx. Will be replaced by live API data later. */
/* Phase A mock data. Phase B: replace with API endpoint. */
/* eslint-disable */

/* ─── Goods In/Out — paper trail type extension ───
   The canonical Parcel type lives in Parcels.tsx (local, with 20+ fields).
   This export provides the paper-trail overlay so non-UI code can
   reference the provenance flags without importing from a UI file.
   Phase B: merge with the full Parcel type when Parcels moves to a
   shared types file. */
export type ParcelDataFlags = {
  pendingOutOn?: string;     // doc this parcel is on as outbound draft
  pendingInOn?: string;      // pipeline-br.md — draft PI/PS/CI this parcel is expected on
  fromDoc?: string;          // doc this parcel came in on — paper trail anchor
  lockedByDraft?: boolean;   // locked from outside changes while on a draft
};

export const parcelsData = [
  { id: "DS23-C7FL", sieve: "+11", mm: "2.70–3.30", shape: "BR", qlty: "A++", make: "EX+", color: "DEF", clarity: "VS-VVS", cat: "Classic Melee", ct: 27.38, avail: 25.43, pcs: 1420, pctBuy: 423, pctSell: 523, totalVal: 26930, status: "ACTIVE",
    subs: [
      { id: ".1", rat: "+", sieve: "+11.00", mm: "270–275", pct: 38.0, size: "1/12", avgCost: 415, avgSell: 505, ct: 10.40, pcs: 540 },
      { id: ".2", rat: "+", sieve: "+11.25", mm: "275–280", pct: 22.0, size: "1/12", avgCost: 420, avgSell: 510, ct: 6.02, pcs: 312 },
      { id: ".3", rat: "++", sieve: "+11.50", mm: "280–285", pct: 14.0, size: "1/11", avgCost: 425, avgSell: 515, ct: 3.83, pcs: 199 },
      { id: ".4", rat: "++", sieve: "+11.75", mm: "285–290", pct: 10.0, size: "1/11", avgCost: 430, avgSell: 520, ct: 2.74, pcs: 142 },
      { id: ".5", rat: "++", sieve: "+12.00", mm: "290–295", pct: 8.0, size: "1/10", avgCost: 435, avgSell: 525, ct: 2.19, pcs: 114 },
      { id: ".6", rat: "+++", sieve: "+12.25", mm: "295–300", pct: 5.0, size: "1/10", avgCost: 445, avgSell: 535, ct: 1.37, pcs: 71 },
      { id: ".7", rat: "+++", sieve: "+12.50", mm: "300–305", pct: 3.0, size: "1/9", avgCost: 455, avgSell: 545, ct: 0.83, pcs: 42 },
    ],
    events: [
      { date: "11.10.25", type: "SELL", sieve: "+11.25", mm: "285–290", user: "Ben Auerbach", to: "Schneider & Kollegen", doc: "23SI-092", ct: -2.21, pcs: -55, pctSell: 473, total: 1039, bal: 25.43, comment: "rejection" },
      { date: "10.10.25", type: "BUY", sieve: "+12.50", mm: "300–305", user: "Asma Fateminezhad", to: "GemBoil", doc: "23CO-192", ct: 3.31, pcs: 83, pctBuy: 500, total: 1829, bal: 29.71 },
      { date: "09.10.25", type: "BOIL", user: "Asma Fateminezhad", to: "GemBoil", doc: "23CO-192", ct: -0.01, bal: 29.72, comment: "" },
      { date: "08.10.25", type: "CORRECTION", user: "Ben Auerbach", to: "Checked [Scale 3]", ct: 0.01, bal: 29.71, comment: "" },
      { date: "05.09.25", type: "CONSIGN RETURN", user: "Ben Auerbach", ct: null, bal: null },
    ],
  },
  { id: "DS26-QJB", sieve: "+6.5", mm: "1.70–2.70", shape: "BR", qlty: "B+", make: "VG+", color: "FGH", clarity: "VS/SI", cat: "Fine Melee", ct: 35.32, avail: 35.32, pcs: 882, pctBuy: 374, pctSell: null, totalVal: 13210, status: "ACTIVE",
    subs: [
      { id: ".1", rat: "+", sieve: "+6.50", mm: "170–200", pct: 42.5, size: "1/28", avgCost: 360, avgSell: null, ct: 15.01, pcs: 375 },
      { id: ".2", rat: "+", sieve: "+8.00", mm: "200–230", pct: 35.2, size: "1/22", avgCost: 380, avgSell: null, ct: 12.43, pcs: 311 },
      { id: ".3", rat: "++", sieve: "+9.50", mm: "230–270", pct: 22.3, size: "1/18", avgCost: 390, avgSell: null, ct: 7.88, pcs: 196 },
    ],
    events: [
      { date: "15.01.26", type: "BUY", user: "Ben Auerbach", to: "Kiran Shah (Surat)", doc: "PI26-006", ct: 35.32, pcs: 882, pctBuy: 374, total: 13210, bal: 35.32 },
    ],
  },
  { id: "DS25-4JK", sieve: "+11", mm: "2.70–3.30", shape: "BR", qlty: "A", make: "VG+", color: "FGH", clarity: "VS+", cat: "Classic Melee", ct: 101.23, avail: 101.23, pcs: 1105, pctBuy: 480, pctSell: 550, totalVal: 48590, status: "ACTIVE",
    subs: [
      { id: ".1", rat: "+", sieve: "+11.00", mm: "270–275", pct: 38.2, size: "1/12", avgCost: 470, avgSell: 540, ct: 38.67, pcs: 422 },
      { id: ".2", rat: "+", sieve: "+11.25", mm: "275–280", pct: 28.4, size: "1/12", avgCost: 475, avgSell: 545, ct: 28.75, pcs: 314 },
      { id: ".3", rat: "++", sieve: "+11.50", mm: "280–285", pct: 18.1, size: "1/11", avgCost: 490, avgSell: 560, ct: 18.32, pcs: 200 },
      { id: ".4", rat: "++", sieve: "+11.75", mm: "285–290", pct: 10.5, size: "1/11", avgCost: 495, avgSell: 565, ct: 10.63, pcs: 116 },
      { id: ".5", rat: "+++", sieve: "+12.00", mm: "290–300", pct: 4.8, size: "1/10", avgCost: 510, avgSell: 580, ct: 4.86, pcs: 53 },
    ],
    events: [
      { date: "22.08.25", type: "BUY", user: "Ben Auerbach", to: "Dilip Mehta (Mumbai)", doc: "PI-2025-054", ct: 101.23, pcs: 1105, pctBuy: 480, total: 48590, bal: 101.23 },
      { date: "25.08.25", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 5 sieves", ct: 0, bal: 101.23 },
    ],
  },
  { id: "DS25-PF5", sieve: "+11", mm: "2.70–3.30", shape: "BR", qlty: "A", make: "VG+", color: "F+", clarity: "VS+", cat: "Classic Melee", ct: 99.77, avail: 99.66, pcs: 1088, pctBuy: 500, pctSell: null, totalVal: 49885, status: "ACTIVE",
    subs: [
      { id: ".1", rat: "+", sieve: "+11.00 / -12.00", mm: "2.70–2.90", pct: 82.3, size: "1/28", avgCost: 500, avgSell: null, ct: 82.11, pcs: 896 },
      { id: ".2", rat: "+", sieve: "+12.00 / -13.00", mm: "2.90–3.10", pct: 5.2, size: "1/20", avgCost: 500, avgSell: null, ct: 5.22, pcs: 57 },
      { id: ".3", rat: "+", sieve: "+13.00 / -14.00", mm: "3.10–3.30", pct: 12.4, size: "1/16", avgCost: 500, avgSell: null, ct: 12.33, pcs: 135 },
    ],
    events: [
      { date: "10.09.25", type: "BUY", user: "Ben Auerbach", to: "Bhatt Diamond Ind. (Surat)", doc: "PI-2025-062", ct: 99.77, pcs: 1088, pctBuy: 500, total: 49885, bal: 99.77 },
      { date: "12.09.25", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 3 sieves", ct: 0, bal: 99.77 },
      { date: "13.09.25", type: "BOIL", user: "Asma Fateminezhad", to: "Acid boil cleaning", ct: -0.11, bal: 99.66, comment: "standard cleaning loss" },
    ],
  },
  { id: "DS24-MK8", sieve: "+7", mm: "1.25–1.70", shape: "BR", qlty: "B-", make: "G+", color: "FGHI", clarity: "SI", cat: "Stars", ct: 18.44, avail: 12.60, pcs: 1520, pctBuy: 210, pctSell: 280, totalVal: 3872, status: "ACTIVE",
    subs: [
      { id: ".1", rat: "+", sieve: "+7.00", mm: "125–140", pct: 55.2, size: "1/60", avgCost: 200, avgSell: 270, ct: 10.18, pcs: 840 },
      { id: ".2", rat: "+", sieve: "+7.50", mm: "140–155", pct: 31.8, size: "1/50", avgCost: 215, avgSell: 285, ct: 5.86, pcs: 484 },
      { id: ".3", rat: "++", sieve: "+8.00", mm: "155–170", pct: 13.0, size: "1/42", avgCost: 230, avgSell: 300, ct: 2.40, pcs: 196 },
    ],
    events: [
      { date: "14.03.24", type: "BUY", user: "Ben Auerbach", to: "Patel & Sons (Mumbai)", doc: "PI-2024-019", ct: 18.44, pcs: 1520, pctBuy: 210, total: 3872, bal: 18.44 },
      { date: "18.03.24", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 3 sieves", ct: 0, bal: 18.44 },
      { date: "05.06.24", type: "SELL", sieve: "+7.00", mm: "125–140", user: "Ben Auerbach", to: "Jewel Craft (Bangkok)", doc: "24SI-031", ct: -5.84, pcs: -480, pctSell: 275, total: 1606, bal: 12.60, comment: "" },
    ],
  },
  { id: "DS23-R2N", sieve: "+14", mm: "3.30–3.75", shape: "BR", qlty: "A", make: "EX", color: "DEF", clarity: "VVS", cat: "Large Melee", ct: 8.91, avail: 0, pcs: 112, pctBuy: 890, pctSell: 1050, totalVal: 7930, status: "ON MEMO",
    subs: [
      { id: ".1", rat: "++", sieve: "+14.00", mm: "330–345", pct: 58.0, size: "1/8", avgCost: 880, avgSell: 1040, ct: 5.17, pcs: 65 },
      { id: ".2", rat: "+++", sieve: "+14.50", mm: "345–375", pct: 42.0, size: "1/7", avgCost: 905, avgSell: 1065, ct: 3.74, pcs: 47 },
    ],
    events: [
      { date: "20.11.23", type: "BUY", user: "Ben Auerbach", to: "De Haan Diamonds (Antwerp)", doc: "PI-2023-088", ct: 8.91, pcs: 112, pctBuy: 890, total: 7930, bal: 8.91 },
      { date: "22.11.23", type: "SORT", user: "Dima Tsymbaliuk", to: "Sorted into 2 sieves", ct: 0, bal: 8.91 },
      { date: "10.03.26", type: "MEMO OUT", user: "Ben Auerbach", to: "Tatiana Volkov (Moscow)", doc: "CO26-018", ct: -8.91, pcs: -112, bal: 0, comment: "return by 10.04.26" },
    ],
  },
  /* ── Completed parcels — for status testing ── */
  { id: "DS24-V3LS", sieve: "+11", mm: "2.70–3.30", shape: "BR", qlty: "A+", make: "EX", color: "DEF", clarity: "VVS-VS", cat: "Classic Melee", ct: 12.50, avail: 0, pcs: 0, pctBuy: 620, pctSell: 745, totalVal: 9313, status: "SOLD",
    subs: [
      { id: ".1", rat: "++", sieve: "+11.00", mm: "270–280", pct: 60.0, size: "1/12", avgCost: 610, avgSell: 735, ct: 7.50, pcs: 150 },
      { id: ".2", rat: "+++", sieve: "+11.50", mm: "280–300", pct: 40.0, size: "1/11", avgCost: 635, avgSell: 760, ct: 5.00, pcs: 100 },
    ],
    events: [
      { date: "08.06.24", type: "BUY", user: "Ben Auerbach", to: "Kiran Shah (Surat)", doc: "PI-2024-037", ct: 12.50, pcs: 250, pctBuy: 620, total: 7750, bal: 12.50 },
      { date: "10.06.24", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 2 sieves", ct: 0, bal: 12.50 },
      { date: "12.06.24", type: "BOIL", user: "Asma Fateminezhad", to: "Acid boil cleaning", ct: -0.02, bal: 12.48, comment: "" },
      { date: "18.07.24", type: "SELL", user: "Ben Auerbach", to: "Goldschmidt & Fils (Geneva)", doc: "24SI-048", ct: -12.50, pcs: -250, pctSell: 745, total: 9313, bal: 0, comment: "full parcel sale" },
    ],
  },
  { id: "DS22-K1AR", sieve: "+9.5", mm: "2.30–2.70", shape: "BR", qlty: "B", make: "VG", color: "GHI", clarity: "SI/VS", cat: "Classic Melee", ct: 45.00, avail: 0, pcs: 0, pctBuy: 340, pctSell: 420, totalVal: 15300, status: "ARCHIVED",
    subs: [
      { id: ".1", rat: "+", sieve: "+9.50", mm: "230–245", pct: 52.0, size: "1/16", avgCost: 330, avgSell: 410, ct: 23.40, pcs: 468 },
      { id: ".2", rat: "+", sieve: "+10.00", mm: "245–260", pct: 33.0, size: "1/14", avgCost: 345, avgSell: 425, ct: 14.85, pcs: 297 },
      { id: ".3", rat: "++", sieve: "+10.50", mm: "260–270", pct: 15.0, size: "1/12", avgCost: 365, avgSell: 445, ct: 6.75, pcs: 135 },
    ],
    events: [
      { date: "14.02.22", type: "BUY", user: "Ben Auerbach", to: "Dilip Mehta (Mumbai)", doc: "PI-2022-008", ct: 45.00, pcs: 900, pctBuy: 340, total: 15300, bal: 45.00 },
      { date: "16.02.22", type: "SORT", user: "Dima Tsymbaliuk", to: "Sorted into 3 sieves", ct: 0, bal: 45.00 },
      { date: "12.04.22", type: "SELL", sieve: "+9.50", user: "Ben Auerbach", to: "Jewel Craft (Bangkok)", doc: "22SI-019", ct: -18.00, pcs: -360, pctSell: 410, total: 7380, bal: 27.00 },
      { date: "28.06.22", type: "SELL", sieve: "+10.00", user: "Ben Auerbach", to: "Schneider & Kollegen", doc: "22SI-034", ct: -14.85, pcs: -297, pctSell: 425, total: 6311, bal: 12.15 },
      { date: "15.09.22", type: "SELL", sieve: "+10.50", user: "Ben Auerbach", to: "Goldschmidt & Fils (Geneva)", doc: "22SI-051", ct: -12.15, pcs: -243, pctSell: 445, total: 5407, bal: 0, comment: "final sale, parcel closed" },
    ],
  },

  /* ════════════════════════════════════════════════════════════════════
     LAB-GROWN PARCELS — 4 parcels
     IGI-graded, mostly CVD with some HPHT, lab melee dramatically cheaper
     than natural ($28-145/ct vs $200-890/ct natural). Pricing model is
     $/ct (same as natural parcels — parcels have always been ppc-priced).
     ════════════════════════════════════════════════════════════════════ */
  { id: "LG26-MEL1", sieve: "+6.5", mm: "1.70–2.70", shape: "BR", qlty: "A+", make: "EX+", color: "DEF", clarity: "VS+", cat: "Fine Melee", ct: 18.50, avail: 18.50, pcs: 920, pctBuy: 58, pctSell: 88, totalVal: 1073, status: "ACTIVE", synthetic: true, growthMethod: "Mixed",
    subs: [
      { id: ".1", rat: "+", sieve: "+6.50", mm: "170–200", pct: 38.4, size: "1/28", avgCost: 54, avgSell: 84, ct: 7.10, pcs: 354 },
      { id: ".2", rat: "+", sieve: "+8.00", mm: "200–230", pct: 32.6, size: "1/22", avgCost: 58, avgSell: 88, ct: 6.03, pcs: 300 },
      { id: ".3", rat: "++", sieve: "+9.50", mm: "230–270", pct: 29.0, size: "1/18", avgCost: 62, avgSell: 92, ct: 5.37, pcs: 266 },
    ],
    events: [
      { date: "20.02.26", type: "BUY", user: "Ben Auerbach", to: "Avantika Lab Diamonds (Mumbai)", doc: "PI-2026-013", ct: 18.50, pcs: 920, pctBuy: 58, total: 1073, bal: 18.50, comment: "mixed HPHT+CVD melee" },
      { date: "22.02.26", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 3 sieves", ct: 0, bal: 18.50 },
    ],
  },
  { id: "LG26-MEL2", sieve: "+11", mm: "2.70–3.30", shape: "BR", qlty: "A+", make: "VG+", color: "FGH", clarity: "VS", cat: "Classic Melee", ct: 42.00, avail: 42.00, pcs: 1210, pctBuy: 85, pctSell: 125, totalVal: 3570, status: "ACTIVE", synthetic: true, growthMethod: "CVD",
    subs: [
      { id: ".1", rat: "+", sieve: "+11.00", mm: "270–280", pct: 42.5, size: "1/12", avgCost: 82, avgSell: 122, ct: 17.85, pcs: 514 },
      { id: ".2", rat: "+", sieve: "+11.50", mm: "280–290", pct: 31.2, size: "1/12", avgCost: 85, avgSell: 125, ct: 13.10, pcs: 378 },
      { id: ".3", rat: "++", sieve: "+12.00", mm: "290–300", pct: 18.4, size: "1/11", avgCost: 88, avgSell: 128, ct: 7.73, pcs: 222 },
      { id: ".4", rat: "++", sieve: "+12.50", mm: "300–305", pct: 7.9, size: "1/11", avgCost: 92, avgSell: 132, ct: 3.32, pcs: 96 },
    ],
    events: [
      { date: "05.03.26", type: "BUY", user: "Ben Auerbach", to: "CVD Diamond Corp (Surat)", doc: "PI-2026-020", ct: 42.00, pcs: 1210, pctBuy: 85, total: 3570, bal: 42.00, comment: "100% CVD-grown, IGI batch certs" },
      { date: "08.03.26", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 4 sieves", ct: 0, bal: 42.00 },
    ],
  },
  { id: "LG26-STR1", sieve: "+5", mm: "1.25–1.70", shape: "BR", qlty: "B+", make: "G+", color: "GHIJ", clarity: "SI", cat: "Stars", ct: 12.50, avail: 12.50, pcs: 1860, pctBuy: 28, pctSell: 42, totalVal: 350, status: "ACTIVE", synthetic: true, growthMethod: "HPHT",
    subs: [
      { id: ".1", rat: "+", sieve: "+5.00", mm: "125–140", pct: 58.0, size: "1/60", avgCost: 26, avgSell: 40, ct: 7.25, pcs: 1079 },
      { id: ".2", rat: "+", sieve: "+5.50", mm: "140–155", pct: 30.4, size: "1/50", avgCost: 28, avgSell: 42, ct: 3.80, pcs: 565 },
      { id: ".3", rat: "++", sieve: "+6.00", mm: "155–170", pct: 11.6, size: "1/42", avgCost: 32, avgSell: 46, ct: 1.45, pcs: 216 },
    ],
    events: [
      { date: "12.03.26", type: "BUY", user: "Ben Auerbach", to: "Lab Grown Diamonds Direct (Surat)", doc: "PI-2026-024", ct: 12.50, pcs: 1860, pctBuy: 28, total: 350, bal: 12.50, comment: "HPHT stars for OJ pavé production" },
      { date: "14.03.26", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 3 sieves", ct: 0, bal: 12.50 },
    ],
  },
  { id: "LG25-LMEL", sieve: "+14", mm: "3.30–3.75", shape: "BR", qlty: "A++", make: "EX", color: "DEF", clarity: "VVS", cat: "Large Melee", ct: 6.20, avail: 4.78, pcs: 78, pctBuy: 145, pctSell: 195, totalVal: 899, status: "ACTIVE", synthetic: true, growthMethod: "CVD",
    subs: [
      { id: ".1", rat: "++", sieve: "+14.00", mm: "330–345", pct: 56.0, size: "1/8", avgCost: 142, avgSell: 192, ct: 3.47, pcs: 44 },
      { id: ".2", rat: "+++", sieve: "+14.50", mm: "345–375", pct: 44.0, size: "1/7", avgCost: 148, avgSell: 198, ct: 2.73, pcs: 34 },
    ],
    events: [
      { date: "18.11.25", type: "BUY", user: "Ben Auerbach", to: "Pure Grown Diamonds (Mumbai)", doc: "PI-2025-088", ct: 6.20, pcs: 78, pctBuy: 145, total: 899, bal: 6.20, comment: "Top-quality CVD large melee" },
      { date: "20.11.25", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 2 sieves", ct: 0, bal: 6.20 },
      { date: "12.03.26", type: "SELL", sieve: "+14.00", user: "Ben Auerbach", to: "Maison Delcroix (Paris)", doc: "26SI-038", ct: -1.42, pcs: -18, pctSell: 195, total: 277, bal: 4.78, comment: "for tennis bracelet production" },
    ],
  },
  /* ─── SampleJewelryCo parcels (entity:"oj") — lean, EUR. Distinct OJP- ids that
     can never collide with a BR parcel id. One lab, one natural. ─── */
  { id: "OJP-MEL01", entity: "oj", sieve: "+6.5", mm: "1.70–2.70", shape: "BR", qlty: "A+", make: "EX+", color: "DEF", clarity: "VS+", cat: "Fine Melee", ct: 14.20, avail: 14.20, pcs: 710, pctBuy: 60, pctSell: 92, totalVal: 852, status: "ACTIVE", synthetic: true, growthMethod: "CVD",
    subs: [
      { id: ".1", rat: "+", sieve: "+6.50", mm: "170–200", pct: 52.0, size: "1/28", avgCost: 58, avgSell: 90, ct: 7.38, pcs: 369 },
      { id: ".2", rat: "++", sieve: "+8.00", mm: "200–230", pct: 48.0, size: "1/22", avgCost: 62, avgSell: 94, ct: 6.82, pcs: 341 },
    ],
    events: [
      { date: "14.03.26", type: "BUY", user: "Ben Auerbach", to: "Lab Diamonds Direct (Antwerp)", doc: "OJ-PI-2026-015", ct: 14.20, pcs: 710, pctBuy: 60, total: 852, bal: 14.20, comment: "CVD melee for bench stock" },
      { date: "16.03.26", type: "SORT", user: "Asma Fateminezhad", to: "Sorted into 2 sieves", ct: 0, bal: 14.20 },
    ],
  },
  { id: "OJP-MEL02", entity: "oj", sieve: "+11", mm: "2.70–3.30", shape: "BR", qlty: "A++", make: "EX+", color: "EFG", clarity: "VS-VVS", cat: "Classic Melee", ct: 19.60, avail: 19.60, pcs: 980, pctBuy: 410, pctSell: 510, totalVal: 8036, status: "ACTIVE",
    subs: [
      { id: ".1", rat: "+", sieve: "+11.00", mm: "270–290", pct: 55.0, size: "1/12", avgCost: 405, avgSell: 505, ct: 10.78, pcs: 540 },
      { id: ".2", rat: "++", sieve: "+11.50", mm: "290–310", pct: 45.0, size: "1/11", avgCost: 418, avgSell: 518, ct: 8.82, pcs: 440 },
    ],
    events: [
      { date: "08.04.26", type: "BUY", user: "Ben Auerbach", to: "Antwerp Diamond Brokers", doc: "OJ-PI-2026-022", ct: 19.60, pcs: 980, pctBuy: 410, total: 8036, bal: 19.60, comment: "natural classic melee for pavé" },
    ],
  },
];

/* ─── Entity scoping ───
   parcelsData holds every entity's parcels in one array. Legacy BR rows have
   no `entity` field — coalesce a missing value to "br". Any consumer that
   ENUMERATES "this entity's parcels" must route through here; reading the raw
   array unfiltered now mixes SampleJewelryCo (entity:"oj") parcels into a BR
   surface. (Lookups by a specific id should still read the raw array — they
   only resolve the id asked for.) */
export function parcelsForEntity<T extends { entity?: string }>(
  rows: readonly T[],
  entity: "br" | "oj" | "gd",
): T[] {
  return rows.filter((p) => (p.entity ?? "br") === entity);
}

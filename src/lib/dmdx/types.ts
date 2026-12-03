/* ═══ DMDX Client API — shared types ═══
   Mirrors the v2.0 DMDX Client API (https://client.dmdx.net) for the
   slices SPRKS consumes today: lab certificate retrieval + Rapaport
   weekly price. Deliberately narrow — extend as we wire more endpoints
   (feed search, metals, FX, AWDC diamond-office rate). */

/** Labs DMDX serves a certificate PDF for (matches the API's CertLab enum). */
export type DmdxCertLab = "gia" | "igi" | "hrd";

/** Structured grading block DMDX returns inside the cert response
 *  (added ~2026-06-19). Lab-agnostic — identical keys for GIA/IGI/HRD,
 *  verified live for all three. Lets us skip the cert-PDF download + vision
 *  OCR. NOTE: `color` is an object (not a string), `measurements.height` is
 *  the stone's depth in mm, and growth method (HPHT/CVD) is stated in
 *  `comments` prose rather than a structured field. Does NOT include laser
 *  inscriptions or crown/pavilion angles. */
export type DmdxCertData = {
  carat?: number;
  clarity?: string;
  color?: DmdxColorInfo;
  cut?: string;
  culet?: string;
  depthPct?: number;
  fluorescence?: { intensity?: string; color?: string | null };
  girdle?: string;
  measurements?: { length?: number; width?: number; height?: number };
  polish?: string;
  symmetry?: string;
  shape?: string;
  tablePct?: number;
  plot?: { hasPlot?: boolean; url?: string };
  keyToSymbols?: unknown[];
  comments?: string;
};

/** GET /v2/api/certificates/{lab}/{number} → presigned PDF link +
 *  (since ~2026-06-19) a structured `data` grading block. */
export type DmdxCertificate = {
  lab: DmdxCertLab;
  number: string;
  /** Temporary presigned download URL to the cert PDF (valid ~30 min). */
  url: string;
  /** ISO 8601 expiry of `url`. */
  expiresAt?: string;
  /** Structured grading fields — present on current certs, may be absent on
   *  older ones. Mapped straight to CertLookupFields in certLookup.ts. */
  data?: DmdxCertData;
};

/** Shapes Rapaport actually publishes a price list for. */
export type DmdxRapShape = "round" | "pear";

/** POST /v2/api/diamonds/weekly-price → single-stone Rapaport price.
 *  `caratPrice` is USD per carat; FL clarity resolves to IF upstream. */
export type DmdxWeeklyPrice = {
  date: string; // Friday the list was published (YYYY-MM-DD)
  shape: DmdxRapShape;
  color: string;
  clarity: string;
  sizeMin: number;
  sizeMax: number;
  caratPrice: number;
};

/** One weekly Rapaport data point in a price-history series.
 *  `date` is the Friday the list was published; `caratPrice` is USD per
 *  carat for the [sizeMin, sizeMax] weight bucket. */
export type DmdxWeeklyPriceHistoryPoint = {
  date: string; // Friday the list was published (YYYY-MM-DD)
  sizeMin: number;
  sizeMax: number;
  caratPrice: number;
};

/** POST /v2/api/diamonds/weekly-price/history → weekly Rapaport series for
 *  one shape/size/color/clarity. `history` is chronological (oldest first).
 *  Verified live 2026-07-10: depth is spec-dependent (~57 weeks back to
 *  2024-05 for round 1ct D VS1), NOT the full 520 — `limit` (max 520) only
 *  caps the return, and `hasMore` is true when older points were truncated. */
export type DmdxWeeklyPriceHistory = {
  shape: DmdxRapShape;
  size: number;
  color: string;
  clarity: string;
  hasMore: boolean;
  history: DmdxWeeklyPriceHistoryPoint[];
};

/** GET /v2/api/rates/awdc → AWDC official diamond-office rates.
 *  `rates` maps a quote-currency code to its value per 1 EUR (e.g.
 *  { USD: 1.0872 } = 1 EUR = 1.0872 USD). Updated daily; distinct from
 *  the live market pair (exchange-rate). */
export type DmdxAwdcRates = {
  rates: Record<string, number>;
  baseCurrency: string; // "EUR"
  fetchedAt?: string;
};

/** POST /v2/api/rates/exchange-rate → one live market pair.
 *  `rate` is quote per 1 base, e.g. codes "EURUSD" → rate 1.0872. */
export type DmdxExchangeRatePair = {
  codes: string;
  base: string;
  quote: string;
  rate: number;
  updatedAt?: string;
};

/** Precious-metal codes DMDX quotes. */
export type DmdxMetalCode = "XAU" | "XAG" | "XPT" | "XPD";

/** One metal's price (GET /v2/api/metals/prices, POST /v2/api/metals/price). */
export type DmdxMetalPrice = {
  metal: DmdxMetalCode;
  title?: string;
  symbol?: string;
  unit?: string; // weight-unit title, e.g. "gram"
  quote?: string; // currency code
  bid?: number;
  ask?: number;
  mid?: number;
};

/* ─── Diamond feed (POST /v2/api/diamonds, GET /v2/api/diamonds/{id}) ─── */

export type DmdxColorInfo = {
  colorType?: string; // "White" | "Fancy"
  color?: string; // white grade, e.g. "K"
  colorIntensity?: string;
  fancyColor?: string;
  fancyColorOvertone?: string;
  secondaryFancyColor?: string;
};

export type DmdxDiamondPrice = {
  totalPrice?: number; // final price, markup applied
  listingPrice?: number; // before markup
  discount?: number;
  pricePerCarat?: number; // listing price per carat (honest per-ct)
  totalPriceInUSD?: number;
};

export type DmdxDiamondMedia = { type: "V360" | "Video"; url: string };

export type DmdxGradingReport = {
  lab?: string;
  certificateNumber?: string;
  certificateURL?: string[] | null;
};

export type DmdxDiamond = {
  listingId: string;
  carat?: number;
  shape?: string;
  clarity?: string;
  color?: DmdxColorInfo;
  cut?: string;
  polish?: string;
  symmetry?: string;
  fluorescence?: { intensity?: string; color?: string };
  price?: DmdxDiamondPrice;
  measurements?: { length?: number; width?: number; height?: number };
  depthPct?: number;
  tablePct?: number;
  eyeClean?: string;
  gradingReport?: DmdxGradingReport;
  diamondMedia?: DmdxDiamondMedia[];
};

export type DmdxColorsFilter =
  | { type: "White"; colorMin?: string; colorMax?: string }
  | { type: "Fancy"; fancyColors?: string[] };

/** Body for POST /v2/api/diamonds. Enum fields kept as string — the API
 *  validates them server-side. */
export type DmdxDiamondSearchBody = {
  pagination: { pageNr: number; pageSz: number };
  colors: DmdxColorsFilter;
  priceTotalMin?: number;
  priceTotalMax?: number;
  sizeMin?: number;
  sizeMax?: number;
  shapes?: string[];
  clarityMin?: string;
  clarityMax?: string;
  cutMin?: string;
  cutMax?: string;
  polishMin?: string;
  polishMax?: string;
  symmetryMin?: string;
  symmetryMax?: string;
  labs?: string[];
  fluorescenceIntensities?: string[];
  noBGM?: boolean;
  sortBy?: string;
  sortDir?: "asc" | "desc";
};

export type DmdxDiamondSearchResult = {
  data: DmdxDiamond[];
  pagination?: {
    totalRecordsFound?: number;
    pageNumber?: number;
    pageSize?: number;
  };
  currency?: { shortTitle?: string; symbol?: string; rate?: number };
};

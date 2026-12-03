/* ═══ Books registry — the ONE source of truth for the Books door's tabs
   (2026-07-02 simplicity pass, review-gate altitude fix).

   Everything that needs to know "which nav ids belong to Books, what is each
   tab called, which entity carries it" derives from BOOKS_TABS below:
   - Books.tsx (the host): tab strip + per-entity validation.
   - page.tsx: isBooksNavId(active) routes the door + every legacy ledger id.
   - Sidebar.tsx: legacy-id → books-row active-highlight aliases.
   - spotlight/searchIndex.ts: search entries per tab (long labels).
   - nav.ts findLabelById: breadcrumb labels for the legacy ids.
   - nav-signals-contract.test.ts: the collapsed-ids allowlist.

   Adding/renaming/moving a tab is ONE edit here — nothing else to remember.
   Zero imports on purpose: this module must stay cycle-free (it is consumed
   by nav.ts, chrome components, the app router, and tests alike). */

export type BooksEntity = "br" | "oj";
export type BooksTab =
  | "bank"
  | "cash"
  | "crypto"
  | "gold"
  | "journal"
  | "recon"
  | "reports"
  | "atelier"
  | "official"
  | "equip";

export type BooksTabDef = {
  id: BooksTab;
  /** Short tab-strip label ("Bank") — the host title carries the context. */
  label: string;
  /** Long standalone label ("Bank Ledger") — Spotlight, breadcrumbs. */
  searchLabel: string;
  /** Icon key (house icon set) — Spotlight rows. */
  icon: string;
  /** Which entities carry this tab (gold is OJ-only). */
  entities: readonly BooksEntity[];
};

export const BOOKS_ENTITIES: readonly BooksEntity[] = ["br", "oj"];

/* Tab order mirrors the old sidebar leaf order per entity. */
export const BOOKS_TABS: readonly BooksTabDef[] = [
  { id: "bank", label: "Bank", searchLabel: "Bank Ledger", icon: "bank", entities: ["br", "oj"] },
  { id: "cash", label: "Cash", searchLabel: "Cash Ledger", icon: "cash", entities: ["br", "oj"] },
  { id: "crypto", label: "Crypto", searchLabel: "Crypto Wallet", icon: "crypto", entities: ["br", "oj"] },
  { id: "gold", label: "Gold", searchLabel: "Gold Accounts", icon: "gold", entities: ["oj"] },
  { id: "journal", label: "Journal", searchLabel: "Journal", icon: "journal", entities: ["br", "oj"] },
  { id: "recon", label: "Reconciliation", searchLabel: "Reconciliation", icon: "recon", entities: ["br", "oj"] },
  { id: "reports", label: "Statements", searchLabel: "Statements", icon: "reports", entities: ["br", "oj"] },
  /* Atelier book — read-only mirror of Dima's AntwerpAteliers.xlsb person
     accounts (money € + gold g), all ~108 people. OJ-ONLY (the atelier books
     at OJ under brand AA). Internal surface: Books.tsx hides this tab unless the
     operator is in internal (red) mode, matching the mirror-balance gating. */
  { id: "atelier", label: "Atelier book", searchLabel: "Atelier book", icon: "reports", entities: ["oj"] },
  /* Official stock book — read-only archive of the "SampleJewelryCo Stock" Google
     Sheet's STOCK tabs (gold / diamonds / alloys / materials …), snapshot
     2026-07-18. OJ-ONLY. Unlike the atelier tab this is normal OJ-operator
     visibility (house data, not client-private) — no extra Ben+Dima gate; the
     RLS on legacy_book_entries requires an OJ operator (fail-closed for non-OJ). */
  { id: "official", label: "Stock book", searchLabel: "Official stock book", icon: "reports", entities: ["oj"] },
  /* Equipment — the asset register (machines / instruments / safe). BR-ONLY in
     Books (OJ carries Equipment under its Supplies group instead). Ben 2026-07-04:
     BR's grading kit is used a few times a year, so it belongs in the accounting
     door as a fixed-asset register, not a primary nav row. Keeps the `br-equip`
     id, so old deep-links / Spotlight / seen-sets keep resolving. */
  { id: "equip", label: "Equipment", searchLabel: "Equipment register", icon: "equipment", entities: ["br"] },
];

/** The tab the door opens on. insights.ts + DraftCard key their "what's on
    screen when landing on br-books/oj-books" behavior off this. */
export const DEFAULT_BOOKS_TAB: BooksTab = "bank";

/** The tabs one entity actually carries, in strip order. */
export function booksTabsFor(entity: BooksEntity): BooksTabDef[] {
  return BOOKS_TABS.filter((t) => t.entities.includes(entity));
}

/** Every nav id the Books door answers to: the door ids (br-books/oj-books)
    plus each entity's legacy per-ledger ids (br-bank … oj-reports). */
export const BOOKS_NAV_IDS: ReadonlySet<string> = new Set(
  BOOKS_ENTITIES.flatMap((e) => [
    `${e}-books`,
    ...booksTabsFor(e).map((t) => `${e}-${t.id}`),
  ]),
);

export function isBooksNavId(id: string): boolean {
  return BOOKS_NAV_IDS.has(id);
}

/** Legacy ledger id → its Books door id, for the sidebar active-highlight
    (br-cash → br-books). Door ids themselves are not aliased. */
export const BOOKS_ACTIVE_ALIASES: Readonly<Record<string, string>> =
  Object.fromEntries(
    BOOKS_ENTITIES.flatMap((e) =>
      booksTabsFor(e).map((t) => [`${e}-${t.id}`, `${e}-books`]),
    ),
  );

/** The legacy per-ledger ids only (no door ids) — the contract-test allowlist
    (ids that stay live as deep-links/seen-set keys but are no longer leaves). */
export const BOOKS_LEGACY_LEDGER_IDS: readonly string[] = BOOKS_ENTITIES.flatMap(
  (e) => booksTabsFor(e).map((t) => `${e}-${t.id}`),
);

/** Breadcrumb label for a Books nav id ("BR · Books · Bank"), or null when the
    id isn't a Books id. Door ids label as "BR · Books". */
export function booksLabelFor(id: string): string | null {
  for (const e of BOOKS_ENTITIES) {
    if (id === `${e}-books`) return `${e.toUpperCase()} · Books`;
    for (const t of booksTabsFor(e)) {
      if (id === `${e}-${t.id}`) return `${e.toUpperCase()} · Books · ${t.label}`;
    }
  }
  return null;
}

"use client";

/* ═══ AccountingStore — persistent mutable state for all Accounting screens ═══
   Owns: bank transactions, cash transactions, crypto transactions, journal
   entries, reconciliation items, period close checklists.

   Initialized from seed data in /data/accounting.ts on first mount.
   Persists every mutation to localStorage so data survives page refresh.
   Cross-tab sync via BroadcastChannel keeps two tabs consistent.

   Usage:
     const { bankTxns, addBankTxn, transfer, ... } = useAccounting();

   Migration to API:
     When Ife's NestJS backend arrives, this provider gets replaced by
     API hooks in src/logic/hooks/ — component code doesn't change because
     the interface (useAccounting) stays the same.
*/

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";

import {
  bankTransactions as seedBankTxns,
  cashTransactions as seedCashTxns,
  cryptoTransactions as seedCryptoTxns,
  journalEntries as seedJournalEntries,
  reconciliationQueue as seedReconItems,
  periodCloses as seedPeriodCloses,
  type BankTransaction,
  type CashTransaction,
  type CryptoTransaction,
  type JournalEntry,
  type ReconciliationItem,
  type PeriodClose,
  type AcctEntity,
  type CurrencyCode,
  type TxnStatus,
  getRate,
  fmtAcct,
} from "@/data/accounting";
import { pushActivity } from "@/data/activity-log";

/* Legacy-table mirror — DISABLED 2026-05-17 (audit fixes 8).
 *
 * This used to fire-and-forget upserts to the legacy bank_transactions /
 * cash_transactions / crypto_transactions / journal_entries tables on
 * every mutation. Phase 6 read-swap moved all consumers to the universal
 * accounting_entries table (via useAccountingEntries + createEntryPair),
 * so the legacy tables are no longer the source of truth — they were
 * being written but never read.
 *
 * Keeping the mirror running meant:
 *  - Two writes per mutation (latency + cost)
 *  - Two error surfaces that could silently desync
 *  - A drift detector that had to be tuned to ignore intentional drift
 *
 * Disabling it means:
 *  - Writes go ONLY through createEntryPair → accounting_entries
 *  - Legacy tables stay frozen at zero rows (post-migration baseline)
 *  - In-session React state in this store still works for immediate UI
 *    feedback; reload state comes from accounting_entries via the
 *    universal hook.
 *
 * The function signature is kept (as a no-op) so every call site can
 * stay in place without a giant diff — when each surface migrates fully
 * off useAccounting, the call sites disappear naturally. */
/* eslint-disable @typescript-eslint/no-explicit-any */
function mirrorAccountingRow(
  _kind: "bank" | "cash" | "crypto" | "journal",
  _row: any,
  _op: "upsert" | "update" = "upsert",
) {
  /* no-op — see banner comment above */
}

/* ─── Constants ─── */

const STORAGE_KEY = "sprks.accounting.v1";
const CHANNEL_NAME = "sprks-accounting";

/* ─── Additional types ─── */

export type LedgerRef =
  | { ledger: "bank"; accountId: string }
  | { ledger: "cash"; boxId: string }
  | { ledger: "crypto"; walletId: string };

/* ─── State shape ─── */

type AccountingState = {
  bankTxns: BankTransaction[];
  cashTxns: CashTransaction[];
  cryptoTxns: CryptoTransaction[];
  journalEntries: JournalEntry[];
  reconItems: ReconciliationItem[];
  periodCloses: PeriodClose[];
  nextBankSeq: number;
  nextCashSeq: number;
  nextCryptoSeq: number;
  nextJESeq: number;
  nextReconSeq: number;
  seeded: boolean;
};

function initState(): AccountingState {
  return {
    bankTxns: [...seedBankTxns],
    cashTxns: [...seedCashTxns],
    cryptoTxns: [...seedCryptoTxns],
    journalEntries: [...seedJournalEntries],
    reconItems: [...seedReconItems],
    periodCloses: seedPeriodCloses.map((p) => ({ ...p, checklistDone: { ...p.checklistDone } })),
    nextBankSeq: 100,
    nextCashSeq: 100,
    nextCryptoSeq: 100,
    nextJESeq: 100,
    nextReconSeq: 100,
    seeded: true,
  };
}

/* ─── Actions ─── */

type AccountingAction =
  | { type: "HYDRATE"; state: AccountingState }
  /* Bank */
  | { type: "ADD_BANK_TXN"; txn: BankTransaction }
  | { type: "BATCH_ADD_BANK_TXNS"; txns: BankTransaction[] }
  | { type: "UPDATE_BANK_TXN"; id: string; updates: Partial<BankTransaction> }
  /* Cash */
  | { type: "ADD_CASH_TXN"; txn: CashTransaction }
  | { type: "UPDATE_CASH_TXN"; id: string; updates: Partial<CashTransaction> }
  /* Crypto */
  | { type: "ADD_CRYPTO_TXN"; txn: CryptoTransaction }
  | { type: "UPDATE_CRYPTO_TXN"; id: string; updates: Partial<CryptoTransaction> }
  /* Journal */
  | { type: "ADD_JOURNAL_ENTRY"; entry: JournalEntry }
  | { type: "UPDATE_JOURNAL_ENTRY"; id: string; updates: Partial<JournalEntry> }
  | { type: "REVERSE_JOURNAL_ENTRY"; id: string; reversal: JournalEntry }
  /* Recon */
  | { type: "ADD_RECON_ITEM"; item: ReconciliationItem }
  | { type: "UPDATE_RECON_ITEM"; id: string; updates: Partial<ReconciliationItem> }
  /* Transfer (atomic: creates out-leg + in-leg + JE in one dispatch) */
  | {
      type: "TRANSFER";
      from: LedgerRef;
      to: LedgerRef;
      amount: number;
      currency: CurrencyCode;
      date: string;
      dateISO: string;
      entity: AcctEntity;
      note: string;
    }
  /* Period close */
  | { type: "UPDATE_PERIOD_CHECKLIST"; entity: AcctEntity; period: string; key: string; checked: boolean }
  /* Bulk */
  | { type: "RESET" };

/* ─── ID generators ─── */

function bankTxnId(seq: number): string {
  return `btx-local-${seq.toString().padStart(4, "0")}`;
}
function cashTxnId(seq: number): string {
  return `ctx-local-${seq.toString().padStart(4, "0")}`;
}
function cryptoTxnId(seq: number): string {
  return `crx-local-${seq.toString().padStart(4, "0")}`;
}
function journalEntryId(seq: number): string {
  return `JE-local-${seq.toString().padStart(4, "0")}`;
}
function reconItemId(seq: number): string {
  return `rec-local-${seq.toString().padStart(4, "0")}`;
}

/* ─── Reducer ─── */

function reducer(state: AccountingState, action: AccountingAction): AccountingState {
  switch (action.type) {
    case "HYDRATE":
      return action.state;

    /* ── Bank ── */
    case "ADD_BANK_TXN":
      return {
        ...state,
        bankTxns: [action.txn, ...state.bankTxns],
        nextBankSeq: state.nextBankSeq + 1,
      };

    case "BATCH_ADD_BANK_TXNS":
      return {
        ...state,
        bankTxns: [...action.txns, ...state.bankTxns],
        nextBankSeq: state.nextBankSeq + action.txns.length,
      };

    case "UPDATE_BANK_TXN":
      return {
        ...state,
        bankTxns: state.bankTxns.map((t) =>
          t.id === action.id ? { ...t, ...action.updates } : t,
        ),
      };

    /* ── Cash ── */
    case "ADD_CASH_TXN":
      return {
        ...state,
        cashTxns: [action.txn, ...state.cashTxns],
        nextCashSeq: state.nextCashSeq + 1,
      };

    case "UPDATE_CASH_TXN":
      return {
        ...state,
        cashTxns: state.cashTxns.map((t) =>
          t.id === action.id ? { ...t, ...action.updates } : t,
        ),
      };

    /* ── Crypto ── */
    case "ADD_CRYPTO_TXN":
      return {
        ...state,
        cryptoTxns: [action.txn, ...state.cryptoTxns],
        nextCryptoSeq: state.nextCryptoSeq + 1,
      };

    case "UPDATE_CRYPTO_TXN":
      return {
        ...state,
        cryptoTxns: state.cryptoTxns.map((t) =>
          t.id === action.id ? { ...t, ...action.updates } : t,
        ),
      };

    /* ── Journal ── */
    case "ADD_JOURNAL_ENTRY":
      return {
        ...state,
        journalEntries: [action.entry, ...state.journalEntries],
        nextJESeq: state.nextJESeq + 1,
      };

    case "UPDATE_JOURNAL_ENTRY":
      return {
        ...state,
        journalEntries: state.journalEntries.map((j) =>
          j.id === action.id ? { ...j, ...action.updates } : j,
        ),
      };

    case "REVERSE_JOURNAL_ENTRY": {
      return {
        ...state,
        journalEntries: [
          action.reversal,
          ...state.journalEntries.map((j) =>
            j.id === action.id ? { ...j, locked: true } : j,
          ),
        ],
        nextJESeq: state.nextJESeq + 1,
      };
    }

    /* ── Recon ── */
    case "ADD_RECON_ITEM":
      return {
        ...state,
        reconItems: [action.item, ...state.reconItems],
        nextReconSeq: state.nextReconSeq + 1,
      };

    case "UPDATE_RECON_ITEM":
      return {
        ...state,
        reconItems: state.reconItems.map((r) =>
          r.id === action.id ? { ...r, ...action.updates } : r,
        ),
      };

    /* ── Transfer (atomic 3-record write) ── */
    case "TRANSFER": {
      const { from, to, amount, currency, date, dateISO, entity, note } = action;
      const now = new Date().toISOString().slice(0, 16);

      /* Out-leg */
      let outTxn: BankTransaction | CashTransaction | CryptoTransaction;
      let outSeqKey: "nextBankSeq" | "nextCashSeq" | "nextCryptoSeq";
      let outId: string;

      if (from.ledger === "bank") {
        outSeqKey = "nextBankSeq";
        outId = bankTxnId(state.nextBankSeq);
        outTxn = {
          id: outId,
          accountId: from.accountId,
          entity,
          date,
          dateISO,
          ref: `TFR-${now.replace(/[:-]/g, "")}`,
          counterparty: "Internal Transfer",
          description: `Transfer out — ${note}`,
          debit: amount,
          credit: null,
          balance: 0,
          currency,
          accountCode: "T100",
          status: "reconciled" as TxnStatus,
          isBlue: true,
          locked: true,
          lockedRef: `TFR-${dateISO}`,
        };
      } else if (from.ledger === "cash") {
        outSeqKey = "nextCashSeq";
        outId = cashTxnId(state.nextCashSeq);
        outTxn = {
          id: outId,
          cashBoxId: from.boxId,
          entity,
          date,
          dateISO,
          direction: "out",
          amount,
          currency,
          description: `Transfer out — ${note}`,
          contact: "Internal Transfer",
          status: "reconciled" as TxnStatus,
          isBlue: true,
        };
      } else {
        outSeqKey = "nextCryptoSeq";
        outId = cryptoTxnId(state.nextCryptoSeq);
        outTxn = {
          id: outId,
          walletId: from.walletId,
          entity,
          date,
          dateISO,
          direction: "out",
          amount,
          eurEquiv: amount * getRate("USDT"),
          exchangeRate: getRate("USDT"),
          txHash: "",
          network: "TRC-20",
          description: `Transfer out — ${note}`,
          contact: "Internal Transfer",
          status: "reconciled" as TxnStatus,
          isBlue: true,
          confirmations: 0,
        };
      }

      /* In-leg */
      let inTxn: BankTransaction | CashTransaction | CryptoTransaction;
      let inSeqKey: "nextBankSeq" | "nextCashSeq" | "nextCryptoSeq";
      let inId: string;

      const inBankSeq = from.ledger === "bank" ? state.nextBankSeq + 1 : state.nextBankSeq;
      const inCashSeq = from.ledger === "cash" ? state.nextCashSeq + 1 : state.nextCashSeq;
      const inCryptoSeq = from.ledger === "crypto" ? state.nextCryptoSeq + 1 : state.nextCryptoSeq;

      if (to.ledger === "bank") {
        inSeqKey = "nextBankSeq";
        inId = bankTxnId(from.ledger === "bank" ? inBankSeq : state.nextBankSeq);
        inTxn = {
          id: inId,
          accountId: to.accountId,
          entity,
          date,
          dateISO,
          ref: `TFR-${now.replace(/[:-]/g, "")}`,
          counterparty: "Internal Transfer",
          description: `Transfer in — ${note}`,
          debit: null,
          credit: amount,
          balance: 0,
          currency,
          accountCode: "T100",
          status: "reconciled" as TxnStatus,
          isBlue: true,
          locked: true,
          lockedRef: `TFR-${dateISO}`,
        };
      } else if (to.ledger === "cash") {
        inSeqKey = "nextCashSeq";
        inId = cashTxnId(from.ledger === "cash" ? inCashSeq : state.nextCashSeq);
        inTxn = {
          id: inId,
          cashBoxId: to.boxId,
          entity,
          date,
          dateISO,
          direction: "in",
          amount,
          currency,
          description: `Transfer in — ${note}`,
          contact: "Internal Transfer",
          status: "reconciled" as TxnStatus,
          isBlue: true,
        };
      } else {
        inSeqKey = "nextCryptoSeq";
        inId = cryptoTxnId(from.ledger === "crypto" ? inCryptoSeq : state.nextCryptoSeq);
        inTxn = {
          id: inId,
          walletId: to.walletId,
          entity,
          date,
          dateISO,
          direction: "in",
          amount,
          eurEquiv: amount * getRate("USDT"),
          exchangeRate: getRate("USDT"),
          txHash: "",
          network: "TRC-20",
          description: `Transfer in — ${note}`,
          contact: "Internal Transfer",
          status: "reconciled" as TxnStatus,
          isBlue: true,
          confirmations: 0,
        };
      }

      /* Matching JE */
      const jeId = journalEntryId(state.nextJESeq);
      const debitCode = to.ledger === "bank" ? "A101" : to.ledger === "cash" ? "A100" : "A102";
      const creditCode = from.ledger === "bank" ? "A101" : from.ledger === "cash" ? "A100" : "A102";
      const debitName = to.ledger === "bank" ? "Cash in Bank" : to.ledger === "cash" ? "Cash on Hand" : "Crypto Wallets";
      const creditName = from.ledger === "bank" ? "Cash in Bank" : from.ledger === "cash" ? "Cash on Hand" : "Crypto Wallets";

      const je: JournalEntry = {
        id: jeId,
        entity,
        date,
        dateISO,
        ref: jeId,
        debitAccount: debitName,
        debitAccountCode: debitCode,
        creditAccount: creditName,
        creditAccountCode: creditCode,
        amount,
        currency,
        description: `Transfer: ${from.ledger} → ${to.ledger} — ${note}`,
        source: "auto",
        locked: true,
        isBlue: true,
        period: dateISO.slice(0, 7),
      };

      /* Build new state atomically */
      const newState = { ...state };

      /* Add out-leg to correct array */
      if (from.ledger === "bank") {
        newState.bankTxns = [outTxn as BankTransaction, ...state.bankTxns];
      } else if (from.ledger === "cash") {
        newState.cashTxns = [outTxn as CashTransaction, ...state.cashTxns];
      } else {
        newState.cryptoTxns = [outTxn as CryptoTransaction, ...state.cryptoTxns];
      }

      /* Add in-leg to correct array */
      if (to.ledger === "bank") {
        newState.bankTxns = [inTxn as BankTransaction, ...(newState.bankTxns ?? state.bankTxns)];
      } else if (to.ledger === "cash") {
        newState.cashTxns = [inTxn as CashTransaction, ...(newState.cashTxns ?? state.cashTxns)];
      } else {
        newState.cryptoTxns = [inTxn as CryptoTransaction, ...(newState.cryptoTxns ?? state.cryptoTxns)];
      }

      /* Add JE */
      newState.journalEntries = [je, ...state.journalEntries];
      newState.nextJESeq = state.nextJESeq + 1;

      /* Increment sequence counters */
      newState.nextBankSeq = from.ledger === "bank" && to.ledger === "bank"
        ? state.nextBankSeq + 2
        : from.ledger === "bank" || to.ledger === "bank"
        ? state.nextBankSeq + 1
        : state.nextBankSeq;
      newState.nextCashSeq = from.ledger === "cash" && to.ledger === "cash"
        ? state.nextCashSeq + 2
        : from.ledger === "cash" || to.ledger === "cash"
        ? state.nextCashSeq + 1
        : state.nextCashSeq;
      newState.nextCryptoSeq = from.ledger === "crypto" && to.ledger === "crypto"
        ? state.nextCryptoSeq + 2
        : from.ledger === "crypto" || to.ledger === "crypto"
        ? state.nextCryptoSeq + 1
        : state.nextCryptoSeq;

      return newState;
    }

    /* ── Period Close ── */
    case "UPDATE_PERIOD_CHECKLIST": {
      const { entity, period, key, checked } = action;
      return {
        ...state,
        periodCloses: state.periodCloses.map((p) =>
          p.entity === entity && p.period === period
            ? { ...p, checklistDone: { ...p.checklistDone, [key]: checked } }
            : p,
        ),
      };
    }

    /* ── Reset ── */
    case "RESET":
      return initState();

    default:
      return state;
  }
}

/* ─── Persistence helpers ─── */

function persistToStorage(state: AccountingState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage full or unavailable — silent fail
  }
}

function loadFromStorage(): AccountingState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AccountingState;
    if (!parsed.seeded) return null;
    return parsed;
  } catch {
    return null;
  }
}

/* ─── Context ─── */

type AccountingCtx = {
  /* Data arrays — read from these */
  bankTxns: BankTransaction[];
  cashTxns: CashTransaction[];
  cryptoTxns: CryptoTransaction[];
  journalEntries: JournalEntry[];
  reconItems: ReconciliationItem[];
  periodCloses: PeriodClose[];

  /* Sequence counters (for ID generation) */
  nextBankSeq: number;
  nextCashSeq: number;
  nextCryptoSeq: number;
  nextJESeq: number;
  nextReconSeq: number;

  /* Bank mutations */
  addBankTxn: (txn: BankTransaction) => void;
  batchAddBankTxns: (txns: BankTransaction[]) => void;
  updateBankTxn: (id: string, updates: Partial<BankTransaction>) => void;

  /* Cash mutations */
  addCashTxn: (txn: CashTransaction) => void;
  updateCashTxn: (id: string, updates: Partial<CashTransaction>) => void;

  /* Crypto mutations */
  addCryptoTxn: (txn: CryptoTransaction) => void;
  updateCryptoTxn: (id: string, updates: Partial<CryptoTransaction>) => void;

  /* Journal mutations */
  addJournalEntry: (entry: JournalEntry) => void;
  updateJournalEntry: (id: string, updates: Partial<JournalEntry>) => void;
  reverseJournalEntry: (id: string, reversal: JournalEntry) => void;

  /* Recon mutations */
  addReconItem: (item: ReconciliationItem) => void;
  updateReconItem: (id: string, updates: Partial<ReconciliationItem>) => void;

  /* Transfer (atomic 3-record) */
  transfer: (params: {
    from: LedgerRef;
    to: LedgerRef;
    amount: number;
    currency: CurrencyCode;
    date: string;
    dateISO: string;
    entity: AcctEntity;
    note: string;
  }) => void;

  /* Period close */
  updatePeriodChecklist: (entity: AcctEntity, period: string, key: string, checked: boolean) => void;

  /* Reset */
  resetAll: () => void;

  /* ID generators */
  genBankTxnId: () => string;
  genCashTxnId: () => string;
  genCryptoTxnId: () => string;
  genJournalEntryId: () => string;
  genReconItemId: () => string;

  /* Selectors */
  bankTxnsForEntity: (entity: AcctEntity) => BankTransaction[];
  bankTxnsForAccount: (accountId: string) => BankTransaction[];
  cashTxnsForEntity: (entity: AcctEntity) => CashTransaction[];
  cashTxnsForBox: (boxId: string) => CashTransaction[];
  cryptoTxnsForEntity: (entity: AcctEntity) => CryptoTransaction[];
  cryptoTxnsForWallet: (walletId: string) => CryptoTransaction[];
  journalEntriesForEntity: (entity: AcctEntity) => JournalEntry[];
  reconItemsForEntity: (entity: AcctEntity | "all") => ReconciliationItem[];
  periodCloseFor: (entity: AcctEntity, period: string) => PeriodClose | undefined;
};

const Ctx = createContext<AccountingCtx | null>(null);

/* ─── Provider ─── */

export function AccountingProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => {
    // SSR-safe: only access localStorage on the client
    if (typeof window === "undefined") return initState();
    return loadFromStorage() ?? initState();
  });

  const channelRef = useRef<BroadcastChannel | null>(null);
  const isRemoteUpdate = useRef(false);

  /* Persist to localStorage on every state change */
  useEffect(() => {
    if (isRemoteUpdate.current) {
      isRemoteUpdate.current = false;
      return;
    }
    persistToStorage(state);
    /* Broadcast to other tabs — guarded against the React Strict
       Mode double-mount race where cleanup closes the channel before
       the fresh mount creates a new one. */
    try { channelRef.current?.postMessage({ type: "sync", state }); } catch { /* channel closed mid-transition */ }
  }, [state]);

  /* Cross-tab sync */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;

    channel.onmessage = (event) => {
      if (event.data?.type === "sync" && event.data.state) {
        isRemoteUpdate.current = true;
        dispatch({ type: "HYDRATE", state: event.data.state });
      }
    };

    return () => {
      channel.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, []);

  /* ── Mutation callbacks ── */

  const addBankTxn = useCallback(
    (txn: BankTransaction) => {
      dispatch({ type: "ADD_BANK_TXN", txn });
      mirrorAccountingRow("bank", txn);
    },
    [],
  );
  const batchAddBankTxns = useCallback(
    (txns: BankTransaction[]) => {
      dispatch({ type: "BATCH_ADD_BANK_TXNS", txns });
      for (const t of txns) mirrorAccountingRow("bank", t);
    },
    [],
  );
  const updateBankTxn = useCallback(
    (id: string, updates: Partial<BankTransaction>) => {
      dispatch({ type: "UPDATE_BANK_TXN", id, updates });
      mirrorAccountingRow("bank", { id, ...updates }, "update");
    },
    [],
  );

  const addCashTxn = useCallback(
    (txn: CashTransaction) => {
      pushActivity({ actor: "Ben", action: "recorded", target: txn.id, targetType: "cash", detail: `${txn.direction === "in" ? "Cash in" : "Cash out"} ${fmtAcct(txn.amount, txn.currency)} — ${txn.description.slice(0, 40)}`, entity: txn.entity, navId: `${txn.entity}-cash` });
      dispatch({ type: "ADD_CASH_TXN", txn });
      mirrorAccountingRow("cash", txn);
    },
    [],
  );
  const updateCashTxn = useCallback(
    (id: string, updates: Partial<CashTransaction>) => {
      dispatch({ type: "UPDATE_CASH_TXN", id, updates });
      /* Cash inserts only — schema doesn't expose a unique key beyond
         the auto-uuid. Updates round-trip on next add or via the read
         path. */
    },
    [],
  );

  const addCryptoTxn = useCallback(
    (txn: CryptoTransaction) => {
      dispatch({ type: "ADD_CRYPTO_TXN", txn });
      mirrorAccountingRow("crypto", txn);
    },
    [],
  );
  const updateCryptoTxn = useCallback(
    (id: string, updates: Partial<CryptoTransaction>) => {
      dispatch({ type: "UPDATE_CRYPTO_TXN", id, updates });
      mirrorAccountingRow("crypto", { id, ...updates }, "update");
    },
    [],
  );

  const addJournalEntry = useCallback(
    (entry: JournalEntry) => {
      pushActivity({ actor: "Ben", action: "created", target: entry.ref, targetType: "journal", detail: `${entry.debitAccountCode}→${entry.creditAccountCode} ${fmtAcct(entry.amount, entry.currency)}`, entity: entry.entity, navId: `${entry.entity}-journal` });
      dispatch({ type: "ADD_JOURNAL_ENTRY", entry });
      mirrorAccountingRow("journal", entry);
    },
    [],
  );
  const updateJournalEntry = useCallback(
    (id: string, updates: Partial<JournalEntry>) =>
      dispatch({ type: "UPDATE_JOURNAL_ENTRY", id, updates }),
    [],
  );
  const reverseJournalEntry = useCallback(
    (id: string, reversal: JournalEntry) =>
      dispatch({ type: "REVERSE_JOURNAL_ENTRY", id, reversal }),
    [],
  );

  const addReconItem = useCallback(
    (item: ReconciliationItem) => dispatch({ type: "ADD_RECON_ITEM", item }),
    [],
  );
  const updateReconItem = useCallback(
    (id: string, updates: Partial<ReconciliationItem>) =>
      dispatch({ type: "UPDATE_RECON_ITEM", id, updates }),
    [],
  );

  const transferFn = useCallback(
    (params: {
      from: LedgerRef;
      to: LedgerRef;
      amount: number;
      currency: CurrencyCode;
      date: string;
      dateISO: string;
      entity: AcctEntity;
      note: string;
    }) => dispatch({ type: "TRANSFER", ...params }),
    [],
  );

  const updatePeriodChecklist = useCallback(
    (entity: AcctEntity, period: string, key: string, checked: boolean) =>
      dispatch({ type: "UPDATE_PERIOD_CHECKLIST", entity, period, key, checked }),
    [],
  );

  const resetAll = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    dispatch({ type: "RESET" });
  }, []);

  /* ── ID generators (read current seq without mutating) ── */
  const genBankTxnId = useCallback(() => bankTxnId(state.nextBankSeq), [state.nextBankSeq]);
  const genCashTxnId = useCallback(() => cashTxnId(state.nextCashSeq), [state.nextCashSeq]);
  const genCryptoTxnId = useCallback(() => cryptoTxnId(state.nextCryptoSeq), [state.nextCryptoSeq]);
  const genJournalEntryId = useCallback(() => journalEntryId(state.nextJESeq), [state.nextJESeq]);
  const genReconItemId = useCallback(() => reconItemId(state.nextReconSeq), [state.nextReconSeq]);

  /* ── Selectors ── */

  const bankTxnsForEntityFn = useCallback(
    (entity: AcctEntity) => state.bankTxns.filter((t) => t.entity === entity),
    [state.bankTxns],
  );
  const bankTxnsForAccountFn = useCallback(
    (accountId: string) => state.bankTxns.filter((t) => t.accountId === accountId),
    [state.bankTxns],
  );
  const cashTxnsForEntityFn = useCallback(
    (entity: AcctEntity) => state.cashTxns.filter((t) => t.entity === entity),
    [state.cashTxns],
  );
  const cashTxnsForBoxFn = useCallback(
    (boxId: string) => state.cashTxns.filter((t) => t.cashBoxId === boxId),
    [state.cashTxns],
  );
  const cryptoTxnsForEntityFn = useCallback(
    (entity: AcctEntity) => state.cryptoTxns.filter((t) => t.entity === entity),
    [state.cryptoTxns],
  );
  const cryptoTxnsForWalletFn = useCallback(
    (walletId: string) => state.cryptoTxns.filter((t) => t.walletId === walletId),
    [state.cryptoTxns],
  );
  const journalEntriesForEntityFn = useCallback(
    (entity: AcctEntity) => state.journalEntries.filter((j) => j.entity === entity),
    [state.journalEntries],
  );
  const reconItemsForEntityFn = useCallback(
    (entity: AcctEntity | "all") =>
      entity === "all" ? state.reconItems : state.reconItems.filter((r) => r.entity === entity),
    [state.reconItems],
  );
  const periodCloseForFn = useCallback(
    (entity: AcctEntity, period: string) =>
      state.periodCloses.find((p) => p.entity === entity && p.period === period),
    [state.periodCloses],
  );

  const ctx: AccountingCtx = {
    bankTxns: state.bankTxns,
    cashTxns: state.cashTxns,
    cryptoTxns: state.cryptoTxns,
    journalEntries: state.journalEntries,
    reconItems: state.reconItems,
    periodCloses: state.periodCloses,
    nextBankSeq: state.nextBankSeq,
    nextCashSeq: state.nextCashSeq,
    nextCryptoSeq: state.nextCryptoSeq,
    nextJESeq: state.nextJESeq,
    nextReconSeq: state.nextReconSeq,
    addBankTxn,
    batchAddBankTxns,
    updateBankTxn,
    addCashTxn,
    updateCashTxn,
    addCryptoTxn,
    updateCryptoTxn,
    addJournalEntry,
    updateJournalEntry,
    reverseJournalEntry,
    addReconItem,
    updateReconItem,
    transfer: transferFn,
    updatePeriodChecklist,
    resetAll,
    genBankTxnId,
    genCashTxnId,
    genCryptoTxnId,
    genJournalEntryId,
    genReconItemId,
    bankTxnsForEntity: bankTxnsForEntityFn,
    bankTxnsForAccount: bankTxnsForAccountFn,
    cashTxnsForEntity: cashTxnsForEntityFn,
    cashTxnsForBox: cashTxnsForBoxFn,
    cryptoTxnsForEntity: cryptoTxnsForEntityFn,
    cryptoTxnsForWallet: cryptoTxnsForWalletFn,
    journalEntriesForEntity: journalEntriesForEntityFn,
    reconItemsForEntity: reconItemsForEntityFn,
    periodCloseFor: periodCloseForFn,
  };

  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>;
}

/* ─── Hook ─── */

/**
 * @deprecated New code should read from `useAccountingEntries` (universal
 * `accounting_entries` table) instead of this legacy store. The store
 * still powers ~9 surfaces (BankLedger, CashLedger, CryptoWallet,
 * JournalEntries, Reconciliation, Cockpit, OjDashboard, GdDashboard,
 * AdminHome) during the Phase 6 read-swap transition — those reads will
 * migrate one surface at a time. Writes through this store are mirrored
 * to the legacy `bank_transactions` / `cash_transactions` /
 * `journal_entries` tables; verify with `npm run check:accounting`
 * which now includes a drift detector.
 *
 * Fix #6 (audit 2026-05-17): tagging the deprecation so new surfaces
 * stop wiring this hook by default.
 */
export function useAccounting(): AccountingCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useAccounting must be used within AccountingProvider");
  }
  return ctx;
}

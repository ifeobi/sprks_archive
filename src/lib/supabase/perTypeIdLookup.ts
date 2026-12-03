"use client";

/* ═══ Per-type ledger location ID lookup ═══
 *
 * Bank Ledger / Cash Ledger / Crypto Wallet writes fire entries that
 * should populate bank_account_id / cash_box_id / crypto_wallet_id
 * FKs on the universal accounting_entries row. The legacy seed uses
 * string IDs ("ba-br-eur-kbc" etc.); Supabase tables use uuids.
 *
 * Same pattern as legacyIdLookup.ts but for the per-type ledger
 * tables (which are smaller — handful of accounts per entity).
 */

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";

const bankAccountCache = new Map<string, string>(); // legacy id → uuid
const cashBoxCache = new Map<string, string>();
const cryptoWalletCache = new Map<string, string>();

export async function lookupBankAccountUuid(legacyAccountId: string | undefined | null): Promise<string | null> {
  if (!legacyAccountId) return null;
  const cached = bankAccountCache.get(legacyAccountId);
  if (cached) return cached;
  try {
    const { data, error } = await supabase()
      .from("bank_accounts")
      .select("id")
      .eq("legacy_id", legacyAccountId)
      .maybeSingle();
    if (error || !data) return null;
    bankAccountCache.set(legacyAccountId, data.id);
    return data.id;
  } catch (err) {
    console.warn("[perTypeIdLookup] bank account lookup failed:", err);
    return null;
  }
}

export async function lookupCashBoxUuid(legacyCashBoxId: string | undefined | null): Promise<string | null> {
  if (!legacyCashBoxId) return null;
  const cached = cashBoxCache.get(legacyCashBoxId);
  if (cached) return cached;
  try {
    const { data, error } = await supabase()
      .from("cash_accounts")
      .select("id")
      .eq("legacy_id", legacyCashBoxId)
      .maybeSingle();
    if (error || !data) return null;
    cashBoxCache.set(legacyCashBoxId, data.id);
    return data.id;
  } catch (err) {
    console.warn("[perTypeIdLookup] cash box lookup failed:", err);
    return null;
  }
}

export async function lookupCryptoWalletUuid(legacyWalletId: string | undefined | null): Promise<string | null> {
  if (!legacyWalletId) return null;
  const cached = cryptoWalletCache.get(legacyWalletId);
  if (cached) return cached;
  try {
    const { data, error } = await supabase()
      .from("crypto_wallets")
      .select("id")
      .eq("legacy_id", legacyWalletId)
      .maybeSingle();
    if (error || !data) return null;
    cryptoWalletCache.set(legacyWalletId, data.id);
    return data.id;
  } catch (err) {
    console.warn("[perTypeIdLookup] crypto wallet lookup failed:", err);
    return null;
  }
}

export function clearPerTypeIdCache(): void {
  bankAccountCache.clear();
  cashBoxCache.clear();
  cryptoWalletCache.clear();
}

/* Auto-clear on user-session change. Same pattern as
   legacyIdLookup.subscribeToLegacyIdInvalidations — without this, a
   user-switch on a shared device serves the previous user's resolved
   uuids until page reload. Also subscribes to realtime row updates on
   bank_accounts / cash_accounts / crypto_wallets so a legacy_id rename
   invalidates the cache entry instead of staying stale.

   Mount once at app boot; returns an unsubscribe function. */

export function subscribeToPerTypeIdInvalidations(): () => void {
  const client = supabase();
  /* Multi-table on ONE channel + consumes payload.old/.new → routes through
     resilientSubscribe's build escape hatch (NOT subscribeTable). Reconnects on
     drops; onReconnect wipes the whole cache (correct catch-up for an
     invalidation subscriber — a legacy_id rename missed while disconnected
     can't linger as a stale resolution). */
  const stopChannel = resilientSubscribe({
    name: "per-type-id-invalidation",
    build: (ch) =>
      ch
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "bank_accounts" },
          (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
            const oldLegacy = payload.old?.legacy_id as string | undefined;
            const newLegacy = payload.new?.legacy_id as string | undefined;
            if (oldLegacy) bankAccountCache.delete(oldLegacy);
            if (newLegacy && newLegacy !== oldLegacy) bankAccountCache.delete(newLegacy);
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "cash_accounts" },
          (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
            const oldLegacy = payload.old?.legacy_id as string | undefined;
            const newLegacy = payload.new?.legacy_id as string | undefined;
            if (oldLegacy) cashBoxCache.delete(oldLegacy);
            if (newLegacy && newLegacy !== oldLegacy) cashBoxCache.delete(newLegacy);
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "crypto_wallets" },
          (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
            const oldLegacy = payload.old?.legacy_id as string | undefined;
            const newLegacy = payload.new?.legacy_id as string | undefined;
            if (oldLegacy) cryptoWalletCache.delete(oldLegacy);
            if (newLegacy && newLegacy !== oldLegacy) cryptoWalletCache.delete(newLegacy);
          },
        ),
    onReconnect: () => clearPerTypeIdCache(),
  });

  const authSub = client.auth.onAuthStateChange((event: string) => {
    if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
      clearPerTypeIdCache();
    }
  });

  return () => {
    stopChannel();
    authSub.data.subscription.unsubscribe();
  };
}

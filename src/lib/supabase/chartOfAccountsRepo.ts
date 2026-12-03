/* Chart of accounts repository — the GL backbone for the universal
   accounting_entries table. Schema in 0017_accounting_universal_fabric.sql.

   5 categories: A (Assets), L (Liabilities), Eq (Equity), I (Income),
   E (Expenses). Atlas had only A/E/I; we add L+Eq so the books become
   accountant-compatible.

   Pre-seeded with 36 BR starter accounts. Users add more via the
   Account Creation Modal at entry time (Atlas's emergent pattern). */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type AccountCategory = "A" | "L" | "Eq" | "I" | "E";

export type ChartOfAccountRow = {
  code: string;
  category: AccountCategory;
  description: string;
  group_main: string | null;
  group_sub: string | null;
  entity: "br" | "oj" | "gd" | null;
  currency: "EUR" | "USD" | "GBP" | "AED" | null;
  archived: boolean;
  display_order: number;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type ChartOfAccount = ChartOfAccountRow;

export const CATEGORY_LABELS: Record<AccountCategory, string> = {
  A: "Assets",
  L: "Liabilities",
  Eq: "Equity",
  I: "Income",
  E: "Expenses",
};

export const CATEGORY_DISPLAY_ORDER: AccountCategory[] = ["A", "L", "Eq", "I", "E"];

export async function fetchAccounts(options: { includeArchived?: boolean } = {}): Promise<ChartOfAccount[]> {
  let q = supabase().from("chart_of_accounts").select("*");
  if (!options.includeArchived) q = q.eq("archived", false);
  const { data, error } = await q.order("display_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ChartOfAccount[];
}

export async function fetchAccountByCode(code: string): Promise<ChartOfAccount | null> {
  const { data, error } = await supabase()
    .from("chart_of_accounts")
    .select("*")
    .eq("code", code)
    .maybeSingle();
  if (error) throw error;
  return (data as ChartOfAccount) ?? null;
}

export async function fetchAccountsByCategory(category: AccountCategory): Promise<ChartOfAccount[]> {
  const { data, error } = await supabase()
    .from("chart_of_accounts")
    .select("*")
    .eq("category", category)
    .eq("archived", false)
    .order("display_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ChartOfAccount[];
}

export type AccountDraft = {
  code: string;
  category: AccountCategory;
  description: string;
  group_main?: string | null;
  group_sub?: string | null;
  entity?: "br" | "oj" | "gd" | null;
  currency?: "EUR" | "USD" | "GBP" | "AED" | null;
  display_order?: number;
};

/** Create a new GL account. Used by the Account Creation Modal at
    entry-time (Asma / Jun adds a code as flows surface it).
    Atlas's emergent pattern. */
export async function createAccount(draft: AccountDraft): Promise<ChartOfAccount> {
  const { data, error } = await supabase()
    .from("chart_of_accounts")
    .insert({
      code: draft.code,
      category: draft.category,
      description: draft.description,
      group_main: draft.group_main ?? null,
      group_sub: draft.group_sub ?? null,
      entity: draft.entity ?? null,
      currency: draft.currency ?? null,
      display_order: draft.display_order ?? 9000,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as ChartOfAccount;
}

export async function updateAccount(code: string, patch: Partial<ChartOfAccountRow>): Promise<ChartOfAccount> {
  const { data, error } = await supabase()
    .from("chart_of_accounts")
    .update(patch)
    .eq("code", code)
    .select("*")
    .single();
  if (error) throw error;
  return data as ChartOfAccount;
}

/** Archive an account — soft delete. Existing entries that reference
    this account stay (FK is on_delete=restrict). The account just
    disappears from the picker / panel default view. */
export async function archiveAccount(code: string): Promise<void> {
  const { error } = await supabase()
    .from("chart_of_accounts")
    .update({ archived: true })
    .eq("code", code);
  if (error) throw error;
}

export async function unarchiveAccount(code: string): Promise<void> {
  const { error } = await supabase()
    .from("chart_of_accounts")
    .update({ archived: false })
    .eq("code", code);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops. The unique channel name per call also lets
   the hook be called multiple times on one page (active + archived views)
   without Supabase rejecting a duplicate channel name. */
export function subscribeToAccounts(onChange: () => void): () => void {
  return subscribeTable("chart_of_accounts", onChange);
}

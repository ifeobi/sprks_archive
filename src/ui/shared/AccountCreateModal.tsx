"use client";

/* ═══ AccountCreateModal — emergent GL account creation ═══

   Shared component used from every surface that needs to add a new
   chart_of_accounts entry mid-flow:
   - Settings → Records → Chart of Accounts panel (per-category add)
   - Bank / Cash / Crypto / Journal ledger "+ New" entry forms (when the
     user picks debit/credit accounts and realizes the one they need
     doesn't exist yet)
   - Manual journal entry form

   Per Atlas's emergent pattern (locked in accounting-redesign.md): users
   add accounts on the fly rather than maintaining a complete pre-defined
   chart. The 36 BR starter accounts seeded in migration 0017 cover the
   common cases; this modal handles the long tail.

   Behaviour:
   - Category required. If `defaultCategory` provided, prefilled + readonly
     chip on the modal header. If not, the user picks via a dropdown.
   - Code auto-suggested as `<category>-<next-number>-LABEL` based on the
     current accounts read from `useChartOfAccounts`.
   - Description required.
   - Group main / sub / entity / currency optional.
   - Submit → calls `createAccount`; on success, fires `onCreated(account)`
     so the caller can use the new code immediately (e.g. pre-select it
     in the picker that opened this modal).
*/

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/ui/Toast";
import { useChartOfAccounts } from "@/lib/supabase/useChartOfAccounts";
import {
  CATEGORY_LABELS,
  CATEGORY_DISPLAY_ORDER,
  createAccount,
  type AccountCategory,
  type ChartOfAccount,
} from "@/lib/supabase/chartOfAccountsRepo";

const CATEGORY_TONE: Record<AccountCategory, string> = {
  A: "text-emerald-700 bg-emerald-50 border-emerald-200",
  L: "text-rose-700 bg-rose-50 border-rose-200",
  Eq: "text-gray-700 bg-gray-50 border-gray-200",
  I: "text-blue-700 bg-blue-50 border-blue-200",
  E: "text-amber-700 bg-amber-50 border-amber-200",
};

function CategoryChip({ category }: { category: AccountCategory }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium border ${CATEGORY_TONE[category]}`}>
      {category}
    </span>
  );
}

/* Auto-suggest the next code number per category, based on existing
   codes. e.g. if A has codes A-1100-, A-1200-, A-1300-, suggest A-1400.
   Codes that don't fit the `<cat>-<digits>-...` pattern are ignored
   for numbering purposes. */
function suggestNextCode(accounts: ChartOfAccount[], category: AccountCategory): string {
  const re = new RegExp(`^${category}-(\\d+)-`);
  let maxNum = 0;
  for (const a of accounts) {
    if (a.category !== category) continue;
    const m = a.code.match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  /* Step to the next round 100 above the max — keeps accounts grouped
     logically with room to insert in between. */
  const next = Math.ceil((maxNum + 1) / 100) * 100;
  return `${category}-${next}-`;
}

export type AccountCreateModalProps = {
  /** If set, category is locked to this value. Otherwise user picks. */
  defaultCategory?: AccountCategory;
  /** Pre-selects the entity (the operator can still change it). Used by the
      ledger importer so a new account defaults to the import's own books and
      can't accidentally be created on another entity. */
  defaultEntity?: "br" | "oj" | "gd";
  /** Called after successful create. Passes the new account so callers
      can immediately use the code (e.g. pre-select in a picker). */
  onCreated: (account: ChartOfAccount) => void;
  /** Called when user dismisses without creating. */
  onClose: () => void;
};

export function AccountCreateModal({
  defaultCategory,
  defaultEntity,
  onCreated,
  onClose,
}: AccountCreateModalProps) {
  const toast = useToast();
  const { accounts } = useChartOfAccounts({ includeArchived: true });

  const [category, setCategory] = useState<AccountCategory>(defaultCategory ?? "A");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [groupMain, setGroupMain] = useState("");
  const [groupSub, setGroupSub] = useState("");
  const [entity, setEntity] = useState<"br" | "oj" | "gd" | "">(defaultEntity ?? "");
  const [currency, setCurrency] = useState<"EUR" | "USD" | "GBP" | "AED" | "">("");
  const [saving, setSaving] = useState(false);

  /* Auto-fill the code suggestion whenever category changes (and code
     field is empty / matches a prior suggestion). */
  const suggested = useMemo(() => suggestNextCode(accounts, category), [accounts, category]);
  useEffect(() => {
    /* Replace only if the field is empty or still showing a prior
       suggestion for a different category. */
    setCode((current) => {
      const isPrefix = /^[A-E][a-q]?-\d+-$/.test(current);
      if (!current || isPrefix) return suggested;
      return current;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, suggested]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim() || !description.trim()) {
      toast.show("Code and description are required", "error");
      return;
    }
    setSaving(true);
    try {
      const created = await createAccount({
        code: code.trim(),
        category,
        description: description.trim(),
        group_main: groupMain.trim() || null,
        group_sub: groupSub.trim() || null,
        entity: entity || null,
        currency: currency || null,
      });
      toast.show(`Account ${code.trim()} created`, "success");
      onCreated(created);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[AccountCreateModal] create failed:", err);
      toast.show(`Create failed: ${msg.slice(0, 80)}`, "error");
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div className="bg-white rounded shadow-lg w-[480px] max-w-[100vw] p-5">
        <h3 className="text-[13px] font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <CategoryChip category={category} />
          New {CATEGORY_LABELS[category]} account
        </h3>
        <form onSubmit={handleSubmit} className="space-y-3">
          {!defaultCategory && (
            <label className="block">
              <span className="text-[11px] text-gray-600 block mb-1">Category *</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AccountCategory)}
                className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded"
              >
                {CATEGORY_DISPLAY_ORDER.map((c) => (
                  <option key={c} value={c}>
                    {c} — {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[11px] text-gray-600 block mb-1">Code *</span>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={`${category}-XXXX-LABEL`}
                className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded font-mono"
                autoFocus
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-gray-600 block mb-1">Currency</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as typeof currency)}
                className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded"
              >
                <option value="">— Any —</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="AED">AED</option>
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-[11px] text-gray-600 block mb-1">Description *</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this account is for"
              className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[11px] text-gray-600 block mb-1">Group (main)</span>
              <input
                type="text"
                value={groupMain}
                onChange={(e) => setGroupMain(e.target.value)}
                placeholder="e.g. Current Assets"
                className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-gray-600 block mb-1">Group (sub)</span>
              <input
                type="text"
                value={groupSub}
                onChange={(e) => setGroupSub(e.target.value)}
                placeholder="e.g. Cash and Equivalents"
                className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-[11px] text-gray-600 block mb-1">Entity scope</span>
            <select
              value={entity}
              onChange={(e) => setEntity(e.target.value as typeof entity)}
              className="w-full text-[12px] px-2 py-1.5 border border-gray-200 rounded"
            >
              <option value="">Shared (all entities)</option>
              <option value="br">BR — SampleTradingCo</option>
              <option value="oj">OJ — SampleJewelryCo</option>
              <option value="gd">GD — SampleRetailCo</option>
            </select>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="text-[12px] text-gray-700 hover:text-gray-900 px-3 py-1.5 border border-gray-200 rounded"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="text-[12px] text-white bg-gray-900 hover:bg-gray-800 px-4 py-1.5 rounded disabled:opacity-50"
            >
              {saving ? "Creating…" : "Create"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

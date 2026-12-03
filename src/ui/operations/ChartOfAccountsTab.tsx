"use client";

/* ═══ Chart of Accounts tab — GL backbone for the universal accounting fabric ═══

   Spec: src/docs/briefs/accounting-redesign.md §4.4.

   Five categories (A / L / Eq / I / E) mirror the chart_of_accounts
   table from migration 0017. Atlas had only A / E / I; we add Liability
   and Equity so the books become accountant-compatible.

   Reads via `useChartOfAccounts`; writes via the repo's createAccount /
   archiveAccount. Account Creation Modal is inline for now (will lift
   to `src/ui/shared/AccountCreateModal.tsx` when other surfaces also
   need it — e.g. inline new-account during entry creation). */

import { useMemo, useState } from "react";
import { useToast } from "@/ui/Toast";
import { useChartOfAccounts } from "@/lib/supabase/useChartOfAccounts";
import {
  CATEGORY_LABELS,
  CATEGORY_DISPLAY_ORDER,
  archiveAccount,
  unarchiveAccount,
  type AccountCategory,
  type ChartOfAccount,
} from "@/lib/supabase/chartOfAccountsRepo";
import { AccountCreateModal } from "@/ui/shared/AccountCreateModal";

const CATEGORY_TONE: Record<AccountCategory, string> = {
  A: "text-emerald-700 bg-emerald-50 border-emerald-200",
  L: "text-rose-700 bg-rose-50 border-rose-200",
  Eq: "text-gray-600 bg-gray-100 border-gray-200",
  I: "text-blue-700 bg-blue-50 border-blue-200",
  E: "text-amber-700 bg-amber-50 border-amber-200",
};

function CategoryChip({ category }: { category: AccountCategory }) {
  const tone = CATEGORY_TONE[category];
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium border ${tone} tabular-nums`}>
      {category}
    </span>
  );
}

export function ChartOfAccountsTab() {
  const toast = useToast();
  const { accounts, loading, source, refresh } = useChartOfAccounts({ includeArchived: false });
  const [showArchived, setShowArchived] = useState(false);
  const archivedQuery = useChartOfAccounts({ includeArchived: true });
  const [creatingFor, setCreatingFor] = useState<AccountCategory | null>(null);

  const byCategory = useMemo(() => {
    const visible = showArchived ? archivedQuery.accounts : accounts;
    const map: Record<AccountCategory, ChartOfAccount[]> = { A: [], L: [], Eq: [], I: [], E: [] };
    for (const acc of visible) {
      if (map[acc.category]) map[acc.category].push(acc);
    }
    return map;
  }, [accounts, archivedQuery.accounts, showArchived]);

  async function handleArchive(code: string) {
    try {
      await archiveAccount(code);
      toast.show(`Account ${code} archived`, "success");
      refresh();
      archivedQuery.refresh();
    } catch (err) {
      console.error("[ChartOfAccountsTab] archive failed:", err);
      toast.show("Archive failed — see console", "error");
    }
  }

  async function handleUnarchive(code: string) {
    try {
      await unarchiveAccount(code);
      toast.show(`Account ${code} restored`, "success");
      refresh();
      archivedQuery.refresh();
    } catch (err) {
      console.error("[ChartOfAccountsTab] unarchive failed:", err);
      toast.show("Restore failed — see console", "error");
    }
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header strip */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <div className="flex items-center gap-3">
          <h2 className="text-[13px] font-semibold text-gray-900">Chart of Accounts</h2>
          <span className="text-[11px] text-gray-500 tabular-nums">
            {accounts.length} active{showArchived ? ` · ${archivedQuery.accounts.length - accounts.length} archived` : ""}
          </span>
          {source === "empty" && (
            <span className="text-[11px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
              Offline / unauth — sign in to load
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-gray-300"
            />
            Show archived
          </label>
        </div>
      </div>

      {/* Loading state */}
      {loading && (
        <div className="flex-1 flex items-center justify-center text-[12px] text-gray-500">
          Loading accounts…
        </div>
      )}

      {/* Categories */}
      {!loading && (
        <div className="flex-1 overflow-y-auto">
          {CATEGORY_DISPLAY_ORDER.map((cat) => {
            const list = byCategory[cat];
            return (
              <section key={cat} className="border-b border-gray-100">
                <header className="sticky top-0 z-10 bg-white border-b border-gray-100 px-4 py-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CategoryChip category={cat} />
                    <h3 className="text-[12px] font-medium text-gray-900">{CATEGORY_LABELS[cat]}</h3>
                    <span className="text-[11px] text-gray-500 tabular-nums">{list.length}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreatingFor(cat)}
                    className="text-[11px] text-gray-700 hover:text-gray-900 bg-white border border-gray-200 hover:border-gray-300 rounded px-2 py-1 transition-colors"
                  >
                    + Add account
                  </button>
                </header>
                {list.length === 0 ? (
                  <div className="px-4 py-6 text-[12px] text-gray-400 italic">
                    No {CATEGORY_LABELS[cat].toLowerCase()} accounts in this view.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-[12px]">
                    <thead className="text-[11px] text-gray-500 bg-gray-50/50">
                      <tr>
                        <th className="text-left font-normal px-4 py-1.5 w-[200px]">Code</th>
                        <th className="text-left font-normal px-3 py-1.5">Description</th>
                        <th className="text-left font-normal px-3 py-1.5 w-[180px]">Group</th>
                        <th className="text-left font-normal px-3 py-1.5 w-[80px]">Currency</th>
                        <th className="text-left font-normal px-3 py-1.5 w-[60px]">Entity</th>
                        <th className="text-right font-normal px-3 py-1.5 w-[120px]">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((acc) => (
                        <tr
                          key={acc.code}
                          className={`border-t border-gray-50 hover:bg-gray-50/60 ${acc.archived ? "opacity-50" : ""}`}
                        >
                          <td className="px-4 py-2 font-mono text-[11px] tabular-nums text-gray-900">{acc.code}</td>
                          <td className="px-3 py-2 text-gray-800">{acc.description}</td>
                          <td className="px-3 py-2 text-gray-600 text-[11px]">
                            {acc.group_main}
                            {acc.group_sub ? <span className="text-gray-400"> · {acc.group_sub}</span> : null}
                          </td>
                          <td className="px-3 py-2 text-gray-600 tabular-nums">{acc.currency ?? "—"}</td>
                          <td className="px-3 py-2 text-gray-600 uppercase text-[11px]">{acc.entity ?? "—"}</td>
                          <td className="px-3 py-2 text-right">
                            {acc.archived ? (
                              <button
                                type="button"
                                onClick={() => handleUnarchive(acc.code)}
                                className="text-[11px] text-emerald-700 hover:text-emerald-800"
                              >
                                Restore
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleArchive(acc.code)}
                                className="text-[11px] text-gray-500 hover:text-rose-700"
                              >
                                Archive
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Create modal */}
      {creatingFor && (
        <AccountCreateModal
          defaultCategory={creatingFor}
          onClose={() => setCreatingFor(null)}
          onCreated={() => {
            setCreatingFor(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

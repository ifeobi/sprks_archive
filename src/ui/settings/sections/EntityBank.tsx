"use client";

/* ═══ EntityBank — Bank & Cash section ═══

   Lists bank accounts for the entity. Bank ledger transactions live under
   the entity's Accounting → Bank Ledger nav item; this panel is the
   *configuration* side: account names, IBANs, currency assignments.

   Used by: BR, OJ, GD */

import { defaultEntities, type EntityConfig, type BankAccount } from "@/data/entity-config";
import { useToast } from "@/ui/Toast";
import { PhaseBBanner } from "./PhaseBBanner";
import { useSprksNavigate } from "@/ui/chrome/Chrome";

/* ─── Props ─── */

type EntityBankProps = {
  entity: "br" | "oj" | "gd";
  /** Dismiss the host drawer (dashboard ⚙) before navigating to the
      registry editor. No-op in the hub. */
  onClose?: () => void;
};

/* ─── Helpers ─── */

function getEntity(id: "br" | "oj" | "gd"): EntityConfig | undefined {
  return defaultEntities.find((e) => e.id === id);
}

function entityCurrencySymbol(currency?: string): string {
  if (currency === "USD") return "$";
  if (currency === "GBP") return "£";
  if (currency === "AED") return "AED ";
  return "€";
}

/* ─── Component ─── */

export function EntityBank({ entity, onClose }: EntityBankProps) {
  const toast = useToast();
  const nav = useSprksNavigate();
  const ent = getEntity(entity);

  if (!ent) {
    return (
      <div className="max-w-md p-6 text-center text-[12px] text-gray-400">
        Entity not found in <code className="bg-gray-100 px-1 py-0.5 rounded">defaultEntities</code>.
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] text-gray-500 mb-1">
          Bank accounts assigned to this entity. Day-to-day transactions and reconciliation
          live in the entity&apos;s <span className="font-medium">Accounting → Bank Ledger</span>.
        </div>
        <button
          type="button"
          onClick={() => { onClose?.(); nav({ kind: "operations", tab: "entities" }); }}
          className="shrink-0 text-[10.5px] px-2 py-1 rounded-md border border-gray-300 bg-white text-gray-700 hover:border-gray-500 hover:text-gray-900 transition-colors font-medium whitespace-nowrap"
          title="Open the single Entities register to edit this entity's bank accounts"
        >
          Edit in Entities →
        </button>
      </div>
      <PhaseBBanner reason="This panel is read-only — the + Add bank account, + Add cash box, and per-row Edit buttons below still only toast (no persistence). Edit bank accounts in the Entities register (button above)." />

      {ent.bankAccounts.length > 0 ? (
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
                <th className="px-3 py-2 text-left">Bank</th>
                <th className="px-3 py-2 text-left">Label</th>
                <th className="px-3 py-2 text-left">IBAN</th>
                <th className="px-3 py-2 text-left">Currency</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {ent.bankAccounts.map((acct: BankAccount) => (
                <tr key={acct.id} className="border-b border-gray-100 hover:bg-gray-50/60 group">
                  <td className="px-3 py-2 font-medium text-gray-800">{acct.bankName}</td>
                  <td className="px-3 py-2 text-gray-600">{acct.label}</td>
                  <td className="px-3 py-2 font-mono text-[10px] text-gray-500">{acct.iban}</td>
                  <td className="px-3 py-2">
                    <span className="text-[10px] font-mono bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded">
                      {entityCurrencySymbol(acct.currency)} {acct.currency}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      onClick={() => toast.show(`Edit ${acct.bankName} — opens in Phase B`, "info")}
                      className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-6 text-center text-[11px] text-gray-400">
          No bank accounts configured for {ent.name}.
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          onClick={() => toast.show("Add bank account — opens in Phase B", "info")}
          className="px-2.5 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
        >
          + Add bank account
        </button>
        <button
          onClick={() => toast.show("Add cash box — opens in Phase B", "info")}
          className="px-2.5 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
        >
          + Add cash box
        </button>
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Phase A: bank accounts come from <code className="bg-gray-100 px-1 py-0.5 rounded">defaultEntities</code> in
        <code className="bg-gray-100 px-1 py-0.5 rounded">entity-config.ts</code>.
        Phase B: persists to <code className="bg-gray-100 px-1 py-0.5 rounded">/settings/entity/{entity}/bank-accounts</code>.
      </div>
    </div>
  );
}

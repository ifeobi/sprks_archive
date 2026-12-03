"use client";

/* Settings → Buy-back Policies. Per-entity buy-back eligibility,
   reference anchors, pre-committed clause defaults, and approval
   thresholds. Same shape as Trust Tier / Memo / Return tabs.

   Edit support persists to sprks.policy-overrides.v1 and flows to the
   Buy-back Inquiry detail at the point of quoting. */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { formatNumber, formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  ENTITY_BUYBACK_POLICIES,
  SYSTEM_FALLBACK_BUYBACK_POLICY,
  resolveBuyBackPolicy,
  formatBuyBackPolicySummary,
  type BuyBackPolicy,
  type ApprovalLevel,
  type InsuranceModel,
} from "@/data/buy-back-policies";
import type { TrustTier } from "@/data/trust-tier-policies";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";

type EntityCode = "br" | "oj" | "gd";

function fmtEur(n: number): string {
  const cfg = readLocaleFromStorage();
  const symAfter =
    cfg.preset === "european" ||
    (cfg.preset === "custom" && cfg.custom?.currencyPosition === "after");
  if (n >= 1_000_000) {
    const num = formatNumber(n / 1_000_000, { decimals: 1, locale: cfg });
    return symAfter ? `${num} M €` : `€${num}M`;
  }
  if (n >= 1_000) {
    const num = formatNumber(Math.round(n / 1_000), { locale: cfg });
    return symAfter ? `${num} K €` : `€${num}K`;
  }
  return formatMoney(n, "EUR", { decimals: 0, locale: cfg });
}

/* ─── Edit drawer ─── */

function EditDrawer({ overrideKey, baseline, onClose }: { overrideKey: string; baseline: BuyBackPolicy; onClose: () => void }) {
  const existing = getPolicyOverride<BuyBackPolicy>(overrideKey) ?? {};
  const [minTier, setMinTier] = useState<TrustTier>(existing.minTier ?? baseline.minTier);
  const [rapDiscountReferencePct, setRapDiscount] = useState<string>(String(existing.rapDiscountReferencePct ?? baseline.rapDiscountReferencePct));
  const [jewelryDepreciationPctPerYear, setJewelryDep] = useState<string>(String(existing.jewelryDepreciationPctPerYear ?? baseline.jewelryDepreciationPctPerYear));
  const [offerValidityDays, setOfferDays] = useState<string>(String(existing.offerValidityDays ?? baseline.offerValidityDays));
  const [approvalAboveEur, setApprovalAbove] = useState<string>(String(existing.approvalAboveEur ?? baseline.approvalAboveEur));
  const [approvalLevel, setApprovalLevel] = useState<ApprovalLevel>(existing.approvalLevel ?? baseline.approvalLevel);
  const [insurance, setInsurance] = useState<InsuranceModel>(existing.insurance ?? baseline.insurance);
  const [clausePct, setClausePct] = useState<string>(String(existing.preCommittedClause?.defaultPct ?? baseline.preCommittedClause.defaultPct));
  const [clauseMonths, setClauseMonths] = useState<string>(String(existing.preCommittedClause?.defaultWindowMonths ?? baseline.preCommittedClause.defaultWindowMonths));
  const [clauseText, setClauseText] = useState<string>(existing.preCommittedClause?.defaultText ?? baseline.preCommittedClause.defaultText);
  const [note, setNote] = useState<string>(existing.note ?? baseline.note ?? "");

  const handleSave = () => {
    const patch: Partial<BuyBackPolicy> = {
      minTier,
      rapDiscountReferencePct: parseFloat(rapDiscountReferencePct) || 0,
      jewelryDepreciationPctPerYear: parseFloat(jewelryDepreciationPctPerYear) || 0,
      offerValidityDays: parseInt(offerValidityDays, 10) || 0,
      approvalAboveEur: parseInt(approvalAboveEur, 10) || 0,
      approvalLevel,
      insurance,
      preCommittedClause: {
        defaultPct: parseFloat(clausePct) || 0,
        defaultWindowMonths: parseInt(clauseMonths, 10) || 0,
        defaultText: clauseText,
      },
      ...(note ? { note } : {}),
    };
    setPolicyOverride(overrideKey, patch);
    onClose();
  };

  const handleReset = () => {
    clearPolicyOverride(overrideKey);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[520px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">Edit buy-back policy</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{overrideKey}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Min tier eligible</label>
            <select value={minTier} onChange={(e) => setMinTier(e.target.value as TrustTier)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="vip">vip</option>
              <option value="established">established</option>
              <option value="new-strong">new-strong</option>
              <option value="new-weak">new-weak</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Rap discount reference (%)</label>
            <NumberField kind="percent" value={rapDiscountReferencePct === "" ? null : Number(rapDiscountReferencePct)} onChange={(n) => setRapDiscount(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Jewelry depreciation (%/yr)</label>
            <NumberField kind="percent" value={jewelryDepreciationPctPerYear === "" ? null : Number(jewelryDepreciationPctPerYear)} onChange={(n) => setJewelryDep(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Offer validity (days)</label>
            <NumberField kind="plain" value={offerValidityDays === "" ? null : Number(offerValidityDays)} onChange={(n) => setOfferDays(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Approval threshold (EUR)</label>
            <NumberField kind="money" decimals={0} value={approvalAboveEur === "" ? null : Number(approvalAboveEur)} onChange={(n) => setApprovalAbove(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Approval level</label>
            <select value={approvalLevel} onChange={(e) => setApprovalLevel(e.target.value as ApprovalLevel)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="operator">operator</option>
              <option value="manager">manager</option>
              <option value="admin">admin</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Insurance</label>
            <select value={insurance} onChange={(e) => setInsurance(e.target.value as InsuranceModel)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="default">default</option>
              <option value="uplift">uplift</option>
              <option value="full-replacement">full-replacement</option>
            </select>
          </div>
          <div className="pt-2 border-t border-gray-100">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-2">Pre-committed clause defaults</div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Pct of SI value</label>
                <NumberField kind="percent" value={clausePct === "" ? null : Number(clausePct)} onChange={(n) => setClausePct(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Window (months)</label>
                <NumberField kind="plain" value={clauseMonths === "" ? null : Number(clauseMonths)} onChange={(n) => setClauseMonths(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-gray-600">Clause text</label>
                <textarea value={clauseText} onChange={(e) => setClauseText(e.target.value)} rows={3} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-gray-600">Note</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
          </div>
        </div>
        <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between gap-2">
          <button onClick={handleReset} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">
            Reset to spec default
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">
              Cancel
            </button>
            <button onClick={handleSave} className="px-3 py-1.5 text-[12px] rounded-md font-medium text-white bg-gray-900 hover:bg-gray-800">
              Save override
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PolicyCard({ title, subtitle, policy, tone, overrideKey, onEdit }: { title: string; subtitle: string; policy: BuyBackPolicy; tone: "emerald" | "blue" | "orange" | "gray"; overrideKey?: string; onEdit?: (key: string, baseline: BuyBackPolicy) => void }) {
  const toneClass =
    tone === "emerald" ? "border-emerald-200 bg-emerald-50/30"
    : tone === "blue" ? "border-blue-200 bg-blue-50/30"
    : tone === "orange" ? "border-orange-200 bg-orange-50/30"
    : "border-gray-200 bg-gray-50/30";
  const edited = overrideKey ? hasPolicyOverride(overrideKey) : false;
  const stored = overrideKey ? getPolicyOverride<BuyBackPolicy>(overrideKey) : undefined;
  const displayed: BuyBackPolicy = stored
    ? { ...policy, ...stored, preCommittedClause: { ...policy.preCommittedClause, ...(stored.preCommittedClause ?? {}) } }
    : policy;
  return (
    <div className={`border rounded-lg p-3 ${toneClass}`}>
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <div className="text-[12px] font-semibold text-gray-900 flex items-center gap-1.5">
            {title}
            {edited && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-100 text-amber-700" title="Local override active">
                edited
              </span>
            )}
          </div>
          <div className="text-[10px] text-gray-500 mt-0.5">{subtitle}</div>
        </div>
        <div className="flex items-start gap-2 shrink-0">
          <div className="text-[10px] font-medium text-gray-600 text-right max-w-[260px]">
            {formatBuyBackPolicySummary(displayed)}
          </div>
          {overrideKey && onEdit && (
            <button onClick={() => onEdit(overrideKey, policy)} className="text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-white text-gray-600 shrink-0" title="Edit this policy">
              Edit
            </button>
          )}
        </div>
      </div>
      {displayed.note && <div className="text-[10px] text-gray-500 leading-relaxed">{displayed.note}</div>}
      <div className="mt-2 pt-2 border-t border-gray-100 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
        <div className="flex justify-between"><span className="text-gray-400">Min tier</span><span className="font-medium text-gray-700">{displayed.minTier}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Rap reference</span><span className="font-medium text-gray-700 tabular-nums">{formatNumber(displayed.rapDiscountReferencePct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Jewelry depreciation</span><span className="font-medium text-gray-700 tabular-nums">{formatNumber(displayed.jewelryDepreciationPctPerYear, { maxDecimals: 2, locale: readLocaleFromStorage() })}%/yr</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Offer validity</span><span className="font-medium text-gray-700 tabular-nums">{displayed.offerValidityDays}d</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Approval ≥</span><span className="font-medium text-gray-700 tabular-nums">{fmtEur(displayed.approvalAboveEur)} <span className="text-gray-400">({displayed.approvalLevel})</span></span></div>
        <div className="flex justify-between"><span className="text-gray-400">Insurance</span><span className="font-medium text-gray-700">{displayed.insurance}</span></div>
      </div>
      <div className="mt-2 pt-2 border-t border-gray-100 text-[10px]">
        <div className="text-gray-400 mb-1">Pre-committed clause defaults</div>
        <div className="flex items-center gap-3 mb-1">
          <span className="text-gray-500">Pct: <span className="font-medium text-gray-700 tabular-nums">{formatNumber(displayed.preCommittedClause.defaultPct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%</span></span>
          <span className="text-gray-500">Window: <span className="font-medium text-gray-700 tabular-nums">{displayed.preCommittedClause.defaultWindowMonths}mo</span></span>
        </div>
        <div className="text-gray-500 leading-relaxed italic">"{displayed.preCommittedClause.defaultText}"</div>
      </div>
    </div>
  );
}

export function BuyBackPoliciesTab() {
  useLocaleConfig(); // live-flip money when the operator changes locale
  usePolicyOverridesTick();
  const [tryEntity, setTryEntity] = useState<EntityCode>("br");
  const resolved = resolveBuyBackPolicy({ entity: tryEntity });
  const [editing, setEditing] = useState<{ key: string; baseline: BuyBackPolicy } | null>(null);
  const handleEdit = (key: string, baseline: BuyBackPolicy) => setEditing({ key, baseline });

  const entities: Array<{ code: EntityCode; label: string; tone: "emerald" | "blue" | "orange" }> = [
    { code: "br", label: "SampleTradingCo", tone: "emerald" },
    { code: "oj", label: "SampleJewelryCo", tone: "blue" },
    { code: "gd", label: "SampleRetailCo", tone: "orange" },
  ];

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-5">
        <div className="text-[18px] font-semibold text-gray-900">Buy-back Policies</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[760px]">
          Three layers, most-specific wins: <span className="font-medium">Per-counterparty override → Per-entity default → System fallback.</span>
          Drives buy-back eligibility, offer-time reference anchors, pre-committed clause defaults, and approval thresholds.
          Per the spec, there is <span className="font-medium">no auto-default offer percentage</span> — operator quotes each price using the reference data plus live market signals.
        </div>
      </div>

      {/* ── Live resolver ── */}
      <div className="bg-white border border-blue-200 rounded-lg p-4 mb-6">
        <div className="text-[11px] font-semibold text-blue-700 uppercase tracking-wider mb-3">Try a resolution</div>
        <div className="flex items-center gap-3 mb-3">
          <label className="text-[11px] text-gray-600">Entity</label>
          <select
            value={tryEntity}
            onChange={(e) => setTryEntity(e.target.value as EntityCode)}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            {entities.map((e) => <option key={e.code} value={e.code}>{e.label}</option>)}
          </select>
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Resolved policy · {resolved.layerLabel}</div>
          <div className="text-[14px] font-semibold text-gray-900 mb-2">{formatBuyBackPolicySummary(resolved.policy)}</div>
          {resolved.policy.note && <div className="text-[11px] text-gray-600">{resolved.policy.note}</div>}
        </div>
      </div>

      {/* ── Per-entity defaults (Layer 2) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Per-entity defaults</div>
          <div className="text-[10px] text-gray-400">Layer 2 — drives the buy-back workflow per entity.</div>
        </div>
        <div className="grid grid-cols-1 gap-3">
          {entities.map(({ code, label, tone }) => (
            <PolicyCard
              key={code}
              title={label}
              subtitle={code.toUpperCase()}
              policy={ENTITY_BUYBACK_POLICIES[code]}
              tone={tone}
              overrideKey={`buy-back:entity:${code}`}
              onEdit={handleEdit}
            />
          ))}
        </div>
      </div>

      {/* ── System fallback ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">System fallback</div>
          <div className="text-[10px] text-gray-400">Layer 3 — applies only when no entity policy exists.</div>
        </div>
        <PolicyCard
          title="Conservative floor"
          subtitle="Hard-coded fallback"
          policy={SYSTEM_FALLBACK_BUYBACK_POLICY}
          tone="gray"
          overrideKey="buy-back:fallback"
          onEdit={handleEdit}
        />
      </div>

      {editing && (
        <EditDrawer
          overrideKey={editing.key}
          baseline={editing.baseline}
          onClose={() => setEditing(null)}
        />
      )}

      <div className="text-[10px] text-gray-400 mt-6 max-w-[760px] leading-relaxed">
        Edits persist locally via localStorage (sprks.policy-overrides.v1) and flow through every consumer
        (Buy-back Inquiry detail, offer reference anchors, pre-committed clause autofill on SI). Counterparty-level
        overrides will live on the Contact record.
      </div>
    </div>
  );
}

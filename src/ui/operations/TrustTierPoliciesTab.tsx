"use client";

/* Settings → Trust Tier Policies. Read-only display of the
   counterparty trust-tier engine + a live resolver showing how a
   given entity + tier (+ optional contact override) resolves.

   Mirrors the shape of ReturnPoliciesTab — same conventions, same
   layout (resolver on top, then layer cards below). */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { formatNumber, formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  TIER_DEFAULT_POLICIES,
  ENTITY_TIER_OVERRIDES,
  TRUST_TIER_LABELS,
  TRUST_TIER_BLURB,
  resolveTrustTierPolicy,
  formatTrustTierSummary,
  type TrustTier,
  type TrustTierPolicy,
  type ProformaRequirement,
  type PaymentTiming,
  type ApprovalThreshold,
  type InsuranceRequirement,
} from "@/data/trust-tier-policies";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";

/* ─── Edit drawer ─── */

function EditDrawer({ overrideKey, baseline, onClose }: { overrideKey: string; baseline: TrustTierPolicy; onClose: () => void }) {
  const existing = getPolicyOverride<TrustTierPolicy>(overrideKey) ?? {};
  const [proforma, setProforma] = useState<ProformaRequirement>(existing.proforma ?? baseline.proforma);
  const [payment, setPayment] = useState<PaymentTiming>(existing.paymentTiming ?? baseline.paymentTiming);
  const [credit, setCredit] = useState<string>(String(existing.creditLimitEur ?? baseline.creditLimitEur));
  const [approvalAbove, setApprovalAbove] = useState<string>(String(existing.approvalAboveEur ?? baseline.approvalAboveEur));
  const [approvalLevel, setApprovalThreshold] = useState<ApprovalThreshold>(existing.approvalLevel ?? baseline.approvalLevel);
  const [insurance, setInsurance] = useState<InsuranceRequirement>(existing.insurance ?? baseline.insurance);

  const handleSave = () => {
    const patch: Partial<TrustTierPolicy> = {
      proforma,
      paymentTiming: payment,
      creditLimitEur: parseInt(credit, 10) || 0,
      approvalAboveEur: parseInt(approvalAbove, 10) || 0,
      approvalLevel,
      insurance,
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
      <div className="bg-white rounded-lg shadow-xl w-[480px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">Edit policy</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{overrideKey}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Pro forma</label>
            <select value={proforma} onChange={(e) => setProforma(e.target.value as ProformaRequirement)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="skip">skip</option>
              <option value="optional">optional</option>
              <option value="recommended">recommended</option>
              <option value="required">required</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Payment timing</label>
            <select value={payment} onChange={(e) => setPayment(e.target.value as PaymentTiming)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="ship-before-pay">ship-before-pay</option>
              <option value="pay-on-delivery">pay-on-delivery</option>
              <option value="pay-before-ship">pay-before-ship</option>
              <option value="pay-up-front-full">pay-up-front-full</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Credit limit (EUR)</label>
            <NumberField kind="money" decimals={0} value={credit === "" ? null : Number(credit)} onChange={(n) => setCredit(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Approval threshold (EUR)</label>
            <NumberField kind="money" decimals={0} value={approvalAbove === "" ? null : Number(approvalAbove)} onChange={(n) => setApprovalAbove(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Approval level</label>
            <select value={approvalLevel} onChange={(e) => setApprovalThreshold(e.target.value as ApprovalThreshold)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="operator">operator</option>
              <option value="manager">manager</option>
              <option value="admin">admin</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Insurance</label>
            <select value={insurance} onChange={(e) => setInsurance(e.target.value as InsuranceRequirement)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="default">default</option>
              <option value="uplift">uplift</option>
              <option value="mandatory-full">mandatory-full</option>
            </select>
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

type EntityCode = "br" | "oj" | "gd";

const TIERS: TrustTier[] = ["vip", "established", "new-strong", "new-weak"];

function fmtEur(n: number): string {
  if (n === 0) return "—";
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

function PolicyCard({ title, subtitle, policy, tone, overrideKey, onEdit }: { title: string; subtitle: string; policy: TrustTierPolicy; tone: "emerald" | "blue" | "orange" | "rose" | "gray"; overrideKey?: string; onEdit?: (key: string, baseline: TrustTierPolicy) => void }) {
  const toneClass =
    tone === "emerald" ? "border-emerald-200 bg-emerald-50/30"
    : tone === "blue" ? "border-blue-200 bg-blue-50/30"
    : tone === "orange" ? "border-orange-200 bg-orange-50/30"
    : tone === "rose" ? "border-rose-200 bg-rose-50/30"
    : "border-gray-200 bg-gray-50/30";
  const edited = overrideKey ? hasPolicyOverride(overrideKey) : false;
  const displayed: TrustTierPolicy = edited && overrideKey
    ? { ...policy, ...(getPolicyOverride<TrustTierPolicy>(overrideKey) ?? {}) }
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
          <div className="text-[10px] font-medium text-gray-600 text-right max-w-[210px]">
            {formatTrustTierSummary(displayed)}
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
        <div className="flex justify-between"><span className="text-gray-400">Pro forma</span><span className="font-medium text-gray-700">{displayed.proforma}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Payment</span><span className="font-medium text-gray-700">{displayed.paymentTiming}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Credit limit</span><span className="font-medium text-gray-700 tabular-nums">{fmtEur(displayed.creditLimitEur)}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Approval ≥</span><span className="font-medium text-gray-700 tabular-nums">{fmtEur(displayed.approvalAboveEur)} <span className="text-gray-400">({displayed.approvalLevel})</span></span></div>
        <div className="col-span-2 flex justify-between"><span className="text-gray-400">Insurance</span><span className="font-medium text-gray-700">{displayed.insurance}</span></div>
      </div>
    </div>
  );
}

export function TrustTierPoliciesTab() {
  useLocaleConfig(); // live-flip money when the operator changes locale
  usePolicyOverridesTick();
  const [tryEntity, setTryEntity] = useState<EntityCode>("br");
  const [tryTier, setTryTier] = useState<TrustTier>("vip");
  const resolved = resolveTrustTierPolicy({ entity: tryEntity, tier: tryTier });
  const [editing, setEditing] = useState<{ key: string; baseline: TrustTierPolicy } | null>(null);
  const handleEdit = (key: string, baseline: TrustTierPolicy) => setEditing({ key, baseline });

  const entities: Array<{ code: EntityCode; label: string }> = [
    { code: "br", label: "SampleTradingCo" },
    { code: "oj", label: "SampleJewelryCo" },
    { code: "gd", label: "SampleRetailCo" },
  ];

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-5">
        <div className="text-[18px] font-semibold text-gray-900">Trust Tier Policies</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[760px]">
          Three layers, most-specific wins: <span className="font-medium">Per-contact override → Per-entity override → Tier default.</span>
          Drives PF requirement, payment timing, credit limit, approval threshold, and insurance default across Sales · Buy-back · Consignments · Returns.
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
          <label className="text-[11px] text-gray-600">Tier</label>
          <select
            value={tryTier}
            onChange={(e) => setTryTier(e.target.value as TrustTier)}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            {TIERS.map((t) => <option key={t} value={t}>{TRUST_TIER_LABELS[t]}</option>)}
          </select>
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Resolved policy · {resolved.layerLabel}</div>
          <div className="text-[14px] font-semibold text-gray-900 mb-2">{formatTrustTierSummary(resolved.policy)}</div>
          {resolved.policy.note && <div className="text-[11px] text-gray-600">{resolved.policy.note}</div>}
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[10px]">
            <div className="flex justify-between"><span className="text-gray-400">Credit limit</span><span className="font-medium text-gray-700 tabular-nums">{fmtEur(resolved.policy.creditLimitEur)}</span></div>
            <div className="flex justify-between"><span className="text-gray-400">Approval ≥</span><span className="font-medium text-gray-700 tabular-nums">{fmtEur(resolved.policy.approvalAboveEur)} <span className="text-gray-400">({resolved.policy.approvalLevel})</span></span></div>
            <div className="flex justify-between"><span className="text-gray-400">Insurance</span><span className="font-medium text-gray-700">{resolved.policy.insurance}</span></div>
            <div className="flex justify-between"><span className="text-gray-400">Pro forma</span><span className="font-medium text-gray-700">{resolved.policy.proforma}</span></div>
          </div>
        </div>
      </div>

      {/* ── Tier defaults (Layer 3) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Tier defaults</div>
          <div className="text-[10px] text-gray-400">Layer 3 — the four-tier baseline. Applies when no entity or contact override is set.</div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {TIERS.map((t) => (
            <PolicyCard
              key={t}
              title={TRUST_TIER_LABELS[t]}
              subtitle={TRUST_TIER_BLURB[t]}
              policy={TIER_DEFAULT_POLICIES[t]}
              tone={t === "vip" ? "emerald" : t === "established" ? "blue" : t === "new-strong" ? "orange" : "rose"}
              overrideKey={`trust-tier:tier:${t}`}
              onEdit={handleEdit}
            />
          ))}
        </div>
      </div>

      {/* ── Per-entity overrides (Layer 2) ──
          Renders all 12 entity × tier combos. Each combo can be in
          three states:
            (a) Seeded in ENTITY_TIER_OVERRIDES — full PolicyCard.
            (b) Operator-added via "+ Add override" — full PolicyCard
                with "added" subtitle (emerald tone).
            (c) Empty — placeholder with "+ Add override" CTA. */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Per-entity overrides</div>
          <div className="text-[10px] text-gray-400">Layer 2 — sparse. Set only when an entity bends the tier default for its own commercial reality.</div>
        </div>
        {(["br", "oj", "gd"] as EntityCode[]).map((ent) => (
          <div key={ent} className="mb-3">
            <div className="text-[11px] font-semibold text-gray-700 mb-1.5">{ent.toUpperCase()}</div>
            <div className="grid grid-cols-2 gap-3">
              {TIERS.map((t) => {
                const seedOverride = ENTITY_TIER_OVERRIDES[ent]?.[t];
                const overrideKey = `trust-tier:entity-on:${ent}:${t}`;
                const stored = getPolicyOverride<TrustTierPolicy>(overrideKey);
                const isOperatorAdded = !seedOverride && !!stored && Object.keys(stored).length > 0;
                if (seedOverride || isOperatorAdded) {
                  const merged = resolveTrustTierPolicy({ entity: ent, tier: t }).policy;
                  return (
                    <PolicyCard
                      key={`${ent}-${t}`}
                      title={`${ent.toUpperCase()} · ${TRUST_TIER_LABELS[t]}`}
                      subtitle={isOperatorAdded ? "Entity override · added by operator" : "Entity override on tier default"}
                      policy={merged}
                      tone={isOperatorAdded ? "emerald" : "gray"}
                      overrideKey={overrideKey}
                      onEdit={handleEdit}
                    />
                  );
                }
                return (
                  <div key={`${ent}-${t}`} className="border border-dashed border-gray-200 rounded-lg p-3 flex flex-col">
                    <div className="text-[12px] font-medium text-gray-700">{ent.toUpperCase()} · {TRUST_TIER_LABELS[t]}</div>
                    <div className="text-[10px] text-gray-400 mt-1 mb-2">No entity override — uses the {TRUST_TIER_LABELS[t].toLowerCase()} tier default.</div>
                    <button
                      onClick={() => handleEdit(overrideKey, TIER_DEFAULT_POLICIES[t])}
                      className="self-start text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
                    >
                      + Add override
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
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
        (inquiry detail banner, Sales / Buy-back / Consignments flows). Contact-level overrides live on the
        Contact record itself — the next step in cross-entity overlays.
      </div>
    </div>
  );
}

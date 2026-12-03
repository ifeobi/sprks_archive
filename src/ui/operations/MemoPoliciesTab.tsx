"use client";

/* Settings → Memo Policies. Read-only display of the memo-term +
   extension + force-close engine across BR / OJ / GD × out / in.
   Mirrors the shape of ReturnPoliciesTab + TrustTierPoliciesTab. */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import {
  ENTITY_MEMO_POLICIES,
  SYSTEM_FALLBACK_MEMO_POLICY,
  resolveMemoPolicy,
  formatMemoPolicySummary,
  type MemoPolicy,
  type MemoDirection,
  type ApprovalLevel,
} from "@/data/memo-policies";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";
import type { TrustTier } from "@/data/trust-tier-policies";

type EntityCode = "br" | "oj" | "gd";

/* ─── Edit drawer ─── */

function EditDrawer({ overrideKey, baseline, onClose }: { overrideKey: string; baseline: MemoPolicy; onClose: () => void }) {
  const existing = getPolicyOverride<MemoPolicy>(overrideKey) ?? {};
  const [defaultTermDays, setDefaultTermDays] = useState<number>(existing.defaultTermDays ?? baseline.defaultTermDays);
  const [extensionDays, setExtensionDays] = useState<number>(existing.extensionDays ?? baseline.extensionDays);
  const [maxExtensions, setMaxExtensions] = useState<number>(existing.maxExtensions ?? baseline.maxExtensions);
  const [forceCloseLevel, setForceCloseLevel] = useState<ApprovalLevel>(existing.forceCloseLevel ?? baseline.forceCloseLevel);
  const [minTier, setMinTier] = useState<TrustTier | "">(existing.minTier ?? baseline.minTier ?? "");
  const [shareSellThroughMargin, setShareSellThroughMargin] = useState<boolean>(existing.shareSellThroughMargin ?? baseline.shareSellThroughMargin);
  const [countsAgainstCredit, setCountsAgainstCredit] = useState<boolean>(existing.countsAgainstCredit ?? baseline.countsAgainstCredit);
  const [insurance, setInsurance] = useState<MemoPolicy["insurance"]>(existing.insurance ?? baseline.insurance);

  const handleSave = () => {
    const patch: Partial<MemoPolicy> = {
      defaultTermDays,
      extensionDays,
      maxExtensions,
      forceCloseLevel,
      minTier: (minTier === "" ? undefined : minTier) as MemoPolicy["minTier"],
      shareSellThroughMargin,
      countsAgainstCredit,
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
            <label className="text-gray-600">Default term (days)</label>
            <NumberField kind="plain" decimals={0} value={defaultTermDays} onChange={(n) => setDefaultTermDays(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Extension days</label>
            <NumberField kind="plain" decimals={0} value={extensionDays} onChange={(n) => setExtensionDays(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Max extensions</label>
            <NumberField kind="plain" decimals={0} value={maxExtensions} onChange={(n) => setMaxExtensions(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Force-close level</label>
            <select value={forceCloseLevel} onChange={(e) => setForceCloseLevel(e.target.value as ApprovalLevel)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="operator">operator</option>
              <option value="manager">manager</option>
              <option value="admin">admin</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Min trust tier</label>
            <select value={minTier} onChange={(e) => setMinTier(e.target.value as TrustTier | "")} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="">any</option>
              <option value="vip">vip</option>
              <option value="established">established</option>
              <option value="new-strong">new-strong</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Insurance</label>
            <select value={insurance} onChange={(e) => setInsurance(e.target.value as MemoPolicy["insurance"])} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="default">default</option>
              <option value="uplift">uplift</option>
              <option value="mandatory-full">mandatory-full</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Share sell-through margin</label>
            <input type="checkbox" checked={shareSellThroughMargin} onChange={(e) => setShareSellThroughMargin(e.target.checked)} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Counts against credit limit</label>
            <input type="checkbox" checked={countsAgainstCredit} onChange={(e) => setCountsAgainstCredit(e.target.checked)} />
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

function PolicyCard({ title, subtitle, policy, tone, overrideKey, onEdit }: { title: string; subtitle: string; policy: MemoPolicy; tone: "emerald" | "blue" | "orange" | "gray"; overrideKey?: string; onEdit?: (key: string, baseline: MemoPolicy) => void }) {
  const toneClass =
    tone === "emerald" ? "border-emerald-200 bg-emerald-50/30"
    : tone === "blue" ? "border-blue-200 bg-blue-50/30"
    : tone === "orange" ? "border-orange-200 bg-orange-50/30"
    : "border-gray-200 bg-gray-50/30";
  const edited = overrideKey ? hasPolicyOverride(overrideKey) : false;
  const displayed: MemoPolicy = edited && overrideKey
    ? { ...policy, ...(getPolicyOverride<MemoPolicy>(overrideKey) ?? {}) }
    : policy;
  return (
    <div className={`border rounded-lg p-3 ${toneClass}`}>
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <div className="text-[12px] font-semibold text-gray-900 flex items-center gap-1.5">
            {title}
            {edited && <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-100 text-amber-700" title="Local override active">edited</span>}
          </div>
          <div className="text-[10px] text-gray-500 mt-0.5">{subtitle}</div>
        </div>
        <div className="flex items-start gap-2 shrink-0">
          <div className="text-[10px] font-medium text-gray-600 text-right max-w-[230px]">
            {formatMemoPolicySummary(displayed)}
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
        <div className="flex justify-between"><span className="text-gray-400">Default term</span><span className="font-medium text-gray-700 tabular-nums">{displayed.defaultTermDays}d</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Extensions</span><span className="font-medium text-gray-700 tabular-nums">{displayed.maxExtensions} × {displayed.extensionDays}d</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Force-close</span><span className="font-medium text-gray-700">{displayed.forceCloseLevel}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Min tier</span><span className="font-medium text-gray-700">{displayed.minTier ?? "any"}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Insurance</span><span className="font-medium text-gray-700">{displayed.insurance}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Counts vs. credit</span><span className="font-medium text-gray-700">{displayed.countsAgainstCredit ? "yes" : "no"}</span></div>
        <div className="col-span-2 flex justify-between"><span className="text-gray-400">Share sell-through</span><span className="font-medium text-gray-700">{displayed.shareSellThroughMargin ? "yes" : "opaque"}</span></div>
      </div>
    </div>
  );
}

export function MemoPoliciesTab() {
  usePolicyOverridesTick();
  const [tryEntity, setTryEntity] = useState<EntityCode>("oj");
  const [tryDirection, setTryDirection] = useState<MemoDirection>("out");
  const resolved = resolveMemoPolicy({ entity: tryEntity, direction: tryDirection });
  const [editing, setEditing] = useState<{ key: string; baseline: MemoPolicy } | null>(null);
  const handleEdit = (key: string, baseline: MemoPolicy) => setEditing({ key, baseline });

  const entities: Array<{ code: EntityCode; label: string; tone: "emerald" | "blue" | "orange" }> = [
    { code: "br", label: "SampleTradingCo", tone: "emerald" },
    { code: "oj", label: "SampleJewelryCo", tone: "blue" },
    { code: "gd", label: "SampleRetailCo", tone: "orange" },
  ];

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-5">
        <div className="text-[18px] font-semibold text-gray-900">Memo Policies</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[760px]">
          Three layers, most-specific wins: <span className="font-medium">Per-counterparty override → Per-entity per-direction default → System fallback.</span>
          Drives default memo term, extension limits, force-close authorization, sell-through transparency, and credit-line interaction across CO out (we lend) + CI in (we receive).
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
          <label className="text-[11px] text-gray-600">Direction</label>
          <select
            value={tryDirection}
            onChange={(e) => setTryDirection(e.target.value as MemoDirection)}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="out">CO out — we lend goods</option>
            <option value="in">CI in — counterparty lends to us</option>
          </select>
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Resolved policy · {resolved.layerLabel}</div>
          <div className="text-[14px] font-semibold text-gray-900 mb-2">{formatMemoPolicySummary(resolved.policy)}</div>
          {resolved.policy.note && <div className="text-[11px] text-gray-600 mb-2">{resolved.policy.note}</div>}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[10px] mt-2">
            <div className="flex justify-between"><span className="text-gray-400">Default term</span><span className="font-medium text-gray-700 tabular-nums">{resolved.policy.defaultTermDays}d</span></div>
            <div className="flex justify-between"><span className="text-gray-400">Extensions</span><span className="font-medium text-gray-700 tabular-nums">{resolved.policy.maxExtensions} × {resolved.policy.extensionDays}d</span></div>
            <div className="flex justify-between"><span className="text-gray-400">Force-close</span><span className="font-medium text-gray-700">{resolved.policy.forceCloseLevel}</span></div>
            <div className="flex justify-between"><span className="text-gray-400">Min tier</span><span className="font-medium text-gray-700">{resolved.policy.minTier ?? "any"}</span></div>
          </div>
        </div>
      </div>

      {/* ── Per-entity defaults (Layer 2) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Per-entity defaults</div>
          <div className="text-[10px] text-gray-400">Layer 2 — entity × direction matrix. Each cell carries its own term, extensions, force-close, sell-through, insurance.</div>
        </div>
        {entities.map(({ code, label, tone }) => (
          <div key={code} className="mb-4">
            <div className="text-[11px] font-semibold text-gray-700 mb-1.5">{label}</div>
            <div className="grid grid-cols-2 gap-3">
              <PolicyCard
                title="CO out — we lend"
                subtitle={`${code.toUpperCase()} → counterparty`}
                policy={ENTITY_MEMO_POLICIES[code].out}
                tone={tone}
                overrideKey={`memo:entity-direction:${code}:out`}
                onEdit={handleEdit}
              />
              <PolicyCard
                title="CI in — they lend"
                subtitle={`counterparty → ${code.toUpperCase()}`}
                policy={ENTITY_MEMO_POLICIES[code].in}
                tone={tone}
                overrideKey={`memo:entity-direction:${code}:in`}
                onEdit={handleEdit}
              />
            </div>
          </div>
        ))}
      </div>

      {/* ── System fallback (Layer 3) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">System fallback</div>
          <div className="text-[10px] text-gray-400">Layer 3 — applies only when no entity policy exists for the direction.</div>
        </div>
        <PolicyCard title="Conservative floor" subtitle="Hard-coded fallback" policy={SYSTEM_FALLBACK_MEMO_POLICY} tone="gray" overrideKey="memo:fallback" onEdit={handleEdit} />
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
        (CO/CI doc detail banner, Open Memos tile). Per-counterparty overrides live on the Contact record.
      </div>
    </div>
  );
}

"use client";

/* Settings → Return Policies. 4-layer policy hierarchy + live
   resolver + per-card edit drawer. Edits persist via
   sprks.policy-overrides.v1; the resolved policy across consumers
   (inquiry detail banner, storefront button, exception-review) re-reads
   on every override change. Reset-to-default per card. */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import {
  SYSTEM_FALLBACK_POLICY,
  ENTITY_DEFAULT_POLICIES,
  ITEM_GROUP_POLICIES,
  ITEM_GROUP_LABELS,
  resolveReturnPolicy,
  formatReturnPolicySummary,
  type ReturnPolicy,
  type ReturnableMode,
  type ItemGroup,
} from "@/data/return-policies";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";

/* ─── Edit drawer ─── */

function EditDrawer({ overrideKey, baseline, onClose }: { overrideKey: string; baseline: ReturnPolicy; onClose: () => void }) {
  const existing = getPolicyOverride<ReturnPolicy>(overrideKey) ?? {};
  const [returnable, setReturnable] = useState<ReturnableMode>(existing.returnable ?? baseline.returnable);
  const [windowDays, setWindowDays] = useState<number | null>(
    existing.windowDays !== undefined ? existing.windowDays : (baseline.windowDays ?? null),
  );
  const [feeKind, setFeeKind] = useState<"none" | "percent" | "flat">(existing.restockingFee?.kind ?? baseline.restockingFee.kind);
  const [feePct, setFeePct] = useState<number>(
    existing.restockingFee?.kind === "percent" ? existing.restockingFee.pct : baseline.restockingFee.kind === "percent" ? baseline.restockingFee.pct : 0,
  );
  const [feeFlat, setFeeFlat] = useState<number>(
    existing.restockingFee?.kind === "flat" ? existing.restockingFee.amount : baseline.restockingFee.kind === "flat" ? baseline.restockingFee.amount : 0,
  );
  const [shipping, setShipping] = useState<ReturnPolicy["shippingCoverage"]>(existing.shippingCoverage ?? baseline.shippingCoverage);
  const [overrideAllowed, setOverrideAllowed] = useState<boolean>(existing.overrideAllowed ?? baseline.overrideAllowed);

  const handleSave = () => {
    const patch: Partial<ReturnPolicy> = {
      returnable,
      windowDays,
      restockingFee:
        feeKind === "none" ? { kind: "none" }
        : feeKind === "percent" ? { kind: "percent", pct: feePct }
        : { kind: "flat", amount: feeFlat, currency: "EUR" },
      shippingCoverage: shipping,
      overrideAllowed,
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
            <label className="text-gray-600">Returnable</label>
            <select value={returnable} onChange={(e) => setReturnable(e.target.value as ReturnableMode)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="yes">yes</option>
              <option value="no">no</option>
              <option value="faulty-only">faulty-only</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Window (days, blank = no return)</label>
            <NumberField kind="plain" decimals={0} value={windowDays} onChange={(n) => setWindowDays(n)} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Restocking fee</label>
            <select value={feeKind} onChange={(e) => setFeeKind(e.target.value as "none" | "percent" | "flat")} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="none">none</option>
              <option value="percent">% of value</option>
              <option value="flat">flat €</option>
            </select>
          </div>
          {feeKind === "percent" && (
            <div className="flex items-center justify-between gap-3">
              <label className="text-gray-600">Fee %</label>
              <NumberField kind="percent" value={feePct} onChange={(n) => setFeePct(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
            </div>
          )}
          {feeKind === "flat" && (
            <div className="flex items-center justify-between gap-3">
              <label className="text-gray-600">Flat amount (EUR)</label>
              <NumberField kind="money" decimals={0} value={feeFlat} onChange={(n) => setFeeFlat(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Shipping coverage</label>
            <select value={shipping} onChange={(e) => setShipping(e.target.value as ReturnPolicy["shippingCoverage"])} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="we-cover">we-cover</option>
              <option value="customer-covers">customer-covers</option>
              <option value="split">split</option>
              <option value="policy">policy (defer to shipping engine)</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Operator override allowed</label>
            <input type="checkbox" checked={overrideAllowed} onChange={(e) => setOverrideAllowed(e.target.checked)} />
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

function PolicyCard({ title, subtitle, policy, tone, overrideKey, onEdit }: { title: string; subtitle: string; policy: ReturnPolicy; tone: "emerald" | "blue" | "orange" | "gray"; overrideKey?: string; onEdit?: (key: string, baseline: ReturnPolicy) => void }) {
  const toneClass =
    tone === "emerald" ? "border-emerald-200 bg-emerald-50/30"
    : tone === "blue" ? "border-blue-200 bg-blue-50/30"
    : tone === "orange" ? "border-orange-200 bg-orange-50/30"
    : "border-gray-200 bg-gray-50/30";
  const edited = overrideKey ? hasPolicyOverride(overrideKey) : false;
  /* When edited, fold the override into the displayed policy so the
     card reflects the live state instead of the spec baseline. */
  const displayed: ReturnPolicy = edited && overrideKey
    ? { ...policy, ...(getPolicyOverride<ReturnPolicy>(overrideKey) ?? {}) }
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
          <div className="text-[10px] font-medium text-gray-600 text-right">
            {formatReturnPolicySummary(displayed)}
          </div>
          {overrideKey && onEdit && (
            <button
              onClick={() => onEdit(overrideKey, policy)}
              className="text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-white text-gray-600 shrink-0"
              title="Edit this policy"
            >
              Edit
            </button>
          )}
        </div>
      </div>
      <div className="text-[10px] text-gray-500 leading-relaxed">{displayed.note}</div>
      <div className="mt-2 pt-2 border-t border-gray-100 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
        <div className="flex justify-between"><span className="text-gray-400">Returnable</span><span className="font-medium text-gray-700">{displayed.returnable}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Window</span><span className="font-medium text-gray-700">{displayed.windowDays === null ? "—" : `${displayed.windowDays}d`}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Shipping</span><span className="font-medium text-gray-700">{displayed.shippingCoverage}</span></div>
        <div className="flex justify-between"><span className="text-gray-400">Override</span><span className="font-medium text-gray-700">{displayed.overrideAllowed ? "allowed" : "locked"}</span></div>
        {displayed.acceptedReasons.length > 0 && (
          <div className="col-span-2 flex flex-wrap gap-1 mt-1">
            <span className="text-gray-400">Reasons:</span>
            {displayed.acceptedReasons.map((r) => (
              <span key={r} className="px-1.5 py-0.5 rounded bg-white border border-gray-200 text-[9px] text-gray-600">{r}</span>
            ))}
          </div>
        )}
        {displayed.requiredProof.length > 0 && (
          <div className="col-span-2 flex flex-wrap gap-1 mt-0.5">
            <span className="text-gray-400">Proof:</span>
            {displayed.requiredProof.map((p) => (
              <span key={p} className="px-1.5 py-0.5 rounded bg-white border border-gray-200 text-[9px] text-gray-600">{p}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ReturnPoliciesTab() {
  /* Re-render whenever a localStorage override changes so cards +
     resolver preview reflect the live state. */
  usePolicyOverridesTick();

  const [tryEntity, setTryEntity] = useState<EntityCode>("oj");
  const [tryGroup, setTryGroup] = useState<ItemGroup | "none">("jewelry-bridal");
  const resolved = resolveReturnPolicy({
    entity: tryEntity,
    itemGroup: tryGroup === "none" ? undefined : tryGroup,
  });

  /* Edit-drawer state — null when closed, otherwise carries the
     override key + the spec-baseline policy to seed the form. */
  const [editing, setEditing] = useState<{ key: string; baseline: ReturnPolicy } | null>(null);
  const handleEdit = (key: string, baseline: ReturnPolicy) => setEditing({ key, baseline });

  const entities: Array<{ code: EntityCode; label: string }> = [
    { code: "br", label: "SampleTradingCo" },
    { code: "oj", label: "SampleJewelryCo" },
    { code: "gd", label: "SampleRetailCo" },
  ];

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-5">
        <div className="text-[18px] font-semibold text-gray-900">Return Policies</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[680px]">
          Four layers, most-specific wins: <span className="font-medium">Per-item override → Item-group policy → Entity default → System fallback.</span>
          Gates the self-service "+ Return" button on storefronts and the Returns kanban filter.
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
          <label className="text-[11px] text-gray-600">Item group</label>
          <select
            value={tryGroup}
            onChange={(e) => setTryGroup(e.target.value as ItemGroup | "none")}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="none">(no group)</option>
            {Object.entries(ITEM_GROUP_LABELS).map(([code, label]) => (
              <option key={code} value={code}>{label}</option>
            ))}
          </select>
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Resolved policy · {resolved.layerLabel}</div>
          <div className="text-[14px] font-semibold text-gray-900 mb-2">{formatReturnPolicySummary(resolved.policy)}</div>
          <div className="text-[11px] text-gray-600">{resolved.policy.note}</div>
          {resolved.policy.returnable !== "no" && (
            <div className="mt-2 text-[10px] text-emerald-700 font-medium">
              ✓ Storefront "+ Return" button shows for items at this layer.
            </div>
          )}
          {resolved.policy.returnable === "no" && (
            <div className="mt-2 text-[10px] text-gray-500">
              "+ Return" button hidden; "Contact us" link shown instead.
            </div>
          )}
        </div>
      </div>

      {/* ── Entity defaults (Layer 3) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Entity defaults</div>
          <div className="text-[10px] text-gray-400">Layer 3 — fills in when no item-group or per-item policy applies.</div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {entities.map(({ code, label }) => (
            <PolicyCard
              key={code}
              title={label}
              subtitle={code.toUpperCase()}
              policy={ENTITY_DEFAULT_POLICIES[code]}
              tone={code === "br" ? "emerald" : code === "oj" ? "blue" : "orange"}
              overrideKey={`return:entity:${code}`}
              onEdit={handleEdit}
            />
          ))}
        </div>
      </div>

      {/* ── Item-group policies (Layer 2) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Item-group policies</div>
          <div className="text-[10px] text-gray-400">Layer 2 — overrides entity defaults for specific product categories.</div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(Object.keys(ITEM_GROUP_LABELS) as ItemGroup[]).map((g) => {
            const seedPolicy = ITEM_GROUP_POLICIES[g];
            const overrideKey = `return:item-group:${g}`;
            const stored = getPolicyOverride<ReturnPolicy>(overrideKey);
            /* Three states per group: seeded (PolicyCard), operator-
               added (PolicyCard with "added" subtitle), or empty
               (placeholder with "+ Add policy" CTA). */
            if (seedPolicy) {
              return (
                <PolicyCard
                  key={g}
                  title={ITEM_GROUP_LABELS[g]}
                  subtitle="Group override"
                  policy={seedPolicy}
                  tone="gray"
                  overrideKey={overrideKey}
                  onEdit={handleEdit}
                />
              );
            }
            if (stored && Object.keys(stored).length > 0) {
              return (
                <PolicyCard
                  key={g}
                  title={ITEM_GROUP_LABELS[g]}
                  subtitle="Group policy · added by operator"
                  policy={{ ...SYSTEM_FALLBACK_POLICY, ...stored }}
                  tone="emerald"
                  overrideKey={overrideKey}
                  onEdit={handleEdit}
                />
              );
            }
            return (
              <div key={g} className="border border-dashed border-gray-200 rounded-lg p-3 flex flex-col">
                <div className="text-[12px] font-medium text-gray-700">{ITEM_GROUP_LABELS[g]}</div>
                <div className="text-[10px] text-gray-400 mt-1 mb-2">No group policy — falls through to entity default.</div>
                <button
                  onClick={() => handleEdit(overrideKey, SYSTEM_FALLBACK_POLICY)}
                  className="self-start text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
                >
                  + Add policy
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── System fallback (Layer 4) ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">System fallback</div>
          <div className="text-[10px] text-gray-400">Layer 4 — the floor. Applies only when nothing else matches.</div>
        </div>
        <PolicyCard title="Final sale" subtitle="Hard-coded floor" policy={SYSTEM_FALLBACK_POLICY} tone="gray" overrideKey="return:fallback" onEdit={handleEdit} />
      </div>

      {editing && (
        <EditDrawer
          overrideKey={editing.key}
          baseline={editing.baseline}
          onClose={() => setEditing(null)}
        />
      )}

      <div className="text-[10px] text-gray-400 mt-6 max-w-[680px] leading-relaxed">
        Edits persist locally via localStorage (sprks.policy-overrides.v1) and flow through every consumer
        (storefront button, Inquiry detail, Cockpit exception-review) automatically. The other six policy
        tabs in this group still ship read-only; same persistence pattern will apply when wired. Per-item
        overrides live on the item record
        itself, not in this tab.
      </div>
    </div>
  );
}

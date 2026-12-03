"use client";

/* Settings → Shipping Policies. Multi-dimensional priority rule list,
   first match wins.

   Two edit modes:
     • Seeded rules — outcome-only edit (carrier / coverage / insurance /
       fee / note). Conditions stay read-only; the rule is part of the
       baseline taxonomy.
     • User-created rules — full edit (label / priority / conditions /
       outcome) + delete. Persist to localStorage as a list under
       `shipping:user-rules` and merge into the sorted resolver pass.

   Outcome edits to seeded rules persist under `shipping:rule:<rule-id>`. */

import { useState, useEffect, useRef } from "react";
import { confirmDialog } from "@/ui/confirm";
import { NumberField } from "@/ui/shared/NumberField";
import { formatMoney, formatNumber, readLocaleFromStorage } from "@/lib/format";
import {
  getAllShippingRules,
  getUserShippingRules,
  setUserShippingRules,
  isUserShippingRule,
  resolveShippingRule,
  applyShippingRuleOverride,
  formatShipmentSummary,
  COVERAGE_LABEL,
  CARRIER_LABEL,
  INSURANCE_LABEL,
  type ShipmentConditions,
  type Destination,
  type Direction,
  type ShipmentCoverage,
  type CarrierCode,
  type InsuranceModel,
  type ShipmentOutcome,
  type ShippingRule,
} from "@/data/shipping-policies";
import type { TrustTier } from "@/data/trust-tier-policies";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";

type EntityCode = "br" | "oj" | "gd";

const TIERS: TrustTier[] = ["vip", "established", "new-strong", "new-weak"];

function ConditionPills({ c }: { c: ShipmentConditions }) {
  const pills: string[] = [];
  if (c.entity) pills.push(c.entity.toUpperCase());
  if (c.destination) pills.push(c.destination);
  if (c.direction) pills.push(c.direction);
  if (c.tier) pills.push(c.tier);
  if (c.itemValueAtLeastEur !== undefined) pills.push(`≥ ${formatMoney(c.itemValueAtLeastEur, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}`);
  if (pills.length === 0) return <span className="text-[10px] text-gray-400 italic">any</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {pills.map((p) => (
        <span key={p} className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-medium bg-gray-100 text-gray-700">
          {p}
        </span>
      ))}
    </div>
  );
}

/* ─── User-rule editor (full create/edit, conditions + outcome) ─── */

function UserRuleEditor({ rule, mode, onClose, onSave }: { rule: ShippingRule; mode: "create" | "edit"; onClose: () => void; onSave: (saved: ShippingRule) => void }) {
  const [label, setLabel] = useState(rule.label);
  const [priority, setPriority] = useState(String(rule.priority));
  const [coverage, setCoverage] = useState<ShipmentCoverage>(rule.outcome.coverage);
  const [carrier, setCarrier] = useState<CarrierCode | "any">(rule.outcome.carrier);
  const [insurance, setInsurance] = useState<InsuranceModel>(rule.outcome.insurance);
  const [feePct, setFeePct] = useState<string>(rule.outcome.consolidatedFeePct !== undefined ? String(rule.outcome.consolidatedFeePct) : "");
  const [lossCoverage, setLossCoverage] = useState<boolean>(rule.outcome.consolidatedLossCoverage ?? false);
  const [note, setNote] = useState<string>(rule.outcome.note ?? "");
  // conditions
  const [condEntity, setCondEntity] = useState<"" | "br" | "oj" | "gd">(rule.conditions.entity ?? "");
  const [condDestination, setCondDestination] = useState<"" | Destination>(rule.conditions.destination ?? "");
  const [condDirection, setCondDirection] = useState<"" | Direction>(rule.conditions.direction ?? "");
  const [condTier, setCondTier] = useState<"" | TrustTier>(rule.conditions.tier ?? "");
  const [condValue, setCondValue] = useState<string>(rule.conditions.itemValueAtLeastEur !== undefined ? String(rule.conditions.itemValueAtLeastEur) : "");

  const handleSave = () => {
    const conditions: ShipmentConditions = {};
    if (condEntity) conditions.entity = condEntity;
    if (condDestination) conditions.destination = condDestination;
    if (condDirection) conditions.direction = condDirection;
    if (condTier) conditions.tier = condTier;
    if (condValue) conditions.itemValueAtLeastEur = parseInt(condValue, 10);
    const outcome: ShipmentOutcome = {
      coverage, carrier, insurance,
      ...(coverage === "consolidated-service" ? {
        consolidatedFeePct: feePct ? parseFloat(feePct) : undefined,
        consolidatedLossCoverage: lossCoverage,
      } : {}),
      ...(note ? { note } : {}),
    };
    const saved: ShippingRule = {
      id: rule.id,
      priority: parseInt(priority, 10) || 500,
      label: label || "Untitled rule",
      conditions,
      outcome,
    };
    onSave(saved);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[560px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">{mode === "create" ? "Add new shipping rule" : "Edit user-created shipping rule"}</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">shipping:user-rules · {rule.id}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600 shrink-0">Label</label>
            <input value={label} onChange={(e) => setLabel(e.target.value)} className="px-2 py-1 rounded border border-gray-300 bg-white flex-1" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Priority</label>
            <NumberField kind="plain" decimals={0} value={priority === "" ? null : Number(priority)} onChange={(n) => setPriority(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
            <span className="text-[10px] text-gray-400 ml-auto">Lower = checked first. Seeded specifics 10–90, defaults 1000+.</span>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-2">Conditions (any blank = match anything)</div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Entity</label>
                <select value={condEntity} onChange={(e) => setCondEntity(e.target.value as "" | "br" | "oj" | "gd")} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="">(any)</option><option value="br">br</option><option value="oj">oj</option><option value="gd">gd</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Destination</label>
                <select value={condDestination} onChange={(e) => setCondDestination(e.target.value as "" | Destination)} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="">(any)</option><option value="domestic">domestic</option><option value="eu">eu</option><option value="international">international</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Direction</label>
                <select value={condDirection} onChange={(e) => setCondDirection(e.target.value as "" | Direction)} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="">(any)</option><option value="outbound">outbound</option><option value="inbound">inbound</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Trust tier</label>
                <select value={condTier} onChange={(e) => setCondTier(e.target.value as "" | TrustTier)} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="">(any)</option>
                  {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Item value ≥ (EUR)</label>
                <NumberField kind="money" value={condValue === "" ? null : Number(condValue)} onChange={(n) => setCondValue(n == null ? "" : String(n))} placeholder="(any)" className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-2">Outcome</div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Coverage</label>
                <select value={coverage} onChange={(e) => setCoverage(e.target.value as ShipmentCoverage)} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="we-cover">we-cover</option><option value="customer-covers">customer-covers</option><option value="split-50-50">split-50-50</option><option value="consolidated-service">consolidated-service</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Carrier</label>
                <select value={carrier} onChange={(e) => setCarrier(e.target.value as CarrierCode | "any")} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="any">any</option><option value="fedex">fedex</option><option value="dhl">dhl</option><option value="malca-amit">malca-amit</option><option value="tnt">tnt</option><option value="self">self / pickup</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Insurance</label>
                <select value={insurance} onChange={(e) => setInsurance(e.target.value as InsuranceModel)} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="default">default</option><option value="uplift">uplift</option><option value="full-replacement">full-replacement</option>
                </select>
              </div>
              {coverage === "consolidated-service" && (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-gray-600">Consolidated fee (% of declared value)</label>
                    <NumberField kind="percent" value={feePct === "" ? null : Number(feePct)} onChange={(n) => setFeePct(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-gray-600">Loss coverage included</label>
                    <input type="checkbox" checked={lossCoverage} onChange={(e) => setLossCoverage(e.target.checked)} />
                  </div>
                </>
              )}
              <div className="flex flex-col gap-1.5">
                <label className="text-gray-600">Note</label>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
              </div>
            </div>
          </div>
        </div>
        <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">Cancel</button>
          <button onClick={handleSave} className="px-3 py-1.5 text-[12px] rounded-md font-medium text-white bg-gray-900 hover:bg-gray-800">{mode === "create" ? "Add rule" : "Save changes"}</button>
        </div>
      </div>
    </div>
  );
}

/* ─── Edit drawer ─── */

function EditDrawer({ rule, onClose }: { rule: ShippingRule; onClose: () => void }) {
  const overrideKey = `shipping:rule:${rule.id}`;
  const existing = getPolicyOverride<ShipmentOutcome>(overrideKey) ?? {};
  const [coverage, setCoverage] = useState<ShipmentCoverage>(existing.coverage ?? rule.outcome.coverage);
  const [carrier, setCarrier] = useState<CarrierCode | "any">(existing.carrier ?? rule.outcome.carrier);
  const [insurance, setInsurance] = useState<InsuranceModel>(existing.insurance ?? rule.outcome.insurance);
  const [feePct, setFeePct] = useState<string>(existing.consolidatedFeePct !== undefined ? String(existing.consolidatedFeePct) : rule.outcome.consolidatedFeePct !== undefined ? String(rule.outcome.consolidatedFeePct) : "");
  const [lossCoverage, setLossCoverage] = useState<boolean>(existing.consolidatedLossCoverage ?? rule.outcome.consolidatedLossCoverage ?? false);
  const [note, setNote] = useState<string>(existing.note ?? rule.outcome.note ?? "");

  const handleSave = () => {
    const patch: Partial<ShipmentOutcome> = {
      coverage,
      carrier,
      insurance,
      ...(coverage === "consolidated-service" ? {
        consolidatedFeePct: feePct ? parseFloat(feePct) : undefined,
        consolidatedLossCoverage: lossCoverage,
      } : {}),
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
          <div className="text-[13px] font-semibold text-gray-900">Edit shipping rule outcome</div>
          <div className="text-[11px] text-gray-600 mt-0.5">{rule.label}</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{overrideKey}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="rounded-md bg-gray-50 border border-gray-200 p-2 mb-2">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Conditions (read-only)</div>
            <ConditionPills c={rule.conditions} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Coverage</label>
            <select value={coverage} onChange={(e) => setCoverage(e.target.value as ShipmentCoverage)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="we-cover">we-cover</option>
              <option value="customer-covers">customer-covers</option>
              <option value="split-50-50">split-50-50</option>
              <option value="consolidated-service">consolidated-service</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Carrier</label>
            <select value={carrier} onChange={(e) => setCarrier(e.target.value as CarrierCode | "any")} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="any">any</option>
              <option value="fedex">fedex</option>
              <option value="dhl">dhl</option>
              <option value="malca-amit">malca-amit</option>
              <option value="tnt">tnt</option>
              <option value="self">self / pickup</option>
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
          {coverage === "consolidated-service" && (
            <>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Consolidated fee (% of declared value)</label>
                <NumberField kind="percent" value={feePct === "" ? null : Number(feePct)} onChange={(n) => setFeePct(n == null ? "" : String(n))} className="px-2 py-1 rounded border border-gray-300 bg-white w-28 tabular-nums" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Loss coverage included</label>
                <input type="checkbox" checked={lossCoverage} onChange={(e) => setLossCoverage(e.target.checked)} />
              </div>
            </>
          )}
          <div className="flex flex-col gap-1.5">
            <label className="text-gray-600">Note</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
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

export type ShippingPoliciesTabProps = {
  /** When set, scroll to the rule with that id and apply a highlight
      ring for ~3s. Consumed via onHighlightConsumed. */
  highlightRuleId?: string;
  onHighlightConsumed?: () => void;
};

export function ShippingPoliciesTab({ highlightRuleId, onHighlightConsumed }: ShippingPoliciesTabProps = {}) {
  usePolicyOverridesTick();
  const ruleRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const [highlighted, setHighlighted] = useState<string | null>(null);

  useEffect(() => {
    if (highlightRuleId && ruleRowRefs.current[highlightRuleId]) {
      ruleRowRefs.current[highlightRuleId]?.scrollIntoView({ block: "center", behavior: "smooth" });
      setHighlighted(highlightRuleId);
      const t = setTimeout(() => {
        setHighlighted(null);
        onHighlightConsumed?.();
      }, 3000);
      return () => clearTimeout(t);
    } else if (highlightRuleId) {
      onHighlightConsumed?.();
    }
  }, [highlightRuleId, onHighlightConsumed]);
  const [tryEntity, setTryEntity] = useState<EntityCode>("br");
  const [tryDestination, setTryDestination] = useState<Destination | "">("");
  const [tryDirection, setTryDirection] = useState<Direction | "">("");
  const [tryTier, setTryTier] = useState<TrustTier | "">("");
  const [tryValue, setTryValue] = useState<string>("");
  const [editing, setEditing] = useState<ShippingRule | null>(null);
  const [creating, setCreating] = useState<ShippingRule | null>(null);
  const [editingUser, setEditingUser] = useState<ShippingRule | null>(null);

  const input: ShipmentConditions = {
    entity: tryEntity,
    destination: tryDestination || undefined,
    direction: tryDirection || undefined,
    tier: tryTier || undefined,
    itemValueAtLeastEur: tryValue ? parseInt(tryValue) : undefined,
  };
  const resolved = resolveShippingRule(input);

  const sorted = getAllShippingRules();

  const handleAddRule = () => {
    const blank: ShippingRule = {
      id: `user-${Date.now().toString(36)}`,
      priority: 500,
      label: "New rule",
      conditions: { entity: "oj" },
      outcome: { coverage: "we-cover", carrier: "fedex", insurance: "default" },
    };
    setCreating(blank);
  };

  const handleDeleteUserRule = (id: string) => {
    confirmDialog({
      title: "Delete this rule?",
      body: "This cannot be undone.",
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => setUserShippingRules(getUserShippingRules().filter((r) => r.id !== id)),
    });
  };

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-5">
        <div className="text-[18px] font-semibold text-gray-900">Shipping Policies</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[760px]">
          Priority-ordered rule list — first match wins. Drives carrier choice, who-pays, insurance
          model, and consolidated-shipping pricing across sales / returns / memo / cross-entity.
          Catch-all defaults per entity sit at the bottom so every input always resolves.
        </div>
      </div>

      {/* ── Live resolver ── */}
      <div className="bg-white border border-blue-200 rounded-lg p-4 mb-6">
        <div className="text-[11px] font-semibold text-blue-700 uppercase tracking-wider mb-3">Try a resolution</div>
        <div className="flex items-center gap-3 mb-3 flex-wrap">
          <label className="text-[11px] text-gray-600">Entity</label>
          <select
            value={tryEntity}
            onChange={(e) => setTryEntity(e.target.value as EntityCode)}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="br">BR</option>
            <option value="oj">OJ</option>
            <option value="gd">GD</option>
          </select>
          <label className="text-[11px] text-gray-600">Destination</label>
          <select
            value={tryDestination}
            onChange={(e) => setTryDestination(e.target.value as Destination | "")}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="">(any)</option>
            <option value="domestic">Domestic</option>
            <option value="eu">EU</option>
            <option value="international">International</option>
          </select>
          <label className="text-[11px] text-gray-600">Direction</label>
          <select
            value={tryDirection}
            onChange={(e) => setTryDirection(e.target.value as Direction | "")}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="">(any)</option>
            <option value="outbound">Outbound</option>
            <option value="inbound">Inbound</option>
          </select>
          <label className="text-[11px] text-gray-600">Tier</label>
          <select
            value={tryTier}
            onChange={(e) => setTryTier(e.target.value as TrustTier | "")}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="">(any)</option>
            {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <label className="text-[11px] text-gray-600">Value (EUR)</label>
          <NumberField
            kind="money"
            value={tryValue === "" ? null : Number(tryValue)}
            onChange={(n) => setTryValue(n == null ? "" : String(n))}
            placeholder="0"
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white w-24 tabular-nums"
          />
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1 flex items-center gap-1.5">
            Winning rule · priority {resolved.rule.priority} · {resolved.rule.label}
            {resolved.hasOverride && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-amber-100 text-amber-700">edited</span>}
          </div>
          <div className="text-[14px] font-semibold text-gray-900 mb-2">{formatShipmentSummary(resolved.rule.outcome)}</div>
          {resolved.rule.outcome.note && <div className="text-[11px] text-gray-600">{resolved.rule.outcome.note}</div>}
        </div>
      </div>

      {/* ── Rule list ── */}
      <div className="mb-5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Rule list</div>
            <div className="text-[10px] text-gray-400">Priority-ordered. First matching rule wins. User-created rules appear inline alongside the seeded ones (sorted by priority).</div>
          </div>
          <button
            onClick={handleAddRule}
            className="text-[11px] px-2.5 py-1 rounded-md font-medium text-white bg-gray-900 hover:bg-gray-800 shrink-0"
          >
            + Add rule
          </button>
        </div>
        <div className="border border-gray-200 rounded-lg overflow-hidden bg-white">
          <table className="w-full text-[11px]">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-16">Priority</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Conditions</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-40">Coverage</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-32">Carrier</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-32">Insurance</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-28"></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((rawRule, i) => {
                const isDefault = rawRule.priority >= 1000;
                const isUser = isUserShippingRule(rawRule.id);
                const overrideKey = `shipping:rule:${rawRule.id}`;
                const edited = !isUser && hasPolicyOverride(overrideKey);
                const { rule } = isUser ? { rule: rawRule } : applyShippingRuleOverride(rawRule);
                const isHighlighted = highlighted === rule.id;
                return (
                  <tr
                    key={rule.id}
                    ref={(el) => { ruleRowRefs.current[rule.id] = el; }}
                    className={`${i > 0 ? "border-t border-gray-100" : ""} ${isDefault ? "bg-gray-50/40" : ""} ${isUser ? "bg-emerald-50/40" : ""} ${isHighlighted ? "ring-2 ring-amber-400 ring-inset" : ""} transition-shadow`}
                  >
                    <td className="px-3 py-3 align-top text-[10px] tabular-nums text-gray-500 font-mono">{rule.priority}</td>
                    <td className="px-3 py-3 align-top">
                      <div className="text-[12px] font-medium text-gray-800 mb-1 flex items-center gap-1.5">
                        {rule.label}
                        {isUser && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-emerald-100 text-emerald-700">user-created</span>}
                        {edited && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-amber-100 text-amber-700">edited</span>}
                      </div>
                      <ConditionPills c={rule.conditions} />
                      {rule.outcome.note && (
                        <div className="text-[10px] text-gray-500 mt-1.5 leading-relaxed max-w-[420px]">{rule.outcome.note}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="text-[11px] font-medium text-gray-800">{COVERAGE_LABEL[rule.outcome.coverage]}</div>
                      {rule.outcome.coverage === "consolidated-service" && (
                        <div className="text-[10px] text-gray-500 mt-0.5 tabular-nums">
                          {formatNumber(rule.outcome.consolidatedFeePct, { maxDecimals: 2, locale: readLocaleFromStorage() })}% fee
                          {rule.outcome.consolidatedLossCoverage && <> · 100% loss</>}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top text-[11px] text-gray-700">{CARRIER_LABEL[rule.outcome.carrier]}</td>
                    <td className="px-3 py-3 align-top text-[11px] text-gray-700">{INSURANCE_LABEL[rule.outcome.insurance]}</td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => isUser ? setEditingUser(rule) : setEditing(rawRule)}
                          className="text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
                        >
                          {edited ? "Edited" : "Edit"}
                        </button>
                        {isUser && (
                          <button
                            onClick={() => handleDeleteUserRule(rule.id)}
                            className="text-[10px] px-2 py-0.5 rounded border border-red-200 hover:bg-red-50 text-red-600"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <EditDrawer rule={editing} onClose={() => setEditing(null)} />
      )}
      {creating && (
        <UserRuleEditor
          rule={creating}
          mode="create"
          onClose={() => setCreating(null)}
          onSave={(saved) => {
            const list = getUserShippingRules();
            setUserShippingRules([...list, saved]);
            setCreating(null);
          }}
        />
      )}
      {editingUser && (
        <UserRuleEditor
          rule={editingUser}
          mode="edit"
          onClose={() => setEditingUser(null)}
          onSave={(saved) => {
            const list = getUserShippingRules().map((r) => (r.id === saved.id ? saved : r));
            setUserShippingRules(list);
            setEditingUser(null);
          }}
        />
      )}

      <div className="text-[10px] text-gray-400 mt-6 max-w-[760px] leading-relaxed">
        Edits persist locally via localStorage (sprks.policy-overrides.v1) and flow through every consumer
        (DN / SI / CO docs, Return Policy resolver). Seeded-rule edits change outcomes only.
        User-created rules can be edited or deleted in full and live alongside the seeded list at the priority you set.
      </div>
    </div>
  );
}

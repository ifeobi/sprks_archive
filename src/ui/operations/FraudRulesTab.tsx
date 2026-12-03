"use client";

/* Settings → Fraud Rules. Tier-2 of the four-tier fraud-signal
   model.

   Two edit modes:
     • Seeded rules — outcome-only edit (action + note).
     • User-created rules — full edit (label / priority / conditions /
       outcome) + delete. Persist to localStorage as a list under
       `fraud:user-rules` and merge into the sorted resolver pass. */

import { useState, useEffect, useRef } from "react";
import { useUndo } from "@/ui/chrome/UndoStore";
import { confirmDialog } from "@/ui/confirm";
import { formatMoney, formatNumber, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import { NumberField } from "@/ui/shared/NumberField";
import {
  getAllFraudRules,
  getUserFraudRules,
  setUserFraudRules,
  isUserFraudRule,
  resolveFraudRule,
  applyFraudRuleOverride,
  ACTION_LABEL,
  ACTION_TONE,
  type FraudConditions,
  type FraudRule,
  type FraudAction,
} from "@/data/fraud-rules";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";

function ConditionPills({ c }: { c: FraudConditions }) {
  const pills: string[] = [];
  if (c.firstTimeBuyer !== undefined) pills.push(c.firstTimeBuyer ? "first-time buyer" : "returning buyer");
  if (c.valueAtLeastEur !== undefined) pills.push(`≥ ${formatMoney(c.valueAtLeastEur, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}`);
  if (c.valueAtMostEur !== undefined) pills.push(`≤ ${formatMoney(c.valueAtMostEur, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}`);
  if (c.shippingCountryDifferent !== undefined) pills.push(c.shippingCountryDifferent ? "ship-to ≠ bill-to" : "ship-to = bill-to");
  if (c.customerChargebackRatePctAtLeast !== undefined) pills.push(`chargeback rate ≥ ${formatNumber(c.customerChargebackRatePctAtLeast, { maxDecimals: 2, locale: readLocaleFromStorage() })}%`);
  if (c.storefrontRiskScoreAtLeast !== undefined) pills.push(`platform score ≥ ${c.storefrontRiskScoreAtLeast}`);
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

function UserRuleEditor({ rule, mode, onClose, onSave }: { rule: FraudRule; mode: "create" | "edit"; onClose: () => void; onSave: (saved: FraudRule) => void }) {
  const [label, setLabel] = useState(rule.label);
  const [priority, setPriority] = useState(String(rule.priority));
  const [action, setAction] = useState<FraudAction>(rule.outcome.action);
  const [note, setNote] = useState<string>(rule.outcome.note ?? "");
  // conditions
  const [firstTime, setFirstTime] = useState<"" | "yes" | "no">(
    rule.conditions.firstTimeBuyer === undefined ? "" : rule.conditions.firstTimeBuyer ? "yes" : "no"
  );
  const [shipMismatch, setShipMismatch] = useState<"" | "yes" | "no">(
    rule.conditions.shippingCountryDifferent === undefined ? "" : rule.conditions.shippingCountryDifferent ? "yes" : "no"
  );
  const [valueAtLeast, setValueAtLeast] = useState<string>(rule.conditions.valueAtLeastEur !== undefined ? String(rule.conditions.valueAtLeastEur) : "");
  const [valueAtMost, setValueAtMost] = useState<string>(rule.conditions.valueAtMostEur !== undefined ? String(rule.conditions.valueAtMostEur) : "");
  const [chargeback, setChargeback] = useState<string>(rule.conditions.customerChargebackRatePctAtLeast !== undefined ? String(rule.conditions.customerChargebackRatePctAtLeast) : "");
  const [platform, setPlatform] = useState<string>(rule.conditions.storefrontRiskScoreAtLeast !== undefined ? String(rule.conditions.storefrontRiskScoreAtLeast) : "");

  const handleSave = () => {
    const conditions: FraudConditions = {};
    if (firstTime !== "") conditions.firstTimeBuyer = firstTime === "yes";
    if (shipMismatch !== "") conditions.shippingCountryDifferent = shipMismatch === "yes";
    if (valueAtLeast) conditions.valueAtLeastEur = parseInt(valueAtLeast, 10);
    if (valueAtMost) conditions.valueAtMostEur = parseInt(valueAtMost, 10);
    if (chargeback) conditions.customerChargebackRatePctAtLeast = parseFloat(chargeback);
    if (platform) conditions.storefrontRiskScoreAtLeast = parseInt(platform, 10);
    const saved: FraudRule = {
      id: rule.id,
      priority: parseInt(priority, 10) || 25,
      label: label || "Untitled rule",
      conditions,
      outcome: { action, ...(note ? { note } : {}) },
    };
    onSave(saved);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[560px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">{mode === "create" ? "Add new fraud rule" : "Edit user-created fraud rule"}</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">fraud:user-rules · {rule.id}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600 shrink-0">Label</label>
            <input value={label} onChange={(e) => setLabel(e.target.value)} className="px-2 py-1 rounded border border-gray-300 bg-white flex-1" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Priority</label>
            <NumberField value={priority === "" ? null : Number(priority)} onChange={(n) => setPriority(n == null ? "" : String(n))} kind="plain" decimals={0} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
            <span className="text-[10px] text-gray-400 ml-auto">Lower = checked first. Seeded specifics 10–70.</span>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-2">Conditions (any blank = match anything)</div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">First-time buyer</label>
                <select value={firstTime} onChange={(e) => setFirstTime(e.target.value as "" | "yes" | "no")} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="">(any)</option><option value="yes">yes</option><option value="no">no</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Ship-to ≠ bill-to</label>
                <select value={shipMismatch} onChange={(e) => setShipMismatch(e.target.value as "" | "yes" | "no")} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="">(any)</option><option value="yes">yes</option><option value="no">no</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Value ≥ (EUR)</label>
                <NumberField value={valueAtLeast === "" ? null : Number(valueAtLeast)} onChange={(n) => setValueAtLeast(n == null ? "" : String(n))} kind="money" decimals={0} placeholder="(any)" className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Value ≤ (EUR)</label>
                <NumberField value={valueAtMost === "" ? null : Number(valueAtMost)} onChange={(n) => setValueAtMost(n == null ? "" : String(n))} kind="money" decimals={0} placeholder="(any)" className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Chargeback rate ≥ (%)</label>
                <NumberField value={chargeback === "" ? null : Number(chargeback)} onChange={(n) => setChargeback(n == null ? "" : String(n))} kind="plain" placeholder="(any)" className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Platform risk score ≥</label>
                <NumberField value={platform === "" ? null : Number(platform)} onChange={(n) => setPlatform(n == null ? "" : String(n))} kind="plain" placeholder="(any)" className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-2">Outcome</div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label className="text-gray-600">Action</label>
                <select value={action} onChange={(e) => setAction(e.target.value as FraudAction)} className="px-2 py-1 rounded border border-gray-300 bg-white">
                  <option value="auto-hold">auto-hold</option><option value="flag-for-review">flag-for-review</option><option value="log-only">log-only</option>
                </select>
              </div>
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

function EditDrawer({ rule, onClose }: { rule: FraudRule; onClose: () => void }) {
  const overrideKey = `fraud:rule:${rule.id}`;
  const existing = getPolicyOverride<FraudRule["outcome"]>(overrideKey) ?? {};
  const [action, setAction] = useState<FraudAction>(existing.action ?? rule.outcome.action);
  const [note, setNote] = useState<string>(existing.note ?? rule.outcome.note ?? "");

  const handleSave = () => {
    const patch: Partial<FraudRule["outcome"]> = {
      action,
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
      <div className="bg-white rounded-lg shadow-xl w-[480px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">Edit fraud rule action</div>
          <div className="text-[11px] text-gray-600 mt-0.5">{rule.label}</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{overrideKey}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="rounded-md bg-gray-50 border border-gray-200 p-2 mb-2">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Conditions (read-only)</div>
            <ConditionPills c={rule.conditions} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Action</label>
            <select value={action} onChange={(e) => setAction(e.target.value as FraudAction)} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="auto-hold">auto-hold</option>
              <option value="flag-for-review">flag-for-review</option>
              <option value="log-only">log-only</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-gray-600">Note</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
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

export type FraudRulesTabProps = {
  /** When set, scroll to the rule with that id and apply a highlight
      ring for ~3s. Consumed via onHighlightConsumed. */
  highlightRuleId?: string;
  onHighlightConsumed?: () => void;
};

export function FraudRulesTab({ highlightRuleId, onHighlightConsumed }: FraudRulesTabProps = {}) {
  useLocaleConfig(); // live-flip money when the operator changes locale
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
      /* Rule not found (e.g. user deleted it after the trip) — clear so
         the caller doesn't stay in deep-link mode forever. */
      onHighlightConsumed?.();
    }
  }, [highlightRuleId, onHighlightConsumed]);
  const [tryFirstTime, setTryFirstTime] = useState<"" | "yes" | "no">("");
  const [tryShipMismatch, setTryShipMismatch] = useState<"" | "yes" | "no">("");
  const [tryValue, setTryValue] = useState<string>("");
  const [tryChargeback, setTryChargeback] = useState<string>("");
  const [tryPlatform, setTryPlatform] = useState<string>("");
  const [editing, setEditing] = useState<FraudRule | null>(null);
  const [creating, setCreating] = useState<FraudRule | null>(null);
  const [editingUser, setEditingUser] = useState<FraudRule | null>(null);
  const { pushUndo } = useUndo();

  const input: FraudConditions = {
    firstTimeBuyer: tryFirstTime === "" ? undefined : tryFirstTime === "yes",
    shippingCountryDifferent: tryShipMismatch === "" ? undefined : tryShipMismatch === "yes",
    valueAtLeastEur: tryValue ? parseInt(tryValue) : undefined,
    customerChargebackRatePctAtLeast: tryChargeback ? parseFloat(tryChargeback) : undefined,
    storefrontRiskScoreAtLeast: tryPlatform ? parseInt(tryPlatform) : undefined,
  };
  const resolved = resolveFraudRule(input);
  const sorted = getAllFraudRules();

  const handleAddRule = () => {
    const blank: FraudRule = {
      id: `user-${Date.now().toString(36)}`,
      priority: 25,
      label: "New rule",
      conditions: { firstTimeBuyer: true },
      outcome: { action: "flag-for-review" },
    };
    setCreating(blank);
  };

  const handleDeleteUserRule = (id: string) => {
    confirmDialog({
      title: "Delete this rule?",
      body: "You can bring it back with Undo.",
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => {
        const removed = getUserFraudRules().find((r) => r.id === id);
        setUserFraudRules(getUserFraudRules().filter((r) => r.id !== id));
        if (removed) pushUndo({
          id: `delete-fraud-rule:${id}`,
          label: "delete fraud rule",
          command: { kind: "restore-fraud-rule", payload: removed, at: Date.now() },
          undo: () => setUserFraudRules([removed, ...getUserFraudRules()]),
        });
      },
    });
  };

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-5">
        <div className="text-[18px] font-semibold text-gray-900">Fraud Rules</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[760px]">
          Tier-2 of the four-tier fraud-signal model. Operator-owned conditions evaluated on every new
          Inquiry from the storefront / Inbox. Any tier trips → Inquiry goes On hold (visible, not hidden).
        </div>
      </div>

      {/* ── Four tiers context ── */}
      <div className="grid grid-cols-2 gap-3 mb-6">
        <div className="border border-gray-200 rounded-lg p-3 bg-gray-50/40">
          <div className="text-[11px] font-semibold text-gray-700 mb-1">Tier 1 — Platform / processor</div>
          <div className="text-[10px] text-gray-500">Shopify Radar / Stripe Radar / Adyen RevenueProtect push a fraudRiskScore (0–100) on every storefront order. Tier-2 rules can react to it (see <code className="bg-white px-1 rounded">platform score ≥ X</code> conditions). Read-only — set in the platform itself.</div>
        </div>
        <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/40">
          <div className="text-[11px] font-semibold text-blue-700 mb-1">Tier 2 — SPRKS rules (this tab)</div>
          <div className="text-[10px] text-gray-600">Editable conditions evaluated on every new Inquiry. First-match wins. Outcome = auto-hold / flag-for-review / log-only.</div>
        </div>
        <div className="border border-gray-200 rounded-lg p-3 bg-gray-50/40">
          <div className="text-[11px] font-semibold text-gray-700 mb-1">Tier 3 — Operator manual flag</div>
          <div className="text-[10px] text-gray-500">Staff sees a pattern, clicks "Flag for review" on the Inquiry. Lives in the Inquiry detail, not here. Always trips a hold + writes to audit log.</div>
        </div>
        <div className="border border-gray-200 rounded-lg p-3 bg-gray-50/40">
          <div className="text-[11px] font-semibold text-gray-700 mb-1">Tier 4 — Post-fact chargeback</div>
          <div className="text-[10px] text-gray-500">Bank pushes a chargeback weeks later. Original Inquiry retroactively flags red. Tier-2 rule "prior chargeback rate ≥ 5%" picks up the customer next time they buy.</div>
        </div>
      </div>

      {/* ── Live resolver ── */}
      <div className="bg-white border border-blue-200 rounded-lg p-4 mb-6">
        <div className="text-[11px] font-semibold text-blue-700 uppercase tracking-wider mb-3">Try a signal</div>
        <div className="flex items-center gap-3 mb-3 flex-wrap">
          <label className="text-[11px] text-gray-600">First-time buyer</label>
          <select
            value={tryFirstTime}
            onChange={(e) => setTryFirstTime(e.target.value as "" | "yes" | "no")}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="">(any)</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
          <label className="text-[11px] text-gray-600">Ship-to ≠ bill-to</label>
          <select
            value={tryShipMismatch}
            onChange={(e) => setTryShipMismatch(e.target.value as "" | "yes" | "no")}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            <option value="">(any)</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
          <label className="text-[11px] text-gray-600">Value (EUR)</label>
          <NumberField
            value={tryValue === "" ? null : Number(tryValue)}
            onChange={(n) => setTryValue(n == null ? "" : String(n))}
            kind="money"
            decimals={0}
            placeholder="0"
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white w-24 tabular-nums"
          />
          <label className="text-[11px] text-gray-600">Chargeback %</label>
          <NumberField
            value={tryChargeback === "" ? null : Number(tryChargeback)}
            onChange={(n) => setTryChargeback(n == null ? "" : String(n))}
            kind="plain"
            placeholder="0"
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white w-20 tabular-nums"
          />
          <label className="text-[11px] text-gray-600">Platform score</label>
          <NumberField
            value={tryPlatform === "" ? null : Number(tryPlatform)}
            onChange={(n) => setTryPlatform(n == null ? "" : String(n))}
            kind="plain"
            placeholder="0"
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white w-20 tabular-nums"
          />
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          {resolved.rule ? (
            <>
              <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1 flex items-center gap-1.5">
                Winning rule · priority {resolved.rule.priority} · {resolved.rule.label}
                {resolved.hasOverride && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-amber-100 text-amber-700">edited</span>}
              </div>
              <div className="flex items-center gap-2 mb-2">
                <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold ${ACTION_TONE[resolved.rule.outcome.action]}`}>
                  {ACTION_LABEL[resolved.rule.outcome.action]}
                </span>
              </div>
              {resolved.rule.outcome.note && <div className="text-[11px] text-gray-600">{resolved.rule.outcome.note}</div>}
            </>
          ) : (
            <>
              <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">No rule matched</div>
              <div className="text-[11px] text-gray-500">Inquiry passes Tier 2 cleanly. (Tier 1 / 3 / 4 may still trip.)</div>
            </>
          )}
        </div>
      </div>

      {/* ── Rule list ── */}
      <div className="mb-5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Rule list</div>
            <div className="text-[10px] text-gray-400">Priority-ordered. First matching rule wins. User-created rules sit alongside seeded ones at the priority you set.</div>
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
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-40">Action</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-28"></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((rawRule, i) => {
                const isUser = isUserFraudRule(rawRule.id);
                const overrideKey = `fraud:rule:${rawRule.id}`;
                const edited = !isUser && hasPolicyOverride(overrideKey);
                const { rule } = isUser ? { rule: rawRule } : applyFraudRuleOverride(rawRule);
                const isHighlighted = highlighted === rule.id;
                return (
                  <tr
                    key={rule.id}
                    ref={(el) => { ruleRowRefs.current[rule.id] = el; }}
                    className={`${i > 0 ? "border-t border-gray-100" : ""} ${isUser ? "bg-emerald-50/40" : ""} ${isHighlighted ? "ring-2 ring-amber-400 ring-inset" : ""} transition-shadow`}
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
                        <div className="text-[10px] text-gray-500 mt-1.5 leading-relaxed max-w-[480px]">{rule.outcome.note}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${ACTION_TONE[rule.outcome.action]}`}>
                        {ACTION_LABEL[rule.outcome.action]}
                      </span>
                    </td>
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
            const list = getUserFraudRules();
            setUserFraudRules([...list, saved]);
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
            const list = getUserFraudRules().map((r) => (r.id === saved.id ? saved : r));
            setUserFraudRules(list);
            setEditingUser(null);
          }}
        />
      )}

      <div className="text-[10px] text-gray-400 mt-6 max-w-[760px] leading-relaxed">
        Edits persist locally via localStorage (sprks.policy-overrides.v1) and are evaluated on every
        new storefront / Inbox Inquiry. Trips set the Inquiry to On hold (visible) per the brief.
        User-created rules sit alongside seeded ones at the priority you set; conditions are fully editable.
      </div>
    </div>
  );
}

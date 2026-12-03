"use client";

/* Settings → Service Rate Cards. Read-only display of the per-
   entity service catalog (resize / polish / repair / restore /
   engrave / appraise / recert) with prices + turnaround.

   Same shape as the other Policy tabs — header, live resolver,
   layered display. The matrix rendering differs because the data
   is service × entity (not entity × something else). */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";
import {
  ENTITY_RATE_CARDS,
  SERVICE_LABELS,
  SERVICE_BLURB,
  resolveServiceRate,
  formatServiceRateSummary,
  SETTING_TECHNIQUE_LABELS,
  SETTING_SIZE_BANDS,
  type ServiceCode,
  type ServiceRate,
  type SettingTechnique,
  type SettingSizeBand,
  type SettingRiskClass,
} from "@/data/service-rate-cards";
import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
  hasPolicyOverride,
  usePolicyOverridesTick,
} from "@/data/policy-overrides";
import { AtelierPriceBookTab } from "@/ui/operations/AtelierPriceBookTab";

type EntityCode = "br" | "oj" | "gd";

/* ─── Edit drawer ─── */

function EditDrawer({ overrideKey, baseline, onClose }: { overrideKey: string; baseline: ServiceRate | undefined; onClose: () => void }) {
  const existing = getPolicyOverride<ServiceRate>(overrideKey);
  const seed: ServiceRate = baseline ?? { basePriceEur: 0, turnaroundDays: 0, available: true };
  const [available, setAvailable] = useState<boolean>(existing?.available ?? seed.available);
  const [basePriceEur, setBasePriceEur] = useState<number>(existing?.basePriceEur ?? seed.basePriceEur);
  const [turnaroundDays, setTurnaroundDays] = useState<number>(existing?.turnaroundDays ?? seed.turnaroundDays);
  const [perUnitEur, setPerUnitEur] = useState<number | null>(existing?.perUnitEur !== undefined ? existing.perUnitEur : (seed.perUnitEur ?? null));
  const [perUnitLabel, setPerUnitLabel] = useState<string>(existing?.perUnitLabel ?? seed.perUnitLabel ?? "");
  const [dispatchTo, setDispatchTo] = useState<"br" | "oj" | "">((existing?.dispatchTo ?? seed.dispatchTo ?? "") as "br" | "oj" | "");
  const [note, setNote] = useState<string>(existing?.note ?? seed.note ?? "");

  /* Stone-setting per-stone matrix (form-rethink 2026-06-12) — only the
     setting line carries it: technique base € × size factor × risk
     factor + the fragile-value premium %. */
  const isSetting = overrideKey.endsWith(":setting") || !!(existing?.perTechniqueEur ?? seed.perTechniqueEur);
  const [perTech, setPerTech] = useState<Record<SettingTechnique, number>>(
    (existing?.perTechniqueEur ?? seed.perTechniqueEur) ?? { prong: 12, bezel: 18, pave: 9, channel: 14, tension: 45, invisible: 35 },
  );
  const [sizeFactor, setSizeFactor] = useState<Record<SettingSizeBand, number>>(
    (existing?.sizeFactor ?? seed.sizeFactor) ?? { melee: 1, small: 1.5, mid: 2.5, large: 4, statement: 6 },
  );
  const [riskFactor, setRiskFactor] = useState<Record<SettingRiskClass, number>>(
    (existing?.riskFactor ?? seed.riskFactor) ?? { low: 1, medium: 1.25, high: 1.6 },
  );
  const [premiumPct, setPremiumPct] = useState<number>(existing?.fragileValuePremiumPct ?? seed.fragileValuePremiumPct ?? 1.5);

  const handleSave = () => {
    const patch: ServiceRate = {
      basePriceEur,
      turnaroundDays,
      available,
      ...(perUnitEur ? { perUnitEur, perUnitLabel: perUnitLabel || undefined } : {}),
      ...(dispatchTo ? { dispatchTo: dispatchTo as "br" | "oj" } : {}),
      ...(note ? { note } : {}),
      ...(isSetting && available ? { perTechniqueEur: perTech, sizeFactor, riskFactor, fragileValuePremiumPct: premiumPct } : {}),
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
          <div className="text-[13px] font-semibold text-gray-900">Edit rate</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{overrideKey}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Available in-house</label>
            <input type="checkbox" checked={available} onChange={(e) => setAvailable(e.target.checked)} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Base price (EUR)</label>
            <NumberField kind="money" decimals={0} value={basePriceEur} onChange={(n) => setBasePriceEur(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Turnaround (days)</label>
            <NumberField kind="plain" decimals={0} value={turnaroundDays} onChange={(n) => setTurnaroundDays(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Per-unit add-on (EUR)</label>
            <NumberField kind="money" decimals={0} value={perUnitEur} onChange={(n) => setPerUnitEur(n)} placeholder="optional" className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Per-unit label</label>
            <input type="text" value={perUnitLabel} onChange={(e) => setPerUnitLabel(e.target.value)} placeholder="e.g. per stone re-tip" className="px-2 py-1 rounded border border-gray-300 bg-white w-48" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Dispatched to</label>
            <select value={dispatchTo} onChange={(e) => setDispatchTo(e.target.value as "br" | "oj" | "")} className="px-2 py-1 rounded border border-gray-300 bg-white">
              <option value="">in-house</option>
              <option value="br">BR</option>
              <option value="oj">OJ</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-gray-600">Note</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
          </div>

          {/* Per-stone setting matrix — setting line only */}
          {isSetting && available && (
            <div className="border-t border-gray-100 pt-3 space-y-3">
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Per-stone matrix — € per stone = technique × size × risk</div>
              <div>
                <div className="text-[10px] text-gray-500 mb-1">Technique base (€/stone, melee rate)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5">
                  {(Object.keys(SETTING_TECHNIQUE_LABELS) as SettingTechnique[]).map((t) => (
                    <label key={t} className="flex items-center justify-between gap-1 text-[10px] text-gray-600 border border-gray-200 rounded px-1.5 py-1">
                      <span className="truncate">{SETTING_TECHNIQUE_LABELS[t]}</span>
                      <NumberField kind="money" decimals={0} value={perTech[t]} onChange={(n) => setPerTech((p) => ({ ...p, [t]: n ?? 0 }))} className="w-12 px-1 py-0.5 rounded border border-gray-200 bg-white tabular-nums text-right" />
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-gray-500 mb-1">Size-band factor (×)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-1.5">
                  {SETTING_SIZE_BANDS.map((b) => (
                    <label key={b.band} className="flex flex-col gap-0.5 text-[9px] text-gray-500 border border-gray-200 rounded px-1.5 py-1">
                      <span className="truncate" title={b.label}>{b.band}</span>
                      <NumberField kind="plain" decimals={2} value={sizeFactor[b.band]} onChange={(n) => setSizeFactor((p) => ({ ...p, [b.band]: n ?? 1 }))} className="w-full px-1 py-0.5 rounded border border-gray-200 bg-white tabular-nums text-right" />
                    </label>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-1.5">
                {(["low", "medium", "high"] as SettingRiskClass[]).map((r) => (
                  <label key={r} className="flex flex-col gap-0.5 text-[9px] text-gray-500 border border-gray-200 rounded px-1.5 py-1">
                    <span>{r} risk ×</span>
                    <NumberField kind="plain" decimals={2} value={riskFactor[r]} onChange={(n) => setRiskFactor((p) => ({ ...p, [r]: n ?? 1 }))} className="w-full px-1 py-0.5 rounded border border-gray-200 bg-white tabular-nums text-right" />
                  </label>
                ))}
                <label className="flex flex-col gap-0.5 text-[9px] text-gray-500 border border-orange-200 bg-orange-50/40 rounded px-1.5 py-1" title="Extra % of the stone's declared value on HIGH-risk stones — the fragile-and-expensive (emerald) premium">
                  <span>fragile-value %</span>
                  <NumberField kind="plain" decimals={1} value={premiumPct} onChange={(n) => setPremiumPct(n ?? 0)} className="w-full px-1 py-0.5 rounded border border-gray-200 bg-white tabular-nums text-right" />
                </label>
              </div>
            </div>
          )}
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

const SERVICES: ServiceCode[] = ["resize", "polish", "repair", "restore", "engrave", "appraise", "recert", "setting"];
const ENTITY_LIST: Array<{ code: EntityCode; label: string; tone: string }> = [
  { code: "br", label: "BR", tone: "border-emerald-200 bg-emerald-50/30" },
  { code: "oj", label: "OJ", tone: "border-blue-200 bg-blue-50/30" },
  { code: "gd", label: "GD", tone: "border-orange-200 bg-orange-50/30" },
];

export function ServiceRateCardsTab() {
  const [tryEntity, setTryEntity] = useState<EntityCode>("oj");
  const [tryService, setTryService] = useState<ServiceCode>("resize");
  const resolved = resolveServiceRate({ entity: tryEntity, service: tryService });
  usePolicyOverridesTick();
  const [editing, setEditing] = useState<{ key: string; baseline: ServiceRate | undefined } | null>(null);
  const handleEdit = (key: string, baseline: ServiceRate | undefined) => setEditing({ key, baseline });
  const [view, setView] = useState<"counter" | "atelier">("counter");

  return (
    <div className="p-5 max-w-[1100px]">
      <div className="mb-4">
        <div className="text-[18px] font-semibold text-gray-900">Service Rates</div>
        <div className="text-[12px] text-gray-500 mt-1 max-w-[760px]">
          Two price books: <span className="font-medium">counter &amp; bench services</span> (per-entity rate cards) and the{" "}
          <span className="font-medium">atelier production price book</span> (Antwerp Ateliers — steps × profiles × work types).
        </div>
      </div>

      {/* View switch — grow the screen without a new Operations tab (brief §5) */}
      <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 mb-5">
        {([["counter", "Counter & bench services"], ["atelier", "Atelier price book"]] as const).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-3 py-1.5 text-[12px] rounded-md font-medium transition-colors ${view === v ? "bg-white shadow-sm text-gray-900" : "text-gray-500 hover:text-gray-700"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "atelier" && <AtelierPriceBookTab />}

      {view === "counter" && (
      <>
      <div className="mb-5 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed max-w-[760px]">
        <strong>Work Order cost estimates don&apos;t yet read these rates.</strong>
        The WO drawer still uses each partner&apos;s legacy offering cost (configured
        on the contact&apos;s Service Workspace tab). These rate cards drive the
        Pickup Receipt, counter quotes, and the live resolver below — bridging
        them into the WO flow is a separate piece of work.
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
            {ENTITY_LIST.map((e) => <option key={e.code} value={e.code}>{e.label}</option>)}
          </select>
          <label className="text-[11px] text-gray-600">Service</label>
          <select
            value={tryService}
            onChange={(e) => setTryService(e.target.value as ServiceCode)}
            className="px-2 py-1 text-[12px] rounded border border-gray-300 bg-white"
          >
            {SERVICES.map((s) => <option key={s} value={s}>{SERVICE_LABELS[s]}</option>)}
          </select>
        </div>
        <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Resolved rate · {resolved.layerLabel}</div>
          <div className="text-[14px] font-semibold text-gray-900 mb-2">{formatServiceRateSummary(resolved.rate)}</div>
          {resolved.rate?.note && <div className="text-[11px] text-gray-600">{resolved.rate.note}</div>}
          {!resolved.rate && (
            <div className="text-[11px] text-gray-500">No rate seeded for this combination — operator must quote manually.</div>
          )}
        </div>
      </div>

      {/* ── Per-entity rate cards (Layer 2) — entity × service matrix ── */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Per-entity rate cards</div>
          <div className="text-[10px] text-gray-400">Layer 2 — what each entity offers in-house. Greyed rows are dispatched to a sister entity.</div>
        </div>

        <div className="border border-gray-200 rounded-lg overflow-hidden bg-white">
          <table className="w-full text-[11px]">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Service</th>
                {ENTITY_LIST.map((e) => (
                  <th key={e.code} className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
                    {e.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SERVICES.map((s, i) => (
                <tr key={s} className={i > 0 ? "border-t border-gray-100" : ""}>
                  <td className="px-3 py-2 align-top">
                    <div className="text-[12px] font-semibold text-gray-800">{SERVICE_LABELS[s]}</div>
                    <div className="text-[10px] text-gray-500 mt-0.5">{SERVICE_BLURB[s]}</div>
                  </td>
                  {ENTITY_LIST.map((e) => {
                    const rate = ENTITY_RATE_CARDS[e.code][s];
                    const overrideKey = `service-rate:entity:${e.code}:${s}`;
                    const edited = hasPolicyOverride(overrideKey);
                    const stored = getPolicyOverride<ServiceRate>(overrideKey);
                    const displayed = stored ? { ...(rate ?? { basePriceEur: 0, turnaroundDays: 0, available: true }), ...stored } : rate;
                    const cellFooter = (
                      <button onClick={() => handleEdit(overrideKey, rate)} className="text-[10px] mt-1.5 px-1.5 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-500" title={edited ? "Edit local override" : "Add local override"}>
                        {edited ? "Edited · edit" : "Edit"}
                      </button>
                    );
                    if (!displayed) {
                      return (
                        <td key={e.code} className="px-3 py-2 align-top text-gray-300 text-[11px]">
                          —
                          <div>{cellFooter}</div>
                        </td>
                      );
                    }
                    if (!displayed.available) {
                      return (
                        <td key={e.code} className="px-3 py-2 align-top">
                          <div className="text-[11px] text-gray-500 italic">
                            Dispatched{displayed.dispatchTo ? ` → ${displayed.dispatchTo.toUpperCase()}` : ""}
                          </div>
                          {displayed.note && <div className="text-[10px] text-gray-400 mt-0.5">{displayed.note}</div>}
                          {cellFooter}
                        </td>
                      );
                    }
                    return (
                      <td key={e.code} className="px-3 py-2 align-top">
                        <div className="text-[12px] font-semibold text-gray-900 tabular-nums flex items-center gap-1.5">
                          {displayed.perTechniqueEur
                            /* Setting is a per-stone matrix, not a flat base —
                               show the technique range, not a misleading €0. */
                            ? (() => { const vals = Object.values(displayed.perTechniqueEur); const lo = Math.min(...vals); const hi = Math.max(...vals); return <>{formatMoney(lo, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}–{formatMoney(hi, "EUR", { decimals: 0, locale: readLocaleFromStorage() })} <span className="text-[10px] text-gray-500 font-normal">per stone</span></>; })()
                            : formatMoney(displayed.basePriceEur, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}
                          {edited && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-amber-100 text-amber-700">edited</span>}
                        </div>
                        <div className="text-[10px] text-gray-500 mt-0.5">
                          {displayed.turnaroundDays}d turnaround
                          {displayed.perTechniqueEur && (
                            <> · × size × risk matrix</>
                          )}
                          {displayed.perUnitEur && (
                            <> · +{formatMoney(displayed.perUnitEur, "EUR", { decimals: 0, locale: readLocaleFromStorage() })} {displayed.perUnitLabel ?? "per unit"}</>
                          )}
                          {displayed.dispatchTo && (
                            <> · dispatched → {displayed.dispatchTo.toUpperCase()}</>
                          )}
                        </div>
                        {displayed.note && <div className="text-[10px] text-gray-400 mt-0.5 leading-relaxed">{displayed.note}</div>}
                        {cellFooter}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
        (Pickup Receipt doc detail, counter quoting). Per-partner overrides will live on the Contact record
        when an external bench partner has its own pricing.
      </div>
      </>
      )}
    </div>
  );
}

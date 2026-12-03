"use client";

/* Settings → Service Rate Cards → "Atelier price book" view.
   The editor + live demo for the SampleJewelryCo / Antwerp Ateliers PRODUCTION price
   book (service-pricing.ts kernel, persisted via pricing-overrides.ts). Grown
   INTO the Service Rates screen (brief §5 — no new separate area); the existing
   per-entity counter/bench rate cards stay in the sibling view.

   Two orthogonal dials (the locked model): a WORK TYPE picks which step-lines
   bill; a PRICE PROFILE prices each line. This screen edits the base catalog +
   both dials, and demonstrates a resolved quote live.

   Numbers are Dima-confirmed (2026-06-20); the four "no fixed price" steps
   (design / clean / polish / engrave) show a per-job estimate, flagged inline. */

import { useMemo, useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";
import {
  STEP_LABELS,
  STEP_ORDER,
  BASE_CATALOG,
  PRICE_PROFILES,
  WORK_TYPES,
  DEFAULT_PROFILE,
  DEFAULT_WORK_TYPE,
  type ProductionStep,
  type StepRate,
  type PriceProfile,
  type WorkType,
  type PolishTier,
  type EngraveKind,
  type StepInput,
} from "@/data/service-pricing";
import {
  getEffectiveStepRate,
  getEffectiveProfile,
  getEffectiveProfiles,
  getEffectiveWorkType,
  getEffectiveWorkTypes,
  setPricingOverride,
  clearPricingOverride,
  hasPricingOverride,
  usePricingOverridesTick,
  computeLivePricingQuote,
} from "@/data/pricing-overrides";
import {
  SETTING_TECHNIQUE_LABELS,
  SETTING_SIZE_BANDS,
  type SettingTechnique,
  type SettingSizeBand,
  type SettingRiskClass,
} from "@/data/service-rate-cards";

const eur = (n: number, decimals: 0 | 2 = 2) =>
  formatMoney(n, "EUR", { decimals, locale: readLocaleFromStorage() });

/* Plain-English one-liner of a step's rule, from its (effective) rate. */
function ruleSummary(rate: StepRate): string {
  const parts: string[] = [];
  if (rate.flatEur != null) parts.push(`${eur(rate.flatEur, 0)} flat`);
  if (rate.perPieceEur != null) parts.push(`${eur(rate.perPieceEur, 0)}/piece`);
  if (rate.perGramEur != null) parts.push(`${eur(rate.perGramEur, 0)}/gram`);
  if (rate.perGramFactor != null) parts.push(`grams × ${Math.round(rate.perGramFactor * 100) / 100}`);
  if (rate.perStoneEur != null) parts.push(`${eur(rate.perStoneEur, 2)}/stone${rate.usesSettingMatrix ? " × matrix" : ""}`);
  if (rate.tiers) parts.push(`${eur(rate.tiers.simple, 0)} / ${eur(rate.tiers.medium, 0)} / ${eur(rate.tiers.complex, 0)} tiers`);
  if (rate.variants) parts.push(Object.entries(rate.variants).map(([k, v]) => `${k} ${eur(v, 0)}`).join(" / "));
  if (rate.volumeBreak) parts.push(`≥${rate.volumeBreak.minPieces}pc → ${eur(rate.volumeBreak.perPieceEur, 0)}/pc`);
  return parts.join(" + ") || "—";
}

/* ════════════════════ Base-step edit drawer ════════════════════ */

function BaseStepDrawer({ step, onClose }: { step: ProductionStep; onClose: () => void }) {
  const seed = BASE_CATALOG[step];
  const eff = getEffectiveStepRate(step);
  const has = (k: keyof StepRate) => seed[k] !== undefined;

  const [flatEur, setFlat] = useState<number | null>(eff.flatEur ?? null);
  const [perPieceEur, setPiece] = useState<number | null>(eff.perPieceEur ?? null);
  const [perGramEur, setGram] = useState<number | null>(eff.perGramEur ?? null);
  const [perGramFactor, setGramF] = useState<number | null>(eff.perGramFactor ?? null);
  const [perStoneEur, setStone] = useState<number | null>(eff.perStoneEur ?? null);
  const [tiers, setTiers] = useState<Record<PolishTier, number>>(eff.tiers ?? { simple: 0, medium: 0, complex: 0 });
  const [variants, setVariants] = useState<Record<string, number>>(eff.variants ?? {});
  const [vbMin, setVbMin] = useState<number | null>(eff.volumeBreak?.minPieces ?? null);
  const [vbRate, setVbRate] = useState<number | null>(eff.volumeBreak?.perPieceEur ?? null);
  const [provisional, setProvisional] = useState<boolean>(Boolean(eff.provisional));
  const [note, setNote] = useState<string>(eff.note ?? "");

  const save = () => {
    const patch: StepRate = {};
    if (has("flatEur")) patch.flatEur = flatEur ?? 0;
    if (has("perPieceEur")) patch.perPieceEur = perPieceEur ?? 0;
    if (has("perGramEur")) patch.perGramEur = perGramEur ?? 0;
    if (has("perGramFactor")) patch.perGramFactor = perGramFactor ?? 0;
    if (has("perStoneEur")) patch.perStoneEur = perStoneEur ?? 0;
    if (seed.usesSettingMatrix) patch.usesSettingMatrix = true;
    if (has("tiers")) patch.tiers = tiers;
    if (has("variants")) patch.variants = variants;
    if (has("volumeBreak")) patch.volumeBreak = vbMin != null && vbRate != null ? { minPieces: vbMin, perPieceEur: vbRate } : null;
    patch.provisional = provisional;
    if (note.trim()) patch.note = note.trim();
    setPricingOverride<StepRate>(`base:${step}`, patch);
    onClose();
  };
  const reset = () => { clearPricingOverride(`base:${step}`); onClose(); };

  const fieldRow = (label: string, node: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3"><label className="text-gray-600">{label}</label>{node}</div>
  );
  const moneyInput = (val: number | null, set: (n: number | null) => void, decimals = 0) => (
    <NumberField kind="money" decimals={decimals} value={val} onChange={set} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[480px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">Edit {STEP_LABELS[step].toLowerCase()} price</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">base:{step}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          {has("flatEur") && fieldRow("Flat fee (EUR)", moneyInput(flatEur, setFlat))}
          {has("perPieceEur") && fieldRow("Per piece (EUR)", moneyInput(perPieceEur, setPiece))}
          {has("perGramEur") && fieldRow("Per gram (EUR)", moneyInput(perGramEur, setGram, 2))}
          {has("perGramFactor") && fieldRow("Grams × factor", <NumberField kind="plain" decimals={2} value={perGramFactor} onChange={setGramF} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />)}
          {has("perStoneEur") && fieldRow(seed.usesSettingMatrix ? "Per stone base (EUR) × matrix" : "Per stone (EUR)", moneyInput(perStoneEur, setStone, 2))}
          {has("tiers") && (
            <div className="space-y-1.5">
              <div className="text-[10px] text-gray-500 uppercase tracking-wider">Tier prices (EUR)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5">
                {(["simple", "medium", "complex"] as PolishTier[]).map((t) => (
                  <label key={t} className="flex flex-col gap-0.5 text-[10px] text-gray-500 border border-gray-200 rounded px-1.5 py-1">
                    <span>{t}</span>
                    <NumberField kind="money" decimals={0} value={tiers[t]} onChange={(n) => setTiers((p) => ({ ...p, [t]: n ?? 0 }))} className="w-full px-1 py-0.5 rounded border border-gray-200 bg-white tabular-nums text-right" />
                  </label>
                ))}
              </div>
            </div>
          )}
          {has("variants") && (
            <div className="space-y-1.5">
              <div className="text-[10px] text-gray-500 uppercase tracking-wider">Variant prices (EUR / piece)</div>
              <div className="grid grid-cols-2 gap-1.5">
                {Object.keys(variants).map((k) => (
                  <label key={k} className="flex flex-col gap-0.5 text-[10px] text-gray-500 border border-gray-200 rounded px-1.5 py-1">
                    <span className="capitalize">{k}</span>
                    <NumberField kind="money" decimals={0} value={variants[k]} onChange={(n) => setVariants((p) => ({ ...p, [k]: n ?? 0 }))} className="w-full px-1 py-0.5 rounded border border-gray-200 bg-white tabular-nums text-right" />
                  </label>
                ))}
              </div>
            </div>
          )}
          {has("volumeBreak") && (
            <div className="grid grid-cols-2 gap-3">
              {fieldRow("Volume ≥ (pieces)", <NumberField kind="plain" decimals={0} value={vbMin} onChange={setVbMin} className="px-2 py-1 rounded border border-gray-300 bg-white w-24 tabular-nums" />)}
              {fieldRow("then €/piece", moneyInput(vbRate, setVbRate))}
            </div>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-3">
            <label className="text-gray-600" title="When ON, the line is flagged 'no fixed price' — the € is a per-job estimate">No fixed price (quote per job)</label>
            <input type="checkbox" checked={provisional} onChange={(e) => setProvisional(e.target.checked)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-gray-600">Note</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
          </div>
        </div>
        <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between gap-2">
          <button onClick={reset} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">Reset to seed</button>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">Cancel</button>
            <button onClick={save} className="px-3 py-1.5 text-[12px] rounded-md font-medium text-white bg-gray-900 hover:bg-gray-800">Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════ Profile edit drawer ════════════════════ */

type StepOv = { mode: "inherit" | "mult" | "abs"; multiplier: number; absoluteEur: number };

function ProfileDrawer({ id, isNew, onClose }: { id: string; isNew: boolean; onClose: () => void }) {
  const seed = (PRICE_PROFILES as Record<string, PriceProfile>)[id];
  const eff = isNew ? null : getEffectiveProfile(id);
  const [label, setLabel] = useState<string>(eff?.label ?? "");
  const [multiplier, setMultiplier] = useState<number>(eff?.multiplier ?? 1);
  const [margin, setMargin] = useState<number>(eff?.targetMarginPct ?? 0);
  const [note, setNote] = useState<string>(eff?.note ?? "");
  const [overrides, setOverrides] = useState<Record<string, StepOv>>(() => {
    const out: Record<string, StepOv> = {};
    for (const step of STEP_ORDER) {
      const ov = eff?.stepOverrides?.[step];
      out[step] = {
        mode: ov?.absoluteEur != null ? "abs" : ov?.multiplier != null ? "mult" : "inherit",
        multiplier: ov?.multiplier ?? multiplier,
        absoluteEur: ov?.absoluteEur ?? 0,
      };
    }
    return out;
  });

  const save = () => {
    const stepOverrides: PriceProfile["stepOverrides"] = {};
    for (const step of STEP_ORDER) {
      const o = overrides[step];
      if (o.mode === "abs") stepOverrides![step] = { absoluteEur: o.absoluteEur };
      else if (o.mode === "mult") stepOverrides![step] = { multiplier: o.multiplier };
    }
    const profile: PriceProfile = {
      id, label: label.trim() || id, multiplier, targetMarginPct: margin,
      ...(Object.keys(stepOverrides!).length ? { stepOverrides } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    setPricingOverride<PriceProfile>(`profile:${id}`, profile);
    onClose();
  };
  const reset = () => { clearPricingOverride(`profile:${id}`); onClose(); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[520px] max-w-[100vw] max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="text-[13px] font-semibold text-gray-900">{isNew ? "New price profile" : `Edit ${eff?.label} profile`}</div>
          <div className="text-[10px] text-gray-500 mt-0.5 font-mono">profile:{id}</div>
        </div>
        <div className="p-5 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Name</label>
            <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Lux" className="px-2 py-1 rounded border border-gray-300 bg-white w-48 text-[12px]" disabled={!isNew && !!seed} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Global multiplier (×)</label>
            <NumberField kind="plain" decimals={2} value={multiplier} onChange={(n) => setMultiplier(n ?? 1)} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-gray-600">Target margin (%)</label>
            <NumberField kind="percent" value={margin} onChange={(n) => setMargin(n ?? 0)} className="px-2 py-1 rounded border border-gray-300 bg-white w-32 tabular-nums" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-gray-600">Note</label>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} className="px-2 py-1 rounded border border-gray-300 bg-white w-full text-[11px]" />
          </div>
          <div className="border-t border-gray-100 pt-3 space-y-2">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Per-step overrides — beat the global multiplier</div>
            {STEP_ORDER.map((step) => {
              const o = overrides[step];
              const set = (patch: Partial<StepOv>) => setOverrides((p) => ({ ...p, [step]: { ...p[step], ...patch } }));
              return (
                <div key={step} className="flex items-center gap-2">
                  <span className="text-[11px] text-gray-600 w-32 truncate">{STEP_LABELS[step]}</span>
                  <select value={o.mode} onChange={(e) => set({ mode: e.target.value as StepOv["mode"] })} className="px-1.5 py-0.5 rounded border border-gray-300 bg-white text-[11px]">
                    <option value="inherit">inherit ×{multiplier}</option>
                    <option value="mult">custom ×</option>
                    <option value="abs">absolute €</option>
                  </select>
                  {o.mode === "mult" && <NumberField kind="plain" decimals={2} value={o.multiplier} onChange={(n) => set({ multiplier: n ?? 1 })} className="px-1.5 py-0.5 rounded border border-gray-300 bg-white w-20 tabular-nums text-right" />}
                  {o.mode === "abs" && <NumberField kind="money" decimals={2} value={o.absoluteEur} onChange={(n) => set({ absoluteEur: n ?? 0 })} className="px-1.5 py-0.5 rounded border border-gray-300 bg-white w-24 tabular-nums text-right" />}
                </div>
              );
            })}
          </div>
        </div>
        <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between gap-2">
          <button onClick={reset} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">{seed ? "Reset to seed" : "Delete profile"}</button>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 hover:bg-gray-50 text-gray-600">Cancel</button>
            <button onClick={save} className="px-3 py-1.5 text-[12px] rounded-md font-medium text-white bg-gray-900 hover:bg-gray-800">Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════ The view ════════════════════ */

const RISK_OPTS: SettingRiskClass[] = ["low", "medium", "high"];

export function AtelierPriceBookTab() {
  usePricingOverridesTick();
  const [editStep, setEditStep] = useState<ProductionStep | null>(null);
  const [editProfile, setEditProfile] = useState<{ id: string; isNew: boolean } | null>(null);
  const [newName, setNewName] = useState("");

  const catalog = useMemo(() => STEP_ORDER.map((s) => ({ step: s, rate: getEffectiveStepRate(s) })), [editStep, editProfile]);
  const profiles = getEffectiveProfiles();
  const workTypes = getEffectiveWorkTypes();
  const provisionalCount = catalog.filter((c) => c.rate.provisional).length;

  /* ── Demo state ── */
  const [demoProfile, setDemoProfile] = useState<string>(DEFAULT_PROFILE);
  const [demoWorkType, setDemoWorkType] = useState<string>(DEFAULT_WORK_TYPE);
  const [pieces, setPieces] = useState<number>(1);
  const [grams, setGrams] = useState<number>(5);
  const [stones, setStones] = useState<number>(3);
  const [polishTier, setPolishTier] = useState<PolishTier>("medium");
  const [technique, setTechnique] = useState<SettingTechnique>("prong");
  const [sizeBand, setSizeBand] = useState<SettingSizeBand>("small");
  const [risk, setRisk] = useState<SettingRiskClass>("low");
  const [engraveKind, setEngraveKind] = useState<EngraveKind>("laser");

  const demoQuote = useMemo(() => {
    const inputs: StepInput[] = STEP_ORDER.map((step) => ({
      step, pieces, grams, stones,
      polishTier,
      setting: { technique, sizeBand, risk },
      engraveKind,
    }));
    return computeLivePricingQuote(inputs, demoProfile, demoWorkType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoProfile, demoWorkType, pieces, grams, stones, polishTier, technique, sizeBand, risk, engraveKind, editStep, editProfile]);

  const addProfile = () => {
    const slug = newName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!slug) return;
    /* Find a genuinely-free id (a count suffix can collide after a delete +
       re-add — loop until unused so we never clobber an existing profile). */
    const taken = new Set(profiles.map((p) => p.id));
    let id = slug;
    for (let n = 2; taken.has(id); n++) id = `${slug}-${n}`;
    setNewName("");
    setEditProfile({ id, isNew: true });
  };

  const toggleStep = (wt: WorkType, step: ProductionStep) => {
    const has = wt.billableSteps.includes(step);
    const billableSteps = has ? wt.billableSteps.filter((s) => s !== step) : [...wt.billableSteps, step];
    setPricingOverride<WorkType>(`worktype:${wt.id}`, { id: wt.id, label: wt.label, billableSteps, ...(wt.note ? { note: wt.note } : {}) });
  };

  const inputCls = "px-2 py-1 rounded border border-gray-300 bg-white text-[12px]";

  return (
    <div className="space-y-6">
      {/* Dima-confirmed banner — the flagged steps have no fixed price */}
      <div className="border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed max-w-[820px]">
        <strong>Dima-confirmed (2026-06-20).</strong> {provisionalCount} of {catalog.length}{" "}steps have
        no fixed price — design, cleaning, polishing &amp; engraving are quoted by complexity, flagged{" "}
        <span className="inline-flex items-center px-1 py-0.5 rounded text-[9px] font-semibold bg-amber-100 text-amber-700">no fixed price</span>{" "}
        below; the € shown is a starting estimate. The other steps carry Dima&apos;s firm figures.
      </div>

      {/* ── Base catalog ── */}
      <section>
        <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider mb-2">Base catalog — per production step</div>
        <div className="border border-gray-200 rounded-lg overflow-hidden bg-white">
          <table className="w-full text-[11px]">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Step</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Rule</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-gray-500 uppercase tracking-wider w-20"></th>
              </tr>
            </thead>
            <tbody>
              {catalog.map(({ step, rate }, i) => {
                const edited = hasPricingOverride(`base:${step}`);
                return (
                  <tr key={step} className={i > 0 ? "border-t border-gray-100" : ""}>
                    <td className="px-3 py-2 align-top">
                      <div className="text-[12px] font-medium text-gray-800 flex items-center gap-1.5">
                        {STEP_LABELS[step]}
                        {rate.provisional && <span title="No fixed price — quote per job; the € shown is an estimate" className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-amber-100 text-amber-700">no fixed price</span>}
                        {edited && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-blue-100 text-blue-700">edited</span>}
                      </div>
                      {rate.note && <div className="text-[10px] text-gray-400 mt-0.5">{rate.note}</div>}
                    </td>
                    <td className="px-3 py-2 align-top text-[11px] text-gray-700 tabular-nums">{ruleSummary(rate)}</td>
                    <td className="px-3 py-2 align-top text-right">
                      <button onClick={() => setEditStep(step)} className="text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-600">{edited ? "Edited" : "Edit"}</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── Price profiles ── */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">Price profiles — money tier</div>
          <div className="flex items-center gap-1.5">
            <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New profile name" className="px-2 py-1 rounded border border-gray-300 bg-white text-[11px] w-36" onKeyDown={(e) => e.key === "Enter" && addProfile()} />
            <button onClick={addProfile} className="text-[11px] px-2 py-1 rounded border border-gray-300 hover:bg-gray-50 text-gray-700">+ Add</button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {profiles.map((p) => {
            const edited = hasPricingOverride(`profile:${p.id}`);
            const isSeed = !!(PRICE_PROFILES as Record<string, PriceProfile>)[p.id];
            const ovCount = p.stepOverrides ? Object.keys(p.stepOverrides).length : 0;
            return (
              <div key={p.id} className={`border rounded-lg p-3 ${edited ? "border-blue-200 bg-blue-50/30" : "border-gray-200 bg-white"}`}>
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="text-[12px] font-semibold text-gray-900 flex items-center gap-1.5">
                    {p.label}
                    {!isSeed && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-gray-100 text-gray-600">custom</span>}
                  </div>
                  <button onClick={() => setEditProfile({ id: p.id, isNew: false })} className="text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-600 shrink-0">{edited ? "Edited" : "Edit"}</button>
                </div>
                <div className="text-[22px] font-bold text-gray-900 tabular-nums leading-none">×{p.multiplier}</div>
                <div className="text-[10px] text-gray-500 mt-1">target margin {p.targetMarginPct}%</div>
                {ovCount > 0 && <div className="text-[10px] text-blue-600 mt-1">{ovCount} step override{ovCount > 1 ? "s" : ""}</div>}
                {p.note && <div className="text-[10px] text-gray-400 mt-1 leading-snug">{p.note}</div>}
              </div>
            );
          })}
        </div>
      </section>

      {/* ── Work types ── */}
      <section>
        <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider mb-2">Work types — which steps bill</div>
        <div className="space-y-2">
          {workTypes.map((wt) => {
            const edited = hasPricingOverride(`worktype:${wt.id}`);
            return (
              <div key={wt.id} className={`border rounded-lg p-3 ${edited ? "border-blue-200 bg-blue-50/30" : "border-gray-200 bg-white"}`}>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-[12px] font-semibold text-gray-900 flex items-center gap-1.5">
                    {wt.label}
                    {edited && <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-semibold bg-blue-100 text-blue-700">edited</span>}
                  </div>
                  {edited && <button onClick={() => clearPricingOverride(`worktype:${wt.id}`)} className="text-[10px] px-2 py-0.5 rounded border border-gray-200 hover:bg-gray-50 text-gray-500">Reset</button>}
                </div>
                {wt.note && <div className="text-[10px] text-gray-400 mb-2">{wt.note}</div>}
                <div className="flex flex-wrap gap-1.5">
                  {STEP_ORDER.map((step) => {
                    const on = wt.billableSteps.includes(step);
                    return (
                      <button key={step} onClick={() => toggleStep(wt, step)} className={`text-[10px] px-2 py-1 rounded border transition-colors ${on ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-medium" : "border-gray-200 bg-white text-gray-400 line-through"}`}>
                        {STEP_LABELS[step]}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── Resolve a quote demo ── */}
      <section>
        <div className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider mb-2">Resolve a quote</div>
        <div className="bg-white border border-blue-200 rounded-lg p-4">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <label className="text-[11px] text-gray-600">Profile</label>
            <select value={demoProfile} onChange={(e) => setDemoProfile(e.target.value)} className={inputCls}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <label className="text-[11px] text-gray-600">Work type</label>
            <select value={demoWorkType} onChange={(e) => setDemoWorkType(e.target.value)} className={inputCls}>
              {workTypes.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 text-[11px] text-gray-600">
            <label className="flex items-center gap-1.5">Pieces <NumberField kind="plain" decimals={0} value={pieces} onChange={(n) => setPieces(n ?? 1)} className="w-16 px-1.5 py-0.5 rounded border border-gray-300 bg-white tabular-nums" /></label>
            <label className="flex items-center gap-1.5">Grams <NumberField kind="plain" decimals={1} value={grams} onChange={(n) => setGrams(n ?? 0)} className="w-16 px-1.5 py-0.5 rounded border border-gray-300 bg-white tabular-nums" /></label>
            <label className="flex items-center gap-1.5">Stones <NumberField kind="plain" decimals={0} value={stones} onChange={(n) => setStones(n ?? 0)} className="w-16 px-1.5 py-0.5 rounded border border-gray-300 bg-white tabular-nums" /></label>
            <label className="flex items-center gap-1.5">Polish
              <select value={polishTier} onChange={(e) => setPolishTier(e.target.value as PolishTier)} className={inputCls}>
                {(["simple", "medium", "complex"] as PolishTier[]).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">Setting
              <select value={technique} onChange={(e) => setTechnique(e.target.value as SettingTechnique)} className={inputCls}>
                {(Object.keys(SETTING_TECHNIQUE_LABELS) as SettingTechnique[]).map((t) => <option key={t} value={t}>{SETTING_TECHNIQUE_LABELS[t]}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">Size
              <select value={sizeBand} onChange={(e) => setSizeBand(e.target.value as SettingSizeBand)} className={inputCls}>
                {SETTING_SIZE_BANDS.map((b) => <option key={b.band} value={b.band}>{b.band}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">Risk
              <select value={risk} onChange={(e) => setRisk(e.target.value as SettingRiskClass)} className={inputCls}>
                {RISK_OPTS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">Engrave
              <select value={engraveKind} onChange={(e) => setEngraveKind(e.target.value as EngraveKind)} className={inputCls}>
                {(["laser", "hand"] as EngraveKind[]).map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
          </div>
          <div className="rounded-md border border-gray-200 overflow-hidden">
            <table className="w-full text-[11px]">
              <thead className="bg-gray-50/60">
                <tr>
                  <th className="px-3 py-1.5 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Line</th>
                  <th className="px-3 py-1.5 text-left text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Detail</th>
                  <th className="px-3 py-1.5 text-right text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Price</th>
                </tr>
              </thead>
              <tbody>
                {demoQuote.lines.map((l) => (
                  <tr key={l.step} className={`border-t border-gray-100 ${l.billable ? "" : "opacity-40"}`}>
                    <td className="px-3 py-1.5 text-gray-800 flex items-center gap-1.5">
                      {l.label}
                      {l.provisional && l.billable && <span className="inline-flex items-center px-1 rounded text-[8px] font-semibold bg-amber-100 text-amber-700">prov</span>}
                    </td>
                    <td className="px-3 py-1.5 text-gray-500">{l.billable ? l.detail : <span className="italic">not billed</span>}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-gray-900 font-medium">{l.billable ? eur(l.amountEur) : "—"}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-200 bg-gray-50/60">
                  <td className="px-3 py-2 text-[12px] font-semibold text-gray-900" colSpan={2}>
                    Total{demoQuote.anyProvisional && <span className="ml-1.5 text-[10px] font-normal text-amber-600">(includes provisional lines)</span>}
                  </td>
                  <td className="px-3 py-2 text-right text-[14px] font-bold text-gray-900 tabular-nums">{eur(demoQuote.totalEur)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      {editStep && <BaseStepDrawer step={editStep} onClose={() => setEditStep(null)} />}
      {editProfile && <ProfileDrawer id={editProfile.id} isNew={editProfile.isNew} onClose={() => setEditProfile(null)} />}
    </div>
  );
}

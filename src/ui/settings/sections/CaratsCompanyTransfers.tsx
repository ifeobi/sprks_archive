"use client";

/* ═══ Settings · Company transfers ═══
   The price and VAT applied when ONE OF OUR OWN COMPANIES sells stock to another —
   SampleTradingCo → SampleJewelryCo, SampleTradingCo → SampleRetailCo, SampleJewelryCo → SampleRetailCo.

   Ben set the defaults on 2026-07-26: 10% on the Belgian route with 21% VAT, 5% on
   the routes into Paris with no VAT (an intra-EU supply SampleRetailCo self-accounts for).
   Every one of those is a DEFAULT — this screen is where he changes it or waives the
   margin entirely, which is the whole reason it exists. Deliberately three plain
   rows, no matrix: there are exactly three routes and each has two decisions.

   Saving AWAITS the server. A rejected write must never leave a margin looking
   changed on screen while invoices go out on the old one. */

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";
import { useLocaleConfig, useFormat } from "@/lib/format";
import type { DocEntity } from "@/data/documents";
import {
  configForPair,
  defaultConfigForPair,
  intercoOverrideKey,
  describePairConfig,
  isValidMarginPct,
  WAIVED_MARGIN,
  type IntercompanyPairConfig,
  type VatMode,
} from "@/logic/documents/intercompanyPricing";
import {
  setPricingOverrideConfirmed,
  clearPricingOverrideConfirmed,
  hasPricingOverride,
  usePricingOverridesTick,
} from "@/data/pricing-overrides";

/** The three real routes. There is no fourth — a stone never goes back up the
    chain as a transfer, and SampleRetailCo sells to customers, not to us. */
const ROUTES: Array<{
  source: DocEntity;
  dest: DocEntity;
  from: string;
  to: string;
  where: string;
}> = [
  { source: "br", dest: "oj", from: "SampleTradingCo", to: "SampleJewelryCo", where: "Antwerp → Antwerp · both Belgian" },
  { source: "br", dest: "gd", from: "SampleTradingCo", to: "SampleRetailCo", where: "Antwerp → Paris · crosses the border" },
  { source: "oj", dest: "gd", from: "SampleJewelryCo", to: "SampleRetailCo", where: "Antwerp → Paris · crosses the border" },
];

const VAT_CHOICES: Array<{ mode: VatMode; label: string; hint: string }> = [
  { mode: "standard", label: "21% Belgian VAT", hint: "Both companies are Belgian — an ordinary domestic sale." },
  { mode: "intra-eu", label: "No VAT — intra-EU", hint: "Crosses an EU border: exempt, the buyer accounts for the VAT." },
  { mode: "none", label: "No VAT — intra-group", hint: "At cost inside the group, no VAT at all." },
];

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="mb-3">
      <div className="text-[13px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
    </div>
  );
}

export function CaratsCompanyTransfers() {
  useLocaleConfig();
  const fmt = useFormat();
  const toast = useToast();
  /* Re-resolve every row whenever an override lands — including one saved by another
     session, which arrives through the shared store's realtime hydrate. */
  const tick = usePricingOverridesTick();
  const [saving, setSaving] = useState<string | null>(null);
  /* The margin box being typed in, so a half-typed "1" doesn't price anything. */
  const [draft, setDraft] = useState<Record<string, number>>({});

  const save = async (
    source: DocEntity,
    dest: DocEntity,
    patch: Partial<IntercompanyPairConfig>,
    what: string,
  ) => {
    const key = intercoOverrideKey(source, dest);
    setSaving(key);
    try {
      /* ONLY the changed fields — setPricingOverrideConfirmed merges this
         server-side against whatever the row holds AT WRITE TIME (adversarial
         review, 2026-07-27). Pre-merging {...configForPair(source, dest),
         ...patch} here sent a full snapshot built from this tab's own
         possibly-stale read, so two operators editing different fields of the
         same pair at nearly the same time could each overwrite the other's
         change outright — whichever full-object write landed last won,
         silently. */
      await setPricingOverrideConfirmed<IntercompanyPairConfig>(
        key,
        patch,
        `Changed company-transfer terms (${source.toUpperCase()} → ${dest.toUpperCase()})`,
      );
      toast.show(`${source.toUpperCase()} → ${dest.toUpperCase()} · ${what}`, "success");
    } catch (err) {
      /* The cache was NOT touched, so the row on screen still shows the real saved
         value — say so plainly rather than leaving a silent stale number, and keep
         the real reason (RLS, auth, network) in the log so it can be diagnosed. */
      console.error("[company-transfers] save failed", key, err);
      toast.show(
        err instanceof Error && /still loading/.test(err.message)
          ? "Settings are still loading — give it a second and try again. Nothing changed."
          : "Couldn't save that — nothing changed. Check the connection and try again.",
        "error",
      );
    } finally {
      setSaving(null);
    }
  };

  const reset = async (source: DocEntity, dest: DocEntity) => {
    const key = intercoOverrideKey(source, dest);
    setSaving(key);
    try {
      await clearPricingOverrideConfirmed(
        key,
        `Reset company-transfer terms to default (${source.toUpperCase()} → ${dest.toUpperCase()})`,
      );
      setDraft((d) => { const { [key]: _drop, ...rest } = d; void _drop; return rest; });
      toast.show(`${source.toUpperCase()} → ${dest.toUpperCase()} · back to the default`, "success");
    } catch (err) {
      console.error("[company-transfers] reset failed", key, err);
      toast.show("Couldn't reset that — nothing changed.", "error");
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="max-w-4xl space-y-5" data-tick={tick}>
      <div>
        <SectionHeader
          title="When one of our companies sells to another"
          desc="SampleTradingCo, SampleJewelryCo and SampleRetailCo are three separate companies, so stock moving between them is a real sale with a real price. These are the terms it uses. Change any of them here, or waive the margin so the stone moves at exactly what it cost us."
        />

        <div className="border border-gray-200 rounded-lg overflow-hidden">
          {ROUTES.map(({ source, dest, from, to, where }) => {
            const key = intercoOverrideKey(source, dest);
            const cfg = configForPair(source, dest);
            const def = defaultConfigForPair(source, dest);
            const edited = hasPricingOverride(key);
            const busy = saving === key;
            const marginPct = isValidMarginPct(cfg.marginPct) ? cfg.marginPct : 0;
            const savedMarginShown = Math.round(marginPct * 1000) / 10;
            const shownMargin = draft[key] ?? savedMarginShown;
            const typedDiffers = draft[key] != null && draft[key] !== savedMarginShown;
            const waived = cfg.pricingBasis === "at-cost" || marginPct === 0;
            /* Locale-formatted, not string-concatenated — a EU locale writes 12,5 %
               where a US one writes 12.5% (review gate 2026-07-26). */
            const described = {
              price: waived ? "At cost — no margin" : `Cost + ${fmt.percent(marginPct * 100)}`,
              vat:
                cfg.vatMode === "standard"
                  ? `${fmt.percent(cfg.vatRate * 100)} VAT`
                  : describePairConfig(cfg).vat,
            };

            return (
              <div key={key} className="border-b border-gray-100 last:border-b-0 px-3 py-3">
                {/* ── who → who ── */}
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-gray-900 truncate">
                      {from} <span className="text-gray-400">→</span> {to}
                      {edited && (
                        <span className="ml-2 text-[9px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-1 py-0.5">
                          changed
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-gray-500 mt-0.5">{where}</div>
                  </div>
                  <div className="text-[10px] text-gray-600 tabular-nums shrink-0 text-right">
                    {described.price}
                    <span className="text-gray-300"> · </span>
                    {described.vat}
                  </div>
                </div>

                {/* ── the two decisions ── */}
                <div className="flex flex-wrap items-end gap-4">
                  {/* margin */}
                  <div>
                    <div className="text-[10px] text-gray-500 mb-1">Add on top of cost</div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-[74px]">
                        <NumberField
                          kind="percent"
                          value={shownMargin}
                          onChange={(v) => setDraft((d) => ({ ...d, [key]: v ?? 0 }))}
                          disabled={busy}
                          aria-label={`Margin on ${from} to ${to}, percent`}
                        />
                      </div>
                      <span className="text-[10px] text-gray-400">%</span>
                      {/* Apply appears only once the number actually differs — an
                          explicit press, so a half-typed figure never saves and no
                          keystroke writes to the server. */}
                      {typedDiffers && (
                        <button
                          onClick={() => {
                            const v = draft[key]!;
                            if (!isValidMarginPct(v) || v > 100) {
                              toast.show("A margin has to be between 0 and 100%.", "error");
                              setDraft((d) => { const { [key]: _drop, ...rest } = d; void _drop; return rest; });
                              return;
                            }
                            const next = Math.round(v * 10) / 1000;
                            void save(source, dest, {
                              pricingBasis: next === 0 ? "at-cost" : "at-margin",
                              marginPct: next,
                            }, next === 0 ? "margin waived" : `now cost + ${fmt.percent(next * 100)}`);
                          }}
                          disabled={busy}
                          className="px-2 py-1 text-[10px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-700 whitespace-nowrap"
                        >
                          {busy ? "Saving…" : "Apply"}
                        </button>
                      )}
                      <button
                        onClick={() =>
                          void save(source, dest, { pricingBasis: "at-cost", marginPct: WAIVED_MARGIN }, "margin waived")
                        }
                        disabled={busy || waived}
                        className={
                          "px-2 py-1 text-[10px] rounded border whitespace-nowrap " +
                          (busy || waived
                            ? "border-gray-200 text-gray-300 cursor-not-allowed"
                            : "border-gray-200 hover:bg-gray-50 text-gray-600")
                        }
                        title={waived ? "Already moving at cost" : "Move at exactly what it cost us"}
                      >
                        {waived ? "Waived" : "Waive"}
                      </button>
                    </div>
                  </div>

                  {/* VAT */}
                  <div>
                    <div className="text-[10px] text-gray-500 mb-1">VAT on the invoice</div>
                    <div className="flex items-center gap-1">
                      {VAT_CHOICES.map((c) => {
                        const on = cfg.vatMode === c.mode;
                        return (
                          <button
                            key={c.mode}
                            onClick={() =>
                              void save(
                                source,
                                dest,
                                { vatMode: c.mode, vatRate: c.mode === "standard" ? 0.21 : 0 },
                                c.label.toLowerCase(),
                              )
                            }
                            disabled={busy}
                            title={c.hint}
                            className={
                              "px-2 py-1 text-[10px] rounded border whitespace-nowrap " +
                              (on
                                ? "border-gray-400 bg-gray-50 text-gray-900 font-medium"
                                : "border-gray-200 hover:bg-gray-50 text-gray-600")
                            }
                          >
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* reset */}
                  {edited && (
                    <button
                      onClick={() => void reset(source, dest)}
                      disabled={busy}
                      className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 whitespace-nowrap"
                      title={`Default: ${describePairConfig(def).price} · ${describePairConfig(def).vat}`}
                    >
                      Reset to default
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-2 text-[10px] text-gray-500 leading-relaxed">
          A cross-border sale to Paris is exempt because the buyer accounts for the VAT
          itself — the invoice carries that legal note automatically. SPRKS does not yet
          collect the paperwork that exemption depends on (SampleRetailCo&rsquo;s VAT number checked
          against the EU register, and proof the stone actually travelled), so keep that
          evidence with your accountant for now.
        </div>
      </div>
    </div>
  );
}

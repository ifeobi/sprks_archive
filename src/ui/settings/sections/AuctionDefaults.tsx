"use client";

/* ═══ Auction settings — house defaults (the ⚙ drawer tabs) ═══
   Four operator tabs editing the values every NEW auction inherits:
     • Premium    — the buyer's-premium ladder (marginal bands)
     • Terms      — VAT %, payment due days, invoice prefix
     • Consignor  — default commission % (individual / company)
     • Bid steps  — the live global increment ladder, EDITABLE: add/edit/remove
                    steps + Save writes the whole ladder atomically through the
                    operator-gated route POST /api/auctions/increment-tiers
                    (service-role RPC; the only write path to the money table)
   Persistence rides the shared policy-override store (Supabase when signed in,
   localStorage otherwise) via @/data/auction-settings. Edits commit on blur
   (one audit entry per commit, never per keystroke). */

import { useCallback, useEffect, useRef, useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { useToast } from "@/ui/Toast";
import { useLocaleConfig } from "@/lib/format";
import { usePolicyOverridesTick } from "@/data/policy-overrides";
import type { BuyerPremiumTier } from "@/data/auctions";
import {
  getAuctionDefaults,
  isAuctionDefaultEdited,
  resetAuctionDefault,
  setAuctionPremiumTiers,
  setAuctionScalar,
  type AuctionHouseDefaults,
} from "@/data/auction-settings";
import { fetchIncrementTiers } from "@/lib/supabase/auctionEngineRepo";

/* ─── shared bits ─── */

function Card({ children }: { children: React.ReactNode }) {
  return <div className="bg-white border border-gray-200 rounded-lg overflow-hidden divide-y divide-gray-100">{children}</div>;
}

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-gray-800">{label}</div>
        {desc && <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const numBox = "w-24 px-2 py-1 text-[12px] text-right border border-gray-200 rounded focus:border-gray-400 outline-none tabular-nums";

function Adorn({ children, suffix, prefix }: { children: React.ReactNode; suffix?: string; prefix?: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {prefix && <span className="text-[11px] text-gray-400">{prefix}</span>}
      {children}
      {suffix && <span className="text-[11px] text-gray-400">{suffix}</span>}
    </span>
  );
}

/* ─── Tab 1 · Buyer's premium ladder ─── */

export function AuctionPremium() {
  useLocaleConfig();
  const tick = usePolicyOverridesTick();
  const toast = useToast();
  const [tiers, setTiers] = useState<BuyerPremiumTier[]>(() => getAuctionDefaults().buyerPremiumTiers);
  const ref = useRef(tiers);

  useEffect(() => { const t = getAuctionDefaults().buyerPremiumTiers; ref.current = t; setTiers(t); }, [tick]);

  function normalize(next: BuyerPremiumTier[]): BuyerPremiumTier[] {
    const finite = next.filter((t) => t.upTo != null).sort((a, b) => (a.upTo ?? 0) - (b.upTo ?? 0));
    const open = next.find((t) => t.upTo == null) ?? { upTo: null, rate: finite[finite.length - 1]?.rate ?? 20 };
    return [...finite, open];
  }
  /* commit = normalize + persist; reads/writes the ref so the blur commit can
     never save a stale tiers array after a fast edit. */
  function commit(next: BuyerPremiumTier[]) {
    const norm = normalize(next);
    ref.current = norm;
    setTiers(norm);
    setAuctionPremiumTiers(norm);
  }
  function patch(i: number, p: Partial<BuyerPremiumTier>) {
    const next = ref.current.map((t, idx) => (idx === i ? { ...t, ...p } : t));
    ref.current = next;
    setTiers(next);
  }
  function addBand() {
    const finite = ref.current.filter((t) => t.upTo != null);
    const lastCeil = finite.length ? (finite[finite.length - 1].upTo ?? 0) : 0;
    const open = ref.current.find((t) => t.upTo == null);
    commit([...finite, { upTo: lastCeil + 1000, rate: open?.rate ?? 20 }, open ?? { upTo: null, rate: 20 }]);
    toast.show("Added premium band");
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between mb-4">
        <div className="text-[11px] text-gray-500 leading-relaxed pr-4">
          Added on top of the hammer price and charged to the buyer. A marginal ladder — each band's rate applies to the slice of the hammer that falls inside it; the top band (no ceiling) covers everything above. Most houses run a single rate.
        </div>
        {isAuctionDefaultEdited("buyerPremiumTiers") && (
          <button
            onClick={() => { resetAuctionDefault("buyerPremiumTiers"); toast.show("Premium reset to default"); }}
            className="shrink-0 px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500"
          >
            Reset
          </button>
        )}
      </div>
      <Card>
        {tiers.map((t, i) => {
          const open = t.upTo == null;
          return (
            <div key={i} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0 flex items-center gap-2">
                {open ? (
                  <span className="text-[12px] font-medium text-gray-800">Top band — everything above</span>
                ) : (
                  <span className="text-[12px] text-gray-700 flex items-center gap-1.5">
                    Up to
                    <Adorn prefix="€">
                      <NumberField
                        kind="money"
                        decimals={0}
                        value={t.upTo}
                        onChange={(n) => patch(i, { upTo: n ?? 0 })}
                        onBlur={() => commit(ref.current)}
                        className={numBox.replace("w-24", "w-20")}
                      />
                    </Adorn>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Adorn suffix="%">
                  <NumberField
                    kind="percent"
                    value={t.rate}
                    onChange={(n) => patch(i, { rate: n ?? 0 })}
                    onBlur={() => commit(ref.current)}
                    className={numBox.replace("w-24", "w-16")}
                  />
                </Adorn>
                {!open && (
                  <button
                    onClick={() => commit(ref.current.filter((_, idx) => idx !== i))}
                    className="px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </Card>
      <button onClick={addBand} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">
        + Add band
      </button>
      <p className="text-[10px] text-gray-400 leading-relaxed">
        Example: a single open band at 20% adds €200 on a €1,000 hammer. Bands let you taper the rate down on higher hammers.
      </p>
    </div>
  );
}

/* ─── Tab 2 · Terms ─── */

export function AuctionTerms() {
  const tick = usePolicyOverridesTick();
  const toast = useToast();
  const [d, setD] = useState<AuctionHouseDefaults>(getAuctionDefaults);
  const ref = useRef(d);
  useEffect(() => { const x = getAuctionDefaults(); ref.current = x; setD(x); }, [tick]);
  const edit = (p: Partial<AuctionHouseDefaults>) => { const next = { ...ref.current, ...p }; ref.current = next; setD(next); };

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">VAT, how long a buyer has to pay, and the invoice number prefix — applied to a new auction's invoices and proformas.</div>
      <Card>
        <Row label="VAT" desc="Charged on the buyer's premium and (where applicable) the hammer.">
          <span className="flex items-center gap-2">
            <Adorn suffix="%">
              <NumberField kind="percent" value={d.vatPercentage} onChange={(n) => edit({ vatPercentage: n ?? 0 })} onBlur={() => setAuctionScalar("vatPercentage", ref.current.vatPercentage)} className={numBox.replace("w-24", "w-16")} />
            </Adorn>
            {isAuctionDefaultEdited("vatPercentage") && <ResetMini onClick={() => { resetAuctionDefault("vatPercentage"); toast.show("VAT reset"); }} />}
          </span>
        </Row>
        <Row label="Payment due" desc="Days a winning buyer has to pay after the auction closes.">
          <span className="flex items-center gap-2">
            <Adorn suffix="days">
              <NumberField kind="plain" decimals={0} value={d.paymentDueDays} onChange={(n) => edit({ paymentDueDays: n ?? 0 })} onBlur={() => setAuctionScalar("paymentDueDays", Math.round(ref.current.paymentDueDays))} className={numBox.replace("w-24", "w-14")} />
            </Adorn>
            {isAuctionDefaultEdited("paymentDueDays") && <ResetMini onClick={() => { resetAuctionDefault("paymentDueDays"); toast.show("Payment term reset"); }} />}
          </span>
        </Row>
        <Row label="Invoice prefix" desc="Leads the auction invoice / proforma numbers.">
          <span className="flex items-center gap-2">
            <input
              value={d.invoicePrefix}
              onChange={(e) => edit({ invoicePrefix: e.target.value.toUpperCase().slice(0, 6) })}
              onBlur={() => setAuctionScalar("invoicePrefix", ref.current.invoicePrefix.trim() || "OJ")}
              className="w-20 px-2 py-1 text-[12px] text-right border border-gray-200 rounded focus:border-gray-400 outline-none font-mono uppercase"
            />
            {isAuctionDefaultEdited("invoicePrefix") && <ResetMini onClick={() => { resetAuctionDefault("invoicePrefix"); toast.show("Prefix reset"); }} />}
          </span>
        </Row>
      </Card>
    </div>
  );
}

/* ─── Tab 3 · Consignor defaults ─── */

export function AuctionConsignor() {
  const tick = usePolicyOverridesTick();
  const toast = useToast();
  const [d, setD] = useState<AuctionHouseDefaults>(getAuctionDefaults);
  const ref = useRef(d);
  useEffect(() => { const x = getAuctionDefaults(); ref.current = x; setD(x); }, [tick]);
  const edit = (p: Partial<AuctionHouseDefaults>) => { const next = { ...ref.current, ...p }; ref.current = next; setD(next); };

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">The default commission SampleJewelryCo keeps when selling on behalf of a consignor. A signed agreement can override this per consignor — these are just the starting rates.</div>
      <Card>
        <Row label="Individual" desc="A private consignor (a person).">
          <span className="flex items-center gap-2">
            <Adorn suffix="%">
              <NumberField kind="percent" value={d.consignorRateIndividual} onChange={(n) => edit({ consignorRateIndividual: n ?? 0 })} onBlur={() => setAuctionScalar("consignorRateIndividual", ref.current.consignorRateIndividual)} className={numBox.replace("w-24", "w-16")} />
            </Adorn>
            {isAuctionDefaultEdited("consignorRateIndividual") && <ResetMini onClick={() => { resetAuctionDefault("consignorRateIndividual"); toast.show("Rate reset"); }} />}
          </span>
        </Row>
        <Row label="Company" desc="A business / estate house consignor.">
          <span className="flex items-center gap-2">
            <Adorn suffix="%">
              <NumberField kind="percent" value={d.consignorRateCompany} onChange={(n) => edit({ consignorRateCompany: n ?? 0 })} onBlur={() => setAuctionScalar("consignorRateCompany", ref.current.consignorRateCompany)} className={numBox.replace("w-24", "w-16")} />
            </Adorn>
            {isAuctionDefaultEdited("consignorRateCompany") && <ResetMini onClick={() => { resetAuctionDefault("consignorRateCompany"); toast.show("Rate reset"); }} />}
          </span>
        </Row>
      </Card>
    </div>
  );
}

/* ─── Tab 4 · Bid steps (operator editor — writes the global ladder) ─── */

type EditTier = { minAmount: number; increment: number };

export function AuctionBidSteps() {
  useLocaleConfig();
  const toast = useToast();
  const [tiers, setTiers] = useState<EditTier[] | null>(null);
  const ref = useRef<EditTier[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [fabricated, setFabricated] = useState(false); // a €0 base step had to be synthesized (none on file)

  const sync = (next: EditTier[]) => { ref.current = next; setTiers(next); setDirty(true); setSaveErr(null); };

  const load = useCallback(() => {
    setLoadErr(false);
    void fetchIncrementTiers()
      .then((rows) => {
        const sorted = [...rows]
          .sort((a, b) => a.minAmount - b.minAmount)
          .map((r) => ({ minAmount: r.minAmount, increment: r.increment }));
        // The base step at 0 guarantees full coverage. If the live ladder lacks
        // one (legacy / manual data), synthesize it but flag it UNSAVED — the
        // engine is still on its flat-100 fallback below the first real step
        // until the operator Saves. Never present a fabricated row as live+clean.
        const has0 = sorted.some((t) => t.minAmount === 0);
        if (!has0) sorted.unshift({ minAmount: 0, increment: sorted[0]?.increment ?? 100 });
        ref.current = sorted;
        setTiers(sorted);
        setFabricated(!has0);
        setDirty(!has0);
      })
      .catch(() => setLoadErr(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  const patch = (i: number, p: Partial<EditTier>) => sync(ref.current.map((t, idx) => (idx === i ? { ...t, ...p } : t)));
  const removeRow = (i: number) => sync(ref.current.filter((_, idx) => idx !== i));
  const addRow = () => {
    const top = ref.current.length ? Math.max(...ref.current.map((t) => t.minAmount)) : 0;
    sync([...ref.current, { minAmount: top + 1000, increment: ref.current[ref.current.length - 1]?.increment ?? 100 }]);
  };

  const save = async () => {
    setSaveErr(null);
    const list = [...ref.current].sort((a, b) => a.minAmount - b.minAmount);
    // Client mirror of the route's validation (friendly messages before the round-trip).
    if (!list.length) { setSaveErr("Add at least one bid step."); return; }
    if (!list.some((t) => t.minAmount === 0)) { setSaveErr("The lowest step must start at 0 (it covers the smallest bids)."); return; }
    if (list.some((t) => !(t.increment > 0))) { setSaveErr("Every step must rise by more than 0."); return; }
    if (list.some((t) => t.minAmount < 0)) { setSaveErr("A From price can’t be negative."); return; }
    const mins = list.map((t) => t.minAmount);
    if (new Set(mins).size !== mins.length) { setSaveErr("Two steps can’t start at the same From price."); return; }
    // Non-decreasing: a higher From-price must never rise by LESS than a lower one
    // (the engine picks the highest step ≤ price, so a smaller step up high would
    // shrink the minimum bid as the price climbs — the opposite of a ladder).
    for (let i = 1; i < list.length; i++) {
      if (list[i].increment < list[i - 1].increment) {
        setSaveErr("A higher step can’t rise by less than a lower one — steps should grow with price."); return;
      }
    }

    setSaving(true);
    try {
      const sess = await (await import("@/lib/supabase/client")).supabase().auth.getSession();
      const jwt = sess.data.session?.access_token;
      const res = await fetch("/api/auctions/increment-tiers", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
        body: JSON.stringify({ tiers: list }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) {
        setSaveErr(typeof d.error === "string" ? d.error : "Couldn’t save the steps — please try again.");
        return;
      }
      toast.show("Bid steps saved — live for the engine");
      load();
    } catch {
      setSaveErr("Network error — please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">The minimum a bid must rise by — bigger steps as the price climbs. These are the live global steps the bidding engine enforces on every auction.</div>
      {loadErr ? (
        <div className="px-3.5 py-6 text-center text-[12px] text-gray-400">Bid steps load once the auction engine is connected.</div>
      ) : tiers == null ? (
        <div className="px-3.5 py-6 text-center text-[12px] text-gray-400">Loading…</div>
      ) : (
        <>
          <Card>
            <div className="flex items-center px-3.5 py-2 bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
              <span className="flex-1">From price</span>
              <span className="w-28 text-right">Bid rises by</span>
              <span className="w-16" />
            </div>
            {tiers.map((t, i) => {
              // The protected base step is the FIRST row (always €0), identified by
              // position — not by value, so an operator typing 0 into another row
              // gets a clear duplicate error instead of that row silently locking.
              const base = i === 0;
              return (
                <div key={i} className="flex items-center gap-2 px-3.5 py-2 text-[12px]">
                  <span className="flex-1 flex items-center gap-1.5 text-gray-700">
                    {base ? (
                      <span className="text-gray-500">From €0 (the start)</span>
                    ) : (
                      <Adorn prefix="€">
                        <NumberField kind="money" decimals={0} value={t.minAmount} onChange={(n) => patch(i, { minAmount: n ?? 0 })} className={numBox} />
                      </Adorn>
                    )}
                  </span>
                  <span className="w-28 flex items-center justify-end">
                    <Adorn prefix="+€">
                      <NumberField kind="money" decimals={0} value={t.increment} onChange={(n) => patch(i, { increment: n ?? 0 })} className={numBox.replace("w-24", "w-20")} />
                    </Adorn>
                  </span>
                  <span className="w-16 text-right">
                    {!base && (
                      <button onClick={() => removeRow(i)} className="px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">
                        Remove
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </Card>
          <div className="flex items-center justify-between">
            <button onClick={addRow} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">
              + Add step
            </button>
            <button
              onClick={save}
              disabled={saving || !dirty}
              className="px-3 py-1.5 text-[11px] font-medium rounded-md bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save bid steps"}
            </button>
          </div>
          {fabricated && (
            <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 leading-relaxed">
              No base step (From €0) was on file — one was added but isn’t saved yet. Until you Save, the engine falls back to €100 steps below the first real step.
            </div>
          )}
          {saveErr && <div className="text-[11px] text-red-600">{saveErr}</div>}
        </>
      )}
      <p className="text-[10px] text-gray-400 leading-relaxed">
        Saved steps apply to every auction immediately (a specific auction can still carry its own override). Each step sets the minimum a new bid must clear once the price reaches its From level.
      </p>
    </div>
  );
}

function ResetMini({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-50 text-gray-400" title="Reset to default">
      Reset
    </button>
  );
}

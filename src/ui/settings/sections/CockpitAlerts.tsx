"use client";

import { useState, useEffect, useCallback } from "react";
import { NumberField } from "@/ui/shared/NumberField";

/* ─── localStorage persistence helper ─── */

const SETTINGS_STORAGE_KEY = "sprks.cockpit-settings.v1";

function usePersistentState<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const storageKey = `${SETTINGS_STORAGE_KEY}.${key}`;

  const [value, setValueRaw] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const stored = localStorage.getItem(storageKey);
      return stored !== null ? (JSON.parse(stored) as T) : initial;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      /* quota exceeded — silently degrade */
    }
  }, [storageKey, value]);

  const setValue = useCallback(
    (v: T | ((prev: T) => T)) => setValueRaw(v),
    [],
  );

  return [value, setValue];
}

export function CockpitAlerts() {
  /* Alert threshold state (persisted) */
  const [cashFloor, setCashFloor] = usePersistentState("cashFloor", 50000);
  const [arAgingDays, setArAgingDays] = usePersistentState("arAgingDays", 60);
  const [bankBalanceFloor, setBankBalanceFloor] = usePersistentState("bankFloor", 10000);
  const [unmatchedWarnDays, setUnmatchedWarnDays] = usePersistentState("unmatchedWarnDays", 3);
  const [unmatchedWarnEnabled, setUnmatchedWarnEnabled] = usePersistentState("unmatchedWarnEnabled", true);

  return (
    <>
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Financial alerts shown in Cockpit and sidebar badges. Thresholds apply group-wide.
      </div>
      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">Cash floor warning</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Alert when any entity&apos;s total cash drops below this amount.
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] text-gray-500">{"\u20AC"}</span>
            <NumberField
              kind="money"
              decimals={0}
              value={cashFloor}
              onChange={(v) => setCashFloor(v ?? 0)}
              className="w-20 h-8 text-center border border-gray-200 rounded text-[13px] font-medium tabular-nums outline-none focus:border-gray-400"
            />
          </div>
        </div>
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">AR aging alert</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Red alert when any receivable exceeds this many days past due.
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <NumberField
              kind="plain"
              decimals={0}
              value={arAgingDays}
              onChange={(v) => setArAgingDays(v ?? 0)}
              className="w-14 h-8 text-center border border-gray-200 rounded text-[13px] font-medium tabular-nums outline-none focus:border-gray-400"
            />
            <span className="text-[12px] text-gray-500">days</span>
          </div>
        </div>
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">Bank balance floor</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Amber alert when any single bank account drops below this amount.
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] text-gray-500">{"\u20AC"}</span>
            <NumberField
              kind="money"
              decimals={0}
              value={bankBalanceFloor}
              onChange={(v) => setBankBalanceFloor(v ?? 0)}
              className="w-20 h-8 text-center border border-gray-200 rounded text-[13px] font-medium tabular-nums outline-none focus:border-gray-400"
            />
          </div>
        </div>
        <div className="p-4 flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">Unmatched transaction warning</div>
            <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">
              Amber alert when a bank transaction remains unmatched for longer than this period.
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setUnmatchedWarnEnabled(!unmatchedWarnEnabled)}
              className={`shrink-0 w-8 h-[18px] rounded-full transition-colors relative ${
                unmatchedWarnEnabled ? "bg-emerald-500" : "bg-gray-200"
              }`}
            >
              <span
                className={`absolute top-[2px] w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-all ${
                  unmatchedWarnEnabled ? "left-[16px]" : "left-[2px]"
                }`}
              />
            </button>
            {unmatchedWarnEnabled && (
              <>
                <NumberField
                  kind="plain"
                  decimals={0}
                  value={unmatchedWarnDays}
                  onChange={(v) => setUnmatchedWarnDays(v ?? 0)}
                  className="w-14 h-8 text-center border border-gray-200 rounded text-[13px] font-medium tabular-nums outline-none focus:border-gray-400"
                />
                <span className="text-[12px] text-gray-500">days</span>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

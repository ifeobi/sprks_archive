"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useToast } from "@/ui/Toast";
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

  /* Persist on CHANGE, not on mount: skip the first effect run so merely
     rendering the panel (e.g. a read-only viewer who can't edit) never writes
     the seed/current value back. Only a real setValue (which a locked
     <ReadOnlyLock> render can't trigger) persists. */
  const didMount = useRef(false);
  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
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

/* ─── Toggle row — reusable settings row with on/off switch ─── */

function ToggleRow({
  label,
  desc,
  value,
  onChange,
}: {
  label: string;
  desc: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="p-4 flex items-start gap-4">
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-800">{label}</div>
        <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <button
        onClick={() => onChange(!value)}
        className={`shrink-0 w-8 h-[18px] rounded-full transition-colors relative ${
          value ? "bg-emerald-500" : "bg-gray-200"
        }`}
        aria-pressed={value}
        aria-label={label}
      >
        <span
          className={`absolute top-[2px] w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-all ${
            value ? "left-[16px]" : "left-[2px]"
          }`}
        />
      </button>
    </div>
  );
}

export function CockpitRecon() {
  const toast = useToast();

  /* Reconciliation rules state (persisted) */
  const [amountTolerance, setAmountTolerance] = usePersistentState("amountTolerance", 0.5);
  const [aiAutoApprove, setAiAutoApprove] = usePersistentState("aiAutoApprove", 0.9);
  const [autoMatchRef, setAutoMatchRef] = usePersistentState("autoMatchRef", true);
  const [autoMatchContact, setAutoMatchContact] = usePersistentState("autoMatchContact", true);

  return (
    <>
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Controls for the AI-assisted bank{"\u2194"}invoice matching in the Cockpit Bookkeeper tab.
      </div>
      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">Amount tolerance</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Allow matching when amounts differ by up to this percentage (e.g., bank fees).
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <NumberField
              kind="percent"
              decimals={1}
              value={amountTolerance}
              onChange={(v) => setAmountTolerance(v ?? 0)}
              className="w-16 h-8 text-center border border-gray-200 rounded text-[13px] font-medium tabular-nums outline-none focus:border-gray-400"
            />
            <span className="text-[12px] text-gray-500">%</span>
          </div>
        </div>
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">AI auto-approve threshold</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Matches above this confidence score are auto-approved without manual review.
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <NumberField
              kind="plain"
              decimals={2}
              value={aiAutoApprove}
              onChange={(v) => setAiAutoApprove(v ?? 0)}
              className="w-16 h-8 text-center border border-gray-200 rounded text-[13px] font-medium tabular-nums outline-none focus:border-gray-400"
            />
            <span className="text-[10px] text-gray-400">
              {Math.round(aiAutoApprove * 100)}%
            </span>
          </div>
        </div>
        <ToggleRow
          label="Auto-match by reference"
          desc="Automatically match when bank reference contains an invoice number."
          value={autoMatchRef}
          onChange={setAutoMatchRef}
        />
        <ToggleRow
          label="Auto-match by amount + contact"
          desc="Automatically match when amount and sender name both match an open invoice."
          value={autoMatchContact}
          onChange={setAutoMatchContact}
        />
      </div>

      {/* Bank statement import formats */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden mt-4">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100">
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Statement Import Formats</div>
        </div>
        <div className="divide-y divide-gray-50">
          {([
            { bank: "KBC Pro (BR)", fmt: "CSV", delim: "; (semicolon)", enc: "UTF-8", dateCol: "Datum", amtCol: "Bedrag", refCol: "Mededeling", status: "Configured" },
            { bank: "ING Belgium (OJ)", fmt: "CSV", delim: "; (semicolon)", enc: "ISO-8859-1", dateCol: "Date", amtCol: "Amount", refCol: "Communication", status: "Configured" },
            { bank: "BNP Paribas (GD)", fmt: "CSV", delim: ", (comma)", enc: "UTF-8", dateCol: "Date", amtCol: "Montant", refCol: "Libell\u00E9", status: "Configured" },
            { bank: "JPMorgan Chase (BR $)", fmt: "MT940", delim: "\u2014", enc: "\u2014", dateCol: "SWIFT", amtCol: "SWIFT", refCol: "SWIFT", status: "Planned" },
          ] as const).map((b) => (
            <div key={b.bank} className="group px-4 py-2.5 hover:bg-gray-50/50">
              <div className="flex items-center gap-3 mb-1.5">
                <span className="text-[12px] font-medium text-gray-800">{b.bank}</span>
                <span className={`text-[9px] px-1.5 py-0.5 rounded font-medium ${b.status === "Configured" ? "bg-emerald-50 text-emerald-600" : "bg-gray-100 text-gray-400"}`}>{b.status}</span>
                <div className="flex-1" />
                <button onClick={() => toast.show(`Edit ${b.bank} import format`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
              </div>
              <div className="flex items-center gap-4 text-[10px] text-gray-500">
                <span>Format: <span className="text-gray-700 font-medium">{b.fmt}</span></span>
                <span>Delim: <span className="text-gray-700">{b.delim}</span></span>
                <span>Encoding: <span className="text-gray-700">{b.enc}</span></span>
                {b.fmt === "CSV" && <span>Date{"\u2192"}<span className="font-mono text-gray-600">{b.dateCol}</span> Amount{"\u2192"}<span className="font-mono text-gray-600">{b.amtCol}</span> Ref{"\u2192"}<span className="font-mono text-gray-600">{b.refCol}</span></span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="text-[10px] text-gray-400 mt-2 leading-relaxed">
        Phase B: MT940 and CAMT.053 parsers for automated import. SEPA pain.002 for payment status.
      </div>
    </>
  );
}

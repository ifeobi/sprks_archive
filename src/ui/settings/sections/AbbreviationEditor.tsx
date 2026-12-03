"use client";

/* ═══ Shared abbreviation-format editor ═══════════════════════════
   One component used by:
     - CaratsDrawer → "Abbreviation" tab (white diamond + colored diamond)
     - GemsDrawer → "Abbreviation" tab (gem)

   Three knobs per stone class:
     1. Field list — drag to reorder, checkbox to toggle on/off
     2. Decimal style — comma | period
     3. Cert format — last4 | last6 | full | off
     4. Reset to defaults button

   The editor renders a live preview line above the controls so Ben can
   see his changes against a representative sample stone in real time. */

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import {
  readSpecFormatStore,
  updateSpecFormatClass,
  resetSpecFormatClass,
  type DecimalStyle,
  type CertFormat,
  type FieldEntry,
  type SpecFormatStore,
} from "@/data/spec-format-settings";
import {
  formatWhiteDiamond,
  formatColoredDiamond,
  formatGem,
  type WhiteDiamondInput,
  type ColoredDiamondInput,
  type GemInput,
  useSpecFormat,
} from "@/data/formatStoneSpec";

type StoneClass = "white" | "colored" | "gem";

type Props = {
  klass: StoneClass;
  /** Field labels keyed by field id. Different per stone class. */
  fieldLabels: Record<string, string>;
  /** Sample stone the preview line uses. */
  sample: WhiteDiamondInput | ColoredDiamondInput | GemInput;
};

export function AbbreviationEditor({ klass, fieldLabels, sample }: Props) {
  const formats = useSpecFormat();
  const toast = useToast();
  const config = formats[klass];

  /* Preview the sample with the live config so users see edits immediately. */
  const preview =
    klass === "white"
      ? formatWhiteDiamond(sample as WhiteDiamondInput, formats.white)
      : klass === "colored"
        ? formatColoredDiamond(sample as ColoredDiamondInput, formats.colored)
        : formatGem(sample as GemInput, formats.gem);

  /* ─── Field list edits ─── */

  const toggleField = (idx: number) => {
    const fields = [...config.fields];
    fields[idx] = { ...fields[idx], enabled: !fields[idx].enabled };
    updateSpecFormatClass(klass, { fields } as Partial<SpecFormatStore[typeof klass]>);
  };

  const moveField = (from: number, to: number) => {
    if (from === to || to < 0 || to >= config.fields.length) return;
    const fields = [...config.fields];
    const [moved] = fields.splice(from, 1);
    fields.splice(to, 0, moved);
    updateSpecFormatClass(klass, { fields } as Partial<SpecFormatStore[typeof klass]>);
  };

  const setDecimal = (decimal: DecimalStyle) =>
    updateSpecFormatClass(klass, { decimal } as Partial<SpecFormatStore[typeof klass]>);

  const setCertFormat = (cert: CertFormat) =>
    updateSpecFormatClass(klass, { cert } as Partial<SpecFormatStore[typeof klass]>);

  const setSeparator = (separator: string) =>
    updateSpecFormatClass(klass, { separator } as Partial<SpecFormatStore[typeof klass]>);

  const setOriginSeparator = (originSeparator: string) =>
    updateSpecFormatClass(klass, { originSeparator } as Partial<SpecFormatStore[typeof klass]>);

  const onReset = () => {
    confirmDialog({
      title: "Reset abbreviation defaults?",
      body: "Any custom field order or toggles will be lost.",
      confirmLabel: "Reset",
      onConfirm: () => {
        resetSpecFormatClass(klass);
        toast.show("Reset to defaults");
      },
    });
  };

  return (
    <div className="space-y-4">
      {/* Live preview */}
      <div className="border border-emerald-200 bg-emerald-50/40 rounded-md p-3">
        <div className="text-[10px] uppercase tracking-wider text-emerald-700 font-semibold mb-1.5">
          Preview
        </div>
        <div className="font-mono text-[13px] text-gray-900 break-all">
          {preview || <span className="italic text-gray-400">(all fields disabled)</span>}
        </div>
        <div className="text-[10.5px] text-gray-500 mt-1">
          Updates as you toggle, reorder, and change separator / decimal / cert below.
        </div>
      </div>

      {/* Field list — drag to reorder, checkbox to toggle */}
      <div>
        <div className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-2">
          Fields (drag to reorder · click to toggle)
        </div>
        <ul className="border border-gray-200 rounded-md divide-y divide-gray-100 bg-white">
          {config.fields.map((entry, idx) => (
            <FieldRow
              key={entry.field}
              idx={idx}
              entry={entry}
              total={config.fields.length}
              label={fieldLabels[entry.field] ?? entry.field}
              onToggle={() => toggleField(idx)}
              onMoveTo={(targetIdx) => moveField(idx, targetIdx)}
              onDropFrom={(sourceIdx) => moveField(sourceIdx, idx)}
            />
          ))}
        </ul>
      </div>

      {/* Decimal style */}
      <div className="grid grid-cols-2 gap-3">
        <RadioGroup
          label="Decimal"
          options={[
            { value: "comma",  label: "Comma  4,22" },
            { value: "period", label: "Period 4.22" },
          ]}
          value={config.decimal}
          onChange={(v) => setDecimal(v as DecimalStyle)}
        />
        <RadioGroup
          label="Cert number"
          options={[
            { value: "last4", label: "[1234]" },
            { value: "last6", label: "[345678]" },
            { value: "full",  label: "[full]" },
            { value: "off",   label: "Hide" },
          ]}
          value={config.cert}
          onChange={(v) => setCertFormat(v as CertFormat)}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <SmallTextInput
          label="Field separator"
          value={config.separator}
          onChange={setSeparator}
          placeholder=" "
          hint="Between consecutive fields. Default is a single space."
        />
        <SmallTextInput
          label="Origin separator"
          value={config.originSeparator}
          onChange={setOriginSeparator}
          placeholder=" · "
          hint="Before the origin slot. Default is space + middle-dot + space."
        />
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onReset}
          className="px-3 py-1.5 text-[11px] font-medium border border-gray-200 hover:bg-gray-50 text-gray-600 rounded"
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
}

/* ─── Field row (drag handle + label + toggle + up/down) ─── */

function FieldRow({
  idx,
  entry,
  total,
  label,
  onToggle,
  onMoveTo,
  onDropFrom,
}: {
  idx: number;
  entry: FieldEntry<string>;
  total: number;
  label: string;
  onToggle: () => void;
  /** Move THIS row to a new index (used by the up/down arrows). */
  onMoveTo: (target: number) => void;
  /** Drop another row (sourceIdx) onto this row's position. */
  onDropFrom: (sourceIdx: number) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  return (
    <li
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", String(idx));
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const from = parseInt(e.dataTransfer.getData("text/plain"), 10);
        if (!Number.isNaN(from) && from !== idx) onDropFrom(from);
      }}
      className={[
        "flex items-center gap-2 px-3 py-2 text-[12px]",
        dragOver ? "bg-blue-50" : "bg-white",
        entry.enabled ? "" : "opacity-60",
      ].join(" ")}
    >
      <span
        className="text-gray-300 cursor-grab active:cursor-grabbing select-none"
        title="Drag to reorder"
        aria-hidden="true"
      >
        ⋮⋮
      </span>
      <label className="flex-1 flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={entry.enabled}
          onChange={onToggle}
          className="accent-emerald-600"
        />
        <span className={entry.enabled ? "text-gray-800 font-medium" : "text-gray-500"}>
          {label}
        </span>
        <span className="text-[10.5px] text-gray-400 font-mono">{entry.field}</span>
      </label>
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => onMoveTo(idx - 1)}
          disabled={idx === 0}
          className="w-6 h-6 inline-flex items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          title="Move up"
          aria-label="Move up"
        >
          ▴
        </button>
        <button
          type="button"
          onClick={() => onMoveTo(idx + 1)}
          disabled={idx === total - 1}
          className="w-6 h-6 inline-flex items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          title="Move down"
          aria-label="Move down"
        >
          ▾
        </button>
      </div>
    </li>
  );
}

/* ─── Tiny radio group ─── */

function RadioGroup({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-1.5">
        {label}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange(o.value)}
              className={[
                "px-2 py-1 text-[11px] rounded-md border font-medium leading-none transition-colors tabular-nums",
                active
                  ? "border-gray-900 bg-gray-900 text-white"
                  : "border-gray-200 hover:bg-gray-50 text-gray-700",
              ].join(" ")}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SmallTextInput({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-1.5">
        {label}
      </div>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full px-2 py-1 text-[12.5px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400 font-mono"
      />
      {hint && <div className="text-[10.5px] text-gray-400 mt-1 leading-snug">{hint}</div>}
    </div>
  );
}

/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
function _unusedSilencer() {
  /* readSpecFormatStore is re-exported by `useSpecFormat`; keep import
     so the helper is kept reachable from this section if Settings ever
     needs to read without the hook. */
  return readSpecFormatStore;
}

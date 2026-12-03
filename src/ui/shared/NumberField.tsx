"use client";

/* ═══ NumberField — the sealed-box number input ═══

   The write-side complement to useFormat() (the read side). The bug it
   kills: a locale-formatted display string ("1.234,56") leaking into
   logic where Number()/parseFloat reads it as 1.234 or NaN.

   The seal — same contract as the old FE's EuropeanNumberInput:

   - AT REST (blurred): shows the value DRESSED in the active locale
     ("1.234,56") via useFormat(). Read-side and write-side now agree.
   - ON FOCUS: swaps to the PLAIN machine form ("1234.56" — dot decimal,
     no thousands) so editing is unambiguous.
   - WHILE TYPING: holds the literal keystrokes in a local draft and
     parses each change with parseNumberLoose (accepts EU or US, pasted
     from Rapnet CSVs / cert PDFs / supplier emails).
   - ON BLUR: re-dresses from the underlying number.
   - onChange ONLY ever emits a `number` (or null when cleared). The
     dressed string lives only inside this component, only for display —
     it can never escape into a record or a calculation. That is the
     whole point: math always happens on the number, never the label.

   Use this instead of <input type="number"> (locale-fragile: in an EU
   browser Number("1,23") is NaN) or a raw text input + parseFloat
   (breaks on EU comma). The ESLint rule in eslint.config.mjs flags both
   anti-patterns in src/ui. */

import { useState, type InputHTMLAttributes } from "react";
import { useFormat, parseNumberLoose } from "@/lib/format";

export type NumberFieldKind = "money" | "carat" | "percent" | "grams" | "mm" | "plain";

/* Everything a normal <input> takes EXCEPT the bits we own: value/onChange
   carry numbers not strings, type is always text, and inputMode is fixed. */
type Passthrough = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "inputMode" | "defaultValue"
>;

export interface NumberFieldProps extends Passthrough {
  /** The underlying numeric value. null/undefined render as an empty box. */
  value: number | null | undefined;
  /** Fires with the parsed number, or null when the field is cleared.
      NEVER a string — that is the seal. */
  onChange: (value: number | null) => void;
  /** Picks the at-rest decimal contract. Defaults to "plain" (natural
      precision). money=2, carat=2, percent=1, grams=3, mm=2. */
  kind?: NumberFieldKind;
  /** Override the kind's default decimal places for the at-rest display. */
  decimals?: number;
}

/** Count a value's own decimal places (for "plain" at-rest display), capped
    so a float artifact like 0.1+0.2 doesn't render 17 digits. */
function naturalDecimals(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const s = String(n);
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : Math.min(s.length - dot - 1, 6);
}

/** The fixed decimal precision the at-rest display uses for each kind —
    KEEP IN SYNC with atRest() below. null = "plain" with no explicit
    `decimals` → natural precision (no quantising). On blur we round the
    stored value to this so the saved number always equals the displayed
    one — typing 1.999 in a money field saves 2.00, never 1.999. */
function effectiveDecimals(kind: NumberFieldKind, override?: number): number | null {
  switch (kind) {
    case "money":
    case "carat":
      return override ?? 2;
    case "percent":
      return override ?? 1;
    case "grams":
      return 3; // formatGrams is fixed at 3dp
    case "mm":
      return 2; // formatMm is fixed at 2dp
    case "plain":
    default:
      return override ?? null;
  }
}

/** Round half-away-from-zero to `d` places — matches Intl's default
    "halfExpand" rounding, so the stored value and the displayed value
    agree exactly (incl. negatives: -1.5 → -2 at 0dp, like the display). */
function quantize(n: number, d: number): number {
  const f = 10 ** d;
  return (n < 0 ? -1 : 1) * (Math.round(Math.abs(n) * f) / f);
}

export function NumberField({
  value,
  onChange,
  kind = "plain",
  decimals,
  ...rest
}: NumberFieldProps) {
  const fmt = useFormat();
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  /* Dressed, locale-formatted, UNIT-LESS display for the resting state.
     No " ct" / " %" / currency symbol here — those are adornments the
     caller renders around the box; the box shows just the number in the
     active locale. */
  function atRest(): string {
    if (value == null || !Number.isFinite(value)) return "";
    switch (kind) {
      case "money":
        return fmt.number(value, { decimals: decimals ?? 2 });
      case "carat":
        return fmt.carat(value, { unit: false, decimals: (decimals ?? 2) as 1 | 2 | 3 });
      case "percent":
        return fmt.percent(value, { unit: false, decimals: (decimals ?? 1) as 0 | 1 | 2 });
      case "grams":
        return fmt.grams(value, { unit: false });
      case "mm":
        return fmt.mm(value, { unit: false });
      case "plain":
      default:
        return fmt.number(value, { decimals: decimals ?? naturalDecimals(value) });
    }
  }

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={focused ? draft : atRest()}
      onFocus={(e) => {
        /* Plain machine form: dot decimal, no thousands separators. */
        setDraft(value == null || !Number.isFinite(value) ? "" : String(value));
        setFocused(true);
        rest.onFocus?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        /* Propagate live so derived values (totals, $/ct) update as you
           type — but always as a NUMBER, parsed in the active locale. */
        onChange(parseNumberLoose(raw, fmt.locale));
      }}
      onBlur={(e) => {
        /* Quantise the stored value to the SAME precision the at-rest
           display shows, so "what you see" and "what's saved" can never
           diverge (typing 1.999 in a money field now saves 2.00, not
           1.999). "plain" with no explicit decimals keeps full precision. */
        if (value != null && Number.isFinite(value)) {
          const d = effectiveDecimals(kind, decimals);
          if (d != null) {
            const q = quantize(value, d);
            if (q !== value) onChange(q);
          }
        }
        setFocused(false);
        rest.onBlur?.(e);
      }}
    />
  );
}

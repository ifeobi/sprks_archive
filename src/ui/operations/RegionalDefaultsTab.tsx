"use client";

/* ═══ Regional defaults — admin tab in Settings → Records ═══

   Three knobs:

   1. Default for new users — the preset a fresh operator sees before
      they make their own pick at Account → Personal preferences.
   2. User-choice policy — Free (users pick) or Locked-european /
      Locked-us / Locked-custom (the per-user picker is hidden + the
      whole org sees one format).
   3. PDF / invoice locale — where the recipient's country decides the
      format used in the generated document. "from-recipient" reads the
      bill-to contact's country; "european" / "us" forces the same
      preset on every exported PDF regardless of recipient.

   Today this is admin-set-once; defaults are sensible (free + EU + from
   recipient) so most orgs never touch it. */

import { useState, useEffect } from "react";
import {
  useLocaleConfig,
  EUROPEAN_CUSTOM,
  US_CUSTOM,
  formatMoney,
  formatCarat,
  type LocaleCustom,
  type OrgLocaleDefaults,
} from "@/lib/format";
import { useToast } from "@/ui/Toast";

export function RegionalDefaultsTab() {
  const { org, setOrg } = useLocaleConfig();
  const toast = useToast();
  /* Local draft so the admin can stage multiple changes and "Save"
     them. The user picker also auto-applies, but here changes affect
     every other user so a confirm step is appropriate. */
  const [draft, setDraft] = useState<OrgLocaleDefaults>(org);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    /* Re-sync if another admin changed it in a different tab. */
    if (!dirty) setDraft(org);
  }, [org, dirty]);

  function patch(p: Partial<OrgLocaleDefaults>) {
    setDraft((prev) => ({ ...prev, ...p }));
    setDirty(true);
  }

  function patchLockedCustom(p: Partial<LocaleCustom>) {
    setDraft((prev) => ({
      ...prev,
      lockedCustom: { ...(prev.lockedCustom ?? EUROPEAN_CUSTOM), ...p },
    }));
    setDirty(true);
  }

  function save() {
    setOrg(draft);
    setDirty(false);
    toast.show("Regional defaults updated — applies to every user.", "success");
  }

  function reset() {
    setDraft(org);
    setDirty(false);
  }

  return (
    <div className="max-w-3xl mx-auto px-6 py-6 space-y-6">
      <header>
        <h2 className="text-[15px] font-semibold text-gray-900">Regional defaults</h2>
        <p className="text-[12px] text-gray-500 mt-1">
          Org-wide number-format defaults. Users can override their own
          screen format at Account → Personal preferences unless the
          policy below locks every user to one preset.
        </p>
      </header>

      {/* 1 — Default for new users */}
      <Card
        title="Default for new users"
        subtitle="What a newly-onboarded operator sees before they pick their own preference. Existing users keep their current preference."
      >
        <PresetPicker
          value={draft.defaultForNewUsers}
          onChange={(v) => patch({ defaultForNewUsers: v })}
        />
      </Card>

      {/* 2 — Policy */}
      <Card
        title="User-choice policy"
        subtitle="Free = every operator picks. Locked = the picker on Account is hidden and every user sees the same preset."
      >
        <PolicyPicker
          value={draft.policy}
          onChange={(v) => patch({ policy: v })}
        />
        {draft.policy === "locked-custom" && (
          <div className="mt-3 bg-gray-50 border border-gray-200 rounded-md p-3 space-y-2.5">
            <KnobRow label="Decimal separator">
              <SmallSegmented
                value={draft.lockedCustom?.decimal ?? ","}
                options={[
                  { id: ".", label: "1.5" },
                  { id: ",", label: "1,5" },
                ]}
                onChange={(v) => patchLockedCustom({ decimal: v as "." | "," })}
              />
            </KnobRow>
            <KnobRow label="Thousands separator">
              <SmallSegmented
                value={draft.lockedCustom?.thousands ?? "."}
                options={[
                  { id: ".", label: "1.234" },
                  { id: ",", label: "1,234" },
                  { id: " ", label: "1 234" },
                  { id: "", label: "1234" },
                ]}
                onChange={(v) => patchLockedCustom({ thousands: v as "." | "," | " " | "" })}
              />
            </KnobRow>
            <KnobRow label="Currency position">
              <SmallSegmented
                value={draft.lockedCustom?.currencyPosition ?? "after"}
                options={[
                  { id: "before", label: "€100" },
                  { id: "after", label: "100 €" },
                ]}
                onChange={(v) => patchLockedCustom({ currencyPosition: v as "before" | "after" })}
              />
            </KnobRow>
          </div>
        )}
      </Card>

      {/* 3 — PDF locale */}
      <Card
        title="PDF & invoice locale"
        subtitle="What format SPRKS uses when generating a document the recipient will read. 'From recipient' reads the bill-to country and matches it; the other options force the same preset on every document regardless of who it's sent to."
      >
        <div role="radiogroup" className="space-y-1.5">
          <RadioRow
            label="From recipient country"
            description="Auto-detect — French client sees 1.234,56 €, US client sees $1,234.56. Recommended."
            checked={draft.pdfLocale === "from-recipient"}
            onChange={() => patch({ pdfLocale: "from-recipient" })}
          />
          <RadioRow
            label="Always European"
            description="Every PDF uses 1.000,00 € · 1,05 ct regardless of recipient."
            checked={draft.pdfLocale === "european"}
            onChange={() => patch({ pdfLocale: "european" })}
          />
          <RadioRow
            label="Always US"
            description="Every PDF uses $1,000.00 · 1.05 ct regardless of recipient."
            checked={draft.pdfLocale === "us"}
            onChange={() => patch({ pdfLocale: "us" })}
          />
        </div>
      </Card>

      {/* Save / reset — opaque, not bg-white/95: settings rows scroll under
          this floating bar and were ghosting through the 5% alpha. It still
          floats; only the see-through is gone. */}
      {dirty && (
        <div className="sticky bottom-4 flex items-center justify-end gap-2 bg-white border border-gray-200 rounded-lg px-4 py-2.5 shadow-md">
          <button
            onClick={reset}
            className="text-[12px] text-gray-600 hover:text-gray-900 px-3 py-1.5 rounded hover:bg-gray-50"
          >
            Reset
          </button>
          <button
            onClick={save}
            className="text-[12px] font-medium bg-gray-900 hover:bg-gray-800 text-white px-3 py-1.5 rounded"
          >
            Save changes
          </button>
        </div>
      )}
    </div>
  );
}

/* ─── Building blocks ─── */

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-white border border-gray-200 rounded-lg p-4">
      <div className="mb-3">
        <div className="text-[13px] font-medium text-gray-900">{title}</div>
        {subtitle && (
          <div className="text-[11px] text-gray-500 mt-1 max-w-prose">
            {subtitle}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

function PresetPicker({
  value,
  onChange,
}: {
  value: OrgLocaleDefaults["defaultForNewUsers"];
  onChange: (v: OrgLocaleDefaults["defaultForNewUsers"]) => void;
}) {
  const opts: { id: typeof value; label: string; sample: string }[] = [
    { id: "european", label: "European", sample: formatMoney(1234.56, "EUR", { locale: { preset: "european" } }) + "  ·  " + formatCarat(3.01, { locale: { preset: "european" } }) },
    { id: "us", label: "US", sample: formatMoney(1234.56, "USD", { locale: { preset: "us" } }) + "  ·  " + formatCarat(3.01, { locale: { preset: "us" } }) },
    { id: "custom", label: "Custom", sample: "see policy panel" },
  ];
  return (
    <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
      {opts.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.id)}
            className={
              "text-left rounded-md px-3 py-2 transition-colors border " +
              (active
                ? "bg-gray-900 text-white border-gray-900"
                : "bg-white text-gray-700 border-gray-200 hover:border-gray-300")
            }
          >
            <div className="text-[12px] font-medium">{o.label}</div>
            <div className={"text-[10px] mt-0.5 tabular-nums " + (active ? "text-white/70" : "text-gray-500")}>
              {o.sample}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function PolicyPicker({
  value,
  onChange,
}: {
  value: OrgLocaleDefaults["policy"];
  onChange: (v: OrgLocaleDefaults["policy"]) => void;
}) {
  const opts: { id: OrgLocaleDefaults["policy"]; label: string; description: string }[] = [
    { id: "free", label: "Free — users pick", description: "Each operator picks at Account → Personal preferences. Default." },
    { id: "locked-european", label: "Lock org to European", description: "Hide the per-user picker; everyone sees 1.000,00 €." },
    { id: "locked-us", label: "Lock org to US", description: "Hide the per-user picker; everyone sees $1,000.00." },
    { id: "locked-custom", label: "Lock org to Custom", description: "Hide the per-user picker; everyone sees the custom format below." },
  ];
  return (
    <div role="radiogroup" className="space-y-1.5">
      {opts.map((o) => (
        <RadioRow
          key={o.id}
          label={o.label}
          description={o.description}
          checked={value === o.id}
          onChange={() => onChange(o.id)}
        />
      ))}
    </div>
  );
}

function RadioRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      onClick={onChange}
      role="radio"
      aria-checked={checked}
      className={
        "w-full text-left flex items-start gap-3 rounded-md border px-3 py-2.5 transition-colors " +
        (checked
          ? "bg-gray-50 border-gray-400"
          : "bg-white border-gray-200 hover:border-gray-300")
      }
    >
      <span
        className={
          "mt-0.5 w-3.5 h-3.5 rounded-full border-2 shrink-0 transition-colors " +
          (checked
            ? "border-gray-900 bg-gray-900 ring-2 ring-white ring-inset"
            : "border-gray-300 bg-white")
        }
      />
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-900">{label}</div>
        <div className="text-[11px] text-gray-500 mt-0.5">{description}</div>
      </div>
    </button>
  );
}

function KnobRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-[140px] text-[11px] text-gray-600 shrink-0">{label}</div>
      <div className="flex-1">{children}</div>
    </div>
  );
}

function SmallSegmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex items-center bg-white border border-gray-200 rounded p-0.5 gap-0.5">
      {options.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            onClick={() => onChange(o.id)}
            className={
              "text-[11px] tabular-nums px-2 py-0.5 rounded transition-colors " +
              (active
                ? "bg-gray-900 text-white"
                : "text-gray-600 hover:bg-gray-100")
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* Keep imports referenced so tree-shaker is happy + so the locale
   helpers are guaranteed loaded when the tab renders (the picker reads
   them on mount). */
void US_CUSTOM;

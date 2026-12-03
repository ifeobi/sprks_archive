"use client";

/* ═══ EntityIdentity — Identity & VAT section ═══

   Read-only summary of the legal entity record. Editing happens in
   Admin → Legal Entities → Edit (existing EntityManager). The panel here
   surfaces the same data in the entity context so users browsing
   "Entities → BR" can see who BR is without leaving for Admin.

   Used by: BR, OJ, GD */

import { defaultEntities, type EntityConfig } from "@/data/entity-config";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";
import { useSprksNavigate } from "@/ui/chrome/Chrome";

/* ─── Props ─── */

type EntityIdentityProps = {
  entity: "br" | "oj" | "gd";
  /** Dismiss the host drawer (dashboard ⚙) before navigating to the
      registry editor. No-op in the hub. */
  onClose?: () => void;
};

/* ─── Helpers ─── */

function getEntity(id: "br" | "oj" | "gd"): EntityConfig | undefined {
  return defaultEntities.find((e) => e.id === id);
}

/* ─── Component ─── */

export function EntityIdentity({ entity, onClose }: EntityIdentityProps) {
  const nav = useSprksNavigate();
  const ent = getEntity(entity);

  if (!ent) {
    return (
      <div className="max-w-md p-6 text-center text-[12px] text-gray-400">
        Entity not found in <code className="bg-gray-100 px-1 py-0.5 rounded">defaultEntities</code>.
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] text-gray-500 leading-relaxed">
          Legal entity record. Used for VAT calculation, document numbering, and
          accounting. Read-only here — edited in the one Entities register.
        </div>
        <button
          type="button"
          onClick={() => { onClose?.(); nav({ kind: "operations", tab: "entities" }); }}
          className="shrink-0 text-[10.5px] px-2 py-1 rounded-md border border-gray-300 bg-white text-gray-700 hover:border-gray-500 hover:text-gray-900 transition-colors font-medium whitespace-nowrap"
          title="Open the single Entities register to edit this entity's legal details"
        >
          Edit in Entities →
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center text-white text-[12px] font-bold shrink-0"
            style={{ backgroundColor: ent.color }}
          >
            {ent.code}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold text-gray-900">{ent.name}</div>
            <div className="text-[10px] text-gray-500 mt-0.5">{ent.role}</div>
          </div>
          <div className="flex items-center gap-1.5">
            {ent.modules.map((mod) => (
              <span
                key={mod}
                className="text-[8px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 font-medium uppercase tracking-wide"
              >
                {mod}
              </span>
            ))}
          </div>
        </div>
        <div className="px-4 py-3 grid grid-cols-2 gap-x-6 gap-y-2.5 text-[11px]">
          <Field label="VAT Number" value={ent.vatNumber} mono />
          <Field label="Registration" value={`${ent.registrationType ?? ""} ${ent.registrationNumber ?? ""}`.trim()} mono />
          <Field label="Address" value={ent.address} colspan={2} />
          <Field label="Jurisdiction" value={ent.jurisdiction} />
          <Field label="Primary currency" value={ent.primaryCurrency} mono />
          <Field label="VAT rate" value={ent.vatRate ? `${formatNumber(ent.vatRate * 100, { locale: readLocaleFromStorage() })}%` : undefined} />
          <Field label="Created" value={ent.createdAt} />
        </div>
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Identity changes propagate to all documents (invoices, memos, credit notes)
        with the new VAT and address. Existing documents keep their original
        snapshot per <span className="font-medium">Documents → VAT &amp; Tax</span>.
      </div>
    </div>
  );
}

/* ─── Field sub-component ─── */

function Field({
  label,
  value,
  mono = false,
  colspan = 1,
}: {
  label: string;
  value?: string;
  mono?: boolean;
  colspan?: 1 | 2;
}) {
  return (
    <div className={colspan === 2 ? "col-span-2" : ""}>
      <div className="text-[9px] uppercase tracking-wide text-gray-400 font-semibold">{label}</div>
      <div className={"text-gray-700 mt-0.5 " + (mono ? "font-mono text-[10.5px]" : "")}>
        {value || <span className="text-gray-300">—</span>}
      </div>
    </div>
  );
}

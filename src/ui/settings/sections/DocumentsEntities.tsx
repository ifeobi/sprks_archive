"use client";

import { useToast } from "@/ui/Toast";
import { entityProfiles, type EntityProfile } from "@/data/entity-profiles";
import { formatNumber } from "@/lib/format";
import type { DocEntity } from "@/data/documents";

/* ─── Constants ─── */

const ENTITY_LABELS: Record<string, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

const ENTITY_COLORS: Record<string, string> = {
  br: "#10b981",
  oj: "#3b82f6",
  gd: "#f97316",
};

/* ─── Component ─── */

export function DocumentsEntities() {
  const toast = useToast();

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Legal entity information used in document headers, payment instructions, and legal footers.
        Each entity operates as an independent company with its own VAT, banking, and numbering.
      </div>

      {(["br", "oj", "gd"] as DocEntity[]).map((entityId) => {
        const ep: EntityProfile = entityProfiles[entityId];
        const color = ENTITY_COLORS[entityId];
        return (
          <div key={entityId} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            {/* Card header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white"
                  style={{ backgroundColor: color }}
                >
                  {ENTITY_LABELS[entityId]}
                </span>
                <span className="text-[13px] font-semibold text-gray-800">{ep.companyName}</span>
              </div>
              <button
                onClick={() => toast.show("Entity profile changes save to the settings API when connected", "info")}
                className="px-2 py-1 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
            </div>

            {/* Card body */}
            <div className="px-4 py-3 space-y-3">
              {/* Legal name & IDs */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Legal Information</div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Full legal name</span>
                  <span className="font-medium text-gray-700">{ep.fullLegalName}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">VAT number</span>
                  <span className="font-medium text-gray-700 font-mono text-[10px]">{ep.vatNumber}</span>
                </div>
                {ep.diamondLicense && (
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-gray-500 w-32">Diamond license</span>
                    <span className="font-medium text-gray-700 font-mono text-[10px]">{ep.diamondLicense}</span>
                  </div>
                )}
              </div>

              {/* Address */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Address</div>
                <div className="text-[11px] text-gray-700 leading-relaxed">
                  {ep.address.street}<br />
                  {ep.address.postcode} {ep.address.city}, {ep.address.country}
                </div>
              </div>

              {/* Contact */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Contact</div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Phone</span>
                  <span className="font-medium text-gray-700">{ep.phone}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Email</span>
                  <span className="font-medium text-gray-700">{ep.email}</span>
                </div>
                {ep.website && (
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-gray-500 w-32">Website</span>
                    <span className="font-medium text-gray-700">{ep.website}</span>
                  </div>
                )}
              </div>

              {/* Bank details */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                  Bank Details ({ep.bankDetails.currency})
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Account holder</span>
                  <span className="font-medium text-gray-700">{ep.bankDetails.accountHolder}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Bank</span>
                  <span className="font-medium text-gray-700">{ep.bankDetails.bankName}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">IBAN</span>
                  <span className="font-medium text-gray-700 font-mono text-[10px]">{ep.bankDetails.iban}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">SWIFT</span>
                  <span className="font-medium text-gray-700 font-mono text-[10px]">{ep.bankDetails.swift}</span>
                </div>
              </div>

              {/* Alt bank details */}
              {ep.bankDetailsAlt && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                    Alt Bank Details ({ep.bankDetailsAlt.currency})
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-gray-500 w-32">Account holder</span>
                    <span className="font-medium text-gray-700">{ep.bankDetailsAlt.accountHolder}</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-gray-500 w-32">Bank</span>
                    <span className="font-medium text-gray-700">{ep.bankDetailsAlt.bankName}</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-gray-500 w-32">IBAN</span>
                    <span className="font-medium text-gray-700 font-mono text-[10px]">{ep.bankDetailsAlt.iban}</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-gray-500 w-32">SWIFT</span>
                    <span className="font-medium text-gray-700 font-mono text-[10px]">{ep.bankDetailsAlt.swift}</span>
                  </div>
                </div>
              )}

              {/* Defaults */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Defaults</div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Default currency</span>
                  <span className="font-medium text-gray-700">{ep.defaultCurrency}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-gray-500 w-32">Default VAT rate</span>
                  <span className="font-medium text-gray-700">{formatNumber(ep.defaultVatRate * 100)}%</span>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

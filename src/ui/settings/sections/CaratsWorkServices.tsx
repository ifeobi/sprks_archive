"use client";

/* ═══ Settings · Work Services ═══
   Configure the service catalog, SLAs, rates, partner stations, and
   which partners offer which services. Shown in the Carats settings
   drawer under the "Work services" tab. */

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";
import {
  WORK_SERVICES,
  PARTNER_STATIONS,
  PARTNER_SERVICES,
  type WorkServiceDef,
  type WorkServiceType,
} from "@/data/workOrders";
import { useContacts } from "@/lib/supabase/useContacts";
import { formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="mb-3">
      <div className="text-[13px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
    </div>
  );
}

export function CaratsWorkServices() {
  useLocaleConfig(); // re-render USD service-cost cells when the locale picker flips
  const toast = useToast();
  const { contacts: contactsData } = useContacts();

  const [services, setServices] = useState<WorkServiceDef[]>(WORK_SERVICES);
  const [expandedPartner, setExpandedPartner] = useState<number | null>(null);

  const toggleService = (type: WorkServiceType) => {
    setServices((prev) =>
      prev.map((s) => (s.type === type ? { ...s, isActive: !s.isActive } : s)),
    );
    const svc = services.find((s) => s.type === type);
    toast.show(`${svc?.isActive ? "Disabled" : "Enabled"} ${svc?.label}`);
  };

  const updateServiceField = (
    type: WorkServiceType,
    patch: Partial<WorkServiceDef>,
  ) => {
    setServices((prev) =>
      prev.map((s) => (s.type === type ? { ...s, ...patch } : s)),
    );
  };

  return (
    <div className="max-w-4xl space-y-5">
      {/* ── Service catalog ── */}
      <div>
        <SectionHeader
          title="Service catalog"
          desc="What kinds of work you do. External services ship out to a partner; in-house stays on premises. SLAs set the default expected return date; rates feed the cost estimate in the Work Order drawer."
        />
        <div className="border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Service</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Status code</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Category</th>
                <th className="text-right px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">SLA (days)</th>
                <th className="text-right px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Default cost</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Model</th>
                <th className="text-center px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Active</th>
              </tr>
            </thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.type} className="border-b border-gray-100 last:border-b-0 hover:bg-gray-50">
                  <td className="px-3 py-2 text-[12px] text-gray-800 font-medium">
                    <span className="inline-block w-5 text-center mr-1">{s.icon}</span>
                    {s.label}
                  </td>
                  <td className="px-3 py-2 text-[11px] font-mono text-gray-500">{s.targetStatus}</td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        "text-[10px] px-1.5 py-0.5 rounded-full font-medium " +
                        (s.category === "external"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700")
                      }
                    >
                      {s.category}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <NumberField
                      kind="plain"
                      decimals={0}
                      value={s.defaultSlaDays}
                      onChange={(v) =>
                        updateServiceField(s.type, { defaultSlaDays: v ?? 1 })
                      }
                      className="w-12 text-right text-[11px] tabular-nums border border-gray-200 rounded px-1 py-0.5 focus:border-gray-400 outline-none"
                    />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[11px] text-gray-700">
                    ${" "}
                    <NumberField
                      kind="money"
                      decimals={0}
                      value={s.defaultCostUsd}
                      onChange={(v) =>
                        updateServiceField(s.type, { defaultCostUsd: v ?? 0 })
                      }
                      className="w-16 text-right text-[11px] tabular-nums border border-gray-200 rounded px-1 py-0.5 focus:border-gray-400 outline-none"
                    />
                  </td>
                  <td className="px-3 py-2 text-[11px] text-gray-500">
                    {s.costModel === "per_carat" ? "per carat" : s.costModel === "flat" ? "flat fee" : "quote"}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <button
                      onClick={() => toggleService(s.type)}
                      className={
                        "w-8 h-4 rounded-full relative cursor-pointer transition-colors " +
                        (s.isActive ? "bg-emerald-500" : "bg-gray-300")
                      }
                    >
                      <span
                        className={
                          "absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all " +
                          (s.isActive ? "left-4" : "left-0.5")
                        }
                      />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Partner stations (RFID) ── */}
      <div>
        <SectionHeader
          title="Partner stations (RFID)"
          desc="External locations registered as RFID stations. When a Work Order exits gate W1 with a partner station selected, the RFID trip records the destination. Scans at the partner station (if equipped) confirm arrival."
        />
        <div className="border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Station ID</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Name</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Service</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Location</th>
                <th className="text-left px-3 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Mode</th>
              </tr>
            </thead>
            <tbody>
              {PARTNER_STATIONS.map((ps) => (
                <tr key={ps.id} className="border-b border-gray-100 last:border-b-0 hover:bg-gray-50">
                  <td className="px-3 py-2 text-[11px] font-mono text-gray-700">{ps.id}</td>
                  <td className="px-3 py-2 text-[12px] text-gray-800 font-medium">{ps.label}</td>
                  <td className="px-3 py-2 text-[11px] text-gray-600">
                    {services.find((s) => s.type === ps.serviceType)?.label ?? ps.serviceType}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-gray-500">{ps.location}</td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        "text-[10px] px-1.5 py-0.5 rounded-full font-medium " +
                        ((ps.mode as string) === "live"
                          ? "bg-emerald-50 text-emerald-700"
                          : (ps.mode as string) === "simulated"
                            ? "bg-blue-50 text-blue-700"
                            : "bg-gray-100 text-gray-500")
                      }
                    >
                      {ps.mode}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Partners offering services ── */}
      <div>
        <SectionHeader
          title="Partners · service offerings"
          desc="Which contacts offer which services, with per-partner SLA and rate overrides. The Work Order drawer filters partners by service type using this list."
        />
        <div className="border border-gray-200 rounded-lg overflow-hidden">
          {Object.entries(PARTNER_SERVICES).length === 0 ? (
            <div className="px-3 py-4 text-[11px] text-gray-400 text-center">
              No partner offerings configured.
            </div>
          ) : (
            Object.entries(PARTNER_SERVICES).map(([contactIdStr, offerings]) => {
              const contactId = Number(contactIdStr);
              const c = contactsData.find((c) => c.id === contactId);
              if (!c) return null;
              const isExpanded = expandedPartner === contactId;
              return (
                <div key={contactId} className="border-b border-gray-100 last:border-b-0">
                  <button
                    onClick={() => setExpandedPartner(isExpanded ? null : contactId)}
                    className="w-full px-3 py-2 flex items-center justify-between hover:bg-gray-50"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[11px]">{c.flag}</span>
                      <span className="text-[12px] font-medium text-gray-800">{c.name}</span>
                      <span className="text-[10px] text-gray-500">· {c.co}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {offerings.map((o) => (
                        <span
                          key={o.type}
                          className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700"
                        >
                          {services.find((s) => s.type === o.type)?.label ?? o.type}
                        </span>
                      ))}
                      <span className="text-[10px] text-gray-400 ml-1">
                        {isExpanded ? "▾" : "▸"}
                      </span>
                    </div>
                  </button>
                  {isExpanded && (
                    <div className="px-3 py-2 bg-gray-50 border-t border-gray-100 space-y-1.5">
                      {offerings.map((o) => {
                        const svc = services.find((s) => s.type === o.type);
                        return (
                          <div
                            key={o.type}
                            className="grid grid-cols-5 gap-2 text-[11px] text-gray-600 tabular-nums"
                          >
                            <div className="col-span-1 font-medium text-gray-800">
                              {svc?.icon} {svc?.label ?? o.type}
                            </div>
                            <div>
                              SLA:{" "}
                              <span className="font-medium">
                                {o.slaDays ?? svc?.defaultSlaDays ?? "—"}d
                              </span>
                            </div>
                            <div>
                              Cost:{" "}
                              <span className="font-medium">
                                {o.costUsd !== undefined
                                  ? `${formatMoney(o.costUsd, "USD", { decimals: 0, locale: readLocaleFromStorage() })}${(o.costModel ?? svc?.costModel) === "per_carat" ? "/ct" : ""}`
                                  : "default"}
                              </span>
                            </div>
                            <div>
                              RFID:{" "}
                              {o.rfidStationId ? (
                                <span className="font-mono text-[10px]">{o.rfidStationId}</span>
                              ) : (
                                <span className="text-gray-400">—</span>
                              )}
                            </div>
                            <div className="text-gray-500 truncate">
                              {o.notes ?? ""}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
        <p className="text-[10px] text-gray-400 mt-1.5">
          To add a partner or service offering, use the Contacts page and then wire them here via
          the API in Phase B.
        </p>
      </div>
    </div>
  );
}

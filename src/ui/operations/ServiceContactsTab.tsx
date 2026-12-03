"use client";

/* ═══ Settings → Service Contacts ═══
   Per briefs/settings-operations-wo.md §3 + §4.

   v1: Labs sub-view fully editable. Other service-contact roles
   (polishers / treatment houses / etc.) read from PARTNER_SERVICES
   and link out to the contact card's Service Workspace tab. */

import { Fragment, useEffect, useState } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import {
  getLabs,
  saveLabs,
  resetLabs,
  type LabConfig,
  type LabPricing,
  type LabReportType,
  type CaratBand,
  type LabExtraKey,
} from "@/data/labs-config";
import { labCostFrom } from "@/data/labCost";
import { PARTNER_SERVICES } from "@/data/workOrders";
import { useContacts } from "@/lib/supabase/useContacts";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";
import { NumberField } from "@/ui/shared/NumberField";

/* Render the cost with the symbol that matches each lab's own currency
   instead of a hardcoded "$" — labs bill in EUR / CHF / INR too. */
const CURRENCY_SYMBOL: Record<string, string> = {
  USD: "$",
  EUR: "€",
  CHF: "CHF ",
  INR: "₹",
};

type SubView = "labs" | "all";

export function ServiceContactsTab({
  onNavigate,
}: {
  onNavigate?: (id: string, filter?: string) => void;
}) {
  const [sub, setSub] = useState<SubView>("labs");

  return (
    <div className="p-6">
      <div className="text-[16px] font-semibold text-gray-900">
        Service Contacts
      </div>
      <div className="text-[12px] text-gray-500 mt-1">
        Bulk admin of polishers · labs · treatment houses · inscription
        studios · boiling houses · study planners · couriers · suppliers.
        Per-contact rate cards live on the contact card's Service Workspace
        tab; this surface is for labs config + cross-contact bulk audit.
      </div>

      <div className="flex gap-3 text-[11px] uppercase tracking-wide border-b border-gray-200 mt-4">
        <button
          onClick={() => setSub("labs")}
          className={`pb-2 border-b-2 transition-colors ${
            sub === "labs"
              ? "border-gray-700 text-gray-800"
              : "border-transparent text-gray-400 hover:text-gray-600"
          }`}
        >
          Labs
        </button>
        <button
          onClick={() => setSub("all")}
          className={`pb-2 border-b-2 transition-colors ${
            sub === "all"
              ? "border-gray-700 text-gray-800"
              : "border-transparent text-gray-400 hover:text-gray-600"
          }`}
        >
          All service contacts
        </button>
      </div>

      <div className="mt-4">
        {sub === "labs" && <LabsSubView />}
        {sub === "all" && <AllContactsSubView onNavigate={onNavigate} />}
      </div>
    </div>
  );
}

/* ─────────────────── Labs sub-view ─────────────────── */

function LabsSubView() {
  const toast = useToast();
  const [labs, setLabs] = useState<LabConfig[]>([]);
  const [editingKey, setEditingKey] = useState<string | null>(null);

  useEffect(() => {
    setLabs(getLabs());
  }, []);

  const updateLab = (key: string, patch: Partial<LabConfig>) => {
    const next = labs.map((l) => (l.key === key ? { ...l, ...patch } : l));
    setLabs(next);
    saveLabs(next);
  };

  const updateExtras = (key: string, extras: Partial<LabConfig["extras"]>) => {
    const next = labs.map((l) =>
      l.key === key ? { ...l, extras: { ...l.extras, ...extras } } : l,
    );
    setLabs(next);
    saveLabs(next);
  };

  const updateTurnaround = (
    key: string,
    tier: "Standard" | "Fast" | "SuperFast",
    days: number,
  ) => {
    const next = labs.map((l) =>
      l.key === key ? { ...l, turnaround: { ...l.turnaround, [tier]: days } } : l,
    );
    setLabs(next);
    saveLabs(next);
  };

  const updatePricing = (key: string, pricing: LabPricing) => {
    const stamped = { ...pricing, lastEditedAt: new Date().toISOString() };
    const next = labs.map((l) => (l.key === key ? { ...l, pricing: stamped } : l));
    setLabs(next);
    saveLabs(next);
  };

  const addLab = () => {
    const newKey = `LAB-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const newLab: LabConfig = {
      key: newKey,
      label: "New Lab",
      city: "—",
      transitDaysFromAntwerp: 0,
      turnaround: { Standard: 14 },
      surcharge: {},
      extras: {
        sealing: false,
        type2a: false,
        inscription: false,
        borderlineFeedback: false,
        originReport: false,
      },
      submissionIdFormat: "—",
      emailDomains: [],
      contact: "—",
      pricing: {
        mode: "tiered",
        reportTypes: [
          {
            key: "full",
            label: "Grading report",
            priceMode: "flat",
            bands: [{ fromCt: 0, toCt: null, price: null }],
          },
        ],
        extraPrices: {},
      },
      currency: "USD",
      active: true,
    };
    const next = [...labs, newLab];
    setLabs(next);
    saveLabs(next);
    setEditingKey(newKey);
  };

  const removeLab = (key: string) => {
    confirmDialog({
      title: "Mark this lab Inactive?",
      body: "Closed WOs keep referencing it.",
      confirmLabel: "Mark Inactive",
      onConfirm: () => {
        updateLab(key, { active: false });
      },
    });
  };

  const handleReset = () => {
    confirmDialog({
      title: "Reset all labs to defaults?",
      body: "Your edits will be lost.",
      confirmLabel: "Reset",
      onConfirm: () => {
        resetLabs();
        setLabs(getLabs());
        toast.show("Labs reset to defaults", "info");
      },
    });
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div>
          <div className="text-[13px] font-medium text-gray-900">Labs</div>
          <div className="text-[11px] text-gray-500">
            {labs.filter((l) => l.active).length} active · {labs.length} total. Edits propagate to the Lab Submission form.
          </div>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={handleReset}
            className="px-2.5 py-1 text-[12px] border border-gray-300 rounded hover:bg-gray-50 text-gray-600"
            title="Reset to default labs"
          >
            Reset
          </button>
          <button
            onClick={addLab}
            className="px-2.5 py-1 text-[12px] border border-gray-700 bg-gray-900 text-white rounded hover:bg-gray-800"
          >
            + Add lab
          </button>
        </div>
      </div>

      <div className="border border-gray-200 rounded overflow-hidden">
        <table className="w-full text-[12px] tabular-nums">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="px-3 py-2 font-normal">Lab</th>
              <th className="px-3 py-2 font-normal">Tiers (days)</th>
              <th className="px-3 py-2 font-normal">Extras</th>
              <th className="px-3 py-2 font-normal text-right">Cost</th>
              <th className="px-3 py-2 font-normal text-right">Currency</th>
              <th className="px-3 py-2 font-normal text-center">Active</th>
              <th className="px-3 py-2 font-normal w-[40px]" />
            </tr>
          </thead>
          <tbody>
            {labs.map((lab) => {
              const isEditing = editingKey === lab.key;
              return (
                <Fragment key={lab.key}>
                  <tr
                    className={`border-b border-gray-100 ${
                      lab.active ? "" : "opacity-50"
                    }`}
                  >
                    <td className="px-3 py-2">
                      {isEditing ? (
                        <input
                          type="text"
                          value={lab.label}
                          onChange={(e) => updateLab(lab.key, { label: e.target.value })}
                          className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded"
                        />
                      ) : (
                        <div>
                          <div className="text-gray-800 font-medium">{lab.label}</div>
                          <div className="text-[10px] text-gray-500">{lab.city}</div>
                          {lab.statusNote && (
                            <div className="text-[10px] text-amber-600 italic mt-0.5 max-w-[230px] leading-tight">
                              {lab.statusNote}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      <div className="flex gap-2">
                        <TierCell
                          label="S"
                          value={lab.turnaround.Standard}
                          editing={isEditing}
                          onChange={(v) => updateTurnaround(lab.key, "Standard", v)}
                        />
                        <TierCell
                          label="F"
                          value={lab.turnaround.Fast}
                          editing={isEditing}
                          onChange={(v) => updateTurnaround(lab.key, "Fast", v)}
                          allowZero
                        />
                        <TierCell
                          label="SF"
                          value={lab.turnaround.SuperFast}
                          editing={isEditing}
                          onChange={(v) => updateTurnaround(lab.key, "SuperFast", v)}
                          allowZero
                        />
                      </div>
                      <div className="text-[10px] text-gray-400 mt-0.5 tabular-nums">
                        {lab.transitDaysFromAntwerp > 0
                          ? `+${lab.transitDaysFromAntwerp}d transit each way`
                          : "local · no transit"}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <ExtrasChips
                        extras={lab.extras}
                        editing={isEditing}
                        onToggle={(key) =>
                          updateExtras(lab.key, { [key]: !lab.extras[key] })
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <CostFromCell lab={lab} />
                    </td>
                    <td className="px-3 py-2 text-right text-gray-700">
                      {isEditing ? (
                        <select
                          value={lab.currency}
                          onChange={(e) =>
                            updateLab(lab.key, {
                              currency: e.target.value as LabConfig["currency"],
                            })
                          }
                          className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded"
                        >
                          <option>USD</option>
                          <option>EUR</option>
                          <option>CHF</option>
                          <option>INR</option>
                        </select>
                      ) : (
                        lab.currency
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={lab.active}
                        onChange={() => updateLab(lab.key, { active: !lab.active })}
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() => setEditingKey(isEditing ? null : lab.key)}
                        className="px-1.5 py-0.5 text-[11px] border border-gray-300 rounded hover:bg-gray-50"
                      >
                        {isEditing ? "Done" : "Edit"}
                      </button>
                    </td>
                  </tr>
                  {isEditing && (
                    <tr className="border-b border-gray-200 bg-gray-50/40">
                      <td colSpan={7} className="px-3 py-2">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                              City
                            </div>
                            <input
                              type="text"
                              value={lab.city}
                              onChange={(e) => updateLab(lab.key, { city: e.target.value })}
                              className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded"
                            />
                          </div>
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                              Lab counter contact
                            </div>
                            <input
                              type="text"
                              value={lab.contact}
                              onChange={(e) => updateLab(lab.key, { contact: e.target.value })}
                              className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded"
                            />
                          </div>
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                              Submission ID format
                            </div>
                            <input
                              type="text"
                              value={lab.submissionIdFormat}
                              onChange={(e) =>
                                updateLab(lab.key, { submissionIdFormat: e.target.value })
                              }
                              className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded font-mono"
                            />
                          </div>
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                              Email domains (comma-separated)
                            </div>
                            <input
                              type="text"
                              value={lab.emailDomains.join(", ")}
                              onChange={(e) =>
                                updateLab(lab.key, {
                                  emailDomains: e.target.value
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded font-mono"
                            />
                          </div>
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                              Fast surcharge (%)
                            </div>
                            <NumberField
                              kind="percent"
                              value={lab.surcharge.Fast ?? null}
                              onChange={(n) =>
                                updateLab(lab.key, {
                                  surcharge: {
                                    ...lab.surcharge,
                                    Fast: n ?? 0,
                                  },
                                })
                              }
                              className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-right"
                            />
                          </div>
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                              Super Fast surcharge (%)
                            </div>
                            <NumberField
                              kind="percent"
                              value={lab.surcharge.SuperFast ?? null}
                              onChange={(n) =>
                                updateLab(lab.key, {
                                  surcharge: {
                                    ...lab.surcharge,
                                    SuperFast: n ?? 0,
                                  },
                                })
                              }
                              className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-right"
                            />
                          </div>
                          <div className="col-span-2 border-t border-gray-200 pt-3 mt-1">
                            <PricingEditor
                              lab={lab}
                              onPricing={(p) => updatePricing(lab.key, p)}
                              onExtraAvail={(k, on) =>
                                updateExtras(lab.key, { [k]: on })
                              }
                            />
                          </div>

                          <div className="col-span-2 flex justify-end pt-1">
                            <button
                              onClick={() => removeLab(lab.key)}
                              className="px-2 py-0.5 text-[11px] border border-red-200 text-red-600 rounded hover:bg-red-50"
                            >
                              Mark Inactive
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─────────────────── All contacts sub-view ─────────────────── */

function AllContactsSubView({
  onNavigate,
}: {
  onNavigate?: (id: string, filter?: string) => void;
}) {
  const { contacts: contactsData } = useContacts();
  const [drawerContactId, setDrawerContactId] = useState<number | null>(null);
  /* Lists every contact whose id appears in PARTNER_SERVICES + the
     hardcoded service-contact references. Click a row → preview drawer
     with offerings + a deep-link to the contact's Service Workspace
     tab for full rate-card editing. */
  const serviceContactIds = new Set(
    Object.keys(PARTNER_SERVICES).map((k) => parseInt(k, 10)),
  );
  const list = contactsData.filter((c) => serviceContactIds.has(c.id));
  const drawerContact = drawerContactId !== null
    ? contactsData.find((c) => c.id === drawerContactId) ?? null
    : null;

  return (
    <div>
      <div className="text-[13px] font-medium text-gray-900 mb-3">
        Service contacts ({list.length})
      </div>
      {list.length === 0 ? (
        <div className="text-[12px] text-gray-400 italic">
          No service contacts configured yet.
        </div>
      ) : (
        <div className="border border-gray-200 rounded overflow-hidden">
          <table className="w-full text-[12px] tabular-nums">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
                <th className="px-3 py-2 font-normal">Name</th>
                <th className="px-3 py-2 font-normal">Roles</th>
                <th className="px-3 py-2 font-normal">City</th>
                <th className="px-3 py-2 font-normal text-right">Last contact</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const offerings = PARTNER_SERVICES[c.id] ?? [];
                return (
                  <tr
                    key={c.id}
                    onClick={() => setDrawerContactId(c.id)}
                    className="border-b border-gray-100 hover:bg-gray-50/60 cursor-pointer"
                  >
                    <td className="px-3 py-2 text-gray-800">{c.name}</td>
                    <td className="px-3 py-2 text-gray-600">
                      {offerings.map((o) => o.type).join(" · ")}
                    </td>
                    <td className="px-3 py-2 text-gray-600">{c.city ?? "—"}</td>
                    <td className="px-3 py-2 text-right text-gray-500">
                      {c.last ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="text-[11px] text-gray-400 italic mt-3">
        Click any row to preview the contact&apos;s offerings + jump to their
        Service Workspace tab for per-offering rate-card editing.
      </div>
      {drawerContact && (
        <ServiceContactPreviewDrawer
          contact={drawerContact}
          offerings={PARTNER_SERVICES[drawerContact.id] ?? []}
          onClose={() => setDrawerContactId(null)}
          onJumpToContacts={() => {
            setDrawerContactId(null);
            onNavigate?.("contacts");
          }}
        />
      )}
    </div>
  );
}

/* ─────────────────── Service-contact preview drawer ──────────────────
   Read-only summary of a service contact: identity strip + offerings
   table (service type, cost, cost model, dispatch/in-house, last update).
   Footer action: "Open in Desk → Contacts" deep-links to the contact's
   Service Workspace tab via window.dispatchEvent — Spotlight-style nav
   contract still pending, so for now we set localStorage and fire a
   reload to land on contacts.

   What this drawer DOESN'T do (intentional v1 scope):
   - Inline-edit cost or turnaround — that lives on the contact's Service
     Workspace tab where the per-offering rate model has full controls.
   - Add new offerings — also lives on the Service Workspace tab.

   The drawer's job is preview + jump. Editing happens in one place. */

function ServiceContactPreviewDrawer({
  contact,
  offerings,
  onClose,
  onJumpToContacts,
}: {
  contact: { id: number; name: string; city?: string; last?: string; ents?: string[] };
  offerings: Array<{ type: string; costUsd?: number; costModel?: string; dispatchedTo?: string; }>;
  onClose: () => void;
  onJumpToContacts: () => void;
}) {

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 flex justify-end"
      onClick={onClose}
    >
      <aside
        className="bg-white w-full sm:w-[420px] max-w-[95vw] h-full shadow-2xl border-l border-gray-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold text-gray-900">{contact.name}</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              {contact.city ?? "—"} · last contact {contact.last ?? "—"}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center text-gray-400 hover:text-gray-700 text-[18px] leading-none rounded hover:bg-gray-50"
            aria-label="Close drawer"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div className="text-[10px] uppercase tracking-wider text-gray-500 mb-2">
            Offerings ({offerings.length})
          </div>
          {offerings.length === 0 ? (
            <div className="text-[12px] text-gray-400 italic py-6 text-center">
              No offerings configured for this contact yet.
            </div>
          ) : (
            <div className="border border-gray-200 rounded overflow-hidden">
              <table className="w-full text-[11px] tabular-nums">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr className="text-left text-[9px] uppercase tracking-wide text-gray-500">
                    <th className="px-2 py-1.5 font-normal">Service</th>
                    <th className="px-2 py-1.5 font-normal text-right">Cost</th>
                    <th className="px-2 py-1.5 font-normal">Model</th>
                  </tr>
                </thead>
                <tbody>
                  {offerings.map((o, i) => (
                    <tr key={i} className="border-b border-gray-100 last:border-b-0">
                      <td className="px-2 py-1.5 text-gray-800">{o.type}</td>
                      <td className="px-2 py-1.5 text-right text-gray-700">
                        {o.costUsd ? formatMoney(o.costUsd, "USD", { decimals: 0, locale: readLocaleFromStorage() }) : "—"}
                      </td>
                      <td className="px-2 py-1.5 text-gray-500">
                        {o.costModel === "per_carat" ? "per ct" : o.costModel ?? "flat"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="text-[11px] text-gray-400 leading-relaxed mt-4">
            To edit per-offering cost, turnaround, or add a new service for
            this contact, open them in Desk → Contacts → Service Workspace.
          </div>
        </div>

        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-[11px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 leading-none"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onJumpToContacts}
            className="px-3 py-1.5 text-[11px] rounded-md bg-gray-900 text-white font-medium leading-none hover:bg-gray-800"
          >
            Open in Desk → Contacts →
          </button>
        </div>
      </aside>
    </div>
  );
}

/* ─────────────────── helpers ─────────────────── */

function TierCell({
  label,
  value,
  editing,
  onChange,
  allowZero = false,
}: {
  label: string;
  value: number | null | undefined;
  editing: boolean;
  onChange: (v: number) => void;
  allowZero?: boolean;
}) {
  if (value == null && !editing) {
    return (
      <span className="text-[10px] text-gray-300 tabular-nums">{label}:—</span>
    );
  }
  if (!editing) {
    return (
      <span className="text-[11px] text-gray-700 tabular-nums">
        {label}:{value}d
      </span>
    );
  }
  return (
    <span className="flex items-center gap-0.5 text-[11px] tabular-nums">
      <span className="text-gray-500">{label}:</span>
      <NumberField
        kind="plain"
        value={value ?? null}
        min={allowZero ? 0 : 1}
        onChange={(n) => onChange(n ?? 0)}
        className="w-[40px] px-1 py-0 border border-gray-300 rounded text-right"
      />
    </span>
  );
}

function ExtrasChips({
  extras,
  editing,
  onToggle,
}: {
  extras: LabConfig["extras"];
  editing: boolean;
  onToggle: (key: keyof LabConfig["extras"]) => void;
}) {
  const all: { key: keyof LabConfig["extras"]; short: string }[] = [
    { key: "type2a", short: "T2a" },
    { key: "sealing", short: "Seal" },
    { key: "inscription", short: "Insc" },
    { key: "borderlineFeedback", short: "BL" },
    { key: "originReport", short: "Orig" },
  ];
  return (
    <div className="flex gap-1 flex-wrap">
      {all.map((e) => {
        const on = extras[e.key];
        return (
          <button
            key={e.key}
            onClick={editing ? () => onToggle(e.key) : undefined}
            disabled={!editing}
            className={`text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${
              on
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-gray-200 bg-gray-50 text-gray-400"
            } ${editing ? "cursor-pointer" : "cursor-default"}`}
          >
            {e.short}
          </button>
        );
      })}
    </div>
  );
}

/* The "from €X" / "Quote" / "Set rate" summary in the Cost column. */
function CostFromCell({ lab }: { lab: LabConfig }) {
  const f = labCostFrom(lab);
  const sym = CURRENCY_SYMBOL[lab.currency] ?? "";
  if (f.state === "from" && f.amount != null) {
    return (
      <span className="text-gray-700 tabular-nums">
        <span className="text-gray-400 text-[10px] mr-0.5">from</span>
        {sym}
        {Math.round(f.amount)}
      </span>
    );
  }
  if (f.state === "quote") {
    return <span className="text-gray-500 italic text-[11px]">Quote</span>;
  }
  return <span className="text-amber-600 italic text-[11px]">Set rate</span>;
}

const EXTRA_LABELS: { key: LabExtraKey; label: string }[] = [
  { key: "type2a", label: "Type IIa screening" },
  { key: "sealing", label: "Sealing / blister" },
  { key: "inscription", label: "Inscription" },
  { key: "borderlineFeedback", label: "Borderline feedback" },
  { key: "originReport", label: "Origin report" },
];

/* ─────────────────── Price-book editor (per-lab) ──────────────────
   Replaces the single-cost input. Edits write through onPricing /
   onExtraAvail to the LabConfig in localStorage. */
function PricingEditor({
  lab,
  onPricing,
  onExtraAvail,
}: {
  lab: LabConfig;
  onPricing: (next: LabPricing) => void;
  onExtraAvail: (key: keyof LabConfig["extras"], on: boolean) => void;
}) {
  const p = lab.pricing;
  const sym = CURRENCY_SYMBOL[lab.currency] ?? "";
  const [activeRt, setActiveRt] = useState(0);
  const rtIndex = Math.min(activeRt, Math.max(0, p.reportTypes.length - 1));
  const rt = p.reportTypes[rtIndex];

  const patch = (next: Partial<LabPricing>) => onPricing({ ...p, ...next });
  const patchRt = (idx: number, next: Partial<LabReportType>) =>
    patch({ reportTypes: p.reportTypes.map((r, i) => (i === idx ? { ...r, ...next } : r)) });
  const patchBand = (rtIdx: number, bandIdx: number, next: Partial<CaratBand>) =>
    patchRt(rtIdx, {
      bands: p.reportTypes[rtIdx].bands.map((b, i) => (i === bandIdx ? { ...b, ...next } : b)),
    });
  const addBand = (rtIdx: number) => {
    const bands = p.reportTypes[rtIdx].bands;
    const last = bands[bands.length - 1];
    const from = last ? (last.toCt ?? Math.round((last.fromCt + 1) * 100) / 100) : 0;
    patchRt(rtIdx, { bands: [...bands, { fromCt: from, toCt: null, price: null }] });
  };
  const removeBand = (rtIdx: number, bandIdx: number) =>
    patchRt(rtIdx, { bands: p.reportTypes[rtIdx].bands.filter((_, i) => i !== bandIdx) });
  const addReportType = () => {
    patch({
      reportTypes: [
        ...p.reportTypes,
        {
          key: `rt-${p.reportTypes.length + 1}`,
          label: "New report",
          priceMode: "flat",
          bands: [{ fromCt: 0, toCt: null, price: null }],
        },
      ],
    });
    setActiveRt(p.reportTypes.length);
  };
  const removeReportType = (idx: number) => {
    patch({ reportTypes: p.reportTypes.filter((_, i) => i !== idx) });
    setActiveRt(0);
  };
  const setExtra = (key: LabExtraKey, next: Partial<NonNullable<LabPricing["extraPrices"][LabExtraKey]>>) =>
    patch({ extraPrices: { ...p.extraPrices, [key]: { ...(p.extraPrices[key] ?? { price: null }), ...next } } });

  const stale =
    p.effectiveDate != null &&
    Date.now() - new Date(p.effectiveDate).getTime() > 365 * 24 * 3600 * 1000;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="text-[10px] text-gray-400 uppercase tracking-wide">Price book</div>
        <div className="flex gap-1">
          {(["tiered", "quote"] as const).map((m) => (
            <button
              key={m}
              onClick={() => patch({ mode: m })}
              className={`px-2 py-0.5 text-[11px] rounded border ${
                p.mode === m
                  ? "border-gray-700 bg-gray-50 text-gray-800"
                  : "border-gray-200 text-gray-500 hover:bg-gray-50"
              }`}
            >
              {m === "tiered" ? "Tiered" : "Quote only"}
            </button>
          ))}
        </div>
      </div>

      {p.mode === "quote" ? (
        <div className="space-y-1.5">
          <div className="text-[11px] text-gray-500 italic">
            No public price list — operators enter the negotiated cost per submission.
          </div>
          <label className="flex items-center gap-2 text-[11px] text-gray-600">
            Indicative {sym}
            <NumberField
              kind="money"
              value={p.indicativeFlat ?? null}
              onChange={(n) => patch({ indicativeFlat: n })}
              placeholder="optional"
              className="w-[90px] px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-right tabular-nums"
            />
          </label>
        </div>
      ) : (
        <>
          {/* Report-type tabs */}
          <div className="flex gap-1 flex-wrap items-center">
            {p.reportTypes.map((r, i) => (
              <button
                key={i}
                onClick={() => setActiveRt(i)}
                className={`px-2 py-0.5 text-[11px] rounded border ${
                  i === rtIndex
                    ? "border-gray-700 bg-gray-50 text-gray-800"
                    : "border-gray-200 text-gray-500 hover:bg-gray-50"
                }`}
              >
                {r.label || "—"}
              </button>
            ))}
            <button
              onClick={addReportType}
              className="px-1.5 py-0.5 text-[11px] rounded border border-dashed border-gray-300 text-gray-500 hover:bg-gray-50"
            >
              + type
            </button>
          </div>

          {rt && (
            <div className="border border-gray-200 rounded p-2 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={rt.label}
                  onChange={(e) => patchRt(rtIndex, { label: e.target.value })}
                  className="flex-1 px-1.5 py-0.5 text-[12px] border border-gray-300 rounded"
                />
                <div className="flex gap-1">
                  {(["flat", "per_carat"] as const).map((pm) => (
                    <button
                      key={pm}
                      onClick={() => patchRt(rtIndex, { priceMode: pm })}
                      className={`px-1.5 py-0.5 text-[10px] rounded border ${
                        (rt.priceMode ?? "flat") === pm
                          ? "border-gray-700 bg-gray-50 text-gray-800"
                          : "border-gray-200 text-gray-400 hover:bg-gray-50"
                      }`}
                    >
                      {pm === "flat" ? "flat" : "per ct"}
                    </button>
                  ))}
                </div>
                {p.reportTypes.length > 1 && (
                  <button
                    onClick={() => removeReportType(rtIndex)}
                    className="text-gray-400 hover:text-red-600 text-[14px] leading-none px-1"
                    title="Remove report type"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Band grid */}
              <table className="w-full text-[11px] tabular-nums">
                <thead>
                  <tr className="text-left text-[9px] uppercase tracking-wide text-gray-400">
                    <th className="font-normal pb-1">From ct</th>
                    <th className="font-normal pb-1">To ct</th>
                    <th className="font-normal pb-1 text-right">
                      {(rt.priceMode ?? "flat") === "per_carat" ? `${sym}/ct` : `Price ${sym}`}
                    </th>
                    {(rt.priceMode ?? "flat") === "per_carat" && (
                      <th className="font-normal pb-1 text-right">Min {sym}</th>
                    )}
                    <th className="w-[24px]" />
                  </tr>
                </thead>
                <tbody>
                  {rt.bands.map((b, bi) => (
                    <tr key={bi}>
                      <td className="pr-1 py-0.5">
                        <NumberField
                          kind="carat"
                          value={b.fromCt}
                          onChange={(n) => patchBand(rtIndex, bi, { fromCt: n ?? 0 })}
                          className="w-[58px] px-1 py-0.5 border border-gray-300 rounded text-right"
                        />
                      </td>
                      <td className="pr-1 py-0.5">
                        <NumberField
                          kind="carat"
                          value={b.toCt ?? null}
                          placeholder="and up"
                          onChange={(n) => patchBand(rtIndex, bi, { toCt: n })}
                          className="w-[58px] px-1 py-0.5 border border-gray-300 rounded text-right"
                        />
                      </td>
                      <td className="pr-1 py-0.5 text-right">
                        <NumberField
                          kind="money"
                          value={b.price ?? null}
                          placeholder="quote"
                          onChange={(n) => patchBand(rtIndex, bi, { price: n })}
                          className="w-[72px] px-1 py-0.5 border border-gray-300 rounded text-right"
                        />
                      </td>
                      {(rt.priceMode ?? "flat") === "per_carat" && (
                        <td className="pr-1 py-0.5 text-right">
                          <NumberField
                            kind="money"
                            value={b.minPrice ?? null}
                            placeholder="—"
                            onChange={(n) => patchBand(rtIndex, bi, { minPrice: n })}
                            className="w-[64px] px-1 py-0.5 border border-gray-300 rounded text-right"
                          />
                        </td>
                      )}
                      <td className="text-right py-0.5">
                        {rt.bands.length > 1 && (
                          <button
                            onClick={() => removeBand(rtIndex, bi)}
                            className="text-gray-300 hover:text-red-600 text-[13px] leading-none"
                            title="Remove band"
                          >
                            ×
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button
                onClick={() => addBand(rtIndex)}
                className="text-[10px] px-1.5 py-0.5 border border-dashed border-gray-300 rounded text-gray-500 hover:bg-gray-50"
              >
                + band
              </button>
            </div>
          )}
        </>
      )}

      {/* Priced add-ons */}
      <div>
        <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Add-on fees</div>
        <div className="space-y-1">
          {EXTRA_LABELS.map(({ key, label }) => {
            const avail = lab.extras[key];
            const ep = p.extraPrices[key];
            return (
              <div key={key} className="flex items-center gap-2 text-[11px]">
                <label className="flex items-center gap-1.5 w-[150px] shrink-0 text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={avail}
                    onChange={(e) => onExtraAvail(key, e.target.checked)}
                    className="w-3 h-3"
                  />
                  <span className={avail ? "" : "text-gray-400"}>{label}</span>
                </label>
                {avail && (
                  <div className="flex items-center gap-1.5 text-gray-500">
                    <span>{sym}</span>
                    <NumberField
                      kind="money"
                      value={ep?.price ?? null}
                      placeholder="quote"
                      onChange={(n) => setExtra(key, { price: n })}
                      className="w-[64px] px-1 py-0.5 border border-gray-300 rounded text-right tabular-nums"
                    />
                    <span className="text-[10px] text-gray-400">≥1ct</span>
                    <NumberField
                      kind="money"
                      value={ep?.priceLargeCt ?? null}
                      placeholder="same"
                      onChange={(n) => setExtra(key, { priceLargeCt: n })}
                      className="w-[64px] px-1 py-0.5 border border-gray-300 rounded text-right tabular-nums"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Effective-date + source stamp */}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <div>
          <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5 flex items-center gap-1">
            Effective date
            {stale && <span className="text-amber-600 normal-case tracking-normal">· rates 12+ months old</span>}
          </div>
          <input
            type="date"
            value={p.effectiveDate ?? ""}
            onChange={(e) => patch({ effectiveDate: e.target.value || undefined })}
            className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded"
          />
        </div>
        <div>
          <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">Source (price list URL)</div>
          <input
            type="text"
            value={p.sourceUrl ?? ""}
            onChange={(e) => patch({ sourceUrl: e.target.value || undefined })}
            placeholder="https://…"
            className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded font-mono"
          />
        </div>
      </div>
    </div>
  );
}

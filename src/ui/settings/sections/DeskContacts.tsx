"use client";

/* ═══ DeskContacts — Settings panel for the Contacts section ═══
   Rewritten 2026-04-22 to carry the Value Lists + workspace-level
   configuration promised by src/docs/briefs/contacts-declutter.md.

   What lives here (Ben's side, per Q-C decision — per-entity value lists):
   · Tag libraries per section (Carats / Jewels / Metals) — Buy + Sell lanes
   · Primary Role library per section
   · Acquisition stages (funnel pipeline labels)
   · KYC document types (workspace catalogue)
   · Risk levels (R1–R4 + manual labels)
   · Credit / consignment / downpayment defaults
   · Apple Contacts sync — field mappings + VIP marker + direction
   · Multi-person company settings (Company entity feature toggle)
   · Reliability Score weightings (supplier + client metric weights)
   · Notification severity map (which signals fire red / amber / blue)

   NOTE: actual editors are stubbed with chip lists + toggles + sliders.
   Ife wires persistence when the workspace-config API lands. */

import { useState, useEffect } from "react";
import { confirmDialog, promptDialog, alertDialog } from "@/ui/confirm";
import { formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  useContactTypes,
  setContactTypes,
  useTradeCatalogue,
  setTradeCatalogue,
  useServiceCatalogue,
  setServiceCatalogue,
  resetTaxonomyToSeed,
  usePersonRoles,
  setPersonRoles,
  SEED_PERSON_ROLES,
  type ContactType,
  type TagTreeNode,
  type PersonRole,
} from "@/data/contactTaxonomy";
import {
  usePortalTemplate,
  setPortalTemplate,
  clearPortalTemplate,
  resetPortalTemplatesToSeed,
  getAllPortalTemplates,
  SEED_DEFAULT_TEMPLATE,
  type PortalTemplate,
} from "@/data/portalTemplates";
import {
  useKycRiskClasses,
  setKycRiskClasses,
  useKycDocTypes,
  setKycDocTypes,
  SEED_KYC_RISK_CLASSES,
  SEED_KYC_DOC_TYPES,
  type KycRiskClass,
  type KycRiskTone,
} from "@/data/kycCatalogue";

/* ─── Local types ──────────────────────────────────────────────────── */

type Section = "carats" | "jewels" | "metals";
type Tone = "red" | "amber" | "emerald" | "blue" | "gray";

const SECTION_LABEL: Record<Section, string> = {
  carats: "Carats (Diamonds & Gems)",
  jewels: "Jewels (Production & Retail)",
  metals: "Metals (Bullion & Refining)",
};

/* ─── Seed value lists per section ───────────────────────────────── */

const BUY_TAGS: Record<Section, string[]> = {
  carats: ["Round", "Oval", "Cushion", "Emerald cut", "Pear", "Heart", "Princess", "Marquise", "Radiant", "Fancy Yellow", "Fancy Pink", "Fancy Blue", "Lab-grown", "Parcel D-H", "Melee calibrated"],
  jewels: ["Engagement rings", "Eternity bands", "Solitaire pendants", "Studs", "Tennis bracelets", "Watches (Rolex)", "Watches (Cartier)", "Watches (Patek)", "Estate pieces", "Art Deco"],
  metals: ["Gold bullion (LBMA)", "Silver bars", "Platinum grain", "Palladium sponge", "Scrap gold 18K+", "Recycled alloys"],
};

const SELL_TAGS: Record<Section, string[]> = {
  carats: ["Mixed parcels", "D-J SI+", "Round 0.5-2ct", "Fancy Vivid", "Emerald Colombian", "Tourmaline Paraiba"],
  jewels: ["Custom atelier", "Platinum specialist", "CAD/CAM", "Setting only", "Polishing only"],
  metals: ["Refining service", "Assay", "Plating / coating", "Reclaim"],
};

const PRIMARY_ROLES: Record<Section, string[]> = {
  carats: ["Private Seller", "Private Client/Collector", "Semi-Pro Dealer", "Pro Dealer", "Jeweler (trade)", "Manufacturer", "Broker/Agent", "Grading Lab", "Appraiser/Valuer", "Polisher", "Scanning/Planning", "Laser/Micro-repair", "Sorting", "Boiling/Cleaning", "Treatments", "Pair/Line/Layout Maker", "Lab Submission Agent", "Gem Cutter (Faceting)", "Gem Cutter (Cabochon)", "Treatment House", "Armored Logistics", "Equipment Supplier"],
  jewels: ["Setting", "Casting/Wax", "CAD/CAM/3D", "Bench/Repairs", "Polishing", "Rhodium/Plating", "Engraving", "Enameling", "Hallmarking/Assay", "Designer/Studio", "Manufacturer/Brand", "Jeweler (Retail)", "Jeweler (Wholesale)", "Broker/Agent", "Appraiser", "Auction House", "Photographer/Packaging", "Equipment Supplier"],
  metals: ["Bullion Dealer", "Scrap Buyer", "Metals Trader/Broker", "Refinery", "Assayer", "Foundry/Smelter", "Mint", "Auction/Tender Platform", "Alloy/Grain Supplier", "Electroplating/Coating", "Fabricator", "Recycler/Reclaimer", "Assay Office", "Armored Logistics", "Equipment Supplier"],
};

/* ─── Helpers ──────────────────────────────────────────────────────── */

function ChipList({ items, tone = "gray", onAdd, onRemove, onRename }: { items: string[]; tone?: Tone; onAdd?: () => void; onRemove?: (i: number) => void; onRename?: (i: number) => void }) {
  const toneCls: Record<Tone, string> = {
    red: "bg-red-50 text-red-700 border-red-200",
    amber: "bg-amber-50 text-amber-700 border-amber-200",
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
    blue: "bg-blue-50 text-blue-700 border-blue-200",
    gray: "bg-white text-gray-600 border-gray-200",
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t, i) => (
        <span key={`${t}-${i}`} className={`group flex items-center gap-1 px-2 py-1 text-[10px] rounded border ${toneCls[tone]}`}>
          {onRename ? (
            <button onClick={() => onRename(i)} className="hover:underline" title="Rename">{t}</button>
          ) : (
            t
          )}
          {onRemove && (
            <button onClick={() => onRemove(i)} className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-600 ml-1" title="Remove">×</button>
          )}
        </span>
      ))}
      {onAdd && (
        <button onClick={onAdd} className="px-2 py-1 text-[10px] rounded border border-dashed border-gray-300 text-gray-500 hover:bg-gray-50 hover:border-gray-400">+ Add</button>
      )}
    </div>
  );
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button onClick={() => onChange(!on)} className="flex items-center gap-2 text-left w-full">
      <div className={`w-8 h-4 rounded-full relative transition-colors shrink-0 ${on ? "bg-emerald-500" : "bg-gray-300"}`}>
        <div className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${on ? "translate-x-4" : "translate-x-0.5"}`} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-700">{label}</div>
        {hint && <div className="text-[10px] text-gray-400 mt-0.5">{hint}</div>}
      </div>
    </button>
  );
}

function Slider({ value, onChange, label, min = 0, max = 100, step = 5 }: { value: number; onChange: (v: number) => void; label: string; min?: number; max?: number; step?: number }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] text-gray-600">{label}</span>
        <span className="text-[11px] font-mono tabular-nums text-gray-800">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
        className="w-full accent-gray-900"
      />
    </div>
  );
}

/* ─── Component ──────────────────────────────────────────────────── */

export function DeskContacts() {
  useLocaleConfig(); // re-render the credit/consignment money cells when the locale picker flips
  const [section, setSection] = useState<Section>("carats");

  /* Feature toggles */
  const [multiPersonEnabled, setMultiPersonEnabled] = useState(true);

  /* Reliability weightings (suppliers) — sum should ≈ 100 */
  const [wResponse, setWResponse] = useState(20);
  const [wMedia, setWMedia] = useState(15);
  const [wStockAcc, setWStockAcc] = useState(20);
  const [wHold, setWHold] = useState(15);
  const [wMatch, setWMatch] = useState(15);
  const [wNegotiation, setWNegotiation] = useState(15);
  const totalW = wResponse + wMedia + wStockAcc + wHold + wMatch + wNegotiation;

  /* Credit defaults */
  const [defaultCredit, setDefaultCredit] = useState(25_000);
  const [defaultConsign, setDefaultConsign] = useState(50_000);
  const [defaultDownpayment, setDefaultDownpayment] = useState(50);
  const [kycExpiryWarnDays, setKycExpiryWarnDays] = useState(180);

  /* Section toggle */
  const Card = ({ children }: { children: React.ReactNode }) => (
    <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">{children}</div>
  );
  const H = ({ children }: { children: React.ReactNode }) => (
    <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">{children}</div>
  );

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Workspace defaults and value lists for the Contacts section. Per-contact config lives on each Contact's Compliance tab.
      </div>

      {/* Section scope toggle — matches the Contacts page pattern */}
      <div className="inline-flex rounded-md border border-gray-200 overflow-hidden text-[10px]">
        {(["carats", "jewels", "metals"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSection(s)}
            className={`px-2.5 py-1 font-medium border-l first:border-l-0 border-gray-200 ${section === s ? "bg-gray-900 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
          >
            {SECTION_LABEL[s]}
          </button>
        ))}
      </div>

      {/* TYPE catalogue editor — brief: contacts-types-and-tags.md §4.5 */}
      <Card>
        <H>Contact TYPE catalogue</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          The structured industry-identity catalogue. Powers the TYPE chip on every contact header + the Apple Contacts Department field. Single-pick per contact. Some TYPEs have a second-level sub (e.g. Dealer/Trader → Diamonds); flat TYPEs (Polisher, Lab, Lawyer) have no sub.
        </div>
        <ContactTypesEditor />
      </Card>

      {/* Person-role catalogue editor — brief: unknown-senders-cycle.md §3 */}
      <Card>
        <H>Person-role catalogue</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          What the <span className="font-medium text-gray-700">individual</span> does inside their company — Owner, Sales, Buying — Rough, Accounting. Separate from the TYPE above (what the <span className="font-medium text-gray-700">company</span> is). Each person gets one primary role plus optional extra hats, so invoices reach the accounting person and rough offers reach the rough buyer. Contacts confirm their own role on the check page.
        </div>
        <PersonRolesEditor />
      </Card>

      {/* Tag catalogue editor — brief: contacts-tags-structured-rebuild.md */}
      <Card>
        <H>Tag catalogue</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          The structured trade catalogue. <span className="font-medium text-gray-700">Trade</span> (Diamonds · Gems · Jewels · Metals) powers the Buying + Selling lanes; <span className="font-medium text-gray-700">Services</span> powers the Services lane. Structure is <span className="font-mono">Section → Key → Value</span>; only the leaves are selectable tags. Add sections/keys/values, rename labels, edit machine IDs, remove unused entries.
        </div>
        <CatalogueEditor />
      </Card>

      {/* Portal link templates editor — brief: contacts-engine-and-portal.md §4.7 */}
      <Card>
        <H>Portal link templates · WhatsApp message</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          The message copied to your clipboard when you click <span className="font-mono">Send update link</span> on a contact. Personalised at send time — variables substituted into <span className="font-mono">{`{firstName}`}</span>, <span className="font-mono">{`{senderName}`}</span>, <span className="font-mono">{`{entityName}`}</span>, <span className="font-mono">{`{link}`}</span>. Default template applies everywhere; per-entity overrides win when set.
        </div>
        <PortalTemplatesEditor />
      </Card>

      {/* Acquisition stages */}
      <Card>
        <H>Acquisition stages</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">Funnel pipeline labels. Shown in the Acquisition Journey progress bar on each contact.</div>
        <div className="flex items-center gap-1">
          {["New", "Researching", "Contacted", "Qualified", "Converted"].map((s, i, arr) => (
            <div key={s} className="flex items-center gap-1">
              <span className="px-2 py-1 text-[10px] rounded border border-gray-200 bg-white text-gray-700">{s}</span>
              {i < arr.length - 1 && <span className="text-gray-300">→</span>}
            </div>
          ))}
          <span className="text-gray-300 mx-1">|</span>
          <span className="px-2 py-1 text-[10px] rounded border border-gray-200 bg-gray-50 text-gray-500">Archived</span>
        </div>
      </Card>

      {/* Risk levels — full CRUD, localStorage-persisted, reset-to-seed */}
      <Card>
        <H>KYC Risk classes (Belgium / EU AML)</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Risk model per contact. Drives KYC refresh cadence and trading gates. Add, rename, re-describe, re-time, or remove classes; reset restores the 4-tier baseline.
        </div>
        <KycRiskClassesEditor />
      </Card>

      {/* KYC Document Types — full CRUD, localStorage-persisted, reset-to-seed */}
      <Card>
        <H>KYC document types</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">Catalogue of document types a contact can upload via the self-service portal. Add, rename, or remove; reset restores the baseline.</div>
        <KycDocTypesEditor />
      </Card>

      {/* Credit defaults */}
      <Card>
        <H>Credit / Consignment / Downpayment defaults</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Applied to new contacts on creation. Overridable per contact on their Compliance tab.
        </div>
        <div className="grid grid-cols-2 gap-3 pt-1">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-gray-500">Default credit limit</span>
              <span className="font-mono tabular-nums text-gray-800">{formatMoney(defaultCredit, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}</span>
            </div>
            <input type="range" min={0} max={500_000} step={5000} value={defaultCredit} onChange={(e) => setDefaultCredit(e.currentTarget.valueAsNumber)} className="w-full accent-gray-900" />
          </div>
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-gray-500">Default consignment limit</span>
              <span className="font-mono tabular-nums text-gray-800">{formatMoney(defaultConsign, "EUR", { decimals: 0, locale: readLocaleFromStorage() })}</span>
            </div>
            <input type="range" min={0} max={500_000} step={5000} value={defaultConsign} onChange={(e) => setDefaultConsign(e.currentTarget.valueAsNumber)} className="w-full accent-gray-900" />
          </div>
          <Slider value={defaultDownpayment} onChange={setDefaultDownpayment} label="Default downpayment %" min={0} max={100} step={5} />
          <Slider value={kycExpiryWarnDays} onChange={setKycExpiryWarnDays} label="KYC expiry warning (days before)" min={30} max={365} step={30} />
        </div>
        <div className="text-[10px] text-gray-400 pt-1">Downpayment is the Contact Default layer; per-deal overrides happen on the ticket; AI provides resale risk context. Brief §13.2.</div>
      </Card>

      {/* Apple Contacts sync — Phase D */}
      <Card>
        <H>Apple Contacts sync (CardDAV / iCloud)</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Connect, import, pause, and watch sync progress on the{" "}
          <span className="font-medium text-gray-700">Operations → Apple Contacts</span>{" "}
          tab — that&apos;s where the live connection and import live now. The field
          ownership below is how SPRKS maps your data to iCloud.
        </div>

        <div className="bg-gray-50 rounded-md p-3 mt-2 space-y-1 text-[11px]">
          <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Field ownership</div>
          <div className="flex justify-between"><span className="text-gray-500">firstName / phones / emails</span><span className="font-mono text-gray-700">2-way</span></div>
          <div className="flex justify-between"><span className="text-gray-500">lastName (computed display)</span><span className="font-mono text-gray-700">SPRKS → Apple</span></div>
          <div className="flex justify-between"><span className="text-gray-500">Department (TYPE)</span><span className="font-mono text-gray-700">SPRKS → Apple</span></div>
          <div className="flex justify-between"><span className="text-gray-500">Reliability / KYC / Tags / Notes</span><span className="font-mono text-gray-700">SPRKS only</span></div>
        </div>
      </Card>

      {/* Company entity toggle */}
      <Card>
        <H>Company entity (multi-person companies)</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Venus Jewel with Kavin, Dharmesh, and Mina becomes one Company with three Persons. Each Person has their own Reliability Score, conversation history, dealing patterns; the Company carries the legal entity, KYC-at-company-level, and rollup KPIs.
        </div>
        <Toggle on={multiPersonEnabled} onChange={setMultiPersonEnabled} label="Enable Company entity" hint="When on, the Company chip shows in the Contacts sticky header Row 2 and the Company drawer opens on click. When off, Contacts stay flat (person = record)." />
        <div className="text-[10px] text-gray-400">Brief §15.4 — multi-person companies match how diamond-trade desks actually work.</div>
      </Card>

      {/* Reliability Score weightings */}
      <Card>
        <H>Reliability Score — supplier metric weightings</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Each metric contributes to the 0–100 Reliability Score on the contact's Dash card (supplier verdict). Total should sum to 100. New contacts start at 50 (Unverified). Internal only — never shown to the contact.
        </div>
        <div className="grid grid-cols-2 gap-3 pt-1">
          <Slider value={wResponse} onChange={setWResponse} label="Response speed" />
          <Slider value={wMedia} onChange={setWMedia} label="Media fulfillment" />
          <Slider value={wStockAcc} onChange={setWStockAcc} label="Stock accuracy" />
          <Slider value={wHold} onChange={setWHold} label="Hold reliability" />
          <Slider value={wMatch} onChange={setWMatch} label="Stone matches description" />
          <Slider value={wNegotiation} onChange={setWNegotiation} label="Negotiation flexibility" />
        </div>
        <div className={`text-[10px] pt-1 ${totalW === 100 ? "text-emerald-600" : "text-amber-600"}`}>
          Weights sum: {totalW}/100 {totalW !== 100 && "— adjust to 100 for a normalized score"}
        </div>
      </Card>

      {/* Notifications — severity map */}
      <Card>
        <H>Notifications — severity map</H>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Which contact-level signals fire at which tone in the sticky-header notifications stack. Click-through targets are locked; only the tone is configurable here.
        </div>
        <div className="space-y-1.5">
          {[
            { label: "Custom alert (sc.alert)", tone: "red" },
            { label: "Overdue balance", tone: "red" },
            { label: "KYC expired", tone: "red" },
            { label: "KYC expiring within warning window", tone: "amber" },
            { label: "Risk R3 — EDD required", tone: "red" },
            { label: "Risk R4 — prohibited / sanctions", tone: "red" },
            { label: "Blocked / Do-not-deal", tone: "red" },
            { label: "VIP pending KYC ≥ L1", tone: "blue" },
          ].map((s) => {
            const tint = s.tone === "red" ? "text-red-700 bg-red-50 border-red-200" : s.tone === "amber" ? "text-amber-700 bg-amber-50 border-amber-200" : "text-blue-700 bg-blue-50 border-blue-200";
            return (
              <div key={s.label} className="flex items-center gap-3 py-1.5 border-b border-gray-50 text-[11px] last:border-b-0">
                <span className="text-gray-700 flex-1">{s.label}</span>
                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase tracking-wider ${tint}`}>{s.tone}</span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Pointer to related briefs */}
      <div className="bg-gray-50 rounded-md p-3 text-[10px] text-gray-500 leading-relaxed">
        Related briefs · <span className="font-medium text-gray-700">src/docs/briefs/contacts-declutter.md</span> (7-tab structure · Apple sync · Company entity) · <span className="font-medium text-gray-700">src/docs/briefs/contacts-types-and-tags.md</span> (TYPE chooser + Tag tree picker · Apple Department field).
      </div>
    </div>
  );
}

/* ─── Catalogue editors ──────────────────────────────────────────────
   Brief: contacts-types-and-tags.md §4.5. Both editors persist to
   localStorage via setContactTypes / setTagTree so edits survive
   reload. Reset button restores the seed baseline.
*/

function kebab(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/* Person-role catalogue — flat list (no subs). Same CRUD + persistence
   contract as ContactTypesEditor: edits land in the shared catalogue
   (localStorage cache + server row) and Reset restores the seed. */
function PersonRolesEditor() {
  const roles = usePersonRoles();

  function addRole() {
    promptDialog({
      title: "New person-role label?",
      onSubmit: (raw) => {
        const label = raw.trim();
        if (!label) return;
        const id = kebab(label);
        if (roles.some((r) => r.id === id)) {
          alertDialog({ title: "A role with that id already exists. Pick a different label." });
          return;
        }
        setPersonRoles([...roles, { id, label }]);
      },
    });
  }

  function renameRole(id: string) {
    const cur = roles.find((r) => r.id === id);
    if (!cur) return;
    promptDialog({
      title: "Rename person-role label?",
      defaultValue: cur.label,
      onSubmit: (raw) => {
        const next = raw.trim();
        if (!next || next === cur.label) return;
        setPersonRoles(roles.map((r) => (r.id === id ? { ...r, label: next } : r)));
      },
    });
  }

  function removeRole(id: string) {
    const cur = roles.find((r) => r.id === id);
    if (!cur) return;
    confirmDialog({
      title: `Delete role "${cur.label}"?`,
      body: "People currently set to it keep the stored value but show no role chip until you set a new one.",
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => setPersonRoles(roles.filter((r) => r.id !== id)),
    });
  }

  return (
    <div className="border border-gray-200 rounded-md overflow-hidden bg-white">
      <div className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
        <span className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
          Roles · {roles.length}
        </span>
        <button onClick={addRole} className="text-[10px] text-gray-600 hover:text-gray-900 font-medium">
          + Add
        </button>
      </div>
      <ul className="max-h-[280px] overflow-y-auto">
        {roles.length > 0 ? (
          roles.map((r) => (
            <li key={r.id}>
              <div className="group flex items-center px-3 py-1.5 text-[12px] hover:bg-gray-50">
                <span className="flex-1 truncate">{r.label}</span>
                <span className="text-[9px] text-gray-300 font-mono ml-2">{r.id}</span>
                <span className="opacity-0 group-hover:opacity-100 flex gap-1.5 ml-2 transition-opacity">
                  <button onClick={() => renameRole(r.id)} className="text-[10px] text-gray-500 hover:text-blue-600">✎</button>
                  <button onClick={() => removeRole(r.id)} className="text-[10px] text-red-400 hover:text-red-600">×</button>
                </span>
              </div>
            </li>
          ))
        ) : (
          <li className="px-3 py-3 text-[11px] text-gray-400 italic">
            No roles — add one, or reset to the standard list.
          </li>
        )}
      </ul>
      <div className="px-3 py-2 border-t border-gray-100 bg-gray-50 flex justify-end">
        <button
          onClick={() =>
            confirmDialog({
              title: "Reset person-roles to the standard list?",
              body: "Your added or renamed roles are discarded. Contacts keep whatever role is stored on them.",
              confirmLabel: "Reset",
              tone: "red",
              onConfirm: () => setPersonRoles([...SEED_PERSON_ROLES]),
            })
          }
          className="text-[10px] text-gray-500 hover:text-red-600 font-medium"
        >
          Reset to standard list
        </button>
      </div>
    </div>
  );
}

function ContactTypesEditor() {
  const types = useContactTypes();
  const [focusedId, setFocusedId] = useState<string>(types[0]?.id ?? "");
  const focused = types.find((t) => t.id === focusedId) ?? null;

  function addMain() {
    promptDialog({
      title: "New TYPE label?",
      onSubmit: (raw) => {
        const label = raw.trim();
        if (!label) return;
        const id = kebab(label);
        if (types.some((t) => t.id === id)) {
          alertDialog({ title: "A TYPE with that id already exists. Pick a different label." });
          return;
        }
        setContactTypes([...types, { id, label }]);
        setFocusedId(id);
      },
    });
  }

  function renameMain(id: string) {
    const cur = types.find((t) => t.id === id);
    if (!cur) return;
    promptDialog({
      title: "Rename TYPE label?",
      defaultValue: cur.label,
      onSubmit: (raw) => {
        const next = raw.trim();
        if (!next || next === cur.label) return;
        setContactTypes(types.map((t) => (t.id === id ? { ...t, label: next } : t)));
      },
    });
  }

  function removeMain(id: string) {
    const cur = types.find((t) => t.id === id);
    if (!cur) return;
    confirmDialog({
      title: `Delete TYPE "${cur.label}"?`,
      body: 'Contacts currently using it will fall back to "Set TYPE →".',
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => {
        const next = types.filter((t) => t.id !== id);
        setContactTypes(next);
        if (focusedId === id) setFocusedId(next[0]?.id ?? "");
      },
    });
  }

  function addSub() {
    if (!focused) return;
    promptDialog({
      title: `New sub for "${focused.label}"?`,
      onSubmit: (raw) => {
        const label = raw.trim();
        if (!label) return;
        const id = kebab(label);
        const subs = focused.subs ?? [];
        if (subs.some((s) => s.id === id)) {
          alertDialog({ title: "A sub with that id already exists." });
          return;
        }
        setContactTypes(
          types.map((t) => (t.id === focused.id ? { ...t, subs: [...subs, { id, label }] } : t)),
        );
      },
    });
  }

  function renameSub(subId: string) {
    if (!focused) return;
    const cur = focused.subs?.find((s) => s.id === subId);
    if (!cur) return;
    promptDialog({
      title: "Rename sub label?",
      defaultValue: cur.label,
      onSubmit: (raw) => {
        const next = raw.trim();
        if (!next || next === cur.label) return;
        setContactTypes(
          types.map((t) =>
            t.id === focused.id
              ? { ...t, subs: t.subs?.map((s) => (s.id === subId ? { ...s, label: next } : s)) }
              : t,
          ),
        );
      },
    });
  }

  function removeSub(subId: string) {
    if (!focused) return;
    const cur = focused.subs?.find((s) => s.id === subId);
    if (!cur) return;
    confirmDialog({
      title: `Delete sub "${cur.label}"?`,
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => {
        setContactTypes(
          types.map((t) =>
            t.id === focused.id ? { ...t, subs: t.subs?.filter((s) => s.id !== subId) } : t,
          ),
        );
      },
    });
  }

  return (
    <div className="border border-gray-200 rounded-md overflow-hidden bg-white">
      <div className="flex">
        {/* Mains */}
        <div className="w-1/2 border-r border-gray-200 flex flex-col">
          <div className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
            <span className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider">Mains · {types.length}</span>
            <button onClick={addMain} className="text-[10px] text-gray-600 hover:text-gray-900 font-medium">+ Add</button>
          </div>
          <ul className="max-h-[280px] overflow-y-auto">
            {types.map((t) => {
              const isFocused = t.id === focusedId;
              return (
                <li key={t.id}>
                  <div
                    className={`group flex items-center px-3 py-1.5 text-[12px] cursor-pointer ${
                      isFocused ? "bg-gray-50" : "hover:bg-gray-50"
                    }`}
                    onClick={() => setFocusedId(t.id)}
                  >
                    <span className="flex-1 truncate">{t.label}</span>
                    <span className="text-[9px] text-gray-300 font-mono ml-2">{t.id}</span>
                    {t.subs && <span className="text-[10px] text-gray-400 ml-2 tabular-nums">{t.subs.length}</span>}
                    <span className="opacity-0 group-hover:opacity-100 flex gap-1.5 ml-2 transition-opacity">
                      <button onClick={(e) => { e.stopPropagation(); renameMain(t.id); }} className="text-[10px] text-gray-500 hover:text-blue-600">✎</button>
                      <button onClick={(e) => { e.stopPropagation(); removeMain(t.id); }} className="text-[10px] text-red-400 hover:text-red-600">×</button>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        {/* Subs */}
        <div className="flex-1 flex flex-col">
          <div className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
            <span className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
              {focused ? `Subs of ${focused.label} · ${focused.subs?.length ?? 0}` : "Subs"}
            </span>
            <button onClick={addSub} disabled={!focused} className="text-[10px] text-gray-600 hover:text-gray-900 font-medium disabled:text-gray-300">+ Add sub</button>
          </div>
          <ul className="max-h-[280px] overflow-y-auto">
            {focused?.subs && focused.subs.length > 0 ? (
              focused.subs.map((s) => (
                <li key={s.id}>
                  <div className="group flex items-center px-3 py-1.5 text-[12px] hover:bg-gray-50">
                    <span className="flex-1 truncate">{s.label}</span>
                    <span className="text-[9px] text-gray-300 font-mono ml-2">{s.id}</span>
                    <span className="opacity-0 group-hover:opacity-100 flex gap-1.5 ml-2 transition-opacity">
                      <button onClick={() => renameSub(s.id)} className="text-[10px] text-gray-500 hover:text-blue-600">✎</button>
                      <button onClick={() => removeSub(s.id)} className="text-[10px] text-red-400 hover:text-red-600">×</button>
                    </span>
                  </div>
                </li>
              ))
            ) : (
              <li className="px-3 py-3 text-[11px] text-gray-400 italic">
                {focused ? "Flat TYPE — no second-level options." : "Pick a main."}
              </li>
            )}
          </ul>
        </div>
      </div>
      <div className="px-3 py-2 border-t border-gray-100 bg-gray-50 flex justify-end">
        <button
          onClick={() => confirmDialog({ title: "Reset TYPE catalogue to seed defaults?", confirmLabel: "Reset", onConfirm: () => resetTaxonomyToSeed() })}
          className="text-[10px] text-gray-400 hover:text-red-600"
        >
          Reset to seed
        </button>
      </div>
    </div>
  );
}

function CatalogueEditor() {
  const trade = useTradeCatalogue();
  const service = useServiceCatalogue();
  const [which, setWhich] = useState<"trade" | "service">("trade");
  const tree = which === "service" ? service : trade;
  const setTree = which === "service" ? setServiceCatalogue : setTradeCatalogue;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  function toggle(id: string) {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /* All mutations operate on a deep clone so React detects the change. */
  function applyChange(mutator: (next: TagTreeNode[]) => void) {
    const clone = JSON.parse(JSON.stringify(tree)) as TagTreeNode[];
    mutator(clone);
    setTree(clone);
  }

  function findNode(nodes: TagTreeNode[], id: string): TagTreeNode | null {
    for (const n of nodes) {
      if (n.id === id) return n;
      if (n.children?.length) {
        const f = findNode(n.children, id);
        if (f) return f;
      }
    }
    return null;
  }

  function findParent(nodes: TagTreeNode[], id: string, parent: TagTreeNode | null = null): TagTreeNode | null {
    for (const n of nodes) {
      if (n.id === id) return parent;
      if (n.children?.length) {
        const f = findParent(n.children, id, n);
        if (f !== null) return f;
      }
    }
    return null;
  }

  /* Lowercase, non-alphanumeric → underscore (a single id segment). */
  function slug(s: string): string {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  }

  function addBucket() {
    const topLabel = which === "service" ? "service group" : "section";
    promptDialog({
      title: `New ${topLabel} label (e.g. ${which === "service" ? "'Logistics'" : "'Watches'"})?`,
      onSubmit: (labelRaw) => {
        const label = labelRaw.trim();
        if (!label) return;
        const suggested = which === "service" ? `svc.${slug(label)}` : slug(label);
        promptDialog({
          title: "Machine ID?",
          defaultValue: suggested,
          onSubmit: (idRaw) => {
            const id = idRaw.trim();
            if (!id) return;
            if (tree.some((n) => n.id === id)) {
              alertDialog({ title: "A section with that id already exists." });
              return;
            }
            applyChange((next) => {
              next.push({ id, label, children: [] });
            });
            setExpanded((cur) => new Set([...cur, id]));
          },
        });
      },
    });
  }

  function addChild(parentId: string) {
    const parent = findNode(tree, parentId);
    if (!parent) return;
    /* Data-integrity gate (2026-05-28): if the parent is currently a
       selectable LEAF (no children), adding a child silently converts
       it into a group — and the leaf id becomes un-selectable in the
       picker for new contacts (existing contacts already tagged keep
       the id, but the chip resolves to the group path, not the old
       leaf label). Warn before doing this so the operator knows the
       consequence. Honest UX > silent data shift. */
    const wasLeaf = !parent.children || parent.children.length === 0;
    const proceed = () => {
      promptDialog({
        title: `New entry label under "${parent.label}"?`,
        onSubmit: (labelRaw) => {
          const label = labelRaw.trim();
          if (!label) return;
          const suggestedId = `${parentId}.${slug(label)}`;
          promptDialog({
            title: "Machine ID? (convention: sec.key.value)",
            defaultValue: suggestedId,
            onSubmit: (idRaw) => {
              const idInput = idRaw.trim();
              if (!idInput) return;
              applyChange((next) => {
                const p = findNode(next, parentId);
                if (!p) return;
                p.children = p.children ?? [];
                p.children.push({ id: idInput, label });
              });
              setExpanded((cur) => new Set([...cur, parentId]));
            },
          });
        },
      });
    };
    if (wasLeaf) {
      confirmDialog({
        title: `"${parent.label}" is currently a pickable tag. Adding a sub-value converts it into a group — existing contacts keep the tag but can't re-pick it as-is. Continue?`,
        tone: "amber",
        onConfirm: proceed,
      });
    } else {
      proceed();
    }
  }

  function renameNode(id: string) {
    const cur = findNode(tree, id);
    if (!cur) return;
    promptDialog({
      title: "Rename label?",
      defaultValue: cur.label,
      onSubmit: (raw) => {
        const next = raw.trim();
        if (!next || next === cur.label) return;
        applyChange((draft) => {
          const n = findNode(draft, id);
          if (n) n.label = next;
        });
      },
    });
  }

  function editId(id: string) {
    const cur = findNode(tree, id);
    if (!cur) return;
    promptDialog({
      title: "Edit machine ID?",
      body: "Existing contacts using the old ID will lose this tag.",
      defaultValue: cur.id,
      onSubmit: (raw) => {
        const next = raw.trim();
        if (!next || next === cur.id) return;
        applyChange((draft) => {
          const n = findNode(draft, id);
          if (n) n.id = next;
        });
      },
    });
  }

  function deleteNode(id: string) {
    const cur = findNode(tree, id);
    if (!cur) return;
    const childCount = cur.children?.length ?? 0;
    const msg = childCount > 0
      ? `Delete "${cur.label}" and its ${childCount} child${childCount === 1 ? "" : "ren"}?`
      : `Delete "${cur.label}"?`;
    confirmDialog({
      title: msg,
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => {
        applyChange((next) => {
          function rec(nodes: TagTreeNode[]): TagTreeNode[] {
            return nodes
              .filter((n) => n.id !== id)
              .map((n) => (n.children?.length ? { ...n, children: rec(n.children) } : n));
          }
          const filtered = rec(next);
          next.length = 0;
          next.push(...filtered);
        });
      },
    });
  }

  function renderNode(node: TagTreeNode, depth: number): React.ReactNode {
    const hasChildren = !!node.children?.length;
    const isExpanded = expanded.has(node.id);

    return (
      <li key={node.id}>
        <div
          className={`group flex items-center px-3 py-1 text-[12px] hover:bg-gray-50 ${depth === 0 ? "bg-gray-50/70 font-semibold" : ""}`}
          style={{ paddingLeft: 12 + depth * 16 }}
        >
          {hasChildren ? (
            <button onClick={() => toggle(node.id)} className="text-gray-400 hover:text-gray-700 w-4 text-[10px]">
              {isExpanded ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-4" />
          )}
          <span className="flex-1 truncate ml-1">{node.label}</span>
          {node.hint && <span className="text-[10px] text-gray-400 italic mr-2">· {node.hint}</span>}
          <span className="text-[9px] text-gray-300 font-mono mr-2">{node.id}</span>
          <span className="opacity-0 group-hover:opacity-100 flex gap-1.5 transition-opacity">
            <button onClick={() => addChild(node.id)} className="text-[10px] text-gray-500 hover:text-blue-600" title="Add child">+</button>
            <button onClick={() => renameNode(node.id)} className="text-[10px] text-gray-500 hover:text-blue-600" title="Rename label">✎</button>
            <button onClick={() => editId(node.id)} className="text-[10px] text-gray-500 hover:text-blue-600" title="Edit machine id">#</button>
            <button onClick={() => deleteNode(node.id)} className="text-[10px] text-red-400 hover:text-red-600" title="Delete">×</button>
          </span>
        </div>
        {hasChildren && isExpanded && (
          <ul>{node.children!.map((c) => renderNode(c, depth + 1))}</ul>
        )}
      </li>
    );
  }

  return (
    <div className="border border-gray-200 rounded-md overflow-hidden bg-white">
      <div className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-gray-200 overflow-hidden text-[10px]">
          {([
            { id: "trade", label: "Trade · Buys/Sells" },
            { id: "service", label: "Services" },
          ] as const).map((t) => (
            <button
              key={t.id}
              onClick={() => { setWhich(t.id); setExpanded(new Set()); }}
              className={`px-2.5 py-1 font-medium border-l first:border-l-0 border-gray-200 ${
                which === t.id ? "bg-gray-900 text-white" : "bg-white text-gray-600 hover:bg-gray-50"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
            {which === "service" ? "Groups" : "Sections"} · {tree.length}
          </span>
          <button onClick={addBucket} className="text-[10px] text-gray-600 hover:text-gray-900 font-medium">
            + Add {which === "service" ? "group" : "section"}
          </button>
        </div>
      </div>
      <ul className="max-h-[420px] overflow-y-auto py-1">
        {tree.map((b) => renderNode(b, 0))}
      </ul>
      <div className="px-3 py-2 border-t border-gray-100 bg-gray-50 flex justify-between items-center">
        <span className="text-[10px] text-gray-400 italic">
          Hover a row for actions. ID convention <span className="font-mono">sec.key.value</span> (e.g. <span className="font-mono">dia.size.cnt_150_169</span>); only leaves are selectable tags.
        </span>
        <button
          onClick={() => confirmDialog({ title: "Reset ALL contact taxonomy to seed defaults?", body: "TYPE + Trade + Services. Custom edits are lost.", confirmLabel: "Reset", tone: "red", onConfirm: () => resetTaxonomyToSeed() })}
          className="text-[10px] text-gray-400 hover:text-red-600"
        >
          Reset all to seed
        </button>
      </div>
    </div>
  );
}

/* ─── KYC catalogue editors ──────────────────────────────────────────
   Full CRUD over the workspace KYC lists (risk classes + document types),
   persisted to localStorage via setKycRiskClasses / setKycDocTypes so edits
   survive reload. Reset restores the per-list seed baseline. Same shape as the
   tag CatalogueEditor above. */

const RISK_TONE_CYCLE: KycRiskTone[] = ["green", "orange", "red", "gray"];
const RISK_TONE_SWATCH: Record<KycRiskTone, string> = {
  green: "bg-emerald-400",
  orange: "bg-amber-400",
  red: "bg-red-400",
  gray: "bg-gray-300",
};

function KycRiskClassesEditor() {
  const classes = useKycRiskClasses();

  function addClass() {
    promptDialog({
      title: "New risk class label? (e.g. R5)",
      onSubmit: (labelRaw) => {
        const label = labelRaw.trim();
        if (!label) return;
        const id = kebab(label);
        if (classes.some((c) => c.id === id)) {
          alertDialog({ title: "A class with that id already exists. Pick a different label." });
          return;
        }
        promptDialog({
          title: `Description for "${label}"?`,
          onSubmit: (descRaw) => {
            promptDialog({
              title: "Refresh cadence? (e.g. 12mo / N/A)",
              defaultValue: "12mo",
              onSubmit: (refreshRaw) => {
                setKycRiskClasses([
                  ...classes,
                  { id, label, description: descRaw.trim(), refresh: refreshRaw.trim() || "—", tone: "gray" },
                ]);
              },
            });
          },
        });
      },
    });
  }

  function patch(id: string, next: Partial<KycRiskClass>) {
    setKycRiskClasses(classes.map((c) => (c.id === id ? { ...c, ...next } : c)));
  }

  function renameLabel(c: KycRiskClass) {
    promptDialog({
      title: "Rename class label?",
      defaultValue: c.label,
      onSubmit: (raw) => { const next = raw.trim(); if (next && next !== c.label) patch(c.id, { label: next }); },
    });
  }
  function editDescription(c: KycRiskClass) {
    promptDialog({
      title: `Description for "${c.label}"?`,
      defaultValue: c.description,
      onSubmit: (raw) => patch(c.id, { description: raw.trim() }),
    });
  }
  function editRefresh(c: KycRiskClass) {
    promptDialog({
      title: `Refresh cadence for "${c.label}"?`,
      defaultValue: c.refresh,
      onSubmit: (raw) => patch(c.id, { refresh: raw.trim() || "—" }),
    });
  }
  function cycleTone(c: KycRiskClass) {
    const next = RISK_TONE_CYCLE[(RISK_TONE_CYCLE.indexOf(c.tone) + 1) % RISK_TONE_CYCLE.length];
    patch(c.id, { tone: next });
  }
  function removeClass(c: KycRiskClass) {
    confirmDialog({
      title: `Delete risk class "${c.label}"?`,
      body: "Contacts already set to this tier keep their stored value; it just leaves the picker.",
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => setKycRiskClasses(classes.filter((x) => x.id !== c.id)),
    });
  }

  return (
    <div className="border border-gray-200 rounded-md overflow-hidden bg-white">
      <div className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
        <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Classes · {classes.length}</span>
        <button onClick={addClass} className="text-[10px] text-gray-600 hover:text-gray-900 font-medium">+ Add class</button>
      </div>
      <ul className="divide-y divide-gray-50">
        {classes.map((c) => (
          <li key={c.id} className="group flex items-center gap-2 px-3 py-2">
            <button
              onClick={() => cycleTone(c)}
              className={`w-3 h-3 rounded-full shrink-0 ${RISK_TONE_SWATCH[c.tone]}`}
              title="Click to cycle the colour"
            />
            <button onClick={() => renameLabel(c)} className="text-[12px] font-semibold text-gray-800 hover:underline shrink-0" title="Rename">{c.label}</button>
            <button onClick={() => editRefresh(c)} className="text-[10px] text-gray-400 tabular-nums hover:text-gray-700 shrink-0" title="Edit refresh cadence">{c.refresh}</button>
            <button onClick={() => editDescription(c)} className="flex-1 text-left text-[10px] text-gray-600 leading-snug hover:text-gray-900 truncate" title="Edit description">{c.description || <span className="italic text-gray-300">Add a description…</span>}</button>
            <button onClick={() => removeClass(c)} className="opacity-0 group-hover:opacity-100 text-[11px] text-red-400 hover:text-red-600 shrink-0" title="Delete">×</button>
          </li>
        ))}
      </ul>
      <div className="px-3 py-2 border-t border-gray-100 bg-gray-50 flex justify-between items-center">
        <span className="text-[10px] text-gray-400 italic">Click the dot to recolour · label / cadence / description to edit · hover a row to delete.</span>
        <button
          onClick={() => confirmDialog({ title: "Reset risk classes to seed defaults?", confirmLabel: "Reset", tone: "red", onConfirm: () => setKycRiskClasses(SEED_KYC_RISK_CLASSES) })}
          className="text-[10px] text-gray-400 hover:text-red-600"
        >
          Reset to seed
        </button>
      </div>
    </div>
  );
}

function KycDocTypesEditor() {
  const docTypes = useKycDocTypes();

  function addType() {
    promptDialog({
      title: "New document type label?",
      onSubmit: (raw) => {
        const label = raw.trim();
        if (!label) return;
        const id = kebab(label);
        if (docTypes.some((d) => d.id === id)) {
          alertDialog({ title: "A document type with that id already exists." });
          return;
        }
        setKycDocTypes([...docTypes, { id, label }]);
      },
    });
  }

  function renameType(i: number) {
    const cur = docTypes[i];
    if (!cur) return;
    promptDialog({
      title: "Rename document type?",
      defaultValue: cur.label,
      onSubmit: (raw) => {
        const label = raw.trim();
        if (!label || label === cur.label) return;
        setKycDocTypes(docTypes.map((d, idx) => (idx === i ? { ...d, label } : d)));
      },
    });
  }

  function removeType(i: number) {
    const cur = docTypes[i];
    if (!cur) return;
    confirmDialog({
      title: `Delete document type "${cur.label}"?`,
      confirmLabel: "Delete",
      tone: "red",
      onConfirm: () => setKycDocTypes(docTypes.filter((_, idx) => idx !== i)),
    });
  }

  return (
    <div className="space-y-2">
      <ChipList
        items={docTypes.map((d) => d.label)}
        tone="gray"
        onAdd={addType}
        onRename={renameType}
        onRemove={removeType}
      />
      <div className="flex justify-between items-center pt-1">
        <span className="text-[10px] text-gray-400 italic">Click a chip to rename · hover for ×.</span>
        <button
          onClick={() => confirmDialog({ title: "Reset document types to seed defaults?", confirmLabel: "Reset", tone: "red", onConfirm: () => setKycDocTypes(SEED_KYC_DOC_TYPES) })}
          className="text-[10px] text-gray-400 hover:text-red-600"
        >
          Reset to seed
        </button>
      </div>
    </div>
  );
}

/* ─── Portal Templates Editor ───────────────────────────────────────
   Lets Ben edit the WhatsApp message body used when "Send update link"
   is clicked on a contact. Default + per-entity overrides. Live preview
   shows the substituted message with a sample contact name. */

const ENTITY_SCOPES: { id: PortalTemplate["scope"]; label: string }[] = [
  { id: "default", label: "Default (all entities)" },
  { id: "br", label: "SampleTradingCo" },
  { id: "oj", label: "SampleJewelryCo" },
  { id: "gd", label: "SampleRetailCo" },
  { id: "aa", label: "Antwerp Ateliers" },
  { id: "aj", label: "Ajediam" },
  { id: "hd", label: "Hartenstein" },
  { id: "au", label: "Auctions" },
  { id: "rg", label: "RealGems" },
  { id: "ad", label: "Antwerp Diamonds" },
  { id: "vh", label: "Vhey" },
];

function PortalTemplatesEditor() {
  const [scope, setScope] = useState<PortalTemplate["scope"]>("default");
  const currentBody = usePortalTemplate(scope);
  const [draft, setDraft] = useState<string>(currentBody);
  const [hasOverride, setHasOverride] = useState<Record<string, boolean>>({});

  /* Sync the draft when the scope changes or storage changes elsewhere. */
  useEffect(() => {
    setDraft(currentBody);
  }, [scope, currentBody]);

  /* Track which scopes carry explicit overrides — drives the ● dot
     on the rail buttons. Re-derive on store change. */
  useEffect(() => {
    function refresh() {
      const all = getAllPortalTemplates();
      const map: Record<string, boolean> = {};
      for (const t of all) map[t.scope] = true;
      setHasOverride(map);
    }
    refresh();
    window.addEventListener("sprks-portal-templates-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("sprks-portal-templates-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const dirty = draft !== currentBody;
  const previewLink = "https://dev.sprks.net/u/abc123def456";
  const previewEntityName =
    scope === "default"
      ? "SampleTradingCo"
      : ENTITY_SCOPES.find((s) => s.id === scope)?.label ?? "SampleTradingCo";
  const previewMessage = draft
    .replace(/\{firstName\}/g, "Kavin")
    .replace(/\{senderName\}/g, "Ben")
    .replace(/\{entityName\}/g, previewEntityName)
    .replace(/\{link\}/g, previewLink);

  return (
    <div className="space-y-3">
      {/* Scope chooser */}
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[10px] uppercase tracking-wide text-gray-400 font-semibold mr-1">
          Editing:
        </span>
        {ENTITY_SCOPES.map((s) => (
          <button
            key={s.id}
            onClick={() => setScope(s.id)}
            className={`text-[11px] px-2 py-0.5 rounded border font-medium transition-colors ${
              scope === s.id
                ? "bg-gray-900 text-white border-gray-900"
                : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
            }`}
            title={
              hasOverride[s.id]
                ? `Custom override set for ${s.label}`
                : `Falling back to default — pick to override`
            }
          >
            {s.label}
            {hasOverride[s.id] && s.id !== "default" && (
              <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
            )}
          </button>
        ))}
      </div>

      {/* Editor + live preview */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="portal-template-body"
            className="block text-[10px] uppercase tracking-wide text-gray-400 font-semibold mb-1"
          >
            Template body
          </label>
          <textarea
            id="portal-template-body"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={SEED_DEFAULT_TEMPLATE}
            rows={10}
            className="w-full text-[12px] border border-gray-200 rounded-md px-2 py-1.5 font-mono leading-snug resize-y"
          />
          <p className="text-[10px] text-gray-400 mt-1">
            Variables: <span className="font-mono">{`{firstName}`}</span> ·{" "}
            <span className="font-mono">{`{senderName}`}</span> ·{" "}
            <span className="font-mono">{`{entityName}`}</span> ·{" "}
            <span className="font-mono">{`{link}`}</span>
          </p>
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-wide text-gray-400 font-semibold mb-1">
            Preview (Kavin · {previewEntityName})
          </label>
          <div className="text-[12px] border border-gray-200 rounded-md px-3 py-2 bg-emerald-50/30 whitespace-pre-wrap leading-snug min-h-[200px]">
            {previewMessage}
          </div>
          <p className="text-[10px] text-gray-400 mt-1">
            This is what gets copied to your clipboard.
          </p>
        </div>
      </div>

      {/* Action row */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setPortalTemplate(scope, draft)}
            disabled={!dirty}
            className={`text-[11px] px-3 py-1 rounded-md border font-medium ${
              dirty
                ? "bg-gray-900 text-white border-gray-900 hover:bg-gray-800"
                : "bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed"
            }`}
          >
            {scope === "default"
              ? "Save default"
              : `Save override for ${ENTITY_SCOPES.find((s) => s.id === scope)?.label}`}
          </button>
          {scope !== "default" && hasOverride[scope] && (
            <button
              onClick={() => clearPortalTemplate(scope)}
              className="text-[11px] px-2 py-1 rounded-md border border-gray-200 text-gray-600 hover:bg-gray-50"
              title="Drop this entity's override and fall back to the default template"
            >
              Drop override
            </button>
          )}
          {dirty && (
            <button
              onClick={() => setDraft(currentBody)}
              className="text-[11px] px-2 py-1 rounded-md text-gray-500 hover:text-gray-800"
            >
              Discard
            </button>
          )}
        </div>
        <button
          onClick={() =>
            confirmDialog({
              title: "Reset all portal templates to seed defaults?",
              body: "Custom overrides will be lost.",
              confirmLabel: "Reset",
              tone: "red",
              onConfirm: () => {
                resetPortalTemplatesToSeed();
                setDraft(SEED_DEFAULT_TEMPLATE);
              },
            })
          }
          className="text-[10px] text-gray-400 hover:text-red-600"
        >
          Reset all to seed
        </button>
      </div>
    </div>
  );
}

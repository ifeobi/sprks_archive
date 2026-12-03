"use client";

/* ═══ CockpitChannels — CRUD for Breakdown rows ═══
   Drives the Cockpit Breakdown card. Each entity (BR/OJ/GD) owns a list
   of channels; this screen lets Ben add / rename / recolour / reorder /
   deactivate / delete / tune illustrative numbers. Changes flow through
   useChannels() → localStorage → Breakdown re-renders instantly. */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import { formatNumber, formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  useChannels,
  ENTITY_META,
  type Channel,
  type ChannelDraft,
  type ChannelKind,
  type EntityCode,
} from "@/data/channels";

const ENTITIES: EntityCode[] = ["br", "oj", "gd"];

const KIND_OPTIONS: { value: ChannelKind; label: string }[] = [
  { value: "direct",     label: "Direct (B2B / wholesale)" },
  { value: "storefront", label: "Storefront (.com)" },
  { value: "shop",       label: "Shop (physical)" },
  { value: "auctions",   label: "Auctions" },
  { value: "brand",      label: "Brand-direct" },
];

const KIND_CHIP: Record<ChannelKind, string> = {
  direct:     "direct",
  storefront: ".com",
  shop:       "shop",
  auctions:   "auctions",
  brand:      "brand",
};

function fmtK(k: number): string {
  if (!Number.isFinite(k)) return "—";
  const cfg = readLocaleFromStorage();
  const symAfter = cfg.preset === "european" || (cfg.preset === "custom" && cfg.custom?.currencyPosition === "after");
  const sym = "€";
  if (k >= 1000) {
    const num = formatNumber(k / 1000, { decimals: 1, locale: cfg });
    return symAfter ? `${num} M ${sym}` : `${sym}${num}M`;
  }
  if (k >= 1) {
    const num = formatNumber(k, { decimals: 1, locale: cfg }).replace(/[.,]0$/, "");
    return symAfter ? `${num} K ${sym}` : `${sym}${num}K`;
  }
  if (k > 0)     return formatMoney(Math.round(k * 1000), "EUR", { decimals: 0, locale: cfg });
  return formatMoney(0, "EUR", { decimals: 0, locale: cfg });
}

export function CockpitChannels() {
  useLocaleConfig(); // re-render the K/M money cells when the locale picker flips
  const toast = useToast();
  const { channels, addChannel, updateChannel, removeChannel, moveChannel, resetChannels } = useChannels();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingFor, setAddingFor] = useState<EntityCode | null>(null);

  return (
    <div className="space-y-5">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        The rows under each entity in Cockpit → Breakdown. Parent legal entities (BR / OJ / GD) are fixed —
        you can add, rename, recolour, reorder and delete the channels beneath them. Numbers are illustrative
        until documents.ts carries per-line channel attribution.
      </div>

      {ENTITIES.map((ent) => {
        const meta = ENTITY_META[ent];
        const rows = channels.filter((c) => c.entity === ent).sort((a, b) => a.order - b.order);
        const activeSum = rows.filter((c) => c.active).reduce((s, c) => s + c.mockSalesK, 0);
        const mismatch = Math.abs(activeSum - meta.targetSalesK) > 0.05;

        return (
          <div key={ent} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            {/* Entity header */}
            <div className="flex items-center gap-2 px-3 py-2 bg-gray-50 border-b border-gray-200">
              <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
              <span className="text-[12px] font-semibold text-gray-800">{meta.code}</span>
              <span className="text-[11px] text-gray-500">{meta.name}</span>
              <div className="flex-1" />
              <span
                className={`text-[10px] tabular-nums ${mismatch ? "text-amber-600" : "text-gray-400"}`}
                title={mismatch ? "Channel sum doesn't match the entity Sales MTD total shown on the Cockpit" : "Matches the entity Sales MTD"}
              >
                {fmtK(activeSum)} / {fmtK(meta.targetSalesK)}
                {mismatch ? " · mismatch" : ""}
              </span>
            </div>

            {/* Channel rows */}
            {rows.length === 0 && addingFor !== ent && (
              <div className="px-3 py-4 text-[11px] text-gray-400 text-center">No channels yet.</div>
            )}

            {rows.map((c, i) => (
              editingId === c.id ? (
                <ChannelForm
                  key={c.id}
                  initial={c}
                  onSave={(patch) => {
                    updateChannel(c.id, patch);
                    setEditingId(null);
                    toast.show(`Saved "${patch.code || c.code}"`);
                  }}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <ChannelRow
                  key={c.id}
                  channel={c}
                  canMoveUp={i > 0}
                  canMoveDown={i < rows.length - 1}
                  onEdit={() => setEditingId(c.id)}
                  onToggle={() => updateChannel(c.id, { active: !c.active })}
                  onDelete={() => {
                    confirmDialog({
                      title: `Delete channel "${c.code}"?`,
                      tone: "red",
                      confirmLabel: "Delete",
                      onConfirm: () => {
                        removeChannel(c.id);
                        toast.show(`Deleted "${c.code}"`);
                      },
                    });
                  }}
                  onMoveUp={() => moveChannel(c.id, -1)}
                  onMoveDown={() => moveChannel(c.id, 1)}
                />
              )
            ))}

            {/* Add-row form */}
            {addingFor === ent && (
              <ChannelForm
                initial={{ entity: ent, color: meta.color }}
                onSave={(draft) => {
                  addChannel(draft as ChannelDraft);
                  setAddingFor(null);
                  toast.show(`Added "${draft.code}"`);
                }}
                onCancel={() => setAddingFor(null)}
              />
            )}

            {/* Add button */}
            {addingFor !== ent && (
              <div className="px-3 py-1.5 border-t border-gray-100">
                <button
                  onClick={() => setAddingFor(ent)}
                  className="text-[11px] px-2 py-1 border border-gray-200 rounded text-gray-600 hover:bg-gray-50"
                >
                  + Add channel
                </button>
              </div>
            )}
          </div>
        );
      })}

      <div className="pt-3 border-t border-gray-100 flex items-center justify-between">
        <div className="text-[10px] text-gray-400">
          Changes sync to the Cockpit Breakdown instantly. Stored in your browser.
        </div>
        <button
          onClick={() => {
            confirmDialog({
              title: "Reset all channels to defaults?",
              body: "Your edits will be lost.",
              tone: "red",
              confirmLabel: "Reset",
              onConfirm: () => {
                resetChannels();
                toast.show("Channels reset to defaults");
              },
            });
          }}
          className="text-[11px] px-2 py-1 border border-gray-200 rounded text-gray-600 hover:bg-gray-50"
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
}

/* ─── Row display ─── */

function ChannelRow({
  channel, canMoveUp, canMoveDown,
  onEdit, onToggle, onDelete, onMoveUp, onMoveDown,
}: {
  channel: Channel;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  return (
    <div
      className={`group grid grid-cols-[10px_1fr_70px_50px_auto] gap-2 px-3 py-2 items-center border-t border-gray-50 text-[11px] hover:bg-gray-50/60 ${
        channel.active ? "" : "opacity-50"
      }`}
    >
      <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: channel.color }} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-gray-800 truncate">{channel.code}</span>
          <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1 py-0.5 rounded uppercase tracking-wide shrink-0">
            {KIND_CHIP[channel.kind]}
          </span>
        </div>
        <div className="text-[10px] text-gray-500 truncate">{channel.name}</div>
      </div>
      <span className="text-right tabular-nums text-gray-700">{fmtK(channel.mockSalesK)}</span>
      <span className="text-right tabular-nums text-gray-700">{channel.mockDeals || "—"}</span>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
        <IconBtn title="Move up"   disabled={!canMoveUp}   onClick={onMoveUp}>↑</IconBtn>
        <IconBtn title="Move down" disabled={!canMoveDown} onClick={onMoveDown}>↓</IconBtn>
        <IconBtn title={channel.active ? "Deactivate" : "Activate"} onClick={onToggle}>
          {channel.active ? "●" : "○"}
        </IconBtn>
        <IconBtn title="Edit"   onClick={onEdit}>✎</IconBtn>
        <IconBtn title="Delete" onClick={onDelete}>×</IconBtn>
      </div>
    </div>
  );
}

function IconBtn({
  children, onClick, title, disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title: string;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="w-6 h-6 flex items-center justify-center rounded border border-gray-200 text-[11px] text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-30 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

/* ─── Edit / Add form ─── */

type FormInitial = Partial<Channel> & { entity: EntityCode };

function ChannelForm({
  initial, onSave, onCancel,
}: {
  initial: FormInitial;
  onSave: (draft: ChannelDraft) => void;
  onCancel: () => void;
}) {
  const [code,        setCode]        = useState(initial.code ?? "");
  const [name,        setName]        = useState(initial.name ?? "");
  const [color,       setColor]       = useState(initial.color ?? ENTITY_META[initial.entity].color);
  const [kind,        setKind]        = useState<ChannelKind>(initial.kind ?? "direct");
  const [domain,      setDomain]      = useState(initial.domain ?? "");
  const [mockSalesK,  setMockSalesK]  = useState<number>(initial.mockSalesK ?? 0);
  const [mockDeals,   setMockDeals]   = useState<number>(initial.mockDeals ?? 0);
  const [active,      setActive]      = useState<boolean>(initial.active ?? true);

  const canSave = code.trim().length > 0 && name.trim().length > 0;

  const handleSave = () => {
    if (!canSave) return;
    onSave({
      entity: initial.entity,
      code: code.trim(),
      name: name.trim(),
      color,
      kind,
      domain: domain.trim() || undefined,
      mockSalesK: Number.isFinite(mockSalesK) ? mockSalesK : 0,
      mockDeals:  Number.isFinite(mockDeals)  ? mockDeals  : 0,
      active,
    });
  };

  return (
    <div className="border-t border-gray-200 bg-gray-50/80 px-3 py-3 space-y-2.5">
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Field label="Code (chip in breakdown)">
          <input
            value={code} onChange={(e) => setCode(e.target.value)}
            placeholder='e.g. "OJ direct" or "etsy.com"'
            className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white"
          />
        </Field>
        <Field label="Color">
          <input
            type="color" value={color} onChange={(e) => setColor(e.target.value)}
            className="w-10 h-7 border border-gray-200 rounded bg-white cursor-pointer"
          />
        </Field>
      </div>

      <Field label="Name (full description)">
        <input
          value={name} onChange={(e) => setName(e.target.value)}
          placeholder='e.g. "SampleJewelryCo B2B / wholesale"'
          className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white"
        />
      </Field>

      <div className="grid grid-cols-[1fr_80px_70px] gap-2">
        <Field label="Kind">
          <select
            value={kind} onChange={(e) => setKind(e.target.value as ChannelKind)}
            className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white"
          >
            {KIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Sales €K">
          <NumberField
            kind="money" min="0"
            value={mockSalesK} onChange={(n) => setMockSalesK(n ?? 0)}
            className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white tabular-nums"
          />
        </Field>
        <Field label="Inquiries">
          <NumberField
            kind="plain" min="0"
            value={mockDeals} onChange={(n) => setMockDeals(n ?? 0)}
            className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white tabular-nums"
          />
        </Field>
      </div>

      <Field label="Domain (optional — for storefronts)">
        <input
          value={domain} onChange={(e) => setDomain(e.target.value)}
          placeholder="e.g. onlyjewels.com"
          className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white"
        />
      </Field>

      <label className="flex items-center gap-2 text-[11px] text-gray-600 select-none cursor-pointer">
        <input
          type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)}
          className="cursor-pointer"
        />
        Active (shown in the Breakdown)
      </label>

      <div className="flex items-center gap-2 justify-end pt-1">
        <button
          onClick={onCancel}
          className="text-[11px] px-2.5 py-1 border border-gray-200 rounded text-gray-600 hover:bg-gray-100"
        >
          Cancel
        </button>
        <button
          onClick={handleSave}
          disabled={!canSave}
          className="text-[11px] px-2.5 py-1 rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Save
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[10px] text-gray-500 mb-0.5">{label}</span>
      {children}
    </label>
  );
}

"use client";

/* EditStationDrawer — full Add / Edit / Delete for a station.
 *
 * One drawer, four sections (scrolled, no internal tabs to keep the
 * form simple):
 *   - Identity        → ID, label, entity, stage
 *   - Location & status → location, mode, gate / external flags, notes
 *   - Paired hardware → reader, NFC reader, scale, default operator
 *   - Footer          → Save / Cancel / Delete
 *
 * Save persists to:
 *   - createStation (Add mode) — appends to localStorage `created` list
 *   - patchStation  (Edit mode) — diff vs seed, or whole-replace for created
 *   - deleteStation (Delete) — soft-delete for seeds, hard-delete for created
 *
 * Pattern lifted from EditPersonDrawer; tuned for station fields.
 *
 * See src/docs/briefs/operations-stations.md.
 */

import { useEffect, useState } from "react";
import {
  createStation,
  deleteStation,
  patchStation,
  stations as seedStations,
  type StationOverride,
} from "@/data/stations";
import { readers, scales } from "@/data/rfid";
import type {
  Station,
  StationRole,
  StationFeedbackMode,
} from "@/data/rfid";
import { useToast } from "@/ui/Toast";

const ENTITY_OPTIONS: Array<{ value: Station["entity"]; label: string }> = [
  { value: "BR", label: "BR — SampleTradingCo" },
  { value: "OJ", label: "OJ — SampleJewelryCo" },
  { value: "AA", label: "AA — Antwerp Ateliers" },
  { value: "AJ", label: "AJ — Ajediam" },
  { value: "GD", label: "GD — SampleRetailCo" },
];

const STAGE_OPTIONS: Array<{ value: Station["stage"]; label: string }> = [
  { value: "DSG", label: "Design" },
  { value: "PRT", label: "Print" },
  { value: "TRB", label: "Tree" },
  { value: "CAS", label: "Cast" },
  { value: "BNH", label: "Bench" },
  { value: "QC", label: "QC" },
  { value: "CARATS", label: "Carats" },
  { value: "SHOP", label: "Shop" },
  { value: "OFFICE", label: "Office" },
];

const MODE_OPTIONS: Array<{ value: Station["mode"]; label: string }> = [
  { value: "live", label: "Live (real reader)" },
  { value: "simulated", label: "Simulated (mock data)" },
  { value: "offline", label: "Offline / Parked" },
];

function emptyStation(): Station {
  return {
    id: "",
    label: "",
    stage: "CARATS",
    entity: "BR",
    location: "",
    readerId: null,
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: null,
    expectedDefaultOperator: undefined,
    role: "transactional",
    feedbackMode: "screen",
    notes: undefined,
  };
}

const ROLE_OPTIONS: Array<{ value: StationRole; label: string; hint: string }> = [
  {
    value: "transactional",
    label: "Transactional",
    hint: "Fires an event when an operator weighs / scans here. Almost every read point.",
  },
  {
    value: "continuous",
    label: "Continuous (safe)",
    hint: "Always reading its boxes — contents are live stock; safe-vs-SPRKS mismatch is an instant anomaly.",
  },
];

const FEEDBACK_OPTIONS: Array<{
  value: StationFeedbackMode;
  label: string;
  hint: string;
}> = [
  {
    value: "screen",
    label: "Screen",
    hint: "A screen at the point shows match / operator / pass-fail. Few, high-value points (BR diamond weigh).",
  },
  {
    value: "lights",
    label: "Lights + beep",
    hint: "Light + beep only. The atelier — too many points for a screen each.",
  },
  {
    value: "silent",
    label: "Silent (headless)",
    hint: "No feedback. The safe just reads; nobody stands at it.",
  },
];

export type EditStationMode =
  | { kind: "add" }
  | { kind: "edit"; station: Station };

type Props = {
  mode: EditStationMode;
  onClose: () => void;
};

export function EditStationDrawer({ mode, onClose }: Props) {
  const toast = useToast();
  const [draft, setDraft] = useState<Station>(emptyStation());
  const [confirmDelete, setConfirmDelete] = useState(false);

  /* Reset draft whenever the drawer opens / mode changes. */
  useEffect(() => {
    setConfirmDelete(false);
    if (mode.kind === "add") {
      setDraft(emptyStation());
    } else {
      setDraft({ ...mode.station });
    }
  }, [mode]);

  /* Esc closes (unless confirm-delete is open). */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (confirmDelete) setConfirmDelete(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDelete, onClose]);

  const isAdd = mode.kind === "add";

  /* UHF readers vs NFC readers — split for the dropdowns. */
  const uhfReaders = readers.filter((r) => r.bandwidth === "UHF");
  const nfcReaders = readers.filter((r) => r.bandwidth === "NFC");

  function handleSave() {
    const id = draft.id.trim();
    const label = draft.label.trim();
    const location = draft.location.trim();

    if (!id) {
      toast.show("Station ID is required.");
      return;
    }
    if (!label) {
      toast.show("Display label is required.");
      return;
    }
    if (!location) {
      toast.show("Location is required.");
      return;
    }

    if (isAdd) {
      try {
        createStation({ ...draft, id, label, location });
        toast.show(`Station ${id} added.`);
        onClose();
      } catch (err) {
        toast.show((err as Error).message);
      }
      return;
    }

    /* Edit mode — diff vs seed for seed stations, whole-replace for created. */
    const targetId = (mode as { kind: "edit"; station: Station }).station.id;
    const seed = seedStations.find((s) => s.id === targetId);
    const clean: Station = { ...draft, id: targetId, label, location };

    if (seed) {
      const patch: StationOverride = {};
      (Object.keys(clean) as Array<keyof Station>).forEach((k) => {
        if (k === "id") return;
        const v = clean[k];
        const sv = seed[k];
        if (v !== sv) {
          (patch as Record<string, unknown>)[k] = v;
        }
      });
      patchStation(targetId, patch);
    } else {
      /* Created station — overwrite. patchStation handles either path. */
      patchStation(targetId, { ...clean });
    }
    toast.show(`Station ${targetId} saved.`);
    onClose();
  }

  function handleDelete() {
    if (mode.kind !== "edit") return;
    const targetId = mode.station.id;
    deleteStation(targetId);
    toast.show(`Station ${targetId} removed.`);
    onClose();
  }

  return (
    <>
      {/* Scrim */}
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose} />

      {/* Drawer */}
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[440px] max-w-[95vw] bg-white border-l border-gray-200 shadow-xl z-50 flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div className="text-[14px] font-semibold text-gray-900">
            {isAdd
              ? "Add station"
              : `Edit ${mode.station.id}`}
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[18px] leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Body — scrollable */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* IDENTITY */}
          <Section title="Identity">
            <Field
              label="Station ID"
              hint={
                isAdd
                  ? "e.g. BR-VAULT-01, D5, P4. Physical sticker on the wall — choose a stable, short ID."
                  : "Locked — physical sticker on the wall."
              }
            >
              <input
                type="text"
                value={draft.id}
                disabled={!isAdd}
                onChange={(e) => setDraft((d) => ({ ...d, id: e.target.value.trim() }))}
                className={inputCls + (!isAdd ? " bg-gray-50 text-gray-500" : "")}
                placeholder="STATION-ID"
              />
            </Field>
            <Field label="Display label">
              <input
                type="text"
                value={draft.label}
                onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                className={inputCls}
                placeholder="e.g. Parcels Tag Reader"
              />
            </Field>
            <Field label="Entity">
              <select
                value={draft.entity}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, entity: e.target.value as Station["entity"] }))
                }
                className={inputCls}
              >
                {ENTITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Stage">
              <select
                value={draft.stage}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, stage: e.target.value as Station["stage"] }))
                }
                className={inputCls}
              >
                {STAGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </Section>

          {/* LOCATION & STATUS */}
          <Section title="Location & status">
            <Field label="Location" hint="city · building · floor · room/area">
              <input
                type="text"
                value={draft.location}
                onChange={(e) => setDraft((d) => ({ ...d, location: e.target.value }))}
                className={inputCls}
                placeholder="Antwerp · Hoveniersstraat 19 · 1st floor · SampleTradingCo"
              />
            </Field>
            <Field label="Mode">
              <select
                value={draft.mode}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, mode: e.target.value as Station["mode"] }))
                }
                className={inputCls}
              >
                {MODE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <ToggleRow
              label="Gate station"
              hint="True for W1 / W2 — the staircase boundary scanners."
              value={draft.isGate}
              onChange={(v) => setDraft((d) => ({ ...d, isGate: v }))}
            />
            <ToggleRow
              label="External (off-site)"
              hint="True for B3e / ST2e / ST3e — partner workshops."
              value={draft.isExternal}
              onChange={(v) => setDraft((d) => ({ ...d, isExternal: v }))}
            />
            <Field label="Notes">
              <textarea
                value={draft.notes ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    notes: e.target.value.trim() ? e.target.value : undefined,
                  }))
                }
                className={inputCls + " min-h-[60px] resize-y"}
                placeholder="Operating notes, calibration cadence, special instructions…"
              />
            </Field>
          </Section>

          {/* ROLE & FEEDBACK — RFID restructure 2026-05-18 */}
          <Section title="Role &amp; feedback">
            <Field
              label="Role"
              hint={
                ROLE_OPTIONS.find((o) => o.value === (draft.role ?? "transactional"))
                  ?.hint
              }
            >
              <select
                value={draft.role ?? "transactional"}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    role: e.target.value as StationRole,
                  }))
                }
                className={inputCls}
              >
                {ROLE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Feedback mode"
              hint={
                FEEDBACK_OPTIONS.find(
                  (o) => o.value === (draft.feedbackMode ?? "screen"),
                )?.hint
              }
            >
              <select
                value={draft.feedbackMode ?? "screen"}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    feedbackMode: e.target.value as StationFeedbackMode,
                  }))
                }
                className={inputCls}
              >
                {FEEDBACK_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </Section>

          {/* PAIRED HARDWARE */}
          <Section title="Paired hardware">
            <Field label="UHF reader">
              <select
                value={draft.readerId ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    readerId: e.target.value || null,
                  }))
                }
                className={inputCls}
              >
                <option value="">— none —</option>
                {uhfReaders.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.model}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="NFC reader (operator card spot)">
              <select
                value={draft.nfcReaderId ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    nfcReaderId: e.target.value || null,
                  }))
                }
                className={inputCls}
              >
                <option value="">— none —</option>
                {nfcReaders.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.model}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Scale">
              <select
                value={draft.scaleId ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    scaleId: e.target.value || null,
                  }))
                }
                className={inputCls}
              >
                <option value="">— none —</option>
                {scales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.model}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Default operator code"
              hint="2-letter ASSIGNEES code shown when this station has no recent NFC tap."
            >
              <input
                type="text"
                value={draft.expectedDefaultOperator ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    expectedDefaultOperator: e.target.value.trim() || undefined,
                  }))
                }
                className={inputCls}
                placeholder="e.g. DT, LA"
                maxLength={4}
              />
            </Field>
          </Section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between shrink-0 bg-gray-50">
          <div>
            {!isAdd && (
              <button
                onClick={() => setConfirmDelete(true)}
                className="px-2.5 py-1 text-[12px] text-red-700 hover:bg-red-50 rounded-md transition-colors"
              >
                Delete station
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 text-[12px] text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="px-3 py-1.5 text-[12px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md transition-colors"
            >
              {isAdd ? "Add station" : "Save"}
            </button>
          </div>
        </div>
      </div>

      {/* Confirm-delete modal */}
      {confirmDelete && mode.kind === "edit" && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-lg shadow-2xl border border-gray-200 max-w-sm w-full mx-4 p-5">
            <div className="text-[14px] font-semibold text-gray-900 mb-2">
              Delete station {mode.station.id}?
            </div>
            <div className="text-[12px] text-gray-600 leading-relaxed mb-4">
              {seedStations.some((s) => s.id === mode.station.id)
                ? `This is a seed station. It will be soft-deleted — historical scan events still resolve, but it disappears from the active fleet. Restore from the localStorage key 'sprks.stations.v1' if needed.`
                : `This station was created locally. Delete is permanent — no historical record will remain.`}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-1.5 text-[12px] text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                className="px-3 py-1.5 text-[12px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const inputCls =
  "w-full px-2.5 py-1.5 text-[12px] border border-gray-200 rounded-md bg-white focus:outline-none focus:ring-1 focus:ring-gray-400 focus:border-gray-400";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
        {title}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-[11px] font-medium text-gray-700 mb-1">{label}</div>
      {children}
      {hint && (
        <div className="text-[10px] text-gray-400 mt-0.5 leading-snug">{hint}</div>
      )}
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex-1 min-w-0">
        <div className="text-[11px] font-medium text-gray-700">{label}</div>
        {hint && (
          <div className="text-[10px] text-gray-400 mt-0.5 leading-snug">{hint}</div>
        )}
      </div>
      <button
        onClick={() => onChange(!value)}
        role="switch"
        aria-checked={value}
        className={
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors mt-0.5 " +
          (value ? "bg-gray-900" : "bg-gray-200")
        }
      >
        <span
          className={
            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform " +
            (value ? "translate-x-4" : "translate-x-0.5")
          }
        />
      </button>
    </div>
  );
}

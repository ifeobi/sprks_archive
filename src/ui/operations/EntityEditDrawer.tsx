"use client";

/* EntityEditDrawer — full Add / Edit / Delete for a legal entity.
 *
 * Form sections:
 *   - Identity (type, code, name, color, role, parentId for brands)
 *   - Legal (VAT number, registration number, jurisdiction, address, VAT rate)
 *   - Modules (carats / jewels / retail / ecommerce checkboxes)
 *   - Money (primary currency, bank accounts subform — add/remove)
 *   - Status (archived flag)
 *
 * Persists via createEntity / patchEntity / deleteEntity (same
 * localStorage override pattern as users / personas / stations / roles).
 *
 * Per the section build standard at .claude/SECTION-BUILD-STANDARD.md.
 */

import { useEffect, useState } from "react";
import {
  createEntity,
  deleteEntity,
  emptyEntity,
  patchEntity,
  defaultEntities as seedEntities,
  restoreEntity,
  ENTITY_COLOR_PALETTE,
  MODULE_DEFS,
  type BankAccount,
  type EntityConfig,
  type EntityModule,
  type EntityType,
} from "@/data/entity-config";
import {
  INTEGRATION_CATALOG,
  createConnection,
  deleteConnection,
  patchConnection,
  useEntityIntegrations,
  type IntegrationCatalogEntry,
  type IntegrationConnection,
} from "@/data/integrations";
import { useToast } from "@/ui/Toast";
import { useUndo, STALE_CREATE_UNDO_MS } from "@/ui/chrome/UndoStore";
import { confirmDialog } from "@/ui/confirm";
import { NumberField } from "@/ui/shared/NumberField";
import { EditChannelCredentialsDrawer } from "@/ui/operations/EditChannelCredentialsDrawer";

const TYPE_OPTIONS: Array<{ value: EntityType; label: string }> = [
  { value: "company", label: "Company (legal)" },
  { value: "brand", label: "Brand (under a company)" },
];

const CURRENCY_OPTIONS = ["EUR", "USD", "GBP", "CHF"];

function deriveEntityId(name: string, existingIds: Set<string>): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!existingIds.has(base) && base) return base;
  let i = 2;
  while (existingIds.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

export type EntityEditMode =
  | { kind: "add" }
  | { kind: "edit"; entity: EntityConfig };

type Props = {
  open: boolean;
  mode: EntityEditMode | null;
  allEntities: EntityConfig[];
  onClose: () => void;
};

export function EntityEditDrawer({ open, mode, allEntities, onClose }: Props) {
  const toast = useToast();
  const { pushUndo } = useUndo();
  const [draft, setDraft] = useState<EntityConfig>(emptyEntity());
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open || !mode) return;
    setConfirmDelete(false);
    if (mode.kind === "add") {
      setDraft(emptyEntity());
    } else {
      setDraft({
        ...mode.entity,
        modules: [...mode.entity.modules],
        bankAccounts: mode.entity.bankAccounts.map((b) => ({ ...b })),
      });
    }
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (confirmDelete) setConfirmDelete(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirmDelete, onClose]);

  if (!open || !mode) return null;
  const isAdd = mode.kind === "add";

  function toggleModule(m: EntityModule) {
    setDraft((d) => {
      const has = d.modules.includes(m);
      return {
        ...d,
        modules: has ? d.modules.filter((x) => x !== m) : [...d.modules, m],
      };
    });
  }

  function addBankAccount() {
    setDraft((d) => ({
      ...d,
      bankAccounts: [
        ...d.bankAccounts,
        { id: `ba-${Date.now().toString(36)}`, bankName: "", iban: "", bic: "", currency: (d.primaryCurrency ?? "EUR") as BankAccount["currency"], label: "" },
      ],
    }));
  }
  function updateBankAccount(idx: number, patch: Partial<BankAccount>) {
    setDraft((d) => ({
      ...d,
      bankAccounts: d.bankAccounts.map((b, i) =>
        i === idx ? { ...b, ...patch } : b,
      ),
    }));
  }
  function removeBankAccount(idx: number) {
    setDraft((d) => ({
      ...d,
      bankAccounts: d.bankAccounts.filter((_, i) => i !== idx),
    }));
  }

  function handleSave() {
    const name = draft.name.trim();
    const code = draft.code.trim();
    if (!name) {
      toast.show("Entity name is required.");
      return;
    }
    if (!code) {
      toast.show("Short code is required (e.g. BR, OJ, HD).");
      return;
    }

    /* Strip empty bank accounts. */
    const cleanBanks = draft.bankAccounts.filter(
      (b) => (b.iban?.trim() ?? "") || (b.label?.trim() ?? ""),
    );

    if (isAdd) {
      const allIds = new Set(seedEntities.map((e) => e.id));
      allEntities.forEach((e) => allIds.add(e.id));
      const id = draft.id.trim() || deriveEntityId(name, allIds);
      try {
        createEntity({
          ...draft,
          id,
          name,
          code: code.toUpperCase(),
          bankAccounts: cleanBanks,
        });
        toast.show(`Entity "${name}" added.`);
        onClose();
        /* Reversible create — Undo (⌘Z) removes the just-added entity and
           reports its own outcome (suppressToast). It refuses past a freshness
           window so a late ⌘Z can't silently wipe an entity that has since
           accumulated legal details, bank accounts, or integrations — the same
           stale-guard UNDO_STANDARD requires of every create-undo. */
        const createdAt = Date.now();
        pushUndo({
          id: `create-entity:${id}`,
          label: `add ${name}`,
          suppressToast: true,
          undo: () => {
            if (Date.now() - createdAt > STALE_CREATE_UNDO_MS) {
              toast.show(
                `${name} was added a while ago — nothing undone. Remove it from its card if you want it gone.`,
                "warn",
              );
              return;
            }
            deleteEntity(id);
            toast.show(`Undone — ${name} removed.`, "info");
          },
        });
      } catch (err) {
        toast.show((err as Error).message);
      }
      return;
    }

    const targetId = (mode as { kind: "edit"; entity: EntityConfig }).entity.id;
    patchEntity(targetId, {
      ...draft,
      name,
      code: code.toUpperCase(),
      bankAccounts: cleanBanks,
    });
    toast.show(`Entity "${name}" saved.`);
    onClose();
  }

  function handleDelete() {
    if (!mode || mode.kind !== "edit") return;
    const removed = mode.entity;
    deleteEntity(removed.id);
    toast.show(`Entity "${removed.name}" deleted.`);
    onClose();
    /* Reversible — Undo (⌘Z) restores the entity (and its bank accounts)
       exactly, and reports its own outcome (suppressToast). If the restore
       write throws, an honest failure message beats a blanket "Undone" over a
       restore that didn't land. */
    pushUndo({
      id: `delete-entity:${removed.id}`,
      label: `delete ${removed.name}`,
      suppressToast: true,
      /* Survives a page reload — after a refresh the journal rehydrates and
         restoreEntity replays from this payload (see undoPersistence.ts). */
      command: { kind: "restore-entity", payload: removed, at: Date.now() },
      undo: () => {
        try {
          restoreEntity(removed);
          toast.show(`Undone — ${removed.name} restored.`, "info");
        } catch {
          toast.show(
            `Couldn't undo — ${removed.name} wasn't restored. Re-add it from Entities.`,
            "error",
          );
        }
      },
    });
  }

  /* Brand parent options — only companies can be parents. */
  const companyOptions = allEntities.filter((e) => e.type === "company");

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose} />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[480px] max-w-[95vw] bg-white border-l border-gray-200 shadow-xl z-50 flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div className="text-[14px] font-semibold text-gray-900">
            {isAdd ? "Add legal entity" : `Edit ${mode.entity.name}`}
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[18px] leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* IDENTITY */}
          <Section title="Identity">
            <Field label="Type">
              <select
                value={draft.type}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    type: e.target.value as EntityType,
                    parentId: e.target.value === "company" ? undefined : d.parentId,
                  }))
                }
                className={inputCls}
              >
                {TYPE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            {draft.type === "brand" && (
              <Field label="Parent company">
                <select
                  value={draft.parentId ?? ""}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, parentId: e.target.value || undefined }))
                  }
                  className={inputCls}
                >
                  <option value="">— pick a parent company —</option>
                  {companyOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Short code (BR, OJ, HD…)">
              <input
                type="text"
                value={draft.code}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, code: e.target.value.toUpperCase() }))
                }
                className={inputCls + " uppercase"}
                placeholder="HD"
              />
            </Field>
            <Field label="Full name">
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                className={inputCls}
                placeholder="Hartenstein BV"
              />
            </Field>
            <Field label="Role description">
              <input
                type="text"
                value={draft.role}
                onChange={(e) => setDraft((d) => ({ ...d, role: e.target.value }))}
                className={inputCls}
                placeholder="e.g. High-end client care brand"
              />
            </Field>
            <Field label="Brand colour">
              <div className="flex flex-wrap gap-1.5">
                {ENTITY_COLOR_PALETTE.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, color: c.hex }))}
                    title={c.label}
                    className={
                      "w-7 h-7 rounded transition-all " +
                      (draft.color === c.hex
                        ? "ring-2 ring-offset-2 ring-gray-900"
                        : "hover:scale-110")
                    }
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </Field>
          </Section>

          {/* LEGAL */}
          {draft.type === "company" && (
            <Section title="Legal">
              <Field label="VAT number">
                <input
                  type="text"
                  value={draft.vatNumber ?? ""}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, vatNumber: e.target.value }))
                  }
                  className={inputCls + " font-mono"}
                  placeholder="BE0123456789"
                />
              </Field>
              <Field label="Registration number">
                <input
                  type="text"
                  value={draft.registrationNumber ?? ""}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, registrationNumber: e.target.value }))
                  }
                  className={inputCls + " font-mono"}
                />
              </Field>
              <Field label="Jurisdiction">
                <input
                  type="text"
                  value={draft.jurisdiction ?? ""}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, jurisdiction: e.target.value }))
                  }
                  className={inputCls}
                  placeholder="Belgium"
                />
              </Field>
              <Field label="Registered address">
                <textarea
                  value={draft.address ?? ""}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, address: e.target.value }))
                  }
                  rows={2}
                  className={inputCls + " resize-none leading-relaxed"}
                  placeholder="Street, postcode, city, country"
                />
              </Field>
              <Field label="VAT rate (%)">
                <NumberField
                  kind="percent"
                  value={draft.vatRate ?? 0}
                  onChange={(n) =>
                    setDraft((d) => ({ ...d, vatRate: n ?? 0 }))
                  }
                  className={inputCls + " font-mono"}
                />
              </Field>
            </Section>
          )}

          {/* MODULES */}
          <Section title="Modules">
            <div className="text-[10px] text-gray-400 mb-1">
              Which SPRKS modules does this entity operate?
            </div>
            <div className="space-y-1.5">
              {(Object.keys(MODULE_DEFS) as EntityModule[]).map((m) => {
                const def = MODULE_DEFS[m];
                const active = draft.modules.includes(m);
                return (
                  <label
                    key={m}
                    className="flex items-start gap-2 cursor-pointer p-2 rounded hover:bg-gray-50"
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleModule(m)}
                      className="mt-0.5"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[12px] font-medium text-gray-800">
                        {def.label}
                      </div>
                      <div className="text-[10px] text-gray-500 leading-relaxed">
                        {def.desc}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </Section>

          {/* MONEY */}
          <Section title="Money">
            <Field label="Primary currency">
              <select
                value={draft.primaryCurrency ?? "EUR"}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, primaryCurrency: e.target.value }))
                }
                className={inputCls}
              >
                {CURRENCY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="text-[10px] text-gray-500 uppercase tracking-wide">
                  Bank accounts ({draft.bankAccounts.length})
                </div>
                <button
                  type="button"
                  onClick={addBankAccount}
                  className="text-[11px] text-gray-600 hover:text-gray-900 hover:bg-gray-50 px-2 py-0.5 rounded"
                >
                  + Add account
                </button>
              </div>
              <div className="space-y-2">
                {draft.bankAccounts.map((b, i) => (
                  <div
                    key={i}
                    className="border border-gray-200 rounded-md p-2 bg-gray-50/50 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[10px] text-gray-400">
                      <span>Account {i + 1}</span>
                      <button
                        type="button"
                        onClick={() => removeBankAccount(i)}
                        className="px-1 text-red-600 hover:text-red-800"
                      >
                        ×
                      </button>
                    </div>
                    <input
                      type="text"
                      value={b.label ?? ""}
                      onChange={(e) =>
                        updateBankAccount(i, { label: e.target.value })
                      }
                      className={inputCls}
                      placeholder="Label (Main · ING)"
                    />
                    <input
                      type="text"
                      value={b.iban ?? ""}
                      onChange={(e) =>
                        updateBankAccount(i, { iban: e.target.value })
                      }
                      className={inputCls + " font-mono"}
                      placeholder="IBAN"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={b.bic ?? ""}
                        onChange={(e) =>
                          updateBankAccount(i, { bic: e.target.value })
                        }
                        className={inputCls + " font-mono"}
                        placeholder="BIC"
                      />
                      <select
                        value={b.currency ?? "EUR"}
                        onChange={(e) =>
                          updateBankAccount(i, { currency: e.target.value as BankAccount["currency"] })
                        }
                        className={inputCls}
                      >
                        {CURRENCY_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Section>

          {/* INTEGRATIONS — only in Edit mode (need a stable entity id
              to attach connection records to). For new entities, save
              first, then re-open the drawer to manage integrations. */}
          {!isAdd && (
            <EntityIntegrationsSection entityId={mode.entity.id} />
          )}

          {/* STATUS */}
          <Section title="Status">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-[12px] text-gray-700">Archived</div>
                <div className="text-[10px] text-gray-400">
                  Hide from active entity lists. Existing records keep their reference.
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDraft((d) => ({ ...d, isArchived: !d.isArchived }))
                }
                className={
                  "relative w-9 h-5 rounded-full transition-colors " +
                  (draft.isArchived ? "bg-amber-500" : "bg-gray-200")
                }
                role="switch"
                aria-checked={draft.isArchived}
              >
                <span
                  className={
                    "absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform " +
                    (draft.isArchived ? "translate-x-4" : "")
                  }
                />
              </button>
            </label>
          </Section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between shrink-0 bg-white">
          {!isAdd ? (
            <div>
              {confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleDelete}
                    className="px-3 py-1.5 text-[12px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors"
                  >
                    Confirm delete
                  </button>
                  <button
                    onClick={() => setConfirmDelete(false)}
                    className="px-2 py-1.5 text-[12px] text-gray-500 hover:text-gray-800"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="px-3 py-1.5 text-[12px] font-medium text-red-600 hover:bg-red-50 rounded-md transition-colors"
                >
                  Delete
                </button>
              )}
            </div>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 text-[12px] font-medium text-gray-700 hover:bg-gray-50 rounded-md transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-1.5 text-[12px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md transition-colors"
            >
              {isAdd ? "Add" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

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
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <div className="text-[11px] text-gray-500 mb-1">{label}</div>
      {children}
    </label>
  );
}

const inputCls =
  "w-full text-[12px] px-2.5 py-1.5 border border-gray-200 rounded-md focus:outline-none focus:border-gray-400 focus:ring-1 focus:ring-gray-400 bg-white text-gray-900";

/* ─── EntityIntegrationsSection ──────────────────────────────────────
   Per-entity integrations live here. Lists every per-entity catalog
   entry; each entry shows existing connection records for THIS entity
   plus an Add button. Connect/Disconnect/Rename/Delete works inline.
   Real credential fields wait for wave 2 (per the integrations brief
   §7) — for now connections store status + label + optional notes. */

function EntityIntegrationsSection({ entityId }: { entityId: string }) {
  const toast = useToast();
  const connections = useEntityIntegrations(entityId);
  const perEntityCatalog = INTEGRATION_CATALOG.filter(
    (c) => c.scope === "per-entity",
  );

  function handleAdd(entry: IntegrationCatalogEntry) {
    /* Banking starts in API mode — admin can switch to CSV / email
       parsing later. Most entities run on real-API banks first; SBI
       is the exception that flips to CSV. */
    const mode = entry.id === "banking" ? ("api" as const) : undefined;
    try {
      createConnection({
        catalogId: entry.id,
        entityId,
        label: entry.name,
        mode,
      });
      toast.show(`${entry.name}: connection added.`);
    } catch (err) {
      toast.show((err as Error).message);
    }
  }

  return (
    <Section title="Integrations">
      <div className="text-[10px] text-gray-400 mb-1 leading-relaxed">
        Per-entity integrations. Per the integrations brief, these live
        on the Entity record (not on Settings → Integrations, which is
        cross-entity only).
      </div>
      <div className="space-y-3">
        {perEntityCatalog.map((entry) => (
          <EntityIntegrationCard
            key={entry.id}
            entry={entry}
            connections={connections.filter((c) => c.catalogId === entry.id)}
            onAdd={() => handleAdd(entry)}
          />
        ))}
      </div>
    </Section>
  );
}

function EntityIntegrationCard({
  entry,
  connections,
  onAdd,
}: {
  entry: IntegrationCatalogEntry;
  connections: IntegrationConnection[];
  onAdd: () => void;
}) {
  /* Banking + Payment terminal naturally allow multiple connections
     (multiple banks / multiple terminals per entity). Other types are
     usually one-per-entity but we don't hard-block — admin can add
     multiples if their setup needs it. */
  const allowMultiple =
    entry.id === "banking" || entry.id === "payment-terminal";

  return (
    <div className="border border-gray-200 rounded-md p-3 bg-white">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-semibold text-gray-900">
            {entry.name}
          </div>
          <div className="text-[10px] text-gray-500 leading-relaxed mt-0.5">
            {entry.description}
          </div>
        </div>
        {(connections.length === 0 || allowMultiple) && (
          <button
            type="button"
            onClick={onAdd}
            className="shrink-0 px-2 py-0.5 text-[10px] font-medium text-gray-600 bg-gray-50 border border-gray-200 rounded hover:bg-gray-100 transition-colors"
          >
            + Add
          </button>
        )}
      </div>

      {connections.length === 0 ? (
        entry.waitingOn ? (
          <div className="mt-1.5 text-[9px] text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.5 rounded inline-block">
            waiting on: {entry.waitingOn}
          </div>
        ) : null
      ) : (
        <div className="mt-2 space-y-1">
          {connections.map((c) => (
            <EntityConnectionRow key={c.id} connection={c} />
          ))}
        </div>
      )}
    </div>
  );
}

function EntityConnectionRow({
  connection,
}: {
  connection: IntegrationConnection;
}) {
  const toast = useToast();
  const [credsOpen, setCredsOpen] = useState(false);
  const isConnected = connection.status === "connected";
  const isBanking = connection.catalogId === "banking";
  /* Channels with a real credential form (Email today; WhatsApp shows
     placeholder + Baileys-pairing copy). */
  const hasCredentialForm =
    connection.catalogId === "email" || connection.catalogId === "whatsapp";
  const hasCredentials =
    connection.credentials &&
    typeof connection.credentials === "object" &&
    Object.keys(connection.credentials).length > 0;

  function toggleConnect() {
    const next = isConnected ? "disconnected" : "connected";
    patchConnection(connection.id, {
      status: next,
      lastTestedAt: new Date().toISOString(),
    });
    toast.show(
      next === "connected"
        ? `${connection.label} connected (placeholder — real API wires up next pass).`
        : `${connection.label} disconnected.`,
    );
  }

  function changeMode(mode: "api" | "csv" | "email") {
    patchConnection(connection.id, { mode });
    toast.show(`${connection.label} mode → ${mode}.`);
  }

  function handleDelete() {
    confirmDialog({
      title: `Remove "${connection.label}"?`,
      body: "This can't be undone.",
      confirmLabel: "Remove",
      tone: "red",
      onConfirm: () => {
        deleteConnection(connection.id);
        toast.show(`Removed ${connection.label}.`);
      },
    });
  }

  return (
    <>
      <div className="flex items-center gap-2 py-1 px-1.5 bg-gray-50/60 rounded text-[10px]">
        <span
          className={
            "w-1.5 h-1.5 rounded-full shrink-0 " +
            (isConnected
              ? "bg-emerald-500"
              : connection.status === "needs_repair"
                ? "bg-red-500 animate-pulse"
                : connection.status === "error"
                  ? "bg-red-500"
                  : "bg-gray-300")
          }
        />
        <span className="flex-1 text-gray-800 truncate">{connection.label}</span>
        {hasCredentialForm && hasCredentials && (
          <span
            className="shrink-0 text-[9px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 py-0.5 rounded"
            title="Credentials saved"
          >
            creds
          </span>
        )}
        {isBanking && (
          <select
            value={connection.mode ?? "api"}
            onChange={(e) =>
              changeMode(e.target.value as "api" | "csv" | "email")
            }
            className="shrink-0 text-[10px] border border-gray-200 rounded bg-white px-1 py-0.5"
            aria-label="Banking mode"
          >
            <option value="api">API</option>
            <option value="csv">CSV</option>
            <option value="email">Email</option>
          </select>
        )}
        {hasCredentialForm && (
          <button
            type="button"
            onClick={() => setCredsOpen(true)}
            className="shrink-0 px-1.5 py-0.5 text-[9px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
          >
            Configure
          </button>
        )}
        <button
          type="button"
          onClick={toggleConnect}
          className={
            "shrink-0 px-1.5 py-0.5 text-[9px] font-medium rounded transition-colors " +
            (isConnected
              ? "text-gray-700 bg-white border border-gray-300 hover:bg-gray-50"
              : "text-white bg-gray-900 hover:bg-gray-800")
          }
        >
          {isConnected ? "Disconnect" : "Connect"}
        </button>
        <button
          type="button"
          onClick={handleDelete}
          className="shrink-0 px-1 text-[12px] leading-none text-gray-400 hover:text-red-600"
          title="Remove this connection"
          aria-label="Remove"
        >
          ×
        </button>
      </div>
      {hasCredentialForm && (
        <EditChannelCredentialsDrawer
          open={credsOpen}
          connection={connection}
          onClose={() => setCredsOpen(false)}
        />
      )}
    </>
  );
}

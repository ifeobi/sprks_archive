"use client";

/* ═══ Bank statement sources — admin allowlist of automated bank senders ═══

   Settings → Records → Bank statement sources.
   Spec: src/docs/briefs/email-first-bank-statement-import.md §5 + §2.

   Each row says "emails from THIS automated sender, for THIS entity,
   belong in the bank-import lane." The worker matches an inbound mail's
   sender against this list (case-insensitive) before it ever stages a
   statement — so a spoofed or human address can't inject entries.

   Full CRUD against the live `bank_statement_sources` table via
   bankStatementSourcesRepo. Entity scoping is enforced server-side by
   RLS (current_user_entities()); the form just offers the entities a
   bookkeeper can already see. Mirrors ChartOfAccountsTab. */

import { useMemo, useState } from "react";
import { useToast } from "@/ui/Toast";
import { useBankStatementSources } from "@/lib/supabase/useBankStatementSources";
import {
  createSource,
  updateSource,
  archiveSource,
  unarchiveSource,
  PASSWORD_KIND_LABELS,
  PASSWORD_KINDS_SELECTABLE,
  type BankStatementSource,
  type SourceEntity,
  type PdfPasswordKind,
} from "@/lib/supabase/bankStatementSourcesRepo";

const ENTITIES: { id: SourceEntity; label: string; dot: string }[] = [
  { id: "br", label: "SampleTradingCo", dot: "#10b981" },
  { id: "oj", label: "SampleJewelryCo", dot: "#3b82f6" },
  { id: "gd", label: "SampleRetailCo", dot: "#f97316" },
];

function EntityChip({ id }: { id: SourceEntity }) {
  const e = ENTITIES.find((x) => x.id === id);
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-gray-700 uppercase tabular-nums">
      <span className="w-2 h-2 rounded-full" style={{ background: e?.dot ?? "#9ca3af" }} />
      {id}
    </span>
  );
}

type FormState = {
  sender_address: string;
  entity: SourceEntity;
  label: string;
  pdf_password_kind: PdfPasswordKind;
  dob_iso: string;
  require_spf_dkim: boolean;
};

const BLANK_FORM: FormState = {
  sender_address: "",
  entity: "br",
  label: "",
  pdf_password_kind: "none",
  dob_iso: "",
  require_spf_dkim: true,
};

const inputCls =
  "w-full h-7 px-2 text-[12px] border border-gray-200 rounded-md focus:outline-none focus:border-gray-400 bg-white";

export function BankStatementSourcesTab() {
  const toast = useToast();
  const { sources, loading, source, refresh } = useBankStatementSources({ includeArchived: false });
  const [showArchived, setShowArchived] = useState(false);
  const archivedQuery = useBankStatementSources({ includeArchived: true });

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(BLANK_FORM);
  const [saving, setSaving] = useState(false);

  const visible = showArchived ? archivedQuery.sources : sources;
  const grouped = useMemo(() => {
    const map: Record<SourceEntity, BankStatementSource[]> = { br: [], oj: [], gd: [] };
    for (const s of visible) if (map[s.entity]) map[s.entity].push(s);
    return map;
  }, [visible]);

  const isStatic = form.pdf_password_kind === "static";
  const canSave =
    form.sender_address.trim().length > 0 &&
    !isStatic &&
    (form.pdf_password_kind !== "dob" || form.dob_iso.trim().length > 0);

  function openAdd() {
    setEditingId(null);
    setForm(BLANK_FORM);
    setShowForm(true);
  }

  function openEdit(s: BankStatementSource) {
    setEditingId(s.id);
    setForm({
      sender_address: s.sender_address,
      entity: s.entity,
      label: s.label ?? "",
      pdf_password_kind: s.pdf_password_kind,
      dob_iso: s.dob_iso ?? "",
      require_spf_dkim: s.require_spf_dkim,
    });
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setForm(BLANK_FORM);
  }

  async function handleSave() {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      const draft = {
        sender_address: form.sender_address,
        entity: form.entity,
        label: form.label,
        pdf_password_kind: form.pdf_password_kind,
        dob_iso: form.dob_iso,
        require_spf_dkim: form.require_spf_dkim,
      };
      if (editingId) {
        await updateSource(editingId, draft);
        toast.show("Source updated", "success");
      } else {
        await createSource(draft);
        toast.show("Source added", "success");
      }
      refresh();
      archivedQuery.refresh();
      closeForm();
    } catch (err) {
      console.error("[BankStatementSourcesTab] save failed:", err);
      toast.show("Save failed — see console", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(id: string) {
    try {
      await archiveSource(id);
      toast.show("Source archived", "success");
      refresh();
      archivedQuery.refresh();
    } catch (err) {
      console.error("[BankStatementSourcesTab] archive failed:", err);
      toast.show("Archive failed — see console", "error");
    }
  }

  async function handleUnarchive(id: string) {
    try {
      await unarchiveSource(id);
      toast.show("Source restored", "success");
      refresh();
      archivedQuery.refresh();
    } catch (err) {
      console.error("[BankStatementSourcesTab] unarchive failed:", err);
      toast.show("Restore failed — see console", "error");
    }
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header strip */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <div className="flex items-center gap-3">
          <h2 className="text-[13px] font-semibold text-gray-900">Bank statement sources</h2>
          <span className="text-[11px] text-gray-500 tabular-nums">
            {sources.length} active
            {showArchived ? ` · ${Math.max(archivedQuery.sources.length - sources.length, 0)} archived` : ""}
          </span>
          {source === "empty" && (
            <span className="text-[11px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
              Offline / unauth — sign in to load
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-[11px] text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-gray-300"
            />
            Show archived
          </label>
          <button
            type="button"
            onClick={openAdd}
            className="h-7 px-3 rounded-md text-[11px] font-medium bg-gray-900 text-white border border-gray-900 hover:bg-black"
          >
            + Add source
          </button>
        </div>
      </div>

      {/* Explainer */}
      <p className="px-4 py-2 text-[11px] text-gray-500 border-b border-gray-100 leading-relaxed">
        Emails from these automated senders enter the bank-import lane — the Bank ledger shows an amber "N statements" chip while a statement waits for review (or open it anytime via + Add → "Import a statement…").
        Human correspondence from the same bank stays in the Inbox. Match is case-insensitive on the sender address.
      </p>

      {/* Add / Edit form */}
      {showForm && (
        <div className="px-4 py-3 bg-blue-50/30 border-b border-blue-100">
          <div className="grid grid-cols-2 gap-3 max-w-3xl">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-gray-600">Sender address *</span>
              <input
                className={inputCls}
                placeholder="redacted@example.invalid"
                value={form.sender_address}
                onChange={(e) => setForm((f) => ({ ...f, sender_address: e.target.value }))}
                autoFocus
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-gray-600">Entity *</span>
              <select
                className={inputCls}
                value={form.entity}
                onChange={(e) => setForm((f) => ({ ...f, entity: e.target.value as SourceEntity }))}
              >
                {ENTITIES.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label} ({e.id.toUpperCase()})
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-gray-600">Label (optional)</span>
              <input
                className={inputCls}
                placeholder="SBI Antwerp — alerts"
                value={form.label}
                onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-gray-600">PDF password rule</span>
              <select
                className={inputCls}
                value={form.pdf_password_kind}
                onChange={(e) => setForm((f) => ({ ...f, pdf_password_kind: e.target.value as PdfPasswordKind }))}
              >
                {PASSWORD_KINDS_SELECTABLE.map((k) => (
                  <option key={k} value={k}>
                    {PASSWORD_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            {form.pdf_password_kind === "dob" && (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-gray-600">Date of birth *</span>
                <input
                  type="date"
                  className={inputCls}
                  value={form.dob_iso}
                  onChange={(e) => setForm((f) => ({ ...f, dob_iso: e.target.value }))}
                />
              </label>
            )}
          </div>

          {isStatic && (
            <p className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5 max-w-3xl">
              Static passwords are stored encrypted by the worker (server-side key) — they can't be set from this
              form yet. Pick another rule, or add this source once the worker password endpoint ships.
            </p>
          )}

          <label className="flex items-center gap-1.5 mt-3 text-[11px] text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.require_spf_dkim}
              onChange={(e) => setForm((f) => ({ ...f, require_spf_dkim: e.target.checked }))}
              className="rounded border-gray-300"
            />
            Require verified sender (SPF/DKIM pass) before trusting a statement
          </label>

          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              disabled={!canSave || saving}
              onClick={handleSave}
              className="h-7 px-3 rounded-md text-[11px] font-medium bg-gray-900 text-white border border-gray-900 hover:bg-black disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : editingId ? "Save changes" : "Add source"}
            </button>
            <button
              type="button"
              onClick={closeForm}
              className="h-7 px-3 rounded-md text-[11px] font-medium bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex-1 flex items-center justify-center text-[12px] text-gray-500">
          Loading sources…
        </div>
      )}

      {/* List */}
      {!loading && (
        <div className="flex-1 overflow-y-auto">
          {visible.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-[12px] text-gray-500">
                {source === "empty"
                  ? "Sign in to manage bank statement sources."
                  : "No bank senders on the allowlist yet."}
              </p>
              {source !== "empty" && (
                <p className="mt-1 text-[11px] text-gray-400">
                  Add SBI / KBC / BNP automated addresses so their statements land in the import queue.
                </p>
              )}
            </div>
          ) : (
            ENTITIES.map((e) => {
              const list = grouped[e.id];
              if (list.length === 0) return null;
              return (
                <section key={e.id} className="border-b border-gray-100">
                  <header className="sticky top-0 z-10 bg-white border-b border-gray-100 px-4 py-2 flex items-center gap-2">
                    <EntityChip id={e.id} />
                    <h3 className="text-[12px] font-medium text-gray-900">{e.label}</h3>
                    <span className="text-[11px] text-gray-500 tabular-nums">{list.length}</span>
                  </header>
                  <table className="w-full text-[12px]">
                    <thead className="text-[11px] text-gray-500 bg-gray-50/50">
                      <tr>
                        <th className="text-left font-normal px-4 py-1.5 w-[260px]">Sender</th>
                        <th className="text-left font-normal px-3 py-1.5">Label</th>
                        <th className="text-left font-normal px-3 py-1.5 w-[150px]">Password rule</th>
                        <th className="text-left font-normal px-3 py-1.5 w-[110px]">Verified sender</th>
                        <th className="text-right font-normal px-3 py-1.5 w-[140px]">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((s) => (
                        <tr
                          key={s.id}
                          className={`border-t border-gray-50 hover:bg-gray-50/60 ${s.archived_at ? "opacity-50" : ""}`}
                        >
                          <td className="px-4 py-2 font-mono text-[11px] text-gray-900 break-all">{s.sender_address}</td>
                          <td className="px-3 py-2 text-gray-700">{s.label || <span className="text-gray-400">—</span>}</td>
                          <td className="px-3 py-2 text-gray-600 text-[11px]">{PASSWORD_KIND_LABELS[s.pdf_password_kind]}</td>
                          <td className="px-3 py-2">
                            {s.require_spf_dkim ? (
                              <span className="text-[10px] px-2 py-0.5 rounded border text-emerald-700 bg-emerald-50 border-emerald-200">
                                Required
                              </span>
                            ) : (
                              <span className="text-[10px] px-2 py-0.5 rounded border text-gray-500 bg-gray-50 border-gray-200">
                                Off
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {s.archived_at ? (
                              <button
                                type="button"
                                onClick={() => handleUnarchive(s.id)}
                                className="text-[11px] text-emerald-700 hover:text-emerald-800"
                              >
                                Restore
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEdit(s)}
                                  className="text-[11px] text-gray-600 hover:text-gray-900 mr-3"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleArchive(s.id)}
                                  className="text-[11px] text-gray-500 hover:text-rose-700"
                                >
                                  Archive
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

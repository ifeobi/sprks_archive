"use client";

/* RapnetLoginDrawer — add or edit a Rapnet login.
 *
 * Fields:
 *   - Nickname            (label on the row, e.g. "BR main")
 *   - Owner entity        (entity short code that owns this credential)
 *   - Applies-to entities (multi-select: which entities push through this
 *                          credential — supports "one global login for
 *                          all entities" + "one credential per entity"
 *                          under one shape)
 *   - Client ID
 *   - Client secret       (masked once saved; "Update secret" sub-link
 *                          to replace)
 *   - Default member comment  (optional, appended on every push)
 *
 * Actions:
 *   - Test connection     (POSTs to /api/rapnet/test-connection — must
 *                          pass before Save is enabled for new rows)
 *   - Save
 *   - Delete (edit mode only)
 *
 * Persists via upsertRapnetConnection → integration_connections table.
 */

import { useEffect, useMemo, useState } from "react";
import { confirmDialog } from "@/ui/confirm";
import { defaultEntities } from "@/data/entity-config";
import {
  newRapnetConnectionId,
  upsertRapnetConnection,
  deleteRapnetConnection,
  type RapnetConnection,
} from "@/lib/supabase/rapnetRepo";
import { useToast } from "@/ui/Toast";

const inputCls =
  "w-full px-2 py-1.5 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-gray-400 text-gray-900";

type Props = {
  open: boolean;
  connection: RapnetConnection | null; /* null = add mode */
  onClose: () => void;
};

type DraftState = {
  label: string;
  ownerEntity: string;
  appliesToEntities: string[];
  clientId: string;
  clientSecret: string;
  /** "Update secret" toggle — when true, user is replacing an existing
   *  saved secret. Default false in edit mode so we don't accidentally
   *  blank out a working secret. */
  updateSecret: boolean;
  defaultMemberComment: string;
  defaultAvailability: string;
  defaultCountry: string;
  defaultTreatment: string;
};

function emptyDraft(): DraftState {
  return {
    label: "",
    ownerEntity: "br",
    appliesToEntities: [],
    clientId: "",
    clientSecret: "",
    updateSecret: true,
    defaultMemberComment: "",
    defaultAvailability: "G",
    defaultCountry: "",
    defaultTreatment: "N",
  };
}

function draftFromConnection(c: RapnetConnection): DraftState {
  return {
    label: c.label,
    ownerEntity: c.ownerEntity ?? "br",
    appliesToEntities: c.appliesToEntities,
    clientId: c.credentials.clientId ?? "",
    clientSecret: "",
    updateSecret: false,
    defaultMemberComment: c.defaultMemberComment ?? "",
    defaultAvailability: c.defaultAvailability ?? "G",
    defaultCountry: c.defaultCountry ?? "",
    defaultTreatment: c.defaultTreatment ?? "N",
  };
}

export function RapnetLoginDrawer({ open, connection, onClose }: Props) {
  const toast = useToast();
  const isEdit = !!connection;
  const [draft, setDraft] = useState<DraftState>(() =>
    connection ? draftFromConnection(connection) : emptyDraft(),
  );
  const [testStatus, setTestStatus] = useState<
    "idle" | "testing" | "ok" | "error"
  >(connection?.lastTestStatus ?? "idle");
  const [testError, setTestError] = useState<string | undefined>(
    connection?.lastTestError,
  );
  const [saving, setSaving] = useState(false);

  /* Reset when the drawer opens with different connection. */
  useEffect(() => {
    if (!open) return;
    if (connection) {
      setDraft(draftFromConnection(connection));
      setTestStatus(connection.lastTestStatus ?? "idle");
      setTestError(connection.lastTestError);
    } else {
      setDraft(emptyDraft());
      setTestStatus("idle");
      setTestError(undefined);
    }
  }, [open, connection]);

  /* Entities the operator can pick from. Companies + brands all qualify
     since each may host its own Rapnet relationship. */
  const entityOptions = useMemo(
    () =>
      defaultEntities
        .filter((e) => !e.isArchived)
        .map((e) => ({ id: e.id, code: e.code, name: e.name, color: e.color })),
    [],
  );

  const canTest = draft.clientId.trim().length > 0 && draft.clientSecret.trim().length > 0;
  const canSave =
    draft.label.trim().length > 0 &&
    draft.ownerEntity.trim().length > 0 &&
    /* New rows: require a successful test before save. Edits: allow save without re-test. */
    (isEdit || testStatus === "ok");

  async function handleTest() {
    if (!canTest) return;
    setTestStatus("testing");
    setTestError(undefined);
    try {
      const res = await fetch("/api/rapnet/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: draft.clientId.trim(),
          clientSecret: draft.clientSecret.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (res.ok && json.ok) {
        setTestStatus("ok");
        setTestError(undefined);
        toast.show("Rapnet credentials look good.");
      } else {
        setTestStatus("error");
        setTestError(json.error ?? `Test failed (${res.status})`);
      }
    } catch (err) {
      setTestStatus("error");
      setTestError(err instanceof Error ? err.message : "Unknown error");
    }
  }

  async function handleSave() {
    if (!canSave) return;
    setSaving(true);
    try {
      const id = connection?.id ?? newRapnetConnectionId();
      const payload = {
        id,
        label: draft.label.trim(),
        ownerEntity: draft.ownerEntity.toLowerCase(),
        appliesToEntities: draft.appliesToEntities.map((e) => e.toLowerCase()),
        lastTestStatus: testStatus === "ok" ? ("ok" as const) : connection?.lastTestStatus,
        lastTestError: testStatus === "ok" ? undefined : connection?.lastTestError,
        lastTestedAt: testStatus === "ok" ? new Date().toISOString() : connection?.lastTestedAt ?? null,
        clientIdLast4: draft.clientId.trim().slice(-4) || connection?.clientIdLast4,
        defaultMemberComment: draft.defaultMemberComment.trim() || undefined,
        defaultAvailability: draft.defaultAvailability.trim() || undefined,
        defaultCountry: draft.defaultCountry.trim() || undefined,
        defaultTreatment: draft.defaultTreatment.trim() || undefined,
        status: (testStatus === "ok" ? "connected" : "disconnected") as
          | "connected"
          | "disconnected",
        credentials: {
          clientId: draft.clientId.trim(),
          /* Only write the secret if the user explicitly entered one in
             this session — otherwise leave it untouched server-side. */
          ...(draft.updateSecret && draft.clientSecret.trim()
            ? { clientSecret: draft.clientSecret.trim() }
            : {}),
        },
      };
      /* Edits without a fresh secret: read-modify-write to preserve the
         saved one — we can't tell from the client what the secret was. */
      if (isEdit && !(draft.updateSecret && draft.clientSecret.trim())) {
        payload.credentials.clientSecret = connection?.credentials.clientSecret;
      }
      await upsertRapnetConnection(payload);
      toast.show(
        isEdit ? `Saved "${draft.label}".` : `Added Rapnet login "${draft.label}".`,
      );
      onClose();
    } catch (err) {
      console.error("[RapnetLoginDrawer] save failed:", err);
      toast.show("Save failed — see console.");
    } finally {
      setSaving(false);
    }
  }

  function handleDelete() {
    if (!connection) return;
    confirmDialog({
      title: `Delete Rapnet login "${connection.label}"?`,
      body: "Stones using this credential will stop pushing on the next sync.",
      tone: "red",
      confirmLabel: "Delete",
      onConfirm: async () => {
        try {
          await deleteRapnetConnection(connection.id);
          toast.show(`Deleted "${connection.label}".`);
          onClose();
        } catch (err) {
          console.error("[RapnetLoginDrawer] delete failed:", err);
          toast.show("Delete failed — see console.");
        }
      },
    });
  }

  function toggleAppliesEntity(code: string) {
    const lower = code.toLowerCase();
    setDraft((d) => ({
      ...d,
      appliesToEntities: d.appliesToEntities.includes(lower)
        ? d.appliesToEntities.filter((e) => e !== lower)
        : [...d.appliesToEntities, lower],
    }));
    /* Selecting an applies-to entity should not invalidate the test
       status — credentials haven't changed. */
  }

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose} />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[440px] max-w-[95vw] bg-white border-l border-gray-200 shadow-xl z-50 flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div>
            <div className="text-[14px] font-semibold text-gray-900">
              {isEdit ? "Edit Rapnet login" : "Add Rapnet login"}
            </div>
            <div className="text-[10px] text-gray-500 mt-0.5">
              {isEdit
                ? "Update credentials, label, or which entities push through this login."
                : "Store one Rapnet account that one or more entities can push through."}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[16px] leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <Field label="Nickname">
            <input
              type="text"
              value={draft.label}
              onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
              className={inputCls}
              placeholder='e.g. "BR main" or "OJ Belgium"'
            />
          </Field>

          <Field
            label="Owner entity"
            hint="The legal entity this credential belongs to."
          >
            <select
              value={draft.ownerEntity}
              onChange={(e) =>
                setDraft((d) => ({ ...d, ownerEntity: e.target.value }))
              }
              className={inputCls}
            >
              {entityOptions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.code} — {e.name}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="Pushes for entities"
            hint="Tick every entity whose stones should push through this credential. One global login → tick all. One per entity → tick only one."
          >
            <div className="flex flex-wrap gap-1.5">
              {entityOptions.map((e) => {
                const lower = e.id.toLowerCase();
                const on = draft.appliesToEntities.includes(lower);
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => toggleAppliesEntity(e.id)}
                    className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                      on
                        ? "bg-gray-900 text-white border-gray-900"
                        : "bg-white text-gray-700 border-gray-200 hover:border-gray-400"
                    }`}
                    title={e.name}
                  >
                    {e.code}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label="Client ID">
            <input
              type="text"
              value={draft.clientId}
              onChange={(e) => {
                setDraft((d) => ({ ...d, clientId: e.target.value }));
                setTestStatus("idle");
              }}
              className={`${inputCls} font-mono`}
              placeholder="Your Rapnet API client ID"
              autoComplete="off"
            />
          </Field>

          <Field
            label="Client secret"
            hint={
              isEdit && !draft.updateSecret
                ? "Saved — leave blank to keep current. Tick \"Replace secret\" below to overwrite."
                : "Stored encrypted in the integration_connections.credentials JSONB column."
            }
          >
            {isEdit && !draft.updateSecret ? (
              <button
                type="button"
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    updateSecret: true,
                    clientSecret: "",
                  }))
                }
                className="px-2 py-1.5 text-[11px] border border-gray-200 rounded bg-gray-50 text-gray-600 hover:bg-gray-100"
              >
                Replace secret
              </button>
            ) : (
              <input
                type="password"
                value={draft.clientSecret}
                onChange={(e) => {
                  setDraft((d) => ({ ...d, clientSecret: e.target.value }));
                  setTestStatus("idle");
                }}
                className={`${inputCls} font-mono`}
                placeholder={
                  isEdit
                    ? "Enter new secret to replace the saved one"
                    : "Your Rapnet API client secret"
                }
                autoComplete="off"
              />
            )}
          </Field>

          <Field
            label="Default member comment"
            hint="Optional. Appended to the Comments column on every stone pushed through this login (e.g. contact phone, broker hint)."
          >
            <input
              type="text"
              value={draft.defaultMemberComment}
              onChange={(e) =>
                setDraft((d) => ({ ...d, defaultMemberComment: e.target.value }))
              }
              className={inputCls}
              placeholder='e.g. "redacted@example.invalid · WhatsApp +32..."'
            />
          </Field>

          <div className="border-t border-gray-100 pt-4 -mt-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
              Defaults pushed to Rapnet
            </div>
            <div className="space-y-3">
              <Field
                label="Availability"
                hint="Rapnet Availability column. G = Guaranteed, M = Memo, H = Hold, N = Not Available."
              >
                <select
                  value={draft.defaultAvailability}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      defaultAvailability: e.target.value,
                    }))
                  }
                  className={inputCls}
                >
                  <option value="G">G — Guaranteed</option>
                  <option value="M">M — Memo</option>
                  <option value="H">H — Hold</option>
                  <option value="N">N — Not Available</option>
                </select>
              </Field>
              <Field
                label="Country"
                hint="Default location shown to buyers on Rapnet. Falls back to the entity's jurisdiction (BR/OJ → Belgium, GD → France) when blank."
              >
                <input
                  type="text"
                  value={draft.defaultCountry}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, defaultCountry: e.target.value }))
                  }
                  className={inputCls}
                  placeholder='e.g. "Belgium"'
                />
              </Field>
              <Field
                label="Treatment"
                hint="Rapnet Treatment column. N = Untreated. Override per-stone when applicable."
              >
                <input
                  type="text"
                  value={draft.defaultTreatment}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, defaultTreatment: e.target.value }))
                  }
                  className={inputCls}
                  placeholder="N"
                />
              </Field>
            </div>
          </div>

          {/* Test connection panel */}
          <div className="border border-gray-200 rounded p-3 bg-gray-50/50">
            <div className="flex items-center justify-between gap-3 mb-2">
              <div>
                <div className="text-[12px] font-medium text-gray-800">
                  Test connection
                </div>
                <div className="text-[10px] text-gray-500 mt-0.5">
                  Verifies the credentials against Rapaport's OAuth.
                </div>
              </div>
              <button
                type="button"
                onClick={handleTest}
                disabled={!canTest || testStatus === "testing"}
                className="shrink-0 px-3 py-1 text-[11px] font-medium border border-gray-300 rounded bg-white hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {testStatus === "testing" ? "Testing…" : "Test"}
              </button>
            </div>
            {testStatus === "ok" && (
              <div className="text-[11px] text-emerald-700 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Connected successfully.
              </div>
            )}
            {testStatus === "error" && (
              <div className="text-[11px] text-red-700 leading-relaxed">
                <div className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                  Failed.
                </div>
                {testError && (
                  <div className="mt-1 px-2 py-1 bg-red-50 border border-red-200 rounded font-mono text-[10px] break-all">
                    {testError}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 flex items-center justify-between gap-2 shrink-0 bg-gray-50">
          {isEdit ? (
            <button
              type="button"
              onClick={handleDelete}
              className="px-3 py-1.5 text-[11px] text-red-700 hover:bg-red-50 rounded"
            >
              Delete login
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-[11px] text-gray-600 hover:bg-gray-100 rounded"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave || saving}
              className="px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded disabled:opacity-50 disabled:cursor-not-allowed"
              title={
                !isEdit && testStatus !== "ok"
                  ? "Test the connection before saving"
                  : undefined
              }
            >
              {saving ? "Saving…" : isEdit ? "Save changes" : "Add login"}
            </button>
          </div>
        </div>
      </div>
    </>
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
        <div className="text-[10px] text-gray-500 mt-1 leading-relaxed">
          {hint}
        </div>
      )}
    </div>
  );
}

"use client";

/* ContactMethodsEditor — edit an operator's labelled phones + emails with a
 * default (everyday) and an optional emergency-backup per kind.
 *
 * Controlled: parent owns the ContactMethod[] and passes value + onChange.
 * Used by the canonical team editor (Operations EditPersonDrawer). On save the
 * parent runs normalizeContactMethods +
 * deriveContactMirrors (src/data/users.ts) so the flat email / whatsappNumber
 * primaries stay in sync. This edits CONTACT info only — the auth login email
 * is a separate field in the drawer's Login section, never a contact method. */

import { type ContactMethod, isValidContactMethod } from "@/data/users";

let seq = 0;
function newId(kind: ContactMethod["kind"]): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return `cm-${kind}-${crypto.randomUUID()}`;
  } catch {
    /* fall through */
  }
  seq += 1;
  return `cm-${kind}-${seq}`;
}

export function ContactMethodsEditor({
  value,
  onChange,
}: {
  value: ContactMethod[];
  onChange: (next: ContactMethod[]) => void;
}) {
  function update(id: string, patch: Partial<ContactMethod>) {
    onChange(value.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }
  function remove(id: string) {
    onChange(value.filter((m) => m.id !== id));
  }
  function add(kind: ContactMethod["kind"]) {
    const firstOfKind = value.filter((m) => m.kind === kind).length === 0;
    onChange([
      ...value,
      {
        id: newId(kind),
        kind,
        label: kind === "phone" ? "Mobile" : "Email",
        value: "",
        isDefault: firstOfKind,
      },
    ]);
  }
  function setDefault(kind: ContactMethod["kind"], id: string) {
    onChange(
      value.map((m) =>
        m.kind === kind
          ? { ...m, isDefault: m.id === id, isBackup: m.id === id ? false : m.isBackup }
          : m,
      ),
    );
  }
  function toggleBackup(kind: ContactMethod["kind"], id: string) {
    onChange(
      value.map((m) =>
        m.kind === kind
          ? { ...m, isBackup: m.id === id ? !m.isBackup : false }
          : m,
      ),
    );
  }

  return (
    <div className="space-y-4">
      <Group
        kind="phone"
        title="Phone numbers"
        addLabel="+ Add number"
        placeholder="+32 470 12 34 56"
        rows={value.filter((m) => m.kind === "phone")}
        onAdd={() => add("phone")}
        onUpdate={update}
        onRemove={remove}
        onDefault={(id) => setDefault("phone", id)}
        onBackup={(id) => toggleBackup("phone", id)}
      />
      <Group
        kind="email"
        title="Email addresses"
        addLabel="+ Add email"
        placeholder="redacted@example.invalid"
        rows={value.filter((m) => m.kind === "email")}
        onAdd={() => add("email")}
        onUpdate={update}
        onRemove={remove}
        onDefault={(id) => setDefault("email", id)}
        onBackup={(id) => toggleBackup("email", id)}
      />
    </div>
  );
}

function Group({
  kind,
  title,
  addLabel,
  placeholder,
  rows,
  onAdd,
  onUpdate,
  onRemove,
  onDefault,
  onBackup,
}: {
  kind: ContactMethod["kind"];
  title: string;
  addLabel: string;
  placeholder: string;
  rows: ContactMethod[];
  onAdd: () => void;
  onUpdate: (id: string, patch: Partial<ContactMethod>) => void;
  onRemove: (id: string) => void;
  onDefault: (id: string) => void;
  onBackup: (id: string) => void;
}) {
  return (
    <div>
      <div className="text-[11px] text-gray-500 mb-1.5">{title}</div>
      {rows.length === 0 && (
        <div className="text-[11px] text-gray-400 mb-1.5">None yet.</div>
      )}
      <div className="space-y-2">
        {rows.map((m) => {
          const ok = isValidContactMethod(m);
          return (
            <div
              key={m.id}
              className="border border-gray-200 rounded-md p-2 space-y-1.5 bg-white"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={m.label}
                  onChange={(e) => onUpdate(m.id, { label: e.target.value })}
                  className="w-20 shrink-0 text-[11px] px-2 py-1 border border-gray-200 rounded bg-white text-gray-700 focus:outline-none focus:border-gray-400"
                  placeholder="Label"
                  aria-label="Label"
                />
                <input
                  type={kind === "phone" ? "tel" : "email"}
                  inputMode={kind === "phone" ? "tel" : "email"}
                  value={m.value}
                  onChange={(e) => onUpdate(m.id, { value: e.target.value })}
                  className={
                    "flex-1 min-w-0 text-[12px] px-2 py-1 border rounded bg-white text-gray-900 focus:outline-none " +
                    (ok ? "border-gray-200 focus:border-gray-400" : "border-red-300 focus:border-red-400")
                  }
                  placeholder={placeholder}
                  aria-label={kind === "phone" ? "Phone number" : "Email address"}
                />
                <button
                  type="button"
                  onClick={() => onRemove(m.id)}
                  className="shrink-0 w-6 h-6 flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 rounded"
                  aria-label="Remove"
                  title="Remove"
                >
                  ×
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <FlagButton
                  active={!!m.isDefault}
                  onClick={() => onDefault(m.id)}
                  activeCls="bg-emerald-100 text-emerald-700 border-emerald-300"
                  label="Default"
                />
                <FlagButton
                  active={!!m.isBackup}
                  onClick={() => onBackup(m.id)}
                  activeCls="bg-amber-100 text-amber-700 border-amber-300"
                  label="Backup"
                />
                {!ok && (
                  <span className="text-[10px] text-red-600 ml-auto">
                    {kind === "phone"
                      ? 'Start with “+” and country code'
                      : "Enter a valid email"}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onAdd}
        className="mt-1.5 text-[11px] font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-50 px-2 py-1 rounded transition-colors"
      >
        {addLabel}
      </button>
    </div>
  );
}

function FlagButton({
  active,
  onClick,
  activeCls,
  label,
}: {
  active: boolean;
  onClick: () => void;
  activeCls: string;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        "text-[10px] font-semibold uppercase tracking-wide px-1.5 py-[2px] rounded border transition-colors " +
        (active
          ? activeCls
          : "bg-white text-gray-400 border-gray-200 hover:border-gray-300")
      }
    >
      {label}
    </button>
  );
}

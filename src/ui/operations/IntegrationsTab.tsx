"use client";

/* Integrations tab — global integrations only.
 *
 * Per the §20 amendment + integrations brief: per-entity integrations
 * (Email / WhatsApp / Diamond Office / Banking / Accounting / Payment
 * terminal) live ON the Entity record (EntityEditDrawer Integrations
 * section). This tab keeps only what's truly cross-entity:
 *
 *   Internal tools          → Slack
 *   Marketplace             → Rapnet (push only)
 *   Intelligence            → DMDX (the big aggregator)
 *   AI providers            → Anthropic, OpenAI
 *
 * Each catalog entry can have multiple Connection records (e.g. an AI
 * provider gets separate Prod + Dev keys). Records persist in
 * localStorage with full CRUD per the section build standard.
 *
 * See src/docs/briefs/integrations.md §4 + §7.
 */

import { useState } from "react";
import {
  INTEGRATION_CATALOG,
  createConnection,
  deleteConnection,
  patchConnection,
  useGlobalIntegrations,
  type IntegrationCatalogEntry,
  type IntegrationCategory,
  type IntegrationConnection,
} from "@/data/integrations";
import { useToast } from "@/ui/Toast";
import { ConnectionDot } from "@/ui/shared/ConnectionDot";
import { confirmDialog } from "@/ui/confirm";
import { RapnetCard } from "./integrations/RapnetCard";
import { AppleAccountCard } from "./integrations/AppleAccountCard";
import { GoogleDriveCard } from "./integrations/GoogleDriveCard";

const CATEGORY_LABEL: Record<IntegrationCategory, string> = {
  messaging: "Messaging",
  logistics: "Logistics",
  marketplace: "Marketplace",
  intelligence: "Intelligence + verification",
  money: "Money",
  "internal-tools": "Internal tools",
  "ai-provider": "AI providers",
  storage: "Storage + files",
};

/* The order categories appear on the page (matches the brief §4). */
const CATEGORY_ORDER: IntegrationCategory[] = [
  "internal-tools",
  "storage",
  "marketplace",
  "intelligence",
  "ai-provider",
];

export function IntegrationsTab({ onOpenContacts }: { onOpenContacts?: () => void } = {}) {
  const toast = useToast();
  const connections = useGlobalIntegrations();

  /* Catalog entries that show up here (global scope only). */
  const globalCatalog = INTEGRATION_CATALOG.filter((c) => c.scope === "global");

  /* Group by category, in display order. */
  const byCategory = new Map<IntegrationCategory, IntegrationCatalogEntry[]>();
  globalCatalog.forEach((c) => {
    const list = byCategory.get(c.category) ?? [];
    list.push(c);
    byCategory.set(c.category, list);
  });

  const totalConnected = connections.filter(
    (c) => c.status === "connected",
  ).length;

  function handleAdd(entry: IntegrationCatalogEntry) {
    /* Create a draft connection. Default label = catalog name; user
       can rename inline. AI providers default to "Production" since
       that's the most common first key. */
    const defaultLabel =
      entry.category === "ai-provider"
        ? `${entry.name} — Production`
        : entry.name;
    try {
      createConnection({
        catalogId: entry.id,
        entityId: null,
        label: defaultLabel,
      });
      toast.show(`${entry.name}: connection added (configure credentials).`);
    } catch (err) {
      toast.show((err as Error).message);
    }
  }

  return (
    <div className="px-6 py-6 max-w-6xl">
      <div className="flex items-end justify-between mb-3">
        <div className="text-[12px] text-gray-500 leading-relaxed max-w-2xl">
          Cross-entity integrations — used across all entities. For
          per-entity integrations (Email / WhatsApp / Diamond Office /
          Banking / Accounting / Worldline), open an entity in{" "}
          <span className="text-gray-700 font-medium">Settings → Entities</span>{" "}
          and find its Integrations section. Email + WhatsApp can also be
          wired one-click from the Inbox empty state.
        </div>
        <div className="shrink-0 ml-4 text-[11px] text-gray-400 tabular-nums">
          {totalConnected} connected
        </div>
      </div>

      <div className="mb-5 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
        <strong>Honest disclosure.</strong> Rapnet is wired end-to-end (real
        OAuth, push to the marketplace, status tracking per stone). The other
        cards here — Slack, DMDX, AI keys — are still stubs that only flip a
        status label, no real credential storage yet. Email + WhatsApp wire
        through their own flows (Inbox → Add account) which DO work end-to-end.
      </div>

      <div className="space-y-6">
        {CATEGORY_ORDER.map((cat) => {
          const list = byCategory.get(cat);
          if (!list || list.length === 0) return null;
          return (
            <div key={cat}>
              <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
                {CATEGORY_LABEL[cat]}
              </div>
              <div className="space-y-3">
                {list.map((entry) =>
                  entry.id === "rapnet" ? (
                    <RapnetCard key={entry.id} />
                  ) : entry.id === "apple-calendar" ? (
                    <AppleAccountCard key={entry.id} onOpenContacts={onOpenContacts} />
                  ) : entry.id === "google-drive" ? (
                    <GoogleDriveCard key={entry.id} />
                  ) : (
                    <CatalogCard
                      key={entry.id}
                      entry={entry}
                      connections={connections.filter(
                        (c) => c.catalogId === entry.id,
                      )}
                      onAdd={() => handleAdd(entry)}
                    />
                  ),
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CatalogCard({
  entry,
  connections,
  onAdd,
}: {
  entry: IntegrationCatalogEntry;
  connections: IntegrationConnection[];
  onAdd: () => void;
}) {
  /* AI providers naturally get multiple records (Prod / Dev). Other
     globals usually have just one. Either shape renders fine. */
  const allowMultiple =
    entry.category === "ai-provider" || entry.id === "rapnet";

  return (
    <div className="border border-gray-200 rounded-lg p-4 bg-white">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-gray-900">
            {entry.name}
          </div>
          <div className="text-[11px] text-gray-600 leading-relaxed mt-0.5">
            {entry.description}
          </div>
          {entry.capabilities && entry.capabilities.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {entry.capabilities.map((c, i) => (
                <li
                  key={i}
                  className="text-[11px] text-gray-600 leading-relaxed pl-3 relative before:content-['•'] before:absolute before:left-0 before:text-gray-400"
                >
                  {c}
                </li>
              ))}
            </ul>
          )}
        </div>
        {(connections.length === 0 || allowMultiple) && (
          <button
            onClick={onAdd}
            className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-gray-600 bg-gray-50 border border-gray-200 rounded-md hover:bg-gray-100 transition-colors"
          >
            + Add
          </button>
        )}
      </div>

      {connections.length === 0 ? (
        entry.waitingOn ? (
          <div className="mt-2 text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded inline-block">
            waiting on: {entry.waitingOn}
          </div>
        ) : null
      ) : (
        <div className="mt-3 space-y-1.5">
          {connections.map((c) => (
            <ConnectionRow key={c.id} connection={c} />
          ))}
        </div>
      )}
    </div>
  );
}

function ConnectionRow({ connection }: { connection: IntegrationConnection }) {
  const toast = useToast();
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState(connection.label);

  function saveLabel() {
    const next = labelDraft.trim();
    if (next && next !== connection.label) {
      patchConnection(connection.id, { label: next });
      toast.show(`Renamed to "${next}".`);
    }
    setEditingLabel(false);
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

  /* Connect/Disconnect was removed 2026-05-17 — the previous toggle
     just flipped status='connected' with no real OAuth, which gave the
     operator a fake green dot. Until per-catalog credential UIs ship,
     the row supports rename + remove only; status displays as a
     read-only "Not configured" pill so the surface is honest. */

  return (
    <div className="flex items-center gap-2 py-1.5 px-2 bg-gray-50/60 rounded text-[11px]">
      <ConnectionDot status={connection.status} />
      {editingLabel ? (
        <input
          autoFocus
          type="text"
          value={labelDraft}
          onChange={(e) => setLabelDraft(e.target.value)}
          onBlur={saveLabel}
          onKeyDown={(e) => {
            if (e.key === "Enter") saveLabel();
            if (e.key === "Escape") {
              setLabelDraft(connection.label);
              setEditingLabel(false);
            }
          }}
          className="flex-1 px-1 py-0.5 border border-gray-300 rounded text-[11px] bg-white text-gray-900"
        />
      ) : (
        <button
          onClick={() => {
            setLabelDraft(connection.label);
            setEditingLabel(true);
          }}
          className="flex-1 text-left text-gray-800 truncate hover:text-gray-900"
          title="Rename"
        >
          {connection.label}
        </button>
      )}
      <span className="text-[10px] text-gray-400 shrink-0 px-1.5 py-0.5 border border-gray-200 rounded">
        Not configured
      </span>
      <button
        onClick={handleDelete}
        className="shrink-0 px-1.5 py-0.5 text-[14px] leading-none text-gray-400 hover:text-red-600"
        title="Remove this connection"
        aria-label="Remove"
      >
        ×
      </button>
    </div>
  );
}



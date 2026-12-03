"use client";

/* Entities tab — legal entity records (BR / OJ / GD / AA / AJ / HD).
 *
 * Reads via the reactive useAllEntities() hook (seeds + localStorage
 * overrides + created entities). Cards show identity, VAT, modules,
 * bank accounts. Click a card to edit; + Add entity opens the drawer
 * in add mode. Delete is in the drawer footer with two-step confirm.
 *
 * Per the section build standard at .claude/SECTION-BUILD-STANDARD.md.
 * Spec: src/docs/briefs/settings-architecture-rebrainstorm.md §20.
 */

import { useState } from "react";
import {
  useAllEntities,
  type EntityConfig,
} from "@/data/entity-config";
import {
  EntityEditDrawer,
  type EntityEditMode,
} from "./EntityEditDrawer";

export function EntitiesTab() {
  const entities = useAllEntities();
  const [drawerMode, setDrawerMode] = useState<EntityEditMode | null>(null);

  return (
    <div className="px-6 py-6">
      <div className="flex items-end justify-between mb-5 max-w-6xl">
        <div className="text-[12px] text-gray-500 leading-relaxed max-w-2xl">
          Legal entities you operate — companies + brands. Each card shows
          identity, VAT, modules, and bank accounts. Click a card to edit
          legal details; <span className="text-gray-700 font-medium">+ Add entity</span>{" "}
          to register a new one (e.g. HD when Hartenstein becomes its own
          legal company).
        </div>
        <button
          onClick={() => setDrawerMode({ kind: "add" })}
          className="shrink-0 ml-4 px-3 py-1.5 text-[12px] font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
        >
          + Add entity
        </button>
      </div>

      {entities.length === 0 ? (
        <div className="px-6 py-12 text-center text-[13px] text-gray-500">
          No entities yet. Click{" "}
          <span className="font-medium text-gray-700">+ Add entity</span> to
          register one.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-w-6xl">
          {entities.map((e) => (
            <EntityCard
              key={e.id}
              entity={e}
              onEdit={() => setDrawerMode({ kind: "edit", entity: e })}
            />
          ))}
        </div>
      )}

      <EntityEditDrawer
        open={drawerMode !== null}
        mode={drawerMode}
        allEntities={entities}
        onClose={() => setDrawerMode(null)}
      />
    </div>
  );
}

function EntityCard({
  entity,
  onEdit,
}: {
  entity: EntityConfig;
  onEdit: () => void;
}) {
  return (
    <button
      onClick={onEdit}
      className={
        "border rounded-lg p-4 bg-white relative text-left transition-colors hover:bg-gray-50/60 " +
        (entity.isArchived ? "border-amber-200 opacity-70" : "border-gray-200")
      }
    >
      <span className="absolute top-2 right-2 text-[11px] font-medium text-gray-400">
        Edit
      </span>

      <div className="flex items-center gap-2.5 mb-2 pr-12">
        <div
          className="w-7 h-7 rounded flex items-center justify-center text-white text-[10px] font-bold"
          style={{ backgroundColor: entity.color }}
        >
          {entity.code}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-semibold text-gray-900 flex items-center gap-2">
            {entity.name}
            {entity.isArchived && (
              <span className="text-[9px] font-medium uppercase tracking-wide text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                Archived
              </span>
            )}
          </div>
          <div className="text-[10px] text-gray-400 uppercase tracking-wide">
            {entity.type} · {entity.role}
          </div>
        </div>
      </div>

      <div className="space-y-1 text-[11px]">
        {entity.type === "company" && (
          <Row
            label="VAT"
            value={entity.vatNumber || "Not set — add via Edit"}
            mono={!!entity.vatNumber}
          />
        )}
        {entity.jurisdiction && (
          <Row label="Jurisdiction" value={entity.jurisdiction} />
        )}
        {entity.address && <Row label="Address" value={entity.address} />}
        {entity.primaryCurrency && (
          <Row label="Currency" value={entity.primaryCurrency} />
        )}
        {entity.modules.length > 0 && (
          <Row label="Modules" value={entity.modules.join(" · ")} />
        )}
        {entity.bankAccounts.length > 0 && (
          <Row
            label="Bank accts"
            value={`${entity.bankAccounts.length} configured`}
          />
        )}
      </div>
    </button>
  );
}

function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex gap-2">
      <div className="text-gray-400 w-20 shrink-0">{label}</div>
      <div className={"text-gray-700 flex-1 " + (mono ? "font-mono" : "")}>
        {value}
      </div>
    </div>
  );
}

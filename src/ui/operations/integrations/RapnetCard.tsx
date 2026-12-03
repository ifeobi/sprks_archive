"use client";

/* RapnetCard — full Rapnet section on the Settings → Integrations
 * tab. Replaces the generic CatalogCard stub with a real managed-records
 * UI backed by integration_connections (catalog_id='rapnet').
 *
 * Layout:
 *   Header           — "Rapnet" name + short description + "+ Add login"
 *   Logins list      — one row per login: nickname, owner entity chip,
 *                      applies-to entity chips, last-tested status,
 *                      Edit, Push now
 *   Entity sync map  — for each entity, shows which login it uses and
 *                      the last-sync summary (uploaded / removed / failed)
 *
 * Brief: src/docs/briefs/rapnet-marketplace-sync.md §4.1
 */

import { useMemo, useState } from "react";
import { defaultEntities } from "@/data/entity-config";
import {
  newRapnetConnectionId,
  type RapnetConnection,
} from "@/lib/supabase/rapnetRepo";
import { useToast } from "@/ui/Toast";
import { useRapnetConnections } from "./useRapnetConnections";
import { RapnetLoginDrawer } from "./RapnetLoginDrawer";

const STATUS_DOT_CLS: Record<RapnetConnection["status"], string> = {
  connected: "bg-emerald-500",
  disconnected: "bg-gray-300",
  error: "bg-red-500",
};

export function RapnetCard() {
  const toast = useToast();
  const { connections, loading } = useRapnetConnections();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<RapnetConnection | null>(null);
  const [pushing, setPushing] = useState<string | null>(null);

  const entityOptions = useMemo(
    () =>
      defaultEntities
        .filter((e) => !e.isArchived)
        .map((e) => ({ id: e.id, code: e.code, name: e.name, color: e.color })),
    [],
  );

  function entityFor(code: string) {
    const lower = code.toLowerCase();
    return entityOptions.find((e) => e.id.toLowerCase() === lower);
  }

  function openAdd() {
    setEditing(null);
    setDrawerOpen(true);
  }

  function openEdit(c: RapnetConnection) {
    setEditing(c);
    setDrawerOpen(true);
  }

  async function pushNow(entityCode: string) {
    setPushing(entityCode);
    try {
      const res = await fetch("/api/rapnet/push-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityId: entityCode.toLowerCase() }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        uploaded?: number;
        removed?: number;
        failed?: number;
        note?: string;
        listedConfirmed?: boolean;
        error?: string;
      };
      if (res.ok && json.ok) {
        const parts: string[] = [];
        if (json.uploaded) parts.push(`${json.uploaded} uploaded`);
        if (json.removed) parts.push(`${json.removed} removed`);
        if (json.failed) parts.push(`${json.failed} failed`);
        const summary = parts.length
          ? `${entityCode.toUpperCase()} → ${parts.join(" · ")}`
          : `${entityCode.toUpperCase()} → nothing to push.`;
        toast.show(json.note ? `${summary} — ${json.note}` : summary);
      } else {
        toast.show(`Push failed: ${json.error ?? `HTTP ${res.status}`}`);
      }
    } catch (err) {
      toast.show(
        `Push failed: ${err instanceof Error ? err.message : "unknown error"}`,
      );
    } finally {
      setPushing(null);
    }
  }

  /* Map: entityCode → list of logins that apply to it. */
  const entityToLogins = useMemo(() => {
    const map = new Map<string, RapnetConnection[]>();
    for (const e of entityOptions) {
      const code = e.id.toLowerCase();
      map.set(code, connections.filter((c) => c.appliesToEntities.includes(code)));
    }
    return map;
  }, [connections, entityOptions]);

  return (
    <div className="border border-gray-200 rounded-lg p-4 bg-white">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-gray-900">Rapnet</div>
          <div className="text-[11px] text-gray-600 leading-relaxed mt-0.5">
            Push our stones to the Rapnet marketplace. Upload only — reads /
            searches go via DMDX.
          </div>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-md hover:bg-gray-100 transition-colors"
        >
          + Add login
        </button>
      </div>

      {/* Logins list */}
      {loading ? (
        <div className="text-[11px] text-gray-400 py-2">Loading logins…</div>
      ) : connections.length === 0 ? (
        <div className="mt-2 text-[11px] text-gray-600 border border-dashed border-gray-300 rounded px-3 py-3 leading-relaxed">
          No Rapnet logins yet. Click <strong>+ Add login</strong> and store
          your Rapnet client ID + secret. Add one login and tick every entity
          to share it; or add one per entity for separation.
        </div>
      ) : (
        <div className="space-y-1.5">
          {connections.map((c) => (
            <LoginRow
              key={c.id}
              connection={c}
              entityFor={entityFor}
              onEdit={() => openEdit(c)}
            />
          ))}
        </div>
      )}

      {/* Entity sync map */}
      {connections.length > 0 && (
        <div className="mt-4 pt-3 border-t border-gray-100">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
            Entity sync
          </div>
          <div className="space-y-1">
            {entityOptions.map((e) => {
              const code = e.id.toLowerCase();
              const logins = entityToLogins.get(code) ?? [];
              const login = logins[0];
              const summary = login?.lastSyncSummary;
              const lastSync = login?.lastSyncAt;
              return (
                <div
                  key={e.id}
                  className="flex items-center gap-2 py-1 px-2 rounded text-[11px] hover:bg-gray-50"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: e.color }}
                    title={e.name}
                  />
                  <span className="font-medium text-gray-700 w-9 shrink-0">{e.code}</span>
                  {logins.length === 0 ? (
                    <span className="text-gray-400 italic flex-1">
                      No Rapnet login linked
                    </span>
                  ) : (
                    <>
                      <span className="text-gray-600 truncate flex-1">
                        via <span className="text-gray-800">{login!.label}</span>
                        {logins.length > 1 && (
                          <span className="text-amber-600 ml-1">
                            (+{logins.length - 1} more — ambiguous)
                          </span>
                        )}
                      </span>
                      {summary && (
                        <span className="text-gray-500 shrink-0 tabular-nums">
                          {summary.uploaded} up · {summary.removed} rm · {summary.failed} fail
                        </span>
                      )}
                      {lastSync && (
                        <span
                          className="text-gray-400 shrink-0 tabular-nums"
                          title={lastSync}
                        >
                          {timeAgo(lastSync)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => pushNow(code)}
                        disabled={pushing === code}
                        className="shrink-0 px-2 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {pushing === code ? "Pushing…" : "Push now"}
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <RapnetLoginDrawer
        open={drawerOpen}
        connection={editing}
        onClose={() => {
          setDrawerOpen(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

function LoginRow({
  connection,
  entityFor,
  onEdit,
}: {
  connection: RapnetConnection;
  entityFor: (code: string) => { code: string; color: string; name: string } | undefined;
  onEdit: () => void;
}) {
  const owner = connection.ownerEntity ? entityFor(connection.ownerEntity) : null;
  return (
    <div className="flex items-center gap-2 py-1.5 px-2 bg-gray-50/60 rounded text-[11px]">
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT_CLS[connection.status]}`}
        title={connection.status}
      />
      <span className="font-medium text-gray-800 truncate min-w-0">
        {connection.label}
      </span>
      {owner && (
        <span
          className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
          style={{
            backgroundColor: `${owner.color}1a`,
            color: owner.color,
          }}
          title={`Owner: ${owner.name}`}
        >
          {owner.code}
        </span>
      )}
      {connection.appliesToEntities.length > 0 && (
        <span className="text-gray-500 shrink-0 flex items-center gap-1">
          →
          {connection.appliesToEntities.map((code) => {
            const e = entityFor(code);
            if (!e) return null;
            return (
              <span
                key={code}
                className="px-1 py-0 rounded text-[10px]"
                style={{
                  backgroundColor: `${e.color}1a`,
                  color: e.color,
                }}
              >
                {e.code}
              </span>
            );
          })}
        </span>
      )}
      {connection.clientIdLast4 && (
        <span className="text-gray-400 shrink-0 font-mono text-[10px]">
          •••{connection.clientIdLast4}
        </span>
      )}
      {connection.lastTestedAt && (
        <span
          className="text-gray-400 shrink-0 text-[10px]"
          title={`Last tested: ${connection.lastTestedAt}`}
        >
          {connection.lastTestStatus === "ok" ? "✓" : connection.lastTestStatus === "error" ? "✗" : ""}
          {" "}
          {timeAgo(connection.lastTestedAt)}
        </span>
      )}
      <div className="flex-1" />
      <button
        type="button"
        onClick={onEdit}
        className="shrink-0 px-2 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100"
      >
        Edit
      </button>
    </div>
  );
}

function timeAgo(iso: string): string {
  try {
    const ms = Date.now() - new Date(iso).getTime();
    const min = Math.floor(ms / 60000);
    if (min < 1) return "just now";
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
  } catch {
    return "";
  }
}

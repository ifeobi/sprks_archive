"use client";

/* ═══ Settings → Systems → Sales Desk availability ═══

   Phase 11 of briefs/sales-desk-virtual-viewing.md (brief §4.7 +
   locked decision §2.9). Operator toggles their availability for
   instant Sales Desk viewings + sees the inbound-requests queue.

   v1 scope:
   - Per-user "Available for instant viewings" toggle (localStorage).
   - Entity coverage chips (empty = all entities).
   - Inbound request queue (when storefront-side CTA fires
     fileInstantRequest, rows land here; operators accept).
   - Honest about storefront-side integration: the "See it live now ⚡"
     buttons on OJ / AJ / GD / Hartenstein storefronts live in
     separate codebases — when they wire fileInstantRequest, those
     requests appear here. Cross-codebase storefront integration is a
     separate slice. */

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/ui/Toast";
import { useDeskStore } from "@/ui/desk/DeskStore";
import {
  acceptInstantRequest,
  declineInstantRequest,
  getAvailability,
  listInstantRequests,
  setAvailability,
  subscribeOperatorAvailability,
  type InstantViewingRequest,
} from "@/data/operatorAvailability";

const ENTITY_OPTIONS = ["br", "oj", "gd", "aa", "aj", "hd", "au", "rg", "ad", "vh"];

function formatTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function SalesDeskAvailabilityTab() {
  const toast = useToast();
  const { currentUserId } = useDeskStore();
  const [availability, setAvailabilityState] = useState(() =>
    getAvailability(currentUserId),
  );
  const [requests, setRequests] = useState<InstantViewingRequest[]>(() =>
    listInstantRequests(),
  );

  useEffect(() => {
    const refresh = () => {
      setAvailabilityState(getAvailability(currentUserId));
      setRequests(listInstantRequests());
    };
    refresh();
    return subscribeOperatorAvailability(refresh);
  }, [currentUserId]);

  function toggleAvailable() {
    const next = setAvailability(currentUserId, {
      availableForInstant: !availability.availableForInstant,
      entitiesCovered: availability.entitiesCovered,
    });
    toast.show(
      next.availableForInstant
        ? "You're now available for instant Sales Desk viewings."
        : "Marked unavailable — instant requests will route elsewhere.",
      "success",
    );
  }

  function toggleEntity(ent: string) {
    const current = new Set(availability.entitiesCovered);
    if (current.has(ent)) current.delete(ent);
    else current.add(ent);
    setAvailability(currentUserId, {
      availableForInstant: availability.availableForInstant,
      entitiesCovered: Array.from(current),
    });
  }

  function handleAccept(req: InstantViewingRequest) {
    acceptInstantRequest({ id: req.id, acceptedBy: currentUserId });
    toast.show(
      `Accepted — open Appointments to host the session for ${req.contactName ?? "the customer"}.`,
      "success",
    );
  }

  function handleDecline(req: InstantViewingRequest) {
    declineInstantRequest(req.id);
    toast.show(`Declined — request will route to the next available operator.`, "info");
  }

  const open = useMemo(() => requests.filter((r) => r.status === "pending"), [requests]);
  const recent = useMemo(
    () => requests.filter((r) => r.status !== "pending").slice(0, 8),
    [requests],
  );

  return (
    <div className="p-4">
      <div className="mb-3">
        <h2 className="text-[14px] font-semibold text-gray-900">
          Sales Desk availability
        </h2>
        <p className="mt-1 text-[11px] text-gray-500 leading-relaxed max-w-2xl">
          Flip the toggle ON when you can take an instant Sales Desk viewing
          right now. Storefront-side &ldquo;See it live now&rdquo; buttons on
          OJ / AJ / GD / Hartenstein route their inbound here when they wire
          the API call.
        </p>
      </div>

      {/* Operator toggle + entity coverage */}
      <div className="rounded-md border border-gray-200 bg-white p-4 mb-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[13px] font-medium text-gray-900">
              Available for instant viewings
            </div>
            <div className="mt-0.5 text-[11px] text-gray-500">
              {availability.availableForInstant
                ? `On — last set ${formatTime(availability.setAt)}`
                : "Off — instant requests will route to another operator"}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleAvailable}
            className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
              availability.availableForInstant
                ? "bg-emerald-500"
                : "bg-gray-300"
            }`}
            aria-pressed={availability.availableForInstant}
            title="Toggle your availability for instant Sales Desk viewings"
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                availability.availableForInstant ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="mt-4">
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
            Entities I cover
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ENTITY_OPTIONS.map((ent) => {
              const on = availability.entitiesCovered.includes(ent);
              return (
                <button
                  key={ent}
                  type="button"
                  onClick={() => toggleEntity(ent)}
                  className={`inline-flex items-center h-7 px-2.5 rounded-md text-[11px] font-medium uppercase transition-colors ${
                    on
                      ? "bg-gray-100 text-gray-900 border border-gray-300"
                      : "text-gray-500 hover:text-gray-800 hover:bg-gray-50 border border-transparent"
                  }`}
                >
                  {ent}
                </button>
              );
            })}
          </div>
          <div className="mt-1 text-[10px] text-gray-400 italic">
            Empty = catch-all (route any entity to me).
          </div>
        </div>
      </div>

      {/* Inbound queue */}
      <div className="rounded-md border border-gray-200 bg-white overflow-hidden mb-4">
        <div className="px-4 py-3 border-b border-gray-200 bg-gray-50 flex items-baseline justify-between">
          <div>
            <div className="text-[13px] font-semibold text-gray-900">
              Inbound instant requests
            </div>
            <div className="mt-0.5 text-[11px] text-gray-500">
              Customers clicking &ldquo;See it live now&rdquo; on a storefront product page.
            </div>
          </div>
          <span className="text-[11px] text-gray-500 tabular-nums">
            {open.length} open
          </span>
        </div>
        {open.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] text-gray-500">
            No inbound requests right now. They land here when a customer hits
            &ldquo;See it live now&rdquo; on a storefront page.
          </div>
        ) : (
          <table className="w-full text-[12px]">
            <thead className="bg-gray-50 text-[10px] uppercase tracking-wider text-gray-500">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Contact</th>
                <th className="text-left px-3 py-2 font-medium">Stone</th>
                <th className="text-left px-3 py-2 font-medium">Entity</th>
                <th className="text-left px-3 py-2 font-medium">Filed</th>
                <th className="text-right px-3 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {open.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 text-[12px] text-gray-800">
                    {r.contactName ?? "Anonymous"}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-gray-700">
                    {r.stoneId ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-[11px] uppercase text-gray-600">
                    {r.entity ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-gray-600 tabular-nums">
                    {formatTime(r.createdAt)}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleAccept(r)}
                        className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 hover:bg-emerald-100"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecline(r)}
                        className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-50"
                      >
                        Decline
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Recent (accepted/declined/expired) — last 8 for context */}
      {recent.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
            Recent
          </div>
          <div className="rounded-md border border-gray-200 bg-white divide-y divide-gray-100">
            {recent.map((r) => (
              <div
                key={r.id}
                className="px-3 py-2 flex items-baseline justify-between gap-2 text-[11px]"
              >
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-gray-800">{r.contactName ?? "Anonymous"}</span>
                  {r.stoneId && (
                    <span className="font-mono text-gray-500">{r.stoneId}</span>
                  )}
                  <span className="text-[10px] uppercase text-gray-400">{r.entity ?? ""}</span>
                </div>
                <div className="flex items-baseline gap-2 shrink-0">
                  <span
                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                      r.status === "accepted"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : r.status === "declined"
                          ? "border-gray-200 bg-gray-100 text-gray-600"
                          : "border-amber-200 bg-amber-50 text-amber-700"
                    }`}
                  >
                    {r.status}
                  </span>
                  <span className="text-[10px] text-gray-400 tabular-nums">
                    {formatTime(r.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

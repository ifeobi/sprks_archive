/* ═══ Operator availability — Sales Desk instant mode (Phase 11) ═══

   Per-operator toggle "Available for instant Sales Desk viewings."
   Locked decision §2.9 + brief §4.7 — when an operator flips this
   ON, the storefront-side "See it live now ⚡" CTAs route their
   inbound to this operator. v1 ships the toggle + the queue UI;
   the storefront-side CTA + the routing logic land later as
   separate slices (storefronts are in different codebases).

   Storage: localStorage v1 keyed per-operator, mirrors the
   stoneMediaGaps + digitalPassports pattern. Future Supabase mirror
   layered on for cross-device sync. */

const KEY_AVAIL = "sprks.sales-desk.availability.v1";
const KEY_REQUESTS = "sprks.sales-desk.instant-requests.v1";
const EVENT = "sprks:sales-desk-availability-updated";

export type OperatorAvailability = {
  userId: string;
  availableForInstant: boolean;
  entitiesCovered: string[];   // e.g. ["br","oj"] — operator handles these
  setAt: string;               // ISO
};

export type InstantViewingRequest = {
  id: string;                  // `req-<random>`
  createdAt: string;
  stoneId?: string;
  entity?: string;             // br / oj / gd / ...
  contactName?: string;
  contactToken?: string;
  status: "pending" | "accepted" | "expired" | "declined";
  acceptedBy?: string;
  acceptedAt?: string;
  appointmentId?: string;      // populated when an operator accepts
};

function readAvailability(): Record<string, OperatorAvailability> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEY_AVAIL);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, OperatorAvailability>;
  } catch {
    return {};
  }
}

function writeAvailability(next: Record<string, OperatorAvailability>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY_AVAIL, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* storage disabled — degrade silently */
  }
}

export function getAvailability(userId: string): OperatorAvailability {
  const all = readAvailability();
  return (
    all[userId] ?? {
      userId,
      availableForInstant: false,
      entitiesCovered: [],
      setAt: new Date(0).toISOString(),
    }
  );
}

export function setAvailability(
  userId: string,
  patch: Partial<Omit<OperatorAvailability, "userId" | "setAt">>,
): OperatorAvailability {
  const all = readAvailability();
  const next: OperatorAvailability = {
    ...getAvailability(userId),
    ...patch,
    userId,
    setAt: new Date().toISOString(),
  };
  all[userId] = next;
  writeAvailability(all);
  return next;
}

export function listAvailableOperators(entity?: string): OperatorAvailability[] {
  const all = readAvailability();
  return Object.values(all).filter((a) => {
    if (!a.availableForInstant) return false;
    if (!entity) return true;
    if (a.entitiesCovered.length === 0) return true; // all-entity catch-all
    return a.entitiesCovered.includes(entity.toLowerCase());
  });
}

/* ─── Inbound requests queue ─── */

function readRequests(): InstantViewingRequest[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY_REQUESTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as InstantViewingRequest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRequests(rows: InstantViewingRequest[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY_REQUESTS, JSON.stringify(rows));
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* storage disabled — degrade silently */
  }
}

export function listInstantRequests(): InstantViewingRequest[] {
  return readRequests().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function openInstantRequests(): InstantViewingRequest[] {
  return listInstantRequests().filter((r) => r.status === "pending");
}

export function fileInstantRequest(args: {
  stoneId?: string;
  entity?: string;
  contactName?: string;
  contactToken?: string;
}): InstantViewingRequest {
  const row: InstantViewingRequest = {
    id: `req-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    stoneId: args.stoneId,
    entity: args.entity,
    contactName: args.contactName,
    contactToken: args.contactToken,
    status: "pending",
  };
  writeRequests([row, ...readRequests()]);
  return row;
}

export function acceptInstantRequest(args: {
  id: string;
  acceptedBy: string;
  appointmentId?: string;
}): void {
  const rows = readRequests();
  writeRequests(
    rows.map((r) =>
      r.id === args.id
        ? {
            ...r,
            status: "accepted" as const,
            acceptedBy: args.acceptedBy,
            acceptedAt: new Date().toISOString(),
            appointmentId: args.appointmentId,
          }
        : r,
    ),
  );
}

export function declineInstantRequest(id: string): void {
  const rows = readRequests();
  writeRequests(
    rows.map((r) =>
      r.id === id ? { ...r, status: "declined" as const } : r,
    ),
  );
}

export function subscribeOperatorAvailability(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => cb();
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY_AVAIL || e.key === KEY_REQUESTS) cb();
  };
  window.addEventListener(EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

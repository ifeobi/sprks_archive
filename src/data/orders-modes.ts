/* ═══ Orders modes — per-kind simplified vs full config ═══

   Some inventory kinds have rich identity (stones/parcels/gems/jewels)
   and need the full 4-stage pipeline: Announced → Confirmed → Reconciled
   → In stock. Others are counted fungible inventory (mountings, findings,
   materials, metals) where the ceremony is overkill — you order them,
   the invoice arrives, qty increments. Those use the "simplified" mode
   and skip stages 0-1, landing directly at Stage 2 (or Stage 3 for
   Quick-add-style intakes).

   The defaults below match Ben's decision. Users can override per-kind
   in Settings → Cockpit → Orders. Config persists to
   localStorage. No cross-tab sync needed (changes settle on reload).
*/

import type { OrderIdentityKind } from "@/data/order-items";

export type PipelineMode = "full" | "simplified";

/** Default mode per kind. */
export const DEFAULT_PIPELINE_MODES: Record<OrderIdentityKind, PipelineMode> = {
  single: "full",
  parcel: "full",
  "lab-single": "full",
  "lab-parcel": "full",
  gem: "full",
  "gem-parcel": "full",
  jewel: "full",
  mounting: "simplified",
  finding: "simplified",
  material: "simplified",
  metal: "simplified",
};

const STORAGE_KEY = "sprks.flow.pipelineModes.v1";

type Overrides = Partial<Record<OrderIdentityKind, PipelineMode>>;

function loadOverrides(): Overrides {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    return parsed as Overrides;
  } catch {
    return {};
  }
}

function saveOverrides(overrides: Overrides): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    /* localStorage full / private mode — ignore */
  }
}

/** Resolve the effective mode for a kind, accounting for user overrides. */
export function getPipelineMode(kind: OrderIdentityKind): PipelineMode {
  const overrides = loadOverrides();
  return overrides[kind] ?? DEFAULT_PIPELINE_MODES[kind];
}

/** Set a single override (or clear it to fall back to default). */
export function setPipelineMode(kind: OrderIdentityKind, mode: PipelineMode | null): void {
  const overrides = loadOverrides();
  if (mode === null) {
    delete overrides[kind];
  } else {
    overrides[kind] = mode;
  }
  saveOverrides(overrides);
  /* Dispatch a window event so listeners (OrdersTab, AddButton) can re-read */
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sprks:pipeline-modes-changed"));
  }
}

/** Snapshot all current modes (default + overrides merged) for a UI table. */
export function getAllPipelineModes(): Record<OrderIdentityKind, PipelineMode> {
  const overrides = loadOverrides();
  return {
    single: overrides.single ?? DEFAULT_PIPELINE_MODES.single,
    parcel: overrides.parcel ?? DEFAULT_PIPELINE_MODES.parcel,
    "lab-single": overrides["lab-single"] ?? DEFAULT_PIPELINE_MODES["lab-single"],
    "lab-parcel": overrides["lab-parcel"] ?? DEFAULT_PIPELINE_MODES["lab-parcel"],
    gem: overrides.gem ?? DEFAULT_PIPELINE_MODES.gem,
    "gem-parcel": overrides["gem-parcel"] ?? DEFAULT_PIPELINE_MODES["gem-parcel"],
    jewel: overrides.jewel ?? DEFAULT_PIPELINE_MODES.jewel,
    mounting: overrides.mounting ?? DEFAULT_PIPELINE_MODES.mounting,
    finding: overrides.finding ?? DEFAULT_PIPELINE_MODES.finding,
    material: overrides.material ?? DEFAULT_PIPELINE_MODES.material,
    metal: overrides.metal ?? DEFAULT_PIPELINE_MODES.metal,
  };
}

/** Reset all overrides — used by the Settings "Reset defaults" button. */
export function resetPipelineModes(): void {
  saveOverrides({});
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sprks:pipeline-modes-changed"));
  }
}

export function isSimplified(kind: OrderIdentityKind): boolean {
  return getPipelineMode(kind) === "simplified";
}

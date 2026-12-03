"use client";

/* ═══ labelPrintQueue — in-memory + persisted print queue ═══

   A tiny store for label print jobs. Every [Print] click anywhere in the app
   goes through this queue. Phase A: logs the ZPL, shows a toast, simulates a
   print success after 400ms. Phase B: replaced by a POST to the NestJS API.

   Same pattern as rfidEventStore — module-level singleton + React hook
   (useSyncExternalStore + BroadcastChannel for cross-tab sync).

   Usage (React):
     const { jobs, enqueueStone, reprint, voidJob } = useLabelPrintQueue();

   Usage (imperative):
     labelPrintQueue.enqueueStone({ stone, printerId, labelType }); */

import { useSyncExternalStore } from "react";
import type { LabelType } from "@/data/printers";
import { printerById, defaultPrinterForEntity } from "@/data/printers";
import {
  generateZpl,
  DEFAULT_LABEL_SETTINGS,
  type StonePrintInput,
  type PiecePrintInput,
  type LabelSettings,
} from "@/logic/rfid/zplGenerator";
import { rfidStore } from "@/logic/rfidEventStore";
import { createLabelJob, markLabelJobPrinted } from "@/lib/supabase/rfidRepo";

/* ═══ Types ═══ */

export type PrintJobStatus =
  | "queued"
  | "printing"
  | "printed"
  | "voided"
  | "failed";

export type PrintJob = {
  id: string;
  labelType: LabelType;
  printerId: string;
  /** Entity of record (for routing + filtering). */
  entity: "BR" | "OJ" | "GD";
  /** Owner identifier — stone id, piece id, parcel id. */
  ownerId: string;
  /** Human-readable owner label for lists. */
  ownerLabel: string;
  /** Description line as printed (for audit / reprint). */
  description: string;
  /** Full ZPL payload (copy-paste-able in Settings → Templates). */
  zpl: string;
  status: PrintJobStatus;
  enqueuedAt: string;
  printedAt?: string;
  voidedAt?: string;
  voidReason?: string;
  /** Reprint source job id (for audit trail when a job is a reprint of another). */
  reprintOfJobId?: string;
  /** Number of copies requested. */
  copies: number;
};

/* ═══ Store state ═══ */

type State = {
  jobs: PrintJob[];
  settings: LabelSettings;
  /** Global sell-through tolerance in carats, absolute. Q2 default. */
  sellThroughWeightToleranceCt: number;
  /** Auto-print on commit toggle, per entity. Q13. */
  autoPrintOnCommit: { BR: boolean; OJ: boolean; GD: boolean };
  lastUpdate: number;
};

const STORAGE_KEY = "sprks.labelPrintQueue.v1";
const CHANNEL = typeof window !== "undefined" ? "sprks-print-queue" : null;

const initialState: State = {
  jobs: [],
  settings: DEFAULT_LABEL_SETTINGS,
  sellThroughWeightToleranceCt: 0.01,
  autoPrintOnCommit: { BR: false, OJ: false, GD: false },
  lastUpdate: Date.now(),
};

let state: State = loadState();
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function loadState(): State {
  if (typeof window === "undefined") return initialState;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialState;
    const parsed = JSON.parse(raw);
    return {
      ...initialState,
      ...parsed,
      lastUpdate: Date.now(),
    };
  } catch {
    return initialState;
  }
}

function saveState(s: State) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch (e) {
    /* Quota / private mode — the queue keeps working in memory, but don't
       discard the error silently (RFID label-print path, going on-site). */
    console.warn("[rfid] label-print queue state did not persist to localStorage", e);
  }
}

function ensureChannel() {
  if (channel || typeof window === "undefined" || !CHANNEL) return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (ev) => {
    if (ev.data?.type === "update" && ev.data.state) {
      state = { ...ev.data.state, lastUpdate: Date.now() };
      listeners.forEach((fn) => fn());
    }
  };
}

function notify() {
  listeners.forEach((fn) => fn());
  if (channel) channel.postMessage({ type: "update", state });
}

function update(fn: (s: State) => State) {
  state = { ...fn(state), lastUpdate: Date.now() };
  saveState(state);
  notify();
}

let seq = 0;
function genId(prefix: string): string {
  seq++;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

/* ═══ Public store API ═══ */

export const labelPrintQueue = {
  getState(): State {
    return state;
  },

  subscribe(fn: () => void): () => void {
    ensureChannel();
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /** Enqueue a stone sticker print. Returns the job. */
  enqueueStone(args: {
    stone: StonePrintInput;
    entity: "BR" | "OJ" | "GD";
    printerId?: string;
    copies?: number;
    reprintOfJobId?: string;
  }): PrintJob {
    const printer =
      (args.printerId && printerById(args.printerId)) ||
      defaultPrinterForEntity(args.entity);
    if (!printer) {
      throw new Error(`No printer available for entity ${args.entity}`);
    }
    const zpl = generateZpl("ZIPRD3016013", args.stone, state.settings);
    const desc = args.stone.gemOverride ?? `${args.stone.id}`;
    const job: PrintJob = {
      id: genId("PJOB"),
      labelType: "ZIPRD3016013",
      printerId: printer.id,
      entity: args.entity,
      ownerId: args.stone.id,
      ownerLabel: args.stone.id,
      description: desc,
      zpl,
      status: "queued",
      enqueuedAt: new Date().toISOString(),
      copies: args.copies ?? 1,
      reprintOfJobId: args.reprintOfJobId,
    };
    update((s) => ({ ...s, jobs: [job, ...s.jobs] }));
    /* Durable mirror — create the label job in Supabase so it survives
       reload + shows cross-device. The rfid_label_jobs table + repo wires
       existed but had no callers (dead infra); this gives them a purpose. */
    void createLabelJob({
      id: job.id,
      ownerType: "STONE",
      ownerId: job.ownerId,
      printerId: printer.id,
      labelType: job.labelType,
      zpl,
      priorJobId: job.reprintOfJobId ?? null,
    }).catch((e) => console.warn("[rfid] createLabelJob mirror failed:", e));
    // Phase A — log the ZPL so developers can inspect it
    if (typeof console !== "undefined") {
      console.log(`[ZPL → ${printer.id}]`, zpl);
    }
    // Simulate print success after a short delay
    setTimeout(() => markPrinted(job.id), 400);
    return job;
  },

  /** Enqueue a slim jewelry piece label. */
  enqueuePiece(args: {
    piece: PiecePrintInput;
    entity: "BR" | "OJ" | "GD";
    printerId?: string;
    copies?: number;
  }): PrintJob {
    const printer =
      (args.printerId && printerById(args.printerId)) ||
      defaultPrinterForEntity(args.entity);
    if (!printer) throw new Error(`No printer for ${args.entity}`);
    const zpl = generateZpl("SLIM_JEWELRY", args.piece, state.settings);
    const job: PrintJob = {
      id: genId("PJOB"),
      labelType: "SLIM_JEWELRY",
      printerId: printer.id,
      entity: args.entity,
      ownerId: args.piece.workOrderId,
      ownerLabel: args.piece.workOrderId,
      description: args.piece.spec ?? "",
      zpl,
      status: "queued",
      enqueuedAt: new Date().toISOString(),
      copies: args.copies ?? 1,
    };
    update((s) => ({ ...s, jobs: [job, ...s.jobs] }));
    void createLabelJob({
      id: job.id,
      ownerType: "PIECE",
      ownerId: job.ownerId,
      printerId: printer.id,
      labelType: job.labelType,
      zpl,
    }).catch((e) => console.warn("[rfid] createLabelJob mirror failed:", e));
    if (typeof console !== "undefined") {
      console.log(`[ZPL SLIM → ${printer.id}]`, zpl);
    }
    setTimeout(() => markPrinted(job.id), 400);
    return job;
  },

  /** Re-print a prior job (creates a new job that references the original). */
  reprint(jobId: string, newPrinterId?: string): PrintJob | null {
    const src = state.jobs.find((j) => j.id === jobId);
    if (!src) return null;
    // Void the source, create a new job from its ZPL
    voidJobInternal(jobId, "reprint requested");
    const job: PrintJob = {
      ...src,
      id: genId("PJOB"),
      printerId: newPrinterId ?? src.printerId,
      status: "queued",
      enqueuedAt: new Date().toISOString(),
      printedAt: undefined,
      voidedAt: undefined,
      voidReason: undefined,
      reprintOfJobId: src.id,
    };
    update((s) => ({ ...s, jobs: [job, ...s.jobs] }));
    setTimeout(() => markPrinted(job.id), 400);
    return job;
  },

  /** Void a job (soft delete — Q6 decision). */
  voidJob(jobId: string, reason: string) {
    voidJobInternal(jobId, reason);
  },

  /** Update global settings. */
  updateSettings(patch: Partial<LabelSettings>) {
    update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  },

  /** Update sell-through weight tolerance. */
  setSellThroughToleranceCt(tolCt: number) {
    update((s) => ({ ...s, sellThroughWeightToleranceCt: tolCt }));
  },

  /** Update auto-print-on-commit per entity. */
  setAutoPrintOnCommit(entity: "BR" | "OJ" | "GD", enabled: boolean) {
    update((s) => ({
      ...s,
      autoPrintOnCommit: { ...s.autoPrintOnCommit, [entity]: enabled },
    }));
  },

  /** Clear all jobs (dev only). */
  clearAll() {
    update((s) => ({ ...s, jobs: [] }));
  },

  /** Selectors */
  jobsForOwner(ownerId: string): PrintJob[] {
    return state.jobs.filter((j) => j.ownerId === ownerId);
  },

  latestJobForOwner(ownerId: string): PrintJob | undefined {
    return state.jobs
      .filter((j) => j.ownerId === ownerId && j.status !== "voided")
      .sort((a, b) => (a.enqueuedAt < b.enqueuedAt ? 1 : -1))[0];
  },

  hasActiveLabelFor(ownerId: string): boolean {
    const latest = this.latestJobForOwner(ownerId);
    return !!latest && (latest.status === "printed" || latest.status === "printing");
  },
};

function markPrinted(jobId: string) {
  let printedJob: PrintJob | undefined;
  update((s) => {
    const jobs = s.jobs.map((j) => {
      if (j.id === jobId && j.status === "queued") {
        const updated = { ...j, status: "printed" as PrintJobStatus, printedAt: new Date().toISOString() };
        printedJob = updated;
        return updated;
      }
      return j;
    });
    return { ...s, jobs };
  });

  /* Mirror the printed status to Supabase (no-op if the row was never
     created, e.g. reprints — those stay local-only for now). */
  void markLabelJobPrinted(jobId).catch((e) =>
    console.warn("[rfid] markLabelJobPrinted mirror failed:", e),
  );

  /* Paper trail (rfid-visibility-finish Phase 6 Q D9) — push an Activity
     entry so the print shows up in the Cockpit feed + Contact supplier
     profile + stone history tabs. Dynamic import to avoid circular deps. */
  if (printedJob) {
    const entityCode =
      printedJob.entity === "BR" ? "br"
      : printedJob.entity === "OJ" ? "oj"
      : "gd";
    import("@/data/activity-log").then(({ pushActivity }) => {
      pushActivity({
        actor: "System",
        action: "label-printed",
        target: printedJob!.ownerId,
        targetType: printedJob!.labelType === "SLIM_JEWELRY" ? "jewel" : "stone",
        detail: `RFID label printed at ${printedJob!.printerId}${printedJob!.copies > 1 ? ` · ${printedJob!.copies} copies` : ""}${printedJob!.reprintOfJobId ? " (reprint)" : ""}`,
        entity: entityCode,
      });
    }).catch(() => { /* log-only, non-blocking */ });
  }

  /* Q1-B demo: simulate Asma walking the freshly-printed sticker over the
     box reader. Fires ~1500ms after print success → ENTER event → the
     autoReceipt hook picks it up and flips AVL-DL → AVL-INS. In Phase B
     this goes away — the physical reader does it for real. */
  if (printedJob && typeof window !== "undefined") {
    const entityStation =
      printedJob.entity === "GD" ? "GD-BOX-01"
      : printedJob.entity === "OJ" ? "D1"
      : "CARATS-BOX-01";
    const ownerType = printedJob.labelType === "SLIM_JEWELRY" ? "PIECE" : "PIECE";
    setTimeout(() => {
      try {
        rfidStore.emitSimulatedEnter({
          ownerId: printedJob!.ownerId,
          ownerType: ownerType as "PIECE",
          stationId: entityStation,
        });
      } catch (e) {
        if (typeof console !== "undefined") console.warn("[sim first-read]", e);
      }
    }, 1500);
  }
}

function voidJobInternal(jobId: string, reason: string) {
  update((s) => ({
    ...s,
    jobs: s.jobs.map((j) =>
      j.id === jobId
        ? { ...j, status: "voided", voidedAt: new Date().toISOString(), voidReason: reason }
        : j,
    ),
  }));
}

/* ═══ React hook ═══ */

export function useLabelPrintQueue() {
  return useSyncExternalStore(
    (fn) => labelPrintQueue.subscribe(fn),
    () => labelPrintQueue.getState(),
    () => labelPrintQueue.getState(),
  );
}

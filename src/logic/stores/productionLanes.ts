/* ═══ Production lane routing + rework targeting — single source of truth ═══

   The mapping from an op code to its board lane, and the W2-gate / Send-to-
   Rework decisions that hang off it, used to be copy-pasted across the board UI
   (Production.tsx), the store gates (productionStore.tsx) and their tests. That
   duplication is exactly what let the QC "Send to Rework" deadlock ship: one
   copy was patched, the others weren't. Everything that needs to know a card's
   lane or whether it touches the bench now imports from here, and the tests
   import the SAME functions — so the lane logic can never silently diverge
   between the gate, the handler and its regression test again. */

export type LaneOp = { code: string };

/* The lane an op code belongs to. Bench ops (BNH/SET/FIN/PLT/ENG/HLM) → BNH;
   print / tree / cast → PTBC; design → DSG; everything else (QC, BAT-QC,
   ship / pack, photo, …) → QBD. */
export function laneOf(opCode: string): string {
  if (opCode.startsWith("DSG")) return "DSG";
  if (opCode.startsWith("PRT") || opCode.startsWith("TRB") || opCode.startsWith("CAS")) return "PTBC";
  if (opCode.startsWith("BNH") || opCode.startsWith("SET") || opCode.startsWith("FIN") || opCode.startsWith("PLT") || opCode.startsWith("ENG") || opCode.startsWith("HLM")) return "BNH";
  return "QBD";
}

/* Does this workflow pass through the bench? Only a bench workflow can ever
   produce a W2 bench-weigh reading, so every W2 gate (completion, lane move,
   the Complete button, the drag hint) MUST skip a card with no bench op — else
   a casting-service batch or a design-only job deadlocks, demanding a weigh it
   can never record. */
export function hasBenchOp(ops: LaneOp[]): boolean {
  return ops.some((o) => laneOf(o.code) === "BNH");
}

/* Where a QC failure rewinds a card: the last *workable* op — the last bench op
   if the workflow has one, otherwise the last non-QC / non-ship (non-QBD) op —
   so the card lands somewhere it can actually be reworked instead of stranding
   on the finished QC step. Returns undefined only for a degenerate recipe of
   pure QC/ship ops (no seed workflow is like that); the caller must then leave
   the cursor where it is rather than force a move. The generic preserves the
   caller's richer op type (so `.label`, `.status`, … survive). */
export function pickReworkTarget<T extends LaneOp>(ops: T[]): T | undefined {
  const benchOps = ops.filter((o) => laneOf(o.code) === "BNH");
  if (benchOps.length > 0) return benchOps[benchOps.length - 1];
  const workOps = ops.filter((o) => laneOf(o.code) !== "QBD");
  return workOps[workOps.length - 1];
}

"use client";

/* ═══ StatusDocBoard — interactive Statuses × Documents reference ═══════
   The in-app port of the locked taxonomy board (was at
   /private/tmp/sprks-status-board/index.html during the 2026-04-25
   working session).

   What it shows:
   - 5 status group cards (AVL · WRK · HLD · SLD · INC) with the 24
     locked codes grouped underneath.
   - 6 doc groups on the right (Consignments · Purchases · Sales · Work ·
     Reports + Shipping demoted as sub-artefacts).
   - Click a status row → cross-highlight every doc that triggers it.
   - Click a doc row → cross-highlight every status it triggers.
   - Stone-level flags (4) listed under the status panel.

   This is read-only reference. The editable per-entity status config
   lives in Settings → Carats → Statuses (CaratsStatuses.tsx), which
   reads from the same STONE_STATUSES + STONE_FLAGS source.

   Source of truth for the lock: src/docs/STATUS_SEMANTICS.md §8. */

import { useMemo, useState } from "react";
import {
  STONE_STATUSES,
  STATUS_GROUP_META,
  STONE_FLAGS,
  type StatusGroup,
} from "@/data/carats-settings";
import { type DocSubtype } from "@/data/documents";
import { StatusChip } from "@/ui/shared/StatusChip";

/* ─── Doc registry — 13 standalone + 3 sub-artefacts ───
   Locked 2026-04-25. Source: STATUS_SEMANTICS.md §8.4. Mirrors the
   board's DOC_GROUPS shape; effect strings describe the side-effect
   in plain English (the runtime side-effect map is documents.ts
   STATUS_SIDE_EFFECTS — kept here for narrative). */
type DocRow = {
  code: DocSubtype;
  label: string;
  dir: "in" | "out";
  effect: string;
  /** True for DN/RN/SS — children of parent docs, NOT in the kanban. */
  subArtefact?: boolean;
};
type DocGroupDef = { id: string; name: string; rows: DocRow[]; subArtefact?: boolean };

const DOC_GROUPS: DocGroupDef[] = [
  { id: "consignments", name: "Consignments", rows: [
    { code: "CI", label: "Consignment In",                     dir: "in",  effect: "AVL-CI" },
    { code: "CO", label: "Consignment Out (any consignee)",    dir: "out", effect: "HLD-CO · sub = consigneeRef" },
  ]},
  { id: "purchases", name: "Purchases", rows: [
    { code: "PS", label: "Purchase Slip",                      dir: "in",  effect: "AVL-INS · own=OS" },
    { code: "PI", label: "Purchase Invoice",                   dir: "in",  effect: "AVL-AI or AVL-AP per terms" },
    { code: "BQ", label: "Buy Quote (anyone selling to us)",   dir: "out", effect: "— (artefact of AVL-PN, not a trigger)" },
  ]},
  { id: "sales", name: "Sales", rows: [
    { code: "PF", label: "Pro Forma Invoice",                  dir: "out", effect: "HLD-PF" },
    { code: "SI", label: "Sales Invoice",                      dir: "out", effect: "SLD-AP → SLD on bank match" },
    /* SN retired 2026-05-06 — short-term memos use CO with optional memoExpiry; status is HLD-CO. */
    { code: "CN", label: "Credit Note (reversal)",             dir: "out", effect: "AVL-INS" },
  ]},
  { id: "work", name: "Work", rows: [
    { code: "WO",  label: "Work Order",                         dir: "out", effect: "AVL-INS on commit · linked CO drives HLD-CO during the trip. Client-owned pieces flagged via `clientProperty` field on the WO (CWR doc subtype retired 2026-05-05)." },
  ]},
  { id: "reports", name: "Reports", rows: [
    { code: "VR", label: "Valuation Report",                   dir: "out", effect: "—" },
    { code: "ST", label: "Statement (incident)",               dir: "out", effect: "INC-BR or INC-LS · per ST.incidentType (required radio at commit)" },
  ]},
  { id: "shipping", name: "Shipping · sub-artefacts only", subArtefact: true, rows: [
    { code: "DN", label: "Delivery Note",                      dir: "out", effect: "child of SI / CO / WO / CWR · drives parent.shipmentStatus" },
    { code: "RN", label: "Return Note",                        dir: "in",  effect: "child of CO / WO / CWR" },
    { code: "SS", label: "Shipping Slip",                      dir: "out", effect: "child of any outbound doc" },
  ]},
];

/* ─── Locked doc → status map — STATUS_SEMANTICS.md §8.4 ───
   Hardcoded per the 2026-04-25 lock. NOT derived from documents.ts
   STATUS_SIDE_EFFECTS — that map still points at pre-lock targets
   (e.g. PI → AVL-INS) and conflates the runtime simplification with
   the design intent. The runtime map will migrate separately on
   Ife's side; the canonical relationship lives here. */
const LOCKED_DOC_TO_STATUS: Record<string, string[]> = {
  CI:  ["AVL-CI"],
  CO:  ["HLD-CO"],
  PS:  ["AVL-INS"],
  PI:  ["AVL-AI", "AVL-AP"],     // per terms (paid-on-receipt vs paid-on-terms)
  BQ:  [],                        // artefact of AVL-PN, no state trigger
  PF:  ["HLD-PF"],
  SI:  ["SLD-AP", "SLD"],         // SLD-AP on commit, settles to SLD on bank match
  SN:  ["HLD-SN"],
  CN:  ["AVL-INS"],               // credit-note reversal
  /* WO drives every WRK-* state during its lifecycle (LAB / POL / TRT /
     MED / BOI / STD), and finally AVL-INS on commit. The intermediate
     states fire as the stone moves through the work, not just on commit. */
  WO:  ["WRK-LAB", "WRK-POL", "WRK-TRT", "WRK-MED", "WRK-BOI", "WRK-STD", "AVL-INS"],
  CWR: ["WRK-LAB", "WRK-POL", "WRK-TRT", "WRK-MED", "WRK-BOI", "WRK-STD", "AVL-INS"],
  VR:  [],                        // valuation report — no state effect
  ST:  ["INC-BR", "INC-LS"],      // per ST.incidentType radio at commit
  DN:  [],                        // sub-artefact — drives parent.shipmentStatus
  RN:  ["WRK-RCV"],               // return arrives → universal QC gate
  SS:  [],                        // sub-artefact
};

function buildCrossRef() {
  const docToStatuses: Record<string, Set<string>> = {};
  const statusToDocs: Record<string, Set<string>> = {};
  for (const [doc, statuses] of Object.entries(LOCKED_DOC_TO_STATUS)) {
    docToStatuses[doc] = new Set(statuses);
    for (const s of statuses) {
      (statusToDocs[s] = statusToDocs[s] || new Set()).add(doc);
    }
  }
  return { docToStatuses, statusToDocs };
}

const STATUS_GROUP_ORDER: StatusGroup[] = ["AVL", "WRK", "HLD", "SLD", "INC"];

/* Per-status example fixtures removed 2026-04-25 — the mini-table inside
   the Knowledge Base modal didn't carry enough context to be useful (cramped
   column layout, no entity / time-in-status / counterparty linkage).
   Examples will return as live-filtered seed data once src/data/stones.ts
   is migrated to the locked taxonomy and the Singles row primitive can
   be reused inline here. */

/* ─── Component ─── */

export function StatusDocBoard() {
  const { docToStatuses, statusToDocs } = useMemo(buildCrossRef, []);
  const [highlightedCode, setHighlightedCode] = useState<string | null>(null);

  const activeStatuses = useMemo(
    () => STONE_STATUSES.filter((s) => !s.deprecated),
    []
  );

  /* The set of items highlighted for the current selection — works in
     both directions (status → docs and doc → statuses). */
  const linkedSet = useMemo(() => {
    if (!highlightedCode) return new Set<string>();
    return new Set([
      ...(statusToDocs[highlightedCode] ?? []),
      ...(docToStatuses[highlightedCode] ?? []),
    ]);
  }, [highlightedCode, statusToDocs, docToStatuses]);

  const isHighlighted = (code: string) =>
    highlightedCode === code || linkedSet.has(code);

  const onClickCode = (code: string) => {
    setHighlightedCode((cur) => (cur === code ? null : code));
  };

  return (
    <div className="my-4 space-y-3">
      {/* ── Hero ── */}
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <div>
          <div className="text-[13px] font-semibold text-gray-900">Statuses × Documents</div>
          <div className="text-[11px] text-gray-500 mt-0.5">
            Locked taxonomy · 5 groups · 24 codes · 4 stone flags · 13 docs + 3 sub-artefacts.
            Click any chip to cross-highlight its links.
          </div>
        </div>
        {highlightedCode && (
          <button
            type="button"
            onClick={() => setHighlightedCode(null)}
            className="text-[10px] text-gray-500 hover:text-gray-700 px-2 py-1 border border-gray-200 rounded hover:bg-gray-50"
          >
            Clear ⨯
          </button>
        )}
      </div>

      {/* ── Manual-fallback principle banner ── */}
      <div className="text-[10.5px] text-amber-800 dark:text-amber-300 bg-amber-50/60 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 rounded px-3 py-2 leading-relaxed">
        <span className="font-semibold">Universal principle:</span> every status transition has a Manual fallback.
        Pick a status or doc on either side and click — its links highlight on the other side. <code className="text-[9px] bg-white px-1 rounded border border-amber-100 dark:border-amber-800/50">Manual</code> is always available alongside the automated triggers, with user attribution + reason recorded.
      </div>

      {/* ── Two-column board ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        {/* ── Statuses panel ── */}
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-baseline gap-2">
            <span className="text-[12px] font-semibold text-gray-900">Statuses</span>
            <span className="text-[10px] text-gray-400">{activeStatuses.length} codes · 5 groups</span>
          </div>
          {STATUS_GROUP_ORDER.map((groupKey) => {
            const meta = STATUS_GROUP_META[groupKey];
            const codes = activeStatuses.filter((s) => s.group === groupKey);
            return (
              <StatusGroupCard
                key={groupKey}
                groupKey={groupKey}
                meta={meta}
                codes={codes}
                isHighlighted={isHighlighted}
                onClickCode={onClickCode}
                linkedDocCount={(code: string) => statusToDocs[code]?.size ?? 0}
              />
            );
          })}
        </div>

        {/* ── Documents panel ── */}
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-baseline gap-2">
            <span className="text-[12px] font-semibold text-gray-900">Documents</span>
            <span className="text-[10px] text-gray-400">13 kanban + 3 sub-artefacts</span>
          </div>
          {DOC_GROUPS.map((g) => (
            <DocGroupCard
              key={g.id}
              group={g}
              isHighlighted={isHighlighted}
              onClickCode={onClickCode}
              linkedStatusCount={(code: string) => docToStatuses[code]?.size ?? 0}
            />
          ))}
        </div>
      </div>

      {/* ── Stone-level flags ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-baseline gap-2">
          <span className="text-[12px] font-semibold text-gray-900">Stone-level flags</span>
          <span className="text-[10px] text-gray-400">{STONE_FLAGS.length} flags · orthogonal to status</span>
        </div>
        <div className="divide-y divide-gray-50">
          {STONE_FLAGS.map((f) => {
            const scopeLabel = f.scope === "singles" ? "Singles only" : "Singles + Parcels";
            const scopeColor = f.scope === "singles" ? "text-blue-600 bg-blue-50 border-blue-100" : "text-emerald-600 bg-emerald-50 border-emerald-100";
            return (
              <div key={f.code} className="flex items-start gap-3 px-3 py-2">
                <span className="font-mono text-[10px] text-gray-500 w-24 mt-0.5 shrink-0">{f.code}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-gray-800 font-medium">{f.label}</span>
                    <span className={`text-[8px] font-semibold px-1.5 py-0.5 rounded border ${scopeColor}`}>{scopeLabel}</span>
                  </div>
                  <div className="text-[10px] text-gray-500 mt-0.5 leading-relaxed">{f.desc}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed pt-1">
        Source of truth: <code className="text-[9px] bg-gray-50 px-1 rounded">src/docs/STATUS_SEMANTICS.md §8</code> · data live in <code className="text-[9px] bg-gray-50 px-1 rounded">src/data/carats-settings.ts</code> + <code className="text-[9px] bg-gray-50 px-1 rounded">src/data/documents.ts</code>.
        Editable in Settings → Carats → Statuses.
      </div>
    </div>
  );
}

/* ─── Subcomponents ─── */

function StatusGroupCard({
  groupKey,
  meta,
  codes,
  isHighlighted,
  onClickCode,
  linkedDocCount,
}: {
  groupKey: StatusGroup;
  meta: { label: string; color: string; desc: string };
  codes: typeof STONE_STATUSES;
  isHighlighted: (code: string) => boolean;
  onClickCode: (code: string) => void;
  linkedDocCount: (code: string) => number;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="border-b border-gray-100 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 text-left"
      >
        <span
          className="inline-block w-2.5 h-2.5 rounded-sm shrink-0"
          style={{ backgroundColor: meta.color }}
        />
        <span className="text-[10px] font-semibold text-gray-700 uppercase tracking-wider">{groupKey}</span>
        <span className="text-[10px] text-gray-500 flex-1 truncate">{meta.label} · {meta.desc}</span>
        <span className="text-[9px] text-gray-400 shrink-0">{codes.length}</span>
        <span className={`text-[9px] text-gray-400 transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && (
        <div className="divide-y divide-gray-50">
          {codes.map((s) => {
            const hit = isHighlighted(s.code);
            const docCount = linkedDocCount(s.code);
            return (
              <button
                key={s.code}
                type="button"
                onClick={() => onClickCode(s.code)}
                className={
                  "w-full flex items-center gap-3 px-3 py-1.5 text-left transition-colors " +
                  (hit
                    ? "bg-amber-100/70 dark:bg-amber-900/30 ring-1 ring-amber-300 dark:ring-amber-700"
                    : "hover:bg-gray-50")
                }
                style={{ height: 32 }}
              >
                <StatusChip code={s.code} bare />
                <span className="text-[11px] text-gray-700 flex-1 min-w-0 truncate">{s.label}</span>
                <span className="text-[9px] text-gray-300 shrink-0 w-12 text-right tabular-nums">
                  {docCount > 0 ? `${docCount} doc${docCount > 1 ? "s" : ""}` : "—"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function DocGroupCard({
  group,
  isHighlighted,
  onClickCode,
  linkedStatusCount,
}: {
  group: DocGroupDef;
  isHighlighted: (code: string) => boolean;
  onClickCode: (code: string) => void;
  linkedStatusCount: (code: string) => number;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className={"border-b border-gray-100 last:border-b-0 " + (group.subArtefact ? "bg-gray-50/30" : "")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 text-left"
      >
        <span className={`text-[10px] font-semibold uppercase tracking-wider ${group.subArtefact ? "text-gray-400" : "text-gray-700"}`}>
          {group.name}
        </span>
        {group.subArtefact && (
          <span className="text-[8px] font-semibold tracking-wider uppercase text-gray-400 px-1.5 py-0.5 border border-dashed border-gray-300 rounded">
            not in kanban
          </span>
        )}
        <span className="flex-1" />
        <span className="text-[9px] text-gray-400 shrink-0">{group.rows.length}</span>
        <span className={`text-[9px] text-gray-400 transition-transform ${open ? "rotate-90" : ""}`}>›</span>
      </button>
      {open && (
        <div className="divide-y divide-gray-50">
          {group.rows.map((d) => {
            const hit = isHighlighted(d.code);
            const statusCount = linkedStatusCount(d.code);
            return (
              <button
                key={d.code}
                type="button"
                onClick={() => onClickCode(d.code)}
                className={
                  "w-full grid items-center gap-2 px-3 py-1.5 text-left transition-colors " +
                  (hit
                    ? "bg-amber-100/70 dark:bg-amber-900/30 ring-1 ring-amber-300 dark:ring-amber-700"
                    : "hover:bg-gray-50") +
                  (group.subArtefact ? " opacity-60" : "")
                }
                style={{ gridTemplateColumns: "44px 1fr 30px auto", height: 32 }}
              >
                <span className="font-mono text-[10.5px] font-semibold text-gray-700 tracking-tight">
                  {d.code}
                </span>
                <span className="text-[11px] text-gray-700 truncate">{d.label}</span>
                <span className={"text-[9px] font-semibold uppercase tracking-wider " + (d.dir === "in" ? "text-emerald-600" : "text-blue-600")}>
                  {d.dir}
                </span>
                <span className="text-[9px] text-gray-400 shrink-0 w-9 text-right tabular-nums">
                  {statusCount > 0 ? `${statusCount} ↔` : "—"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

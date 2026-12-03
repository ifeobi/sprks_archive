"use client";

/* ═══ SystemMapBoard — visual System Map renderer for the KB ═══════════
   The "How SPRKS works" reference, made interactive.

   What it shows:
   - 3 horizontal lanes stacked top to bottom: Commercial · Execution ·
     Configuration. Each lane has a coloured left band. Lanes cascade
     in with a 100ms-staggered fade on first mount.
   - 14 node cards distributed across lanes. Each card shows label, role,
     per-entity availability badges (BR / OJ / GD), optional traits
     ("OJ only"), a live-count pill (top-right), and optional auto-doc
     chips when the layer toggle is on.
   - Filter chips at the top — All · BR · OJ · GD · Cross-entity. Active
     filter dims non-matching nodes without hiding them (keeps spatial
     consistency).
   - Flow chips below filters — Sales · Service · Internal · Commission ·
     Returns. Picking a flow walks an ordered path through the spine,
     colouring its nodes + arrows in the flow accent and dimming the
     rest. Hover any chip → tooltip with the flow description.
   - Layer toggle on the right of the flow row — currently one toggle
     ("Auto-docs") that overlays the doc codes each node auto-produces
     onto the cards.
   - SVG arrow overlay drawing the spine + secondary connections. Solid
     for primary, dashed for secondary. Arrows fade in/out based on the
     focused node and active flow.
   - Hover any card → that card + its connected neighbours (incoming +
     outgoing) stay vivid; everything else dims. The arrows touching the
     focused card get full-opacity stroke + an inline label ("spawns",
     "produces", etc.).
   - Click any card with a `concept` link → opens that node's KB entry
     in the same modal.

   Source of truth:
   - Brief: src/docs/briefs/system-map.md (the canonical spec)
   - Config: src/data/knowledge-base/system-map.ts (nodes, lanes, arrows,
     flows, filters — change here to update the rendering, no code edit
     required)
   ═══════════════════════════════════════════════════════════════════ */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  SYSTEM_MAP_ARROWS,
  SYSTEM_MAP_FILTERS,
  SYSTEM_MAP_FLOWS,
  SYSTEM_MAP_LANES,
  SYSTEM_MAP_NODES,
  type Entity,
  type SystemMapArrow,
  type SystemMapFlow,
  type SystemMapLane,
  type SystemMapNode,
} from "@/data/knowledge-base/system-map";

/* Entity badge meta — matches CLAUDE.md entity-color lock
   (BR emerald · OJ blue · GD orange). The `full` field powers the
   hover tooltip on each pill. */
const ENTITY_META: Record<Entity, { label: string; color: string; full: string }> = {
  br: { label: "BR", color: "#10b981", full: "SampleTradingCo · diamond trading · USD" },
  oj: { label: "OJ", color: "#3b82f6", full: "SampleJewelryCo · jewelry production + e-commerce · EUR" },
  gd: { label: "GD", color: "#f97316", full: "SampleRetailCo · Paris retail · EUR" },
};

/* Count tone → pill colours. Active = emerald, warning = amber,
   critical = red, default (undefined) = gray. */
const COUNT_TONE: Record<"active" | "warning" | "critical", { bg: string; fg: string }> = {
  active: { bg: "#10b98115", fg: "#047857" },
  warning: { bg: "#f59e0b22", fg: "#b45309" },
  critical: { bg: "#ef444415", fg: "#b91c1c" },
};
const COUNT_DEFAULT = { bg: "#f3f4f6", fg: "#374151" };

/* Hover/click neighbour set — derived from focused node + arrows. */
type Neighbours = {
  incoming: Set<string>;
  outgoing: Set<string>;
  both: Set<string>;
};

/* Computed arrow with SVG path coordinates. */
type ComputedArrow = SystemMapArrow & {
  path: string;
  labelX: number;
  labelY: number;
};

/* ─── Component ─── */

export function SystemMapBoard({
  onOpenConcept,
}: {
  onOpenConcept?: (id: string) => void;
}) {
  const [activeFilter, setActiveFilter] = useState<string>("all");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [flowId, setFlowId] = useState<string | null>(null);
  const [showAutoDocs, setShowAutoDocs] = useState<boolean>(false);
  const [mounted, setMounted] = useState<boolean>(false);
  /* The 3D code galaxy is served by the local pages server on Ben's machine
     (localhost:8899) — only reachable when the app itself runs on localhost.
     Hidden everywhere else so no operator ever sees a dead link. */
  const [onLocalhost, setOnLocalhost] = useState<boolean>(false);

  /* Refs + layout-version state — drive the arrow-overlay re-measure. */
  const containerRef = useRef<HTMLDivElement>(null);
  const nodeRefsRef = useRef<Map<string, HTMLElement>>(new Map());
  const [layoutVersion, setLayoutVersion] = useState(0);

  /* Filter logic. */
  const filter = useMemo(
    () =>
      SYSTEM_MAP_FILTERS.find((f) => f.id === activeFilter) ??
      SYSTEM_MAP_FILTERS[0],
    [activeFilter]
  );
  const isShown = useCallback(
    (node: SystemMapNode) => filter.shows(node),
    [filter]
  );

  /* Selected flow + derived sets. flowNodes = node IDs in the flow;
     flowArrowKeys = "from->to" keys for consecutive pairs in the flow
     (used to highlight arrows on the flow path). */
  const selectedFlow = useMemo<SystemMapFlow | null>(
    () => (flowId ? SYSTEM_MAP_FLOWS.find((f) => f.id === flowId) ?? null : null),
    [flowId]
  );
  const flowNodes = useMemo<Set<string> | null>(
    () => (selectedFlow ? new Set(selectedFlow.nodes) : null),
    [selectedFlow]
  );
  const flowArrowKeys = useMemo<Set<string> | null>(() => {
    if (!selectedFlow) return null;
    const set = new Set<string>();
    for (let i = 0; i < selectedFlow.nodes.length - 1; i++) {
      set.add(`${selectedFlow.nodes[i]}->${selectedFlow.nodes[i + 1]}`);
    }
    return set;
  }, [selectedFlow]);

  /* Neighbour set for the focused node — drives card dimming + arrow
     highlighting. */
  const neighbours = useMemo<Neighbours | null>(() => {
    if (!focusedId) return null;
    const incoming = new Set<string>();
    const outgoing = new Set<string>();
    for (const a of SYSTEM_MAP_ARROWS) {
      if (a.from === focusedId) outgoing.add(a.to);
      if (a.to === focusedId) incoming.add(a.from);
    }
    return {
      incoming,
      outgoing,
      both: new Set([...incoming, ...outgoing]),
    };
  }, [focusedId]);

  /* Stable ref-registration callback for NodeCard. Each card calls
     `registerNodeRef(id, el)` on mount and `(id, null)` on unmount.
     We bump `layoutVersion` so the arrow overlay re-measures. */
  const registerNodeRef = useCallback(
    (id: string, el: HTMLElement | null) => {
      if (el) nodeRefsRef.current.set(id, el);
      else nodeRefsRef.current.delete(id);
      setLayoutVersion((v) => v + 1);
    },
    []
  );

  /* ResizeObserver — redraw arrows on container/window resize. */
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver(() => setLayoutVersion((v) => v + 1));
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  /* Mount flag — drives the staggered lane fade-in on first render. */
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    setOnLocalhost(window.location.hostname === "localhost");
    return () => cancelAnimationFrame(id);
  }, []);

  /* Hover handlers — set/clear focus on enter/leave. */
  const onNodeEnter = useCallback((id: string) => setFocusedId(id), []);
  const onNodeLeave = useCallback(() => setFocusedId(null), []);

  const hasActiveControls =
    activeFilter !== "all" || flowId !== null || showAutoDocs;

  return (
    <div className="my-4 space-y-3">
      {/* ── Hero ── */}
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <div>
          <div className="text-[13px] font-semibold text-gray-900">
            SPRKS — How it all connects
          </div>
          <div className="text-[11px] text-gray-500 mt-0.5">
            {SYSTEM_MAP_NODES.length} nodes · {SYSTEM_MAP_LANES.length} lanes ·{" "}
            {SYSTEM_MAP_ARROWS.length} connections. Hover any card to
            spotlight its neighbours · click to drill in · pick a Flow to
            walk the path of one journey through the spine.
          </div>
        </div>
        {hasActiveControls && (
          <button
            type="button"
            onClick={() => {
              setActiveFilter("all");
              setFlowId(null);
              setShowAutoDocs(false);
            }}
            className="text-[10px] text-gray-500 hover:text-gray-700 px-2 py-1 border border-gray-200 rounded hover:bg-gray-50"
          >
            Reset view ⨯
          </button>
        )}
      </div>

      {/* ── Filter chips (entity scope) ── */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[10px] text-gray-500 mr-1 shrink-0">Entity:</span>
        {SYSTEM_MAP_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setActiveFilter(f.id)}
            title={
              f.id === "cross-entity"
                ? "Show only nodes that participate in cross-entity Inquiry flows"
                : f.id === "all"
                ? "Show all nodes regardless of entity"
                : `Show what's available at ${f.label}`
            }
            className={
              "text-[10.5px] font-medium px-2.5 py-1 rounded-full border transition-colors " +
              (activeFilter === f.id
                ? "bg-gray-900 text-white border-gray-900"
                : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50")
            }
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* ── Flow chips (path) + Layer toggle ── */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] text-gray-500 mr-1 shrink-0">Flow:</span>
          {SYSTEM_MAP_FLOWS.map((f) => {
            const isActive = flowId === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFlowId(isActive ? null : f.id)}
                title={f.description}
                className={
                  "text-[10.5px] font-medium px-2.5 py-1 rounded-full border transition-colors flex items-center gap-1 " +
                  (isActive
                    ? "text-white"
                    : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50")
                }
                style={
                  isActive
                    ? { backgroundColor: f.color, borderColor: f.color }
                    : undefined
                }
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: isActive ? "#ffffff" : f.color }}
                />
                {f.label}
                {f.badge && (
                  <span
                    className={
                      "text-[8px] font-semibold uppercase tracking-wider " +
                      (isActive ? "opacity-80" : "")
                    }
                    style={isActive ? undefined : { color: f.color }}
                  >
                    {f.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-gray-500 mr-1 shrink-0">Layer:</span>
          <button
            type="button"
            onClick={() => setShowAutoDocs((v) => !v)}
            title="Show the document codes each node auto-produces (BQ · PI · SI · DN · CO · CI · WR)"
            className={
              "text-[10.5px] font-medium px-2.5 py-1 rounded-full border transition-colors flex items-center gap-1 " +
              (showAutoDocs
                ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50")
            }
          >
            <span className={showAutoDocs ? "text-emerald-600" : "text-gray-400"}>
              {showAutoDocs ? "✓" : "·"}
            </span>
            Auto-docs
          </button>
          {onLocalhost && (
            <a
              href="http://localhost:8899/sprks/graphify-3d.html"
              target="_blank"
              rel="noreferrer"
              title="The live 3D map of the SPRKS code — every piece as a star, connections as light. Auto-updates with every change that lands."
              className="text-[10.5px] font-medium px-2.5 py-1 rounded-full border transition-colors flex items-center gap-1 bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: "#22d3ee" }}
              />
              3D galaxy
              <span className="text-gray-400">↗</span>
            </a>
          )}
        </div>
      </div>

      {/* ── Active flow caption (only when a flow is picked) ── */}
      {selectedFlow && (
        <div
          className="text-[11px] px-3 py-1.5 rounded border-l-4 bg-gray-50/60 leading-snug"
          style={{ borderLeftColor: selectedFlow.color }}
        >
          <span className="font-semibold" style={{ color: selectedFlow.color }}>
            {selectedFlow.label} flow:
          </span>{" "}
          <span className="text-gray-600">{selectedFlow.description}</span>
        </div>
      )}

      {/* ── Lanes container with arrow overlay ── */}
      <div ref={containerRef} className="relative">
        {/* Lanes (z-0, beneath the arrows) */}
        <div className="space-y-3 relative" style={{ zIndex: 0 }}>
          {SYSTEM_MAP_LANES.map((lane, laneIndex) => {
            const laneNodes = SYSTEM_MAP_NODES.filter(
              (n) => n.lane === lane.id
            );
            return (
              <LaneBlock
                key={lane.id}
                lane={lane}
                nodes={laneNodes}
                isShown={isShown}
                onOpenConcept={onOpenConcept}
                registerNodeRef={registerNodeRef}
                focusedId={focusedId}
                neighbours={neighbours}
                flowNodes={flowNodes}
                flowColor={selectedFlow?.color ?? null}
                showAutoDocs={showAutoDocs}
                onNodeEnter={onNodeEnter}
                onNodeLeave={onNodeLeave}
                mounted={mounted}
                enterDelay={laneIndex * 100}
              />
            );
          })}
        </div>
        {/* Arrow overlay (z-10, on top, pointer-events-none) */}
        <ArrowOverlay
          containerRef={containerRef}
          nodeRefsRef={nodeRefsRef}
          focusedId={focusedId}
          flowArrowKeys={flowArrowKeys}
          flowColor={selectedFlow?.color ?? null}
          version={layoutVersion}
        />
      </div>

      {/* ── Footer ── */}
      <div className="text-[10px] text-gray-400 leading-relaxed pt-1">
        Source of truth:{" "}
        <code className="text-[9px] bg-gray-50 px-1 rounded">
          src/docs/briefs/system-map.md
        </code>
        . Config:{" "}
        <code className="text-[9px] bg-gray-50 px-1 rounded">
          src/data/knowledge-base/system-map.ts
        </code>
        . Counts shown are placeholder samples — wired to live data in a
        later round.
      </div>
    </div>
  );
}

/* ─── Subcomponents ─── */

function LaneBlock({
  lane,
  nodes,
  isShown,
  onOpenConcept,
  registerNodeRef,
  focusedId,
  neighbours,
  flowNodes,
  flowColor,
  showAutoDocs,
  onNodeEnter,
  onNodeLeave,
  mounted,
  enterDelay,
}: {
  lane: SystemMapLane;
  nodes: SystemMapNode[];
  isShown: (n: SystemMapNode) => boolean;
  onOpenConcept?: (id: string) => void;
  registerNodeRef: (id: string, el: HTMLElement | null) => void;
  focusedId: string | null;
  neighbours: Neighbours | null;
  flowNodes: Set<string> | null;
  flowColor: string | null;
  showAutoDocs: boolean;
  onNodeEnter: (id: string) => void;
  onNodeLeave: () => void;
  mounted: boolean;
  enterDelay: number;
}) {
  const visibleCount = nodes.filter(isShown).length;
  return (
    <div
      className="bg-white border border-gray-200 rounded-lg overflow-hidden"
      style={{
        opacity: mounted ? 1 : 0,
        transform: mounted ? "translateY(0)" : "translateY(8px)",
        transition: `opacity 400ms ease ${enterDelay}ms, transform 400ms ease ${enterDelay}ms`,
      }}
    >
      {/* Lane header with coloured left band */}
      <div
        className="px-3 py-2 border-b border-gray-200 flex items-baseline gap-2"
        style={{
          borderLeftWidth: 4,
          borderLeftStyle: "solid",
          borderLeftColor: lane.color,
        }}
      >
        <span className="text-[12px] font-semibold text-gray-900">
          {lane.label}
        </span>
        <span className="text-[10px] text-gray-500 flex-1 truncate">
          {lane.sub}
        </span>
        <span className="text-[10px] text-gray-400 shrink-0 tabular-nums">
          {visibleCount} of {nodes.length}
        </span>
      </div>
      {/* Node grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 p-3 bg-gray-50/30">
        {nodes.map((n) => (
          <NodeCard
            key={n.id}
            node={n}
            laneColor={lane.color}
            shown={isShown(n)}
            onOpenConcept={onOpenConcept}
            registerNodeRef={registerNodeRef}
            focusedId={focusedId}
            neighbours={neighbours}
            flowMember={flowNodes ? flowNodes.has(n.id) : null}
            flowColor={flowColor}
            showAutoDocs={showAutoDocs}
            onNodeEnter={onNodeEnter}
            onNodeLeave={onNodeLeave}
          />
        ))}
      </div>
    </div>
  );
}

function NodeCard({
  node,
  laneColor,
  shown,
  onOpenConcept,
  registerNodeRef,
  focusedId,
  neighbours,
  flowMember,
  flowColor,
  showAutoDocs,
  onNodeEnter,
  onNodeLeave,
}: {
  node: SystemMapNode;
  laneColor: string;
  shown: boolean;
  onOpenConcept?: (id: string) => void;
  registerNodeRef: (id: string, el: HTMLElement | null) => void;
  focusedId: string | null;
  neighbours: Neighbours | null;
  /** null = no flow active; true = node is in flow; false = node is not in flow */
  flowMember: boolean | null;
  flowColor: string | null;
  showAutoDocs: boolean;
  onNodeEnter: (id: string) => void;
  onNodeLeave: () => void;
}) {
  const accent = node.color ?? laneColor;
  const clickable = !!node.concept && !!onOpenConcept;

  /* Visual states. */
  const isFocused = focusedId === node.id;
  const isNeighbour =
    !!focusedId && !isFocused && (neighbours?.both.has(node.id) ?? false);
  const isDimmedByFocus = !!focusedId && !isFocused && !isNeighbour;
  const isDimmedByFilter = !shown;
  const isDimmedByFlow = flowMember === false;
  const isInFlow = flowMember === true;

  /* Stable ref callback. */
  const refCb = useCallback(
    (el: HTMLButtonElement | null) => {
      registerNodeRef(node.id, el);
    },
    [node.id, registerNodeRef]
  );

  const onClick = () => {
    if (clickable && node.concept) onOpenConcept!(node.concept);
  };

  /* Compose opacity. Filter-dim takes precedence over flow-dim takes
     precedence over focus-dim (filter intent strongest). */
  let opacity = 1;
  if (isDimmedByFilter) opacity = 0.3;
  else if (isDimmedByFlow) opacity = 0.32;
  else if (isDimmedByFocus) opacity = 0.4;

  /* Border. */
  const borderColor = isDimmedByFilter
    ? "#e5e7eb"
    : isFocused
    ? accent
    : `${accent}33`;

  /* Stack of visual highlights — focus glow > flow ring > neighbour ring. */
  const focusGlow = isFocused
    ? `0 0 0 2px ${accent}33, 0 6px 14px ${accent}26`
    : undefined;
  const flowRing =
    isInFlow && flowColor && !isFocused
      ? `0 0 0 2px ${flowColor}80, 0 4px 10px ${flowColor}26`
      : undefined;
  const neighbourRing =
    isNeighbour && flowMember == null
      ? neighbours?.incoming.has(node.id)
        ? "0 0 0 2px rgba(59,130,246,0.35)"
        : "0 0 0 2px rgba(16,185,129,0.35)"
      : undefined;

  /* Compose tooltip — explain dimming reason on dimmed cards. */
  const dimReasons: string[] = [];
  if (isDimmedByFilter) dimReasons.push("not at this entity");
  if (isDimmedByFlow) dimReasons.push("not on this flow");
  const titleAttr = dimReasons.length
    ? `${node.label} — ${dimReasons.join(" · ")}`
    : clickable
    ? `${node.label} — click to read`
    : node.label;

  /* Count tone. */
  const countMeta = node.count
    ? COUNT_TONE[node.count.tone ?? "active"] ?? COUNT_DEFAULT
    : null;
  const countTitle = node.count
    ? node.count.label
      ? `${node.count.value} ${node.count.label}`
      : `${node.count.value}`
    : undefined;

  return (
    <button
      ref={refCb}
      type="button"
      onClick={onClick}
      onMouseEnter={() => onNodeEnter(node.id)}
      onMouseLeave={onNodeLeave}
      onFocus={() => onNodeEnter(node.id)}
      onBlur={onNodeLeave}
      disabled={!clickable}
      title={titleAttr}
      className={
        "text-left group rounded bg-white relative " +
        (clickable ? "hover:shadow-md cursor-pointer" : "cursor-default") +
        (isDimmedByFilter ? " grayscale" : "")
      }
      style={{
        /* Longhand-only border to avoid React's "shorthand conflicts
           with borderLeft*" warning during re-renders. */
        borderTopWidth: 1,
        borderRightWidth: 1,
        borderBottomWidth: 1,
        borderLeftWidth: 3,
        borderStyle: "solid",
        borderTopColor: borderColor,
        borderRightColor: borderColor,
        borderBottomColor: borderColor,
        borderLeftColor: isDimmedByFilter ? "#e5e7eb" : accent,
        opacity,
        boxShadow: focusGlow ?? flowRing ?? neighbourRing,
        transform: isFocused ? "scale(1.02)" : undefined,
        zIndex: isFocused ? 20 : isNeighbour || isInFlow ? 15 : "auto",
        transition:
          "opacity 150ms, transform 150ms, box-shadow 150ms, border-color 150ms",
      }}
    >
      <div className="px-2.5 py-2">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <span className="text-[11.5px] font-semibold text-gray-900 truncate">
            {node.label}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {/* Live count pill */}
            {node.count && countMeta && (
              <span
                title={countTitle}
                className="text-[9px] font-semibold tabular-nums px-1.5 py-0.5 rounded"
                style={{
                  color: countMeta.fg,
                  backgroundColor: countMeta.bg,
                }}
              >
                {node.count.value}
              </span>
            )}
            {/* Trait badge ("OJ only" etc) */}
            {node.badge && (
              <span
                className="text-[8px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded"
                style={{
                  color: accent,
                  backgroundColor: accent + "15",
                  border: `1px solid ${accent}33`,
                }}
              >
                {node.badge}
              </span>
            )}
          </div>
        </div>
        <div className="text-[10px] text-gray-500 leading-snug">{node.sub}</div>
        {/* Per-entity badges (BR / OJ / GD pills) — with hover tooltip */}
        {node.entities.length > 0 && (
          <div className="flex items-center gap-1 mt-1.5">
            {node.entities.map((e) => {
              const meta = ENTITY_META[e];
              return (
                <span
                  key={e}
                  title={meta.full}
                  className="text-[8px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded cursor-help"
                  style={{
                    color: meta.color,
                    backgroundColor: meta.color + "15",
                  }}
                >
                  {meta.label}
                </span>
              );
            })}
          </div>
        )}
        {/* Auto-docs layer — chip cluster of doc codes this node spawns */}
        {showAutoDocs && node.producesDocs && node.producesDocs.length > 0 && (
          <div
            className="mt-1.5 flex items-center gap-1 flex-wrap"
            title={`Auto-spawns: ${node.producesDocs.join(" · ")}`}
          >
            <span className="text-[8px] text-gray-400">→</span>
            {node.producesDocs.map((d) => (
              <span
                key={d}
                className="text-[8px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100"
              >
                {d}
              </span>
            ))}
          </div>
        )}
        {/* Footer row — varies with state (focused / neighbour / flow) */}
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[9px] text-gray-400 min-h-[12px]">
          {isFocused && neighbours ? (
            <span className="flex gap-2 font-medium">
              {neighbours.incoming.size > 0 && (
                <span className="text-blue-600">
                  ← {neighbours.incoming.size}
                </span>
              )}
              {neighbours.outgoing.size > 0 && (
                <span className="text-emerald-600">
                  {neighbours.outgoing.size} →
                </span>
              )}
            </span>
          ) : isNeighbour ? (
            <span className="font-medium">
              {neighbours?.incoming.has(node.id) ? (
                <span className="text-blue-600">↗ feeds focus</span>
              ) : (
                <span className="text-emerald-600">↘ from focus</span>
              )}
            </span>
          ) : isInFlow && flowColor ? (
            <span
              className="font-semibold uppercase tracking-wider"
              style={{ color: flowColor, fontSize: 8.5 }}
            >
              ● on flow
            </span>
          ) : (
            <span />
          )}
          {clickable && !isFocused && (
            <span className="opacity-0 group-hover:opacity-100 transition-opacity ml-auto">
              Open →
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

/* ─── Arrow overlay ───
   Renders an SVG layer on top of the lanes (pointer-events-none) drawing
   one path per arrow in `SYSTEM_MAP_ARROWS`. Path coords are computed
   from each node's bounding rect (relative to the container). Re-measures
   on layoutVersion bumps (mount + filter changes + ResizeObserver).

   Visual priority (highest first):
   - Focus active: arrows touching the focused node get vivid stroke +
     inline label; non-touching dim.
   - Flow active: on-path arrows take the flow accent stroke + thicker
     width; off-path arrows dim.
   - Both: focus rules win for touched arrows (dark stroke), flow stroke
     applies to flow arrows not touching focus, off-everything dims most. */

function ArrowOverlay({
  containerRef,
  nodeRefsRef,
  focusedId,
  flowArrowKeys,
  flowColor,
  version,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  nodeRefsRef: React.RefObject<Map<string, HTMLElement>>;
  focusedId: string | null;
  flowArrowKeys: Set<string> | null;
  flowColor: string | null;
  version: number;
}) {
  const [paths, setPaths] = useState<ComputedArrow[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    if (!containerRef.current || !nodeRefsRef.current) return;
    const containerRect = containerRef.current.getBoundingClientRect();
    setSize({ width: containerRect.width, height: containerRect.height });

    const computed: ComputedArrow[] = [];
    for (const a of SYSTEM_MAP_ARROWS) {
      const fromEl = nodeRefsRef.current.get(a.from);
      const toEl = nodeRefsRef.current.get(a.to);
      if (!fromEl || !toEl) continue;
      const c = computePath(
        a,
        fromEl.getBoundingClientRect(),
        toEl.getBoundingClientRect(),
        containerRect
      );
      if (c) computed.push(c);
    }
    setPaths(computed);
    /* version is a re-measure trigger; consumed implicitly via Map ref. */
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [version]);

  if (size.width === 0) return null;

  return (
    <svg
      className="absolute inset-0 pointer-events-none"
      width={size.width}
      height={size.height}
      style={{ zIndex: 10, overflow: "visible" }}
      aria-hidden="true"
    >
      <defs>
        {/* Default arrow head — soft gray. */}
        <marker
          id="sm-arrow-default"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#9ca3af" />
        </marker>
        {/* Active arrow head — dark, when arrow touches focused node. */}
        <marker
          id="sm-arrow-active"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#1f2937" />
        </marker>
        {/* Flow arrow head — uses the flow accent. */}
        {flowColor && (
          <marker
            id="sm-arrow-flow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill={flowColor} />
          </marker>
        )}
      </defs>
      {paths.map((p) => {
        const arrowKey = `${p.from}->${p.to}`;
        const isFocusActive =
          !!focusedId && (p.from === focusedId || p.to === focusedId);
        const isOnFlow = flowArrowKeys?.has(arrowKey) ?? false;

        /* Opacity composition: focus + flow stack. */
        let opacity = 0.32;
        if (focusedId && flowArrowKeys) {
          if (isFocusActive) opacity = 1;
          else if (isOnFlow) opacity = 0.55;
          else opacity = 0.06;
        } else if (focusedId) {
          opacity = isFocusActive ? 1 : 0.06;
        } else if (flowArrowKeys) {
          opacity = isOnFlow ? 1 : 0.06;
        }

        /* Stroke colour: focus wins → flow → default. */
        let stroke = "#9ca3af";
        if (isFocusActive) stroke = "#1f2937";
        else if (isOnFlow && flowColor) stroke = flowColor;

        /* Stroke width: focus thickens slightly more than flow. */
        let strokeWidth = 1.1;
        if (isFocusActive) strokeWidth = 1.85;
        else if (isOnFlow) strokeWidth = 2.0;

        const dashArray = p.dashed ? "4 3" : undefined;

        let marker = "url(#sm-arrow-default)";
        if (isFocusActive) marker = "url(#sm-arrow-active)";
        else if (isOnFlow && flowColor) marker = "url(#sm-arrow-flow)";

        return (
          <g
            key={`${p.from}->${p.to}`}
            style={{ opacity, transition: "opacity 200ms" }}
          >
            <path
              d={p.path}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dashArray}
              markerEnd={marker}
              strokeLinecap="round"
            />
            {isFocusActive && p.label && (
              <text
                x={p.labelX}
                y={p.labelY}
                fill="#1f2937"
                stroke="white"
                strokeWidth={3}
                paintOrder="stroke"
                fontSize={9.5}
                fontWeight={500}
                textAnchor="middle"
                dominantBaseline="middle"
                style={{ userSelect: "none" }}
              >
                {p.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ─── Path computation ───
   Compute an SVG cubic-bezier path between two nodes' bounding rects,
   in container-local coordinates. Picks the right edges (top/bottom for
   vertical, left/right for horizontal) and adds a smooth tension. */

function computePath(
  arrow: SystemMapArrow,
  fromRect: DOMRect,
  toRect: DOMRect,
  containerRect: DOMRect
): ComputedArrow | null {
  if (fromRect.width === 0 || toRect.width === 0) return null;

  /* Convert to container-local coords. */
  const F = {
    left: fromRect.left - containerRect.left,
    right: fromRect.right - containerRect.left,
    top: fromRect.top - containerRect.top,
    bottom: fromRect.bottom - containerRect.top,
    cx: (fromRect.left + fromRect.right) / 2 - containerRect.left,
    cy: (fromRect.top + fromRect.bottom) / 2 - containerRect.top,
  };
  const T = {
    left: toRect.left - containerRect.left,
    right: toRect.right - containerRect.left,
    top: toRect.top - containerRect.top,
    bottom: toRect.bottom - containerRect.top,
    cx: (toRect.left + toRect.right) / 2 - containerRect.left,
    cy: (toRect.top + toRect.bottom) / 2 - containerRect.top,
  };

  const dx = T.cx - F.cx;
  const dy = T.cy - F.cy;
  /* Lane gap is ~12px; "vertical" means clearly different rows. We bias
     toward the vertical/horizontal axis with the larger absolute delta. */
  const isVertical = Math.abs(dy) > Math.abs(dx) * 0.6;

  let x1: number, y1: number, x2: number, y2: number;
  let cp1x: number, cp1y: number, cp2x: number, cp2y: number;

  if (isVertical) {
    /* Pick top or bottom edges. */
    if (dy > 0) {
      x1 = F.cx;
      y1 = F.bottom;
      x2 = T.cx;
      y2 = T.top;
    } else {
      x1 = F.cx;
      y1 = F.top;
      x2 = T.cx;
      y2 = T.bottom;
    }
    /* Vertical S-curve via offset Y control points. */
    const tension = Math.min(Math.abs(y2 - y1) * 0.55, 90);
    cp1x = x1;
    cp1y = y1 + (dy > 0 ? tension : -tension);
    cp2x = x2;
    cp2y = y2 - (dy > 0 ? tension : -tension);
  } else {
    /* Pick left or right edges. */
    if (dx > 0) {
      x1 = F.right;
      y1 = F.cy;
      x2 = T.left;
      y2 = T.cy;
    } else {
      x1 = F.left;
      y1 = F.cy;
      x2 = T.right;
      y2 = T.cy;
    }
    const tension = Math.min(Math.abs(x2 - x1) * 0.5, 70);
    cp1x = x1 + (dx > 0 ? tension : -tension);
    cp1y = y1;
    cp2x = x2 - (dx > 0 ? tension : -tension);
    cp2y = y2;
  }

  /* SVG path geometry — round to 1 decimal to keep the markup compact.
     These are viewBox coordinates, not user-facing numbers, so they
     stay out of the display formatter (no locale comma in an SVG `d`). */
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const path =
    `M ${r1(x1)} ${r1(y1)} ` +
    `C ${r1(cp1x)} ${r1(cp1y)}, ` +
    `${r1(cp2x)} ${r1(cp2y)}, ` +
    `${r1(x2)} ${r1(y2)}`;

  return {
    ...arrow,
    path,
    /* Label positioned at the curve midpoint approximation. For cubic
       bezier, t=0.5 lies near the average of the four control points. */
    labelX: (x1 + cp1x + cp2x + x2) / 4,
    labelY: (y1 + cp1y + cp2y + y2) / 4,
  };
}

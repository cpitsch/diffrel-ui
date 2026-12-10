import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyNodeChanges,
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import { toPng } from "html-to-image";
import { Button, Link, SegmentedControl, Slider, Text } from "@radix-ui/themes";

import { saveBlob } from "../GraphView";
import { formatPVal } from "../../nativeSvg";
import { buildStrokeColorMap } from "../../objectTypeColors";
import type { ProcessModelData } from "../../processModel";
import type { ProcessModelLayout } from "../../processModelExport";
import type { LogSummary } from "../../types";
import {
  ActivityNode,
  DEVIATING_DOTS_HEIGHT,
  type ActivityNodeData,
} from "./ActivityNode";
import { activityStrokeColor } from "./vendor/dfg/util/activity-color";
import { TerminalNode } from "./TerminalNode";
import {
  computeDfArcCountSeed,
  computeFanoutTotals,
  projectProcessModel,
  type Coverage,
  type DfFilterMode,
} from "./projection";
import { projectedToReactFlow } from "./toReactFlow";
import { Legend, type ObjectTypeDeviations } from "./Legend";
import {
  DFG_EDGE_TYPES,
  type DfgEdgeData,
  type EdgeRouting,
} from "./vendor/dfg/DfgEdge";
import {
  OCEL_NODE_HEIGHT,
  OCEL_NODE_WIDTH,
  TERM_NODE_SIZE,
} from "./vendor/dfg/util/dfg-model";
import { dfgModelToStyledGraph } from "./vendor/dfg/util/styled-graph";
import {
  toDfgSvgEdges,
  toDfgSvgNodes,
} from "./vendor/dfg/util/to-dfg-svg-model";
import {
  createRustOcdfgLayout,
  type DfgLayoutNode,
  type RoutingStyle,
} from "./vendor/rust-layout";
import { tauriVizTransport } from "./vendor/rust-layout/tauri-transport";
import type { LegendGroup } from "./vendor/graph-svg/styled-graph";
import { styledGraphToSvg } from "./vendor/graph-svg/styled-graph-svg";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const NODE_TYPES: Record<string, any> = {
  activity: ActivityNode,
  terminal: TerminalNode,
};

interface ProcessModelViewProps {
  log1Summary: LogSummary | null;
  log2Summary: LogSummary | null;
  /** Fetched once in App.tsx as soon as both logs are loaded — this view only renders it. */
  data: ProcessModelData | null;
  isPending: boolean;
  error: string | null;
  /** Canvas layout from an imported export (see processModelExport.ts), restored on the canvas's
   *  initial render instead of running a fresh auto-layout. Undefined for a live result
   *  (`pmMutation.data`), which always auto-layouts as before. */
  initialLayout?: ProcessModelLayout;
  /** Triggers a static JSON export of the current result — bundle construction (query params,
   *  stat params, log paths) happens in App.tsx, which is the only place that has all of it; this
   *  view just supplies the current on-screen layout and renders the trigger next to the PNG/SVG
   *  export buttons. */
  onExportResult: (layout: ProcessModelLayout) => void;
  /** Opens the "import a previously exported result" file picker — wired from App.tsx, where the
   *  hidden `<input type="file">` and its parse handler both live. Rendered here as an empty-state
   *  escape hatch (before any live discovery has produced data), same shape as the Relations
   *  view's own empty-state import link used to have. */
  onImportClick?: () => void;
}

/** Feature flag: scale DF backbone arc stroke width by occurrence frequency (thicker = more
 *  common), using the same log-scaled formula propel itself uses (ported from the currently-
 *  unused `vendor/dfg/util/svg-export.ts`, which computes this for SVG/PNG export but isn't wired
 *  into the live canvas). `maxDfCount` is taken over the currently *shown* DF arcs only, so the
 *  scale stays meaningful as the Ratio/Count filter changes rather than being dragged down by
 *  arcs that got filtered out. Off switch here in case this turns out to be more visual noise
 *  than signal on top of color-by-object-type and the dashed significance overlay. */
const FREQUENCY_SCALED_EDGE_WIDTH = true;

/** Feature flag: show the Ratio/Count segmented toggle in the DF filter panel. Count mode
 *  (propel's own per-object-type top-N approach) has won out as the standard filter; Ratio mode's
 *  code (`minFanoutRatio` state, its slider, and the ratio branch in `projectProcessModel`) is
 *  kept intact behind this flag rather than deleted, in case it's worth revisiting later. When
 *  false, the panel always runs in Count mode and the toggle isn't rendered at all. */
const SHOW_DF_FILTER_MODE_TOGGLE = false;

/** Edge routing style of the layout engine (rust4pm's graphlay, called over Tauri IPC — see
 *  `vendor/rust-layout`): right-angle segments through gutters (graphlay's and propel's default),
 *  or diagonal segments (closer to what the previous `viz-layout` engine drew). Diagonal for now,
 *  so the canvas stays close to the paper's figures; orthogonal is the preferred look long-term.
 *  Code-level only, not a UI toggle, same as the other flags in this file. */
const ROUTING_STYLE: RoutingStyle = "diagonal";

const ocdfgLayout = createRustOcdfgLayout(tauriVizTransport, ROUTING_STYLE);

/** Feature flag: emit a single global start/end node pair (neutral gray) instead of one pair per
 *  object type. Edges into/out of the shared pair still carry per-object-type colors, so the
 *  object-type breakdown remains visible on the arcs themselves. The layout adapter detects
 *  terminal-ness via `type: "terminal"` + `data.kind` (not ID format), so nothing else has to
 *  care. */
const SINGLE_TERMINAL = false;

/** Feature flag: layout flow direction for the OC-DFG canvas ("TB" or "LR"; graphlay supports
 *  both). Code-level only, not a UI toggle, same as the other flags in this file. */
const LAYOUT_DIRECTION: "TB" | "LR" = "LR";

const emptyStateStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  height: "100%",
  gap: "0.5rem",
  color: "#9ca3af",
  fontSize: "1rem",
  textAlign: "center",
  padding: "0 2rem",
};

const errorBannerStyle: React.CSSProperties = {
  position: "absolute",
  top: 8,
  left: "50%",
  transform: "translateX(-50%)",
  zIndex: 10,
  background: "#fef2f2",
  color: "#991b1b",
  border: "1px solid #fecaca",
  borderRadius: 8,
  padding: "6px 12px",
  fontSize: "0.8rem",
  maxWidth: "80%",
  wordBreak: "break-word",
};

export function ProcessModelView({
  log1Summary,
  log2Summary,
  data,
  isPending,
  error,
  initialLayout,
  onExportResult,
  onImportClick,
}: ProcessModelViewProps) {
  // Default is the conventional "medium" cutoff for Cliff's delta (Romano et al., 2006) — the
  // overlay starts out hiding negligible- and small-effect-size deviations, even if significant.
  const [minEffectSize, setMinEffectSize] = useState(0.33);
  // Two alternative DF backbone thresholds, offered as an explicit toggle for comparison rather
  // than combined. `minFanoutRatio` matches the fan-out ratio that used to be a hardcoded backend
  // constant (`MIN_FANOUT_RATIO`); `dfArcCount` sets how many top arcs to keep *per object type*
  // (propel's own per-group top-N filter — see `projectProcessModel`'s DF backbone comment).
  // Auto-seeded below via `computeDfArcCountSeed` whenever `data` changes, mirroring propel's own
  // union-size search — this recomputes (and overwrites any manual slider position) on every new
  // load, unlike `minEffectSize`/`minFanoutRatio`, which never auto-reset.
  const [dfFilterMode, setDfFilterMode] = useState<DfFilterMode>("Count");
  const [minFanoutRatio, setMinFanoutRatio] = useState(0.05);
  const [dfArcCount, setDfArcCount] = useState(3);

  // An imported result's saved filters take precedence over the defaults/auto-seed.
  useEffect(() => {
    if (!data) return;
    const saved = initialLayout?.filters;
    setDfArcCount(saved?.dfArcCount ?? computeDfArcCountSeed(data.dfg.arcs));
    if (saved?.minEffectSize !== undefined) setMinEffectSize(saved.minEffectSize);
    if (saved?.dfFilterMode !== undefined) setDfFilterMode(saved.dfFilterMode);
    if (saved?.minFanoutRatio !== undefined) setMinFanoutRatio(saved.minFanoutRatio);
  }, [data, initialLayout]);

  const colorMap = useMemo(() => {
    if (!log1Summary || !log2Summary) return {};
    return buildStrokeColorMap([
      ...log1Summary.objectTypes,
      ...log2Summary.objectTypes,
    ]);
  }, [log1Summary, log2Summary]);

  // O2O/O2E never appear on canvas (see the "reserved for future O2O" -> Legend-badge design
  // discussion) — just a per-object-type count + target-name tooltip surfaced in the Legend.
  const objectTypeDeviations = useMemo(() => {
    if (!data) return {};
    const result: Record<string, ObjectTypeDeviations> = {};
    for (const ot of new Set([
      ...Object.keys(data.o2oDrilldowns),
      ...Object.keys(data.o2eDrilldowns),
    ])) {
      result[ot] = {
        o2o: data.o2oDrilldowns[ot] ?? [],
        o2e: data.o2eDrilldowns[ot] ?? [],
      };
    }
    return result;
  }, [data]);

  // Isolated from the render memo below deliberately: this only depends on the DFG, not on the
  // filter threshold, so it shouldn't recompute on every slider tick the way the ratio comparison
  // itself does (see computeFanoutTotals' doc comment).
  const fanoutTotals = useMemo(
    () =>
      data
        ? computeFanoutTotals(data.dfg.arcs)
        : new Map<string, [number, number]>(),
    [data],
  );

  // What to show (renderer-neutral, see projection.ts), then how to draw it on our React Flow
  // canvas (toReactFlow.ts). Split so a different renderer can later consume the same projection.
  const projected = useMemo(
    () =>
      projectProcessModel(
        data,
        { minEffectSize, dfFilterMode, minFanoutRatio, dfArcCount },
        fanoutTotals,
        { singleTerminal: SINGLE_TERMINAL },
      ),
    [data, minEffectSize, dfFilterMode, minFanoutRatio, dfArcCount, fanoutTotals],
  );
  const { overlayCoverage, dfCoverage, maxGroupSize } = projected;
  const { nodes, edges } = useMemo(
    () =>
      projectedToReactFlow(projected, colorMap, {
        frequencyScaledWidth: FREQUENCY_SCALED_EDGE_WIDTH,
      }),
    [projected, colorMap],
  );

  if (!data) {
    return (
      <div style={emptyStateStyle}>
        {isPending ? (
          "Discovering process model and running comparison…"
        ) : (
          <>
            <div>
              {error
                ? `Failed to discover process model: ${error}`
                : "Load both logs to discover the process model."}
            </div>
            {onImportClick && (
              <>
                <div>or</div>
                <Link asChild underline="hover">
                  <button
                    type="button"
                    onClick={onImportClick}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      font: "inherit",
                      cursor: "pointer",
                    }}
                  >
                    import a result
                  </button>
                </Link>
              </>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      {error && <div style={errorBannerStyle}>{error}</div>}
      <ReactFlowProvider>
        <ProcessModelCanvas
          key={JSON.stringify(Object.keys(data.dfg.objectTypeToDfg))}
          initialNodes={nodes}
          initialEdges={edges}
          colorMap={colorMap}
          objectTypeDeviations={objectTypeDeviations}
          minEffectSize={minEffectSize}
          onMinEffectSizeChange={setMinEffectSize}
          overlayCoverage={overlayCoverage}
          dfFilterMode={dfFilterMode}
          onDfFilterModeChange={setDfFilterMode}
          minFanoutRatio={minFanoutRatio}
          onMinFanoutRatioChange={setMinFanoutRatio}
          dfArcCount={dfArcCount}
          onDfArcCountChange={setDfArcCount}
          maxGroupSize={maxGroupSize}
          dfCoverage={dfCoverage}
          initialLayout={initialLayout}
          onExportResult={(layout) =>
            onExportResult({
              ...layout,
              filters: { minEffectSize, dfFilterMode, minFanoutRatio, dfArcCount },
            })
          }
        />
      </ReactFlowProvider>
    </div>
  );
}

/** Fixed per-type footprint (matches the CSS in ActivityNode.module.css / TerminalNode.tsx) — the
 *  layout engine wants sizes up front, not measured DOM dimensions, so layout can run
 *  synchronously on data arrival instead of waiting for a render + ResizeObserver round trip.
 *  It routes edge endpoints against exactly the box size it's given here, so an activity node
 *  with deviating-object-type dots (taller than the base card — see `DEVIATING_DOTS_HEIGHT`) must
 *  report that extra height, or incoming arcs terminate at the old, shorter boundary and end up
 *  swallowed inside the actually-taller rendered node. */
function nodeSize(n: DfgLayoutNode): { width: number; height: number } {
  if (n.type === "terminal")
    return { width: TERM_NODE_SIZE, height: TERM_NODE_SIZE };
  const data = n.data as Partial<ActivityNodeData>;
  const hasDeviatingDots = (data.deviatingObjectTypes?.length ?? 0) > 0;
  return {
    width: OCEL_NODE_WIDTH,
    height: OCEL_NODE_HEIGHT + (hasDeviatingDots ? DEVIATING_DOTS_HEIGHT : 0),
  };
}

function ProcessModelCanvas({
  initialNodes,
  initialEdges,
  colorMap,
  objectTypeDeviations,
  minEffectSize,
  onMinEffectSizeChange,
  overlayCoverage,
  dfFilterMode,
  onDfFilterModeChange,
  minFanoutRatio,
  onMinFanoutRatioChange,
  dfArcCount,
  onDfArcCountChange,
  maxGroupSize,
  dfCoverage,
  initialLayout,
  onExportResult,
}: {
  initialNodes: Node[];
  initialEdges: Edge[];
  colorMap: Record<string, string>;
  objectTypeDeviations: Record<string, ObjectTypeDeviations>;
  minEffectSize: number;
  onMinEffectSizeChange: (v: number) => void;
  overlayCoverage: Coverage;
  dfFilterMode: DfFilterMode;
  onDfFilterModeChange: (m: DfFilterMode) => void;
  minFanoutRatio: number;
  onMinFanoutRatioChange: (v: number) => void;
  dfArcCount: number;
  onDfArcCountChange: (v: number) => void;
  maxGroupSize: number;
  dfCoverage: Coverage;
  initialLayout?: ProcessModelLayout;
  onExportResult: (layout: ProcessModelLayout) => void;
}) {
  const [nodes, setNodes] = useState<Node[]>(initialNodes);
  const [edges, setEdges] = useState<Edge[]>(initialEdges);
  const { fitView } = useReactFlow();
  const flowWrapperRef = useRef<HTMLDivElement>(null);

  /** Set on `onNodeDragStart`, cleared on `onNodeDragStop` — the currently-dragged node's id and
   *  its position before the drag began, so Escape can restore it. */
  const draggedNodeIdRef = useRef<string | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  /** Set by the Escape handler below; read by `onNodesChange` (to keep pinning the node at its
   *  origin against further drag-position events) and `onNodeDragStop` (to skip the reroute call
   *  once the drag actually ends). */
  const escCancelledRef = useRef(false);

  /** Controlled node state (positions, selection, dimensions) — required for `onNodeDragStop`
   *  below to see the node's post-drag position, and (as a side effect) starts populating
   *  `node.measured` from React Flow's own DOM measurement, which was previously always
   *  `undefined` on this canvas (see `to-dfg-svg-model.ts`'s comment on why the SVG export
   *  deliberately doesn't rely on `.measured`).
   *
   *  Also where an Escape-cancelled drag gets enforced: React Flow keeps emitting "position"
   *  changes for the dragged node on every further mouse move until the gesture actually ends
   *  (mouseup) — there's no API to abort the underlying drag gesture itself — so once cancelled,
   *  every such change for that node id is rewritten back to its pre-drag origin instead of being
   *  applied, pinning it in place (and, via React Flow's internal node store syncing off this
   *  controlled `nodes` prop, `DfgEdge.tsx`'s live position read reverts its edges to match). */
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const cancelId = escCancelledRef.current ? draggedNodeIdRef.current : null;
    const origin = dragOriginRef.current;
    const patched =
      cancelId && origin
        ? changes.map((c) =>
            c.type === "position" && c.id === cancelId
              ? { ...c, position: { ...origin } }
              : c,
          )
        : changes;
    setNodes((nds) => applyNodeChanges(patched, nds));
  }, []);

  const onNodeDragStart = useCallback((_: React.MouseEvent, node: Node) => {
    draggedNodeIdRef.current = node.id;
    dragOriginRef.current = { ...node.position };
    escCancelledRef.current = false;
  }, []);

  /** Esc cancels the in-progress drag: snaps the dragged node back to its pre-drag position right
   *  away (rather than waiting for the next drag-position event to be intercepted above) and marks
   *  the drag as cancelled so `onNodeDragStop` skips the reroute call entirely. */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const id = draggedNodeIdRef.current;
      const origin = dragOriginRef.current;
      if (!id || !origin) return;
      escCancelledRef.current = true;
      setNodes((nds) =>
        nds.map((n) => (n.id === id ? { ...n, position: { ...origin } } : n)),
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /** Guards against overlapping reroute requests (each is an async Tauri IPC round trip): a drag
   *  that finishes while a previous reroute is still in flight is simply dropped rather than
   *  queued — the node's own position already stuck via `onNodesChange`, only its edges' routing
   *  would be stale until the next drag-stop. */
  const reroutingRef = useRef(false);

  /** On drop: reroute only (`options.reroute: true`) rather than a full relayout — every node is
   *  seeded at its *current* centre so the engine keeps structural layer/order and just re-derives
   *  edge routes around the dragged node's new position (pinned so it lands exactly where
   *  dropped). Cheap relative to a fresh `layoutGraph` call, and is exactly the incremental path
   *  `createRustOcdfgLayout` was already built for (see its "on drop, every node is seeded..."
   *  comment) — just never wired up from here before now. */
  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, draggedNode: Node) => {
      const wasCancelled = escCancelledRef.current;
      draggedNodeIdRef.current = null;
      dragOriginRef.current = null;
      escCancelledRef.current = false;
      // Position was already reverted (either by the Escape handler or, for any drag-position
      // event since, by the onNodesChange patch above) — nothing moved, so there's nothing to
      // reroute.
      if (wasCancelled) return;
      if (reroutingRef.current) return;
      reroutingRef.current = true;
      const nodesCopy = nodes.map((n) => ({
        ...n,
        position: { ...n.position },
      }));
      const edgesCopy = edges.map((e) => ({ ...e, data: { ...e.data } }));
      ocdfgLayout(
        nodesCopy,
        edgesCopy,
        nodeSize,
        {
          direction: LAYOUT_DIRECTION,
          reroute: true,
          seed: (n) => {
            const { width, height } = nodeSize(n);
            return {
              x: n.position.x + width / 2,
              y: n.position.y + height / 2,
              pinned: n.id === draggedNode.id,
            };
          },
        },
      )
        .then(() => {
          setNodes(nodesCopy);
          setEdges(edgesCopy);
        })
        .catch((err) => console.error("[ProcessModel] reroute failed:", err))
        .finally(() => {
          reroutingRef.current = false;
        });
    },
    [nodes, edges],
  );

  /** PNG stays a DOM screenshot (`html-to-image`), same as before: captures the full `.react-flow`
   *  wrapper (not just `.react-flow__viewport`, which is what GraphView.tsx's bounds-crop-and-zoom
   *  export uses) so the Legend — a `Panel`, living outside the pannable/zoomable viewport layer —
   *  comes along; resolution comes from `pixelRatio` instead of a synthetic zoom transform, since we
   *  want "what's on screen." Deliberately does NOT call fitView first — export the user's own
   *  manually panned/zoomed framing, not a reset-to-fit view. */
  const exportPng = useCallback(() => {
    const flowEl = flowWrapperRef.current?.querySelector(
      ".react-flow",
    ) as HTMLElement | null;
    if (!flowEl) return;
    const filter = (domNode: HTMLElement) => {
      if (!domNode.classList) return true;
      if (domNode.classList.contains("react-flow__controls")) return false;
      if (domNode.classList.contains("react-flow__attribution")) return false;
      if (domNode.classList.contains("react-flow__background")) return false;
      return true;
    };
    toPng(flowEl, { pixelRatio: 2, backgroundColor: "#ffffff", filter })
      .then((dataUrl) => fetch(dataUrl).then((r) => r.blob()))
      .then((blob) =>
        saveBlob(blob, "process-model.png", "PNG Image", "image/png", "png"),
      );
  }, []);

  /** SVG is real vector output, built from the laid-out graph data directly (no DOM screenshot) via
   *  the vendored propel `StyledGraph` pipeline — see `to-dfg-svg-model.ts`, `styled-graph.ts`,
   *  `styled-graph-svg.ts`. Synchronous and self-cropping: the renderer sizes its own viewBox to the
   *  graph + Legend content, so there's no empty canvas margin the way the PNG/DOM route has. */
  const exportSvg = useCallback(() => {
    const objectTypeItems = Object.entries(colorMap).map(
      ([objectType, color]) => {
        const dev = objectTypeDeviations[objectType];
        const badges: NonNullable<LegendGroup["items"][number]["badges"]> = [];
        if (dev?.o2o.length) {
          badges.push({
            label: "O2O:",
            dots: dev.o2o.map((d) => ({
              title: `${d.target} (p=${formatPVal(d.pValue)})`,
              color: colorMap[d.target] ?? "#9ca3af",
            })),
          });
        }
        if (dev?.o2e.length) {
          badges.push({
            label: "O2E:",
            dots: dev.o2e.map((d) => ({
              title: `${d.target} (p=${formatPVal(d.pValue)})`,
              color: activityStrokeColor(d.target),
            })),
          });
        }
        return {
          label: objectType,
          color,
          ...(badges.length ? { badges } : {}),
        };
      },
    );
    const legend: LegendGroup[] = [
      {
        title: "Object types",
        rightTitle: "Differences",
        items: objectTypeItems,
      },
      {
        items: [
          { label: "E2E differs", color: "#ef4444", shape: "box" },
          { label: "E2O differs", color: "#999999" },
          { label: "E2E relation differs", color: "#6b7280", shape: "line" },
        ],
      },
    ];
    // Self-loop bump side depends on `direction`, but no edge ever gets `data.direction` set (only
    // the layout functions receive LAYOUT_DIRECTION, for positioning) — so DfgEdge.tsx's on-screen
    // self-loop always falls back to its "TB" default today, regardless of the actual layout
    // direction. Match that live behavior here rather than passing LAYOUT_DIRECTION, or exported
    // self-loops land on the opposite side from what's on screen.
    const svgString = styledGraphToSvg(
      dfgModelToStyledGraph(
        toDfgSvgNodes(nodes),
        toDfgSvgEdges(edges),
        legend,
        "TB",
      ),
    );
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    saveBlob(blob, "process-model.svg", "SVG Image", "image/svg+xml", "svg");
  }, [nodes, edges, colorMap, objectTypeDeviations]);

  /** Monotonic guard shared by every full-layout invocation (the effect below, and the "Reset
   *  layout" button): if a newer run starts before an older one's async engine call resolves, the
   *  older one's result is discarded rather than clobbering the newer state. */
  const layoutRunIdRef = useRef(0);

  /** Full fresh layout from `initialNodes`/`initialEdges` (auto-derived from data + filters),
   *  discarding any manual drag positions — the effect below runs this whenever that derived graph
   *  changes; the "Reset layout" button runs the exact same thing on demand, since the derived
   *  graph reference doesn't change just because the user dragged something. */
  const runFullLayout = useCallback(() => {
    const runId = ++layoutRunIdRef.current;
    // The layout function mutates in place, so hand it fresh copies rather than the props arrays.
    const nodesCopy = initialNodes.map((n) => ({
      ...n,
      position: { ...n.position },
    }));
    const edgesCopy = initialEdges.map((e) => ({ ...e, data: { ...e.data } }));
    ocdfgLayout(nodesCopy, edgesCopy, nodeSize, { direction: LAYOUT_DIRECTION })
      .then(() => {
        if (layoutRunIdRef.current !== runId) return;
        setNodes(nodesCopy);
        setEdges(edgesCopy);
        setTimeout(() => fitView({ padding: 0.15 }), 50);
      })
      .catch((err) => {
        console.error("[ProcessModel] layout failed:", err);
      });
  }, [initialNodes, initialEdges, fitView]);

  /** Restores an imported result's exact on-screen state — every node's recorded position, every
   *  edge's recorded routing — instead of re-deriving anything through the layout engine. A node
   *  or edge the import didn't cover (e.g. an older export from before `layout` existed, or one
   *  missing a routing entry) just keeps whatever `initialNodes`/`initialEdges` already gave it.
   *  No engine call, so no risk of a coordinate-space or pinning-semantics mismatch scrambling the
   *  result the way routing it back through the Rust engine's `reroute` mode did (see git history
   *  on this function) — the export already *is* a valid laid-out state, just replay it. */
  const applyImportedLayout = useCallback(
    (layout: ProcessModelLayout) => {
      const nodesCopy = initialNodes.map((n) => {
        const pos = layout.nodePositions[n.id];
        return pos
          ? { ...n, position: { ...pos } }
          : { ...n, position: { ...n.position } };
      });
      const edgesCopy = initialEdges.map((e) => {
        const routing = layout.edgeRouting[e.id];
        return routing
          ? { ...e, data: { ...e.data, routing } }
          : { ...e, data: { ...e.data } };
      });
      setNodes(nodesCopy);
      setEdges(edgesCopy);
      setTimeout(() => fitView({ padding: 0.15 }), 50);
    },
    [initialNodes, initialEdges, fitView],
  );

  /** Reruns on every `initialNodes`/`initialEdges` change, same as `runFullLayout` does for a live
   *  result — not just once per import. `dfArcCount` auto-grows in a separate effect below (the
   *  "keep every node fed an incoming edge" connectivity search), which changes `initialEdges`
   *  *after* this effect's first pass; an earlier "apply the imported layout exactly once" guard
   *  here treated that second pass as already-handled and skipped it entirely, so the arcs only
   *  revealed by the grown `dfArcCount` never got positioned or routed — the missing-arcs bug this
   *  comment is here to prevent regressing. `applyImportedLayout` already falls back to whatever
   *  `initialNodes`/`initialEdges` gives an uncovered node/edge, so rerunning it unconditionally is
   *  safe and correct, matching a live result's own behavior when the same growth happens there. */
  useEffect(() => {
    if (initialLayout) {
      applyImportedLayout(initialLayout);
      return;
    }
    runFullLayout();
  }, [runFullLayout, initialLayout, applyImportedLayout]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
      }}
    >
      <div
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexWrap: "wrap",
          gap: 20,
          padding: "6px 14px",
          borderBottom: "1px solid rgba(0,0,0,0.1)",
          background: "#fff",
          fontSize: "0.75rem",
          flexShrink: 0,
        }}
      >
        {/* In normal flow (not absolutely positioned) so the filters can't overlap the buttons
            when the window is narrow; `order` keeps them on the right. */}
        <div style={{ display: "flex", gap: 6, flexShrink: 0, order: 1 }}>
          <Button size="1" variant="soft" onClick={runFullLayout}>
            Reset layout
          </Button>
          <Button size="1" variant="soft" onClick={exportPng}>
            PNG
          </Button>
          <Button size="1" variant="soft" onClick={exportSvg}>
            SVG
          </Button>
          <Button
            size="1"
            variant="soft"
            onClick={() =>
              onExportResult({
                nodePositions: Object.fromEntries(
                  nodes.map((n) => [
                    n.id,
                    { x: n.position.x, y: n.position.y },
                  ]),
                ),
                edgeRouting: Object.fromEntries(
                  edges
                    .filter((e) => e.data?.routing)
                    .map((e) => [
                      e.id,
                      (e.data as DfgEdgeData).routing as EdgeRouting,
                    ]),
                ),
              })
            }
          >
            Export result
          </Button>
        </div>
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexWrap: "wrap",
            gap: 20,
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 2,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Text size="1" weight="medium" style={{ whiteSpace: "nowrap" }}>
                Effect Size
              </Text>
              <Slider
                size="1"
                style={{ width: 140 }}
                min={0}
                max={1}
                step={0.01}
                value={[minEffectSize]}
                onValueChange={([v]) => onMinEffectSizeChange(v)}
              />
            </div>
            <Text size="1" color="gray" style={{ whiteSpace: "nowrap" }}>
              {overlayCoverage.shown} / {overlayCoverage.total} edges · |δ| ≥{" "}
              {minEffectSize.toFixed(2)}
            </Text>
          </div>

          <div
            style={{
              width: 1,
              alignSelf: "stretch",
              background: "rgba(0,0,0,0.08)",
            }}
          />

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 2,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Text size="1" weight="medium" style={{ whiteSpace: "nowrap" }}>
                Directly-Follows Arcs
              </Text>
              {SHOW_DF_FILTER_MODE_TOGGLE && (
                <SegmentedControl.Root
                  value={dfFilterMode}
                  onValueChange={(v) => onDfFilterModeChange(v as DfFilterMode)}
                  size="1"
                >
                  <SegmentedControl.Item
                    value="Ratio"
                    title="Fraction of the source activity's outgoing flow"
                  >
                    Ratio
                  </SegmentedControl.Item>
                  <SegmentedControl.Item
                    value="Count"
                    title="Raw occurrence count"
                  >
                    Count
                  </SegmentedControl.Item>
                </SegmentedControl.Root>
              )}
              {dfFilterMode === "Ratio" ? (
                <Slider
                  size="1"
                  style={{ width: 140 }}
                  min={0}
                  max={1}
                  step={0.01}
                  value={[minFanoutRatio]}
                  onValueChange={([v]) => onMinFanoutRatioChange(v)}
                />
              ) : (
                <Slider
                  size="1"
                  style={{ width: 140 }}
                  min={0}
                  max={maxGroupSize}
                  step={1}
                  value={[dfArcCount]}
                  onValueChange={([v]) => onDfArcCountChange(v)}
                />
              )}
            </div>
            <Text size="1" color="gray" style={{ whiteSpace: "nowrap" }}>
              {dfCoverage.shown} / {dfCoverage.total} arcs ·{" "}
              {dfFilterMode === "Ratio"
                ? `ratio ≥ ${minFanoutRatio.toFixed(2)}`
                : `${dfCoverage.total > 0 ? Math.round((dfCoverage.shown / dfCoverage.total) * 100) : 0}% of arcs`}
            </Text>
          </div>
        </div>
      </div>

      <div ref={flowWrapperRef} style={{ flex: 1, minHeight: 0 }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          nodeTypes={NODE_TYPES}
          edgeTypes={DFG_EDGE_TYPES}
          fitView
          minZoom={0.05}
          proOptions={{ hideAttribution: true }}
        >
          <Background />
          <Controls />
          <Legend
            colorMap={colorMap}
            objectTypeDeviations={objectTypeDeviations}
          />
        </ReactFlow>
      </div>
    </div>
  );
}

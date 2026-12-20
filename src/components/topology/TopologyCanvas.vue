<script setup lang="ts">
import { computed, nextTick, watch } from 'vue';
import dagre from '@dagrejs/dagre';
import { VueFlow, useVueFlow, type Edge, type Node } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import { Controls } from '@vue-flow/controls';
import {
  Activity,
  Cable,
  Cpu,
  Maximize2,
  XCircle,
} from 'lucide-vue-next';
import type { NeTopologyPayload, PortInfo } from '@shared/types';
import { useTopologyStore, type TopologyLayer } from '@/stores/topology';
import PoolGroupNode, { type PoolGroupNodeData } from './nodes/PoolGroupNode.vue';
import BoardNode, { type BoardNodeData } from './nodes/BoardNode.vue';
import RfUnitNode, { type RfUnitNodeData } from './nodes/RfUnitNode.vue';
import CombineHullNode, { type CombineHullNodeData } from './nodes/CombineHullNode.vue';
import FiberEdge, { type FiberEdgeData } from './edges/FiberEdge.vue';
import ComputeLinkEdge, { type ComputeLinkEdgeData } from './edges/ComputeLinkEdge.vue';

const props = defineProps<{
  neId: string;
  topology: NeTopologyPayload;
}>();

const topoStore = useTopologyStore();
const { fitView } = useVueFlow({ id: `ne-flow-${props.neId}` });

const ui = computed(() => topoStore.ensureUi(props.neId));
const highlights = computed(() => topoStore.getHighlights(props.neId));

const NODE_WIDTH = 224;
const BOARD_BASE_HEIGHT = 132;
const RF_BASE_HEIGHT = 128;
const PB_HEIGHT = 148;
const POOL_HEADER_HEIGHT = 64;
const POOL_PAD_X = 20;
const POOL_PAD_BOTTOM = 20;
const POOL_BOARD_GAP = 22;

function getArrayExtLength(ext: Record<string, unknown>, key: string): number {
  const raw = ext[key];
  if (Array.isArray(raw)) return raw.length;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

function estimateBoardHeight(board: NeTopologyPayload['boards'][number]): number {
  const ratCount = getArrayExtLength(board.ext, 'rat_capacities');
  if (ratCount <= 1) return BOARD_BASE_HEIGHT;
  return BOARD_BASE_HEIGHT + (ratCount - 1) * 34;
}

function estimateRfHeight(rf: NeTopologyPayload['rfUnits'][number]): number {
  if (rf.unit_type.toUpperCase() === 'PB') return PB_HEIGHT;
  const carrierGroups = getArrayExtLength(rf.ext, 'carriers_summary');
  if (carrierGroups <= 2) return RF_BASE_HEIGHT;
  return RF_BASE_HEIGHT + Math.ceil((carrierGroups - 2) / 2) * 24;
}

const layers: Array<{ key: TopologyLayer; label: string; icon: typeof Cpu }> = [
  { key: 'ports', label: '硬件端口', icon: Cpu },
  { key: 'fibers', label: '光路配置', icon: Cable },
  { key: 'capacity', label: '配置容量', icon: Activity },
];

/**
 * Computes downstream descendants for each PB node so PB cascade collapse works cleanly.
 */
const pbDescendantMap = computed(() => {
  const childrenByNode = new Map<string, string[]>();
  for (const f of props.topology.fibers) {
    const list = childrenByNode.get(f.source_node) ?? [];
    list.push(f.target_node);
    childrenByNode.set(f.source_node, list);
  }

  const map = new Map<string, Set<string>>();
  for (const rf of props.topology.rfUnits) {
    if (rf.unit_type.toUpperCase() !== 'PB') continue;
    const desc = new Set<string>();
    const queue = [...(childrenByNode.get(rf.rf_id) ?? [])];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (desc.has(curr)) continue;
      desc.add(curr);
      for (const nxt of childrenByNode.get(curr) ?? []) {
        queue.push(nxt);
      }
    }
    if (desc.size > 0) {
      map.set(rf.rf_id, desc);
    }
  }
  return map;
});

const hiddenNodeIds = computed(() => {
  const hidden = new Set<string>();
  for (const pbId of ui.value.collapsedPbIds) {
    const desc = pbDescendantMap.value.get(pbId);
    if (desc) {
      for (const id of desc) hidden.add(id);
    }
  }
  return hidden;
});

function hasPortId(ports: PortInfo[], portId: string): boolean {
  return ports.some((p) => p.port_id === portId);
}

/**
 * Computes stable Dagre Left-to-Right layout once on the full topology so
 * collapsing/expanding PB subtrees never shifts other nodes or jumps the viewport.
 */
const baseLayout = computed(() => {
  const data = props.topology;
  const poolMap = new Map(data.pools.map((p) => [p.pool_id, p]));
  const boardMap = new Map(data.boards.map((b) => [b.board_id, b]));

  const boardsByPool = new Map<string, typeof data.boards>();
  const standaloneBoards: typeof data.boards = [];
  for (const board of data.boards) {
    if (board.pool_id && poolMap.has(board.pool_id)) {
      const list = boardsByPool.get(board.pool_id) ?? [];
      list.push(board);
      boardsByPool.set(board.pool_id, list);
    } else {
      standaloneBoards.push(board);
    }
  }

  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: 'LR',
    nodesep: 46,
    ranksep: 160,
    marginx: 40,
    marginy: 60,
  });
  g.setDefaultEdgeLabel(() => ({}));

  const poolDimensions = new Map<string, { width: number; height: number }>();
  const boardHeights = new Map<string, number>();
  for (const b of data.boards) {
    boardHeights.set(b.board_id, estimateBoardHeight(b));
  }
  const rfHeights = new Map<string, number>();
  for (const rf of data.rfUnits) {
    rfHeights.set(rf.rf_id, estimateRfHeight(rf));
  }

  const canvasPools = data.pools.filter((p) => (boardsByPool.get(p.pool_id)?.length ?? 0) > 0);
  const canvasPoolIdSet = new Set(canvasPools.map((p) => p.pool_id));

  for (const pool of canvasPools) {
    const members = boardsByPool.get(pool.pool_id) ?? [];
    const totalBoardH = members.reduce(
      (sum, b) => sum + (boardHeights.get(b.board_id) ?? BOARD_BASE_HEIGHT),
      0
    );
    const width = NODE_WIDTH + POOL_PAD_X * 2;
    const height =
      POOL_HEADER_HEIGHT +
      16 +
      Math.max(BOARD_BASE_HEIGHT, totalBoardH) +
      Math.max(0, members.length - 1) * POOL_BOARD_GAP +
      POOL_PAD_BOTTOM;
    poolDimensions.set(pool.pool_id, { width, height });
    g.setNode(`pool:${pool.pool_id}`, { width, height });
  }

  for (const b of standaloneBoards) {
    g.setNode(b.board_id, {
      width: NODE_WIDTH,
      height: boardHeights.get(b.board_id) ?? BOARD_BASE_HEIGHT,
    });
  }

  for (const rf of data.rfUnits) {
    g.setNode(rf.rf_id, {
      width: NODE_WIDTH,
      height: rfHeights.get(rf.rf_id) ?? RF_BASE_HEIGHT,
    });
  }

  for (const f of data.fibers) {
    const srcBoard = boardMap.get(f.source_node);
    const srcKey =
      srcBoard?.pool_id && canvasPoolIdSet.has(srcBoard.pool_id)
        ? `pool:${srcBoard.pool_id}`
        : f.source_node;
    const tgtBoard = boardMap.get(f.target_node);
    const tgtKey =
      tgtBoard?.pool_id && canvasPoolIdSet.has(tgtBoard.pool_id)
        ? `pool:${tgtBoard.pool_id}`
        : f.target_node;

    if (g.hasNode(srcKey) && g.hasNode(tgtKey)) {
      g.setEdge(srcKey, tgtKey);
    }
  }

  dagre.layout(g);

  const nodePos = new Map<string, { x: number; y: number }>();
  for (const id of g.nodes()) {
    const pos = g.node(id);
    if (pos) nodePos.set(id, { x: pos.x, y: pos.y });
  }

  return {
    boardsByPool,
    standaloneBoards,
    canvasPools,
    poolDimensions,
    boardHeights,
    rfHeights,
    nodePos,
  };
});

/**
 * Builds Vue Flow nodes & edges using stable precomputed Dagre coordinates,
 * filtering collapsed PB descendants without altering layout or viewport.
 */
const graphElements = computed(() => {
  const data = props.topology;
  const hl = highlights.value;
  const activeLayer = ui.value.activeLayer;
  const selected = ui.value.selected;
  const hidden = hiddenNodeIds.value;

  const {
    boardsByPool,
    standaloneBoards,
    canvasPools,
    poolDimensions,
    boardHeights,
    rfHeights,
    nodePos,
  } = baseLayout.value;

  const boardMap = new Map(data.boards.map((b) => [b.board_id, b]));
  const rfMap = new Map(data.rfUnits.map((r) => [r.rf_id, r]));

  const visibleRfUnits = data.rfUnits.filter((r) => !hidden.has(r.rf_id));
  const visibleFibers = data.fibers.filter(
    (f) => !hidden.has(f.source_node) && !hidden.has(f.target_node)
  );

  const absBox = new Map<string, { x: number; y: number; w: number; h: number }>();
  const nodes: Node[] = [];

  const handleSelectPort = (portId: string, parentNodeId: string) => {
    topoStore.selectEntity(props.neId, { kind: 'port', id: portId, parentNodeId });
  };
  const handleToggleCollapse = (pbId: string) => {
    topoStore.togglePbCollapse(props.neId, pbId);
  };

  for (const rf of visibleRfUnits) {
    const pos = nodePos.get(rf.rf_id);
    if (!pos) continue;
    const h = rfHeights.get(rf.rf_id) ?? RF_BASE_HEIGHT;
    absBox.set(rf.rf_id, {
      x: pos.x - NODE_WIDTH / 2,
      y: pos.y - h / 2,
      w: NODE_WIDTH,
      h,
    });
  }

  const combineMemberSet = new Set<string>();
  for (const hull of hl.combineHulls) {
    const boxes = hull.rfIds
      .map((id) => absBox.get(id))
      .filter((b): b is { x: number; y: number; w: number; h: number } => Boolean(b));
    if (boxes.length < 2) continue;

    for (const id of hull.rfIds) combineMemberSet.add(id);

    const padX = 18;
    const padTop = 26;
    const padBottom = 18;
    const minX = Math.min(...boxes.map((b) => b.x)) - padX;
    const minY = Math.min(...boxes.map((b) => b.y)) - padTop;
    const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + padX;
    const maxY = Math.max(...boxes.map((b) => b.y + b.h)) + padBottom;

    const firstType = rfMap.get(hull.rfIds[0])?.unit_type?.toUpperCase();
    const unitKindLabel = firstType === 'PRRU' ? 'pRRU' : '射频单元';

    nodes.push({
      id: `hull:${hull.cellId}`,
      type: 'combine-hull',
      position: { x: minX, y: minY },
      selectable: false,
      draggable: false,
      zIndex: -1,
      data: {
        cellName: hull.cellName,
        rfCount: hull.rfIds.length,
        unitKindLabel,
        width: maxX - minX,
        height: maxY - minY,
      } satisfies CombineHullNodeData,
    });
  }

  // 2. Pool Container nodes & their child Board nodes
  for (const pool of canvasPools) {
    const pos = nodePos.get(`pool:${pool.pool_id}`);
    const dims = poolDimensions.get(pool.pool_id);
    if (!pos || !dims) continue;

    const poolX = pos.x - dims.width / 2;
    const poolY = pos.y - dims.height / 2;
    const members = boardsByPool.get(pool.pool_id) ?? [];
    const formula =
      members.length > 0
        ? `${members.map((m) => m.capacity_label).join(' + ')} = ${pool.total_capacity}`
        : `聚合能力 ${pool.total_capacity}`;

    const isPoolSelected = selected?.kind === 'pool' && selected.id === pool.pool_id;
    const anyMemberHighlighted = members.some((b) => hl.highlightedNodeIds.has(b.board_id));

    nodes.push({
      id: `pool:${pool.pool_id}`,
      type: 'pool-group',
      position: { x: poolX, y: poolY },
      draggable: false,
      zIndex: 0,
      data: {
        pool,
        boardCapFormula: formula,
        selected: isPoolSelected,
        dimmed: hl.active && !isPoolSelected && !anyMemberHighlighted,
        width: dims.width,
        height: dims.height,
      } satisfies PoolGroupNodeData,
    });

    let cursorY = POOL_HEADER_HEIGHT + 16;
    members.forEach((board) => {
      const relX = POOL_PAD_X;
      const relY = cursorY;
      cursorY += (boardHeights.get(board.board_id) ?? BOARD_BASE_HEIGHT) + POOL_BOARD_GAP;
      const isSelected = selected?.kind === 'board' && selected.id === board.board_id;
      const isHighlighted = hl.highlightedNodeIds.has(board.board_id);

      nodes.push({
        id: board.board_id,
        type: 'board-node',
        parentNode: `pool:${pool.pool_id}`,
        extent: 'parent',
        position: { x: relX, y: relY },
        zIndex: 10,
        data: {
          board,
          activeLayer,
          selected: isSelected,
          highlighted: isHighlighted,
          dimmed: hl.active && !isSelected && !isHighlighted && !isPoolSelected,
          onSelectPort: handleSelectPort,
        } satisfies BoardNodeData,
      });
    });
  }

  // 3. Standalone Board nodes
  for (const board of standaloneBoards) {
    const pos = nodePos.get(board.board_id);
    if (!pos) continue;
    const bh = boardHeights.get(board.board_id) ?? BOARD_BASE_HEIGHT;
    const isSelected = selected?.kind === 'board' && selected.id === board.board_id;
    const isHighlighted = hl.highlightedNodeIds.has(board.board_id);

    nodes.push({
      id: board.board_id,
      type: 'board-node',
      position: { x: pos.x - NODE_WIDTH / 2, y: pos.y - bh / 2 },
      zIndex: 10,
      data: {
        board,
        activeLayer,
        selected: isSelected,
        highlighted: isHighlighted,
        dimmed: hl.active && !isSelected && !isHighlighted,
        onSelectPort: handleSelectPort,
      } satisfies BoardNodeData,
    });
  }

  // 4. Visible RF Unit nodes (AAU / RRU / PB / pRRU / equip_type)
  for (const rf of visibleRfUnits) {
    const box = absBox.get(rf.rf_id);
    if (!box) continue;
    const isSelected = selected?.kind === 'rf' && selected.id === rf.rf_id;
    const isHighlighted = hl.highlightedNodeIds.has(rf.rf_id);
    const descSet = pbDescendantMap.value.get(rf.rf_id);
    const isCollapsiblePb =
      rf.unit_type.toUpperCase() === 'PB' && Boolean(descSet && descSet.size > 0);

    nodes.push({
      id: rf.rf_id,
      type: 'rf-node',
      position: { x: box.x, y: box.y },
      zIndex: 10,
      data: {
        rf,
        activeLayer,
        selected: isSelected,
        highlighted: isHighlighted,
        dimmed: hl.active && !isSelected && !isHighlighted,
        superRole: hl.rfSuperRoles.get(rf.rf_id),
        combineMember: combineMemberSet.has(rf.rf_id),
        isCollapsiblePb,
        isCollapsed: ui.value.collapsedPbIds.includes(rf.rf_id),
        descendantCount: descSet?.size ?? 0,
        onToggleCollapse: handleToggleCollapse,
        onSelectPort: handleSelectPort,
      } satisfies RfUnitNodeData,
    });
  }

  // 5. Physical Fiber Edges (binding exact source_port & target_port handles!)
  const edges: Edge[] = [];
  for (const fiber of visibleFibers) {
    const srcPorts =
      boardMap.get(fiber.source_node)?.ports ?? rfMap.get(fiber.source_node)?.ports ?? [];
    const tgtPorts =
      boardMap.get(fiber.target_node)?.ports ?? rfMap.get(fiber.target_node)?.ports ?? [];

    const sourceHandle =
      fiber.source_port && hasPortId(srcPorts, fiber.source_port)
        ? `port:${fiber.source_port}`
        : 'node-out';
    const targetHandle =
      fiber.target_port && hasPortId(tgtPorts, fiber.target_port)
        ? `port:${fiber.target_port}`
        : 'node-in';

    const isSelected = selected?.kind === 'fiber' && selected.id === fiber.edge_id;
    const isHighlighted = hl.highlightedEdgeIds.has(fiber.edge_id);

    edges.push({
      id: fiber.edge_id,
      type: 'fiber-edge',
      source: fiber.source_node,
      sourceHandle,
      target: fiber.target_node,
      targetHandle,
      zIndex: isHighlighted ? 6 : 2,
      data: {
        fiber,
        activeLayer,
        highlighted: isHighlighted,
        dimmed: hl.active && !isHighlighted && !isSelected,
        selected: isSelected,
      } satisfies FiberEdgeData,
    });
  }

  // 6. Cross-Board Baseband Compute Links (blue dashed curved arc)
  const seenComputeEdge = new Set<string>();
  for (const link of hl.computeLinks) {
    if (hidden.has(link.sourceRfId)) continue;
    seenComputeEdge.add(`${link.sourceRfId}->${link.targetBoardId}`);
    edges.push({
      id: link.id,
      type: 'compute-link',
      source: link.sourceRfId,
      sourceHandle: 'compute-top-src',
      target: link.targetBoardId,
      targetHandle: 'compute-top-tgt',
      selectable: false,
      zIndex: 30,
      data: {
        label: link.label,
        cellName: link.cellName,
      } satisfies ComputeLinkEdgeData,
    });
  }

  // 7. Persistent logical compute links from SDR FS / CFS bridge boards to referenced baseband boards
  const bridgePairs = new Map<string, { bridgeId: string; boardId: string; kind: 'FS' | 'CFS' }>();
  for (const cell of data.cells) {
    const bridgeId = String(cell.ext['bridge_node_id'] ?? '').trim();
    if (!bridgeId || !cell.ref_board_id || hidden.has(bridgeId)) continue;
    if (!rfMap.has(bridgeId) || !boardMap.has(cell.ref_board_id)) continue;
    const kind: 'FS' | 'CFS' = cell.ext['via_fs'] === true ? 'FS' : 'CFS';
    const pairKey = `${bridgeId}->${cell.ref_board_id}`;
    if (!bridgePairs.has(pairKey) && !seenComputeEdge.has(pairKey)) {
      bridgePairs.set(pairKey, { bridgeId, boardId: cell.ref_board_id, kind });
    }
  }
  for (const [pairKey, info] of bridgePairs.entries()) {
    edges.push({
      id: `bridge-compute:${pairKey}`,
      type: 'compute-link',
      source: info.bridgeId,
      sourceHandle: 'compute-top-src',
      target: info.boardId,
      targetHandle: 'compute-top-tgt',
      selectable: false,
      zIndex: 15,
      data: {
        label: info.kind === 'FS' ? `FS 跨板基带 → ${info.boardId}` : `CFS 桥接基带 → ${info.boardId}`,
        cellName: info.kind === 'FS' ? 'FS 背板光口交换引用' : 'CFS 端口映射桥接引用',
      } satisfies ComputeLinkEdgeData,
    });
  }

  return { nodes, edges };
});

// Only auto fitView when switching NE (never reset viewport when collapsing/expanding PB)
watch(
  () => props.neId,
  async () => {
    await nextTick();
    setTimeout(() => {
      fitView({ padding: 0.16, duration: 260 });
    }, 60);
  },
  { immediate: true }
);

function handleNodeClick({ node }: { node: Node }) {
  if (node.type === 'pool-group') {
    topoStore.selectEntity(props.neId, {
      kind: 'pool',
      id: node.id.replace(/^pool:/, ''),
    });
  } else if (node.type === 'board-node') {
    topoStore.selectEntity(props.neId, { kind: 'board', id: node.id });
  } else if (node.type === 'rf-node') {
    topoStore.selectEntity(props.neId, { kind: 'rf', id: node.id });
  }
}

function handleEdgeClick({ edge }: { edge: Edge }) {
  if (edge.type === 'fiber-edge') {
    topoStore.selectEntity(props.neId, { kind: 'fiber', id: edge.id });
  }
}

function handlePaneClick() {
  topoStore.selectEntity(props.neId, null);
}
</script>

<template>
  <div class="relative flex h-full w-full flex-col overflow-hidden bg-slate-950">
    <!-- Floating Top Layer Switcher & Controls -->
    <div
      class="pointer-events-none absolute left-3 right-3 top-3 z-20 flex flex-wrap items-center justify-between gap-2"
    >
      <!-- Layer Switcher -->
      <div
        class="pointer-events-auto inline-flex items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-900/95 p-1 shadow-xl backdrop-blur-xs"
      >
        <button
          v-for="layer in layers"
          :key="layer.key"
          type="button"
          class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
          :class="
            ui.activeLayer === layer.key
              ? 'bg-sky-500 text-slate-950 font-semibold'
              : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
          "
          @click="topoStore.setLayer(neId, layer.key)"
        >
          <component :is="layer.icon" class="h-3.5 w-3.5" />
          <span>{{ layer.label }}</span>
        </button>
      </div>

      <!-- Actions -->
      <div class="pointer-events-auto flex items-center gap-1.5">
        <button
          v-if="ui.selected"
          type="button"
          class="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer shadow"
          @click="topoStore.selectEntity(neId, null)"
        >
          <XCircle class="h-3.5 w-3.5 text-slate-400" />
          <span>清除高亮</span>
        </button>
        <button
          type="button"
          class="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer shadow"
          @click="fitView({ padding: 0.16, duration: 260 })"
        >
          <Maximize2 class="h-3.5 w-3.5 text-sky-400" />
          <span>自适应居中</span>
        </button>
      </div>
    </div>

    <!-- Vue Flow Canvas -->
    <VueFlow
      :id="`ne-flow-${neId}`"
      :nodes="graphElements.nodes"
      :edges="graphElements.edges"
      :min-zoom="0.2"
      :max-zoom="2.2"
      :nodes-connectable="false"
      fit-view-on-init
      class="flex-1"
      @node-click="handleNodeClick"
      @edge-click="handleEdgeClick"
      @pane-click="handlePaneClick"
    >
      <Background pattern-color="#1e293b" :gap="20" :size="1.2" />
      <Controls position="bottom-left" />

      <template #node-pool-group="nodeProps">
        <PoolGroupNode :data="nodeProps.data" />
      </template>
      <template #node-board-node="nodeProps">
        <BoardNode :data="nodeProps.data" />
      </template>
      <template #node-rf-node="nodeProps">
        <RfUnitNode :data="nodeProps.data" />
      </template>
      <template #node-combine-hull="nodeProps">
        <CombineHullNode :data="nodeProps.data" />
      </template>

      <template #edge-fiber-edge="edgeProps">
        <FiberEdge v-bind="edgeProps" />
      </template>
      <template #edge-compute-link="edgeProps">
        <ComputeLinkEdge v-bind="edgeProps" />
      </template>
    </VueFlow>

    <!-- Bottom Compact Semantic Legend -->
    <div
      class="pointer-events-none absolute bottom-3 right-3 z-20 hidden xl:flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-[10px] text-slate-300 shadow-lg"
    >
      <span class="flex items-center gap-1">
        <span class="inline-block h-2 w-2 rounded-full bg-emerald-400" />
        物理光路
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-4 border-t-2 border-dashed border-sky-400" />
        跨板槽位引用
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-2.5 w-2.5 rounded border-2 border-amber-400" />
        [主] PCell
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-2.5 w-2.5 rounded border border-dashed border-cyan-400" />
        [辅] SCell
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-2.5 w-2.5 rounded border border-fuchsia-400 bg-fuchsia-500/25" />
        pRRU 射频合并
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-2 w-2 rounded-full bg-rose-500" />
        超配预警
      </span>
    </div>
  </div>
</template>

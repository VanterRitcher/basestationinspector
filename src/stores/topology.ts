import { defineStore } from 'pinia';
import { reactive } from 'vue';
import type { NeTopologyPayload, SuperRole, UiCell } from '@shared/types';

export type TopologyLayer = 'ports' | 'fibers' | 'capacity';

export type SelectedEntity =
  | { kind: 'pool'; id: string }
  | { kind: 'board'; id: string }
  | { kind: 'port'; id: string; parentNodeId: string }
  | { kind: 'rf'; id: string }
  | { kind: 'fiber'; id: string }
  | { kind: 'cell'; id: string }
  | { kind: 'supercell'; id: string };

export interface ComputeLinkSpec {
  id: string;
  sourceRfId: string;
  targetBoardId: string;
  cellId: string;
  cellName: string;
  label: string;
}

export interface CombineHullSpec {
  cellId: string;
  cellName: string;
  rfIds: string[];
}

export interface HighlightState {
  active: boolean;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  highlightedCellIds: Set<string>;
  rfSuperRoles: Map<string, SuperRole>;
  combineHulls: CombineHullSpec[];
  computeLinks: ComputeLinkSpec[];
}

export interface NeUiState {
  activeLayer: TopologyLayer;
  leftTab: 'cells' | 'pools';
  selected: SelectedEntity | null;
  collapsedPbIds: string[];
  loading: boolean;
  error: string | null;
}

function createDefaultUiState(): NeUiState {
  return {
    activeLayer: 'ports',
    leftTab: 'cells',
    selected: null,
    collapsedPbIds: [],
    loading: false,
    error: null,
  };
}

export const useTopologyStore = defineStore('topology', () => {
  const dataByNeId = reactive<Record<string, NeTopologyPayload | undefined>>({});
  const uiByNeId = reactive<Record<string, NeUiState>>({});

  function ensureUi(neId: string): NeUiState {
    if (!uiByNeId[neId]) {
      uiByNeId[neId] = createDefaultUiState();
    }
    return uiByNeId[neId];
  }

  async function loadNeTopology(neId: string, force = false): Promise<void> {
    const ui = ensureUi(neId);
    if (!force && dataByNeId[neId]) return;

    ui.loading = true;
    ui.error = null;
    try {
      const payload = await window.bsiApi.queryNeTopology(neId);
      dataByNeId[neId] = payload;
    } catch (err) {
      ui.error = err instanceof Error ? err.message : String(err);
    } finally {
      ui.loading = false;
    }
  }

  function setLayer(neId: string, layer: TopologyLayer) {
    ensureUi(neId).activeLayer = layer;
  }

  function setLeftTab(neId: string, tab: 'cells' | 'pools') {
    ensureUi(neId).leftTab = tab;
  }

  function togglePbCollapse(neId: string, pbId: string) {
    const ui = ensureUi(neId);
    const idx = ui.collapsedPbIds.indexOf(pbId);
    if (idx >= 0) {
      ui.collapsedPbIds.splice(idx, 1);
    } else {
      ui.collapsedPbIds.push(pbId);
    }
  }

  /**
   * Ensures any PB that is an ancestor of the given RF IDs is expanded.
   */
  function autoExpandPbsForRfIds(neId: string, targetRfIds: string[]) {
    const data = dataByNeId[neId];
    const ui = ensureUi(neId);
    if (!data || ui.collapsedPbIds.length === 0) return;

    const parentMap = new Map<string, string[]>();
    for (const f of data.fibers) {
      const list = parentMap.get(f.target_node) ?? [];
      list.push(f.source_node);
      parentMap.set(f.target_node, list);
    }

    const toExpand = new Set<string>();
    const queue = [...targetRfIds];
    const visited = new Set<string>(queue);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (ui.collapsedPbIds.includes(curr)) {
        toExpand.add(curr);
      }
      for (const p of parentMap.get(curr) ?? []) {
        if (!visited.has(p)) {
          visited.add(p);
          queue.push(p);
        }
      }
    }

    if (toExpand.size > 0) {
      ui.collapsedPbIds = ui.collapsedPbIds.filter((id) => !toExpand.has(id));
    }
  }

  function selectEntity(neId: string, entity: SelectedEntity | null) {
    const ui = ensureUi(neId);
    ui.selected = entity;

    const data = dataByNeId[neId];
    if (!data || !entity) return;

    // Auto-expand PB when selecting a cell / supercell that includes pRRUs
    if (entity.kind === 'cell') {
      const cell = data.cells.find((c) => c.cell_id === entity.id);
      if (cell) {
        autoExpandPbsForRfIds(neId, cell.rf_ids);
      }
    } else if (entity.kind === 'supercell') {
      const memberRfIds = data.cells
        .filter((c) => c.super_cell_id === entity.id)
        .flatMap((c) => c.rf_ids);
      autoExpandPbsForRfIds(neId, memberRfIds);
    }
  }

  /**
   * Computes all 4 semantic overlay highlights for the current selection.
   */
  function getHighlights(neId: string): HighlightState {
    const empty: HighlightState = {
      active: false,
      highlightedNodeIds: new Set(),
      highlightedEdgeIds: new Set(),
      highlightedCellIds: new Set(),
      rfSuperRoles: new Map(),
      combineHulls: [],
      computeLinks: [],
    };

    const data = dataByNeId[neId];
    const ui = uiByNeId[neId];
    if (!data || !ui || !ui.selected) return empty;

    const selected = ui.selected;
    const highlightedNodeIds = new Set<string>();
    const highlightedEdgeIds = new Set<string>();
    const highlightedCellIds = new Set<string>();
    const rfSuperRoles = new Map<string, SuperRole>();
    const combineHulls: CombineHullSpec[] = [];
    const computeLinks: ComputeLinkSpec[] = [];

    // Build reverse adjacency (target_node -> incoming fibers)
    const incomingFibers = new Map<string, typeof data.fibers>();
    for (const f of data.fibers) {
      const list = incomingFibers.get(f.target_node) ?? [];
      list.push(f);
      incomingFibers.set(f.target_node, list);
    }

    const traceUpstreamToBoard = (startRfIds: string[]) => {
      const queue = [...startRfIds];
      const visited = new Set<string>(startRfIds);
      for (const id of startRfIds) highlightedNodeIds.add(id);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        const inEdges = incomingFibers.get(curr) ?? [];
        for (const edge of inEdges) {
          highlightedEdgeIds.add(edge.edge_id);
          highlightedNodeIds.add(edge.source_node);
          if (!visited.has(edge.source_node)) {
            visited.add(edge.source_node);
            queue.push(edge.source_node);
          }
        }
      }
    };

    const getCellRefBoardIds = (cell: UiCell): string[] => {
      const extIds = cell.ext['ref_board_ids'];
      if (Array.isArray(extIds) && extIds.length > 0) {
        return extIds.map(String).filter(Boolean);
      }
      return cell.ref_board_id ? [cell.ref_board_id] : [];
    };

    const applyCellSemantics = (cell: UiCell) => {
      highlightedCellIds.add(cell.cell_id);
      if (cell.phy_board_id) highlightedNodeIds.add(cell.phy_board_id);
      for (const bid of getCellRefBoardIds(cell)) {
        highlightedNodeIds.add(bid);
      }

      // 1. Physical fiber path upstream from all RF units
      traceUpstreamToBoard(cell.rf_ids);

      // 2. Supercell primary/secondary role ring
      if (cell.super_role === 'PRIMARY' || cell.super_role === 'SECONDARY') {
        for (const rfId of cell.rf_ids) {
          const existing = rfSuperRoles.get(rfId);
          // PRIMARY takes visual precedence if shared
          if (existing !== 'PRIMARY') {
            rfSuperRoles.set(rfId, cell.super_role);
          }
        }
      }

      // 3. pRRU / multi-RRU combine envelope hull
      if (cell.rf_ids.length > 1) {
        combineHulls.push({
          cellId: cell.cell_id,
          cellName: cell.cell_name,
          rfIds: [...cell.rf_ids],
        });
      }

      // 4. Cross-board baseband compute link
      if (cell.is_cross_board && cell.ref_board_id && cell.rf_ids.length > 0) {
        const anchorRfId = cell.rf_ids[0];
        const bpKey = cell.ext['基带资源(bp_key)'];
        computeLinks.push({
          id: `compute:${cell.cell_id}:${anchorRfId}->${cell.ref_board_id}`,
          sourceRfId: anchorRfId,
          targetBoardId: cell.ref_board_id,
          cellId: cell.cell_id,
          cellName: cell.cell_name,
          label: bpKey ? `跨板基带引用 (${String(bpKey)})` : '跨板基带引用',
        });
      }
    };

    if (selected.kind === 'cell') {
      const cell = data.cells.find((c) => c.cell_id === selected.id);
      if (cell) applyCellSemantics(cell);
    } else if (selected.kind === 'supercell') {
      const members = data.cells.filter((c) => c.super_cell_id === selected.id);
      for (const cell of members) {
        applyCellSemantics(cell);
      }
    } else if (selected.kind === 'rf') {
      highlightedNodeIds.add(selected.id);
      traceUpstreamToBoard([selected.id]);
      for (const cell of data.cells) {
        if (cell.rf_ids.includes(selected.id)) {
          highlightedCellIds.add(cell.cell_id);
          if (cell.is_cross_board && cell.ref_board_id) {
            highlightedNodeIds.add(cell.ref_board_id);
            computeLinks.push({
              id: `compute:${cell.cell_id}:${selected.id}->${cell.ref_board_id}`,
              sourceRfId: selected.id,
              targetBoardId: cell.ref_board_id,
              cellId: cell.cell_id,
              cellName: cell.cell_name,
              label: '跨板基带引用',
            });
          }
        }
      }
    } else if (selected.kind === 'board') {
      highlightedNodeIds.add(selected.id);
      for (const f of data.fibers) {
        if (f.source_node === selected.id) {
          highlightedEdgeIds.add(f.edge_id);
          highlightedNodeIds.add(f.target_node);
        }
      }
      for (const cell of data.cells) {
        const refIds = getCellRefBoardIds(cell);
        if (refIds.includes(selected.id) || cell.phy_board_id === selected.id) {
          highlightedCellIds.add(cell.cell_id);
        }
      }
    } else if (selected.kind === 'pool') {
      const poolObj = data.pools.find((p) => p.pool_id === selected.id);
      const extBoardIds = Array.isArray(poolObj?.ext['member_board_ids'])
        ? (poolObj!.ext['member_board_ids'] as unknown[]).map(String)
        : [];
      for (const bid of extBoardIds) highlightedNodeIds.add(bid);
      for (const b of data.boards) {
        if (b.pool_id === selected.id) highlightedNodeIds.add(b.board_id);
      }
      for (const cell of data.cells) {
        if (
          cell.ref_pool_id === selected.id ||
          String(cell.ext['基带资源(bp_key)'] ?? '') === selected.id
        ) {
          highlightedCellIds.add(cell.cell_id);
        }
      }
    } else if (selected.kind === 'fiber') {
      const fiber = data.fibers.find((f) => f.edge_id === selected.id);
      if (fiber) {
        highlightedEdgeIds.add(fiber.edge_id);
        highlightedNodeIds.add(fiber.source_node);
        highlightedNodeIds.add(fiber.target_node);
      }
    } else if (selected.kind === 'port') {
      highlightedNodeIds.add(selected.parentNodeId);
      for (const f of data.fibers) {
        if (f.source_port === selected.id || f.target_port === selected.id) {
          highlightedEdgeIds.add(f.edge_id);
          highlightedNodeIds.add(f.source_node);
          highlightedNodeIds.add(f.target_node);
        }
      }
    }

    return {
      active: true,
      highlightedNodeIds,
      highlightedEdgeIds,
      highlightedCellIds,
      rfSuperRoles,
      combineHulls,
      computeLinks,
    };
  }

  function evictNe(neId: string) {
    delete dataByNeId[neId];
    delete uiByNeId[neId];
  }

  function clearAll() {
    for (const key of Object.keys(dataByNeId)) {
      delete dataByNeId[key];
    }
    for (const key of Object.keys(uiByNeId)) {
      delete uiByNeId[key];
    }
  }

  return {
    dataByNeId,
    uiByNeId,
    ensureUi,
    loadNeTopology,
    setLayer,
    setLeftTab,
    togglePbCollapse,
    selectEntity,
    getHighlights,
    evictNe,
    clearAll,
  };
});

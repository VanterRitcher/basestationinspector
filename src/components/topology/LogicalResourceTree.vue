<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Cpu,
  Layers,
  Radio,
  Search,
  Sparkles,
} from 'lucide-vue-next';
import type { NeTopologyPayload, UiBoard, UiCell, UiPool } from '@shared/types';
import { useTopologyStore } from '@/stores/topology';

const props = defineProps<{
  neId: string;
  topology: NeTopologyPayload;
}>();

const topoStore = useTopologyStore();
const ui = computed(() => topoStore.ensureUi(props.neId));
const highlights = computed(() => topoStore.getHighlights(props.neId));

const search = ref('');
const selectedTech = ref<string>('ALL');
const collapsedSuperCells = ref<Set<string>>(new Set());

const boardLabelMap = computed(() => {
  const m = new Map<string, string>();
  for (const b of props.topology.boards) {
    m.set(b.board_id, b.slot_label || b.board_id);
  }
  return m;
});

const boardById = computed(() => {
  const m = new Map<string, UiBoard>();
  for (const b of props.topology.boards) {
    m.set(b.board_id, b);
  }
  return m;
});

const rfLabelMap = computed(() => {
  const m = new Map<string, { label: string; type: string }>();
  for (const r of props.topology.rfUnits) {
    m.set(r.rf_id, { label: r.label, type: r.unit_type });
  }
  return m;
});

// Dynamically discover available RATs (e.g. NR, FDD-LTE, NB-IoT)
const availableTechs = computed(() => {
  const set = new Set<string>();
  for (const c of props.topology.cells) {
    const t = String(c.ext['制式'] ?? '').trim();
    if (t) set.add(t);
  }
  return Array.from(set);
});

interface SuperCellGroup {
  superCellId: string;
  superCellName: string;
  cells: UiCell[];
}

const filteredCells = computed(() => {
  const q = search.value.trim().toLowerCase();
  return props.topology.cells.filter((c) => {
    if (selectedTech.value !== 'ALL') {
      const t = String(c.ext['制式'] ?? '').trim();
      if (t !== selectedTech.value) return false;
    }
    if (!q) return true;
    return (
      c.cell_id.toLowerCase().includes(q) ||
      c.cell_name.toLowerCase().includes(q) ||
      (c.super_cell_name ?? '').toLowerCase().includes(q) ||
      c.ref_board_id.toLowerCase().includes(q) ||
      c.phy_board_id.toLowerCase().includes(q) ||
      String(c.ext['基带资源(bp_key)'] ?? '').toLowerCase().includes(q) ||
      String(c.ext['引用槽位(bp_slot)'] ?? '').toLowerCase().includes(q) ||
      String(c.ext['频段'] ?? '').toLowerCase().includes(q) ||
      String(c.ext['PLMN'] ?? '').toLowerCase().includes(q)
    );
  });
});

const superCellGroups = computed<SuperCellGroup[]>(() => {
  const map = new Map<string, SuperCellGroup>();
  for (const c of filteredCells.value) {
    if (!c.super_cell_id) continue;
    let group = map.get(c.super_cell_id);
    if (!group) {
      group = {
        superCellId: c.super_cell_id,
        superCellName: c.super_cell_name || c.super_cell_id,
        cells: [],
      };
      map.set(c.super_cell_id, group);
    }
    group.cells.push(c);
  }
  for (const g of map.values()) {
    g.cells.sort((a, b) => {
      const partA =
        a.ext['cp_part_id'] !== null && a.ext['cp_part_id'] !== undefined
          ? Number(a.ext['cp_part_id'])
          : a.super_role === 'PRIMARY'
            ? 0
            : 99;
      const partB =
        b.ext['cp_part_id'] !== null && b.ext['cp_part_id'] !== undefined
          ? Number(b.ext['cp_part_id'])
          : b.super_role === 'PRIMARY'
            ? 0
            : 99;
      if (partA !== partB) return partA - partB;
      return a.cell_id.localeCompare(b.cell_id);
    });
  }
  return Array.from(map.values());
});

const standaloneCells = computed(() =>
  filteredCells.value.filter((c) => !c.super_cell_id)
);

function getPoolMemberBoards(pool: UiPool): UiBoard[] {
  const extIds = pool.ext['member_board_ids'];
  if (Array.isArray(extIds) && extIds.length > 0) {
    return extIds
      .map((id) => boardById.value.get(String(id)))
      .filter((b): b is UiBoard => Boolean(b));
  }
  return props.topology.boards.filter((b) => b.pool_id === pool.pool_id);
}

const standaloneBoards = computed(() => {
  const coveredBoardIds = new Set<string>();
  for (const p of props.topology.pools) {
    for (const b of getPoolMemberBoards(p)) {
      coveredBoardIds.add(b.board_id);
    }
  }
  return props.topology.boards.filter((b) => !coveredBoardIds.has(b.board_id));
});

function toggleSuperCollapse(superId: string) {
  const next = new Set(collapsedSuperCells.value);
  if (next.has(superId)) next.delete(superId);
  else next.add(superId);
  collapsedSuperCells.value = next;
}

function formatRfTag(cell: UiCell): string {
  if (cell.rf_ids.length === 0) return '未绑定射频';
  if (cell.rf_ids.length === 1) {
    const info = rfLabelMap.value.get(cell.rf_ids[0]);
    return info ? info.label : cell.rf_ids[0];
  }
  const firstType = rfLabelMap.value.get(cell.rf_ids[0])?.type || 'RRU';
  return `${firstType === 'PRRU' ? 'pRRU' : firstType} ×${cell.rf_ids.length} 合并`;
}

function formatBpTag(cell: UiCell): string {
  const bpKey = String(cell.ext['基带资源(bp_key)'] ?? '').trim();
  const bpSlot = String(cell.ext['引用槽位(bp_slot)'] ?? '').trim();
  if (bpKey && bpSlot) return `${bpKey} (槽${bpSlot})`;
  if (bpKey) return bpKey;
  return boardSlot(cell.ref_board_id);
}

function formatPlmns(cell: UiCell): string[] {
  const raw = String(cell.ext['PLMN'] ?? '').trim();
  if (!raw) return [];
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) => {
      const mcc = item.match(/MCC\s*=\s*(\d+)/i)?.[1];
      const mnc = item.match(/MNC\s*=\s*(\d+)/i)?.[1];
      return mcc && mnc ? `${mcc}-${mnc}` : item;
    });
}

function techBadgeClass(tech: string): string {
  const u = tech.toUpperCase();
  if (u.includes('NR') || u.includes('5G')) return 'bg-sky-500/20 text-sky-300 border-sky-500/35';
  if (u.includes('FDD') || u.includes('4G') || u.includes('LTE')) {
    return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/35';
  }
  if (u.includes('NB')) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35';
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

function boardSlot(boardId: string): string {
  if (!boardId) return '未关联';
  return boardLabelMap.value.get(boardId) || boardId;
}

function isCellSelected(cellId: string): boolean {
  return ui.value.selected?.kind === 'cell' && ui.value.selected.id === cellId;
}

function isSuperSelected(superId: string): boolean {
  return ui.value.selected?.kind === 'supercell' && ui.value.selected.id === superId;
}

function isCellHighlighted(cellId: string): boolean {
  return highlights.value.highlightedCellIds.has(cellId);
}
</script>

<template>
  <aside class="flex h-full flex-col overflow-hidden border-r border-slate-800 bg-slate-900/80">
    <!-- Left Tabs Switcher -->
    <div class="grid shrink-0 grid-cols-2 border-b border-slate-800 bg-slate-950/60 p-1 gap-1">
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer"
        :class="
          ui.leftTab === 'cells'
            ? 'bg-slate-800 text-sky-300 shadow-sm'
            : 'text-slate-400 hover:text-slate-200'
        "
        @click="topoStore.setLeftTab(neId, 'cells')"
      >
        <Radio class="h-3.5 w-3.5" />
        <span>小区与载波</span>
        <span class="rounded bg-slate-700/80 px-1 text-[10px] tabular-nums text-slate-300">
          {{ topology.cells.length }}
        </span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer"
        :class="
          ui.leftTab === 'pools'
            ? 'bg-slate-800 text-sky-300 shadow-sm'
            : 'text-slate-400 hover:text-slate-200'
        "
        @click="topoStore.setLeftTab(neId, 'pools')"
      >
        <Layers class="h-3.5 w-3.5" />
        <span>基带池容量</span>
        <span class="rounded bg-slate-700/80 px-1 text-[10px] tabular-nums text-slate-300">
          {{ topology.pools.length }}
        </span>
      </button>
    </div>

    <!-- TAB 1: Cells, Carriers & SuperCells -->
    <template v-if="ui.leftTab === 'cells'">
      <div class="shrink-0 space-y-2 border-b border-slate-800/80 p-2.5">
        <div class="relative">
          <Search
            class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
          />
          <input
            v-model="search"
            type="text"
            placeholder="过滤小区、载波、bp_key、槽位、PLMN..."
            class="w-full rounded-md border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <!-- Multi-RAT Filter Pills (NR / FDD-LTE / NB-IoT) -->
        <div v-if="availableTechs.length > 1" class="flex flex-wrap gap-1">
          <button
            type="button"
            class="rounded border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer"
            :class="
              selectedTech === 'ALL'
                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
            "
            @click="selectedTech = 'ALL'"
          >
            全部 ({{ topology.cells.length }})
          </button>
          <button
            v-for="tech in availableTechs"
            :key="tech"
            type="button"
            class="rounded border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer"
            :class="
              selectedTech === tech
                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
            "
            @click="selectedTech = tech"
          >
            {{ tech }}
          </button>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        <!-- SuperCell 2-Level Trees -->
        <div v-if="superCellGroups.length > 0" class="space-y-2">
          <div class="px-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400/90">
            超级小区 ({{ superCellGroups.length }})
          </div>

          <div
            v-for="group in superCellGroups"
            :key="group.superCellId"
            class="overflow-hidden rounded-lg border transition-colors"
            :class="
              isSuperSelected(group.superCellId)
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-800 bg-slate-950/60'
            "
          >
            <!-- SuperCell Header Row -->
            <div
              class="flex items-center justify-between gap-1.5 px-2.5 py-2 cursor-pointer hover:bg-slate-800/60"
              @click="topoStore.selectEntity(neId, { kind: 'supercell', id: group.superCellId })"
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  class="rounded p-0.5 text-slate-400 hover:bg-slate-700 cursor-pointer"
                  @click.stop="toggleSuperCollapse(group.superCellId)"
                >
                  <ChevronRight
                    v-if="collapsedSuperCells.has(group.superCellId)"
                    class="h-3.5 w-3.5"
                  />
                  <ChevronDown v-else class="h-3.5 w-3.5" />
                </button>
                <Sparkles class="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span class="truncate text-xs font-semibold text-amber-200" :title="group.superCellName">
                  {{ group.superCellName }}
                </span>
              </div>
              <span class="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300 tabular-nums">
                {{ group.cells.length }} {{ group.superCellId.startsWith('FDL_') ? '成员' : '载波' }}
              </span>
            </div>

            <!-- SuperCell Member Carriers -->
            <div
              v-if="!collapsedSuperCells.has(group.superCellId)"
              class="divide-y divide-slate-800/70 border-t border-slate-800/80 pl-3"
            >
              <div
                v-for="cell in group.cells"
                :key="cell.cell_id"
                class="p-2 cursor-pointer transition-colors"
                :class="
                  isCellSelected(cell.cell_id)
                    ? 'bg-sky-500/15 border-l-2 border-l-sky-400'
                    : isCellHighlighted(cell.cell_id)
                      ? 'bg-emerald-500/10 border-l-2 border-l-emerald-400'
                      : 'hover:bg-slate-800/50 border-l-2 border-l-transparent'
                "
                @click="topoStore.selectEntity(neId, { kind: 'cell', id: cell.cell_id })"
              >
                <div class="flex items-center justify-between gap-1.5">
                  <div class="flex min-w-0 items-center gap-1">
                    <span
                      v-if="cell.super_role === 'PRIMARY'"
                      class="shrink-0 rounded bg-amber-400 px-1 py-0.2 text-[9px] font-extrabold text-slate-950"
                      :title="
                        cell.ext['CPList LDN'] && cell.ext['CPList LDN'] !== '—'
                          ? `CPList: ${cell.ext['CPList LDN']}`
                          : cell.super_cell_id?.startsWith('FDL_')
                            ? `主小区 (cpId=${cell.ext['cp_part_id'] ?? 0})`
                            : '主载波'
                      "
                    >
                      {{
                        cell.ext['cp_part_id'] !== null && cell.ext['cp_part_id'] !== undefined
                          ? `[主·${cell.ext['cp_part_id']}]`
                          : '[主]'
                      }}
                    </span>
                    <span
                      v-else-if="cell.super_role === 'SECONDARY'"
                      class="shrink-0 rounded border border-cyan-400/70 bg-cyan-950 px-1 py-0.2 text-[9px] font-bold text-cyan-300"
                      :title="
                        cell.ext['CPList LDN'] && cell.ext['CPList LDN'] !== '—'
                          ? `CPList: ${cell.ext['CPList LDN']}`
                          : cell.super_cell_id?.startsWith('FDL_')
                            ? `辅小区 (cpId=${cell.ext['cp_part_id'] ?? ''})`
                            : '辅载波'
                      "
                    >
                      {{
                        cell.ext['cp_part_id'] !== null && cell.ext['cp_part_id'] !== undefined
                          ? `[辅·${cell.ext['cp_part_id']}]`
                          : '[辅]'
                      }}
                    </span>
                    <span
                      v-else
                      class="shrink-0 rounded border border-amber-400/50 bg-amber-950/70 px-1 py-0.2 text-[9px] font-bold text-amber-200"
                      title="超级小区成员（原生 MO FDD-LTE 不区分主辅载波）"
                    >
                      [成员]
                    </span>
                    <span
                      v-if="cell.ext['制式']"
                      class="shrink-0 rounded border px-1 py-0.2 text-[9px] font-semibold"
                      :class="techBadgeClass(String(cell.ext['制式']))"
                    >
                      {{ cell.ext['制式'] }}
                    </span>
                    <span class="truncate text-xs font-medium text-slate-100" :title="cell.cell_name">
                      {{ cell.cell_name }}
                    </span>
                  </div>
                  <span class="shrink-0 text-[10px] font-mono text-sky-300 tabular-nums">
                    {{ cell.configured_bandwidth }}
                  </span>
                </div>

                <!-- Compact Tags -->
                <div class="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                  <span v-if="cell.ext['频段']" class="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-slate-300">
                    {{ cell.ext['频段'] }}{{ cell.ext['频点'] ? ` · ${cell.ext['频点']}` : '' }}
                  </span>
                  <span
                    class="rounded px-1.5 py-0.5"
                    :class="
                      cell.is_cross_board
                        ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                        : 'bg-slate-800 text-slate-300'
                    "
                    :title="cell.is_cross_board ? '正常跨板槽位基带引用提示' : '逻辑引用基带资源'"
                  >
                    {{ cell.is_cross_board ? '跨板槽位: ' : '基带: ' }}{{ formatBpTag(cell) }}
                  </span>
                  <span class="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">
                    光口: {{ boardSlot(cell.phy_board_id) }}
                  </span>
                  <span
                    class="rounded px-1.5 py-0.5"
                    :class="
                      cell.rf_ids.length > 1
                        ? 'bg-fuchsia-500/20 border border-fuchsia-500/40 text-fuchsia-200'
                        : 'bg-slate-800 text-teal-300'
                    "
                  >
                    {{ formatRfTag(cell) }}
                  </span>
                  <span
                    v-for="plmn in formatPlmns(cell)"
                    :key="plmn"
                    class="rounded bg-slate-800/70 border border-slate-700/80 px-1 py-0.5 font-mono text-[9px] text-slate-400"
                  >
                    {{ plmn }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Standalone Cells / Carriers -->
        <div class="space-y-1.5">
          <div class="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            单载波逻辑小区 ({{ standaloneCells.length }})
          </div>

          <div
            v-for="cell in standaloneCells"
            :key="cell.cell_id"
            class="rounded-lg border p-2.5 cursor-pointer transition-colors"
            :class="
              isCellSelected(cell.cell_id)
                ? 'border-sky-400 bg-sky-500/15'
                : isCellHighlighted(cell.cell_id)
                  ? 'border-emerald-400/70 bg-emerald-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-800/40'
            "
            @click="topoStore.selectEntity(neId, { kind: 'cell', id: cell.cell_id })"
          >
            <div class="flex items-center justify-between gap-1.5">
              <div class="flex min-w-0 items-center gap-1.5">
                <span
                  v-if="cell.ext['制式']"
                  class="shrink-0 rounded border px-1 py-0.2 text-[9px] font-semibold"
                  :class="techBadgeClass(String(cell.ext['制式']))"
                >
                  {{ cell.ext['制式'] }}
                </span>
                <span class="truncate text-xs font-medium text-slate-100" :title="cell.cell_name">
                  {{ cell.cell_name }}
                </span>
              </div>
              <span class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-sky-300 tabular-nums">
                {{ cell.configured_bandwidth }}
              </span>
            </div>

            <div class="mt-1.5 flex flex-wrap gap-1 text-[10px]">
              <span v-if="cell.ext['频段']" class="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-slate-300">
                {{ cell.ext['频段'] }}{{ cell.ext['频点'] ? ` · ${cell.ext['频点']}` : '' }}
              </span>
              <span
                class="rounded px-1.5 py-0.5"
                :class="
                  cell.is_cross_board
                    ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                    : 'bg-slate-800 text-slate-300'
                "
                :title="cell.is_cross_board ? '正常跨板槽位基带引用提示' : '逻辑引用基带资源'"
              >
                {{ cell.is_cross_board ? '跨板槽位: ' : '基带: ' }}{{ formatBpTag(cell) }}
              </span>
              <span class="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">
                光口: {{ boardSlot(cell.phy_board_id) }}
              </span>
              <span
                class="rounded px-1.5 py-0.5"
                :class="
                  cell.rf_ids.length > 1
                    ? 'bg-fuchsia-500/20 border border-fuchsia-500/40 text-fuchsia-200 font-medium'
                    : 'bg-slate-800 text-teal-300'
                "
              >
                {{ formatRfTag(cell) }}
              </span>
              <span
                v-for="plmn in formatPlmns(cell)"
                :key="plmn"
                class="rounded bg-slate-800/70 border border-slate-700/80 px-1 py-0.5 font-mono text-[9px] text-slate-400"
              >
                {{ plmn }}
              </span>
            </div>
          </div>

          <div
            v-if="superCellGroups.length === 0 && standaloneCells.length === 0"
            class="py-8 text-center text-xs text-slate-500"
          >
            未找到匹配的逻辑小区或载波
          </div>
        </div>
      </div>
    </template>

    <!-- TAB 2: Baseband Pools / BpPoolFunction & Boards Static Capacity -->
    <template v-else>
      <div class="flex-1 overflow-y-auto p-2.5 space-y-3">
        <!-- SectorFunction Summary Banner (if present in ne_ext) -->
        <div
          v-if="topology.ne_ext['扇区数']"
          class="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px]"
        >
          <div class="flex items-center justify-between text-slate-300">
            <span class="font-semibold">扇区配置 (SectorFunction)</span>
            <span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
              {{ topology.ne_ext['扇区数'] }} 个
            </span>
          </div>
          <div
            v-if="topology.ne_ext['扇区对象列表']"
            class="mt-1 truncate text-[10px] font-mono text-slate-400"
            :title="String(topology.ne_ext['扇区对象列表'])"
          >
            {{ topology.ne_ext['扇区对象列表'] }}
          </div>
        </div>

        <!-- All BpPoolFunction Resources (Multi-Board Pools & Single-Board Resources) -->
        <div
          v-for="pool in topology.pools"
          :key="pool.pool_id"
          class="rounded-lg border p-2.5 cursor-pointer transition-colors"
          :class="
            ui.selected?.kind === 'pool' && ui.selected.id === pool.pool_id
              ? 'border-sky-400 bg-sky-500/10'
              : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
          "
          @click="topoStore.selectEntity(neId, { kind: 'pool', id: pool.pool_id })"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <Layers class="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span class="truncate text-xs font-semibold text-slate-100" :title="pool.pool_name">
                {{ pool.pool_name }}
              </span>
            </div>
            <span
              class="shrink-0 text-[11px] font-semibold tabular-nums"
              :class="pool.configured_ratio > 1 ? 'text-rose-400' : 'text-sky-300'"
            >
              {{ pool.configured_capacity }} / {{ pool.total_capacity }}
            </span>
          </div>

          <div class="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              class="h-full rounded-full"
              :class="
                pool.configured_ratio > 1
                  ? 'bg-rose-500'
                  : pool.configured_ratio >= 0.85
                    ? 'bg-amber-400'
                    : 'bg-sky-400'
              "
              :style="{ width: `${Math.min(100, Math.round(pool.configured_ratio * 100))}%` }"
            />
          </div>

          <!-- Member Boards inside this BpPoolFunction -->
          <div class="mt-2.5 space-y-1.5">
            <div
              v-for="board in getPoolMemberBoards(pool)"
              :key="board.board_id"
              class="flex items-center justify-between rounded border px-2 py-1.5 text-[11px] cursor-pointer"
              :class="
                ui.selected?.kind === 'board' && ui.selected.id === board.board_id
                  ? 'border-sky-400 bg-sky-500/15'
                  : 'border-slate-800 bg-slate-900/80 hover:border-slate-700'
              "
              @click.stop="topoStore.selectEntity(neId, { kind: 'board', id: board.board_id })"
            >
              <div class="flex items-center gap-1.5 min-w-0">
                <Cpu class="h-3 w-3 text-slate-400 shrink-0" />
                <span class="truncate font-medium text-slate-200">{{ board.slot_label }}</span>
                <span class="text-[10px] font-mono text-slate-500">{{ board.board_model }}</span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0 tabular-nums">
                <AlertTriangle
                  v-if="board.configured_ratio > 1"
                  class="h-3 w-3 text-rose-400"
                />
                <span
                  :class="board.configured_ratio > 1 ? 'text-rose-400 font-bold' : 'text-slate-300'"
                >
                  {{ board.configured_capacity }}/{{ board.capacity_label }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Standalone Boards not in any BpPoolFunction -->
        <div v-if="standaloneBoards.length > 0" class="space-y-1.5">
          <div class="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            未归属基带资源单板 ({{ standaloneBoards.length }})
          </div>
          <div
            v-for="board in standaloneBoards"
            :key="board.board_id"
            class="rounded-lg border p-2.5 cursor-pointer"
            :class="
              ui.selected?.kind === 'board' && ui.selected.id === board.board_id
                ? 'border-sky-400 bg-sky-500/15'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
            "
            @click="topoStore.selectEntity(neId, { kind: 'board', id: board.board_id })"
          >
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-slate-100">
                {{ board.slot_label }} · {{ board.board_model }}
              </span>
              <span
                class="tabular-nums font-semibold"
                :class="board.configured_ratio > 1 ? 'text-rose-400' : 'text-emerald-300'"
              >
                {{ board.configured_capacity }} / {{ board.capacity_label }}
              </span>
            </div>
            <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full"
                :class="board.configured_ratio > 1 ? 'bg-rose-500' : 'bg-emerald-400'"
                :style="{ width: `${Math.min(100, Math.round(board.configured_ratio * 100))}%` }"
              />
            </div>
          </div>
        </div>
      </div>
    </template>
  </aside>
</template>

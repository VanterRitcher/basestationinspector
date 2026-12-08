<script setup lang="ts">
import { computed } from 'vue';
import { AlertCircle, Cpu } from 'lucide-vue-next';
import type { UiBoard } from '@shared/types';
import type { TopologyLayer } from '@/stores/topology';
import BaseNodeCard from './BaseNodeCard.vue';

export interface BoardNodeData {
  board: UiBoard;
  activeLayer: TopologyLayer;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  onSelectPort: (portId: string, parentNodeId: string) => void;
}

const props = defineProps<{
  data: BoardNodeData;
}>();

const pct = computed(() => Math.round((props.data.board.configured_ratio || 0) * 100));
const isOver = computed(() => (props.data.board.configured_ratio || 0) > 1);
</script>

<template>
  <BaseNodeCard
    :node-id="data.board.board_id"
    :ports="data.board.ports"
    :active-layer="data.activeLayer"
    :selected="data.selected"
    :highlighted="data.highlighted"
    :dimmed="data.dimmed"
    :over-capacity="isOver"
    :configured-ratio="data.board.configured_ratio"
    @select-port="(pid) => data.onSelectPort(pid, data.board.board_id)"
  >
    <template #header>
      <div class="flex items-center justify-between gap-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <span
            class="rounded bg-sky-500/20 border border-sky-500/35 px-1.5 py-0.5 text-[10px] font-bold text-sky-300"
          >
            BBU
          </span>
          <span class="truncate text-xs font-semibold text-slate-100">
            {{ data.board.slot_label }}
          </span>
        </div>
        <span
          v-if="data.board.alerts.length > 0"
          class="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1 py-0.2 text-[10px] text-amber-300 tabular-nums"
          :title="data.board.alerts.map((a) => a.title).join('\n')"
        >
          <AlertCircle class="h-3 w-3" />
          {{ data.board.alerts.length }}
        </span>
      </div>
    </template>

    <template #body>
      <div class="flex items-center justify-between text-[11px]">
        <span class="flex items-center gap-1 text-slate-300 font-mono">
          <Cpu class="h-3 w-3 text-slate-400" />
          {{ data.board.board_model }}
        </span>
        <span class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 tabular-nums">
          {{ data.board.capacity_label }}
        </span>
      </div>

      <!-- Static Capacity Accounting Bar -->
      <div class="mt-2">
        <div class="flex items-center justify-between text-[10px] tabular-nums">
          <span class="text-slate-400">
            {{ data.activeLayer === 'capacity' ? '静态配置容量占比' : '已配置 / 能力' }}
          </span>
          <span
            class="font-semibold"
            :class="isOver ? 'text-rose-400' : pct >= 85 ? 'text-amber-300' : 'text-slate-200'"
          >
            {{ data.board.configured_capacity }} / {{ data.board.capacity_label }} ({{ pct }}%)
          </span>
        </div>
        <div
          class="mt-1 w-full overflow-hidden rounded-full bg-slate-800"
          :class="data.activeLayer === 'capacity' ? 'h-2.5' : 'h-1.5'"
        >
          <div
            class="h-full rounded-full transition-all"
            :class="isOver ? 'bg-rose-500' : pct >= 85 ? 'bg-amber-400' : 'bg-emerald-400'"
            :style="{ width: `${Math.min(100, pct)}%` }"
          />
        </div>
      </div>
    </template>
  </BaseNodeCard>
</template>

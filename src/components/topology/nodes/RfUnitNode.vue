<script setup lang="ts">
import { computed } from 'vue';
import { AlertCircle, ChevronDown, ChevronRight, Radio } from 'lucide-vue-next';
import type { SuperRole, UiRfUnit } from '@shared/types';
import type { TopologyLayer } from '@/stores/topology';
import BaseNodeCard from './BaseNodeCard.vue';

export interface RfUnitNodeData {
  rf: UiRfUnit;
  activeLayer: TopologyLayer;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  superRole?: SuperRole;
  combineMember?: boolean;
  isCollapsiblePb: boolean;
  isCollapsed: boolean;
  descendantCount: number;
  onToggleCollapse: (pbId: string) => void;
  onSelectPort: (portId: string, parentNodeId: string) => void;
}

const props = defineProps<{
  data: RfUnitNodeData;
}>();

const pct = computed(() => Math.round((props.data.rf.configured_ratio || 0) * 100));
const isOver = computed(() => (props.data.rf.configured_ratio || 0) > 1);

const typeBadgeClass = computed(() => {
  switch (props.data.rf.unit_type) {
    case 'AAU':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/35';
    case 'RRU':
      return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/35';
    case 'PB':
      return 'bg-violet-500/20 text-violet-300 border-violet-500/35';
    case 'PRRU':
      return 'bg-teal-500/20 text-teal-300 border-teal-500/35';
    default:
      return 'bg-slate-700 text-slate-200 border-slate-600';
  }
});
</script>

<template>
  <BaseNodeCard
    :node-id="data.rf.rf_id"
    :ports="data.rf.ports"
    :active-layer="data.activeLayer"
    :selected="data.selected"
    :highlighted="data.highlighted"
    :dimmed="data.dimmed"
    :over-capacity="isOver"
    :configured-ratio="data.rf.configured_ratio"
    :super-role="data.superRole"
    :combine-member="data.combineMember"
    @select-port="(pid) => data.onSelectPort(pid, data.rf.rf_id)"
  >
    <template #header>
      <div class="flex items-center justify-between gap-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <span
            class="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold"
            :class="typeBadgeClass"
          >
            {{ data.rf.unit_type }}
          </span>
          <span class="truncate text-xs font-semibold text-slate-100" :title="data.rf.label">
            {{ data.rf.label }}
          </span>
        </div>
        <span
          v-if="data.rf.alerts.length > 0"
          class="inline-flex shrink-0 items-center gap-0.5 rounded bg-rose-500/20 px-1 py-0.2 text-[10px] text-rose-300 tabular-nums"
          :title="data.rf.alerts.map((a) => a.title).join('\n')"
        >
          <AlertCircle class="h-3 w-3" />
          {{ data.rf.alerts.length }}
        </span>
      </div>
    </template>

    <template #body>
      <div class="flex items-center justify-between gap-1 text-[11px]">
        <span class="flex items-center gap-1 text-slate-300 truncate" :title="data.rf.capability_label">
          <Radio class="h-3 w-3 shrink-0 text-slate-400" />
          <span class="truncate">{{ data.rf.capability_label || '静态射频单元' }}</span>
        </span>
        <span
          class="shrink-0 rounded bg-slate-800 px-1 py-0.2 font-mono text-[9px] text-slate-400"
          :title="`对象标识: ${data.rf.rf_id}`"
        >
          {{ data.rf.rf_id }}
        </span>
      </div>

      <!-- Static Capacity Bar -->
      <div v-if="data.rf.unit_type !== 'PB'" class="mt-2">
        <div class="flex items-center justify-between text-[10px] tabular-nums">
          <span class="text-slate-400">配置占用</span>
          <span
            class="font-semibold"
            :class="isOver ? 'text-rose-400' : pct >= 85 ? 'text-amber-300' : 'text-slate-200'"
          >
            {{ data.rf.configured_capacity || '0M' }} ({{ pct }}%)
          </span>
        </div>
        <div
          class="mt-1 w-full overflow-hidden rounded-full bg-slate-800"
          :class="data.activeLayer === 'capacity' ? 'h-2.5' : 'h-1.5'"
        >
          <div
            class="h-full rounded-full transition-all"
            :class="isOver ? 'bg-rose-500' : pct >= 85 ? 'bg-amber-400' : 'bg-teal-400'"
            :style="{ width: `${Math.min(100, pct)}%` }"
          />
        </div>
      </div>
    </template>

    <!-- PB Cascade Collapse Toggle & Summary Pill -->
    <template v-if="data.isCollapsiblePb" #footer>
      <button
        type="button"
        class="flex w-full items-center justify-between rounded-md border px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer"
        :class="
          data.isCollapsed
            ? 'border-violet-400/60 bg-violet-500/20 text-violet-200 hover:bg-violet-500/30'
            : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700'
        "
        @click.stop="data.onToggleCollapse(data.rf.rf_id)"
      >
        <span class="flex items-center gap-1">
          <ChevronRight v-if="data.isCollapsed" class="h-3.5 w-3.5" />
          <ChevronDown v-else class="h-3.5 w-3.5" />
          <span v-if="data.isCollapsed">已折叠 pRRU ×{{ data.descendantCount }}</span>
          <span v-else>折叠下游 pRRU ×{{ data.descendantCount }}</span>
        </span>
        <span class="text-[9px] opacity-80">{{ data.isCollapsed ? '展开' : '收起' }}</span>
      </button>
    </template>
  </BaseNodeCard>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, Layers } from 'lucide-vue-next';
import type { UiPool } from '@shared/types';

export interface PoolGroupNodeData {
  pool: UiPool;
  boardCapFormula: string;
  selected: boolean;
  dimmed: boolean;
  width: number;
  height: number;
}

const props = defineProps<{
  data: PoolGroupNodeData;
}>();

const pct = computed(() => Math.round((props.data.pool.configured_ratio || 0) * 100));
const isOver = computed(() => (props.data.pool.configured_ratio || 0) > 1);
</script>

<template>
  <div
    class="rounded-xl border-2 border-dashed transition-colors select-none"
    :style="{ width: `${data.width}px`, height: `${data.height}px` }"
    :class="[
      data.selected
        ? 'border-sky-400 bg-sky-500/8'
        : isOver
          ? 'border-rose-500/70 bg-rose-500/5'
          : 'border-slate-600/80 bg-slate-900/35 hover:border-slate-500',
      data.dimmed ? 'opacity-40' : 'opacity-100',
    ]"
  >
    <!-- Pool Top Header -->
    <div
      class="flex items-center justify-between gap-2 rounded-t-[10px] border-b border-dashed border-slate-700/80 bg-slate-900/85 px-3 py-2"
    >
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <Layers class="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span class="truncate text-xs font-semibold text-slate-100">
            {{ data.pool.pool_name }}
          </span>
          <span
            v-if="isOver"
            class="inline-flex items-center gap-0.5 rounded bg-rose-600 px-1 py-0.2 text-[9px] font-bold text-white"
          >
            <AlertTriangle class="h-2.5 w-2.5" />
            超配
          </span>
        </div>
        <div class="mt-0.5 truncate text-[10px] text-slate-400 tabular-nums">
          {{ data.boardCapFormula || `聚合能力 ${data.pool.total_capacity}` }}
        </div>
      </div>

      <div class="shrink-0 text-right">
        <div class="text-[10px] font-semibold tabular-nums text-slate-200">
          {{ data.pool.configured_capacity }} / {{ data.pool.total_capacity }}
        </div>
        <div class="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
          <div
            class="h-full rounded-full transition-all"
            :class="
              isOver
                ? 'bg-rose-500'
                : pct >= 85
                  ? 'bg-amber-400'
                  : 'bg-sky-400'
            "
            :style="{ width: `${Math.min(100, pct)}%` }"
          />
        </div>
      </div>
    </div>
  </div>
</template>

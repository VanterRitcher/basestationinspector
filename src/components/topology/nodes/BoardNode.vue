<script setup lang="ts">
import { computed } from 'vue';
import { AlertCircle, Cpu } from 'lucide-vue-next';
import type { BoardRatCapacity, UiBoard } from '@shared/types';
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

const ratCapacities = computed<BoardRatCapacity[]>(() => {
  const raw = props.data.board.ext['rat_capacities'];
  if (Array.isArray(raw)) return raw as BoardRatCapacity[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as BoardRatCapacity[]) : [];
    } catch {
      return [];
    }
  }
  return [];
});

const pct = computed(() => Math.round((props.data.board.configured_ratio || 0) * 100));
const isOver = computed(() => {
  if (ratCapacities.value.length > 0) {
    return ratCapacities.value.some((r) => r.is_over);
  }
  return (props.data.board.configured_ratio || 0) > 1;
});

const opticalPortSummary = computed(() => {
  const total = props.data.board.ext['total_optical_ports'];
  const used = props.data.board.ext['used_optical_ports'];
  const free = props.data.board.ext['free_optical_ports'];
  if (typeof total !== 'number' || !Number.isFinite(total)) return null;
  const usedNum = typeof used === 'number' && Number.isFinite(used) ? used : 0;
  const freeNum = typeof free === 'number' && Number.isFinite(free) ? free : Math.max(0, total - usedNum);
  return {
    total,
    used: usedNum,
    free: freeNum,
    overflow: usedNum > total,
  };
});

const platformLabel = computed(() => {
  const p = String(props.data.board.ext['platform'] ?? props.data.board.ext['制式平台'] ?? '').trim();
  return p === 'ITBBU' || p === 'SDR' ? p : '';
});

function ratBadgeClass(tech: string): string {
  const u = tech.toUpperCase();
  if (u.includes('NR')) return 'bg-sky-500/20 text-sky-300 border-sky-500/35';
  if (u.includes('FDL') || u.includes('FDD') || u.includes('LTE')) {
    return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/35';
  }
  if (u.includes('NB')) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35';
  return 'bg-slate-800 text-slate-300 border-slate-700';
}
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
            {{ platformLabel || 'BBU' }}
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
      <div class="flex items-center justify-between gap-1 text-[11px]">
        <span class="flex items-center gap-1 text-slate-300 font-mono truncate">
          <Cpu class="h-3 w-3 shrink-0 text-slate-400" />
          <span class="truncate">{{ data.board.board_model }}</span>
        </span>
        <span
          class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-400"
          :title="`对象标识: ${data.board.board_id}`"
        >
          {{ data.board.board_id }}
        </span>
      </div>

      <!-- Optical Port Usage & Free Port Indicator (from itbbu/sdr_equip_type.光口数) -->
      <div
        v-if="opticalPortSummary"
        class="mt-1.5 flex items-center justify-between rounded border px-1.5 py-0.5 text-[10px] tabular-nums"
        :class="
          opticalPortSummary.overflow
            ? 'border-rose-500/50 bg-rose-500/10 text-rose-300'
            : opticalPortSummary.free === 0
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              : 'border-slate-800 bg-slate-950/60 text-slate-300'
        "
      >
        <span class="text-slate-400">光口</span>
        <span class="font-mono">
          已用 {{ opticalPortSummary.used }}/{{ opticalPortSummary.total }} ·
          <strong
            :class="
              opticalPortSummary.overflow
                ? 'text-rose-300'
                : opticalPortSummary.free === 0
                  ? 'text-amber-300'
                  : 'text-emerald-300'
            "
          >
            {{ opticalPortSummary.overflow ? '超配' : `剩 ${opticalPortSummary.free}` }}
          </strong>
        </span>
      </div>

      <!-- Per-RAT Carrier Count & Bandwidth vs Capability Breakdown -->
      <div v-if="ratCapacities.length > 0" class="mt-2 space-y-1.5">
        <div
          v-for="rat in ratCapacities"
          :key="rat.tech"
          class="rounded border px-1.5 py-1 text-[10px]"
          :class="
            rat.is_over
              ? 'border-rose-500/50 bg-rose-500/10'
              : 'border-slate-800/90 bg-slate-950/60'
          "
        >
          <div class="flex items-center justify-between gap-1 tabular-nums">
            <div class="flex items-center gap-1 min-w-0">
              <span
                class="shrink-0 rounded border px-1 py-0.2 text-[9px] font-bold"
                :class="ratBadgeClass(rat.tech)"
              >
                {{ rat.label }}
              </span>
              <span
                class="truncate font-semibold"
                :class="rat.is_over ? 'text-rose-300' : 'text-slate-100'"
              >
                {{ rat.cfg_carriers }}载 / {{ rat.cfg_bw_label }}
              </span>
              <span
                v-if="rat.is_pooled && rat.cfg_carriers > 0"
                class="shrink-0 rounded bg-sky-500/15 px-1 text-[8px] text-sky-300"
                title="池化载波统计"
              >
                池
              </span>
            </div>
            <span
              class="shrink-0 text-[9px] font-mono"
              :class="rat.is_over ? 'text-rose-300 font-bold' : 'text-slate-400'"
            >
              限 {{ rat.cap_spec_label }}
            </span>
          </div>

          <div
            class="mt-1 w-full overflow-hidden rounded-full bg-slate-800"
            :class="data.activeLayer === 'capacity' ? 'h-1.5' : 'h-1'"
          >
            <div
              class="h-full rounded-full transition-all"
              :class="
                rat.is_over
                  ? 'bg-rose-500'
                  : rat.ratio >= 0.85
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              "
              :style="{ width: `${Math.min(100, Math.round((rat.ratio || 0) * 100))}%` }"
            />
          </div>
        </div>
      </div>

      <!-- Fallback Single Capacity Bar (for legacy templates without rat_capacities) -->
      <div v-else class="mt-2">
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

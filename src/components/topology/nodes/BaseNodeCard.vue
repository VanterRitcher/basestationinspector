<script setup lang="ts">
import { computed } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { AlertTriangle } from 'lucide-vue-next';
import type { PortInfo, SuperRole } from '@shared/types';
import type { TopologyLayer } from '@/stores/topology';

const props = defineProps<{
  nodeId: string;
  ports: PortInfo[];
  activeLayer: TopologyLayer;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  overCapacity: boolean;
  configuredRatio: number;
  superRole?: SuperRole;
  combineMember?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select-port', portId: string): void;
}>();

const inPorts = computed(() =>
  props.ports.filter((p) => p.direction === 'IN' || p.direction === 'BI')
);
const outPorts = computed(() =>
  props.ports.filter((p) => p.direction === 'OUT' || p.direction === 'BI')
);

function portTopPercent(index: number, total: number): string {
  if (total <= 1) return '42%';
  const start = 22;
  const end = 62;
  const pct = start + ((end - start) * index) / (total - 1);
  return `${pct.toFixed(1)}%`;
}

function formatPortNo(portNo: string): string {
  return /^[A-Za-z]/.test(portNo) ? portNo : `P${portNo}`;
}

function portDotClass(status: PortInfo['config_status']): string {
  if (status === 'CONNECTED') return '!bg-emerald-400 !border-emerald-950';
  if (status === 'ERROR') return '!bg-rose-500 !border-rose-950';
  return '!bg-slate-500 !border-slate-900';
}

function portBadgeClass(status: PortInfo['config_status']): string {
  if (status === 'CONNECTED') return 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30';
  if (status === 'ERROR') return 'text-rose-300 bg-rose-500/20 border-rose-500/40';
  return 'text-slate-400 bg-slate-800/80 border-slate-700';
}

const cardRingClass = computed(() => {
  if (props.superRole === 'PRIMARY') {
    return 'border-amber-400 ring-2 ring-amber-400/90 shadow-[0_0_24px_rgba(251,191,36,0.45)]';
  }
  if (props.superRole === 'SECONDARY') {
    return 'border-cyan-400 outline-2 outline-dashed outline-cyan-400 outline-offset-2 shadow-[0_0_20px_rgba(34,211,238,0.38)]';
  }
  if (props.combineMember) {
    return 'border-fuchsia-400 ring-2 ring-fuchsia-400/80 shadow-[0_0_18px_rgba(232,121,249,0.4)]';
  }
  if (props.selected) {
    return 'border-sky-400 ring-2 ring-sky-400/70 shadow-[0_0_18px_rgba(56,189,248,0.35)]';
  }
  if (props.highlighted) {
    return 'border-emerald-400 ring-1 ring-emerald-400/70 shadow-[0_0_14px_rgba(52,211,153,0.3)]';
  }
  return 'border-slate-700/90 hover:border-slate-500';
});
</script>

<template>
  <div
    class="relative w-56 rounded-lg border bg-slate-900/95 text-slate-100 transition-all duration-150 select-none"
    :class="[cardRingClass, dimmed ? 'opacity-30' : 'opacity-100']"
  >
    <!-- SuperCell Role Corner Badge -->
    <div
      v-if="superRole === 'PRIMARY'"
      class="absolute -right-2 -top-2.5 z-20 rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950 shadow-md"
    >
      [主] PCell
    </div>
    <div
      v-else-if="superRole === 'SECONDARY'"
      class="absolute -right-2 -top-2.5 z-20 rounded border border-cyan-300 bg-cyan-950 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200 shadow-md"
    >
      [辅] SCell
    </div>

    <!-- Over-Capacity Red Alert Banner -->
    <div
      v-if="overCapacity"
      class="flex items-center justify-between rounded-t-[7px] bg-rose-600/95 px-2.5 py-1 text-[10px] font-bold text-white"
    >
      <span class="flex items-center gap-1">
        <AlertTriangle class="h-3 w-3 shrink-0" />
        <span>静态超配预警</span>
      </span>
      <span class="tabular-nums">{{ Math.round(configuredRatio * 100) }}%</span>
    </div>

    <!-- Header Slot -->
    <div class="border-b border-slate-800/90 px-2.5 py-1.5">
      <slot name="header" />
    </div>

    <!-- Optional Badges Slot -->
    <div v-if="$slots.badges" class="px-2.5 pt-1.5">
      <slot name="badges" />
    </div>

    <!-- Body Slot -->
    <div class="px-2.5 py-2">
      <slot name="body" />
    </div>

    <!-- Port Status Strip (safely below side handles so fiber lines never obscure port badges) -->
    <div
      v-if="activeLayer === 'ports' && ports.length > 0"
      class="relative z-10 border-t border-slate-800/80 bg-slate-900/95 px-2.5 py-1.5 flex flex-wrap gap-1"
    >
      <button
        v-for="port in ports"
        :key="port.port_id"
        type="button"
        class="rounded border px-1.5 py-0.2 text-[9px] font-mono tabular-nums transition-transform hover:scale-105 cursor-pointer"
        :class="portBadgeClass(port.config_status)"
        :title="`光口 ${port.port_no} (${port.direction}) · ${port.config_status} ${port.config_rate || ''}`"
        @click.stop="emit('select-port', port.port_id)"
      >
        {{ port.direction === 'IN' ? '←' : '' }}{{ formatPortNo(port.port_no)
        }}{{ port.direction === 'OUT' ? '→' : '' }}
        <span v-if="port.config_rate" class="opacity-80">{{ port.config_rate }}</span>
      </button>
    </div>

    <!-- Footer Slot -->
    <div v-if="$slots.footer" class="border-t border-slate-800/80 px-2.5 py-1.5">
      <slot name="footer" />
    </div>

    <!-- Dynamic Left IN Port Handles -->
    <Handle
      v-for="(port, idx) in inPorts"
      :id="`port:${port.port_id}`"
      :key="`in-${port.port_id}`"
      type="target"
      :position="Position.Left"
      :style="{ top: portTopPercent(idx, inPorts.length) }"
      class="!h-2.5 !w-2.5 !border-2"
      :class="portDotClass(port.config_status)"
      :title="`上联光口 P${port.port_no} (${port.config_status})`"
      @click.stop="emit('select-port', port.port_id)"
    />

    <!-- Dynamic Right OUT Port Handles -->
    <Handle
      v-for="(port, idx) in outPorts"
      :id="`port:${port.port_id}`"
      :key="`out-${port.port_id}`"
      type="source"
      :position="Position.Right"
      :style="{ top: portTopPercent(idx, outPorts.length) }"
      class="!h-2.5 !w-2.5 !border-2"
      :class="portDotClass(port.config_status)"
      :title="`下联光口 P${port.port_no} (${port.config_status})`"
      @click.stop="emit('select-port', port.port_id)"
    />

    <!-- Fallback Node Handles & Compute Link Top Handle -->
    <Handle
      id="node-in"
      type="target"
      :position="Position.Left"
      class="!h-1.5 !w-1.5 !opacity-0 !pointer-events-none"
    />
    <Handle
      id="node-out"
      type="source"
      :position="Position.Right"
      class="!h-1.5 !w-1.5 !opacity-0 !pointer-events-none"
    />
    <Handle
      id="compute-top-src"
      type="source"
      :position="Position.Top"
      class="!h-2 !w-2 !opacity-0 !pointer-events-none"
    />
    <Handle
      id="compute-top-tgt"
      type="target"
      :position="Position.Top"
      class="!h-2 !w-2 !opacity-0 !pointer-events-none"
    />
  </div>
</template>

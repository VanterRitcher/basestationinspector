<script setup lang="ts">
import { computed } from 'vue';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@vue-flow/core';
import type { UiFiber } from '@shared/types';
import type { TopologyLayer } from '@/stores/topology';

export interface FiberEdgeData {
  fiber: UiFiber;
  activeLayer: TopologyLayer;
  highlighted: boolean;
  dimmed: boolean;
  selected: boolean;
  laneRatio?: number;
}

const props = defineProps<EdgeProps<FiberEdgeData>>();

const pathData = computed(() => {
  const spanX = props.targetX - props.sourceX;
  const centerX =
    spanX > 56 && typeof props.data?.laneRatio === 'number'
      ? props.sourceX + spanX * props.data.laneRatio
      : undefined;

  return getSmoothStepPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition,
    borderRadius: 10,
    centerX,
    offset: 20,
  });
});

const hasError = computed(() =>
  (props.data?.fiber.alerts ?? []).some((a) => a.level === 'ERROR')
);

const isEthernet = computed(() => {
  const proto = (props.data?.fiber.protocol ?? '').toLowerCase();
  const media = String(props.data?.fiber.ext?.['介质类型'] ?? '').toUpperCase();
  return media === 'ETHERNET' || proto.includes('ethernet') || proto.includes('eth');
});

const strokeColor = computed(() => {
  if (props.data?.highlighted) return '#34d399'; // bright emerald green for physical path
  if (props.data?.selected) return '#38bdf8';
  if (hasError.value) return '#fb7185';
  if (isEthernet.value) return '#a78bfa'; // violet for SDR Ethernet PB->pRRU cascade
  return '#64748b';
});

const strokeWidth = computed(() => {
  if (props.data?.highlighted || props.data?.selected) return 3;
  return 1.8;
});

const showLabel = computed(() => {
  return (
    props.data?.activeLayer === 'fibers' ||
    props.data?.highlighted ||
    props.data?.selected
  );
});
</script>

<template>
  <BaseEdge
    :id="id"
    :path="pathData[0]"
    :style="{
      stroke: strokeColor,
      strokeWidth,
      strokeDasharray: isEthernet ? '5 3' : undefined,
      opacity: data?.dimmed ? 0.2 : 1,
      transition: 'stroke 150ms, stroke-width 150ms, opacity 150ms',
    }"
  />

  <EdgeLabelRenderer v-if="showLabel && data">
    <div
      :style="{
        position: 'absolute',
        transform: `translate(-50%, -50%) translate(${pathData[1]}px, ${pathData[2]}px)`,
        pointerEvents: 'all',
      }"
      class="nodrag nopan rounded border px-1.5 py-0.5 text-[9px] font-mono tabular-nums shadow-sm transition-opacity"
      :class="[
        data.highlighted
          ? 'border-emerald-400/70 bg-emerald-950/95 text-emerald-200 font-semibold'
          : data.selected
            ? 'border-sky-400/70 bg-sky-950/95 text-sky-200'
            : 'border-slate-700 bg-slate-900/95 text-slate-300',
        data.dimmed ? 'opacity-25' : 'opacity-100',
      ]"
    >
      {{ data.fiber.protocol }} {{ data.fiber.config_rate }} · H{{ data.fiber.hop_no }}
    </div>
  </EdgeLabelRenderer>
</template>

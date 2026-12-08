<script setup lang="ts">
import { computed } from 'vue';
import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from '@vue-flow/core';

export interface ComputeLinkEdgeData {
  label: string;
  cellName: string;
}

const props = defineProps<EdgeProps<ComputeLinkEdgeData>>();

// High-arc cubic bezier curving cleanly above the hardware nodes so it never collides with fibers
const arcPath = computed(() => {
  const sx = props.sourceX;
  const sy = props.sourceY;
  const tx = props.targetX;
  const ty = props.targetY;
  const dx = Math.abs(sx - tx);
  const archHeight = Math.max(70, Math.min(180, dx * 0.28));
  const midY = Math.min(sy, ty) - archHeight;
  const midX = (sx + tx) / 2;
  const d = `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`;
  // Approximate curve midpoint at t=0.5
  const labelY = 0.125 * sy + 0.375 * midY + 0.375 * midY + 0.125 * ty;
  return { d, labelX: midX, labelY };
});
</script>

<template>
  <BaseEdge
    :id="id"
    :path="arcPath.d"
    class="compute-link-dash"
    :style="{
      stroke: '#38bdf8',
      strokeWidth: 2.6,
      filter: 'drop-shadow(0 0 6px rgba(56, 189, 248, 0.55))',
    }"
  />

  <EdgeLabelRenderer>
    <div
      :style="{
        position: 'absolute',
        transform: `translate(-50%, -50%) translate(${arcPath.labelX}px, ${arcPath.labelY}px)`,
        pointerEvents: 'none',
      }"
      class="rounded-full border border-sky-400/80 bg-sky-950/95 px-2.5 py-0.5 text-[10px] font-semibold text-sky-200 shadow-lg"
    >
      ⚡ {{ data?.label || '跨板基带引用' }}
    </div>
  </EdgeLabelRenderer>
</template>

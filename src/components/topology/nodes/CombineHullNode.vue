<script setup lang="ts">
export interface CombineHullNodeData {
  cellName: string;
  rfCount: number;
  unitKindLabel?: string;
  width: number;
  height: number;
}

defineProps<{
  data: CombineHullNodeData;
}>();
</script>

<template>
  <div
    class="pointer-events-none relative rounded-2xl border-2 border-fuchsia-400/80 bg-fuchsia-500/12 shadow-[0_0_28px_rgba(232,121,249,0.22)]"
    :style="{ width: `${data.width}px`, height: `${data.height}px` }"
  >
    <div
      class="absolute -top-3 left-3 inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/70 bg-fuchsia-950/95 px-2.5 py-0.5 text-[10px] font-bold text-fuchsia-200 shadow"
    >
      <span>{{ data.unitKindLabel === 'pRRU' ? 'pRRU射频合并' : '射频合并' }}</span>
      <span class="text-fuchsia-300">{{ data.cellName }}</span>
      <span class="rounded bg-fuchsia-500/30 px-1 text-[9px] tabular-nums">
        {{ data.unitKindLabel || 'pRRU' }} ×{{ data.rfCount }}
      </span>
    </div>
  </div>
</template>

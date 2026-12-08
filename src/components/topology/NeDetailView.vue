<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { Loader2, RefreshCw } from 'lucide-vue-next';
import { useTopologyStore } from '@/stores/topology';
import LogicalResourceTree from './LogicalResourceTree.vue';
import TopologyCanvas from './TopologyCanvas.vue';
import InspectorDrawer from './InspectorDrawer.vue';

const props = defineProps<{
  neId: string;
}>();

const topoStore = useTopologyStore();
const ui = computed(() => topoStore.ensureUi(props.neId));
const topology = computed(() => topoStore.dataByNeId[props.neId]);

onMounted(() => {
  topoStore.loadNeTopology(props.neId);
});

watch(
  () => props.neId,
  (id) => {
    topoStore.loadNeTopology(id);
  }
);
</script>

<template>
  <div class="flex h-full w-full flex-col overflow-hidden">
    <!-- Loading -->
    <div
      v-if="ui.loading && !topology"
      class="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-slate-400"
    >
      <Loader2 class="h-6 w-6 animate-spin text-sky-400" />
      <span>正在从内存 DuckDB 加载网元 {{ neId }} 的硬件级联与逻辑配置视图...</span>
    </div>

    <!-- Error -->
    <div
      v-else-if="ui.error && !topology"
      class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <div class="text-xs text-rose-400">{{ ui.error }}</div>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
        @click="topoStore.loadNeTopology(neId, true)"
      >
        <RefreshCw class="h-3.5 w-3.5" />
        <span>重试加载</span>
      </button>
    </div>

    <!-- 3-Column Linked Layout: 28% / 50% / 22% -->
    <div v-else-if="topology" class="flex min-h-0 flex-1 w-full overflow-hidden">
      <div class="h-full w-[28%] min-w-[290px] max-w-[440px] shrink-0">
        <LogicalResourceTree :ne-id="neId" :topology="topology" />
      </div>

      <div class="h-full flex-1 min-w-0">
        <TopologyCanvas :ne-id="neId" :topology="topology" />
      </div>

      <div class="h-full w-[22%] min-w-[260px] max-w-[380px] shrink-0">
        <InspectorDrawer :ne-id="neId" :topology="topology" />
      </div>
    </div>
  </div>
</template>

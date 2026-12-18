<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { FolderTree, Loader2, RefreshCw } from 'lucide-vue-next';
import { useTopologyStore } from '@/stores/topology';
import { useWorkspaceStore } from '@/stores/workspace';
import LogicalResourceTree from './LogicalResourceTree.vue';
import TopologyCanvas from './TopologyCanvas.vue';
import InspectorDrawer from './InspectorDrawer.vue';

const props = defineProps<{
  neId: string;
}>();

const workspace = useWorkspaceStore();
const topoStore = useTopologyStore();
const ui = computed(() => topoStore.ensureUi(props.neId));
const topology = computed(() => topoStore.dataByNeId[props.neId]);
const hasTopologyCapability = computed(() => workspace.capabilities?.hasTopology !== false);

onMounted(() => {
  if (hasTopologyCapability.value) {
    topoStore.loadNeTopology(props.neId);
  }
});

watch(
  () => [props.neId, hasTopologyCapability.value] as const,
  ([id, hasTopo]) => {
    if (hasTopo) {
      topoStore.loadNeTopology(id);
    }
  }
);
</script>

<template>
  <div class="flex h-full w-full flex-col overflow-hidden">
    <!-- Capability-aware fallback when current session has no hardware topology views -->
    <div
      v-if="!hasTopologyCapability"
      class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <FolderTree class="h-8 w-8 text-teal-400/80" />
      <div class="text-sm font-semibold text-slate-200">网元 {{ neId }} 当前会话未包含硬件级联拓扑视图</div>
      <button
        v-if="workspace.capabilities?.hasMoTree"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-500/15 px-3.5 py-1.5 text-xs font-medium text-teal-200 hover:bg-teal-500/25 cursor-pointer"
        @click="workspace.openMoBrowserForNe(neId)"
      >
        <FolderTree class="h-3.5 w-3.5" />
        <span>在 MO 树浏览器中查看该网元参数</span>
      </button>
    </div>

    <!-- Loading -->
    <div
      v-else-if="ui.loading && !topology"
      class="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-slate-400"
    >
      <Loader2 class="h-6 w-6 animate-spin text-sky-400" />
      <span>正在加载网元 {{ neId }} 拓扑...</span>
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

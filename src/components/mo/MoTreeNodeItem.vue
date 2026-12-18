<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown, ChevronRight, Folder, FolderOpen, Table2 } from 'lucide-vue-next';
import type { MoTreeSummaryNode } from '@shared/types';

defineOptions({ name: 'MoTreeNodeItem' });

const props = defineProps<{
  node: MoTreeSummaryNode;
  selectedTableName: string | null;
  depth?: number;
}>();

const emit = defineEmits<{
  (e: 'select', tableName: string): void;
}>();

const expanded = ref(true);
const hasChildren = computed(() => props.node.children.length > 0);
const isSelected = computed(
  () => Boolean(props.node.tableName && props.node.tableName === props.selectedTableName)
);

function handleRowClick() {
  if (props.node.tableName) {
    emit('select', props.node.tableName);
  } else if (hasChildren.value) {
    expanded.value = !expanded.value;
  }
}
</script>

<template>
  <div>
    <div
      class="flex items-center gap-1 rounded px-1.5 py-1 text-xs transition-colors"
      :class="[
        node.tableName ? 'cursor-pointer' : hasChildren ? 'cursor-pointer' : 'cursor-default',
        isSelected
          ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
          : node.isVirtual
            ? 'text-slate-500 hover:bg-slate-800/40'
            : 'text-slate-200 hover:bg-slate-800/70',
      ]"
      :style="{ paddingLeft: `${(depth ?? 0) * 12 + 6}px` }"
      :title="node.mocPath"
      @click="handleRowClick"
    >
      <button
        v-if="hasChildren"
        type="button"
        class="flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-700 hover:text-slate-200 cursor-pointer"
        @click.stop="expanded = !expanded"
      >
        <ChevronDown v-if="expanded" class="h-3 w-3" />
        <ChevronRight v-else class="h-3 w-3" />
      </button>
      <span v-else class="inline-block w-4 shrink-0" />

      <Table2
        v-if="!node.isVirtual"
        class="h-3.5 w-3.5 shrink-0"
        :class="node.isAutoDiscovered ? 'text-teal-400' : 'text-sky-400'"
      />
      <FolderOpen v-else-if="expanded && hasChildren" class="h-3.5 w-3.5 shrink-0 text-slate-500" />
      <Folder v-else class="h-3.5 w-3.5 shrink-0 text-slate-600" />

      <span class="min-w-0 flex-1 truncate font-mono text-[11px]">
        {{ node.moClass }}
      </span>

      <span
        v-if="node.isAutoDiscovered"
        class="shrink-0 rounded bg-teal-500/20 px-1 py-0.2 text-[9px] font-bold text-teal-300 border border-teal-500/40"
        title="零配置自动发现的新 MO 节点"
      >
        AUTO
      </span>

      <span
        v-if="!node.isVirtual"
        class="shrink-0 rounded bg-slate-800 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-400"
      >
        {{ node.rowCount }}
      </span>
    </div>

    <div v-if="hasChildren && expanded">
      <MoTreeNodeItem
        v-for="child in node.children"
        :key="child.key"
        :node="child"
        :selected-table-name="selectedTableName"
        :depth="(depth ?? 0) + 1"
        @select="(t) => emit('select', t)"
      />
    </div>
  </div>
</template>

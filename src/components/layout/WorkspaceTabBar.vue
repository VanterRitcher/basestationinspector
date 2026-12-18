<script setup lang="ts">
import { computed } from 'vue';
import {
  Database,
  FolderTree,
  Layers,
  RadioTower,
  Terminal,
  Trash2,
  X,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '@/stores/workspace';

const workspace = useWorkspaceStore();

const hasActiveSession = computed(() => workspace.hasData || workspace.sessionStatus.workerPid !== null);

// Discreet Developer Mode trigger: 5 consecutive clicks on the brand icon within 2 seconds
let brandClickCount = 0;
let brandClickResetTimer: ReturnType<typeof setTimeout> | null = null;

function handleBrandSecretClick() {
  brandClickCount++;
  if (brandClickResetTimer) clearTimeout(brandClickResetTimer);
  if (brandClickCount >= 5) {
    brandClickCount = 0;
    workspace.openDeveloperTab();
    return;
  }
  brandClickResetTimer = setTimeout(() => {
    brandClickCount = 0;
  }, 2000);
}

async function handleReset() {
  if (!hasActiveSession.value && !workspace.sqlPath && workspace.dataFilePaths.length === 0) {
    return;
  }
  await workspace.resetWorkspace();
}
</script>

<template>
  <header
    class="flex h-11 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-3 select-none"
  >
    <!-- Brand + Tabs -->
    <div class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
      <div class="flex shrink-0 items-center gap-2 pr-2.5 border-r border-slate-800">
        <div
          class="flex h-7 w-7 items-center justify-center rounded-md bg-sky-500/15 border border-sky-500/35 text-sky-400"
          @click="handleBrandSecretClick"
        >
          <RadioTower class="h-4 w-4" />
        </div>
        <span class="text-xs font-semibold tracking-wide text-slate-100">
          BaseStation-Inspector
        </span>
      </div>

      <!-- Workspace Tabs -->
      <nav class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1">
        <button
          v-for="tab in workspace.tabs"
          :key="tab.id"
          type="button"
          class="group flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"
          :class="
            workspace.activeTabId === tab.id
              ? 'bg-slate-800 text-sky-300 border border-slate-700 shadow-sm'
              : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200 border border-transparent'
          "
          @click="workspace.setActiveTab(tab.id)"
        >
          <Database v-if="tab.kind === 'workbench'" class="h-3.5 w-3.5 shrink-0" />
          <Layers v-else-if="tab.kind === 'ne-list'" class="h-3.5 w-3.5 shrink-0" />
          <FolderTree v-else-if="tab.kind === 'mo-browser'" class="h-3.5 w-3.5 shrink-0 text-teal-400" />
          <Terminal v-else-if="tab.kind === 'developer'" class="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <RadioTower v-else class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span class="max-w-44 truncate">{{ tab.title }}</span>

          <span
            v-if="tab.kind === 'ne-list' && workspace.buildSummary"
            class="ml-0.5 rounded bg-slate-700/80 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-300"
          >
            {{ workspace.buildSummary.neCount }}
          </span>
          <span
            v-else-if="tab.kind === 'mo-browser' && workspace.capabilities?.hasMoTree"
            class="ml-0.5 rounded bg-teal-500/20 px-1.5 py-0.5 text-[10px] tabular-nums text-teal-300"
          >
            {{ workspace.buildSummary?.moCatalog?.length ?? 0 }}
          </span>

          <span
            v-if="tab.closable"
            role="button"
            title="关闭页签"
            class="ml-1 rounded p-0.5 text-slate-500 hover:bg-slate-700 hover:text-slate-100"
            @click.stop="workspace.closeTab(tab.id)"
          >
            <X class="h-3 w-3" />
          </span>
        </button>
      </nav>
    </div>

    <!-- Right Reset Action -->
    <div class="flex shrink-0 items-center gap-2 pl-2 border-l border-slate-800">
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
        :class="
          hasActiveSession || workspace.sqlPath || workspace.dataFilePaths.length > 0
            ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
            : 'border-slate-700 bg-slate-800/50 text-slate-500 cursor-not-allowed'
        "
        :disabled="
          workspace.isBusy ||
          (!hasActiveSession && !workspace.sqlPath && workspace.dataFilePaths.length === 0)
        "
        @click="handleReset"
      >
        <Trash2 class="h-3.5 w-3.5" />
        <span>清空重置</span>
      </button>
    </div>
  </header>
</template>

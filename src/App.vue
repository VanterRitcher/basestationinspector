<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-vue-next';
import { useWorkspaceStore } from '@/stores/workspace';
import WorkspaceTabBar from '@/components/layout/WorkspaceTabBar.vue';
import WorkbenchView from '@/components/workbench/WorkbenchView.vue';
import NeListView from '@/components/ne/NeListView.vue';
import MoBrowserView from '@/components/mo/MoBrowserView.vue';
import NeDetailView from '@/components/topology/NeDetailView.vue';
import DeveloperView from '@/components/dev/DeveloperView.vue';

const workspace = useWorkspaceStore();

// Discreet Developer Mode shortcut: Ctrl + Shift + Alt + D
function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.ctrlKey && e.shiftKey && e.altKey && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    workspace.openDeveloperTab();
  }
}

onMounted(() => {
  workspace.refreshSessionStatus();
  window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
});
</script>

<template>
  <div class="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
    <!-- Top Single-Window Workspace Tab Bar -->
    <WorkspaceTabBar />

    <!-- Global Error Banner -->
    <div
      v-if="workspace.errorMessage"
      class="flex shrink-0 items-start justify-between gap-3 border-b border-rose-500/40 bg-rose-950/90 px-4 py-2.5 text-xs text-rose-100"
    >
      <div class="flex items-start gap-2">
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
        <pre class="whitespace-pre-wrap font-sans leading-relaxed">{{ workspace.errorMessage }}</pre>
      </div>
      <button
        type="button"
        class="rounded p-0.5 text-rose-300 hover:bg-rose-900 cursor-pointer"
        @click="workspace.clearError()"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <!-- Workspace Tab Views (preserved across tab switches so multi-NE comparison keeps zoom/selection) -->
    <main class="relative min-h-0 flex-1 overflow-hidden">
      <div v-show="workspace.activeTabId === 'workbench'" class="h-full w-full">
        <WorkbenchView />
      </div>

      <div v-show="workspace.activeTabId === 'ne-list'" class="h-full w-full">
        <NeListView />
      </div>

      <div v-show="workspace.activeTabId === 'mo-browser'" class="h-full w-full">
        <MoBrowserView />
      </div>

      <template v-for="tab in workspace.tabs" :key="tab.id">
        <div
          v-if="tab.kind === 'ne-detail' && tab.neId"
          v-show="workspace.activeTabId === tab.id"
          class="h-full w-full"
        >
          <NeDetailView :ne-id="tab.neId" />
        </div>
        <div
          v-else-if="tab.kind === 'developer'"
          v-show="workspace.activeTabId === tab.id"
          class="h-full w-full"
        >
          <DeveloperView />
        </div>
      </template>

      <!-- Busy Overlay -->
      <div
        v-if="workspace.isBusy"
        class="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/65 backdrop-blur-[1px]"
      >
        <div
          class="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 px-5 py-3.5 shadow-2xl"
        >
          <Loader2 class="h-5 w-5 animate-spin text-sky-400" />
          <span class="text-xs font-medium text-slate-100">
            {{ workspace.busyText || '后台内存引擎处理中...' }}
          </span>
        </div>
      </div>

      <!-- Toast Notification -->
      <div
        v-if="workspace.toastMessage"
        class="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-slate-900/95 px-4 py-2.5 text-xs text-emerald-200 shadow-2xl"
      >
        <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-400" />
        <span>{{ workspace.toastMessage }}</span>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FolderOpen,
  FolderTree,
  Package,
  Play,
  Table2,
  UploadCloud,
  X,
} from 'lucide-vue-next';
import { useWorkspaceStore } from '@/stores/workspace';
import { useTopologyStore } from '@/stores/topology';
import PreflightModal from './PreflightModal.vue';
import ResultTablePanel from './ResultTablePanel.vue';

const workspace = useWorkspaceStore();
const topoStore = useTopologyStore();

const isDragging = ref(false);
const draggingSlot = ref<'ITBBU' | 'SDR' | 'DICT' | null>(null);
const activeResultId = ref<string | null>(null);

const allDatasets = computed(() => {
  if (!workspace.buildSummary) return [];
  return [...workspace.buildSummary.checks, ...workspace.buildSummary.views];
});

const activeDataset = computed(() => {
  if (!allDatasets.value.length) return null;
  return (
    allDatasets.value.find((d) => d.id === activeResultId.value) ?? allDatasets.value[0]
  );
});

watch(
  () => workspace.buildSummary,
  (summary) => {
    if (!summary) {
      activeResultId.value = null;
      return;
    }
    const first = summary.checks[0] ?? summary.views[0] ?? null;
    activeResultId.value = first?.id ?? null;
  }
);

async function handleOpenNeFromResult(payload: { neId: string; row: Record<string, unknown> }) {
  const { neId, row } = payload;
  if (!workspace.capabilities?.hasTopology) {
    workspace.openMoBrowserForNe(neId);
    return;
  }
  const neName =
    typeof row['网元名称'] === 'string' && row['网元名称'].trim()
      ? row['网元名称'].trim()
      : undefined;
  workspace.openNeTab(neId, neName);

  // Load topology and auto-highlight the referenced hardware/pool/cell if identifiable
  await topoStore.loadNeTopology(neId);
  const topo = topoStore.dataByNeId[neId];
  if (!topo) return;

  const objId = String(row['对象标识'] ?? row['射频ID'] ?? row['对象ID'] ?? '').trim();
  const cellIdKey = String(row['小区ID'] ?? '').trim();
  const carrierIdKey = String(row['载波ID'] ?? '').trim();

  if (objId) {
    if (topo.rfUnits.some((r) => r.rf_id === objId)) {
      topoStore.selectEntity(neId, { kind: 'rf', id: objId });
      return;
    }
    if (topo.boards.some((b) => b.board_id === objId)) {
      topoStore.selectEntity(neId, { kind: 'board', id: objId });
      return;
    }
    if (topo.pools.some((p) => p.pool_id === objId)) {
      topoStore.selectEntity(neId, { kind: 'pool', id: objId });
      return;
    }
  }

  if (cellIdKey) {
    const matchedCell = topo.cells.find(
      (c) =>
        c.cell_id === cellIdKey ||
        (String(c.ext['小区ID'] ?? '') === cellIdKey &&
          (!carrierIdKey || String(c.ext['载波ID'] ?? '') === carrierIdKey))
    );
    if (matchedCell) {
      topoStore.selectEntity(neId, { kind: 'cell', id: matchedCell.cell_id });
    }
  }
}

function basename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() || filePath;
}

async function handlePickSql() {
  const picked = await window.bsiApi.pickSqlFile();
  if (picked) workspace.setSqlPath(picked);
}

async function handlePickRulePack() {
  const picked = await window.bsiApi.pickRulePack();
  if (picked) workspace.setSqlPath(picked);
}

async function handlePickDataFiles(platform: 'ITBBU' | 'SDR' | 'DICT') {
  const picked = await window.bsiApi.pickDataFiles(platform);
  if (picked.length === 0) return;
  if (platform === 'ITBBU') workspace.addItbbuFiles(picked);
  else if (platform === 'SDR') workspace.addSdrFiles(picked);
  else workspace.addDictFiles(picked);
}

function handleDrop(event: DragEvent) {
  isDragging.value = false;
  draggingSlot.value = null;
  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return;

  const dataPaths: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const fullPath = window.bsiApi.getPathForFile(f);
    if (!fullPath) continue;
    const lower = fullPath.toLowerCase();
    if (lower.endsWith('.sql') || lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      workspace.setSqlPath(fullPath);
    } else if (/\.(csv|xlsx|xls)$/i.test(lower)) {
      dataPaths.push(fullPath);
    } else if (!/\.[a-z0-9]{1,5}$/i.test(lower)) {
      // Dropped directory (Rule Pack folder)
      workspace.setSqlPath(fullPath);
    }
  }
  if (dataPaths.length > 0) {
    workspace.addDictFiles(dataPaths);
  }
}

function handleDropFor(slot: 'ITBBU' | 'SDR' | 'DICT', event: DragEvent) {
  isDragging.value = false;
  draggingSlot.value = null;
  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return;

  const dataPaths: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const fullPath = window.bsiApi.getPathForFile(f);
    if (!fullPath) continue;
    const lower = fullPath.toLowerCase();
    if (lower.endsWith('.sql') || lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      workspace.setSqlPath(fullPath);
    } else if (/\.(csv|xlsx|xls)$/i.test(lower)) {
      dataPaths.push(fullPath);
    } else if (!/\.[a-z0-9]{1,5}$/i.test(lower)) {
      workspace.setSqlPath(fullPath);
    }
  }
  if (dataPaths.length === 0) return;
  if (slot === 'ITBBU') workspace.addItbbuFiles(dataPaths);
  else if (slot === 'SDR') workspace.addSdrFiles(dataPaths);
  else workspace.addDictFiles(dataPaths);
}
</script>

<template>
  <div class="flex h-full flex-col gap-3 overflow-hidden p-4">
    <!-- Top Compact Import Dropzone & Controls -->
    <section
      class="shrink-0 rounded-xl border transition-colors"
      :class="
        isDragging
          ? 'border-sky-400 bg-sky-500/10'
          : 'border-slate-800 bg-slate-900/75'
      "
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="handleDrop"
    >
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 px-4 py-2.5">
        <div class="flex items-center gap-2">
          <UploadCloud class="h-4 w-4 text-sky-400" />
          <span class="text-xs font-semibold text-slate-100">数据导入</span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
            @click="handlePickRulePack"
          >
            <Package class="h-3.5 w-3.5 text-indigo-400" />
            <span>选择规则包</span>
          </button>

          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
            @click="handlePickSql"
          >
            <FileCode2 class="h-3.5 w-3.5 text-sky-400" />
            <span>选择 .sql 模板</span>
          </button>

          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer"
            :class="
              workspace.dataFilePaths.length > 0 && !workspace.isBusy
                ? 'border-teal-500/50 bg-teal-500/15 text-teal-200 hover:bg-teal-500/25'
                : 'border-slate-800 bg-slate-800 text-slate-500 cursor-not-allowed'
            "
            :disabled="workspace.dataFilePaths.length === 0 || workspace.isBusy"
            @click="workspace.runMoDiscovery()"
          >
            <FolderTree class="h-3.5 w-3.5" />
            <span>构建 MO 树</span>
          </button>

          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md px-3.5 py-1 text-xs font-semibold transition-colors cursor-pointer"
            :class="
              workspace.sqlPath && workspace.dataFilePaths.length > 0 && !workspace.isBusy
                ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
            "
            :disabled="!workspace.sqlPath || workspace.dataFilePaths.length === 0 || workspace.isBusy"
            @click="workspace.runPreflight()"
          >
            <Play class="h-3.5 w-3.5" />
            <span>预检并构建</span>
          </button>
        </div>
      </div>

      <!-- Staged Files Grid: Row 1 (Template + Dict) & Row 2 (ITBBU Entry + SDR Entry) -->
      <div class="space-y-2.5 px-4 py-2.5">
        <div class="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          <!-- Template / Rule Pack Slot -->
          <div class="lg:col-span-5 flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
            <Package
              v-if="workspace.isRulePackSelected"
              class="h-4 w-4 shrink-0 text-indigo-400"
            />
            <FileCode2 v-else class="h-4 w-4 shrink-0 text-sky-400" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500">
                <span>核查模板 / 规则包</span>
                <span
                  v-if="workspace.sqlPath"
                  class="rounded px-1 py-0.2 text-[9px] font-semibold"
                  :class="
                    workspace.isRulePackSelected
                      ? 'bg-indigo-500/20 text-indigo-300'
                      : 'bg-sky-500/20 text-sky-300'
                  "
                >
                  {{ workspace.isRulePackSelected ? 'YAML规则包' : 'SQL' }}
                </span>
              </div>
              <div
                v-if="workspace.sqlPath"
                class="truncate text-xs font-medium"
                :class="workspace.isRulePackSelected ? 'text-indigo-300' : 'text-sky-300'"
                :title="workspace.sqlPath"
              >
                {{ basename(workspace.sqlPath) }}
              </div>
              <div v-else class="text-xs text-slate-500">尚未选择规则包或 .sql 模板</div>
            </div>
            <button
              v-if="workspace.sqlPath"
              type="button"
              class="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200 cursor-pointer"
              @click="workspace.setSqlPath(null)"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <!-- Shared Dictionaries / Generic Tables Slot -->
          <div
            class="lg:col-span-7 flex flex-wrap items-center gap-1.5 rounded-lg border px-3 py-2 transition-colors"
            :class="
              draggingSlot === 'DICT'
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-800 bg-slate-950/70'
            "
            @dragover.stop.prevent="draggingSlot = 'DICT'"
            @dragleave.stop.prevent="draggingSlot = null"
            @drop.stop.prevent="handleDropFor('DICT', $event)"
          >
            <button
              type="button"
              class="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              @click="handlePickDataFiles('DICT')"
            >
              <FolderOpen class="h-3 w-3" />
              <span>字典 / 公共表 ({{ workspace.dictFilePaths.length }})</span>
            </button>
            <span v-if="workspace.dictFilePaths.length === 0" class="text-[11px] text-slate-500">
              可拖入或选择类型/能力字典表
            </span>
            <span
              v-for="fp in workspace.dictFilePaths"
              :key="fp"
              class="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200"
              :title="fp"
            >
              <FileSpreadsheet class="h-3 w-3 text-amber-400" />
              <span class="max-w-40 truncate">{{ basename(fp) }}</span>
              <button
                type="button"
                class="text-slate-400 hover:text-rose-300 cursor-pointer"
                @click="workspace.removeDictFile(fp)"
              >
                <X class="h-3 w-3" />
              </button>
            </span>
          </div>
        </div>

        <!-- Two Dedicated Platform Import Entry Points: ITBBU & SDR -->
        <div class="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          <!-- ITBBU Data Entry -->
          <div
            class="lg:col-span-6 flex flex-wrap items-center gap-1.5 rounded-lg border px-3 py-2 transition-colors"
            :class="
              draggingSlot === 'ITBBU'
                ? 'border-sky-400 bg-sky-500/15'
                : 'border-sky-500/25 bg-slate-950/70'
            "
            @dragover.stop.prevent="draggingSlot = 'ITBBU'"
            @dragleave.stop.prevent="draggingSlot = null"
            @drop.stop.prevent="handleDropFor('ITBBU', $event)"
          >
            <button
              type="button"
              class="inline-flex shrink-0 items-center gap-1.5 rounded border border-sky-500/45 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer"
              @click="handlePickDataFiles('ITBBU')"
            >
              <FolderOpen class="h-3 w-3" />
              <span>ITBBU 数据 ({{ workspace.itbbuFilePaths.length }})</span>
            </button>
            <span v-if="workspace.itbbuFilePaths.length === 0" class="text-[11px] text-slate-500">
              点击或拖入 ITBBU 导出表 (CSV / Excel)
            </span>
            <span
              v-for="fp in workspace.itbbuFilePaths"
              :key="fp"
              class="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200"
              :title="fp"
            >
              <FileSpreadsheet class="h-3 w-3 text-sky-400" />
              <span class="max-w-44 truncate">{{ basename(fp) }}</span>
              <button
                type="button"
                class="text-slate-400 hover:text-rose-300 cursor-pointer"
                @click="workspace.removeItbbuFile(fp)"
              >
                <X class="h-3 w-3" />
              </button>
            </span>
          </div>

          <!-- SDR Data Entry -->
          <div
            class="lg:col-span-6 flex flex-wrap items-center gap-1.5 rounded-lg border px-3 py-2 transition-colors"
            :class="
              draggingSlot === 'SDR'
                ? 'border-violet-400 bg-violet-500/15'
                : 'border-violet-500/25 bg-slate-950/70'
            "
            @dragover.stop.prevent="draggingSlot = 'SDR'"
            @dragleave.stop.prevent="draggingSlot = null"
            @drop.stop.prevent="handleDropFor('SDR', $event)"
          >
            <button
              type="button"
              class="inline-flex shrink-0 items-center gap-1.5 rounded border border-violet-500/45 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 cursor-pointer"
              @click="handlePickDataFiles('SDR')"
            >
              <FolderOpen class="h-3 w-3" />
              <span>SDR 数据 ({{ workspace.sdrFilePaths.length }})</span>
            </button>
            <span v-if="workspace.sdrFilePaths.length === 0" class="text-[11px] text-slate-500">
              点击或拖入 SDR 导出表 (CSV / Excel)
            </span>
            <span
              v-for="fp in workspace.sdrFilePaths"
              :key="fp"
              class="inline-flex items-center gap-1 rounded border border-violet-500/30 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200"
              :title="fp"
            >
              <FileSpreadsheet class="h-3 w-3 text-violet-400" />
              <span class="max-w-44 truncate">{{ basename(fp) }}</span>
              <button
                type="button"
                class="text-slate-400 hover:text-rose-300 cursor-pointer"
                @click="workspace.removeSdrFile(fp)"
              >
                <X class="h-3 w-3" />
              </button>
            </span>
          </div>
        </div>
      </div>
    </section>

    <!-- Build Warnings -->
    <div
      v-if="workspace.buildSummary && workspace.buildSummary.warnings.length > 0"
      class="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200"
    >
      <div class="flex items-center gap-1.5 font-semibold">
        <AlertTriangle class="h-3.5 w-3.5 text-amber-400" />
        <span>契约视图提示</span>
      </div>
      <ul class="mt-1 list-disc pl-5 space-y-0.5 text-[11px]">
        <li v-for="(w, idx) in workspace.buildSummary.warnings" :key="idx">{{ w }}</li>
      </ul>
    </div>

    <!-- Built Results Workspace -->
    <template v-if="workspace.buildSummary">
      <!-- KPI Summary Bar -->
      <div class="grid shrink-0 grid-cols-2 gap-2.5 lg:grid-cols-5">
        <div class="rounded-lg border border-slate-800 bg-slate-900/75 px-3.5 py-2.5">
          <div class="text-[11px] text-slate-400">网元数</div>
          <div class="mt-1 flex items-baseline justify-between">
            <span class="text-lg font-bold text-slate-100 tabular-nums">
              {{ workspace.buildSummary.neCount }}
            </span>
            <button
              type="button"
              class="text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
              @click="workspace.setActiveTab('ne-list')"
            >
              网元列表 →
            </button>
          </div>
        </div>

        <div class="rounded-lg border border-slate-800 bg-slate-900/75 px-3.5 py-2.5">
          <div class="text-[11px] text-slate-400">源表数</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-lg font-bold text-slate-100 tabular-nums">
              {{ workspace.buildSummary.loadedTables.length }}
            </span>
            <span class="text-[11px] text-slate-400 tabular-nums">
              ({{
                workspace.buildSummary.loadedTables.reduce((s, t) => s + t.rowCount, 0)
              }}
              行)
            </span>
          </div>
        </div>

        <div class="rounded-lg border border-slate-800 bg-slate-900/75 px-3.5 py-2.5">
          <div class="text-[11px] text-slate-400">ERROR 异常</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span
              class="text-lg font-bold tabular-nums"
              :class="workspace.errorCheckCount > 0 ? 'text-rose-400' : 'text-emerald-400'"
            >
              {{ workspace.errorCheckCount }}
            </span>
            <span class="text-[11px] text-slate-400">条</span>
          </div>
        </div>

        <div class="rounded-lg border border-slate-800 bg-slate-900/75 px-3.5 py-2.5">
          <div class="text-[11px] text-slate-400">核查命中 / 视图</div>
          <div class="mt-1 flex items-baseline gap-2 tabular-nums">
            <span class="text-lg font-bold text-amber-300">{{ workspace.totalCheckIssues }}</span>
            <span class="text-[11px] text-slate-400">
              / {{ workspace.buildSummary.views.length }} 视图
            </span>
          </div>
        </div>

        <div class="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/75 px-3.5 py-2.5">
          <div class="flex items-center justify-between text-[11px] text-slate-400">
            <span>构建耗时</span>
            <span class="tabular-nums text-emerald-400">{{ workspace.buildSummary.durationMs }} ms</span>
          </div>
          <button
            type="button"
            class="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
            @click="workspace.exportExcel()"
          >
            <Download class="h-3.5 w-3.5" />
            <span>导出全部报表</span>
          </button>
        </div>
      </div>

      <!-- Check & View Sub-Tabs + Data Table -->
      <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
        <div class="flex shrink-0 items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            v-for="ds in allDatasets"
            :key="ds.id"
            type="button"
            class="flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            :class="
              activeDataset?.id === ds.id
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            "
            @click="activeResultId = ds.id"
          >
            <AlertCircle
              v-if="ds.kind === 'check' && ds.level === 'ERROR'"
              class="h-3.5 w-3.5 text-rose-400"
            />
            <AlertTriangle
              v-else-if="ds.kind === 'check' && ds.level === 'WARN'"
              class="h-3.5 w-3.5 text-amber-400"
            />
            <CheckCircle2
              v-else-if="ds.kind === 'check'"
              class="h-3.5 w-3.5 text-sky-400"
            />
            <Table2 v-else class="h-3.5 w-3.5 text-indigo-400" />
            <span>{{ ds.title }}</span>
            <span
              class="rounded px-1.5 py-0.2 text-[10px] tabular-nums"
              :class="
                ds.kind === 'check' && ds.rowCount > 0 && ds.level === 'ERROR'
                  ? 'bg-rose-500/25 text-rose-200'
                  : ds.kind === 'check' && ds.rowCount > 0 && ds.level === 'WARN'
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'bg-slate-800 text-slate-300'
              "
            >
              {{ ds.rowCount }}
            </span>
          </button>
        </div>

        <div class="min-h-0 flex-1">
          <ResultTablePanel
            v-if="activeDataset"
            :dataset="activeDataset"
            @export-single="(id) => workspace.exportExcel([id])"
            @open-ne="handleOpenNeFromResult"
          />
        </div>
      </div>
    </template>

    <!-- Minimal Empty Drop State -->
    <div
      v-else
      class="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/35 p-8 text-center"
    >
      <div
        class="flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-500/30 bg-sky-500/10 text-sky-400"
      >
        <UploadCloud class="h-6 w-6" />
      </div>
      <div class="mt-3 text-sm font-medium text-slate-300">
        拖入数据文件（CSV / Excel）与规则包 / .sql 模板至上方导入区
      </div>
    </div>

    <!-- Preflight Modal -->
    <PreflightModal
      :open="workspace.preflightModalOpen"
      :preflight="workspace.preflightResult"
      :busy="workspace.isBusy"
      @close="workspace.preflightModalOpen = false"
      @confirm="(mappings) => workspace.confirmAndBuild(mappings)"
    />
  </div>
</template>

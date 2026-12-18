<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Database,
  ExternalLink,
  FolderTree,
  Link2,
  Loader2,
  Search,
  Table2,
  X,
} from 'lucide-vue-next';
import type {
  MoCatalogEntry,
  MoInstancesResult,
  MoLdnInspectResult,
  MoRefEdge,
  MoTreeSummaryNode,
} from '@shared/types';
import { useWorkspaceStore } from '@/stores/workspace';
import MoTreeNodeItem from './MoTreeNodeItem.vue';

const workspace = useWorkspaceStore();

const catalog = ref<MoCatalogEntry[]>([]);
const treeRoots = ref<MoTreeSummaryNode[]>([]);
const selectedTableName = ref<string | null>(null);
const neFilter = ref<string>('');
const searchText = ref<string>('');
const page = ref(1);
const pageSize = ref(50);

const instances = ref<MoInstancesResult | null>(null);
const loadingTable = ref(false);
const tableError = ref<string | null>(null);

const inspected = ref<MoLdnInspectResult | null>(null);
const loadingInspect = ref(false);
const inspectHistory = ref<Array<{ neId: string; ldn: string; table?: string }>>([]);

const dictAndExtEntries = computed(() =>
  catalog.value.filter((c) => c.tableRole === 'DICT' || c.tableRole === 'EXT_TABLE')
);

const totalPages = computed(() =>
  instances.value ? Math.max(1, Math.ceil(instances.value.total / instances.value.pageSize)) : 1
);

async function loadCatalog() {
  if (!workspace.hasData) {
    catalog.value = [];
    treeRoots.value = [];
    selectedTableName.value = null;
    instances.value = null;
    inspected.value = null;
    return;
  }
  try {
    const res = await window.bsiApi.queryMoCatalog();
    catalog.value = res.catalog;
    treeRoots.value = res.tree;
    if (
      !selectedTableName.value ||
      !res.catalog.some((c) => c.tableName === selectedTableName.value)
    ) {
      const firstMo =
        res.catalog.find((c) => c.tableRole === 'MO_NODE' && c.mocPath !== '/ManagedElement') ??
        res.catalog[0] ??
        null;
      selectedTableName.value = firstMo?.tableName ?? null;
    }
    if (selectedTableName.value) {
      await fetchInstances();
    }
  } catch (err) {
    tableError.value = err instanceof Error ? err.message : String(err);
  }
}

async function fetchInstances() {
  if (!selectedTableName.value) {
    instances.value = null;
    return;
  }
  loadingTable.value = true;
  tableError.value = null;
  try {
    instances.value = await window.bsiApi.queryMoInstances({
      tableName: String(selectedTableName.value),
      page: Number(page.value),
      pageSize: Number(pageSize.value),
      neId: neFilter.value ? String(neFilter.value) : undefined,
      search: searchText.value.trim() || undefined,
    });
  } catch (err) {
    tableError.value = err instanceof Error ? err.message : String(err);
  } finally {
    loadingTable.value = false;
  }
}

function selectTable(tableName: string) {
  selectedTableName.value = tableName;
  page.value = 1;
  fetchInstances();
}

async function inspectRow(row: Record<string, unknown>) {
  const neId = String(row._ne_id ?? '').trim();
  const ldn = String(row.LDN ?? '').trim();
  if (!neId) return;
  const targetLdn = ldn || (row['网元ID'] ? `ManagedElement=${String(row['网元ID']).trim()}` : '');
  if (!targetLdn) return;
  await openLdnInspector(neId, targetLdn, selectedTableName.value ?? undefined, false);
}

async function openLdnInspector(
  neId: string,
  ldn: string,
  preferredTable?: string,
  pushHistory = true
) {
  if (pushHistory && inspected.value) {
    inspectHistory.value.push({
      neId: inspected.value.neId,
      ldn: inspected.value.ldn,
      table: inspected.value.tableName ?? undefined,
    });
  }
  loadingInspect.value = true;
  try {
    inspected.value = await window.bsiApi.inspectMoLdn({
      neId: String(neId),
      ldn: String(ldn),
      preferredTable: preferredTable ? String(preferredTable) : undefined,
    });
  } finally {
    loadingInspect.value = false;
  }
}

function goBackInspector() {
  const prev = inspectHistory.value.pop();
  if (!prev) return;
  openLdnInspector(prev.neId, prev.ldn, prev.table, false);
}

function splitRefTokens(val: unknown): string[] {
  const raw = String(val ?? '').trim();
  if (!raw) return [];
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

function jumpToEdgeTarget(edge: MoRefEdge) {
  openLdnInspector(edge.ne_id, edge.target_ldn, edge.target_table ?? undefined, true);
}

function jumpToEdgeSource(edge: MoRefEdge) {
  openLdnInspector(edge.ne_id, edge.src_ldn, edge.src_table, true);
}

function jumpToTableAndFilter(tableName: string, neId: string, ldn: string) {
  selectedTableName.value = tableName;
  neFilter.value = neId;
  searchText.value = ldn;
  page.value = 1;
  fetchInstances();
}

function platformBadgeClass(p: string): string {
  if (p === 'ITBBU') return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  if (p === 'SDR') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (p === 'DICT') return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
  return 'bg-slate-700/70 text-slate-300 border-slate-600';
}

watch(
  () => workspace.buildSummary?.sessionId,
  () => {
    neFilter.value = workspace.moBrowserNeFilter || '';
    searchText.value = '';
    page.value = 1;
    inspected.value = null;
    inspectHistory.value = [];
    loadCatalog();
  },
  { immediate: true }
);

watch(
  () => workspace.moBrowserNeFilter,
  (val) => {
    if (val !== undefined && val !== neFilter.value) {
      neFilter.value = val;
      page.value = 1;
      fetchInstances();
    }
  }
);

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(searchText, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page.value = 1;
    fetchInstances();
  }, 220);
});

watch(neFilter, () => {
  page.value = 1;
  fetchInstances();
});
</script>

<template>
  <div class="flex h-full w-full overflow-hidden">
    <!-- Empty State -->
    <div
      v-if="!workspace.hasData || catalog.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-slate-500"
    >
      <FolderTree class="h-8 w-8 text-slate-700" />
      <span>请先导入网管 MO 数据表并执行构建</span>
    </div>

    <template v-else>
      <!-- LEFT: MO Path Tree + Dict/Ext Tables -->
      <aside class="flex h-full w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/75">
        <div class="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
          <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <FolderTree class="h-4 w-4 text-teal-400" />
            <span>MO 节点树</span>
          </div>
          <span class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 tabular-nums">
            {{ catalog.length }} 张表
          </span>
        </div>

        <div class="flex-1 overflow-y-auto p-2 space-y-3">
          <!-- MO Trees grouped by Platform -->
          <div v-for="root in treeRoots" :key="root.key" class="space-y-1">
            <div class="flex items-center justify-between px-1.5 py-0.5">
              <span
                class="rounded border px-1.5 py-0.2 text-[10px] font-bold"
                :class="platformBadgeClass(root.platform)"
              >
                {{ root.platform }} MO 树
              </span>
            </div>
            <MoTreeNodeItem
              :node="root"
              :selected-table-name="selectedTableName"
              @select="selectTable"
            />
          </div>

          <!-- DICT & EXT Tables -->
          <div v-if="dictAndExtEntries.length > 0" class="space-y-1 pt-2 border-t border-slate-800">
            <div class="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              字典表与扩展表 ({{ dictAndExtEntries.length }})
            </div>
            <button
              v-for="item in dictAndExtEntries"
              :key="item.tableName"
              type="button"
              class="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs transition-colors cursor-pointer"
              :class="
                selectedTableName === item.tableName
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                  : 'text-slate-300 hover:bg-slate-800/70'
              "
              @click="selectTable(item.tableName)"
            >
              <Database class="h-3.5 w-3.5 shrink-0 text-purple-400" />
              <span class="min-w-0 flex-1 truncate font-mono text-[11px]">{{ item.sheetName }}</span>
              <span
                class="shrink-0 rounded border px-1 py-0.2 text-[9px]"
                :class="platformBadgeClass(item.tableRole === 'DICT' ? 'DICT' : item.platform)"
              >
                {{ item.tableRole === 'DICT' ? '字典' : '扩展' }}
              </span>
              <span class="shrink-0 text-[10px] text-slate-400 tabular-nums">{{ item.rowCount }}</span>
            </button>
          </div>
        </div>
      </aside>

      <!-- CENTER: Instance Table -->
      <section class="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950/60">
        <!-- Toolbar -->
        <div
          v-if="instances"
          class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-3 py-2"
        >
          <div class="flex min-w-0 items-center gap-2">
            <Table2 class="h-4 w-4 shrink-0 text-sky-400" />
            <span class="truncate text-xs font-semibold text-slate-100">
              {{ instances.entry.sheetName }}
            </span>
            <span
              class="rounded border px-1.5 py-0.2 text-[10px] font-semibold"
              :class="platformBadgeClass(instances.entry.platform)"
            >
              {{ instances.entry.platform }}
            </span>
            <span
              v-if="instances.entry.mocPath"
              class="hidden xl:inline truncate font-mono text-[10px] text-slate-400"
              :title="instances.entry.mocPath"
            >
              {{ instances.entry.mocPath }}
            </span>
            <span
              v-if="instances.refColumns.length > 0"
              class="rounded bg-teal-500/15 border border-teal-500/35 px-1.5 py-0.2 text-[10px] text-teal-300"
              :title="`自动嗅探 LDN 引用列: ${instances.refColumns.join(', ')}`"
            >
              {{ instances.refColumns.length }} 引用列
            </span>
          </div>

          <div class="flex items-center gap-2">
            <select
              v-if="instances.availableNeIds.length > 0"
              v-model="neFilter"
              class="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">全部网元 ({{ instances.availableNeIds.length }})</option>
              <option v-for="nid in instances.availableNeIds" :key="nid" :value="nid">
                {{ nid }}
              </option>
            </select>

            <div class="relative">
              <Search
                class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              />
              <input
                v-model="searchText"
                type="text"
                placeholder="搜索参数 / LDN..."
                class="w-48 rounded-md border border-slate-700 bg-slate-950 py-1 pl-7 pr-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <!-- Table Content -->
        <div class="relative min-h-0 flex-1 overflow-auto">
          <div
            v-if="loadingTable"
            class="flex h-full items-center justify-center gap-2 text-xs text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin text-sky-400" />
            <span>加载中...</span>
          </div>

          <div v-else-if="tableError" class="p-4 text-xs text-rose-400">{{ tableError }}</div>

          <table v-else-if="instances" class="w-full border-collapse text-left text-xs">
            <thead class="sticky top-0 z-10 bg-slate-900/95 text-[11px] text-slate-300">
              <tr>
                <th class="border-b border-slate-800 px-2.5 py-2 font-medium text-slate-500">#</th>
                <th
                  v-for="col in instances.columns"
                  :key="col"
                  class="whitespace-nowrap border-b border-slate-800 px-2.5 py-2 font-semibold"
                >
                  <span>{{ col }}</span>
                  <Link2
                    v-if="instances.refColumns.includes(col)"
                    class="ml-1 inline h-3 w-3 text-teal-400"
                  />
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/70">
              <tr
                v-for="(row, rIdx) in instances.rows"
                :key="rIdx"
                class="hover:bg-slate-800/50 cursor-pointer transition-colors"
                :class="
                  inspected &&
                  inspected.neId === String(row._ne_id ?? '') &&
                  inspected.ldn === String(row.LDN ?? '')
                    ? 'bg-sky-500/12'
                    : ''
                "
                @click="inspectRow(row)"
              >
                <td class="whitespace-nowrap px-2.5 py-1.5 font-mono text-[10px] text-slate-500">
                  {{ (instances.page - 1) * instances.pageSize + rIdx + 1 }}
                </td>
                <td
                  v-for="col in instances.columns"
                  :key="col"
                  class="max-w-xs px-2.5 py-1.5 align-top text-slate-200"
                >
                  <!-- Clickable LDN Reference Chips -->
                  <div
                    v-if="instances.refColumns.includes(col) && splitRefTokens(row[col]).length > 0"
                    class="flex flex-wrap gap-1"
                  >
                    <button
                      v-for="(tok, tIdx) in splitRefTokens(row[col])"
                      :key="tIdx"
                      type="button"
                      class="inline-flex items-center gap-1 rounded border border-teal-500/40 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] text-teal-200 hover:bg-teal-500/25 cursor-pointer"
                      :title="`点击追踪引用目标: ${tok}`"
                      @click.stop="openLdnInspector(String(row._ne_id ?? ''), tok, undefined, true)"
                    >
                      <span class="max-w-56 truncate">{{ tok }}</span>
                      <ExternalLink class="h-2.5 w-2.5 shrink-0" />
                    </button>
                  </div>
                  <span v-else class="block truncate font-mono text-[11px]" :title="String(row[col] ?? '')">
                    {{ row[col] ?? '' }}
                  </span>
                </td>
              </tr>
              <tr v-if="instances.rows.length === 0">
                <td :colspan="instances.columns.length + 1" class="py-10 text-center text-xs text-slate-500">
                  无匹配数据记录
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Pagination Footer -->
        <div
          v-if="instances"
          class="flex shrink-0 items-center justify-between border-t border-slate-800 bg-slate-900/70 px-3 py-1.5 text-[11px] text-slate-400"
        >
          <span>共 {{ instances.total }} 条记录 · 来源 {{ instances.entry.sourceLabel }}</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="rounded border border-slate-700 p-1 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              :disabled="page <= 1"
              @click="
                page = Math.max(1, page - 1);
                fetchInstances();
              "
            >
              <ChevronLeft class="h-3.5 w-3.5" />
            </button>
            <span class="tabular-nums">{{ page }} / {{ totalPages }}</span>
            <button
              type="button"
              class="rounded border border-slate-700 p-1 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              :disabled="page >= totalPages"
              @click="
                page = Math.min(totalPages, page + 1);
                fetchInstances();
              "
            >
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      <!-- RIGHT: LDN Instance & Bidirectional Reference Inspector -->
      <aside
        v-if="inspected || loadingInspect"
        class="flex h-full w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/80"
      >
        <div class="flex items-center justify-between border-b border-slate-800 px-3 py-2">
          <div class="flex items-center gap-1.5">
            <button
              v-if="inspectHistory.length > 0"
              type="button"
              title="返回上一个引用节点"
              class="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
              @click="goBackInspector"
            >
              <ArrowLeft class="h-3.5 w-3.5" />
            </button>
            <span class="text-xs font-semibold text-slate-200">MO 实例与引用追踪</span>
          </div>
          <button
            type="button"
            class="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            @click="
              inspected = null;
              inspectHistory = [];
            "
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div v-if="loadingInspect" class="flex flex-1 items-center justify-center text-xs text-slate-400">
          <Loader2 class="mr-1.5 h-4 w-4 animate-spin text-sky-400" /> 查询节点中...
        </div>

        <div v-else-if="inspected" class="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
          <!-- Node Header Card -->
          <div class="rounded-lg border border-slate-800 bg-slate-950/75 p-2.5 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-sky-300">
                {{ inspected.sheetName || '未加载节点' }}
              </span>
              <span
                class="rounded border px-1.5 py-0.2 text-[10px]"
                :class="
                  inspected.found
                    ? platformBadgeClass(inspected.platform)
                    : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                "
              >
                {{ inspected.found ? inspected.platform : '目标缺失' }}
              </span>
            </div>
            <div class="break-all font-mono text-[10px] text-slate-300">{{ inspected.ldn }}</div>
            <div class="text-[10px] text-slate-500">网元: {{ inspected.neId }}</div>

            <div class="flex flex-wrap gap-1.5 pt-1">
              <button
                v-if="inspected.parentLdn"
                type="button"
                class="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-sky-500 hover:text-sky-300 cursor-pointer"
                @click="openLdnInspector(inspected.neId, inspected.parentLdn, undefined, true)"
              >
                查看父节点
              </button>
              <button
                v-if="inspected.tableName"
                type="button"
                class="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-sky-500 hover:text-sky-300 cursor-pointer"
                @click="jumpToTableAndFilter(inspected.tableName, inspected.neId, inspected.ldn)"
              >
                在表中定位
              </button>
            </div>
          </div>

          <!-- Outgoing Refs -->
          <div class="space-y-1.5">
            <div class="flex items-center gap-1 text-[11px] font-semibold text-teal-300">
              <ArrowRight class="h-3.5 w-3.5" />
              <span>出向引用 ({{ inspected.outgoingRefs.length }})</span>
            </div>
            <div v-if="inspected.outgoingRefs.length === 0" class="text-[11px] text-slate-500">
              无出向 LDN 引用
            </div>
            <div v-else class="space-y-1">
              <button
                v-for="(edge, idx) in inspected.outgoingRefs"
                :key="idx"
                type="button"
                class="block w-full rounded border px-2 py-1.5 text-left transition-colors cursor-pointer"
                :class="
                  edge.target_exists
                    ? 'border-slate-800 bg-slate-950/60 hover:border-teal-500/50'
                    : edge.target_class_loaded
                      ? 'border-rose-500/40 bg-rose-950/30 hover:border-rose-400'
                      : 'border-slate-800/80 bg-slate-950/40 hover:border-slate-600'
                "
                @click="jumpToEdgeTarget(edge)"
              >
                <div class="flex items-center justify-between gap-1 text-[10px]">
                  <span class="text-slate-400">{{ edge.src_col }}</span>
                  <span v-if="edge.target_exists" class="text-teal-400">{{ edge.target_sheet }}</span>
                  <span
                    v-else-if="edge.target_class_loaded"
                    class="inline-flex items-center gap-0.5 text-rose-400 font-semibold"
                  >
                    <AlertTriangle class="h-3 w-3" /> 悬空缺失
                  </span>
                  <span v-else class="text-slate-500">未导入({{ edge.target_mo_class }})</span>
                </div>
                <div class="mt-0.5 break-all font-mono text-[10px] text-slate-200">
                  {{ edge.raw_target }}
                </div>
              </button>
            </div>
          </div>

          <!-- Incoming Refs -->
          <div class="space-y-1.5">
            <div class="flex items-center gap-1 text-[11px] font-semibold text-sky-300">
              <ArrowLeft class="h-3.5 w-3.5" />
              <span>入向被引用 ({{ inspected.incomingRefs.length }})</span>
            </div>
            <div v-if="inspected.incomingRefs.length === 0" class="text-[11px] text-slate-500">
              无其他 MO 引用本节点
            </div>
            <div v-else class="space-y-1">
              <button
                v-for="(edge, idx) in inspected.incomingRefs"
                :key="idx"
                type="button"
                class="block w-full rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-left hover:border-sky-500/50 cursor-pointer"
                @click="jumpToEdgeSource(edge)"
              >
                <div class="flex items-center justify-between text-[10px]">
                  <span class="font-semibold text-sky-300">{{ edge.src_sheet }}</span>
                  <span class="text-slate-400">{{ edge.src_col }}</span>
                </div>
                <div class="mt-0.5 break-all font-mono text-[10px] text-slate-200">
                  {{ edge.src_ldn }}
                </div>
              </button>
            </div>
          </div>

          <!-- Full Attributes -->
          <div v-if="inspected.row" class="space-y-1.5">
            <div class="text-[11px] font-semibold text-slate-300">本节点全部参数</div>
            <dl class="divide-y divide-slate-800/70 rounded-lg border border-slate-800 bg-slate-950/60">
              <div
                v-for="[k, v] in Object.entries(inspected.row)"
                :key="k"
                class="flex flex-col gap-0.5 px-2.5 py-1.5"
              >
                <dt class="text-[10px] text-slate-400">{{ k }}</dt>
                <dd class="break-all font-mono text-[11px] text-slate-100">{{ v ?? '—' }}</dd>
              </div>
            </dl>
          </div>
        </div>
      </aside>
    </template>
  </div>
</template>

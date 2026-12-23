<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Filter,
  RadioTower,
  Search,
  X,
} from 'lucide-vue-next';
import type { ColumnFilterSpec, NeListResult, UiNeListRow } from '@shared/types';
import { useWorkspaceStore } from '@/stores/workspace';
import ColumnFilterPopover from '@/components/common/ColumnFilterPopover.vue';

const workspace = useWorkspaceStore();

const search = ref('');
const page = ref(1);
const pageSize = ref(50);
const sortBy = ref<string>('');
const sortDir = ref<'asc' | 'desc'>('asc');
const columnFilters = ref<Record<string, ColumnFilterSpec>>({});

const activeFilterCol = ref<string | null>(null);
const filterAnchorRect = ref<{ top: number; left: number; width: number; height: number } | null>(
  null
);

const loading = ref(false);
const error = ref<string | null>(null);
const result = ref<NeListResult>({
  items: [],
  dynamicColumns: [],
  columnValues: {},
  total: 0,
  page: 1,
  pageSize: 50,
});

const HIDDEN_NE_COLUMNS = new Set(['扇区对象列表']);
const visibleDynamicColumns = computed(() =>
  result.value.dynamicColumns.filter((col) => !HIDDEN_NE_COLUMNS.has(col))
);

const activeFilterCount = computed(() => Object.keys(columnFilters.value).length);

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function serializePlainFilters(): Record<string, ColumnFilterSpec> | undefined {
  const entries = Object.entries(columnFilters.value);
  if (entries.length === 0) return undefined;
  const out: Record<string, ColumnFilterSpec> = {};
  for (const [col, spec] of entries) {
    out[col] = {
      keyword: spec.keyword ? String(spec.keyword) : undefined,
      values: spec.values ? Array.from(spec.values, String) : undefined,
    };
  }
  return out;
}

async function fetchNeList() {
  if (!workspace.hasData) {
    result.value = {
      items: [],
      dynamicColumns: [],
      columnValues: {},
      total: 0,
      page: 1,
      pageSize: pageSize.value,
    };
    return;
  }
  loading.value = true;
  error.value = null;
  try {
    result.value = await window.bsiApi.queryNeList({
      page: page.value,
      pageSize: pageSize.value,
      search: search.value,
      sortBy: sortBy.value || undefined,
      sortDir: sortBy.value ? sortDir.value : undefined,
      filters: serializePlainFilters(),
    });
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

function toggleSort(col: string) {
  if (sortBy.value !== col) {
    sortBy.value = col;
    sortDir.value = 'asc';
  } else if (sortDir.value === 'asc') {
    sortDir.value = 'desc';
  } else {
    sortBy.value = '';
    sortDir.value = 'asc';
  }
  page.value = 1;
  fetchNeList();
}

function openFilterPopover(col: string, event: MouseEvent) {
  const target = event.currentTarget as HTMLElement | null;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  filterAnchorRect.value = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
  activeFilterCol.value = col;
}

function applyColumnFilter(spec: ColumnFilterSpec | null) {
  if (!activeFilterCol.value) return;
  const next = { ...columnFilters.value };
  if (!spec) {
    delete next[activeFilterCol.value];
  } else {
    next[activeFilterCol.value] = spec;
  }
  columnFilters.value = next;
  page.value = 1;
  fetchNeList();
}

function clearAllFilters() {
  columnFilters.value = {};
  page.value = 1;
  fetchNeList();
}

watch(
  () => workspace.buildSummary?.sessionId,
  () => {
    page.value = 1;
    search.value = '';
    sortBy.value = '';
    sortDir.value = 'asc';
    columnFilters.value = {};
    fetchNeList();
  },
  { immediate: true }
);

watch(search, () => {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    page.value = 1;
    fetchNeList();
  }, 200);
});

watch([page, pageSize], () => {
  fetchNeList();
});

function totalPages(): number {
  return Math.max(1, Math.ceil(result.value.total / pageSize.value));
}

function formatExtValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function isAlertColumn(col: string, val: unknown): 'error' | 'warn' | 'none' {
  // 网元链路状态为「断链」时高亮预警（断链基站的硬件运行状态为断链前快照，需现场核实）
  if (col === '网元链路状态' && String(val ?? '').includes('断链')) {
    return 'warn';
  }
  const num = Number(val);
  if (/(异常|告警|error|alert|超配|冲突)/i.test(col) && Number.isFinite(num) && num > 0) {
    return /(warn|预警)/i.test(col) ? 'warn' : 'error';
  }
  return 'none';
}

function openNe(row: UiNeListRow) {
  const displayName =
    (typeof row.ext['网元名称'] === 'string' && row.ext['网元名称']) ||
    (typeof row.ext['ne_name'] === 'string' && row.ext['ne_name']) ||
    undefined;
  workspace.openNeTab(row.ne_id, displayName);
}
</script>

<template>
  <div class="flex h-full flex-col gap-3 overflow-hidden p-4">
    <!-- Top Search & Info Bar -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-3"
    >
      <div class="flex items-center gap-2.5">
        <div
          class="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-400"
        >
          <RadioTower class="h-4 w-4" />
        </div>
        <h2 class="text-sm font-semibold text-slate-100">网元列表</h2>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="activeFilterCount > 0"
          type="button"
          class="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs text-sky-300 hover:bg-sky-500/25 cursor-pointer"
          @click="clearAllFilters"
        >
          <X class="h-3 w-3" />
          <span>清除筛选 ({{ activeFilterCount }})</span>
        </button>

        <div class="relative">
          <Search
            class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
          />
          <input
            v-model="search"
            type="text"
            placeholder="搜索网元ID、名称、类型、制式..."
            class="w-72 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <span class="rounded-md bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 tabular-nums">
          共 {{ result.total }} 个网元
        </span>
      </div>
    </div>

    <!-- Empty state if no session -->
    <div
      v-if="!workspace.hasData"
      class="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/35 text-xs text-slate-400"
    >
      <p>暂无数据，请先导入并构建。</p>
      <button
        type="button"
        class="mt-3 rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
        @click="workspace.setActiveTab('workbench')"
      >
        前往数据导入
      </button>
    </div>

    <!-- Dynamic Columns Table (without ne_id column, with header sort + filter) -->
    <div
      v-else
      class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70"
    >
      <div class="flex-1 overflow-auto">
        <div v-if="error" class="p-4 text-xs text-rose-400">{{ error }}</div>
        <div
          v-else-if="!loading && result.items.length === 0"
          class="flex h-44 items-center justify-center text-xs text-slate-500"
        >
          未找到符合条件的网元记录
        </div>
        <table v-else class="w-full border-collapse text-left text-xs">
          <thead class="sticky top-0 z-10 bg-slate-950/95 text-[11px] text-slate-400 select-none">
            <tr>
              <th
                v-for="col in visibleDynamicColumns"
                :key="col"
                class="whitespace-nowrap border-b border-r border-slate-800 px-3 py-2.5 font-medium"
              >
                <div class="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer"
                    @click="toggleSort(col)"
                  >
                    <span>{{ col }}</span>
                    <ArrowUp v-if="sortBy === col && sortDir === 'asc'" class="h-3 w-3 text-sky-400" />
                    <ArrowDown v-else-if="sortBy === col && sortDir === 'desc'" class="h-3 w-3 text-sky-400" />
                    <ArrowUpDown v-else class="h-3 w-3 opacity-35" />
                  </button>
                  <button
                    type="button"
                    class="rounded p-0.5 transition-colors cursor-pointer"
                    :class="
                      columnFilters[col]
                        ? 'bg-sky-500/20 text-sky-400'
                        : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'
                    "
                    :title="`筛选 ${col}`"
                    @click.stop="openFilterPopover(col, $event)"
                  >
                    <Filter class="h-3 w-3" />
                  </button>
                </div>
              </th>
              <th class="whitespace-nowrap border-b border-slate-800 px-3.5 py-2.5 text-right font-medium">
                操作
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/70">
            <tr
              v-for="row in result.items"
              :key="row.ne_id"
              class="group cursor-pointer transition-colors hover:bg-sky-500/10"
              @click="openNe(row)"
            >
              <td
                v-for="(col, cIdx) in visibleDynamicColumns"
                :key="col"
                class="max-w-xs truncate border-r border-slate-800/60 px-3.5 py-2.5 tabular-nums"
                :class="
                  cIdx === 0 || col === '网元ID'
                    ? 'font-mono font-semibold text-sky-300'
                    : 'text-slate-200'
                "
                :title="formatExtValue(row.ext[col])"
              >
                <span
                  v-if="isAlertColumn(col, row.ext[col]) === 'error'"
                  class="inline-flex items-center rounded bg-rose-500/20 border border-rose-500/40 px-1.5 py-0.5 text-[11px] font-semibold text-rose-300"
                >
                  {{ formatExtValue(row.ext[col]) }}
                </span>
                <span
                  v-else-if="isAlertColumn(col, row.ext[col]) === 'warn'"
                  class="inline-flex items-center rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300"
                >
                  {{ formatExtValue(row.ext[col]) }}
                </span>
                <span v-else>{{ formatExtValue(row.ext[col]) }}</span>
              </td>
              <td class="whitespace-nowrap px-3.5 py-2.5 text-right">
                <button
                  type="button"
                  class="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                  @click.stop="openNe(row)"
                >
                  <span>打开拓扑</span>
                  <ExternalLink class="h-3 w-3" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pagination -->
      <div
        class="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-4 py-2 text-[11px] text-slate-400"
      >
        <div class="flex items-center gap-2">
          <span>每页</span>
          <select
            v-model.number="pageSize"
            class="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
          >
            <option :value="20">20</option>
            <option :value="50">50</option>
            <option :value="100">100</option>
          </select>
          <span class="tabular-nums">第 {{ page }} / {{ totalPages() }} 页</span>
        </div>
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="rounded border border-slate-700 bg-slate-800 p-1 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
            :disabled="page <= 1"
            @click="page--"
          >
            <ChevronLeft class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="rounded border border-slate-700 bg-slate-800 p-1 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
            :disabled="page >= totalPages()"
            @click="page++"
          >
            <ChevronRight class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>

    <!-- Column Header Filter Popover -->
    <ColumnFilterPopover
      :open="activeFilterCol !== null"
      :column="activeFilterCol || ''"
      :anchor-rect="filterAnchorRect"
      :available-values="activeFilterCol ? (result.columnValues?.[activeFilterCol] ?? []) : []"
      :model-value="activeFilterCol ? columnFilters[activeFilterCol] : undefined"
      @close="activeFilterCol = null"
      @apply="applyColumnFilter"
    />
  </div>
</template>

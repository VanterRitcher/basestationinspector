<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Download, ExternalLink, Search } from 'lucide-vue-next';
import type { PagedTableResult, ResultDatasetMeta } from '@shared/types';

const props = defineProps<{
  dataset: ResultDatasetMeta;
}>();

const emit = defineEmits<{
  (e: 'export-single', datasetId: string): void;
  (e: 'open-ne', payload: { neId: string; row: Record<string, unknown> }): void;
}>();

const search = ref('');
const page = ref(1);
const pageSize = ref(50);
const loading = ref(false);
const error = ref<string | null>(null);
const result = ref<PagedTableResult>({
  columns: [],
  rows: [],
  total: 0,
  page: 1,
  pageSize: 50,
});

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

async function fetchPage() {
  loading.value = true;
  error.value = null;
  try {
    result.value = await window.bsiApi.queryDataset({
      tableName: props.dataset.tableName,
      page: page.value,
      pageSize: pageSize.value,
      search: search.value,
    });
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.dataset.tableName,
  () => {
    page.value = 1;
    search.value = '';
    fetchPage();
  },
  { immediate: true }
);

watch(search, () => {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    page.value = 1;
    fetchPage();
  }, 220);
});

watch([page, pageSize], () => {
  fetchPage();
});

function totalPages(): number {
  return Math.max(1, Math.ceil(result.value.total / pageSize.value));
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function extractNeIdFromRow(row: Record<string, unknown>): string | null {
  const directKeys = ['网元键(子网-网元ID)', 'ne_id', 'NE_ID'];
  for (const k of directKeys) {
    const val = String(row[k] ?? '').trim();
    if (val) return val;
  }
  const subnet = String(row['子网'] ?? row['subnet_id'] ?? '').trim();
  const meid = String(row['网元ID'] ?? row['meid'] ?? '').trim();
  if (subnet && meid) return `${subnet}-${meid}`;
  if (meid) return meid;

  const multi = String(row['涉及网元'] ?? '').trim();
  if (multi) {
    const first = multi.split(/[,;，；]/)[0]?.trim();
    if (first) return first;
  }
  return null;
}

const hasNavigableNe = computed(() =>
  result.value.rows.some((r) => extractNeIdFromRow(r) !== null)
);

function handleRowClick(row: Record<string, unknown>) {
  const neId = extractNeIdFromRow(row);
  if (neId) {
    emit('open-ne', { neId, row });
  }
}

function isHighlightRow(row: Record<string, unknown>): 'error' | 'warn' | 'normal' {
  if (props.dataset.kind === 'check') {
    if (props.dataset.level === 'ERROR') return 'error';
    if (props.dataset.level === 'WARN') return 'warn';
  }
  for (const [k, v] of Object.entries(row)) {
    const str = String(v ?? '');
    if (/(超配|异常|ERROR|未匹配|孤立)/i.test(str)) return 'error';
    if (/(WARN|预警)/i.test(str)) return 'warn';
    if (k.includes('ratio') || k.includes('占用率')) {
      const n = parseFloat(str.replace('%', ''));
      if (Number.isFinite(n) && (str.includes('%') ? n > 100 : n > 1)) return 'error';
    }
  }
  return 'normal';
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden rounded-lg border border-slate-800 bg-slate-900/70">
    <!-- Toolbar -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3.5 py-2.5"
    >
      <div class="flex items-center gap-2">
        <span
          v-if="dataset.kind === 'check'"
          class="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
          :class="
            dataset.level === 'ERROR'
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
              : dataset.level === 'WARN'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
          "
        >
          {{ dataset.level }}
        </span>
        <span
          v-else
          class="rounded bg-indigo-500/20 border border-indigo-500/40 px-1.5 py-0.5 text-[10px] font-bold text-indigo-300"
        >
          VIEW
        </span>
        <h3 class="text-xs font-semibold text-slate-100">{{ dataset.title }}</h3>
        <span class="text-[11px] text-slate-400 tabular-nums">
          (共 {{ result.total }} 条记录)
        </span>
      </div>

      <div class="flex items-center gap-2">
        <div class="relative">
          <Search
            class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
          />
          <input
            v-model="search"
            type="text"
            placeholder="全文筛选关键词..."
            class="w-56 rounded-md border border-slate-700 bg-slate-950 py-1 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
          @click="emit('export-single', dataset.id)"
        >
          <Download class="h-3.5 w-3.5 text-emerald-400" />
          <span>导出当前表</span>
        </button>
      </div>
    </div>

    <!-- Table Container -->
    <div class="flex-1 overflow-auto">
      <div v-if="error" class="p-4 text-xs text-rose-400">{{ error }}</div>
      <div
        v-else-if="!loading && result.rows.length === 0"
        class="flex h-40 flex-col items-center justify-center text-xs text-slate-500"
      >
        <span v-if="dataset.kind === 'check' && !search" class="text-emerald-400">
          ✓ 该项静态核查未发现异常记录
        </span>
        <span v-else>暂无匹配数据</span>
      </div>
      <table v-else class="w-full border-collapse text-left text-xs">
        <thead class="sticky top-0 z-10 bg-slate-950/95 text-[11px] text-slate-400">
          <tr>
            <th
              class="w-10 border-b border-r border-slate-800 px-2.5 py-2 text-center font-medium"
            >
              #
            </th>
            <th
              v-for="col in result.columns"
              :key="col"
              class="whitespace-nowrap border-b border-r border-slate-800 px-3 py-2 font-medium"
            >
              {{ col }}
            </th>
            <th
              v-if="hasNavigableNe"
              class="whitespace-nowrap border-b border-slate-800 px-3 py-2 text-right font-medium"
            >
              拓扑定位
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800/70">
          <tr
            v-for="(row, rIdx) in result.rows"
            :key="rIdx"
            class="transition-colors"
            :class="[
              extractNeIdFromRow(row) ? 'cursor-pointer' : '',
              isHighlightRow(row) === 'error'
                ? 'bg-rose-500/8 hover:bg-rose-500/18 text-rose-100'
                : isHighlightRow(row) === 'warn'
                  ? 'bg-amber-500/8 hover:bg-amber-500/18 text-amber-100'
                  : 'hover:bg-sky-500/10 text-slate-200',
            ]"
            @click="handleRowClick(row)"
          >
            <td
              class="border-r border-slate-800/60 px-2.5 py-1.5 text-center text-[11px] text-slate-500 tabular-nums"
            >
              {{ (page - 1) * pageSize + rIdx + 1 }}
            </td>
            <td
              v-for="col in result.columns"
              :key="col"
              class="max-w-xs truncate border-r border-slate-800/60 px-3 py-1.5 tabular-nums"
              :title="formatCell(row[col])"
            >
              {{ formatCell(row[col]) }}
            </td>
            <td
              v-if="hasNavigableNe"
              class="whitespace-nowrap px-3 py-1.5 text-right"
            >
              <button
                v-if="extractNeIdFromRow(row)"
                type="button"
                class="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                @click.stop="handleRowClick(row)"
              >
                <span>查看拓扑</span>
                <ExternalLink class="h-3 w-3" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Pagination -->
    <div
      class="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-3.5 py-1.5 text-[11px] text-slate-400"
    >
      <div class="flex items-center gap-2">
        <span>每页显示</span>
        <select
          v-model.number="pageSize"
          class="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
        >
          <option :value="50">50</option>
          <option :value="100">100</option>
          <option :value="200">200</option>
        </select>
        <span class="tabular-nums">
          第 {{ page }} / {{ totalPages() }} 页（总计 {{ result.total }} 条）
        </span>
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
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Play,
  X,
} from 'lucide-vue-next';
import type { ConfirmedSourceMapping, PreflightResult, SheetCandidate } from '@shared/types';

const props = defineProps<{
  open: boolean;
  preflight: PreflightResult | null;
  busy: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', mappings: ConfirmedSourceMapping[]): void;
}>();

interface EditableRow {
  table: string;
  candidateId: string; // '' means unmapped
  candidateIds: string[]; // supports multi-file same-sheet merge
  headerRowIndex: number;
}

const formRows = reactive<Record<string, EditableRow>>({});

watch(
  () => props.preflight,
  (pf) => {
    for (const k of Object.keys(formRows)) delete formRows[k];
    if (!pf) return;
    for (const m of pf.mappings) {
      formRows[m.directive.table] = {
        table: m.directive.table,
        candidateId: m.matchedCandidateId ?? '',
        candidateIds:
          m.matchedCandidateIds && m.matchedCandidateIds.length > 0
            ? [...m.matchedCandidateIds]
            : m.matchedCandidateId
              ? [m.matchedCandidateId]
              : [],
        headerRowIndex: m.headerRowIndex,
      };
    }
  },
  { immediate: true }
);

const ignoredSheetCount = computed(() => {
  if (!props.preflight) return 0;
  const usedIds = new Set<string>();
  for (const row of Object.values(formRows)) {
    for (const cid of row.candidateIds) usedIds.add(cid);
  }
  return Math.max(0, props.preflight.candidates.length - usedIds.size);
});

const candidateMap = computed(() => {
  const map = new Map<string, SheetCandidate>();
  for (const c of props.preflight?.candidates ?? []) {
    map.set(c.id, c);
  }
  return map;
});

function getCandidate(table: string): SheetCandidate | null {
  const row = formRows[table];
  if (!row || !row.candidateId) return null;
  return candidateMap.value.get(row.candidateId) ?? null;
}

function getPreviewHeaders(table: string): string[] {
  const cand = getCandidate(table);
  const row = formRows[table];
  if (!cand || !row) return [];
  const raw = cand.previewRows[row.headerRowIndex] ?? cand.headers;
  return raw.map((s) => s.trim()).filter(Boolean);
}

function getMissingCols(table: string, mustCols: string[]): string[] {
  const cand = getCandidate(table);
  if (!cand) return mustCols;
  const headerSet = new Set(getPreviewHeaders(table));
  return mustCols.filter((col) => !headerSet.has(col));
}

function onCandidateChange(table: string, newCandidateId: string) {
  const row = formRows[table];
  if (!row) return;
  row.candidateId = newCandidateId;
  row.candidateIds = newCandidateId ? [newCandidateId] : [];
  const cand = candidateMap.value.get(newCandidateId);
  if (cand) {
    row.headerRowIndex = cand.headerRowIndex;
  }
}

const canConfirm = computed(() => {
  if (!props.preflight) return false;
  for (const m of props.preflight.mappings) {
    const row = formRows[m.directive.table];
    if (!m.directive.optional && (!row || !row.candidateId)) {
      return false;
    }
  }
  return true;
});

function handleConfirm() {
  if (!props.preflight || !canConfirm.value) return;
  const confirmed: ConfirmedSourceMapping[] = props.preflight.mappings.map((m) => {
    const row = formRows[m.directive.table];
    const ids = row?.candidateIds?.length
      ? Array.from(row.candidateIds, (id) => String(id))
      : row?.candidateId
        ? [String(row.candidateId)]
        : [];
    return {
      table: String(m.directive.table),
      candidateId: ids[0] ?? null,
      candidateIds: ids,
      headerRowIndex: Number(row?.headerRowIndex ?? 0),
    };
  });
  emit('confirm', confirmed);
}
</script>

<template>
  <div
    v-if="open && preflight"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4"
  >
    <div
      class="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
    >
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
        <div>
          <h2 class="text-sm font-semibold text-slate-100">
            数据源映射预检确认 · {{ preflight.template.templateName }}
          </h2>
          <p class="mt-0.5 text-xs text-slate-400">
            已解析 {{ preflight.template.sources.length }} 张所需工作表声明、{{
              preflight.template.checksCount
            }}
            条核查规则、{{ preflight.template.viewsCount }} 个统计视图；扫描到
            {{ preflight.candidates.length }} 个工作表候选
            <span v-if="ignoredSheetCount > 0" class="text-sky-300">
              （已自动忽略 {{ ignoredSheetCount }} 个模板无需处理的无关工作表）
            </span>
          </p>
        </div>
        <button
          type="button"
          class="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto p-5 space-y-3">
        <div
          v-for="m in preflight.mappings"
          :key="m.directive.table"
          class="rounded-lg border bg-slate-950/70 p-3.5"
          :class="
            !formRows[m.directive.table]?.candidateId && !m.directive.optional
              ? 'border-rose-500/60'
              : getMissingCols(m.directive.table, m.directive.mustCols).length > 0 &&
                  formRows[m.directive.table]?.candidateId
                ? 'border-amber-500/50'
                : 'border-slate-800'
          "
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <!-- Left: Directive info -->
            <div class="min-w-56 flex-1">
              <div class="flex items-center gap-2">
                <code class="rounded bg-slate-800 px-2 py-0.5 text-xs font-semibold text-sky-300">
                  {{ m.directive.table }}
                </code>
                <span
                  v-if="m.directive.optional"
                  class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                >
                  可选表
                </span>
                <span
                  v-else
                  class="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300"
                >
                  必需表
                </span>

                <!-- Status pill -->
                <span
                  v-if="
                    formRows[m.directive.table]?.candidateId &&
                    getMissingCols(m.directive.table, m.directive.mustCols).length === 0
                  "
                  class="inline-flex items-center gap-1 text-[11px] text-emerald-400"
                >
                  <CheckCircle2 class="h-3.5 w-3.5" />
                  <span>匹配完整</span>
                </span>
                <span
                  v-else-if="formRows[m.directive.table]?.candidateId"
                  class="inline-flex items-center gap-1 text-[11px] text-amber-400"
                >
                  <AlertTriangle class="h-3.5 w-3.5" />
                  <span>
                    缺列：{{ getMissingCols(m.directive.table, m.directive.mustCols).join('、') }}
                  </span>
                </span>
                <span
                  v-else-if="m.directive.optional"
                  class="inline-flex items-center gap-1 text-[11px] text-slate-400"
                >
                  <Info class="h-3.5 w-3.5" />
                  <span>未导入，将自动建 0 行空壳表</span>
                </span>
                <span v-else class="inline-flex items-center gap-1 text-[11px] text-rose-400">
                  <AlertTriangle class="h-3.5 w-3.5" />
                  <span>必须指定数据文件</span>
                </span>
              </div>

              <div class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                <span v-if="m.directive.sheet">
                  工作表索引:
                  <code class="rounded bg-indigo-500/15 px-1.5 py-0.2 text-indigo-300">
                    {{ m.directive.sheet }}
                  </code>
                </span>
                <span v-else-if="m.directive.sheetRegex">
                  工作表正则: <code class="text-indigo-300">{{ m.directive.sheetRegex }}</code>
                </span>
                <span v-else-if="m.directive.fileRegex">
                  正则: <code class="text-slate-300">{{ m.directive.fileRegex }}</code>
                </span>
                <span
                  v-if="(formRows[m.directive.table]?.candidateIds.length ?? 0) > 1"
                  class="rounded bg-emerald-500/15 px-1.5 py-0.2 text-emerald-300 font-medium"
                >
                  已自动合并 {{ formRows[m.directive.table].candidateIds.length }} 个同名工作表
                </span>
                <span v-if="m.directive.mustCols.length > 0">
                  必需列: <span class="text-slate-300">{{ m.directive.mustCols.join(', ') }}</span>
                </span>
              </div>
            </div>

            <!-- Right: File/Sheet selector + Header Row selector -->
            <div class="flex flex-wrap items-center gap-2">
              <div class="flex items-center gap-1.5">
                <FileSpreadsheet class="h-4 w-4 text-slate-400 shrink-0" />
                <select
                  :value="formRows[m.directive.table]?.candidateId ?? ''"
                  class="w-72 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  @change="
                    onCandidateChange(
                      m.directive.table,
                      ($event.target as HTMLSelectElement).value
                    )
                  "
                >
                  <option value="">
                    {{
                      m.directive.optional
                        ? '（不导入 — 按 fallback_cols 生成空壳表）'
                        : '-- 请选择对应的文件 / Sheet --'
                    }}
                  </option>
                  <option v-for="c in preflight.candidates" :key="c.id" :value="c.id">
                    {{ c.displayName }} ({{ c.encoding }} · ~{{ c.estimatedRowCount }}行)
                  </option>
                </select>
              </div>

              <div v-if="getCandidate(m.directive.table)" class="flex items-center gap-1.5">
                <span class="text-[11px] text-slate-400">表头行:</span>
                <select
                  v-model.number="formRows[m.directive.table].headerRowIndex"
                  class="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                >
                  <option
                    v-for="(_, rIdx) in getCandidate(m.directive.table)!.previewRows"
                    :key="rIdx"
                    :value="rIdx"
                  >
                    第 {{ rIdx + 1 }} 行
                  </option>
                </select>
              </div>
            </div>
          </div>

          <!-- Detected Headers Preview -->
          <div
            v-if="getCandidate(m.directive.table)"
            class="mt-2.5 rounded border border-slate-800/80 bg-slate-900/70 px-2.5 py-2"
          >
            <div class="mb-1 flex items-center justify-between text-[10px] text-slate-400">
              <span>
                检测到表头字段（第 {{ formRows[m.directive.table].headerRowIndex + 1 }} 行 · 自动注入
                <code>_source_file</code>, <code>_row_num</code>）
              </span>
              <span>{{ getCandidate(m.directive.table)!.encoding }}</span>
            </div>
            <div class="flex flex-wrap gap-1">
              <span
                v-for="(h, idx) in getPreviewHeaders(m.directive.table)"
                :key="idx"
                class="rounded px-1.5 py-0.5 text-[11px]"
                :class="
                  m.directive.mustCols.includes(h)
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-slate-800 text-slate-300'
                "
              >
                {{ h }}
              </span>
            </div>
          </div>
          <div
            v-else-if="m.directive.optional && m.directive.fallbackCols.length > 0"
            class="mt-2 rounded border border-slate-800/80 bg-slate-900/40 px-2.5 py-1.5 text-[11px] text-slate-400"
          >
            空壳表字段 (fallback_cols):
            <span class="text-slate-300">{{ m.directive.fallbackCols.join(', ') }}</span>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="flex items-center justify-between border-t border-slate-800 bg-slate-900 px-5 py-3">
        <div class="text-xs text-slate-400">
          构建过程在隔离的 <code>utilityProcess</code> 内存 DuckDB (<code>:memory:</code>)
          中执行，不会写入任何本地数据库文件。
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
            :class="
              canConfirm && !busy
                ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                : 'bg-slate-700 text-slate-400 cursor-not-allowed'
            "
            :disabled="!canConfirm || busy"
            @click="handleConfirm"
          >
            <Play class="h-3.5 w-3.5" />
            <span>{{ busy ? '构建中...' : '开始构建内存库并核查' }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

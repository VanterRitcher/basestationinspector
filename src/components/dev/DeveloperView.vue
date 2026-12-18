<script setup lang="ts">
import { computed, ref } from 'vue';
import { Code2, Cpu, Database, FileCode2, Terminal, Wrench } from 'lucide-vue-next';
import { useWorkspaceStore } from '@/stores/workspace';

const workspace = useWorkspaceStore();

const loadedTables = computed(() => workspace.buildSummary?.loadedTables ?? []);
const checks = computed(() => workspace.buildSummary?.checks ?? []);
const views = computed(() => workspace.buildSummary?.views ?? []);
const caps = computed(() => workspace.capabilities);
const compiledRules = computed(() => workspace.buildSummary?.compiledRules ?? []);
const expandedRuleId = ref<string | null>(null);
</script>

<template>
  <div class="flex h-full flex-col gap-4 overflow-y-auto p-5">
    <!-- Header -->
    <div
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/8 px-4 py-3"
    >
      <div class="flex items-center gap-2.5">
        <div
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-300"
        >
          <Terminal class="h-4 w-4" />
        </div>
        <div>
          <h2 class="text-sm font-semibold text-amber-200">开发者模式 (Developer Mode)</h2>
          <p class="text-[11px] text-amber-300/75">
            内部诊断与扩展预留工作台 · 快捷键 Ctrl+Shift+Alt+D 或连击左上角图标 5 次进入
          </p>
        </div>
      </div>

      <span class="rounded bg-slate-900/90 border border-slate-700 px-2.5 py-1 font-mono text-[11px] text-slate-300">
        Worker PID: {{ workspace.sessionStatus.workerPid ?? 'idle' }}
      </span>
    </div>

    <!-- Runtime Diagnostics Grid -->
    <div class="grid grid-cols-1 gap-3 lg:grid-cols-3">
      <div class="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Cpu class="h-4 w-4 text-sky-400" />
          <span>会话与引擎状态</span>
        </div>
        <dl class="mt-3 space-y-2 text-xs">
          <div class="flex justify-between gap-2">
            <dt class="text-slate-400">Session ID</dt>
            <dd class="truncate font-mono text-[11px] text-slate-200">
              {{ workspace.sessionStatus.sessionId || '—' }}
            </dd>
          </div>
          <div class="flex justify-between gap-2">
            <dt class="text-slate-400">当前模板</dt>
            <dd class="truncate text-sky-300">
              {{ workspace.buildSummary?.templateName || '未加载' }}
            </dd>
          </div>
          <div class="flex justify-between gap-2">
            <dt class="text-slate-400">构建耗时</dt>
            <dd class="font-mono text-emerald-300 tabular-nums">
              {{ workspace.buildSummary ? `${workspace.buildSummary.durationMs} ms` : '—' }}
            </dd>
          </div>
          <div class="flex justify-between gap-2">
            <dt class="text-slate-400">网元数量</dt>
            <dd class="font-mono text-slate-200 tabular-nums">
              {{ workspace.buildSummary?.neCount ?? 0 }}
            </dd>
          </div>
          <div v-if="caps" class="flex justify-between gap-2 pt-1 border-t border-slate-800/80">
            <dt class="text-slate-400">模式 / 平台</dt>
            <dd class="font-mono text-[11px] text-teal-300">
              {{ caps.mode }} · {{ caps.activePlatforms.join('+') || '—' }}
            </dd>
          </div>
          <div v-if="caps" class="flex justify-between gap-2">
            <dt class="text-slate-400">能力开关</dt>
            <dd class="font-mono text-[10px] text-slate-300">
              MO:{{ caps.discoveredMoCount }} · Topo:{{ caps.hasTopology ? 'Y' : 'N' }} · 悬空:{{ caps.danglingRefCount }}
            </dd>
          </div>
        </dl>
      </div>

      <div class="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Database class="h-4 w-4 text-emerald-400" />
          <span>已加载源表 ({{ loadedTables.length }})</span>
        </div>
        <div v-if="loadedTables.length === 0" class="mt-3 text-xs text-slate-500">
          暂无已入库源表
        </div>
        <ul v-else class="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto text-[11px]">
          <li
            v-for="t in loadedTables"
            :key="t.table"
            class="flex items-center justify-between gap-2 rounded bg-slate-950/70 px-2.5 py-1.5"
          >
            <code class="truncate text-sky-300">{{ t.table }}</code>
            <span class="shrink-0 font-mono text-slate-400 tabular-nums">
              {{ t.isFallbackEmpty ? '空壳 (0行)' : `${t.rowCount} 行` }}
            </span>
          </li>
        </ul>
      </div>

      <div class="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Code2 class="h-4 w-4 text-indigo-400" />
          <span>已物化核查 / 报表 ({{ checks.length + views.length }})</span>
        </div>
        <div v-if="checks.length + views.length === 0" class="mt-3 text-xs text-slate-500">
          暂无物化数据集
        </div>
        <ul v-else class="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto text-[11px]">
          <li
            v-for="ds in [...checks, ...views]"
            :key="ds.id"
            class="flex items-center justify-between gap-2 rounded bg-slate-950/70 px-2.5 py-1.5"
          >
            <span class="truncate text-slate-200">{{ ds.title }}</span>
            <code class="shrink-0 text-[10px] text-slate-400 tabular-nums">
              {{ ds.tableName }} ({{ ds.rowCount }})
            </code>
          </li>
        </ul>
      </div>
    </div>

    <!-- Compiled YAML Rules Diagnostics (Stage 2 Rule Pack) -->
    <div
      v-if="compiledRules.length > 0"
      class="rounded-xl border border-indigo-500/30 bg-slate-900/75 p-4"
    >
      <div class="flex items-center justify-between gap-2 text-xs font-semibold text-indigo-200">
        <div class="flex items-center gap-1.5">
          <FileCode2 class="h-4 w-4 text-indigo-400" />
          <span>YAML 规则编译与执行诊断 ({{ compiledRules.length }})</span>
        </div>
        <span class="text-[11px] font-normal text-slate-400">
          点击已执行规则可展开查看编译后的 DuckDB SQL
        </span>
      </div>
      <div class="mt-3 space-y-1.5">
        <div
          v-for="r in compiledRules"
          :key="r.id"
          class="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                :class="
                  r.status === 'EXECUTED'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/20 text-amber-300'
                "
              >
                {{ r.status === 'EXECUTED' ? '已执行' : '已跳过' }}
              </span>
              <code class="text-[11px] text-sky-300">{{ r.id }}</code>
              <span class="truncate text-slate-200">{{ r.title }}</span>
              <span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {{ r.type }}
              </span>
            </div>
            <div class="flex items-center gap-2 text-[11px]">
              <span v-if="r.status === 'EXECUTED'" class="font-mono text-slate-300 tabular-nums">
                命中 {{ r.rowCount }} 条
              </span>
              <span v-else class="text-amber-300/90">{{ r.skipReason }}</span>
              <button
                v-if="r.compiledSql"
                type="button"
                class="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 cursor-pointer"
                @click="expandedRuleId = expandedRuleId === r.id ? null : r.id"
              >
                {{ expandedRuleId === r.id ? '收起 SQL' : '查看 SQL' }}
              </button>
            </div>
          </div>
          <pre
            v-if="expandedRuleId === r.id && r.compiledSql"
            class="mt-2 overflow-x-auto rounded border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-emerald-200 whitespace-pre-wrap"
          >{{ r.compiledSql }}</pre>
        </div>
      </div>
    </div>

    <!-- Reserved Extension Modules Area -->
    <div class="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-5">
      <div class="flex items-center gap-2 text-xs font-semibold text-slate-300">
        <Wrench class="h-4 w-4 text-amber-400" />
        <span>预留开发者扩展模块插槽</span>
      </div>
      <div class="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3 text-xs text-slate-400">
        <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
          <div class="font-medium text-slate-200">SQL 调试控制台（预留）</div>
          <p class="mt-1 text-[11px] text-slate-500">用于后续直接对当前会话表执行只读 SQL 调试与计划分析。</p>
        </div>
        <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
          <div class="font-medium text-slate-200">模板语法与契约校验（预留）</div>
          <p class="mt-1 text-[11px] text-slate-500">用于后续校验自定义 `.sql` 模板指令及 6 张契约视图字段完整性。</p>
        </div>
        <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
          <div class="font-medium text-slate-200">布局与渲染调试参数（预留）</div>
          <p class="mt-1 text-[11px] text-slate-500">用于后续调整拓扑节点间距、导出调试快照与性能统计。</p>
        </div>
      </div>
    </div>
  </div>
</template>

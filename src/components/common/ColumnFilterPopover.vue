<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Check, Search, X } from 'lucide-vue-next';
import type { ColumnFilterSpec } from '@shared/types';

const props = defineProps<{
  open: boolean;
  column: string;
  anchorRect: { top: number; left: number; width: number; height: number } | null;
  availableValues: string[];
  modelValue?: ColumnFilterSpec;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'apply', spec: ColumnFilterSpec | null): void;
}>();

const keyword = ref('');
const selectedValues = ref<Set<string>>(new Set());
const valueSearch = ref('');

watch(
  () => [props.open, props.column, props.modelValue],
  () => {
    if (!props.open) return;
    keyword.value = props.modelValue?.keyword ?? '';
    selectedValues.value = new Set(props.modelValue?.values ?? []);
    valueSearch.value = '';
  },
  { immediate: true }
);

const filteredOptions = computed(() => {
  const q = valueSearch.value.trim().toLowerCase();
  if (!q) return props.availableValues;
  return props.availableValues.filter((v) => (v || '(空)').toLowerCase().includes(q));
});

const popoverStyle = computed(() => {
  if (!props.anchorRect) return {};
  const width = 264;
  const maxLeft = Math.max(8, window.innerWidth - width - 12);
  const left = Math.min(maxLeft, Math.max(8, props.anchorRect.left));
  const top = Math.min(window.innerHeight - 320, props.anchorRect.top + props.anchorRect.height + 4);
  return {
    top: `${Math.max(8, top)}px`,
    left: `${left}px`,
    width: `${width}px`,
  };
});

function toggleValue(val: string) {
  const next = new Set(selectedValues.value);
  if (next.has(val)) next.delete(val);
  else next.add(val);
  selectedValues.value = next;
}

function selectAllVisible() {
  const next = new Set(selectedValues.value);
  for (const v of filteredOptions.value) next.add(v);
  selectedValues.value = next;
}

function clearSelection() {
  selectedValues.value = new Set();
  keyword.value = '';
}

function handleApply() {
  const kw = keyword.value.trim();
  const vals = Array.from(selectedValues.value);
  if (!kw && vals.length === 0) {
    emit('apply', null);
  } else {
    emit('apply', {
      keyword: kw || undefined,
      values: vals.length > 0 ? vals : undefined,
    });
  }
  emit('close');
}

function handleReset() {
  clearSelection();
  emit('apply', null);
  emit('close');
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) {
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50" @click="emit('close')">
      <div
        class="fixed z-50 flex flex-col overflow-hidden rounded-lg border border-slate-700 bg-slate-900 text-xs text-slate-100 shadow-2xl"
        :style="popoverStyle"
        @click.stop
      >
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-slate-800 px-3 py-2">
          <span class="truncate font-semibold text-sky-300" :title="column">
            筛选 · {{ column }}
          </span>
          <button
            type="button"
            class="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            @click="emit('close')"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <!-- Keyword Contains Filter -->
        <div class="border-b border-slate-800/80 p-2.5 space-y-2">
          <div class="relative">
            <Search
              class="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500"
            />
            <input
              v-model="keyword"
              type="text"
              placeholder="包含关键词（回车应用）..."
              class="w-full rounded border border-slate-700 bg-slate-950 py-1 pl-7 pr-2 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              @keyup.enter="handleApply"
            />
          </div>

          <div v-if="availableValues.length > 8" class="relative">
            <input
              v-model="valueSearch"
              type="text"
              placeholder="查找下方枚举值..."
              class="w-full rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <!-- Distinct Value Multi-Select -->
        <div class="flex items-center justify-between bg-slate-950/40 px-2.5 py-1 text-[10px] text-slate-400">
          <span>勾选精确值 ({{ selectedValues.size }})</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="text-sky-400 hover:text-sky-300 cursor-pointer"
              @click="selectAllVisible"
            >
              全选
            </button>
            <button
              type="button"
              class="text-slate-400 hover:text-slate-200 cursor-pointer"
              @click="clearSelection"
            >
              清空
            </button>
          </div>
        </div>

        <div class="max-h-48 overflow-y-auto p-1.5 space-y-0.5">
          <button
            v-for="val in filteredOptions"
            :key="val"
            type="button"
            class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] transition-colors cursor-pointer"
            :class="
              selectedValues.has(val)
                ? 'bg-sky-500/15 text-sky-200'
                : 'text-slate-300 hover:bg-slate-800'
            "
            @click="toggleValue(val)"
          >
            <span
              class="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border"
              :class="
                selectedValues.has(val)
                  ? 'border-sky-400 bg-sky-500 text-slate-950'
                  : 'border-slate-600 bg-slate-950'
              "
            >
              <Check v-if="selectedValues.has(val)" class="h-2.5 w-2.5 stroke-[3]" />
            </span>
            <span class="truncate" :title="val || '(空)'">{{ val || '(空)' }}</span>
          </button>
          <div
            v-if="filteredOptions.length === 0"
            class="py-4 text-center text-[11px] text-slate-500"
          >
            无匹配选项
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-2.5 py-2">
          <button
            type="button"
            class="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-700 cursor-pointer"
            @click="handleReset"
          >
            重置
          </button>
          <button
            type="button"
            class="rounded bg-sky-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
            @click="handleApply"
          >
            应用筛选
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

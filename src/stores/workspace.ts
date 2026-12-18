import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type {
  BuildSummary,
  ConfirmedSourceMapping,
  PreflightResult,
  SessionStatus,
} from '@shared/types';
import { useTopologyStore } from './topology';

export interface WorkspaceTab {
  id: string;
  kind: 'workbench' | 'ne-list' | 'mo-browser' | 'ne-detail' | 'developer';
  title: string;
  closable: boolean;
  neId?: string;
}

export const useWorkspaceStore = defineStore('workspace', () => {
  const tabs = ref<WorkspaceTab[]>([
    { id: 'workbench', kind: 'workbench', title: '数据导入与核查', closable: false },
    { id: 'ne-list', kind: 'ne-list', title: '网元列表', closable: false },
    { id: 'mo-browser', kind: 'mo-browser', title: 'MO 树浏览', closable: false },
  ]);
  const activeTabId = ref<string>('workbench');
  const moBrowserNeFilter = ref<string>('');

  const sqlPath = ref<string | null>(null);
  const dataFilePaths = ref<string[]>([]);

  const preflightResult = ref<PreflightResult | null>(null);
  const preflightModalOpen = ref(false);

  const buildSummary = ref<BuildSummary | null>(null);
  const sessionStatus = ref<SessionStatus>({
    hasSession: false,
    workerPid: null,
    memoryOnly: true,
    sessionId: null,
  });

  const isBusy = ref(false);
  const busyText = ref('');
  const errorMessage = ref<string | null>(null);
  const toastMessage = ref<string | null>(null);

  const hasData = computed(() => buildSummary.value !== null);
  const capabilities = computed(() => buildSummary.value?.capabilities ?? null);
  const isRulePackSelected = computed(() => {
    if (!sqlPath.value) return false;
    const lower = sqlPath.value.toLowerCase();
    return lower.endsWith('.yaml') || lower.endsWith('.yml') || !lower.endsWith('.sql');
  });
  const totalCheckIssues = computed(() =>
    (buildSummary.value?.checks ?? []).reduce((sum, c) => sum + c.rowCount, 0)
  );
  const errorCheckCount = computed(() =>
    (buildSummary.value?.checks ?? [])
      .filter((c) => c.level === 'ERROR')
      .reduce((sum, c) => sum + c.rowCount, 0)
  );

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function showToast(msg: string) {
    toastMessage.value = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMessage.value = null;
    }, 4000);
  }

  function clearError() {
    errorMessage.value = null;
  }

  function addDataFiles(paths: string[]) {
    const existing = new Set(dataFilePaths.value);
    for (const p of paths) {
      if (p && !existing.has(p)) {
        existing.add(p);
      }
    }
    dataFilePaths.value = Array.from(existing);
  }

  function removeDataFile(filePath: string) {
    dataFilePaths.value = dataFilePaths.value.filter((p) => p !== filePath);
  }

  function setSqlPath(path: string | null) {
    sqlPath.value = path;
  }

  async function refreshSessionStatus() {
    try {
      sessionStatus.value = await window.bsiApi.getSessionStatus();
    } catch {
      // ignore
    }
  }

  async function runPreflight() {
    clearError();
    if (!sqlPath.value) {
      errorMessage.value = '请先导入一个 .sql 模板或 YAML 规则包';
      return;
    }
    if (dataFilePaths.value.length === 0) {
      errorMessage.value = '请至少导入一个 CSV 或 Excel 网管导出数据文件';
      return;
    }

    isBusy.value = true;
    busyText.value = '正在预检文件与工作表映射...';
    try {
      const result = await window.bsiApi.preflight({
        sqlPath: sqlPath.value,
        dataFilePaths: [...dataFilePaths.value],
      });
      preflightResult.value = result;
      await refreshSessionStatus();
      // Pure MO-driven Rule Pack with no explicit source aliases: build immediately without modal
      if (result.template.templateKind === 'rule-pack' && result.mappings.length === 0) {
        isBusy.value = false;
        busyText.value = '';
        await confirmAndBuild([]);
        return;
      }
      preflightModalOpen.value = true;
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
  }

  async function confirmAndBuild(mappings: ConfirmedSourceMapping[]) {
    if (!sqlPath.value) return;
    clearError();
    isBusy.value = true;
    busyText.value = '正在构建数据并执行核查...';
    try {
      const plainMappings: ConfirmedSourceMapping[] = mappings.map((m) => ({
        table: String(m.table),
        candidateId: m.candidateId ? String(m.candidateId) : null,
        candidateIds: m.candidateIds ? Array.from(m.candidateIds, String) : undefined,
        headerRowIndex: m.headerRowIndex !== undefined ? Number(m.headerRowIndex) : undefined,
        headerRowByCandidate: m.headerRowByCandidate
          ? { ...m.headerRowByCandidate }
          : undefined,
      }));
      const summary = await window.bsiApi.executeBuild({
        sqlPath: String(sqlPath.value),
        mappings: plainMappings,
      });
      // Reset cached topology from any prior run
      const topoStore = useTopologyStore();
      topoStore.clearAll();
      tabs.value = tabs.value.filter((t) => !t.closable);
      moBrowserNeFilter.value = '';
      activeTabId.value = 'workbench';

      buildSummary.value = summary;
      preflightModalOpen.value = false;
      await refreshSessionStatus();
      showToast(
        `构建完成 (${summary.durationMs} ms) · ${summary.neCount} 个网元，${summary.checks.length} 项核查`
      );
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
  }

  /**
   * Stage 1 pure MO Tree Auto-Discovery Mode: builds MO tree & checks dangling LDN refs without requiring a .sql template.
   */
  async function runMoDiscovery() {
    clearError();
    if (dataFilePaths.value.length === 0) {
      errorMessage.value = '请至少导入一个 CSV 或 Excel 网管导出数据文件';
      return;
    }

    isBusy.value = true;
    busyText.value = '正在扫描 index / MO 节点并自动构建引用图谱...';
    try {
      const summary = await window.bsiApi.executeMoDiscovery({
        dataFilePaths: Array.from(dataFilePaths.value, String),
      });
      const topoStore = useTopologyStore();
      topoStore.clearAll();
      tabs.value = tabs.value.filter((t) => !t.closable);
      moBrowserNeFilter.value = '';
      buildSummary.value = summary;
      activeTabId.value = 'mo-browser';
      await refreshSessionStatus();
      showToast(
        `MO 树构建完成 (${summary.durationMs} ms) · 发现 ${summary.capabilities.discoveredMoCount} 个 MO 节点，${summary.neCount} 个网元`
      );
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
  }

  function openMoBrowserForNe(neId: string) {
    moBrowserNeFilter.value = neId;
    activeTabId.value = 'mo-browser';
  }

  async function exportExcel(datasetIds?: string[]) {
    clearError();
    isBusy.value = true;
    busyText.value = '正在生成带异常标红样式的 Excel 报表...';
    try {
      const res = await window.bsiApi.exportExcel({
        datasetIds: datasetIds ? Array.from(datasetIds, String) : undefined,
      });
      if (!res.canceled && res.outputPath) {
        showToast(
          `导出成功：${res.sheetCount} 个 Sheet，共 ${res.totalRows} 行 → ${res.outputPath}`
        );
      }
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
  }

  /**
   * Zero-Persistence full reset: destroys memory DuckDB & kills isolated utilityProcess.
   */
  async function resetWorkspace() {
    clearError();
    isBusy.value = true;
    busyText.value = '正在清空数据...';
    try {
      const status = await window.bsiApi.resetSession();
      sessionStatus.value = status;
      buildSummary.value = null;
      preflightResult.value = null;
      preflightModalOpen.value = false;
      sqlPath.value = null;
      dataFilePaths.value = [];

      const topoStore = useTopologyStore();
      topoStore.clearAll();

      tabs.value = tabs.value.filter((t) => !t.closable);
      moBrowserNeFilter.value = '';
      activeTabId.value = 'workbench';
      showToast('已清空数据并重置工作区');
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
  }

  function openNeTab(neId: string, displayName?: string) {
    const tabId = `ne-detail:${neId}`;
    const existing = tabs.value.find((t) => t.id === tabId);
    if (!existing) {
      tabs.value.push({
        id: tabId,
        kind: 'ne-detail',
        title: displayName ? `${displayName} (${neId})` : neId,
        closable: true,
        neId,
      });
    }
    activeTabId.value = tabId;
  }

  function openDeveloperTab() {
    const tabId = 'developer';
    const existing = tabs.value.find((t) => t.id === tabId);
    if (!existing) {
      tabs.value.push({
        id: tabId,
        kind: 'developer',
        title: '开发者模式',
        closable: true,
      });
    }
    activeTabId.value = tabId;
  }

  function closeTab(tabId: string) {
    const idx = tabs.value.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const tab = tabs.value[idx];
    if (!tab.closable) return;

    tabs.value.splice(idx, 1);
    if (tab.neId) {
      const topoStore = useTopologyStore();
      topoStore.evictNe(tab.neId);
    }
    if (activeTabId.value === tabId) {
      const fallback = tabs.value[Math.max(0, idx - 1)] ?? tabs.value[0];
      activeTabId.value = fallback.id;
    }
  }

  function setActiveTab(tabId: string) {
    activeTabId.value = tabId;
  }

  return {
    tabs,
    activeTabId,
    moBrowserNeFilter,
    sqlPath,
    dataFilePaths,
    preflightResult,
    preflightModalOpen,
    buildSummary,
    capabilities,
    sessionStatus,
    isBusy,
    busyText,
    errorMessage,
    toastMessage,
    hasData,
    isRulePackSelected,
    totalCheckIssues,
    errorCheckCount,
    showToast,
    clearError,
    addDataFiles,
    removeDataFile,
    setSqlPath,
    refreshSessionStatus,
    runPreflight,
    confirmAndBuild,
    runMoDiscovery,
    openMoBrowserForNe,
    exportExcel,
    resetWorkspace,
    openNeTab,
    openDeveloperTab,
    closeTab,
    setActiveTab,
  };
});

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
  kind: 'workbench' | 'ne-list' | 'ne-detail';
  title: string;
  closable: boolean;
  neId?: string;
}

export const useWorkspaceStore = defineStore('workspace', () => {
  const tabs = ref<WorkspaceTab[]>([
    { id: 'workbench', kind: 'workbench', title: '数据导入与核查', closable: false },
    { id: 'ne-list', kind: 'ne-list', title: '网元列表', closable: false },
  ]);
  const activeTabId = ref<string>('workbench');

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

  async function loadExampleBundleAndPreflight(bundleId: 'itbbu' | 'legacy' = 'itbbu') {
    clearError();
    isBusy.value = true;
    busyText.value =
      bundleId === 'itbbu'
        ? '正在加载 itbbu信息核查 演示样例并按工作表名索引预检...'
        : '正在加载内置 4G/5G 共模基站演示样例并执行预检...';
    try {
      const bundle = await window.bsiApi.getExampleBundle(bundleId);
      const rawSqlPath = String(bundle.sqlPath);
      const rawDataPaths = [...bundle.dataFilePaths];
      sqlPath.value = rawSqlPath;
      dataFilePaths.value = [...rawDataPaths];
      const result = await window.bsiApi.preflight({
        sqlPath: rawSqlPath,
        dataFilePaths: rawDataPaths,
      });
      preflightResult.value = result;
      preflightModalOpen.value = true;
      await refreshSessionStatus();
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
  }

  async function runPreflight() {
    clearError();
    if (!sqlPath.value) {
      errorMessage.value = '请先导入一个 .sql 场景核查模板文件';
      return;
    }
    if (dataFilePaths.value.length === 0) {
      errorMessage.value = '请至少导入一个 CSV 或 Excel 网管导出数据文件';
      return;
    }

    isBusy.value = true;
    busyText.value = '正在后台工作进程中探测文件编码与智能表头匹配...';
    try {
      const result = await window.bsiApi.preflight({
        sqlPath: sqlPath.value,
        dataFilePaths: [...dataFilePaths.value],
      });
      preflightResult.value = result;
      preflightModalOpen.value = true;
      await refreshSessionStatus();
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
    busyText.value = '正在内存 DuckDB (:memory:) 中入库并执行核查脚本...';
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
      activeTabId.value = 'workbench';

      buildSummary.value = summary;
      preflightModalOpen.value = false;
      await refreshSessionStatus();
      showToast(
        `内存构建完成 (${summary.durationMs} ms) · 已加载 ${summary.neCount} 个网元，${summary.checks.length} 项核查规则`
      );
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
      busyText.value = '';
    }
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
    busyText.value = '正在销毁内存 DuckDB 连接并终止后台工作进程...';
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
      activeTabId.value = 'workbench';
      showToast('已彻底清空内存数据库并销毁工作进程（零数据落盘残留）');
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
    sqlPath,
    dataFilePaths,
    preflightResult,
    preflightModalOpen,
    buildSummary,
    sessionStatus,
    isBusy,
    busyText,
    errorMessage,
    toastMessage,
    hasData,
    totalCheckIssues,
    errorCheckCount,
    showToast,
    clearError,
    addDataFiles,
    removeDataFile,
    setSqlPath,
    refreshSessionStatus,
    loadExampleBundleAndPreflight,
    runPreflight,
    confirmAndBuild,
    exportExcel,
    resetWorkspace,
    openNeTab,
    closeTab,
    setActiveTab,
  };
});

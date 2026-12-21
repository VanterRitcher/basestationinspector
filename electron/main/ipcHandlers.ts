import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { IPC_CHANNELS } from '@shared/ipc';
import type {
  BuildSummary,
  ConfirmedSourceMapping,
  ExampleBundleInfo,
  ExportDatasetRequest,
  ExportResult,
  MoCatalogEntry,
  MoInstancesQuery,
  MoInstancesResult,
  MoLdnInspectResult,
  MoTreeSummaryNode,
  NeListQuery,
  NeListResult,
  NeTopologyPayload,
  PagedTableQuery,
  PagedTableResult,
  PlatformKind,
  PreflightResult,
  SessionStatus,
} from '@shared/types';
import type { WorkerManager } from './workerManager';

function resolveExamplesDir(): string {
  const candidates = [
    path.join(process.resourcesPath, 'examples'),
    path.join(app.getAppPath(), 'examples'),
    path.join(process.cwd(), 'examples'),
    path.join(__dirname, '..', '..', 'examples'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      return dir;
    }
  }
  throw new Error(`未找到内置演示目录 examples/ (已搜索: ${candidates.join(', ')})`);
}

function resolveDefaultRulePackDir(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, 'rules', 'itbbu_sdr_inspection'),
    path.join(process.resourcesPath, 'rules'),
    path.join(app.getAppPath(), 'rules', 'itbbu_sdr_inspection'),
    path.join(process.cwd(), 'rules', 'itbbu_sdr_inspection'),
    path.join(__dirname, '..', '..', 'rules', 'itbbu_sdr_inspection'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return undefined;
}

export function registerIpcHandlers(
  workerManager: WorkerManager,
  getMainWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(
    IPC_CHANNELS.PICK_DATA_FILES,
    async (_event, platform?: 'ITBBU' | 'SDR' | 'DICT'): Promise<string[]> => {
      const win = getMainWindow();
      const title =
        platform === 'ITBBU'
          ? '选择 ITBBU 网管导出数据文件（支持多选 CSV / Excel）'
          : platform === 'SDR'
            ? '选择 SDR 网管导出数据文件（支持多选 CSV / Excel）'
            : platform === 'DICT'
              ? '选择设备类型与能力字典表文件（支持多选 CSV / Excel）'
              : '选择网管导出数据文件（支持多选 CSV / Excel）';
      const options: Electron.OpenDialogOptions = {
        title,
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '数据表文件 (CSV / Excel)', extensions: ['csv', 'xlsx', 'xls'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      };
      const res = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? [] : res.filePaths;
    }
  );

  ipcMain.handle(IPC_CHANNELS.PICK_SQL_FILE, async (): Promise<string | null> => {
    const win = getMainWindow();
    const options: Electron.OpenDialogOptions = {
      title: '选择场景 .sql 模板或规则包 manifest.yaml',
      properties: ['openFile'],
      filters: [
        { name: 'SQL 模板 / 规则包配置', extensions: ['sql', 'yaml', 'yml'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle(IPC_CHANNELS.PICK_RULE_PACK, async (): Promise<string | null> => {
    const win = getMainWindow();
    const defaultPath = resolveDefaultRulePackDir();
    const options: Electron.OpenDialogOptions = {
      title: '选择 YAML + SQL 规则包目录（含 manifest.yaml）',
      defaultPath,
      properties: ['openDirectory'],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle(
    IPC_CHANNELS.GET_EXAMPLE_BUNDLE,
    async (_event, bundleId: 'itbbu' | 'legacy' = 'itbbu'): Promise<ExampleBundleInfo> => {
      const rootExamples = resolveExamplesDir();
      const targetDir =
        bundleId === 'itbbu'
          ? path.join(rootExamples, 'itbbu_inspection')
          : rootExamples;

      if (!fs.existsSync(targetDir)) {
        throw new Error(`未找到演示样例目录: ${targetDir}`);
      }

      const entries = fs.readdirSync(targetDir).sort();
      const sqlFile = entries.find((f) => f.toLowerCase().endsWith('.sql'));
      if (!sqlFile) {
        throw new Error(`演示目录 ${targetDir} 中未找到 .sql 模板文件`);
      }
      const dataFiles = entries.filter((f) => /\.(csv|xlsx|xls)$/i.test(f));
      return {
        bundleId,
        label: bundleId === 'itbbu' ? 'itbbu信息核查' : '4G/5G 通用基站核查',
        sqlPath: path.join(targetDir, sqlFile),
        dataFilePaths: dataFiles.map((f) => path.join(targetDir, f)),
      };
    }
  );

  const HEAVY_RPC_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes for large multi-file 150MB+ Excel ingestion/export

  ipcMain.handle(
    IPC_CHANNELS.PREFLIGHT,
    async (
      _event,
      params: {
        sqlPath: string;
        dataFilePaths: string[];
        filePlatformHints?: Record<string, PlatformKind>;
      }
    ): Promise<PreflightResult> => {
      return workerManager.call<PreflightResult>('preflight', params, HEAVY_RPC_TIMEOUT_MS);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.EXECUTE_BUILD,
    async (
      _event,
      params: { sqlPath: string; mappings: ConfirmedSourceMapping[] }
    ): Promise<BuildSummary> => {
      const summary = await workerManager.call<BuildSummary>(
        'executeBuild',
        params,
        HEAVY_RPC_TIMEOUT_MS
      );
      workerManager.setSessionId(summary.sessionId);
      return summary;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.EXECUTE_MO_DISCOVERY,
    async (
      _event,
      params: { dataFilePaths: string[]; filePlatformHints?: Record<string, PlatformKind> }
    ): Promise<BuildSummary> => {
      const summary = await workerManager.call<BuildSummary>(
        'executeMoDiscovery',
        params,
        HEAVY_RPC_TIMEOUT_MS
      );
      workerManager.setSessionId(summary.sessionId);
      return summary;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.QUERY_DATASET,
    async (_event, query: PagedTableQuery): Promise<PagedTableResult> => {
      return workerManager.call<PagedTableResult>('queryDataset', query);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.QUERY_NE_LIST,
    async (_event, query: NeListQuery): Promise<NeListResult> => {
      return workerManager.call<NeListResult>('queryNeList', query);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.QUERY_NE_TOPOLOGY,
    async (_event, neId: string): Promise<NeTopologyPayload> => {
      return workerManager.call<NeTopologyPayload>('queryNeTopology', { neId });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.QUERY_MO_CATALOG,
    async (): Promise<{ catalog: MoCatalogEntry[]; tree: MoTreeSummaryNode[] }> => {
      return workerManager.call<{ catalog: MoCatalogEntry[]; tree: MoTreeSummaryNode[] }>(
        'queryMoCatalog'
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.QUERY_MO_INSTANCES,
    async (_event, query: MoInstancesQuery): Promise<MoInstancesResult> => {
      return workerManager.call<MoInstancesResult>('queryMoInstances', query);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.INSPECT_MO_LDN,
    async (
      _event,
      params: { neId: string; ldn: string; preferredTable?: string }
    ): Promise<MoLdnInspectResult> => {
      return workerManager.call<MoLdnInspectResult>('inspectMoLdn', params);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_EXCEL,
    async (_event, req: ExportDatasetRequest): Promise<ExportResult> => {
      let outputPath = req.outputPath;
      if (!outputPath) {
        const win = getMainWindow();
        const timestamp = new Date()
          .toISOString()
          .replace(/[:.]/g, '-')
          .slice(0, 19);
        const saveOptions: Electron.SaveDialogOptions = {
          title: '导出静态核查与统计报表',
          defaultPath: `BaseStation_Inspection_${timestamp}.xlsx`,
          filters: [{ name: 'Excel 工作簿 (*.xlsx)', extensions: ['xlsx'] }],
        };
        const saveRes = win
          ? await dialog.showSaveDialog(win, saveOptions)
          : await dialog.showSaveDialog(saveOptions);
        if (saveRes.canceled || !saveRes.filePath) {
          return { canceled: true };
        }
        outputPath = saveRes.filePath;
      }

      return workerManager.call<ExportResult>(
        'exportExcel',
        {
          datasetIds: req.datasetIds,
          outputPath,
        },
        HEAVY_RPC_TIMEOUT_MS
      );
    }
  );

  ipcMain.handle(IPC_CHANNELS.RESET_SESSION, async (): Promise<SessionStatus> => {
    await workerManager.destroyWorker();
    return {
      hasSession: false,
      workerPid: workerManager.getWorkerPid(),
      memoryOnly: true,
      sessionId: null,
    };
  });

  ipcMain.handle(IPC_CHANNELS.GET_SESSION_STATUS, async (): Promise<SessionStatus> => {
    const sessionId = workerManager.getSessionId();
    return {
      hasSession: sessionId !== null,
      workerPid: workerManager.getWorkerPid(),
      memoryOnly: true,
      sessionId,
    };
  });
}

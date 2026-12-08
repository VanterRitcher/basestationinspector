import type {
  BuildSummary,
  ConfirmedSourceMapping,
  ExampleBundleInfo,
  ExportDatasetRequest,
  ExportResult,
  NeListQuery,
  NeListResult,
  NeTopologyPayload,
  PagedTableQuery,
  PagedTableResult,
  PreflightResult,
  SessionStatus,
} from './types';

export const IPC_CHANNELS = {
  PICK_DATA_FILES: 'bsi:pick-data-files',
  PICK_SQL_FILE: 'bsi:pick-sql-file',
  GET_EXAMPLE_BUNDLE: 'bsi:get-example-bundle',
  PREFLIGHT: 'bsi:preflight',
  EXECUTE_BUILD: 'bsi:execute-build',
  QUERY_DATASET: 'bsi:query-dataset',
  QUERY_NE_LIST: 'bsi:query-ne-list',
  QUERY_NE_TOPOLOGY: 'bsi:query-ne-topology',
  EXPORT_EXCEL: 'bsi:export-excel',
  RESET_SESSION: 'bsi:reset-session',
  GET_SESSION_STATUS: 'bsi:get-session-status',
} as const;

export type WorkerMethod =
  | 'preflight'
  | 'executeBuild'
  | 'queryDataset'
  | 'queryNeList'
  | 'queryNeTopology'
  | 'exportExcel'
  | 'destroySession';

export interface WorkerRequestMessage {
  id: string;
  method: WorkerMethod;
  payload?: unknown;
}

export interface WorkerResponseMessage {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface BsiRendererApi {
  getPathForFile(file: File): string;
  pickDataFiles(): Promise<string[]>;
  pickSqlFile(): Promise<string | null>;
  getExampleBundle(bundleId?: 'itbbu' | 'legacy'): Promise<ExampleBundleInfo>;
  preflight(params: { sqlPath: string; dataFilePaths: string[] }): Promise<PreflightResult>;
  executeBuild(params: {
    sqlPath: string;
    mappings: ConfirmedSourceMapping[];
  }): Promise<BuildSummary>;
  queryDataset(query: PagedTableQuery): Promise<PagedTableResult>;
  queryNeList(query: NeListQuery): Promise<NeListResult>;
  queryNeTopology(neId: string): Promise<NeTopologyPayload>;
  exportExcel(req: ExportDatasetRequest): Promise<ExportResult>;
  resetSession(): Promise<SessionStatus>;
  getSessionStatus(): Promise<SessionStatus>;
}

declare global {
  interface Window {
    bsiApi: BsiRendererApi;
  }
}

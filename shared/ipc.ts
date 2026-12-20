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
} from './types';

export const IPC_CHANNELS = {
  PICK_DATA_FILES: 'bsi:pick-data-files',
  PICK_SQL_FILE: 'bsi:pick-sql-file',
  PICK_RULE_PACK: 'bsi:pick-rule-pack',
  GET_EXAMPLE_BUNDLE: 'bsi:get-example-bundle',
  PREFLIGHT: 'bsi:preflight',
  EXECUTE_BUILD: 'bsi:execute-build',
  EXECUTE_MO_DISCOVERY: 'bsi:execute-mo-discovery',
  QUERY_DATASET: 'bsi:query-dataset',
  QUERY_NE_LIST: 'bsi:query-ne-list',
  QUERY_NE_TOPOLOGY: 'bsi:query-ne-topology',
  QUERY_MO_CATALOG: 'bsi:query-mo-catalog',
  QUERY_MO_INSTANCES: 'bsi:query-mo-instances',
  INSPECT_MO_LDN: 'bsi:inspect-mo-ldn',
  EXPORT_EXCEL: 'bsi:export-excel',
  RESET_SESSION: 'bsi:reset-session',
  GET_SESSION_STATUS: 'bsi:get-session-status',
} as const;

export type WorkerMethod =
  | 'preflight'
  | 'executeBuild'
  | 'executeMoDiscovery'
  | 'queryDataset'
  | 'queryNeList'
  | 'queryNeTopology'
  | 'queryMoCatalog'
  | 'queryMoInstances'
  | 'inspectMoLdn'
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
  pickDataFiles(platform?: 'ITBBU' | 'SDR' | 'DICT'): Promise<string[]>;
  pickSqlFile(): Promise<string | null>;
  pickRulePack(): Promise<string | null>;
  getExampleBundle(bundleId?: 'itbbu' | 'legacy'): Promise<ExampleBundleInfo>;
  preflight(params: {
    sqlPath: string;
    dataFilePaths: string[];
    filePlatformHints?: Record<string, PlatformKind>;
  }): Promise<PreflightResult>;
  executeBuild(params: {
    sqlPath: string;
    mappings: ConfirmedSourceMapping[];
  }): Promise<BuildSummary>;
  executeMoDiscovery(params: {
    dataFilePaths: string[];
    filePlatformHints?: Record<string, PlatformKind>;
  }): Promise<BuildSummary>;
  queryDataset(query: PagedTableQuery): Promise<PagedTableResult>;
  queryNeList(query: NeListQuery): Promise<NeListResult>;
  queryNeTopology(neId: string): Promise<NeTopologyPayload>;
  queryMoCatalog(): Promise<{ catalog: MoCatalogEntry[]; tree: MoTreeSummaryNode[] }>;
  queryMoInstances(query: MoInstancesQuery): Promise<MoInstancesResult>;
  inspectMoLdn(params: { neId: string; ldn: string; preferredTable?: string }): Promise<MoLdnInspectResult>;
  exportExcel(req: ExportDatasetRequest): Promise<ExportResult>;
  resetSession(): Promise<SessionStatus>;
  getSessionStatus(): Promise<SessionStatus>;
}

declare global {
  interface Window {
    bsiApi: BsiRendererApi;
  }
}

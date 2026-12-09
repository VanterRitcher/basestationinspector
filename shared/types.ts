// ============================================================================
// BaseStation-Inspector Shared Domain & Contract Types
// Pure Offline / Static Inspection / Zero Persistence Architecture
// ============================================================================

export type CheckLevel = 'ERROR' | 'WARN' | 'INFO';

export interface SourceDirective {
  table: string;
  sheet?: string;
  sheetRegex?: string;
  fileRegex: string;
  mustCols: string[];
  optional: boolean;
  fallbackCols: string[];
  rawLine: string;
}

export interface CheckDirective {
  id: string;
  title: string;
  level: CheckLevel;
  exportSheet?: string;
  sql: string;
}

export interface ViewDirective {
  id: string;
  title: string;
  exportSheet?: string;
  sql: string;
}

export interface ParsedSqlStatement {
  index: number;
  sql: string;
  kind: 'DDL_DML' | 'CHECK' | 'VIEW';
  check?: CheckDirective;
  view?: ViewDirective;
}

export interface ParsedSqlTemplate {
  templateName: string;
  templatePath: string;
  sources: SourceDirective[];
  checks: CheckDirective[];
  views: ViewDirective[];
  statements: ParsedSqlStatement[];
}

// --- File & Sheet Preflight ---

export interface SheetCandidate {
  id: string; // `${filePath}::${sheetName}`
  filePath: string;
  fileName: string;
  sheetName: string; // '__CSV__' for CSV files
  displayName: string; // e.g. "01_BBU单板配置表.csv" or "网管导出.xlsx [单板表]"
  fileType: 'csv' | 'excel';
  encoding: string;
  headerRowIndex: number; // 0-based index of detected header row within raw sheet
  headers: string[];
  previewRows: string[][]; // First few raw rows (up to 10) for header adjustment / inspection
  estimatedRowCount: number;
}

export interface SourceMatchItem {
  directive: SourceDirective;
  matchedCandidateId: string | null;
  matchedCandidateIds: string[];
  headerRowIndex: number; // 0-based, customizable in modal
  matchScore: number;
  missingCols: string[];
  status: 'MATCHED' | 'PARTIAL' | 'MISSING_REQUIRED' | 'OPTIONAL_EMPTY';
  matchReason: string;
}

export interface PreflightResult {
  template: {
    templateName: string;
    templatePath: string;
    sources: SourceDirective[];
    checksCount: number;
    viewsCount: number;
  };
  candidates: SheetCandidate[];
  mappings: SourceMatchItem[];
}

export interface ConfirmedSourceMapping {
  table: string;
  candidateId: string | null; // null => optional fallback empty table
  candidateIds?: string[]; // supports merging same-name sheets across multiple files
  headerRowIndex?: number;
  headerRowByCandidate?: Record<string, number>;
}

// --- Execution & Query Results ---

export interface ResultDatasetMeta {
  id: string;
  kind: 'check' | 'view';
  title: string;
  level?: CheckLevel;
  exportSheet: string;
  tableName: string; // DuckDB internal view/table name
  rowCount: number;
  columns: string[];
}

export interface BuildSummary {
  sessionId: string;
  templateName: string;
  executedAt: string;
  durationMs: number;
  loadedTables: Array<{
    table: string;
    sourceLabel: string;
    rowCount: number;
    isFallbackEmpty: boolean;
  }>;
  checks: ResultDatasetMeta[];
  views: ResultDatasetMeta[];
  neCount: number;
  warnings: string[];
}

export interface ColumnFilterSpec {
  keyword?: string;
  values?: string[];
}

export interface PagedTableQuery {
  tableName: string;
  page: number; // 1-based
  pageSize: number;
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  filters?: Record<string, ColumnFilterSpec>;
}

export interface PagedTableResult {
  columns: string[];
  rows: Record<string, unknown>[];
  columnValues?: Record<string, string[]>;
  total: number;
  page: number;
  pageSize: number;
}

// --- 6 Fixed Frontend Contract Views ---

export interface PortInfo {
  port_id: string;
  port_no: string;
  direction: 'IN' | 'OUT' | 'BI';
  config_status: 'CONNECTED' | 'FREE' | 'ERROR';
  config_rate?: string;
  label?: string;
}

export interface AlertItem {
  check_id?: string;
  level: CheckLevel;
  title: string;
  detail?: string;
}

export interface TraceItem {
  file: string;
  row: number;
  table?: string;
}

export interface UiNeListRow {
  ne_id: string;
  ext: Record<string, unknown>;
}

export interface NeListQuery {
  page: number;
  pageSize: number;
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  filters?: Record<string, ColumnFilterSpec>;
}

export interface NeListResult {
  items: UiNeListRow[];
  dynamicColumns: string[];
  columnValues?: Record<string, string[]>;
  total: number;
  page: number;
  pageSize: number;
}

export interface UiPool {
  ne_id: string;
  pool_id: string;
  pool_name: string;
  total_capacity: string;
  configured_capacity: string;
  configured_ratio: number;
  alerts: AlertItem[];
  trace: TraceItem[];
  ext: Record<string, unknown>;
}

export interface BoardRatCapacity {
  tech: string; // 'NR' | 'FDL' | 'NB' | ...
  label: string; // Display label e.g. 'NR' | 'FDL' | 'NB'
  cfg_carriers: number;
  cfg_bw_m: number;
  cfg_bw_label: string;
  max_carriers: number | null;
  max_per_bw_m: number | null;
  max_total_bw_m: number | null;
  cap_spec_label: string; // e.g. '10×100M' | '4×20M' | '3×0.18M' | '不支持'
  is_over: boolean;
  ratio: number;
  is_pooled?: boolean;
}

export interface RfCarrierSummaryItem {
  tech: string;
  bw_m: number;
  bw_label: string;
  count: number;
}

export interface UiBoard {
  ne_id: string;
  board_id: string;
  pool_id: string | null;
  slot_label: string;
  board_model: string;
  capacity_label: string;
  configured_capacity: string;
  configured_ratio: number;
  ports: PortInfo[];
  alerts: AlertItem[];
  trace: TraceItem[];
  ext: Record<string, unknown>;
}

export type RfUnitType = 'AAU' | 'RRU' | 'PB' | 'PRRU' | (string & {});

export interface UiRfUnit {
  ne_id: string;
  rf_id: string;
  unit_type: RfUnitType;
  label: string;
  capability_label: string;
  configured_capacity: string;
  configured_ratio: number;
  ports: PortInfo[];
  alerts: AlertItem[];
  trace: TraceItem[];
  ext: Record<string, unknown>;
}

export interface UiFiber {
  ne_id: string;
  edge_id: string;
  source_node: string;
  source_port: string;
  target_node: string;
  target_port: string;
  hop_no: number;
  protocol: 'CPRI' | 'eCPRI' | string;
  config_rate: string;
  alerts: AlertItem[];
  trace: TraceItem[];
  ext: Record<string, unknown>;
}

export type SuperRole = 'PRIMARY' | 'SECONDARY' | 'NONE';

export interface UiCell {
  ne_id: string;
  cell_id: string;
  cell_name: string;
  super_cell_id: string | null;
  super_cell_name: string | null;
  super_role: SuperRole;
  rf_ids: string[];
  ref_board_id: string;
  ref_pool_id: string | null;
  phy_board_id: string;
  is_cross_board: boolean;
  configured_bandwidth: string;
  alerts: AlertItem[];
  trace: TraceItem[];
  ext: Record<string, unknown>;
}

export interface NeTopologyPayload {
  ne_id: string;
  ne_ext: Record<string, unknown>;
  pools: UiPool[];
  boards: UiBoard[];
  rfUnits: UiRfUnit[];
  fibers: UiFiber[];
  cells: UiCell[];
}

// --- Export ---

export interface ExportDatasetRequest {
  datasetIds?: string[]; // if omitted or empty, exports all checks + views
  outputPath?: string; // if omitted, Main process prompts Save Dialog
}

export interface ExportResult {
  canceled: boolean;
  outputPath?: string;
  sheetCount?: number;
  totalRows?: number;
}

// --- Built-in Examples ---

export interface ExampleBundleInfo {
  bundleId: 'itbbu' | 'legacy';
  label: string;
  sqlPath: string;
  dataFilePaths: string[];
}

// --- Session Status ---

export interface SessionStatus {
  hasSession: boolean;
  workerPid: number | null;
  memoryOnly: true;
  sessionId: string | null;
}

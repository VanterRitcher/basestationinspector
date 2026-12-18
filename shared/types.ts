// ============================================================================
// BaseStation-Inspector Shared Domain & Contract Types
// Pure Offline / Static Inspection / Zero Persistence Architecture
// ============================================================================

export type CheckLevel = 'ERROR' | 'WARN' | 'INFO';

export interface SourceDirective {
  table: string;
  sheet?: string;
  sheetRegex?: string;
  mocPath?: string;
  platform?: 'ITBBU' | 'SDR' | 'DICT' | 'EXT';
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

export type PlatformKind = 'ITBBU' | 'SDR' | 'DICT' | 'EXT' | 'UNKNOWN';
export type TableRoleKind = 'META_INDEX' | 'MO_NODE' | 'DICT' | 'EXT_TABLE';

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
  // Stage 1: MO index & auto-discovery metadata
  mocPath?: string;
  platformHint?: PlatformKind;
  tableRole?: TableRoleKind;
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
    templateKind?: 'sql' | 'rule-pack';
    rulePackMeta?: RulePackMeta;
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

// --- Stage 1: MO Tree Auto-Discovery & Session Capabilities ---

export interface MoCatalogEntry {
  tableName: string; // DuckDB table name (e.g. mo_itbbu_replaceableunit, ext_capacity)
  sheetName: string;
  mocPath: string | null; // e.g. /ManagedElement/Equipment/ReplaceableUnit
  moClass: string; // last segment of MOC path or sheetName
  platform: PlatformKind;
  tableRole: TableRoleKind;
  rowCount: number;
  columns: string[];
  refColumns: string[]; // Auto-sniffed LDN reference columns
  sourceLabel: string;
  isAutoDiscovered: boolean;
}

export interface MoTreeSummaryNode {
  key: string; // `${platform}:${mocPath}`
  mocPath: string;
  moClass: string;
  platform: PlatformKind;
  tableName: string | null; // null if virtual intermediate path node
  sheetName: string | null;
  rowCount: number;
  isVirtual: boolean;
  isAutoDiscovered: boolean;
  refColumns: string[];
  children: MoTreeSummaryNode[];
}

export interface MoRefEdge {
  ne_id: string;
  src_table: string;
  src_sheet: string;
  src_ldn: string;
  src_col: string;
  raw_target: string;
  target_ldn: string;
  target_mo_class: string;
  target_table: string | null;
  target_sheet: string | null;
  target_exists: boolean;
  target_class_loaded: boolean;
}

export interface MoInstancesQuery {
  tableName: string;
  page: number; // 1-based
  pageSize: number;
  neId?: string;
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export interface MoInstancesResult {
  tableName: string;
  entry: MoCatalogEntry;
  columns: string[];
  refColumns: string[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  availableNeIds: string[];
}

export interface MoLdnInspectResult {
  found: boolean;
  neId: string;
  ldn: string;
  tableName: string | null;
  sheetName: string | null;
  mocPath: string | null;
  platform: PlatformKind;
  row: Record<string, unknown> | null;
  parentLdn: string | null;
  outgoingRefs: MoRefEdge[];
  incomingRefs: MoRefEdge[];
}

export interface VizPanelMeta {
  id: string;
  title: string;
  vizType: 'chart' | 'graph' | 'matrix';
  chartKind?: 'bar' | 'line' | 'pie' | 'histogram';
  tableName: string;
  config: Record<string, string>;
  rowCount: number;
}

export interface NeDetailPanelMeta {
  id: string;
  title: string;
  panelType: 'table' | 'kv';
  tableName: string;
}

export interface SessionCapabilities {
  mode: 'sql-template' | 'mo-discovery' | 'rule-pack';
  activePlatforms: PlatformKind[];
  hasNeList: boolean;
  hasTopology: boolean;
  hasCellTree: boolean;
  hasMoTree: boolean;
  discoveredMoCount: number;
  danglingRefCount: number;
  vizPanels: VizPanelMeta[];
  nePanels: NeDetailPanelMeta[];
}

// --- Stage 2: YAML + SQL Rule Pack Engine ---

export interface RulePackMeta {
  id: string;
  name: string;
  version: string;
  description?: string;
  platforms: PlatformKind[];
  packDir: string;
  manifestPath: string;
  ruleCount: number;
  queryCount: number;
  viewCount: number;
  autoDanglingCheck: boolean;
}

export interface MoSchemaNodeDecl {
  moc: string;
  platform?: PlatformKind;
  label?: string;
  key_cols?: string[];
  ref_cols?: string[];
  table_role?: TableRoleKind;
}

export interface MoSchemaConfig {
  nodes: MoSchemaNodeDecl[];
}

export type YamlRuleType =
  | 'field_check'
  | 'range'
  | 'threshold'
  | 'enum'
  | 'not_empty'
  | 'regex'
  | 'unique'
  | 'expr'
  | 'cross_field'
  | 'ref_integrity'
  | 'cross_table_compare'
  | 'group_threshold';

export interface YamlRuleAssert {
  gte?: number;
  lte?: number;
  gt?: number;
  lt?: number;
  eq?: string | number;
  ne?: string | number;
  in?: Array<string | number>;
  not_in?: Array<string | number>;
  not_empty?: boolean;
  regex?: string;
  not_regex?: string;
}

export interface YamlRuleSpec {
  id: string;
  title: string;
  severity?: CheckLevel;
  export_sheet?: string;
  enabled?: boolean;
  type: YamlRuleType;
  table?: string;
  moc?: string;
  platform?: PlatformKind;
  when?: string;
  select_cols?: string[];
  message?: string;
  // field_check / range / threshold / enum / not_empty / regex
  field?: string;
  assert?: YamlRuleAssert;
  // unique
  fields?: string[];
  per_ne?: boolean;
  // expr / cross_field
  fail_where?: string;
  assert_expr?: string;
  // ref_integrity
  ref_field?: string;
  target_table?: string;
  target_moc?: string;
  target_platform?: PlatformKind;
  target_key_col?: string;
  split_sep?: string;
  strip_port?: boolean;
  // cross_table_compare
  join_table?: string;
  join_moc?: string;
  join_platform?: PlatformKind;
  join_on?: Array<string | { left: string; right: string }>;
  left_field?: string;
  right_field?: string;
  compare_op?: '=' | '!=' | '>' | '>=' | '<' | '<=';
  // group_threshold
  group_by?: string[];
  agg?: 'count' | 'sum' | 'avg' | 'max' | 'min';
  agg_field?: string;
}

export interface YamlViewSpec {
  id: string;
  title: string;
  export_sheet?: string;
  table?: string;
  moc?: string;
  platform?: PlatformKind;
  columns?: Array<string | { expr: string; as: string }>;
  where?: string;
  group_by?: string[];
  order_by?: string;
  sql?: string;
}

export interface YamlVizPanelSpec {
  id: string;
  title: string;
  viz_type: 'chart' | 'graph' | 'matrix';
  chart_kind?: 'bar' | 'line' | 'pie' | 'histogram';
  source_view: string;
  config?: Record<string, string>;
}

export interface YamlNePanelSpec {
  id: string;
  title: string;
  panel_type: 'table' | 'kv';
  source_view: string;
}

export interface YamlViewsConfig {
  views: YamlViewSpec[];
  viz_panels: YamlVizPanelSpec[];
  ne_panels: YamlNePanelSpec[];
}

export interface CompiledRuleSummary {
  id: string;
  title: string;
  type: YamlRuleType;
  severity: CheckLevel;
  status: 'EXECUTED' | 'SKIPPED';
  targetTable?: string;
  rowCount: number;
  skipReason?: string;
  compiledSql?: string;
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
  capabilities: SessionCapabilities;
  moCatalog?: MoCatalogEntry[];
  moTreeSummary?: MoTreeSummaryNode[];
  rulePackMeta?: RulePackMeta;
  compiledRules?: CompiledRuleSummary[];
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

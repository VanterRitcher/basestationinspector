import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import crypto from 'node:crypto';
import type {
  AlertItem,
  BuildSummary,
  ConfirmedSourceMapping,
  NeListQuery,
  NeListResult,
  NeTopologyPayload,
  PagedTableQuery,
  PagedTableResult,
  PortInfo,
  PreflightResult,
  ResultDatasetMeta,
  RfUnitType,
  SuperRole,
  TraceItem,
  UiBoard,
  UiCell,
  UiFiber,
  UiNeListRow,
  UiPool,
  UiRfUnit,
} from '@shared/types';
import { parseSqlTemplateFile } from './sqlParser';
import {
  extractRowsFromSheet,
  matchDirectivesToCandidates,
  scanFileToCandidates,
  type ParsedSheetData,
} from './fileLoader';

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function toNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toBool(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

function toStringVal(raw: unknown, fallback = ''): string {
  if (raw === null || raw === undefined) return fallback;
  return String(raw);
}

function toNullableString(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  return s.length > 0 ? s : null;
}

const REQUIRED_UI_VIEWS = [
  'v_ui_ne_list',
  'v_ui_pools',
  'v_ui_boards',
  'v_ui_rf_units',
  'v_ui_fibers',
  'v_ui_cells',
] as const;

export class InMemoryDuckDBEngine {
  private instance: DuckDBInstance | null = null;
  private conn: DuckDBConnection | null = null;
  private sessionId: string | null = null;
  private cachedSheets = new Map<string, ParsedSheetData>();
  private datasets = new Map<string, ResultDatasetMeta>();

  /**
   * Strict Zero-Persistence teardown: closes memory DB connection & instance and clears all caches.
   */
  public destroy(): void {
    try {
      this.conn?.closeSync();
    } catch {
      // Ignore close errors
    }
    try {
      this.instance?.closeSync();
    } catch {
      // Ignore close errors
    }
    this.conn = null;
    this.instance = null;
    this.sessionId = null;
    this.cachedSheets.clear();
    this.datasets.clear();
  }

  public getDatasetMetas(): ResultDatasetMeta[] {
    return Array.from(this.datasets.values());
  }

  public getConnection(): DuckDBConnection {
    if (!this.conn) {
      throw new Error('当前没有活动内存数据库会话，请先导入数据并构建');
    }
    return this.conn;
  }

  public preflight(sqlPath: string, dataFilePaths: string[]): PreflightResult {
    const parsed = parseSqlTemplateFile(sqlPath);

    this.cachedSheets.clear();
    const allParsedSheets: ParsedSheetData[] = [];
    for (const fp of dataFilePaths) {
      const sheets = scanFileToCandidates(fp);
      for (const item of sheets) {
        this.cachedSheets.set(item.candidate.id, item);
        allParsedSheets.push(item);
      }
    }

    const mappings = matchDirectivesToCandidates(parsed.sources, allParsedSheets);

    return {
      template: {
        templateName: parsed.templateName,
        templatePath: parsed.templatePath,
        sources: parsed.sources,
        checksCount: parsed.checks.length,
        viewsCount: parsed.views.length,
      },
      candidates: allParsedSheets.map((s) => s.candidate),
      mappings,
    };
  }

  private async tableExists(name: string): Promise<boolean> {
    const conn = this.getConnection();
    const reader = await conn.runAndReadAll(
      `SELECT 1 FROM duckdb_tables() WHERE table_name = $1
       UNION ALL
       SELECT 1 FROM duckdb_views() WHERE view_name = $1
       LIMIT 1`,
      [name]
    );
    return reader.getRowsJson().length > 0;
  }

  public async executeBuild(
    sqlPath: string,
    confirmedMappings: ConfirmedSourceMapping[]
  ): Promise<BuildSummary> {
    const startMs = Date.now();
    const parsed = parseSqlTemplateFile(sqlPath);

    // Close previous in-memory DuckDB instance before creating a brand-new `:memory:` session
    try {
      this.conn?.closeSync();
    } catch {
      // ignore
    }
    try {
      this.instance?.closeSync();
    } catch {
      // ignore
    }
    this.datasets.clear();

    // STRICT ZERO PERSISTENCE: Pure :memory: DuckDB instance only!
    this.instance = await DuckDBInstance.create(':memory:');
    this.conn = await this.instance.connect();
    this.sessionId = crypto.randomUUID();

    const mappingByTable = new Map<string, ConfirmedSourceMapping>();
    for (const m of confirmedMappings) {
      mappingByTable.set(m.table, m);
    }

    const loadedTables: BuildSummary['loadedTables'] = [];

    // 1. Load raw source tables (with automatic `_source_file` and `_row_num` trace columns)
    for (const directive of parsed.sources) {
      const mapping = mappingByTable.get(directive.table);
      const candidateIds =
        mapping?.candidateIds && mapping.candidateIds.length > 0
          ? mapping.candidateIds.filter(Boolean)
          : mapping?.candidateId
            ? [mapping.candidateId]
            : [];

      if (candidateIds.length === 0) {
        if (!directive.optional) {
          throw new Error(`缺少必需数据源表 "${directive.table}"，请在预检弹窗中指定对应工作表`);
        }

        const cols =
          directive.fallbackCols.length > 0
            ? directive.fallbackCols
            : directive.mustCols.length > 0
              ? directive.mustCols
              : ['placeholder'];

        const colDefs = [
          ...cols.map((c) => `${quoteIdent(c)} VARCHAR`),
          `${quoteIdent('_source_file')} VARCHAR`,
          `${quoteIdent('_row_num')} INTEGER`,
        ];
        await this.conn.run(
          `CREATE TABLE ${quoteIdent(directive.table)} (${colDefs.join(', ')})`
        );
        loadedTables.push({
          table: directive.table,
          sourceLabel: '（可选缺省空壳表）',
          rowCount: 0,
          isFallbackEmpty: true,
        });
        continue;
      }

      // Extract rows from one or multiple matched sheets (supports multi-file same-sheet merge)
      const extractedBatches = candidateIds.map((cid, idx) => {
        let sheetData = this.cachedSheets.get(cid);
        if (!sheetData) {
          const [filePath] = cid.split('::');
          const rescanned = scanFileToCandidates(filePath);
          for (const s of rescanned) {
            this.cachedSheets.set(s.candidate.id, s);
          }
          sheetData = this.cachedSheets.get(cid);
        }
        if (!sheetData) {
          throw new Error(`无法读取已映射的数据源候选: ${cid}`);
        }
        const headerRowIndex =
          mapping?.headerRowByCandidate?.[cid] ??
          (idx === 0 ? mapping?.headerRowIndex : undefined) ??
          sheetData.candidate.headerRowIndex;
        return extractRowsFromSheet(sheetData, headerRowIndex);
      });

      // Union columns cleanly across all merged sheets + fallbackCols so optional columns never fail SQL
      const unifiedHeaderSet = new Set<string>();
      for (const batch of extractedBatches) {
        for (const h of batch.headers) unifiedHeaderSet.add(h);
      }
      for (const fc of directive.fallbackCols) {
        if (fc && fc !== '_source_file' && fc !== '_row_num') {
          unifiedHeaderSet.add(fc);
        }
      }
      const unifiedHeaders = Array.from(unifiedHeaderSet);
      if (unifiedHeaders.length === 0) {
        throw new Error(`源表 "${directive.table}" 未检测到有效表头`);
      }

      const colDefs = [
        ...unifiedHeaders.map((h) => `${quoteIdent(h)} VARCHAR`),
        `${quoteIdent('_source_file')} VARCHAR`,
        `${quoteIdent('_row_num')} INTEGER`,
      ];

      await this.conn.run(
        `CREATE TABLE ${quoteIdent(directive.table)} (${colDefs.join(', ')})`
      );

      // High-speed bulk ingestion via DuckDBAppender across all merged sheets
      let totalRowsLoaded = 0;
      const appender = await this.conn.createAppender(directive.table);
      try {
        for (const batch of extractedBatches) {
          const idxByCol = new Map<string, number>();
          batch.headers.forEach((h, i) => idxByCol.set(h, i));

          for (const row of batch.rows) {
            for (const colName of unifiedHeaders) {
              const srcIdx = idxByCol.get(colName);
              appender.appendVarchar(srcIdx !== undefined ? (row.values[srcIdx] ?? '') : '');
            }
            appender.appendVarchar(row.sourceFile);
            appender.appendInteger(row.rowNum);
            appender.endRow();
            totalRowsLoaded++;
          }
        }
        appender.flushSync();
      } finally {
        appender.closeSync();
      }

      const sourceLabel =
        extractedBatches.length === 1
          ? extractedBatches[0].sourceLabel
          : `${extractedBatches[0].sourceLabel} 等 ${extractedBatches.length} 个同名表`;

      loadedTables.push({
        table: directive.table,
        sourceLabel,
        rowCount: totalRowsLoaded,
        isFallbackEmpty: false,
      });
    }

    // 2. Execute SQL statements in order, materializing @check and @view outputs
    const checks: ResultDatasetMeta[] = [];
    const views: ResultDatasetMeta[] = [];

    for (const stmt of parsed.statements) {
      if (stmt.kind === 'DDL_DML') {
        try {
          await this.conn.run(stmt.sql);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(
            `执行 SQL 语句 #${stmt.index + 1} 失败:\n${msg}\n--- SQL 片段 ---\n${stmt.sql.slice(0, 360)}`
          );
        }
      } else if (stmt.kind === 'CHECK' && stmt.check) {
        const tableName = `__chk_${stmt.check.id}`;
        try {
          await this.conn.run(
            `CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS (${stmt.sql})`
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(`执行核查规则 @check(${stmt.check.id}) 失败:\n${msg}`);
        }
        const meta = await this.inspectMaterializedDataset(
          stmt.check.id,
          'check',
          stmt.check.title,
          stmt.check.exportSheet || stmt.check.title,
          tableName,
          stmt.check.level
        );
        checks.push(meta);
        this.datasets.set(meta.id, meta);
      } else if (stmt.kind === 'VIEW' && stmt.view) {
        const tableName = `__view_${stmt.view.id}`;
        try {
          await this.conn.run(
            `CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS (${stmt.sql})`
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(`执行统计视图 @view(${stmt.view.id}) 失败:\n${msg}`);
        }
        const meta = await this.inspectMaterializedDataset(
          stmt.view.id,
          'view',
          stmt.view.title,
          stmt.view.exportSheet || stmt.view.title,
          tableName
        );
        views.push(meta);
        this.datasets.set(meta.id, meta);
      }
    }

    // 3. Validate presence of the 6 fixed UI contract views
    const warnings: string[] = [];
    for (const viewName of REQUIRED_UI_VIEWS) {
      const exists = await this.tableExists(viewName);
      if (!exists) {
        warnings.push(`SQL 模板未物化前端契约视图 "${viewName}"，相关展示功能将为空`);
      }
    }

    let neCount = 0;
    if (await this.tableExists('v_ui_ne_list')) {
      const reader = await this.conn.runAndReadAll('SELECT COUNT(*) AS cnt FROM v_ui_ne_list');
      const rows = reader.getRowObjectsJson();
      neCount = toNumber(rows[0]?.cnt, 0);
    }

    return {
      sessionId: this.sessionId,
      templateName: parsed.templateName,
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      loadedTables,
      checks,
      views,
      neCount,
      warnings,
    };
  }

  private async inspectMaterializedDataset(
    id: string,
    kind: 'check' | 'view',
    title: string,
    exportSheet: string,
    tableName: string,
    level?: ResultDatasetMeta['level']
  ): Promise<ResultDatasetMeta> {
    const conn = this.getConnection();
    const sampleReader = await conn.runAndReadAll(
      `SELECT * FROM ${quoteIdent(tableName)} LIMIT 0`
    );
    const columns = sampleReader.columnNames();
    const countReader = await conn.runAndReadAll(
      `SELECT COUNT(*) AS cnt FROM ${quoteIdent(tableName)}`
    );
    const rowCount = toNumber(countReader.getRowObjectsJson()[0]?.cnt, 0);

    return {
      id,
      kind,
      title,
      level,
      exportSheet,
      tableName,
      rowCount,
      columns,
    };
  }

  public async queryDataset(query: PagedTableQuery): Promise<PagedTableResult> {
    const conn = this.getConnection();
    const dataset = Array.from(this.datasets.values()).find(
      (d) => d.tableName === query.tableName
    );
    if (!dataset) {
      throw new Error(`未找到已物化的结果数据集: ${query.tableName}`);
    }

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.max(1, Math.min(500, query.pageSize || 50));
    const offset = (page - 1) * pageSize;
    const search = (query.search ?? '').trim();

    let whereSql = '';
    const params: string[] = [];
    if (search && dataset.columns.length > 0) {
      const conds = dataset.columns.map(
        (col) => `COALESCE(CAST(${quoteIdent(col)} AS VARCHAR), '') ILIKE $1`
      );
      whereSql = `WHERE ${conds.join(' OR ')}`;
      params.push(`%${search}%`);
    }

    const countReader = await conn.runAndReadAll(
      `SELECT COUNT(*) AS cnt FROM ${quoteIdent(dataset.tableName)} ${whereSql}`,
      params.length > 0 ? params : undefined
    );
    const total = toNumber(countReader.getRowObjectsJson()[0]?.cnt, 0);

    const dataReader = await conn.runAndReadAll(
      `SELECT * FROM ${quoteIdent(dataset.tableName)} ${whereSql} LIMIT ${pageSize} OFFSET ${offset}`,
      params.length > 0 ? params : undefined
    );
    const rows = dataReader.getRowObjectsJson() as Record<string, unknown>[];

    return {
      columns: dataset.columns,
      rows,
      total,
      page,
      pageSize,
    };
  }

  public async queryAllDatasetRows(
    tableName: string
  ): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
    const conn = this.getConnection();
    const reader = await conn.runAndReadAll(`SELECT * FROM ${quoteIdent(tableName)}`);
    return {
      columns: reader.columnNames(),
      rows: reader.getRowObjectsJson() as Record<string, unknown>[],
    };
  }

  public async queryNeList(query: NeListQuery): Promise<NeListResult> {
    const conn = this.getConnection();
    if (!(await this.tableExists('v_ui_ne_list'))) {
      return {
        items: [],
        dynamicColumns: [],
        total: 0,
        page: 1,
        pageSize: query.pageSize || 50,
      };
    }

    const reader = await conn.runAndReadAll(
      'SELECT ne_id, ext_json FROM v_ui_ne_list ORDER BY ne_id'
    );
    const rawRows = reader.getRowObjectsJson() as Record<string, unknown>[];

    const dynamicKeySet = new Set<string>();
    const allItems: UiNeListRow[] = rawRows.map((row) => {
      const ext = safeParseJson<Record<string, unknown>>(row.ext_json, {});
      for (const k of Object.keys(ext)) {
        dynamicKeySet.add(k);
      }
      return {
        ne_id: toStringVal(row.ne_id),
        ext,
      };
    });

    const search = (query.search ?? '').trim().toLowerCase();
    const filtered = search
      ? allItems.filter((item) => {
          if (item.ne_id.toLowerCase().includes(search)) return true;
          return Object.values(item.ext).some((v) =>
            String(v ?? '')
              .toLowerCase()
              .includes(search)
          );
        })
      : allItems;

    // Optional full-dataset sorting before pagination (numeric-aware + zh-CN localeCompare)
    const sortBy = (query.sortBy ?? '').trim();
    const sortDir = query.sortDir === 'desc' ? -1 : 1;
    const sorted = sortBy
      ? [...filtered].sort((a, b) => {
          const rawA = sortBy === 'ne_id' ? a.ne_id : a.ext[sortBy];
          const rawB = sortBy === 'ne_id' ? b.ne_id : b.ext[sortBy];
          const emptyA = rawA === null || rawA === undefined || String(rawA).trim() === '' || rawA === '—';
          const emptyB = rawB === null || rawB === undefined || String(rawB).trim() === '' || rawB === '—';
          if (emptyA && emptyB) return 0;
          if (emptyA) return 1;
          if (emptyB) return -1;

          const numA = Number(String(rawA).replace(/[%M]$/i, ''));
          const numB = Number(String(rawB).replace(/[%M]$/i, ''));
          if (Number.isFinite(numA) && Number.isFinite(numB)) {
            if (numA !== numB) return (numA - numB) * sortDir;
          }
          return (
            String(rawA).localeCompare(String(rawB), 'zh-CN', { numeric: true }) * sortDir
          );
        })
      : filtered;

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.max(1, Math.min(500, query.pageSize || 50));
    const offset = (page - 1) * pageSize;

    return {
      items: sorted.slice(offset, offset + pageSize),
      dynamicColumns: Array.from(dynamicKeySet),
      total: sorted.length,
      page,
      pageSize,
    };
  }

  public async queryNeTopology(neId: string): Promise<NeTopologyPayload> {
    const conn = this.getConnection();

    // 1. NE ext info
    let neExt: Record<string, unknown> = {};
    if (await this.tableExists('v_ui_ne_list')) {
      const r = await conn.runAndReadAll(
        'SELECT ext_json FROM v_ui_ne_list WHERE CAST(ne_id AS VARCHAR) = $1 LIMIT 1',
        [neId]
      );
      const row = r.getRowObjectsJson()[0] as Record<string, unknown> | undefined;
      if (row) {
        neExt = safeParseJson<Record<string, unknown>>(row.ext_json, {});
      }
    }

    // 2. Pools
    const pools: UiPool[] = [];
    if (await this.tableExists('v_ui_pools')) {
      const r = await conn.runAndReadAll(
        'SELECT * FROM v_ui_pools WHERE CAST(ne_id AS VARCHAR) = $1 ORDER BY pool_id',
        [neId]
      );
      for (const row of r.getRowObjectsJson() as Record<string, unknown>[]) {
        pools.push({
          ne_id: toStringVal(row.ne_id),
          pool_id: toStringVal(row.pool_id),
          pool_name: toStringVal(row.pool_name),
          total_capacity: toStringVal(row.total_capacity),
          configured_capacity: toStringVal(row.configured_capacity),
          configured_ratio: toNumber(row.configured_ratio, 0),
          alerts: safeParseJson<AlertItem[]>(row.alerts_json, []),
          trace: safeParseJson<TraceItem[]>(row.trace_json, []),
          ext: safeParseJson<Record<string, unknown>>(row.ext_json, {}),
        });
      }
    }

    // 3. Boards
    const boards: UiBoard[] = [];
    if (await this.tableExists('v_ui_boards')) {
      const r = await conn.runAndReadAll(
        'SELECT * FROM v_ui_boards WHERE CAST(ne_id AS VARCHAR) = $1 ORDER BY board_id',
        [neId]
      );
      for (const row of r.getRowObjectsJson() as Record<string, unknown>[]) {
        boards.push({
          ne_id: toStringVal(row.ne_id),
          board_id: toStringVal(row.board_id),
          pool_id: toNullableString(row.pool_id),
          slot_label: toStringVal(row.slot_label),
          board_model: toStringVal(row.board_model),
          capacity_label: toStringVal(row.capacity_label),
          configured_capacity: toStringVal(row.configured_capacity),
          configured_ratio: toNumber(row.configured_ratio, 0),
          ports: safeParseJson<PortInfo[]>(row.ports_json, []),
          alerts: safeParseJson<AlertItem[]>(row.alerts_json, []),
          trace: safeParseJson<TraceItem[]>(row.trace_json, []),
          ext: safeParseJson<Record<string, unknown>>(row.ext_json, {}),
        });
      }
    }

    // 4. RF Units
    const rfUnits: UiRfUnit[] = [];
    if (await this.tableExists('v_ui_rf_units')) {
      const r = await conn.runAndReadAll(
        'SELECT * FROM v_ui_rf_units WHERE CAST(ne_id AS VARCHAR) = $1 ORDER BY rf_id',
        [neId]
      );
      for (const row of r.getRowObjectsJson() as Record<string, unknown>[]) {
        const unitTypeTrimmed = toStringVal(row.unit_type, 'RRU').trim();
        const unitTypeUpper = unitTypeTrimmed.toUpperCase();
        const unit_type: RfUnitType =
          unitTypeUpper === 'AAU' ||
          unitTypeUpper === 'RRU' ||
          unitTypeUpper === 'PB' ||
          unitTypeUpper === 'PRRU'
            ? unitTypeUpper
            : unitTypeTrimmed || 'RRU';
        rfUnits.push({
          ne_id: toStringVal(row.ne_id),
          rf_id: toStringVal(row.rf_id),
          unit_type,
          label: toStringVal(row.label),
          capability_label: toStringVal(row.capability_label),
          configured_capacity: toStringVal(row.configured_capacity),
          configured_ratio: toNumber(row.configured_ratio, 0),
          ports: safeParseJson<PortInfo[]>(row.ports_json, []),
          alerts: safeParseJson<AlertItem[]>(row.alerts_json, []),
          trace: safeParseJson<TraceItem[]>(row.trace_json, []),
          ext: safeParseJson<Record<string, unknown>>(row.ext_json, {}),
        });
      }
    }

    // 5. Fibers
    const fibers: UiFiber[] = [];
    if (await this.tableExists('v_ui_fibers')) {
      const r = await conn.runAndReadAll(
        'SELECT * FROM v_ui_fibers WHERE CAST(ne_id AS VARCHAR) = $1 ORDER BY hop_no, edge_id',
        [neId]
      );
      for (const row of r.getRowObjectsJson() as Record<string, unknown>[]) {
        fibers.push({
          ne_id: toStringVal(row.ne_id),
          edge_id: toStringVal(row.edge_id),
          source_node: toStringVal(row.source_node),
          source_port: toStringVal(row.source_port),
          target_node: toStringVal(row.target_node),
          target_port: toStringVal(row.target_port),
          hop_no: toNumber(row.hop_no, 1),
          protocol: toStringVal(row.protocol, 'eCPRI'),
          config_rate: toStringVal(row.config_rate),
          alerts: safeParseJson<AlertItem[]>(row.alerts_json, []),
          trace: safeParseJson<TraceItem[]>(row.trace_json, []),
          ext: safeParseJson<Record<string, unknown>>(row.ext_json, {}),
        });
      }
    }

    // 6. Cells
    const cells: UiCell[] = [];
    if (await this.tableExists('v_ui_cells')) {
      const r = await conn.runAndReadAll(
        'SELECT * FROM v_ui_cells WHERE CAST(ne_id AS VARCHAR) = $1 ORDER BY cell_id',
        [neId]
      );
      for (const row of r.getRowObjectsJson() as Record<string, unknown>[]) {
        const roleRaw = toStringVal(row.super_role, 'NONE').toUpperCase();
        const super_role: SuperRole =
          roleRaw === 'PRIMARY' || roleRaw === 'SECONDARY' ? roleRaw : 'NONE';
        const refBoardId = toStringVal(row.ref_board_id);
        const phyBoardId = toStringVal(row.phy_board_id);
        const isCross =
          row.is_cross_board !== undefined && row.is_cross_board !== null
            ? toBool(row.is_cross_board)
            : Boolean(refBoardId && phyBoardId && refBoardId !== phyBoardId);

        cells.push({
          ne_id: toStringVal(row.ne_id),
          cell_id: toStringVal(row.cell_id),
          cell_name: toStringVal(row.cell_name),
          super_cell_id: toNullableString(row.super_cell_id),
          super_cell_name: toNullableString(row.super_cell_name),
          super_role,
          rf_ids: safeParseJson<string[]>(row.rf_ids, []),
          ref_board_id: refBoardId,
          ref_pool_id: toNullableString(row.ref_pool_id),
          phy_board_id: phyBoardId,
          is_cross_board: isCross,
          configured_bandwidth: toStringVal(row.configured_bandwidth),
          alerts: safeParseJson<AlertItem[]>(row.alerts_json, []),
          trace: safeParseJson<TraceItem[]>(row.trace_json, []),
          ext: safeParseJson<Record<string, unknown>>(row.ext_json, {}),
        });
      }
    }

    return {
      ne_id: neId,
      ne_ext: neExt,
      pools,
      boards,
      rfUnits,
      fibers,
      cells,
    };
  }
}

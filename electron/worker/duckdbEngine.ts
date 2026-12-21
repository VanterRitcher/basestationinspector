import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import crypto from 'node:crypto';
import path from 'node:path';
import type {
  AlertItem,
  BuildSummary,
  ColumnFilterSpec,
  CompiledRuleSummary,
  ConfirmedSourceMapping,
  MoCatalogEntry,
  MoInstancesQuery,
  MoInstancesResult,
  MoLdnInspectResult,
  MoRefEdge,
  MoTreeSummaryNode,
  NeDetailPanelMeta,
  NeListQuery,
  NeListResult,
  NeTopologyPayload,
  PagedTableQuery,
  PagedTableResult,
  PlatformKind,
  PortInfo,
  PreflightResult,
  ResultDatasetMeta,
  RfUnitType,
  SessionCapabilities,
  SourceDirective,
  SuperRole,
  TraceItem,
  UiBoard,
  UiCell,
  UiFiber,
  UiNeListRow,
  UiPool,
  UiRfUnit,
  VizPanelMeta,
} from '@shared/types';
import { parseSqlTemplateFile } from './sqlParser';
import {
  matchDirectivesToCandidates,
  resolveSheetHeadersAsync,
  scanFileToCandidatesAsync,
  streamSheetRowsAsync,
  type ParsedSheetData,
} from './fileLoader';
import { FastXlsxSession } from './fastXlsxReader';
import {
  buildMoTreeInDuckDB,
  createFallbackNeListFromMoSeed,
  parseLdn,
} from './moTreeBuilder';
import { isRulePackPath, loadRulePack } from './rulePackLoader';
import {
  compileYamlRule,
  compileYamlView,
  type CompileContext,
  type TableSchemaInfo,
} from './ruleCompiler';
import { runSdrBoardReclaimAnalysis } from './sdrReclaimAnalyzer';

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

const INTERNAL_HIDDEN_COLUMNS = new Set(['_ne_id']);
const MAX_DISTINCT_FILTER_VALUES = 200;

function cellToFilterString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val).trim();
}

function compareDisplayValues(rawA: unknown, rawB: unknown, dir: 1 | -1): number {
  const strA = cellToFilterString(rawA);
  const strB = cellToFilterString(rawB);
  const emptyA = strA === '' || strA === '—';
  const emptyB = strB === '' || strB === '—';
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;

  const numA = Number(strA.replace(/[%M]$/i, ''));
  const numB = Number(strB.replace(/[%M]$/i, ''));
  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
    return (numA - numB) * dir;
  }
  return strA.localeCompare(strB, 'zh-CN', { numeric: true }) * dir;
}

function matchesColumnFilters(
  getVal: (col: string) => unknown,
  filters?: Record<string, ColumnFilterSpec>
): boolean {
  if (!filters) return true;
  for (const [col, spec] of Object.entries(filters)) {
    if (!spec) continue;
    const valStr = cellToFilterString(getVal(col));
    if (spec.values && spec.values.length > 0) {
      if (!spec.values.includes(valStr)) return false;
    }
    const kw = (spec.keyword ?? '').trim().toLowerCase();
    if (kw && !valStr.toLowerCase().includes(kw)) {
      return false;
    }
  }
  return true;
}

function collectDistinctValues(
  columns: string[],
  rowCount: number,
  getCell: (rowIndex: number, col: string) => unknown
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const col of columns) {
    const set = new Set<string>();
    for (let i = 0; i < rowCount; i++) {
      const s = cellToFilterString(getCell(i, col));
      set.add(s);
      if (set.size >= MAX_DISTINCT_FILTER_VALUES) break;
    }
    result[col] = Array.from(set).sort((a, b) => compareDisplayValues(a, b, 1));
  }
  return result;
}

export class InMemoryDuckDBEngine {
  private instance: DuckDBInstance | null = null;
  private conn: DuckDBConnection | null = null;
  private sessionId: string | null = null;
  private cachedSheets = new Map<string, ParsedSheetData>();
  private filePlatformHints: Record<string, PlatformKind> = {};
  private datasets = new Map<string, ResultDatasetMeta>();
  private moCatalog: MoCatalogEntry[] = [];
  private moTreeSummary: MoTreeSummaryNode[] = [];
  private currentCapabilities: SessionCapabilities | null = null;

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
    this.filePlatformHints = {};
    this.datasets.clear();
    this.moCatalog = [];
    this.moTreeSummary = [];
    this.currentCapabilities = null;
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

  public async preflight(
    sqlPath: string,
    dataFilePaths: string[],
    filePlatformHints?: Record<string, PlatformKind>
  ): Promise<PreflightResult> {
    this.cachedSheets.clear();
    this.filePlatformHints = filePlatformHints ? { ...filePlatformHints } : {};
    const allParsedSheets: ParsedSheetData[] = [];
    for (const fp of dataFilePaths) {
      const sheets = await scanFileToCandidatesAsync(fp, this.filePlatformHints[fp]);
      for (const item of sheets) {
        this.cachedSheets.set(item.candidate.id, item);
        allParsedSheets.push(item);
      }
    }

    if (isRulePackPath(sqlPath)) {
      const pack = loadRulePack(sqlPath);
      const mappings = matchDirectivesToCandidates(pack.sources, allParsedSheets);
      return {
        template: {
          templateName: `${pack.meta.name} (v${pack.meta.version})`,
          templatePath: pack.meta.manifestPath,
          templateKind: 'rule-pack',
          rulePackMeta: pack.meta,
          sources: pack.sources,
          checksCount: pack.meta.ruleCount,
          viewsCount: pack.meta.viewCount,
        },
        candidates: allParsedSheets.map((s) => s.candidate),
        mappings,
      };
    }

    const parsed = parseSqlTemplateFile(sqlPath);
    const mappings = matchDirectivesToCandidates(parsed.sources, allParsedSheets);

    return {
      template: {
        templateName: parsed.templateName,
        templatePath: parsed.templatePath,
        templateKind: 'sql',
        sources: parsed.sources,
        checksCount: parsed.checks.length,
        viewsCount: parsed.views.length,
      },
      candidates: allParsedSheets.map((s) => s.candidate),
      mappings,
    };
  }

  private async loadSourceDirectives(
    conn: DuckDBConnection,
    sources: SourceDirective[],
    confirmedMappings: ConfirmedSourceMapping[],
    xlsxSessions?: Map<string, FastXlsxSession>,
    reusableMoTables?: Map<string, { tableName: string; headers: string[]; headerRowIndex: number }>
  ): Promise<BuildSummary['loadedTables']> {
    const mappingByTable = new Map<string, ConfirmedSourceMapping>();
    for (const m of confirmedMappings) {
      mappingByTable.set(m.table, m);
    }

    const ownSessions = !xlsxSessions;
    const sessionMap = xlsxSessions ?? new Map<string, FastXlsxSession>();
    const getSessionFor = async (fp: string): Promise<FastXlsxSession | undefined> => {
      if (path.extname(fp).toLowerCase() !== '.xlsx') return undefined;
      let sess = sessionMap.get(fp);
      if (!sess) {
        sess = await FastXlsxSession.open(fp);
        sessionMap.set(fp, sess);
      }
      return sess;
    };

    const loadedTables: BuildSummary['loadedTables'] = [];

    try {
      for (const directive of sources) {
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
          await conn.run(
            `CREATE OR REPLACE TABLE ${quoteIdent(directive.table)} (${colDefs.join(', ')})`
          );
          loadedTables.push({
            table: directive.table,
            sourceLabel: '（可选缺省空壳表）',
            rowCount: 0,
            isFallbackEmpty: true,
          });
          continue;
        }

        // Resolve candidate metadata & headers without buffering full sheet rows in JS RAM
        const resolvedSources: Array<{
          cid: string;
          sheetData: ParsedSheetData;
          headerRowIndex: number;
          headers: string[];
          reusableTable?: { tableName: string; headers: string[] };
        }> = [];
        const unifiedHeaderSet = new Set<string>();

        for (let idx = 0; idx < candidateIds.length; idx++) {
          const cid = candidateIds[idx];
          let sheetData = this.cachedSheets.get(cid);
          if (!sheetData) {
            const [filePath] = cid.split('::');
            const rescanned = await scanFileToCandidatesAsync(
              filePath,
              this.filePlatformHints[filePath]
            );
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

          const reusable = reusableMoTables?.get(cid);
          let headers: string[];
          let canReuse = false;
          if (reusable && reusable.headerRowIndex === headerRowIndex) {
            headers = reusable.headers;
            canReuse = true;
          } else {
            const sess = await getSessionFor(sheetData.candidate.filePath);
            headers = await resolveSheetHeadersAsync(sheetData, headerRowIndex, sess);
          }

          for (const h of headers) {
            if (h && h !== '_source_file' && h !== '_row_num') {
              unifiedHeaderSet.add(h);
            }
          }
          resolvedSources.push({
            cid,
            sheetData,
            headerRowIndex,
            headers,
            reusableTable: canReuse ? { tableName: reusable!.tableName, headers } : undefined,
          });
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

        await conn.run(
          `CREATE OR REPLACE TABLE ${quoteIdent(directive.table)} (${colDefs.join(', ')})`
        );

        let totalRowsLoaded = 0;
        let firstSourceLabel = '';

        // 1) Zero-copy in-DuckDB INSERT for any sheet already streamed into an MO/DICT table
        for (const src of resolvedSources) {
          if (!src.reusableTable) continue;
          const availSet = new Set(src.reusableTable.headers);
          const selectCols = [
            ...unifiedHeaders.map((h) => (availSet.has(h) ? quoteIdent(h) : `''`)),
            `${quoteIdent('_source_file')}`,
            `${quoteIdent('_row_num')}`,
          ];
          await conn.run(
            `INSERT INTO ${quoteIdent(directive.table)} SELECT ${selectCols.join(', ')} FROM ${quoteIdent(src.reusableTable.tableName)}`
          );
          const cntReader = await conn.runAndReadAll(
            `SELECT COUNT(*) AS cnt FROM ${quoteIdent(src.reusableTable.tableName)}`
          );
          totalRowsLoaded += toNumber(cntReader.getRowObjectsJson()[0]?.cnt, 0);
          if (!firstSourceLabel) firstSourceLabel = src.sheetData.candidate.displayName;
        }

        // 2) Streaming direct-to-DuckDB Appender for remaining sheets (zero full-sheet JS arrays!)
        const toStream = resolvedSources.filter((s) => !s.reusableTable);
        if (toStream.length > 0) {
          const appender = await conn.createAppender(directive.table);
          try {
            for (const src of toStream) {
              const idxByCol = new Map<string, number>();
              src.headers.forEach((h, i) => idxByCol.set(h, i));
              const headerSrcIndices = unifiedHeaders.map((h) => idxByCol.get(h) ?? -1);
              const sess = await getSessionFor(src.sheetData.candidate.filePath);

              const streamRes = await streamSheetRowsAsync(
                src.sheetData,
                src.headerRowIndex,
                (rowVals, sourceFile, rowNum) => {
                  for (let ci = 0; ci < headerSrcIndices.length; ci++) {
                    const sIdx = headerSrcIndices[ci];
                    appender.appendVarchar(sIdx >= 0 ? (rowVals[sIdx] ?? '') : '');
                  }
                  appender.appendVarchar(sourceFile);
                  appender.appendInteger(rowNum);
                  appender.endRow();
                  totalRowsLoaded++;
                },
                sess
              );
              if (!firstSourceLabel) firstSourceLabel = streamRes.sourceLabel;
            }
            appender.flushSync();
          } finally {
            appender.closeSync();
          }
        }

        const sourceLabel =
          resolvedSources.length === 1
            ? firstSourceLabel || resolvedSources[0].sheetData.candidate.displayName
            : `${firstSourceLabel || resolvedSources[0].sheetData.candidate.displayName} 等 ${resolvedSources.length} 个同名表`;

        loadedTables.push({
          table: directive.table,
          sourceLabel,
          rowCount: totalRowsLoaded,
          isFallbackEmpty: false,
        });
      }
    } finally {
      if (ownSessions) {
        for (const s of sessionMap.values()) s.close();
        sessionMap.clear();
      }
    }

    return loadedTables;
  }

  private async buildCompileContext(conn: DuckDBConnection): Promise<CompileContext> {
    const tablesByName = new Map<string, TableSchemaInfo>();
    const catalogByTable = new Map<string, MoCatalogEntry>();
    for (const entry of this.moCatalog) {
      catalogByTable.set(entry.tableName, entry);
    }

    const reader = await conn.runAndReadAll(`
      SELECT table_name, column_name
      FROM duckdb_columns()
      WHERE schema_name = 'main'
      ORDER BY table_name, column_index
    `);
    const colRows = reader.getRowObjectsJson() as Record<string, unknown>[];
    for (const r of colRows) {
      const tName = toStringVal(r.table_name);
      const cName = toStringVal(r.column_name);
      if (!tName || !cName) continue;
      let info = tablesByName.get(tName);
      if (!info) {
        const cat = catalogByTable.get(tName);
        info = {
          tableName: tName,
          columns: [],
          platform: cat?.platform,
          mocPath: cat?.mocPath ?? null,
          sheetName: cat?.sheetName,
        };
        tablesByName.set(tName, info);
      }
      info.columns.push(cName);
    }

    return {
      tablesByName,
      moCatalog: this.moCatalog,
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
    if (isRulePackPath(sqlPath)) {
      return this.executeRulePack(sqlPath, confirmedMappings);
    }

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

    // 1. Load raw source tables (with automatic `_source_file` and `_row_num` trace columns)
    const loadedTables = await this.loadSourceDirectives(
      this.conn,
      parsed.sources,
      confirmedMappings
    );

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

    // 3. Index ONLY matched sheets into MO tree tables (avoids parsing unused huge sheets in 150MB+ files)
    this.moCatalog = [];
    this.moTreeSummary = [];
    let activePlatforms: PlatformKind[] = [];
    let discoveredMoCount = 0;
    let danglingRefCount = 0;
    const matchedCidSet = new Set<string>();
    for (const m of confirmedMappings) {
      if (m.candidateId) matchedCidSet.add(m.candidateId);
      if (m.candidateIds) {
        for (const cid of m.candidateIds) if (cid) matchedCidSet.add(cid);
      }
    }
    const sheetsToIndex =
      matchedCidSet.size > 0
        ? Array.from(this.cachedSheets.values()).filter((s) => matchedCidSet.has(s.candidate.id))
        : Array.from(this.cachedSheets.values());
    if (sheetsToIndex.length > 0) {
      const moOut = await buildMoTreeInDuckDB(this.conn, sheetsToIndex, {
        buildFallbackNeList: false,
      });
      this.moCatalog = moOut.catalog;
      this.moTreeSummary = moOut.tree;
      activePlatforms = moOut.activePlatforms;
      discoveredMoCount = moOut.discoveredMoCount;
      danglingRefCount = moOut.danglingRefCount;
    }

    // 4. Capability detection (decoupled from rigid 6-view requirement)
    const warnings: string[] = [];
    const capabilities = await this.detectSessionCapabilities(
      'sql-template',
      activePlatforms,
      discoveredMoCount,
      danglingRefCount
    );
    this.currentCapabilities = capabilities;

    let neCount = 0;
    if (capabilities.hasNeList) {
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
      capabilities,
      moCatalog: this.moCatalog,
      moTreeSummary: this.moTreeSummary,
    };
  }

  /**
   * Stage 2 YAML + SQL Rule Pack Engine execution:
   * 1. Ingests all Excel/CSV sheets into MO Tree (`_mo_catalog`, `_mo_tree_nodes`, `_mo_ref_edges`)
   *    honoring `mo_schema.yaml` custom MO declarations.
   * 2. Binds any explicit `manifest.yaml` `sources` aliases (with optional fallback empty tables).
   * 3. Executes ordered `queries/*.sql` scripts (DDL/DML, `@check`, `@view`).
   * 4. Compiles & runs declarative `rules.yaml` rules (gracefully skipping missing MOs).
   * 5. Compiles & runs `views.yaml` views + `viz_panels` / `ne_panels`.
   * 6. Auto-attaches fallback `v_ui_ne_list` if SQL didn't create one, and optional dangling check.
   */
  public async executeRulePack(
    packPath: string,
    confirmedMappings?: ConfirmedSourceMapping[],
    dataFilePaths?: string[],
    filePlatformHints?: Record<string, PlatformKind>
  ): Promise<BuildSummary> {
    const startMs = Date.now();
    const pack = loadRulePack(packPath);

    if (filePlatformHints) {
      this.filePlatformHints = { ...filePlatformHints };
    }
    if (dataFilePaths && dataFilePaths.length > 0) {
      this.cachedSheets.clear();
      for (const fp of dataFilePaths) {
        const sheets = await scanFileToCandidatesAsync(fp, this.filePlatformHints[fp]);
        for (const item of sheets) {
          this.cachedSheets.set(item.candidate.id, item);
        }
      }
    }

    if (this.cachedSheets.size === 0) {
      throw new Error('请至少导入一个网管导出 Excel / CSV 数据文件');
    }

    const allParsedSheets = Array.from(this.cachedSheets.values());

    let effectiveMappings = confirmedMappings;
    if (!effectiveMappings && pack.sources.length > 0) {
      const autoMatched = matchDirectivesToCandidates(pack.sources, allParsedSheets);
      effectiveMappings = autoMatched.map((m) => ({
        table: m.directive.table,
        candidateId: m.matchedCandidateId,
        candidateIds: m.matchedCandidateIds,
        headerRowIndex: m.headerRowIndex,
      }));
    }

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
    this.moCatalog = [];
    this.moTreeSummary = [];

    this.instance = await DuckDBInstance.create(':memory:');
    this.conn = await this.instance.connect();
    this.sessionId = crypto.randomUUID();

    // Determine whether this Rule Pack is self-contained on its declared `manifest.sources`
    // (like `rules/itbbu_sdr_inspection/`), allowing us to skip unused massive sheets in 150MB+ workbooks!
    const referencesArbitraryMo =
      pack.sources.length === 0 ||
      pack.rules.some((r) => Boolean(r.moc || r.target_moc || r.join_moc)) ||
      pack.viewsConfig.views.some((v) => Boolean(v.moc)) ||
      pack.queries.some((q) => q.statements.some((s) => /\b(mo_|_mo_)/i.test(s.sql)));

    const mappedCandidateIds = new Set<string>();
    for (const m of effectiveMappings ?? []) {
      if (m.candidateId) mappedCandidateIds.add(m.candidateId);
      if (m.candidateIds) {
        for (const cid of m.candidateIds) if (cid) mappedCandidateIds.add(cid);
      }
    }

    const sheetsForMoTree =
      !referencesArbitraryMo && mappedCandidateIds.size > 0
        ? allParsedSheets.filter((s) => mappedCandidateIds.has(s.candidate.id))
        : allParsedSheets;

    // Share open FastXlsxSessions across Step 1 + Step 2 so each .xlsx file is opened at most once
    const sharedSessions = new Map<string, FastXlsxSession>();
    let moOut: Awaited<ReturnType<typeof buildMoTreeInDuckDB>>;
    let aliasLoadedTables: BuildSummary['loadedTables'];
    try {
      // 1. Stream required sheets ONCE into DuckDB MO/DICT tables & resolve MO ref edges inside DuckDB C++
      moOut = await buildMoTreeInDuckDB(this.conn, sheetsForMoTree, {
        buildFallbackNeList: false,
        customMoSchema: pack.moSchema,
        xlsxSessions: sharedSessions,
      });
      this.moCatalog = moOut.catalog;
      this.moTreeSummary = moOut.tree;

      // 2. Materialize explicit manifest.sources aliases (zero-copy in-DuckDB reuse from Step 1!)
      aliasLoadedTables =
        pack.sources.length > 0
          ? await this.loadSourceDirectives(
              this.conn,
              pack.sources,
              effectiveMappings ?? [],
              sharedSessions,
              moOut.candidateTableMap
            )
          : [];
    } finally {
      for (const s of sharedSessions.values()) s.close();
      sharedSessions.clear();
    }

    // Combine loaded table list (aliases first, then non-duplicate MO tables)
    const seenLoadedNames = new Set(aliasLoadedTables.map((t) => t.table));
    const loadedTables: BuildSummary['loadedTables'] = [
      ...aliasLoadedTables,
      ...moOut.loadedTables.filter((t) => !seenLoadedNames.has(t.table)),
    ];

    const checks: ResultDatasetMeta[] = [];
    const views: ResultDatasetMeta[] = [];
    const warnings: string[] = [];
    const compiledRules: CompiledRuleSummary[] = [];

    // 3. Execute ordered queries/*.sql scripts
    for (const q of pack.queries) {
      for (const stmt of q.statements) {
        if (stmt.kind === 'DDL_DML') {
          try {
            await this.conn.run(stmt.sql);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(
              `执行规则包脚本 "${q.templateName}" 语句 #${stmt.index + 1} 失败:\n${msg}\n--- SQL 片段 ---\n${stmt.sql.slice(0, 360)}`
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
            throw new Error(
              `执行规则包脚本 "${q.templateName}" @check(${stmt.check.id}) 失败:\n${msg}`
            );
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
            throw new Error(
              `执行规则包脚本 "${q.templateName}" @view(${stmt.view.id}) 失败:\n${msg}`
            );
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
    }

    // 4. Refresh compile context from DuckDB (covers MO tables, source aliases, AND query-created tables/views!)
    const compileCtx = await this.buildCompileContext(this.conn);

    // 5. Compile & execute declarative YAML rules (with graceful skip on missing MOs)
    for (const rule of pack.rules) {
      const severity = rule.severity ?? 'WARN';
      const outcome = compileYamlRule(rule, compileCtx);
      if (!outcome.ok || !outcome.sql) {
        const reason = outcome.skipReason || '目标表未导入';
        compiledRules.push({
          id: rule.id,
          title: rule.title,
          type: rule.type,
          severity,
          status: 'SKIPPED',
          rowCount: 0,
          skipReason: reason,
        });
        warnings.push(`已跳过规则「${rule.title}」(${rule.id})：${reason}`);
        continue;
      }

      const tableName = `__chk_${rule.id}`;
      try {
        await this.conn.run(`CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS (${outcome.sql})`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `执行 YAML 规则 "${rule.id}" (${rule.title}) 失败:\n${msg}\n--- 编译后 SQL ---\n${outcome.sql.slice(0, 420)}`
        );
      }

      const meta = await this.inspectMaterializedDataset(
        rule.id,
        'check',
        rule.title,
        rule.export_sheet || rule.title,
        tableName,
        severity
      );
      checks.push(meta);
      this.datasets.set(meta.id, meta);
      compiledRules.push({
        id: rule.id,
        title: rule.title,
        type: rule.type,
        severity,
        status: 'EXECUTED',
        targetTable: outcome.targetTable,
        rowCount: meta.rowCount,
        compiledSql: outcome.sql,
      });
    }

    // 6. Auto-attach built-in dangling LDN reference check unless disabled in manifest.yaml
    if (
      pack.meta.autoDanglingCheck &&
      moOut.danglingCheckMeta &&
      !this.datasets.has(moOut.danglingCheckMeta.id)
    ) {
      checks.push(moOut.danglingCheckMeta);
      this.datasets.set(moOut.danglingCheckMeta.id, moOut.danglingCheckMeta);
    }

    // 7. Compile & materialize declarative views from views.yaml
    for (const viewSpec of pack.viewsConfig.views) {
      const outcome = compileYamlView(viewSpec, compileCtx);
      if (!outcome.ok || !outcome.sql) {
        warnings.push(
          `已跳过视图「${viewSpec.title}」(${viewSpec.id})：${outcome.skipReason || '目标表未导入'}`
        );
        continue;
      }

      const tableName = `__view_${viewSpec.id}`;
      try {
        await this.conn.run(`CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS (${outcome.sql})`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`执行 YAML 视图 "${viewSpec.id}" (${viewSpec.title}) 失败:\n${msg}`);
      }

      const meta = await this.inspectMaterializedDataset(
        viewSpec.id,
        'view',
        viewSpec.title,
        viewSpec.export_sheet || viewSpec.title,
        tableName
      );
      views.push(meta);
      this.datasets.set(meta.id, meta);
    }

    // 7.5 Run SDR physical board reclaim analysis when SDR CDM tables are present
    const sdrReclaimViews = await runSdrBoardReclaimAnalysis(this.conn);
    for (const rv of sdrReclaimViews) {
      views.push(rv);
      this.datasets.set(rv.id, rv);
    }

    // 8. Resolve declarative viz_panels & ne_panels from views.yaml
    const vizPanels: VizPanelMeta[] = [];
    for (const vp of pack.viewsConfig.viz_panels) {
      const ds = this.datasets.get(vp.source_view);
      const resolvedTable = ds?.tableName ?? vp.source_view;
      if (await this.tableExists(resolvedTable)) {
        const cntReader = await this.conn.runAndReadAll(
          `SELECT COUNT(*) AS cnt FROM ${quoteIdent(resolvedTable)}`
        );
        const rowCount = toNumber(cntReader.getRowObjectsJson()[0]?.cnt, 0);
        vizPanels.push({
          id: vp.id,
          title: vp.title,
          vizType: vp.viz_type,
          chartKind: vp.chart_kind,
          tableName: resolvedTable,
          config: vp.config ?? {},
          rowCount,
        });
      }
    }

    const nePanels: NeDetailPanelMeta[] = [];
    for (const np of pack.viewsConfig.ne_panels) {
      const ds = this.datasets.get(np.source_view);
      const resolvedTable = ds?.tableName ?? np.source_view;
      if (await this.tableExists(resolvedTable)) {
        nePanels.push({
          id: np.id,
          title: np.title,
          panelType: np.panel_type,
          tableName: resolvedTable,
        });
      }
    }

    // 9. Guarantee v_ui_ne_list exists via fallback MO seed if SQL didn't create a custom one
    if (!(await this.tableExists('v_ui_ne_list')) && moOut.neCount > 0) {
      await createFallbackNeListFromMoSeed(this.conn);
    }

    const capabilities = await this.detectSessionCapabilities(
      'rule-pack',
      moOut.activePlatforms,
      moOut.discoveredMoCount,
      moOut.danglingRefCount,
      vizPanels,
      nePanels
    );
    this.currentCapabilities = capabilities;

    let neCount = moOut.neCount;
    if (capabilities.hasNeList) {
      const reader = await this.conn.runAndReadAll('SELECT COUNT(*) AS cnt FROM v_ui_ne_list');
      neCount = toNumber(reader.getRowObjectsJson()[0]?.cnt, 0);
    }

    return {
      sessionId: this.sessionId,
      templateName: `${pack.meta.name} (v${pack.meta.version})`,
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      loadedTables,
      checks,
      views,
      neCount,
      warnings,
      capabilities,
      moCatalog: this.moCatalog,
      moTreeSummary: this.moTreeSummary,
      rulePackMeta: pack.meta,
      compiledRules,
    };
  }

  /**
   * Stage 1 pure MO Tree Auto-Discovery Mode (zero SQL template required).
   * Scans all imported Excel/CSV files, parses `index` sheets for MOC routing,
   * auto-discovers unknown MO nodes & LDN references, and checks dangling references.
   */
  public async executeMoDiscovery(
    dataFilePaths: string[],
    filePlatformHints?: Record<string, PlatformKind>
  ): Promise<BuildSummary> {
    if (!dataFilePaths || dataFilePaths.length === 0) {
      throw new Error('请至少导入一个网管导出 Excel / CSV 数据文件');
    }

    const startMs = Date.now();
    this.cachedSheets.clear();
    this.filePlatformHints = filePlatformHints ? { ...filePlatformHints } : {};
    const allParsedSheets: ParsedSheetData[] = [];
    for (const fp of dataFilePaths) {
      const sheets = await scanFileToCandidatesAsync(fp, this.filePlatformHints[fp]);
      for (const item of sheets) {
        this.cachedSheets.set(item.candidate.id, item);
        allParsedSheets.push(item);
      }
    }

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

    this.instance = await DuckDBInstance.create(':memory:');
    this.conn = await this.instance.connect();
    this.sessionId = crypto.randomUUID();
    this.datasets.clear();
    this.moCatalog = [];
    this.moTreeSummary = [];

    const moOut = await buildMoTreeInDuckDB(this.conn, allParsedSheets, {
      buildFallbackNeList: true,
    });
    this.moCatalog = moOut.catalog;
    this.moTreeSummary = moOut.tree;

    const checks: ResultDatasetMeta[] = [];
    if (moOut.danglingCheckMeta) {
      checks.push(moOut.danglingCheckMeta);
      this.datasets.set(moOut.danglingCheckMeta.id, moOut.danglingCheckMeta);
    }

    await this.conn.run(`
      CREATE OR REPLACE TABLE __view_mo_catalog_overview AS
      SELECT
        platform AS "制式平台",
        table_role AS "表角色",
        sheet_name AS "工作表名",
        COALESCE(NULLIF(moc_path, ''), '—') AS "MOC路径",
        row_count AS "记录数",
        CASE WHEN is_auto_discovered THEN '自动发现新MO' ELSE '标准表' END AS "发现类型",
        source_label AS "来源文件"
      FROM _mo_catalog
      ORDER BY platform, table_role, moc_path, sheet_name
    `);
    const catalogViewMeta = await this.inspectMaterializedDataset(
      'mo_catalog_overview',
      'view',
      'MO 节点与数据表目录',
      'MO目录总览',
      '__view_mo_catalog_overview'
    );
    const views: ResultDatasetMeta[] = [catalogViewMeta];
    this.datasets.set(catalogViewMeta.id, catalogViewMeta);

    const capabilities = await this.detectSessionCapabilities(
      'mo-discovery',
      moOut.activePlatforms,
      moOut.discoveredMoCount,
      moOut.danglingRefCount
    );
    this.currentCapabilities = capabilities;

    const platLabel =
      moOut.activePlatforms.length > 0 ? moOut.activePlatforms.join(' + ') : '通用MO';

    return {
      sessionId: this.sessionId,
      templateName: `MO 树自动发现 (${platLabel})`,
      executedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      loadedTables: moOut.loadedTables,
      checks,
      views,
      neCount: moOut.neCount,
      warnings: [],
      capabilities,
      moCatalog: this.moCatalog,
      moTreeSummary: this.moTreeSummary,
    };
  }

  private async detectSessionCapabilities(
    mode: SessionCapabilities['mode'],
    activePlatforms: PlatformKind[],
    discoveredMoCount: number,
    danglingRefCount: number,
    vizPanels: VizPanelMeta[] = [],
    nePanels: NeDetailPanelMeta[] = []
  ): Promise<SessionCapabilities> {
    const [hasNeList, hasBoards, hasRfUnits, hasFibers, hasCells] = await Promise.all([
      this.tableExists('v_ui_ne_list'),
      this.tableExists('v_ui_boards'),
      this.tableExists('v_ui_rf_units'),
      this.tableExists('v_ui_fibers'),
      this.tableExists('v_ui_cells'),
    ]);

    return {
      mode,
      activePlatforms,
      hasNeList,
      hasTopology: hasBoards && hasRfUnits && hasFibers,
      hasCellTree: hasCells,
      hasMoTree: this.moCatalog.length > 0,
      discoveredMoCount,
      danglingRefCount,
      vizPanels,
      nePanels,
    };
  }

  public getCapabilities(): SessionCapabilities | null {
    return this.currentCapabilities;
  }

  public queryMoCatalog(): { catalog: MoCatalogEntry[]; tree: MoTreeSummaryNode[] } {
    return {
      catalog: this.moCatalog,
      tree: this.moTreeSummary,
    };
  }

  public async queryMoInstances(query: MoInstancesQuery): Promise<MoInstancesResult> {
    const conn = this.getConnection();
    const entry = this.moCatalog.find((c) => c.tableName === query.tableName);
    if (!entry) {
      throw new Error(`未找到 MO 数据表: ${query.tableName}`);
    }

    const reader = await conn.runAndReadAll(`SELECT * FROM ${quoteIdent(entry.tableName)}`);
    const allRows = reader.getRowObjectsJson() as Record<string, unknown>[];

    const neSet = new Set<string>();
    for (const r of allRows) {
      const nid = toStringVal(r._ne_id).trim();
      if (nid) neSet.add(nid);
    }
    const availableNeIds = Array.from(neSet).sort((a, b) =>
      a.localeCompare(b, 'zh-CN', { numeric: true })
    );

    const visibleCols = entry.columns;
    const neFilter = (query.neId ?? '').trim();
    const search = (query.search ?? '').trim().toLowerCase();

    const filtered = allRows.filter((row) => {
      if (neFilter && toStringVal(row._ne_id).trim() !== neFilter) return false;
      if (search) {
        const hit = visibleCols.some((c) => cellToFilterString(row[c]).toLowerCase().includes(search));
        if (!hit) return false;
      }
      return true;
    });

    const sortBy = (query.sortBy ?? '').trim();
    const sortDir: 1 | -1 = query.sortDir === 'desc' ? -1 : 1;
    const sorted =
      sortBy && visibleCols.includes(sortBy)
        ? [...filtered].sort((a, b) => compareDisplayValues(a[sortBy], b[sortBy], sortDir))
        : filtered;

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.max(1, Math.min(500, query.pageSize || 50));
    const offset = (page - 1) * pageSize;

    return {
      tableName: entry.tableName,
      entry,
      columns: visibleCols,
      refColumns: entry.refColumns,
      rows: sorted.slice(offset, offset + pageSize),
      total: sorted.length,
      page,
      pageSize,
      availableNeIds,
    };
  }

  public async inspectMoLdn(
    neId: string,
    ldn: string,
    preferredTable?: string
  ): Promise<MoLdnInspectResult> {
    const conn = this.getConnection();
    const cleanNeId = neId.trim();
    const cleanLdn = ldn.trim();

    const nodeReader = await conn.runAndReadAll(
      `SELECT ne_id, ldn, parent_ldn, moc_path, platform, table_name, sheet_name
       FROM _mo_tree_nodes
       WHERE ne_id = $1 AND ldn = $2`,
      [cleanNeId, cleanLdn]
    );
    const nodeRows = nodeReader.getRowObjectsJson() as Record<string, unknown>[];
    const pickedNode =
      (preferredTable ? nodeRows.find((r) => toStringVal(r.table_name) === preferredTable) : null) ??
      nodeRows[0] ??
      null;

    const outReader = await conn.runAndReadAll(
      `SELECT ne_id, src_table, src_sheet, src_ldn, src_col, raw_target, target_ldn,
              target_mo_class, target_table, target_sheet, target_exists, target_class_loaded
       FROM _mo_ref_edges
       WHERE ne_id = $1 AND src_ldn = $2
       ORDER BY src_col, target_ldn`,
      [cleanNeId, cleanLdn]
    );
    const inReader = await conn.runAndReadAll(
      `SELECT ne_id, src_table, src_sheet, src_ldn, src_col, raw_target, target_ldn,
              target_mo_class, target_table, target_sheet, target_exists, target_class_loaded
       FROM _mo_ref_edges
       WHERE ne_id = $1 AND target_ldn = $2
       ORDER BY src_sheet, src_ldn`,
      [cleanNeId, cleanLdn]
    );

    const mapEdge = (r: Record<string, unknown>): MoRefEdge => ({
      ne_id: toStringVal(r.ne_id),
      src_table: toStringVal(r.src_table),
      src_sheet: toStringVal(r.src_sheet),
      src_ldn: toStringVal(r.src_ldn),
      src_col: toStringVal(r.src_col),
      raw_target: toStringVal(r.raw_target),
      target_ldn: toStringVal(r.target_ldn),
      target_mo_class: toStringVal(r.target_mo_class),
      target_table: toNullableString(r.target_table),
      target_sheet: toNullableString(r.target_sheet),
      target_exists: toBool(r.target_exists),
      target_class_loaded: toBool(r.target_class_loaded),
    });

    const outgoingRefs = (outReader.getRowObjectsJson() as Record<string, unknown>[]).map(mapEdge);
    const incomingRefs = (inReader.getRowObjectsJson() as Record<string, unknown>[]).map(mapEdge);

    if (!pickedNode) {
      const parsed = parseLdn(cleanLdn);
      return {
        found: false,
        neId: cleanNeId,
        ldn: cleanLdn,
        tableName: null,
        sheetName: null,
        mocPath: null,
        platform: 'UNKNOWN',
        row: null,
        parentLdn: parsed.parentLdn || null,
        outgoingRefs,
        incomingRefs,
      };
    }

    const tableName = toStringVal(pickedNode.table_name);
    const entry = this.moCatalog.find((c) => c.tableName === tableName);
    let row: Record<string, unknown> | null = null;
    if (entry && entry.columns.includes('LDN')) {
      const rReader = await conn.runAndReadAll(
        `SELECT * FROM ${quoteIdent(tableName)} WHERE _ne_id = $1 AND "LDN" = $2 LIMIT 1`,
        [cleanNeId, cleanLdn]
      );
      row = (rReader.getRowObjectsJson() as Record<string, unknown>[])[0] ?? null;
    } else if (entry) {
      const rReader = await conn.runAndReadAll(
        `SELECT * FROM ${quoteIdent(tableName)} WHERE _ne_id = $1 LIMIT 1`,
        [cleanNeId]
      );
      row = (rReader.getRowObjectsJson() as Record<string, unknown>[])[0] ?? null;
    }

    return {
      found: true,
      neId: cleanNeId,
      ldn: cleanLdn,
      tableName,
      sheetName: toNullableString(pickedNode.sheet_name),
      mocPath: toNullableString(pickedNode.moc_path),
      platform: (toStringVal(pickedNode.platform, 'UNKNOWN') as PlatformKind) || 'UNKNOWN',
      row,
      parentLdn: toNullableString(pickedNode.parent_ldn),
      outgoingRefs,
      incomingRefs,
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

    const visibleColumns = dataset.columns.filter((c) => !INTERNAL_HIDDEN_COLUMNS.has(c));
    const dataReader = await conn.runAndReadAll(
      `SELECT * FROM ${quoteIdent(dataset.tableName)}`
    );
    const allRows = dataReader.getRowObjectsJson() as Record<string, unknown>[];

    const columnValues = collectDistinctValues(
      visibleColumns,
      allRows.length,
      (idx, col) => allRows[idx][col]
    );

    const search = (query.search ?? '').trim().toLowerCase();
    const filtered = allRows.filter((row) => {
      if (search) {
        const hit = visibleColumns.some((col) =>
          cellToFilterString(row[col]).toLowerCase().includes(search)
        );
        if (!hit) return false;
      }
      return matchesColumnFilters((col) => row[col], query.filters);
    });

    const sortBy = (query.sortBy ?? '').trim();
    const sortDir: 1 | -1 = query.sortDir === 'desc' ? -1 : 1;
    const sorted =
      sortBy && visibleColumns.includes(sortBy)
        ? [...filtered].sort((a, b) => compareDisplayValues(a[sortBy], b[sortBy], sortDir))
        : filtered;

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.max(1, Math.min(500, query.pageSize || 50));
    const offset = (page - 1) * pageSize;

    return {
      columns: visibleColumns,
      rows: sorted.slice(offset, offset + pageSize),
      columnValues,
      total: sorted.length,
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

    const dynamicColumns = Array.from(dynamicKeySet);
    const columnValues = collectDistinctValues(
      dynamicColumns,
      allItems.length,
      (idx, col) => allItems[idx].ext[col]
    );

    const search = (query.search ?? '').trim().toLowerCase();
    const filtered = allItems.filter((item) => {
      if (search) {
        const hit =
          item.ne_id.toLowerCase().includes(search) ||
          Object.values(item.ext).some((v) =>
            cellToFilterString(v).toLowerCase().includes(search)
          );
        if (!hit) return false;
      }
      return matchesColumnFilters(
        (col) => (col === 'ne_id' ? item.ne_id : item.ext[col]),
        query.filters
      );
    });

    // Full-dataset sorting before pagination (numeric-aware + zh-CN localeCompare)
    const sortBy = (query.sortBy ?? '').trim();
    const sortDir: 1 | -1 = query.sortDir === 'desc' ? -1 : 1;
    const sorted = sortBy
      ? [...filtered].sort((a, b) =>
          compareDisplayValues(
            sortBy === 'ne_id' ? a.ne_id : a.ext[sortBy],
            sortBy === 'ne_id' ? b.ne_id : b.ext[sortBy],
            sortDir
          )
        )
      : filtered;

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.max(1, Math.min(500, query.pageSize || 50));
    const offset = (page - 1) * pageSize;

    return {
      items: sorted.slice(offset, offset + pageSize),
      dynamicColumns,
      columnValues,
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

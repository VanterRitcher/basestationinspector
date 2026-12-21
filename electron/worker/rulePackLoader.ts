import fs from 'node:fs';
import path from 'node:path';
import { load as parseYaml } from 'js-yaml';
import type {
  CheckLevel,
  MoSchemaConfig,
  MoSchemaNodeDecl,
  ParsedSqlTemplate,
  PlatformKind,
  RulePackMeta,
  SourceDirective,
  TableRoleKind,
  YamlNePanelSpec,
  YamlRuleAssert,
  YamlRuleSpec,
  YamlRuleType,
  YamlViewSpec,
  YamlViewsConfig,
  YamlVizPanelSpec,
} from '@shared/types';
import { parseSqlTemplateFile } from './sqlParser';

export interface ParsedRulePack {
  meta: RulePackMeta;
  sources: SourceDirective[];
  moSchema: MoSchemaConfig;
  rules: YamlRuleSpec[];
  queries: ParsedSqlTemplate[];
  viewsConfig: YamlViewsConfig;
}

const VALID_RULE_TYPES = new Set<YamlRuleType>([
  'field_check',
  'range',
  'threshold',
  'enum',
  'not_empty',
  'regex',
  'unique',
  'expr',
  'cross_field',
  'ref_integrity',
  'cross_table_compare',
  'group_threshold',
]);

function normalizePlatform(raw: unknown): PlatformKind | undefined {
  if (typeof raw !== 'string') return undefined;
  const u = raw.trim().toUpperCase();
  if (u === 'ITBBU' || u === 'SDR' || u === 'DICT' || u === 'EXT' || u === 'UNKNOWN') {
    return u;
  }
  return undefined;
}

function normalizeSourcePlatform(raw: unknown): 'ITBBU' | 'SDR' | 'DICT' | 'EXT' | undefined {
  const p = normalizePlatform(raw);
  if (p === 'ITBBU' || p === 'SDR' || p === 'DICT' || p === 'EXT') return p;
  return undefined;
}

function normalizeLevel(raw: unknown): CheckLevel {
  const u = String(raw ?? 'WARN')
    .trim()
    .toUpperCase();
  if (u === 'ERROR' || u === 'WARN' || u === 'INFO') return u;
  return 'WARN';
}

function toStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function readYamlObject(filePath: string): Record<string, unknown> {
  const rawText = fs.readFileSync(filePath, 'utf-8');
  const parsed = parseYaml(rawText);
  if (parsed === null || parsed === undefined) return {};
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`YAML 文件格式无效（顶层需为对象映射）: ${filePath}`);
  }
  return parsed as Record<string, unknown>;
}

function findDirectManifest(dirPath: string): string | null {
  const yamlPath = path.join(dirPath, 'manifest.yaml');
  if (fs.existsSync(yamlPath) && fs.statSync(yamlPath).isFile()) return yamlPath;
  const ymlPath = path.join(dirPath, 'manifest.yml');
  if (fs.existsSync(ymlPath) && fs.statSync(ymlPath).isFile()) return ymlPath;
  return null;
}

/**
 * Resolves a rule pack directory or manifest.yaml/yml file path.
 * If the user picks a parent directory (e.g. `resources/rules`) containing exactly one
 * rule pack subdirectory, automatically resolves to that rule pack.
 * Returns null if the given path is not a rule pack (e.g. a .sql file).
 */
export function resolveRulePackManifest(targetPath: string): {
  packDir: string;
  manifestPath: string;
} | null {
  if (!targetPath || !fs.existsSync(targetPath)) return null;
  const stat = fs.statSync(targetPath);

  if (stat.isDirectory()) {
    const direct = findDirectManifest(targetPath);
    if (direct) {
      return { packDir: targetPath, manifestPath: direct };
    }

    // Check immediate child directories (and `rules/<pack>` if user picked `resources/` or app root)
    const searchDirs = [targetPath];
    const nestedRules = path.join(targetPath, 'rules');
    if (fs.existsSync(nestedRules) && fs.statSync(nestedRules).isDirectory()) {
      searchDirs.push(nestedRules);
    }
    const childPacks: Array<{ name: string; packDir: string; manifestPath: string }> = [];
    for (const base of searchDirs) {
      for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const subDir = path.join(base, entry.name);
        const subManifest = findDirectManifest(subDir);
        if (subManifest) {
          childPacks.push({ name: entry.name, packDir: subDir, manifestPath: subManifest });
        }
      }
    }
    if (childPacks.length === 1) {
      return { packDir: childPacks[0].packDir, manifestPath: childPacks[0].manifestPath };
    }
    if (childPacks.length > 1) {
      throw new Error(
        `所选目录下包含多个规则包，请进入并选择具体规则包目录：${childPacks.map((c) => c.name).join('、')}`
      );
    }
    return null;
  }

  const lower = targetPath.toLowerCase();
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
    return {
      packDir: path.dirname(targetPath),
      manifestPath: targetPath,
    };
  }
  return null;
}

export function isRulePackPath(targetPath: string): boolean {
  if (!targetPath || !fs.existsSync(targetPath)) return false;
  // Any directory must be handled by the rule pack loader (never as a .sql file)
  if (fs.statSync(targetPath).isDirectory()) return true;
  const lower = targetPath.toLowerCase();
  return lower.endsWith('.yaml') || lower.endsWith('.yml');
}

function parseSourcesFromManifest(rawSources: unknown): SourceDirective[] {
  if (!Array.isArray(rawSources)) return [];
  const result: SourceDirective[] = [];
  const seen = new Set<string>();

  for (const item of rawSources) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const table = String(obj.table ?? '').trim();
    if (!table) {
      throw new Error('manifest.yaml sources 项缺少必需字段 table');
    }
    if (seen.has(table)) {
      throw new Error(`manifest.yaml sources 存在重复 table: "${table}"`);
    }
    seen.add(table);

    const sheet = typeof obj.sheet === 'string' && obj.sheet.trim() ? obj.sheet.trim() : undefined;
    const sheetRegex =
      typeof obj.sheet_regex === 'string' && obj.sheet_regex.trim()
        ? obj.sheet_regex.trim()
        : undefined;
    const mocRaw = obj.moc ?? obj.moc_path;
    const mocPath = typeof mocRaw === 'string' && mocRaw.trim() ? mocRaw.trim() : undefined;
    const platform = normalizeSourcePlatform(obj.platform);
    const fileRegex =
      typeof obj.file_regex === 'string'
        ? obj.file_regex.trim()
        : sheet || sheetRegex || mocPath
          ? ''
          : '.*';
    const optional = Boolean(obj.optional ?? false);

    result.push({
      table,
      sheet,
      sheetRegex,
      mocPath,
      platform,
      fileRegex,
      mustCols: toStringArray(obj.must_cols),
      optional,
      fallbackCols: toStringArray(obj.fallback_cols),
      rawLine: `manifest.sources[${table}]`,
    });
  }
  return result;
}

function parseMoSchema(packDir: string, manifestObj: Record<string, unknown>): MoSchemaConfig {
  const nodes: MoSchemaNodeDecl[] = [];
  const schemaRef = manifestObj.mo_schema;
  let schemaObj: Record<string, unknown> | null = null;

  if (typeof schemaRef === 'string' && schemaRef.trim()) {
    const abs = path.resolve(packDir, schemaRef.trim());
    if (!fs.existsSync(abs)) {
      throw new Error(`manifest.yaml 指定的 mo_schema 文件不存在: ${abs}`);
    }
    schemaObj = readYamlObject(abs);
  } else if (schemaRef && typeof schemaRef === 'object' && !Array.isArray(schemaRef)) {
    schemaObj = schemaRef as Record<string, unknown>;
  } else {
    const defaultPath = path.join(packDir, 'mo_schema.yaml');
    const altPath = path.join(packDir, 'mo_schema.yml');
    if (fs.existsSync(defaultPath)) {
      schemaObj = readYamlObject(defaultPath);
    } else if (fs.existsSync(altPath)) {
      schemaObj = readYamlObject(altPath);
    }
  }

  const rawNodes = schemaObj?.nodes;
  if (Array.isArray(rawNodes)) {
    for (const n of rawNodes) {
      if (!n || typeof n !== 'object') continue;
      const obj = n as Record<string, unknown>;
      const moc = String(obj.moc ?? obj.moc_path ?? '').trim();
      if (!moc) continue;
      const rawRole = String(obj.table_role ?? '').trim().toUpperCase();
      const tableRole: TableRoleKind | undefined =
        rawRole === 'MO_NODE' || rawRole === 'DICT' || rawRole === 'EXT_TABLE'
          ? (rawRole as TableRoleKind)
          : undefined;
      nodes.push({
        moc: moc.startsWith('/') ? moc : `/${moc}`,
        platform: normalizePlatform(obj.platform),
        label: typeof obj.label === 'string' ? obj.label.trim() : undefined,
        key_cols: toStringArray(obj.key_cols),
        ref_cols: toStringArray(obj.ref_cols),
        table_role: tableRole,
      });
    }
  }

  return { nodes };
}

function parseSingleRule(raw: unknown, sourceFile: string): YamlRuleSpec {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`规则定义无效 (${sourceFile})`);
  }
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? '').trim();
  if (!id) {
    throw new Error(`规则缺少必需字段 id (${sourceFile})`);
  }
  const title = String(obj.title ?? id).trim();
  const typeRaw = String(obj.type ?? 'field_check').trim().toLowerCase() as YamlRuleType;
  if (!VALID_RULE_TYPES.has(typeRaw)) {
    throw new Error(`规则 "${id}" 的 type "${typeRaw}" 不受支持 (${sourceFile})`);
  }

  const assertObj =
    obj.assert && typeof obj.assert === 'object' && !Array.isArray(obj.assert)
      ? (obj.assert as YamlRuleAssert)
      : undefined;

  let joinOn: Array<string | { left: string; right: string }> | undefined;
  if (Array.isArray(obj.join_on)) {
    joinOn = obj.join_on
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>;
          const left = String(rec.left ?? '').trim();
          const right = String(rec.right ?? '').trim();
          if (left && right) return { left, right };
        }
        return null;
      })
      .filter((x): x is string | { left: string; right: string } => Boolean(x));
  } else if (typeof obj.join_on === 'string' && obj.join_on.trim()) {
    joinOn = toStringArray(obj.join_on);
  }

  const rawOp = typeof obj.compare_op === 'string' ? obj.compare_op.trim() : undefined;
  const compareOp =
    rawOp === '=' || rawOp === '!=' || rawOp === '>' || rawOp === '>=' || rawOp === '<' || rawOp === '<='
      ? rawOp
      : undefined;

  const rawAgg = typeof obj.agg === 'string' ? obj.agg.trim().toLowerCase() : undefined;
  const agg =
    rawAgg === 'count' || rawAgg === 'sum' || rawAgg === 'avg' || rawAgg === 'max' || rawAgg === 'min'
      ? rawAgg
      : undefined;

  return {
    id,
    title,
    severity: normalizeLevel(obj.severity ?? obj.level),
    export_sheet:
      typeof obj.export_sheet === 'string' && obj.export_sheet.trim()
        ? obj.export_sheet.trim()
        : undefined,
    enabled: obj.enabled !== false,
    type: typeRaw,
    table: typeof obj.table === 'string' && obj.table.trim() ? obj.table.trim() : undefined,
    moc:
      typeof (obj.moc ?? obj.moc_path) === 'string' && String(obj.moc ?? obj.moc_path).trim()
        ? String(obj.moc ?? obj.moc_path).trim()
        : undefined,
    platform: normalizePlatform(obj.platform),
    when: typeof obj.when === 'string' && obj.when.trim() ? obj.when.trim() : undefined,
    select_cols: obj.select_cols ? toStringArray(obj.select_cols) : undefined,
    message: typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim() : undefined,
    field: typeof obj.field === 'string' && obj.field.trim() ? obj.field.trim() : undefined,
    assert: assertObj,
    fields: obj.fields ? toStringArray(obj.fields) : undefined,
    per_ne: obj.per_ne !== undefined ? Boolean(obj.per_ne) : undefined,
    fail_where:
      typeof obj.fail_where === 'string' && obj.fail_where.trim()
        ? obj.fail_where.trim()
        : undefined,
    assert_expr:
      typeof obj.assert_expr === 'string' && obj.assert_expr.trim()
        ? obj.assert_expr.trim()
        : undefined,
    ref_field:
      typeof obj.ref_field === 'string' && obj.ref_field.trim() ? obj.ref_field.trim() : undefined,
    target_table:
      typeof obj.target_table === 'string' && obj.target_table.trim()
        ? obj.target_table.trim()
        : undefined,
    target_moc:
      typeof (obj.target_moc ?? obj.target_moc_path) === 'string' &&
      String(obj.target_moc ?? obj.target_moc_path).trim()
        ? String(obj.target_moc ?? obj.target_moc_path).trim()
        : undefined,
    target_platform: normalizePlatform(obj.target_platform),
    target_key_col:
      typeof obj.target_key_col === 'string' && obj.target_key_col.trim()
        ? obj.target_key_col.trim()
        : undefined,
    split_sep: typeof obj.split_sep === 'string' ? obj.split_sep : undefined,
    strip_port: obj.strip_port !== undefined ? Boolean(obj.strip_port) : undefined,
    join_table:
      typeof obj.join_table === 'string' && obj.join_table.trim()
        ? obj.join_table.trim()
        : undefined,
    join_moc:
      typeof (obj.join_moc ?? obj.join_moc_path) === 'string' &&
      String(obj.join_moc ?? obj.join_moc_path).trim()
        ? String(obj.join_moc ?? obj.join_moc_path).trim()
        : undefined,
    join_platform: normalizePlatform(obj.join_platform),
    join_on: joinOn,
    left_field:
      typeof obj.left_field === 'string' && obj.left_field.trim()
        ? obj.left_field.trim()
        : undefined,
    right_field:
      typeof obj.right_field === 'string' && obj.right_field.trim()
        ? obj.right_field.trim()
        : undefined,
    compare_op: compareOp,
    group_by: obj.group_by ? toStringArray(obj.group_by) : undefined,
    agg,
    agg_field:
      typeof obj.agg_field === 'string' && obj.agg_field.trim() ? obj.agg_field.trim() : undefined,
  };
}

function parseRules(packDir: string, manifestObj: Record<string, unknown>): YamlRuleSpec[] {
  const rules: YamlRuleSpec[] = [];
  const seenIds = new Set<string>();

  const pushRule = (r: YamlRuleSpec) => {
    if (seenIds.has(r.id)) {
      throw new Error(`规则包中存在重复的规则 id: "${r.id}"`);
    }
    seenIds.add(r.id);
    if (r.enabled !== false) {
      rules.push(r);
    }
  };

  const loadRulesFromFile = (relOrAbs: string) => {
    const abs = path.resolve(packDir, relOrAbs);
    if (!fs.existsSync(abs)) {
      throw new Error(`manifest.yaml 指定的规则文件不存在: ${abs}`);
    }
    const obj = readYamlObject(abs);
    const list = Array.isArray(obj.rules) ? obj.rules : [];
    for (const item of list) {
      pushRule(parseSingleRule(item, abs));
    }
  };

  const rawRules = manifestObj.rules;
  if (typeof rawRules === 'string' && rawRules.trim()) {
    loadRulesFromFile(rawRules.trim());
  } else if (Array.isArray(rawRules)) {
    for (const entry of rawRules) {
      if (typeof entry === 'string' && entry.trim()) {
        loadRulesFromFile(entry.trim());
      } else if (entry && typeof entry === 'object') {
        pushRule(parseSingleRule(entry, 'manifest.yaml'));
      }
    }
  } else if (rawRules === undefined) {
    // Auto-discover default rules.yaml / rules.yml
    const defaultPath = path.join(packDir, 'rules.yaml');
    const altPath = path.join(packDir, 'rules.yml');
    if (fs.existsSync(defaultPath)) {
      loadRulesFromFile(defaultPath);
    } else if (fs.existsSync(altPath)) {
      loadRulesFromFile(altPath);
    }
  }

  return rules;
}

function parseQueries(packDir: string, manifestObj: Record<string, unknown>): ParsedSqlTemplate[] {
  const queryPaths: string[] = [];
  const rawQueries = manifestObj.queries;

  if (typeof rawQueries === 'string' && rawQueries.trim()) {
    queryPaths.push(path.resolve(packDir, rawQueries.trim()));
  } else if (Array.isArray(rawQueries)) {
    for (const q of rawQueries) {
      if (typeof q === 'string' && q.trim()) {
        queryPaths.push(path.resolve(packDir, q.trim()));
      }
    }
  } else if (rawQueries === undefined) {
    // Auto-discover queries/*.sql sorted alphabetically
    const queriesDir = path.join(packDir, 'queries');
    if (fs.existsSync(queriesDir) && fs.statSync(queriesDir).isDirectory()) {
      const files = fs
        .readdirSync(queriesDir)
        .filter((f) => f.toLowerCase().endsWith('.sql'))
        .sort((a, b) => a.localeCompare(b, 'en'));
      for (const f of files) {
        queryPaths.push(path.join(queriesDir, f));
      }
    }
  }

  const parsed: ParsedSqlTemplate[] = [];
  for (const qp of queryPaths) {
    if (!fs.existsSync(qp)) {
      throw new Error(`manifest.yaml 指定的 SQL 脚本不存在: ${qp}`);
    }
    parsed.push(parseSqlTemplateFile(qp));
  }
  return parsed;
}

function parseViewsConfig(packDir: string, manifestObj: Record<string, unknown>): YamlViewsConfig {
  const views: YamlViewSpec[] = [];
  const vizPanels: YamlVizPanelSpec[] = [];
  const nePanels: YamlNePanelSpec[] = [];

  let viewsObj: Record<string, unknown> | null = null;
  const rawViews = manifestObj.views;
  if (typeof rawViews === 'string' && rawViews.trim()) {
    const abs = path.resolve(packDir, rawViews.trim());
    if (!fs.existsSync(abs)) {
      throw new Error(`manifest.yaml 指定的 views 文件不存在: ${abs}`);
    }
    viewsObj = readYamlObject(abs);
  } else if (Array.isArray(rawViews)) {
    viewsObj = { views: rawViews };
  } else if (rawViews && typeof rawViews === 'object') {
    viewsObj = rawViews as Record<string, unknown>;
  } else {
    const defaultPath = path.join(packDir, 'views.yaml');
    const altPath = path.join(packDir, 'views.yml');
    if (fs.existsSync(defaultPath)) {
      viewsObj = readYamlObject(defaultPath);
    } else if (fs.existsSync(altPath)) {
      viewsObj = readYamlObject(altPath);
    }
  }

  if (viewsObj && Array.isArray(viewsObj.views)) {
    const seenIds = new Set<string>();
    for (const v of viewsObj.views) {
      if (!v || typeof v !== 'object') continue;
      const obj = v as Record<string, unknown>;
      const id = String(obj.id ?? '').trim();
      if (!id) throw new Error('views.yaml 存在缺少 id 的视图定义');
      if (seenIds.has(id)) throw new Error(`views.yaml 存在重复的视图 id: "${id}"`);
      seenIds.add(id);

      let columns: Array<string | { expr: string; as: string }> | undefined;
      if (Array.isArray(obj.columns)) {
        columns = obj.columns
          .map((c) => {
            if (typeof c === 'string') return c.trim();
            if (c && typeof c === 'object') {
              const rec = c as Record<string, unknown>;
              const expr = String(rec.expr ?? '').trim();
              const as = String(rec.as ?? '').trim();
              if (expr && as) return { expr, as };
            }
            return null;
          })
          .filter((x): x is string | { expr: string; as: string } => Boolean(x));
      }

      views.push({
        id,
        title: String(obj.title ?? id).trim(),
        export_sheet:
          typeof obj.export_sheet === 'string' && obj.export_sheet.trim()
            ? obj.export_sheet.trim()
            : undefined,
        table: typeof obj.table === 'string' && obj.table.trim() ? obj.table.trim() : undefined,
        moc:
          typeof (obj.moc ?? obj.moc_path) === 'string' && String(obj.moc ?? obj.moc_path).trim()
            ? String(obj.moc ?? obj.moc_path).trim()
            : undefined,
        platform: normalizePlatform(obj.platform),
        columns,
        where: typeof obj.where === 'string' && obj.where.trim() ? obj.where.trim() : undefined,
        group_by: obj.group_by ? toStringArray(obj.group_by) : undefined,
        order_by:
          typeof obj.order_by === 'string' && obj.order_by.trim() ? obj.order_by.trim() : undefined,
        sql: typeof obj.sql === 'string' && obj.sql.trim() ? obj.sql.trim() : undefined,
      });
    }
  }

  if (viewsObj && Array.isArray(viewsObj.viz_panels)) {
    for (const p of viewsObj.viz_panels) {
      if (!p || typeof p !== 'object') continue;
      const obj = p as Record<string, unknown>;
      const id = String(obj.id ?? '').trim();
      const sourceView = String(obj.source_view ?? '').trim();
      if (!id || !sourceView) continue;
      const vt = String(obj.viz_type ?? 'chart').trim().toLowerCase();
      const vizType = vt === 'graph' || vt === 'matrix' ? vt : 'chart';
      const ck = String(obj.chart_kind ?? '').trim().toLowerCase();
      const chartKind =
        ck === 'bar' || ck === 'line' || ck === 'pie' || ck === 'histogram' ? ck : undefined;
      const config: Record<string, string> = {};
      if (obj.config && typeof obj.config === 'object') {
        for (const [k, val] of Object.entries(obj.config as Record<string, unknown>)) {
          config[k] = String(val ?? '');
        }
      }
      vizPanels.push({
        id,
        title: String(obj.title ?? id).trim(),
        viz_type: vizType,
        chart_kind: chartKind,
        source_view: sourceView,
        config,
      });
    }
  }

  if (viewsObj && Array.isArray(viewsObj.ne_panels)) {
    for (const p of viewsObj.ne_panels) {
      if (!p || typeof p !== 'object') continue;
      const obj = p as Record<string, unknown>;
      const id = String(obj.id ?? '').trim();
      const sourceView = String(obj.source_view ?? '').trim();
      if (!id || !sourceView) continue;
      const pt = String(obj.panel_type ?? 'table').trim().toLowerCase();
      nePanels.push({
        id,
        title: String(obj.title ?? id).trim(),
        panel_type: pt === 'kv' ? 'kv' : 'table',
        source_view: sourceView,
      });
    }
  }

  return { views, viz_panels: vizPanels, ne_panels: nePanels };
}

/**
 * Loads a complete YAML + SQL Rule Pack from a folder or manifest.yaml file.
 */
export function loadRulePack(targetPath: string): ParsedRulePack {
  const resolved = resolveRulePackManifest(targetPath);
  if (!resolved) {
    throw new Error(`无效的规则包路径（需为包含 manifest.yaml 的目录或 .yaml 文件）: ${targetPath}`);
  }

  const { packDir, manifestPath } = resolved;
  const manifestObj = readYamlObject(manifestPath);

  const folderName = path.basename(packDir);
  const id = String(manifestObj.id ?? folderName).trim() || folderName;
  const name = String(manifestObj.name ?? id).trim() || id;
  const version = String(manifestObj.version ?? '1.0.0').trim();
  const description =
    typeof manifestObj.description === 'string' && manifestObj.description.trim()
      ? manifestObj.description.trim()
      : undefined;

  const platformsRaw = Array.isArray(manifestObj.platforms)
    ? manifestObj.platforms
    : typeof manifestObj.platforms === 'string'
      ? manifestObj.platforms.split(',')
      : [];
  const platforms = platformsRaw
    .map((p) => normalizePlatform(p))
    .filter((p): p is PlatformKind => Boolean(p));

  const autoDanglingCheck = manifestObj.auto_dangling_check !== false;

  const sources = parseSourcesFromManifest(manifestObj.sources);
  const moSchema = parseMoSchema(packDir, manifestObj);
  const rules = parseRules(packDir, manifestObj);
  const queries = parseQueries(packDir, manifestObj);
  const viewsConfig = parseViewsConfig(packDir, manifestObj);

  // Merge any @source directives declared inside queries/*.sql if not already in manifest.sources
  const existingSourceTables = new Set(sources.map((s) => s.table));
  for (const q of queries) {
    for (const s of q.sources) {
      if (!existingSourceTables.has(s.table)) {
        sources.push(s);
        existingSourceTables.add(s.table);
      }
    }
  }

  const queryChecksCount = queries.reduce((sum, q) => sum + q.checks.length, 0);
  const queryViewsCount = queries.reduce((sum, q) => sum + q.views.length, 0);

  const meta: RulePackMeta = {
    id,
    name,
    version,
    description,
    platforms,
    packDir,
    manifestPath,
    ruleCount: rules.length + queryChecksCount,
    queryCount: queries.length,
    viewCount: viewsConfig.views.length + queryViewsCount,
    autoDanglingCheck,
  };

  return {
    meta,
    sources,
    moSchema,
    rules,
    queries,
    viewsConfig,
  };
}

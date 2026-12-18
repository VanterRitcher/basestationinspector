import type {
  MoCatalogEntry,
  PlatformKind,
  YamlRuleAssert,
  YamlRuleSpec,
  YamlViewSpec,
} from '@shared/types';

export interface TableSchemaInfo {
  tableName: string;
  columns: string[];
  platform?: PlatformKind;
  mocPath?: string | null;
  sheetName?: string;
}

export interface CompileContext {
  tablesByName: Map<string, TableSchemaInfo>;
  moCatalog: MoCatalogEntry[];
}

export interface CompileRuleOutcome {
  ok: boolean;
  sql?: string;
  targetTable?: string;
  skipReason?: string;
}

export interface CompileViewOutcome {
  ok: boolean;
  sql?: string;
  skipReason?: string;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function sqlLiteral(val: string | number): string {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

function normalizeMocPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return (trimmed.startsWith('/') ? trimmed : `/${trimmed}`).toLowerCase();
}

export function resolveTableTarget(
  ctx: CompileContext,
  spec: { table?: string; moc?: string; platform?: PlatformKind }
): { table: TableSchemaInfo | null; reason?: string } {
  const wantedPlatform = spec.platform;

  // 1. Direct table alias lookup (e.g. manifest.sources alias or exact DuckDB table name)
  if (spec.table) {
    const exact = ctx.tablesByName.get(spec.table);
    if (exact) {
      return { table: exact };
    }
    const lowerTarget = spec.table.toLowerCase();
    for (const [name, info] of ctx.tablesByName.entries()) {
      if (name.toLowerCase() === lowerTarget) {
        return { table: info };
      }
    }
  }

  // 2. MOC path lookup in _mo_catalog
  if (spec.moc) {
    const targetMoc = normalizeMocPath(spec.moc);
    const matches = ctx.moCatalog.filter((entry) => {
      if (!entry.mocPath) return false;
      if (normalizeMocPath(entry.mocPath) !== targetMoc) return false;
      if (wantedPlatform && entry.platform !== wantedPlatform) return false;
      return true;
    });
    if (matches.length > 0) {
      const picked = matches[0];
      const info = ctx.tablesByName.get(picked.tableName);
      if (info) return { table: info };
    }
    return {
      table: null,
      reason: `未导入目标 MOC "${spec.moc}"${wantedPlatform ? ` (${wantedPlatform})` : ''}`,
    };
  }

  // 3. Fallback: match by sheetName or moClass in _mo_catalog
  if (spec.table) {
    const lowerTarget = spec.table.toLowerCase();
    const matches = ctx.moCatalog.filter((entry) => {
      if (wantedPlatform && entry.platform !== wantedPlatform) return false;
      return (
        entry.sheetName.toLowerCase() === lowerTarget ||
        entry.moClass.toLowerCase() === lowerTarget
      );
    });
    if (matches.length > 0) {
      const info = ctx.tablesByName.get(matches[0].tableName);
      if (info) return { table: info };
    }
    return {
      table: null,
      reason: `未导入目标表 "${spec.table}"${wantedPlatform ? ` (${wantedPlatform})` : ''}`,
    };
  }

  return { table: null, reason: '规则未指定 table 或 moc 目标' };
}

function getNeIdExpr(alias: string, cols: Set<string>): string {
  if (cols.has('_ne_id')) return `TRIM(COALESCE(CAST(${alias}."_ne_id" AS VARCHAR), ''))`;
  if (cols.has('网元ID')) return `REGEXP_REPLACE(TRIM(COALESCE(CAST(${alias}."网元ID" AS VARCHAR), '')), '\\.0+$', '')`;
  if (cols.has('meid')) return `REGEXP_REPLACE(TRIM(COALESCE(CAST(${alias}."meid" AS VARCHAR), '')), '\\.0+$', '')`;
  if (cols.has('ne_id')) return `TRIM(COALESCE(CAST(${alias}."ne_id" AS VARCHAR), ''))`;
  return `''`;
}

function buildStandardPrefixSelect(
  alias: string,
  cols: Set<string>,
  extraSelectCols?: string[]
): { selectExprs: string[]; usedLabels: Set<string> } {
  const selectExprs: string[] = [];
  const usedLabels = new Set<string>();

  const neIdExpr = getNeIdExpr(alias, cols);
  selectExprs.push(`${neIdExpr} AS "_ne_id"`);
  usedLabels.add('_ne_id');

  selectExprs.push(`${neIdExpr} AS "网元ID"`);
  usedLabels.add('网元ID');

  if (cols.has('网元名称')) {
    selectExprs.push(`${alias}."网元名称" AS "网元名称"`);
    usedLabels.add('网元名称');
  }

  if (cols.has('LDN')) {
    selectExprs.push(`${alias}."LDN" AS "LDN"`);
    usedLabels.add('LDN');
  } else if (cols.has('对象标识')) {
    selectExprs.push(`${alias}."对象标识" AS "对象标识"`);
    usedLabels.add('对象标识');
  }

  if (extraSelectCols) {
    for (const c of extraSelectCols) {
      if (!cols.has(c) || usedLabels.has(c)) continue;
      selectExprs.push(`${alias}.${quoteIdent(c)} AS ${quoteIdent(c)}`);
      usedLabels.add(c);
    }
  }

  return { selectExprs, usedLabels };
}

function buildTraceSuffixSelect(alias: string, cols: Set<string>, usedLabels: Set<string>): string[] {
  const out: string[] = [];
  if (cols.has('_source_file') && !usedLabels.has('_source_file')) {
    out.push(`${alias}."_source_file" AS "来源文件"`);
  }
  if (cols.has('_row_num') && !usedLabels.has('_row_num')) {
    out.push(`${alias}."_row_num" AS "原始行号"`);
  }
  return out;
}

function buildAssertionViolationExpr(valExpr: string, assertSpec: YamlRuleAssert): string[] {
  const strExpr = `TRIM(COALESCE(CAST(${valExpr} AS VARCHAR), ''))`;
  const numExpr = `TRY_CAST(NULLIF(${strExpr}, '') AS DOUBLE)`;
  const violations: string[] = [];

  if (assertSpec.not_empty) {
    violations.push(`${strExpr} = ''`);
  }
  if (assertSpec.gte !== undefined) {
    violations.push(`(${numExpr} IS NULL OR ${numExpr} < ${sqlLiteral(assertSpec.gte)})`);
  }
  if (assertSpec.lte !== undefined) {
    violations.push(`(${numExpr} IS NULL OR ${numExpr} > ${sqlLiteral(assertSpec.lte)})`);
  }
  if (assertSpec.gt !== undefined) {
    violations.push(`(${numExpr} IS NULL OR ${numExpr} <= ${sqlLiteral(assertSpec.gt)})`);
  }
  if (assertSpec.lt !== undefined) {
    violations.push(`(${numExpr} IS NULL OR ${numExpr} >= ${sqlLiteral(assertSpec.lt)})`);
  }
  if (assertSpec.eq !== undefined) {
    violations.push(`${strExpr} <> ${sqlLiteral(String(assertSpec.eq))}`);
  }
  if (assertSpec.ne !== undefined) {
    violations.push(`${strExpr} = ${sqlLiteral(String(assertSpec.ne))}`);
  }
  if (assertSpec.in && assertSpec.in.length > 0) {
    const list = assertSpec.in.map((v) => sqlLiteral(String(v))).join(', ');
    violations.push(`${strExpr} NOT IN (${list})`);
  }
  if (assertSpec.not_in && assertSpec.not_in.length > 0) {
    const list = assertSpec.not_in.map((v) => sqlLiteral(String(v))).join(', ');
    violations.push(`${strExpr} IN (${list})`);
  }
  if (assertSpec.regex) {
    violations.push(`NOT regexp_matches(${strExpr}, ${sqlLiteral(assertSpec.regex)})`);
  }
  if (assertSpec.not_regex) {
    violations.push(`regexp_matches(${strExpr}, ${sqlLiteral(assertSpec.not_regex)})`);
  }

  return violations;
}

function describeAssertSpec(assertSpec: YamlRuleAssert): string {
  const parts: string[] = [];
  if (assertSpec.not_empty) parts.push('不能为空');
  if (assertSpec.gte !== undefined) parts.push(`>= ${assertSpec.gte}`);
  if (assertSpec.lte !== undefined) parts.push(`<= ${assertSpec.lte}`);
  if (assertSpec.gt !== undefined) parts.push(`> ${assertSpec.gt}`);
  if (assertSpec.lt !== undefined) parts.push(`< ${assertSpec.lt}`);
  if (assertSpec.eq !== undefined) parts.push(`= ${assertSpec.eq}`);
  if (assertSpec.ne !== undefined) parts.push(`!= ${assertSpec.ne}`);
  if (assertSpec.in && assertSpec.in.length > 0) parts.push(`∈ [${assertSpec.in.join(', ')}]`);
  if (assertSpec.not_in && assertSpec.not_in.length > 0)
    parts.push(`∉ [${assertSpec.not_in.join(', ')}]`);
  if (assertSpec.regex) parts.push(`匹配正则 /${assertSpec.regex}/`);
  if (assertSpec.not_regex) parts.push(`不匹配正则 /${assertSpec.not_regex}/`);
  return parts.join(' 且 ') || '满足断言约束';
}

/**
 * Compiles a declarative YAML rule specification into a DuckDB SELECT query.
 * If the referenced MO table / column was not imported in the current session,
 * returns `{ ok: false, skipReason }` for graceful degradation.
 */
export function compileYamlRule(rule: YamlRuleSpec, ctx: CompileContext): CompileRuleOutcome {
  const resolved = resolveTableTarget(ctx, {
    table: rule.table,
    moc: rule.moc,
    platform: rule.platform,
  });
  if (!resolved.table) {
    return { ok: false, skipReason: resolved.reason || '未找到目标数据表' };
  }

  const tbl = resolved.table;
  const cols = new Set(tbl.columns);
  const fromTable = quoteIdent(tbl.tableName);
  const whenClause = rule.when ? `(${rule.when})` : null;

  // --- 1. Field assertion rules (field_check / range / threshold / enum / not_empty / regex) ---
  if (
    rule.type === 'field_check' ||
    rule.type === 'range' ||
    rule.type === 'threshold' ||
    rule.type === 'enum' ||
    rule.type === 'not_empty' ||
    rule.type === 'regex'
  ) {
    if (!rule.field) {
      return { ok: false, skipReason: `规则 "${rule.id}" 缺少 field 配置` };
    }
    if (!cols.has(rule.field)) {
      return {
        ok: false,
        skipReason: `表 "${tbl.tableName}" 缺少字段 "${rule.field}"`,
      };
    }

    const assertSpec: YamlRuleAssert =
      rule.assert ?? (rule.type === 'not_empty' ? { not_empty: true } : {});
    const violations = buildAssertionViolationExpr(`t.${quoteIdent(rule.field)}`, assertSpec);
    if (violations.length === 0) {
      return { ok: false, skipReason: `规则 "${rule.id}" 未定义任何 assert 断言条件` };
    }

    const { selectExprs, usedLabels } = buildStandardPrefixSelect('t', cols, rule.select_cols);
    selectExprs.push(`${sqlLiteral(rule.field)} AS "核查字段"`);
    selectExprs.push(`CAST(t.${quoteIdent(rule.field)} AS VARCHAR) AS "当前值"`);
    const descMsg = rule.message || `要求 ${rule.field} ${describeAssertSpec(assertSpec)}`;
    selectExprs.push(`${sqlLiteral(descMsg)} AS "问题描述"`);
    selectExprs.push(...buildTraceSuffixSelect('t', cols, usedLabels));

    const whereParts = [`(${violations.join(' OR ')})`];
    if (whenClause) whereParts.push(whenClause);

    const sql = `SELECT\n  ${selectExprs.join(',\n  ')}\nFROM ${fromTable} AS t\nWHERE ${whereParts.join(' AND ')}`;
    return { ok: true, sql, targetTable: tbl.tableName };
  }

  // --- 2. Uniqueness conflict detection ---
  if (rule.type === 'unique') {
    const keyFields = rule.fields && rule.fields.length > 0 ? rule.fields : rule.field ? [rule.field] : [];
    if (keyFields.length === 0) {
      return { ok: false, skipReason: `unique 规则 "${rule.id}" 缺少 fields 配置` };
    }
    for (const f of keyFields) {
      if (!cols.has(f)) {
        return { ok: false, skipReason: `表 "${tbl.tableName}" 缺少唯一性字段 "${f}"` };
      }
    }

    const neExpr = getNeIdExpr('t', cols);
    const usePerNe = rule.per_ne !== false && neExpr !== `''`;
    const partExprs = [
      ...(usePerNe ? [neExpr] : []),
      ...keyFields.map((f) => `TRIM(COALESCE(CAST(t.${quoteIdent(f)} AS VARCHAR), ''))`),
    ];
    const nonEmptyFilter = keyFields
      .map((f) => `TRIM(COALESCE(CAST(t.${quoteIdent(f)} AS VARCHAR), '')) <> ''`)
      .join(' OR ');

    const { selectExprs, usedLabels } = buildStandardPrefixSelect('t', cols, [
      ...keyFields,
      ...(rule.select_cols ?? []),
    ]);
    for (const f of keyFields) {
      if (!usedLabels.has(f)) {
        selectExprs.push(`t.${quoteIdent(f)} AS ${quoteIdent(f)}`);
        usedLabels.add(f);
      }
    }
    selectExprs.push(`t._dup_cnt AS "重复次数"`);
    const descMsg =
      rule.message ||
      `${usePerNe ? '同网元内' : '全网'}字段 (${keyFields.join(', ')}) 存在重复冲突`;
    selectExprs.push(`${sqlLiteral(descMsg)} AS "问题描述"`);
    selectExprs.push(...buildTraceSuffixSelect('t', cols, usedLabels));

    const baseWhere = [ `(${nonEmptyFilter})`, ...(whenClause ? [whenClause] : []) ].join(' AND ');
    const sql = `WITH _scoped AS (
  SELECT t.*, COUNT(*) OVER (PARTITION BY ${partExprs.join(', ')}) AS _dup_cnt
  FROM ${fromTable} AS t
  WHERE ${baseWhere}
)
SELECT
  ${selectExprs.join(',\n  ')}
FROM _scoped AS t
WHERE t._dup_cnt > 1`;
    return { ok: true, sql, targetTable: tbl.tableName };
  }

  // --- 3. Custom single-table SQL expression (expr / cross_field) ---
  if (rule.type === 'expr' || rule.type === 'cross_field') {
    let failPred = '';
    if (rule.fail_where) {
      failPred = `(${rule.fail_where})`;
    } else if (rule.assert_expr) {
      failPred = `NOT COALESCE((${rule.assert_expr}), FALSE)`;
    } else {
      return {
        ok: false,
        skipReason: `规则 "${rule.id}" 缺少 fail_where 或 assert_expr 表达式`,
      };
    }

    const { selectExprs, usedLabels } = buildStandardPrefixSelect('t', cols, rule.select_cols);
    const descMsg = rule.message || rule.title;
    selectExprs.push(`${sqlLiteral(descMsg)} AS "问题描述"`);
    selectExprs.push(...buildTraceSuffixSelect('t', cols, usedLabels));

    const whereParts = [failPred];
    if (whenClause) whereParts.push(whenClause);

    const sql = `SELECT\n  ${selectExprs.join(',\n  ')}\nFROM ${fromTable} AS t\nWHERE ${whereParts.join(' AND ')}`;
    return { ok: true, sql, targetTable: tbl.tableName };
  }

  // --- 4. Referential integrity check (supports ;-separated multi-LDN & port stripping) ---
  if (rule.type === 'ref_integrity') {
    if (!rule.ref_field) {
      return { ok: false, skipReason: `ref_integrity 规则 "${rule.id}" 缺少 ref_field` };
    }
    if (!cols.has(rule.ref_field)) {
      return { ok: false, skipReason: `表 "${tbl.tableName}" 缺少引用字段 "${rule.ref_field}"` };
    }

    const targetRes = resolveTableTarget(ctx, {
      table: rule.target_table,
      moc: rule.target_moc,
      platform: rule.target_platform ?? rule.platform,
    });
    if (!targetRes.table) {
      return {
        ok: false,
        skipReason: `目标引用表未加载: ${targetRes.reason || rule.target_table || rule.target_moc}`,
      };
    }

    const targetTbl = targetRes.table;
    const targetCols = new Set(targetTbl.columns);
    const targetKeyCol = rule.target_key_col || 'LDN';
    if (!targetCols.has(targetKeyCol)) {
      return {
        ok: false,
        skipReason: `目标表 "${targetTbl.tableName}" 缺少匹配键 "${targetKeyCol}"`,
      };
    }

    const sep = rule.split_sep ?? ';';
    const stripPort = rule.strip_port !== false;
    const srcNeExpr = getNeIdExpr('t', cols);
    const tgtNeExpr = getNeIdExpr('r', targetCols);
    const usePerNe = rule.per_ne !== false && srcNeExpr !== `''` && tgtNeExpr !== `''`;

    const normalizedTokExpr = stripPort
      ? `regexp_replace(tok, '(,(RiPort|RfPort|FiberDeviceSet|FiberDevice|GeDeviceSet|GeDevice|BpDeviceSet|BpDevice)=[^,]+)+$', '', 'i')`
      : `tok`;

    const ldnSelect = cols.has('LDN')
      ? `t."LDN" AS src_ldn`
      : cols.has('对象标识')
        ? `t."对象标识" AS src_ldn`
        : `'' AS src_ldn`;
    const neNameSelect = cols.has('网元名称') ? `t."网元名称" AS ne_name` : `'' AS ne_name`;
    const traceFileSelect = cols.has('_source_file') ? `t."_source_file" AS src_file` : `'' AS src_file`;
    const traceRowSelect = cols.has('_row_num') ? `t."_row_num" AS row_num` : `0 AS row_num`;

    const descMsg =
      rule.message ||
      `字段 ${rule.ref_field} 引用目标在 ${targetTbl.sheetName || targetTbl.tableName} 中不存在`;

    const sql = `WITH _split AS (
  SELECT
    ${srcNeExpr} AS _ne_id,
    ${neNameSelect},
    ${ldnSelect},
    TRIM(UNNEST(string_split(COALESCE(CAST(t.${quoteIdent(rule.ref_field)} AS VARCHAR), ''), ${sqlLiteral(sep)}))) AS raw_tok,
    ${traceFileSelect},
    ${traceRowSelect}
  FROM ${fromTable} AS t${whenClause ? `\n  WHERE ${whenClause}` : ''}
),
_tokens AS (
  SELECT * FROM _split WHERE raw_tok <> ''
),
_norm AS (
  SELECT
    _ne_id,
    ne_name,
    src_ldn,
    raw_tok,
    ${normalizedTokExpr.replace(/\btok\b/g, 'raw_tok')} AS target_key,
    src_file,
    row_num
  FROM _tokens
),
_target_keys AS (
  SELECT DISTINCT
    ${usePerNe ? `${tgtNeExpr} AS _ne_id,` : ''}
    TRIM(COALESCE(CAST(r.${quoteIdent(targetKeyCol)} AS VARCHAR), '')) AS target_key
  FROM ${quoteIdent(targetTbl.tableName)} AS r
  WHERE TRIM(COALESCE(CAST(r.${quoteIdent(targetKeyCol)} AS VARCHAR), '')) <> ''
)
SELECT
  n._ne_id AS "_ne_id",
  n._ne_id AS "网元ID",
  n.ne_name AS "网元名称",
  n.src_ldn AS "源LDN",
  ${sqlLiteral(rule.ref_field)} AS "引用字段",
  n.raw_tok AS "原始引用值",
  n.target_key AS "解析目标键",
  ${sqlLiteral(descMsg)} AS "问题描述",
  n.src_file AS "来源文件",
  n.row_num AS "原始行号"
FROM _norm AS n
LEFT JOIN _target_keys AS tk
  ON ${usePerNe ? 'n._ne_id = tk._ne_id AND ' : ''}n.target_key = tk.target_key
WHERE tk.target_key IS NULL`;
    return { ok: true, sql, targetTable: tbl.tableName };
  }

  // --- 5. Cross-table parameter consistency compare ---
  if (rule.type === 'cross_table_compare') {
    const rightRes = resolveTableTarget(ctx, {
      table: rule.join_table,
      moc: rule.join_moc,
      platform: rule.join_platform ?? rule.platform,
    });
    if (!rightRes.table) {
      return {
        ok: false,
        skipReason: `关联对比表未加载: ${rightRes.reason || rule.join_table || rule.join_moc}`,
      };
    }

    const rightTbl = rightRes.table;
    const rightCols = new Set(rightTbl.columns);
    const joinKeys = rule.join_on ?? [];
    if (joinKeys.length === 0) {
      return { ok: false, skipReason: `cross_table_compare 规则 "${rule.id}" 缺少 join_on` };
    }

    const joinConds: string[] = [];
    const leftNeExpr = getNeIdExpr('l', cols);
    const rightNeExpr = getNeIdExpr('r', rightCols);
    if (rule.per_ne !== false && leftNeExpr !== `''` && rightNeExpr !== `''`) {
      joinConds.push(`${leftNeExpr} = ${rightNeExpr}`);
    }

    const keyDisplaySelects: string[] = [];
    for (const jk of joinKeys) {
      const lCol = typeof jk === 'string' ? jk : jk.left;
      const rCol = typeof jk === 'string' ? jk : jk.right;
      if (!cols.has(lCol)) {
        return { ok: false, skipReason: `左表 "${tbl.tableName}" 缺少关联字段 "${lCol}"` };
      }
      if (!rightCols.has(rCol)) {
        return { ok: false, skipReason: `右表 "${rightTbl.tableName}" 缺少关联字段 "${rCol}"` };
      }
      joinConds.push(
        `TRIM(COALESCE(CAST(l.${quoteIdent(lCol)} AS VARCHAR), '')) = TRIM(COALESCE(CAST(r.${quoteIdent(rCol)} AS VARCHAR), ''))`
      );
      keyDisplaySelects.push(`l.${quoteIdent(lCol)} AS ${quoteIdent(lCol)}`);
    }

    let failCondition = '';
    const extraCompareSelects: string[] = [];
    if (rule.fail_where) {
      failCondition = `(${rule.fail_where})`;
    } else if (rule.left_field && rule.right_field) {
      if (!cols.has(rule.left_field)) {
        return { ok: false, skipReason: `左表 "${tbl.tableName}" 缺少对比字段 "${rule.left_field}"` };
      }
      if (!rightCols.has(rule.right_field)) {
        return {
          ok: false,
          skipReason: `右表 "${rightTbl.tableName}" 缺少对比字段 "${rule.right_field}"`,
        };
      }
      const op = rule.compare_op || '=';
      const lv = `TRIM(COALESCE(CAST(l.${quoteIdent(rule.left_field)} AS VARCHAR), ''))`;
      const rv = `TRIM(COALESCE(CAST(r.${quoteIdent(rule.right_field)} AS VARCHAR), ''))`;
      if (op === '=') failCondition = `${lv} <> ${rv}`;
      else if (op === '!=') failCondition = `${lv} = ${rv}`;
      else {
        const lNum = `TRY_CAST(NULLIF(${lv}, '') AS DOUBLE)`;
        const rNum = `TRY_CAST(NULLIF(${rv}, '') AS DOUBLE)`;
        failCondition = `NOT COALESCE(${lNum} ${op} ${rNum}, FALSE)`;
      }
      extraCompareSelects.push(
        `l.${quoteIdent(rule.left_field)} AS ${quoteIdent(`${tbl.sheetName || tbl.tableName}.${rule.left_field}`)}`,
        `r.${quoteIdent(rule.right_field)} AS ${quoteIdent(`${rightTbl.sheetName || rightTbl.tableName}.${rule.right_field}`)}`
      );
    } else {
      return {
        ok: false,
        skipReason: `cross_table_compare 规则 "${rule.id}" 需指定 fail_where 或 left_field + right_field`,
      };
    }

    const selectParts = [
      `${leftNeExpr} AS "_ne_id"`,
      `${leftNeExpr} AS "网元ID"`,
      ...(cols.has('网元名称') ? [`l."网元名称" AS "网元名称"`] : []),
      ...keyDisplaySelects,
      ...extraCompareSelects,
      `${sqlLiteral(rule.message || rule.title)} AS "问题描述"`,
    ];

    const whereParts = [failCondition];
    if (whenClause) whereParts.push(whenClause);

    const sql = `SELECT
  ${selectParts.join(',\n  ')}
FROM ${fromTable} AS l
INNER JOIN ${quoteIdent(rightTbl.tableName)} AS r
  ON ${joinConds.join(' AND ')}
WHERE ${whereParts.join(' AND ')}`;
    return { ok: true, sql, targetTable: tbl.tableName };
  }

  // --- 6. Group aggregation threshold ---
  if (rule.type === 'group_threshold') {
    const groupCols = rule.group_by && rule.group_by.length > 0 ? rule.group_by : ['_ne_id'];
    const resolvedGroupExprs: Array<{ label: string; expr: string }> = [];

    for (const g of groupCols) {
      if (g === '_ne_id' || g === '网元ID') {
        const neExpr = getNeIdExpr('t', cols);
        resolvedGroupExprs.push({ label: g === '_ne_id' ? '网元ID' : g, expr: neExpr });
      } else if (cols.has(g)) {
        resolvedGroupExprs.push({ label: g, expr: `t.${quoteIdent(g)}` });
      } else {
        return { ok: false, skipReason: `表 "${tbl.tableName}" 缺少分组字段 "${g}"` };
      }
    }

    const agg = rule.agg || 'count';
    let aggExpr = 'COUNT(*)';
    if (agg !== 'count') {
      if (!rule.agg_field || !cols.has(rule.agg_field)) {
        return {
          ok: false,
          skipReason: `group_threshold 规则 "${rule.id}" 缺少有效的聚合字段 "${rule.agg_field ?? ''}"`,
        };
      }
      const numCol = `TRY_CAST(NULLIF(TRIM(CAST(t.${quoteIdent(rule.agg_field)} AS VARCHAR)), '') AS DOUBLE)`;
      aggExpr = `${agg.toUpperCase()}(${numCol})`;
    } else if (rule.agg_field && cols.has(rule.agg_field)) {
      aggExpr = `COUNT(NULLIF(TRIM(CAST(t.${quoteIdent(rule.agg_field)} AS VARCHAR)), ''))`;
    }

    const assertSpec = rule.assert ?? {};
    const violations = buildAssertionViolationExpr('g._agg_val', assertSpec);
    if (violations.length === 0) {
      return { ok: false, skipReason: `group_threshold 规则 "${rule.id}" 缺少 assert 阈值配置` };
    }

    const hasNeInGroup = groupCols.includes('_ne_id') || groupCols.includes('网元ID');
    const neIdOut = hasNeInGroup ? `g."网元ID"` : `''`;
    const descMsg =
      rule.message || `分组聚合值 (${agg.toUpperCase()}) 需满足 ${describeAssertSpec(assertSpec)}`;

    const sql = `WITH _grouped AS (
  SELECT
    ${resolvedGroupExprs.map((ge) => `${ge.expr} AS ${quoteIdent(ge.label)}`).join(',\n    ')},
    ${aggExpr} AS _agg_val
  FROM ${fromTable} AS t
  ${whenClause ? `WHERE ${whenClause}` : ''}
  GROUP BY ${resolvedGroupExprs.map((ge) => ge.expr).join(', ')}
)
SELECT
  ${neIdOut} AS "_ne_id",
  ${resolvedGroupExprs.map((ge) => `g.${quoteIdent(ge.label)}`).join(',\n  ')},
  g._agg_val AS "统计值",
  ${sqlLiteral(descMsg)} AS "问题描述"
FROM _grouped AS g
WHERE ${violations.join(' OR ')}`;
    return { ok: true, sql, targetTable: tbl.tableName };
  }

  return { ok: false, skipReason: `不支持的规则类型: ${String(rule.type)}` };
}

/**
 * Compiles a declarative YAML view definition from views.yaml into DuckDB SQL.
 */
export function compileYamlView(view: YamlViewSpec, ctx: CompileContext): CompileViewOutcome {
  if (view.sql) {
    if (view.table || view.moc) {
      const checkTarget = resolveTableTarget(ctx, {
        table: view.table,
        moc: view.moc,
        platform: view.platform,
      });
      if (!checkTarget.table) {
        return { ok: false, skipReason: checkTarget.reason };
      }
    }
    return { ok: true, sql: view.sql };
  }

  const resolved = resolveTableTarget(ctx, {
    table: view.table,
    moc: view.moc,
    platform: view.platform,
  });
  if (!resolved.table) {
    return { ok: false, skipReason: resolved.reason || `视图 "${view.id}" 未找到目标数据表` };
  }

  const tbl = resolved.table;
  const cols = new Set(tbl.columns);
  const selectParts: string[] = [];

  if (view.columns && view.columns.length > 0) {
    for (const c of view.columns) {
      if (typeof c === 'string') {
        if (cols.has(c)) {
          selectParts.push(`t.${quoteIdent(c)} AS ${quoteIdent(c)}`);
        }
      } else {
        selectParts.push(`${c.expr} AS ${quoteIdent(c.as)}`);
      }
    }
  }

  if (selectParts.length === 0) {
    for (const c of tbl.columns) {
      if (c === '_ne_id' || c === '_source_file' || c === '_row_num') continue;
      selectParts.push(`t.${quoteIdent(c)}`);
    }
  }

  const clauses = [`SELECT\n  ${selectParts.join(',\n  ')}`, `FROM ${quoteIdent(tbl.tableName)} AS t`];
  if (view.where) clauses.push(`WHERE ${view.where}`);
  if (view.group_by && view.group_by.length > 0) {
    clauses.push(
      `GROUP BY ${view.group_by.map((g) => (cols.has(g) ? `t.${quoteIdent(g)}` : g)).join(', ')}`
    );
  }
  if (view.order_by) clauses.push(`ORDER BY ${view.order_by}`);

  return { ok: true, sql: clauses.join('\n') };
}

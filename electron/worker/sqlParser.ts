import fs from 'node:fs';
import path from 'node:path';
import type {
  CheckDirective,
  CheckLevel,
  ParsedSqlStatement,
  ParsedSqlTemplate,
  SourceDirective,
  ViewDirective,
} from '@shared/types';

/**
 * Parses key=value or key="quoted value" attributes from a directive line.
 */
function parseDirectiveAttrs(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s]+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const key = match[1];
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = val.replace(/\\"/g, '"').replace(/\\'/g, "'");
  }
  return attrs;
}

function splitCommaList(val?: string): string[] {
  if (!val) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function normalizeCheckLevel(val?: string): CheckLevel {
  const upper = (val ?? 'WARN').toUpperCase();
  if (upper === 'ERROR' || upper === 'WARN' || upper === 'INFO') {
    return upper;
  }
  return 'WARN';
}

interface PendingAnnotation {
  kind?: 'CHECK' | 'VIEW';
  id?: string;
  title?: string;
  level?: CheckLevel;
  exportSheet?: string;
}

/**
 * Splits a SQL script into individual statements while honoring:
 * - Single-quoted strings ('...') with '' escapes
 * - Double-quoted identifiers ("...") with "" escapes
 * - Line comments (-- ...) including `-- @source`, `-- @check`, `-- @view`, `-- @export`
 * - Block comments (/* ... *\/)
 */
export function parseSqlTemplateContent(
  content: string,
  templatePath: string
): ParsedSqlTemplate {
  const sources: SourceDirective[] = [];
  const checks: CheckDirective[] = [];
  const views: ViewDirective[] = [];
  const statements: ParsedSqlStatement[] = [];

  const seenCheckIds = new Set<string>();
  const seenViewIds = new Set<string>();
  const seenSourceTables = new Set<string>();
  let templateDisplayName = path.basename(templatePath);

  // Strip UTF-8 BOM if present
  const text = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;

  let currentSql = '';
  let pending: PendingAnnotation | null = null;
  let stmtIndex = 0;

  let i = 0;
  const n = text.length;
  let inSingle = false;
  let inDouble = false;
  let inBlockComment = false;

  const flushStatement = () => {
    const trimmed = currentSql.trim();
    currentSql = '';
    if (!trimmed) return;

    // Remove pure comment-only fragments
    const withoutComments = trimmed
      .replace(/--[^\r\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
    if (!withoutComments) return;

    if (pending?.kind === 'CHECK' && pending.id) {
      if (seenCheckIds.has(pending.id)) {
        throw new Error(`SQL 模板中存在重复的 @check id: "${pending.id}"`);
      }
      seenCheckIds.add(pending.id);
      const check: CheckDirective = {
        id: pending.id,
        title: pending.title || pending.id,
        level: pending.level ?? 'WARN',
        exportSheet: pending.exportSheet,
        sql: trimmed,
      };
      checks.push(check);
      statements.push({
        index: stmtIndex++,
        sql: trimmed,
        kind: 'CHECK',
        check,
      });
    } else if (pending?.kind === 'VIEW' && pending.id) {
      if (seenViewIds.has(pending.id)) {
        throw new Error(`SQL 模板中存在重复的 @view id: "${pending.id}"`);
      }
      seenViewIds.add(pending.id);
      const view: ViewDirective = {
        id: pending.id,
        title: pending.title || pending.id,
        exportSheet: pending.exportSheet,
        sql: trimmed,
      };
      views.push(view);
      statements.push({
        index: stmtIndex++,
        sql: trimmed,
        kind: 'VIEW',
        view,
      });
    } else {
      statements.push({
        index: stmtIndex++,
        sql: trimmed,
        kind: 'DDL_DML',
      });
    }

    pending = null;
  };

  while (i < n) {
    const ch = text[i];
    const next = i + 1 < n ? text[i + 1] : '';

    if (inBlockComment) {
      currentSql += ch;
      if (ch === '*' && next === '/') {
        currentSql += next;
        i += 2;
        inBlockComment = false;
      } else {
        i += 1;
      }
      continue;
    }

    if (inSingle) {
      currentSql += ch;
      if (ch === "'" && next === "'") {
        currentSql += next;
        i += 2;
      } else if (ch === "'") {
        inSingle = false;
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }

    if (inDouble) {
      currentSql += ch;
      if (ch === '"' && next === '"') {
        currentSql += next;
        i += 2;
      } else if (ch === '"') {
        inDouble = false;
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }

    // Start of line comment
    if (ch === '-' && next === '-') {
      let lineEnd = i + 2;
      while (lineEnd < n && text[lineEnd] !== '\n') {
        lineEnd++;
      }
      const rawComment = text.slice(i, lineEnd).replace(/\r$/, '');
      const directiveMatch = rawComment.match(/^--\s*@(template|source|check|view|export)\b(.*)$/i);

      if (directiveMatch) {
        const tag = directiveMatch[1].toLowerCase();
        const attrs = parseDirectiveAttrs(directiveMatch[2]);

        if (tag === 'template') {
          if (attrs.name) {
            templateDisplayName = attrs.name;
          }
        } else if (tag === 'source') {
          if (!attrs.table) {
            throw new Error(`@source 指令缺少必需属性 table: ${rawComment}`);
          }
          if (seenSourceTables.has(attrs.table)) {
            throw new Error(`SQL 模板中存在重复的 @source table: "${attrs.table}"`);
          }
          seenSourceTables.add(attrs.table);
          const optional = (attrs.optional ?? 'false').toLowerCase() === 'true';
          const rawPlat = (attrs.platform ?? '').toUpperCase();
          const platform =
            rawPlat === 'ITBBU' || rawPlat === 'SDR' || rawPlat === 'DICT' || rawPlat === 'EXT'
              ? rawPlat
              : undefined;
          sources.push({
            table: attrs.table,
            sheet: attrs.sheet,
            sheetRegex: attrs.sheet_regex,
            mocPath: attrs.moc || attrs.moc_path,
            platform,
            fileRegex: attrs.file_regex ?? (attrs.sheet || attrs.moc || attrs.moc_path ? '' : '.*'),
            mustCols: splitCommaList(attrs.must_cols),
            optional,
            fallbackCols: splitCommaList(attrs.fallback_cols),
            rawLine: rawComment,
          });
        } else if (tag === 'check') {
          if (!attrs.id) {
            throw new Error(`@check 指令缺少必需属性 id: ${rawComment}`);
          }
          pending = {
            ...(pending ?? {}),
            kind: 'CHECK',
            id: attrs.id,
            title: attrs.title || attrs.id,
            level: normalizeCheckLevel(attrs.level),
          };
        } else if (tag === 'view') {
          if (!attrs.id) {
            throw new Error(`@view 指令缺少必需属性 id: ${rawComment}`);
          }
          pending = {
            ...(pending ?? {}),
            kind: 'VIEW',
            id: attrs.id,
            title: attrs.title || attrs.id,
          };
        } else if (tag === 'export') {
          pending = {
            ...(pending ?? {}),
            exportSheet: attrs.sheet,
          };
        }
      } else {
        // Keep regular comments inside SQL if we've started a statement
        if (currentSql.trim().length > 0) {
          currentSql += rawComment + '\n';
        }
      }

      i = lineEnd < n ? lineEnd + 1 : n;
      continue;
    }

    // Start of block comment
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      currentSql += '/*';
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      currentSql += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      currentSql += ch;
      i += 1;
      continue;
    }

    if (ch === ';') {
      flushStatement();
      i += 1;
      continue;
    }

    currentSql += ch;
    i += 1;
  }

  // Handle trailing statement without semicolon
  flushStatement();

  return {
    templateName: templateDisplayName,
    templatePath,
    sources,
    checks,
    views,
    statements,
  };
}

export function parseSqlTemplateFile(templatePath: string): ParsedSqlTemplate {
  if (fs.existsSync(templatePath) && fs.statSync(templatePath).isDirectory()) {
    throw new Error(
      `所选路径是文件夹而非 .sql 文件，且缺少规则包 manifest.yaml：${templatePath}`
    );
  }
  const buf = fs.readFileSync(templatePath);
  const content = new TextDecoder('utf-8').decode(buf);
  return parseSqlTemplateContent(content, templatePath);
}

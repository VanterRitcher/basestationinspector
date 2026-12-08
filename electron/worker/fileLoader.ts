import fs from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { SheetCandidate, SourceDirective, SourceMatchItem } from '@shared/types';

export interface ParsedSheetData {
  candidate: SheetCandidate;
  rawRows: string[][];
}

export interface ExtractedTableRows {
  headers: string[];
  rows: Array<{
    values: string[];
    sourceFile: string;
    rowNum: number; // 1-based original line/row number
  }>;
  sourceLabel: string;
}

const MAX_HEADER_SCAN_ROWS = 10;

/**
 * Detects file encoding for CSV files (UTF-8 BOM, UTF-16 BOM, strict UTF-8, fallback GB18030/GBK).
 */
export function decodeBufferWithDetection(buf: Buffer): { text: string; encoding: string } {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString('utf8'), encoding: 'UTF-8 (BOM)' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: iconv.decode(buf.subarray(2), 'utf16-le'), encoding: 'UTF-16LE' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: iconv.decode(buf.subarray(2), 'utf16-be'), encoding: 'UTF-16BE' };
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const text = decoder.decode(buf);
    return { text, encoding: 'UTF-8' };
  } catch {
    return { text: iconv.decode(buf, 'gb18030'), encoding: 'GBK / GB18030' };
  }
}

function normalizeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function isRowNonEmpty(row: string[]): boolean {
  return row.some((cell) => cell.trim().length > 0);
}

/**
 * Heuristically picks the best header row in the top 10 rows when no specific mustCols are given.
 * Skips 1-column export title banners, comment lines, or mostly-numeric rows.
 */
function detectDefaultHeaderRow(rawRows: string[][]): number {
  const limit = Math.min(MAX_HEADER_SCAN_ROWS, rawRows.length);
  let bestIdx = 0;
  let bestScore = -Infinity;

  for (let r = 0; r < limit; r++) {
    const row = rawRows[r] ?? [];
    const nonEmpty = row.map((c) => c.trim()).filter((c) => c.length > 0);
    if (nonEmpty.length === 0) continue;

    // Skip single-cell preamble banners like "导出时间: 2026-01-01" or "# 说明..."
    if (nonEmpty.length === 1 && limit > 1) {
      continue;
    }

    const uniqueCount = new Set(nonEmpty).size;
    const numericCount = nonEmpty.filter((c) => /^-?\d+(\.\d+)?%?$/.test(c)).length;
    const longSentenceCount = nonEmpty.filter((c) => c.length > 40).length;
    const chineseOrAlphaCount = nonEmpty.filter((c) => /[\u4e00-\u9fa5A-Za-z_]/.test(c)).length;

    // Favor rows with many distinct textual column labels and very few numeric-only cells
    const score =
      uniqueCount * 3 +
      chineseOrAlphaCount * 2 -
      numericCount * 4 -
      longSentenceCount * 5 -
      r * 0.25;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  return bestIdx;
}

function findBestHeaderRowForCols(
  rawRows: string[][],
  mustCols: string[],
  defaultRowIdx: number
): { headerRowIndex: number; matchedCount: number; missingCols: string[] } {
  if (mustCols.length === 0) {
    return { headerRowIndex: defaultRowIdx, matchedCount: 0, missingCols: [] };
  }

  const limit = Math.min(MAX_HEADER_SCAN_ROWS, rawRows.length);
  let bestIdx = defaultRowIdx;
  let bestMatched = -1;
  let bestMissing = [...mustCols];

  for (let r = 0; r < limit; r++) {
    const rowSet = new Set((rawRows[r] ?? []).map((c) => c.trim()));
    const missing = mustCols.filter((col) => !rowSet.has(col));
    const matched = mustCols.length - missing.length;
    if (matched > bestMatched) {
      bestMatched = matched;
      bestIdx = r;
      bestMissing = missing;
      if (matched === mustCols.length) break;
    }
  }

  return {
    headerRowIndex: bestIdx,
    matchedCount: Math.max(0, bestMatched),
    missingCols: bestMissing,
  };
}

/**
 * Scans one CSV or Excel file and returns all SheetCandidates (1 for CSV, N for multi-sheet Excel).
 */
export function scanFileToCandidates(filePath: string): ParsedSheetData[] {
  const fileName = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.csv' || ext === '.txt') {
    const buf = fs.readFileSync(filePath);
    const { text, encoding } = decodeBufferWithDetection(buf);
    const parsed = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: false,
    });
    const rawRows = (parsed.data ?? []).map((row) =>
      Array.isArray(row) ? row.map(normalizeCell) : [normalizeCell(row)]
    );

    const headerRowIndex = detectDefaultHeaderRow(rawRows);
    const headers = (rawRows[headerRowIndex] ?? []).map((h) => h.trim());
    const estimatedRowCount = rawRows
      .slice(headerRowIndex + 1)
      .filter((r) => isRowNonEmpty(r)).length;

    const candidate: SheetCandidate = {
      id: `${filePath}::__CSV__`,
      filePath,
      fileName,
      sheetName: '__CSV__',
      displayName: fileName,
      fileType: 'csv',
      encoding,
      headerRowIndex,
      headers,
      previewRows: rawRows.slice(0, MAX_HEADER_SCAN_ROWS),
      estimatedRowCount,
    };

    return [{ candidate, rawRows }];
  }

  if (ext === '.xlsx' || ext === '.xls') {
    const workbook = XLSX.readFile(filePath, {
      raw: false,
      cellDates: false,
    });

    const results: ParsedSheetData[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: true,
      });
      const rawRows = matrix.map((row) =>
        Array.isArray(row) ? row.map(normalizeCell) : [normalizeCell(row)]
      );

      const headerRowIndex = detectDefaultHeaderRow(rawRows);
      const headers = (rawRows[headerRowIndex] ?? []).map((h) => h.trim());
      const estimatedRowCount = rawRows
        .slice(headerRowIndex + 1)
        .filter((r) => isRowNonEmpty(r)).length;

      const candidate: SheetCandidate = {
        id: `${filePath}::${sheetName}`,
        filePath,
        fileName,
        sheetName,
        displayName: `${fileName} [${sheetName}]`,
        fileType: 'excel',
        encoding: 'Excel Workbook',
        headerRowIndex,
        headers,
        previewRows: rawRows.slice(0, MAX_HEADER_SCAN_ROWS),
        estimatedRowCount,
      };
      results.push({ candidate, rawRows });
    }
    return results;
  }

  throw new Error(`不支持的文件格式: ${fileName}（仅支持 .csv / .xlsx / .xls）`);
}

/**
 * Auto-matches @source directives against scanned file/sheet candidates.
 */
export function matchDirectivesToCandidates(
  directives: SourceDirective[],
  parsedSheets: ParsedSheetData[]
): SourceMatchItem[] {
  const usedCandidateIds = new Set<string>();
  const matches: SourceMatchItem[] = [];

  for (const directive of directives) {
    let regex: RegExp;
    try {
      regex = new RegExp(directive.fileRegex, 'i');
    } catch {
      regex = /.*/i;
    }

    let bestSheet: ParsedSheetData | null = null;
    let bestScore = -1;
    let bestHeaderIdx = 0;
    let bestMissing: string[] = [...directive.mustCols];
    let bestReason = '';

    for (const item of parsedSheets) {
      const { candidate, rawRows } = item;
      const nameMatched =
        regex.test(candidate.fileName) ||
        regex.test(candidate.displayName) ||
        (candidate.sheetName !== '__CSV__' && regex.test(candidate.sheetName));

      const colCheck = findBestHeaderRowForCols(
        rawRows,
        directive.mustCols,
        candidate.headerRowIndex
      );

      const colRatio =
        directive.mustCols.length > 0
          ? colCheck.matchedCount / directive.mustCols.length
          : 1;

      // Must satisfy either filename regex or at least 60% of must_cols to be considered
      if (!nameMatched && colRatio < 0.6) {
        continue;
      }

      let score = 0;
      if (nameMatched) score += 50;
      score += Math.round(colRatio * 50);
      if (colCheck.missingCols.length === 0 && directive.mustCols.length > 0) {
        score += 20;
      }
      if (usedCandidateIds.has(candidate.id)) {
        score -= 15;
      }

      if (score > bestScore) {
        bestScore = score;
        bestSheet = item;
        bestHeaderIdx = colCheck.headerRowIndex;
        bestMissing = colCheck.missingCols;
        if (nameMatched && colCheck.missingCols.length === 0) {
          bestReason = `文件名正则匹配 + 必需列全匹配 (表头第 ${colCheck.headerRowIndex + 1} 行)`;
        } else if (nameMatched) {
          bestReason = `文件名正则匹配，但缺失列: ${colCheck.missingCols.join(', ')}`;
        } else {
          bestReason = `按必需列内容匹配 (表头第 ${colCheck.headerRowIndex + 1} 行)`;
        }
      }
    }

    if (bestSheet) {
      usedCandidateIds.add(bestSheet.candidate.id);
      const isComplete = bestMissing.length === 0;
      matches.push({
        directive,
        matchedCandidateId: bestSheet.candidate.id,
        headerRowIndex: bestHeaderIdx,
        matchScore: bestScore,
        missingCols: bestMissing,
        status: isComplete ? 'MATCHED' : 'PARTIAL',
        matchReason: bestReason,
      });
    } else if (directive.optional) {
      matches.push({
        directive,
        matchedCandidateId: null,
        headerRowIndex: 0,
        matchScore: 0,
        missingCols: [],
        status: 'OPTIONAL_EMPTY',
        matchReason: '可选表未导入，将按 fallback_cols 自动创建 0 行空壳表',
      });
    } else {
      matches.push({
        directive,
        matchedCandidateId: null,
        headerRowIndex: 0,
        matchScore: 0,
        missingCols: [...directive.mustCols],
        status: 'MISSING_REQUIRED',
        matchReason: '未自动匹配到必需源表，请手动下拉指定或补充导入文件',
      });
    }
  }

  return matches;
}

/**
 * Extracts sanitized headers & rows with exact original `_source_file` and 1-based `_row_num`.
 */
export function extractRowsFromSheet(
  parsed: ParsedSheetData,
  headerRowIndex: number
): ExtractedTableRows {
  const { candidate, rawRows } = parsed;
  const rawHeaderRow = rawRows[headerRowIndex] ?? [];

  // Determine widest row among header + data rows so no trailing columns are dropped
  let maxCols = rawHeaderRow.length;
  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    if (rawRows[i].length > maxCols) {
      maxCols = rawRows[i].length;
    }
  }

  // Deduplicate & sanitize column names
  const headers: string[] = [];
  const used = new Map<string, number>();
  for (let c = 0; c < maxCols; c++) {
    let base = (rawHeaderRow[c] ?? '').trim();
    if (!base) {
      base = `col_${c + 1}`;
    }
    // Avoid collision with system trace columns
    if (base === '_source_file' || base === '_row_num') {
      base = `${base}_src`;
    }
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    headers.push(count === 0 ? base : `${base}_${count + 1}`);
  }

  const sourceLabel =
    candidate.fileType === 'excel'
      ? `${candidate.fileName} [${candidate.sheetName}]`
      : candidate.fileName;

  const rows: ExtractedTableRows['rows'] = [];
  for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
    const row = rawRows[r] ?? [];
    if (!isRowNonEmpty(row)) continue;

    const values: string[] = new Array(headers.length);
    for (let c = 0; c < headers.length; c++) {
      values[c] = (row[c] ?? '').trim();
    }
    rows.push({
      values,
      sourceFile: sourceLabel,
      rowNum: r + 1, // 1-based original row number
    });
  }

  return { headers, rows, sourceLabel };
}

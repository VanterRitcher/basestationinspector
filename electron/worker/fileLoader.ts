import fs from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  PlatformKind,
  SheetCandidate,
  SourceDirective,
  SourceMatchItem,
  TableRoleKind,
} from '@shared/types';
import { FastXlsxSession } from './fastXlsxReader';

export interface ParsedSheetData {
  candidate: SheetCandidate;
  rawRows: string[][];
  isSampleOnly?: boolean;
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

const DICT_SHEET_PLATFORM: Record<string, PlatformKind> = {
  itbbu_equip_type: 'ITBBU',
  itbbu_capacity: 'ITBBU',
  sdr_equip_type: 'SDR',
  sdr_capacity: 'SDR',
  equip_type: 'DICT',
  capacity: 'DICT',
};

const KNOWN_ITBBU_SHEETS = new Set([
  'replaceableunit',
  'ricable',
  'bppoolfunction',
  'rflink',
  'aautxrxgroup',
  'irrrutxrxgroup',
  'prrutxrxgroup',
  'sectorfunction',
  'nrsectorcarrier',
  'nrcarrier',
  'carrierdl',
  'carrierul',
  'cplist',
  'nrcelldu',
  'enbcucpfunction',
  'ecellequipfuncfddlte',
  'dueutrancellfddlte',
  'cueutrancellfddlte',
  'ducarriernb',
  'dueutrancellnbiot',
  'cueutrancellnbiot',
  'cucarriernb',
]);

const KNOWN_SDR_SHEETS = new Set([
  'rack',
  'subrack',
  'slot',
  'pluginunit',
  'sdrdevicegroup',
  'fibercable',
  'ethernetinterfacecable',
  'ecellequipmentfunction',
  'eutrancellfdd',
  'carriernb',
  'eutrancellnbiot',
]);

function normalizeMocPath(raw: string): string {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!cleaned) return '';
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

function inferMocPathFromLdn(ldnValue: string): string | undefined {
  const trimmed = ldnValue.trim();
  if (!trimmed || !trimmed.includes('=')) return undefined;
  const segments = trimmed
    .split(',')
    .map((seg) => seg.trim())
    .map((seg) => {
      const eq = seg.indexOf('=');
      return eq > 0 ? seg.slice(0, eq).trim() : '';
    })
    .filter((s) => /^[A-Za-z][A-Za-z0-9_]*$/.test(s));
  if (segments.length === 0) return undefined;
  if (segments[0].toLowerCase() === 'managedelement') {
    return '/' + segments.join('/');
  }
  return '/ManagedElement/' + segments.join('/');
}

function inferPlatformFromMoc(mocPath?: string): PlatformKind {
  if (!mocPath) return 'UNKNOWN';
  const m = mocPath.toLowerCase();
  if (
    m.includes('/sdrdevicegroup') ||
    m.includes('/fibercable') ||
    m.includes('/ethernetinterfacecable') ||
    m.includes('/enbfunctionfdd') ||
    m.includes('/enbfunctionnbiot') ||
    m.includes('/subrack') ||
    m.includes('/pluginunit')
  ) {
    return 'SDR';
  }
  if (
    m.includes('/replaceableunit') ||
    m.includes('/ricable') ||
    m.includes('/bppoolfunction') ||
    m.includes('/sectorfunction') ||
    m.includes('/nrradioinfrastructure') ||
    m.includes('/gnbdufunction') ||
    m.includes('/enbdufunction') ||
    m.includes('/enbcucpfunction')
  ) {
    return 'ITBBU';
  }
  return 'UNKNOWN';
}

function sampleColumnValues(
  rawRows: string[][],
  headerRowIndex: number,
  colName: string,
  maxSamples = 15
): string[] {
  const headers = (rawRows[headerRowIndex] ?? []).map((h) => h.trim());
  const idx = headers.findIndex((h) => h === colName);
  if (idx < 0) return [];
  const out: string[] = [];
  for (let r = headerRowIndex + 1; r < rawRows.length && out.length < maxSamples; r++) {
    const val = (rawRows[r]?.[idx] ?? '').trim();
    if (val) out.push(val);
  }
  return out;
}

function inferPlatformFromNeTypeSamples(samples: string[]): PlatformKind {
  for (const s of samples) {
    const u = s.toUpperCase();
    if (u.includes('SDR')) return 'SDR';
    if (u.includes('ITBBU') || u.includes('IT-BBU')) return 'ITBBU';
  }
  return 'UNKNOWN';
}

function classifySingleCandidate(
  item: ParsedSheetData,
  workbookPlatform: PlatformKind,
  explicitPlatform?: PlatformKind
): void {
  const { candidate, rawRows } = item;
  const sheetKey =
    candidate.sheetName === '__CSV__'
      ? getCsvStem(candidate.fileName)
      : candidate.sheetName.trim();
  const sheetLower = sheetKey.toLowerCase();
  const headerSet = new Set(candidate.headers.map((h) => h.trim()));

  const strictExplicit =
    explicitPlatform === 'ITBBU' || explicitPlatform === 'SDR' ? explicitPlatform : undefined;

  if (candidate.tableRole === 'META_INDEX') {
    candidate.platformHint = strictExplicit ?? (workbookPlatform !== 'UNKNOWN' ? workbookPlatform : candidate.platformHint ?? 'UNKNOWN');
    return;
  }

  // Dictionary tables always keep their dictionary role & platform
  if (sheetLower in DICT_SHEET_PLATFORM) {
    candidate.tableRole = 'DICT';
    candidate.platformHint = DICT_SHEET_PLATFORM[sheetLower];
    return;
  }

  const hasNeId = headerSet.has('网元ID') || headerSet.has('meid');
  const hasLdn = headerSet.has('LDN');
  const isManagedElement = sheetLower === 'managedelement' && hasNeId;

  if (isManagedElement) {
    candidate.tableRole = 'MO_NODE';
    if (!candidate.mocPath) candidate.mocPath = '/ManagedElement';
  } else if (hasLdn && hasNeId) {
    candidate.tableRole = 'MO_NODE';
    if (!candidate.mocPath) {
      const ldnSamples = sampleColumnValues(rawRows, candidate.headerRowIndex, 'LDN', 5);
      for (const ldn of ldnSamples) {
        const inferred = inferMocPathFromLdn(ldn);
        if (inferred) {
          candidate.mocPath = inferred;
          break;
        }
      }
    }
  } else if (candidate.mocPath) {
    candidate.tableRole = 'MO_NODE';
  } else {
    candidate.tableRole = 'EXT_TABLE';
  }

  // Platform priority: explicit user entry slot (ITBBU / SDR) > mocPath > workbookPlatform > 网元类型 > known sheet name
  if (strictExplicit) {
    candidate.platformHint = strictExplicit;
    return;
  }

  const fromMoc = inferPlatformFromMoc(candidate.mocPath);
  if (fromMoc !== 'UNKNOWN') {
    candidate.platformHint = fromMoc;
  } else if (workbookPlatform !== 'UNKNOWN') {
    candidate.platformHint = workbookPlatform;
  } else {
    const neTypeSamples = sampleColumnValues(rawRows, candidate.headerRowIndex, '网元类型', 10);
    const fromNeType = inferPlatformFromNeTypeSamples(neTypeSamples);
    if (fromNeType !== 'UNKNOWN') {
      candidate.platformHint = fromNeType;
    } else if (KNOWN_SDR_SHEETS.has(sheetLower)) {
      candidate.platformHint = 'SDR';
    } else if (KNOWN_ITBBU_SHEETS.has(sheetLower)) {
      candidate.platformHint = 'ITBBU';
    } else {
      candidate.platformHint = candidate.tableRole === 'EXT_TABLE' ? 'EXT' : 'UNKNOWN';
    }
  }
}

/**
 * Enriches all sheets in one Excel workbook using its optional `index` sheet (`索引` -> `MOC路径`).
 */
function enrichWorkbookCandidates(
  results: ParsedSheetData[],
  explicitPlatform?: PlatformKind
): void {
  const mocBySheetLower = new Map<string, string>();
  let workbookPlatform: PlatformKind =
    explicitPlatform === 'ITBBU' || explicitPlatform === 'SDR' ? explicitPlatform : 'UNKNOWN';

  // 1. Parse `index` sheet if present
  for (const item of results) {
    const sheetLower = item.candidate.sheetName.trim().toLowerCase();
    const headerCheck = findBestHeaderRowForCols(
      item.rawRows,
      ['索引', 'MOC路径'],
      item.candidate.headerRowIndex
    );
    if (sheetLower === 'index' && headerCheck.missingCols.length === 0) {
      item.candidate.tableRole = 'META_INDEX';
      item.candidate.headerRowIndex = headerCheck.headerRowIndex;
      item.candidate.headers = (item.rawRows[headerCheck.headerRowIndex] ?? []).map((h) =>
        h.trim()
      );
      const idxCol = item.candidate.headers.indexOf('索引');
      const mocCol = item.candidate.headers.indexOf('MOC路径');
      for (let r = headerCheck.headerRowIndex + 1; r < item.rawRows.length; r++) {
        const row = item.rawRows[r] ?? [];
        const sName = (row[idxCol] ?? '').trim();
        const mPath = normalizeMocPath(row[mocCol] ?? '');
        if (sName && mPath) {
          mocBySheetLower.set(sName.toLowerCase(), mPath);
          if (workbookPlatform === 'UNKNOWN') {
            workbookPlatform = inferPlatformFromMoc(mPath);
          }
        }
      }
      break;
    }
  }

  // 2. Fallback workbook platform detection from ManagedElement or known sheet names
  if (workbookPlatform === 'UNKNOWN') {
    for (const item of results) {
      const sheetLower = item.candidate.sheetName.trim().toLowerCase();
      if (KNOWN_SDR_SHEETS.has(sheetLower)) {
        workbookPlatform = 'SDR';
        break;
      }
      if (KNOWN_ITBBU_SHEETS.has(sheetLower)) {
        workbookPlatform = 'ITBBU';
        break;
      }
    }
  }
  if (workbookPlatform === 'UNKNOWN') {
    const meSheet = results.find(
      (i) => i.candidate.sheetName.trim().toLowerCase() === 'managedelement'
    );
    if (meSheet) {
      const samples = sampleColumnValues(
        meSheet.rawRows,
        meSheet.candidate.headerRowIndex,
        '网元类型',
        10
      );
      workbookPlatform = inferPlatformFromNeTypeSamples(samples);
    }
  }

  // 3. Apply mocPath + tableRole + platformHint to each sheet
  for (const item of results) {
    const sLower = item.candidate.sheetName.trim().toLowerCase();
    const mappedMoc = mocBySheetLower.get(sLower);
    if (mappedMoc) {
      item.candidate.mocPath = mappedMoc;
    }
    classifySingleCandidate(item, workbookPlatform, explicitPlatform);
  }
}

const PREFLIGHT_SAMPLE_ROWS = 25;

/**
 * High-speed, constant-memory async preflight scanner.
 * - For `.xlsx`: uses random-access streaming (`yauzl + saxes`), reading full `index` sheet
 *   and ONLY top 25 rows of every other sheet (aborting decompression immediately).
 * - For `.xls`: uses SheetJS with `sheetRows: 25, raw: true` (skipping styles/formulas).
 * - For `.csv`/`.txt`: parses CSV text cleanly.
 */
export async function scanFileToCandidatesAsync(
  filePath: string,
  explicitPlatform?: PlatformKind
): Promise<ParsedSheetData[]> {
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    throw new Error(`数据文件列表中包含了文件夹而非数据文件，请移除：${filePath}`);
  }
  const fileName = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.csv' || ext === '.txt') {
    return scanFileToCandidates(filePath, explicitPlatform);
  }

  if (ext === '.xlsx') {
    const session = await FastXlsxSession.open(filePath);
    try {
      const results: ParsedSheetData[] = [];
      for (const sInfo of session.sheets) {
        const isIndexSheet = sInfo.name.trim().toLowerCase() === 'index';
        const sampleRows: string[][] = [];
        let maxRowSeen = 0;

        const { dimensionRows, rowsEmitted } = await session.streamSheet(
          sInfo.name,
          (rowNum, values) => {
            if (isIndexSheet) {
              while (sampleRows.length < rowNum - 1) sampleRows.push([]);
              sampleRows[rowNum - 1] = values;
            } else if (rowNum <= PREFLIGHT_SAMPLE_ROWS) {
              while (sampleRows.length < rowNum - 1) sampleRows.push([]);
              sampleRows[rowNum - 1] = values;
            }
            if (rowNum > maxRowSeen) maxRowSeen = rowNum;
          },
          isIndexSheet ? undefined : { maxRows: PREFLIGHT_SAMPLE_ROWS }
        );

        const headerRowIndex = detectDefaultHeaderRow(sampleRows);
        const headers = (sampleRows[headerRowIndex] ?? []).map((h) => h.trim());

        let estimatedRowCount = 0;
        if (dimensionRows > headerRowIndex + 1) {
          estimatedRowCount = dimensionRows - (headerRowIndex + 1);
        } else {
          for (let r = headerRowIndex + 1; r < sampleRows.length; r++) {
            if (isRowNonEmpty(sampleRows[r] ?? [])) estimatedRowCount++;
          }
          if (!isIndexSheet && rowsEmitted >= PREFLIGHT_SAMPLE_ROWS && maxRowSeen > sampleRows.length) {
            estimatedRowCount = Math.max(estimatedRowCount, maxRowSeen - (headerRowIndex + 1));
          }
        }

        const candidate: SheetCandidate = {
          id: `${filePath}::${sInfo.name}`,
          filePath,
          fileName,
          sheetName: sInfo.name,
          displayName: `${fileName} [${sInfo.name}]`,
          fileType: 'excel',
          encoding: 'Excel Workbook (Stream)',
          headerRowIndex,
          headers,
          previewRows: sampleRows.slice(0, MAX_HEADER_SCAN_ROWS),
          estimatedRowCount,
        };
        results.push({ candidate, rawRows: sampleRows, isSampleOnly: !isIndexSheet });
      }
      enrichWorkbookCandidates(results, explicitPlatform);
      return results;
    } finally {
      session.close();
    }
  }

  if (ext === '.xls') {
    const workbook = XLSX.readFile(filePath, {
      raw: true,
      cellDates: false,
      cellStyles: false,
      cellFormula: false,
      cellHTML: false,
      sheetRows: PREFLIGHT_SAMPLE_ROWS,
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
      let estimatedRowCount = 0;
      const ref = sheet['!ref'];
      if (ref) {
        const range = XLSX.utils.decode_range(ref);
        estimatedRowCount = Math.max(0, range.e.r - headerRowIndex);
      } else {
        for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
          if (isRowNonEmpty(rawRows[r])) estimatedRowCount++;
        }
      }
      const candidate: SheetCandidate = {
        id: `${filePath}::${sheetName}`,
        filePath,
        fileName,
        sheetName,
        displayName: `${fileName} [${sheetName}]`,
        fileType: 'excel',
        encoding: 'Excel 97-2003 (.xls)',
        headerRowIndex,
        headers,
        previewRows: rawRows.slice(0, MAX_HEADER_SCAN_ROWS),
        estimatedRowCount,
      };
      results.push({ candidate, rawRows, isSampleOnly: sheetName.trim().toLowerCase() !== 'index' });
    }
    enrichWorkbookCandidates(results, explicitPlatform);
    return results;
  }

  throw new Error(`不支持的文件格式: ${fileName}（仅支持 .csv / .xlsx / .xls）`);
}

/**
 * Scans one CSV or Excel file synchronously (legacy fallback for small files).
 */
export function scanFileToCandidates(
  filePath: string,
  explicitPlatform?: PlatformKind
): ParsedSheetData[] {
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    throw new Error(`数据文件列表中包含了文件夹而非数据文件，请移除：${filePath}`);
  }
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

    const single: ParsedSheetData = { candidate, rawRows };
    classifySingleCandidate(
      single,
      explicitPlatform === 'ITBBU' || explicitPlatform === 'SDR' ? explicitPlatform : 'UNKNOWN',
      explicitPlatform
    );
    return [single];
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
    enrichWorkbookCandidates(results, explicitPlatform);
    return results;
  }

  throw new Error(`不支持的文件格式: ${fileName}（仅支持 .csv / .xlsx / .xls）`);
}

function getCsvStem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim();
}

/**
 * Auto-matches @source directives against scanned file/sheet candidates.
 * Supports worksheet-name-first indexing (`sheet` / `sheet_regex`, file name unrestricted)
 * including automatic multi-file same-sheet merging, plus backward-compatible `file_regex`.
 */
export function matchDirectivesToCandidates(
  directives: SourceDirective[],
  parsedSheets: ParsedSheetData[]
): SourceMatchItem[] {
  const usedCandidateIds = new Set<string>();
  const matches: SourceMatchItem[] = [];

  for (const directive of directives) {
    // --- Mode A0: Exact MOC Path routing (`moc` attribute, disambiguates same-name ITBBU/SDR sheets) ---
    if (directive.mocPath) {
      const targetMoc = normalizeMocPath(directive.mocPath).toLowerCase();
      const mocHits: Array<{
        item: ParsedSheetData;
        headerRowIndex: number;
        missingCols: string[];
        score: number;
      }> = [];

      for (const item of parsedSheets) {
        const { candidate, rawRows } = item;
        if (candidate.tableRole === 'META_INDEX') continue;
        if (
          directive.platform &&
          candidate.platformHint &&
          candidate.platformHint !== 'UNKNOWN' &&
          candidate.platformHint !== directive.platform
        ) {
          continue;
        }
        const candMoc = candidate.mocPath ? normalizeMocPath(candidate.mocPath).toLowerCase() : '';
        if (candMoc !== targetMoc) continue;

        const colCheck = findBestHeaderRowForCols(
          rawRows,
          directive.mustCols,
          candidate.headerRowIndex
        );
        const colRatio =
          directive.mustCols.length > 0
            ? colCheck.matchedCount / directive.mustCols.length
            : 1;
        mocHits.push({
          item,
          headerRowIndex: colCheck.headerRowIndex,
          missingCols: colCheck.missingCols,
          score: 120 + Math.round(colRatio * 50) + (colCheck.missingCols.length === 0 ? 20 : 0),
        });
      }

      if (mocHits.length > 0) {
        mocHits.sort((a, b) => b.score - a.score);
        const primary = mocHits[0];
        const allIds = mocHits.map((h) => h.item.candidate.id);
        for (const id of allIds) usedCandidateIds.add(id);
        const isComplete = primary.missingCols.length === 0;
        const multiHint =
          mocHits.length > 1 ? `（合并 ${mocHits.length} 个文件中的同 MOC 工作表）` : '';
        matches.push({
          directive,
          matchedCandidateId: primary.item.candidate.id,
          matchedCandidateIds: allIds,
          headerRowIndex: primary.headerRowIndex,
          matchScore: primary.score,
          missingCols: primary.missingCols,
          status: isComplete ? 'MATCHED' : 'PARTIAL',
          matchReason: isComplete
            ? `MOC 路径 "${directive.mocPath}" 精确路由${multiHint} (表头第 ${primary.headerRowIndex + 1} 行)`
            : `MOC 路径命中${multiHint}，但缺失列: ${primary.missingCols.join(', ')}`,
        });
        continue;
      }

      if (!directive.sheet && !directive.sheetRegex) {
        matches.push({
          directive,
          matchedCandidateId: null,
          matchedCandidateIds: [],
          headerRowIndex: 0,
          matchScore: 0,
          missingCols: directive.optional ? [] : [...directive.mustCols],
          status: directive.optional ? 'OPTIONAL_EMPTY' : 'MISSING_REQUIRED',
          matchReason: directive.optional
            ? `未找到可选 MOC 路径 "${directive.mocPath}"，将自动创建 0 行空壳表`
            : `未找到必需 MOC 路径 "${directive.mocPath}"，请补充导入文件`,
        });
        continue;
      }
    }

    // --- Mode A: Worksheet-name-first indexing (`sheet` or `sheet_regex`) ---
    if (directive.sheet || directive.sheetRegex) {
      const targetLower = (directive.sheet ?? '').trim().toLowerCase();
      let sheetRe: RegExp | null = null;
      if (directive.sheetRegex) {
        try {
          sheetRe = new RegExp(directive.sheetRegex, 'i');
        } catch {
          sheetRe = null;
        }
      }

      // Collect all candidates matching by worksheet name (or CSV filename stem)
      const exactHits: Array<{
        item: ParsedSheetData;
        headerRowIndex: number;
        missingCols: string[];
        score: number;
      }> = [];

      let bestFallback: {
        item: ParsedSheetData;
        headerRowIndex: number;
        missingCols: string[];
        score: number;
        reason: string;
      } | null = null;

      for (const item of parsedSheets) {
        const { candidate, rawRows } = item;
        if (candidate.tableRole === 'META_INDEX') continue;
        if (
          directive.platform &&
          candidate.platformHint &&
          candidate.platformHint !== 'UNKNOWN' &&
          candidate.platformHint !== directive.platform
        ) {
          continue;
        }
        const sheetKey =
          candidate.sheetName === '__CSV__'
            ? getCsvStem(candidate.fileName)
            : candidate.sheetName.trim();
        const sheetKeyLower = sheetKey.toLowerCase();

        const colCheck = findBestHeaderRowForCols(
          rawRows,
          directive.mustCols,
          candidate.headerRowIndex
        );
        const colRatio =
          directive.mustCols.length > 0
            ? colCheck.matchedCount / directive.mustCols.length
            : 1;

        const isExactSheet = Boolean(targetLower && sheetKeyLower === targetLower);
        const isRegexSheet = Boolean(sheetRe && sheetRe.test(sheetKey));

        if (isExactSheet || isRegexSheet) {
          const score =
            (isExactSheet ? 100 : 85) +
            Math.round(colRatio * 50) +
            (colCheck.missingCols.length === 0 ? 20 : 0);
          exactHits.push({
            item,
            headerRowIndex: colCheck.headerRowIndex,
            missingCols: colCheck.missingCols,
            score,
          });
          continue;
        }

        // Fallback: if no sheet name matched, allow 100% must_cols match on unused sheet
        if (directive.mustCols.length >= 3 && colCheck.missingCols.length === 0) {
          const score = 60 + (usedCandidateIds.has(candidate.id) ? -20 : 0);
          if (!bestFallback || score > bestFallback.score) {
            bestFallback = {
              item,
              headerRowIndex: colCheck.headerRowIndex,
              missingCols: colCheck.missingCols,
              score,
              reason: `按必需列全匹配回退识别 (工作表 ${sheetKey} · 表头第 ${colCheck.headerRowIndex + 1} 行)`,
            };
          }
        }
      }

      if (exactHits.length > 0) {
        exactHits.sort((a, b) => b.score - a.score);
        const primary = exactHits[0];
        const allIds = exactHits.map((h) => h.item.candidate.id);
        for (const id of allIds) usedCandidateIds.add(id);

        const combinedMissing = primary.missingCols;
        const isComplete = combinedMissing.length === 0;
        const multiHint =
          exactHits.length > 1 ? `（合并 ${exactHits.length} 个文件中的同名工作表）` : '';

        matches.push({
          directive,
          matchedCandidateId: primary.item.candidate.id,
          matchedCandidateIds: allIds,
          headerRowIndex: primary.headerRowIndex,
          matchScore: primary.score,
          missingCols: combinedMissing,
          status: isComplete ? 'MATCHED' : 'PARTIAL',
          matchReason: isComplete
            ? `工作表名 "${directive.sheet ?? directive.sheetRegex}" 精确索引${multiHint} (表头第 ${primary.headerRowIndex + 1} 行)`
            : `工作表名命中${multiHint}，但缺失列: ${combinedMissing.join(', ')}`,
        });
        continue;
      }

      if (bestFallback) {
        usedCandidateIds.add(bestFallback.item.candidate.id);
        matches.push({
          directive,
          matchedCandidateId: bestFallback.item.candidate.id,
          matchedCandidateIds: [bestFallback.item.candidate.id],
          headerRowIndex: bestFallback.headerRowIndex,
          matchScore: bestFallback.score,
          missingCols: bestFallback.missingCols,
          status: 'MATCHED',
          matchReason: bestFallback.reason,
        });
        continue;
      }

      if (directive.optional) {
        matches.push({
          directive,
          matchedCandidateId: null,
          matchedCandidateIds: [],
          headerRowIndex: 0,
          matchScore: 0,
          missingCols: [],
          status: 'OPTIONAL_EMPTY',
          matchReason: `未找到可选工作表 "${directive.sheet ?? directive.sheetRegex}"，将自动创建 0 行空壳表`,
        });
      } else {
        matches.push({
          directive,
          matchedCandidateId: null,
          matchedCandidateIds: [],
          headerRowIndex: 0,
          matchScore: 0,
          missingCols: [...directive.mustCols],
          status: 'MISSING_REQUIRED',
          matchReason: `未找到必需工作表 "${directive.sheet ?? directive.sheetRegex}"，请手动下拉指定或补充导入文件`,
        });
      }
      continue;
    }

    // --- Mode B: Backward-compatible file_regex + must_cols matching ---
    let regex: RegExp;
    try {
      regex = new RegExp(directive.fileRegex || '.*', 'i');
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
        matchedCandidateIds: [bestSheet.candidate.id],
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
        matchedCandidateIds: [],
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
        matchedCandidateIds: [],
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

export function sanitizeHeaderList(rawHeaderRow: string[]): string[] {
  const headers: string[] = [];
  const used = new Map<string, number>();
  for (let c = 0; c < rawHeaderRow.length; c++) {
    let base = (rawHeaderRow[c] ?? '').trim();
    if (!base) {
      base = `col_${c + 1}`;
    }
    if (base === '_source_file' || base === '_row_num') {
      base = `${base}_src`;
    }
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    headers.push(count === 0 ? base : `${base}_${count + 1}`);
  }
  return headers;
}

/**
 * Resolves exact sanitized column headers at `headerRowIndex` without loading the full sheet.
 */
export async function resolveSheetHeadersAsync(
  parsed: ParsedSheetData,
  headerRowIndex: number,
  xlsxSession?: FastXlsxSession
): Promise<string[]> {
  if (headerRowIndex < parsed.rawRows.length && parsed.rawRows[headerRowIndex]?.length > 0) {
    return sanitizeHeaderList(parsed.rawRows[headerRowIndex]);
  }
  const { filePath, sheetName } = parsed.candidate;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.xlsx') {
    const ownSession = !xlsxSession;
    const session = xlsxSession ?? (await FastXlsxSession.open(filePath));
    try {
      let foundRow: string[] = [];
      await session.streamSheet(
        sheetName,
        (rowNum, values) => {
          if (rowNum === headerRowIndex + 1) foundRow = values;
        },
        { maxRows: headerRowIndex + 2 }
      );
      return sanitizeHeaderList(foundRow);
    } finally {
      if (ownSession) session.close();
    }
  }
  return sanitizeHeaderList(parsed.rawRows[headerRowIndex] ?? []);
}

/**
 * Streams data rows of one sheet (after `headerRowIndex`) directly to `onRow`,
 * using constant memory for `.xlsx` files via `FastXlsxSession`.
 */
export async function streamSheetRowsAsync(
  parsed: ParsedSheetData,
  headerRowIndex: number,
  onRow: (values: string[], sourceFile: string, rowNum: number) => void,
  xlsxSession?: FastXlsxSession
): Promise<{ sourceLabel: string; rowCount: number }> {
  const { candidate } = parsed;
  const sourceLabel =
    candidate.fileType === 'excel'
      ? `${candidate.fileName} [${candidate.sheetName}]`
      : candidate.fileName;

  const ext = path.extname(candidate.filePath).toLowerCase();

  if (ext === '.xlsx') {
    const ownSession = !xlsxSession;
    const session = xlsxSession ?? (await FastXlsxSession.open(candidate.filePath));
    let rowCount = 0;
    try {
      await session.streamSheet(candidate.sheetName, (rowNum, values) => {
        if (rowNum <= headerRowIndex + 1) return;
        if (!isRowNonEmpty(values)) return;
        onRow(values, sourceLabel, rowNum);
        rowCount++;
      });
    } finally {
      if (ownSession) session.close();
    }
    return { sourceLabel, rowCount };
  }

  if (ext === '.xls') {
    const workbook = XLSX.readFile(candidate.filePath, {
      raw: true,
      cellDates: false,
      cellStyles: false,
      cellFormula: false,
      cellHTML: false,
      sheets: [candidate.sheetName],
    });
    const sheet = workbook.Sheets[candidate.sheetName];
    let rowCount = 0;
    if (sheet) {
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: true,
      });
      for (let r = headerRowIndex + 1; r < matrix.length; r++) {
        const raw = Array.isArray(matrix[r]) ? matrix[r].map(normalizeCell) : [normalizeCell(matrix[r])];
        if (!isRowNonEmpty(raw)) continue;
        onRow(raw, sourceLabel, r + 1);
        rowCount++;
      }
    }
    return { sourceLabel, rowCount };
  }

  // CSV / TXT (already parsed in memory)
  let rowCount = 0;
  for (let r = headerRowIndex + 1; r < parsed.rawRows.length; r++) {
    const row = parsed.rawRows[r] ?? [];
    if (!isRowNonEmpty(row)) continue;
    onRow(row, sourceLabel, r + 1);
    rowCount++;
  }
  return { sourceLabel, rowCount };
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

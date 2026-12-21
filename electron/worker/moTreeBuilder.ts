import path from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import type {
  MoCatalogEntry,
  MoSchemaConfig,
  MoSchemaNodeDecl,
  MoTreeSummaryNode,
  PlatformKind,
  ResultDatasetMeta,
  TableRoleKind,
} from '@shared/types';
import {
  resolveSheetHeadersAsync,
  streamSheetRowsAsync,
  type ParsedSheetData,
} from './fileLoader';
import { FastXlsxSession } from './fastXlsxReader';

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function normId(val: string): string {
  return val.trim().replace(/\.0+$/, '');
}

function sanitizeTablePart(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'tbl';
}

const KNOWN_MOC_PATHS = new Set(
  [
    '/ManagedElement',
    // ITBBU
    '/ManagedElement/Equipment/ReplaceableUnit',
    '/ManagedElement/Equipment/RiCable',
    '/ManagedElement/Equipment/RfLink',
    '/ManagedElement/SupportFunction/BpPoolFunction',
    '/ManagedElement/SupportFunction/AauTxRxGroup',
    '/ManagedElement/SupportFunction/IrRruTxRxGroup',
    '/ManagedElement/SupportFunction/PrruTxRxGroup',
    '/ManagedElement/SupportFunction/SectorFunction',
    '/ManagedElement/NRRadioInfrastructure/NRSectorCarrier',
    '/ManagedElement/NRRadioInfrastructure/NRCarrier',
    '/ManagedElement/NRRadioInfrastructure/NRCarrier/CarrierDL',
    '/ManagedElement/NRRadioInfrastructure/NRCarrier/CarrierUL',
    '/ManagedElement/NRRadioInfrastructure/NRPhysicalCellDU/CPList',
    '/ManagedElement/GNBDUFunction/NRCellDU',
    '/ManagedElement/ENBCUCPFunction',
    '/ManagedElement/ENBDUFunction/DULTE/CPResource/ECellEquipFuncFDDLTE',
    '/ManagedElement/ENBDUFunction/DULTE/DUEUtranCellFDDLTE',
    '/ManagedElement/ENBCUCPFunction/CULTE/CUEUtranCellFDDLTE',
    '/ManagedElement/ENBDUFunction/DUNBIOT/CPResourceNB/ECellEquipmentFunctionNB',
    '/ManagedElement/ENBDUFunction/DUNBIOT/DUEUtranCellNBIoT/DUCarrierNB',
    '/ManagedElement/ENBDUFunction/DUNBIOT/DUEUtranCellNBIoT',
    '/ManagedElement/ENBCUCPFunction/CUNBIOT/CUEUtranCellNBIoT',
    '/ManagedElement/ENBCUCPFunction/CUNBIOT/CUEUtranCellNBIoT/CUCarrierNB',
    // SDR
    '/ManagedElement/Equipment/Rack',
    '/ManagedElement/Equipment/Rack/SubRack',
    '/ManagedElement/Equipment/Rack/SubRack/Slot',
    '/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit',
    '/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit/SdrDeviceGroup',
    '/ManagedElement/Equipment/FiberCable',
    '/ManagedElement/Equipment/EthernetInterfaceCable',
    '/ManagedElement/ENBFunctionFDD/ECellEquipmentFunction',
    '/ManagedElement/ENBFunctionFDD/EUtranCellFDD',
    '/ManagedElement/ENBFunctionNBIoT/ECellEquipmentFunctionNB',
    '/ManagedElement/ENBFunctionNBIoT/EUtranCellNBIoT/CarrierNB',
    '/ManagedElement/ENBFunctionNBIoT/EUtranCellNBIoT',
  ].map((p) => p.toLowerCase())
);

const NON_REF_COLUMNS = new Set([
  'LDN',
  '子网',
  'subnet_id',
  '网元ID',
  'meid',
  '网元名称',
  '网元类型',
  '对象标识',
  '用户定义信息',
  '用户标识',
  '备注',
  'cellPlmn',
  '_ne_id',
  '_source_file',
  '_row_num',
]);

// Matches MO LDN strings such as "Equipment=1,ReplaceableUnit=VBP_1_8" or "SupportFunction=1,BpPoolFunction=BF_3"
const LDN_TOKEN_RE = /^[A-Za-z][A-Za-z0-9_]*=[^,;=\s][^,;]*(?:,[A-Za-z][A-Za-z0-9_]*=[^,;=\s][^,;]*)*$/;

interface ParsedLdnParts {
  parentLdn: string;
  moClass: string;
  moId: string;
}

export function parseLdn(ldn: string): ParsedLdnParts {
  const trimmed = ldn.trim();
  const lastComma = trimmed.lastIndexOf(',');
  const lastSeg = lastComma >= 0 ? trimmed.slice(lastComma + 1).trim() : trimmed;
  const parentLdn = lastComma >= 0 ? trimmed.slice(0, lastComma).trim() : '';
  const eqIdx = lastSeg.indexOf('=');
  if (eqIdx > 0) {
    return {
      parentLdn,
      moClass: lastSeg.slice(0, eqIdx).trim(),
      moId: lastSeg.slice(eqIdx + 1).trim(),
    };
  }
  return { parentLdn, moClass: lastSeg, moId: lastSeg };
}

interface SheetGroup {
  groupKey: string;
  tableName: string;
  sheetName: string;
  mocPath: string | null;
  moClass: string;
  platform: PlatformKind;
  tableRole: TableRoleKind;
  items: ParsedSheetData[];
}

function getCanonicalSheetName(sheet: ParsedSheetData): string {
  if (sheet.candidate.sheetName === '__CSV__') {
    return sheet.candidate.fileName.replace(/\.[^.]+$/, '').trim();
  }
  return sheet.candidate.sheetName.trim();
}

function groupParsedSheets(sheets: ParsedSheetData[]): SheetGroup[] {
  const groups = new Map<string, SheetGroup>();
  const usedTableNames = new Set<string>();

  const allocateTableName = (preferred: string): string => {
    let name = preferred;
    let idx = 2;
    while (usedTableNames.has(name)) {
      name = `${preferred}_${idx++}`;
    }
    usedTableNames.add(name);
    return name;
  };

  for (const item of sheets) {
    const role: TableRoleKind = item.candidate.tableRole ?? 'EXT_TABLE';
    if (role === 'META_INDEX') continue;

    const sheetName = getCanonicalSheetName(item);
    const platform: PlatformKind = item.candidate.platformHint ?? 'UNKNOWN';
    const mocPath = item.candidate.mocPath ?? null;
    const moClass = mocPath ? mocPath.split('/').filter(Boolean).pop() || sheetName : sheetName;

    let groupKey: string;
    let preferredTableName: string;

    if (role === 'MO_NODE' && mocPath) {
      groupKey = `MO:${platform}:${mocPath.toLowerCase()}`;
      const platPrefix =
        platform === 'ITBBU' || platform === 'SDR' ? `${platform.toLowerCase()}_` : '';
      preferredTableName = `mo_${platPrefix}${sanitizeTablePart(sheetName)}`;
    } else if (role === 'DICT') {
      groupKey = `DICT:${sheetName.toLowerCase()}`;
      preferredTableName = `dict_${sanitizeTablePart(sheetName)}`;
    } else {
      groupKey = `EXT:${sheetName.toLowerCase()}`;
      preferredTableName = `ext_${sanitizeTablePart(sheetName)}`;
    }

    let grp = groups.get(groupKey);
    if (!grp) {
      grp = {
        groupKey,
        tableName: allocateTableName(preferredTableName),
        sheetName,
        mocPath,
        moClass,
        platform,
        tableRole: role,
        items: [],
      };
      groups.set(groupKey, grp);
    }
    grp.items.push(item);
  }

  return Array.from(groups.values());
}

function detectLdnRefColumnsFromSamples(
  headers: string[],
  items: Array<{ parsed: ParsedSheetData; headers: string[]; headerRowIndex: number }>
): string[] {
  const refCols: string[] = [];

  for (let colIdx = 0; colIdx < headers.length; colIdx++) {
    const colName = headers[colIdx];
    if (NON_REF_COLUMNS.has(colName)) continue;

    let sampledCells = 0;
    let totalTokens = 0;
    let matchedTokens = 0;

    outer: for (const item of items) {
      const bIdx = item.headers.indexOf(colName);
      if (bIdx < 0) continue;
      for (let r = item.headerRowIndex + 1; r < item.parsed.rawRows.length; r++) {
        const row = item.parsed.rawRows[r];
        if (!row) continue;
        const raw = (row[bIdx] ?? '').trim();
        if (!raw) continue;
        sampledCells++;
        const parts = raw
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean);
        for (const p of parts) {
          totalTokens++;
          if (/^MCC=\d+,MNC=\d+$/i.test(p)) continue;
          if (LDN_TOKEN_RE.test(p)) {
            matchedTokens++;
          }
        }
        if (sampledCells >= 120) break outer;
      }
    }

    if (matchedTokens > 0 && totalTokens > 0 && matchedTokens / totalTokens >= 0.6) {
      refCols.push(colName);
    }
  }

  return refCols;
}

function buildMoTreeSummary(entries: MoCatalogEntry[]): MoTreeSummaryNode[] {
  const moEntries = entries.filter((e) => e.tableRole === 'MO_NODE' && e.mocPath);
  const byPlatform = new Map<PlatformKind, MoCatalogEntry[]>();
  for (const entry of moEntries) {
    const list = byPlatform.get(entry.platform) ?? [];
    list.push(entry);
    byPlatform.set(entry.platform, list);
  }

  const roots: MoTreeSummaryNode[] = [];
  const platformOrder: PlatformKind[] = ['ITBBU', 'SDR', 'UNKNOWN', 'EXT', 'DICT'];

  for (const plat of platformOrder) {
    const platEntries = byPlatform.get(plat);
    if (!platEntries || platEntries.length === 0) continue;

    const nodeMap = new Map<string, MoTreeSummaryNode>();
    const ensurePath = (mocPath: string): MoTreeSummaryNode => {
      const key = `${plat}:${mocPath.toLowerCase()}`;
      const existing = nodeMap.get(key);
      if (existing) return existing;

      const segments = mocPath.split('/').filter(Boolean);
      const moClass = segments[segments.length - 1] ?? mocPath;
      const node: MoTreeSummaryNode = {
        key,
        mocPath,
        moClass,
        platform: plat,
        tableName: null,
        sheetName: null,
        rowCount: 0,
        isVirtual: true,
        isAutoDiscovered: false,
        refColumns: [],
        children: [],
      };
      nodeMap.set(key, node);

      if (segments.length > 1) {
        const parentPath = '/' + segments.slice(0, -1).join('/');
        const parent = ensurePath(parentPath);
        if (!parent.children.some((c) => c.key === node.key)) {
          parent.children.push(node);
        }
      }
      return node;
    };

    for (const entry of platEntries) {
      const node = ensurePath(entry.mocPath!);
      node.tableName = entry.tableName;
      node.sheetName = entry.sheetName;
      node.rowCount = entry.rowCount;
      node.isVirtual = false;
      node.isAutoDiscovered = entry.isAutoDiscovered;
      node.refColumns = [...entry.refColumns];
    }

    const sortRec = (n: MoTreeSummaryNode) => {
      n.children.sort((a, b) => a.moClass.localeCompare(b.moClass));
      for (const c of n.children) sortRec(c);
    };

    const topRoot = ensurePath('/ManagedElement');
    sortRec(topRoot);
    roots.push(topRoot);
  }

  return roots;
}

export interface MoDiscoveryBuildOutput {
  catalog: MoCatalogEntry[];
  tree: MoTreeSummaryNode[];
  loadedTables: Array<{
    table: string;
    sourceLabel: string;
    rowCount: number;
    isFallbackEmpty: boolean;
  }>;
  activePlatforms: PlatformKind[];
  discoveredMoCount: number;
  danglingRefCount: number;
  danglingCheckMeta: ResultDatasetMeta | null;
  neCount: number;
  candidateTableMap: Map<string, { tableName: string; headers: string[]; headerRowIndex: number }>;
}

function sqlLit(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/**
 * Streams all scanned sheets directly into DuckDB (:memory:) with constant JS heap memory,
 * then builds `_mo_catalog`, `_mo_tree_nodes`, `_mo_ref_edges`, and `__chk_auto_dangling_refs`
 * inside DuckDB C++ engine.
 */
export async function buildMoTreeInDuckDB(
  conn: DuckDBConnection,
  parsedSheets: ParsedSheetData[],
  options: {
    buildFallbackNeList: boolean;
    customMoSchema?: MoSchemaConfig;
    xlsxSessions?: Map<string, FastXlsxSession>;
  }
): Promise<MoDiscoveryBuildOutput> {
  const customNodeMap = new Map<string, MoSchemaNodeDecl>();
  if (options.customMoSchema?.nodes) {
    for (const node of options.customMoSchema.nodes) {
      const key = (node.moc.startsWith('/') ? node.moc : `/${node.moc}`).toLowerCase();
      customNodeMap.set(key, node);
    }
  }

  const groups = groupParsedSheets(parsedSheets);

  await conn.run(`
    CREATE OR REPLACE TABLE _mo_catalog (
      table_name VARCHAR,
      sheet_name VARCHAR,
      moc_path VARCHAR,
      mo_class VARCHAR,
      platform VARCHAR,
      table_role VARCHAR,
      row_count INTEGER,
      columns_json VARCHAR,
      ref_columns_json VARCHAR,
      source_label VARCHAR,
      is_auto_discovered BOOLEAN
    );
    CREATE OR REPLACE TABLE _mo_tree_nodes (
      ne_id VARCHAR,
      ldn VARCHAR,
      parent_ldn VARCHAR,
      mo_class VARCHAR,
      mo_id VARCHAR,
      moc_path VARCHAR,
      platform VARCHAR,
      table_name VARCHAR,
      sheet_name VARCHAR,
      source_file VARCHAR,
      row_num INTEGER
    );
    CREATE OR REPLACE TABLE _mo_ref_edges (
      ne_id VARCHAR,
      src_table VARCHAR,
      src_sheet VARCHAR,
      src_ldn VARCHAR,
      src_col VARCHAR,
      raw_target VARCHAR,
      target_ldn VARCHAR,
      target_mo_class VARCHAR,
      target_table VARCHAR,
      target_sheet VARCHAR,
      target_exists BOOLEAN,
      target_class_loaded BOOLEAN,
      source_file VARCHAR,
      row_num INTEGER
    );
  `);

  const catalog: MoCatalogEntry[] = [];
  const loadedTables: MoDiscoveryBuildOutput['loadedTables'] = [];
  const candidateTableMap = new Map<
    string,
    { tableName: string; headers: string[]; headerRowIndex: number }
  >();

  interface NeSummarySeed {
    neId: string;
    subnetId: string;
    meid: string;
    neName: string;
    neType: string;
    platform: PlatformKind;
  }
  const neMap = new Map<string, NeSummarySeed>();

  // Manage shared FastXlsxSessions so each .xlsx file is opened at most once
  const ownSessions = !options.xlsxSessions;
  const sessionMap = options.xlsxSessions ?? new Map<string, FastXlsxSession>();
  const getSessionFor = async (fp: string): Promise<FastXlsxSession | undefined> => {
    if (path.extname(fp).toLowerCase() !== '.xlsx') return undefined;
    let sess = sessionMap.get(fp);
    if (!sess) {
      sess = await FastXlsxSession.open(fp);
      sessionMap.set(fp, sess);
    }
    return sess;
  };

  try {
    const nodeAppender = await conn.createAppender('_mo_tree_nodes');
    try {
      for (const grp of groups) {
        const resolvedItems: Array<{
          parsed: ParsedSheetData;
          headers: string[];
          headerRowIndex: number;
        }> = [];
        const headerSet = new Set<string>();

        for (const item of grp.items) {
          const hRow = item.candidate.headerRowIndex;
          const sess = await getSessionFor(item.candidate.filePath);
          const itemHeaders = await resolveSheetHeadersAsync(item, hRow, sess);
          resolvedItems.push({ parsed: item, headers: itemHeaders, headerRowIndex: hRow });
          for (const h of itemHeaders) {
            if (h !== '_ne_id' && h !== '_source_file' && h !== '_row_num') {
              headerSet.add(h);
            }
          }
        }

        const headers = Array.from(headerSet);
        if (headers.length === 0) continue;

        const autoRefColumns =
          grp.tableRole === 'MO_NODE' ? detectLdnRefColumnsFromSamples(headers, resolvedItems) : [];
        const customDecl = grp.mocPath ? customNodeMap.get(grp.mocPath.toLowerCase()) : undefined;
        const refColSet = new Set<string>(autoRefColumns);
        if (customDecl?.ref_cols) {
          for (const rc of customDecl.ref_cols) {
            if (headers.includes(rc)) refColSet.add(rc);
          }
        }
        const refColumns = Array.from(refColSet);

        const colDefs = [
          ...headers.map((h) => `${quoteIdent(h)} VARCHAR`),
          `${quoteIdent('_ne_id')} VARCHAR`,
          `${quoteIdent('_source_file')} VARCHAR`,
          `${quoteIdent('_row_num')} INTEGER`,
        ];
        await conn.run(
          `CREATE OR REPLACE TABLE ${quoteIdent(grp.tableName)} (${colDefs.join(', ')})`
        );

        const subnetCol = headers.includes('子网')
          ? '子网'
          : headers.includes('subnet_id')
            ? 'subnet_id'
            : null;
        const meidCol = headers.includes('网元ID')
          ? '网元ID'
          : headers.includes('meid')
            ? 'meid'
            : null;
        const neNameCol = headers.includes('网元名称') ? '网元名称' : null;
        const neTypeCol = headers.includes('网元类型') ? '网元类型' : null;
        const ldnCol = headers.includes('LDN') ? 'LDN' : null;
        const isManagedElement = grp.mocPath?.toLowerCase() === '/managedelement';

        let rowCount = 0;
        let firstSourceLabel = '';
        const appender = await conn.createAppender(grp.tableName);
        try {
          for (const item of resolvedItems) {
            const idxByCol = new Map<string, number>();
            item.headers.forEach((h, i) => idxByCol.set(h, i));
            const headerSrcIndices = headers.map((h) => idxByCol.get(h) ?? -1);
            const subnetIdx = subnetCol ? (idxByCol.get(subnetCol) ?? -1) : -1;
            const meidIdx = meidCol ? (idxByCol.get(meidCol) ?? -1) : -1;
            const neNameIdx = neNameCol ? (idxByCol.get(neNameCol) ?? -1) : -1;
            const neTypeIdx = neTypeCol ? (idxByCol.get(neTypeCol) ?? -1) : -1;
            const ldnIdx = ldnCol ? (idxByCol.get(ldnCol) ?? -1) : -1;

            const sess = await getSessionFor(item.parsed.candidate.filePath);
            const streamRes = await streamSheetRowsAsync(
              item.parsed,
              item.headerRowIndex,
              (rowVals, sourceFile, rowNum) => {
                const subnet = subnetIdx >= 0 ? normId(rowVals[subnetIdx] ?? '') : '';
                const meid = meidIdx >= 0 ? normId(rowVals[meidIdx] ?? '') : '';
                const neId = subnet && meid ? `${subnet}-${meid}` : meid;

                for (let ci = 0; ci < headerSrcIndices.length; ci++) {
                  const sIdx = headerSrcIndices[ci];
                  appender.appendVarchar(sIdx >= 0 ? (rowVals[sIdx] ?? '') : '');
                }
                appender.appendVarchar(neId);
                appender.appendVarchar(sourceFile);
                appender.appendInteger(rowNum);
                appender.endRow();
                rowCount++;

                if (neId) {
                  const neName = neNameIdx >= 0 ? (rowVals[neNameIdx] ?? '').trim() : '';
                  const neType = neTypeIdx >= 0 ? (rowVals[neTypeIdx] ?? '').trim() : '';
                  const existingNe = neMap.get(neId);
                  if (!existingNe) {
                    neMap.set(neId, {
                      neId,
                      subnetId: subnet,
                      meid,
                      neName: neName || meid,
                      neType: neType || (grp.platform !== 'UNKNOWN' ? grp.platform : '—'),
                      platform: grp.platform,
                    });
                  } else {
                    if (isManagedElement) {
                      if (neName) existingNe.neName = neName;
                      if (neType) existingNe.neType = neType;
                      if (grp.platform !== 'UNKNOWN') existingNe.platform = grp.platform;
                    } else if (existingNe.neName === existingNe.meid && neName) {
                      existingNe.neName = neName;
                    }
                  }
                }

                if (grp.tableRole === 'MO_NODE' && neId) {
                  const rawLdn =
                    ldnIdx >= 0
                      ? (rowVals[ldnIdx] ?? '').trim()
                      : isManagedElement
                        ? `ManagedElement=${meid}`
                        : '';
                  if (rawLdn) {
                    const parsed = parseLdn(rawLdn);
                    nodeAppender.appendVarchar(neId);
                    nodeAppender.appendVarchar(rawLdn);
                    nodeAppender.appendVarchar(parsed.parentLdn);
                    nodeAppender.appendVarchar(parsed.moClass);
                    nodeAppender.appendVarchar(parsed.moId);
                    nodeAppender.appendVarchar(grp.mocPath ?? '');
                    nodeAppender.appendVarchar(grp.platform);
                    nodeAppender.appendVarchar(grp.tableName);
                    nodeAppender.appendVarchar(grp.sheetName);
                    nodeAppender.appendVarchar(sourceFile);
                    nodeAppender.appendInteger(rowNum);
                    nodeAppender.endRow();
                  }
                }
              },
              sess
            );
            if (!firstSourceLabel) firstSourceLabel = streamRes.sourceLabel;

            // Record for zero-copy reuse by loadSourceDirectives when single-sheet table
            if (resolvedItems.length === 1) {
              candidateTableMap.set(item.parsed.candidate.id, {
                tableName: grp.tableName,
                headers,
                headerRowIndex: item.headerRowIndex,
              });
            }
          }
          appender.flushSync();
        } finally {
          appender.closeSync();
        }

        const sourceLabel =
          resolvedItems.length === 1
            ? firstSourceLabel || resolvedItems[0].parsed.candidate.displayName
            : `${firstSourceLabel || resolvedItems[0].parsed.candidate.displayName} 等 ${resolvedItems.length} 个同类表`;

        const isAutoDiscovered =
          grp.tableRole === 'MO_NODE' &&
          Boolean(grp.mocPath) &&
          !KNOWN_MOC_PATHS.has(grp.mocPath!.toLowerCase()) &&
          !customNodeMap.has(grp.mocPath!.toLowerCase());

        catalog.push({
          tableName: grp.tableName,
          sheetName: grp.sheetName,
          mocPath: grp.mocPath,
          moClass: grp.moClass,
          platform: grp.platform,
          tableRole: grp.tableRole,
          rowCount,
          columns: headers,
          refColumns,
          sourceLabel,
          isAutoDiscovered,
        });

        loadedTables.push({
          table: grp.tableName,
          sourceLabel,
          rowCount,
          isFallbackEmpty: false,
        });
      }
      nodeAppender.flushSync();
    } finally {
      nodeAppender.closeSync();
    }
  } finally {
    if (ownSessions) {
      for (const s of sessionMap.values()) s.close();
      sessionMap.clear();
    }
  }

  // Write `_mo_catalog`
  const catAppender = await conn.createAppender('_mo_catalog');
  try {
    for (const c of catalog) {
      catAppender.appendVarchar(c.tableName);
      catAppender.appendVarchar(c.sheetName);
      catAppender.appendVarchar(c.mocPath ?? '');
      catAppender.appendVarchar(c.moClass);
      catAppender.appendVarchar(c.platform);
      catAppender.appendVarchar(c.tableRole);
      catAppender.appendInteger(c.rowCount);
      catAppender.appendVarchar(JSON.stringify(c.columns));
      catAppender.appendVarchar(JSON.stringify(c.refColumns));
      catAppender.appendVarchar(c.sourceLabel);
      catAppender.appendBoolean(c.isAutoDiscovered);
      catAppender.endRow();
    }
    catAppender.flushSync();
  } finally {
    catAppender.closeSync();
  }

  // Index `_mo_tree_nodes` and resolve `_mo_ref_edges` purely inside DuckDB C++ engine (constant V8 RAM!)
  await conn.run(`
    CREATE INDEX idx_mo_tree_ne_ldn ON _mo_tree_nodes (ne_id, ldn);
    CREATE OR REPLACE TABLE _mo_nodes_dedup AS
    SELECT platform, ne_id, ldn, table_name, sheet_name
    FROM _mo_tree_nodes
    QUALIFY ROW_NUMBER() OVER (PARTITION BY platform, ne_id, ldn ORDER BY row_num ASC) = 1;
    CREATE OR REPLACE TABLE _mo_nodes_any AS
    SELECT ne_id, ldn, table_name, sheet_name
    FROM _mo_tree_nodes
    QUALIFY ROW_NUMBER() OVER (PARTITION BY ne_id, ldn ORDER BY row_num ASC) = 1;
    CREATE OR REPLACE TABLE _mo_loaded_classes AS
    SELECT DISTINCT platform, LOWER(mo_class) AS mo_class_lower FROM _mo_tree_nodes;
    CREATE OR REPLACE TABLE _mo_loaded_classes_any AS
    SELECT DISTINCT LOWER(mo_class) AS mo_class_lower FROM _mo_tree_nodes;
  `);

  for (const entry of catalog) {
    if (entry.tableRole !== 'MO_NODE' || entry.refColumns.length === 0 || entry.rowCount === 0) {
      continue;
    }
    const isManagedElement = entry.mocPath?.toLowerCase() === '/managedelement';
    const hasLdn = entry.columns.includes('LDN');
    const srcLdnExpr = hasLdn
      ? `TRIM(COALESCE(t."LDN", ''))`
      : isManagedElement
        ? `'ManagedElement=' || regexp_replace(TRIM(COALESCE(t."网元ID", '')), '\\.0+$', '')`
        : `''`;
    const isStrictPlat = entry.platform === 'ITBBU' || entry.platform === 'SDR';

    for (const refCol of entry.refColumns) {
      await conn.run(`
        INSERT INTO _mo_ref_edges
        WITH raw_tokens AS (
          SELECT
            t._ne_id AS ne_id,
            ${srcLdnExpr} AS src_ldn,
            TRIM(UNNEST(string_split(COALESCE(t.${quoteIdent(refCol)}, ''), ';'))) AS raw_target,
            t._source_file AS source_file,
            t._row_num AS row_num
          FROM ${quoteIdent(entry.tableName)} AS t
          WHERE t._ne_id <> '' AND TRIM(COALESCE(t.${quoteIdent(refCol)}, '')) <> ''
        ),
        valid_tokens AS (
          SELECT
            ne_id,
            src_ldn,
            raw_target,
            regexp_replace(
              raw_target,
              '(,(RiPort|RfPort|FiberDeviceSet|FiberDevice|GeDeviceSet|GeDevice|BpDeviceSet|BpDevice)=[^,]+)+$',
              '',
              'i'
            ) AS stripped_ldn,
            source_file,
            row_num
          FROM raw_tokens
          WHERE src_ldn <> ''
            AND regexp_matches(raw_target, '^[A-Za-z][A-Za-z0-9_]*=[^,;\\s=][^,;]*(,[A-Za-z][A-Za-z0-9_]*=[^,;\\s=][^,;]*)*$')
            AND NOT regexp_matches(raw_target, '^MCC=\\d+,MNC=\\d+$', 'i')
        ),
        resolved AS (
          SELECT
            v.ne_id,
            v.src_ldn,
            v.raw_target,
            CASE WHEN n_exact.ldn IS NOT NULL THEN v.raw_target ELSE v.stripped_ldn END AS target_ldn,
            COALESCE(n_exact.table_name, n_strip.table_name, '') AS target_table,
            COALESCE(n_exact.sheet_name, n_strip.sheet_name, '') AS target_sheet,
            (n_exact.ldn IS NOT NULL OR n_strip.ldn IS NOT NULL) AS target_exists,
            v.source_file,
            v.row_num
          FROM valid_tokens v
          LEFT JOIN ${isStrictPlat ? '_mo_nodes_dedup' : '_mo_nodes_any'} n_exact
            ON ${isStrictPlat ? `n_exact.platform = ${sqlLit(entry.platform)} AND ` : ''}n_exact.ne_id = v.ne_id AND n_exact.ldn = v.raw_target
          LEFT JOIN ${isStrictPlat ? '_mo_nodes_dedup' : '_mo_nodes_any'} n_strip
            ON ${isStrictPlat ? `n_strip.platform = ${sqlLit(entry.platform)} AND ` : ''}n_strip.ne_id = v.ne_id AND n_strip.ldn = v.stripped_ldn
        ),
        with_cls AS (
          SELECT
            r.*,
            COALESCE(NULLIF(regexp_extract(r.target_ldn, '(?:^|,)([^,=]+)=[^,]+$', 1), ''), r.target_ldn) AS target_mo_class
          FROM resolved r
        )
        SELECT
          w.ne_id,
          ${sqlLit(entry.tableName)} AS src_table,
          ${sqlLit(entry.sheetName)} AS src_sheet,
          w.src_ldn,
          ${sqlLit(refCol)} AS src_col,
          w.raw_target,
          w.target_ldn,
          w.target_mo_class,
          w.target_table,
          w.target_sheet,
          w.target_exists,
          (w.target_exists OR lc.mo_class_lower IS NOT NULL) AS target_class_loaded,
          w.source_file,
          w.row_num
        FROM with_cls w
        LEFT JOIN ${isStrictPlat ? '_mo_loaded_classes' : '_mo_loaded_classes_any'} lc
          ON ${isStrictPlat ? `lc.platform = ${sqlLit(entry.platform)} AND ` : ''}lc.mo_class_lower = LOWER(w.target_mo_class)
      `);
    }
  }

  await conn.run(`
    CREATE INDEX idx_mo_ref_src ON _mo_ref_edges (ne_id, src_ldn);
    CREATE INDEX idx_mo_ref_tgt ON _mo_ref_edges (ne_id, target_ldn);
  `);

  const danglingCntReader = await conn.runAndReadAll(
    `SELECT COUNT(*) AS cnt FROM _mo_ref_edges WHERE target_class_loaded AND NOT target_exists`
  );
  const danglingRefCount = Number(danglingCntReader.getRowObjectsJson()[0]?.cnt ?? 0);

  // Built-in automatic dangling LDN reference check (only flags targets whose MO class IS loaded)
  await conn.run(`
    CREATE OR REPLACE TABLE __chk_auto_dangling_refs AS
    SELECT
      ne_id AS _ne_id,
      ne_id AS "网元键(子网-网元ID)",
      src_sheet AS "来源表(MO)",
      src_ldn AS "源对象LDN",
      src_col AS "引用字段",
      raw_target AS "目标引用LDN",
      target_mo_class AS "目标MO类型",
      'ERROR' AS "核查级别",
      '目标 MO 类已导入，但对应网元下未找到该目标 LDN 实例' AS "核查说明",
      source_file AS "来源文件",
      row_num AS "原始行号"
    FROM _mo_ref_edges
    WHERE target_class_loaded AND NOT target_exists
    ORDER BY ne_id, src_sheet, row_num
  `);

  const danglingCheckMeta: ResultDatasetMeta = {
    id: 'auto_dangling_refs',
    kind: 'check',
    title: 'MO 悬空 LDN 引用自动核查',
    level: 'ERROR',
    exportSheet: 'MO悬空引用核查',
    tableName: '__chk_auto_dangling_refs',
    rowCount: danglingRefCount,
    columns: [
      '网元键(子网-网元ID)',
      '来源表(MO)',
      '源对象LDN',
      '引用字段',
      '目标引用LDN',
      '目标MO类型',
      '核查级别',
      '核查说明',
      '来源文件',
      '原始行号',
    ],
  };

  await conn.run(`
    CREATE OR REPLACE TABLE _mo_ne_seed (
      ne_id VARCHAR,
      subnet_id VARCHAR,
      meid VARCHAR,
      ne_name VARCHAR,
      ne_type VARCHAR,
      platform VARCHAR
    );
  `);
  const neAppender = await conn.createAppender('_mo_ne_seed');
  try {
    for (const ne of neMap.values()) {
      neAppender.appendVarchar(ne.neId);
      neAppender.appendVarchar(ne.subnetId);
      neAppender.appendVarchar(ne.meid);
      neAppender.appendVarchar(ne.neName);
      neAppender.appendVarchar(ne.neType);
      neAppender.appendVarchar(ne.platform);
      neAppender.endRow();
    }
    neAppender.flushSync();
  } finally {
    neAppender.closeSync();
  }

  if (options.buildFallbackNeList) {
    await createFallbackNeListFromMoSeed(conn);
  }

  const platformSet = new Set<PlatformKind>();
  for (const c of catalog) {
    if (c.platform === 'ITBBU' || c.platform === 'SDR') {
      platformSet.add(c.platform);
    }
  }
  const tree = buildMoTreeSummary(catalog);
  const discoveredMoCount = catalog.filter((c) => c.tableRole === 'MO_NODE').length;

  return {
    catalog,
    tree,
    loadedTables,
    activePlatforms: Array.from(platformSet),
    discoveredMoCount,
    danglingRefCount,
    danglingCheckMeta,
    neCount: neMap.size,
    candidateTableMap,
  };
}

export async function createFallbackNeListFromMoSeed(conn: DuckDBConnection): Promise<void> {
  await conn.run(`
    CREATE OR REPLACE TABLE v_ui_ne_list AS
    SELECT
      n.ne_id,
      json_object(
        '子网', n.subnet_id,
        '网元ID', n.meid,
        '网元名称', n.ne_name,
        '网元类型', n.ne_type,
        '制式平台', n.platform,
        'MO实例数', (SELECT COUNT(*) FROM _mo_tree_nodes t WHERE t.ne_id = n.ne_id),
        '悬空引用数', (
          SELECT COUNT(*) FROM _mo_ref_edges e
          WHERE e.ne_id = n.ne_id AND e.target_class_loaded AND NOT e.target_exists
        )
      ) AS ext_json
    FROM _mo_ne_seed n
    ORDER BY n.ne_id
  `);
}

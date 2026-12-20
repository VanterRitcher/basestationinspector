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
import { extractRowsFromSheet, type ExtractedTableRows, type ParsedSheetData } from './fileLoader';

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

// Sub-port/sub-device tail segments whose parent is the actual MO node in our tables
const SUB_PORT_CLASSES = new Set([
  'riport',
  'rfport',
  'fiberdevice',
  'fiberdeviceset',
  'gedevice',
  'gedeviceset',
  'bpdevice',
  'bpdeviceset',
]);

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

/**
 * Strips trailing port/sub-device segments (e.g. RiPort=OF1, FiberDeviceSet=1,FiberDevice=3)
 * so references resolve cleanly to the owning hardware MO node when port tables aren't loaded.
 */
function stripSubPortSegments(rawLdn: string): string {
  const segs = rawLdn
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  while (segs.length > 1) {
    const last = segs[segs.length - 1];
    const eq = last.indexOf('=');
    const cls = eq > 0 ? last.slice(0, eq).trim().toLowerCase() : '';
    if (SUB_PORT_CLASSES.has(cls)) {
      segs.pop();
    } else {
      break;
    }
  }
  return segs.join(',');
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

function detectLdnRefColumns(headers: string[], batches: ExtractedTableRows[]): string[] {
  const refCols: string[] = [];

  for (let colIdx = 0; colIdx < headers.length; colIdx++) {
    const colName = headers[colIdx];
    if (NON_REF_COLUMNS.has(colName)) continue;

    let sampledCells = 0;
    let totalTokens = 0;
    let matchedTokens = 0;

    outer: for (const batch of batches) {
      const bIdx = batch.headers.indexOf(colName);
      if (bIdx < 0) continue;
      for (const row of batch.rows) {
        const raw = (row.values[bIdx] ?? '').trim();
        if (!raw) continue;
        sampledCells++;
        const parts = raw
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean);
        for (const p of parts) {
          totalTokens++;
          // Exclude PLMN lists like "MCC=460,MNC=11" from being misclassified as MO LDNs
          if (/^MCC=\d+,MNC=\d+$/i.test(p)) continue;
          if (LDN_TOKEN_RE.test(p)) {
            matchedTokens++;
          }
        }
        if (sampledCells >= 200) break outer;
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
}

/**
 * Ingests all scanned sheets into DuckDB (:memory:), auto-builds:
 *  - `_mo_catalog` (all loaded MO / DICT / EXT tables)
 *  - `_mo_tree_nodes` (LDN-split node hierarchy across all MO tables)
 *  - `_mo_ref_edges` (auto-sniffed LDN reference edges + dangling target status)
 *  - `__chk_auto_dangling_refs` (built-in dangling LDN reference check)
 *  - `v_ui_ne_list` (when `buildFallbackNeList` is true, e.g. pure MO discovery mode)
 */
export async function buildMoTreeInDuckDB(
  conn: DuckDBConnection,
  parsedSheets: ParsedSheetData[],
  options: { buildFallbackNeList: boolean; customMoSchema?: MoSchemaConfig }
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

  // In-memory indexes to resolve cross-table LDN references cleanly in O(1)
  interface NodeLookupInfo {
    tableName: string;
    sheetName: string;
    mocPath: string;
    platform: PlatformKind;
  }
  const nodeLookupByPlat = new Map<string, NodeLookupInfo>(); // `${platform}||${neId}||${ldn}` -> info
  const nodeLookupAny = new Map<string, NodeLookupInfo>(); // `${neId}||${ldn}` -> info (fallback for UNKNOWN platform)
  const loadedClassesByPlatform = new Map<string, Set<string>>(); // platform -> Set<moClassLower>
  const allLoadedClasses = new Set<string>();

  interface PendingRefRecord {
    neId: string;
    platform: PlatformKind;
    srcTable: string;
    srcSheet: string;
    srcLdn: string;
    srcCol: string;
    rawTarget: string;
    sourceFile: string;
    rowNum: number;
  }
  const pendingRefs: PendingRefRecord[] = [];

  interface NeSummarySeed {
    neId: string;
    subnetId: string;
    meid: string;
    neName: string;
    neType: string;
    platform: PlatformKind;
  }
  const neMap = new Map<string, NeSummarySeed>();

  const nodeAppender = await conn.createAppender('_mo_tree_nodes');
  try {
    for (const grp of groups) {
      const batches = grp.items.map((item) =>
        extractRowsFromSheet(item, item.candidate.headerRowIndex)
      );

      const headerSet = new Set<string>();
      for (const b of batches) {
        for (const h of b.headers) {
          if (h !== '_ne_id' && h !== '_source_file' && h !== '_row_num') {
            headerSet.add(h);
          }
        }
      }
      const headers = Array.from(headerSet);
      if (headers.length === 0) continue;

      const autoRefColumns =
        grp.tableRole === 'MO_NODE' ? detectLdnRefColumns(headers, batches) : [];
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
      await conn.run(`CREATE OR REPLACE TABLE ${quoteIdent(grp.tableName)} (${colDefs.join(', ')})`);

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
      const appender = await conn.createAppender(grp.tableName);
      try {
        for (const batch of batches) {
          const idxByCol = new Map<string, number>();
          batch.headers.forEach((h, i) => idxByCol.set(h, i));

          const getVal = (rowVals: string[], col: string | null): string => {
            if (!col) return '';
            const idx = idxByCol.get(col);
            return idx !== undefined ? (rowVals[idx] ?? '').trim() : '';
          };

          for (const row of batch.rows) {
            const subnet = normId(getVal(row.values, subnetCol));
            const meid = normId(getVal(row.values, meidCol));
            const neId = subnet && meid ? `${subnet}-${meid}` : meid;

            for (const h of headers) {
              const idx = idxByCol.get(h);
              appender.appendVarchar(idx !== undefined ? (row.values[idx] ?? '') : '');
            }
            appender.appendVarchar(neId);
            appender.appendVarchar(row.sourceFile);
            appender.appendInteger(row.rowNum);
            appender.endRow();
            rowCount++;

            // Track NE metadata for fallback v_ui_ne_list
            if (neId) {
              const neName = getVal(row.values, neNameCol);
              const neType = getVal(row.values, neTypeCol);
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

            // Record MO tree node + collect outgoing LDN references
            if (grp.tableRole === 'MO_NODE' && neId) {
              const rawLdn = ldnCol
                ? getVal(row.values, ldnCol)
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
                nodeAppender.appendVarchar(row.sourceFile);
                nodeAppender.appendInteger(row.rowNum);
                nodeAppender.endRow();

                const nodeInfo: NodeLookupInfo = {
                  tableName: grp.tableName,
                  sheetName: grp.sheetName,
                  mocPath: grp.mocPath ?? '',
                  platform: grp.platform,
                };
                nodeLookupByPlat.set(`${grp.platform}||${neId}||${rawLdn}`, nodeInfo);
                if (!nodeLookupAny.has(`${neId}||${rawLdn}`)) {
                  nodeLookupAny.set(`${neId}||${rawLdn}`, nodeInfo);
                }

                const clsLower = parsed.moClass.toLowerCase();
                allLoadedClasses.add(clsLower);
                let pSet = loadedClassesByPlatform.get(grp.platform);
                if (!pSet) {
                  pSet = new Set<string>();
                  loadedClassesByPlatform.set(grp.platform, pSet);
                }
                pSet.add(clsLower);

                for (const refCol of refColumns) {
                  const refRaw = getVal(row.values, refCol);
                  if (!refRaw) continue;
                  const tokens = refRaw
                    .split(';')
                    .map((t) => t.trim())
                    .filter(Boolean);
                  for (const tok of tokens) {
                    if (!LDN_TOKEN_RE.test(tok) || /^MCC=\d+,MNC=\d+$/i.test(tok)) continue;
                    pendingRefs.push({
                      neId,
                      platform: grp.platform,
                      srcTable: grp.tableName,
                      srcSheet: grp.sheetName,
                      srcLdn: rawLdn,
                      srcCol: refCol,
                      rawTarget: tok,
                      sourceFile: row.sourceFile,
                      rowNum: row.rowNum,
                    });
                  }
                }
              }
            }
          }
        }
        appender.flushSync();
      } finally {
        appender.closeSync();
      }

      const sourceLabel =
        batches.length === 1
          ? batches[0].sourceLabel
          : `${batches[0].sourceLabel} 等 ${batches.length} 个同类表`;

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

  // Resolve and write `_mo_ref_edges` (strictly platform-scoped for ITBBU / SDR!)
  let danglingRefCount = 0;
  const edgeAppender = await conn.createAppender('_mo_ref_edges');
  try {
    for (const ref of pendingRefs) {
      const isStrictPlatform = ref.platform === 'ITBBU' || ref.platform === 'SDR';
      const lookup = (ldn: string): NodeLookupInfo | undefined =>
        isStrictPlatform
          ? nodeLookupByPlat.get(`${ref.platform}||${ref.neId}||${ldn}`)
          : nodeLookupByPlat.get(`${ref.platform}||${ref.neId}||${ldn}`) ??
            nodeLookupAny.get(`${ref.neId}||${ldn}`);

      const exactHit = lookup(ref.rawTarget);
      const strippedLdn = exactHit ? ref.rawTarget : stripSubPortSegments(ref.rawTarget);
      const hit = exactHit ?? lookup(strippedLdn);
      const targetParsed = parseLdn(strippedLdn);
      const targetClassLower = targetParsed.moClass.toLowerCase();

      const platClasses = loadedClassesByPlatform.get(ref.platform);
      const targetClassLoaded = Boolean(
        hit || (isStrictPlatform ? platClasses?.has(targetClassLower) : allLoadedClasses.has(targetClassLower))
      );
      const targetExists = Boolean(hit);
      if (targetClassLoaded && !targetExists) {
        danglingRefCount++;
      }

      edgeAppender.appendVarchar(ref.neId);
      edgeAppender.appendVarchar(ref.srcTable);
      edgeAppender.appendVarchar(ref.srcSheet);
      edgeAppender.appendVarchar(ref.srcLdn);
      edgeAppender.appendVarchar(ref.srcCol);
      edgeAppender.appendVarchar(ref.rawTarget);
      edgeAppender.appendVarchar(strippedLdn);
      edgeAppender.appendVarchar(targetParsed.moClass);
      edgeAppender.appendVarchar(hit?.tableName ?? '');
      edgeAppender.appendVarchar(hit?.sheetName ?? '');
      edgeAppender.appendBoolean(targetExists);
      edgeAppender.appendBoolean(targetClassLoaded);
      edgeAppender.appendVarchar(ref.sourceFile);
      edgeAppender.appendInteger(ref.rowNum);
      edgeAppender.endRow();
    }
    edgeAppender.flushSync();
  } finally {
    edgeAppender.closeSync();
  }

  await conn.run(`
    CREATE INDEX idx_mo_tree_ne_ldn ON _mo_tree_nodes (ne_id, ldn);
    CREATE INDEX idx_mo_ref_src ON _mo_ref_edges (ne_id, src_ldn);
    CREATE INDEX idx_mo_ref_tgt ON _mo_ref_edges (ne_id, target_ldn);
  `);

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

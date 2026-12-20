import type { DuckDBConnection } from '@duckdb/node-api';
import type { ResultDatasetMeta } from '@shared/types';

interface RatCapLimit {
  maxCarriers: number;
  maxPerBwM: number;
  maxTotalBwM: number;
}

interface SdrBoardInfo {
  neId: string;
  meid: string;
  neName: string;
  boardId: string;
  slotLabel: string;
  slotNum: number;
  boardModel: string;
  funcMode: string;
  capSummary: string;
  hasCapEntry: boolean;
  totalOpticalPorts: number | null;
  usedOpticalPorts: number;
}

interface SdrCellInfo {
  neId: string;
  cellUid: string;
  cellName: string;
  tech: string;
  techGroup: string;
  bwM: number;
  bpKey: string;
  superCellId: string | null;
  viaFs: boolean;
  viaCfs: boolean;
}

interface TrunkInfo {
  neId: string;
  boardId: string;
  cableId: string;
  targetNode: string;
  portLabel: string;
}

interface RatDemand {
  carriers: number;
  bwM: number;
  maxSingleBwM: number;
}

interface MigrationBundle {
  id: string;
  sourceBoards: Set<string>;
  cells: SdrCellInfo[];
  trunks: TrunkInfo[]; // Direct baseband optical cables that must move with this bundle
  demandByRat: Map<string, RatDemand>;
  totalCarriers: number;
  totalBwM: number;
  opticalPortsNeeded: number;
  hasSuperCell: boolean;
  viaFsOnly: boolean;
  viaCfs: boolean;
}

interface BoardBinState {
  boardId: string;
  slotLabel: string;
  usedByRat: Map<string, { carriers: number; bwM: number }>;
  usedOpticalPorts: number;
  assignedBundles: MigrationBundle[];
}

interface SummaryRow {
  _ne_id: string;
  neId: string;
  neName: string;
  boardModel: string;
  funcMode: string;
  capSummary: string;
  portSpec: string;
  totalBoards: number;
  existingIdleBoards: number;
  reclaimableActiveBoards: number;
  totalReclaimableBoards: number;
  minRetainedBoards: number;
  verdict: string;
  boardLoadDetail: string;
  keptBoardsText: string;
  reclaimBoardsText: string;
  totalFiberMoves: number;
  note: string;
}

interface PlanRow {
  _ne_id: string;
  neId: string;
  neName: string;
  boardModel: string;
  srcBoard: string;
  dstBoard: string;
  bundleType: string;
  cellList: string;
  carrierBwSummary: string;
  cablesText: string;
  fiberMoveCount: number;
  moveMode: string;
}

function toStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toNullableInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s === 'true' || s === '1';
  }
  return false;
}

function fmtBw(bw: number): string {
  const rounded = Math.round(bw * 1000) / 1000;
  if (Number.isInteger(rounded)) return `${rounded}M`;
  return `${rounded.toString()}M`;
}

function formatDemandSummary(demandByRat: Map<string, RatDemand>): string {
  if (demandByRat.size === 0) return '0载 (仅光纤)';
  const order = (t: string) => (t === 'NR' ? 1 : t === 'FDL' ? 2 : t === 'NB' ? 3 : 9);
  return Array.from(demandByRat.entries())
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([rat, d]) => `${rat} ${d.carriers}载/${fmtBw(d.bwM)}`)
    .join('; ');
}

function canPlaceBundle(
  bin: BoardBinState,
  bundle: MigrationBundle,
  ratCaps: Map<string, RatCapLimit>,
  totalOpticalPorts: number | null,
  checkPorts: boolean
): boolean {
  // 1. Check per-RAT carrier count, total bandwidth, and max single carrier bandwidth
  for (const [rat, dem] of bundle.demandByRat.entries()) {
    if (dem.carriers <= 0) continue;
    const cap = ratCaps.get(rat);
    if (!cap) return false;
    const cur = bin.usedByRat.get(rat) ?? { carriers: 0, bwM: 0 };
    if (cap.maxCarriers > 0 && cur.carriers + dem.carriers > cap.maxCarriers) return false;
    if (cap.maxTotalBwM > 0 && cur.bwM + dem.bwM > cap.maxTotalBwM + 0.001) return false;
    if (cap.maxPerBwM > 0 && dem.maxSingleBwM > cap.maxPerBwM + 0.001) return false;
  }

  // 2. Check optical port ceiling on target board (strictly same-board fiber re-patching)
  if (checkPorts && bundle.opticalPortsNeeded > 0) {
    if (totalOpticalPorts === null) return false;
    if (bin.usedOpticalPorts + bundle.opticalPortsNeeded > totalOpticalPorts) return false;
  }

  return true;
}

function placeBundle(bin: BoardBinState, bundle: MigrationBundle): void {
  for (const [rat, dem] of bundle.demandByRat.entries()) {
    const cur = bin.usedByRat.get(rat) ?? { carriers: 0, bwM: 0 };
    bin.usedByRat.set(rat, {
      carriers: cur.carriers + dem.carriers,
      bwM: Math.round((cur.bwM + dem.bwM) * 10000) / 10000,
    });
  }
  bin.usedOpticalPorts += bundle.opticalPortsNeeded;
  bin.assignedBundles.push(bundle);
}

function unplaceBundle(bin: BoardBinState, bundle: MigrationBundle): void {
  for (const [rat, dem] of bundle.demandByRat.entries()) {
    const cur = bin.usedByRat.get(rat);
    if (cur) {
      cur.carriers -= dem.carriers;
      cur.bwM = Math.round((cur.bwM - dem.bwM) * 10000) / 10000;
    }
  }
  bin.usedOpticalPorts -= bundle.opticalPortsNeeded;
  bin.assignedBundles.pop();
}

function cloneBins(bins: BoardBinState[]): BoardBinState[] {
  return bins.map((b) => ({
    boardId: b.boardId,
    slotLabel: b.slotLabel,
    usedByRat: new Map(Array.from(b.usedByRat.entries()).map(([k, v]) => [k, { ...v }])),
    usedOpticalPorts: b.usedOpticalPorts,
    assignedBundles: [...b.assignedBundles],
  }));
}

/**
 * Solves multi-dimensional bin packing (per-RAT capacity + optical ports) for a list of atomic bundles.
 * Uses bounded exact backtracking for typical NE sizes (<= 24 bundles), falling back to FFD heuristic.
 */
function solvePacking(
  initialBins: BoardBinState[],
  bundlesToPlace: MigrationBundle[],
  ratCaps: Map<string, RatCapLimit>,
  totalOpticalPorts: number | null,
  checkPorts: boolean
): BoardBinState[] | null {
  const sorted = [...bundlesToPlace].sort(
    (a, b) =>
      b.opticalPortsNeeded - a.opticalPortsNeeded ||
      b.totalCarriers - a.totalCarriers ||
      b.totalBwM - a.totalBwM
  );

  const bins = cloneBins(initialBins);

  // Fast FFD check first
  const ffdBins = cloneBins(initialBins);
  let ffdOk = true;
  for (const bundle of sorted) {
    // Prefer bin that already hosts other bundles or has tighter fit (best-fit)
    let bestBin: BoardBinState | null = null;
    let bestScore = Infinity;
    for (const bin of ffdBins) {
      if (!canPlaceBundle(bin, bundle, ratCaps, totalOpticalPorts, checkPorts)) continue;
      const remPorts = totalOpticalPorts !== null ? totalOpticalPorts - (bin.usedOpticalPorts + bundle.opticalPortsNeeded) : 0;
      const score = remPorts * 100 - bin.usedOpticalPorts;
      if (score < bestScore) {
        bestScore = score;
        bestBin = bin;
      }
    }
    if (!bestBin) {
      ffdOk = false;
      break;
    }
    placeBundle(bestBin, bundle);
  }
  if (ffdOk) return ffdBins;

  // Bounded exact backtracking if FFD missed a tight packing
  if (sorted.length > 24) return null;
  let visitedStates = 0;
  const MAX_STATES = 25000;

  const dfs = (idx: number): boolean => {
    if (idx === sorted.length) return true;
    if (++visitedStates > MAX_STATES) return false;
    const bundle = sorted[idx];
    const seenBinSig = new Set<string>();

    for (const bin of bins) {
      if (!canPlaceBundle(bin, bundle, ratCaps, totalOpticalPorts, checkPorts)) continue;
      // Symmetry breaking across identical bin states
      const sig = `${bin.usedOpticalPorts}|${Array.from(bin.usedByRat.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, v]) => `${k}:${v.carriers}:${v.bwM}`)
        .join(',')}`;
      if (seenBinSig.has(sig)) continue;
      seenBinSig.add(sig);

      placeBundle(bin, bundle);
      if (dfs(idx + 1)) return true;
      unplaceBundle(bin, bundle);
    }
    return false;
  };

  return dfs(0) ? bins : null;
}

class UnionFind {
  private parent = new Map<string, string>();

  public add(x: string): void {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }

  public find(x: string): string {
    let cur = x;
    while (this.parent.get(cur) !== cur) {
      const p = this.parent.get(cur)!;
      this.parent.set(cur, this.parent.get(p)!);
      cur = p;
    }
    return cur;
  }

  public union(a: string, b: string): void {
    this.add(a);
    this.add(b);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }

  public groups(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const k of this.parent.keys()) {
      const r = this.find(k);
      const list = out.get(r) ?? [];
      list.push(k);
      out.set(r, list);
    }
    return out;
  }
}

async function tableExists(conn: DuckDBConnection, name: string): Promise<boolean> {
  const reader = await conn.runAndReadAll(
    `SELECT 1 FROM duckdb_tables() WHERE table_name = $1
     UNION ALL
     SELECT 1 FROM duckdb_views() WHERE view_name = $1
     LIMIT 1`,
    [name]
  );
  return reader.getRowsJson().length > 0;
}

/**
 * Runs SDR physical board pull-out / reclamation analysis on the active CDM tables.
 * Enforces:
 *   1. Same NE + Same Board Model + Same Function Mode (excluding all-in-one SubRack=5, CFS, FS)
 *   2. Strict same-board fiber re-patching (carrier & direct FiberCable move together to same board; FS uses 0 ports)
 *   3. Supercells are atomic and never split across boards
 *   4. Per-RAT capacity ceiling (FDL + NB) + optical port ceiling (`光口数`) verified simultaneously
 *
 * Materializes two DuckDB tables:
 *   - `__view_sdr_board_reclaim_summary` ("SDR 板件退旧腾挪核查")
 *   - `__view_sdr_board_reclaim_plan`    ("SDR 板件退旧迁移明细")
 */
export async function runSdrBoardReclaimAnalysis(
  conn: DuckDBConnection
): Promise<ResultDatasetMeta[]> {
  const required = [
    'cdm_ne',
    'stg_board_cap',
    'stg_capacity_rat',
    'cdm_cell',
    'cdm_cell_rf',
    'cdm_fiber',
    'stg_rf_root_board',
  ];
  for (const t of required) {
    if (!(await tableExists(conn, t))) return [];
  }

  // 1. Load SDR baseband boards (excluding SubRack=5 all-in-one devices)
  const boardReader = await conn.runAndReadAll(`
    SELECT
      b.ne_id,
      COALESCE(n.meid, b.ne_id) AS meid,
      COALESCE(n.ne_name, b.ne_id) AS ne_name,
      b.board_id,
      b.slot_label,
      COALESCE(TRY_CAST(b.slot_no AS INTEGER), 999) AS slot_num,
      b.board_model,
      b.func_mode,
      COALESCE(NULLIF(b.cap_summary_label, ''), '未配置能力') AS cap_summary,
      b.has_cap_entry,
      b.total_optical_ports,
      b.used_optical_ports
    FROM stg_board_cap b
    LEFT JOIN cdm_ne n ON n.ne_id = b.ne_id
    WHERE b.platform = 'SDR' AND NOT COALESCE(b.is_all_in_one, FALSE)
    ORDER BY b.ne_id, b.board_model, b.func_mode, slot_num, b.board_id
  `);
  const boardRawRows = boardReader.getRowObjectsJson() as Record<string, unknown>[];
  if (boardRawRows.length === 0) return [];

  const allBoards: SdrBoardInfo[] = boardRawRows.map((r) => ({
    neId: toStr(r.ne_id),
    meid: toStr(r.meid),
    neName: toStr(r.ne_name),
    boardId: toStr(r.board_id),
    slotLabel: toStr(r.slot_label),
    slotNum: toNum(r.slot_num, 999),
    boardModel: toStr(r.board_model),
    funcMode: toStr(r.func_mode),
    capSummary: toStr(r.cap_summary),
    hasCapEntry: toBool(r.has_cap_entry),
    totalOpticalPorts: toNullableInt(r.total_optical_ports),
    usedOpticalPorts: toNum(r.used_optical_ports, 0),
  }));

  // 2. Load SDR per-RAT capacity rules by func_mode
  const capReader = await conn.runAndReadAll(`
    SELECT func_mode, tech_group, max_carriers, max_per_bw_m, max_total_bw_m
    FROM stg_capacity_rat
    WHERE platform = 'SDR'
  `);
  const capByMode = new Map<string, Map<string, RatCapLimit>>();
  for (const r of capReader.getRowObjectsJson() as Record<string, unknown>[]) {
    const mode = toStr(r.func_mode);
    const rat = toStr(r.tech_group);
    if (!mode || !rat) continue;
    let m = capByMode.get(mode);
    if (!m) {
      m = new Map();
      capByMode.set(mode, m);
    }
    m.set(rat, {
      maxCarriers: toNum(r.max_carriers, 0),
      maxPerBwM: toNum(r.max_per_bw_m, 0),
      maxTotalBwM: toNum(r.max_total_bw_m, 0),
    });
  }

  // 3. Load SDR cells & their resolved root fiber trunks
  const cellReader = await conn.runAndReadAll(`
    SELECT
      c.ne_id,
      c.cell_uid,
      c.cell_user_label AS cell_name,
      c.tech,
      c.tech_group,
      c.bw_m,
      c.bp_key,
      c.super_cell_id,
      COALESCE(cr.via_fs, FALSE) AS via_fs,
      COALESCE(cr.via_cfs, FALSE) AS via_cfs
    FROM cdm_cell c
    LEFT JOIN stg_carrier_resolved cr ON cr.ne_id = c.ne_id AND cr.cell_uid = c.cell_uid
    WHERE c.platform = 'SDR' AND c.bp_key <> ''
  `);
  const cellsByNe = new Map<string, SdrCellInfo[]>();
  for (const r of cellReader.getRowObjectsJson() as Record<string, unknown>[]) {
    const item: SdrCellInfo = {
      neId: toStr(r.ne_id),
      cellUid: toStr(r.cell_uid),
      cellName: toStr(r.cell_name),
      tech: toStr(r.tech),
      techGroup: toStr(r.tech_group),
      bwM: toNum(r.bw_m, 0),
      bpKey: toStr(r.bp_key),
      superCellId: toStr(r.super_cell_id) || null,
      viaFs: toBool(r.via_fs),
      viaCfs: toBool(r.via_cfs),
    };
    const list = cellsByNe.get(item.neId) ?? [];
    list.push(item);
    cellsByNe.set(item.neId, list);
  }

  // Map (ne_id, cell_uid) -> Set<root_cable_id> (direct baseband board optical trunks!)
  const cellTrunkReader = await conn.runAndReadAll(`
    SELECT DISTINCT
      crf.ne_id,
      crf.cell_uid,
      rb.phy_board_id,
      rb.root_cable_id,
      COALESCE(rb.via_fs, FALSE) AS via_fs
    FROM cdm_cell_rf crf
    INNER JOIN cdm_cell c ON c.ne_id = crf.ne_id AND c.cell_uid = crf.cell_uid AND c.platform = 'SDR'
    LEFT JOIN stg_rf_root_board rb ON rb.ne_id = crf.ne_id AND rb.rf_id = crf.rf_id
  `);
  const cellTrunksMap = new Map<string, Set<string>>(); // `${neId}||${cellUid}` -> Set<cableId>
  for (const r of cellTrunkReader.getRowObjectsJson() as Record<string, unknown>[]) {
    if (toBool(r.via_fs)) continue; // FS-connected RF uses 0 baseband board optical ports!
    const cid = toStr(r.root_cable_id);
    if (!cid) continue;
    const key = `${toStr(r.ne_id)}||${toStr(r.cell_uid)}`;
    let set = cellTrunksMap.get(key);
    if (!set) {
      set = new Set();
      cellTrunksMap.set(key, set);
    }
    set.add(cid);
  }

  // 4. Load direct optical trunks plugged into SDR baseband boards
  const trunkReader = await conn.runAndReadAll(`
    SELECT DISTINCT
      f.ne_id,
      b.board_id,
      f.cable_id,
      CASE WHEN f.source_node = b.board_id THEN f.target_node ELSE f.source_node END AS peer_node,
      CASE WHEN f.source_node = b.board_id THEN f.source_port_no ELSE f.target_port_no END AS port_no
    FROM cdm_fiber f
    INNER JOIN stg_board_cap b
      ON b.ne_id = f.ne_id
     AND b.platform = 'SDR'
     AND NOT COALESCE(b.is_all_in_one, FALSE)
     AND (f.source_node = b.board_id OR f.target_node = b.board_id)
    WHERE f.media_type = 'OPTICAL'
  `);
  const trunksByNeBoard = new Map<string, TrunkInfo[]>(); // `${neId}||${boardId}` -> TrunkInfo[]
  const trunkByNeCable = new Map<string, TrunkInfo>(); // `${neId}||${cableId}` -> TrunkInfo
  for (const r of trunkReader.getRowObjectsJson() as Record<string, unknown>[]) {
    const info: TrunkInfo = {
      neId: toStr(r.ne_id),
      boardId: toStr(r.board_id),
      cableId: toStr(r.cable_id),
      targetNode: toStr(r.peer_node),
      portLabel: toStr(r.port_no),
    };
    const bk = `${info.neId}||${info.boardId}`;
    const list = trunksByNeBoard.get(bk) ?? [];
    list.push(info);
    trunksByNeBoard.set(bk, list);
    trunkByNeCable.set(`${info.neId}||${info.cableId}`, info);
  }

  // 5. Group SDR boards by (neId, boardModel, funcMode)
  const boardGroups = new Map<string, SdrBoardInfo[]>();
  for (const b of allBoards) {
    const gk = `${b.neId}||${b.boardModel}||${b.funcMode}`;
    const list = boardGroups.get(gk) ?? [];
    list.push(b);
    boardGroups.set(gk, list);
  }

  const summaryRows: SummaryRow[] = [];
  const planRows: PlanRow[] = [];

  for (const boards of boardGroups.values()) {
    const first = boards[0];
    const neId = first.neId;
    const boardIdSet = new Set(boards.map((b) => b.boardId));
    const boardById = new Map(boards.map((b) => [b.boardId, b]));
    const ratCaps = capByMode.get(first.funcMode) ?? new Map<string, RatCapLimit>();
    const totalOpticalPorts = first.totalOpticalPorts;

    const neCells = (cellsByNe.get(neId) ?? []).filter((c) => boardIdSet.has(c.bpKey));

    // Collect all direct optical trunks attached to boards in this group
    const groupTrunks: TrunkInfo[] = [];
    for (const b of boards) {
      for (const t of trunksByNeBoard.get(`${neId}||${b.boardId}`) ?? []) {
        groupTrunks.push(t);
      }
    }

    // Build per-board load text for visibility
    const cellsByBoard = new Map<string, SdrCellInfo[]>();
    for (const c of neCells) {
      const list = cellsByBoard.get(c.bpKey) ?? [];
      list.push(c);
      cellsByBoard.set(c.bpKey, list);
    }

    const boardLoadDetail = boards
      .map((b) => {
        const bCells = cellsByBoard.get(b.boardId) ?? [];
        const bTrunks = trunksByNeBoard.get(`${neId}||${b.boardId}`) ?? [];
        const portTxt =
          b.totalOpticalPorts !== null ? `${bTrunks.length}/${b.totalOpticalPorts}口` : `${bTrunks.length}口`;
        return `${b.slotLabel}(${bCells.length}载,${portTxt})`;
      })
      .join(' | ');

    // Split existing completely idle boards (0 cells & 0 optical trunks) vs active boards
    const idleBoards: SdrBoardInfo[] = [];
    const activeBoards: SdrBoardInfo[] = [];
    for (const b of boards) {
      const bCells = cellsByBoard.get(b.boardId) ?? [];
      const bTrunks = trunksByNeBoard.get(`${neId}||${b.boardId}`) ?? [];
      if (bCells.length === 0 && bTrunks.length === 0) {
        idleBoards.push(b);
      } else {
        activeBoards.push(b);
      }
    }

    const portSpec = totalOpticalPorts !== null ? `${totalOpticalPorts} 口` : '未配置';

    // Handle missing capability dictionary
    if (!first.hasCapEntry) {
      summaryRows.push({
        _ne_id: neId,
        neId: first.meid,
        neName: first.neName,
        boardModel: first.boardModel,
        funcMode: first.funcMode || '—',
        capSummary: first.capSummary,
        portSpec,
        totalBoards: boards.length,
        existingIdleBoards: idleBoards.length,
        reclaimableActiveBoards: 0,
        totalReclaimableBoards: idleBoards.length,
        minRetainedBoards: activeBoards.length,
        verdict: idleBoards.length > 0 ? '已有空板(缺少能力字典)' : '缺少能力字典',
        boardLoadDetail,
        keptBoardsText: activeBoards.map((b) => `${b.slotLabel}(${b.boardId})`).join(', ') || '—',
        reclaimBoardsText: idleBoards.map((b) => `${b.slotLabel}(${b.boardId})[空板]`).join(', ') || '—',
        totalFiberMoves: 0,
        note: '请在 sdr_capacity 字典中配置该单板功能模式的支持能力',
      });
      continue;
    }

    // Build atomic migration bundles using Union-Find:
    //   - Supercell members are strictly united (never split)
    //   - Cells sharing a direct baseband optical trunk are strictly united with that trunk
    const uf = new UnionFind();
    const cellByKey = new Map<string, SdrCellInfo>();
    const trunkByKey = new Map<string, TrunkInfo>();
    const superCellAnchor = new Map<string, string>();

    for (const t of groupTrunks) {
      const tk = `T:${t.cableId}`;
      uf.add(tk);
      trunkByKey.set(tk, t);
    }

    for (const c of neCells) {
      const ck = `C:${c.cellUid}`;
      uf.add(ck);
      cellByKey.set(ck, c);

      // Rule 3: Supercell atomic coupling
      if (c.superCellId) {
        const prev = superCellAnchor.get(c.superCellId);
        if (prev) uf.union(prev, ck);
        else superCellAnchor.set(c.superCellId, ck);
      }

      // Rule 1: Direct baseband optical trunk coupling (FS-connected cells have 0 trunks!)
      const cTrunks = cellTrunksMap.get(`${neId}||${c.cellUid}`);
      if (cTrunks) {
        for (const cableId of cTrunks) {
          const tInfo = trunkByNeCable.get(`${neId}||${cableId}`);
          if (tInfo && boardIdSet.has(tInfo.boardId)) {
            const tk = `T:${cableId}`;
            uf.union(ck, tk);
          }
        }
      }
    }

    // Materialize bundle objects
    const bundles: MigrationBundle[] = [];
    let bundleSeq = 1;
    for (const members of uf.groups().values()) {
      const bCells: SdrCellInfo[] = [];
      const bTrunks: TrunkInfo[] = [];
      const srcBoards = new Set<string>();
      const demandByRat = new Map<string, RatDemand>();

      for (const m of members) {
        if (m.startsWith('C:')) {
          const c = cellByKey.get(m)!;
          bCells.push(c);
          srcBoards.add(c.bpKey);
          const cur = demandByRat.get(c.techGroup) ?? { carriers: 0, bwM: 0, maxSingleBwM: 0 };
          cur.carriers += 1;
          cur.bwM = Math.round((cur.bwM + c.bwM) * 10000) / 10000;
          cur.maxSingleBwM = Math.max(cur.maxSingleBwM, c.bwM);
          demandByRat.set(c.techGroup, cur);
        } else if (m.startsWith('T:')) {
          const t = trunkByKey.get(m)!;
          bTrunks.push(t);
          srcBoards.add(t.boardId);
        }
      }

      const totalCarriers = bCells.length;
      const totalBwM = Math.round(bCells.reduce((s, c) => s + c.bwM, 0) * 10000) / 10000;
      bundles.push({
        id: `B${bundleSeq++}`,
        sourceBoards: srcBoards,
        cells: bCells,
        trunks: bTrunks,
        demandByRat,
        totalCarriers,
        totalBwM,
        opticalPortsNeeded: bTrunks.length,
        hasSuperCell: bCells.some((c) => Boolean(c.superCellId)),
        viaFsOnly: bCells.length > 0 && bTrunks.length === 0 && bCells.every((c) => c.viaFs),
        viaCfs: bCells.some((c) => c.viaCfs),
      });
    }

    // Sort active boards descending by (cells count, optical trunks, -slotNum) so lightest boards are reclaimed first
    const sortedActive = [...activeBoards].sort((a, b) => {
      const ca = (cellsByBoard.get(a.boardId) ?? []).length;
      const cb = (cellsByBoard.get(b.boardId) ?? []).length;
      if (cb !== ca) return cb - ca;
      const ta = (trunksByNeBoard.get(`${neId}||${a.boardId}`) ?? []).length;
      const tb = (trunksByNeBoard.get(`${neId}||${b.boardId}`) ?? []).length;
      if (tb !== ta) return tb - ta;
      return a.slotNum - b.slotNum;
    });

    const M = sortedActive.length;
    let bestK = M;
    let bestSolutionBins: BoardBinState[] | null = null;
    let usedRebalance = false;

    if (M >= 2) {
      // Find smallest K < M that can pack all bundles respecting BOTH per-RAT capacity AND optical ports
      for (let k = 1; k < M; k++) {
        const keptBoards = sortedActive.slice(0, k);
        const keptIds = new Set(keptBoards.map((b) => b.boardId));

        // Pass 1: Minimal-move packing (bundles already purely on kept boards stay put!)
        const fixedBins: BoardBinState[] = keptBoards.map((b) => ({
          boardId: b.boardId,
          slotLabel: b.slotLabel,
          usedByRat: new Map(),
          usedOpticalPorts: 0,
          assignedBundles: [],
        }));
        const fixedBinById = new Map(fixedBins.map((bin) => [bin.boardId, bin]));

        const movableBundles: MigrationBundle[] = [];
        let fixedValid = true;
        for (const bundle of bundles) {
          if (bundle.sourceBoards.size === 1) {
            const onlySrc = Array.from(bundle.sourceBoards)[0];
            if (keptIds.has(onlySrc)) {
              const targetBin = fixedBinById.get(onlySrc)!;
              if (!canPlaceBundle(targetBin, bundle, ratCaps, totalOpticalPorts, true)) {
                fixedValid = false;
                break;
              }
              placeBundle(targetBin, bundle);
              continue;
            }
          }
          movableBundles.push(bundle);
        }

        if (fixedValid) {
          const sol1 = solvePacking(fixedBins, movableBundles, ratCaps, totalOpticalPorts, true);
          if (sol1) {
            bestK = k;
            bestSolutionBins = sol1;
            usedRebalance = false;
            break;
          }
        }

        // Pass 2: Full rebalance packing across K kept boards
        const emptyBins: BoardBinState[] = keptBoards.map((b) => ({
          boardId: b.boardId,
          slotLabel: b.slotLabel,
          usedByRat: new Map(),
          usedOpticalPorts: 0,
          assignedBundles: [],
        }));
        const sol2 = solvePacking(emptyBins, bundles, ratCaps, totalOpticalPorts, true);
        if (sol2) {
          bestK = k;
          bestSolutionBins = sol2;
          usedRebalance = true;
          break;
        }
      }
    }

    // Diagnostic check if no active board could be reclaimed: is capacity sufficient but blocked by optical ports?
    let blockedByPorts = false;
    let missingPortDict = false;
    if (M >= 2 && bestK === M) {
      const capOnlyBins: BoardBinState[] = sortedActive.slice(0, M - 1).map((b) => ({
        boardId: b.boardId,
        slotLabel: b.slotLabel,
        usedByRat: new Map(),
        usedOpticalPorts: 0,
        assignedBundles: [],
      }));
      const capOnlySol = solvePacking(capOnlyBins, bundles, ratCaps, totalOpticalPorts, false);
      if (capOnlySol) {
        if (totalOpticalPorts === null) {
          missingPortDict = true;
        } else {
          blockedByPorts = true;
        }
      }
    }

    const reclaimableActive = M - bestK;
    const totalReclaimable = idleBoards.length + reclaimableActive;
    const keptBoards = sortedActive.slice(0, bestK);
    const reclaimedActiveBoards = sortedActive.slice(bestK);

    // Emit detailed migration plan rows for every moved bundle
    let totalFiberMoves = 0;
    if (bestSolutionBins && reclaimableActive > 0) {
      for (const bin of bestSolutionBins) {
        for (const bundle of bin.assignedBundles) {
          // Only record bundles that actually change board
          if (bundle.sourceBoards.size === 1 && bundle.sourceBoards.has(bin.boardId)) continue;

          const srcLabels = Array.from(bundle.sourceBoards)
            .map((bid) => {
              const info = boardById.get(bid);
              return info ? `${info.slotLabel}(${bid})` : bid;
            })
            .join(' + ');
          const dstLabel = `${bin.slotLabel}(${bin.boardId})`;

          let bundleType = '普通小区';
          if (bundle.cells.length === 0) bundleType = '无小区光纤';
          else if (bundle.hasSuperCell && bundle.viaFsOnly) bundleType = '超级小区(经FS免倒纤)';
          else if (bundle.hasSuperCell) bundleType = '超级小区(整组迁移)';
          else if (bundle.viaFsOnly) bundleType = '经FS小区(免倒纤)';
          else if (bundle.viaCfs) bundleType = '经CFS桥接小区';

          let moveMode = '倒纤+改基带引用';
          if (bundle.cells.length === 0) {
            moveMode = '仅倒纤(无小区)';
          } else if (bundle.opticalPortsNeeded === 0) {
            moveMode = '纯软调改基带引用(FS)';
          } else if (bundle.viaCfs) {
            moveMode = '改CFS上联纤+改基带引用';
          }

          totalFiberMoves += bundle.opticalPortsNeeded;

          planRows.push({
            _ne_id: neId,
            neId: first.meid,
            neName: first.neName,
            boardModel: first.boardModel,
            srcBoard: srcLabels,
            dstBoard: dstLabel,
            bundleType,
            cellList:
              bundle.cells.length > 0
                ? bundle.cells.map((c) => `${c.cellName}(${c.tech})`).join('; ')
                : '—',
            carrierBwSummary: formatDemandSummary(bundle.demandByRat),
            cablesText:
              bundle.trunks.length > 0
                ? bundle.trunks.map((t) => `${t.cableId}[${t.portLabel}→${t.targetNode}]`).join('; ')
                : '无需倒纤',
            fiberMoveCount: bundle.opticalPortsNeeded,
            moveMode,
          });
        }
      }
    }

    let verdict = '无腾挪空间';
    let note = '';
    if (reclaimableActive > 0) {
      if (totalFiberMoves === 0) {
        verdict = '可腾挪退板(纯软调/FS)';
        note = `可纯软调腾空 ${reclaimableActive} 块板（经 FS 板跨板引用，无需倒纤）`;
      } else {
        verdict = '可腾挪退板(需倒纤)';
        note = `迁转载波并同板倒纤 ${totalFiberMoves} 根后可拔出 ${reclaimableActive} 块板${usedRebalance ? '（含保留板间重平衡）' : ''}`;
      }
      if (idleBoards.length > 0) {
        note += `；另已有 ${idleBoards.length} 块空板可直接拔出`;
      }
    } else if (idleBoards.length > 0) {
      verdict = '已有空板可直接拔出';
      note = `当前已有 ${idleBoards.length} 块 0 载波 0 光纤空板可直接利旧拔出`;
    } else if (missingPortDict) {
      verdict = '缺少光口数字典';
      note = '算力理论上可收敛，但 sdr_equip_type 未配置该型号光口数，无法校验倒纤约束';
    } else if (blockedByPorts) {
      verdict = '算力可合但光口不足';
      note = `基带算力可收敛至 ${M - 1} 块板，但受同板倒纤光口上限(${totalOpticalPorts}口/板)限制无法拔板`;
    } else if (M <= 1) {
      verdict = '单板无腾挪空间';
      note = '同型号同能力仅 1 块在用基带板';
    } else {
      note = '各板制式载波或超级小区整体约束下已无法进一步压缩板数';
    }

    const reclaimBoardParts = [
      ...idleBoards.map((b) => `${b.slotLabel}(${b.boardId})[空板]`),
      ...reclaimedActiveBoards.map((b) => `${b.slotLabel}(${b.boardId})`),
    ];

    summaryRows.push({
      _ne_id: neId,
      neId: first.meid,
      neName: first.neName,
      boardModel: first.boardModel,
      funcMode: first.funcMode || '—',
      capSummary: first.capSummary,
      portSpec,
      totalBoards: boards.length,
      existingIdleBoards: idleBoards.length,
      reclaimableActiveBoards: reclaimableActive,
      totalReclaimableBoards: totalReclaimable,
      minRetainedBoards: bestK,
      verdict,
      boardLoadDetail,
      keptBoardsText: keptBoards.map((b) => `${b.slotLabel}(${b.boardId})`).join(', ') || '—',
      reclaimBoardsText: reclaimBoardParts.join(', ') || '—',
      totalFiberMoves,
      note,
    });
  }

  // Sort summary: reclaimable groups first, then blocked-by-ports, then by NE ID
  summaryRows.sort(
    (a, b) =>
      b.totalReclaimableBoards - a.totalReclaimableBoards ||
      b.reclaimableActiveBoards - a.reclaimableActiveBoards ||
      a._ne_id.localeCompare(b._ne_id, 'zh-CN', { numeric: true })
  );

  // 6. Materialize __view_sdr_board_reclaim_summary
  await conn.run(`
    CREATE OR REPLACE TABLE __view_sdr_board_reclaim_summary (
      "_ne_id" VARCHAR,
      "网元ID" VARCHAR,
      "网元名称" VARCHAR,
      "基带板型号" VARCHAR,
      "单板功能模式" VARCHAR,
      "支持能力" VARCHAR,
      "单板光口数" VARCHAR,
      "现有板数" INTEGER,
      "现有空板数" INTEGER,
      "腾挪新增可退板数" INTEGER,
      "总计可退旧板数" INTEGER,
      "最少保留板数" INTEGER,
      "核查结论" VARCHAR,
      "各板当前负载与光口" VARCHAR,
      "建议保留板" VARCHAR,
      "建议拔出退旧板" VARCHAR,
      "需倒纤总根数" INTEGER,
      "核查说明" VARCHAR
    )
  `);

  const sumAppender = await conn.createAppender('__view_sdr_board_reclaim_summary');
  try {
    for (const r of summaryRows) {
      sumAppender.appendVarchar(r._ne_id);
      sumAppender.appendVarchar(r.neId);
      sumAppender.appendVarchar(r.neName);
      sumAppender.appendVarchar(r.boardModel);
      sumAppender.appendVarchar(r.funcMode);
      sumAppender.appendVarchar(r.capSummary);
      sumAppender.appendVarchar(r.portSpec);
      sumAppender.appendInteger(r.totalBoards);
      sumAppender.appendInteger(r.existingIdleBoards);
      sumAppender.appendInteger(r.reclaimableActiveBoards);
      sumAppender.appendInteger(r.totalReclaimableBoards);
      sumAppender.appendInteger(r.minRetainedBoards);
      sumAppender.appendVarchar(r.verdict);
      sumAppender.appendVarchar(r.boardLoadDetail);
      sumAppender.appendVarchar(r.keptBoardsText);
      sumAppender.appendVarchar(r.reclaimBoardsText);
      sumAppender.appendInteger(r.totalFiberMoves);
      sumAppender.appendVarchar(r.note);
      sumAppender.endRow();
    }
    sumAppender.flushSync();
  } finally {
    sumAppender.closeSync();
  }

  // 7. Materialize __view_sdr_board_reclaim_plan
  await conn.run(`
    CREATE OR REPLACE TABLE __view_sdr_board_reclaim_plan (
      "_ne_id" VARCHAR,
      "网元ID" VARCHAR,
      "网元名称" VARCHAR,
      "基带板型号" VARCHAR,
      "源板件(建议拔出)" VARCHAR,
      "目标板件(迁入保留)" VARCHAR,
      "迁移单元类型" VARCHAR,
      "涉及小区列表" VARCHAR,
      "载波与带宽" VARCHAR,
      "需倒纤光缆" VARCHAR,
      "需倒纤数" INTEGER,
      "迁移方式" VARCHAR
    )
  `);

  const planAppender = await conn.createAppender('__view_sdr_board_reclaim_plan');
  try {
    for (const r of planRows) {
      planAppender.appendVarchar(r._ne_id);
      planAppender.appendVarchar(r.neId);
      planAppender.appendVarchar(r.neName);
      planAppender.appendVarchar(r.boardModel);
      planAppender.appendVarchar(r.srcBoard);
      planAppender.appendVarchar(r.dstBoard);
      planAppender.appendVarchar(r.bundleType);
      planAppender.appendVarchar(r.cellList);
      planAppender.appendVarchar(r.carrierBwSummary);
      planAppender.appendVarchar(r.cablesText);
      planAppender.appendInteger(r.fiberMoveCount);
      planAppender.appendVarchar(r.moveMode);
      planAppender.endRow();
    }
    planAppender.flushSync();
  } finally {
    planAppender.closeSync();
  }

  const summaryMeta: ResultDatasetMeta = {
    id: 'sdr_board_reclaim_summary',
    kind: 'view',
    title: 'SDR 板件退旧腾挪核查',
    exportSheet: 'SDR退旧腾挪核查',
    tableName: '__view_sdr_board_reclaim_summary',
    rowCount: summaryRows.length,
    columns: [
      '网元ID',
      '网元名称',
      '基带板型号',
      '单板功能模式',
      '支持能力',
      '单板光口数',
      '现有板数',
      '现有空板数',
      '腾挪新增可退板数',
      '总计可退旧板数',
      '最少保留板数',
      '核查结论',
      '各板当前负载与光口',
      '建议保留板',
      '建议拔出退旧板',
      '需倒纤总根数',
      '核查说明',
    ],
  };

  const planMeta: ResultDatasetMeta = {
    id: 'sdr_board_reclaim_plan',
    kind: 'view',
    title: 'SDR 板件退旧迁移明细',
    exportSheet: 'SDR退旧迁移明细',
    tableName: '__view_sdr_board_reclaim_plan',
    rowCount: planRows.length,
    columns: [
      '网元ID',
      '网元名称',
      '基带板型号',
      '源板件(建议拔出)',
      '目标板件(迁入保留)',
      '迁移单元类型',
      '涉及小区列表',
      '载波与带宽',
      '需倒纤光缆',
      '需倒纤数',
      '迁移方式',
    ],
  };

  return [summaryMeta, planMeta];
}

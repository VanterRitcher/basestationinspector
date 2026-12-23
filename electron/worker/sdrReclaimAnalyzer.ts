import type { DuckDBConnection } from '@duckdb/node-api';
import type { ResultDatasetMeta } from '@shared/types';

/**
 * 单制式能力上限（源自 sdr_capacity 拆解后的 stg_capacity_rat 表）
 */
interface RatCapLimit {
  /** 该制式支持的最大载波数（例如 FDL_3_20 -> 3） */
  maxCarriers: number;
  /** 单载波允许的最大带宽，单位 MHz（例如 FDL_3_20 -> 20） */
  maxPerBwM: number;
  /** 该制式支持的总带宽上限，单位 MHz（例如 3 * 20 = 60） */
  maxTotalBwM: number;
}

/**
 * 单块 SDR 基带板的基础信息与在位/链路状态
 */
interface SdrBoardInfo {
  /** 复合网元键：子网-网元ID（例如 30-5001） */
  neId: string;
  /** 网元 ID（纯数字编号，用于报表展示） */
  meid: string;
  /** 网元名称 */
  neName: string;
  /** 网元链路状态：'正常' | '断链' | ''（空表示源表未提供该列） */
  neLinkStatus: string;
  /** 是否断链：true 表示网元与网管当前断链，运行状态仅代表断链前值，需现场核实 */
  isNeDisconnected: boolean;
  /** 单板硬件标识：R{机架}_S{槽位}（例如 R1_S6） */
  boardId: string;
  /** 槽位展示标签（例如 槽位 6） */
  slotLabel: string;
  /** 槽位数字编号（用于排序与最小槽位打破平局） */
  slotNum: number;
  /** 归一化后的单板型号（已根据物理板类型区分 BPL1 与 BPL1A） */
  boardModel: string;
  /** 单板功能模式（来自 SdrDeviceGroup.单板功能模式） */
  funcMode: string;
  /** 硬件运行状态：'0'=实际在基站上，'1'=仅网管有数据、实际不在基站上，''=未上报 */
  hwRunStatus: string;
  /** 硬件是否实际在基站上（运行状态 !== '1'；SDR 退旧核查会先剔除 isHwPresent=false 的板件） */
  isHwPresent: boolean;
  /** 能力摘要展示文本（例如 FDL:3×20M / NB:3×0.18M） */
  capSummary: string;
  /** 是否在 sdr_capacity 字典中成功匹配到能力配置 */
  hasCapEntry: boolean;
  /** 能力字典命中的型号键（精确匹配为型号名，兼容旧版两列字典时为 ''，未命中为 null） */
  capMatchModel: string | null;
  /** 该单板型号+功能模式是否支持 800M(频段5) 小区 */
  supports800m: boolean;
  /** 单板物理光口总数上限（源自 sdr_equip_type.光口数，未配置为 null） */
  totalOpticalPorts: number | null;
  /** 单板当前已占用的物理光口数 */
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
  is800m: boolean;
  isQcell: boolean;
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
  has800m: boolean;
  hasQcell: boolean;
  hasNonQcell: boolean;
  viaFsOnly: boolean;
  viaCfs: boolean;
}

interface BoardBinState {
  boardId: string;
  slotLabel: string;
  boardModel: string;
  supports800m: boolean;
  totalOpticalPorts: number | null;
  usedByRat: Map<string, { carriers: number; bwM: number }>;
  usedOpticalPorts: number;
  qcellBundleCount: number;
  nonQcellBundleCount: number;
  has800mBundleCount: number;
  assignedBundles: MigrationBundle[];
}

interface PackingConstraintFlags {
  checkPorts: boolean;
  check800m: boolean;
  checkQcell: boolean;
}

const ALL_CONSTRAINTS: PackingConstraintFlags = {
  checkPorts: true,
  check800m: true,
  checkQcell: true,
};

interface MoveCost {
  fiberMoves: number;
  stepCount: number;
  movedCells: number;
  rebalanceSteps: number;
  srcDstPairs: number;
  keptSlotSum: number;
}

interface ReclaimSolution {
  keptBoards: SdrBoardInfo[];
  bins: BoardBinState[];
  cost: MoveCost;
}

/**
 * 「SDR 板件退旧腾挪核查」汇总报表的一行记录
 * 注意：粒度为「单个网元 + 同一种规范化支持能力组」，而非“一网元固定一行”
 */
interface SummaryRow {
  _ne_id: string;
  neId: string;
  neName: string;
  /** 网元链路状态（正常 / 断链 / —），断链网元需现场核实 */
  neLinkStatus: string;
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
  totalMigrationSteps: number;
  totalFiberMoves: number;
  note: string;
}

/**
 * 「SDR 板件退旧迁移明细」报表的一行执行步骤
 */
interface PlanRow {
  _ne_id: string;
  neId: string;
  neName: string;
  /** 网元链路状态（断链时显式标注「断链(需现场核实)」提醒施工人员） */
  neLinkStatus: string;
  boardModel: string;
  stepOrder: number;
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

function normIdStr(v: unknown): string {
  return toStr(v).replace(/\.0+$/, '');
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
  constraints: PackingConstraintFlags = ALL_CONSTRAINTS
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

  // 2. Check 800M support constraint: Band-5 FDD cells can ONLY reside on boards supporting 800M
  if (constraints.check800m && bundle.has800m && !bin.supports800m) {
    return false;
  }

  // 3. Check Qcell isolation constraint: Qcell (射频单元应用模式=3) CANNOT mix with non-Qcell cells on the same board
  if (constraints.checkQcell) {
    if (bundle.hasQcell && bin.nonQcellBundleCount > 0) return false;
    if (bundle.hasNonQcell && bin.qcellBundleCount > 0) return false;
  }

  // 4. Check per-board optical port ceiling (each board in a same-capability group may have its own model port count!)
  if (constraints.checkPorts && bundle.opticalPortsNeeded > 0) {
    if (bin.totalOpticalPorts === null) return false;
    if (bin.usedOpticalPorts + bundle.opticalPortsNeeded > bin.totalOpticalPorts) return false;
  }

  return true;
}

function binSymmetrySig(bin: BoardBinState): string {
  return `${bin.supports800m ? 1 : 0}:${bin.qcellBundleCount > 0 ? 1 : 0}:${bin.nonQcellBundleCount > 0 ? 1 : 0}:${bin.totalOpticalPorts ?? 'null'}:${bin.usedOpticalPorts}|${Array.from(
    bin.usedByRat.entries()
  )
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${v.carriers}:${v.bwM}`)
    .join(',')}`;
}

/**
 * 生成支持能力的规范化签名键（canonicalCapKey），作为同一网元内的退旧腾挪分组依据：
 * - 同网元下，只要两块在位板件的支持能力签名完全一致，就归入同一分组（即汇总表中的同一行），允许跨型号互相腾挪；
 * - 若同一网元下存在多种不同支持能力的板件（例如同时有 3×20M 的 BPL1 和 6×20M 的 BPL1A），则会拆分为多个分组，
 *   因此在汇总报表中该网元就会显示为多行。
 */
function buildCanonicalCapKey(ratCaps: Map<string, RatCapLimit>): string {
  return Array.from(ratCaps.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rat, c]) => `${rat}:${c.maxCarriers}:${c.maxPerBwM}:${c.maxTotalBwM}`)
    .join(';');
}

/**
 * 格式化一个能力组内的「基带板型号」展示文本：
 * - 当组内只有 1 种型号且仅 1 块板时，返回纯型号名（如 "BPN0"）；
 * - 当组内只有 1 种型号且数量 >= 2 块时，统一写成 "型号×数量"（如 "BPN0×2"、"BPN0×3"）；
 * - 当组内混合了 >= 2 种不同型号（跨型号同支持能力腾挪）时，拼接为 "型号A×数量 + 型号B×数量"（如 "BPL1×2 + BPN0×1"）；
 * - `isMixed` 仅标识是否包含多种不同型号（用于控制槽位明细中是否需要额外附加单板型号标签）。
 */
function formatGroupModels(boards: SdrBoardInfo[]): { text: string; isMixed: boolean } {
  const counts = new Map<string, number>();
  for (const b of boards) {
    counts.set(b.boardModel, (counts.get(b.boardModel) ?? 0) + 1);
  }
  if (counts.size === 0) {
    return { text: '', isMixed: false };
  }
  if (counts.size === 1) {
    const model = boards[0].boardModel;
    const text = boards.length >= 2 ? `${model}×${boards.length}` : model;
    return { text, isMixed: false };
  }
  const text = Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([m, cnt]) => `${m}×${cnt}`)
    .join(' + ');
  return { text, isMixed: true };
}

function formatGroupFuncModes(boards: SdrBoardInfo[]): string {
  const modes = Array.from(new Set(boards.map((b) => b.funcMode).filter(Boolean))).sort();
  return modes.length > 0 ? modes.join(' / ') : '—';
}

function formatGroupPortSpec(boards: SdrBoardInfo[]): string {
  const distinctPorts = new Set(boards.map((b) => b.totalOpticalPorts));
  if (distinctPorts.size === 1) {
    const only = Array.from(distinctPorts)[0];
    return only !== null ? `${only} 口` : '未配置';
  }
  const byModel = new Map<string, number | null>();
  for (const b of boards) {
    if (!byModel.has(b.boardModel)) byModel.set(b.boardModel, b.totalOpticalPorts);
  }
  return Array.from(byModel.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([m, p]) => `${m}:${p !== null ? `${p}口` : '未配置'}`)
    .join(' / ');
}

function formatBoardTag(b: SdrBoardInfo, showModel: boolean): string {
  return showModel ? `${b.slotLabel}(${b.boardId},${b.boardModel})` : `${b.slotLabel}(${b.boardId})`;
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
  if (bundle.hasQcell) bin.qcellBundleCount += 1;
  if (bundle.hasNonQcell) bin.nonQcellBundleCount += 1;
  if (bundle.has800m) bin.has800mBundleCount += 1;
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
  if (bundle.hasQcell) bin.qcellBundleCount -= 1;
  if (bundle.hasNonQcell) bin.nonQcellBundleCount -= 1;
  if (bundle.has800m) bin.has800mBundleCount -= 1;
  bin.assignedBundles.pop();
}

function cloneBins(bins: BoardBinState[]): BoardBinState[] {
  return bins.map((b) => ({
    boardId: b.boardId,
    slotLabel: b.slotLabel,
    boardModel: b.boardModel,
    supports800m: b.supports800m,
    totalOpticalPorts: b.totalOpticalPorts,
    usedByRat: new Map(Array.from(b.usedByRat.entries()).map(([k, v]) => [k, { ...v }])),
    usedOpticalPorts: b.usedOpticalPorts,
    qcellBundleCount: b.qcellBundleCount,
    nonQcellBundleCount: b.nonQcellBundleCount,
    has800mBundleCount: b.has800mBundleCount,
    assignedBundles: [...b.assignedBundles],
  }));
}

function compareCoreCost(a: MoveCost, b: MoveCost): number {
  return (
    a.fiberMoves - b.fiberMoves ||
    a.stepCount - b.stepCount ||
    a.movedCells - b.movedCells ||
    a.rebalanceSteps - b.rebalanceSteps
  );
}

function compareMoveCost(a: MoveCost, b: MoveCost): number {
  return (
    compareCoreCost(a, b) ||
    a.srcDstPairs - b.srcDstPairs ||
    a.keptSlotSum - b.keptSlotSum
  );
}

function bundleMoveDelta(
  bundle: MigrationBundle,
  targetBoardId: string,
  keptIds: Set<string>
): { fiberMoves: number; stepCount: number; movedCells: number; rebalanceSteps: number } {
  if (bundle.sourceBoards.size === 1 && bundle.sourceBoards.has(targetBoardId)) {
    return { fiberMoves: 0, stepCount: 0, movedCells: 0, rebalanceSteps: 0 };
  }
  let fiberMoves = 0;
  for (const t of bundle.trunks) {
    if (t.boardId !== targetBoardId) fiberMoves++;
  }
  let movedCells = 0;
  for (const c of bundle.cells) {
    if (c.bpKey !== targetBoardId) movedCells++;
  }
  let rebalanceSteps = 0;
  if (bundle.sourceBoards.size === 1) {
    const onlySrc = Array.from(bundle.sourceBoards)[0];
    if (keptIds.has(onlySrc)) rebalanceSteps = 1;
  }
  return { fiberMoves, stepCount: 1, movedCells, rebalanceSteps };
}

function computeBinsMoveCost(
  bins: BoardBinState[],
  keptBoards: SdrBoardInfo[]
): MoveCost {
  const keptIds = new Set(keptBoards.map((b) => b.boardId));
  let fiberMoves = 0;
  let stepCount = 0;
  let movedCells = 0;
  let rebalanceSteps = 0;
  const pairSet = new Set<string>();

  for (const bin of bins) {
    for (const bundle of bin.assignedBundles) {
      const d = bundleMoveDelta(bundle, bin.boardId, keptIds);
      if (d.stepCount === 0) continue;
      fiberMoves += d.fiberMoves;
      stepCount += d.stepCount;
      movedCells += d.movedCells;
      rebalanceSteps += d.rebalanceSteps;
      for (const src of bundle.sourceBoards) {
        if (src !== bin.boardId) pairSet.add(`${src}->${bin.boardId}`);
      }
    }
  }

  return {
    fiberMoves,
    stepCount,
    movedCells,
    rebalanceSteps,
    srcDstPairs: pairSet.size,
    keptSlotSum: keptBoards.reduce((s, b) => s + b.slotNum, 0),
  };
}

function computeSubsetLowerBound(
  keptBoards: SdrBoardInfo[],
  bundles: MigrationBundle[]
): MoveCost {
  const keptIds = new Set(keptBoards.map((b) => b.boardId));
  let fiberMoves = 0;
  let stepCount = 0;
  let movedCells = 0;
  const reclaimedSrcSet = new Set<string>();

  for (const bundle of bundles) {
    if (bundle.sourceBoards.size === 1) {
      const onlySrc = Array.from(bundle.sourceBoards)[0];
      if (keptIds.has(onlySrc)) continue;
      reclaimedSrcSet.add(onlySrc);
    }
    let minF = Infinity;
    let minC = Infinity;
    for (const kb of keptBoards) {
      const d = bundleMoveDelta(bundle, kb.boardId, keptIds);
      if (d.fiberMoves < minF) minF = d.fiberMoves;
      if (d.movedCells < minC) minC = d.movedCells;
    }
    fiberMoves += minF === Infinity ? 0 : minF;
    stepCount += 1;
    movedCells += minC === Infinity ? 0 : minC;
  }

  return {
    fiberMoves,
    stepCount,
    movedCells,
    rebalanceSteps: 0,
    srcDstPairs: reclaimedSrcSet.size,
    keptSlotSum: keptBoards.reduce((s, b) => s + b.slotNum, 0),
  };
}

function makeEmptyBins(boards: SdrBoardInfo[]): BoardBinState[] {
  return boards.map((b) => ({
    boardId: b.boardId,
    slotLabel: b.slotLabel,
    boardModel: b.boardModel,
    supports800m: b.supports800m,
    totalOpticalPorts: b.totalOpticalPorts,
    usedByRat: new Map(),
    usedOpticalPorts: 0,
    qcellBundleCount: 0,
    nonQcellBundleCount: 0,
    has800mBundleCount: 0,
    assignedBundles: [],
  }));
}

function binomial(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  const r = Math.min(k, n - k);
  let res = 1;
  for (let i = 1; i <= r; i++) {
    res = (res * (n - r + i)) / i;
  }
  return Math.round(res);
}

/**
 * Generates candidate k-board subsets of activeBoards.
 * Exact enumeration when C(M, k) <= 400 (covers all M <= 11 and most M = 12);
 * heuristic multi-criteria seeds + 1-swap neighbors for larger chassis.
 */
function generateCandidateSubsets(
  activeBoards: SdrBoardInfo[],
  bundles: MigrationBundle[],
  k: number
): SdrBoardInfo[][] {
  const M = activeBoards.length;
  if (k <= 0 || k >= M) return [];

  if (binomial(M, k) <= 400) {
    const all: SdrBoardInfo[][] = [];
    const cur: SdrBoardInfo[] = [];
    const dfs = (start: number) => {
      if (cur.length === k) {
        all.push([...cur]);
        return;
      }
      const need = k - cur.length;
      for (let i = start; i <= M - need; i++) {
        cur.push(activeBoards[i]);
        dfs(i + 1);
        cur.pop();
      }
    };
    dfs(0);
    return all;
  }

  // Large chassis fallback: seed by fibers, bundles, cells, and composite weight + 1-swap neighbors
  const fiberW = new Map<string, number>();
  const bundleW = new Map<string, number>();
  const cellW = new Map<string, number>();
  for (const b of bundles) {
    if (b.sourceBoards.size !== 1) continue;
    const bid = Array.from(b.sourceBoards)[0];
    fiberW.set(bid, (fiberW.get(bid) ?? 0) + b.opticalPortsNeeded);
    bundleW.set(bid, (bundleW.get(bid) ?? 0) + 1);
    cellW.set(bid, (cellW.get(bid) ?? 0) + b.totalCarriers);
  }

  const seen = new Set<string>();
  const out: SdrBoardInfo[][] = [];
  const addSubset = (sub: SdrBoardInfo[]) => {
    const key = sub
      .map((b) => b.boardId)
      .sort()
      .join('|');
    if (seen.has(key)) return;
    seen.add(key);
    out.push(sub);
  };

  const rankings: Array<(a: SdrBoardInfo, b: SdrBoardInfo) => number> = [
    (a, b) =>
      (fiberW.get(b.boardId) ?? 0) - (fiberW.get(a.boardId) ?? 0) ||
      (bundleW.get(b.boardId) ?? 0) - (bundleW.get(a.boardId) ?? 0) ||
      (cellW.get(b.boardId) ?? 0) - (cellW.get(a.boardId) ?? 0) ||
      a.slotNum - b.slotNum,
    (a, b) =>
      (bundleW.get(b.boardId) ?? 0) - (bundleW.get(a.boardId) ?? 0) ||
      (fiberW.get(b.boardId) ?? 0) - (fiberW.get(a.boardId) ?? 0) ||
      a.slotNum - b.slotNum,
    (a, b) =>
      (cellW.get(b.boardId) ?? 0) - (cellW.get(a.boardId) ?? 0) ||
      (fiberW.get(b.boardId) ?? 0) - (fiberW.get(a.boardId) ?? 0) ||
      a.slotNum - b.slotNum,
    (a, b) =>
      (b.totalOpticalPorts ?? -1) - (a.totalOpticalPorts ?? -1) ||
      (fiberW.get(b.boardId) ?? 0) - (fiberW.get(a.boardId) ?? 0) ||
      a.slotNum - b.slotNum,
    (a, b) =>
      (b.supports800m ? 1 : 0) - (a.supports800m ? 1 : 0) ||
      (b.totalOpticalPorts ?? -1) - (a.totalOpticalPorts ?? -1) ||
      (fiberW.get(b.boardId) ?? 0) - (fiberW.get(a.boardId) ?? 0) ||
      a.slotNum - b.slotNum,
  ];

  const seeds: SdrBoardInfo[][] = [];
  for (const cmp of rankings) {
    const top = [...activeBoards].sort(cmp).slice(0, k);
    seeds.push(top);
    addSubset(top);
  }

  // 1-swap neighborhood around seeds
  for (const seed of seeds) {
    const seedIds = new Set(seed.map((b) => b.boardId));
    const outside = activeBoards.filter((b) => !seedIds.has(b.boardId));
    for (let i = 0; i < seed.length && out.length < 200; i++) {
      for (let j = 0; j < outside.length && out.length < 200; j++) {
        const next = [...seed];
        next[i] = outside[j];
        addSubset(next);
      }
    }
  }

  return out;
}

/**
 * Solves multi-dimensional bin packing (per-RAT capacity + optical ports) for a list of atomic bundles.
 * Supports target-board consolidation (preferring bins that already receive bundles from the same source board).
 */
function solvePacking(
  initialBins: BoardBinState[],
  bundlesToPlace: MigrationBundle[],
  ratCaps: Map<string, RatCapLimit>,
  constraints: PackingConstraintFlags,
  keptIds?: Set<string>
): BoardBinState[] | null {
  const sorted = [...bundlesToPlace].sort(
    (a, b) =>
      (b.has800m ? 1 : 0) - (a.has800m ? 1 : 0) ||
      (b.hasQcell ? 1 : 0) - (a.hasQcell ? 1 : 0) ||
      b.opticalPortsNeeded - a.opticalPortsNeeded ||
      b.totalCarriers - a.totalCarriers ||
      b.totalBwM - a.totalBwM
  );

  // Fast consolidation-aware Best-Fit Decreasing check first
  const ffdBins = cloneBins(initialBins);
  const ffdSrcToDst = new Map<string, Set<string>>();
  let ffdOk = true;
  for (const bundle of sorted) {
    let bestBin: BoardBinState | null = null;
    let bestScore = Infinity;
    for (const bin of ffdBins) {
      if (!canPlaceBundle(bin, bundle, ratCaps, constraints)) continue;
      const d = keptIds ? bundleMoveDelta(bundle, bin.boardId, keptIds) : null;
      // Prefer: (1) minimum fiber/cell delta, (2) consolidating same-source moves onto same dst board,
      // (3) preserving 800M-capable boards for 800M cells & grouping Qcell together, (4) tightest fit
      let newPairPenalty = 0;
      for (const src of bundle.sourceBoards) {
        if (src !== bin.boardId && !ffdSrcToDst.get(src)?.has(bin.boardId)) {
          newPairPenalty += 1;
        }
      }
      const save800mPenalty = !bundle.has800m && bin.supports800m ? 25 : 0;
      const qcellAffinityBonus =
        (bundle.hasQcell && bin.qcellBundleCount > 0) ||
        (bundle.hasNonQcell && bin.nonQcellBundleCount > 0)
          ? -30
          : 0;
      const remPorts =
        bin.totalOpticalPorts !== null
          ? bin.totalOpticalPorts - (bin.usedOpticalPorts + bundle.opticalPortsNeeded)
          : 0;
      const score =
        (d ? d.fiberMoves * 100000 + d.movedCells * 1000 : 0) +
        newPairPenalty * 500 +
        save800mPenalty +
        qcellAffinityBonus +
        remPorts * 10 -
        bin.usedOpticalPorts;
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
    for (const src of bundle.sourceBoards) {
      if (src === bestBin.boardId) continue;
      let dsts = ffdSrcToDst.get(src);
      if (!dsts) {
        dsts = new Set();
        ffdSrcToDst.set(src, dsts);
      }
      dsts.add(bestBin.boardId);
    }
  }
  if (ffdOk) return ffdBins;

  // Bounded exact backtracking if FFD missed a tight packing
  if (sorted.length > 24) return null;
  const bins = cloneBins(initialBins);
  let visitedStates = 0;
  const MAX_STATES = 25000;

  const dfs = (idx: number): boolean => {
    if (idx === sorted.length) return true;
    if (++visitedStates > MAX_STATES) return false;
    const bundle = sorted[idx];
    const seenBinSig = new Set<string>();

    // Try bins with minimum incremental move delta first (matters for multi-board bundles)
    const orderedBins = keptIds
      ? [...bins].sort((a, b) => {
          const da = bundleMoveDelta(bundle, a.boardId, keptIds);
          const db = bundleMoveDelta(bundle, b.boardId, keptIds);
          return da.fiberMoves - db.fiberMoves || da.movedCells - db.movedCells;
        })
      : bins;

    for (const bin of orderedBins) {
      if (!canPlaceBundle(bin, bundle, ratCaps, constraints)) continue;
      const sig = binSymmetrySig(bin);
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

/**
 * Pass 2: Stay-put-first, minimum-cost Branch-and-Bound packing for a fixed kept-board subset.
 * Keeps home bundles untouched whenever possible and minimizes (fiberMoves, stepCount, movedCells, rebalanceSteps, srcDstPairs).
 */
function solveMinCostRebalanceForSubset(
  keptBoards: SdrBoardInfo[],
  bundles: MigrationBundle[],
  ratCaps: Map<string, RatCapLimit>,
  initialBestCost: MoveCost | null
): ReclaimSolution | null {
  const keptIds = new Set(keptBoards.map((b) => b.boardId));

  // Most-constrained & largest bundles first for fast feasibility pruning, with stay-put home board tried FIRST per bundle
  const sorted = [...bundles].sort(
    (a, b) =>
      (b.has800m ? 1 : 0) - (a.has800m ? 1 : 0) ||
      (b.hasQcell ? 1 : 0) - (a.hasQcell ? 1 : 0) ||
      b.opticalPortsNeeded - a.opticalPortsNeeded ||
      b.totalCarriers - a.totalCarriers ||
      b.totalBwM - a.totalBwM
  );

  let bestCost: MoveCost | null = initialBestCost;
  let bestBins: BoardBinState[] | null = null;

  // 1. Fast Stay-Put-First Best-Fit heuristic as instant upper bound
  const heurBins = makeEmptyBins(keptBoards);
  let heurOk = true;
  for (const bundle of sorted) {
    let chosen: BoardBinState | null = null;
    let chosenScore = Infinity;
    for (const bin of heurBins) {
      if (!canPlaceBundle(bin, bundle, ratCaps, ALL_CONSTRAINTS)) continue;
      const d = bundleMoveDelta(bundle, bin.boardId, keptIds);
      const remPorts =
        bin.totalOpticalPorts !== null
          ? bin.totalOpticalPorts - (bin.usedOpticalPorts + bundle.opticalPortsNeeded)
          : 0;
      const save800mPenalty = !bundle.has800m && bin.supports800m ? 25 : 0;
      const score =
        d.fiberMoves * 1000000 +
        d.stepCount * 100000 +
        d.movedCells * 10000 +
        d.rebalanceSteps * 1000 +
        save800mPenalty +
        remPorts * 10 -
        bin.usedOpticalPorts;
      if (score < chosenScore) {
        chosenScore = score;
        chosen = bin;
      }
    }
    if (!chosen) {
      heurOk = false;
      break;
    }
    placeBundle(chosen, bundle);
  }
  if (heurOk) {
    const hCost = computeBinsMoveCost(heurBins, keptBoards);
    if (!bestCost || compareMoveCost(hCost, bestCost) < 0) {
      bestCost = hCost;
      bestBins = heurBins;
    }
  }

  // 2. Bounded Exact Branch-and-Bound for typical NE sizes (<= 24 bundles)
  if (sorted.length > 24) {
    return bestBins && bestCost ? { keptBoards, bins: bestBins, cost: bestCost } : null;
  }

  // Precompute admissible suffix lower bounds for remaining bundles [idx..N-1]
  const n = sorted.length;
  const remMinFibers = new Array<number>(n + 1).fill(0);
  const remMinSteps = new Array<number>(n + 1).fill(0);
  const remMinCells = new Array<number>(n + 1).fill(0);
  // Track which boards still have a future home bundle in [idx..N-1] (for safe symmetry breaking)
  const remainingHomeCount = new Map<string, number>();
  for (const b of keptBoards) remainingHomeCount.set(b.boardId, 0);
  for (const bundle of sorted) {
    for (const src of bundle.sourceBoards) {
      if (keptIds.has(src)) {
        remainingHomeCount.set(src, (remainingHomeCount.get(src) ?? 0) + 1);
      }
    }
  }

  for (let i = n - 1; i >= 0; i--) {
    const bundle = sorted[i];
    let minF = Infinity;
    let minS = Infinity;
    let minC = Infinity;
    for (const kb of keptBoards) {
      const d = bundleMoveDelta(bundle, kb.boardId, keptIds);
      if (d.fiberMoves < minF) minF = d.fiberMoves;
      if (d.stepCount < minS) minS = d.stepCount;
      if (d.movedCells < minC) minC = d.movedCells;
    }
    remMinFibers[i] = remMinFibers[i + 1] + (minF === Infinity ? 0 : minF);
    remMinSteps[i] = remMinSteps[i + 1] + (minS === Infinity ? 0 : minS);
    remMinCells[i] = remMinCells[i + 1] + (minC === Infinity ? 0 : minC);
  }

  const bins = makeEmptyBins(keptBoards);
  const keptSlotSum = keptBoards.reduce((s, b) => s + b.slotNum, 0);
  let visitedStates = 0;
  const MAX_BNB_STATES = 15000;

  const canStillBeatBest = (
    curF: number,
    curS: number,
    curC: number,
    curR: number,
    nextIdx: number
  ): boolean => {
    if (!bestCost) return true;
    const lbF = curF + remMinFibers[nextIdx];
    if (lbF !== bestCost.fiberMoves) return lbF < bestCost.fiberMoves;
    const lbS = curS + remMinSteps[nextIdx];
    if (lbS !== bestCost.stepCount) return lbS < bestCost.stepCount;
    const lbC = curC + remMinCells[nextIdx];
    if (lbC !== bestCost.movedCells) return lbC < bestCost.movedCells;
    if (curR !== bestCost.rebalanceSteps) return curR < bestCost.rebalanceSteps;
    // Allow tie on core cost only if srcDstPairs or keptSlotSum could still improve
    return bestCost.srcDstPairs > 0 || keptSlotSum < bestCost.keptSlotSum;
  };

  const dfs = (idx: number, curF: number, curS: number, curC: number, curR: number): void => {
    if (visitedStates >= MAX_BNB_STATES) return;
    if (idx === n) {
      const leafCost = computeBinsMoveCost(bins, keptBoards);
      if (!bestCost || compareMoveCost(leafCost, bestCost) < 0) {
        bestCost = leafCost;
        bestBins = cloneBins(bins);
      }
      return;
    }
    if (!canStillBeatBest(curF, curS, curC, curR, idx)) return;
    visitedStates++;

    const bundle = sorted[idx];
    // Decrement remaining home count for this bundle while descending
    for (const src of bundle.sourceBoards) {
      if (keptIds.has(src)) {
        remainingHomeCount.set(src, (remainingHomeCount.get(src) ?? 1) - 1);
      }
    }

    // Order candidate bins by incremental move cost (stay-put home board ALWAYS tried first!)
    const candidates = bins
      .filter((bin) => canPlaceBundle(bin, bundle, ratCaps, ALL_CONSTRAINTS))
      .map((bin) => ({ bin, delta: bundleMoveDelta(bundle, bin.boardId, keptIds) }))
      .sort(
        (a, b) =>
          a.delta.fiberMoves - b.delta.fiberMoves ||
          a.delta.stepCount - b.delta.stepCount ||
          a.delta.movedCells - b.delta.movedCells ||
          a.delta.rebalanceSteps - b.delta.rebalanceSteps
      );

    // Symmetry breaking ONLY among non-home bins that have 0 future home bundles AND identical (800M, Qcell, port, RAT) state
    const seenNeutralSig = new Set<string>();

    for (const { bin, delta } of candidates) {
      const nextF = curF + delta.fiberMoves;
      const nextS = curS + delta.stepCount;
      const nextC = curC + delta.movedCells;
      const nextR = curR + delta.rebalanceSteps;
      if (!canStillBeatBest(nextF, nextS, nextC, nextR, idx + 1)) continue;

      const isNeutral =
        !bundle.sourceBoards.has(bin.boardId) && (remainingHomeCount.get(bin.boardId) ?? 0) === 0;
      if (isNeutral) {
        const sig = binSymmetrySig(bin);
        if (seenNeutralSig.has(sig)) continue;
        seenNeutralSig.add(sig);
      }

      placeBundle(bin, bundle);
      dfs(idx + 1, nextF, nextS, nextC, nextR);
      unplaceBundle(bin, bundle);
    }

    // Restore remaining home count
    for (const src of bundle.sourceBoards) {
      if (keptIds.has(src)) {
        remainingHomeCount.set(src, (remainingHomeCount.get(src) ?? 0) + 1);
      }
    }
  };

  dfs(0, 0, 0, 0, 0);

  return bestBins && bestCost ? { keptBoards, bins: bestBins, cost: bestCost } : null;
}

/**
 * Exact minimum-cost rectangular assignment (Hungarian algorithm) matching k abstract packed bins
 * onto M physical active boards (k <= M) to minimize total migration cost.
 */
function relabelBinsToOptimalBoards(
  abstractBins: BoardBinState[],
  activeBoards: SdrBoardInfo[]
): ReclaimSolution | null {
  const k = abstractBins.length;
  const M = activeBoards.length;
  const INFEASIBLE = 1e13;

  // Build cost matrix C[i][j] = cost of assigning abstractBin i to physical board j (enforcing per-board optical port ceiling & 800M support!)
  const costMatrix: number[][] = Array.from({ length: k }, (_, i) => {
    const bin = abstractBins[i];
    return activeBoards.map((board) => {
      if (bin.has800mBundleCount > 0 && !board.supports800m) {
        return INFEASIBLE;
      }
      if (
        bin.usedOpticalPorts > 0 &&
        (board.totalOpticalPorts === null || board.totalOpticalPorts < bin.usedOpticalPorts)
      ) {
        return INFEASIBLE;
      }
      let fibersSaved = 0;
      let stepsSaved = 0;
      let cellsSaved = 0;
      for (const bundle of bin.assignedBundles) {
        if (bundle.sourceBoards.size === 1 && bundle.sourceBoards.has(board.boardId)) {
          fibersSaved += bundle.opticalPortsNeeded;
          stepsSaved += 1;
          cellsSaved += bundle.totalCarriers;
        } else if (bundle.sourceBoards.has(board.boardId)) {
          fibersSaved += bundle.trunks.filter((t) => t.boardId === board.boardId).length;
          cellsSaved += bundle.cells.filter((c) => c.bpKey === board.boardId).length;
        }
      }
      // Minimize negative savings + tiny slot tie-breaker
      return -(fibersSaved * 1000000 + stepsSaved * 10000 + cellsSaved * 100) + board.slotNum;
    });
  });

  // Standard O(k^2 * M) Hungarian algorithm (1-indexed)
  const u = new Array<number>(k + 1).fill(0);
  const v = new Array<number>(M + 1).fill(0);
  const p = new Array<number>(M + 1).fill(0);
  const way = new Array<number>(M + 1).fill(0);

  for (let i = 1; i <= k; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(M + 1).fill(Infinity);
    const used = new Array<boolean>(M + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= M; j++) {
        if (used[j]) continue;
        const cur = costMatrix[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= M; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignedBoardIdx = new Array<number>(k).fill(0);
  for (let j = 1; j <= M; j++) {
    if (p[j] > 0) assignedBoardIdx[p[j] - 1] = j - 1;
  }

  const keptBoards: SdrBoardInfo[] = [];
  const relabeledBins: BoardBinState[] = [];
  for (let i = 0; i < k; i++) {
    const board = activeBoards[assignedBoardIdx[i]];
    if (abstractBins[i].has800mBundleCount > 0 && !board.supports800m) {
      return null;
    }
    if (
      abstractBins[i].usedOpticalPorts > 0 &&
      (board.totalOpticalPorts === null || board.totalOpticalPorts < abstractBins[i].usedOpticalPorts)
    ) {
      return null;
    }
    keptBoards.push(board);
    relabeledBins.push({
      boardId: board.boardId,
      slotLabel: board.slotLabel,
      boardModel: board.boardModel,
      supports800m: board.supports800m,
      totalOpticalPorts: board.totalOpticalPorts,
      usedByRat: new Map(
        Array.from(abstractBins[i].usedByRat.entries()).map(([rk, rv]) => [rk, { ...rv }])
      ),
      usedOpticalPorts: abstractBins[i].usedOpticalPorts,
      qcellBundleCount: abstractBins[i].qcellBundleCount,
      nonQcellBundleCount: abstractBins[i].nonQcellBundleCount,
      has800mBundleCount: abstractBins[i].has800mBundleCount,
      assignedBundles: [...abstractBins[i].assignedBundles],
    });
  }

  return {
    keptBoards,
    bins: relabeledBins,
    cost: computeBinsMoveCost(relabeledBins, keptBoards),
  };
}

/**
 * Finds the minimum-migration-cost packing of all bundles onto k boards chosen from activeBoards.
 * Stage A: Zero-rebalance across candidate k-subsets in admissible LB order (instant optimality for 95%+ NEs).
 * Stage B: Stay-put-first Branch-and-Bound for subsets whose LB can still beat bestCost.
 * Stage C: Large-instance fallback (FFD on highest-port boards + Hungarian physical board relabeling).
 */
function findOptimalKBoardSolution(
  activeBoards: SdrBoardInfo[],
  bundles: MigrationBundle[],
  k: number,
  ratCaps: Map<string, RatCapLimit>
): ReclaimSolution | null {
  const candidates = generateCandidateSubsets(activeBoards, bundles, k)
    .map((keptBoards) => ({
      keptBoards,
      lb: computeSubsetLowerBound(keptBoards, bundles),
    }))
    .sort((a, b) => compareMoveCost(a.lb, b.lb));

  let bestSol: ReclaimSolution | null = null;

  // Stage A: Zero-rebalance pass (all single-board bundles on keptBoards stay untouched!)
  for (const { keptBoards, lb } of candidates) {
    if (bestSol && compareMoveCost(lb, bestSol.cost) >= 0) break;

    const keptIds = new Set(keptBoards.map((b) => b.boardId));
    const fixedBins = makeEmptyBins(keptBoards);
    const fixedBinById = new Map(fixedBins.map((bin) => [bin.boardId, bin]));

    const movableBundles: MigrationBundle[] = [];
    let fixedValid = true;
    for (const bundle of bundles) {
      if (bundle.sourceBoards.size === 1) {
        const onlySrc = Array.from(bundle.sourceBoards)[0];
        if (keptIds.has(onlySrc)) {
          const targetBin = fixedBinById.get(onlySrc)!;
          if (!canPlaceBundle(targetBin, bundle, ratCaps, ALL_CONSTRAINTS)) {
            fixedValid = false;
            break;
          }
          placeBundle(targetBin, bundle);
          continue;
        }
      }
      movableBundles.push(bundle);
    }

    if (!fixedValid) continue;
    const solBins = solvePacking(
      fixedBins,
      movableBundles,
      ratCaps,
      ALL_CONSTRAINTS,
      keptIds
    );
    if (solBins) {
      const cost = computeBinsMoveCost(solBins, keptBoards);
      if (!bestSol || compareMoveCost(cost, bestSol.cost) < 0) {
        bestSol = { keptBoards, bins: solBins, cost };
      }
    }
  }

  // Stage B: Min-cost Branch-and-Bound (allows minimal kept-board rebalance ONLY when strictly cheaper)
  const MAX_STAGE_B_SUBSETS = 12;
  let stageBChecked = 0;
  for (const { keptBoards, lb } of candidates) {
    if (stageBChecked >= MAX_STAGE_B_SUBSETS) break;
    if (bestSol && compareMoveCost(lb, bestSol.cost) >= 0) break;
    stageBChecked++;

    const sol = solveMinCostRebalanceForSubset(
      keptBoards,
      bundles,
      ratCaps,
      bestSol?.cost ?? null
    );
    if (sol && (!bestSol || compareMoveCost(sol.cost, bestSol.cost) < 0)) {
      bestSol = sol;
    }
  }

  // Stage C: Large-N fallback -> abstract FFD packing on highest-port / 800M-capable boards + exact Hungarian physical board matching
  if (!bestSol) {
    const need800m = bundles.some((b) => b.has800m);
    const topPortBoards = [...activeBoards]
      .sort(
        (a, b) =>
          (need800m ? (b.supports800m ? 1 : 0) - (a.supports800m ? 1 : 0) : 0) ||
          (b.totalOpticalPorts ?? -1) - (a.totalOpticalPorts ?? -1) ||
          a.slotNum - b.slotNum
      )
      .slice(0, k);
    const abstractBins = solvePacking(
      makeEmptyBins(topPortBoards),
      bundles,
      ratCaps,
      ALL_CONSTRAINTS
    );
    if (abstractBins) {
      bestSol = relabelBinsToOptimalBoards(abstractBins, activeBoards);
    }
  }

  return bestSol;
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
 * 执行 SDR 物理拔板退旧腾挪核查（基于内存 DuckDB 中的标准化 CDM 表）。
 *
 * 核心业务规则与约束：
 *   0. 在位过滤与断链核实：
 *      - 先剔除 SdrDeviceGroup.运行状态 = 1（实际不在基站上、仅网管存在数据）的板件，仅对在位板件参与计算；
 *      - 对 网元链路状态 = '断链' 的网元，因运行状态保留的是断链前快照，在核查结论与说明中给出「需现场核实」提示。
 *   1. 报表分组粒度（为什么有的网元 1 行、有的网元多行）：
 *      - 按「网元 + 规范化支持能力签名」分组（缺少能力字典的板按「网元 + 型号 + 功能模式」分组）；
 *      - 同网元下同支持能力板件允许跨型号/跨功能模式腾挪（排除一体化 SubRack=5、CFS、FS）；
 *      - 同网元下若存在多种不同支持能力的板件，因不同能力间不能腾挪，故拆分成多行分别评估。
 *   2. 物理光口与倒纤约束：
 *      - 小区迁入哪块保留板，其直连光缆必须同步倒纤至该保留板，并严格校验每块保留板自身型号的光口上限（FS 经背板交换不占基带板光口）。
 *   3. 原子迁移单元约束（并查集 Union-Find）：
 *      - 超级小区所有成员绑定为一个不可拆分的原子单元；
 *      - 挂接在同一根基带板直连光纤上的小区绑定为一个原子单元。
 *   4. 分制式容量、800M 与 Qcell 隔离约束：
 *      - 同时校验 FDD-LTE / NB-IoT 的载波数、单载波带宽与总带宽上限；
 *      - 800M(频段5) 小区仅可迁入 sdr_capacity.是否支持800M='是' 的目标板；
 *      - Qcell(ECellEquipmentFunction.射频单元应用模式=3) 小区不得与非 Qcell 小区混配在同一单板。
 *
 * 产物物化至两张 DuckDB 内存表：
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

  // 1. 读取全部 SDR 基带板（排除 SubRack=5 一体化设备），同时带上「网元链路状态」与单板「运行状态」
  const boardReader = await conn.runAndReadAll(`
    SELECT
      b.ne_id,
      COALESCE(n.meid, b.ne_id) AS meid,
      COALESCE(n.ne_name, b.ne_id) AS ne_name,
      COALESCE(n.ne_link_status, '') AS ne_link_status,
      COALESCE(n.is_ne_disconnected, FALSE) AS is_ne_disconnected,
      b.board_id,
      b.slot_label,
      COALESCE(TRY_CAST(b.slot_no AS INTEGER), 999) AS slot_num,
      b.board_model,
      b.func_mode,
      COALESCE(b.hw_run_status, '') AS hw_run_status,
      COALESCE(b.is_hw_present, TRUE) AS is_hw_present,
      COALESCE(NULLIF(b.cap_summary_label, ''), '未配置能力') AS cap_summary,
      b.has_cap_entry,
      b.cap_match_model,
      COALESCE(b.supports_800m, TRUE) AS supports_800m,
      b.total_optical_ports,
      b.used_optical_ports
    FROM stg_board_cap b
    LEFT JOIN cdm_ne n ON n.ne_id = b.ne_id
    WHERE b.platform = 'SDR' AND NOT COALESCE(b.is_all_in_one, FALSE)
    ORDER BY b.ne_id, b.board_model, b.func_mode, slot_num, b.board_id
  `);
  const boardRawRows = boardReader.getRowObjectsJson() as Record<string, unknown>[];
  if (boardRawRows.length === 0) return [];

  const allRawBoards: SdrBoardInfo[] = boardRawRows.map((r) => ({
    neId: toStr(r.ne_id),
    meid: toStr(r.meid),
    neName: toStr(r.ne_name),
    neLinkStatus: toStr(r.ne_link_status),
    isNeDisconnected: toBool(r.is_ne_disconnected),
    boardId: toStr(r.board_id),
    slotLabel: toStr(r.slot_label),
    slotNum: toNum(r.slot_num, 999),
    boardModel: toStr(r.board_model),
    funcMode: toStr(r.func_mode),
    hwRunStatus: toStr(r.hw_run_status),
    isHwPresent: toBool(r.is_hw_present),
    capSummary: toStr(r.cap_summary),
    hasCapEntry: toBool(r.has_cap_entry),
    capMatchModel: r.cap_match_model === null || r.cap_match_model === undefined ? null : toStr(r.cap_match_model),
    supports800m: toBool(r.supports_800m),
    totalOpticalPorts: toNullableInt(r.total_optical_ports),
    usedOpticalPorts: toNum(r.used_optical_ports, 0),
  }));

  // 1.1 剔除实际不在基站上的板件（运行状态 = 1 -> isHwPresent = false）
  //     仅保留实际在位板件（运行状态 = 0 或旧表未提供运行状态）参与退旧计算；
  //     被剔除的不在位板件按网元汇总记录，便于在同网元核查说明中给出透明提示。
  const allBoards: SdrBoardInfo[] = [];
  const excludedAbsentByNe = new Map<string, SdrBoardInfo[]>();
  for (const b of allRawBoards) {
    if (!b.isHwPresent) {
      const list = excludedAbsentByNe.get(b.neId) ?? [];
      list.push(b);
      excludedAbsentByNe.set(b.neId, list);
      continue;
    }
    allBoards.push(b);
  }
  if (allBoards.length === 0) return [];

  // 2. Load SDR per-RAT capacity rules keyed by (model_name, func_mode)
  const capReader = await conn.runAndReadAll(`
    SELECT model_name, func_mode, tech_group, max_carriers, max_per_bw_m, max_total_bw_m
    FROM stg_capacity_rat
    WHERE platform = 'SDR'
  `);
  const capByModelMode = new Map<string, Map<string, RatCapLimit>>();
  for (const r of capReader.getRowObjectsJson() as Record<string, unknown>[]) {
    const model = toStr(r.model_name);
    const mode = toStr(r.func_mode);
    const rat = toStr(r.tech_group);
    if (!mode || !rat) continue;
    const key = `${model}||${mode}`;
    let m = capByModelMode.get(key);
    if (!m) {
      m = new Map();
      capByModelMode.set(key, m);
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
      c.freq_band,
      c.rf_app_mode,
      COALESCE(cr.via_fs, FALSE) AS via_fs,
      COALESCE(cr.via_cfs, FALSE) AS via_cfs
    FROM cdm_cell c
    LEFT JOIN stg_carrier_resolved cr ON cr.ne_id = c.ne_id AND cr.cell_uid = c.cell_uid
    WHERE c.platform = 'SDR' AND c.bp_key <> ''
  `);
  const cellsByNe = new Map<string, SdrCellInfo[]>();
  for (const r of cellReader.getRowObjectsJson() as Record<string, unknown>[]) {
    const techGroup = toStr(r.tech_group);
    const freqBandNorm = normIdStr(r.freq_band);
    const rfAppMode = toStr(r.rf_app_mode);
    const item: SdrCellInfo = {
      neId: toStr(r.ne_id),
      cellUid: toStr(r.cell_uid),
      cellName: toStr(r.cell_name),
      tech: toStr(r.tech),
      techGroup,
      bwM: toNum(r.bw_m, 0),
      bpKey: toStr(r.bp_key),
      superCellId: toStr(r.super_cell_id) || null,
      // EUtranCellFDD.频段指示 = 5 -> 800M 小区
      is800m: techGroup === 'FDL' && freqBandNorm === '5',
      // EUtranCellFDD 引用 ECellEquipmentFunction.射频单元应用模式 = 3 ('射频合并') -> Qcell 小区
      isQcell: techGroup === 'FDL' && (rfAppMode === '射频合并' || normIdStr(rfAppMode) === '3'),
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

  // 4. 加载直接插在“在位 SDR 基带板”上的物理光纤主干（同样排除一体化设备与运行状态=1不在位板件）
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
     AND COALESCE(b.is_hw_present, TRUE)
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

  // 5. 按「网元 + 规范化支持能力签名」将已剔除不在位板件后的在位 SDR 基带板分组：
  //    - 同一网元下支持能力完全相同的板件合并为一组（汇总表输出 1 行），允许跨型号/跨功能模式互相腾挪；
  //    - 同一网元下存在多种不同支持能力的板件时，拆分为多个独立分组（汇总表输出多行）；
  //    - 缺失能力字典的板件按「网元 + 型号 + 功能模式」独立分组，便于提示补齐 sdr_capacity 字典。
  const boardGroups = new Map<string, SdrBoardInfo[]>();
  for (const b of allBoards) {
    const capLookupKey = b.capMatchModel !== null ? `${b.capMatchModel}||${b.funcMode}` : '';
    const bRatCaps = capLookupKey ? capByModelMode.get(capLookupKey) : undefined;
    const gk =
      b.hasCapEntry && bRatCaps && bRatCaps.size > 0
        ? `${b.neId}||CAP||${buildCanonicalCapKey(bRatCaps)}`
        : `${b.neId}||NOCAP||${b.boardModel}||${b.funcMode}`;
    const list = boardGroups.get(gk) ?? [];
    list.push(b);
    boardGroups.set(gk, list);
  }

  const summaryRows: SummaryRow[] = [];
  const planRows: PlanRow[] = [];

  for (const boards of boardGroups.values()) {
    const first = boards[0];
    const neId = first.neId;
    const neLinkStatusDisplay = first.neLinkStatus || '—';
    const isNeDisconnected = first.isNeDisconnected;
    // 汇总该网元中被剔除的不在位板件（运行状态=1），用于在核查说明中给出透明提示
    const excludedAbsentBoards = excludedAbsentByNe.get(neId) ?? [];
    const excludedAbsentNote =
      excludedAbsentBoards.length > 0
        ? `；已剔除 ${excludedAbsentBoards.length} 块运行状态=1(不在基站)板件: ${excludedAbsentBoards
            .map((b) => `${b.slotLabel}(${b.boardId},${b.boardModel})`)
            .join(', ')}`
        : '';
    // 断链网元的运行状态保留的是断链前历史值，需在核查结论与说明中显式提示现场核实
    const disconnectedPrefix = isNeDisconnected
      ? '【网元断链·需现场核实：运行状态为断链前值，请现场核实单板实际在位情况】'
      : '';
    const decorateVerdict = (baseVerdict: string): string =>
      isNeDisconnected ? `${baseVerdict}（网元断链·需现场核实）` : baseVerdict;

    const boardIdSet = new Set(boards.map((b) => b.boardId));
    const boardById = new Map(boards.map((b) => [b.boardId, b]));
    const capLookupKey =
      first.capMatchModel !== null ? `${first.capMatchModel}||${first.funcMode}` : '';
    const ratCaps = (capLookupKey ? capByModelMode.get(capLookupKey) : undefined) ?? new Map<string, RatCapLimit>();
    const modelMeta = formatGroupModels(boards);
    const groupModelText = modelMeta.text;
    const isMixedModels = modelMeta.isMixed;
    const groupFuncModeText = formatGroupFuncModes(boards);
    const portSpec = formatGroupPortSpec(boards);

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

    const hasAnyNo800m = boards.some((b) => !b.supports800m);
    const boardLoadDetail = boards
      .map((b) => {
        const bCells = cellsByBoard.get(b.boardId) ?? [];
        const bTrunks = trunksByNeBoard.get(`${neId}||${b.boardId}`) ?? [];
        const portTxt =
          b.totalOpticalPorts !== null ? `${bTrunks.length}/${b.totalOpticalPorts}口` : `${bTrunks.length}口`;
        const tags: string[] = [];
        if (hasAnyNo800m && !b.supports800m) tags.push('不支持800M');
        if (bCells.some((c) => c.isQcell)) tags.push('Qcell');
        if (bCells.some((c) => c.is800m)) tags.push('含800M');
        const tagStr = tags.length > 0 ? `,${tags.join('/')}` : '';
        const prefix = isMixedModels ? `${b.slotLabel}[${b.boardModel}]` : b.slotLabel;
        return `${prefix}(${bCells.length}载,${portTxt}${tagStr})`;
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

    // 缺少能力字典时无法进行算力压缩计算，但仍输出空板统计、断链核实提示与已剔除不在位板提示
    if (!first.hasCapEntry) {
      const baseVerdict = idleBoards.length > 0 ? '已有空板(缺少能力字典)' : '缺少能力字典';
      summaryRows.push({
        _ne_id: neId,
        neId: first.meid,
        neName: first.neName,
        neLinkStatus: neLinkStatusDisplay,
        boardModel: groupModelText,
        funcMode: groupFuncModeText,
        capSummary: first.capSummary,
        portSpec,
        totalBoards: boards.length,
        existingIdleBoards: idleBoards.length,
        reclaimableActiveBoards: 0,
        totalReclaimableBoards: idleBoards.length,
        minRetainedBoards: activeBoards.length,
        verdict: decorateVerdict(baseVerdict),
        boardLoadDetail,
        keptBoardsText: activeBoards.map((b) => formatBoardTag(b, isMixedModels)).join(', ') || '—',
        reclaimBoardsText: idleBoards.map((b) => `${formatBoardTag(b, isMixedModels)}[空板]`).join(', ') || '—',
        totalMigrationSteps: 0,
        totalFiberMoves: 0,
        note: `${disconnectedPrefix}请在 sdr_capacity 字典中配置该单板型号与功能模式的支持能力${excludedAbsentNote}`,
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
        has800m: bCells.some((c) => c.is800m),
        hasQcell: bCells.some((c) => c.isQcell),
        hasNonQcell: bCells.some((c) => !c.isQcell),
        viaFsOnly: bCells.length > 0 && bTrunks.length === 0 && bCells.every((c) => c.viaFs),
        viaCfs: bCells.some((c) => c.viaCfs),
      });
    }

    // Sort active boards by slotNum ascending for deterministic candidate generation
    const orderedActive = [...activeBoards].sort(
      (a, b) => a.slotNum - b.slotNum || a.boardId.localeCompare(b.boardId)
    );

    const M = orderedActive.length;
    let bestK = M;
    let bestSolution: ReclaimSolution | null = null;

    if (M >= 2) {
      // Find smallest K < M that can pack all bundles, and globally minimize migration steps & fiber moves for that K
      for (let k = 1; k < M; k++) {
        const sol = findOptimalKBoardSolution(
          orderedActive,
          bundles,
          k,
          ratCaps
        );
        if (sol) {
          bestK = k;
          bestSolution = sol;
          break;
        }
      }
    }

    // Diagnostic check if no active board could be reclaimed: pinpoint blocking constraint (ports / 800M / Qcell)
    let blockedByPorts = false;
    let missingPortDict = false;
    let blockedBy800m = false;
    let blockedByQcell = false;
    let blockedByCombined = false;
    if (M >= 2 && bestK === M) {
      const diagBoards = [...orderedActive]
        .sort(
          (a, b) =>
            (b.supports800m ? 1 : 0) - (a.supports800m ? 1 : 0) ||
            (b.totalOpticalPorts ?? -1) - (a.totalOpticalPorts ?? -1) ||
            a.slotNum - b.slotNum
        )
        .slice(0, M - 1);

      const noPortSol = solvePacking(makeEmptyBins(diagBoards), bundles, ratCaps, {
        checkPorts: false,
        check800m: true,
        checkQcell: true,
      });
      if (noPortSol) {
        if (orderedActive.some((b) => b.totalOpticalPorts === null)) {
          missingPortDict = true;
        } else {
          blockedByPorts = true;
        }
      } else {
        const no800mSol = solvePacking(makeEmptyBins(diagBoards), bundles, ratCaps, {
          checkPorts: true,
          check800m: false,
          checkQcell: true,
        });
        if (no800mSol) {
          blockedBy800m = true;
        } else {
          const noQcellSol = solvePacking(makeEmptyBins(diagBoards), bundles, ratCaps, {
            checkPorts: true,
            check800m: true,
            checkQcell: false,
          });
          if (noQcellSol) {
            blockedByQcell = true;
          } else {
            const capOnlySol = solvePacking(makeEmptyBins(diagBoards), bundles, ratCaps, {
              checkPorts: false,
              check800m: false,
              checkQcell: false,
            });
            if (capOnlySol) blockedByCombined = true;
          }
        }
      }
    }

    const reclaimableActive = M - bestK;
    const totalReclaimable = idleBoards.length + reclaimableActive;
    const keptBoards = bestSolution
      ? [...bestSolution.keptBoards].sort((a, b) => a.slotNum - b.slotNum)
      : orderedActive;
    const keptIdSet = new Set(keptBoards.map((b) => b.boardId));
    const reclaimedActiveBoards = orderedActive.filter((b) => !keptIdSet.has(b.boardId));
    const usedRebalance = (bestSolution?.cost.rebalanceSteps ?? 0) > 0;

    // Emit ordered detailed migration plan rows (prerequisite kept->kept rebalance steps FIRST, then reclaimed->kept steps)
    let totalFiberMoves = 0;
    let totalMigrationSteps = 0;
    if (bestSolution && reclaimableActive > 0) {
      interface PendingPlan {
        isRebalance: boolean;
        srcSlotMin: number;
        dstSlot: number;
        srcLabels: string;
        dstLabel: string;
        bundleType: string;
        cellList: string;
        carrierBwSummary: string;
        cablesText: string;
        fiberMoveCount: number;
        moveMode: string;
      }

      const pendingPlans: PendingPlan[] = [];
      for (const bin of bestSolution.bins) {
        const dstInfo = boardById.get(bin.boardId);
        const dstSlot = dstInfo?.slotNum ?? 999;

        for (const bundle of bin.assignedBundles) {
          // Only record bundles that actually change board
          if (bundle.sourceBoards.size === 1 && bundle.sourceBoards.has(bin.boardId)) continue;

          const movedTrunks = bundle.trunks.filter((t) => t.boardId !== bin.boardId);
          const fiberCount = movedTrunks.length;
          const isRebalance =
            bundle.sourceBoards.size === 1 &&
            keptIdSet.has(Array.from(bundle.sourceBoards)[0]);

          const srcBoardIds = Array.from(bundle.sourceBoards).filter((bid) => bid !== bin.boardId);
          const effectiveSrcIds = srcBoardIds.length > 0 ? srcBoardIds : Array.from(bundle.sourceBoards);
          const srcSlotMin = Math.min(
            ...effectiveSrcIds.map((bid) => boardById.get(bid)?.slotNum ?? 999)
          );
          const srcLabels = effectiveSrcIds
            .map((bid) => {
              const info = boardById.get(bid);
              const tag = keptIdSet.has(bid) ? '[保留板腾让]' : '';
              return info ? `${formatBoardTag(info, isMixedModels)}${tag}` : `${bid}${tag}`;
            })
            .join(' + ');
          const dstLabel = dstInfo
            ? formatBoardTag(dstInfo, isMixedModels)
            : `${bin.slotLabel}(${bin.boardId})`;

          let bundleType = '普通小区';
          if (bundle.cells.length === 0) bundleType = '无小区光纤';
          else if (bundle.hasSuperCell && bundle.viaFsOnly) bundleType = '超级小区(经FS免倒纤)';
          else if (bundle.hasSuperCell) bundleType = '超级小区(整组迁移)';
          else if (bundle.viaFsOnly) bundleType = '经FS小区(免倒纤)';
          else if (bundle.viaCfs) bundleType = '经CFS桥接小区';

          const attrTags: string[] = [];
          if (bundle.hasQcell) attrTags.push('Qcell');
          if (bundle.has800m) attrTags.push('800M');
          if (attrTags.length > 0 && bundle.cells.length > 0) {
            bundleType = `${bundleType}[${attrTags.join('/')}]`;
          }

          let moveMode = '倒纤+改基带引用';
          if (bundle.cells.length === 0) {
            moveMode = '仅倒纤(无小区)';
          } else if (fiberCount === 0) {
            moveMode = '纯软调改基带引用(FS)';
          } else if (bundle.viaCfs) {
            moveMode = '改CFS上联纤+改基带引用';
          }
          if (isRebalance) {
            moveMode = `[先腾让] ${moveMode}`;
          }

          totalFiberMoves += fiberCount;
          totalMigrationSteps += 1;

          pendingPlans.push({
            isRebalance,
            srcSlotMin,
            dstSlot,
            srcLabels,
            dstLabel,
            bundleType,
            cellList:
              bundle.cells.length > 0
                ? bundle.cells.map((c) => `${c.cellName}(${c.tech})`).join('; ')
                : '—',
            carrierBwSummary: formatDemandSummary(bundle.demandByRat),
            cablesText:
              movedTrunks.length > 0
                ? movedTrunks.map((t) => `${t.cableId}[${t.portLabel}→${t.targetNode}]`).join('; ')
                : '无需倒纤',
            fiberMoveCount: fiberCount,
            moveMode,
          });
        }
      }

      // Order execution steps: prerequisite rebalance moves first, then drain reclaimed boards cleanly
      pendingPlans.sort(
        (a, b) =>
          (a.isRebalance === b.isRebalance ? 0 : a.isRebalance ? -1 : 1) ||
          a.srcSlotMin - b.srcSlotMin ||
          a.dstSlot - b.dstSlot ||
          a.fiberMoveCount - b.fiberMoveCount
      );

      pendingPlans.forEach((p, idx) => {
        planRows.push({
          _ne_id: neId,
          neId: first.meid,
          neName: first.neName,
          neLinkStatus: isNeDisconnected ? '断链(需现场核实)' : neLinkStatusDisplay,
          boardModel: groupModelText,
          stepOrder: idx + 1,
          srcBoard: p.srcLabels,
          dstBoard: p.dstLabel,
          bundleType: p.bundleType,
          cellList: p.cellList,
          carrierBwSummary: p.carrierBwSummary,
          cablesText: p.cablesText,
          fiberMoveCount: p.fiberMoveCount,
          moveMode: p.moveMode,
        });
      });
    }

    let verdict = '无腾挪空间';
    let note = '';
    if (reclaimableActive > 0) {
      if (totalFiberMoves === 0) {
        verdict = '可腾挪退板(纯软调/FS)';
        note = `共 ${totalMigrationSteps} 步纯软调即可腾空 ${reclaimableActive} 块板（经 FS 板跨板引用，无需倒纤）`;
      } else {
        verdict = '可腾挪退板(需倒纤)';
        note = `最优方案仅需 ${totalMigrationSteps} 步迁转、倒纤 ${totalFiberMoves} 根即可拔出 ${reclaimableActive} 块板${usedRebalance ? '（含保留板先腾让步骤）' : '（保留板零扰动）'}`;
      }
      if (idleBoards.length > 0) {
        note += `；另已有 ${idleBoards.length} 块空板可直接拔出`;
      }
    } else if (idleBoards.length > 0) {
      verdict = '已有空板可直接拔出';
      note = `当前已有 ${idleBoards.length} 块 0 载波 0 光纤空板可直接利旧拔出`;
    } else if (missingPortDict) {
      verdict = '缺少光口数字典';
      note = '算力理论上可收敛，但 sdr_equip_type 未配置部分型号光口数，无法校验倒纤约束';
    } else if (blockedByPorts) {
      verdict = '算力可合但光口不足';
      note = `基带算力可收敛至 ${M - 1} 块板，但受同板倒纤光口上限(${portSpec})限制无法拔板`;
    } else if (blockedBy800m) {
      verdict = '受800M支持限制无法退板';
      note = `基带算力与光口可收敛至 ${M - 1} 块板，但 800M(频段5)小区仅能迁至支持800M的板件`;
    } else if (blockedByQcell) {
      verdict = '受Qcell不混配限制无法退板';
      note = `基带算力与光口可收敛至 ${M - 1} 块板，但 Qcell(应用模式=3)小区不能与非Qcell小区混配在同一单板`;
    } else if (blockedByCombined) {
      verdict = '受光口/800M/Qcell综合约束无法退板';
      note = `基带算力可收敛至 ${M - 1} 块板，但受光口上限、800M支持或Qcell隔离联合约束限制无法拔板`;
    } else if (M <= 1) {
      verdict = '单板无腾挪空间';
      note = '同支持能力仅 1 块在用基带板';
    } else {
      note = '各板制式载波或超级小区整体约束下已无法进一步压缩板数';
    }

    const reclaimBoardParts = [
      ...idleBoards.map((b) => `${formatBoardTag(b, isMixedModels)}[空板]`),
      ...reclaimedActiveBoards.map((b) => formatBoardTag(b, isMixedModels)),
    ];

    summaryRows.push({
      _ne_id: neId,
      neId: first.meid,
      neName: first.neName,
      neLinkStatus: neLinkStatusDisplay,
      boardModel: groupModelText,
      funcMode: groupFuncModeText,
      capSummary: first.capSummary,
      portSpec,
      totalBoards: boards.length,
      existingIdleBoards: idleBoards.length,
      reclaimableActiveBoards: reclaimableActive,
      totalReclaimableBoards: totalReclaimable,
      minRetainedBoards: bestK,
      verdict: decorateVerdict(verdict),
      boardLoadDetail,
      keptBoardsText: keptBoards.map((b) => formatBoardTag(b, isMixedModels)).join(', ') || '—',
      reclaimBoardsText: reclaimBoardParts.join(', ') || '—',
      totalMigrationSteps,
      totalFiberMoves,
      note: `${disconnectedPrefix}${note}${excludedAbsentNote}`,
    });
  }

  // Sort summary: reclaimable groups first (and within same reclaimable count, fewest fiber moves & steps first), then by NE ID
  summaryRows.sort(
    (a, b) =>
      b.totalReclaimableBoards - a.totalReclaimableBoards ||
      b.reclaimableActiveBoards - a.reclaimableActiveBoards ||
      a.totalFiberMoves - b.totalFiberMoves ||
      a.totalMigrationSteps - b.totalMigrationSteps ||
      a._ne_id.localeCompare(b._ne_id, 'zh-CN', { numeric: true })
  );

  // 6. 物化汇总报表 __view_sdr_board_reclaim_summary（「SDR 板件退旧腾挪核查」）
  await conn.run(`
    CREATE OR REPLACE TABLE __view_sdr_board_reclaim_summary (
      "_ne_id" VARCHAR,
      "网元ID" VARCHAR,
      "网元名称" VARCHAR,
      "网元链路状态" VARCHAR,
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
      "迁移步骤数" INTEGER,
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
      sumAppender.appendVarchar(r.neLinkStatus);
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
      sumAppender.appendInteger(r.totalMigrationSteps);
      sumAppender.appendInteger(r.totalFiberMoves);
      sumAppender.appendVarchar(r.note);
      sumAppender.endRow();
    }
    sumAppender.flushSync();
  } finally {
    sumAppender.closeSync();
  }

  // 7. 物化迁移明细表 __view_sdr_board_reclaim_plan（「SDR 板件退旧迁移明细」）
  await conn.run(`
    CREATE OR REPLACE TABLE __view_sdr_board_reclaim_plan (
      "_ne_id" VARCHAR,
      "网元ID" VARCHAR,
      "网元名称" VARCHAR,
      "网元链路状态" VARCHAR,
      "基带板型号" VARCHAR,
      "执行顺序" INTEGER,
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
      planAppender.appendVarchar(r.neLinkStatus);
      planAppender.appendVarchar(r.boardModel);
      planAppender.appendInteger(r.stepOrder);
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
      '网元链路状态',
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
      '迁移步骤数',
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
      '网元链路状态',
      '基带板型号',
      '执行顺序',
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

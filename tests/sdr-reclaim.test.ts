import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';

function writeWorkbook(filePath: string, sheets: Record<string, (string | number)[][]>): void {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  XLSX.writeFile(wb, filePath);
}

async function run(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsi-sdr-reclaim-test-'));
  const packDir = path.resolve(process.cwd(), 'rules', 'itbbu_sdr_inspection');
  const engine = new InMemoryDuckDBEngine();

  try {
    console.log('[reclaim-test] 1. Generating 6 SDR physical board reclaim + CFS/FS test NEs...');

    const sdrPath = path.join(tmpDir, 'sdr_reclaim_cases.xlsx');
    writeWorkbook(sdrPath, {
      index: [
        ['索引', 'MOC路径'],
        ['ManagedElement', '/ManagedElement'],
        ['SubRack', '/ManagedElement/Equipment/Rack/SubRack'],
        ['SdrDeviceGroup', '/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit/SdrDeviceGroup'],
        ['FiberCable', '/ManagedElement/Equipment/FiberCable'],
        ['ECellEquipmentFunction', '/ManagedElement/ENBFunctionFDD/ECellEquipmentFunction'],
        ['EUtranCellFDD', '/ManagedElement/ENBFunctionFDD/EUtranCellFDD'],
      ],
      ManagedElement: [
        ['子网', '网元ID', '网元名称', '网元类型', '网元链路状态'],
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', '正常'],
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', '正常'],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', '正常'],
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', '正常'],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', '正常'],
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', '正常'],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', '正常'],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', '正常'],
        ['30', '5009', '场景9_同成本优先免重平衡', 'SDR', '正常'],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', '正常'],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', '正常'],
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', '正常'],
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', '正常'],
        ['30', '5014', '场景14_受800M支持限制无法退板', 'SDR', '正常'],
        ['30', '5015', '场景15_Qcell与非Qcell禁止混配', 'SDR', '正常'],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', '正常'],
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', '正常'],
        ['30', '5018', '场景18_断链网元给出需现场核实提示', 'SDR', '断链'],
      ],
      SubRack: [
        ['子网', '网元ID', '网元名称', '网元类型', 'LDN', '子架类型', '子架描述信息'],
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', 'Equipment=1,Rack=9,SubRack=1', '5', '一体化子架'],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5009', '场景9_同成本优先免重平衡', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5014', '场景14_受800M支持限制无法退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5015', '场景15_Qcell与非Qcell禁止混配', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
        ['30', '5018', '场景18_断链网元给出需现场核实提示', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'BBU机框'],
      ],
      SdrDeviceGroup: [
        ['子网', '网元ID', '网元名称', '网元类型', 'LDN', '单板产品信息_产品名称', '单板功能模式', '运行状态'],
        // NE 5001: 2x BPN0 (3x20M, 6 ports), Slot 6 (2 cells, 2 fibers) + Slot 7 (1 cell, 1 fiber) -> reclaim 1!
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5001', '场景1_标准可倒纤退板', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5002: 2x BPN_2PORT (3x20M, ONLY 2 ports!), Slot 6 has 2 fibers, Slot 7 has 1 fiber -> blocked by optical ports!
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_2PORT', 'M_FDL3'],
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_2PORT', 'M_FDL3'],
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5002', '场景2_算力可合但光口不足', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5003: 2x BPN_2PORT (3x20M, 2 ports), Slot 6 has 2 direct fibers (ports FULL!), Slot 7 has 1 cell hanging off FS (Slot 5) -> FS needs 0 ports => reclaim 1 with 0 fiber moves!
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=5,PlugInUnit=1,SdrDeviceGroup=1', 'FS', ''],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_2PORT', 'M_FDL3'],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_2PORT', 'M_FDL3'],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5003', '场景3_经FS纯软调退板', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5004: CFS (Slot 4, 12 ports: 7->1, 8->2) bridging BPN0 Slot 6 (OPT1->OPT7->RRU51) & BPN0 Slot 7 (OPT2->OPT8->RRU52)
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'CFS', ''],
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5004', '场景4_经CFS端口映射退板', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5005: 3x BPN0 (3x20M, 6 ports), each hosting a 2-carrier SuperCell -> total 6 carriers (2*3), BUT 3 atomic size-2 supercells CANNOT fit in 2 size-3 boards!
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5005', '场景5_超级小区不可拆散', 'SDR', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5006: 1 active BPN0 + 1 completely idle BPN0 + 1 SubRack=5 all-in-one (excluded)
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', 'Equipment=1,Rack=9,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'BS8912', 'M_FDL3'],
        ['30', '5006', '场景6_已有空板与一体化排除', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5007: Slot 6 has 2 cells via FS (0 direct fibers!), Slot 7 has 1 cell on 1 direct fiber -> must keep Slot 7 & reclaim Slot 6 (0 fiber moves!)
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=5,PlugInUnit=1,SdrDeviceGroup=1', 'FS', ''],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5007', '场景7_FS纯软调优先于倒纤', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5008: 3x BPN0 (cap=3): Slot 2=[1,1], Slot 3=[SC2], Slot 4=[SC2] -> optimal keeps [Slot 3, Slot 4] & splits Slot 2 (2 steps, 2 fibers, 0 rebalance!)
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5008', '场景8_最优保留子集免重平衡', 'SDR', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5009: 3x BPN0 (M_FDL4, cap=4): Slot 2=[SC2,1], Slot 3=[SC2,1], Slot 4=[SC2] -> unavoidable rebalance, B&B optimal = 2 steps, 3 fibers (Step 1: [先腾让] 1, Step 2: SC2)!
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL4'],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL4'],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL4'],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=57,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5009', '场景9_必重平衡最小步数与顺序', 'SDR', 'Equipment=1,Rack=58,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5010: 3x BPN0 (M_FDL4, cap=4): Slot 2 has 2 cells (2 free), Slot 3 has 2 cells (2 free), Slot 4 has 2 standalone cells [1,1] -> consolidate BOTH moves onto 1 single target board!
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL4'],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL4'],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL4'],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5010', '场景10_目标板集中合并迁入', 'SDR', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5011: 3x BPN0 (M_FDL5, cap=5): Slot 2=[SC3,1], Slot 3=[SC3,1], Slot 4=[SC2] -> zero-rebalance costs 4 fibers, Stage B min-cost B&B finds 3 fibers / 2 steps with [先腾让] first!
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL5'],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL5'],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL5'],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=57,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=58,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=59,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5011', '场景11_最小成本重平衡与顺序', 'SDR', 'Equipment=1,Rack=60,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5012: Different board models & different funcModes with SAME support capability (FDL_3_20;NB_3_0.18):
        //   Slot 6 = BPN_2PORT (M_ALT_FDL3, ONLY 2 ports, hosts 2 cells/2 fibers)
        //   Slot 7 = BPN0 (M_FDL3, 6 ports, hosts 1 cell/1 fiber)
        //   -> Must merge into 1 same-capability group, keep BPN0 (6 ports >= 3) & reclaim BPN_2PORT (2 ports < 3)!
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_2PORT', 'M_ALT_FDL3'],
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5012', '场景12_跨型号同能力且异构光口退板', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5013: Slot 6 = BPN_NO800 (是否支持800M=否, 2x Band-3 cells), Slot 7 = BPN0 (是否支持800M=是, 1x Band-5 800M cell)
        //   -> 800M cell CANNOT move to Slot 6; must keep Slot 7 (BPN0) & migrate Slot 6's 2 Band-3 cells onto Slot 7!
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_NO800', 'M_FDL3_NO800'],
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5013', '场景13_800M小区强制保留支持800M板', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5014: 2x BPN_NO800 (是否支持800M=否), Slot 6 has 1x Band-5 (800M), Slot 7 has 1x Band-3 -> blocked strictly by 800M support!
        ['30', '5014', '场景14_受800M支持限制无法退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_NO800', 'M_FDL3_NO800'],
        ['30', '5014', '场景14_受800M支持限制无法退板', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN_NO800', 'M_FDL3_NO800'],
        ['30', '5014', '场景14_受800M支持限制无法退板', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5014', '场景14_受800M支持限制无法退板', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5015: 2x BPN0, Slot 6 has 1x Qcell (射频单元应用模式=3), Slot 7 has 1x Normal (0) -> blocked strictly by Qcell non-mixing!
        ['30', '5015', '场景15_Qcell与非Qcell禁止混配', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5015', '场景15_Qcell与非Qcell禁止混配', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5015', '场景15_Qcell与非Qcell禁止混配', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5015', '场景15_Qcell与非Qcell禁止混配', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5016: 3x BPN0: Slot 2=1 Qcell(3), Slot 3=1 Qcell(3), Slot 4=1 Normal(0) -> cannot pack to 1 board, MUST pack to 2 boards (merging Qcell+Qcell)!
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3'],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],
        ['30', '5016', '场景16_Qcell与Qcell可合并且与普通板隔离', 'SDR', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', ''],

        // NE 5017: 3 BPN0 in EMS: Slot 6 (运行状态=0, 1 cell), Slot 7 (运行状态=0, 1 cell), Slot 8 (运行状态=1 不在基站, 0 cells)
        //   -> Slot 8 must be excluded BEFORE calculation! Only 2 in-place boards counted -> 0 existingIdleBoards, 1 reclaimableActive, 1 totalReclaimable!
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3', '0'],
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3', '0'],
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=8,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3', '1'],
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', '', '0'],
        ['30', '5017', '场景17_运行状态1不在位板件剔除', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', '', '0'],

        // NE 5018: Disconnected NE (网元链路状态=断链), 2 BPN0 (运行状态=0, pre-disconnect snapshot) -> must warn 需现场核实!
        ['30', '5018', '场景18_断链网元给出需现场核实提示', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3', '0'],
        ['30', '5018', '场景18_断链网元给出需现场核实提示', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'M_FDL3', '0'],
        ['30', '5018', '场景18_断链网元给出需现场核实提示', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', '', '0'],
        ['30', '5018', '场景18_断链网元给出需现场核实提示', 'SDR', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'RRU8862', '', '0'],
      ],
      FiberCable: [
        ['子网', '网元ID', '网元名称', '网元类型', 'LDN', '拓扑结构中的上级光口', '拓扑结构中的下级光口'],
        // NE 5001
        ['30', '5001', '场景1', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5001', '场景1', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5001', '场景1', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5002
        ['30', '5002', '场景2', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5002', '场景2', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5002', '场景2', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5003: RRU51/52 on Slot 6 (2/2 ports full); RRU53 on FS Slot 5 OPT1!
        ['30', '5003', '场景3', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5003', '场景3', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5003', '场景3', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=5,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5004: Slot 6 -> CFS OPT1, CFS OPT7 -> RRU51; Slot 7 -> CFS OPT2, CFS OPT8 -> RRU52
        ['30', '5004', '场景4', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5004', '场景4', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=7', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5004', '场景4', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2'],
        ['30', '5004', '场景4', 'SDR', 'Equipment=1,FiberCable=4', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=8', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5005: 2 fibers per board on Slot 2, 3, 4
        ['30', '5005', '场景5', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5005', '场景5', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5005', '场景5', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5005', '场景5', 'SDR', 'Equipment=1,FiberCable=4', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5005', '场景5', 'SDR', 'Equipment=1,FiberCable=5', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5005', '场景5', 'SDR', 'Equipment=1,FiberCable=6', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5006: only Slot 6 has a fiber; Slot 7 is completely idle
        ['30', '5006', '场景6', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5007: RRU51/52 on FS Slot 5 (ref Slot 6); RRU53 direct on Slot 7
        ['30', '5007', '场景7', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=5,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5007', '场景7', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=5,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5007', '场景7', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5008: 2 fibers per board on Slot 2, 3, 4
        ['30', '5008', '场景8', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5008', '场景8', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5008', '场景8', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5008', '场景8', 'SDR', 'Equipment=1,FiberCable=4', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5008', '场景8', 'SDR', 'Equipment=1,FiberCable=5', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5008', '场景8', 'SDR', 'Equipment=1,FiberCable=6', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5009: Slot 2 (3 fibers), Slot 3 (3 fibers), Slot 4 (2 fibers)
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=3', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=4', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=5', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=6', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=3', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=7', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=57,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5009', '场景9', 'SDR', 'Equipment=1,FiberCable=8', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=58,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5010: Slot 2 (2 fibers), Slot 3 (2 fibers), Slot 4 (2 fibers)
        ['30', '5010', '场景10', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5010', '场景10', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5010', '场景10', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5010', '场景10', 'SDR', 'Equipment=1,FiberCable=4', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5010', '场景10', 'SDR', 'Equipment=1,FiberCable=5', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5010', '场景10', 'SDR', 'Equipment=1,FiberCable=6', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5011: Slot 2 (4 fibers), Slot 3 (4 fibers), Slot 4 (2 fibers)
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=3', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=4', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=4', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=5', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=6', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=7', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=3', 'Equipment=1,Rack=57,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=8', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=4', 'Equipment=1,Rack=58,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=9', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=59,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5011', '场景11', 'SDR', 'Equipment=1,FiberCable=10', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=60,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5012: Slot 6 (2 fibers) + Slot 7 (1 fiber)
        ['30', '5012', '场景12', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5012', '场景12', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5012', '场景12', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5013
        ['30', '5013', '场景13', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5013', '场景13', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=2', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5013', '场景13', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5014
        ['30', '5014', '场景14', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5014', '场景14', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5015
        ['30', '5015', '场景15', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5015', '场景15', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5016
        ['30', '5016', '场景16', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5016', '场景16', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5016', '场景16', 'SDR', 'Equipment=1,FiberCable=3', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5017
        ['30', '5017', '场景17', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5017', '场景17', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        // NE 5018
        ['30', '5018', '场景18', 'SDR', 'Equipment=1,FiberCable=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
        ['30', '5018', '场景18', 'SDR', 'Equipment=1,FiberCable=2', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1'],
      ],
      ECellEquipmentFunction: [
        ['子网', '网元ID', '网元类型', 'LDN', '对象标识', '射频单元应用模式', '使用的RRU', '关联的基带设备'],
        // NE 5001
        ['30', '5001', 'SDR', 'ENBFunctionFDD=1,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5001', 'SDR', 'ENBFunctionFDD=1,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5001', 'SDR', 'ENBFunctionFDD=1,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5002
        ['30', '5002', 'SDR', 'ENBFunctionFDD=2,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5002', 'SDR', 'ENBFunctionFDD=2,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5002', 'SDR', 'ENBFunctionFDD=2,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5003 (RRU53 hangs off FS Slot 5, references Slot 7!)
        ['30', '5003', 'SDR', 'ENBFunctionFDD=3,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5003', 'SDR', 'ENBFunctionFDD=3,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5003', 'SDR', 'ENBFunctionFDD=3,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5004 (via CFS OPT7->OPT1->Slot 6, OPT8->OPT2->Slot 7)
        ['30', '5004', 'SDR', 'ENBFunctionFDD=4,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5004', 'SDR', 'ENBFunctionFDD=4,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5005 (3 supercells, each 2 members)
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,ECellEquipmentFunction=4', '4', '0', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,ECellEquipmentFunction=5', '5', '0', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,ECellEquipmentFunction=6', '6', '0', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        // NE 5006
        ['30', '5006', 'SDR', 'ENBFunctionFDD=6,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5007 (RRU51/52 via FS ref Slot 6; RRU53 direct on Slot 7)
        ['30', '5007', 'SDR', 'ENBFunctionFDD=7,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5007', 'SDR', 'ENBFunctionFDD=7,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5007', 'SDR', 'ENBFunctionFDD=7,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5008
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,ECellEquipmentFunction=4', '4', '0', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,ECellEquipmentFunction=5', '5', '0', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,ECellEquipmentFunction=6', '6', '0', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        // NE 5009
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=3'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=4', '4', '0', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=5', '5', '0', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=6', '6', '0', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=3'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=7', '7', '0', 'Equipment=1,Rack=57,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,ECellEquipmentFunction=8', '8', '0', 'Equipment=1,Rack=58,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        // NE 5010
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,ECellEquipmentFunction=4', '4', '0', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,ECellEquipmentFunction=5', '5', '0', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,ECellEquipmentFunction=6', '6', '0', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        // NE 5011
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=3'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=4', '4', '0', 'Equipment=1,Rack=54,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=4'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=5', '5', '0', 'Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=6', '6', '0', 'Equipment=1,Rack=56,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=7', '7', '0', 'Equipment=1,Rack=57,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=3'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=8', '8', '0', 'Equipment=1,Rack=58,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=4'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=9', '9', '0', 'Equipment=1,Rack=59,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,ECellEquipmentFunction=10', '10', '0', 'Equipment=1,Rack=60,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        // NE 5012
        ['30', '5012', 'SDR', 'ENBFunctionFDD=12,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5012', 'SDR', 'ENBFunctionFDD=12,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5012', 'SDR', 'ENBFunctionFDD=12,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5013
        ['30', '5013', 'SDR', 'ENBFunctionFDD=13,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5013', 'SDR', 'ENBFunctionFDD=13,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2'],
        ['30', '5013', 'SDR', 'ENBFunctionFDD=13,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5014
        ['30', '5014', 'SDR', 'ENBFunctionFDD=14,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5014', 'SDR', 'ENBFunctionFDD=14,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5015 (ECell=1 has 射频单元应用模式=3 -> Qcell; ECell=2 has 0 -> Normal)
        ['30', '5015', 'SDR', 'ENBFunctionFDD=15,ECellEquipmentFunction=1', '1', '3', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5015', 'SDR', 'ENBFunctionFDD=15,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5016 (Slot 2 & Slot 3 are Qcell=3; Slot 4 is Normal=0)
        ['30', '5016', 'SDR', 'ENBFunctionFDD=16,ECellEquipmentFunction=1', '1', '3', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5016', 'SDR', 'ENBFunctionFDD=16,ECellEquipmentFunction=2', '2', '3', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5016', 'SDR', 'ENBFunctionFDD=16,ECellEquipmentFunction=3', '3', '0', 'Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=4,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5017
        ['30', '5017', 'SDR', 'ENBFunctionFDD=17,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5017', 'SDR', 'ENBFunctionFDD=17,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        // NE 5018
        ['30', '5018', 'SDR', 'ENBFunctionFDD=18,ECellEquipmentFunction=1', '1', '0', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
        ['30', '5018', 'SDR', 'ENBFunctionFDD=18,ECellEquipmentFunction=2', '2', '0', 'Equipment=1,Rack=52,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'Equipment=1,Rack=1,SubRack=1,Slot=7,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1'],
      ],
      EUtranCellFDD: [
        ['子网', '网元ID', '网元类型', 'LDN', '对象标识', '用户标识', '小区标识', '基带资源配置', '上行链路的中心载频(MHz)', '下行链路的中心载频(MHz)', '频段指示', '小区下行系统频域带宽(MHz)', '小区上行系统频域带宽(MHz)'],
        // NE 5001: 3 standalone 20M cells
        ['30', '5001', 'SDR', 'ENBFunctionFDD=1,EUtranCellFDD=1', '1', 'S1-Cell1', '1', 'ENBFunctionFDD=1,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5001', 'SDR', 'ENBFunctionFDD=1,EUtranCellFDD=2', '2', 'S1-Cell2', '2', 'ENBFunctionFDD=1,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5001', 'SDR', 'ENBFunctionFDD=1,EUtranCellFDD=3', '3', 'S1-Cell3', '3', 'ENBFunctionFDD=1,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        // NE 5002
        ['30', '5002', 'SDR', 'ENBFunctionFDD=2,EUtranCellFDD=1', '1', 'S2-Cell1', '1', 'ENBFunctionFDD=2,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5002', 'SDR', 'ENBFunctionFDD=2,EUtranCellFDD=2', '2', 'S2-Cell2', '2', 'ENBFunctionFDD=2,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5002', 'SDR', 'ENBFunctionFDD=2,EUtranCellFDD=3', '3', 'S2-Cell3', '3', 'ENBFunctionFDD=2,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        // NE 5003
        ['30', '5003', 'SDR', 'ENBFunctionFDD=3,EUtranCellFDD=1', '1', 'S3-Cell1', '1', 'ENBFunctionFDD=3,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5003', 'SDR', 'ENBFunctionFDD=3,EUtranCellFDD=2', '2', 'S3-Cell2', '2', 'ENBFunctionFDD=3,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5003', 'SDR', 'ENBFunctionFDD=3,EUtranCellFDD=3', '3', 'S3-FS-Cell3', '3', 'ENBFunctionFDD=3,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        // NE 5004
        ['30', '5004', 'SDR', 'ENBFunctionFDD=4,EUtranCellFDD=1', '1', 'S4-CFS-Cell1', '1', 'ENBFunctionFDD=4,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5004', 'SDR', 'ENBFunctionFDD=4,EUtranCellFDD=2', '2', 'S4-CFS-Cell2', '2', 'ENBFunctionFDD=4,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        // NE 5005: 3 supercells of 2 members each
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,EUtranCellFDD=1', '1', 'S5-SC1', '1', 'ENBFunctionFDD=5,ECellEquipmentFunction=1;ENBFunctionFDD=5,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,EUtranCellFDD=2', '2', 'S5-SC2', '2', 'ENBFunctionFDD=5,ECellEquipmentFunction=3;ENBFunctionFDD=5,ECellEquipmentFunction=4', '1755', '1850', '3', '5', '5'],
        ['30', '5005', 'SDR', 'ENBFunctionFDD=5,EUtranCellFDD=3', '3', 'S5-SC3', '3', 'ENBFunctionFDD=5,ECellEquipmentFunction=5;ENBFunctionFDD=5,ECellEquipmentFunction=6', '1755', '1850', '3', '5', '5'],
        // NE 5006
        ['30', '5006', 'SDR', 'ENBFunctionFDD=6,EUtranCellFDD=1', '1', 'S6-Cell1', '1', 'ENBFunctionFDD=6,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        // NE 5007
        ['30', '5007', 'SDR', 'ENBFunctionFDD=7,EUtranCellFDD=1', '1', 'S7-FS-Cell1', '1', 'ENBFunctionFDD=7,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5007', 'SDR', 'ENBFunctionFDD=7,EUtranCellFDD=2', '2', 'S7-FS-Cell2', '2', 'ENBFunctionFDD=7,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5007', 'SDR', 'ENBFunctionFDD=7,EUtranCellFDD=3', '3', 'S7-Direct-Cell3', '3', 'ENBFunctionFDD=7,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        // NE 5008: Slot 2 = [1, 1], Slot 3 = [SC2], Slot 4 = [SC2]
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,EUtranCellFDD=1', '1', 'S8-Cell1', '1', 'ENBFunctionFDD=8,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,EUtranCellFDD=2', '2', 'S8-Cell2', '2', 'ENBFunctionFDD=8,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,EUtranCellFDD=3', '3', 'S8-SC1', '3', 'ENBFunctionFDD=8,ECellEquipmentFunction=3;ENBFunctionFDD=8,ECellEquipmentFunction=4', '1755', '1850', '3', '5', '5'],
        ['30', '5008', 'SDR', 'ENBFunctionFDD=8,EUtranCellFDD=4', '4', 'S8-SC2', '4', 'ENBFunctionFDD=8,ECellEquipmentFunction=5;ENBFunctionFDD=8,ECellEquipmentFunction=6', '1755', '1850', '3', '5', '5'],
        // NE 5009: Slot 2 = [SC2, 1], Slot 3 = [SC2, 1], Slot 4 = [SC2]
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,EUtranCellFDD=1', '1', 'S9-SC1', '1', 'ENBFunctionFDD=9,ECellEquipmentFunction=1;ENBFunctionFDD=9,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,EUtranCellFDD=2', '2', 'S9-Single1', '2', 'ENBFunctionFDD=9,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,EUtranCellFDD=3', '3', 'S9-SC2', '3', 'ENBFunctionFDD=9,ECellEquipmentFunction=4;ENBFunctionFDD=9,ECellEquipmentFunction=5', '1755', '1850', '3', '5', '5'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,EUtranCellFDD=4', '4', 'S9-Single2', '4', 'ENBFunctionFDD=9,ECellEquipmentFunction=6', '1755', '1850', '3', '5', '5'],
        ['30', '5009', 'SDR', 'ENBFunctionFDD=9,EUtranCellFDD=5', '5', 'S9-SC3', '5', 'ENBFunctionFDD=9,ECellEquipmentFunction=7;ENBFunctionFDD=9,ECellEquipmentFunction=8', '1755', '1850', '3', '5', '5'],
        // NE 5010: Slot 2 = [1, 1], Slot 3 = [1, 1], Slot 4 = [1, 1] (cap=4 -> both Slot 4 moves should consolidate onto 1 board!)
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,EUtranCellFDD=1', '1', 'S10-Cell1', '1', 'ENBFunctionFDD=10,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,EUtranCellFDD=2', '2', 'S10-Cell2', '2', 'ENBFunctionFDD=10,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,EUtranCellFDD=3', '3', 'S10-Cell3', '3', 'ENBFunctionFDD=10,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,EUtranCellFDD=4', '4', 'S10-Cell4', '4', 'ENBFunctionFDD=10,ECellEquipmentFunction=4', '1755', '1850', '3', '5', '5'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,EUtranCellFDD=5', '5', 'S10-Cell5', '5', 'ENBFunctionFDD=10,ECellEquipmentFunction=5', '1755', '1850', '3', '5', '5'],
        ['30', '5010', 'SDR', 'ENBFunctionFDD=10,EUtranCellFDD=6', '6', 'S10-Cell6', '6', 'ENBFunctionFDD=10,ECellEquipmentFunction=6', '1755', '1850', '3', '5', '5'],
        // NE 5011: Slot 2 = [SC3, 1], Slot 3 = [SC3, 1], Slot 4 = [SC2]
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,EUtranCellFDD=1', '1', 'S11-SC3A', '1', 'ENBFunctionFDD=11,ECellEquipmentFunction=1;ENBFunctionFDD=11,ECellEquipmentFunction=2;ENBFunctionFDD=11,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,EUtranCellFDD=2', '2', 'S11-Single1', '2', 'ENBFunctionFDD=11,ECellEquipmentFunction=4', '1755', '1850', '3', '5', '5'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,EUtranCellFDD=3', '3', 'S11-SC3B', '3', 'ENBFunctionFDD=11,ECellEquipmentFunction=5;ENBFunctionFDD=11,ECellEquipmentFunction=6;ENBFunctionFDD=11,ECellEquipmentFunction=7', '1755', '1850', '3', '5', '5'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,EUtranCellFDD=4', '4', 'S11-Single2', '4', 'ENBFunctionFDD=11,ECellEquipmentFunction=8', '1755', '1850', '3', '5', '5'],
        ['30', '5011', 'SDR', 'ENBFunctionFDD=11,EUtranCellFDD=5', '5', 'S11-SC2', '5', 'ENBFunctionFDD=11,ECellEquipmentFunction=9;ENBFunctionFDD=11,ECellEquipmentFunction=10', '1755', '1850', '3', '5', '5'],
        // NE 5012
        ['30', '5012', 'SDR', 'ENBFunctionFDD=12,EUtranCellFDD=1', '1', 'S12-Cell1', '1', 'ENBFunctionFDD=12,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5012', 'SDR', 'ENBFunctionFDD=12,EUtranCellFDD=2', '2', 'S12-Cell2', '2', 'ENBFunctionFDD=12,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5012', 'SDR', 'ENBFunctionFDD=12,EUtranCellFDD=3', '3', 'S12-Cell3', '3', 'ENBFunctionFDD=12,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        // NE 5013 (Cell1/Cell2 Band 3 on Slot 6 NO800; Cell3 Band 5 800M on Slot 7 BPN0)
        ['30', '5013', 'SDR', 'ENBFunctionFDD=13,EUtranCellFDD=1', '1', 'S13-B3-1', '1', 'ENBFunctionFDD=13,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5013', 'SDR', 'ENBFunctionFDD=13,EUtranCellFDD=2', '2', 'S13-B3-2', '2', 'ENBFunctionFDD=13,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5013', 'SDR', 'ENBFunctionFDD=13,EUtranCellFDD=3', '3', 'S13-800M-3', '3', 'ENBFunctionFDD=13,ECellEquipmentFunction=3', '825', '870', '5', '5', '5'],
        // NE 5014 (Cell1 Band 5 800M on Slot 6 NO800; Cell2 Band 3 on Slot 7 NO800)
        ['30', '5014', 'SDR', 'ENBFunctionFDD=14,EUtranCellFDD=1', '1', 'S14-800M-1', '1', 'ENBFunctionFDD=14,ECellEquipmentFunction=1', '825', '870', '5', '5', '5'],
        ['30', '5014', 'SDR', 'ENBFunctionFDD=14,EUtranCellFDD=2', '2', 'S14-B3-2', '2', 'ENBFunctionFDD=14,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        // NE 5015 (Cell1 Qcell on Slot 6; Cell2 Normal on Slot 7)
        ['30', '5015', 'SDR', 'ENBFunctionFDD=15,EUtranCellFDD=1', '1', 'S15-Qcell1', '1', 'ENBFunctionFDD=15,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5015', 'SDR', 'ENBFunctionFDD=15,EUtranCellFDD=2', '2', 'S15-Normal2', '2', 'ENBFunctionFDD=15,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        // NE 5016 (Cell1 Qcell Slot 2, Cell2 Qcell Slot 3, Cell3 Normal Slot 4)
        ['30', '5016', 'SDR', 'ENBFunctionFDD=16,EUtranCellFDD=1', '1', 'S16-Qcell1', '1', 'ENBFunctionFDD=16,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5016', 'SDR', 'ENBFunctionFDD=16,EUtranCellFDD=2', '2', 'S16-Qcell2', '2', 'ENBFunctionFDD=16,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        ['30', '5016', 'SDR', 'ENBFunctionFDD=16,EUtranCellFDD=3', '3', 'S16-Normal3', '3', 'ENBFunctionFDD=16,ECellEquipmentFunction=3', '1755', '1850', '3', '5', '5'],
        // NE 5017
        ['30', '5017', 'SDR', 'ENBFunctionFDD=17,EUtranCellFDD=1', '1', 'S17-Cell1', '1', 'ENBFunctionFDD=17,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5017', 'SDR', 'ENBFunctionFDD=17,EUtranCellFDD=2', '2', 'S17-Cell2', '2', 'ENBFunctionFDD=17,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
        // NE 5018
        ['30', '5018', 'SDR', 'ENBFunctionFDD=18,EUtranCellFDD=1', '1', 'S18-Cell1', '1', 'ENBFunctionFDD=18,ECellEquipmentFunction=1', '1755', '1850', '3', '5', '5'],
        ['30', '5018', 'SDR', 'ENBFunctionFDD=18,EUtranCellFDD=2', '2', 'S18-Cell2', '2', 'ENBFunctionFDD=18,ECellEquipmentFunction=2', '1755', '1850', '3', '5', '5'],
      ],
    });

    const dictPath = path.join(tmpDir, 'sdr_dicts.xlsx');
    writeWorkbook(dictPath, {
      sdr_equip_type: [
        ['单板产品信息_产品名称', '设备类型', '光口数'],
        ['BPN0', '基带板', 6],
        ['BPN_2PORT', '基带板', 2],
        ['BPN_NO800', '基带板', 6],
        ['CFS', 'CFS', 12],
        ['FS', 'FS', 6],
        ['RRU8862', 'RRU', 2],
        ['BS8912', '一体化设备', 0],
      ],
      sdr_capacity: [
        ['单板产品信息_产品名称', '单板功能模式', '支持能力', '是否支持800M'],
        ['', 'M_FDL3', 'FDL_3_20;NB_3_0.18', '是'],
        ['', 'M_ALT_FDL3', 'NB_3_0.18;FDL_3_20', '是'],
        ['BPN_NO800', 'M_FDL3_NO800', 'FDL_3_20;NB_3_0.18', '否'],
        ['', 'M_FDL4', 'FDL_4_20;NB_3_0.18', '是'],
        ['', 'M_FDL5', 'FDL_5_20;NB_3_0.18', '是'],
      ],
    });

    console.log('[reclaim-test] 2. Executing rule pack & verifying all 6 SDR reclaim scenarios...');
    const summary = await engine.executeRulePack(
      packDir,
      undefined,
      [sdrPath, dictPath],
      { [sdrPath]: 'SDR' }
    );

    const sumView = summary.views.find((v) => v.id === 'sdr_board_reclaim_summary');
    const planView = summary.views.find((v) => v.id === 'sdr_board_reclaim_plan');
    assert.ok(sumView, 'SDR 板件退旧腾挪核查 view must be materialized');
    assert.ok(planView, 'SDR 板件退旧迁移明细 view must be materialized');

    const sumRes = await engine.queryDataset({ tableName: sumView.tableName, page: 1, pageSize: 50 });
    const planRes = await engine.queryDataset({ tableName: planView.tableName, page: 1, pageSize: 50 });

    const byNe = (meid: string) => sumRes.rows.find((r) => String(r['网元ID']) === meid);

    // Case 1: Standard reclaim (2 + 1 -> 3 on 1 board, 1 fiber move)
    const c1 = byNe('5001');
    assert.ok(c1);
    assert.equal(String(c1['基带板型号']), 'BPN0×2', 'Single model with count >= 2 must display as 型号×数量');
    assert.equal(Number(c1['腾挪新增可退板数']), 1);
    assert.equal(Number(c1['需倒纤总根数']), 1);
    assert.equal(String(c1['核查结论']), '可腾挪退板(需倒纤)');

    // Case 2: Capacity fits (2+1<=3) BUT optical ports full (2+1>2) -> blocked!
    const c2 = byNe('5002');
    assert.ok(c2);
    assert.equal(Number(c2['腾挪新增可退板数']), 0);
    assert.equal(String(c2['核查结论']), '算力可合但光口不足');

    // Case 3: Via FS -> 0 baseband optical ports consumed -> reclaimable even when target ports 2/2 full!
    const c3 = byNe('5003');
    assert.ok(c3);
    assert.equal(Number(c3['腾挪新增可退板数']), 1);
    assert.equal(Number(c3['需倒纤总根数']), 0);
    assert.equal(String(c3['核查结论']), '可腾挪退板(纯软调/FS)');
    const topo5003 = await engine.queryNeTopology('30-5003');
    assert.equal(topo5003.boards.length, 2, 'FS must NOT be counted as baseband board');
    const fsCard = topo5003.rfUnits.find((r) => r.unit_type === 'FS');
    assert.ok(fsCard && fsCard.alerts.length === 0, 'FS must appear in topology with 0 orphan alerts');
    const fsCell = topo5003.cells.find((c) => c.cell_name.includes('S3-FS-Cell3'));
    assert.ok(fsCell && fsCell.is_cross_board && fsCell.ext['via_fs'] === true);

    // Case 4: CFS 12-port bridge exact 7->1, 8->2 port pairing + reclaim
    const topo5004 = await engine.queryNeTopology('30-5004');
    assert.equal(topo5004.boards.length, 2, 'CFS must NOT be counted as baseband board');
    const cfsCell1 = topo5004.cells.find((c) => c.cell_name.includes('S4-CFS-Cell1'));
    const cfsCell2 = topo5004.cells.find((c) => c.cell_name.includes('S4-CFS-Cell2'));
    assert.equal(cfsCell1?.phy_board_id, 'R1_S6', 'CFS OPT7 must map strictly to OPT1 -> R1_S6');
    assert.equal(cfsCell2?.phy_board_id, 'R1_S7', 'CFS OPT8 must map strictly to OPT2 -> R1_S7');
    const c4 = byNe('5004');
    assert.ok(c4);
    assert.equal(Number(c4['腾挪新增可退板数']), 1);
    assert.equal(Number(c4['需倒纤总根数']), 1);
    const p4 = planRes.rows.find((r) => String(r['网元ID']) === '5004');
    assert.ok(p4 && String(p4['迁移方式']).includes('CFS'));

    // Case 5: Supercell non-split (3x size-2 supercells cannot pack into 2x size-3 boards!)
    const c5 = byNe('5005');
    assert.ok(c5);
    assert.equal(String(c5['基带板型号']), 'BPN0×3', 'Single model with 3 boards must display as BPN0×3');
    assert.equal(Number(c5['腾挪新增可退板数']), 0, 'Supercells must NEVER be split across boards');

    // Case 6: Existing idle board reported separately, SubRack=5 all-in-one excluded
    const c6 = byNe('5006');
    assert.ok(c6);
    assert.equal(Number(c6['现有板数']), 2, 'SubRack=5 all-in-one must be excluded');
    assert.equal(Number(c6['现有空板数']), 1);
    assert.equal(Number(c6['腾挪新增可退板数']), 0);
    assert.equal(Number(c6['总计可退旧板数']), 1);
    assert.equal(String(c6['核查结论']), '已有空板可直接拔出');

    // Case 7: Optimizer prefers reclaiming FS board (0 fibers) over direct-fiber board (1 fiber) even though FS board has more cells!
    const c7 = byNe('5007');
    assert.ok(c7);
    assert.equal(Number(c7['腾挪新增可退板数']), 1);
    assert.equal(Number(c7['需倒纤总根数']), 0, 'Must keep direct-fiber Slot 7 and soft-move FS Slot 6');
    assert.equal(String(c7['核查结论']), '可腾挪退板(纯软调/FS)');
    assert.ok(String(c7['建议保留板']).includes('R1_S7'), 'Slot 7 should be retained');
    assert.ok(String(c7['建议拔出退旧板']).includes('R1_S6'), 'Slot 6 (FS) should be reclaimed');

    // Case 8: Optimal kept-board subset selection avoids rebalance completely!
    const c8 = byNe('5008');
    assert.ok(c8);
    assert.equal(Number(c8['腾挪新增可退板数']), 1);
    assert.equal(Number(c8['迁移步骤数']), 2, 'Only 2 standalone bundles on Slot 2 should move');
    assert.equal(Number(c8['需倒纤总根数']), 2, 'Only 2 fibers should move (0 rebalance)');
    assert.ok(String(c8['建议拔出退旧板']).includes('R1_S2'), 'Must reclaim Slot 2 instead of rebalancing supercells');
    assert.ok(String(c8['核查说明']).includes('保留板零扰动'));

    // Case 9: Same fiber/step cost -> optimizer prefers zero-rebalance subset [Slot 2, Slot 4] (draining Slot 3) over rebalancing [Slot 2, Slot 3]!
    const c9 = byNe('5009');
    assert.ok(c9);
    assert.equal(Number(c9['腾挪新增可退板数']), 1);
    assert.equal(Number(c9['迁移步骤数']), 2);
    assert.equal(Number(c9['需倒纤总根数']), 3);
    assert.ok(String(c9['核查说明']).includes('保留板零扰动'), 'Should prefer zero-rebalance when cost is tied');

    // Case 10: Destination consolidation -> both bundles from reclaimed board move into ONE single destination board!
    const c10 = byNe('5010');
    assert.ok(c10);
    assert.equal(Number(c10['腾挪新增可退板数']), 1);
    assert.equal(Number(c10['迁移步骤数']), 2);
    const p10 = planRes.rows.filter((r) => String(r['网元ID']) === '5010');
    assert.equal(p10.length, 2);
    const distinctDst10 = new Set(p10.map((r) => String(r['目标板件(迁入保留)'])));
    assert.equal(distinctDst10.size, 1, 'Moves from one reclaimed board should consolidate onto 1 target board');

    // Case 11: Stage B Min-Cost B&B finds strictly cheaper 3-fiber / 2-step rebalance (vs 4-fiber zero-rebalance) and orders [先腾让] first!
    const c11 = byNe('5011');
    assert.ok(c11);
    assert.equal(Number(c11['腾挪新增可退板数']), 1);
    assert.equal(Number(c11['迁移步骤数']), 2, 'Exact B&B optimal rebalance takes only 2 steps');
    assert.equal(Number(c11['需倒纤总根数']), 3, 'Exact B&B optimal rebalance beats 4-fiber zero-rebalance');
    const p11 = planRes.rows.filter((r) => String(r['网元ID']) === '5011');
    assert.equal(p11.length, 2);
    assert.equal(Number(p11[0]['执行顺序']), 1);
    assert.ok(String(p11[0]['迁移方式']).includes('[先腾让]'), 'Prerequisite rebalance step must execute first');
    assert.equal(Number(p11[0]['需倒纤数']), 1);
    assert.equal(Number(p11[1]['执行顺序']), 2);
    assert.equal(Number(p11[1]['需倒纤数']), 2);

    // Case 12: Cross-model + cross-funcMode boards with SAME canonical support capability can reclaim,
    // strictly respecting each board's own optical port ceiling (must keep 6-port BPN0 and reclaim 2-port BPN_2PORT)!
    const c12 = byNe('5012');
    assert.ok(c12);
    assert.equal(Number(c12['现有板数']), 2, 'Cross-model boards with same support capability must merge into 1 group');
    assert.equal(Number(c12['腾挪新增可退板数']), 1);
    assert.equal(Number(c12['需倒纤总根数']), 2, 'Must move 2 fibers from 2-port BPN_2PORT onto 6-port BPN0');
    assert.ok(String(c12['建议保留板']).includes('R1_S7,BPN0'), 'Must retain 6-port BPN0');
    assert.ok(String(c12['建议拔出退旧板']).includes('R1_S6,BPN_2PORT'), 'Must reclaim 2-port BPN_2PORT');

    // Case 13: 800M cell (Band 5) CANNOT move to board with 是否支持800M=否 -> must keep Slot 7 (BPN0) & reclaim Slot 6 (BPN_NO800)!
    const c13 = byNe('5013');
    assert.ok(c13);
    assert.equal(Number(c13['腾挪新增可退板数']), 1);
    assert.equal(Number(c13['需倒纤总根数']), 2, 'Must move 2 Band-3 cells from NO800 Slot 6 onto 800M-capable Slot 7');
    assert.ok(String(c13['建议保留板']).includes('R1_S7,BPN0'), 'Must retain 800M-capable BPN0');
    assert.ok(String(c13['建议拔出退旧板']).includes('R1_S6,BPN_NO800'), 'Must reclaim non-800M board');

    // Case 14: No 800M-capable board available -> blocked strictly by 800M support!
    const c14 = byNe('5014');
    assert.ok(c14);
    assert.equal(Number(c14['腾挪新增可退板数']), 0);
    assert.equal(String(c14['核查结论']), '受800M支持限制无法退板');

    // Case 15: Qcell (射频单元应用模式=3) CANNOT co-exist with non-Qcell on the same board!
    const c15 = byNe('5015');
    assert.ok(c15);
    assert.equal(Number(c15['腾挪新增可退板数']), 0);
    assert.equal(String(c15['核查结论']), '受Qcell不混配限制无法退板');

    // Case 16: Qcell + Qcell CAN merge onto 1 board while keeping non-Qcell isolated (3 boards -> 2 boards)!
    const c16 = byNe('5016');
    assert.ok(c16);
    assert.equal(Number(c16['最少保留板数']), 2, 'Cannot merge Qcell with non-Qcell (K must be 2, not 1)');
    assert.equal(Number(c16['腾挪新增可退板数']), 1, 'Two Qcell boards must merge to reclaim 1 board');
    assert.equal(Number(c16['需倒纤总根数']), 1);
    const p16 = planRes.rows.filter((r) => String(r['网元ID']) === '5016');
    assert.equal(p16.length, 1);
    assert.ok(String(p16[0]['迁移单元类型']).includes('Qcell'), 'Moved bundle must be a Qcell bundle');
    assert.ok(String(c16['建议保留板']).includes('R1_S4'), 'Non-Qcell board Slot 4 must remain isolated & kept');

    // Case 17: SdrDeviceGroup.运行状态=1 (不在位板件) must be excluded BEFORE reclaim calculation!
    const c17 = byNe('5017');
    assert.ok(c17);
    assert.equal(String(c17['网元链路状态']), '正常');
    assert.equal(Number(c17['现有板数']), 2, '运行状态=1 (Slot 8) must be excluded, leaving 2 in-place boards');
    assert.equal(Number(c17['现有空板数']), 0, 'Excluded Slot 8 must NOT be falsely reported as an idle board to pull');
    assert.equal(Number(c17['腾挪新增可退板数']), 1);
    assert.equal(Number(c17['总计可退旧板数']), 1);
    assert.ok(!String(c17['建议拔出退旧板']).includes('R1_S8'), 'Absent Slot 8 must NOT appear in reclaim board list');
    assert.ok(String(c17['核查说明']).includes('已剔除 1 块运行状态=1'), 'Note should transparently report excluded absent board');

    // Case 18: Disconnected NE (网元链路状态=断链) must warn 需现场核实 in summary & migration plan!
    const c18 = byNe('5018');
    assert.ok(c18);
    assert.equal(String(c18['网元链路状态']), '断链');
    assert.ok(String(c18['核查结论']).includes('网元断链·需现场核实'), 'Disconnected NE verdict must flag field verification');
    assert.ok(String(c18['核查说明']).includes('需现场核实'), 'Disconnected NE note must explain snapshot risk');
    const p18 = planRes.rows.filter((r) => String(r['网元ID']) === '5018');
    assert.equal(p18.length, 1);
    assert.ok(String(p18[0]['网元链路状态']).includes('断链') && String(p18[0]['网元链路状态']).includes('需现场核实'));

    console.log(
      '  ✓ All 18 SDR reclaim + absent board filter (运行状态=1) + disconnected NE warning (断链) + 800M + Qcell + cross-model + min-step cases verified!'
    );
    console.log('\nALL SDR RECLAIM & CFS/FS TESTS PASSED ✓');
  } finally {
    engine.destroy();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('SDR RECLAIM TEST FAILED:', err);
  process.exit(1);
});

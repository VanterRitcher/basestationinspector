import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('examples', 'itbbu_inspection');
fs.mkdirSync(outDir, { recursive: true });

function addSheetWithRows(workbook, sheetName, headers, rows, preamble = null) {
  const sheet = workbook.addWorksheet(sheetName);
  if (preamble) {
    sheet.addRow([preamble]);
  }
  const hRow = sheet.addRow(headers);
  hRow.font = { bold: true };
  for (const r of rows) {
    sheet.addRow(r);
  }
  return sheet;
}

async function main() {
  // ==========================================================================
  // Workbook 1: 任意文件命名（包含 5 张硬件/网元工作表 + 1 张无关工作表）
  // ==========================================================================
  const wb1 = new ExcelJS.Workbook();

  addSheetWithRows(
    wb1,
    'ManagedElement',
    ['子网', '网元ID', '网元名称', '网元类型', '网元版本', '备注'],
    [
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'ITBBU(NR+FDD+NB)', 'V4.20.10', '4/5G+NB共模'],
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'ITBBU(NR)', 'V4.20.10', '同网元ID不同子网验证'],
    ],
    '# 网管批量导出 - 网元信息 (子网+网元ID唯一确定网元)'
  );

  addSheetWithRows(
    wb1,
    'ReplaceableUnit',
    ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '设备名称', '用户定义信息', '槽位编号', '硬件功能', '设备功能模式'],
    [
      // NE 101-123456: 基带板 (多板池 VBP_1_8 + VBP_1_4，单板 VBP_1_7，非射频主控板 VSW_1_1)
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=VSW_1_1', 'VSW_1_1', 'VSWd2', '主控交换板', '1', 'CTRL_SW', 'CTRL_STD'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=VBP_1_4', 'VBP_1_4', 'VBPe01', '5G大算力基带板-4槽', '4', 'BB_NR_HIGH', 'NR_800M_MODE'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=VBP_1_8', 'VBP_1_8', 'VBPc5', '5G主光口基带板-8槽', '8', 'BB_MULTIMODE', 'MULTI_400M_MODE'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=VBP_1_7', 'VBP_1_7', 'VBPc5', '4G/NB独立基带板-7槽', '7', 'BB_MULTIMODE', 'MULTI_COMPACT'],
      // NE 101-123456: 宏站 AAU/RRU（含超级小区与多 RRU 联合载波 206;211;216）
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=206', '206', 'R9254 S8500(A6A)', '饭堂NR-RRU305-5NJBB112', '', 'RF_MACRO_RRU', 'RRU_NR_200M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=211', '211', 'R9254 S8500(A6A)', '体育馆西NR-RRU306', '', 'RF_MACRO_RRU', 'RRU_NR_200M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=216', '216', 'R9254 S8500(A6A)', '体育馆东NR-RRU307', '', 'RF_MACRO_RRU', 'RRU_NR_200M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=AAU_301', 'AAU_301', 'A9631A S26', '广场宏站AAU-1扇区', '', 'RF_64T_AAU', 'AAU_NR_200M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=RRU_4G_1', 'RRU_4G_1', 'R8862A S1800', '4G-FDD-1800M主RRU', '', 'RF_MACRO_RRU', 'RRU_FDD_60M'],
      // NE 101-123456: 室分 PB_20 下挂 4 个 pRRU
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=PB_20', 'PB_20', 'QCell_PB5200', 'A栋室分汇聚PB-20', '', 'RF_QCELL_PB', 'PB_HUB_MODE'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=PRRU_201', 'PRRU_201', 'pRRU_R8139', '1F大厅pRRU-201', '', 'RF_QCELL_PRRU', 'PRRU_NR_100M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=PRRU_202', 'PRRU_202', 'pRRU_R8139', '2F走廊pRRU-202', '', 'RF_QCELL_PRRU', 'PRRU_NR_100M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=PRRU_203', 'PRRU_203', 'pRRU_R8139', '3F看台pRRU-203', '', 'RF_QCELL_PRRU', 'PRRU_NR_100M'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=PRRU_204', 'PRRU_204', 'pRRU_R8139', '4F贵宾厅pRRU-204', '', 'RF_QCELL_PRRU', 'PRRU_NR_100M'],
      // NE 101-123456: 孤立 RRU（无 RiCable 上联，验证核查）
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,ReplaceableUnit=RRU_ORPHAN_99', 'RRU_ORPHAN_99', 'R8862A S1800', '未接光纤闲置RRU-99', '', 'RF_MACRO_RRU', 'RRU_FDD_60M'],

      // NE 102-123456: 第二子网同名网元ID（验证子网+网元ID隔离）
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'Equipment=1,ReplaceableUnit=VBP_1_3', 'VBP_1_3', 'VBPe01', '琶洲5G基带板-3槽', '3', 'BB_NR_HIGH', 'NR_800M_MODE'],
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'Equipment=1,ReplaceableUnit=AAU_501', 'AAU_501', 'A9631A S26', '展馆北门AAU-501', '', 'RF_64T_AAU', 'AAU_NR_200M'],
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'Equipment=1,ReplaceableUnit=AAU_502', 'AAU_502', 'A9631A S26', '展馆南门AAU-502', '', 'RF_64T_AAU', 'AAU_NR_200M'],
    ]
  );

  addSheetWithRows(
    wb1,
    'RiCable',
    ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '上级无线接口', '下级无线接口'],
    [
      // NE 101-123456 光路：VBP_1_8 -> 206 -> 211 (二级级联), VBP_1_8 -> PB_20 -> 4x pRRU, VBP_1_4 -> 216 & AAU_301, VBP_1_7 -> RRU_4G_1
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=1', '1', 'Equipment=1,ReplaceableUnit=VBP_1_8,RiPort=OF1', 'Equipment=1,ReplaceableUnit=206,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=2', '2', 'Equipment=1,ReplaceableUnit=206,RiPort=OF2', 'Equipment=1,ReplaceableUnit=211,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=3', '3', 'Equipment=1,ReplaceableUnit=VBP_1_4,RiPort=OF1', 'Equipment=1,ReplaceableUnit=216,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=4', '4', 'Equipment=1,ReplaceableUnit=VBP_1_4,RiPort=OF2', 'Equipment=1,ReplaceableUnit=AAU_301,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=5', '5', 'Equipment=1,ReplaceableUnit=VBP_1_8,RiPort=OF2', 'Equipment=1,ReplaceableUnit=PB_20,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=6', '6', 'Equipment=1,ReplaceableUnit=PB_20,RiPort=OF2', 'Equipment=1,ReplaceableUnit=PRRU_201,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=7', '7', 'Equipment=1,ReplaceableUnit=PB_20,RiPort=OF3', 'Equipment=1,ReplaceableUnit=PRRU_202,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=8', '8', 'Equipment=1,ReplaceableUnit=PB_20,RiPort=OF4', 'Equipment=1,ReplaceableUnit=PRRU_203,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=9', '9', 'Equipment=1,ReplaceableUnit=PB_20,RiPort=OF5', 'Equipment=1,ReplaceableUnit=PRRU_204,RiPort=OF1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'Equipment=1,RiCable=10', '10', 'Equipment=1,ReplaceableUnit=VBP_1_7,RiPort=OF1', 'Equipment=1,ReplaceableUnit=RRU_4G_1,RiPort=OF1'],

      // NE 102-123456
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'Equipment=1,RiCable=1', '1', 'Equipment=1,ReplaceableUnit=VBP_1_3,RiPort=OF1', 'Equipment=1,ReplaceableUnit=AAU_501,RiPort=OF1'],
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'Equipment=1,RiCable=2', '2', 'Equipment=1,ReplaceableUnit=VBP_1_3,RiPort=OF2', 'Equipment=1,ReplaceableUnit=AAU_502,RiPort=OF1'],
    ]
  );

  addSheetWithRows(
    wb1,
    'BpPoolFunction',
    ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '目的设备'],
    [
      // 多板基带池 BF-3: VBP_1_8 (400M) + VBP_1_4 (800M) = 1200M
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'SupportFunction=1,BpPoolFunction=BF-3', 'BF-3', 'Equipment=1,ReplaceableUnit=VBP_1_8;Equipment=1,ReplaceableUnit=VBP_1_4'],
      // 单板基带资源 BF_8: VBP_1_7 (400M)
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'SupportFunction=1,BpPoolFunction=BF_8', 'BF_8', 'Equipment=1,ReplaceableUnit=VBP_1_7'],
      // NE 102-123456 单板资源 BF-1
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'SupportFunction=1,BpPoolFunction=BF-1', 'BF-1', 'Equipment=1,ReplaceableUnit=VBP_1_3'],
    ]
  );

  addSheetWithRows(
    wb1,
    'SectorFunction',
    ['子网', '网元ID', '网元名称', 'LDN', '对象标识'],
    [
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'SupportFunction=1,SectorFunction=SF-1', 'SF-1'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'SupportFunction=1,SectorFunction=SF-2', 'SF-2'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'SupportFunction=1,SectorFunction=SF-7', 'SF-7'],
      ['101', '123456', '广州天河体育中心ITBBU枢纽站', 'SupportFunction=1,SectorFunction=SF-8', 'SF-8'],
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'SupportFunction=1,SectorFunction=SF-1', 'SF-1'],
      ['102', '123456', '广州海珠琶洲展馆ITBBU站', 'SupportFunction=1,SectorFunction=SF-2', 'SF-2'],
    ]
  );

  addSheetWithRows(
    wb1,
    'CPList',
    ['网元名称', '网元类型', '子网', '网元ID', 'LDN', '载波描述对象标识', '小区部分标识'],
    [
      // 小区 101 由 1 和 2 载波组成超级小区：故意设 2 载波为 0(主载波)、1 载波为 1(辅载波) 以验证 CPList 主辅判定
      ['广州天河体育中心ITBBU枢纽站', 'ITBBU(NR+FDD+NB)', '101', '123456', 'NRRadioInfrastructure=1,NRPhysicalCellDU=101,CPList=1', 'NRRadioInfrastructure=1,NRCarrier=2', '0'],
      ['广州天河体育中心ITBBU枢纽站', 'ITBBU(NR+FDD+NB)', '101', '123456', 'NRRadioInfrastructure=1,NRPhysicalCellDU=101,CPList=2', 'NRRadioInfrastructure=1,NRCarrier=1', '1'],
      // 单载波普通小区 102
      ['广州天河体育中心ITBBU枢纽站', 'ITBBU(NR+FDD+NB)', '101', '123456', 'NRRadioInfrastructure=1,NRPhysicalCellDU=102,CPList=1', 'NRRadioInfrastructure=1,NRCarrier=1', '0'],
    ]
  );

  // 无关工作表：验证模板自动忽略不需要的工作表
  addSheetWithRows(wb1, '无关备注页_模板应忽略', ['说明'], [['本工作表不属于 itbbu信息核查 模板，应被自动忽略']]);

  await wb1.xlsx.writeFile(path.join(outDir, '任意命名_硬件与连接导出_01.xlsx'));

  // ==========================================================================
  // Workbook 2: 任意文件命名（包含 3 张多制式载波表 nrCell / fdd_lte_cp / nb_cp）
  // ==========================================================================
  const wb2 = new ExcelJS.Workbook();
  const carrierHeaders = [
    'subnet_id',
    'meid',
    'g_or_eNBId',
    'tech',
    'bw',
    'cell_frequency',
    'cell_frequencyBandList',
    'cell_userLabel',
    'NRPhysicalCellDUId',
    'NRCarrierId',
    'cid',
    'cpId',
    'rru_key',
    'bp_key',
    'bp_slot',
    'bp_name',
    'cellPlmn',
  ];

  addSheetWithRows(wb2, 'nrCell', carrierHeaders, [
    // 多载波超级小区 (NRPhysicalCellDUId=101, 两条不同 NRCarrierId=1,2), 制式为 TNR
    ['101', '123456', '512001', 'TNR', '100', '504990', 'n41', '体育中心NR超级小区_饭堂片区', '101', '1', '', '', '206;211;216', 'BF-3', '8;4', 'VBPc5;VBPe01', 'MCC=460,MNC=11;MCC=460,MNC=01'],
    ['101', '123456', '512001', 'TNR', '100', '513000', 'n41', '体育中心NR超级小区_广场宏覆盖', '101', '2', '', '', 'AAU_301', 'BF-3', '8;4', 'VBPc5;VBPe01', 'MCC=460,MNC=11;MCC=460,MNC=01'],
    // 室分 4 个 pRRU 合并小区，挂在 PB_20 下
    ['101', '123456', '512001', 'TNR', '100', '633984', 'n78', 'A栋室分5G合并小区', '102', '1', '', '', 'PRRU_201;PRRU_202;PRRU_203;PRRU_204', 'BF-3', '8;4', 'VBPc5;VBPe01', 'MCC=460,MNC=11'],
    // 跨板引用演示：AAU_301 物理连在 VBP_1_4，逻辑引用单板基带资源 BF_8 (VBP_1_7)
    ['101', '123456', '512001', 'TNR', '100', '640000', 'n78', '广场NR跨板扩容小区', '103', '1', '', '', 'AAU_301', 'BF_8', '7', 'VBPc5', 'MCC=460,MNC=11'],
    // NE 102-123456
    ['102', '123456', '512002', 'TNR', '100', '504990', 'n41', '琶洲展馆北门5G小区', '201', '1', '', '', 'AAU_501', 'BF-1', '3', 'VBPe01', 'MCC=460,MNC=11;MCC=460,MNC=01'],
    ['102', '123456', '512002', 'TNR', '100', '504990', 'n41', '琶洲展馆南门5G小区', '202', '1', '', '', 'AAU_502', 'BF-1', '3', 'VBPe01', 'MCC=460,MNC=11;MCC=460,MNC=01'],
  ]);

  addSheetWithRows(wb2, 'fdd_lte_cp', carrierHeaders, [
    // FDD-LTE (FDL) 超级小区验证：同网元下 cid=301 出现两条记录，故意先放 cpId=1(辅小区) 再放 cpId=0(主小区)
    ['101', '123456', '412001', 'FDL', '20', '1650', 'B3', '体育中心FDD_1800M_超级小区_辅', '', '', '301', '1', 'RRU_4G_1', 'BF_8', '7', 'VBPc5', 'MCC=460,MNC=11'],
    ['101', '123456', '412001', 'FDL', '20', '1850', 'B3', '体育中心FDD_1800M_超级小区_主', '', '', '301', '0', 'RRU_4G_1', 'BF_8', '7', 'VBPc5', 'MCC=460,MNC=11'],
    // 普通单小区（cid=303 仅一条记录，即便 cpId=0 也不应判定为超级小区）
    ['101', '123456', '412001', 'FDL', '20', '2450', 'B1', '体育中心FDD_2100M_扩容小区', '', '', '303', '0', 'RRU_4G_1', 'BF_8', '7', 'VBPc5', 'MCC=460,MNC=11;MCC=460,MNC=01'],
  ]);

  addSheetWithRows(wb2, 'nb_cp', carrierHeaders, [
    // NB 表：NRPhysicalCellDUId 与 NRCarrierId 为空，小区 ID 为 cid，带宽 0.18M
    ['101', '123456', '412001', 'NB', '0.18', '3688', 'B8', '体育中心NB物联网小区', '', '', '401', '', 'RRU_4G_1', 'BF_8', '7', 'VBPc5', 'MCC=460,MNC=11'],
  ]);

  await wb2.xlsx.writeFile(path.join(outDir, '任意命名_无线载波导出_02.xlsx'));

  // ==========================================================================
  // Workbook 3: 设备能力与类型映射字典表 (capacity / equip_type，已移除 bp_cap)
  // ==========================================================================
  const wb3 = new ExcelJS.Workbook();
  addSheetWithRows(wb3, 'capacity', ['设备功能模式', '支持能力'], [
    ['NR_800M_MODE', 'NR_8_100'],
    ['MULTI_400M_MODE', 'NR_4_100;FDL_4_20;NB_3_0.18'],
    ['MULTI_COMPACT', 'NR_2_100;FDL_2_20;NB_3_0.18'],
  ]);

  addSheetWithRows(wb3, 'equip_type', ['硬件功能', '设备类型'], [
    ['CTRL_SW', '主控板'],
    ['BB_NR_HIGH', 'BBU'],
    ['BB_MULTIMODE', 'BBU'],
    ['RF_64T_AAU', 'AAU'],
    ['RF_MACRO_RRU', 'RRU'],
    ['RF_QCELL_PB', 'PB'],
    ['RF_QCELL_PRRU', 'PRRU'],
  ]);

  await wb3.xlsx.writeFile(path.join(outDir, '设备型号支持能力字典.xlsx'));

  console.log('[generate-itbbu-examples] Generated multi-sheet Excel demo files in examples/itbbu_inspection/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

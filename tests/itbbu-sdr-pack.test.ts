import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';
import { exportDatasetsToExcel } from '../electron/worker/excelExporter';

function writeWorkbook(filePath: string, sheets: Record<string, (string | number)[][]>): void {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  XLSX.writeFile(wb, filePath);
}

async function run(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsi-itbbu-sdr-v2-'));
  const packDir = path.resolve(process.cwd(), 'rules', 'itbbu_sdr_inspection');
  const engine = new InMemoryDuckDBEngine();

  try {
    console.log('[v2-test] 1. Building mixed ITBBU + SDR native MO + 4-dict Excel workbooks...');

    const itbbuPath = path.join(tmpDir, 'export_itbbu_native.xlsx');
    writeWorkbook(itbbuPath, {
      index: [
        ['索引', 'MOC路径'],
        ['ManagedElement', '/ManagedElement'],
        ['ReplaceableUnit', '/ManagedElement/Equipment/ReplaceableUnit'],
        ['RiCable', '/ManagedElement/Equipment/RiCable'],
        ['BpPoolFunction', '/ManagedElement/SupportFunction/BpPoolFunction'],
        ['RfLink', '/ManagedElement/Equipment/RfLink'],
        ['AauTxRxGroup', '/ManagedElement/SupportFunction/AauTxRxGroup'],
        ['IrRruTxRxGroup', '/ManagedElement/SupportFunction/IrRruTxRxGroup'],
        ['PrruTxRxGroup', '/ManagedElement/SupportFunction/PrruTxRxGroup'],
        ['SectorFunction', '/ManagedElement/SupportFunction/SectorFunction'],
        ['NRSectorCarrier', '/ManagedElement/NRRadioInfrastructure/NRSectorCarrier'],
        ['NRCarrier', '/ManagedElement/NRRadioInfrastructure/NRCarrier'],
        ['CarrierDL', '/ManagedElement/NRRadioInfrastructure/NRCarrier/CarrierDL'],
        ['CPList', '/ManagedElement/NRRadioInfrastructure/NRPhysicalCellDU/CPList'],
        ['NRCellDU', '/ManagedElement/GNBDUFunction/NRCellDU'],
        ['ENBCUCPFunction', '/ManagedElement/ENBCUCPFunction'],
        ['ECellEquipFuncFDDLTE', '/ManagedElement/ENBDUFunction/DULTE/CPResource/ECellEquipFuncFDDLTE'],
        ['DUEUtranCellFDDLTE', '/ManagedElement/ENBDUFunction/DULTE/DUEUtranCellFDDLTE'],
        ['CUEUtranCellFDDLTE', '/ManagedElement/ENBCUCPFunction/CULTE/CUEUtranCellFDDLTE'],
        ['ECellEquipmentFunctionNB', '/ManagedElement/ENBDUFunction/DUNBIOT/CPResourceNB/ECellEquipmentFunctionNB'],
        ['DUCarrierNB', '/ManagedElement/ENBDUFunction/DUNBIOT/DUEUtranCellNBIoT/DUCarrierNB'],
        ['DUEUtranCellNBIoT', '/ManagedElement/ENBDUFunction/DUNBIOT/DUEUtranCellNBIoT'],
        ['CUEUtranCellNBIoT', '/ManagedElement/ENBCUCPFunction/CUNBIOT/CUEUtranCellNBIoT'],
        ['CUCarrierNB', '/ManagedElement/ENBCUCPFunction/CUNBIOT/CUEUtranCellNBIoT/CUCarrierNB'],
      ],
      ManagedElement: [
        ['子网', '网元ID', '网元名称', '网元类型', '网元链路状态'],
        ['10', '1001', '核心枢纽ITBBU', 'ITBBU', '正常'],
      ],
      ReplaceableUnit: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '设备名称', '设备功能模式', '硬件功能', '槽位编号', '用户定义信息', '机框位置', '运行状态'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=VBP_1_6', 'VBP_1_6', 'VBPd04', 'M_NR_FDL', 'BBU', '6', '6槽基带板', 'Equipment=1,SubRack=1', '0'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=VBP_1_7', 'VBP_1_7', 'VBPd04', 'M_NR_FDL', 'BBU', '7', '7槽基带板', 'Equipment=1,SubRack=1', '1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=VSW_1_1', 'VSW_1_1', 'VSWd2', '', '主控', '1', '主控板', 'Equipment=1,SubRack=1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=AAU_10', 'AAU_10', 'A9611A', '', 'AAU', '', '楼顶AAU10', ''],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=RRU_20', 'RRU_20', 'R8862A', '', 'RRU', '', '宏站RRU20', ''],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=PB_40', 'PB_40', 'PB1128', '', 'PB', '', '室分PB40', ''],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=PRRU_50', 'PRRU_50', 'QCell_pRRU', '', 'PRRU', '', '一楼pRRU50', ''],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=PRRU_51', 'PRRU_51', 'QCell_pRRU', '', 'PRRU', '', '二楼pRRU51', ''],
      ],
      RiCable: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '上级无线接口', '下级无线接口'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RiCable=1', '1', 'Equipment=1,ReplaceableUnit=VBP_1_6,RiPort=OF1', 'Equipment=1,ReplaceableUnit=AAU_10,RiPort=OPT1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RiCable=2', '2', 'Equipment=1,ReplaceableUnit=VBP_1_6,RiPort=OF2', 'Equipment=1,ReplaceableUnit=RRU_20,RiPort=OPT1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RiCable=3', '3', 'Equipment=1,ReplaceableUnit=VBP_1_7,RiPort=OF1', 'Equipment=1,ReplaceableUnit=PB_40,RiPort=OPT1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RiCable=4', '4', 'Equipment=1,ReplaceableUnit=PB_40,RiPort=OF1', 'Equipment=1,ReplaceableUnit=PRRU_50,RiPort=OPT1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RiCable=5', '5', 'Equipment=1,ReplaceableUnit=PB_40,RiPort=OF2', 'Equipment=1,ReplaceableUnit=PRRU_51,RiPort=OPT1'],
      ],
      BpPoolFunction: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '目的设备'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,BpPoolFunction=BF_POOL', 'BF_POOL', 'Equipment=1,ReplaceableUnit=VBP_1_6;Equipment=1,ReplaceableUnit=VBP_1_7'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,BpPoolFunction=BF_6', 'BF_6', 'Equipment=1,ReplaceableUnit=VBP_1_6'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,BpPoolFunction=BF_7', 'BF_7', 'Equipment=1,ReplaceableUnit=VBP_1_7'],
      ],
      RfLink: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '连接的射频口'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RfLink=20-1', '20-1', 'Equipment=1,ReplaceableUnit=RRU_20,RfPort=ANT1'],
        ['10', '1001', '核心枢纽ITBBU', 'Equipment=1,RfLink=20-2', '20-2', 'Equipment=1,ReplaceableUnit=RRU_20,RfPort=ANT2'],
      ],
      AauTxRxGroup: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', 'AAU设备'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,AauTxRxGroup=G_AAU10', 'G_AAU10', 'Equipment=1,ReplaceableUnit=AAU_10'],
      ],
      IrRruTxRxGroup: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', 'RRU(IR)设备'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,IrRruTxRxGroup=G_RRU20', 'G_RRU20', 'Equipment=1,ReplaceableUnit=RRU_20'],
      ],
      PrruTxRxGroup: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', 'PRRU设备'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,PrruTxRxGroup=G_PRRU50', 'G_PRRU50', 'Equipment=1,ReplaceableUnit=PRRU_50'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,PrruTxRxGroup=G_PRRU51', 'G_PRRU51', 'Equipment=1,ReplaceableUnit=PRRU_51'],
      ],
      SectorFunction: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '发射链路', '接收链路', 'AAU发射接收组', 'RRU(IR)发射接收组', 'PRRU发射接收组', '频段类型'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,SectorFunction=SF_AAU', 'SF_AAU', '', '', 'SupportFunction=1,AauTxRxGroup=G_AAU10', '', '', '78'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,SectorFunction=SF_RRU', 'SF_RRU', 'Equipment=1,RfLink=20-1', 'Equipment=1,RfLink=20-2', '', '', '', '3'],
        ['10', '1001', '核心枢纽ITBBU', 'SupportFunction=1,SectorFunction=SF_PRRU', 'SF_PRRU', '', '', '', '', 'SupportFunction=1,PrruTxRxGroup=G_PRRU50;SupportFunction=1,PrruTxRxGroup=G_PRRU51', '78'],
      ],
      NRSectorCarrier: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '扇区功能描述对象标识', '基带功能描述对象标识', '射频单元应用模式'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRSectorCarrier=1', '1', 'SupportFunction=1,SectorFunction=SF_AAU', 'SupportFunction=1,BpPoolFunction=BF_POOL', '0'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRSectorCarrier=2', '2', 'SupportFunction=1,SectorFunction=SF_PRRU', 'SupportFunction=1,BpPoolFunction=BF_POOL', '3'],
      ],
      NRCarrier: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '载波类型', '扇区载波描述对象标识'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRCarrier=11', '11', 'TDD', 'NRRadioInfrastructure=1,NRSectorCarrier=1'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRCarrier=12', '12', 'TDD', 'NRRadioInfrastructure=1,NRSectorCarrier=2'],
      ],
      CarrierDL: [
        ['子网', '网元ID', '网元名称', 'LDN', '载波的中心频点', '载波带宽', '频段列表'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRCarrier=11,CarrierDL=1', '3450.0', '100', '78'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRCarrier=12,CarrierDL=1', '3450.0', '100', '78'],
      ],
      CPList: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '小区部分标识', '载波描述对象标识'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRPhysicalCellDU=1,CPList=1', '1', '0', 'NRRadioInfrastructure=1,NRCarrier=11'],
        ['10', '1001', '核心枢纽ITBBU', 'NRRadioInfrastructure=1,NRPhysicalCellDU=1,CPList=2', '2', '1', 'NRRadioInfrastructure=1,NRCarrier=12'],
      ],
      // Two PLMN entries sharing the same NRPhysicalCellDU=1 (must dedup to 1 supercell!)
      NRCellDU: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '用户标识', '物理小区描述对象标识', '小区标识'],
        ['10', '1001', '核心枢纽ITBBU', 'GNBDUFunction=460-01_7667713,NRCellDU=1', '1', '核心5G超级小区', 'NRRadioInfrastructure=1,NRPhysicalCellDU=1', '1'],
        ['10', '1001', '核心枢纽ITBBU', 'GNBDUFunction=460-11_7667713,NRCellDU=1', '1', '核心5G超级小区', 'NRRadioInfrastructure=1,NRPhysicalCellDU=1', '1'],
      ],
      ENBCUCPFunction: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', 'eNodeB标识', '用户标识'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBCUCPFunction=460-11_892795', '460-11_892795', '892795', '核心4G站点'],
      ],
      ECellEquipFuncFDDLTE: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '射频单元应用模式', '关联的基带设备', '使用的RRU'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBDUFunction=460-11_892795,DULTE=1,CPResource=1,ECellEquipFuncFDDLTE=178-0', '178-0', '0', 'SupportFunction=1,BpPoolFunction=BF_6', 'SupportFunction=1,SectorFunction=SF_RRU'],
        // Cross-board ref: SF_PRRU is physically on VBP_1_7, logically references BF_6 (VBP_1_6)
        ['10', '1001', '核心枢纽ITBBU', 'ENBDUFunction=460-11_892795,DULTE=1,CPResource=1,ECellEquipFuncFDDLTE=178-1', '178-1', '3', 'SupportFunction=1,BpPoolFunction=BF_6', 'SupportFunction=1,SectorFunction=SF_PRRU'],
      ],
      DUEUtranCellFDDLTE: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '小区标识', '基带资源配置'],
        [
          '10', '1001', '核心枢纽ITBBU',
          'ENBDUFunction=460-11_892795,DULTE=1,DUEUtranCellFDDLTE=178', '178', '178',
          'ENBDUFunction=460-11_892795,DULTE=1,CPResource=1,ECellEquipFuncFDDLTE=178-0;ENBDUFunction=460-11_892795,DULTE=1,CPResource=1,ECellEquipFuncFDDLTE=178-1',
        ],
      ],
      CUEUtranCellFDDLTE: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '小区标识', '用户标识', '频段指示', '上行链路的中心载频', '下行链路的中心载频', '小区下行系统频域带宽(MHz)', '小区上行系统频域带宽(MHz)'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBCUCPFunction=460-11_892795,CULTE=1,CUEUtranCellFDDLTE=178', '178', '178', '核心4G超级小区178', '3', '1775.0', '1870.0', '5', '5'],
      ],
      ECellEquipmentFunctionNB: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '射频单元应用模式', '关联的基带池', '使用的扇区'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBDUFunction=460-11_892795,DUNBIOT=1,CPResourceNB=1,ECellEquipmentFunctionNB=3', '3', '0', 'SupportFunction=1,BpPoolFunction=BF_7', 'SupportFunction=1,SectorFunction=SF_RRU'],
      ],
      DUCarrierNB: [
        ['子网', '网元ID', '网元名称', 'LDN', '基带资源配置'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBDUFunction=460-11_892795,DUNBIOT=1,DUEUtranCellNBIoT=209,DUCarrierNB=0', 'ENBDUFunction=460-11_892795,DUNBIOT=1,CPResourceNB=1,ECellEquipmentFunctionNB=3'],
      ],
      DUEUtranCellNBIoT: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '小区ID'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBDUFunction=460-11_892795,DUNBIOT=1,DUEUtranCellNBIoT=209', '209', '209'],
      ],
      CUEUtranCellNBIoT: [
        ['子网', '网元ID', '网元名称', 'LDN', '小区标识', '用户标识'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBCUCPFunction=460-11_892795,CUNBIOT=1,CUEUtranCellNBIoT=209', '209', '核心NB小区209'],
      ],
      CUCarrierNB: [
        ['子网', '网元ID', '网元名称', 'LDN', '上行链路的中心载频', '下行链路的中心载频'],
        ['10', '1001', '核心枢纽ITBBU', 'ENBCUCPFunction=460-11_892795,CUNBIOT=1,CUEUtranCellNBIoT=209,CUCarrierNB=0', '824.3', '869.3'],
      ],
    });

    const sdrPath = path.join(tmpDir, 'export_sdr_native.xlsx');
    writeWorkbook(sdrPath, {
      index: [
        ['索引', 'MOC路径'],
        ['ManagedElement', '/ManagedElement'],
        ['SubRack', '/ManagedElement/Equipment/Rack/SubRack'],
        ['SdrDeviceGroup', '/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit/SdrDeviceGroup'],
        ['FiberCable', '/ManagedElement/Equipment/FiberCable'],
        ['EthernetInterfaceCable', '/ManagedElement/Equipment/EthernetInterfaceCable'],
        ['ECellEquipmentFunction', '/ManagedElement/ENBFunctionFDD/ECellEquipmentFunction'],
        ['EUtranCellFDD', '/ManagedElement/ENBFunctionFDD/EUtranCellFDD'],
        ['ECellEquipmentFunctionNB', '/ManagedElement/ENBFunctionNBIoT/ECellEquipmentFunctionNB'],
        ['CarrierNB', '/ManagedElement/ENBFunctionNBIoT/EUtranCellNBIoT/CarrierNB'],
        ['EUtranCellNBIoT', '/ManagedElement/ENBFunctionNBIoT/EUtranCellNBIoT'],
      ],
      ManagedElement: [
        ['子网', '网元ID', '网元名称', '网元类型'],
        ['20', '3001', '老城广场SDR', 'SDR'],
        ['20', '3002', '地下车库一体化SDR', 'SDR'],
        ['20', '3003', 'BPL1与BPL1A区分测试SDR', 'SDR'],
      ],
      SubRack: [
        ['子网', '网元ID', '网元名称', '网元类型', 'LDN', '子架类型', '子架描述信息'],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'B8200机框'],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=51,SubRack=1', '12', '广场PB51'],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=61,SubRack=1', '14', '大厅pRRU61'],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=62,SubRack=1', '14', '走廊pRRU62'],
        ['20', '3002', '地下车库一体化SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '5', '车库微站一体化'],
        ['20', '3003', 'BPL1与BPL1A区分测试SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1', '8', 'B8200机框'],
      ],
      SdrDeviceGroup: [
        ['子网', '网元ID', '网元名称', '网元类型', 'LDN', '单板产品信息_产品名称', '物理板类型', '单板功能模式'],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', '', 'S_FDL_NB'],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'CC16', '', ''],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'PB1124', '', ''],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=61,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'R8119', '', ''],
        ['20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,Rack=62,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'R8119', '', ''],
        ['20', '3002', '地下车库一体化SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'BS8912', '', 'S_FDL_NB'],
        // NE 3003: Both rows have 单板产品信息_产品名称='BPL1' and SAME 单板功能模式='S_FDL_NB', differentiated ONLY by 物理板类型 (1->BPL1, 32->BPL1A)
        ['20', '3003', 'BPL1与BPL1A区分测试SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=2,PlugInUnit=1,SdrDeviceGroup=1', 'BPL1', '1', 'S_FDL_NB'],
        ['20', '3003', 'BPL1与BPL1A区分测试SDR', 'SDR', 'Equipment=1,Rack=1,SubRack=1,Slot=3,PlugInUnit=1,SdrDeviceGroup=1', 'BPL1', '32', 'S_FDL_NB'],
      ],
      FiberCable: [
        ['子网', '网元ID', '网元名称', '网元类型', 'LDN', '拓扑结构中的上级光口', '拓扑结构中的下级光口'],
        [
          '20', '3001', '老城广场SDR', 'SDR', 'Equipment=1,FiberCable=1',
          'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1',
          'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1',
        ],
      ],
      EthernetInterfaceCable: [
        ['子网', '网元ID', '网元类型', 'LDN', '拓扑结构中的上级以太网口', '拓扑结构中的下级以太网口'],
        [
          '20', '3001', 'SDR', 'Equipment=1,EthernetInterfaceCable=1',
          'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,GeDeviceSet=1,GeDevice=1',
          'Equipment=1,Rack=61,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,GeDeviceSet=1,GeDevice=1',
        ],
        [
          '20', '3001', 'SDR', 'Equipment=1,EthernetInterfaceCable=2',
          'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,GeDeviceSet=1,GeDevice=2',
          'Equipment=1,Rack=62,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,GeDeviceSet=1,GeDevice=1',
        ],
      ],
      ECellEquipmentFunction: [
        ['子网', '网元ID', '网元类型', 'LDN', '对象标识', '射频单元应用模式', '使用的RRU', '关联的基带设备'],
        [
          '20', '3001', 'SDR', 'ENBFunctionFDD=481798,ECellEquipmentFunction=1', '1', '3',
          'Equipment=1,Rack=61,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1;Equipment=1,Rack=62,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1',
          'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1',
        ],
        [
          '20', '3002', 'SDR', 'ENBFunctionFDD=481799,ECellEquipmentFunction=1', '1', '0',
          'Equipment=1,Rack=1,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1',
          'Equipment=1,Rack=1,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1',
        ],
      ],
      EUtranCellFDD: [
        ['子网', '网元ID', '网元类型', 'LDN', '对象标识', '用户标识', '小区标识', '基带资源配置', '上行链路的中心载频(MHz)', '下行链路的中心载频(MHz)', '频段指示', '小区下行系统频域带宽(MHz)', '小区上行系统频域带宽(MHz)'],
        ['20', '3001', 'SDR', 'ENBFunctionFDD=481798,EUtranCellFDD=1', '1', '老城室分FDD-1', '1', 'ENBFunctionFDD=481798,ECellEquipmentFunction=1', '1755.0', '1850.0', '3', '3', '3'],
        ['20', '3002', 'SDR', 'ENBFunctionFDD=481799,EUtranCellFDD=1', '1', '车库微站FDD-1', '1', 'ENBFunctionFDD=481799,ECellEquipmentFunction=1', '1755.0', '1850.0', '3', '5', '5'],
      ],
      ECellEquipmentFunctionNB: [
        ['子网', '网元ID', '网元类型', 'LDN', '对象标识', '射频单元应用模式', '使用的RRU', '关联的基带设备'],
        [
          '20', '3001', 'SDR', 'ENBFunctionNBIoT=853402,ECellEquipmentFunctionNB=4', '4', '0',
          'Equipment=1,Rack=61,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1',
          'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=2',
        ],
      ],
      CarrierNB: [
        ['子网', '网元ID', '网元类型', 'LDN', '基带资源配置', '频段指示', '上行链路的中心载频(MHz)', '下行链路的中心载频(MHz)'],
        ['20', '3001', 'SDR', 'ENBFunctionNBIoT=853402,EUtranCellNBIoT=4,CarrierNB=0', 'ENBFunctionNBIoT=853402,ECellEquipmentFunctionNB=4', '5', '824.5', '869.5'],
      ],
      EUtranCellNBIoT: [
        ['子网', '网元ID', '网元类型', 'LDN', '对象标识', '用户标识', '小区标识'],
        ['20', '3001', 'SDR', 'ENBFunctionNBIoT=853402,EUtranCellNBIoT=4', '4', '老城广场NB-4', '4'],
      ],
    });

    const dictPath = path.join(tmpDir, 'four_dicts_v2.xlsx');
    writeWorkbook(dictPath, {
      itbbu_equip_type: [
        ['设备名称', '设备类型', '光口数'],
        ['VBPd04', '基带板', 6],
        ['VSWd2', '主控板', 0],
        ['A9611A', 'AAU', 2],
        ['R8862A', 'RRU', 2],
        ['PB1128', 'PB', 2], // Intentional test: PB_40 has 1 uplink + 2 downlinks = 3 optical ports > 2 => triggers port overflow!
        ['QCell_pRRU', 'PRRU', 1],
      ],
      sdr_equip_type: [
        ['单板产品信息_产品名称', '设备类型', '光口数'],
        ['BPN0', '基带板', 6],
        ['BPL1', '基带板', 3],
        ['BPL1A', '基带板', 6],
        ['CC16', '主控板', 0],
        ['PB1124', 'PB', 2],
        ['R8119', 'PRRU', 0],
        ['BS8912', '一体化设备', 0],
      ],
      itbbu_capacity: [
        ['设备名称', '设备功能模式', '支持能力'],
        ['VBPd04', 'M_NR_FDL', 'NR_3_100;FDL_6_20;NB_3_0.18'],
        ['VBPc5', 'M_NR_FDL', 'NR_1_100;FDL_3_20'],
      ],
      sdr_capacity: [
        ['单板产品信息_产品名称', '单板功能模式', '支持能力'],
        ['BPN0', 'S_FDL_NB', 'FDL_3_20;NB_3_0.18'],
        ['BS8912', 'S_FDL_NB', 'FDL_3_20;NB_3_0.18'],
        ['BPL1', 'S_FDL_NB', 'FDL_3_20;NB_3_0.18'],
        ['BPL1A', 'S_FDL_NB', 'FDL_6_20;NB_6_0.18'],
      ],
    });

    console.log('[v2-test] 2. Executing official rules/itbbu_sdr_inspection on mixed ITBBU + SDR data...');
    const summary = await engine.executeRulePack(
      packDir,
      undefined,
      [itbbuPath, sdrPath, dictPath],
      {
        [itbbuPath]: 'ITBBU',
        [sdrPath]: 'SDR',
      }
    );

    assert.equal(summary.capabilities.mode, 'rule-pack');
    assert.equal(summary.capabilities.hasTopology, true, 'Unified v_ui_* topology views should be active');
    assert.equal(summary.capabilities.hasCellTree, true);
    assert.equal(summary.neCount, 4, 'Should discover 1 ITBBU + 3 SDR NEs');
    assert.equal(
      summary.capabilities.danglingRefCount,
      0,
      'ITBBU ReplaceableUnit.机框位置 -> SubRack must NOT false-alarm when SDR SubRack is loaded'
    );

    // Verify ITBBU topology
    const itbbuTopo = await engine.queryNeTopology('10-1001');
    assert.equal(itbbuTopo.boards.length, 2, 'ITBBU should have 2 baseband boards (VSW excluded)');
    const vbp6 = itbbuTopo.boards.find((b) => b.board_id === 'VBP_1_6');
    assert.ok(vbp6);
    assert.equal(vbp6.ext['total_optical_ports'], 6);
    assert.equal(vbp6.ext['used_optical_ports'], 2);
    assert.equal(vbp6.ext['free_optical_ports'], 4, 'VBP_1_6 should report 4 free optical ports');
    assert.equal(vbp6.ext['网元链路状态'], '正常');
    assert.equal(vbp6.ext['运行状态'], '在位(0)');
    assert.equal(vbp6.ext['is_hw_present'], true);
    const vbp7 = itbbuTopo.boards.find((b) => b.board_id === 'VBP_1_7');
    assert.ok(vbp7);
    assert.equal(vbp7.ext['运行状态'], '不在位(1)');
    assert.equal(vbp7.ext['is_hw_present'], false);

    // NR multi-PLMN deduplication & CPList supercell check
    const nrCells = itbbuTopo.cells.filter((c) => c.ext['制式'] === 'NR');
    assert.equal(nrCells.length, 2, '2 PLMN rows sharing 1 physical NR cell with 2 CPList carriers -> exactly 2 carriers');
    assert.equal(nrCells[0].super_cell_id, 'NR_SC_1');
    assert.equal(nrCells[0].super_role, 'PRIMARY');
    assert.equal(nrCells[1].super_role, 'SECONDARY');
    assert.ok(String(nrCells[0].ext['PLMN']).includes('460-01') && String(nrCells[0].ext['PLMN']).includes('460-11'));
    assert.deepEqual(nrCells[0].rf_ids, ['AAU_10'], '4-path sector resolver should resolve AauTxRxGroup -> AAU_10');
    assert.deepEqual(nrCells[1].rf_ids, ['PRRU_50', 'PRRU_51'], '4-path sector resolver should resolve PrruTxRxGroup -> PRRU_50, PRRU_51');

    // ITBBU FDD-LTE supercell (no primary/secondary) + cross-board slot check
    const fdlCells = itbbuTopo.cells.filter((c) => c.ext['制式'] === 'FDD-LTE');
    assert.equal(fdlCells.length, 2, 'DUEUtranCellFDDLTE with 2 ;-separated resources -> 2 supercell members');
    assert.equal(fdlCells[0].super_cell_id, 'FDL_SC_178');
    assert.equal(fdlCells[0].super_role, 'NONE', 'Native MO FDD-LTE supercell does not distinguish primary/secondary');
    assert.equal(fdlCells[0].configured_bandwidth, '20M', 'Bandwidth code 5 -> 20M');
    const crossFdl = fdlCells.find((c) => c.is_cross_board);
    assert.ok(crossFdl, 'Carrier on PRRU(VBP_1_7) referencing BF_6(VBP_1_6) should flag cross-board INFO');

    // ITBBU NB-IoT cell (isolated from SDR ECellEquipmentFunctionNB!)
    const itbbuNbCells = itbbuTopo.cells.filter((c) => c.ext['制式'] === 'NB-IoT');
    assert.equal(itbbuNbCells.length, 1);
    assert.equal(itbbuNbCells[0].configured_bandwidth, '0.18M');
    assert.deepEqual(itbbuNbCells[0].rf_ids, ['RRU_20'], 'RfLink path should resolve to RRU_20');

    // Verify SDR topology (dual-media FiberCable + EthernetInterfaceCable cascade!)
    const sdrTopo = await engine.queryNeTopology('20-3001');
    assert.equal(sdrTopo.boards.length, 1, 'SDR 20-3001 should have 1 baseband board BPN0 (CC16 excluded)');
    const bpn0 = sdrTopo.boards[0];
    assert.equal(bpn0.board_id, 'R1_S6');
    assert.equal(bpn0.slot_label, '槽位 6');
    assert.equal(bpn0.ext['total_optical_ports'], 6);
    assert.equal(bpn0.ext['used_optical_ports'], 1);
    assert.equal(bpn0.ext['free_optical_ports'], 5, 'BPN0 should have 5 free optical ports');

    // PB1124 uses 1 FiberCable optical port + 2 Ethernet GE ports -> optical used must be 1, NOT 3!
    const sdrPb = sdrTopo.rfUnits.find((r) => r.rf_id === 'R51_S1');
    assert.ok(sdrPb && sdrPb.unit_type === 'PB');
    assert.equal(sdrPb.ext['used_optical_ports'], 1, 'Ethernet GE ports must NOT count as optical ports');
    assert.equal(sdrPb.ext['free_optical_ports'], 1);

    // Dual-media hop resolution: R1_S6 --FiberCable(H1)--> R51_S1 --Ethernet(H2)--> R61_S1/R62_S1
    const ethEdges = sdrTopo.fibers.filter((f) => f.protocol === 'Ethernet');
    assert.equal(ethEdges.length, 2);
    assert.equal(ethEdges[0].hop_no, 2, 'Ethernet PB->pRRU cascade should be hop 2');
    const sdrFdl = sdrTopo.cells.find((c) => c.ext['制式'] === 'FDD-LTE');
    assert.ok(sdrFdl);
    assert.equal(sdrFdl.configured_bandwidth, '10M', 'SDR bandwidth code 3 -> 10M');
    assert.equal(sdrFdl.phy_board_id, 'R1_S6', 'Recursive dual-media walk should resolve pRRU root board to R1_S6');
    assert.deepEqual(sdrFdl.rf_ids, ['R61_S1', 'R62_S1']);

    const sdrNb = sdrTopo.cells.find((c) => c.ext['制式'] === 'NB-IoT');
    assert.ok(sdrNb, 'SDR ECellEquipmentFunctionNB should resolve independently from ITBBU');
    assert.equal(sdrNb.configured_bandwidth, '0.18M');

    // Verify SDR all-in-one device (SubRack 子架类型 = 5)
    const aioTopo = await engine.queryNeTopology('20-3002');
    assert.equal(aioTopo.boards.length, 1);
    assert.equal(aioTopo.boards[0].slot_label, '一体化设备');
    assert.equal(aioTopo.cells.length, 1);
    assert.equal(aioTopo.cells[0].alerts.length, 0, 'All-in-one device cell should have zero missing-RF errors');

    // Verify SDR BPL1 (物理板类型=1) vs BPL1A (物理板类型=32) model normalization & composite (model, func_mode) capacity lookup
    const bplTopo = await engine.queryNeTopology('20-3003');
    assert.equal(bplTopo.boards.length, 2, 'NE 3003 should have 2 baseband boards (BPL1 & BPL1A)');
    const bpl1Board = bplTopo.boards.find((b) => b.board_id === 'R1_S2');
    const bpl1aBoard = bplTopo.boards.find((b) => b.board_id === 'R1_S3');
    assert.ok(bpl1Board && bpl1aBoard);
    assert.equal(bpl1Board.board_model, 'BPL1', '物理板类型=1 must remain BPL1');
    assert.equal(bpl1Board.ext['total_optical_ports'], 3, 'BPL1 should match sdr_equip_type BPL1 (3 ports)');
    assert.ok(bpl1Board.capacity_label.includes('FDL:3×20M'), 'BPL1 should match sdr_capacity (BPL1, S_FDL_NB)');
    assert.equal(bpl1aBoard.board_model, 'BPL1A', '物理板类型=32 must normalize to BPL1A');
    assert.equal(bpl1aBoard.ext['total_optical_ports'], 6, 'BPL1A should match sdr_equip_type BPL1A (6 ports)');
    assert.ok(bpl1aBoard.capacity_label.includes('FDL:6×20M'), 'BPL1A should match sdr_capacity (BPL1A, S_FDL_NB)');

    // Verify capacity view separates BPL1 and BPL1A cleanly
    const capView3003 = summary.views.find((v) => v.id === 'view_capacity_check');
    assert.ok(capView3003);
    const capRows3003 = await engine.queryDataset({ tableName: capView3003.tableName, page: 1, pageSize: 50 });
    const bpl1CapRow = capRows3003.rows.find((r) => String(r['网元id']) === '3003' && String(r['基带板型号']) === 'BPL1');
    const bpl1aCapRow = capRows3003.rows.find((r) => String(r['网元id']) === '3003' && String(r['基带板型号']) === 'BPL1A');
    assert.ok(bpl1CapRow && String(bpl1CapRow['支持能力']).includes('FDL 20M 3'));
    assert.ok(bpl1aCapRow && String(bpl1aCapRow['支持能力']).includes('FDL 20M 6'));

    // Verify reclaim summary isolates BPL1 and BPL1A into two separate model groups!
    const reclaimView = summary.views.find((v) => v.id === 'sdr_board_reclaim_summary');
    assert.ok(reclaimView);
    const reclaimRows = await engine.queryDataset({ tableName: reclaimView.tableName, page: 1, pageSize: 50 });
    const r3003 = reclaimRows.rows.filter((r) => String(r['网元ID']) === '3003');
    assert.equal(r3003.length, 2, 'BPL1 and BPL1A must be in separate reclaim groups');
    assert.ok(r3003.some((r) => String(r['基带板型号']) === 'BPL1' && String(r['单板光口数']) === '3 口'));
    assert.ok(r3003.some((r) => String(r['基带板型号']) === 'BPL1A' && String(r['单板光口数']) === '6 口'));

    // Verify optical port overflow YAML check caught PB_40 (3 > 2)
    const portOverflowCheck = summary.checks.find((c) => c.id === 'chk_optical_port_overflow');
    assert.ok(portOverflowCheck && portOverflowCheck.rowCount === 1, 'PB_40 optical port overflow should be caught by YAML rule');

    // Verify multi-board pool capacity check report (容量核查)
    const capView = summary.views.find((v) => v.id === 'view_capacity_check');
    assert.ok(capView);
    const capRows = await engine.queryDataset({ tableName: capView.tableName, page: 1, pageSize: 20 });
    const itbbuPoolRow = capRows.rows.find((r) => String(r['制式平台']) === 'ITBBU');
    assert.ok(itbbuPoolRow, 'ITBBU 2-board pool should be aggregated into 1 unified capacity row');
    assert.equal(Number(itbbuPoolRow['个数']), 2);
    assert.ok(String(itbbuPoolRow['总容量']).includes('NR 100M 6'), '2 boards * 3x100M = 6x100M pool total');
    assert.ok(String(itbbuPoolRow['剩余容量']).includes('剩4'), '6 - 2 NR carriers = 4 remaining');

    // Export check
    const outXlsx = path.join(tmpDir, 'mixed_v2_report.xlsx');
    const exp = await exportDatasetsToExcel(engine, outXlsx);
    assert.equal(exp.canceled, false);
    assert.ok(fs.existsSync(outXlsx));

    console.log('[v2-test] 3. Verifying SDR-only partial import resilience (zero ITBBU files)...');
    const sdrOnlySummary = await engine.executeRulePack(packDir, undefined, [sdrPath, dictPath]);
    assert.equal(sdrOnlySummary.neCount, 3, 'SDR-only run should cleanly discover 3 SDR NEs');
    assert.equal(sdrOnlySummary.capabilities.hasTopology, true);

    console.log(
      `  ✓ Mixed ITBBU+SDR native MO adapters, 4-dict free optical ports, dual-media cascade, multi-PLMN dedup, multi-board pool capacity & SDR-only fallback all verified!`
    );
    console.log('\nALL V2.0 STAGE 3 ITBBU+SDR TESTS PASSED ✓');
  } finally {
    engine.destroy();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('V2.0 STAGE 3 TEST FAILED:', err);
  process.exit(1);
});

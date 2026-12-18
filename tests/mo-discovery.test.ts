import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';

function addSheet(wb: ExcelJS.Workbook, name: string, headers: string[], rows: unknown[][]) {
  const ws = wb.addWorksheet(name);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
}

async function createFixtures(tmpDir: string): Promise<string[]> {
  // 1. ITBBU native MO workbook (with `index` sheet + ECellEquipmentFunctionNB + unknown PowerUnit MO)
  const wbItbbu = new ExcelJS.Workbook();
  addSheet(
    wbItbbu,
    'index',
    ['索引', 'MOC路径'],
    [
      ['ManagedElement', '/ManagedElement'],
      ['ReplaceableUnit', '/ManagedElement/Equipment/ReplaceableUnit'],
      ['RiCable', '/ManagedElement/Equipment/RiCable'],
      ['BpPoolFunction', '/ManagedElement/SupportFunction/BpPoolFunction'],
      ['ECellEquipmentFunctionNB', '/ManagedElement/ENBDUFunction/DUNBIOT/CPResourceNB/ECellEquipmentFunctionNB'],
      ['PowerUnit', '/ManagedElement/Equipment/PowerUnit'], // Brand-new unknown MO node!
    ]
  );
  addSheet(
    wbItbbu,
    'ManagedElement',
    ['网元名称', '网元类型', '子网', '网元ID'],
    [['广州天河ITBBU站', 'ITBBU', '101', '123456']]
  );
  addSheet(
    wbItbbu,
    'ReplaceableUnit',
    ['网元名称', '子网', '网元ID', 'LDN', '对象标识', '设备名称', '设备功能模式', '硬件功能', '槽位编号', '用户定义信息'],
    [
      ['广州天河ITBBU站', '101', '123456', 'Equipment=1,ReplaceableUnit=VBP_1_6', 'VBP_1_6', 'VBPd04', 'NR_6_20_MODE', 'BB', '6', '6槽基带板'],
      ['广州天河ITBBU站', '101', '123456', 'Equipment=1,ReplaceableUnit=2', '2', 'R9254', 'RRU_MODE', 'RF', '', '饭堂RRU'],
    ]
  );
  addSheet(
    wbItbbu,
    'RiCable',
    ['网元名称', '子网', '网元ID', 'LDN', '对象标识', '上级无线接口', '下级无线接口'],
    [
      [
        '广州天河ITBBU站',
        '101',
        '123456',
        'Equipment=1,RiCable=12',
        '12',
        'Equipment=1,ReplaceableUnit=VBP_1_6,RiPort=OF5',
        'Equipment=1,ReplaceableUnit=2,RiPort=OPT1',
      ],
    ]
  );
  addSheet(
    wbItbbu,
    'BpPoolFunction',
    ['网元名称', '子网', '网元ID', 'LDN', '对象标识', '目的设备'],
    [
      [
        '广州天河ITBBU站',
        '101',
        '123456',
        'SupportFunction=1,BpPoolFunction=BF_3',
        'BF_3',
        'Equipment=1,ReplaceableUnit=VBP_1_6',
      ],
    ]
  );
  addSheet(
    wbItbbu,
    'ECellEquipmentFunctionNB',
    ['网元名称', '子网', '网元ID', 'LDN', '对象标识', '射频单元应用模式', '关联的基带池', '使用的扇区'],
    [
      [
        '广州天河ITBBU站',
        '101',
        '123456',
        'ENBDUFunction=460-11_123456,DUNBIOT=1,CPResourceNB=1,ECellEquipmentFunctionNB=3',
        '3',
        '0',
        'SupportFunction=1,BpPoolFunction=BF_3',
        'SupportFunction=1,SectorFunction=SF_4', // SectorFunction table NOT imported -> must NOT false-alarm dangling!
      ],
    ]
  );
  // Unknown new MO node: PowerUnit (PM1 -> valid VBP_1_6; PM2 -> missing VBP_MISSING -> MUST flag dangling!)
  addSheet(
    wbItbbu,
    'PowerUnit',
    ['网元名称', '子网', '网元ID', 'LDN', '对象标识', '额定功率(W)', '供电目标'],
    [
      ['广州天河ITBBU站', '101', '123456', 'Equipment=1,PowerUnit=PM1', 'PM1', '3000', 'Equipment=1,ReplaceableUnit=VBP_1_6'],
      ['广州天河ITBBU站', '101', '123456', 'Equipment=1,PowerUnit=PM2', 'PM2', '1200', 'Equipment=1,ReplaceableUnit=VBP_MISSING'],
    ]
  );
  const itbbuPath = path.join(tmpDir, 'ITBBU_原生MO导出.xlsx');
  await wbItbbu.xlsx.writeFile(itbbuPath);

  // 2. SDR native MO workbook (with `index` sheet + same-name ECellEquipmentFunctionNB with DIFFERENT MOC!)
  const wbSdr = new ExcelJS.Workbook();
  addSheet(
    wbSdr,
    'index',
    ['索引', 'MOC路径'],
    [
      ['ManagedElement', '/ManagedElement'],
      ['SubRack', '/ManagedElement/Equipment/Rack/SubRack'],
      ['SdrDeviceGroup', '/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit/SdrDeviceGroup'],
      ['FiberCable', '/ManagedElement/Equipment/FiberCable'],
      ['EthernetInterfaceCable', '/ManagedElement/Equipment/EthernetInterfaceCable'],
      ['ECellEquipmentFunctionNB', '/ManagedElement/ENBFunctionNBIoT/ECellEquipmentFunctionNB'],
    ]
  );
  addSheet(
    wbSdr,
    'ManagedElement',
    ['网元名称', '网元类型', '子网', '网元ID'],
    [['广州越秀SDR站', 'SDR', '101', '200088']]
  );
  addSheet(
    wbSdr,
    'SubRack',
    ['网元名称', '网元类型', '子网', '网元ID', 'LDN', '子架类型', '子架描述信息'],
    [
      ['广州越秀SDR站', 'SDR', '101', '200088', 'Equipment=1,Rack=1,SubRack=1', '0', 'BBU机框'],
      ['广州越秀SDR站', 'SDR', '101', '200088', 'Equipment=1,Rack=51,SubRack=1', '12', '越秀FDD-RRU1'],
    ]
  );
  addSheet(
    wbSdr,
    'SdrDeviceGroup',
    ['网元名称', '网元类型', '子网', '网元ID', 'LDN', '单板产品信息_产品名称', '单板功能模式'],
    [
      ['广州越秀SDR站', 'SDR', '101', '200088', 'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1', 'BPN0', 'SDR_FDL_MODE'],
      ['广州越秀SDR站', 'SDR', '101', '200088', 'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1', 'R8862A', ''],
    ]
  );
  addSheet(
    wbSdr,
    'FiberCable',
    ['网元名称', '网元类型', '子网', '网元ID', 'LDN', '拓扑结构中的上级光口', '拓扑结构中的下级光口'],
    [
      [
        '广州越秀SDR站',
        'SDR',
        '101',
        '200088',
        'Equipment=1,FiberCable=3',
        'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=3',
        'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1',
      ],
    ]
  );
  addSheet(
    wbSdr,
    'EthernetInterfaceCable',
    ['网元类型', '子网', '网元ID', 'LDN', '拓扑结构中的上级以太网口', '拓扑结构中的下级以太网口'],
    []
  );
  addSheet(
    wbSdr,
    'ECellEquipmentFunctionNB',
    ['网元类型', '子网', '网元ID', 'LDN', '对象标识', '射频单元应用模式', '使用的RRU', '关联的基带设备'],
    [
      [
        'SDR',
        '101',
        '200088',
        'ENBFunctionNBIoT=200088,ECellEquipmentFunctionNB=4',
        '4',
        '0',
        'Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1',
        'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1',
      ],
    ]
  );
  const sdrPath = path.join(tmpDir, 'SDR_原生MO导出.xlsx');
  await wbSdr.xlsx.writeFile(sdrPath);

  // 3. New v2.0 4-table dictionaries workbook
  const wbDict = new ExcelJS.Workbook();
  addSheet(wbDict, 'itbbu_equip_type', ['设备名称', '设备类型', '光口数'], [['VBPd04', '基带板', '6']]);
  addSheet(wbDict, 'sdr_equip_type', ['单板产品信息_产品名称', '设备类型', '光口数'], [['BPN0', '基带板', '6']]);
  addSheet(wbDict, 'itbbu_capacity', ['设备功能模式', '支持能力'], [['NR_6_20_MODE', 'NR_6_20;FDL_6_20;NB_6_0.18']]);
  addSheet(wbDict, 'sdr_capacity', ['单板功能模式', '支持能力'], [['SDR_FDL_MODE', 'FDL_6_20;NB_6_0.18']]);
  const dictPath = path.join(tmpDir, 'v2_设备与能力字典.xlsx');
  await wbDict.xlsx.writeFile(dictPath);

  return [itbbuPath, sdrPath, dictPath];
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsi-mo-stage1-'));
  try {
    console.log('[mo-test] 1. Generating mixed ITBBU + SDR + unknown MO + 4-dict fixtures...');
    const files = await createFixtures(tmpDir);

    console.log('[mo-test] 2. Executing zero-SQL MO Tree Auto-Discovery...');
    const engine = new InMemoryDuckDBEngine();
    const summary = await engine.executeMoDiscovery(files);

    assert.equal(summary.capabilities.mode, 'mo-discovery');
    assert.equal(summary.capabilities.hasMoTree, true);
    assert.equal(summary.capabilities.hasNeList, true);
    assert.equal(summary.capabilities.hasTopology, false, 'Pure MO discovery should gracefully report hasTopology=false');
    assert.deepEqual(summary.capabilities.activePlatforms.sort(), ['ITBBU', 'SDR']);
    assert.equal(summary.neCount, 2, 'Should discover both ITBBU 101-123456 and SDR 101-200088');

    const { catalog, tree } = engine.queryMoCatalog();
    assert.equal(tree.length, 2, 'Should build separate ITBBU and SDR MO trees');

    // Verify same-name ECellEquipmentFunctionNB did NOT collide across ITBBU and SDR!
    const nbTables = catalog.filter((c) => c.sheetName === 'ECellEquipmentFunctionNB');
    assert.equal(nbTables.length, 2, 'ITBBU & SDR ECellEquipmentFunctionNB must remain separate tables via MOC path');
    const itbbuNb = nbTables.find((t) => t.platform === 'ITBBU');
    const sdrNb = nbTables.find((t) => t.platform === 'SDR');
    assert.equal(itbbuNb?.mocPath, '/ManagedElement/ENBDUFunction/DUNBIOT/CPResourceNB/ECellEquipmentFunctionNB');
    assert.equal(sdrNb?.mocPath, '/ManagedElement/ENBFunctionNBIoT/ECellEquipmentFunctionNB');
    assert.ok(itbbuNb?.columns.includes('关联的基带池') && !itbbuNb.columns.includes('关联的基带设备'));
    assert.ok(sdrNb?.columns.includes('关联的基带设备') && !sdrNb.columns.includes('关联的基带池'));

    // Verify unknown new MO node PowerUnit was auto-discovered and flagged
    const powerEntry = catalog.find((c) => c.sheetName === 'PowerUnit');
    assert.ok(powerEntry, 'Unknown PowerUnit sheet must be auto-discovered');
    assert.equal(powerEntry.tableRole, 'MO_NODE');
    assert.equal(powerEntry.isAutoDiscovered, true, 'Unknown PowerUnit must be marked isAutoDiscovered=true');
    assert.equal(powerEntry.mocPath, '/ManagedElement/Equipment/PowerUnit');
    assert.ok(powerEntry.refColumns.includes('供电目标'), 'Should auto-sniff 供电目标 as an LDN reference column');

    // Verify 4 new dict tables classified cleanly as DICT
    const dictTables = catalog.filter((c) => c.tableRole === 'DICT');
    assert.equal(dictTables.length, 4, 'All 4 v2.0 dictionary sheets must be classified as DICT');

    // Verify dangling LDN ref check: ONLY PM2 -> VBP_MISSING should be flagged (SectorFunction not loaded -> NOT false alarm!)
    assert.equal(summary.capabilities.danglingRefCount, 1, 'Expected exactly 1 real dangling reference (PM2 -> VBP_MISSING)');
    const danglingCheck = summary.checks.find((c) => c.id === 'auto_dangling_refs');
    assert.equal(danglingCheck?.rowCount, 1);

    // Verify bidirectional LDN inspection on VBP_1_6 (referenced by RiCable, BpPoolFunction, AND unknown PowerUnit PM1!)
    const vbpInspect = await engine.inspectMoLdn('101-123456', 'Equipment=1,ReplaceableUnit=VBP_1_6');
    assert.equal(vbpInspect.found, true);
    assert.equal(vbpInspect.sheetName, 'ReplaceableUnit');
    assert.equal(vbpInspect.incomingRefs.length, 3, 'VBP_1_6 should have 3 incoming refs (RiCable, BpPoolFunction, PowerUnit PM1)');

    // Verify SDR FiberCable port-stripping resolved cleanly to SdrDeviceGroup!
    const sdrBoardInspect = await engine.inspectMoLdn(
      '101-200088',
      'Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1'
    );
    assert.equal(sdrBoardInspect.found, true);
    assert.equal(sdrBoardInspect.platform, 'SDR');
    assert.equal(
      sdrBoardInspect.incomingRefs.length,
      2,
      'SDR BPN0 should have 2 incoming refs (FiberCable + ECellEquipmentFunctionNB BpDevice stripped)'
    );

    // Verify MO instance pagination & NE filtering
    const powerInstances = await engine.queryMoInstances({
      tableName: powerEntry.tableName,
      page: 1,
      pageSize: 20,
      neId: '101-123456',
    });
    assert.equal(powerInstances.total, 2);

    // Verify fallback NE list works seamlessly without SQL template
    const neList = await engine.queryNeList({ page: 1, pageSize: 20 });
    assert.equal(neList.total, 2);

    engine.destroy();
    console.log('  ✓ index/MOC routing, ITBBU+SDR same-name isolation, unknown PowerUnit auto-discovery, bidirectional LDN tracking & dangling check verified!');
    console.log('\nALL MO STAGE 1 TESTS PASSED ✓');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nMO STAGE 1 TEST FAILED:', err);
  process.exit(1);
});

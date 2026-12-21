import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';
import { exportDatasetsToExcel } from '../electron/worker/excelExporter';
import type { ConfirmedSourceMapping } from '../shared/types';

function writeWorkbook(filePath: string, sheets: Record<string, (string | number)[][]>): void {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  XLSX.writeFile(wb, filePath);
}

async function run(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsi-rule-pack-test-'));
  const engine = new InMemoryDuckDBEngine();

  try {
    console.log('[pack-test] 1. Generating ITBBU + custom MO + dict Excel fixtures & Rule Pack...');

    const itbbuPath = path.join(tmpDir, 'itbbu_native_mo.xlsx');
    writeWorkbook(itbbuPath, {
      index: [
        ['索引', 'MOC路径'],
        ['ManagedElement', '/ManagedElement'],
        ['ReplaceableUnit', '/ManagedElement/Equipment/ReplaceableUnit'],
        ['RiCable', '/ManagedElement/Equipment/RiCable'],
        ['NRCellDU', '/ManagedElement/GNBDUFunction/NRCellDU'],
        ['DUEUtranCellFDDLTE', '/ManagedElement/ENBDUFunction/DULTE/DUEUtranCellFDDLTE'],
        ['CUEUtranCellFDDLTE', '/ManagedElement/ENBCUCPFunction/CULTE/CUEUtranCellFDDLTE'],
        ['PowerUnit', '/ManagedElement/Power/PowerUnit'],
      ],
      ManagedElement: [
        ['子网', '网元ID', '网元名称', '网元类型'],
        ['101', '2001', '核心枢纽ITBBU', 'ITBBU'],
        ['101', '2002', '城西广场ITBBU', 'ITBBU'],
      ],
      ReplaceableUnit: [
        ['子网', '网元ID', '网元名称', 'LDN', '对象标识', '设备名称', '槽位编号'],
        ['101', '2001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=VBP_1_6', 'VBP_1_6', 'VBPd04', '6'],
        ['101', '2001', '核心枢纽ITBBU', 'Equipment=1,ReplaceableUnit=AAU_10', 'AAU_10', 'A9611A', ''],
        ['101', '2002', '城西广场ITBBU', 'Equipment=1,ReplaceableUnit=VBP_1_4', 'VBP_1_4', 'VBPc5', '4'],
      ],
      RiCable: [
        ['子网', '网元ID', '网元名称', 'LDN', '上级无线接口', '下级无线接口'],
        [
          '101',
          '2001',
          '核心枢纽ITBBU',
          'Equipment=1,RiCable=1',
          'Equipment=1,ReplaceableUnit=VBP_1_6,RiPort=OF1',
          'Equipment=1,ReplaceableUnit=AAU_10,RiPort=OF1',
        ],
        [
          '101',
          '2001',
          '核心枢纽ITBBU',
          'Equipment=1,RiCable=2',
          'Equipment=1,ReplaceableUnit=VBP_GHOST,RiPort=OF3',
          'Equipment=1,ReplaceableUnit=AAU_10,RiPort=OF2',
        ],
      ],
      NRCellDU: [
        ['子网', '网元ID', '网元名称', 'LDN', '小区标识', '用户标识', 'PCI', '频段指示'],
        ['101', '2001', '核心枢纽ITBBU', 'GNBDUFunction=1,NRCellDU=1', '1', 'NR-Cell-A', '120', '78'],
        ['101', '2001', '核心枢纽ITBBU', 'GNBDUFunction=1,NRCellDU=2', '1', 'NR-Cell-Dup', '1200', '78'],
        ['101', '2001', '核心枢纽ITBBU', 'GNBDUFunction=1,NRCellDU=3', '3', 'NR-Cell-C', '305', '78'],
        ['101', '2002', '城西广场ITBBU', 'GNBDUFunction=1,NRCellDU=1', '1', 'NR-West-1', '500', '78'],
      ],
      DUEUtranCellFDDLTE: [
        ['子网', '网元ID', '网元名称', 'LDN', '小区标识', '小区状态'],
        ['101', '2001', '核心枢纽ITBBU', 'ENBDUFunction=1,DULTE=1,DUEUtranCellFDDLTE=10', '10', 'ACTIVE'],
        ['101', '2001', '核心枢纽ITBBU', 'ENBDUFunction=1,DULTE=1,DUEUtranCellFDDLTE=11', '11', 'ACTIVE'],
      ],
      CUEUtranCellFDDLTE: [
        ['子网', '网元ID', '网元名称', 'LDN', '小区标识', '用户标识', '频段指示', '小区状态'],
        ['101', '2001', '核心枢纽ITBBU', 'ENBCUCPFunction=1,CULTE=1,CUEUtranCellFDDLTE=10', '10', 'LTE-10', '3', 'ACTIVE'],
        ['101', '2001', '核心枢纽ITBBU', 'ENBCUCPFunction=1,CULTE=1,CUEUtranCellFDDLTE=11', '11', 'LTE-11', '99', 'LOCKED'],
      ],
      PowerUnit: [
        ['子网', '网元ID', '网元名称', 'LDN', '额定功率', '当前负载', '关联硬件'],
        ['101', '2001', '核心枢纽ITBBU', 'Power=1,PowerUnit=1', '1000', '800', 'Equipment=1,ReplaceableUnit=VBP_1_6'],
        ['101', '2001', '核心枢纽ITBBU', 'Power=1,PowerUnit=2', '500', '650', 'Equipment=1,ReplaceableUnit=AAU_10'],
      ],
    });

    const dictPath = path.join(tmpDir, 'dicts.xlsx');
    writeWorkbook(dictPath, {
      itbbu_equip_type: [
        ['设备名称', '设备类型', '光口数'],
        ['VBPd04', '基带板', '6'],
        ['VBPc5', '基带板', '6'],
        ['A9611A', 'AAU', '2'],
      ],
    });

    // Build a full Stage 2 YAML + SQL Rule Pack
    const packDir = path.join(tmpDir, 'demo_mo_pack');
    fs.mkdirSync(path.join(packDir, 'queries'), { recursive: true });

    fs.writeFileSync(
      path.join(packDir, 'manifest.yaml'),
      `id: demo-mo-audit
name: MO 参数综合核查规则包
version: 2.0.0
description: Stage 2 YAML + SQL 规则包端到端测试
platforms: [ITBBU, SDR]
auto_dangling_check: true
sources:
  - table: dict_itbbu_equip
    sheet: itbbu_equip_type
    optional: true
    fallback_cols: [设备名称, 设备类型, 光口数]
mo_schema: mo_schema.yaml
rules:
  - rules.yaml
queries:
  - queries/01_equip_audit.sql
views: views.yaml
`,
      'utf-8'
    );

    fs.writeFileSync(
      path.join(packDir, 'mo_schema.yaml'),
      `nodes:
  - moc: /ManagedElement/Power/PowerUnit
    platform: ITBBU
    label: 电源模块
    ref_cols: [关联硬件]
`,
      'utf-8'
    );

    fs.writeFileSync(
      path.join(packDir, 'rules.yaml'),
      `rules:
  - id: nr_pci_range
    title: NR 小区 PCI 取值越界核查
    severity: ERROR
    type: range
    moc: /ManagedElement/GNBDUFunction/NRCellDU
    field: PCI
    assert:
      gte: 0
      lte: 1007
    select_cols: [用户标识, 频段指示]

  - id: lte_band_enum
    title: FDD LTE 频段合法性核查
    severity: WARN
    type: enum
    moc: /ManagedElement/ENBCUCPFunction/CULTE/CUEUtranCellFDDLTE
    field: 频段指示
    assert:
      in: ['1', '3', '5', '8']
    select_cols: [用户标识]

  - id: nr_cell_id_unique
    title: 同网元 NR 小区标识重复冲突
    severity: ERROR
    type: unique
    moc: /ManagedElement/GNBDUFunction/NRCellDU
    fields: [小区标识]
    per_ne: true
    select_cols: [用户标识]

  - id: power_overload
    title: 电源模块负载超额定功率核查
    severity: ERROR
    type: expr
    moc: /ManagedElement/Power/PowerUnit
    fail_where: 'TRY_CAST("当前负载" AS DOUBLE) > TRY_CAST("额定功率" AS DOUBLE)'
    select_cols: [额定功率, 当前负载]
    message: 电源模块当前负载大于额定功率

  - id: cable_upper_ref_check
    title: 光纤上级接口硬件引用完整性核查
    severity: ERROR
    type: ref_integrity
    moc: /ManagedElement/Equipment/RiCable
    ref_field: 上级无线接口
    target_moc: /ManagedElement/Equipment/ReplaceableUnit
    strip_port: true

  - id: cu_du_state_consistency
    title: FDD LTE CU 与 DU 小区状态一致性核查
    severity: WARN
    type: cross_table_compare
    moc: /ManagedElement/ENBCUCPFunction/CULTE/CUEUtranCellFDDLTE
    join_moc: /ManagedElement/ENBDUFunction/DULTE/DUEUtranCellFDDLTE
    join_on: [小区标识]
    left_field: 小区状态
    right_field: 小区状态
    compare_op: '='

  - id: ne_nr_cell_count_cap
    title: 单网元 NR 小区数阈值核查
    severity: INFO
    type: group_threshold
    moc: /ManagedElement/GNBDUFunction/NRCellDU
    group_by: [_ne_id]
    agg: count
    assert:
      lte: 2

  - id: sdr_unloaded_graceful_skip
    title: SDR LTE 小区核查（未导入时应优雅跳过）
    severity: WARN
    type: range
    moc: /ManagedElement/ENBFunctionFDD/EUtranCellFDD
    platform: SDR
    field: pci
    assert:
      gte: 0
      lte: 503
`,
      'utf-8'
    );

    fs.writeFileSync(
      path.join(packDir, 'queries', '01_equip_audit.sql'),
      `-- @view id=equip_port_summary title="硬件与光口汇总报表"
-- @export sheet="硬件光口汇总"
SELECT
  ru._ne_id AS "_ne_id",
  ru."网元名称" AS "网元名称",
  ru."对象标识" AS "硬件标识",
  ru."设备名称" AS "型号",
  COALESCE(d."设备类型", '未映射') AS "设备类型",
  COALESCE(d."光口数", '0') AS "光口数"
FROM mo_itbbu_replaceableunit ru
LEFT JOIN dict_itbbu_equip d
  ON TRIM(ru."设备名称") = TRIM(d."设备名称")
ORDER BY ru._ne_id, ru."对象标识";
`,
      'utf-8'
    );

    fs.writeFileSync(
      path.join(packDir, 'views.yaml'),
      `views:
  - id: power_unit_overview
    title: 电源模块配置一览
    export_sheet: 电源模块一览
    moc: /ManagedElement/Power/PowerUnit
    columns:
      - 网元ID
      - 网元名称
      - LDN
      - 额定功率
      - 当前负载
      - expr: 'TRY_CAST("额定功率" AS DOUBLE) - TRY_CAST("当前负载" AS DOUBLE)'
        as: 剩余功率
    order_by: '"网元ID", "LDN"'

viz_panels:
  - id: power_bar
    title: 电源负载分布
    viz_type: chart
    chart_kind: bar
    source_view: power_unit_overview
    config:
      x: LDN
      y: 当前负载

ne_panels:
  - id: ne_equip_panel
    title: 网元硬件光口清单
    panel_type: table
    source_view: equip_port_summary
`,
      'utf-8'
    );

    console.log('[pack-test] 2. Running preflight + executeBuild on Rule Pack folder...');
    const preflight = await engine.preflight(packDir, [itbbuPath, dictPath]);
    assert.equal(preflight.template.templateKind, 'rule-pack');
    assert.equal(preflight.template.rulePackMeta?.id, 'demo-mo-audit');
    assert.equal(preflight.mappings.length, 1);
    assert.equal(preflight.mappings[0].status, 'MATCHED');

    const confirmedMappings: ConfirmedSourceMapping[] = preflight.mappings.map((m) => ({
      table: m.directive.table,
      candidateId: m.matchedCandidateId,
      candidateIds: m.matchedCandidateIds,
      headerRowIndex: m.headerRowIndex,
    }));

    const summary = await engine.executeBuild(packDir, confirmedMappings);
    assert.equal(summary.capabilities.mode, 'rule-pack');
    assert.equal(summary.neCount, 2, 'Fallback v_ui_ne_list should discover 2 NEs');
    assert.equal(summary.capabilities.vizPanels.length, 1, 'viz_panels from views.yaml should load');
    assert.equal(summary.capabilities.nePanels.length, 1, 'ne_panels from views.yaml should load');

    // Verify mo_schema.yaml recognized PowerUnit (not flagged as auto-discovered) & indexed 关联硬件
    const powerCat = summary.moCatalog?.find((c) => c.moClass === 'PowerUnit');
    assert.ok(powerCat, 'PowerUnit should exist in MO catalog');
    assert.equal(powerCat.isAutoDiscovered, false, 'PowerUnit declared in mo_schema.yaml');
    assert.ok(powerCat.refColumns.includes('关联硬件'), 'PowerUnit custom ref_cols should be indexed');

    // Verify every compiled YAML rule result
    const checkCount = (id: string) => summary.checks.find((c) => c.id === id)?.rowCount;
    assert.equal(checkCount('nr_pci_range'), 1, 'PCI=1200 should violate 0..1007');
    assert.equal(checkCount('lte_band_enum'), 1, 'Band=99 should violate enum');
    assert.equal(checkCount('nr_cell_id_unique'), 2, 'Duplicate 小区标识=1 on NE 101-2001 should flag both rows');
    assert.equal(checkCount('power_overload'), 1, 'PowerUnit=2 (650 > 500) should trigger expr rule');
    assert.equal(checkCount('cable_upper_ref_check'), 1, 'RiCable=2 pointing to VBP_GHOST should trigger ref_integrity');
    assert.equal(checkCount('cu_du_state_consistency'), 1, 'Cell 11 CU=LOCKED vs DU=ACTIVE should trigger cross_table_compare');
    assert.equal(checkCount('ne_nr_cell_count_cap'), 1, 'NE 101-2001 has 3 NR cells (>2)');
    assert.equal(checkCount('auto_dangling_refs'), 1, 'Auto dangling check should catch VBP_GHOST');

    // Verify graceful skip of SDR rule when SDR sheets not imported
    const skippedRule = summary.compiledRules?.find((r) => r.id === 'sdr_unloaded_graceful_skip');
    assert.ok(skippedRule, 'Skipped rule should be recorded in compiledRules');
    assert.equal(skippedRule.status, 'SKIPPED');
    assert.ok(summary.warnings.some((w) => w.includes('sdr_unloaded_graceful_skip')));

    // Verify SQL query view + YAML declarative view both materialized cleanly
    const equipView = summary.views.find((v) => v.id === 'equip_port_summary');
    assert.ok(equipView && equipView.rowCount === 3, 'SQL query view should join MO + dict cleanly');
    const powerView = summary.views.find((v) => v.id === 'power_unit_overview');
    assert.ok(powerView && powerView.rowCount === 2, 'YAML declarative view should materialize 2 rows');

    // Verify dataset paging & Excel export
    const powerRows = await engine.queryDataset({
      tableName: powerView.tableName,
      page: 1,
      pageSize: 20,
    });
    assert.equal(powerRows.total, 2);
    assert.equal(Number(powerRows.rows[1]['剩余功率']), -150);

    const outXlsx = path.join(tmpDir, 'pack_report.xlsx');
    const expRes = await exportDatasetsToExcel(engine, outXlsx);
    assert.equal(expRes.canceled, false);
    assert.ok(fs.existsSync(outXlsx), 'Excel export should succeed for Rule Pack datasets');

    console.log('[pack-test] 3. Verifying direct manifest.yaml execution without prior preflight...');
    const directSummary = await engine.executeRulePack(
      path.join(packDir, 'manifest.yaml'),
      undefined,
      [itbbuPath, dictPath]
    );
    assert.equal(directSummary.checks.length, summary.checks.length);
    assert.equal(directSummary.views.length, summary.views.length);

    console.log(
      `  ✓ All 7 YAML rule types, mo_schema.yaml custom MO, hybrid queries/*.sql, views.yaml & graceful skipping passed!`
    );
    console.log('\nALL RULE PACK STAGE 2 TESTS PASSED ✓');
  } finally {
    engine.destroy();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('RULE PACK TEST FAILED:', err);
  process.exit(1);
});

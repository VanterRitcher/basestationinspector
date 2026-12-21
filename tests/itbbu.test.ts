import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { BoardRatCapacity, RfCarrierSummaryItem } from '../shared/types';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';
import { exportDatasetsToExcel } from '../electron/worker/excelExporter';

async function main() {
  const itbbuDir = path.resolve(__dirname, '..', 'examples', 'itbbu_inspection');
  const sqlPath = path.join(itbbuDir, 'template_itbbu_inspection.sql');
  const dataFilePaths = fs
    .readdirSync(itbbuDir)
    .filter((f) => /\.xlsx$/i.test(f))
    .sort()
    .map((f) => path.join(itbbuDir, f));

  console.log('[itbbu-test] 1. Preflight worksheet-name indexing (ignoring arbitrary file names & unused sheets)...');
  const engine = new InMemoryDuckDBEngine();
  const pf = await engine.preflight(sqlPath, dataFilePaths);

  assert.equal(pf.template.templateName, 'itbbu信息核查');
  assert.equal(pf.template.sources.length, 11, 'Should parse 11 @source worksheet directives (with CPList, without bp_cap)');
  assert.equal(
    pf.template.sources.some((s) => s.sheet === 'bp_cap'),
    false,
    'bp_cap must be removed from template'
  );
  assert.equal(
    pf.template.sources.some((s) => s.sheet === 'CPList'),
    true,
    'CPList must be declared in template'
  );
  assert.equal(pf.candidates.length, 12, '3 workbooks contain 12 total sheets (11 needed + 1 ignored)');

  for (const m of pf.mappings) {
    assert.equal(
      m.status,
      'MATCHED',
      `Worksheet ${m.directive.sheet} (${m.directive.table}) should match cleanly, got ${m.status}: ${m.matchReason}`
    );
  }
  console.log('  ✓ All 11 worksheets matched by sheet name regardless of file name (1 unused sheet skipped)');

  console.log('[itbbu-test] 2. Executing itbbu信息核查 in pure :memory: DuckDB...');
  const summary = await engine.executeBuild(
    sqlPath,
    pf.mappings.map((m) => ({
      table: m.directive.table,
      candidateId: m.matchedCandidateId,
      candidateIds: m.matchedCandidateIds,
      headerRowIndex: m.headerRowIndex,
    }))
  );

  assert.equal(summary.warnings.length, 0, `Expected 0 contract view warnings, got: ${summary.warnings.join('; ')}`);
  assert.equal(summary.neCount, 2, 'Two NEs with same meid=123456 in subnets 101 & 102 must remain distinct');
  assert.equal(summary.checks.length, 5);
  assert.equal(summary.views.length, 4, 'Should include 容量核查 + 3 summary views');

  const capCheckView = summary.views.find((v) => v.id === 'view_capacity_check');
  assert.ok(capCheckView && capCheckView.title === '容量核查', 'Must materialize 容量核查 report');

  const capRows = await engine.queryDataset({
    tableName: capCheckView.tableName,
    page: 1,
    pageSize: 50,
    sortBy: '基带板型号',
    sortDir: 'asc',
  });
  assert.deepEqual(
    capRows.columns,
    ['网元id', '基带板型号', '支持能力', '个数', '总容量', '已开通', '剩余容量'],
    '容量核查 must expose exact 7 requested columns without internal _ne_id'
  );
  assert.ok(capRows.rows.every((r) => Boolean(r._ne_id)), 'Every 容量核查 row must carry internal _ne_id for jump');

  // Verify Solution A: multi-board heterogeneous pool (BF-3: VBPc5 + VBPe01) is aggregated as ONE pool row
  // instead of splitting by single board and subtracting whole-pool carriers from each board!
  assert.equal(
    capRows.total,
    3,
    'Expected 3 容量核查 rows: NE101 BF-3 pool (2 boards), NE101 VBP_1_7 standalone (1 board), NE102 VBP_1_3 standalone (1 board)'
  );
  const bf3Row = capRows.rows.find(
    (r) => r._ne_id === '101-123456' && String(r['基带板型号']).includes('BF-3')
  );
  assert.ok(bf3Row, 'Must have aggregated multi-board pool row for BF-3');
  assert.equal(bf3Row['基带板型号'], 'VBPc5 + VBPe01 (基带池 BF-3)');
  assert.equal(bf3Row['支持能力'], 'VBPc5[NR 100M 4; FDL 20M 4; NB 0.18M 3] + VBPe01[NR 100M 8]');
  assert.equal(Number(bf3Row['个数']), 2);
  assert.equal(bf3Row['总容量'], 'NR 100M 12; FDL 20M 4; NB 0.18M 3');
  assert.equal(bf3Row['已开通'], 'TNR 100M 3');
  assert.equal(bf3Row['剩余容量'], 'NR 100M 剩9 (900M); FDL 20M 剩4 (80M); NB 0.18M 剩3 (0.54M)');

  const vbp7CapRow = capRows.rows.find(
    (r) => r._ne_id === '101-123456' && r['基带板型号'] === 'VBPc5'
  );
  assert.ok(vbp7CapRow, 'Standalone VBP_1_7 must stay separate from BF-3 multi-board pool');
  assert.equal(Number(vbp7CapRow['个数']), 1);
  assert.equal(vbp7CapRow['总容量'], 'NR 100M 2; FDL 20M 2; NB 0.18M 3');
  assert.equal(vbp7CapRow['已开通'], 'TNR 100M 1; FDL 20M 3; NB 0.18M 1');
  assert.equal(vbp7CapRow['剩余容量'], 'NR 100M 剩1 (100M); FDL 超配 -1载/-20M; NB 0.18M 剩2 (0.36M)');

  // Verify column filtering on 容量核查
  const capFiltered = await engine.queryDataset({
    tableName: capCheckView.tableName,
    page: 1,
    pageSize: 50,
    filters: { 基带板型号: { values: ['VBPc5'] } },
  });
  assert.equal(capFiltered.total, 1);
  assert.ok(capFiltered.rows.every((r) => r['基带板型号'] === 'VBPc5'));

  // Verify Excel export of 容量核查 excludes _ne_id
  const tmpXlsx = path.join(os.tmpdir(), `bsi_cap_check_${Date.now()}.xlsx`);
  try {
    await exportDatasetsToExcel(engine, tmpXlsx, ['view_capacity_check']);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tmpXlsx);
    const ws = wb.getWorksheet('容量核查');
    assert.ok(ws, 'Exported workbook must contain sheet 容量核查');
    const exportedHeaders = (ws.getRow(1).values as unknown[]).slice(1);
    assert.deepEqual(exportedHeaders, ['网元id', '基带板型号', '支持能力', '个数', '总容量', '已开通', '剩余容量']);
  } finally {
    if (fs.existsSync(tmpXlsx)) fs.unlinkSync(tmpXlsx);
  }

  const chkOrphan = summary.checks.find((c) => c.id === 'chk_orphan_rf');
  const chkOverCap = summary.checks.find((c) => c.id === 'chk_over_capacity');
  const chkCross = summary.checks.find((c) => c.id === 'chk_cross_board_ref');
  assert.equal(chkOrphan?.rowCount, 1, 'Expected 1 orphan RF (RRU_ORPHAN_99)');
  assert.equal(chkOverCap?.rowCount, 1, 'Expected 1 BBU over-capacity RAT item (BF_8 FDL 3 carriers > 2); RF units excluded');
  assert.equal(chkCross?.rowCount, 1, 'Expected 1 cross-board carrier (AAU_301 -> BF_8/VBP_1_7)');
  assert.equal(chkCross?.level, 'INFO', 'Cross-board check must be INFO (normal config hint)');
  console.log(
    `  ✓ Built in ${summary.durationMs}ms (NEs=${summary.neCount}, orphan=${chkOrphan?.rowCount}, bbuOverCap=${chkOverCap?.rowCount}, crossInfo=${chkCross?.rowCount})`
  );

  console.log('[itbbu-test] 3. Verifying NE list sorting & sector-list column removal...');
  const neListAsc = await engine.queryNeList({ page: 1, pageSize: 20, sortBy: '载波总数', sortDir: 'asc' });
  assert.equal(neListAsc.dynamicColumns.includes('扇区对象列表'), false, '扇区对象列表 must not be in NE list');
  assert.equal(neListAsc.dynamicColumns.includes('网元类型'), true, '网元类型 must be present in NE list');
  assert.equal(neListAsc.dynamicColumns.includes('跨板基带数'), true, '跨板基带数 should replace 跨板预警数');
  assert.equal(neListAsc.items.find((i) => i.ne_id === '101-123456')?.ext['网元类型'], 'ITBBU(NR+FDD+NB)');
  assert.deepEqual(
    neListAsc.items.map((i) => i.ne_id),
    ['102-123456', '101-123456'],
    'Sorting by 载波总数 asc should put 2-carrier NE before 8-carrier NE'
  );
  const neListDesc = await engine.queryNeList({ page: 1, pageSize: 20, sortBy: '载波总数', sortDir: 'desc' });
  assert.deepEqual(
    neListDesc.items.map((i) => i.ne_id),
    ['101-123456', '102-123456'],
    'Sorting by 载波总数 desc should put 8-carrier NE first'
  );
  const neFiltered = await engine.queryNeList({
    page: 1,
    pageSize: 20,
    filters: { 网元类型: { values: ['ITBBU(NR)'] } },
  });
  assert.equal(neFiltered.total, 1);
  assert.equal(neFiltered.items[0].ne_id, '102-123456');
  console.log('  ✓ NE list column cleanup, sorting, per-column filtering & 容量核查 export verified');

  console.log('[itbbu-test] 4. Verifying per-RAT BBU capacity, RF active carriers (no cap check), and FDL/NB ingestion...');
  const topo = await engine.queryNeTopology('101-123456');

  // BBU boards: VBP_1_7 has MULTI_COMPACT (NR_2_100;FDL_2_20;NB_3_0.18) -> FDL over-capacity (3 > 2)
  assert.equal(topo.boards.length, 3);
  const vbp7 = topo.boards.find((b) => b.board_id === 'VBP_1_7');
  const vbp7Rats = (vbp7?.ext['rat_capacities'] ?? []) as BoardRatCapacity[];
  assert.equal(vbp7Rats.length, 3, 'VBP_1_7 should have 3 RAT capacity rows (NR, FDL, NB)');
  const fdlRat = vbp7Rats.find((r) => r.tech === 'FDL');
  assert.equal(fdlRat?.cfg_carriers, 3);
  assert.equal(fdlRat?.cap_spec_label, '2×20M');
  assert.equal(fdlRat?.is_over, true);
  const nbRat = vbp7Rats.find((r) => r.tech === 'NB');
  assert.equal(nbRat?.cfg_carriers, 1);
  assert.equal(nbRat?.cfg_bw_label, '0.18M');
  assert.equal(nbRat?.cap_spec_label, '3×0.18M');
  assert.equal(nbRat?.is_over, false);

  // RF units: NO capacity check, show active carriers (tech, bw_label, count)
  assert.equal(topo.rfUnits.length, 11);
  const rru4g = topo.rfUnits.find((r) => r.rf_id === 'RRU_4G_1');
  assert.equal(rru4g?.configured_ratio, 0, 'RF unit must not perform capacity check');
  assert.equal(rru4g?.alerts.length, 0, 'RF unit must not emit over-capacity alert');
  const rru4gCarriers = (rru4g?.ext['carriers_summary'] ?? []) as RfCarrierSummaryItem[];
  assert.equal(rru4gCarriers.length, 2, 'RRU_4G_1 should summarize FDL 20M×3 and NB 0.18M×1');
  const fdlSummary = rru4gCarriers.find((c) => c.tech === 'FDL');
  assert.equal(fdlSummary?.bw_label, '20M');
  assert.equal(fdlSummary?.count, 3);
  const nbSummary = rru4gCarriers.find((c) => c.tech === 'NB');
  assert.equal(nbSummary?.bw_label, '0.18M');
  assert.equal(nbSummary?.count, 1);

  // Cells: ALL 3 RATs loaded (4 TNR + 3 FDL using cid + 1 NB using cid=401 & 0.18M)
  assert.equal(topo.cells.length, 8);
  assert.equal(topo.cells.filter((c) => c.ext['制式'] === 'TNR').length, 4);
  const fdlCells = topo.cells.filter((c) => c.ext['制式'] === 'FDL');
  assert.equal(fdlCells.length, 3);
  assert.deepEqual(
    fdlCells.map((c) => c.ext['小区ID']).sort(),
    ['301', '301', '303'],
    'FDD-LTE cells must read cell ID from cid'
  );
  // Verify FDD-LTE SuperCell detection via same cid + cpId (0 = PRIMARY, >0 = SECONDARY)
  const fdlScPrimary = fdlCells.find((c) => c.ext['小区ID'] === '301' && c.ext['cp_part_id'] === 0);
  const fdlScSecondary = fdlCells.find((c) => c.ext['小区ID'] === '301' && c.ext['cp_part_id'] === 1);
  const fdlRegular = fdlCells.find((c) => c.ext['小区ID'] === '303');
  assert.ok(fdlScPrimary && fdlScSecondary, 'cid=301 should contain cpId=0 and cpId=1 members');
  assert.equal(fdlScPrimary.super_cell_id, 'FDL_SC_301');
  assert.equal(fdlScPrimary.super_role, 'PRIMARY', 'fdd_lte_cp cpId=0 must designate PRIMARY supercell member');
  assert.equal(fdlScSecondary.super_cell_id, 'FDL_SC_301');
  assert.equal(fdlScSecondary.super_role, 'SECONDARY', 'fdd_lte_cp cpId>0 must designate SECONDARY supercell member');
  assert.equal(fdlScPrimary.super_cell_name, fdlScSecondary.super_cell_name, 'SuperCell members must share unified super_cell_name');
  assert.equal(fdlRegular?.super_cell_id, null, 'Single-row FDD-LTE cid=303 (even with cpId=0) must NOT become a supercell');
  assert.equal(fdlRegular?.super_role, 'NONE');
  const nbCell = topo.cells.find((c) => c.ext['制式'] === 'NB');
  assert.equal(nbCell?.ext['小区ID'], '401', 'NB cell must read cell ID from cid');
  assert.equal(nbCell?.ext['载波ID'], '—', 'NB cell has no NR carrier ID');
  assert.equal(nbCell?.configured_bandwidth, '0.18M', 'NB bandwidth 0.18M must not truncate to 0M');

  // Verify CPList authoritative SuperCell primary/secondary role:
  // In CPList fixture, Cell 101 has Carrier 2 -> part 0 (PRIMARY) and Carrier 1 -> part 1 (SECONDARY)
  const scCarrier2 = topo.cells.find((c) => c.ext['小区ID'] === '101' && c.ext['载波ID'] === '2');
  const scCarrier1 = topo.cells.find((c) => c.ext['小区ID'] === '101' && c.ext['载波ID'] === '1');
  assert.equal(scCarrier2?.super_cell_id, 'NR_SC_101');
  assert.equal(scCarrier2?.super_role, 'PRIMARY', 'CPList 小区部分标识=0 must designate PRIMARY');
  assert.equal(scCarrier2?.ext['cp_part_id'], 0);
  assert.equal(scCarrier2?.trace.length, 2, 'Matched CPList carrier should include both nrCell and CPList trace');
  assert.equal(scCarrier1?.super_cell_id, 'NR_SC_101');
  assert.equal(scCarrier1?.super_role, 'SECONDARY', 'CPList 小区部分标识=1 must designate SECONDARY');
  assert.equal(scCarrier1?.ext['cp_part_id'], 1);

  const crossCell = topo.cells.find((c) => c.ext['小区ID'] === '103');
  assert.equal(crossCell?.is_cross_board, true);
  assert.equal(crossCell?.alerts[0]?.level, 'INFO');

  engine.destroy();
  console.log('  ✓ CPList SuperCell roles, capacity-only BBU check, RF carrier summary, and FDL/NB cid verified!');
  console.log('\nALL ITBBU TESTS PASSED ✓');
}

main().catch((err) => {
  console.error('\nITBBU TEST FAILED:', err);
  process.exit(1);
});

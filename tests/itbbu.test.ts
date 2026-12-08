import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';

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
  const pf = engine.preflight(sqlPath, dataFilePaths);

  assert.equal(pf.template.templateName, 'itbbu信息核查');
  assert.equal(pf.template.sources.length, 9, 'Should parse 9 @source worksheet directives');
  assert.equal(pf.candidates.length, 10, '3 workbooks contain 10 total sheets (9 needed + 1 ignored)');

  for (const m of pf.mappings) {
    assert.equal(
      m.status,
      'MATCHED',
      `Worksheet ${m.directive.sheet} (${m.directive.table}) should match cleanly, got ${m.status}: ${m.matchReason}`
    );
  }
  console.log('  ✓ All 9 worksheets matched by sheet name regardless of file name (1 unused sheet skipped)');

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
  assert.equal(summary.views.length, 3);

  const chkOrphan = summary.checks.find((c) => c.id === 'chk_orphan_rf');
  const chkOverCap = summary.checks.find((c) => c.id === 'chk_over_capacity');
  const chkCross = summary.checks.find((c) => c.id === 'chk_cross_board_ref');
  assert.equal(chkOrphan?.rowCount, 1, 'Expected 1 orphan RF (RRU_ORPHAN_99)');
  assert.equal(chkOverCap?.rowCount, 2, 'Expected 2 over-capacity RFs (RRU_4G_1: 70M/60M and AAU_301: 250M/200M)');
  assert.equal(chkCross?.rowCount, 1, 'Expected 1 cross-board carrier (AAU_301 -> BF_8/VBP_1_7)');
  console.log(
    `  ✓ Built in ${summary.durationMs}ms (NEs=${summary.neCount}, orphan=${chkOrphan?.rowCount}, overCap=${chkOverCap?.rowCount}, cross=${chkCross?.rowCount})`
  );

  console.log('[itbbu-test] 3. Verifying subnet+meid isolation, LDN/RiPort synthesis, multi-board pool & multi-RAT cells...');
  const neList = await engine.queryNeList({ page: 1, pageSize: 20 });
  assert.deepEqual(
    neList.items.map((i) => i.ne_id),
    ['101-123456', '102-123456']
  );

  const topo = await engine.queryNeTopology('101-123456');
  // Pools: BF-3 (multi-board 400+800=1200M) and BF_8 (single-board 400M)
  assert.equal(topo.pools.length, 2);
  const bf3 = topo.pools.find((p) => p.pool_id === 'BF-3');
  assert.equal(bf3?.total_capacity, '1200M');
  assert.equal(bf3?.configured_capacity, '300M');

  // Boards: VBP_1_4, VBP_1_8 (in pool BF-3), VBP_1_7 (standalone); VSW_1_1 excluded from RF topology
  assert.equal(topo.boards.length, 3);
  const vbp8 = topo.boards.find((b) => b.board_id === 'VBP_1_8');
  assert.equal(vbp8?.pool_id, 'BF-3');
  assert.ok(vbp8?.ports.some((p) => p.port_no === 'OF1'));
  assert.ok(vbp8?.ports.some((p) => p.port_no === 'OF2'));

  // RF Units: 206, 211, 216, AAU_301, RRU_4G_1, PB_20, PRRU_201..204, RRU_ORPHAN_99 = 11 units
  assert.equal(topo.rfUnits.length, 11);
  const rru206 = topo.rfUnits.find((r) => r.rf_id === '206');
  assert.equal(rru206?.label, '饭堂NR-RRU305-5NJBB112');
  assert.equal(rru206?.ext['设备名称(型号)'], 'R9254 S8500(A6A)');
  const rru4g = topo.rfUnits.find((r) => r.rf_id === 'RRU_4G_1');
  assert.ok(rru4g && rru4g.configured_ratio > 1, 'RRU_4G_1 should be over capacity (70M/60M)');

  // Fibers: 10 RiCable rows for NE 101-123456 with recursive hop calculation
  assert.equal(topo.fibers.length, 10);
  const hop2Cascade = topo.fibers.find((f) => f.source_node === '206' && f.target_node === '211');
  assert.equal(hop2Cascade?.hop_no, 2, '206 -> 211 cascade should be hop 2');
  const pbChild = topo.fibers.find((f) => f.source_node === 'PB_20' && f.target_node === 'PRRU_201');
  assert.equal(pbChild?.hop_no, 2, 'PB_20 -> PRRU_201 should be hop 2');

  // Cells: 4 NR + 3 FDD-LTE + 1 NB-IoT = 8 carriers
  assert.equal(topo.cells.length, 8);
  const multiRruCarrier = topo.cells.find((c) => c.ext['小区ID'] === '101' && c.ext['载波ID'] === '1');
  assert.deepEqual(multiRruCarrier?.rf_ids, ['206', '211', '216']);
  assert.equal(multiRruCarrier?.super_role, 'PRIMARY');
  assert.equal(multiRruCarrier?.is_cross_board, false);

  const superSecondary = topo.cells.find((c) => c.ext['小区ID'] === '101' && c.ext['载波ID'] === '2');
  assert.equal(superSecondary?.super_role, 'SECONDARY');
  assert.equal(superSecondary?.super_cell_id, multiRruCarrier?.super_cell_id);

  const crossCell = topo.cells.find((c) => c.ext['小区ID'] === '103');
  assert.equal(crossCell?.is_cross_board, true, 'Cell 103 should detect cross-board (phy=VBP_1_4, ref=VBP_1_7)');
  assert.equal(crossCell?.phy_board_id, 'VBP_1_4');
  assert.equal(crossCell?.ref_board_id, 'VBP_1_7');

  const nbCell = topo.cells.find((c) => c.ext['制式'] === 'NB-IoT');
  assert.ok(nbCell, 'Should include NB-IoT carrier from nb_cp');

  engine.destroy();
  console.log('  ✓ All IT-BBU domain relationships, multi-RAT carriers, LDN/RiPort & bp_cap checks verified!');
  console.log('\nALL ITBBU TESTS PASSED ✓');
}

main().catch((err) => {
  console.error('\nITBBU TEST FAILED:', err);
  process.exit(1);
});

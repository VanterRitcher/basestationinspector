import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { InMemoryDuckDBEngine } from '../electron/worker/duckdbEngine';
import { exportDatasetsToExcel } from '../electron/worker/excelExporter';

async function main() {
  const rootDir = path.resolve(__dirname, '..');
  const examplesDir = path.join(rootDir, 'examples');
  const sqlPath = path.join(examplesDir, 'template_4g5g_inspection.sql');
  const dataFilePaths = fs
    .readdirSync(examplesDir)
    .filter((f) => f.endsWith('.csv'))
    .sort()
    .map((f) => path.join(examplesDir, f));

  console.log('[test] 1. Preflight scanning & smart header detection...');
  const engine = new InMemoryDuckDBEngine();
  const pf = await engine.preflight(sqlPath, dataFilePaths);

  assert.equal(pf.template.sources.length, 5, 'Should parse 5 @source directives');
  assert.equal(pf.template.checksCount, 3, 'Should parse 3 @check directives');
  assert.equal(pf.template.viewsCount, 2, 'Should parse 2 @view directives');
  assert.equal(pf.candidates.length, 5, 'Should scan 5 CSV candidates');

  for (const m of pf.mappings) {
    assert.equal(
      m.status,
      'MATCHED',
      `Source ${m.directive.table} should auto-match cleanly, got ${m.status}: ${m.matchReason}`
    );
    assert.equal(
      m.headerRowIndex,
      1,
      `Source ${m.directive.table} should skip line-1 banner and detect row index 1 (line 2)`
    );
  }
  console.log('  ✓ All 5 sources auto-matched with smart header row index = 1');

  console.log('[test] 2. Full in-memory DuckDB (:memory:) build & checks...');
  const summary = await engine.executeBuild(
    sqlPath,
    pf.mappings.map((m) => ({
      table: m.directive.table,
      candidateId: m.matchedCandidateId,
      headerRowIndex: m.headerRowIndex,
    }))
  );

  assert.equal(summary.warnings.length, 0, `Expected 0 view warnings, got: ${summary.warnings.join('; ')}`);
  assert.equal(summary.neCount, 2, 'Should load 2 NEs');
  assert.equal(summary.checks.length, 3, 'Should materialize 3 @check datasets');
  assert.equal(summary.views.length, 2, 'Should materialize 2 @view datasets');

  const chkOrphan = summary.checks.find((c) => c.id === 'chk_orphan_rf');
  const chkOverCap = summary.checks.find((c) => c.id === 'chk_over_capacity');
  const chkCross = summary.checks.find((c) => c.id === 'chk_cross_board_ref');
  assert.equal(chkOrphan?.rowCount, 1, 'Expected 1 orphan RF unit');
  assert.equal(chkOverCap?.rowCount, 2, 'Expected 2 over-capacity items (B0_S4 + RRU_1)');
  assert.equal(chkCross?.rowCount, 2, 'Expected 2 cross-board cells');
  console.log(
    `  ✓ Build succeeded in ${summary.durationMs}ms (checks: orphan=${chkOrphan?.rowCount}, overCap=${chkOverCap?.rowCount}, cross=${chkCross?.rowCount})`
  );

  console.log('[test] 3. Querying NE list & 6 UI contract views...');
  const neList = await engine.queryNeList({ page: 1, pageSize: 20 });
  assert.equal(neList.total, 2);
  assert.ok(neList.dynamicColumns.includes('网元名称'));
  assert.ok(neList.dynamicColumns.includes('核查ERROR数'));

  const topo = await engine.queryNeTopology('NE_HZ_001');
  assert.equal(topo.pools.length, 1);
  assert.equal(topo.pools[0].total_capacity, '1200M');
  assert.equal(topo.boards.length, 3);
  const boardOver = topo.boards.find((b) => b.board_id === 'B0_S4');
  assert.ok(boardOver && boardOver.configured_ratio > 1, 'B0_S4 should be over capacity');
  assert.ok(boardOver.trace[0]?.row === 5, `B0_S4 trace row should be 5, got ${boardOver.trace[0]?.row}`);

  assert.equal(topo.rfUnits.length, 10);
  assert.equal(topo.fibers.length, 9);
  assert.equal(topo.cells.length, 7);

  const superPrimary = topo.cells.find((c) => c.cell_id === 'CELL_NR_1');
  assert.equal(superPrimary?.super_role, 'PRIMARY');
  assert.equal(superPrimary?.is_cross_board, true);

  const indoorCell = topo.cells.find((c) => c.cell_id === 'CELL_NR_INDOOR');
  assert.equal(indoorCell?.rf_ids.length, 4, 'Indoor cell should combine 4 pRRUs');
  console.log('  ✓ All 6 v_ui_* contract views verified with exact trace row numbers');

  console.log('[test] 4. ExcelJS multi-sheet export with red anomaly highlight...');
  const tmpXlsx = path.join(os.tmpdir(), `bsi_test_export_${Date.now()}.xlsx`);
  try {
    const exp = await exportDatasetsToExcel(engine, tmpXlsx);
    assert.equal(exp.canceled, false);
    assert.equal(exp.sheetCount, 5);
    assert.ok(fs.existsSync(tmpXlsx), 'Exported xlsx file must exist');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tmpXlsx);
    assert.equal(wb.worksheets.length, 5);
    const orphanSheet = wb.getWorksheet('异常-孤立射频单元');
    assert.ok(orphanSheet, 'Should contain sheet 异常-孤立射频单元');
    const row2Fill = orphanSheet.getRow(2).getCell(1).fill as ExcelJS.FillPattern;
    assert.equal(row2Fill?.fgColor?.argb, 'FFFEE2E2', 'ERROR row should be highlighted in red');
    console.log('  ✓ ExcelJS exported 5 styled sheets with red anomaly highlighting');
  } finally {
    if (fs.existsSync(tmpXlsx)) fs.unlinkSync(tmpXlsx);
  }

  console.log('[test] 5. Optional source fallback (0-row shell table without raw_prru_link)...');
  const partialFiles = dataFilePaths.filter((p) => !p.includes('pRRU'));
  const pf2 = await engine.preflight(sqlPath, partialFiles);
  const prruMatch = pf2.mappings.find((m) => m.directive.table === 'raw_prru_link');
  assert.equal(prruMatch?.status, 'OPTIONAL_EMPTY');
  const summary2 = await engine.executeBuild(
    sqlPath,
    pf2.mappings.map((m) => ({
      table: m.directive.table,
      candidateId: m.matchedCandidateId,
      headerRowIndex: m.headerRowIndex,
    }))
  );
  assert.equal(summary2.neCount, 2);
  const prruLoaded = summary2.loadedTables.find((t) => t.table === 'raw_prru_link');
  assert.equal(prruLoaded?.isFallbackEmpty, true);
  assert.equal(prruLoaded?.rowCount, 0);
  console.log('  ✓ Optional fallback empty table executed cleanly without SQL errors');

  console.log('[test] 6. Zero-Persistence verification & teardown...');
  engine.destroy();
  const workspaceFiles = fs.readdirSync(rootDir);
  const leakedDb = workspaceFiles.filter((f) => /\.(duckdb|sqlite|db)$/i.test(f));
  assert.equal(leakedDb.length, 0, `Zero persistence violated! Found: ${leakedDb.join(', ')}`);
  console.log('  ✓ Zero persistence verified (no .duckdb/.sqlite files created)');

  console.log('\nALL ENGINE TESTS PASSED ✓');
}

main().catch((err) => {
  console.error('\nENGINE TEST FAILED:', err);
  process.exit(1);
});

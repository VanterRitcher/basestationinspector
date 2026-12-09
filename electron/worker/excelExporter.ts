import ExcelJS from 'exceljs';
import type { ExportResult, ResultDatasetMeta } from '@shared/types';
import type { InMemoryDuckDBEngine } from './duckdbEngine';

function sanitizeSheetName(name: string, usedNames: Set<string>): string {
  // Excel sheet names: max 31 chars, cannot contain : \ / ? * [ ]
  let clean = name.replace(/[:\\/?*[\]]/g, '_').trim();
  if (!clean) clean = 'Sheet';
  clean = clean.slice(0, 28);
  let candidate = clean;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    candidate = `${clean.slice(0, 25)}_${suffix++}`;
  }
  usedNames.add(candidate);
  return candidate;
}

function detectRowSeverity(
  meta: ResultDatasetMeta,
  row: Record<string, unknown>
): 'ERROR' | 'WARN' | 'NORMAL' {
  if (meta.kind === 'check') {
    if (meta.level === 'ERROR') return 'ERROR';
    if (meta.level === 'WARN') return 'WARN';
  }

  for (const [key, val] of Object.entries(row)) {
    const k = key.toLowerCase();
    const s = String(val ?? '').trim();
    if (!s) continue;

    if (
      k.includes('level') ||
      k.includes('级别') ||
      k.includes('状态') ||
      k.includes('核查') ||
      k.includes('告警') ||
      k.includes('异常') ||
      k.includes('status')
    ) {
      if (/(ERROR|超配|异常|未匹配|孤立|冲突|失败)/i.test(s)) {
        return 'ERROR';
      }
      if (/(WARN|警告|预警)/i.test(s)) {
        return 'WARN';
      }
    }

    if (k.includes('ratio') || k.includes('占用率') || k.includes('占比')) {
      const numeric = parseFloat(s.replace('%', ''));
      if (Number.isFinite(numeric)) {
        const normalized = s.includes('%') ? numeric / 100 : numeric;
        if (normalized > 1.0) return 'ERROR';
      }
    }
  }

  return 'NORMAL';
}

export async function exportDatasetsToExcel(
  engine: InMemoryDuckDBEngine,
  outputPath: string,
  datasetIds?: string[]
): Promise<ExportResult> {
  const allMetas = engine.getDatasetMetas();
  const targetMetas =
    datasetIds && datasetIds.length > 0
      ? allMetas.filter((m) => datasetIds.includes(m.id))
      : allMetas;

  if (targetMetas.length === 0) {
    throw new Error('没有可导出的核查或统计数据集');
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'BaseStation-Inspector (Offline Static Inspector)';
  workbook.created = new Date();

  const usedSheetNames = new Set<string>();
  let totalRows = 0;

  for (const meta of targetMetas) {
    const sheetName = sanitizeSheetName(meta.exportSheet || meta.title, usedSheetNames);
    const sheet = workbook.addWorksheet(sheetName, {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    const rawRes = await engine.queryAllDatasetRows(meta.tableName);
    const columns = rawRes.columns.filter((c) => c !== '_ne_id');
    const rows = rawRes.rows;
    totalRows += rows.length;

    const headerRow = sheet.addRow(columns);
    headerRow.height = 24;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFF8FAFC' }, size: 11 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: meta.kind === 'check' ? 'FF1E293B' : 'FF0F172A' },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
      cell.border = {
        bottom: { style: 'thin', color: { argb: 'FF475569' } },
      };
    });

    // Track column display widths
    const colWidths = columns.map((c) => Math.max(12, Math.min(42, c.length * 2 + 4)));

    for (const rowObj of rows) {
      const vals = columns.map((col, idx) => {
        const v = rowObj[col];
        const str =
          v === null || v === undefined
            ? ''
            : typeof v === 'object'
              ? JSON.stringify(v)
              : String(v);
        colWidths[idx] = Math.min(48, Math.max(colWidths[idx], str.length + 4));
        return v === null || v === undefined
          ? ''
          : typeof v === 'object'
            ? JSON.stringify(v)
            : v;
      });

      const excelRow = sheet.addRow(vals);
      const severity = detectRowSeverity(meta, rowObj);

      if (severity === 'ERROR') {
        excelRow.eachCell({ includeEmpty: true }, (cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFEE2E2' },
          };
          cell.font = { color: { argb: 'FF991B1B' }, size: 10 };
        });
      } else if (severity === 'WARN') {
        excelRow.eachCell({ includeEmpty: true }, (cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFFEF3C7' },
          };
          cell.font = { color: { argb: 'FF92400E' }, size: 10 };
        });
      } else {
        excelRow.eachCell({ includeEmpty: true }, (cell) => {
          cell.font = { color: { argb: 'FF0F172A' }, size: 10 };
        });
      }
    }

    columns.forEach((_col, idx) => {
      sheet.getColumn(idx + 1).width = colWidths[idx];
    });

    if (columns.length > 0) {
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: Math.max(1, rows.length + 1), column: columns.length },
      };
    }
  }

  await workbook.xlsx.writeFile(outputPath);

  return {
    canceled: false,
    outputPath,
    sheetCount: targetMetas.length,
    totalRows,
  };
}

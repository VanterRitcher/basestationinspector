import yauzl, { type Entry, type ZipFile } from 'yauzl';
import { SaxesParser, type SaxesTagPlain } from 'saxes';

export interface XlsxSheetInfo {
  name: string;
  entryPath: string;
}

export interface StreamSheetResult {
  dimensionRows: number;
  rowsEmitted: number;
}

function normalizeZipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function resolveRelTarget(target: string): string {
  const clean = target.replace(/\\/g, '/').trim();
  if (clean.startsWith('/')) {
    return clean.replace(/^\/+/, '');
  }
  if (clean.startsWith('xl/')) {
    return clean;
  }
  const parts = ['xl', ...clean.split('/')];
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

function colRefToIndex(ref: string): number {
  let idx = 0;
  for (let i = 0; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    } else {
      break;
    }
  }
  return idx > 0 ? idx - 1 : -1;
}

function parseDimensionBottomRow(ref: string): number {
  const colon = ref.indexOf(':');
  const endRef = colon >= 0 ? ref.slice(colon + 1) : ref;
  const m = endRef.match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

function getAttr(tag: SaxesTagPlain, ...names: string[]): string {
  for (const n of names) {
    const v = tag.attributes[n];
    if (v !== undefined) return String(v);
  }
  return '';
}

function openZipIndex(filePath: string): Promise<{ zipFile: ZipFile; entries: Map<string, Entry> }> {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: false }, (err, zipFile) => {
      if (err || !zipFile) {
        reject(err ?? new Error(`无法打开 XLSX 文件: ${filePath}`));
        return;
      }
      const entries = new Map<string, Entry>();
      zipFile.on('entry', (entry: Entry) => {
        entries.set(normalizeZipPath(entry.fileName), entry);
        zipFile.readEntry();
      });
      zipFile.on('end', () => resolve({ zipFile, entries }));
      zipFile.on('error', (e) => {
        try {
          zipFile.close();
        } catch {
          // ignore
        }
        reject(e);
      });
      zipFile.readEntry();
    });
  });
}

function streamZipEntryXml(
  zipFile: ZipFile,
  entry: Entry,
  configureParser: (parser: SaxesParser, stop: () => void) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (err, readStream) => {
      if (err || !readStream) {
        reject(err ?? new Error(`无法读取压缩条目: ${entry.fileName}`));
        return;
      }

      const parser = new SaxesParser({ xmlns: false });
      let finished = false;

      const done = (error?: Error) => {
        if (finished) return;
        finished = true;
        readStream.removeAllListeners();
        // Keep a no-op error listener after destroy so Node never emits unhandled error
        readStream.on('error', () => {});
        try {
          readStream.destroy();
        } catch {
          // ignore
        }
        if (error) reject(error);
        else resolve();
      };

      const stop = () => done();
      configureParser(parser, stop);

      parser.on('error', (e) => done(e instanceof Error ? e : new Error(String(e))));
      readStream.on('data', (chunk: Buffer) => {
        if (!finished) {
          parser.write(chunk.toString('utf8'));
        }
      });
      readStream.on('end', () => {
        if (!finished) {
          try {
            parser.close();
          } catch {
            // ignore trailing close errors
          }
          done();
        }
      });
      readStream.on('error', (e) => done(e instanceof Error ? e : new Error(String(e))));
    });
  });
}

/**
 * Random-access, constant-memory streaming `.xlsx` session powered by `yauzl` + `saxes`.
 * - Works regardless of ZIP entry order (Excel, Apache POI / ZTE NetNumen, WPS, SheetJS, ExcelJS).
 * - Unneeded worksheets are never decompressed (0 ms overhead).
 * - Preflight scans only top N rows and immediately aborts decompression.
 */
export class FastXlsxSession {
  private zipFile: ZipFile;
  private entries: Map<string, Entry>;
  public readonly sheets: XlsxSheetInfo[];
  private sheetByName = new Map<string, XlsxSheetInfo>();
  private sharedStrings: string[] | null = null;
  private closed = false;

  private constructor(
    zipFile: ZipFile,
    entries: Map<string, Entry>,
    sheets: XlsxSheetInfo[]
  ) {
    this.zipFile = zipFile;
    this.entries = entries;
    this.sheets = sheets;
    for (const s of sheets) {
      this.sheetByName.set(s.name, s);
    }
  }

  public static async open(filePath: string): Promise<FastXlsxSession> {
    const { zipFile, entries } = await openZipIndex(filePath);
    try {
      // 1. Parse xl/_rels/workbook.xml.rels (rId -> target path)
      const relMap = new Map<string, string>();
      const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
      if (relsEntry) {
        await streamZipEntryXml(zipFile, relsEntry, (parser) => {
          parser.on('opentag', (tag) => {
            if (tag.name === 'Relationship' || tag.name.endsWith(':Relationship')) {
              const id = getAttr(tag, 'Id', 'id');
              const target = getAttr(tag, 'Target', 'target');
              if (id && target) {
                relMap.set(id, normalizeZipPath(resolveRelTarget(target)));
              }
            }
          });
        });
      }

      // 2. Parse xl/workbook.xml (ordered sheet names + r:id)
      const sheets: XlsxSheetInfo[] = [];
      const wbEntry = entries.get('xl/workbook.xml');
      if (wbEntry) {
        await streamZipEntryXml(zipFile, wbEntry, (parser) => {
          parser.on('opentag', (tag) => {
            if (tag.name === 'sheet' || tag.name.endsWith(':sheet')) {
              const name = getAttr(tag, 'name');
              const rId = getAttr(tag, 'r:id', 'id');
              const sheetId = getAttr(tag, 'sheetId');
              let entryPath = rId ? relMap.get(rId) : undefined;
              if (!entryPath && sheetId) {
                const fallback = `xl/worksheets/sheet${sheetId}.xml`;
                if (entries.has(fallback)) entryPath = fallback;
              }
              if (name && entryPath && entries.has(entryPath)) {
                sheets.push({ name, entryPath });
              }
            }
          });
        });
      }

      // Fallback if workbook.xml had non-standard layout
      if (sheets.length === 0) {
        let idx = 1;
        for (const key of Array.from(entries.keys()).sort()) {
          if (key.startsWith('xl/worksheets/sheet') && key.endsWith('.xml')) {
            sheets.push({ name: `Sheet${idx++}`, entryPath: key });
          }
        }
      }

      return new FastXlsxSession(zipFile, entries, sheets);
    } catch (err) {
      try {
        zipFile.close();
      } catch {
        // ignore
      }
      throw err;
    }
  }

  public async ensureSharedStrings(): Promise<string[]> {
    if (this.sharedStrings !== null) return this.sharedStrings;
    const sst: string[] = [];
    const entry = this.entries.get('xl/sharedstrings.xml');
    if (entry) {
      let inSi = false;
      let inPhonetic = false;
      let inText = false;
      let cur = '';
      await streamZipEntryXml(this.zipFile, entry, (parser) => {
        parser.on('opentag', (tag) => {
          const n = tag.name;
          if (n === 'si' || n.endsWith(':si')) {
            inSi = true;
            inPhonetic = false;
            cur = '';
          } else if (inSi && (n === 'rPh' || n.endsWith(':rPh'))) {
            inPhonetic = true;
          } else if (inSi && !inPhonetic && (n === 't' || n.endsWith(':t'))) {
            inText = true;
          }
        });
        parser.on('text', (text) => {
          if (inText) cur += text;
        });
        parser.on('closetag', (tag) => {
          const n = tag.name;
          if (n === 't' || n.endsWith(':t')) {
            inText = false;
          } else if (n === 'rPh' || n.endsWith(':rPh')) {
            inPhonetic = false;
          } else if (n === 'si' || n.endsWith(':si')) {
            sst.push(cur);
            inSi = false;
          }
        });
      });
    }
    this.sharedStrings = sst;
    return sst;
  }

  public hasSheet(sheetName: string): boolean {
    return this.sheetByName.has(sheetName);
  }

  /**
   * Streams rows of one worksheet in order, emitting `(rowNum1Based, valuesArray)`.
   * Pass `maxRows` during preflight to stop decompression immediately after N rows.
   */
  public async streamSheet(
    sheetName: string,
    onRow: (rowNum: number, values: string[]) => void,
    options?: { maxRows?: number }
  ): Promise<StreamSheetResult> {
    const info = this.sheetByName.get(sheetName);
    if (!info) {
      throw new Error(`工作簿中未找到工作表 "${sheetName}"`);
    }
    const entry = this.entries.get(info.entryPath);
    if (!entry) {
      throw new Error(`工作表 XML 条目缺失: ${info.entryPath}`);
    }

    const sst = await this.ensureSharedStrings();
    const maxRows = options?.maxRows;
    let dimensionRows = 0;
    let rowsEmitted = 0;

    let inRow = false;
    let curRowNum = 0;
    let curRowValues: string[] = [];
    let nextColIdx = 0;

    let inCell = false;
    let cellType = '';
    let cellColIdx = -1;
    let inVal = false;
    let inInlineStr = false;
    let inInlinePhonetic = false;
    let inInlineText = false;
    let textBuf = '';

    await streamZipEntryXml(this.zipFile, entry, (parser, stop) => {
      parser.on('opentag', (tag) => {
        const n = tag.name;
        if (n === 'dimension' || n.endsWith(':dimension')) {
          const ref = getAttr(tag, 'ref');
          if (ref) dimensionRows = parseDimensionBottomRow(ref);
          return;
        }

        if (n === 'row' || n.endsWith(':row')) {
          inRow = true;
          const rAttr = getAttr(tag, 'r');
          const parsedR = rAttr ? Number(rAttr) : NaN;
          curRowNum = Number.isFinite(parsedR) && parsedR > 0 ? parsedR : curRowNum + 1;
          curRowValues = [];
          nextColIdx = 0;
          return;
        }

        if (inRow && (n === 'c' || n.endsWith(':c'))) {
          inCell = true;
          cellType = getAttr(tag, 't');
          const ref = getAttr(tag, 'r');
          const parsedCol = ref ? colRefToIndex(ref) : -1;
          cellColIdx = parsedCol >= 0 ? parsedCol : nextColIdx;
          nextColIdx = cellColIdx + 1;
          inVal = false;
          inInlineStr = false;
          inInlinePhonetic = false;
          inInlineText = false;
          textBuf = '';
          return;
        }

        if (inCell) {
          if (n === 'v' || n.endsWith(':v')) {
            inVal = true;
            textBuf = '';
          } else if (n === 'is' || n.endsWith(':is')) {
            inInlineStr = true;
            inInlinePhonetic = false;
            textBuf = '';
          } else if (inInlineStr && (n === 'rPh' || n.endsWith(':rPh'))) {
            inInlinePhonetic = true;
          } else if (inInlineStr && !inInlinePhonetic && (n === 't' || n.endsWith(':t'))) {
            inInlineText = true;
          }
        }
      });

      parser.on('text', (text) => {
        if (inVal || inInlineText) {
          textBuf += text;
        }
      });

      parser.on('closetag', (tag) => {
        const n = tag.name;
        if (inCell) {
          if (n === 'v' || n.endsWith(':v')) {
            inVal = false;
          } else if (n === 't' || n.endsWith(':t')) {
            inInlineText = false;
          } else if (n === 'rPh' || n.endsWith(':rPh')) {
            inInlinePhonetic = false;
          } else if (n === 'is' || n.endsWith(':is')) {
            inInlineStr = false;
          } else if (n === 'c' || n.endsWith(':c')) {
            let finalVal = '';
            if (cellType === 's') {
              const idx = Number(textBuf);
              finalVal = Number.isFinite(idx) ? (sst[idx] ?? '') : '';
            } else if (cellType === 'b') {
              finalVal = textBuf === '1' || textBuf.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
            } else {
              finalVal = textBuf;
            }
            const trimmed = finalVal.trim();
            while (curRowValues.length < cellColIdx) {
              curRowValues.push('');
            }
            curRowValues[cellColIdx] = trimmed;
            inCell = false;
          }
          return;
        }

        if (inRow && (n === 'row' || n.endsWith(':row'))) {
          inRow = false;
          onRow(curRowNum, curRowValues);
          rowsEmitted++;
          if (maxRows !== undefined && rowsEmitted >= maxRows) {
            stop();
          }
        }
      });
    });

    return { dimensionRows, rowsEmitted };
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.sharedStrings = null;
    try {
      this.zipFile.close();
    } catch {
      // ignore
    }
  }
}

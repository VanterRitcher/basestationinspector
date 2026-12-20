import type { WorkerRequestMessage, WorkerResponseMessage } from '@shared/ipc';
import type {
  ConfirmedSourceMapping,
  MoInstancesQuery,
  NeListQuery,
  PagedTableQuery,
  PlatformKind,
} from '@shared/types';
import { InMemoryDuckDBEngine } from './duckdbEngine';
import { exportDatasetsToExcel } from './excelExporter';

const engine = new InMemoryDuckDBEngine();

async function handleRequest(req: WorkerRequestMessage): Promise<unknown> {
  switch (req.method) {
    case 'preflight': {
      const { sqlPath, dataFilePaths, filePlatformHints } = req.payload as {
        sqlPath: string;
        dataFilePaths: string[];
        filePlatformHints?: Record<string, PlatformKind>;
      };
      return engine.preflight(sqlPath, dataFilePaths, filePlatformHints);
    }
    case 'executeBuild': {
      const { sqlPath, mappings } = req.payload as {
        sqlPath: string;
        mappings: ConfirmedSourceMapping[];
      };
      return engine.executeBuild(sqlPath, mappings);
    }
    case 'executeMoDiscovery': {
      const { dataFilePaths, filePlatformHints } = req.payload as {
        dataFilePaths: string[];
        filePlatformHints?: Record<string, PlatformKind>;
      };
      return engine.executeMoDiscovery(dataFilePaths, filePlatformHints);
    }
    case 'queryDataset': {
      return engine.queryDataset(req.payload as PagedTableQuery);
    }
    case 'queryNeList': {
      return engine.queryNeList(req.payload as NeListQuery);
    }
    case 'queryNeTopology': {
      const { neId } = req.payload as { neId: string };
      return engine.queryNeTopology(neId);
    }
    case 'queryMoCatalog': {
      return engine.queryMoCatalog();
    }
    case 'queryMoInstances': {
      return engine.queryMoInstances(req.payload as MoInstancesQuery);
    }
    case 'inspectMoLdn': {
      const { neId, ldn, preferredTable } = req.payload as {
        neId: string;
        ldn: string;
        preferredTable?: string;
      };
      return engine.inspectMoLdn(neId, ldn, preferredTable);
    }
    case 'exportExcel': {
      const { datasetIds, outputPath } = req.payload as {
        datasetIds?: string[];
        outputPath: string;
      };
      return exportDatasetsToExcel(engine, outputPath, datasetIds);
    }
    case 'destroySession': {
      engine.destroy();
      return { destroyed: true };
    }
    default: {
      throw new Error(`未知 Worker 方法: ${String((req as { method: unknown }).method)}`);
    }
  }
}

const parentPort = process.parentPort;

if (parentPort) {
  parentPort.on('message', async (event) => {
    const req = event.data as WorkerRequestMessage;
    const response: WorkerResponseMessage = { id: req.id, ok: true };
    try {
      response.result = await handleRequest(req);
    } catch (err) {
      response.ok = false;
      response.error = err instanceof Error ? err.message : String(err);
    }
    parentPort.postMessage(response);
  });
}

process.on('SIGTERM', () => {
  engine.destroy();
  process.exit(0);
});

process.on('SIGINT', () => {
  engine.destroy();
  process.exit(0);
});

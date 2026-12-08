import { build, context } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist', 'electron');

const watchMode = process.argv.includes('--watch');

const externalPackages = [
  'electron',
  '@duckdb/node-api',
  '@duckdb/node-bindings',
  'exceljs',
  'xlsx',
  'papaparse',
  'iconv-lite',
];

/** @type {import('esbuild').BuildOptions} */
const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: externalPackages,
  alias: {
    '@shared': path.join(rootDir, 'shared'),
  },
  logLevel: 'info',
};

const entries = [
  {
    name: 'main',
    entryPoints: [path.join(rootDir, 'electron', 'main', 'index.ts')],
    outfile: path.join(outDir, 'main.cjs'),
  },
  {
    name: 'preload',
    entryPoints: [path.join(rootDir, 'electron', 'preload', 'index.ts')],
    outfile: path.join(outDir, 'preload.cjs'),
  },
  {
    name: 'worker',
    entryPoints: [path.join(rootDir, 'electron', 'worker', 'index.ts')],
    outfile: path.join(outDir, 'worker.cjs'),
  },
];

async function run() {
  if (watchMode) {
    const contexts = await Promise.all(
      entries.map((entry) =>
        context({
          ...sharedOptions,
          entryPoints: entry.entryPoints,
          outfile: entry.outfile,
        })
      )
    );
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('[build-electron] Watching electron main/preload/worker...');
  } else {
    await Promise.all(
      entries.map((entry) =>
        build({
          ...sharedOptions,
          entryPoints: entry.entryPoints,
          outfile: entry.outfile,
        })
      )
    );
    console.log('[build-electron] Built main.cjs, preload.cjs, worker.cjs');
  }
}

run().catch((err) => {
  console.error('[build-electron] Failed:', err);
  process.exit(1);
});

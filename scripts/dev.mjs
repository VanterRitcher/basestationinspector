import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  // 1. Build electron bundles once before launching
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'build-electron.mjs')], {
      cwd: rootDir,
      stdio: 'inherit',
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`build-electron exited with code ${code}`));
    });
  });

  // 2. Start Vite dev server
  const server = await createServer({
    configFile: path.join(rootDir, 'vite.config.ts'),
  });
  await server.listen();
  const address = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173';
  console.log(`[dev] Vite dev server running at ${address}`);

  // 3. Start electron watch build
  const watchChild = spawn(
    process.execPath,
    [path.join(__dirname, 'build-electron.mjs'), '--watch'],
    {
      cwd: rootDir,
      stdio: 'inherit',
    }
  );

  // 4. Launch Electron pointing to dev server
  const electronChild = spawn(String(electronPath), ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: address,
    },
  });

  const cleanup = async () => {
    watchChild.kill();
    await server.close();
  };

  electronChild.on('exit', async (code) => {
    await cleanup();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', async () => {
    electronChild.kill();
    await cleanup();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('[dev] Fatal error:', err);
  process.exit(1);
});

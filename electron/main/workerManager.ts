import { utilityProcess, type UtilityProcess } from 'electron';
import path from 'node:path';
import crypto from 'node:crypto';
import type { WorkerMethod, WorkerRequestMessage, WorkerResponseMessage } from '@shared/ipc';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

export class WorkerManager {
  private worker: UtilityProcess | null = null;
  private pending = new Map<string, PendingCall>();
  private currentSessionId: string | null = null;

  private getWorkerEntryPath(): string {
    // Both main.cjs and worker.cjs live in dist/electron/
    return path.join(__dirname, 'worker.cjs');
  }

  public getWorkerPid(): number | null {
    return this.worker?.pid ?? null;
  }

  public getSessionId(): string | null {
    return this.currentSessionId;
  }

  public setSessionId(sessionId: string | null): void {
    this.currentSessionId = sessionId;
  }

  public ensureWorker(): UtilityProcess {
    if (this.worker && this.worker.pid !== undefined) {
      return this.worker;
    }

    const workerPath = this.getWorkerEntryPath();
    const child = utilityProcess.fork(workerPath, [], {
      serviceName: 'bsi-duckdb-worker',
      stdio: 'pipe',
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      console.log(`[worker] ${chunk.toString('utf8').trimEnd()}`);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      console.error(`[worker:err] ${chunk.toString('utf8').trimEnd()}`);
    });

    child.on('message', (msg: WorkerResponseMessage) => {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error || 'Worker RPC failed'));
      }
    });

    child.on('exit', (code) => {
      console.log(`[worker] exited with code ${code}`);
      if (this.worker === child) {
        this.worker = null;
        this.currentSessionId = null;
      }
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`后台 DuckDB 工作进程已终止 (code=${code})`));
        this.pending.delete(id);
      }
    });

    this.worker = child;
    return child;
  }

  public async call<TResult = unknown>(
    method: WorkerMethod,
    payload?: unknown,
    timeoutMs = 120_000
  ): Promise<TResult> {
    const child = this.ensureWorker();
    const id = crypto.randomUUID();

    return new Promise<TResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Worker RPC "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      const req: WorkerRequestMessage = { id, method, payload };
      child.postMessage(req);
    });
  }

  /**
   * Zero-Persistence hard teardown:
   * Closes in-memory DuckDB connection and kills the isolated utilityProcess
   * so the operating system immediately reclaims all session memory.
   */
  public async destroyWorker(): Promise<void> {
    const child = this.worker;
    this.currentSessionId = null;
    if (!child) return;

    try {
      await Promise.race([
        this.call('destroySession', undefined, 2_000),
        new Promise((resolve) => setTimeout(resolve, 1_500)),
      ]);
    } catch {
      // Ignore errors while tearing down; force kill follows
    }

    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('工作区已重置，内存会话已销毁'));
      this.pending.delete(id);
    }

    this.worker = null;
    try {
      child.kill();
    } catch {
      // Already exited
    }
  }
}
